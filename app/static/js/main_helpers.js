/**
 * @fileoverview Main helper functions for UpNext.
 * Handles entry/confirmation modals, rating visuals, form reset, wizard
 * step navigation, and re-exports split modal/wizard helper modules.
 * @module main_helpers
 */

import { state } from './state.js';
import { RATING_LABELS, TEXT_COLORS } from './constants.js';
import { safeCreateIcons, safeVal, safeText, safeHtml, safeCheck } from './dom_utils.js';
import {
	initWizard, validateStep, animateStepChange, getNextValidStep, getPrevValidStep
} from './wizard_logic.js';
import { initEditMode, populateFormFromItem, cleanupEditMode } from './edit_mode.js';
import { renderDetailView, updateDetailTruncation } from './modals/detail_view.js';
import {
	renderChildren, addChild, removeChildIdx, updateChild, updateChildRating,
	toggleChildDetails, incrementChildField, decrementChildField,
	updateChildrenTotals, syncTotalsToChild, toggleTotalsOverride, updateTotalsUIForType
} from './wizard/children_manager.js';
import {
	initWizardAutocompletes, populateAutocomplete, updateModalTags, removeAuthor,
	renderGenericTags, removeTag, checkEnterKey, renderAltTitles, removeAltTitle,
	swapTitle, renderLinks, addLink, addSpecificLink, removeLink, updateLink,
	pasteLink, renderAbbrTags, removeAbbreviation, toggleAutoAbbrevs, generateAbbreviation
} from './wizard/tags_links_manager.js';

export {
	renderDetailView,
	updateDetailTruncation,
	renderChildren,
	addChild,
	removeChildIdx,
	updateChild,
	updateChildRating,
	toggleChildDetails,
	incrementChildField,
	decrementChildField,
	updateChildrenTotals,
	syncTotalsToChild,
	toggleTotalsOverride,
	updateTotalsUIForType,
	initWizardAutocompletes,
	populateAutocomplete,
	updateModalTags,
	removeAuthor,
	renderGenericTags,
	removeTag,
	checkEnterKey,
	renderAltTitles,
	removeAltTitle,
	swapTitle,
	renderLinks,
	addLink,
	addSpecificLink,
	removeLink,
	updateLink,
	pasteLink,
	renderAbbrTags,
	removeAbbreviation,
	toggleAutoAbbrevs,
	generateAbbreviation
};

// =============================================================================
// MODAL OPERATIONS
// =============================================================================

/**
 * Opens the entry modal for creating or editing an item.
 * @param {string|null} id - Item ID for editing, null for new entry
 */
export function openModal(id = null) {
	if (window.closeExportModal) window.closeExportModal();
	if (window.closeInfoModal) window.closeInfoModal();
	if (window.closeStatsModal) window.closeStatsModal();

	try {
		const modal = document.getElementById('modal');
		const modalContent = document.getElementById('modalContent');
		const form = document.getElementById('entryForm');

		if (modal) modal.classList.remove('hidden');
		setTimeout(() => {
			modal?.classList.remove('opacity-0');
			modalContent?.classList.remove('scale-95');
		}, 10);

		if (form) form.reset();
		resetFormState();
		state.isDirty = false;

		initWizardAutocompletes();

		if (id) {
			populateFormFromItem(id);
		}

		renderAltTitles();
		renderChildren();
		updateModalTags();
		renderGenericTags();
		renderAbbrTags();

		if (id) {
			initEditMode(id);
			updateTotalsUIForType();
		} else {
			initWizard(false);
		}
	} catch (e) {
		console.error('Error opening modal:', e);
		initWizard(false);
	}
}

/**
 * Closes the entry modal with animation, confirming if dirty.
 */
export function closeModal() {
	if (state.isDirty) {
		showConfirmationModal(
			'Unsaved Changes',
			'You have unsaved changes. Are you sure you want to close this form? Your changes will be lost.',
			() => {
				state.isDirty = false;
				forceCloseModal();
			},
			'warning',
			null,
			'Discard Changes'
		);
		return;
	}
	forceCloseModal();
}

/**
 * Forces closing the entry modal without dirty confirmation.
 */
function forceCloseModal() {
	cleanupEditMode();

	if (document.body.classList.contains('quick-add-mode')) {
		window.close();
		return;
	}

	const modal = document.getElementById('modal');
	const modalContent = document.getElementById('modalContent');
	if (!modal) return;

	modal.classList.add('opacity-0');
	modalContent?.classList.add('scale-95');
	setTimeout(() => modal.classList.add('hidden'), 200);
}

/**
 * Shows the custom confirmation modal.
 */
export function showConfirmationModal(title, message, onConfirm, type = 'info', onCancel = null, confirmText = 'Confirm') {
	const modal = document.getElementById('confirmationModal');
	if (!modal) {
		if (confirm(`${title}\n\n${message}`)) {
			onConfirm();
		} else if (onCancel) {
			onCancel();
		}
		return;
	}

	const titleEl = document.getElementById('confirmTitle');
	const msgEl = document.getElementById('confirmMessage');
	const confirmBtn = document.getElementById('btnConfirmAction');
	const cancelBtn = document.getElementById('btnCancelAction');
	const iconContainer = document.getElementById('confirmIconContainer');
	const icon = document.getElementById('confirmIcon');

	if (titleEl) titleEl.textContent = title;
	if (msgEl) msgEl.textContent = message;
	if (confirmBtn) confirmBtn.textContent = confirmText;

	if (iconContainer) {
		iconContainer.className = 'w-16 h-16 rounded-2xl flex items-center justify-center mb-4 transition-colors';
	}
	if (confirmBtn) {
		confirmBtn.className = 'flex-1 py-3 rounded-xl font-bold text-sm shadow-lg hover:shadow-xl transition-all text-white';
	}

	if (type === 'warning' || type === 'danger') {
		iconContainer?.classList.add('bg-red-100', 'dark:bg-red-900/20', 'text-red-600', 'dark:text-red-500');
		confirmBtn?.classList.add('bg-red-500', 'hover:bg-red-600');
		icon?.setAttribute('data-lucide', 'trash-2');
	} else {
		iconContainer?.classList.add('bg-zinc-100', 'dark:bg-zinc-800', 'text-zinc-900', 'dark:text-white');
		confirmBtn?.classList.add('bg-zinc-900', 'hover:bg-zinc-800', 'dark:bg-white', 'dark:text-black', 'dark:hover:bg-zinc-200');
		icon?.setAttribute('data-lucide', 'check-circle-2');
	}

	if (confirmBtn) {
		confirmBtn.onclick = () => {
			onConfirm();
			closeConfirmationModal();
		};
	}

	const handleCancel = () => {
		if (onCancel) onCancel();
		closeConfirmationModal();
	};

	if (cancelBtn) cancelBtn.onclick = handleCancel;
	modal.onclick = (e) => {
		if (e.target === modal) handleCancel();
	};

	modal.classList.remove('hidden');
	safeCreateIcons(modal);

	requestAnimationFrame(() => {
		modal.classList.remove('opacity-0');
		const content = modal.querySelector('div');
		if (content) {
			content.classList.remove('scale-95');
			content.classList.add('scale-100');
		}
	});
}

/**
 * Closes the confirmation modal.
 */
export function closeConfirmationModal() {
	const modal = document.getElementById('confirmationModal');
	if (!modal) return;

	modal.classList.add('opacity-0');
	const content = modal.querySelector('div');
	if (content) {
		content.classList.remove('scale-100');
		content.classList.add('scale-95');
	}

	setTimeout(() => modal.classList.add('hidden'), 200);
}

/**
 * Updates the visual state of the 4-mode rating slider and label.
 * Passing ``0`` or ``null`` marks the slider as Unrated via ``data-unrated="1"``
 * without shifting the 1..4 track alignment.
 * @param {number|string|null} val
 */
export function updateRatingVisuals(val) {
	const rVal = parseInt(val, 10);
	const isUnrated = Number.isNaN(rVal) || rVal < 1;
	const clamped = isUnrated ? 2 : Math.min(4, Math.max(1, rVal));
	const rLabel = document.getElementById('ratingLabel');
	const ratingInput = document.getElementById('rating');
	const clearBtn = document.getElementById('clearRatingBtn');

	const ACCENT_CLASS_MAP = {
		1: 'accent-red-500',
		2: 'accent-amber-500',
		3: 'accent-blue-500',
		4: 'accent-emerald-500'
	};

	if (ratingInput) {
		ratingInput.classList.remove(
			'accent-zinc-400', 'accent-red-500', 'accent-amber-500',
			'accent-blue-500', 'accent-emerald-500', 'opacity-30'
		);
		if (isUnrated) {
			ratingInput.dataset.unrated = '1';
			ratingInput.classList.add('accent-zinc-400', 'opacity-30');
		} else {
			delete ratingInput.dataset.unrated;
			ratingInput.value = String(clamped);
			ratingInput.classList.add(ACCENT_CLASS_MAP[clamped] || 'accent-amber-500');
		}
	}

	if (rLabel) {
		if (isUnrated) {
			rLabel.innerText = 'Unrated';
			rLabel.className = 'text-3xl font-black uppercase tracking-tighter text-zinc-400 dark:text-zinc-500 transition-all';
		} else {
			rLabel.innerText = RATING_LABELS[clamped] || RATING_LABELS[2];
			rLabel.className = `text-4xl font-black uppercase tracking-tighter drop-shadow-2xl transition-all transform hover:scale-105 ${TEXT_COLORS[clamped] || TEXT_COLORS[2]}`;
		}
	}

	if (clearBtn) {
		clearBtn.classList.toggle('hidden', isUnrated);
	}
}

/**
 * Selects a specific 1..4 star tier from the clickable star legend.
 * @param {number} val
 */
export function selectRatingValue(val) {
	updateRatingVisuals(val);
	state.isDirty = true;
}
window.selectRatingValue = selectRatingValue;

/**
 * Clears the current rating to Unrated while preserving the 4-mode slider alignment.
 */
export function clearRating() {
	updateRatingVisuals(0);
	state.isDirty = true;
}
window.clearRating = clearRating;

/**
 * Resets all form-related state to defaults.
 */
export function resetFormState() {
	state.currentAuthors = [];
	state.currentTags = [];
	state.currentAlternateTitles = [];
	state.currentChildren = [];
	state.currentLinks = [];
	state.currentAbbreviations = [];

	safeVal('itemId', '');
	safeVal('pageCount', '');
	safeCheck('addToCalendar', false);
	safeVal('calDate', '');
	safeVal('calTime', '');
	safeVal('calContent', '');
	safeCheck('calRecurring', false);
	safeVal('calFreq', 'weekly');
	safeVal('calCount', '12');
	safeCheck('calUseCounter', true);
	safeVal('calPrefix', '');
	safeVal('calStartCount', '1');
	document.getElementById('calendarFields')?.classList.add('hidden');
	document.getElementById('calRecurrenceFields')?.classList.add('hidden');
	safeText('currentCoverName', '');
	safeHtml('linksContainer', '');
	safeHtml('childrenContainer', '');
	safeCheck('isHidden', false);
	safeCheck('autoGenAbbr', true);

	['authorTagsContainer', 'tagTagsContainer', 'altTitleTagsContainer', 'abbrTagsContainer'].forEach((id) => {
		const container = document.getElementById(id);
		if (container) {
			Array.from(container.children).forEach((child) => {
				if (child.tagName === 'SPAN') child.remove();
			});
		}
	});
	safeVal('abbrInput', '');

	const img = document.getElementById('previewImg');
	const ph = document.getElementById('previewPlaceholder');
	if (img) {
		if (img.src?.startsWith('blob:')) {
			URL.revokeObjectURL(img.src);
		}
		delete img.dataset.externalUrl;
		img.removeAttribute('src');
		img.classList.add('hidden');
	}
	if (ph) ph.classList.remove('hidden');

	if (window.imageEditor?.resetEditorState) {
		window.imageEditor.resetEditorState();
	}
}

// =============================================================================
// WIZARD NAVIGATION
// =============================================================================

/**
 * Advances to the next valid wizard step.
 */
export async function nextStep() {
	if (!validateStep(state.currentStep)) return;

	if (state.currentStep === 4) {
		const editorArea = document.getElementById('imageEditorArea');
		if (editorArea && !editorArea.classList.contains('hidden')) {
			try {
				if (window.imageEditor?.saveCropPromise) {
					await window.imageEditor.saveCropPromise();
				}
			} catch (e) {
				console.error('Crop save failed', e);
				return;
			}
		}
	}

	const next = getNextValidStep(state.currentStep);
	if (next > state.TOTAL_STEPS) return;
	animateStepChange(state.currentStep, next, 'right');
	state.currentStep = next;
}

/**
 * Returns to the previous valid wizard step.
 */
export function prevStep() {
	const prev = getPrevValidStep(state.currentStep);
	if (prev < 1) return;
	animateStepChange(state.currentStep, prev, 'left');
	state.currentStep = prev;
}

/**
 * Jumps to a specific wizard step.
 * @param {number} step
 */
export function jumpToStep(step) {
	if (step === state.currentStep || step > state.maxReachedStep) return;
	if (step > state.currentStep && !validateStep(state.currentStep)) return;

	const direction = step > state.currentStep ? 'right' : 'left';
	animateStepChange(state.currentStep, step, direction);
	state.currentStep = step;
}

// =============================================================================
// REREAD COUNT HELPERS
// =============================================================================

/**
 * Increments the reread count input by 1.
 */
export function incrementRereadCount() {
	const input = document.getElementById('rereadCount');
	if (input) input.value = (parseInt(input.value, 10) || 0) + 1;
}

/**
 * Decrements the reread count input by 1 (minimum 0).
 */
export function decrementRereadCount() {
	const input = document.getElementById('rereadCount');
	if (input) {
		const val = parseInt(input.value, 10) || 0;
		input.value = Math.max(0, val - 1);
	}
}

window.setSearch = function (query) {
	const input = document.getElementById('searchInput');
	if (!input) return;

	input.value = query;
	input.dispatchEvent(new Event('input'));
	window.scrollTo({ top: 0, behavior: 'smooth' });
	if (window.closeInfoModal) window.closeInfoModal();
};
