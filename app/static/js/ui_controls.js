/**
 * @fileoverview Theme, filter/sort/view toggles, UI synchronization, and mobile sheet controls.
 * @module ui_controls
 */

import { state, setState } from './state.js';
import { renderFilters, renderGrid } from './render_utils.js';
import { getEnabledTypes, getEnabledStatuses, extractFilterPrefixes } from './filter_engine.js';
import { safeCreateIcons } from './dom_utils.js';

export const MOBILE_SEARCH_CLASSES = [
	'max-lg:absolute', 'max-lg:inset-0', 'max-lg:w-full',
	'max-lg:bg-white', 'max-lg:dark:bg-[#0c0c0e]', 'max-lg:rounded-2xl', 'max-lg:px-3'
];

/**
 * Toggles a filter value inside an ``['All']``-sentinel array for single or multi-select modes.
 * Pure helper shared by type, group-type, and status filters.
 * @param {Array<string>} currentList
 * @param {string} value
 * @param {number} maxCount
 * @param {boolean} isMultiSelect
 * @returns {Array<string>}
 */
export function toggleMultiSelectValue(currentList, value, maxCount, isMultiSelect) {
	if (!isMultiSelect) return [value];
	if (value === 'All') return ['All'];

	const next = currentList.includes('All') ? [] : [...currentList];
	const idx = next.indexOf(value);
	if (idx !== -1) {
		next.splice(idx, 1);
		return next.length === 0 ? ['All'] : next;
	}
	next.push(value);
	return next.length >= maxCount ? ['All'] : next;
}

// =============================================================================
// THEME
// =============================================================================

export function updateThemeIcon() {
	const isDark = document.documentElement.classList.contains('dark');
	['themeIcon', 'themeIconMobile', 'themeIconBottom'].forEach((id) => {
		const icon = document.getElementById(id);
		if (icon) icon.setAttribute('data-lucide', isDark ? 'moon' : 'sun');
	});
	safeCreateIcons();
}

export function toggleTheme() {
	const isDark = document.documentElement.classList.toggle('dark');
	setState('theme', isDark ? 'dark' : 'light');
	updateThemeIcon();

	if (state.advancedFiltersEnabled) {
		renderFilters();
	}

	const statsModal = document.getElementById('statsModal');
	if (statsModal && !statsModal.classList.contains('hidden')) {
		window.openStatsModal?.();
	}
}

// =============================================================================
// FILTER, SORT & VIEW HANDLERS
// =============================================================================

export function setFilterType(type) {
	const maxTypes = getEnabledTypes(state).length || 5;
	state.filterTypes = toggleMultiSelectValue(state.filterTypes, type, maxTypes, state.isMultiSelect);
	renderFilters();
	renderGrid();
}

export function setFilterGroupType(type) {
	state.filterGroupTypes = toggleMultiSelectValue(state.filterGroupTypes, type, 4, state.isMultiSelect);
	renderFilters();
	renderGrid();
}

export function setFilterStatus(status) {
	const maxStatuses = getEnabledStatuses(state).length || 6;
	state.filterStatuses = toggleMultiSelectValue(state.filterStatuses, status, maxStatuses, state.isMultiSelect);
	state.filterRatings = [];
	renderFilters();
	renderGrid();
}

export function setFilterRating(r) {
	if (r === 'Any') {
		state.filterRatings = [];
	} else if (state.isMultiSelect) {
		if (state.filterRatings.includes(r)) {
			state.filterRatings = state.filterRatings.filter((v) => v !== r);
		} else {
			state.filterRatings.push(r);
		}
		if (state.filterRatings.length === 4) state.filterRatings = [];
	} else if (state.filterRatings.includes(r) && state.filterRatings.length === 1) {
		state.filterRatings = [];
	} else {
		state.filterRatings = [r];
	}
	renderFilters();
	renderGrid();
}

export function setSortBy(field) {
	setState('sortBy', field);
	renderFilters();
	renderGrid();
}

export function setSortOrder(order) {
	setState('sortOrder', order);
	renderFilters();
	renderGrid();
}

export function applyGridContainerClasses(mode) {
	const container = document.getElementById('gridContainer');
	if (!container) return;

	if (mode === 'grid') {
		container.className = state.advancedFiltersEnabled
			? 'grid grid-cols-2 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3 sm:gap-6 pb-36 md:pb-20 animate-enter'
			: 'grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3 sm:gap-6 pb-36 md:pb-20 animate-enter';
	} else {
		container.className = 'flex flex-col gap-3 sm:gap-4 pb-36 md:pb-20 animate-enter max-w-4xl mx-auto';
	}
}

export function setViewMode(mode) {
	setState('viewMode', mode);
	syncViewModeUI();
	applyGridContainerClasses(mode);
	renderGrid();
}

export function toggleViewMode() {
	setViewMode(state.viewMode === 'grid' ? 'list' : 'grid');
}

// =============================================================================
// UI SYNCHRONIZATION HELPERS
// =============================================================================

export function syncMultiSelectUI() {
	document.querySelectorAll('.multiSelect-btn').forEach((btn) => {
		if (state.isMultiSelect) {
			btn.classList.add('bg-emerald-500', 'text-white', 'shadow-lg', 'shadow-emerald-500/20', 'border-emerald-500');
			btn.classList.remove('text-zinc-400', 'text-zinc-600', 'text-zinc-500', 'dark:text-zinc-400', 'bg-white/10', 'bg-zinc-200/50', 'dark:bg-zinc-800', 'border-zinc-200', 'dark:border-zinc-700', 'hover:text-white');
		} else {
			btn.classList.remove('bg-emerald-500', 'text-white', 'shadow-lg', 'shadow-emerald-500/20', 'border-emerald-500');
			btn.classList.add('text-zinc-600', 'dark:text-zinc-400', 'bg-zinc-200/50', 'dark:bg-zinc-800', 'border-zinc-200', 'dark:border-zinc-700', 'hover:text-white');
		}
	});
}

export function syncHiddenUI() {
	document.querySelectorAll('.hidden-btn').forEach((btn) => {
		if (state.isHidden) {
			btn.classList.add('bg-red-500', 'text-white', 'shadow-lg', 'shadow-red-500/20');
			btn.classList.remove('text-red-400', 'bg-red-500/10', 'text-zinc-400', 'text-zinc-500', 'dark:text-zinc-400');
		} else {
			btn.classList.remove('bg-red-500', 'text-white', 'shadow-lg', 'shadow-red-500/20');
			btn.classList.add('text-zinc-500', 'dark:text-zinc-400');
		}
	});

	document.querySelectorAll('.hiddenOnly-btn').forEach((btn) => {
		btn.classList.toggle('hidden', !state.isHidden);
	});
}

export function syncDetailsUI() {
	document.querySelectorAll('.details-btn').forEach((btn) => {
		if (state.showDetails) {
			btn.classList.add('bg-indigo-500', 'text-white', 'shadow-lg', 'shadow-indigo-500/20', 'border-indigo-500');
			btn.classList.remove('text-zinc-400', 'text-zinc-600', 'text-zinc-500', 'dark:text-zinc-400', 'bg-zinc-200/50', 'dark:bg-zinc-800', 'border-zinc-200', 'dark:border-zinc-700', 'hover:text-white');
		} else {
			btn.classList.remove('bg-indigo-500', 'text-white', 'shadow-lg', 'shadow-indigo-500/20', 'border-indigo-500');
			btn.classList.add('text-zinc-600', 'dark:text-zinc-400', 'bg-zinc-200/50', 'dark:bg-zinc-800', 'border-zinc-200', 'dark:border-zinc-700', 'hover:text-white');
		}
	});
	const dockBtn = document.getElementById('mobileDockDetailsBtn');
	if (dockBtn) {
		dockBtn.className = `flex-1 min-w-0 min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl active:scale-95 transition-all ${
			state.showDetails
				? 'bg-indigo-500 text-white shadow-md shadow-indigo-500/25 font-black'
				: 'text-zinc-500 dark:text-zinc-400'
		}`;
	}
}

export function syncHiddenOnlyUI() {
	document.querySelectorAll('.hiddenOnly-btn').forEach((btn) => {
		if (state.filterHiddenOnly) {
			btn.classList.add('bg-red-500', 'text-white', 'border-red-400', 'shadow-lg', 'shadow-red-500/20');
			btn.classList.remove('text-zinc-500', 'text-zinc-700', 'hover:text-red-400', 'border-transparent');
		} else {
			btn.classList.remove('bg-red-500', 'text-white', 'border-red-400', 'shadow-lg', 'shadow-red-500/20');
			btn.classList.add('text-zinc-700', 'dark:text-zinc-300', 'border-transparent');
		}
	});
}

export function syncViewModeUI() {
	const isGrid = state.viewMode === 'grid';
	const applyViewClasses = (btn, isActive) => {
		if (isActive) {
			btn.classList.add('bg-zinc-800', 'dark:bg-zinc-100', 'text-white', 'dark:text-black', 'shadow-md', 'border-transparent');
			btn.classList.remove('text-zinc-400', 'text-zinc-500', 'dark:text-white', 'bg-zinc-200', 'dark:bg-zinc-700', 'bg-zinc-200/50', 'dark:bg-zinc-800', 'border-zinc-200', 'dark:border-zinc-700', 'hover:text-white');
		} else {
			btn.classList.remove('bg-zinc-800', 'dark:bg-zinc-100', 'text-white', 'dark:text-black', 'shadow-md', 'border-transparent');
			btn.classList.add('text-zinc-400', 'bg-zinc-200/50', 'dark:bg-zinc-800', 'border-zinc-200', 'dark:border-zinc-700', 'hover:text-white');
		}
	};

	document.querySelectorAll('.view-grid-btn').forEach((btn) => applyViewClasses(btn, isGrid));
	document.querySelectorAll('.view-list-btn').forEach((btn) => applyViewClasses(btn, !isGrid));

	const dockViewIcon = document.getElementById('mobileDockViewIcon');
	const dockViewLabel = document.getElementById('mobileDockViewLabel');
	if (dockViewIcon) {
		dockViewIcon.setAttribute('data-lucide', isGrid ? 'layout-grid' : 'list');
		safeCreateIcons(dockViewIcon.parentElement);
	}
	if (dockViewLabel) {
		dockViewLabel.textContent = isGrid ? 'Grid' : 'List';
	}
}

// =============================================================================
// TOGGLES, MOBILE SHEETS & MENUS
// =============================================================================

export function toggleMultiSelect() {
	setState('isMultiSelect', !state.isMultiSelect);
	syncMultiSelectUI();
	if (!state.isMultiSelect) {
		if (state.filterTypes.length > 1) state.filterTypes = ['All'];
		if (state.filterGroupTypes.length > 1) state.filterGroupTypes = ['All'];
		if (state.filterStatuses.length > 1) state.filterStatuses = ['All'];
		state.filterRatings = [];
	}
	renderFilters();
	renderGrid();
}

export function toggleHidden() {
	setState('isHidden', !state.isHidden);
	syncHiddenUI();
	if (!state.isHidden && state.filterHiddenOnly) {
		toggleHiddenOnly();
	}
	renderFilters();
	renderGrid();
}

export function toggleDetails() {
	setState('showDetails', !state.showDetails);
	syncDetailsUI();
	renderFilters();
	renderGrid();
}

export function toggleHiddenOnly() {
	setState('filterHiddenOnly', !state.filterHiddenOnly);
	syncHiddenOnlyUI();
	renderFilters();
	renderGrid();
}

export function toggleSearch() {
	const container = document.getElementById('searchBarContainer');
	const input = document.getElementById('searchInput');
	if (!container) return;

	const isHidden = container.classList.contains('hidden');
	if (isHidden) {
		container.classList.remove('hidden');
		container.classList.add('flex', ...MOBILE_SEARCH_CLASSES);
		input?.focus();
	} else {
		container.classList.add('hidden');
		container.classList.remove('flex', ...MOBILE_SEARCH_CLASSES);
	}
}

export function openMobileSearch() {
	if (window.innerWidth < 768) {
		toggleMobileSearchDrawer(true);
		return;
	}
	const container = document.getElementById('searchBarContainer');
	const input = document.getElementById('searchInput');
	if (!container) return;

	if (container.classList.contains('hidden')) {
		container.classList.remove('hidden');
		container.classList.add('flex', ...MOBILE_SEARCH_CLASSES);
	}
	window.scrollTo({ top: 0, behavior: 'smooth' });
	setTimeout(() => input?.focus(), 50);
}

export function toggleMobileFilterStrip() {
	const next = state.mobileFilterStripOpen === false;
	setState('mobileFilterStripOpen', next);
	renderFilters();
}

export function toggleMobileSearchDrawer(forceState) {
	const drawer = document.getElementById('mobileSearchDrawer');
	const btn = document.getElementById('mobileSearchToggleBtn');
	const input = document.getElementById('mobileSearchInput');
	if (!drawer) return;

	const shouldOpen = typeof forceState === 'boolean'
		? forceState
		: drawer.classList.contains('hidden');

	if (shouldOpen) {
		closeMobileMoreSheet();
		drawer.classList.remove('hidden');
		drawer.classList.add('flex');
		btn?.classList.add('ring-2', 'ring-indigo-500');
		document.querySelector('main')?.classList.add('mobile-search-open');
		window.scrollTo({ top: 0, behavior: 'instant' });
		input?.focus({ preventScroll: true });
	} else {
		drawer.classList.add('hidden');
		drawer.classList.remove('flex');
		btn?.classList.remove('ring-2', 'ring-indigo-500');
		document.querySelector('main')?.classList.remove('mobile-search-open');
		document.getElementById('mobileBottomNav')?.classList.remove('hidden');
		input?.blur();
	}
}

let mobileMoreOutsideHandler = null;

export function closeMobileMoreSheet() {
	const sheet = document.getElementById('mobileMoreSheet');
	const btn = document.getElementById('mobileMoreToggleBtn');
	if (!sheet) return;

	sheet.classList.add('hidden');
	sheet.classList.remove('flex');
	btn?.classList.remove('text-indigo-600', 'dark:text-indigo-400', 'bg-indigo-500/10', 'font-black');
	btn?.classList.add('text-zinc-500', 'dark:text-zinc-400');

	if (mobileMoreOutsideHandler) {
		document.removeEventListener('click', mobileMoreOutsideHandler);
		mobileMoreOutsideHandler = null;
	}
}

export function toggleMobileMoreSheet() {
	const sheet = document.getElementById('mobileMoreSheet');
	const btn = document.getElementById('mobileMoreToggleBtn');
	if (!sheet) return;

	if (!sheet.classList.contains('hidden')) {
		closeMobileMoreSheet();
		return;
	}

	toggleMobileSearchDrawer(false);
	sheet.classList.remove('hidden');
	sheet.classList.add('flex');
	btn?.classList.add('text-indigo-600', 'dark:text-indigo-400', 'bg-indigo-500/10', 'font-black');
	btn?.classList.remove('text-zinc-500', 'dark:text-zinc-400');

	if (mobileMoreOutsideHandler) {
		document.removeEventListener('click', mobileMoreOutsideHandler);
	}
	mobileMoreOutsideHandler = (e) => {
		if (!sheet.contains(e.target) && !btn?.contains(e.target)) {
			closeMobileMoreSheet();
		}
	};
	setTimeout(() => {
		if (mobileMoreOutsideHandler) document.addEventListener('click', mobileMoreOutsideHandler);
	}, 0);
}

let sortMenuOutsideHandler = null;

export function closeSortMenu() {
	const container = document.getElementById('sortMenuContainer');
	const btn = document.getElementById('sortMobileToggle');
	const indicator = document.getElementById('sortActiveIndicator');
	if (!container) return;

	container.classList.add('hidden');
	container.classList.remove('flex');
	btn?.classList.remove('bg-black/5', 'dark:bg-white/5', 'text-zinc-900', 'dark:text-white');
	btn?.classList.add('text-zinc-600', 'dark:text-zinc-400');
	indicator?.classList.add('hidden');

	if (sortMenuOutsideHandler) {
		document.removeEventListener('click', sortMenuOutsideHandler);
		sortMenuOutsideHandler = null;
	}
}

export function toggleSortMenu() {
	const container = document.getElementById('sortMenuContainer');
	const btn = document.getElementById('sortMobileToggle');
	const indicator = document.getElementById('sortActiveIndicator');
	if (!container) return;

	if (!container.classList.contains('hidden')) {
		closeSortMenu();
		return;
	}

	if (sortMenuOutsideHandler) {
		document.removeEventListener('click', sortMenuOutsideHandler);
		sortMenuOutsideHandler = null;
	}

	container.classList.remove('hidden');
	container.classList.add('flex');
	btn?.classList.add('bg-black/5', 'dark:bg-white/5', 'text-zinc-900', 'dark:text-white');
	btn?.classList.remove('text-zinc-600', 'dark:text-zinc-400');
	indicator?.classList.remove('hidden');

	sortMenuOutsideHandler = (e) => {
		if (!container.contains(e.target) && !btn?.contains(e.target)) {
			closeSortMenu();
		}
	};
	setTimeout(() => {
		if (sortMenuOutsideHandler) document.addEventListener('click', sortMenuOutsideHandler);
	}, 0);
}

// =============================================================================
// SEARCH, SMART FILTER & ADVANCED SIDEBAR TOGGLE
// =============================================================================

export function smartFilter(e, key, val) {
	if (e) e.stopPropagation();
	const input = document.getElementById('searchInput');
	if (!input) return;

	let term = val;
	const isQuoted = val.length > 1
		&& ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")));
	if (!isQuoted && val.includes(' ')) term = `"${val}"`;

	const newFilter = `${key}=${term}`;
	const existingTokens = extractFilterPrefixes(input.value).map((t) => t.toLowerCase());
	if (!existingTokens.includes(newFilter.toLowerCase())) {
		input.value = `${input.value} ${newFilter}`.trim();
		renderGrid();
	}
	window.closeDetail?.();
}

export function clearSearch() {
	const input = document.getElementById('searchInput');
	if (input) input.value = '';
	const mobileInput = document.getElementById('mobileSearchInput');
	if (mobileInput) mobileInput.value = '';
	renderGrid();
}

export function toggleAdvancedFilters() {
	const newState = !state.advancedFiltersEnabled;
	setState('advancedFiltersEnabled', newState);

	const dot = document.querySelector('#sidebarToggleDot .dot');
	const dotBg = document.getElementById('sidebarToggleDot');
	dot?.classList.toggle('translate-x-4', newState);
	dotBg?.classList.toggle('bg-indigo-500', newState);

	renderFilters();
	setViewMode(state.viewMode);
}

export function syncSidebarFilter(key, value) {
	const searchInput = document.getElementById('searchInput');
	if (!searchInput) return;

	let currentVal = (searchInput.value || '')
		.replace(new RegExp(`${key}=("([^"]*)"|([^"\\s]+))`, 'gi'), '')
		.trim();

	if (value && value.trim()) {
		const cleanVal = value.trim().replace(/"/g, '');
		const quote = cleanVal.includes(' ') ? '"' : '';
		currentVal = `${currentVal} ${key}=${quote}${cleanVal}${quote}`.trim();
	}

	searchInput.value = currentVal;
	renderGrid();
}

export function syncSidebarTitleSearch(value) {
	const searchInput = document.getElementById('searchInput');
	if (!searchInput) return;

	const filters = extractFilterPrefixes(searchInput.value);
	searchInput.value = `${value.trim()} ${filters.join(' ')}`.trim();
	renderGrid();
}

window.toggleTheme = toggleTheme;
window.setFilterType = setFilterType;
window.setFilterGroupType = setFilterGroupType;
window.setFilterStatus = setFilterStatus;
window.setFilterRating = setFilterRating;
window.setSortBy = setSortBy;
window.setSortOrder = setSortOrder;
window.setViewMode = setViewMode;
window.toggleViewMode = toggleViewMode;
window.toggleMultiSelect = toggleMultiSelect;
window.toggleHidden = toggleHidden;
window.toggleDetails = toggleDetails;
window.toggleHiddenOnly = toggleHiddenOnly;
window.toggleSearch = toggleSearch;
window.openMobileSearch = openMobileSearch;
window.toggleMobileFilterStrip = toggleMobileFilterStrip;
window.toggleMobileSearchDrawer = toggleMobileSearchDrawer;
window.closeMobileMoreSheet = closeMobileMoreSheet;
window.toggleMobileMoreSheet = toggleMobileMoreSheet;
window.toggleSortMenu = toggleSortMenu;
window.smartFilter = smartFilter;
window.clearSearch = clearSearch;
window.toggleAdvancedFilters = toggleAdvancedFilters;
window.syncSidebarFilter = syncSidebarFilter;
window.syncSidebarTitleSearch = syncSidebarTitleSearch;
