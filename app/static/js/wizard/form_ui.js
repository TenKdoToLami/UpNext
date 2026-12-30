/**
 * @fileoverview Shared wizard/edit form UI rendering and selection card visual helpers.
 * Extracted into its own module to break the circular dependency between
 * ``wizard_logic.js`` and ``edit_mode.js``.
 * @module wizard/form_ui
 */

import { state, isFieldVisible } from '../state.js';
import {
	MEDIA_TYPES,
	LINK_SUGGESTIONS,
	TYPE_COLOR_MAP,
	STATUS_TYPES,
	STATUS_ICON_MAP,
	STATUS_COLOR_MAP,
	ICON_MAP,
	getTypeSlug,
	isMediaTypeEnabled
} from '../constants.js';
import { safeCreateIcons } from '../dom_utils.js';

const TYPE_COLOR_NAMES = {
	Anime: 'violet',
	Manga: 'pink',
	Book: 'blue',
	Movie: 'red',
	Series: 'amber',
	Game: 'emerald',
	'Visual Novel': 'cyan',
	'Board Game': 'orange',
	Podcast: 'indigo',
	Audiobook: 'teal'
};

const STATUS_COLOR_NAMES = {
	Planning: 'zinc',
	'Reading/Watching': 'sky',
	Dropped: 'red',
	'On Hold': 'orange',
	Anticipating: 'fuchsia',
	Completed: 'emerald'
};

const ELEMENT_COLOR_NAMES = {
	'visual-novel': 'cyan',
	'board-game': 'orange',
	anime: 'violet',
	manga: 'pink',
	book: 'blue',
	movie: 'red',
	series: 'amber',
	game: 'emerald',
	podcast: 'indigo',
	audiobook: 'teal',
	planning: 'zinc',
	reading: 'sky',
	watching: 'sky',
	dropped: 'red',
	onhold: 'orange',
	hold: 'orange',
	anticipating: 'fuchsia',
	completed: 'emerald'
};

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

	const reviewFields = ['rating', 'review', 'reread_count', 'started_at', 'completed_at'];
	const showReview = reviewFields.some((f) => isFieldVisible(f)) && status !== 'Planning';
	markStepSkipped('step-8', !showReview);

	markStepSkipped('step-9', !isFieldVisible('notes'));

	const hasChildItems = ['Book', 'Series', 'Anime', 'Game', 'Visual Novel', 'Board Game', 'Podcast', 'Audiobook'].includes(type);
	const showForStats = isFieldVisible('technical_stats');
	const showForChildren = isFieldVisible('series_number') && hasChildItems;
	markStepSkipped('step-10', !showForStats && !showForChildren);

	markStepSkipped('step-11', !state.isHidden);
	const canHaveCalendar = ['Planning', 'Anticipating'].includes(status) && !state.appSettings?.disabledFeatures?.includes('calendar');
	markStepSkipped('step-12', !canHaveCalendar);

	// Hide "Search Online" when a media type has no external metadata provider yet
	const searchOnlineBtn = document.querySelector('#titleContainer button[onclick*="openExternalSearchModal"]');
	if (searchOnlineBtn) {
		const providers = state.mediaTypeRegistry?.[type]?.providers;
		const hasProviders = !type || !Array.isArray(providers) || providers.length > 0;
		searchOnlineBtn.classList.toggle('hidden', !hasProviders);
	}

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
	document.getElementById('startedAtContainer')?.classList.toggle('hidden', !isFieldVisible('started_at'));
	document.getElementById('completedAtContainer')?.classList.toggle('hidden', !isFieldVisible('completed_at'));

	const ratingWrapper = document.getElementById('rating')?.closest('.relative');
	if (ratingWrapper) ratingWrapper.parentElement?.classList.toggle('hidden', !isFieldVisible('rating'));
	document.getElementById('reviewWrapper')?.classList.toggle('hidden', !isFieldVisible('review'));

	if (window.updateSidebarVisibility) window.updateSidebarVisibility();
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
			class="px-3 py-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 hover:border-indigo-400 dark:hover:border-zinc-500 text-xs text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white transition-all font-bold flex items-center gap-1.5">
			<i data-lucide="plus" class="w-3 h-3 text-indigo-500 dark:text-indigo-400"></i> ${site}
		</button>
	`).join('');

	safeCreateIcons(container);
}

/**
 * Computes downward-growing balanced row item counts (up to 3 rows per column).
 * @param {number} count - Total number of tiles to place.
 * @returns {number[]} Number of tiles per row, summing to ``count``.
 */
export function computeOptimalTileRows(count) {
	if (!Number.isFinite(count) || count <= 0) return [];
	const total = Math.floor(count);
	const maxCols = Math.ceil(total / 3);
	const rows = Math.ceil(total / maxCols);
	const base = Math.floor(total / rows);
	const rem = total % rows;

	if (rem === 0) return Array(rows).fill(base);

	if (rem === 1 && rows % 2 === 1) {
		const rowCounts = Array(rows).fill(base);
		rowCounts[Math.floor(rows / 2)] = base + 1;
		return rowCounts;
	}

	if (rows - rem === 1 && rows % 2 === 1 && base >= 2) {
		const rowCounts = Array(rows).fill(base + 1);
		rowCounts[Math.floor(rows / 2)] = base;
		return rowCounts;
	}

	return Array.from({ length: rows }, (_, idx) => (idx < rem ? base + 1 : base));
}

export function renderTypeSelection() {
	const container = document.getElementById('typeSelectionContainer');
	if (!container) return;

	const currentType = document.getElementById('type')?.value || '';

	const types = MEDIA_TYPES.filter(
		(type) => currentType === type || isMediaTypeEnabled(type, state.appSettings)
	);

	container.className = 'wizard-selection-grid wizard-type-grid';
	container.style.gridAutoRows = '';

	const rowCounts = computeOptimalTileRows(types.length);
	container.dataset.tileLayout = `${types.join(',')}|${rowCounts.join('-')}`;

	let offset = 0;
	container.innerHTML = rowCounts.map((rowCount) => {
		const rowTypes = types.slice(offset, offset + rowCount);
		offset += rowCount;
		return `<div class="wizard-type-row">${rowTypes.map((type) => createTypeCardHtml(type)).join('')}</div>`;
	}).join('');

	safeCreateIcons(container);
	if (currentType) selectTypeVisuals(currentType);
}

function createTypeCardHtml(type) {
	const rawClasses = TYPE_COLOR_MAP[type] || '';
	const color = rawClasses.match(/text-([a-z]+)-400/)?.[1] || 'zinc';
	const icon = ICON_MAP[type] || 'circle';
	const slug = getTypeSlug(type);

	return `
		<button type="button" onclick="window.selectType('${type}')" id="type-card-${slug}" style="--theme-col: var(--col-${slug})"
			class="selection-card wizard-type-card flex flex-col items-center justify-center group transition-all duration-300 cursor-pointer border-2 hover:scale-[1.02] active:scale-95 shadow-xl relative overflow-hidden ${rawClasses} outline-none focus:ring-4 focus:ring-indigo-500/50">
			<div class="absolute inset-0 bg-gradient-to-br from-${color}-500/10 to-transparent opacity-100 transition-opacity"></div>
			<div class="wizard-card-icon-wrap rounded-full bg-white dark:bg-zinc-900/50 group-hover:bg-zinc-100 dark:group-hover:bg-zinc-900/80 transition-colors shadow-lg z-10 ring-1 ring-black/5 dark:ring-white/10 shrink-0">
				<i data-lucide="${icon}" class="wizard-type-icon transition-colors text-${color}-500 dark:text-${color}-400"></i>
			</div>
			<span class="wizard-card-label wizard-type-label font-bold uppercase z-10 text-${color}-600 dark:text-${color}-100 text-center">${type}</span>
		</button>
	`;
}

export function renderStatusSelection() {
	const container = document.getElementById('statusSelectionContainer');
	if (!container) return;

	container.className = 'wizard-selection-grid wizard-status-grid grid grid-cols-2 w-full h-full items-center content-center';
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
	const displayLabel = status.replaceAll('/', '/<wbr>');

	return `
		<button type="button" onclick="window.selectStatus('${status}')" id="status-card-${safeId}" style="--theme-col: var(--col-${statusVarName})"
			class="selection-card wizard-status-card w-full h-full rounded-2xl group transition-all duration-300 cursor-pointer border-2 hover:scale-[1.02] shadow-xl relative overflow-hidden ${rawClass || 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900'} outline-none focus:ring-4 focus:ring-indigo-500/50">
			<div class="absolute inset-0 bg-gradient-to-r from-transparent to-${color}-500/10 opacity-100 transition-opacity"></div>
			<div class="wizard-status-inner relative z-10 w-full">
				<div class="wizard-card-icon-wrap rounded-full bg-white dark:bg-zinc-900/50 group-hover:bg-zinc-50 dark:group-hover:bg-zinc-900/80 transition-colors shadow-lg ring-1 ring-black/5 dark:ring-white/10 shrink-0">
					<i data-lucide="${icon}" class="wizard-status-icon transition-colors text-${color}-500 dark:text-${color}-400"></i>
				</div>
				<span class="wizard-card-label wizard-status-label font-bold uppercase text-${color}-600 dark:text-${color}-100">${displayLabel}</span>
			</div>
		</button>
	`;
}

function stripCardSurfaceClasses(el) {
	Array.from(el.classList).forEach((cls) => {
		if (cls.startsWith('bg-') || cls.startsWith('dark:bg-')
			|| cls.startsWith('hover:bg-') || cls.startsWith('dark:hover:bg-')
			|| (cls.startsWith('border-') && cls !== 'border-2')
			|| cls.startsWith('dark:border-')) {
			el.classList.remove(cls);
		}
	});
}

function applySelectedCardStyle(card, colorName) {
	stripCardSurfaceClasses(card);
	card.classList.add('selected', 'scale-[1.02]', 'ring-4', 'ring-indigo-500/50', 'bg-black', 'dark:bg-white');

	const innerText = card.querySelector('span');
	if (innerText) {
		Array.from(innerText.classList).forEach((cls) => {
			if (cls.startsWith('text-') || cls.startsWith('dark:text-')) innerText.classList.remove(cls);
		});
		innerText.classList.add(`text-${colorName}-400`, `dark:text-${colorName}-600`, 'font-bold');
	}
}

export function selectTypeVisuals(t) {
	const colorName = TYPE_COLOR_NAMES[t] || 'zinc';
	const targetId = `type-card-${getTypeSlug(t)}`;
	document.querySelectorAll('[id^="type-card-"]').forEach((el) => {
		if (el.id !== targetId) restoreDefaultVisuals(el);
	});
	const card = document.getElementById(targetId);
	if (card) applySelectedCardStyle(card, colorName);
}

export function elementColorName(el) {
	const idLower = String(el?.id || '').toLowerCase();
	for (const key of Object.keys(ELEMENT_COLOR_NAMES)) {
		if (idLower.includes(key)) return ELEMENT_COLOR_NAMES[key];
	}
	return 'zinc';
}

export function restoreDefaultVisuals(el) {
	const c = elementColorName(el);
	el.classList.remove('selected', 'ring-4', 'ring-indigo-500/50', 'scale-[1.02]');
	stripCardSurfaceClasses(el);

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
		innerText.classList.add(`text-${c}-600`, `dark:text-${c}-100`, 'font-bold');
	}

	const innerIcon = el.querySelector('svg, i');
	if (innerIcon) {
		Array.from(innerIcon.classList).forEach((cls) => {
			if (cls.startsWith('text-') || cls.startsWith('dark:text-')) innerIcon.classList.remove(cls);
		});
		innerIcon.classList.add(`text-${c}-500`, `dark:text-${c}-400`);
	}

	const innerBg = el.querySelector('.wizard-card-icon-wrap');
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
	const colorName = Object.entries(STATUS_COLOR_NAMES).find(([k]) => s.includes(k) || k.includes(s))?.[1] || 'zinc';
	const selectedCardId = `status-card-${idSafe}`;

	document.querySelectorAll('[id^="status-card-"]').forEach((el) => {
		if (el.id !== selectedCardId) restoreDefaultVisuals(el);
	});
	const card = document.getElementById(selectedCardId);
	if (card) applySelectedCardStyle(card, colorName);
}
