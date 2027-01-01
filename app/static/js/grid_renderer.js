/**
 * @fileoverview Grid/list batch rendering, infinite scroll, pagination, and loading overlay.
 * @module grid_renderer
 */

import { state } from './state.js';
import { safeCreateIcons } from './dom_utils.js';
import { filterAndSortItems, groupItems } from './filter_engine.js';
import { generateCardHtml, generateGroupCardHtml } from './card_renderer.js';

let gridObserver = null;
let hideLoadingTimer = null;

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

	if (state.appSettings?.paginationMode === 'combined') {
		renderPaginationFooter();
	} else if (state.visibleLimit < filtered.length) {
		container.insertAdjacentHTML(
			'beforeend',
			'<div id="scroll-sentinel" class="w-full h-20 bg-transparent flex items-center justify-center pointer-events-none p-4"><div class="w-2 h-2 bg-zinc-300 dark:bg-zinc-700 rounded-full animate-bounce"></div></div>'
		);
		setupIntersectionObserver();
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
 * Re-renders one visible card in place, keeping its position, loaded cover, and keyboard focus.
 * @param {Object} item
 */
export function refreshCard(item) {
	const oldCard = document.querySelector(`#gridContainer [data-item-id="${CSS.escape(item.id)}"]`);
	if (!oldCard) return;

	const hadFocus = oldCard.contains(document.activeElement);
	const temp = document.createElement('div');
	temp.innerHTML = generateCardHtml(item);
	const newCard = temp.firstElementChild;

	const oldCover = oldCard.querySelector('img');
	if (oldCover) newCard.querySelector('img')?.replaceWith(oldCover);

	oldCard.replaceWith(newCard);
	safeCreateIcons(newCard);
	updateGridTruncation([item.id]);
	if (hadFocus) (newCard.querySelector('[data-step-progress-id]') || newCard).focus({ preventScroll: true });
}

/**
 * Loads the next batch of items cleanly via document fragment append.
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
	const temp = document.createElement('div');
	temp.innerHTML = nextBatch.map((item) => (
		state.aggregationMode === 'groups' ? generateGroupCardHtml(item) : generateCardHtml(item)
	)).join('');
	const newNodes = Array.from(temp.children);
	const frag = document.createDocumentFragment();
	newNodes.forEach((node) => frag.appendChild(node));
	container.appendChild(frag);
	newNodes.forEach((node) => safeCreateIcons(node));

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
 * Checks truncated elements in the grid/list for overflow in two phases
 * (batched DOM reads followed by DOM writes) to avoid layout thrashing.
 * @param {Array<string>|null} [itemIds]
 */
export function updateGridTruncation(itemIds = null) {
	const ids = (itemIds && Array.isArray(itemIds))
		? itemIds
		: Array.from(document.querySelectorAll('[id^="desc-"]')).map((el) => el.id.replace('desc-', ''));

	const measurements = [];
	for (const id of ids) {
		for (const prefix of ['desc', 'list-notes', 'review']) {
			const content = document.getElementById(`${prefix}-${id}`);
			const target = document.getElementById(`btn-${prefix}-${id}`);
			if (content && target) {
				measurements.push({ target, overflow: content.scrollHeight > content.clientHeight + 4 });
			}
		}
	}
	for (const { target, overflow } of measurements) {
		target.classList.toggle('hidden', !overflow);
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
window.showGridLoading = showGridLoading;
window.hideGridLoading = hideGridLoading;
