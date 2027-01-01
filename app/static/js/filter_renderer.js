/**
 * @fileoverview Filter bars, mobile bottom dock, and advanced vertical sidebar rendering.
 * @module filter_renderer
 */

import { state, setState } from './state.js';
import {
	ICON_MAP, STATUS_ICON_MAP, SORT_OPTIONS,
	STATUS_COLOR_MAP, TYPE_COLOR_MAP,
	RATING_LABELS, TEXT_COLORS, getBaseBgClass, isMediaTypeEnabled
} from './constants.js';
import {
	escapeHtml, escapeAttr, safeCreateIcons, initCustomAutocomplete
} from './dom_utils.js';
import {
	getEnabledTypes, getEnabledStatuses, stripFilterPrefixes
} from './filter_engine.js';
import { renderGrid } from './grid_renderer.js';

let collapsedSections = {};

const STATUS_ACTIVE_BG_MAP = {
	'Reading/Watching': 'bg-amber-500',
	Completed: 'bg-emerald-500',
	Planning: 'bg-zinc-500',
	'On Hold': 'bg-indigo-500',
	Anticipating: 'bg-purple-500',
	Dropped: 'bg-red-500'
};

const GROUP_FILTER_DEFS = [
	{ val: 'All', title: 'All Groups', label: 'All', icon: 'folder-tree' },
	{ val: 'Author/Studio', title: 'Author/Studio', label: 'Creator', icon: 'users' },
	{ val: 'Series', title: 'Series', label: 'Series', icon: 'library' },
	{ val: 'Universe', title: 'Universe', label: 'Universe', icon: 'globe' },
	{ val: 'Tag', title: 'Tag', label: 'Tag', icon: 'tag' }
];

const SORT_DIRECTIONS = [
	{ val: 'asc', icon: 'arrow-up-narrow-wide', label: 'Asc' },
	{ val: 'desc', icon: 'arrow-down-narrow-wide', label: 'Desc' }
];

/**
 * Calculates counts for types, statuses, and ratings based on current items.
 * @returns {Object} Item counts by category
 */
export function getCounts() {
	const enabledTypes = getEnabledTypes(state);
	const enabledStatuses = getEnabledStatuses(state);

	const visibleItems = state.items.filter((item) => {
		if (!isMediaTypeEnabled(item.type, state.appSettings)) return false;
		if (state.appSettings?.disabledStatuses?.includes(item.status)) return false;
		if (state.filterHiddenOnly) return Boolean(item.isHidden);
		if (!state.isHidden && item.isHidden) return false;
		return true;
	});

	const typeCounts = { All: visibleItems.length };
	enabledTypes.forEach((t) => { typeCounts[t] = 0; });
	visibleItems.forEach((item) => {
		if (typeCounts[item.type] !== undefined) typeCounts[item.type]++;
	});

	const statusCounts = { All: 0 };
	enabledStatuses.forEach((s) => { statusCounts[s] = 0; });

	const filteredByType = visibleItems.filter(
		(i) => state.filterTypes.includes('All') || state.filterTypes.includes(i.type)
	);
	statusCounts.All = filteredByType.length;
	filteredByType.forEach((item) => {
		if (statusCounts[item.status] !== undefined) statusCounts[item.status]++;
	});

	const ratingCounts = { Any: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
	const filteredByTypeAndStatus = visibleItems.filter(
		(i) => (state.filterTypes.includes('All') || state.filterTypes.includes(i.type))
			&& (state.filterStatuses.includes('All') || state.filterStatuses.includes(i.status))
	);

	ratingCounts.Any = filteredByTypeAndStatus.length;
	filteredByTypeAndStatus.forEach((item) => {
		if (item.rating && ratingCounts[item.rating] !== undefined) {
			ratingCounts[item.rating]++;
		}
	});

	return { typeCounts, statusCounts, ratingCounts };
}

/**
 * Renders top filters or advanced sidebar depending on state.advancedFiltersEnabled.
 */
export function renderFilters() {
	const sidebar = document.getElementById('advancedSidebar');
	const topFiltersContainer = document.getElementById('topFiltersContainer');
	const orderingSection = document.querySelector('#sortMenuContainer > div:nth-child(2)');
	const orderingControls = document.querySelector('#sortMenuContainer > div:nth-child(3)');
	const header = document.querySelector('header');
	const dot = document.querySelector('#sidebarToggleDot .dot');
	const dotBg = document.getElementById('sidebarToggleDot');

	if (state.advancedFiltersEnabled) {
		if (header) header.style.display = 'none';
		if (sidebar) {
			sidebar.style.top = '1.5rem';
			sidebar.style.maxHeight = 'calc(100vh - 3rem)';
		}

		topFiltersContainer?.classList.add('!hidden');
		orderingSection?.classList.add('hidden');
		orderingControls?.classList.add('hidden');

		if (dot) dot.style.transform = 'translateX(16px)';
		dot?.classList.add('translate-x-4');
		dotBg?.classList.add('bg-indigo-500');

		updateHeaderAggregationButtons();
		renderMobileBottomDock();
		safeCreateIcons(document.getElementById('mobileBottomNav'));
		renderAdvancedSidebar();
		return;
	}

	if (header) header.style.display = '';
	if (sidebar) {
		sidebar.style.top = '';
		sidebar.style.maxHeight = '';
	}

	topFiltersContainer?.classList.remove('!hidden');
	orderingSection?.classList.remove('hidden');
	orderingControls?.classList.remove('hidden');
	sidebar?.classList.add('hidden');

	if (dot) dot.style.transform = '';
	dot?.classList.remove('translate-x-4');
	dotBg?.classList.remove('bg-indigo-500');

	updateHeaderAggregationButtons();
	const counts = getCounts();
	const enabledTypes = getEnabledTypes(state);
	const enabledStatuses = getEnabledStatuses(state);

	const typeContainer = document.getElementById('typeFilters');
	if (typeContainer) {
		const isGroups = state.aggregationMode === 'groups';
		let typeHtml = '';
		let typeHtmlMobile = '';

		if (isGroups) {
			GROUP_FILTER_DEFS.forEach((g) => {
				const isActive = state.filterGroupTypes.includes(g.val);
				const btnClass = isActive
					? 'bg-gradient-to-r from-indigo-500 to-purple-600 text-white font-black border-transparent shadow-xl ring-2 ring-indigo-500/30'
					: 'bg-white/80 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-700/60 text-zinc-600 dark:text-zinc-400 font-bold shadow-sm';

				typeHtml += `<button onclick="setFilterGroupType('${g.val}')"
						class="flex items-center gap-2 px-4 py-2.5 rounded-2xl text-[11px] uppercase tracking-widest transition-all duration-300 ${btnClass} ${isActive ? 'scale-[1.03] translate-y-[-2px]' : 'hover:scale-[1.02] active:scale-95'}">
						<i data-lucide="${g.icon}" class="w-4 h-4 ${isActive ? 'opacity-100' : 'opacity-70'}"></i>
						${g.title}
					</button>`;

				const mobileBtnClass = isActive
					? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black font-bold shadow-md border-transparent'
					: 'bg-zinc-100 dark:bg-zinc-800 border-transparent text-zinc-600 dark:text-zinc-400 font-bold';

				typeHtmlMobile += `<button onclick="setFilterGroupType('${g.val}'); event.stopPropagation();"
					class="flex items-center gap-1.5 px-2 py-2 rounded-lg text-[9px] font-bold uppercase tracking-wide border transition-all w-full ${mobileBtnClass}">
					<i data-lucide="${g.icon}" class="w-3 h-3 shrink-0"></i>
					<span class="truncate">${g.title}</span>
				</button>`;
			});

			typeHtml += '<div class="w-full h-px bg-zinc-200 dark:bg-zinc-800 my-2.5 opacity-60 rounded-full"></div>';
			typeHtmlMobile += '<div class="col-span-2 h-px bg-zinc-200 dark:bg-zinc-800 my-1 opacity-60 rounded-full"></div>';
		}

		const mediaTypes = ['All', ...enabledTypes];
		mediaTypes.forEach((t) => {
			const isActive = state.filterTypes.includes(t);
			const count = counts.typeCounts[t] || 0;
			const icon = t === 'All' ? 'layout-grid' : (ICON_MAP[t] || 'layer');

			let btnClass = isActive
				? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black font-bold border-transparent'
				: 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300';

			if (isActive && t !== 'All') {
				const baseColor = getBaseBgClass(TYPE_COLOR_MAP, t);
				btnClass = `${baseColor} text-white border-transparent font-bold shadow-lg`;
			} else if (!isActive && t !== 'All') {
				btnClass = `${TYPE_COLOR_MAP[t] || ''} font-medium border bg-opacity-10`;
			}

			typeHtml += `<button onclick="setFilterType('${t}')"
					class="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wide border transition-all ${btnClass} ${isActive ? 'scale-110 shadow-lg' : 'hover:scale-105'}">
					<i data-lucide="${icon}" class="w-3.5 h-3.5 shrink-0"></i>
					<span class="truncate">${t}</span> <span class="px-1.5 py-0.5 rounded-full text-[10px] bg-black/20">${count}</span>
				</button>`;

			let mobileBtnClass = isActive
				? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black font-bold shadow-md border-transparent'
				: 'bg-zinc-100 dark:bg-zinc-800 border-transparent text-zinc-600 dark:text-zinc-400 font-bold';

			if (isActive && t !== 'All') {
				const baseColor = getBaseBgClass(TYPE_COLOR_MAP, t);
				mobileBtnClass = `${baseColor} text-white border-transparent font-bold shadow-md`;
			} else if (!isActive && t !== 'All') {
				mobileBtnClass = `${TYPE_COLOR_MAP[t] || ''} font-medium border bg-opacity-10`;
			}

			typeHtmlMobile += `<button onclick="setFilterType('${t}'); event.stopPropagation();"
					class="flex items-center gap-1.5 px-2 py-2 rounded-lg text-[9px] font-bold uppercase tracking-wide border transition-all w-full ${mobileBtnClass}">
					<i data-lucide="${icon}" class="w-3 h-3 shrink-0"></i>
					<span class="truncate">${t}</span>
				</button>`;
		});

		typeContainer.innerHTML = typeHtml;
		const typeContainerMobile = document.getElementById('typeFiltersMobile');
		if (typeContainerMobile) typeContainerMobile.innerHTML = typeHtmlMobile;
	}

	const renderStatusBtn = (s, isMobile) => {
		const isActive = state.filterStatuses.includes(s);
		const count = counts.statusCounts[s] || 0;
		const icon = s === 'All' ? 'list' : (STATUS_ICON_MAP[s] || 'circle');
		const bgClass = STATUS_ACTIVE_BG_MAP[s] || 'bg-indigo-500';

		let btnClass = '';
		let extra = '';
		let scaleClass = '';

		if (isMobile) {
			if (isActive) {
				if (s === 'All') btnClass = 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black font-bold';
				else btnClass = `${bgClass} text-white border-transparent font-bold shadow-md`;
				if (s === 'Planning') btnClass = 'bg-zinc-500 text-white border-transparent font-bold';
			} else if (s !== 'All') {
				btnClass = `${STATUS_COLOR_MAP[s] || ''} bg-opacity-5 font-bold`;
			}
			scaleClass = 'w-full';
			extra = `<span class="truncate">${s}</span>`;
		} else {
			scaleClass = isActive ? 'scale-110 shadow-lg' : 'hover:scale-105';
			btnClass = isActive
				? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black font-bold border-transparent'
				: 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600';

			if (isActive && s !== 'All') {
				btnClass = `${bgClass} text-white border-transparent font-bold shadow-lg`;
				if (s === 'Planning') btnClass = 'bg-zinc-500 text-white border-transparent font-bold';
			} else if (!isActive && s !== 'All') {
				btnClass = `${STATUS_COLOR_MAP[s] || ''} font-medium border bg-opacity-10`;
			}
			extra = `${s} <span class="px-1.5 py-0.5 rounded-full text-[10px] bg-black/20">${count}</span>`;
		}

		return `<button onclick="setFilterStatus('${s}'); ${isMobile ? 'event.stopPropagation();' : ''}"
					class="flex items-center ${isMobile ? 'gap-1.5 px-2 py-2 rounded-lg text-[9px]' : 'gap-1.5 px-3 py-1.5 rounded-full text-[11px]'} font-bold uppercase tracking-wide border transition-all ${btnClass} ${scaleClass}">
					<i data-lucide="${icon}" class="w-3 h-3 shrink-0"></i>
					${extra}
				</button>`;
	};

	const availableStatuses = ['All', ...enabledStatuses];
	const statusContainer = document.getElementById('statusFilters');
	if (statusContainer) {
		if (availableStatuses.length <= 2) {
			statusContainer.classList.add('hidden');
			statusContainer.classList.remove('flex', 'xl:flex');
			statusContainer.innerHTML = '';
		} else {
			statusContainer.classList.remove('hidden');
			statusContainer.classList.add('flex', 'xl:flex');
			statusContainer.innerHTML = availableStatuses.map((s) => renderStatusBtn(s, false)).join('');
		}
	}

	const statusContainerMobile = document.getElementById('statusFiltersMobile');
	if (statusContainerMobile) {
		const mobileWrapper = document.getElementById('statusFiltersMobileContainer');
		if (availableStatuses.length <= 2) {
			mobileWrapper?.classList.add('hidden');
		} else {
			mobileWrapper?.classList.remove('hidden');
			statusContainerMobile.innerHTML = availableStatuses.map((s) => renderStatusBtn(s, true)).join('');
		}
	}

	const sortFieldContainer = document.getElementById('sortFieldFilters');
	if (sortFieldContainer) {
		sortFieldContainer.innerHTML = SORT_OPTIONS.map((opt) => {
			const isActive = state.sortBy === opt.id;
			const activeClass = isActive ? 'text-white font-bold bg-zinc-800 dark:bg-zinc-700 shadow-sm' : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300';
			return `<button onclick="setSortBy('${opt.id}')" class="flex-1 text-[10px] font-bold uppercase px-2 py-1.5 rounded-lg transition-all text-center ${activeClass}">${opt.label}</button>`;
		}).join('');
	}

	const sortDirectionContainer = document.getElementById('sortDirectionFilters');
	if (sortDirectionContainer) {
		sortDirectionContainer.innerHTML = SORT_DIRECTIONS.map((d) => {
			const isActive = state.sortOrder === d.val;
			const activeClass = isActive ? 'text-indigo-600 dark:text-indigo-400 bg-white dark:bg-zinc-800 shadow-sm ring-1 ring-black/5 dark:ring-white/10 scale-[1.02]' : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300';
			return `<button onclick="setSortOrder('${d.val}')" class="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg transition-all ${activeClass}">
						<i data-lucide="${d.icon}" class="w-4 h-4"></i>
						<span class="text-[10px] font-black uppercase tracking-widest">${d.label}</span>
					</button>`;
		}).join('');
	}

	const ratingContainer = document.getElementById('ratingFilters');
	const ratingAllowed = state.filterStatuses.some((s) => ['Completed', 'Anticipating', 'Dropped', 'On Hold'].includes(s));

	if (ratingAllowed && ratingContainer) {
		ratingContainer.classList.remove('hidden');
		ratingContainer.classList.add('flex');

		const mobileContainer = document.getElementById('ratingFiltersMobile');
		const mobileWrapper = document.getElementById('ratingFiltersMobileContainer');

		const anyActive = state.filterRatings.length === 0;
		const anyBg = anyActive ? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black shadow-lg scale-105' : 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200';
		const anyCountClass = anyActive ? 'bg-white/20 dark:bg-black/20' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500';

		const anyBtn = `<button onclick="setFilterRating('Any')" class="flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wide border border-transparent transition-all ${anyBg}">
			Any <span class="px-1.5 py-0.5 rounded-full text-[10px] ${anyCountClass}">${counts.ratingCounts.Any}</span>
		</button>`;

		const buttonsHtml = [1, 2, 3, 4].map((r) => {
			const isActive = state.filterRatings.includes(r);
			const colorClass = TEXT_COLORS[r];
			const count = counts.ratingCounts[r] || 0;

			const btnClass = isActive
				? `bg-zinc-50 dark:bg-zinc-800 ring-1 ring-zinc-300 dark:ring-zinc-600 shadow-lg ${colorClass} scale-110 opacity-100`
				: `bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 ${colorClass} hover:scale-105 opacity-80 dark:opacity-60 hover:opacity-100`;

			return `<button onclick="setFilterRating(${r})" class="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black uppercase transition-all duration-200 border border-transparent ${btnClass}">
				${RATING_LABELS[r]} <span class="px-1.5 py-0.5 rounded-full text-[10px] bg-black/10 dark:bg-black/30 text-zinc-600 dark:text-white/70 ml-1">${count}</span>
			</button>`;
		}).join('');

		ratingContainer.innerHTML = anyBtn + buttonsHtml;

		if (mobileContainer && mobileWrapper) {
			mobileWrapper.classList.remove('hidden');
			mobileContainer.innerHTML = [1, 2, 3, 4].map((r) => {
				const isActive = state.filterRatings.includes(r);
				const colorClass = TEXT_COLORS[r];
				const btnClass = isActive
					? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black font-bold shadow-md'
					: `bg-zinc-100 dark:bg-zinc-800 border-transparent ${colorClass.replace('text-', 'text-opacity-70 text-')}`;

				return `<button onclick="setFilterRating(${r}); event.stopPropagation();" class="flex items-center gap-1.5 px-2 py-2 rounded-lg text-[9px] font-bold uppercase tracking-wide border transition-all w-full ${btnClass}">
					<i data-lucide="star" class="w-3 h-3 ${isActive ? 'fill-current' : ''}"></i>
					<span class="truncate">${RATING_LABELS[r]}</span>
				</button>`;
			}).join('');
		}
	} else if (ratingContainer) {
		ratingContainer.classList.add('hidden');
		ratingContainer.classList.remove('flex');
		document.getElementById('ratingFiltersMobileContainer')?.classList.add('hidden');
	}

	updateHeaderAggregationButtons();
	renderMobileBottomDock(counts, enabledTypes, enabledStatuses, ratingAllowed);
	safeCreateIcons();
	renderAdvancedSidebar();
}

/**
 * Renders the condensed mobile-only bottom filter icon strips and sort controls.
 */
function renderMobileBottomDock(countsArg, enabledTypesArg, enabledStatusesArg, ratingAllowedArg) {
	const mobileNav = document.getElementById('mobileBottomNav');
	if (!mobileNav) return;

	const counts = countsArg || getCounts();
	const enabledTypes = enabledTypesArg || getEnabledTypes(state);
	const enabledStatuses = enabledStatusesArg || getEnabledStatuses(state);
	const ratingAllowed = typeof ratingAllowedArg === 'boolean'
		? ratingAllowedArg
		: state.filterStatuses.some((s) => ['Completed', 'Anticipating', 'Dropped', 'On Hold'].includes(s));

	const isGroups = state.aggregationMode === 'groups';
	const stripOpen = state.mobileFilterStripOpen !== false;

	const stripEl = document.getElementById('mobileFilterStrip');
	if (stripEl) {
		stripEl.classList.toggle('hidden', !stripOpen);
		stripEl.classList.toggle('flex', stripOpen);
	}

	const filterToggleBtn = document.getElementById('mobileFilterToggleBtn');
	if (filterToggleBtn) {
		filterToggleBtn.className = `flex-1 min-w-0 min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl active:scale-95 transition-all relative ${
			stripOpen
				? 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 font-black'
				: 'text-zinc-500 dark:text-zinc-400'
		}`;
	}

	const hasActiveFilters = !state.filterTypes.includes('All')
		|| !state.filterStatuses.includes('All')
		|| state.filterRatings.length > 0
		|| state.filterHiddenOnly
		|| (isGroups && !state.filterGroupTypes.includes('All'));
	document.getElementById('mobileFilterActiveDot')?.classList.toggle('hidden', !hasActiveFilters);

	const groupRow = document.getElementById('mobileBottomGroupFilters');
	if (groupRow) {
		if (isGroups) {
			groupRow.classList.remove('hidden');
			groupRow.classList.add('flex');
			groupRow.innerHTML = GROUP_FILTER_DEFS.map((g) => {
				const isActive = state.filterGroupTypes.includes(g.val);
				const cls = isActive
					? 'bg-indigo-600 text-white border-transparent shadow-md'
					: 'bg-zinc-100/80 dark:bg-zinc-900 border-zinc-200/70 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400';
				return `<button type="button" onclick="setFilterGroupType('${g.val}')" title="${g.title}" aria-label="${g.title}"
					class="flex-1 min-w-[52px] h-11 px-1 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 border transition-all active:scale-95 ${cls}">
					<i data-lucide="${g.icon}" class="w-4 h-4 shrink-0"></i>
					<span class="text-[8px] font-bold leading-none truncate w-full text-center">${g.label}</span>
				</button>`;
			}).join('');
		} else {
			groupRow.classList.add('hidden');
			groupRow.classList.remove('flex');
			groupRow.innerHTML = '';
		}
	}

	const typeRow = document.getElementById('mobileBottomTypeFilters');
	if (typeRow) {
		const mediaTypes = ['All', ...enabledTypes];
		typeRow.innerHTML = mediaTypes.map((t) => {
			const isActive = state.filterTypes.includes(t);
			const icon = t === 'All' ? 'layout-grid' : (ICON_MAP[t] || 'layer');
			let cls = isActive
				? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black border-transparent shadow-sm'
				: 'bg-zinc-100/80 dark:bg-zinc-900 border-zinc-200/70 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400';

			if (isActive && t !== 'All') {
				const baseColor = getBaseBgClass(TYPE_COLOR_MAP, t);
				cls = `${baseColor} text-white border-transparent shadow-md`;
			} else if (!isActive && t !== 'All') {
				cls = `${TYPE_COLOR_MAP[t] || ''} border bg-opacity-10`;
			}

			const count = counts.typeCounts[t] || 0;
			return `<button type="button" onclick="setFilterType('${t}')" title="${t} (${count})" aria-label="${t} (${count})"
				class="flex-1 min-w-[50px] h-11 px-1 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 border transition-all active:scale-95 ${cls}">
				<i data-lucide="${icon}" class="w-4 h-4 shrink-0"></i>
				<span class="text-[8px] font-bold leading-none truncate w-full text-center">${t}</span>
			</button>`;
		}).join('');
	}

	const statusRow = document.getElementById('mobileBottomStatusFilters');
	if (statusRow) {
		const availableStatuses = ['All', ...enabledStatuses];
		if (availableStatuses.length <= 2) {
			statusRow.classList.add('hidden');
			statusRow.classList.remove('flex');
			statusRow.innerHTML = '';
		} else {
			statusRow.classList.remove('hidden');
			statusRow.classList.add('flex');
			statusRow.innerHTML = availableStatuses.map((s) => {
				const isActive = state.filterStatuses.includes(s);
				const icon = s === 'All' ? 'list' : (STATUS_ICON_MAP[s] || 'circle');
				const bgClass = STATUS_ACTIVE_BG_MAP[s] || 'bg-indigo-500';
				let cls = isActive
					? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black border-transparent shadow-sm'
					: 'bg-zinc-100/80 dark:bg-zinc-900 border-zinc-200/70 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400';

				if (isActive && s !== 'All') {
					cls = `${bgClass} text-white border-transparent shadow-md`;
				} else if (!isActive && s !== 'All') {
					cls = `${STATUS_COLOR_MAP[s] || ''} border bg-opacity-10`;
				}

				const count = counts.statusCounts[s] || 0;
				const shortLabel = s === 'Reading/Watching' ? 'Reading' : s;
				return `<button type="button" onclick="setFilterStatus('${s}')" title="${s} (${count})" aria-label="${s} (${count})"
					class="flex-1 min-w-[52px] h-11 px-1 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 border transition-all active:scale-95 ${cls}">
					<i data-lucide="${icon}" class="w-4 h-4 shrink-0"></i>
					<span class="text-[8px] font-bold leading-none truncate w-full text-center">${shortLabel}</span>
				</button>`;
			}).join('');
		}
	}

	const ratingRow = document.getElementById('mobileBottomRatingFilters');
	if (ratingRow) {
		if (ratingAllowed) {
			ratingRow.classList.remove('hidden');
			ratingRow.classList.add('flex');
			const anyActive = state.filterRatings.length === 0;
			const anyCls = anyActive
				? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black border-transparent font-black shadow-sm'
				: 'bg-zinc-100/80 dark:bg-zinc-900 border-zinc-200/70 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 font-bold';
			let ratingHtml = `<button type="button" onclick="setFilterRating('Any')" title="Any Rating (${counts.ratingCounts.Any})"
				class="flex-1 min-w-[50px] h-11 px-1 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 border transition-all active:scale-95 ${anyCls}">
				<i data-lucide="sparkles" class="w-4 h-4 shrink-0"></i>
				<span class="text-[8px] font-bold leading-none truncate w-full text-center">Any</span>
			</button>`;

			ratingHtml += [1, 2, 3, 4].map((r) => {
				const isActive = state.filterRatings.includes(r);
				const colorClass = TEXT_COLORS[r] || '';
				const cls = isActive
					? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black border-transparent font-black shadow-sm'
					: `bg-zinc-100/80 dark:bg-zinc-900 border-zinc-200/70 dark:border-zinc-800 ${colorClass} font-bold`;
				return `<button type="button" onclick="setFilterRating(${r})" title="${RATING_LABELS[r]} (${counts.ratingCounts[r] || 0})"
					class="flex-1 min-w-[52px] h-11 px-1 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 border transition-all active:scale-95 ${cls}">
					<div class="flex items-center justify-center gap-0.5 leading-none">
						<span class="text-[11px] font-black leading-none">${r}</span>
						<i data-lucide="star" class="w-3.5 h-3.5 ${isActive ? 'fill-current' : ''}"></i>
					</div>
					<span class="text-[8px] font-bold leading-none truncate w-full text-center">${RATING_LABELS[r]}</span>
				</button>`;
			}).join('');
			ratingRow.innerHTML = ratingHtml;
		} else {
			ratingRow.classList.add('hidden');
			ratingRow.classList.remove('flex');
			ratingRow.innerHTML = '';
		}
	}

	const mobileSortField = document.getElementById('mobileSortFieldFilters');
	if (mobileSortField) {
		mobileSortField.innerHTML = SORT_OPTIONS.map((opt) => {
			const isActive = state.sortBy === opt.id;
			const activeClass = isActive
				? 'text-white font-bold bg-zinc-800 dark:bg-zinc-700 shadow-sm'
				: 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300';
			return `<button type="button" onclick="setSortBy('${opt.id}')" class="flex-1 text-[10px] font-bold uppercase px-2 py-1.5 rounded-lg transition-all text-center ${activeClass}">${opt.label}</button>`;
		}).join('');
	}

	const mobileSortDir = document.getElementById('mobileSortDirectionFilters');
	if (mobileSortDir) {
		mobileSortDir.innerHTML = SORT_DIRECTIONS.map((d) => {
			const isActive = state.sortOrder === d.val;
			const activeClass = isActive
				? 'text-indigo-600 dark:text-indigo-400 bg-white dark:bg-zinc-800 shadow-sm ring-1 ring-black/5 dark:ring-white/10'
				: 'text-zinc-500';
			return `<button type="button" onclick="setSortOrder('${d.val}')" class="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg transition-all ${activeClass}">
				<i data-lucide="${d.icon}" class="w-3.5 h-3.5"></i>
				<span class="text-[10px] font-black uppercase tracking-widest">${d.label}</span>
			</button>`;
		}).join('');
	}
}

function generateSectionHtml(id, title, contentHtml) {
	const isCollapsed = collapsedSections[id] || false;
	return `
		<section class="section-${escapeAttr(id)}">
			<button onclick="window.toggleSection('${escapeAttr(id)}')" class="mb-3 w-full flex items-center justify-between group p-0 bg-transparent border-none text-left transition-colors">
				<span class="text-[11px] font-black uppercase tracking-widest text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-900 dark:group-hover:text-zinc-200 transition-colors">${escapeHtml(title)}</span>
				<div class="w-6 h-6 rounded-full bg-zinc-100 dark:bg-zinc-800/50 flex items-center justify-center group-hover:bg-zinc-200 dark:group-hover:bg-zinc-700/50 transition-colors">
					<i data-lucide="chevron-down" class="w-3 h-3 text-zinc-400 dark:text-zinc-500 transition-transform duration-300 ${isCollapsed ? '-rotate-90' : ''}"></i>
				</div>
			</button>
			<div class="${isCollapsed ? 'hidden' : 'space-y-3'}">
				${contentHtml}
			</div>
		</section>
	`;
}

/**
 * Renders the vertical advanced filter sidebar.
 */
function renderAdvancedSidebar() {
	const container = document.getElementById('advancedSidebar');
	if (!container) return;

	if (!state.advancedFiltersEnabled) {
		container.classList.add('hidden');
		return;
	}

	container.classList.remove('hidden');
	const counts = getCounts();
	const enabledTypes = getEnabledTypes(state);
	const enabledStatuses = getEnabledStatuses(state);
	const searchInput = document.getElementById('searchInput');
	const searchVal = searchInput?.value || '';

	const getVal = (key) => {
		const regex = new RegExp(`${key}=("([^"]*)"|([^"\\s]+))`, 'i');
		const match = searchVal.match(regex);
		return match ? (match[2] || match[3]) : '';
	};

	const rawTitleQuery = stripFilterPrefixes(searchVal);

	container.innerHTML = `
		<div class="px-4 py-6 flex flex-col gap-7 bg-zinc-50/80 dark:bg-zinc-900/30 rounded-3xl border border-white/60 dark:border-white/5 backdrop-blur-xl shadow-2xl mb-8">
			<div class="flex items-center gap-3 px-1 pb-2 border-b border-zinc-200 dark:border-zinc-800/50">
				<img src="/static/img/logo.png" alt="UpNext" class="h-6 w-auto object-contain" onerror="this.style.display='none';">
				<span class="font-heading font-black text-xl text-zinc-900 dark:text-white tracking-tight">UpNext</span>
			</div>

			${generateSectionHtml('titleSearch', 'Title Search', `
				<div class="relative group">
					<span class="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 group-focus-within:text-indigo-500 transition-colors">
						<i data-lucide="search" class="w-4 h-4"></i>
					</span>
					<input type="text" id="sidebarTitleSearch" class="w-full bg-white dark:bg-black/40 border border-zinc-200 dark:border-zinc-800/80 rounded-2xl pl-10 pr-4 py-3 text-xs font-medium focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all placeholder:text-zinc-500 dark:placeholder:text-zinc-400 shadow-sm" placeholder="Search Library..." value="${escapeAttr(rawTitleQuery)}" oninput="syncSidebarTitleSearch(this.value)">
				</div>
			`)}

			${generateSectionHtml('metadata', 'Deep Metadata', `
				<div class="space-y-3">
					${[
						{ key: 'author', label: 'Author', icon: 'user', placeholder: 'Search Author...' },
						{ key: 'series', label: 'Series', icon: 'bookmark', placeholder: 'Search Series...' },
						{ key: 'universe', label: 'Universe', icon: 'globe', placeholder: 'Search Universe...' },
						{ key: 'tag', label: 'Tag', icon: 'tag', placeholder: 'Search Tag...' }
					].map((field) => `
						<div class="relative group"><span class="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 group-focus-within:text-indigo-500 transition-colors"><i data-lucide="${field.icon}" class="w-3.5 h-3.5"></i></span><input type="text" id="sidebar${field.label}Input" autocomplete="off" class="w-full bg-white dark:bg-black/40 shadow-sm border border-zinc-200 dark:border-zinc-800/50 rounded-2xl pl-9 pr-3 py-2.5 text-xs focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none transition-all placeholder:text-zinc-400 dark:placeholder:text-zinc-600" placeholder="${field.placeholder}" value="${escapeAttr(getVal(field.key))}" oninput="syncSidebarFilter('${field.key}', this.value)"></div>
					`).join('')}
				</div>
			`)}

			${generateSectionHtml('groupsMode', 'Library View', `
				<div class="flex p-1 bg-zinc-200/50 dark:bg-black/40 rounded-[14px] border border-zinc-200 dark:border-white/5 relative shadow-inner mb-3">
					<button onclick="if(window.state?.aggregationMode==='groups')window.toggleAggregationMode()" class="relative flex-1 flex items-center justify-center gap-2 py-2 rounded-xl transition-all z-10 ${state.aggregationMode !== 'groups' ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm ring-1 ring-black/5 dark:ring-white/10 font-bold' : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}">
						<i data-lucide="layout-grid" class="w-4 h-4"></i>
						<span class="text-[10px] font-black uppercase tracking-widest">Items</span>
					</button>
					<button onclick="if(window.state?.aggregationMode!=='groups')window.toggleAggregationMode()" class="relative flex-1 flex items-center justify-center gap-2 py-2 rounded-xl transition-all z-10 ${state.aggregationMode === 'groups' ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm ring-1 ring-black/5 dark:ring-white/10 font-bold' : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}">
						<i data-lucide="folder-tree" class="w-4 h-4"></i>
						<span class="text-[10px] font-black uppercase tracking-widest">Groups</span>
					</button>
				</div>
				${state.aggregationMode === 'groups' ? `
				<div class="flex flex-col gap-1.5">
					${GROUP_FILTER_DEFS.map((g) => {
						const isActive = state.filterGroupTypes.includes(g.val);
						const btnClass = isActive
							? 'bg-gradient-to-r from-indigo-500 to-purple-600 text-white shadow-lg font-bold'
							: 'bg-white/60 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800/50 text-zinc-500 dark:text-zinc-400 hover:bg-white dark:hover:bg-zinc-800 hover:text-zinc-900 transition-colors shadow-sm';
						return `
						<button onclick="window.setFilterGroupType('${g.val}')" class="flex items-center gap-3 w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${btnClass}">
							<i data-lucide="${g.icon}" class="w-4 h-4 ${isActive ? 'opacity-100' : 'opacity-60'}"></i>
							<span>${g.title}</span>
						</button>`;
					}).join('')}
					<div class="w-full h-px bg-zinc-200 dark:bg-zinc-800 my-1 opacity-60"></div>
				</div>` : ''}
			`)}

			${generateSectionHtml('mediaType', 'Media Type', `
				<div class="flex flex-col gap-1.5">
					${['All', ...enabledTypes].map((t) => {
						const isActive = state.filterTypes.includes(t);
						const count = counts.typeCounts[t] || 0;
						let btnClass = isActive ? 'bg-zinc-900 dark:bg-white text-white dark:text-black font-bold shadow-md' : 'bg-white/60 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800/50 text-zinc-500 dark:text-zinc-400 hover:bg-white dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors shadow-sm';
						let iconColor = 'text-zinc-400 dark:text-zinc-500';
						if (isActive && t !== 'All') {
							const baseColor = getBaseBgClass(TYPE_COLOR_MAP, t);
							btnClass = `${baseColor} text-white shadow-lg border border-transparent font-bold`;
							iconColor = 'text-white';
						} else if (t !== 'All') {
							iconColor = TYPE_COLOR_MAP[t] || 'text-zinc-400';
						}
						return `
						<button onclick="setFilterType('${t}')" class="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${btnClass}">
							<div class="flex items-center gap-3">
								<i data-lucide="${t === 'All' ? 'layout-grid' : (ICON_MAP[t] || 'layer')}" class="w-4 h-4 ${isActive ? 'opacity-100 text-current' : iconColor}"></i>
								<span>${t}</span>
							</div>
							<span class="text-[10px] tabular-nums px-2 py-0.5 rounded-full font-bold ${isActive ? 'bg-black/20 text-current' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500'}">${count}</span>
						</button>`;
					}).join('')}
				</div>
			`)}

			${generateSectionHtml('mediaStatus', 'Progress Status', `
				<div class="flex flex-col gap-1.5">
					${['All', ...enabledStatuses].map((s) => {
						const isActive = state.filterStatuses.includes(s);
						const count = counts.statusCounts[s] || 0;
						let btnClass = isActive ? 'bg-zinc-900 dark:bg-white text-white dark:text-black font-bold shadow-md' : 'bg-white/60 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800/50 text-zinc-500 dark:text-zinc-400 hover:bg-white dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors shadow-sm';
						let iconColor = 'text-zinc-400 dark:text-zinc-500';
						if (isActive && s !== 'All') {
							const baseColor = getBaseBgClass(STATUS_COLOR_MAP, s);
							btnClass = s === 'Planning' ? 'bg-zinc-500 text-white shadow-lg border border-transparent font-bold' : `${baseColor} text-white shadow-lg border border-transparent font-bold`;
							iconColor = 'text-white';
						} else if (s !== 'All') {
							iconColor = STATUS_COLOR_MAP[s] || 'text-zinc-400';
						}
						return `
						<button onclick="setFilterStatus('${s}')" class="flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${btnClass}">
							<div class="flex items-center gap-3">
								<i data-lucide="${s === 'All' ? 'list' : (STATUS_ICON_MAP[s] || 'circle')}" class="w-4 h-4 ${isActive ? 'opacity-100 text-current' : iconColor}"></i>
								<span>${s}</span>
							</div>
							<span class="text-[10px] tabular-nums px-2 py-0.5 rounded-full font-bold ${isActive ? 'bg-black/20 text-current' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500'}">${count}</span>
						</button>`;
					}).join('')}
				</div>
			`)}

			${generateSectionHtml('sorting', 'Library Sorting', `
				<div class="flex flex-col gap-2">
					<select onchange="setSortFieldSidebar(this.value)" class="w-full bg-white dark:bg-black/40 border border-zinc-200 dark:border-zinc-800/50 shadow-sm rounded-2xl px-3.5 py-2.5 text-xs font-bold focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none transition-all">${SORT_OPTIONS.map((opt) => `<option value="${opt.id}" ${state.sortBy === opt.id ? 'selected' : ''}>Sort by ${opt.label}</option>`).join('')}</select>
					<div class="flex gap-2">
						${SORT_DIRECTIONS.map((dir) => {
							const isActive = state.sortOrder === dir.val;
							return `<button onclick="setSortOrderSidebar('${dir.val}')" class="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-2xl border transition-all duration-300 ${isActive ? 'bg-zinc-900 dark:bg-white text-white dark:text-black border-transparent shadow-md' : 'bg-white dark:bg-zinc-900/40 border-zinc-200 dark:border-zinc-800 shadow-sm text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800'}"><i data-lucide="${dir.icon}" class="w-3.5 h-3.5"></i><span class="text-[10px] font-black uppercase tracking-widest">${dir.label}</span></button>`;
						}).join('')}
					</div>
				</div>
			`)}

			${generateSectionHtml('viewMode', 'View Options', `
				<div class="space-y-3">
					<div class="flex p-1 bg-zinc-200/50 dark:bg-black/40 rounded-[14px] border border-zinc-200 dark:border-white/5 relative shadow-inner">
						<button onclick="setViewMode('grid')" class="relative flex-1 flex items-center justify-center gap-2 py-2 rounded-xl transition-all z-10 ${state.viewMode === 'grid' ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm ring-1 ring-black/5 dark:ring-white/10 font-bold' : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}"><i data-lucide="layout-grid" class="w-4 h-4"></i><span class="text-[10px] font-black uppercase tracking-widest">Grid</span></button>
						<button onclick="setViewMode('list')" class="relative flex-1 flex items-center justify-center gap-2 py-2 rounded-xl transition-all z-10 ${state.viewMode === 'list' ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm ring-1 ring-black/5 dark:ring-white/10 font-bold' : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}"><i data-lucide="list" class="w-4 h-4"></i><span class="text-[10px] font-black uppercase tracking-widest">List</span></button>
					</div>
					<div class="grid grid-cols-2 gap-2">
						${[
							{ id: 'details', icon: 'eye', label: 'Details', active: state.showDetails, fn: 'toggleDetails()' },
							{ id: 'select', icon: 'list-checks', label: 'Selection', active: state.isMultiSelect, fn: 'toggleMultiSelect()' },
							{ id: 'hidden', icon: 'shield-off', label: 'Hidden', active: state.isHidden, fn: 'toggleHidden()', color: 'red' },
							{ id: 'only', icon: 'shield-alert', label: 'Only', active: state.filterHiddenOnly, fn: 'toggleHiddenOnly()', color: 'red', hide: !state.isHidden },
							{ id: 'theme', icon: document.documentElement.classList.contains('dark') ? 'sun' : 'moon', label: 'Theme', active: document.documentElement.classList.contains('dark'), fn: 'window.toggleTheme()' }
						].filter((b) => !b.hide).map((btn) => {
							const activeClass = btn.active
								? (btn.color === 'red' ? 'bg-red-500 text-white shadow-lg shadow-red-500/20 border-transparent ring-2 ring-red-300 dark:ring-red-900 glow-red' : 'bg-indigo-600 text-white shadow-lg shadow-indigo-500/20 border-transparent ring-2 ring-indigo-300 dark:ring-indigo-900 glow-indigo')
								: 'bg-white dark:bg-zinc-900/40 border-zinc-200 dark:border-zinc-800 text-zinc-500 shadow-sm hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-white';
							return `<button onclick="${btn.fn}" class="flex flex-col items-center justify-center py-2.5 px-2 rounded-xl border transition-all duration-300 active:scale-95 ${activeClass}"><i data-lucide="${btn.icon}" class="w-3.5 h-3.5 mb-1 ${btn.active ? 'opacity-100' : 'opacity-70'}"></i><span class="text-[9px] font-black uppercase tracking-widest">${btn.label}</span></button>`;
						}).join('')}
					</div>
				</div>
			`)}

			${generateSectionHtml('quickActions', 'Quick Actions', `
				<button onclick="openModal()" class="w-full flex items-center justify-center gap-2 px-4 py-3.5 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 border-none text-white hover:opacity-90 font-black transition-all shadow-xl shadow-indigo-500/20 active:scale-95 mb-2"><i data-lucide="plus" class="w-4 h-4"></i><span class="uppercase tracking-widest text-xs">Add New Item</span></button>
				<div class="grid grid-cols-2 gap-2">
					${!state.appSettings?.disabledFeatures?.includes('calendar') ? '<button onclick="window.openCalendarModal?.()" class="flex flex-col items-center justify-center py-2.5 px-2 rounded-xl border bg-white dark:bg-zinc-900/40 shadow-sm border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-white transition-all duration-300 active:scale-95"><i data-lucide="calendar" class="w-3.5 h-3.5 mb-1"></i><span class="text-[9px] font-black uppercase tracking-widest">Calendar</span></button>' : ''}
					${!state.appSettings?.disabledFeatures?.includes('stats') ? '<button onclick="openStatsModal()" class="flex flex-col items-center justify-center py-2.5 px-2 rounded-xl border bg-white dark:bg-zinc-900/40 shadow-sm border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-white transition-all duration-300 active:scale-95"><i data-lucide="pie-chart" class="w-3.5 h-3.5 mb-1"></i><span class="text-[9px] font-black uppercase tracking-widest">Stats</span></button>' : ''}
				</div>
			`)}

			${generateSectionHtml('system', 'System Controls', `
				<button onclick="window.toggleAdvancedFilters()" class="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-zinc-800 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:bg-zinc-900 dark:hover:bg-white border-transparent font-black transition-all shadow-md active:scale-95 mb-3"><i data-lucide="columns" class="w-4 h-4"></i><span class="uppercase tracking-widest text-xs">Standard View</span></button>
				<div class="grid grid-cols-2 gap-2 mb-2">
					<button onclick="openInfoModal()" class="flex flex-col items-center justify-center py-2.5 px-2 rounded-xl border bg-white dark:bg-zinc-900/40 shadow-sm border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-white transition-all duration-300 active:scale-95"><i data-lucide="info" class="w-3.5 h-3.5 mb-1"></i><span class="text-[9px] font-black uppercase tracking-widest">Info</span></button>
					<button onclick="window.openSettingsModal?.()" class="flex flex-col items-center justify-center py-2.5 px-2 rounded-xl border bg-white dark:bg-zinc-900/40 shadow-sm border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-white transition-all duration-300 active:scale-95"><i data-lucide="settings" class="w-3.5 h-3.5 mb-1"></i><span class="text-[9px] font-black uppercase tracking-widest">Settings</span></button>
				</div>
				<button onclick="openExportModal()" class="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border bg-white dark:bg-zinc-900/40 shadow-sm border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-white transition-all duration-300 active:scale-95"><i data-lucide="download" class="w-3.5 h-3.5"></i><span class="text-[9px] font-black uppercase tracking-widest">Export</span></button>
			`)}
		</div>
	`;

	[
		{ id: 'sidebarAuthorInput', key: 'author' },
		{ id: 'sidebarSeriesInput', key: 'series' },
		{ id: 'sidebarUniverseInput', key: 'universe' },
		{ id: 'sidebarTagInput', key: 'tag' }
	].forEach((entry) => {
		const el = document.getElementById(entry.id);
		if (el && initCustomAutocomplete) {
			const getList = () => {
				const set = new Set();
				state.items.forEach((i) => {
					if (entry.key === 'tag') {
						const tags = Array.isArray(i.tags) ? i.tags : (i.tags ? [i.tags] : []);
						tags.filter(Boolean).forEach((t) => set.add(t));
					} else if (entry.key === 'author') {
						const authors = Array.isArray(i.authors) ? i.authors : (i.author ? [i.author] : []);
						authors.filter(Boolean).forEach((a) => set.add(a));
					} else if (i[entry.key]) {
						set.add(i[entry.key]);
					}
				});
				return Array.from(set).sort().filter(Boolean);
			};

			initCustomAutocomplete(el, `${entry.id}Dropdown`, getList, (val) => {
				el.value = val;
				el.dispatchEvent(new Event('input'));
			});
		}
	});

	safeCreateIcons(container);
}

function updateHeaderAggregationButtons() {
	const desktop = document.getElementById('desktopAggModeBtn');
	const mobile = document.getElementById('mobileAggModeBtn');
	const bottom = document.getElementById('bottomAggModeBtn');
	const isGroups = state.aggregationMode === 'groups';

	const activeClassDesktop = 'bg-zinc-800 dark:bg-zinc-100 text-white dark:text-black shadow-md';
	const inactiveClassDesktop = 'text-zinc-400 hover:text-indigo-500 dark:hover:text-indigo-400';

	if (desktop) {
		desktop.className = `p-2 rounded-lg transition-all active:scale-90 ${isGroups ? activeClassDesktop : inactiveClassDesktop}`;
	}
	if (mobile) {
		const activeClassMobile = 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black shadow-md border-transparent';
		const inactiveClassMobile = 'text-zinc-400 hover:text-white bg-zinc-200/50 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700';
		mobile.className = `p-2.5 rounded-lg flex items-center justify-center transition-all border ${isGroups ? activeClassMobile : inactiveClassMobile}`;
	}
	if (bottom) {
		bottom.className = `flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-[10px] font-bold border active:scale-95 transition-all ${
			isGroups
				? 'bg-indigo-500 text-white border-indigo-500 shadow-md shadow-indigo-500/20'
				: 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700'
		}`;
	}
}

window.setSortFieldSidebar = (field) => {
	setState('sortBy', field);
	renderFilters();
	renderGrid();
};

window.setSortOrderSidebar = (order) => {
	setState('sortOrder', order);
	renderFilters();
	renderGrid();
};

window.toggleSection = (id) => {
	collapsedSections[id] = !collapsedSections[id];
	renderAdvancedSidebar();
};

window.applyGroupFilter = (type, name) => {
	setState('aggregationMode', 'items');
	updateHeaderAggregationButtons();

	const firstType = String(type || '').split(' \u2022 ')[0].trim();
	const targetName = String(name || '').trim();

	let key = '';
	if (firstType === 'Author/Studio') key = 'author';
	else if (firstType === 'Series') key = 'series';
	else if (firstType === 'Universe') key = 'universe';
	else if (firstType === 'Tag') key = 'tag';

	if (key && window.syncSidebarFilter) {
		const searchInput = document.getElementById('searchInput');
		if (searchInput) searchInput.value = '';
		window.syncSidebarFilter(key, targetName);
		renderFilters();
	}
};

window.toggleAggregationMode = () => {
	setState('aggregationMode', state.aggregationMode === 'groups' ? 'items' : 'groups');
	updateHeaderAggregationButtons();
	renderFilters();
	renderGrid();
};
