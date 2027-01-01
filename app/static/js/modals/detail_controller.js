/**
 * @fileoverview Detail modal controller (open, close, navigation, scroll, edit/delete).
 * @module modals/detail_controller
 */

import { state } from '../state.js';
import { getTypeSlug } from '../constants.js';
import { loadItems, deleteItem } from '../api_service.js';
import { filterAndSortItems } from '../filter_engine.js';
import { renderDetailView } from '../main_helpers.js';
import { updateDetailBadges } from './detail_view.js';
import { showToast, showRichToast } from '../toast.js';

let currentDetailItemId = null;

function getFilteredSortedItems() {
	const searchInput = document.getElementById('searchInput');
	return filterAndSortItems(state.items, state, searchInput?.value || '');
}

function updateDetailNavButtons() {
	const filteredItems = getFilteredSortedItems();
	const currentIndex = filteredItems.findIndex((i) => i.id === currentDetailItemId);
	const isPrevDisabled = currentIndex <= 0;
	const isNextDisabled = currentIndex >= filteredItems.length - 1 || currentIndex === -1;

	['detailNavPrev', 'detailMobileNavPrev'].forEach((id) => {
		const btn = document.getElementById(id);
		if (btn) btn.disabled = isPrevDisabled;
	});
	['detailNavNext', 'detailMobileNavNext'].forEach((id) => {
		const btn = document.getElementById(id);
		if (btn) btn.disabled = isNextDisabled;
	});
}

function applyDetailThemeColor(item) {
	const typeColorVar = `var(--col-${getTypeSlug(item.type || 'book')})`;
	const modalContent = document.getElementById('detailModalContent');
	if (modalContent) {
		modalContent.style.setProperty('--theme-col', typeColorVar);
		modalContent.style.borderColor = typeColorVar;
		modalContent.classList.add('border-[color:var(--theme-col)]');
	}
	document.getElementById('detailNavPrev')?.style.setProperty('--theme-col', typeColorVar);
	document.getElementById('detailNavNext')?.style.setProperty('--theme-col', typeColorVar);
}

export function openDetail(id) {
	const item = state.items.find((i) => i.id === id);
	if (!item) return;

	currentDetailItemId = id;
	const modal = document.getElementById('detailModal');
	const content = document.getElementById('detailContent');
	if (!modal || !content) return;

	applyDetailThemeColor(item);
	modal.classList.remove('hidden');
	setTimeout(() => modal.classList.remove('opacity-0'), 10);
	renderDetailView(item, content);
	updateDetailNavButtons();
}

/**
 * Refreshes the open detail view after its item changed, if that item is the one shown.
 * @param {Object} item
 * @param {boolean} [full=false] - Re-render everything (keeping scroll) instead of only the badges
 */
export function refreshDetail(item, full = false) {
	if (currentDetailItemId !== item.id) return;
	if (!full) {
		updateDetailBadges(item);
		return;
	}

	const content = document.getElementById('detailContent');
	if (!content) return;
	const contentTop = content.scrollTop;
	const paneTop = document.getElementById('detailScrollPane')?.scrollTop || 0;
	renderDetailView(item, content);
	content.scrollTop = contentTop;
	const pane = document.getElementById('detailScrollPane');
	if (pane) pane.scrollTop = paneTop;
}

export function navigateDetail(direction) {
	const filteredItems = getFilteredSortedItems();
	const currentIndex = filteredItems.findIndex((i) => i.id === currentDetailItemId);
	if (currentIndex === -1) return;

	const newIndex = currentIndex + direction;
	if (newIndex < 0 || newIndex >= filteredItems.length) return;

	const newItem = filteredItems[newIndex];
	currentDetailItemId = newItem.id;
	const content = document.getElementById('detailContent');
	if (!content) return;

	applyDetailThemeColor(newItem);
	content.style.transition = 'opacity 0.15s ease-out, transform 0.15s ease-out';
	content.style.opacity = '0';
	content.style.transform = direction > 0 ? 'translateX(-60px)' : 'translateX(60px)';

	setTimeout(() => {
		content.scrollTop = 0;
		content.style.transition = 'none';
		content.style.transform = direction > 0 ? 'translateX(60px)' : 'translateX(-60px)';
		renderDetailView(newItem, content);
		updateDetailNavButtons();
		void content.offsetHeight;
		content.style.transition = 'opacity 0.2s ease-out, transform 0.2s ease-out';
		content.style.opacity = '1';
		content.style.transform = 'translateX(0)';
	}, 150);
}

export function scrollDetailContent(direction, largeStep = false, instant = false) {
	const detailContent = document.getElementById('detailContent');
	if (!detailContent) return;

	const desktopPane = window.innerWidth >= 1024 ? document.getElementById('detailScrollPane') : null;
	const scrollablePanel = desktopPane || detailContent.querySelector('[class*="overflow-y-auto"]') || detailContent;
	const scrollAmount = largeStep ? 200 : (instant ? 25 : 50);
	scrollablePanel.scrollBy({
		top: direction * scrollAmount,
		behavior: instant ? 'auto' : 'smooth'
	});
}

export function closeDetail() {
	const modal = document.getElementById('detailModal');
	if (!modal) return;
	modal.classList.add('opacity-0');
	currentDetailItemId = null;
	setTimeout(() => modal.classList.add('hidden'), 300);
}

export function editFromDetail(id) {
	closeDetail();
	window.openModal?.(id);
}

export async function deleteFromDetail(id) {
	const item = state.items.find((i) => i.id === id);
	const title = item?.title || 'Entry';
	const coverUrl = item?.coverUrl;

	const deleted = await deleteItem(id);
	if (deleted) {
		closeDetail();
		await loadItems();
		if (coverUrl) {
			showRichToast({
				title: `Deleted '${title}'`,
				message: 'Removed from library.',
				coverUrl,
				type: 'info'
			});
		} else {
			showToast(`Deleted '${title}' from library.`, 'info');
		}
	}
}

window.openDetail = openDetail;
window.navigateDetail = navigateDetail;
window.scrollDetailContent = scrollDetailContent;
window.closeDetail = closeDetail;
window.editFromDetail = editFromDetail;
window.deleteFromDetail = deleteFromDetail;
