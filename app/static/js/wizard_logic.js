/**
 * @fileoverview Wizard navigation and step management for UpNext.
 * Handles the multi-step form wizard for adding/editing entries.
 * @module wizard_logic
 */

import { state, isFieldVisible } from './state.js';
import { MEDIA_TYPES, STATUS_TYPES, isMediaTypeEnabled } from './constants.js';
import { safeVal, safeHtml, safeCheck, debounce } from './dom_utils.js';
import { formatLocalIsoDate } from './format_utils.js';
import { showToast } from './toast.js';
import { initImageEditor } from './image_editor.js';
import { cleanupEditMode } from './edit_mode.js';
import {
	updateFormUI,
	updateDynamicLinks,
	renderTypeSelection,
	renderStatusSelection,
	selectTypeVisuals,
	selectStatusVisuals,
	elementColorName,
	restoreDefaultVisuals
} from './wizard/form_ui.js';

export {
	updateFormUI,
	updateDynamicLinks,
	renderTypeSelection,
	renderStatusSelection,
	selectTypeVisuals,
	selectStatusVisuals,
	elementColorName,
	restoreDefaultVisuals
};

const TITLE_STEP = 3;

// =============================================================================
// DUPLICATE CHECK
// =============================================================================

let duplicateCheckController = null;

async function checkDuplicateImpl() {
	const title = document.getElementById('title')?.value?.trim();
	const type = document.getElementById('type')?.value;
	const warningEl = document.getElementById('duplicateWarning');
	const warningText = document.getElementById('duplicateWarningText');

	if (duplicateCheckController) {
		duplicateCheckController.abort();
		duplicateCheckController = null;
	}

	if (!title || !type || !warningEl || !warningText) {
		if (warningEl) warningEl.classList.add('hidden');
		return;
	}

	const currentId = document.getElementById('itemId')?.value;
	const controller = new AbortController();
	duplicateCheckController = controller;

	try {
		const params = new URLSearchParams({ title, type });
		if (currentId) params.append('exclude_id', currentId);

		const res = await fetch(`/api/items/check?${params}`, { signal: controller.signal });
		if (!res.ok) {
			warningEl.classList.add('hidden');
			return;
		}
		const data = await res.json();

		if (data.exists && data.item) {
			warningText.innerText = `"${data.item.title}" (${data.item.type}) is already in your library.`;
			warningEl.classList.remove('hidden');
		} else {
			warningEl.classList.add('hidden');
		}
	} catch (e) {
		if (e.name === 'AbortError') return;
		console.warn('Duplicate check failed:', e);
		warningEl.classList.add('hidden');
	} finally {
		if (duplicateCheckController === controller) {
			duplicateCheckController = null;
		}
	}
}

const checkDuplicate = debounce(checkDuplicateImpl, 500);

export function initDuplicateCheck() {
	const titleInput = document.getElementById('title');
	if (titleInput) {
		titleInput.addEventListener('input', checkDuplicate);
	}
}

export function triggerDuplicateCheck() {
	checkDuplicate();
}
window.triggerDuplicateCheck = triggerDuplicateCheck;

window.handleDragOver = (e) => {
	e.preventDefault();
	e.stopPropagation();
	document.getElementById('dropZone')?.classList.add('border-indigo-500', 'bg-indigo-50', 'dark:bg-indigo-500/10');
};

window.handleDragLeave = (e) => {
	e.preventDefault();
	e.stopPropagation();
	document.getElementById('dropZone')?.classList.remove('border-indigo-500', 'bg-indigo-50', 'dark:bg-indigo-500/10');
};

window.handleDrop = (e) => {
	e.preventDefault();
	e.stopPropagation();
	document.getElementById('dropZone')?.classList.remove('border-indigo-500', 'bg-indigo-50', 'dark:bg-indigo-500/10');

	let file = e.dataTransfer?.files ? e.dataTransfer.files[0] : null;
	if (!file && e.dataTransfer?.items) {
		for (let i = 0; i < e.dataTransfer.items.length; i++) {
			if (e.dataTransfer.items[i].kind === 'file') {
				file = e.dataTransfer.items[i].getAsFile();
				break;
			}
		}
	}

	if (file) {
		processImageFile(file);
	}
};

window.handleFileSelect = (input) => {
	if (input?.files && input.files[0]) {
		processImageFile(input.files[0]);
	}
};

// Global Paste Listener for Image Upload (Ctrl+V) — only when entry modal is open
window.addEventListener('paste', (e) => {
	const modal = document.getElementById('modal');
	if (!modal || modal.classList.contains('hidden')) return;
	if (!state.isEditMode && state.currentStep !== 4) return;

	if (e.clipboardData?.files && e.clipboardData.files.length > 0) {
		const file = e.clipboardData.files[0];
		if (file.type.startsWith('image/')) {
			e.preventDefault();
			processImageFile(file);
			return;
		}
	}

	const items = e.clipboardData?.items;
	if (items) {
		for (const item of items) {
			if (item.type.startsWith('image/')) {
				const file = item.getAsFile();
				if (file) {
					e.preventDefault();
					processImageFile(file);
					return;
				}
			}
		}
	}
});

function processImageFile(file) {
	if (!file.type.startsWith('image/')) {
		showToast('Invalid file type. Please upload an image.', 'error');
		return;
	}

	initImageEditor(file, (croppedBlob) => {
		handleCroppedImage(croppedBlob, file.name);
	});
}

function processImageUrl(url, filename = 'imported_cover.jpg') {
	if (!url) return;
	initImageEditor(url, (croppedBlob) => {
		handleCroppedImage(croppedBlob, filename);
	});
}
window.processImageUrl = processImageUrl;

function handleCroppedImage(blob, originalName) {
	const extension = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
	const baseName = (originalName || 'cover').replace(/\.[^/.]+$/, '');
	const fileName = `${baseName}.${extension}`;

	const file = new File([blob], fileName, { type: blob.type });
	const dataTransfer = new DataTransfer();
	dataTransfer.items.add(file);
	const input = document.getElementById('coverImage');
	if (input) input.files = dataTransfer.files;

	const prevImg = document.getElementById('previewImg');
	const placeholder = document.getElementById('previewPlaceholder');
	const nameEl = document.getElementById('currentCoverName');

	if (prevImg) {
		if (prevImg.src?.startsWith('blob:')) {
			URL.revokeObjectURL(prevImg.src);
		}
		prevImg.src = URL.createObjectURL(blob);
		prevImg.classList.remove('hidden');
	}
	if (placeholder) placeholder.classList.add('hidden');
	if (nameEl) nameEl.innerText = file.name;

	document.getElementById('imageUploadArea')?.classList.remove('hidden');
	document.getElementById('imageEditorArea')?.classList.add('hidden');
}

// =============================================================================
// STEP NAVIGATION
// =============================================================================

/**
 * Determines which wizard steps should be skipped based on settings and form values.
 * @returns {number[]}
 */
export function getSkippedSteps() {
	const type = document.getElementById('type')?.value || '';
	const status = document.getElementById('status')?.value || '';
	const skipped = [];

	const disabledStatuses = state.appSettings?.disabledStatuses || [];
	const availableStatuses = STATUS_TYPES.filter((s) => !disabledStatuses.includes(s));
	if (availableStatuses.length === 1) skipped.push(2);

	const availableTypes = MEDIA_TYPES.filter((t) => isMediaTypeEnabled(t, state.appSettings));
	if (availableTypes.length === 1) skipped.push(1);

	const step3Fields = ['title', 'authors', 'tags', 'universe', 'release_date', 'technical_stats', 'alternate_titles', 'abbreviations', 'series'];
	if (!step3Fields.some((f) => isFieldVisible(f))) skipped.push(3);

	if (!isFieldVisible('cover_image')) skipped.push(4);
	if (!isFieldVisible('description')) skipped.push(5);
	if (!isFieldVisible('external_links')) skipped.push(6);
	if (status === 'Planning' || status === 'Completed' || !isFieldVisible('progress')) skipped.push(7);

	const reviewFields = ['rating', 'review', 'reread_count', 'started_at', 'completed_at'];
	if (status === 'Planning' || !reviewFields.some((f) => isFieldVisible(f))) skipped.push(8);
	if (!isFieldVisible('notes')) skipped.push(9);

	const hasChildItems = ['Book', 'Series', 'Anime', 'Game', 'Visual Novel', 'Board Game', 'Podcast', 'Audiobook'].includes(type);
	const showForStats = isFieldVisible('technical_stats');
	const showForChildren = isFieldVisible('series_number') && hasChildItems;
	if (!showForStats && !showForChildren) skipped.push(10);

	if (!state.isHidden) skipped.push(11);

	const canHaveCalendar = ['Planning', 'Anticipating'].includes(status) && !state.appSettings?.disabledFeatures?.includes('calendar');
	if (!canHaveCalendar) skipped.push(12);

	return [...new Set(skipped)];
}

export function getNextValidStep(current) {
	const skipped = getSkippedSteps();
	let next = current + 1;
	while (skipped.includes(next) && next <= state.TOTAL_STEPS) {
		next++;
	}
	return next;
}

export function getPrevValidStep(current) {
	const skipped = getSkippedSteps();
	let prev = current - 1;
	while (skipped.includes(prev) && prev >= 1) {
		prev--;
	}
	return prev;
}

// =============================================================================
// STEP ANIMATIONS & TRANSITIONS
// =============================================================================

export function animateStepChange(from, to, direction) {
	const fromEl = document.getElementById(`step-${from}`);
	const toEl = document.getElementById(`step-${to}`);
	if (!fromEl || !toEl) return;

	toEl.classList.remove('hidden');
	toEl.style.display = 'flex';
	removeAnimationClasses(fromEl);
	removeAnimationClasses(toEl);

	if (direction === 'right') {
		fromEl.classList.add('step-exit-left');
		toEl.classList.add('step-enter-right');
	} else {
		fromEl.classList.add('step-exit-right');
		toEl.classList.add('step-enter-left');
	}

	if (to > state.maxReachedStep) state.maxReachedStep = to;

	updateDots(to);
	updateNavigationButtons(to);

	if (to === 6) updateDynamicLinks();
	if (to === 10) {
		if (window.updateTotalsUIForType) window.updateTotalsUIForType();
		if (window.renderChildren) window.renderChildren();
	}

	if (to === 4) {
		const previewImg = document.getElementById('previewImg');
		if (previewImg?.dataset.externalUrl) {
			processImageUrl(previewImg.dataset.externalUrl);
			delete previewImg.dataset.externalUrl;
		}
	}

	const indicator = document.getElementById('stepIndicator');
	if (indicator) indicator.innerText = `Step ${to} / ${state.TOTAL_STEPS}`;

	setTimeout(() => {
		fromEl.classList.add('hidden');
		fromEl.style.display = 'none';
		removeAnimationClasses(fromEl);
		removeAnimationClasses(toEl);

		const wrapper = document.getElementById('formScrollWrapper');
		if (wrapper) wrapper.scrollTop = 0;
	}, 380);
}

function removeAnimationClasses(el) {
	el.classList.remove(
		'step-enter-right', 'step-enter-left',
		'step-exit-right', 'step-exit-left', 'animate-enter'
	);
}

export function showStep(step) {
	if (step > state.maxReachedStep) state.maxReachedStep = step;

	document.querySelectorAll('.wizard-step').forEach((el) => {
		el.classList.add('hidden');
		el.style.display = 'none';
		removeAnimationClasses(el);
	});

	const stepEl = document.getElementById(`step-${step}`);
	if (!stepEl) return;

	stepEl.classList.remove('hidden');
	stepEl.style.display = 'flex';
	stepEl.classList.add('animate-enter');
	setTimeout(() => stepEl.classList.remove('animate-enter'), 400);

	const indicator = document.getElementById('stepIndicator');
	if (indicator) indicator.innerText = `Step ${step} / ${state.TOTAL_STEPS}`;

	updateDots(step);
	updateNavigationButtons(step);

	if (step === 4) {
		const previewImg = document.getElementById('previewImg');
		if (previewImg?.dataset.externalUrl) {
			processImageUrl(previewImg.dataset.externalUrl);
			delete previewImg.dataset.externalUrl;
		}
	}
}

// =============================================================================
// NAVIGATION UI
// =============================================================================

/**
 * Checks whether "Save now" is offered: past the title step, before the last one, title filled in.
 * @param {number} step
 * @param {boolean} isLastStep
 * @returns {boolean}
 */
export function canSaveEarly(step, isLastStep) {
	return step > TITLE_STEP && !isLastStep && Boolean(document.getElementById('title')?.value.trim());
}

function updateNavigationButtons(step) {
	const prevBtn = document.getElementById('prevBtn');
	const nextBtn = document.getElementById('nextBtn');
	const submitBtn = document.getElementById('submitBtn');

	const prevStepVal = getPrevValidStep(step);
	prevBtn?.classList.toggle('hidden', prevStepVal < 1);

	const nextStepVal = getNextValidStep(step);
	const isLastStep = nextStepVal > state.TOTAL_STEPS;

	nextBtn?.classList.toggle('hidden', isLastStep);
	submitBtn?.classList.toggle('hidden', !isLastStep);
	document.getElementById('saveNowBtn')?.classList.toggle('hidden', !canSaveEarly(step, isLastStep));
}

export function updateDots(currentStep) {
	const container = document.getElementById('wizardDots');
	if (!container) return;

	const skipped = getSkippedSteps();
	container.innerHTML = Array.from({ length: state.TOTAL_STEPS }, (_, i) => i + 1)
		.filter((i) => !skipped.includes(i))
		.map((i) => createDotHtml(i, currentStep))
		.join('');
}

function createDotHtml(step, currentStep) {
	let stateClass = 'bg-zinc-300 dark:bg-zinc-700';
	let cursor = 'cursor-default';
	let onclick = '';

	if (step === currentStep) {
		stateClass = 'bg-zinc-800 dark:bg-white scale-125 shadow-lg shadow-zinc-800/20 dark:shadow-white/20';
	} else if (step <= state.maxReachedStep) {
		stateClass = 'bg-indigo-500 hover:bg-indigo-400';
		cursor = 'cursor-pointer';
		onclick = `onclick="window.jumpToStep(${step})"`;
	}

	return `<button type="button" ${onclick} class="focus:outline-none w-2.5 h-2.5 rounded-full transition-all duration-300 ${stateClass} ${cursor}"></button>`;
}

// =============================================================================
// VALIDATION
// =============================================================================

export function validateStep(step) {
	switch (step) {
		case 1:
			if (!document.getElementById('type')?.value) {
				showToast('Please select a media type to continue.', 'warning');
				return false;
			}
			break;
		case 2:
			if (!document.getElementById('status')?.value) {
				showToast('Please select a status to continue.', 'warning');
				return false;
			}
			break;
		case 3:
			if (isFieldVisible('title') && !document.getElementById('title')?.value.trim()) {
				showToast('Title is required to proceed.', 'warning');
				return false;
			}
			break;
		case 12:
			if (document.getElementById('addToCalendar')?.checked && !document.getElementById('calDate')?.value) {
				showToast('Please select a start date for the event.', 'warning');
				return false;
			}
			break;
		default:
			break;
	}
	return true;
}

// =============================================================================
// FORM UI UPDATES
// =============================================================================

export function updateWizardUI() {
	const seriesWrapper = document.getElementById('seriesWrapper');
	if (seriesWrapper) {
		seriesWrapper.style.display = '';
		seriesWrapper.classList.toggle('hidden', !isFieldVisible('series'));
	}

	if (window.updateTotalsUIForType) window.updateTotalsUIForType();
	updateDynamicLinks();
}

// =============================================================================
// SELECTION HANDLERS
// =============================================================================

export function selectType(t) {
	const typeInput = document.getElementById('type');
	const statusInput = document.getElementById('status');
	const current = typeInput?.value || '';
	if (current === t && state.isEditMode) return;

	if (!state.isEditMode || t !== current) {
		resetWizardFields(1);
		state.maxReachedStep = 1;
		if (statusInput) statusInput.value = '';

		document.querySelectorAll('[id^="status-card-"]').forEach((el) => {
			el.classList.remove('ring-2', 'ring-white', 'bg-zinc-800');
			el.classList.add('border-zinc-800');
		});
		renderStatusSelection();
	}

	if (typeInput) typeInput.value = t;
	if (!state.isEditMode) updateDynamicLinks(t);
	selectTypeVisuals(t);
	updateWizardUI();
	updateFormUI();
	triggerDuplicateCheck();

	if (!state.isEditMode) {
		const disabledStatuses = state.appSettings?.disabledStatuses || [];
		const availableStatuses = STATUS_TYPES.filter((s) => !disabledStatuses.includes(s));
		if (availableStatuses.length === 1) {
			const singleStatus = availableStatuses[0];
			if (statusInput) statusInput.value = singleStatus;
			selectStatusVisuals(singleStatus);
			updateFormUI();
		}
		setTimeout(() => window.nextStep?.(), 400);
	}
}

export function selectStatus(s) {
	const statusInput = document.getElementById('status');
	const current = statusInput?.value || '';
	if (current === s && !state.isEditMode) {
		window.nextStep?.();
		return;
	}

	if (statusInput) statusInput.value = s;
	selectStatusVisuals(s);

	if (s === 'Reading/Watching' && !state.isEditMode) {
		const startedAtInput = document.getElementById('startedAt');
		if (startedAtInput && !startedAtInput.value) {
			startedAtInput.value = formatLocalIsoDate(new Date());
		}
		window.updateRatingVisuals?.(0);
	}

	if (s === 'Completed' && !state.isEditMode) {
		const completedAtInput = document.getElementById('completedAt');
		if (completedAtInput && !completedAtInput.value) {
			completedAtInput.value = formatLocalIsoDate(new Date());
		}
		const ratingEl = document.getElementById('rating');
		if (ratingEl && ratingEl.dataset.unrated === '1') {
			window.updateRatingVisuals?.(2);
		}
	}

	updateFormUI();

	if (!state.isEditMode) {
		setTimeout(() => window.nextStep?.(), 300);
	}
}

// =============================================================================
// CALENDAR & RECURRENCE HELPERS (Step 12)
// =============================================================================

window.toggleCalendarFields = (show) => {
	const el = document.getElementById('calendarFields');
	if (el) {
		el.classList.toggle('hidden', !show);
		el.classList.add('animate-enter');

		if (show) {
			const releaseDate = document.getElementById('releaseDate')?.value;
			const calDate = document.getElementById('calDate');
			if (calDate && !calDate.value && releaseDate) {
				calDate.value = releaseDate;
			}
		}
	}
};

window.toggleRecurrenceFields = (show) => {
	document.getElementById('calRecurrenceFields')?.classList.toggle('hidden', !show);
};

// =============================================================================
// WIZARD INITIALIZATION
// =============================================================================

export function initWizard() {
	cleanupEditMode();
	state.isEditMode = false;

	document.getElementById('modalContent')?.classList.remove('full-screen-modal');
	const entryForm = document.getElementById('entryForm');
	entryForm?.classList.remove('scroll-mode', 'h-auto');
	entryForm?.classList.add('h-full', 'overflow-hidden');

	const sidebar = document.getElementById('editSidebar');
	if (sidebar) {
		sidebar.classList.add('hidden');
		sidebar.classList.remove('flex', 'md:flex');
	}
	const nav = document.getElementById('editSidebarNav');
	if (nav) nav.innerHTML = '';
	const mobileNav = document.getElementById('editMobileNav');
	if (mobileNav) mobileNav.classList.add('hidden');
	const mobileNavLinks = document.getElementById('editMobileNavLinks');
	if (mobileNavLinks) mobileNavLinks.innerHTML = '';

	renderTypeSelection();
	renderStatusSelection();

	document.querySelectorAll('.edit-only-header').forEach((el) => el.classList.add('hidden'));

	document.querySelectorAll('.wizard-step').forEach((el) => {
		el.classList.add('absolute', 'inset-0', 'hidden');
		el.classList.remove(
			'relative', 'block', 'mb-6', 'w-full', 'max-w-4xl', 'mx-auto',
			'flex', 'flex-col', 'items-center', 'justify-center', 'text-center'
		);
		el.style.display = 'none';
	});

	restoreStepClasses();

	document.getElementById('wizardDots')?.classList.remove('hidden');
	document.getElementById('prevBtn')?.classList.add('hidden');
	document.getElementById('nextBtn')?.classList.remove('hidden');
	document.getElementById('saveNowBtn')?.classList.add('hidden');
	const submitBtn = document.getElementById('submitBtn');
	if (submitBtn) {
		submitBtn.classList.add('hidden');
		submitBtn.innerText = 'Finish';
	}
	const modalTitle = document.getElementById('modalTitle');
	if (modalTitle) modalTitle.innerText = 'New Entry';

	if (window.renderChildren) window.renderChildren();
	state.currentStep = 1;
	state.maxReachedStep = 1;

	updateFormUI();

	const availableTypes = MEDIA_TYPES.filter((t) => isMediaTypeEnabled(t, state.appSettings));
	const disabledStatuses = state.appSettings?.disabledStatuses || [];
	const availableStatuses = STATUS_TYPES.filter((s) => !disabledStatuses.includes(s));

	let startStep = 1;

	if (availableTypes.length === 1) {
		const type = availableTypes[0];
		safeVal('type', type);
		updateDynamicLinks(type);
		selectTypeVisuals(type);
		updateWizardUI();
		startStep = 2;
	}

	if (availableStatuses.length === 1) {
		const status = availableStatuses[0];
		safeVal('status', status);
		selectStatusVisuals(status);
		if (startStep === 2) startStep = 3;
	}

	if (startStep > 1) {
		state.currentStep = startStep;
		state.maxReachedStep = startStep;
	}

	showStep(state.currentStep);
}

function restoreStepClasses() {
	const restore = (id, classes) => {
		const el = document.getElementById(id);
		if (el) el.classList.add(...classes);
	};

	const centerClasses = ['flex', 'flex-col', 'items-center', 'justify-center', 'text-center', 'overflow-y-auto', 'custom-scrollbar'];
	const safeCenterClasses = ['flex', 'flex-col', 'items-center', 'text-center', 'overflow-y-auto', 'custom-scrollbar'];
	const topClasses = ['flex', 'flex-col', 'overflow-y-auto', 'custom-scrollbar'];

	restore('step-1', safeCenterClasses);
	restore('step-2', safeCenterClasses);
	restore('step-3', topClasses);
	restore('step-4', safeCenterClasses);
	restore('step-5', centerClasses);
	restore('step-6', topClasses);
	restore('step-7', centerClasses);
	restore('step-8', topClasses);
	restore('step-9', centerClasses);
	restore('step-10', topClasses);
	restore('step-11', centerClasses);
	restore('step-12', safeCenterClasses);
}

/**
 * Resets wizard fields starting from a specific step without destroying existing input listeners.
 * @param {number} [startStep=1]
 */
export function resetWizardFields(startStep = 1) {
	if (startStep <= 2) {
		safeVal('status', '');
	}

	if (startStep <= 3) {
		safeVal('title', '');
		state.currentAuthors = [];
		state.currentAlternateTitles = [];
		state.currentTags = [];
		state.currentAbbreviations = [];
		safeVal('universe', '');
		safeVal('series', '');
		safeVal('seriesNumber', '');
		safeVal('releaseDate', '');
		safeVal('releaseDatePrecision', 'day');
		safeCheck('autoGenAbbr', true);

		['authorTagsContainer', 'tagTagsContainer', 'altTitleTagsContainer', 'abbrTagsContainer'].forEach((id) => {
			const container = document.getElementById(id);
			if (container) {
				Array.from(container.children).forEach((child) => {
					if (child.tagName === 'SPAN') child.remove();
				});
			}
		});
		['authorInput', 'tagInput', 'altTitleInput', 'abbrInput'].forEach((id) => safeVal(id, ''));
		window.renderGenericTags?.();
		window.renderAltTitles?.();
		window.renderAbbrTags?.();
		window.updateModalTags?.();
	}

	if (startStep <= 4) {
		safeVal('coverImage', '');
		const prevImg = document.getElementById('previewImg');
		if (prevImg) {
			if (prevImg.src?.startsWith('blob:')) {
				URL.revokeObjectURL(prevImg.src);
			}
			delete prevImg.dataset.externalUrl;
			prevImg.removeAttribute('src');
			prevImg.classList.add('hidden');
		}
		document.getElementById('previewPlaceholder')?.classList.remove('hidden');
		const nameEl = document.getElementById('currentCoverName');
		if (nameEl) nameEl.innerText = '';
		window.imageEditor?.resetEditorState?.();
	}

	if (startStep <= 5) {
		safeVal('description', '');
	}

	if (startStep <= 6) {
		state.currentLinks = [];
		safeHtml('linksContainer', '');
		safeHtml('dynamicLinkButtons', '');
	}

	if (startStep <= 7) {
		safeVal('progress', '');
	}

	if (startStep <= 8) {
		safeVal('review', '');
		safeVal('rating', 2);
		safeVal('rereadCount', 0);
		safeVal('startedAt', '');
		safeVal('completedAt', '');
		window.updateRatingVisuals?.(2);
	}

	if (startStep <= 9) {
		safeVal('notes', '');
	}

	if (startStep <= 10) {
		state.currentChildren = [];
		safeHtml('childrenContainer', '');
		safeVal('episodeCount', '');
		safeVal('volumeCount', '');
		safeVal('chapterCount', '');
		safeVal('wordCount', '');
		safeVal('pageCount', '');
		safeVal('avgDurationMinutes', '');
		safeCheck('overrideTotals', false);
		window.toggleTotalsOverride?.(false);
	}

	if (startStep <= 11) {
		safeCheck('isHidden', false);
	}

	if (startStep <= 12) {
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
		window.toggleCalendarFields?.(false);
		window.toggleRecurrenceFields?.(false);
	}
}
