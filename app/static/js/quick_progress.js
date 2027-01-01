/**
 * @fileoverview One-tap "+1 progress" action for cards and the detail view.
 * @module quick_progress
 */

import { state } from './state.js';
import { stepItemProgress } from './api_service.js';
import { renderFilters, refreshCard } from './render_utils.js';
import { refreshDetail } from './modals/detail_controller.js';
import { showToast } from './toast.js';

const pendingIds = new Set();

function setBusy(id, busy) {
	document.querySelectorAll(`[data-step-progress-id="${CSS.escape(id)}"]`).forEach((btn) => {
		btn.setAttribute('aria-busy', String(busy));
	});
}

/**
 * Adds 1 to an item's progress and updates it in place. Calls made while a request
 * for the same item is in flight are ignored.
 * @param {string} id
 */
export async function stepProgress(id) {
	if (pendingIds.has(id)) return;
	pendingIds.add(id);
	setBusy(id, true);

	try {
		const updated = await stepItemProgress(id);
		const item = state.items.find((i) => i.id === id);
		if (!item) return;

		const statusChanged = item.status !== updated.status;
		Object.assign(item, updated);

		refreshCard(item);
		refreshDetail(item, statusChanged);
		if (statusChanged) {
			renderFilters();
			showToast(`Finished '${item.title}'. Moved to Completed.`, 'success');
		}
	} catch (e) {
		console.error('Failed to update progress:', e);
		showToast(`Failed to update progress: ${e.message}`, 'error');
	} finally {
		pendingIds.delete(id);
		setBusy(id, false);
	}
}

window.stepProgress = stepProgress;
