/**
 * @fileoverview Calendar UI rendering for month grid, upcoming timeline,
 * month/year picker, and day-detail sidebar.
 * @module calendar/calendar_render
 */

import { escapeHtml, escapeAttr, resolveCoverUrl, safeCreateIcons } from '../dom_utils.js';
import { parseLocalDate } from '../format_utils.js';
import { ICON_MAP, MONTH_NAMES, MONTH_NAMES_SHORT } from '../constants.js';
import {
	calendarState,
	getTypeTheme,
	formatDateString,
	formatCalendarDisplayDate as formatDisplayDate,
	getReleasesForDate,
	loadMoreUpcomingReleases
} from './calendar_state.js';

let _upcomingObserver = null;

/**
 * Renders the month/year picker month selection grid.
 */
export function renderMonthGrid() {
	const grid = document.getElementById('pickerMonthGrid');
	const yearLabel = document.getElementById('pickerYearLabel');
	if (!grid || !yearLabel) return;

	yearLabel.textContent = calendarState.pickerYear;
	const now = new Date();

	grid.innerHTML = MONTH_NAMES_SHORT.map((name, index) => {
		const isCurrentMonth = index === calendarState.currentMonth && calendarState.pickerYear === calendarState.currentYear;
		const isToday = index === now.getMonth() && calendarState.pickerYear === now.getFullYear();

		return `
			<button onclick="selectMonth(${index})"
				class="py-3 rounded-xl text-sm font-bold transition-all ${isCurrentMonth
				? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/30'
				: isToday
					? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-white'
					: 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800'}">
				${name}
			</button>
		`;
	}).join('');
}

/**
 * Renders the month view calendar grid.
 */
export function renderMonthView() {
	const grid = document.getElementById('calendarDaysGrid');
	const label = document.getElementById('calendarMonthLabel');
	if (!grid || !label) return;

	const year = calendarState.currentYear;
	const month = calendarState.currentMonth;
	label.textContent = `${MONTH_NAMES[month]} ${year}`;

	const firstDay = new Date(year, month, 1);
	const lastDay = new Date(year, month + 1, 0);
	const totalDays = lastDay.getDate();

	let startDayOfWeek = firstDay.getDay() - 1;
	if (startDayOfWeek < 0) startDayOfWeek = 6;

	const today = new Date();
	const isCurrentMonth = today.getFullYear() === year && today.getMonth() === month;

	let html = '';

	if (startDayOfWeek > 0) {
		const prevMonth = new Date(year, month, 0);
		const prevMonthDays = prevMonth.getDate();
		for (let i = startDayOfWeek - 1; i >= 0; i--) {
			const day = prevMonthDays - i;
			const dateStr = formatDateString(year, month - 1, day);
			html += renderDayCell(day, dateStr, getReleasesForDate(dateStr), true, false);
		}
	}

	for (let day = 1; day <= totalDays; day++) {
		const dateStr = formatDateString(year, month, day);
		const isToday = isCurrentMonth && day === today.getDate();
		html += renderDayCell(day, dateStr, getReleasesForDate(dateStr), false, isToday);
	}

	const totalCells = startDayOfWeek + totalDays;
	const remainingCells = totalCells % 7 === 0 ? 0 : 7 - (totalCells % 7);
	for (let day = 1; day <= remainingCells; day++) {
		const dateStr = formatDateString(year, month + 1, day);
		html += renderDayCell(day, dateStr, getReleasesForDate(dateStr), true, false);
	}

	grid.innerHTML = html;
	initializeCarousels();
	if (!grid.dataset.calendarDelegated) {
		grid.dataset.calendarDelegated = '1';
		grid.addEventListener('click', (evt) => {
			const dot = evt.target.closest('.carousel-dot');
			if (dot && grid.contains(dot)) {
				evt.stopPropagation();
				const carousel = dot.closest('[id^="carousel-"]');
				const idx = parseInt(dot.dataset.dotIndex, 10);
				if (carousel && !Number.isNaN(idx)) handleCarouselDotClick(carousel.id, idx);
				return;
			}
			const cell = evt.target.closest('.calendar-day-cell[data-date]');
			if (cell && grid.contains(cell)) {
				evt.stopPropagation();
				window.showDayDetail?.(cell.dataset.date);
			}
		});
		grid.addEventListener('wheel', (evt) => {
			const carousel = evt.target.closest('[id^="carousel-"]');
			if (carousel && grid.contains(carousel)) {
				handleCarouselWheel(evt, carousel.id);
			}
		}, { passive: false });
	}
	safeCreateIcons(grid);
}

function initializeCarousels() {
	document.querySelectorAll('#calendarDaysGrid [id^="carousel-"]').forEach((carousel) => {
		const total = parseInt(carousel.dataset.carouselTotal, 10);
		if (total > 0) {
			updateCarouselPositions(carousel, 0, total);
		}
	});
}

function renderFallbackCard(theme, fallbackLabel, isHidden = false) {
	return `<div class="${isHidden ? 'hidden ' : ''}absolute inset-0 ${theme.bg} rounded-lg shadow-lg flex items-center justify-center p-2 border-2 ${theme.border}"><span class="text-xs font-bold text-white text-center break-words leading-tight line-clamp-4">${fallbackLabel}</span></div>`;
}

function renderDayCell(day, dateStr, releases, isOtherMonth, isToday) {
	let contentHtml = '';

	if (releases.length > 0) {
		const carouselId = `carousel-${dateStr}`;

		contentHtml = `
			<div class="absolute inset-0 w-full h-full overflow-hidden flex items-center justify-center pointer-events-none"
				id="${carouselId}"
				data-carousel-index="0"
				data-carousel-total="${releases.length}">
				<div class="relative w-full h-full flex items-center justify-center" style="perspective: 400px;">
					${releases.map((r, index) => {
			const theme = getTypeTheme(r.item?.type);
			const fallbackLabel = escapeHtml(r.item?.title || r.content || 'Release');

			const resolvedCover = resolveCoverUrl(r.item?.coverUrl);
			const content = resolvedCover
				? `<img src="${escapeAttr(resolvedCover)}"
						class="w-full h-full object-cover rounded-lg shadow-lg border-2 ${theme.border}"
						loading="lazy"
						alt="${escapeAttr(r.item.title || '')}"
						title="${escapeAttr(`${r.item.title || ''} (${r.content || ''})`)}"
						onerror="this.style.display='none'; this.nextElementSibling?.classList.remove('hidden');">
					${renderFallbackCard(theme, fallbackLabel, true)}`
				: renderFallbackCard(theme, fallbackLabel, false);

			return `
				<div class="carousel-card absolute transition-all duration-300 ease-out cursor-pointer flex items-center justify-center pointer-events-auto"
					data-card-index="${index}"
					style="height: 100%;">
					<div class="h-full relative" style="aspect-ratio: 3/4;">
						${content}
						${r.time ? `<div class="absolute bottom-1 right-1 bg-black/60 backdrop-blur-[2px] px-1.5 py-0.5 rounded text-[10px] font-bold text-white z-[71] pointer-events-none border border-white/10 ring-1 ring-black/20">${escapeHtml(r.time)}</div>` : ''}
					</div>
				</div>`;
		}).join('')}
				</div>
				${releases.length > 1 ? `
					<div class="absolute bottom-1 left-1/2 -translate-x-1/2 z-[70] flex gap-1 pointer-events-auto">
						${releases.map((_, i) => `
							<div class="carousel-dot w-1.5 h-1.5 rounded-full bg-white/40 transition-all cursor-pointer hover:bg-white/70"
								data-dot-index="${i}"></div>
						`).join('')}
					</div>` : ''}
			</div>
		`;
	}

	return `
		<div data-date="${escapeAttr(dateStr)}"
			class="calendar-day-cell min-w-0 sm:aspect-square rounded-xl flex flex-col items-stretch justify-start overflow-hidden transition-all relative group/cell cursor-pointer
				${isOtherMonth ? 'bg-zinc-50 dark:bg-zinc-900/30' : 'bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800'}
				${isToday ? 'ring-2 ring-emerald-500 ring-offset-2 dark:ring-offset-zinc-950' : ''}">
			<div class="absolute top-1 left-2 z-[70] pointer-events-none">
				<span class="text-xs font-bold drop-shadow-md py-0.5 px-1.5 rounded-full bg-white/50 dark:bg-black/20 backdrop-blur-[2px]
					${isOtherMonth ? 'text-zinc-400 dark:text-zinc-600' : (isToday ? 'text-emerald-600 dark:text-emerald-400 bg-white/80 dark:bg-black/40' : 'text-zinc-700 dark:text-zinc-200')}">
					${day}
				</span>
			</div>
			${contentHtml}
		</div>
	`;
}

export function handleCarouselWheel(event, carouselId) {
	event.preventDefault();
	event.stopPropagation();

	const carousel = document.getElementById(carouselId);
	if (!carousel) return;

	const total = parseInt(carousel.dataset.carouselTotal, 10);
	if (total <= 1) return;

	let currentIndex = parseInt(carousel.dataset.carouselIndex, 10) || 0;
	currentIndex = event.deltaY > 0
		? (currentIndex + 1) % total
		: (currentIndex - 1 + total) % total;

	carousel.dataset.carouselIndex = String(currentIndex);
	updateCarouselPositions(carousel, currentIndex, total);
}

export function handleCarouselDotClick(carouselId, index) {
	const carousel = document.getElementById(carouselId);
	if (!carousel) return;

	const total = parseInt(carousel.dataset.carouselTotal, 10);
	if (index >= 0 && index < total) {
		carousel.dataset.carouselIndex = String(index);
		updateCarouselPositions(carousel, index, total);
	}
}

function updateCarouselPositions(carousel, activeIndex, total) {
	const cards = carousel.querySelectorAll('.carousel-card');
	const dots = carousel.querySelectorAll('.carousel-dot');

	cards.forEach((card, index) => {
		const offset = index - activeIndex;
		let translateX = 0;
		let translateZ = 0;
		let scale = 1;
		let opacity = 1;
		let zIndex = 10;

		if (offset === 0) {
			zIndex = 30;
		} else if (offset === 1 || offset === -(total - 1)) {
			translateX = 35;
			translateZ = -50;
			scale = 0.8;
			opacity = 0.6;
			zIndex = 20;
		} else if (offset === -1 || offset === (total - 1)) {
			translateX = -35;
			translateZ = -50;
			scale = 0.8;
			opacity = 0.6;
			zIndex = 20;
		} else {
			translateX = offset > 0 ? 60 : -60;
			translateZ = -100;
			scale = 0.6;
			opacity = 0;
		}

		card.style.transform = `translateX(${translateX}%) translateZ(${translateZ}px) scale(${scale})`;
		card.style.opacity = String(opacity);
		card.style.zIndex = String(zIndex);
	});

	dots.forEach((dot, index) => {
		if (index === activeIndex) {
			dot.classList.remove('bg-white/40');
			dot.classList.add('bg-white', 'w-2.5');
		} else {
			dot.classList.remove('bg-white', 'w-2.5');
			dot.classList.add('bg-white/40');
		}
	});
}

/**
 * Renders the upcoming events timeline as a horizontal scroll.
 */
export function renderUpcomingView() {
	const list = document.getElementById('calendarUpcomingList');
	if (!list) return;

	try {
		if (!calendarState.releases || calendarState.releases.length === 0) {
			list.className = 'flex items-center justify-center w-full h-full';
			list.innerHTML = `
				<div class="flex flex-col items-center justify-center text-center py-16">
					<i data-lucide="calendar-x" class="w-16 h-16 text-zinc-300 dark:text-zinc-700 mb-4"></i>
					<h3 class="text-lg font-bold text-zinc-500 dark:text-zinc-400 mb-2">No Upcoming Releases</h3>
					<p class="text-sm text-zinc-400 dark:text-zinc-600">You're all caught up!</p>
				</div>
			`;
			safeCreateIcons(list);
			return;
		}

		list.className = 'flex-1 overflow-x-auto custom-scrollbar p-6 flex items-start gap-6';
		list.onwheel = (evt) => {
			if (evt.deltaY === 0) return;
			evt.preventDefault();
			list.scrollLeft += evt.deltaY;
		};

		const todayDate = new Date();
		todayDate.setHours(0, 0, 0, 0);

		const sortedReleases = [...calendarState.releases].sort((a, b) => {
			const aDate = parseLocalDate(a.date) || new Date(0);
			const bDate = parseLocalDate(b.date) || new Date(0);
			const dateDiff = aDate - bDate;
			if (dateDiff !== 0) return dateDiff;
			return (a.time || '00:00:00').localeCompare(b.time || '00:00:00');
		});

		const firstFutureIndex = sortedReleases.findIndex((r) => {
			const rDate = parseLocalDate(r.date);
			return rDate && rDate >= todayDate;
		});

		let html = '';
		sortedReleases.forEach((r, index) => {
			if (index > 0) {
				const prevDate = parseLocalDate(sortedReleases[index - 1].date);
				const currDate = parseLocalDate(r.date);
				if (prevDate && currDate
					&& (prevDate.getMonth() !== currDate.getMonth() || prevDate.getFullYear() !== currDate.getFullYear())) {
					html += `
						<div class="h-full w-10 shrink-0 flex flex-col items-center justify-center gap-2">
							<div class="h-full w-px bg-zinc-200 dark:bg-zinc-800"></div>
							<div class="py-4 text-xs font-bold text-zinc-400 -rotate-90 whitespace-nowrap tracking-widest uppercase">
								${MONTH_NAMES[currDate.getMonth()]} ${currDate.getFullYear()}
							</div>
							<div class="h-full w-px bg-zinc-200 dark:bg-zinc-800"></div>
						</div>
					`;
				}
			}

			if (index === firstFutureIndex && firstFutureIndex > 0) {
				html += `
					<div class="h-full w-px mx-6 flex flex-col items-center justify-center gap-2 shrink-0">
						<div class="h-full w-0.5 bg-red-500/50 rounded-full"></div>
						<div class="py-6 px-1.5 rounded-full bg-red-500/10 border border-red-500/30 text-red-500">
							<span class="text-sm font-bold whitespace-nowrap -rotate-90 block tracking-wider">TODAY</span>
						</div>
						<div class="h-full w-0.5 bg-red-500/50 rounded-full"></div>
					</div>
				`;
			}

			try {
				html += renderUpcomingItem(r);
			} catch (err) {
				console.error('Error rendering upcoming item:', err);
			}
		});

		html += '<div id="upcomingEndTrigger" class="w-4 h-full shrink-0"></div>';
		list.innerHTML = html;
		if (!list.dataset.upcomingDelegated) {
			list.dataset.upcomingDelegated = '1';
			list.addEventListener('click', (evt) => {
				const btn = evt.target.closest('button[data-rel-action]');
				if (btn && list.contains(btn)) {
					evt.stopPropagation();
					const action = btn.dataset.relAction;
					const relId = btn.dataset.releaseId;
					if (action === 'toggle-seen') window.toggleReleaseSeen?.(relId, btn.dataset.isTracked === '1');
					else if (action === 'edit') window.prepareEditEvent?.(relId);
					else if (action === 'delete') window.deleteRelease?.(relId);
					return;
				}
				const card = evt.target.closest('[data-item-id]');
				if (card && list.contains(card) && card.dataset.itemId) {
					window.openDetail?.(card.dataset.itemId);
				}
			});
		}
		safeCreateIcons(list);

		if (_upcomingObserver) {
			_upcomingObserver.disconnect();
			_upcomingObserver = null;
		}
		const endTrigger = document.getElementById('upcomingEndTrigger');
		if (endTrigger && calendarState.upcomingHasMore && typeof IntersectionObserver !== 'undefined') {
			_upcomingObserver = new IntersectionObserver(async (entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					const scrollLeft = list.scrollLeft;
					const appended = await loadMoreUpcomingReleases();
					if (appended) {
						renderUpcomingView();
						list.scrollLeft = scrollLeft;
					}
				}
			}, { root: list, rootMargin: '200px' });
			_upcomingObserver.observe(endTrigger);
		}
	} catch (e) {
		console.error('Critical error in renderUpcomingView:', e);
		list.innerHTML = '<div class="p-10 text-zinc-500 text-center font-medium">Unable to load upcoming releases. Please try again.</div>';
	}
}

function renderUpcomingItem(release) {
	const item = release.item;
	const type = item?.type || 'Other';
	const theme = getTypeTheme(type);
	const iconName = ICON_MAP[type] || 'calendar';

	const dateObj = parseLocalDate(release.date) || new Date();
	const monthStr = MONTH_NAMES[dateObj.getMonth()];
	const dayStr = dateObj.getDate();
	const dayName = dateObj.toLocaleDateString('en-US', { weekday: 'long' });

	const coverHeightVal = 50;
	const cardWidthStyle = `style="width: min(76vw, calc(${coverHeightVal}vh * 0.666))"`;
	const coverHeightStyle = `style="height: min(68vh, ${coverHeightVal}vh)"`;
	const isTracked = release.isTracked !== false;
	const safeItemId = escapeAttr(item?.id || '');
	const safeReleaseId = escapeAttr(release.id);

	return `
		<div class="flex flex-col gap-3 shrink-0 group snap-start cursor-pointer mb-2 relative" ${cardWidthStyle} ${safeItemId ? `data-item-id="${safeItemId}"` : ''}>
			<div class="flex items-baseline gap-2 px-1">
				<span class="text-4xl font-bold text-zinc-900 dark:text-white">${dayStr}</span>
				<div class="flex flex-col leading-none">
					<span class="text-sm font-bold ${theme.text}">${monthStr}</span>
					<span class="text-xs font-medium text-zinc-400 uppercase">${dayName}</span>
				</div>
				${release.time ? `
				<div class="ml-auto ${theme.badgeBox} px-2 py-0.5 rounded-md border flex items-center gap-1.5 shadow-sm">
					<i data-lucide="clock" class="w-2.5 h-2.5 ${theme.badgeIcon}"></i>
					<span class="text-[10px] font-bold ${theme.badgeText} font-mono tracking-tight">${escapeHtml(release.time)}</span>
				</div>` : ''}
			</div>

			<div class="relative w-full rounded-2xl overflow-hidden shadow-xl transition-all duration-300 group-hover:-translate-y-2 group-hover:shadow-2xl bg-gradient-to-br ${theme.cardFrame} p-[4px]" ${coverHeightStyle}>
				<div class="w-full h-full rounded-2xl overflow-hidden bg-zinc-900 relative">
					${(() => {
			const resolvedCover = resolveCoverUrl(item?.coverUrl);
			return resolvedCover
				? `<img src="${escapeAttr(resolvedCover)}" alt="${escapeAttr(item.title || '')}" class="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" loading="lazy">`
				: `<div class="w-full h-full flex items-center justify-center flex-col gap-3 opacity-50">
							<i data-lucide="${iconName}" class="w-16 h-16 ${theme.text}"></i>
							<span class="text-zinc-500 font-bold text-xl text-center px-6">${escapeHtml(item?.title || 'No Cover')}</span>
						</div>`;
		})()}
				</div>

				<div class="absolute top-4 left-4 w-12 h-12 rounded-xl ${theme.bg} text-white flex items-center justify-center shadow-lg z-10 border border-white/20">
					<i data-lucide="${iconName}" class="w-6 h-6"></i>
				</div>

				<div class="hidden lg:flex absolute inset-0 bg-black/90 backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity flex-col z-20">
					<button type="button" data-rel-action="toggle-seen" data-release-id="${safeReleaseId}" data-is-tracked="${isTracked ? '1' : '0'}"
						class="flex-1 w-full flex items-center justify-center gap-2 hover:bg-emerald-500/20 text-white transition-colors group/btn border-b border-white/10"
						title="${isTracked ? 'Mark as Seen' : 'Mark as Unseen'}">
						<i data-lucide="${isTracked ? 'eye-off' : 'eye'}" class="w-4 h-4 group-hover/btn:scale-110 transition-transform"></i>
						<span class="font-bold text-[10px] uppercase tracking-wider">${isTracked ? 'Mark Seen' : 'Mark Unseen'}</span>
					</button>
					<button type="button" data-rel-action="edit" data-release-id="${safeReleaseId}"
						class="flex-1 w-full flex items-center justify-center gap-2 hover:bg-indigo-500/20 text-white transition-colors group/btn border-b border-white/10"
						title="Edit Release">
						<i data-lucide="edit-2" class="w-4 h-4 group-hover/btn:scale-110 transition-transform"></i>
						<span class="font-bold text-[10px] uppercase tracking-wider">Edit</span>
					</button>
					<button type="button" data-rel-action="delete" data-release-id="${safeReleaseId}"
						class="flex-1 w-full flex items-center justify-center gap-2 hover:bg-red-500/20 text-white transition-colors group/btn"
						title="Delete Release">
						<i data-lucide="trash-2" class="w-4 h-4 group-hover/btn:scale-110 transition-transform"></i>
						<span class="font-bold text-[10px] uppercase tracking-wider">Delete</span>
					</button>
				</div>
			</div>

			<div class="flex lg:hidden items-center gap-1.5 pt-0.5">
				<button type="button" data-rel-action="toggle-seen" data-release-id="${safeReleaseId}" data-is-tracked="${isTracked ? '1' : '0'}"
					class="flex-1 min-h-[38px] rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 flex items-center justify-center gap-1 text-[11px] font-bold active:scale-95 transition-all">
					<i data-lucide="${isTracked ? 'eye-off' : 'eye'}" class="w-3.5 h-3.5"></i> ${isTracked ? 'Seen' : 'Unseen'}
				</button>
				<button type="button" data-rel-action="edit" data-release-id="${safeReleaseId}"
					class="min-h-[38px] px-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 flex items-center justify-center active:scale-95 transition-all" aria-label="Edit Release">
					<i data-lucide="edit-2" class="w-3.5 h-3.5"></i>
				</button>
				<button type="button" data-rel-action="delete" data-release-id="${safeReleaseId}"
					class="min-h-[38px] px-3 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center active:scale-95 transition-all" aria-label="Delete Release">
					<i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
				</button>
			</div>

			<div class="flex flex-col px-1">
				<h3 class="font-heading font-bold text-xl ${theme.text} leading-tight mb-2 group-hover:underline decoration-2 underline-offset-4" title="${escapeAttr(item?.title || '')}">
					${escapeHtml(item?.title || 'Unknown Title')}
				</h3>
				${release.content ? `<p class="text-sm text-zinc-500 dark:text-zinc-400 leading-relaxed font-medium">${escapeHtml(release.content)}</p>` : ''}
			</div>
		</div>
	`;
}

/**
 * Renders the day detail sidebar panel for a specific YYYY-MM-DD date string.
 * @param {string} dateStr
 */
export function renderDayDetailPanel(dateStr) {
	const panel = document.getElementById('calendarDayDetail');
	const dateLabel = document.getElementById('dayDetailDate');
	const content = document.getElementById('dayDetailContent');
	if (!panel || !content) return;

	if (dateLabel) dateLabel.textContent = formatDisplayDate(dateStr);
	const releases = getReleasesForDate(dateStr);

	if (releases.length > 0) {
		content.innerHTML = releases.map((r) => renderDayDetailItem(r)).join('');
	} else {
		content.innerHTML = `
			<div class="flex flex-col items-center justify-center py-10 text-zinc-400 dark:text-zinc-600">
				<i data-lucide="calendar-x" class="w-12 h-12 mb-3 opacity-50"></i>
				<p class="text-sm font-medium">No releases for this day</p>
			</div>
		`;
	}

	panel.classList.remove('hidden');
	requestAnimationFrame(() => panel.classList.remove('translate-x-full'));
	calendarState.selectedDay = dateStr;
	if (!content.dataset.dayDelegated) {
		content.dataset.dayDelegated = '1';
		content.addEventListener('click', (evt) => {
			const btn = evt.target.closest('button[data-day-action]');
			if (btn && content.contains(btn)) {
				evt.stopPropagation();
				const action = btn.dataset.dayAction;
				if (action === 'delete') window.deleteRelease?.(btn.dataset.releaseId);
				else if (action === 'edit') window.prepareEditEvent?.(btn.dataset.releaseId);
				else if (action === 'toggle-seen') window.toggleReleaseSeen?.(btn.dataset.releaseId, btn.dataset.isTracked === '1');
				else if (action === 'detail') window.openDetail?.(btn.dataset.itemId);
				return;
			}
			const row = evt.target.closest('.release-item[data-release-id]');
			if (row && content.contains(row)) {
				window.handleReleaseClick?.(row, row.dataset.releaseId, row.dataset.itemId || '');
			}
		});
	}
	safeCreateIcons(panel);
}

function renderDayDetailItem(release) {
	const item = release.item;
	const type = item?.type || 'Other';
	const isTracked = release.isTracked !== false;
	const theme = getTypeTheme(type);
	const iconName = ICON_MAP[type] || 'calendar';
	const safeItemId = escapeAttr(item?.id || '');
	const safeReleaseId = escapeAttr(release.id);

	return `
		<div class="release-item flex gap-3 p-3 rounded-xl hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors cursor-pointer group relative border border-transparent hover:border-zinc-200 dark:hover:border-zinc-700/50 ${theme.expanded}"
			data-release-id="${safeReleaseId}" data-item-id="${safeItemId}">
			<div class="w-16 h-24 rounded-lg overflow-hidden border-2 ${theme.border} shrink-0 relative">
				${(() => {
			const resolvedCover = resolveCoverUrl(item?.coverUrl);
			return resolvedCover
				? `<img src="${escapeAttr(resolvedCover)}" alt="${escapeAttr(item.title || '')}"
						class="w-full h-full object-cover" loading="lazy"
						onerror="this.style.display='none'; this.nextElementSibling?.classList.remove('hidden');">
					<div class="hidden absolute inset-0 ${theme.bg} flex items-center justify-center">
						<i data-lucide="${iconName}" class="w-6 h-6 text-white/80"></i>
					</div>`
				: `<div class="w-full h-full ${theme.bg} flex items-center justify-center">
						<i data-lucide="${iconName}" class="w-6 h-6 text-white/80"></i>
					</div>`;
		})()}
			</div>

			<div class="flex-1 min-w-0 flex flex-col">
				<h4 class="title-el font-bold text-sm ${theme.text} line-clamp-2 leading-tight transition-all">
					${escapeHtml(item?.title || 'Unknown Title')}
				</h4>

				<div class="flex flex-col gap-1 mt-1.5">
					<div class="flex items-center gap-1.5 flex-wrap">
						<i data-lucide="${iconName}" class="w-3 h-3 ${theme.text}"></i>
						<span class="text-[10px] font-bold uppercase tracking-wide ${theme.text}">${escapeHtml(type)}</span>
						${release.time ? `
							<span class="text-[10px] text-zinc-300 dark:text-zinc-600">•</span>
							<div class="flex items-center gap-1 ${theme.badgeBox} px-1.5 py-0.5 rounded border">
								<i data-lucide="clock" class="w-2.5 h-2.5 ${theme.badgeIcon}"></i>
								<span class="text-[10px] font-bold font-mono ${theme.badgeText}">${escapeHtml(release.time)}</span>
							</div>` : ''}
						${item?.status ? `
							<span class="text-[10px] text-zinc-300 dark:text-zinc-600">•</span>
							<span class="text-[10px] font-medium text-zinc-400">${escapeHtml(item.status)}</span>` : ''}
					</div>
					<p class="desc-el text-xs text-zinc-500 dark:text-zinc-400 line-clamp-2 mt-0.5 transition-all">
						${escapeHtml(release.content || '')}
					</p>
				</div>

				<div class="flex items-center gap-2 mt-3 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 group-[.is-expanded]:opacity-100 transition-opacity">
					<button type="button" data-day-action="delete" data-release-id="${safeReleaseId}"
						class="p-1.5 rounded-md hover:bg-red-50 dark:hover:bg-red-900/20 text-zinc-400 hover:text-red-500 transition-colors"
						title="Delete from Calendar">
						<i data-lucide="trash-2" class="w-4 h-4"></i>
					</button>
					<button type="button" data-day-action="edit" data-release-id="${safeReleaseId}"
						class="p-1.5 rounded-md hover:bg-indigo-50 dark:hover:bg-indigo-900/20 text-zinc-400 hover:text-indigo-500 transition-colors"
						title="Edit Release">
						<i data-lucide="edit-2" class="w-4 h-4"></i>
					</button>
					<button type="button" data-day-action="toggle-seen" data-release-id="${safeReleaseId}" data-is-tracked="${isTracked ? '1' : '0'}"
						class="p-1.5 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-900/20 text-zinc-400 ${isTracked ? 'hover:text-emerald-500' : 'text-emerald-500'} transition-colors"
						title="${isTracked ? 'Mark as Seen' : 'Mark as Unseen'}">
						<i data-lucide="${isTracked ? 'eye' : 'eye-off'}" class="w-4 h-4"></i>
					</button>
					<div class="flex-1"></div>
					${safeItemId ? `
					<button type="button" data-day-action="detail" data-item-id="${safeItemId}"
						class="p-1.5 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-opacity opacity-0 group-hover:opacity-100 group-[.is-expanded]:opacity-100"
						title="View Details">
						<i data-lucide="info" class="w-4 h-4"></i>
					</button>` : ''}
				</div>
			</div>
		</div>
	`;
}
