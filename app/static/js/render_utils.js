/**
 * @fileoverview Rendering utilities for UpNext.
 * Handles filter bars, sidebar navigation, item/group sorting & batch rendering,
 * pagination controls, and loading overlays.
 * @module render_utils
 */

import { state, isFieldVisible, setState } from './state.js';
import {
	ICON_MAP, STATUS_ICON_MAP, SORT_OPTIONS,
	STATUS_COLOR_MAP, TYPE_COLOR_MAP,
	RATING_LABELS, TEXT_COLORS
} from './constants.js';
import {
	escapeHtml, escapeAttr, safeCreateIcons, checkOverflow, initCustomAutocomplete
} from './dom_utils.js';
import {
	getEnabledTypes, getEnabledStatuses, filterAndSortItems, groupItems
} from './filter_engine.js';
import { generateCardHtml, generateGroupCardHtml } from './card_renderer.js';

let gridObserver = null;
let hideLoadingTimer = null;
let collapsedSections = {};

/**
 * Calculates counts for types, statuses, and ratings based on current items.
 * @returns {Object} Item counts by category
 */
export function getCounts() {
	const enabledTypes = getEnabledTypes(state);
	const enabledStatuses = getEnabledStatuses(state);

	const visibleItems = state.items.filter((item) => {
		if (state.filterHiddenOnly) return item.isHidden;
		if (!state.isHidden && item.isHidden) return false;
		if (state.appSettings?.disabledTypes?.includes(item.type)) return false;
		if (state.appSettings?.disabledStatuses?.includes(item.status)) return false;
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
 * Sorts a copy of items based on state.sortBy and state.sortOrder.
 * @param {Array} arr
 * @returns {Array}
 */
export function sortItems(arr) {
	return [...arr].sort((a, b) => {
		let valA = a[state.sortBy] || '';
		let valB = b[state.sortBy] || '';
		if (state.sortBy === 'series') {
			const numA = parseFloat(a.seriesNumber) || 0;
			const numB = parseFloat(b.seriesNumber) || 0;
			const seriesA = (a.series || '').toLowerCase();
			const seriesB = (b.series || '').toLowerCase();
			if (seriesA === seriesB) {
				if (numA < numB) return state.sortOrder === 'asc' ? -1 : 1;
				if (numA > numB) return state.sortOrder === 'asc' ? 1 : -1;
				return 0;
			}
			valA = seriesA;
			valB = seriesB;
		} else {
			valA = String(valA).toLowerCase();
			valB = String(valB).toLowerCase();
		}
		if (valA < valB) return state.sortOrder === 'asc' ? -1 : 1;
		if (valA > valB) return state.sortOrder === 'asc' ? 1 : -1;
		return 0;
	});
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
			const groupTypes = ['All Groups', 'Author/Studio', 'Series', 'Universe', 'Tag'];
			const groupIcons = {
				'All Groups': 'folder-tree',
				'Author/Studio': 'users',
				Series: 'library',
				Universe: 'globe',
				Tag: 'tag'
			};

			groupTypes.forEach((t) => {
				const filterVal = t === 'All Groups' ? 'All' : t;
				const isActive = state.filterGroupTypes.includes(filterVal);
				const icon = groupIcons[t];

				const btnClass = isActive
					? 'bg-gradient-to-r from-indigo-500 to-purple-600 text-white font-black border-transparent shadow-xl ring-2 ring-indigo-500/30'
					: 'bg-white/80 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-700/60 text-zinc-600 dark:text-zinc-400 font-bold shadow-sm';

				typeHtml += `<button onclick="setFilterGroupType('${filterVal}')"
						class="flex items-center gap-2 px-4 py-2.5 rounded-2xl text-[11px] uppercase tracking-widest transition-all duration-300 ${btnClass} ${isActive ? 'scale-[1.03] translate-y-[-2px]' : 'hover:scale-[1.02] active:scale-95'}">
						<i data-lucide="${icon}" class="w-4 h-4 ${isActive ? 'opacity-100' : 'opacity-70'}"></i>
						${t}
					</button>`;

				const mobileBtnClass = isActive
					? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black font-bold shadow-md border-transparent'
					: 'bg-zinc-100 dark:bg-zinc-800 border-transparent text-zinc-600 dark:text-zinc-400 font-bold';

				typeHtmlMobile += `<button onclick="setFilterGroupType('${filterVal}'); event.stopPropagation();"
					class="flex items-center gap-1.5 px-2 py-2 rounded-lg text-[9px] font-bold uppercase tracking-wide border transition-all w-full ${mobileBtnClass}">
					<i data-lucide="${icon}" class="w-3 h-3 shrink-0"></i>
					<span class="truncate">${t}</span>
				</button>`;
			});

			typeHtml += `<div class="w-full h-px bg-zinc-200 dark:bg-zinc-800 my-2.5 opacity-60 rounded-full"></div>`;
			typeHtmlMobile += `<div class="col-span-2 h-px bg-zinc-200 dark:bg-zinc-800 my-1 opacity-60 rounded-full"></div>`;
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
				const baseColor = TYPE_COLOR_MAP[t]?.split(' ')[0].replace('text-', 'bg-') || 'bg-indigo-500';
				btnClass = `${baseColor} text-white border-transparent font-bold shadow-lg`;
			} else if (!isActive && t !== 'All') {
				btnClass = `${TYPE_COLOR_MAP[t] || ''} font-medium border bg-opacity-10`;
			}

			typeHtml += `<button onclick="setFilterType('${t}')"
					class="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wide border transition-all ${btnClass} ${isActive ? 'scale-110 shadow-lg' : 'hover:scale-105'}">
					<i data-lucide="${icon}" class="w-3.5 h-3.5 shrink-0"></i>
					<span class="truncate">${t}</span> <span class="px-1.5 py-0.5 rounded-full text-[9px] bg-black/20">${count}</span>
				</button>`;

			let mobileBtnClass = isActive
				? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-black font-bold shadow-md border-transparent'
				: 'bg-zinc-100 dark:bg-zinc-800 border-transparent text-zinc-600 dark:text-zinc-400 font-bold';

			if (isActive && t !== 'All') {
				const baseColor = TYPE_COLOR_MAP[t]?.split(' ')[0].replace('text-', 'bg-') || 'bg-indigo-500';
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
		const mappedBgColors = {
			'Reading/Watching': 'bg-amber-500',
			Completed: 'bg-emerald-500',
			Planning: 'bg-zinc-500',
			'On Hold': 'bg-indigo-500',
			Dropped: 'bg-red-500'
		};
		const bgClass = mappedBgColors[s] || 'bg-indigo-500';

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
			extra = `${s} <span class="px-1.5 py-0.5 rounded-full text-[9px] bg-black/20">${count}</span>`;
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
		const dirs = [{ val: 'asc', icon: 'arrow-up-narrow-wide', label: 'Asc' }, { val: 'desc', icon: 'arrow-down-narrow-wide', label: 'Desc' }];
		sortDirectionContainer.innerHTML = dirs.map((d) => {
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
			Any <span class="px-1.5 py-0.5 rounded-full text-[9px] ${anyCountClass}">${counts.ratingCounts.Any}</span>
		</button>`;

		const buttonsHtml = [1, 2, 3, 4].map((r) => {
			const isActive = state.filterRatings.includes(r);
			const colorClass = TEXT_COLORS[r];
			const count = counts.ratingCounts[r] || 0;

			const btnClass = isActive
				? `bg-zinc-50 dark:bg-zinc-800 ring-1 ring-zinc-300 dark:ring-zinc-600 shadow-lg ${colorClass} scale-110 opacity-100`
				: `bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 ${colorClass} hover:scale-105 opacity-80 dark:opacity-60 hover:opacity-100`;

			return `<button onclick="setFilterRating(${r})" class="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black uppercase transition-all duration-200 border border-transparent ${btnClass}">
				${RATING_LABELS[r]} <span class="px-1.5 py-0.5 rounded-full text-[9px] bg-black/10 dark:bg-black/30 text-zinc-600 dark:text-white/70 ml-1">${count}</span>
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
 * @param {Object} [countsArg]
 * @param {Array<string>} [enabledTypesArg]
 * @param {Array<string>} [enabledStatusesArg]
 * @param {boolean} [ratingAllowedArg]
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
			const groupDefs = [
				{ val: 'All', label: 'All', title: 'All Groups', icon: 'folder-tree' },
				{ val: 'Author/Studio', label: 'Creator', title: 'Author/Studio', icon: 'users' },
				{ val: 'Series', label: 'Series', title: 'Series', icon: 'library' },
				{ val: 'Universe', label: 'Universe', title: 'Universe', icon: 'globe' },
				{ val: 'Tag', label: 'Tag', title: 'Tag', icon: 'tag' }
			];
			groupRow.classList.remove('hidden');
			groupRow.classList.add('flex');
			groupRow.innerHTML = groupDefs.map((g) => {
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
				const baseColor = TYPE_COLOR_MAP[t]?.split(' ')[0].replace('text-', 'bg-') || 'bg-indigo-500';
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
		const mappedBgColors = {
			'Reading/Watching': 'bg-amber-500',
			Completed: 'bg-emerald-500',
			Planning: 'bg-zinc-500',
			'On Hold': 'bg-indigo-500',
			Anticipating: 'bg-purple-500',
			Dropped: 'bg-red-500'
		};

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
				const bgClass = mappedBgColors[s] || 'bg-indigo-500';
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
		const dirs = [
			{ val: 'asc', icon: 'arrow-up-narrow-wide', label: 'Asc' },
			{ val: 'desc', icon: 'arrow-down-narrow-wide', label: 'Desc' }
		];
		mobileSortDir.innerHTML = dirs.map((d) => {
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

	const rawTitleQuery = searchVal.replace(/(universe|author|series|type|tags?)=("([^"]*)"|([^"\s]+))/gi, '').trim();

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
					<button onclick="if(window.appState?.aggregationMode==='groups')window.toggleAggregationMode()" class="relative flex-1 flex items-center justify-center gap-2 py-2 rounded-xl transition-all z-10 ${state.aggregationMode !== 'groups' ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm ring-1 ring-black/5 dark:ring-white/10 font-bold' : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}">
						<i data-lucide="layout-grid" class="w-4 h-4"></i>
						<span class="text-[10px] font-black uppercase tracking-widest">Items</span>
					</button>
					<button onclick="if(window.appState?.aggregationMode!=='groups')window.toggleAggregationMode()" class="relative flex-1 flex items-center justify-center gap-2 py-2 rounded-xl transition-all z-10 ${state.aggregationMode === 'groups' ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm ring-1 ring-black/5 dark:ring-white/10 font-bold' : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}">
						<i data-lucide="folder-tree" class="w-4 h-4"></i>
						<span class="text-[10px] font-black uppercase tracking-widest">Groups</span>
					</button>
				</div>
				${state.aggregationMode === 'groups' ? `
				<div class="flex flex-col gap-1.5">
					${['All Groups', 'Author/Studio', 'Series', 'Universe', 'Tag'].map((t) => {
						const filterVal = t === 'All Groups' ? 'All' : t;
						const isActive = state.filterGroupTypes.includes(filterVal);
						const groupIcons = { 'All Groups': 'folder-tree', 'Author/Studio': 'users', Series: 'library', Universe: 'globe', Tag: 'tag' };
						const icon = groupIcons[t];
						const btnClass = isActive
							? 'bg-gradient-to-r from-indigo-500 to-purple-600 text-white shadow-lg font-bold'
							: 'bg-white/60 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800/50 text-zinc-500 dark:text-zinc-400 hover:bg-white dark:hover:bg-zinc-800 hover:text-zinc-900 transition-colors shadow-sm';
						return `
						<button onclick="window.setFilterGroupType('${filterVal}')" class="flex items-center gap-3 w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${btnClass}">
							<i data-lucide="${icon}" class="w-4 h-4 ${isActive ? 'opacity-100' : 'opacity-60'}"></i>
							<span>${t}</span>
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
							const baseColor = TYPE_COLOR_MAP[t]?.split(' ')[0].replace('text-', 'bg-') || 'bg-indigo-500';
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
							const baseColor = STATUS_COLOR_MAP[s]?.split(' ')[0].replace('text-', 'bg-') || 'bg-indigo-500';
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
						${[{ val: 'asc', label: 'Asc', icon: 'arrow-up-narrow-wide' }, { val: 'desc', label: 'Desc', icon: 'arrow-down-narrow-wide' }].map((dir) => {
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
					${!state.appSettings?.disabledFeatures?.includes('calendar') ? `<button onclick="window.openCalendarModal?.()" class="flex flex-col items-center justify-center py-2.5 px-2 rounded-xl border bg-white dark:bg-zinc-900/40 shadow-sm border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-white transition-all duration-300 active:scale-95"><i data-lucide="calendar" class="w-3.5 h-3.5 mb-1"></i><span class="text-[9px] font-black uppercase tracking-widest">Calendar</span></button>` : ''}
					${!state.appSettings?.disabledFeatures?.includes('stats') ? `<button onclick="openStatsModal()" class="flex flex-col items-center justify-center py-2.5 px-2 rounded-xl border bg-white dark:bg-zinc-900/40 shadow-sm border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-white transition-all duration-300 active:scale-95"><i data-lucide="pie-chart" class="w-3.5 h-3.5 mb-1"></i><span class="text-[9px] font-black uppercase tracking-widest">Stats</span></button>` : ''}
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
		// Update filter input query first, then re-render filters/sidebar so input reflects value immediately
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

/**
 * Renders the main grid or list view using filter_engine.
 */
export function renderGrid() {
	const container = document.getElementById('gridContainer');
	if (!container) return;

	const searchInput = document.getElementById('searchInput');
	const searchRaw = searchInput?.value || '';
	const searchVal = searchRaw.toLowerCase();
	const clearBtn = document.getElementById('clearSearchBtn');

	if (clearBtn) {
		clearBtn.classList.toggle('hidden', searchVal.length === 0);
	}

	const mobileSearchInput = document.getElementById('mobileSearchInput');
	if (mobileSearchInput && document.activeElement !== mobileSearchInput && mobileSearchInput.value !== searchRaw) {
		mobileSearchInput.value = searchRaw;
	}
	document.getElementById('mobileClearSearchBtn')?.classList.toggle('hidden', searchVal.length === 0);
	document.getElementById('mobileSearchActiveDot')?.classList.toggle('hidden', searchVal.trim().length === 0);

	const filtered = state.aggregationMode === 'groups'
		? groupItems(state.items, state, searchRaw)
		: filterAndSortItems(state.items, state, searchRaw);

	state.currentFilteredItems = filtered;
	state.visibleStart = 0;
	state.visibleLimit = getBatchSize();

	renderVisibleBatch(container);
}

/**
 * Renders the visible slice of filtered items/groups.
 * @param {HTMLElement} container
 */
function renderVisibleBatch(container) {
	if (!container) return;
	const filtered = state.currentFilteredItems;
	const emptyState = document.getElementById('emptyState');

	if (filtered.length === 0) {
		container.innerHTML = '';
		emptyState?.classList.remove('hidden');
		emptyState?.classList.add('flex');
		return;
	}

	emptyState?.classList.add('hidden');
	emptyState?.classList.remove('flex');

	if (typeof state.visibleStart === 'undefined') state.visibleStart = 0;

	const visibleItems = filtered.slice(state.visibleStart, state.visibleLimit);
	const html = visibleItems.map((item) => (
		state.aggregationMode === 'groups' ? generateGroupCardHtml(item) : generateCardHtml(item)
	)).join('');

	container.innerHTML = html;

	if (state.visibleLimit < filtered.length || state.appSettings?.paginationMode === 'combined') {
		if (state.appSettings?.paginationMode === 'combined') {
			renderPaginationFooter();
		} else {
			container.insertAdjacentHTML(
				'beforeend',
				'<div id="scroll-sentinel" class="w-full h-20 bg-transparent flex items-center justify-center pointer-events-none p-4"><div class="w-2 h-2 bg-zinc-300 dark:bg-zinc-700 rounded-full animate-bounce"></div></div>'
			);
			setupIntersectionObserver();
		}
	} else if (state.appSettings?.paginationMode === 'combined' && Math.ceil(filtered.length / getBatchSize()) > 1) {
		renderPaginationFooter();
	}

	safeCreateIcons(container);

	const visibleIds = visibleItems.map((i) => i.id).filter(Boolean);
	if (typeof requestIdleCallback === 'function') {
		requestIdleCallback(() => updateGridTruncation(visibleIds));
	} else {
		setTimeout(() => updateGridTruncation(visibleIds), 100);
	}
}

function setupIntersectionObserver() {
	if (gridObserver) gridObserver.disconnect();
	if (state.appSettings?.paginationMode === 'combined') {
		renderPaginationFooter();
		return;
	}

	gridObserver = new IntersectionObserver((entries) => {
		entries.forEach((entry) => {
			if (entry.isIntersecting) {
				loadMoreItems();
			}
		});
	}, { root: null, rootMargin: '400px', threshold: 0.1 });

	const sentinel = document.getElementById('scroll-sentinel');
	if (sentinel) gridObserver.observe(sentinel);
}

/**
 * Loads the next batch of items cleanly via insertAdjacentHTML.
 */
export function loadMoreItems() {
	const batchSize = getBatchSize();
	if (state.visibleLimit >= state.currentFilteredItems.length) return;

	const oldLimit = state.visibleLimit;
	state.visibleLimit += batchSize;

	const container = document.getElementById('gridContainer');
	if (!container) return;
	const filtered = state.currentFilteredItems;

	document.getElementById('scroll-sentinel')?.remove();
	document.getElementById('pagination-footer')?.remove();

	const nextBatch = filtered.slice(oldLimit, state.visibleLimit);
	const html = nextBatch.map((item) => (
		state.aggregationMode === 'groups' ? generateGroupCardHtml(item) : generateCardHtml(item)
	)).join('');

	container.insertAdjacentHTML('beforeend', html);

	if (state.visibleLimit < filtered.length) {
		if (state.appSettings?.paginationMode === 'combined') {
			renderPaginationFooter();
		} else {
			container.insertAdjacentHTML(
				'beforeend',
				'<div id="scroll-sentinel" class="w-full h-10 bg-transparent flex items-center justify-center pointer-events-none opacity-0"></div>'
			);
			const newSentinel = document.getElementById('scroll-sentinel');
			if (gridObserver && newSentinel) gridObserver.observe(newSentinel);
		}
	} else if (state.appSettings?.paginationMode === 'combined') {
		renderPaginationFooter();
	}

	safeCreateIcons(container);
	const nextBatchIds = nextBatch.map((i) => i.id).filter(Boolean);
	if (typeof requestIdleCallback === 'function') {
		requestIdleCallback(() => updateGridTruncation(nextBatchIds));
	} else {
		setTimeout(() => updateGridTruncation(nextBatchIds), 100);
	}
}

function renderPaginationFooter() {
	const container = document.getElementById('gridContainer');
	if (!container) return;

	document.getElementById('pagination-footer')?.remove();

	const totalItems = state.currentFilteredItems.length;
	const batchSize = getBatchSize();
	const totalPages = Math.ceil(totalItems / batchSize);
	const currentPage = Math.ceil(state.visibleLimit / batchSize);

	if (totalItems <= state.visibleLimit && state.visibleStart === 0 && totalPages <= 1) return;

	const footer = document.createElement('div');
	footer.id = 'pagination-footer';
	footer.className = 'w-full py-8 flex flex-col items-center gap-4 col-span-full';

	const canLoadMore = state.visibleLimit < totalItems;
	const loadMoreBtn = canLoadMore
		? `<button onclick="window.loadMoreItems()"
			class="px-6 py-2.5 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-full text-zinc-700 dark:text-zinc-300 font-heading font-bold uppercase tracking-widest text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-indigo-500 dark:hover:text-indigo-400 transition-all shadow-sm hover:shadow-md hover:scale-105 active:scale-95">
			Load More
		</button>`
		: '<div class="text-xs font-bold text-zinc-400 dark:text-zinc-600 uppercase tracking-widest">End of Results</div>';

	let pagesHtml = '';
	if (totalPages > 1) {
		const generatePageBtn = (p) => {
			const isActive = p === currentPage;
			const activeClass = isActive
				? 'bg-indigo-600 text-white border-transparent'
				: 'bg-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-500 dark:hover:text-zinc-300 border-transparent hover:bg-black/5 dark:hover:bg-white/5';

			return `<button onclick="window.goToPage(${p})"
				class="w-8 h-8 rounded-lg text-xs font-bold transition-all ${activeClass}">
				${p}
			</button>`;
		};

		const range = [];
		if (totalPages <= 7) {
			for (let i = 1; i <= totalPages; i++) range.push(i);
		} else {
			range.push(1);
			if (currentPage > 3) range.push('...');
			const start = Math.max(2, currentPage - 1);
			const end = Math.min(totalPages - 1, currentPage + 1);
			for (let i = start; i <= end; i++) range.push(i);
			if (currentPage < totalPages - 2) range.push('...');
			range.push(totalPages);
		}

		const prevDisabled = currentPage === 1;
		const prevBtn = `<button onclick="${prevDisabled ? '' : `window.goToPage(${currentPage - 1})`}"
				class="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-black/5 dark:hover:bg-white/5 transition-all ${prevDisabled ? 'opacity-30 cursor-not-allowed' : 'hover:text-indigo-500'}">
				<i data-lucide="chevron-left" class="w-4 h-4"></i>
			</button>`;

		const nextDisabled = currentPage === totalPages;
		const nextBtn = `<button onclick="${nextDisabled ? '' : `window.goToPage(${currentPage + 1})`}"
				class="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-black/5 dark:hover:bg-white/5 transition-all ${nextDisabled ? 'opacity-30 cursor-not-allowed' : 'hover:text-indigo-500'}">
				<i data-lucide="chevron-right" class="w-4 h-4"></i>
			</button>`;

		pagesHtml = `<div class="flex items-center gap-1">
			${prevBtn}
			${range.map((r) => (r === '...' ? '<span class="text-zinc-400 text-xs px-2">...</span>' : generatePageBtn(r))).join('')}
			${nextBtn}
		</div>`;
	}

	footer.innerHTML = `${canLoadMore ? loadMoreBtn : ''}${pagesHtml}`;
	container.appendChild(footer);
	safeCreateIcons(footer);
}

/**
 * Jumps to a specific page.
 * @param {number} page
 */
export function goToPage(page) {
	const batchSize = getBatchSize();
	state.visibleStart = (page - 1) * batchSize;
	state.visibleLimit = page * batchSize;

	if (state.visibleStart < 0) state.visibleStart = 0;
	if (state.visibleLimit > state.currentFilteredItems.length) state.visibleLimit = state.currentFilteredItems.length;

	renderVisibleBatch(document.getElementById('gridContainer'));

	const grid = document.getElementById('gridContainer');
	if (grid) {
		const top = grid.getBoundingClientRect().top + window.scrollY - 100;
		window.scrollTo({ top, behavior: 'smooth' });
	}
}

/**
 * Resolves batch size from settings for the current view mode.
 * @returns {number}
 */
export function getBatchSize() {
	const s = state.appSettings;
	const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
	if (!s || !s.itemsPerPage) return isMobile ? 24 : (state.BATCH_SIZE || 60);

	let key = 'grid';
	if (state.viewMode === 'list') {
		key = state.showDetails ? 'list_details' : 'list';
	} else {
		key = state.showDetails ? 'grid_details' : 'grid';
	}

	const configured = parseInt(s.itemsPerPage[key], 10) || 60;
	if (isMobile) {
		return state.showDetails ? Math.min(configured, 18) : Math.min(configured, 42);
	}
	return configured;
}

/**
 * Checks truncated elements in the grid/list for overflow.
 * @param {Array<string>|null} [itemIds]
 */
export function updateGridTruncation(itemIds = null) {
	const processOverflow = (id) => {
		checkOverflow(`desc-${id}`, `btn-desc-${id}`);
		checkOverflow(`list-notes-${id}`, `btn-list-notes-${id}`);
		checkOverflow(`review-${id}`, `btn-review-${id}`);
	};

	if (itemIds && Array.isArray(itemIds)) {
		itemIds.forEach(processOverflow);
	} else {
		document.querySelectorAll('[id^="desc-"]').forEach((el) => {
			processOverflow(el.id.replace('desc-', ''));
		});
	}
}

/**
 * Displays a loading overlay over the grid container.
 */
export function showGridLoading() {
	if (hideLoadingTimer) {
		clearTimeout(hideLoadingTimer);
		hideLoadingTimer = null;
	}

	const grid = document.getElementById('gridContainer');
	if (!grid) return;

	grid.classList.add('opacity-40', 'pointer-events-none');

	let overlay = document.getElementById('globalLoadingOverlay');
	if (!overlay) {
		overlay = document.createElement('div');
		overlay.id = 'globalLoadingOverlay';
		overlay.className = 'absolute inset-0 flex flex-col items-center justify-center z-10';

		const main = document.querySelector('main');
		if (main) {
			if (getComputedStyle(main).position === 'static') main.style.position = 'relative';
			main.appendChild(overlay);
		} else {
			grid.parentElement?.appendChild(overlay);
		}

		overlay.innerHTML = `
			<div class="bg-white/80 dark:bg-zinc-900/80 backdrop-blur-sm p-6 rounded-2xl shadow-xl border border-zinc-200 dark:border-zinc-800 flex flex-col items-center gap-4 animate-enter">
				<i data-lucide="loader-2" class="w-8 h-8 text-indigo-500 animate-spin"></i>
				<div class="text-sm font-bold text-zinc-600 dark:text-zinc-300 tracking-wide uppercase">
					Loading Library...
				</div>
			</div>
		`;
		safeCreateIcons(overlay);
	}

	overlay.classList.remove('hidden', 'opacity-0');
	overlay.classList.add('flex', 'opacity-100');
}

/**
 * Hides the loading overlay cleanly without racing against subsequent showGridLoading calls.
 */
export function hideGridLoading() {
	if (hideLoadingTimer) {
		clearTimeout(hideLoadingTimer);
		hideLoadingTimer = null;
	}

	const grid = document.getElementById('gridContainer');
	if (grid) grid.classList.remove('opacity-40', 'pointer-events-none');

	const overlay = document.getElementById('globalLoadingOverlay');
	if (overlay) {
		overlay.classList.add('opacity-0');
		hideLoadingTimer = setTimeout(() => {
			overlay.classList.remove('flex');
			overlay.classList.add('hidden');
			hideLoadingTimer = null;
		}, 300);
	}
}

window.loadMoreItems = loadMoreItems;
window.goToPage = goToPage;
