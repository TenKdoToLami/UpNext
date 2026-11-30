/**
 * @fileoverview Wizard navigation and step management for UpNext.
 * Handles the multi-step form wizard for adding/editing entries.
 * @module wizard_logic
 */

import { state, isFieldVisible } from './state.js';
import {
	LINK_SUGGESTIONS,
	TYPE_COLOR_MAP,
	STATUS_TYPES,
	STATUS_ICON_MAP,
	STATUS_COLOR_MAP,
	ICON_MAP
} from './constants.js';
import { safeCreateIcons, safeVal, safeHtml, safeCheck, debounce } from './dom_utils.js';
import { formatLocalIsoDate } from './format_utils.js';
import { showToast } from './toast.js';
import { initImageEditor } from './image_editor.js';
import { cleanupEditMode } from './edit_mode.js';

// =============================================================================
// DUPLICATE CHECK
// =============================================================================

async function checkDuplicateImpl() {
	const title = document.getElementById('title')?.value?.trim();
	const type = document.getElementById('type')?.value;
	const warningEl = document.getElementById('duplicateWarning');
	const warningText = document.getElementById('duplicateWarningText');

	if (!title || !type || !warningEl || !warningText) {
		if (warningEl) warningEl.classList.add('hidden');
		return;
	}

	const currentId = document.getElementById('itemId')?.value;

	try {
		const params = new URLSearchParams({ title, type });
		if (currentId) params.append('exclude_id', currentId);

		const res = await fetch(`/api/items/check?${params}`);
		const data = await res.json();

		if (data.exists && data.item) {
			warningText.innerText = `"${data.item.title}" (${data.item.type}) is already in your library.`;
			warningEl.classList.remove('hidden');
		} else {
			warningEl.classList.add('hidden');
		}
	} catch (e) {
		console.warn('Duplicate check failed:', e);
		warningEl.classList.add('hidden');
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

	const disabledTypes = state.appSettings?.disabledTypes || [];
	const availableTypes = ['Anime', 'Manga', 'Book', 'Movie', 'Series'].filter((t) => !disabledTypes.includes(t));
	if (availableTypes.length === 1) skipped.push(1);

	const step3Fields = ['title', 'authors', 'tags', 'universe', 'release_date', 'technical_stats', 'alternate_titles', 'abbreviations', 'series'];
	if (!step3Fields.some((f) => isFieldVisible(f))) skipped.push(3);

	if (!isFieldVisible('cover_image')) skipped.push(4);
	if (!isFieldVisible('description')) skipped.push(5);
	if (!isFieldVisible('external_links')) skipped.push(6);
	if (status === 'Planning' || status === 'Completed' || !isFieldVisible('progress')) skipped.push(7);

	const reviewFields = ['rating', 'review', 'reread_count', 'completed_at'];
	if (status === 'Planning' || !reviewFields.some((f) => isFieldVisible(f))) skipped.push(8);
	if (!isFieldVisible('notes')) skipped.push(9);

	const hasChildItems = ['Book', 'Series', 'Anime'].includes(type);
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
	if (to === 10 && window.renderChildren) window.renderChildren();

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

export function updateFormUI() {
	const type = document.getElementById('type')?.value || '';
	const status = document.getElementById('status')?.value || '';

	const markStepSkipped = (id, shouldSkip) => {
		const el = document.getElementById(id);
		if (el) el.dataset.settingsSkipped = shouldSkip ? 'true' : 'false';
	};

	markStepSkipped('step-4', !isFieldVisible('cover_image'));
	markStepSkipped('step-5', !isFieldVisible('description'));
	markStepSkipped('step-6', !isFieldVisible('external_links'));

	const showProgress = isFieldVisible('progress') && status !== 'Planning' && status !== 'Completed';
	markStepSkipped('step-7', !showProgress);

	const reviewFields = ['rating', 'review', 'reread_count', 'completed_at'];
	const showReview = reviewFields.some((f) => isFieldVisible(f)) && status !== 'Planning';
	markStepSkipped('step-8', !showReview);

	markStepSkipped('step-9', !isFieldVisible('notes'));

	const hasChildItems = ['Book', 'Series', 'Anime'].includes(type);
	const showForStats = isFieldVisible('technical_stats');
	const showForChildren = isFieldVisible('series_number') && hasChildItems;
	markStepSkipped('step-10', !showForStats && !showForChildren);

	markStepSkipped('step-11', !state.isHidden);
	const canHaveCalendar = ['Planning', 'Anticipating'].includes(status) && !state.appSettings?.disabledFeatures?.includes('calendar');
	markStepSkipped('step-12', !canHaveCalendar);

	// Step 3 Fields
	document.getElementById('titleContainer')?.classList.toggle('hidden', !isFieldVisible('title'));
	document.getElementById('authorTagsContainer')?.parentElement?.classList.toggle('hidden', !isFieldVisible('authors'));
	document.getElementById('universe')?.parentElement?.classList.toggle('hidden', !isFieldVisible('universe'));
	document.getElementById('tagTagsContainer')?.parentElement?.classList.toggle('hidden', !isFieldVisible('tags'));
	document.getElementById('releaseDateContainer')?.classList.toggle('hidden', !isFieldVisible('release_date'));
	document.getElementById('seriesWrapper')?.classList.toggle('hidden', !isFieldVisible('series'));
	document.getElementById('altTitleTagsContainer')?.parentElement?.classList.toggle('hidden', !isFieldVisible('alternate_titles'));

	const abbrContainer = document.getElementById('autoGenAbbr')?.closest('.space-y-2')
		|| document.getElementById('abbrTagsContainer')?.parentElement;
	if (abbrContainer) abbrContainer.classList.toggle('hidden', !isFieldVisible('abbreviations'));

	// Step 8 Fields
	document.getElementById('rereadCountContainer')?.classList.toggle('hidden', !isFieldVisible('reread_count'));
	document.getElementById('completedAtContainer')?.classList.toggle('hidden', !isFieldVisible('completed_at'));

	const ratingWrapper = document.getElementById('rating')?.closest('.relative');
	if (ratingWrapper) ratingWrapper.parentElement?.classList.toggle('hidden', !isFieldVisible('rating'));
	document.getElementById('reviewWrapper')?.classList.toggle('hidden', !isFieldVisible('review'));

	if (window.updateSidebarVisibility) window.updateSidebarVisibility();
}

export function updateWizardUI() {
	const type = document.getElementById('type')?.value || '';
	const seriesWrapper = document.getElementById('seriesWrapper');
	if (seriesWrapper) {
		seriesWrapper.style.display = ['Book', 'Movie'].includes(type) ? 'block' : 'none';
	}

	if (window.updateTotalsUIForType) window.updateTotalsUIForType();
	updateDynamicLinks();
}

export function updateDynamicLinks(specificType) {
	const type = specificType || document.getElementById('type')?.value || '';
	const container = document.getElementById('dynamicLinkButtons');
	if (!container) return;

	if (!type) {
		container.innerHTML = '';
		return;
	}

	const suggestions = LINK_SUGGESTIONS[type] || [];
	container.innerHTML = suggestions.map((site) => `
		<button type="button" onclick="window.addSpecificLink('${site}')"
			class="px-3 py-1.5 rounded-full bg-zinc-800 border border-zinc-700 hover:border-zinc-500 text-xs text-zinc-300 hover:text-white transition-all font-bold flex items-center gap-1.5">
			<i data-lucide="plus" class="w-3 h-3 text-indigo-400"></i> ${site}
		</button>
	`).join('');

	safeCreateIcons(container);
}

// =============================================================================
// SELECTION CARDS RENDERING
// =============================================================================

export function renderTypeSelection() {
	const container = document.getElementById('typeSelectionContainer');
	if (!container) return;

	container.className = 'grid grid-cols-2 gap-4 w-full h-full justify-center items-center';
	container.style.gridAutoRows = '1fr';

	const disabledTypes = state.appSettings?.disabledTypes || [];
	const currentType = document.getElementById('type')?.value || '';

	const types = ['Anime', 'Manga', 'Book', 'Movie', 'Series'].filter(
		(type) => currentType === type || !disabledTypes.includes(type)
	);

	container.innerHTML = types.map((type, i) => {
		const isLast = i === types.length - 1;
		const isOdd = types.length % 2 !== 0;
		const extra = (isLast && isOdd) ? 'col-span-2 justify-self-center w-[calc(50%-0.5rem)]' : 'w-full';
		return createTypeCardHtml(type, extra);
	}).join('');

	safeCreateIcons(container);
}

function createTypeCardHtml(type, extraClasses = '') {
	const rawClasses = TYPE_COLOR_MAP[type] || '';
	const color = rawClasses.match(/text-([a-z]+)-400/)?.[1] || 'zinc';
	const icon = ICON_MAP[type] || 'circle';

	return `
		<button type="button" onclick="window.selectType('${type}')" id="type-card-${type}" style="--theme-col: var(--col-${type.toLowerCase()})"
			class="selection-card w-full h-full p-4 rounded-3xl flex flex-col items-center justify-center gap-3 group transition-all duration-300 cursor-pointer border-2 hover:scale-[1.02] active:scale-95 shadow-xl relative overflow-hidden ${rawClasses} ${extraClasses} outline-none focus:ring-4 focus:ring-indigo-500/50">
			<div class="absolute inset-0 bg-gradient-to-br from-${color}-500/10 to-transparent opacity-100 transition-opacity"></div>
			<div class="p-3 md:p-4 rounded-full bg-white dark:bg-zinc-900/50 group-hover:bg-zinc-100 dark:group-hover:bg-zinc-900/80 transition-colors shadow-lg z-10 ring-1 ring-black/5 dark:ring-white/10">
				<i data-lucide="${icon}" class="w-8 h-8 md:w-10 md:h-10 transition-colors text-${color}-500 dark:text-${color}-400"></i>
			</div>
			<span class="font-bold uppercase tracking-widest text-xs md:text-sm z-10 text-${color}-600 dark:text-${color}-100 text-center">${type}</span>
		</button>
	`;
}

export function renderStatusSelection() {
	const container = document.getElementById('statusSelectionContainer');
	if (!container) return;

	container.className = 'grid grid-cols-2 gap-3 w-full h-full items-center content-center';
	container.style.gridAutoRows = '1fr';

	const disabledStatuses = state.appSettings?.disabledStatuses || [];
	const currentStatus = document.getElementById('status')?.value || '';

	const visibleStatuses = STATUS_TYPES.filter(
		(status) => currentStatus === status || !disabledStatuses.includes(status)
	);

	container.innerHTML = visibleStatuses.map((status) => createStatusCardHtml(status)).join('');
	safeCreateIcons(container);
}

function createStatusCardHtml(status) {
	const icon = STATUS_ICON_MAP[status] || 'circle';
	const rawClass = STATUS_COLOR_MAP[status] || '';
	const color = rawClass.match(/text-([a-z]+)-400/)?.[1] || 'zinc';
	const safeId = status.replace(/[^a-zA-Z]/g, '');
	const statusVarName = status.toLowerCase().replace(/[^a-z]/g, '');

	return `
		<button type="button" onclick="window.selectStatus('${status}')" id="status-card-${safeId}" style="--theme-col: var(--col-${statusVarName})"
			class="selection-card w-full h-full p-4 rounded-2xl flex flex-row items-center justify-start gap-4 group transition-all duration-300 cursor-pointer border-2 hover:scale-[1.02] shadow-xl relative overflow-hidden ${rawClass || 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900'} outline-none focus:ring-4 focus:ring-indigo-500/50">
			<div class="absolute inset-0 bg-gradient-to-r from-transparent to-${color}-500/10 opacity-100 transition-opacity"></div>
			<div class="p-3 rounded-full bg-white dark:bg-zinc-900/50 group-hover:bg-zinc-50 dark:group-hover:bg-zinc-900/80 transition-colors shadow-lg z-10 ring-1 ring-black/5 dark:ring-white/10 shrink-0">
				<i data-lucide="${icon}" class="w-6 h-6 transition-colors text-${color}-500 dark:text-${color}-400"></i>
			</div>
			<span class="font-bold uppercase tracking-wider text-[10px] sm:text-xs z-10 text-left text-${color}-600 dark:text-${color}-100 break-words leading-tight w-full pr-2">${status}</span>
		</button>
	`;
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

	if (s === 'Completed' && !state.isEditMode) {
		const completedAtInput = document.getElementById('completedAt');
		if (completedAtInput && !completedAtInput.value) {
			completedAtInput.value = formatLocalIsoDate(new Date());
		}
	}

	updateFormUI();

	if (!state.isEditMode) {
		setTimeout(() => window.nextStep?.(), 300);
	}
}

export function selectTypeVisuals(t) {
	const COLOR_MAP = {
		Anime: 'violet', Manga: 'pink', Book: 'blue', Movie: 'red', Series: 'amber'
	};
	const colorName = COLOR_MAP[t] || 'zinc';

	document.querySelectorAll('[id^="type-card-"]').forEach((el) => {
		if (el.id !== `type-card-${t}`) restoreDefaultVisuals(el);
	});

	const card = document.getElementById(`type-card-${t}`);
	if (!card) return;

	Array.from(card.classList).forEach((cls) => {
		if (cls.startsWith('bg-') || cls.startsWith('dark:bg-')
			|| cls.startsWith('hover:bg-') || cls.startsWith('dark:hover:bg-')
			|| (cls.startsWith('border-') && cls !== 'border-2')
			|| cls.startsWith('dark:border-')) {
			card.classList.remove(cls);
		}
	});

	card.classList.add('selected', 'scale-[1.02]', 'ring-4', 'ring-indigo-500/50', 'bg-black', 'dark:bg-white');

	const innerText = card.querySelector('span');
	if (innerText) {
		Array.from(innerText.classList).forEach((cls) => {
			if (cls.startsWith('text-') || cls.startsWith('dark:text-')) innerText.classList.remove(cls);
		});
		innerText.classList.add(`text-${colorName}-400`, `dark:text-${colorName}-600`, 'font-bold');
	}
}

export function elementColorName(el) {
	const COLOR_MAP = {
		Anime: 'violet', Manga: 'pink', Book: 'blue', Movie: 'red', Series: 'amber',
		Planning: 'zinc', NumberOne: 'zinc', Reading: 'sky', Watching: 'sky',
		Dropped: 'red', On: 'orange', Hold: 'orange', Anticipating: 'fuchsia', Completed: 'emerald'
	};
	for (const key of Object.keys(COLOR_MAP)) {
		if (el.id.includes(key)) return COLOR_MAP[key];
	}
	return 'zinc';
}

export function restoreDefaultVisuals(el) {
	const c = elementColorName(el);
	el.classList.remove('selected', 'ring-4', 'ring-indigo-500/50', 'scale-[1.02]');

	Array.from(el.classList).forEach((cls) => {
		if (cls.startsWith('bg-') || cls.startsWith('dark:bg-')
			|| cls.startsWith('hover:bg-') || cls.startsWith('dark:hover:bg-')
			|| (cls.startsWith('border-') && cls !== 'border-2')
			|| cls.startsWith('dark:border-')) {
			el.classList.remove(cls);
		}
	});

	if (c === 'zinc') {
		el.classList.add('bg-zinc-100', 'dark:bg-zinc-800/80', 'border-zinc-300', 'dark:border-zinc-600');
	} else {
		el.classList.add(`bg-${c}-100`, `dark:bg-${c}-500/10`, `border-${c}-300`, `dark:border-${c}-500/30`);
	}

	const innerText = el.querySelector('span');
	if (innerText) {
		Array.from(innerText.classList).forEach((cls) => {
			if (cls.startsWith('text-') || cls.startsWith('dark:text-')) innerText.classList.remove(cls);
		});
		innerText.classList.remove('font-bold');
		innerText.classList.add(`text-${c}-600`, `dark:text-${c}-400`);
	}

	const innerIcon = el.querySelector('svg, i');
	if (innerIcon) {
		Array.from(innerIcon.classList).forEach((cls) => {
			if (cls.startsWith('text-') || cls.startsWith('dark:text-')) innerIcon.classList.remove(cls);
		});
		innerIcon.classList.add(`text-${c}-500`, `dark:text-${c}-400`);
	}

	const innerBg = el.querySelector('div.p-3');
	if (innerBg) {
		Array.from(innerBg.classList).forEach((cls) => {
			if (cls.startsWith('bg-') || cls.startsWith('dark:bg-') || cls.startsWith('group-hover:bg-')) {
				innerBg.classList.remove(cls);
			}
		});
		innerBg.classList.add('bg-white', 'dark:bg-zinc-900/50', 'group-hover:bg-zinc-100');
	}
}

export function selectStatusVisuals(s) {
	const idSafe = s.replace(/[^a-zA-Z]/g, '');
	const COLOR_MAP = {
		Planning: 'zinc', 'Reading/Watching': 'sky', Dropped: 'red',
		'On Hold': 'orange', Anticipating: 'fuchsia', Completed: 'emerald'
	};
	const colorName = Object.entries(COLOR_MAP).find(([k]) => s.includes(k) || k.includes(s))?.[1] || 'zinc';
	const selectedCardId = `status-card-${idSafe}`;

	document.querySelectorAll('[id^="status-card-"]').forEach((el) => {
		if (el.id !== selectedCardId) restoreDefaultVisuals(el);
	});

	const card = document.getElementById(selectedCardId);
	if (!card) return;

	Array.from(card.classList).forEach((cls) => {
		if (cls.startsWith('bg-') || cls.startsWith('dark:bg-')
			|| cls.startsWith('hover:bg-') || cls.startsWith('dark:hover:bg-')
			|| (cls.startsWith('border-') && cls !== 'border-2')
			|| cls.startsWith('dark:border-')) {
			card.classList.remove(cls);
		}
	});

	card.classList.add('selected', 'scale-[1.02]', 'ring-4', 'ring-indigo-500/50', 'bg-black', 'dark:bg-white');

	const innerText = card.querySelector('span');
	if (innerText) {
		Array.from(innerText.classList).forEach((cls) => {
			if (cls.startsWith('text-') || cls.startsWith('dark:text-')) innerText.classList.remove(cls);
		});
		innerText.classList.add(`text-${colorName}-400`, `dark:text-${colorName}-600`, 'font-bold');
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

	renderTypeSelection();
	renderStatusSelection();

	document.querySelectorAll('.edit-only-header').forEach((el) => el.classList.add('hidden'));

	document.querySelectorAll('.wizard-step').forEach((el) => {
		el.classList.add('absolute', 'inset-0', 'hidden');
		el.classList.remove('relative', 'block', 'mb-6', 'w-full', 'max-w-4xl', 'mx-auto', 'flex', 'flex-col');
		el.style.display = 'none';
	});

	restoreStepClasses();

	document.getElementById('wizardDots')?.classList.remove('hidden');
	document.getElementById('prevBtn')?.classList.add('hidden');
	document.getElementById('nextBtn')?.classList.remove('hidden');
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

	const disabledTypes = state.appSettings?.disabledTypes || [];
	const availableTypes = ['Anime', 'Manga', 'Book', 'Movie', 'Series'].filter((t) => !disabledTypes.includes(t));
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
	const topClasses = ['flex', 'flex-col', 'overflow-y-auto', 'custom-scrollbar'];

	restore('step-1', centerClasses);
	restore('step-2', centerClasses);
	restore('step-3', topClasses);
	restore('step-4', centerClasses);
	restore('step-5', centerClasses);
	restore('step-6', topClasses);
	restore('step-7', centerClasses);
	restore('step-8', centerClasses);
	restore('step-9', centerClasses);
	restore('step-10', topClasses);
	restore('step-11', centerClasses);
	restore('step-12', centerClasses);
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
		safeVal('coverUrl', '');
		safeHtml('coverPreview', '<div class="text-zinc-500 font-medium">No Image Selected</div>');
		safeVal('coverImage', '');
		const prevImg = document.getElementById('previewImg');
		if (prevImg) {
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
