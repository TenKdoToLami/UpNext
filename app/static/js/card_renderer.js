/**
 * @fileoverview Card rendering logic for UpNext.
 * Generates HTML for media cards in grid and list views plus group cards,
 * with delegated click/keyboard interactions and full XSS escaping.
 * @module card_renderer
 */

import { state, isFieldVisible } from './state.js';
import {
	ICON_MAP, STATUS_ICON_MAP, STATUS_COLOR_MAP, TYPE_COLOR_MAP,
	RATING_LABELS, TEXT_COLORS, STAR_FILLS,
	getStatusLabel, getRereadLabel, getChildLabel, getTypeSlug
} from './constants.js';
import { escapeHtml, escapeAttr, resolveCoverUrl, sanitizeUrl, toggleExpand } from './dom_utils.js';
import { formatDisplayDate, formatDuration, renderStepProgressButton } from './format_utils.js';

let interactionsBound = false;

/**
 * Registers delegated click and keyboard listeners for rendered cards once.
 */
export function initCardInteractions() {
	if (interactionsBound || typeof document === 'undefined') return;
	interactionsBound = true;

	document.addEventListener('click', (event) => {
		const target = event.target;
		if (!(target instanceof Element)) return;

		const smartEl = target.closest('[data-smart-filter-type]');
		if (smartEl) {
			event.stopPropagation();
			const filterType = smartEl.getAttribute('data-smart-filter-type');
			const filterVal = smartEl.getAttribute('data-smart-filter-val') || '';
			if (window.smartFilter) {
				window.smartFilter(event, filterType, filterVal);
			}
			return;
		}

		const expandEl = target.closest('[data-toggle-expand-id]');
		if (expandEl) {
			event.stopPropagation();
			toggleExpand(
				expandEl.getAttribute('data-toggle-expand-id'),
				expandEl.getAttribute('data-toggle-expand-type')
			);
			return;
		}

		const stepEl = target.closest('[data-step-progress-id]');
		if (stepEl) {
			event.stopPropagation();
			window.stepProgress?.(stepEl.getAttribute('data-step-progress-id'));
			return;
		}

		if (target.closest('[data-stop-prop]')) {
			event.stopPropagation();
			return;
		}

		const groupEl = target.closest('[data-group-type]');
		if (groupEl) {
			const groupType = groupEl.getAttribute('data-group-type');
			const groupName = groupEl.getAttribute('data-group-name') || '';
			if (window.applyGroupFilter) {
				window.applyGroupFilter(groupType, groupName);
			}
			return;
		}

		const cardEl = target.closest('[data-item-id]');
		if (cardEl && window.openDetail) {
			window.openDetail(cardEl.getAttribute('data-item-id'));
		}
	});

	document.addEventListener('keydown', (event) => {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		const target = event.target;
		if (!(target instanceof Element)) return;
		if (target.closest('button, a, input, select, textarea')) return;

		const groupEl = target.closest('[data-group-type]');
		if (groupEl) {
			event.preventDefault();
			const groupType = groupEl.getAttribute('data-group-type');
			const groupName = groupEl.getAttribute('data-group-name') || '';
			if (window.applyGroupFilter) {
				window.applyGroupFilter(groupType, groupName);
			}
			return;
		}

		const cardEl = target.closest('[data-item-id]');
		if (cardEl && window.openDetail) {
			event.preventDefault();
			window.openDetail(cardEl.getAttribute('data-item-id'));
		}
	});
}

/**
 * Resolves a cover image path safely.
 * @param {string|null|undefined} coverUrl
 * @returns {string|null}
 */
function resolveCoverSrc(coverUrl) {
	return resolveCoverUrl(coverUrl) || null;
}

/**
 * Pre-rendered inline SVG for star icons to avoid expensive Lucide createIcons() calls.
 * @param {string} sizeClass - Tailwind size class (e.g., 'w-4 h-4')
 * @param {string} colorClass - Tailwind color/fill class
 * @returns {string} Inline SVG string
 */
function starSvg(sizeClass, colorClass) {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="${sizeClass} ${colorClass}"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`;
}

/**
 * Generates HTML for the authors list with smart filter buttons.
 * @param {Array<string>} authors - List of authors/studios.
 * @param {string} [extraClass=''] - Additional CSS classes.
 * @returns {string} HTML string.
 */
function getAuthorsHtml(authors, extraClass = '') {
	if (!authors || !authors.length) return '<span class="italic text-zinc-400 dark:text-white/40">Unknown</span>';
	return authors.map((a) => `
		<button type="button"
			data-smart-filter-type="author"
			data-smart-filter-val="${escapeAttr(a)}"
			class="bg-transparent border-none p-0 hover:text-zinc-900 dark:hover:text-white underline decoration-zinc-300 dark:decoration-white/20 underline-offset-2 hover:decoration-zinc-900 dark:hover:decoration-white transition-all cursor-pointer relative z-50 inline ${extraClass}">${escapeHtml(a)}</button>
	`).join(', ');
}

/**
 * Calculates and generates the synopsis block for a card.
 * @param {Object} item - The media item.
 * @param {Array<string>} authors - List of authors.
 * @returns {string} HTML string for the synopsis or empty string.
 */
function getSynopsisBlockHtml(item, authors) {
	if (!isFieldVisible('description') || !item.description) return '';
	let availableLines = 2;
	if (!authors || !authors.length) availableLines += 1;
	if (!item.universe) availableLines += 1;
	if (!item.series) availableLines += 1;

	return `<div style="-webkit-line-clamp: ${availableLines}; display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden;" class="text-xs leading-5 text-zinc-500 dark:text-zinc-400 flex-1 min-h-0 border-t border-zinc-100 dark:border-white/5 pt-2 mt-2">${escapeHtml(item.description)}</div>`;
}

/**
 * Generates HTML for technical stats bar based on media type.
 * @param {Object} item - The media item.
 * @returns {string} HTML string for stats row.
 */
function getTechStatsHtml(item) {
	if (!isFieldVisible('technical_stats')) return '';

	const type = item.type;
	const stats = [];

	if (['Anime', 'Series'].includes(type)) {
		if (item.volumeCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="layers" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.volumeCount)} seasons</span>`);
		if (item.episodeCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="tv" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.episodeCount)} ep</span>`);
		if (item.avgDurationMinutes) {
			const totalMins = item.episodeCount ? item.episodeCount * item.avgDurationMinutes : item.avgDurationMinutes;
			stats.push(`<span class="flex items-center gap-1"><i data-lucide="clock" class="w-3.5 h-3.5 opacity-60"></i> ~${escapeHtml(formatDuration(totalMins))}</span>`);
		}
	} else if (type === 'Book') {
		if (item.volumeCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="layers" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.volumeCount)} vol</span>`);
		if (item.chapterCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="bookmark" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.chapterCount)} ch</span>`);
		if (item.pageCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="file" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(Number(item.pageCount).toLocaleString())} pg</span>`);
		if (item.wordCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="file-text" class="w-3.5 h-3.5 opacity-60"></i> ~${escapeHtml(Number(item.wordCount).toLocaleString())} words</span>`);
	} else if (type === 'Manga') {
		if (item.volumeCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="layers" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.volumeCount)} vol</span>`);
		if (item.chapterCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="bookmark" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.chapterCount)} ch</span>`);
	} else if (type === 'Movie') {
		if (item.avgDurationMinutes) stats.push(`<span class="flex items-center gap-1"><i data-lucide="clock" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(formatDuration(item.avgDurationMinutes))}</span>`);
	} else if (type === 'Podcast') {
		if (item.volumeCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="layers" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.volumeCount)} seasons</span>`);
		if (item.episodeCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="mic" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.episodeCount)} ep</span>`);
		if (item.avgDurationMinutes) {
			const totalMins = item.episodeCount ? item.episodeCount * item.avgDurationMinutes : item.avgDurationMinutes;
			stats.push(`<span class="flex items-center gap-1"><i data-lucide="clock" class="w-3.5 h-3.5 opacity-60"></i> ~${escapeHtml(formatDuration(totalMins))}</span>`);
		}
	} else if (type === 'Audiobook') {
		if (item.volumeCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="layers" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.volumeCount)} parts</span>`);
		if (item.chapterCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="bookmark" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.chapterCount)} ch</span>`);
		if (item.avgDurationMinutes) stats.push(`<span class="flex items-center gap-1"><i data-lucide="clock" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(formatDuration(item.avgDurationMinutes))}</span>`);
	} else if (type === 'Game') {
		if (item.volumeCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="layers" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.volumeCount)} DLC</span>`);
		if (item.avgDurationMinutes) stats.push(`<span class="flex items-center gap-1"><i data-lucide="clock" class="w-3.5 h-3.5 opacity-60"></i> ~${escapeHtml(formatDuration(item.avgDurationMinutes))}</span>`);
	} else if (type === 'Visual Novel') {
		if (item.volumeCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="layers" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.volumeCount)} routes</span>`);
		if (item.avgDurationMinutes) stats.push(`<span class="flex items-center gap-1"><i data-lucide="clock" class="w-3.5 h-3.5 opacity-60"></i> ~${escapeHtml(formatDuration(item.avgDurationMinutes))}</span>`);
	} else if (type === 'Board Game') {
		if (item.volumeCount) stats.push(`<span class="flex items-center gap-1"><i data-lucide="layers" class="w-3.5 h-3.5 opacity-60"></i> ${escapeHtml(item.volumeCount)} exp</span>`);
		if (item.avgDurationMinutes) stats.push(`<span class="flex items-center gap-1"><i data-lucide="clock" class="w-3.5 h-3.5 opacity-60"></i> ~${escapeHtml(formatDuration(item.avgDurationMinutes))}</span>`);
	}

	if (stats.length === 0) return '';
	return `<div class="flex flex-wrap gap-3 text-xs text-zinc-500 dark:text-zinc-400 mt-1">${stats.join('')}</div>`;
}

/**
 * Generates the complete HTML string for a single media card.
 * Supports both grid and list view modes.
 * @param {Object} item - The media item to render.
 * @returns {string} The generated HTML string.
 */
export function generateCardHtml(item) {
	initCardInteractions();

	const safeType = item.type || 'Book';
	const mediaClass = `media-${escapeAttr(getTypeSlug(safeType))}`;
	const typeColorEntry = TYPE_COLOR_MAP[safeType] || TYPE_COLOR_MAP.Book || 'text-zinc-400';
	const authors = item.authors || (item.author ? [item.author] : []);
	const authorsHtml = getAuthorsHtml(authors);
	const showRating = item.status !== 'Planning'
		&& item.rating
		&& isFieldVisible('rating');
	const showVerdictBadge = item.status !== 'Planning'
		&& item.rating
		&& isFieldVisible('verdict');

	let verdictHtml = '';
	if (showVerdictBadge) {
		const colorCls = TEXT_COLORS[item.rating] || '';
		const labelTxt = RATING_LABELS[item.rating] || '';
		verdictHtml = `<span class="text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-md backdrop-blur-md shadow-xl ${colorCls}">${escapeHtml(labelTxt)}</span>`;
	}

	const coverSrc = resolveCoverSrc(item.coverUrl);
	const thumbSrc = resolveCoverSrc(item.coverThumbUrl || item.coverUrl);
	const coverDimAttrs = (item.coverWidth && item.coverHeight)
		? ` width="${escapeAttr(item.coverWidth)}" height="${escapeAttr(item.coverHeight)}"`
		: '';
	const coverHtml = thumbSrc
		? `<img src="${escapeAttr(thumbSrc)}" loading="lazy"${coverDimAttrs} alt="${escapeAttr(item.title || 'Cover')}" class="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105">`
		: `<div class="w-full h-full flex items-center justify-center text-zinc-400 dark:text-zinc-700 bg-zinc-100 dark:bg-zinc-900"><i data-lucide="image" class="w-10 h-10 opacity-30"></i></div>`;

	let progressHtml = '';
	if (item.progress) {
		progressHtml = `<div class="absolute top-3 right-3 z-20 flex flex-col items-end gap-1 pointer-events-none">
					<div class="bg-transparent backdrop-blur-md px-2 py-1 rounded-md border border-amber-500/30 shadow-lg flex items-center gap-1.5">
						<div class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></div>
						<span class="text-[10px] font-bold text-amber-600 dark:text-amber-300 drop-shadow-md dark:[text-shadow:0_1px_3px_rgba(0,0,0,0.9)] truncate max-w-[80px]">${escapeHtml(item.progress)}</span>
					</div>
					${renderStepProgressButton(item)}
				</div>`;
	}

	const hiddenBadge = item.isHidden
		? `<span class="media-badge !border-[var(--col-hidden)] !text-[var(--col-hidden)] px-2 py-1 rounded text-[10px] font-black uppercase tracking-wider shadow-lg backdrop-blur-md whitespace-nowrap">HIDDEN</span>`
		: '';

	const statusIcon = STATUS_ICON_MAP[item.status] || 'circle';
	const displayStatus = getStatusLabel(item.status, safeType, state.mediaTypeRegistry);
	const statusColorCls = STATUS_COLOR_MAP[item.status] || 'text-zinc-400';
	const statusBadge = `<span class="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider ${statusColorCls} !bg-transparent !border-none backdrop-blur-md whitespace-nowrap px-2.5 py-1 rounded-md"><i data-lucide="${statusIcon}" class="w-3 h-3"></i> ${escapeHtml(displayStatus)}</span>`;

	let iconColorClass = 'text-zinc-600 dark:text-white bg-white/80 dark:bg-black/60 border-white/20 dark:border-white/10';
	if (safeType === 'Anime') iconColorClass = 'text-white bg-violet-600 border-violet-400';
	if (safeType === 'Manga') iconColorClass = 'text-white bg-pink-600 border-pink-400';
	if (safeType === 'Book') iconColorClass = 'text-white bg-blue-600 border-blue-400';
	if (safeType === 'Movie') iconColorClass = 'text-white bg-red-600 border-red-400';
	if (safeType === 'Series') iconColorClass = 'text-white bg-amber-600 border-amber-400';
	if (safeType === 'Game') iconColorClass = 'text-white bg-emerald-600 border-emerald-400';
	if (safeType === 'Visual Novel') iconColorClass = 'text-white bg-cyan-600 border-cyan-400';
	if (safeType === 'Board Game') iconColorClass = 'text-white bg-orange-600 border-orange-400';
	if (safeType === 'Podcast') iconColorClass = 'text-white bg-indigo-600 border-indigo-400';
	if (safeType === 'Audiobook') iconColorClass = 'text-white bg-teal-600 border-teal-400';

	const seriesDisplayText = item.seriesNumber ? `${item.series} #${item.seriesNumber}` : (item.series || '');
	const safeItemId = escapeAttr(item.id);
	const safeTitle = escapeHtml(item.title || '');

	if (state.viewMode === 'grid') {
		const badgeOverlay = `
			<div class="absolute bottom-0 left-0 right-0 p-3 flex flex-col justify-end z-20 pointer-events-none">
				<div class="flex flex-wrap items-end justify-between mb-1.5 gap-y-1">
					<div class="flex flex-wrap gap-2 items-center">${statusBadge} ${item.isHidden ? `<i data-lucide="eye-off" class="w-4 h-4 text-[var(--col-hidden)] drop-shadow-md" title="Hidden"></i>` : ''}</div>
					${verdictHtml}
				</div>
				${!state.showDetails ? `<h3 class="font-heading font-bold text-lg leading-tight line-clamp-2 drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)] text-white dark:text-[var(--theme-col)] transition-colors">${safeTitle}</h3>` : ''}
			</div>
			<div class="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent opacity-100 pointer-events-none"></div>
		`;

		let detailBlock = '';
		if (state.showDetails) {
			detailBlock = `
				 <div class="p-4 pt-5 bg-white dark:bg-zinc-900 border-t border-zinc-100 dark:border-white/5 flex flex-col relative z-20 pointer-events-auto h-[12rem] overflow-hidden">
					 <h3 class="font-heading font-bold text-2xl leading-[1.2] line-clamp-2 text-[var(--theme-col)] transition-colors mb-1.5 shrink-0">${safeTitle}</h3>
					 <div class="flex flex-col gap-0.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 shrink-0">
						  ${isFieldVisible('authors') && authors.length ? `<div class="text-zinc-600 dark:text-zinc-300 line-clamp-2 block"><i data-lucide="pen-tool" class="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 inline-block mr-1.5 align-text-bottom pointer-events-none"></i>${authorsHtml}</div>` : ''}
						  ${isFieldVisible('universe') && item.universe ? `<button type="button" data-smart-filter-type="universe" data-smart-filter-val="${escapeAttr(item.universe)}" class="bg-transparent border-none p-0 flex items-center gap-1.5 truncate text-indigo-500 dark:text-indigo-300 cursor-pointer hover:text-indigo-700 dark:hover:text-indigo-200 transition-colors z-30 max-w-full"><i data-lucide="globe" class="w-3.5 h-3.5 opacity-50 pointer-events-none shrink-0"></i> <span class="truncate">${escapeHtml(item.universe)}</span></button>` : ''}
						  ${isFieldVisible('series') && item.series ? `<button type="button" data-smart-filter-type="series" data-smart-filter-val="${escapeAttr(item.series)}" class="bg-transparent border-none p-0 flex items-center gap-1.5 truncate text-emerald-600 dark:text-emerald-300 cursor-pointer hover:text-emerald-700 dark:hover:text-emerald-200 transition-colors z-30 max-w-full"><i data-lucide="library" class="w-3.5 h-3.5 opacity-50 pointer-events-none shrink-0"></i> <span class="truncate">${escapeHtml(seriesDisplayText)}</span></button>` : ''}
					 </div>
					 ${getTechStatsHtml(item)}
					 ${getSynopsisBlockHtml(item, authors)}
				 </div>`;
		}

		return `
			 <div data-item-id="${safeItemId}" role="button" tabindex="0" class="group relative h-auto rounded-xl overflow-hidden cursor-pointer media-card ${mediaClass} bg-white dark:bg-zinc-900 flex flex-col shadow-lg outline-none focus:ring-4 focus:ring-indigo-500/50">
				 <div class="relative w-full aspect-[2/3] overflow-hidden bg-zinc-100 dark:bg-zinc-950 pointer-events-none">
					 ${coverHtml}
					 ${isFieldVisible('progress') ? progressHtml : ''}
					 <div class="absolute top-2.5 left-2.5 z-30 p-2 rounded-lg border shadow-xl ${iconColorClass} pointer-events-none">
						 <i data-lucide="${ICON_MAP[safeType] || 'book'}" class="w-5 h-5"></i>
					 </div>
					 ${badgeOverlay}
				 </div>
				 ${detailBlock}
			 </div>`;
	}

	// LIST VIEW (Expanded or compact)
	if (state.showDetails) {
		let childrenListHtml = '';
		if (isFieldVisible('series_number') && item.children && item.children.length) {
			const isBookType = ['Book', 'Manga'].includes(safeType);
			childrenListHtml = item.children.map((c) => {
				let stars = '';
				for (let i = 1; i <= 4; i++) {
					stars += starSvg('w-4 h-4', (c.rating || 0) >= i ? (STAR_FILLS[c.rating] || 'text-amber-400') : 'text-zinc-400 dark:text-zinc-700');
				}

				let statsText = '';
				if (c.hasDetails && isFieldVisible('technical_stats')) {
					if (isBookType && c.chapters) {
						const totalWords = c.chapters * (c.avgWords || 0);
						statsText = `${c.chapters} ch`;
						if (totalWords) statsText += ` • ~${totalWords.toLocaleString()} words (~${(c.avgWords || 0).toLocaleString()}/ch)`;
					} else if (!isBookType && c.episodes) {
						const totalDur = c.episodes * (c.duration || 20);
						statsText = `${c.episodes} ep • ~${formatDuration(totalDur)} (~${c.duration || 20}m/ep)`;
					}
				}

				return `<div class="flex items-center justify-between bg-zinc-50 dark:bg-zinc-800/50 p-3 rounded-lg border border-zinc-200 dark:border-zinc-700/50 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors w-full">
								<div class="flex flex-col gap-0.5">
									<span class="text-sm text-zinc-700 dark:text-zinc-300 font-bold tracking-wide">${escapeHtml(c.title || '')}</span>
									${statsText ? `<span class="text-xs text-zinc-500">${escapeHtml(statsText)}</span>` : ''}
								</div>
								<div class="flex gap-1">${stars}</div>
							</div>`;
			}).join('');
			childrenListHtml = `<div class="flex flex-col gap-2 w-full mt-2">${childrenListHtml}</div>`;
		}

		const detailedLinksHtml = (isFieldVisible('external_links') && item.externalLinks && item.externalLinks.length)
			? `<div class="flex flex-wrap gap-2 mt-3 justify-center">
							 ${item.externalLinks.map((l) => `<a href="${escapeAttr(sanitizeUrl(l.url))}" target="_blank" rel="noopener noreferrer" data-stop-prop="true" class="px-3 py-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-xs text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 flex items-center gap-1 transition-colors"><i data-lucide="link" class="w-3 h-3"></i> ${escapeHtml(l.label || 'Link')}</a>`).join('')}
							</div>`
			: '';

		const detailCover = coverSrc
			? `<img src="${escapeAttr(coverSrc)}" loading="lazy"${coverDimAttrs} alt="${escapeAttr(item.title || 'Cover')}" class="w-full h-full object-contain rounded-lg shadow-xl">`
			: `<div class="w-full h-full flex items-center justify-center text-zinc-500 dark:text-zinc-700 bg-zinc-100 dark:bg-zinc-800 rounded-lg"><i data-lucide="image" class="w-12 h-12 opacity-30"></i></div>`;

		const releaseDisplay = formatDisplayDate(item.releaseDate, undefined, item.releaseDatePrecision);
		const startedDisplay = formatDisplayDate(item.startedAt);
		const completedDisplay = formatDisplayDate(item.completedAt);

		return `
			 <div data-item-id="${safeItemId}" role="button" tabindex="0" class="group bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden media-card list-card-mode ${mediaClass} hover:border-[var(--theme-col)] transition-all shadow-lg p-6 cursor-pointer outline-none focus:ring-4 focus:ring-indigo-500/50">
					  <div class="flex flex-col md:flex-row gap-8">

						   <div class="w-full md:w-52 shrink-0 flex flex-col">
							   <div class="w-full aspect-[2/3] bg-zinc-100 dark:bg-zinc-950 rounded-lg border border-zinc-200 dark:border-white/5 relative flex items-center justify-center overflow-hidden">
								   ${detailCover}
									<div class="absolute top-2 left-2 z-20 p-1.5 rounded-md border shadow-lg ${iconColorClass}">
									   <i data-lucide="${ICON_MAP[safeType] || 'book'}" class="w-4 h-4"></i>
								   </div>
								   ${item.isHidden ? `<div class="absolute top-2 right-2 z-20 bg-[var(--col-hidden)] text-white px-2 py-1 rounded text-[10px] font-black tracking-wider shadow-lg">HIDDEN</div>` : ''}
							   </div>
								${detailedLinksHtml}
						   </div>

						   <div class="flex-1 flex flex-col gap-5">
							   <div class="flex flex-col gap-1 border-b border-zinc-200 dark:border-zinc-800 pb-4">
								   <div class="flex justify-between items-start gap-3">
									  <h3 class="text-3xl font-heading font-black text-zinc-800 dark:text-[var(--theme-col)] transition-colors">${safeTitle}</h3>
									   <div class="flex gap-2 shrink-0">${statusBadge} ${hiddenBadge}</div>
								   </div>

								   <div class="flex flex-wrap gap-4 text-sm font-medium text-zinc-500 dark:text-zinc-400 mt-1">
									   ${isFieldVisible('authors') && authors.length ? `<span data-stop-prop="true" class="flex items-center gap-1.5 cursor-auto"><i data-lucide="pen-tool" class="w-4 h-4 text-zinc-400 dark:text-zinc-600"></i> ${authorsHtml}</span>` : ''}
									   ${isFieldVisible('series') && item.series ? `<button type="button" data-smart-filter-type="series" data-smart-filter-val="${escapeAttr(item.series)}" class="bg-transparent border-none p-0 text-emerald-500 dark:text-emerald-400/90 flex items-center gap-1.5 cursor-pointer hover:underline"><i data-lucide="library" class="w-4 h-4"></i> ${escapeHtml(seriesDisplayText)}</button>` : ''}
									   ${isFieldVisible('universe') && item.universe ? `<button type="button" data-smart-filter-type="universe" data-smart-filter-val="${escapeAttr(item.universe)}" class="bg-transparent border-none p-0 text-indigo-500 dark:text-indigo-400/90 flex items-center gap-1.5 cursor-pointer hover:underline"><i data-lucide="globe" class="w-4 h-4"></i> ${escapeHtml(item.universe)}</button>` : ''}
									   ${isFieldVisible('release_date') && releaseDisplay ? `<span class="flex items-center gap-1.5 text-zinc-400"><i data-lucide="calendar" class="w-4 h-4"></i> ${releaseDisplay}</span>` : ''}
								   </div>
								   ${getTechStatsHtml(item)}

								   ${isFieldVisible('description') && item.description ? `
								   <div class="text-zinc-600 dark:text-zinc-400 text-sm mt-3 leading-relaxed group/desc relative" data-stop-prop="true">
										<div class="text-[10px] font-bold text-zinc-800 dark:text-[var(--theme-col)] uppercase tracking-wider mb-1 opacity-70">Synopsis</div>
									   <div id="desc-${safeItemId}" class="line-clamp-3 whitespace-pre-wrap">${escapeHtml(item.description)}</div>
										<button type="button" id="btn-desc-${safeItemId}" data-toggle-expand-id="${safeItemId}" data-toggle-expand-type="desc" class="text-xs text-[var(--theme-col)] font-bold mt-1 hover:underline relative z-50 hidden">Read More</button>
								   </div>` : ''}

								   ${isFieldVisible('notes') && item.notes ? `
								   <div class="text-zinc-600 dark:text-zinc-400 text-sm mt-3 leading-relaxed group/notes relative" data-stop-prop="true">
									   <div class="text-[10px] font-bold text-zinc-800 dark:text-[var(--theme-col)] uppercase tracking-wider mb-1 opacity-70">Notes</div>
										<div id="list-notes-${safeItemId}" class="line-clamp-3 whitespace-pre-wrap">${escapeHtml(item.notes)}</div>
										<button type="button" id="btn-list-notes-${safeItemId}" data-toggle-expand-id="${safeItemId}" data-toggle-expand-type="list-notes" class="text-xs text-[var(--theme-col)] font-bold mt-1 hover:underline relative z-50 hidden">Read More</button>
									</div>` : ''}

							   </div>

							   ${(showRating || (isFieldVisible('review') && item.review)) ? `
								<div class="bg-zinc-100 dark:bg-black/20 border border-zinc-200 dark:border-white/5 rounded-xl p-5 clearfix">
								   ${showRating ? `
									<div class="float-left mr-6 mb-2 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-xl p-4 flex flex-col items-center gap-1 shadow-lg">
									   <div class="text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-widest">Verdict</div>
									   <div class="text-4xl font-heading font-black uppercase ${TEXT_COLORS[item.rating] || ''}">${escapeHtml(RATING_LABELS[item.rating] || '')}</div>
									   <div class="flex gap-1 mt-1">
											${[1, 2, 3, 4].map((i) => starSvg('w-4 h-4', item.rating >= i ? (STAR_FILLS[item.rating] || 'text-amber-400') : 'text-zinc-300 dark:text-zinc-800')).join('')}
									   </div>
									   ${isFieldVisible('reread_count') && item.rereadCount ? `<div class="text-[10px] text-zinc-500 mt-1">${escapeHtml(getRereadLabel(safeType, state.mediaTypeRegistry))} ${escapeHtml(item.rereadCount)}x</div>` : ''}
								   </div>` : ''}

									${startedDisplay ? `<div class="text-xs text-zinc-500 mb-1 flex items-center gap-1"><i data-lucide="play" class="w-3.5 h-3.5"></i> Started ${startedDisplay}</div>` : ''}
									${isFieldVisible('completed_at') && completedDisplay ? `<div class="text-xs text-zinc-500 mb-2 flex items-center gap-1"><i data-lucide="calendar-check" class="w-3.5 h-3.5"></i> Completed ${completedDisplay}</div>` : ''}
									${isFieldVisible('review') && item.review ? `
									<div class="text-zinc-700 dark:text-zinc-300 italic text-xs leading-relaxed relative" data-stop-prop="true">
									   <div id="review-${safeItemId}" class="line-clamp-3 whitespace-pre-wrap"><i data-lucide="quote" class="inline w-3 h-3 text-zinc-400 dark:text-zinc-600 mr-1 align-top"></i>${escapeHtml(item.review)}</div>
										<button type="button" id="btn-review-${safeItemId}" data-toggle-expand-id="${safeItemId}" data-toggle-expand-type="review" class="text-xs text-[var(--theme-col)] font-bold ml-1 hover:underline relative z-50 hidden">Read More</button>
									</div>` : ''}
								</div>` : ''}

								${childrenListHtml ? `
								<div data-stop-prop="true">
								   <h4 class="text-xs font-bold text-zinc-800 dark:text-[var(--theme-col)] uppercase tracking-widest mb-3 flex items-center gap-2"><i data-lucide="layers" class="w-4 h-4"></i> ${escapeHtml(getChildLabel(safeType, state.mediaTypeRegistry))}</h4>
								   ${childrenListHtml}
								</div>` : ''}

								 ${isFieldVisible('progress') && item.progress ? `<div class="mt-auto pt-2 flex items-center gap-1"><div class="text-xs font-mono text-amber-600 dark:text-amber-500 bg-amber-500/10 border border-amber-500/20 rounded px-2 py-1 inline-block">Progress: ${escapeHtml(item.progress)}</div>${renderStepProgressButton(item)}</div>` : ''}
						   </div>
					  </div>
				 </div>
		 `;
	}

	// Condensed List View
	const themeColorClass = typeColorEntry.split(' ')[0];

	return `
		<div data-item-id="${safeItemId}" role="button" tabindex="0" class="group flex items-center justify-between gap-4 p-4 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800/80 rounded-xl hover:border-[var(--theme-col)] hover:bg-zinc-50 dark:hover:bg-zinc-800/80 cursor-pointer shadow-sm mb-3 media-card list-card-mode ${mediaClass} outline-none focus:ring-4 focus:ring-indigo-500/50">
			<div class="flex items-center gap-5 flex-1 min-w-0">
				<div class="w-14 h-20 md:w-16 md:h-24 shrink-0 relative overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-white/10 shadow-lg">
					${coverHtml}
					${item.isHidden ? `<div class="absolute inset-0 bg-black/50 flex items-center justify-center"><i data-lucide="eye-off" class="w-6 h-6 text-white/70"></i></div>` : ''}
				</div>

				<div class="flex flex-col gap-1.5 min-w-0 flex-1">
					<div class="flex items-center gap-2">
						<h3 class="font-heading font-black text-lg md:text-xl ${themeColorClass} transition-colors truncate leading-tight">${safeTitle}</h3>
						${item.isHidden ? `<i data-lucide="eye-off" class="w-4 h-4 text-[var(--col-hidden)] shrink-0" title="Hidden"></i>` : ''}
					</div>

					<div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
						<div class="flex items-center gap-1.5 shrink-0 px-2 py-0.5 ${typeColorEntry} backdrop-blur-md shadow-md">
							<i data-lucide="${ICON_MAP[safeType] || 'book'}" class="w-3.5 h-3.5"></i>
							<span class="font-bold uppercase tracking-wide text-[9px]">${escapeHtml(safeType)}</span>
						</div>

						${isFieldVisible('series') && item.series ? `<button type="button" data-smart-filter-type="series" data-smart-filter-val="${escapeAttr(item.series)}" class="bg-transparent border-none p-0 flex items-center gap-1 text-emerald-600 dark:text-emerald-400/90 hover:text-emerald-500 dark:hover:text-emerald-300 transition-colors cursor-pointer truncate"><i data-lucide="library" class="w-3.5 h-3.5 opacity-70"></i> <span class="truncate max-w-[150px] md:max-w-[200px]">${escapeHtml(seriesDisplayText)}</span></button>` : ''}
						${isFieldVisible('universe') && item.universe ? `<button type="button" data-smart-filter-type="universe" data-smart-filter-val="${escapeAttr(item.universe)}" class="bg-transparent border-none p-0 flex items-center gap-1 text-indigo-600 dark:text-indigo-400/90 hover:text-indigo-500 dark:hover:text-indigo-300 transition-colors cursor-pointer truncate"><i data-lucide="globe" class="w-3.5 h-3.5 opacity-70"></i> <span class="truncate max-w-[150px]">${escapeHtml(item.universe)}</span></button>` : ''}
					</div>

					<div class="flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-500">
						${isFieldVisible('authors') ? (authors.length ? `<span class="flex items-center gap-1 hover:text-zinc-800 dark:hover:text-zinc-300 transition-colors cursor-pointer" data-stop-prop="true"><i data-lucide="pen-tool" class="w-3 h-3 opacity-50"></i> ${authorsHtml}</span>` : '<span class="italic text-zinc-500">No Author/Studio</span>') : ''}
					</div>
				</div>
			</div>

			<div class="flex flex-col items-center gap-1 shrink-0 relative z-10 pl-2 ml-auto">
				<div class="hidden sm:block">${statusBadge}</div>

				${showRating ? `
				<div class="w-auto flex justify-center">
					<span class="text-[10px] md:text-xs font-black uppercase tracking-wider px-2 py-1 rounded backdrop-blur-md shadow-lg ${TEXT_COLORS[item.rating] || ''} min-w-[70px] text-center whitespace-nowrap">${escapeHtml(RATING_LABELS[item.rating] || '')}</span>
				</div>` : '<div class="hidden md:block w-20"></div>'}

				${isFieldVisible('progress') && item.progress ? `
					<div class="flex items-center gap-1 justify-center">
						<span class="text-xs font-mono font-bold text-amber-600 dark:text-amber-500 whitespace-nowrap bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">${escapeHtml(item.progress)}</span>
						${renderStepProgressButton(item)}
					</div>` : ''}
			</div>
		</div>`;
}

/**
 * Helper to render a collage of cover images for groups.
 * @param {Array<string>} covers - Array of cover filenames
 * @returns {string} HTML string
 */
function renderCoversCollage(covers) {
	const validCovers = (covers || []).map((c) => resolveCoverSrc(c)).filter(Boolean);
	if (validCovers.length === 0) {
		return `<div class="w-full h-full flex items-center justify-center text-zinc-400 dark:text-zinc-700 bg-zinc-100 dark:bg-zinc-900"><i data-lucide="folder-tree" class="w-10 h-10 opacity-30"></i></div>`;
	}
	const src = (i) => escapeAttr(validCovers[i]);
	if (validCovers.length === 1) {
		return `<img src="${src(0)}" loading="lazy" alt="Group cover" class="w-full h-full min-w-0 min-h-0 object-cover">`;
	}
	if (validCovers.length === 2) {
		return `
			<div class="flex w-full h-full min-w-0 min-h-0">
				<img src="${src(0)}" loading="lazy" alt="Group cover" class="w-1/2 h-full min-w-0 min-h-0 object-cover border-r border-black/20 dark:border-white/10">
				<img src="${src(1)}" loading="lazy" alt="Group cover" class="w-1/2 h-full min-w-0 min-h-0 object-cover">
			</div>
		`;
	}
	if (validCovers.length === 3) {
		return `
			<div class="flex w-full h-full min-w-0 min-h-0">
				<div class="flex flex-col w-1/2 h-full min-w-0 min-h-0 border-r border-black/20 dark:border-white/10">
					<img src="${src(0)}" loading="lazy" alt="Group cover" class="w-full h-1/2 min-w-0 min-h-0 object-cover border-b border-black/20 dark:border-white/10">
					<img src="${src(1)}" loading="lazy" alt="Group cover" class="w-full h-1/2 min-w-0 min-h-0 object-cover">
				</div>
				<div class="w-1/2 h-full min-w-0 min-h-0">
					<img src="${src(2)}" loading="lazy" alt="Group cover" class="w-full h-full min-w-0 min-h-0 object-cover">
				</div>
			</div>
		`;
	}
	return `
		<div class="grid grid-cols-2 grid-rows-2 w-full h-full min-w-0 min-h-0">
			<img src="${src(0)}" loading="lazy" alt="Group cover" class="w-full h-full min-w-0 min-h-0 object-cover border-r border-b border-black/20 dark:border-white/10">
			<img src="${src(1)}" loading="lazy" alt="Group cover" class="w-full h-full min-w-0 min-h-0 object-cover border-b border-black/20 dark:border-white/10">
			<img src="${src(2)}" loading="lazy" alt="Group cover" class="w-full h-full min-w-0 min-h-0 object-cover border-r border-black/20 dark:border-white/10">
			<img src="${src(3)}" loading="lazy" alt="Group cover" class="w-full h-full min-w-0 min-h-0 object-cover">
		</div>
	`;
}

/**
 * Generates the HTML string for a Group Card.
 * @param {Object} group - The group object (type, name, count, covers)
 * @returns {string} The generated HTML string.
 */
export function generateGroupCardHtml(group) {
	initCardInteractions();

	const safeType = escapeHtml(group.type || '');
	const safeName = escapeHtml(group.name || '');
	const attrType = escapeAttr(group.type || '');
	const attrName = escapeAttr(group.name || '');
	const groupIcon = group.type === 'Author/Studio'
		? 'pen-tool'
		: group.type === 'Series'
			? 'library'
			: group.type === 'Universe'
				? 'globe'
				: 'tag';

	if (state.viewMode === 'grid') {
		return `
			<div data-group-type="${attrType}" data-group-name="${attrName}" role="button" tabindex="0" class="group relative aspect-[2/3] rounded-xl overflow-hidden cursor-pointer media-card bg-white dark:bg-zinc-900 flex flex-col shadow-lg outline-none focus:ring-4 focus:ring-indigo-500/50 hover:-translate-y-1 transition-transform">
				<div class="relative w-full h-full flex flex-wrap bg-zinc-100 dark:bg-zinc-950">
					${renderCoversCollage(group.covers)}
					<div class="absolute inset-0 bg-gradient-to-t from-black/95 via-black/40 to-transparent pointer-events-none transition-opacity duration-300 group-hover:via-black/50"></div>
					<div class="absolute bottom-5 left-4 right-4 z-20 flex flex-col gap-1 pointer-events-none">
						<span class="text-[10px] uppercase font-black tracking-widest text-indigo-400 drop-shadow-md shadow-black flex items-center gap-1">
							<i data-lucide="${groupIcon}" class="w-3 h-3"></i> ${safeType}
						</span>
						<h3 class="font-heading font-black text-2xl text-white leading-tight drop-shadow-lg shadow-black line-clamp-3 mb-1 group-hover:text-indigo-200 transition-colors">${safeName}</h3>
						<span class="text-[11px] font-bold text-black bg-white/90 backdrop-blur-sm w-fit px-2 py-0.5 rounded-md shadow-md">${escapeHtml(group.count)} Items</span>
					</div>
				</div>
			</div>
		`;
	}

	return `
		<div data-group-type="${attrType}" data-group-name="${attrName}" role="button" tabindex="0" class="group flex items-center justify-between gap-4 p-4 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800/80 rounded-xl hover:border-indigo-500 dark:hover:border-indigo-500 hover:bg-zinc-50 dark:hover:bg-zinc-800/80 cursor-pointer mb-3 outline-none focus:ring-4 focus:ring-indigo-500/50 shadow-sm hover:shadow-md transition-all">
			<div class="flex items-center gap-5 flex-1 min-w-0">
				<div class="w-16 h-24 shrink-0 relative overflow-hidden rounded-md flex flex-wrap bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-white/10 shadow-lg group-hover:scale-105 transition-transform">
					${renderCoversCollage(group.covers)}
				</div>
				<div class="flex flex-col gap-1.5 min-w-0 flex-1">
					<span class="text-[9px] uppercase font-black tracking-widest text-indigo-500 dark:text-indigo-400 flex items-center gap-1">
						<i data-lucide="${groupIcon}" class="w-3 h-3"></i> ${safeType}
					</span>
					<h3 class="font-heading font-black text-xl md:text-2xl text-zinc-900 dark:text-zinc-100 truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">${safeName}</h3>
					<span class="text-xs font-bold text-zinc-600 dark:text-zinc-300 bg-zinc-200 dark:bg-zinc-800 w-fit px-2.5 py-0.5 rounded-full shadow-sm">${escapeHtml(group.count)} Items</span>
				</div>
			</div>
			<div class="flex items-center justify-center pr-2 md:pr-4">
				<div class="w-8 h-8 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-400 group-hover:bg-indigo-50 dark:group-hover:bg-indigo-500/20 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
					<i data-lucide="chevron-right" class="w-4 h-4 group-hover:translate-x-0.5 transition-transform"></i>
				</div>
			</div>
		</div>
	`;
}
