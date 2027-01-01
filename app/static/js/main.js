/**
 * @fileoverview Main entry point for UpNext application.
 * Orchestrates module initialization, startup update/release checks, and global bindings.
 * @module main
 */

import { state, loadUIState } from './state.js';
import { checkSystemUpdate } from './api_service.js';
import { renderFilters, renderGrid, updateGridTruncation } from './render_utils.js';
import { escapeHtml, escapeAttr, sanitizeUrl, safeCreateIcons, toggleExpand, debounce } from './dom_utils.js';
import {
	openModal, closeModal, nextStep, prevStep, jumpToStep,
	populateAutocomplete, addSpecificLink, addLink,
	addChild, removeChildIdx, updateChild, updateChildRating, renderChildren,
	checkEnterKey, renderDetailView, updateDetailTruncation, updateRatingVisuals,
	renderAbbrTags, toggleAutoAbbrevs, generateAbbreviation, renderLinks,
	renderGenericTags, incrementRereadCount, decrementRereadCount,
	toggleChildDetails, incrementChildField, decrementChildField,
	toggleTotalsOverride, updateTotalsUIForType,
	updateModalTags, renderAltTitles, syncTotalsToChild,
	showConfirmationModal, closeConfirmationModal
} from './main_helpers.js';
import { updateWizardUI, selectType, selectStatus, initDuplicateCheck } from './wizard_logic.js';
import { scrollToSection, updateSidebarVisibility } from './edit_mode.js';
import {
	openExportModal, closeExportModal, triggerExport,
	selectExportCategory, backToExportCategories,
	updateExportOptions, toggleVisualField,
	toggleExportTypeFilter, toggleExportStatusFilter, toggleExportRatingFilter
} from './export_utils.js';
import {
	saveTagColor, saveTagDesc, addNewTagHandler, renameTagHandler, deleteTagHandler,
	dismissUpdateWarning
} from './settings_logic.js';
import './modals/info_modal.js';
import './modals/update_guide.js';
import './modals/backup_modal.js';
import './modals/detail_controller.js';
import './entry_save.js';
import './quick_progress.js';
import { checkDatabaseSelection } from './modals/db_manager.js';
import {
	updateThemeIcon, applyGridContainerClasses,
	syncMultiSelectUI, syncHiddenUI, syncDetailsUI, syncHiddenOnlyUI, syncViewModeUI,
	toggleMobileSearchDrawer
} from './ui_controls.js';
import { closeTopmostModal, initKeyboardAndMouseShortcuts } from './keyboard_shortcuts.js';
import './calendar.js';
import './stats.js';
import { showToast, showRichToast } from './toast.js';

// =============================================================================
// STARTUP CHECKS
// =============================================================================

async function checkUpdateOnStartup() {
	try {
		const data = await checkSystemUpdate();
		if (data.update_available) {
			const latest = data.latest_version;
			window.latestUpdateData = {
				version: data.latest_version,
				currentVersion: data.current_version,
				url: data.download_url,
				releaseNotes: data.release_notes
			};

			if (!state.appSettings) state.appSettings = {};
			if (latest && latest !== state.appSettings.dismissedUpdate) {
				createUpdateToast(latest, data.download_url, data.current_version);
			}
		} else if (state.appSettings?.dismissedUpdate) {
			dismissUpdateWarning(null);
		}
	} catch (e) {
		console.warn('Startup update check failed', e);
	}
}

function createUpdateToast(version, url, currentVersion) {
	const container = document.getElementById('toast-container');
	if (!container) return;

	const safeVer = escapeHtml(version || '?.?.?');
	const safeCurVer = escapeHtml(currentVersion || '?.?.?');
	const safeUrl = sanitizeUrl(url || 'https://github.com/TenKdoToLami/UpNext/releases');
	const dismissId = `btn-dismiss-${String(version || '').replace(/[^a-zA-Z0-9_-]/g, '-')}`;

	const toast = document.createElement('div');
	toast.className = 'pointer-events-auto w-full max-w-sm overflow-hidden rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-white dark:bg-zinc-900 shadow-2xl ring-1 ring-black/5 transition-all duration-300 translate-y-0 opacity-100 flex flex-col slide-in-bottom';

	toast.innerHTML = `
		<div class="p-4 flex items-start gap-4">
			<div class="shrink-0 rounded-full bg-indigo-100 dark:bg-indigo-500/20 p-2 text-indigo-600 dark:text-indigo-400">
				<i data-lucide="download-cloud" class="h-6 w-6"></i>
			</div>
			<div class="flex-1 pt-0.5">
				<p class="text-sm font-bold text-zinc-900 dark:text-white">Update v${safeVer} Available</p>
				<p class="mt-1 text-xs text-zinc-500 dark:text-zinc-400">A new version of UpNext is ready.</p>
				<div class="mt-3 flex gap-3">
					<button type="button" id="btn-view-update"
						class="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500 text-center">
						View Update
					</button>
					<button type="button" id="${escapeAttr(dismissId)}"
						class="rounded-lg bg-white dark:bg-zinc-800 px-3 py-1.5 text-xs font-bold text-zinc-900 dark:text-white ring-1 ring-inset ring-zinc-300 dark:ring-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-700">
						Skip this version
					</button>
				</div>
			</div>
			<button type="button" class="inline-flex shrink-0 rounded-md bg-white dark:bg-zinc-900 text-zinc-400 hover:text-zinc-500 focus:outline-none" aria-label="Close">
				<i data-lucide="x" class="h-5 w-5"></i>
			</button>
		</div>
	`;

	toast.querySelector('#btn-view-update')?.addEventListener('click', () => {
		window.openUpdateGuide?.(version, safeUrl, window.latestUpdateData?.releaseNotes || null, currentVersion || safeCurVer);
	});
	toast.querySelector(`#${dismissId}`)?.addEventListener('click', () => {
		dismissUpdateWarning(version);
		toast.remove();
		showToast(`Update warning dismissed for v${version}`, 'info');
	});
	toast.querySelector('button[aria-label="Close"]')?.addEventListener('click', () => toast.remove());

	container.appendChild(toast);
	safeCreateIcons(toast);
}

async function checkOverdueReleases() {
	try {
		const res = await fetch(`/api/releases/overdue?limit=5&t=${Date.now()}`);
		if (!res.ok) return;
		const data = await res.json();
		if (data.count > 0 && Array.isArray(data.items)) {
			data.items.forEach((item, index) => {
				setTimeout(() => {
					showRichToast({
						title: item.item?.title || 'Unseen Release',
						message: `Missed: ${item.content || 'New Release'} (${item.date})`,
						coverUrl: item.item?.coverUrl,
						type: 'info',
						actionLabel: 'Mark as Seen',
						onAction: () => window.toggleReleaseSeen?.(item.id, true)
					});
				}, index * 200);
			});
		}
	} catch (e) {
		console.error('Error checking overdue releases:', e);
	}
}

// =============================================================================
// GLOBAL WINDOW BINDINGS (only bindings not already owned by their modules)
// =============================================================================

window.toggleExpand = toggleExpand;
window.refreshLibraryUI = () => {
	populateAutocomplete();
	renderFilters();
	renderGrid();
};

window.openModal = openModal;
window.closeModal = closeModal;
window.nextStep = nextStep;
window.prevStep = prevStep;
window.jumpToStep = jumpToStep;
window.selectType = selectType;
window.selectStatus = selectStatus;
window.renderLinks = renderLinks;
window.scrollToSection = scrollToSection;
window.updateSidebarVisibility = updateSidebarVisibility;
window.populateAutocomplete = populateAutocomplete;
window.addSpecificLink = addSpecificLink;
window.addLink = addLink;
window.addChild = addChild;
window.removeChildIdx = removeChildIdx;
window.updateChild = updateChild;
window.updateChildRating = updateChildRating;
window.renderChildren = renderChildren;
window.checkEnterKey = checkEnterKey;
window.renderDetailView = renderDetailView;
window.updateDetailTruncation = updateDetailTruncation;
window.updateRatingVisuals = updateRatingVisuals;
window.renderAbbrTags = renderAbbrTags;
window.toggleAutoAbbrevs = toggleAutoAbbrevs;
window.generateAbbreviation = generateAbbreviation;
window.renderGenericTags = renderGenericTags;
window.incrementRereadCount = incrementRereadCount;
window.decrementRereadCount = decrementRereadCount;
window.toggleChildDetails = toggleChildDetails;
window.incrementChildField = incrementChildField;
window.decrementChildField = decrementChildField;
window.toggleTotalsOverride = toggleTotalsOverride;
window.updateTotalsUIForType = updateTotalsUIForType;
window.updateModalTags = updateModalTags;
window.renderAltTitles = renderAltTitles;
window.syncTotalsToChild = syncTotalsToChild;
window.showConfirmationModal = showConfirmationModal;
window.closeConfirmationModal = closeConfirmationModal;

window.openExportModal = openExportModal;
window.closeExportModal = closeExportModal;
window.triggerExport = triggerExport;
window.selectExportCategory = selectExportCategory;
window.backToExportCategories = backToExportCategories;
window.updateExportOptions = updateExportOptions;
window.toggleVisualField = toggleVisualField;
window.toggleExportTypeFilter = toggleExportTypeFilter;
window.toggleExportStatusFilter = toggleExportStatusFilter;
window.toggleExportRatingFilter = toggleExportRatingFilter;

window.saveTagColor = saveTagColor;
window.saveTagDesc = saveTagDesc;
window.addNewTagHandler = addNewTagHandler;
window.renameTagHandler = renameTagHandler;
window.deleteTagHandler = deleteTagHandler;
window.upnextHandleBack = () => closeTopmostModal(document.activeElement);

window.openUpdateGuideWithState = () => {
	if (window.latestUpdateData) {
		window.openUpdateGuide?.(
			window.latestUpdateData.version,
			window.latestUpdateData.url,
			window.latestUpdateData.releaseNotes,
			window.latestUpdateData.currentVersion || '?.?.?'
		);
	} else {
		window.openUpdateGuide?.('?.?.?', '#', null, '?.?.?');
	}
};

// =============================================================================
// INITIALIZATION
// =============================================================================

function applyStateToUI() {
	document.documentElement.classList.toggle('dark', state.theme === 'dark');
	updateThemeIcon();

	syncViewModeUI();
	applyGridContainerClasses(state.viewMode);

	syncMultiSelectUI();
	syncHiddenUI();
	syncHiddenOnlyUI();
	syncDetailsUI();

	renderFilters();

	const calDisabled = state.appSettings.disabledFeatures.includes('calendar');
	document.getElementById('calendarBtn')?.classList.toggle('hidden', calDisabled);
	document.getElementById('mobileBottomCalendarBtn')?.classList.toggle('hidden', calDisabled);

	const statsDisabled = state.appSettings.disabledFeatures.includes('stats');
	document.getElementById('statsBtn')?.classList.toggle('hidden', statsDisabled);
	document.getElementById('mobileBottomStatsBtn')?.classList.toggle('hidden', statsDisabled);
}

async function initApp() {
	const urlParams = new URLSearchParams(window.location.search);
	const isQuickAdd = window.location.pathname === '/quick_add' || urlParams.get('quick_add') === 'true';
	if (isQuickAdd) {
		document.body.classList.add('quick-add-mode');
	}

	await loadUIState();
	await checkDatabaseSelection();
	initDuplicateCheck();
	populateAutocomplete();
	applyStateToUI();

	if (!isQuickAdd) {
		checkUpdateOnStartup();
		if (!state.appSettings?.disabledFeatures?.includes('calendar')) {
			setTimeout(checkOverdueReleases, 1000);
		}
	} else {
		setTimeout(() => openModal(), 50);
	}

	const addListener = (id, event, handler) => {
		document.getElementById(id)?.addEventListener(event, handler);
	};

	addListener('type', 'change', updateWizardUI);
	addListener('status', 'change', updateWizardUI);

	const debouncedSearchRender = debounce(() => renderGrid(), 150);
	addListener('searchInput', 'input', (e) => {
		document.getElementById('clearSearchBtn')?.classList.toggle('hidden', e.target.value.length === 0);
		debouncedSearchRender();
	});
	addListener('searchInput', 'keydown', (e) => {
		if (e.key === 'Enter' || e.key === 'Escape') e.target.blur();
	});

	addListener('mobileSearchInput', 'input', (e) => {
		const desktopInput = document.getElementById('searchInput');
		if (desktopInput) desktopInput.value = e.target.value;
		document.getElementById('mobileClearSearchBtn')?.classList.toggle('hidden', e.target.value.length === 0);
		debouncedSearchRender();
		if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
	});
	addListener('mobileSearchInput', 'focus', () => {
		document.getElementById('mobileBottomNav')?.classList.add('hidden');
	});
	addListener('mobileSearchInput', 'blur', () => {
		setTimeout(() => {
			if (document.activeElement?.id !== 'mobileSearchInput') {
				document.getElementById('mobileBottomNav')?.classList.remove('hidden');
			}
		}, 120);
	});
	addListener('mobileSearchInput', 'keydown', (e) => {
		if (e.key === 'Enter') {
			e.target.blur();
		} else if (e.key === 'Escape') {
			toggleMobileSearchDrawer(false);
		}
	});

	addListener('authorInput', 'keydown', (e) => checkEnterKey(e, 'author'));
	addListener('tagInput', 'keydown', (e) => checkEnterKey(e, 'tag'));
	addListener('altTitleInput', 'keydown', (e) => checkEnterKey(e, 'altTitle'));
	addListener('abbrInput', 'keydown', (e) => checkEnterKey(e, 'abbr'));

	window.addEventListener('resize', debounce(() => {
		updateGridTruncation();
		const detailModal = document.getElementById('detailModal');
		if (detailModal && !detailModal.classList.contains('hidden')) {
			const el = detailModal.querySelector('[id^="detail-desc-"], [id^="detail-notes-"], [id^="detail-review-"]');
			if (el) {
				const id = el.id.replace(/^detail-(desc|notes|review)-/, '');
				updateDetailTruncation(id);
			}
		}
	}, 200));

	addListener('title', 'input', (e) => {
		const val = e.target.value;
		const autoGenAbbr = document.getElementById('autoGenAbbr');
		if (autoGenAbbr?.checked) {
			const abbr = generateAbbreviation(val);
			if (state.currentAbbreviations.length <= 1) {
				if (abbr) {
					state.currentAbbreviations = [abbr];
					renderAbbrTags();
				} else if (val === '') {
					state.currentAbbreviations = [];
					renderAbbrTags();
				}
			}
		}
	});

	addListener('rating', 'input', function () {
		updateRatingVisuals(this.value);
	});
	addListener('rating', 'pointerdown', function () {
		if (this.dataset.unrated === '1') {
			updateRatingVisuals(this.value);
		}
	});

	initKeyboardAndMouseShortcuts();

	const entryForm = document.getElementById('entryForm');
	if (entryForm) {
		const markDirty = () => { if (!state.isDirty) state.isDirty = true; };
		entryForm.addEventListener('input', markDirty);
		entryForm.addEventListener('change', markDirty);
	}
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', initApp);
} else {
	initApp();
}
