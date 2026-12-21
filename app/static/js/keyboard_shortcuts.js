/**
 * @fileoverview Global overlay stack closing, keyboard shortcuts, and mouse Back button handling.
 * @module keyboard_shortcuts
 */

import { state } from './state.js';
import { closeModal, closeConfirmationModal } from './main_helpers.js';
import { closeExportModal } from './export_utils.js';
import { closeSettingsModal } from './settings_logic.js';
import { closeExternalSearchModal } from './external_search.js';
import {
	MOBILE_SEARCH_CLASSES,
	closeSortMenu,
	closeMobileMoreSheet,
	toggleMobileSearchDrawer,
	toggleSortMenu
} from './ui_controls.js';

function isElementVisible(id) {
	const el = document.getElementById(id);
	return Boolean(el && !el.classList.contains('hidden'));
}

/**
 * Ordered modal/overlay stack from topmost to bottommost.
 * Each entry maps an element ID to the handler invoked to dismiss it.
 */
const OVERLAY_CLOSE_STACK = [
	['confirmationModal', () => closeConfirmationModal()],
	['createDbModal', () => window.closeCreateDbModal?.()],
	['remoteDbModal', () => window.closeRemoteDbModal?.()],
	['optimizationModal', () => {
		if (!document.getElementById('optCloseBtn')?.disabled) {
			window.closeOptimizationModal?.();
		}
	}],
	['externalSearchModal', () => closeExternalSearchModal()],
	['addEventModal', () => window.closeAddEventModal?.()],
	['monthYearPicker', () => window.closeMonthYearPicker?.()],
	['calendarDayDetail', () => window.closeDayDetail?.()],
	['calendarModal', () => window.closeCalendarModal?.()],
	['backupModal', () => window.closeBackupModal?.()],
	['updateGuideModal', () => window.closeUpdateGuide?.()],
	['detailModal', () => window.closeDetail?.()],
	['modal', (activeEl) => {
		const wizardModal = document.getElementById('modal');
		const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');
		if (isInput && wizardModal?.contains(activeEl)) {
			activeEl.blur();
		} else {
			closeModal();
		}
	}],
	['settingsModal', () => closeSettingsModal()],
	['statsModal', () => window.closeStatsModal?.()],
	['exportModal', () => closeExportModal()],
	['infoModal', () => window.closeInfoModal?.()],
	['sortMenuContainer', () => closeSortMenu()],
	['mobileMoreSheet', () => closeMobileMoreSheet()],
	['mobileSearchDrawer', () => toggleMobileSearchDrawer(false)]
];

export const CLOSABLE_OVERLAY_IDS = OVERLAY_CLOSE_STACK.map(([id]) => id);

export function hasOpenOverlay() {
	return CLOSABLE_OVERLAY_IDS.some(isElementVisible);
}

/**
 * Closes only the topmost visible modal or overlay.
 * @param {Element|null} activeEl
 * @returns {boolean} True if a modal/overlay handled the close action
 */
export function closeTopmostModal(activeEl) {
	for (const [id, closeFn] of OVERLAY_CLOSE_STACK) {
		if (isElementVisible(id)) {
			closeFn(activeEl);
			return true;
		}
	}
	return false;
}

/**
 * Registers global keyboard shortcuts and mouse Back button overlay dismissal.
 */
export function initKeyboardAndMouseShortcuts() {
	document.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') {
			if (closeTopmostModal(document.activeElement)) {
				e.preventDefault();
			}
			return;
		}

		const blockingModals = [...CLOSABLE_OVERLAY_IDS, 'dbSelectModal'];
		const isAnyModalOpen = blockingModals.some(isElementVisible);

		const isDetailModalOpen = isElementVisible('detailModal');
		const targetTag = e.target.tagName;
		const isEditable = targetTag === 'INPUT'
			|| targetTag === 'TEXTAREA'
			|| targetTag === 'SELECT'
			|| e.target.isContentEditable;

		if (isDetailModalOpen && !isEditable) {
			const isCtrl = e.ctrlKey || e.metaKey;
			const hasModifier = isCtrl || e.altKey;
			const key = e.key.toLowerCase();

			if (!hasModifier && (e.key === 'ArrowLeft' || key === 'a')) {
				e.preventDefault();
				window.navigateDetail?.(-1);
				return;
			}
			if (!hasModifier && (e.key === 'ArrowRight' || key === 'd')) {
				e.preventDefault();
				window.navigateDetail?.(1);
				return;
			}
			if ((!hasModifier && key === 'w') || (!e.altKey && e.key === 'ArrowUp')) {
				e.preventDefault();
				window.scrollDetailContent?.(-1, isCtrl, e.repeat);
				return;
			}
			if ((!hasModifier && key === 's') || (!e.altKey && e.key === 'ArrowDown')) {
				e.preventDefault();
				window.scrollDetailContent?.(1, isCtrl, e.repeat);
				return;
			}
		}

		if (isEditable) return;

		if (isAnyModalOpen) {
			const wizardOpen = isElementVisible('modal') && !isElementVisible('externalSearchModal');
			if (wizardOpen) {
				const isCtrl = e.ctrlKey || e.metaKey;
				const key = e.key.toLowerCase();
				if (isCtrl && (key === 'd' || key === 'arrowright' || key === 'a' || key === 'arrowleft')) {
					e.preventDefault();
					const isNext = key === 'd' || key === 'arrowright';
					if (!state.isEditMode) {
						const btn = document.getElementById(isNext ? 'nextBtn' : 'prevBtn');
						if (btn && !btn.classList.contains('hidden')) btn.click();
					} else {
						window.navigateEditSection?.(isNext ? 1 : -1);
					}
				}
			}
			return;
		}

		const key = e.key.toLowerCase();
		const isCtrl = e.ctrlKey || e.metaKey;
		const hasModifier = isCtrl || e.altKey;

		if (!hasModifier) {
			if (key === 'n') window.openModal?.();
			if (key === 't' && !state.appSettings?.disabledFeatures?.includes('stats')) window.openStatsModal?.();
			if (key === 'c' && !state.appSettings?.disabledFeatures?.includes('calendar')) window.openCalendarModal?.();
			if (key === 'o') toggleSortMenu();
			if (key === 'f') {
				e.preventDefault();
				const searchInput = document.getElementById('searchInput');
				const container = document.getElementById('searchBarContainer');
				if (container?.classList.contains('hidden')) {
					container.classList.remove('hidden');
					container.classList.add('flex', ...MOBILE_SEARCH_CLASSES);
				}
				searchInput?.focus();
			}
		}

		const scrollBehavior = e.repeat ? 'auto' : 'smooth';
		const scrollAmount = isCtrl ? 200 : (e.repeat ? 25 : 50);
		if ((!hasModifier && key === 'w') || (!e.altKey && e.key === 'ArrowUp')) {
			e.preventDefault();
			window.scrollBy({ top: -scrollAmount, behavior: scrollBehavior });
		}
		if ((!hasModifier && key === 's') || (!e.altKey && e.key === 'ArrowDown')) {
			e.preventDefault();
			window.scrollBy({ top: scrollAmount, behavior: scrollBehavior });
		}
	});

	// Mouse side Back button (button 3) closes the topmost overlay instead of leaving the app
	let suppressBackMouseUp = false;
	let suppressBackAuxClick = false;
	let backSuppressTimer = null;

	const clearBackSuppress = () => {
		if (backSuppressTimer) {
			clearTimeout(backSuppressTimer);
			backSuppressTimer = null;
		}
		suppressBackMouseUp = false;
		suppressBackAuxClick = false;
	};

	const scheduleClearBackAuxClick = () => {
		if (backSuppressTimer) clearTimeout(backSuppressTimer);
		backSuppressTimer = setTimeout(() => {
			suppressBackAuxClick = false;
			backSuppressTimer = null;
		}, 100);
	};

	document.addEventListener('mousedown', (e) => {
		if (e.button !== 3 || !hasOpenOverlay()) return;
		e.preventDefault();
		suppressBackMouseUp = true;
		suppressBackAuxClick = true;
	});

	document.addEventListener('mouseup', (e) => {
		if (e.button !== 3) return;
		if (!suppressBackMouseUp && !hasOpenOverlay()) return;
		e.preventDefault();
		suppressBackMouseUp = false;
		suppressBackAuxClick = true;
		scheduleClearBackAuxClick();
		closeTopmostModal(null);
	});

	document.addEventListener('auxclick', (e) => {
		if (e.button !== 3 || !suppressBackAuxClick) return;
		e.preventDefault();
		clearBackSuppress();
	});
}
