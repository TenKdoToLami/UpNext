/**
 * @fileoverview Detail modal rendering logic for UpNext.
 * @module modals/detail_view
 */

import { state, isFieldVisible } from '../state.js';
import {
	ICON_MAP, STATUS_ICON_MAP, STATUS_COLOR_MAP,
	RATING_LABELS, TEXT_COLORS, STAR_FILLS,
	getStatusLabel, getRereadLabel, getChildLabel, getTypeSlug
} from '../constants.js';
import {
	escapeHtml, escapeAttr, sanitizeUrl, resolveCoverUrl, safeCreateIcons, checkOverflow
} from '../dom_utils.js';
import { formatDisplayDate, formatDuration, renderStepProgressButton, renderTechStatsBar } from '../format_utils.js';
import { loadItemEvents } from '../events_carousel.js';

let detailSwipeBound = false;

function bindDetailTouchSwipe() {
	if (detailSwipeBound || typeof document === 'undefined') return;
	const modalContent = document.getElementById('detailModalContent');
	if (!modalContent) return;
	detailSwipeBound = true;

	let startX = 0;
	let startY = 0;
	let ignoreSwipe = false;

	modalContent.addEventListener('touchstart', (e) => {
		if (e.touches.length !== 1) return;
		const target = e.target;
		ignoreSwipe = Boolean(
			target instanceof Element &&
			target.closest('button, a, input, textarea, select, #detail-carousel-track')
		);
		startX = e.touches[0].clientX;
		startY = e.touches[0].clientY;
	}, { passive: true });

	modalContent.addEventListener('touchend', (e) => {
		if (ignoreSwipe || e.changedTouches.length !== 1) return;
		const dx = e.changedTouches[0].clientX - startX;
		const dy = e.changedTouches[0].clientY - startY;
		if (Math.abs(dx) > 65 && Math.abs(dy) < 45) {
			window.navigateDetail?.(dx < 0 ? 1 : -1);
		}
	}, { passive: true });
}

/**
 * Renders the type, status, and progress badges shown above the title.
 * @param {Object} item
 * @returns {string}
 */
function renderBadgesHtml(item) {
	const safeType = item.type || 'Book';
	const displayStatus = getStatusLabel(item.status, safeType, state.mediaTypeRegistry);
	return `
		<span class="media-badge px-3 sm:px-4 py-1.5 rounded text-xs font-black uppercase tracking-widest flex items-center gap-1.5 transition-colors"><i data-lucide="${ICON_MAP[safeType] || 'book'}" class="w-3.5 h-3.5"></i> ${escapeHtml(safeType)}</span>
		<span class="${STATUS_COLOR_MAP[item.status] || 'text-zinc-400'} px-3 sm:px-4 py-1.5 rounded text-xs font-black uppercase tracking-widest border border-current/20 flex items-center gap-1.5"><i data-lucide="${STATUS_ICON_MAP[item.status] || 'circle'}" class="w-3.5 h-3.5"></i> ${escapeHtml(displayStatus)}</span>
		${isFieldVisible('progress') && item.progress ? `<span class="px-3 sm:px-4 py-1.5 rounded text-xs font-black font-mono uppercase tracking-widest border border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-500 flex items-center gap-1.5">Progress: ${escapeHtml(item.progress)}</span>${renderStepProgressButton(item)}` : ''}
	`;
}

/**
 * Updates only the badges of an already rendered detail view.
 * @param {Object} item
 */
export function updateDetailBadges(item) {
	const badges = document.getElementById('detailBadges');
	if (!badges) return;
	const hadFocus = badges.contains(document.activeElement);
	badges.innerHTML = renderBadgesHtml(item);
	safeCreateIcons(badges);
	if (hadFocus) badges.querySelector('[data-step-progress-id]')?.focus({ preventScroll: true });
}

/**
 * Renders the detail view for an item inside the provided container element.
 * @param {Object} item - Item to display
 * @param {HTMLElement} content - Container element
 */
export function renderDetailView(item, content) {
	if (!item || !content) return;

	const safeType = item.type || 'Book';
	const authors = item.authors || (item.author ? [item.author] : []);
	const authHtml = authors.length
		? authors.map((a) => `
			<button type="button"
				data-smart-filter-type="author"
				data-smart-filter-val="${escapeAttr(a)}"
				class="bg-transparent border-none p-0 hover:text-zinc-800 dark:hover:text-white underline decoration-zinc-400 dark:decoration-zinc-600 underline-offset-2 hover:decoration-zinc-800 dark:hover:decoration-white transition-all cursor-pointer relative z-50">${escapeHtml(a)}</button>
		`).join(', ')
		: '<span class="italic text-zinc-400 dark:text-white/40">Unknown</span>';

	const coverUrl = resolveCoverUrl(item.coverUrl) || null;
	const seriesText = item.seriesNumber ? `${item.series} #${item.seriesNumber}` : (item.series || '');
	const childLabel = getChildLabel(safeType, state.mediaTypeRegistry);
	const isBookType = ['Book', 'Manga'].includes(safeType);
	const isPlaytimeType = ['Movie', 'Game', 'Visual Novel', 'Board Game', 'Audiobook'].includes(safeType);
	const showChildStats = isFieldVisible('technical_stats');

	const childrenHtml = (item.children || []).map((c) => {
		let statsText = '';
		if (c.hasDetails && showChildStats) {
			if (isBookType && c.chapters) {
				const totalWords = c.chapters * (c.avgWords || 0);
				statsText = `${c.chapters} ch`;
				if (totalWords) statsText += ` • ~${totalWords.toLocaleString()} words (~${(c.avgWords || 0).toLocaleString()}/ch)`;
			} else if (isPlaytimeType && c.duration) {
				statsText = `~${formatDuration(c.duration)}`;
			} else if (!isBookType && !isPlaytimeType && c.episodes) {
				const epDur = c.duration || (safeType === 'Podcast' ? 45 : 24);
				const totalDur = c.episodes * epDur;
				statsText = `${c.episodes} ep • ~${formatDuration(totalDur)} (~${epDur}m/ep)`;
			}
		}
		return `
			<div class="flex items-center justify-between bg-zinc-100 dark:bg-zinc-900/60 p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors group/child w-full">
				<div class="flex flex-col gap-0.5">
					<span class="text-base text-zinc-700 dark:text-zinc-300 font-bold font-heading tracking-wide">${escapeHtml(c.title || '')}</span>
					${statsText ? `<span class="text-xs text-zinc-500 dark:text-zinc-500">${escapeHtml(statsText)}</span>` : ''}
				</div>
				<div class="flex gap-1">
					${[1, 2, 3, 4].map((i) => `<i data-lucide="star" class="w-5 h-5 ${(c.rating || 0) >= i ? (STAR_FILLS[c.rating] || 'text-amber-400') : 'text-zinc-300 dark:text-zinc-800'} fill-current"></i>`).join('')}
				</div>
			</div>
		`;
	}).join('');

	const linksHtml = (item.externalLinks || []).map((l) => `
		<a href="${escapeAttr(sanitizeUrl(l.url))}" target="_blank" rel="noopener noreferrer" class="flex items-center gap-1.5 text-indigo-500 dark:text-indigo-400 hover:text-white bg-indigo-100 dark:bg-indigo-500/10 px-4 py-2 rounded-full border border-indigo-200 dark:border-indigo-500/20 hover:bg-indigo-500 dark:hover:bg-indigo-500 transition-all text-sm font-bold">
			<i data-lucide="link" class="w-4 h-4"></i> ${escapeHtml(l.label || 'Link')}
		</a>
	`).join('');

	const tagsHtml = (item.tags || []).map((tag) => {
		const tagData = state.allTags?.[tag] || {};
		const color = /^#[0-9a-fA-F]{6}$/.test(tagData.color || '') ? tagData.color : '#e4e4e7';
		const desc = escapeHtml(tagData.description || '');
		const tagQuery = `"${tag.replace(/"/g, '')}"`;

		return `
			<button type="button"
				data-smart-filter-type="tag"
				data-smart-filter-val="${escapeAttr(tagQuery)}"
				class="relative group px-2.5 py-1 rounded-md text-[11px] font-bold text-zinc-800 shadow-sm border border-black/5 select-none cursor-pointer hover:opacity-80 transition-opacity"
				style="background-color: ${escapeAttr(color)}">
				${escapeHtml(tag)}
				${desc ? `
					<div class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-3 py-2 bg-zinc-900/90 backdrop-blur text-white text-xs font-medium rounded-lg opacity-0 group-hover:opacity-100 transition-all duration-200 pointer-events-none z-50 w-max max-w-[200px] text-center shadow-xl translate-y-2 group-hover:translate-y-0 text-balance leading-tight">
						${desc}
						<div class="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-zinc-900/90"></div>
					</div>
				` : ''}
			</button>`;
	}).join('');

	const showRatingBlock = isFieldVisible('rating') && item.rating;
	const showReviewBlock = isFieldVisible('review') && item.review;
	const safeItemId = escapeAttr(item.id);
	const releaseDisplay = formatDisplayDate(item.releaseDate, undefined, item.releaseDatePrecision);
	const startedDisplay = formatDisplayDate(item.startedAt);
	const completedDisplay = formatDisplayDate(item.completedAt);

	content.innerHTML = `
		<div class="media-${escapeAttr(getTypeSlug(safeType))} relative block lg:h-full lg:flex lg:flex-row">
			<div id="detailHeroContainer" class="sticky top-0 z-0 w-full h-[64dvh] lg:relative lg:z-auto lg:flex lg:flex-col lg:w-[45%] lg:h-full shrink-0 bg-zinc-950 lg:bg-zinc-100 lg:dark:bg-zinc-900 overflow-hidden lg:border-r border-zinc-200 dark:border-zinc-800">
				${coverUrl ? `
					<img src="${escapeAttr(coverUrl)}" aria-hidden="true" class="lg:hidden absolute inset-0 w-full h-full object-cover blur-2xl opacity-50 scale-110 pointer-events-none select-none">
					<img id="detailHeroImg" src="${escapeAttr(coverUrl)}" alt="${escapeAttr(item.title || 'Cover')}" class="w-full h-full lg:flex-1 lg:min-h-0 object-contain relative z-[1] lg:bg-zinc-50 lg:dark:bg-zinc-950/50 will-change-transform">
					<div class="lg:hidden absolute inset-x-0 bottom-0 h-24 z-[2] bg-gradient-to-t from-black/75 via-black/20 to-transparent pointer-events-none"></div>
				` : '<div class="w-full h-full lg:flex-1 lg:min-h-0 flex items-center justify-center text-zinc-400 dark:text-zinc-700 bg-zinc-100 dark:bg-zinc-900"><i data-lucide="image" class="w-24 h-24 opacity-20"></i></div>'}
				<div id="detailCoverShade" class="lg:hidden absolute inset-0 z-[3] bg-black pointer-events-none" style="opacity: 0;"></div>
				
				<div class="hidden lg:flex shrink-0 gap-3 p-4 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#0c0c0e]">
					<button type="button" id="detailEditBtn" class="flex-1 min-h-[44px] px-4 rounded-xl bg-zinc-900 dark:bg-white hover:bg-zinc-700 dark:hover:bg-zinc-200 text-white dark:text-black flex items-center justify-center gap-2 text-sm font-bold active:scale-95 transition-all">
						<i data-lucide="edit-3" class="w-4 h-4"></i> Edit
					</button>
					<button type="button" id="detailDeleteBtn" class="min-h-[44px] px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:border-red-500/40 hover:bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center gap-2 text-sm font-bold active:scale-95 transition-all">
						<i data-lucide="trash-2" class="w-4 h-4"></i> Delete
					</button>
				</div>
			</div>
			
			<div id="detailScrollPane" class="relative z-10 -mt-6 lg:mt-0 rounded-t-3xl lg:rounded-none shadow-[0_-14px_40px_rgba(0,0,0,0.65)] lg:shadow-none border-t border-zinc-200/80 dark:border-white/10 lg:border-t-0 lg:flex-1 lg:overflow-y-auto custom-scrollbar lg:h-full bg-white dark:bg-[#0c0c0e] pb-safe">
				<div class="flex lg:hidden flex-col pt-2.5 pb-2 px-3 border-b border-zinc-200/70 dark:border-zinc-800/80 bg-white/95 dark:bg-[#0c0c0e]/95 rounded-t-3xl">
					<div class="w-10 h-1 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto mb-2.5"></div>
					<div class="flex items-center justify-between gap-2">
						<button type="button" id="detailMobileNavPrev" onclick="window.navigateDetail(-1)" class="min-h-[40px] px-3 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 disabled:opacity-30 flex items-center gap-1 text-xs font-bold active:scale-95 transition-all">
							<i data-lucide="chevron-left" class="w-4 h-4"></i> Prev
						</button>
						<div class="flex items-center gap-2">
							<button type="button" id="detailMobileEditBtn" class="min-h-[40px] px-4 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-black flex items-center gap-1.5 text-xs font-black uppercase tracking-wider active:scale-95 transition-all">
								<i data-lucide="edit-3" class="w-3.5 h-3.5"></i> Edit
							</button>
							<button type="button" id="detailMobileDeleteBtn" class="min-h-[40px] px-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 flex items-center gap-1 text-xs font-bold active:scale-95 transition-all" aria-label="Delete Entry">
								<i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
							</button>
						</div>
						<button type="button" id="detailMobileNavNext" onclick="window.navigateDetail(1)" class="min-h-[40px] px-3 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 disabled:opacity-30 flex items-center gap-1 text-xs font-bold active:scale-95 transition-all">
							Next <i data-lucide="chevron-right" class="w-4 h-4"></i>
						</button>
					</div>
				</div>
				<div class="p-5 sm:p-10 pb-5 sm:pb-6 border-b border-zinc-100 dark:border-white/5 relative">
					${isFieldVisible('external_links') && linksHtml ? `<div class="sm:absolute sm:top-8 sm:right-16 sm:mr-6 flex flex-wrap gap-2 mb-4 sm:mb-0 z-20">${linksHtml}</div>` : ''}
					<div id="detailBadges" class="flex flex-wrap items-center gap-2 mb-4 sm:mt-12">${renderBadgesHtml(item)}</div>
					${isFieldVisible('tags') && tagsHtml ? `<div class="flex flex-wrap gap-1.5 mb-4">${tagsHtml}</div>` : ''}
					<h1 class="text-3xl sm:text-5xl md:text-6xl font-heading font-black text-zinc-900 dark:text-[var(--theme-col)] leading-tight sm:leading-none tracking-tight mb-2 drop-shadow-sm break-words">${escapeHtml(item.title || '')}</h1>
					${isFieldVisible('alternate_titles') && item.alternateTitles && item.alternateTitles.length ? `<h2 class="text-base sm:text-xl text-zinc-500 dark:text-zinc-400 font-bold mb-4 font-heading">${escapeHtml(item.alternateTitles.join(', '))}</h2>` : ''}
					<div class="flex flex-wrap gap-4 sm:gap-6 text-sm sm:text-base font-medium text-zinc-500 dark:text-zinc-400 mt-4">
						${isFieldVisible('authors') && authors.length ? `<div class="flex items-center gap-2"><i data-lucide="pen-tool" class="w-5 h-5 text-zinc-400 dark:text-zinc-600"></i> ${authHtml}</div>` : ''}
						${isFieldVisible('series') && item.series ? `<button type="button" data-smart-filter-type="series" data-smart-filter-val="${escapeAttr(item.series)}" class="bg-transparent border-none p-0 flex items-center gap-2 text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-300 cursor-pointer transition-colors"><i data-lucide="library" class="w-5 h-5"></i> ${escapeHtml(seriesText)}</button>` : ''}
						${isFieldVisible('universe') && item.universe ? `<button type="button" data-smart-filter-type="universe" data-smart-filter-val="${escapeAttr(item.universe)}" class="bg-transparent border-none p-0 flex items-center gap-2 text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 dark:hover:text-indigo-300 cursor-pointer transition-colors"><i data-lucide="globe" class="w-5 h-5"></i> ${escapeHtml(item.universe)}</button>` : ''}
						${isFieldVisible('release_date') && releaseDisplay ? `<div class="flex items-center gap-2 text-zinc-400"><i data-lucide="calendar" class="w-5 h-5"></i> ${releaseDisplay}</div>` : ''}
					</div>
					${renderTechStatsBar(item, isFieldVisible)}
				</div>
				<div class="p-5 sm:p-10 pt-5 sm:pt-6 space-y-6 sm:space-y-8">
					${(showRatingBlock || showReviewBlock) ? `
					<div class="bg-zinc-50 dark:bg-zinc-900/50 border border-[color:var(--theme-col)] rounded-2xl p-4 sm:p-6 relative flow-root min-h-[120px] sm:min-h-[160px]">
						 <h4 class="text-sm font-bold text-[var(--theme-col)] uppercase tracking-widest mb-4 opacity-100 flex items-center gap-2"><i data-lucide="message-square" class="w-4 h-4"></i> Review</h4>
						 ${showRatingBlock ? `
						 <div class="sm:float-right sm:ml-6 mb-4 sm:mb-2 flex flex-col items-center gap-1 bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-3 sm:p-4 rounded-xl shadow-lg">
							<span class="text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-widest">VERDICT</span>
							<span class="text-2xl sm:text-3xl font-heading font-black uppercase ${TEXT_COLORS[item.rating] || ''}">${escapeHtml(RATING_LABELS[item.rating] || '')}</span>
							<div class="flex gap-1 mt-1">
								${[1, 2, 3, 4].map((i) => `<i data-lucide="star" class="w-4 h-4 ${item.rating >= i ? (STAR_FILLS[item.rating] || 'text-amber-400') : 'text-zinc-300 dark:text-zinc-800'} fill-current"></i>`).join('')}
							</div>
							${isFieldVisible('reread_count') && item.rereadCount ? `<span class="text-[10px] text-zinc-500 mt-1">${escapeHtml(getRereadLabel(safeType, state.mediaTypeRegistry))} ${escapeHtml(item.rereadCount)}x</span>` : ''}
						 </div>` : ''}
						 
						 ${startedDisplay ? `<div class="text-sm text-zinc-500 mb-1 flex items-center gap-1.5"><i data-lucide="play" class="w-4 h-4"></i> Started ${startedDisplay}</div>` : ''}
						 ${isFieldVisible('completed_at') && completedDisplay ? `<div class="text-sm text-zinc-500 mb-3 flex items-center gap-1.5"><i data-lucide="calendar-check" class="w-4 h-4"></i> Completed ${completedDisplay}</div>` : ''}
						 ${showReviewBlock ? `
						 <div class="relative z-10 group/rev">
							<span id="detail-review-${safeItemId}" class="text-zinc-700 dark:text-zinc-300 leading-relaxed italic text-lg whitespace-pre-wrap font-serif line-clamp-6">${escapeHtml(item.review)}</span>
							<button type="button" id="btn-detail-review-${safeItemId}" data-toggle-expand-id="${safeItemId}" data-toggle-expand-type="detail-review" class="text-xs text-[var(--theme-col)] font-bold mt-2 hover:underline relative z-20 hidden">Read More</button>
						 </div>` : ''}
					</div>` : ''}

					<div id="detail-events-${safeItemId}" class="hidden"></div>

					${isFieldVisible('description') && item.description ? `
					<div class="bg-zinc-50 dark:bg-zinc-900/5 border border-[color:var(--theme-col)] rounded-xl p-6 group/desc">
						<h4 class="text-sm font-bold text-[var(--theme-col)] uppercase tracking-widest mb-4 opacity-100 flex items-center gap-2"><i data-lucide="align-left" class="w-4 h-4"></i> Synopsis</h4>
						<div id="detail-desc-${safeItemId}" class="text-zinc-600 dark:text-zinc-300 leading-relaxed text-lg font-light whitespace-pre-wrap line-clamp-6">${escapeHtml(item.description)}</div>
						<button type="button" id="btn-detail-desc-${safeItemId}" data-toggle-expand-id="${safeItemId}" data-toggle-expand-type="detail-desc" class="text-xs text-[var(--theme-col)] font-bold mt-2 hover:underline relative z-20 hidden">Read More</button>
					</div>` : ''}

					${isFieldVisible('notes') && item.notes ? `
					<div class="bg-zinc-50 dark:bg-zinc-900/5 border border-[color:var(--theme-col)] rounded-xl p-6 group/notes">
						<h4 class="text-xs font-bold text-[var(--theme-col)] uppercase tracking-widest mb-3 flex items-center gap-2"><i data-lucide="sticky-note" class="w-4 h-4"></i> Notes</h4>
						<div id="detail-notes-${safeItemId}" class="text-zinc-600 dark:text-zinc-400 leading-relaxed whitespace-pre-wrap font-mono text-sm line-clamp-6">${escapeHtml(item.notes)}</div>
						<button type="button" id="btn-detail-notes-${safeItemId}" data-toggle-expand-id="${safeItemId}" data-toggle-expand-type="detail-notes" class="text-xs text-[var(--theme-col)] font-bold mt-2 hover:underline relative z-20 hidden">Read More</button>
					</div>` : ''}

					${isFieldVisible('series_number') && item.children && item.children.length ? `
					<div class="bg-zinc-50 dark:bg-zinc-900/5 border border-[color:var(--theme-col)] rounded-xl p-6">
						<h3 class="text-xl font-heading font-bold text-[var(--theme-col)] mb-6 flex items-center gap-3"><i data-lucide="layers" class="w-6 h-6"></i> ${escapeHtml(childLabel)}</h3>
						<div class="flex flex-col gap-3">${childrenHtml}</div>
					</div>` : ''}
				</div>
			</div>
		</div>
	`;

	const editBtn = content.querySelector('#detailEditBtn');
	const deleteBtn = content.querySelector('#detailDeleteBtn');
	const mobileEditBtn = content.querySelector('#detailMobileEditBtn');
	const mobileDeleteBtn = content.querySelector('#detailMobileDeleteBtn');
	if (editBtn) editBtn.onclick = () => window.editFromDetail?.(item.id);
	if (deleteBtn) deleteBtn.onclick = () => window.deleteFromDetail?.(item.id);
	if (mobileEditBtn) mobileEditBtn.onclick = () => window.editFromDetail?.(item.id);
	if (mobileDeleteBtn) mobileDeleteBtn.onclick = () => window.deleteFromDetail?.(item.id);

	content.scrollTop = 0;
	content.onscroll = () => {
		if (window.innerWidth >= 1024) return;
		const hero = content.querySelector('#detailHeroContainer');
		const shade = content.querySelector('#detailCoverShade');
		const heroImg = content.querySelector('#detailHeroImg');
		if (!hero || !shade) return;
		const maxScroll = Math.max(1, hero.offsetHeight * 0.8);
		const progress = Math.min(1, Math.max(0, content.scrollTop / maxScroll));
		shade.style.opacity = (progress * 0.92).toFixed(3);
		if (heroImg) {
			const shiftY = Math.round(content.scrollTop * 0.22);
			const scale = (1 - progress * 0.06).toFixed(3);
			heroImg.style.transform = `translate3d(0, ${shiftY}px, 0) scale(${scale})`;
		}
	};

	bindDetailTouchSwipe();
	safeCreateIcons(content);

	setTimeout(() => {
		updateDetailTruncation(item.id);
		if (!state.appSettings?.disabledFeatures?.includes('calendar')) {
			const eventsContainer = document.getElementById(`detail-events-${item.id}`);
			loadItemEvents(item.id, eventsContainer);
		}
	}, 50);
}

/**
 * Updates truncation visibility for a specific item in detail view.
 * @param {string} id - Item ID
 */
export function updateDetailTruncation(id) {
	['detail-review', 'detail-desc', 'detail-notes'].forEach((key) => {
		checkOverflow(`${key}-${id}`, `btn-${key}-${id}`);
	});
}
