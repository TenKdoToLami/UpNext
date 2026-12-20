/**
 * @fileoverview Main entry point for UpNext application.
 * Handles module orchestration, global UI state synchronization, detail modal,
 * backup modal, keyboard shortcuts, and application startup.
 * @module main
 */

import { state, setState, loadUIState } from './state.js';
import {
	loadItems, deleteItem, saveItem, saveTag, getDbStatus,
	getBackups, createBackup, restoreBackup, deleteBackup,
	getBackupSettings, saveBackupSettings, checkSystemUpdate
} from './api_service.js';
import { renderFilters, renderGrid, updateGridTruncation } from './render_utils.js';
import { filterAndSortItems, getEnabledTypes, getEnabledStatuses } from './filter_engine.js';
import { escapeHtml, escapeAttr, sanitizeUrl, safeCreateIcons, toggleExpand, debounce, getRandomPastelHex } from './dom_utils.js';
import {
	openModal, closeModal, nextStep, prevStep, jumpToStep,
	populateAutocomplete, addSpecificLink, addLink, removeLink, updateLink, pasteLink,
	removeAuthor, addChild, removeChildIdx, updateChild, updateChildRating, renderChildren,
	removeAltTitle, checkEnterKey, renderDetailView, updateDetailTruncation, updateRatingVisuals,
	renderAbbrTags, removeAbbreviation, toggleAutoAbbrevs, generateAbbreviation, renderLinks,
	renderGenericTags, removeTag, incrementRereadCount, decrementRereadCount,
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
	openSettingsModal, closeSettingsModal, saveSettingsAndClose,
	switchSettingsTab, toggleFeature, toggleHiddenField,
	toggleGroupCollapse, toggleMediaType, toggleStatus, toggleAutoLaunchSetting,
	toggleOpenWindowOnStart, setTrayClickAction, setCloseBehavior, toggleDormantMode,
	saveTagColor, saveTagDesc, addNewTagHandler, renameTagHandler, deleteTagHandler,
	saveTmdbApiKey, dismissUpdateWarning
} from './settings_logic.js';
import { openExternalSearchModal, closeExternalSearchModal } from './external_search.js';
import './modals/info_modal.js';
import './modals/update_guide.js';
import { checkDatabaseSelection } from './modals/db_manager.js';
import './calendar.js';
import './stats.js';
import { showToast, showRichToast } from './toast.js';

// =============================================================================
// UPDATE CHECK ON STARTUP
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

// =============================================================================
// GLOBAL WINDOW BINDINGS
// =============================================================================

window.state = state;
window.appState = state;
window.setState = setState;
window.toggleExpand = toggleExpand;
window.loadItems = loadItems;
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
window.removeLink = removeLink;
window.updateLink = updateLink;
window.pasteLink = pasteLink;
window.removeAuthor = removeAuthor;
window.addChild = addChild;
window.removeChildIdx = removeChildIdx;
window.updateChild = updateChild;
window.updateChildRating = updateChildRating;
window.renderChildren = renderChildren;
window.removeAltTitle = removeAltTitle;
window.checkEnterKey = checkEnterKey;
window.renderDetailView = renderDetailView;
window.updateDetailTruncation = updateDetailTruncation;
window.updateRatingVisuals = updateRatingVisuals;
window.renderAbbrTags = renderAbbrTags;
window.removeAbbreviation = removeAbbreviation;
window.toggleAutoAbbrevs = toggleAutoAbbrevs;
window.generateAbbreviation = generateAbbreviation;
window.renderGenericTags = renderGenericTags;
window.removeTag = removeTag;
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
window.toggleAdvancedFilters = toggleAdvancedFilters;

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

window.openSettingsModal = openSettingsModal;
window.closeSettingsModal = closeSettingsModal;
window.saveSettingsAndClose = saveSettingsAndClose;
window.switchSettingsTab = switchSettingsTab;
window.toggleFeature = toggleFeature;
window.toggleHiddenField = toggleHiddenField;
window.toggleGroupCollapse = toggleGroupCollapse;
window.toggleMediaType = toggleMediaType;
window.toggleStatus = toggleStatus;
window.toggleAutoLaunchSetting = toggleAutoLaunchSetting;
window.toggleOpenWindowOnStart = toggleOpenWindowOnStart;
window.setTrayClickAction = setTrayClickAction;
window.setCloseBehavior = setCloseBehavior;
window.toggleDormantMode = toggleDormantMode;
window.saveTagColor = saveTagColor;
window.saveTagDesc = saveTagDesc;
window.addNewTagHandler = addNewTagHandler;
window.renameTagHandler = renameTagHandler;
window.deleteTagHandler = deleteTagHandler;
window.openExternalSearchModal = openExternalSearchModal;
window.closeExternalSearchModal = closeExternalSearchModal;
window.saveTmdbApiKey = saveTmdbApiKey;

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
// THEME MANAGEMENT
// =============================================================================

window.toggleTheme = () => {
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
};

function updateThemeIcon() {
	const isDark = document.documentElement.classList.contains('dark');
	['themeIcon', 'themeIconMobile', 'themeIconBottom'].forEach((id) => {
		const icon = document.getElementById(id);
		if (icon) icon.setAttribute('data-lucide', isDark ? 'moon' : 'sun');
	});
	safeCreateIcons();
}

// =============================================================================
// BACKUP MODAL HANDLERS
// =============================================================================

let currentBackupSettings = { enabled: true, frequencyDays: 7, maxBackups: 3 };

window.openBackupModal = async () => {
	const modal = document.getElementById('backupModal');
	if (!modal) return;

	try {
		const dbListRes = await fetch('/api/backups/databases');
		const dbListData = await dbListRes.json();
		const dbStatus = await getDbStatus();

		const isRemote = dbStatus.activeSource?.type === 'remote';
		const activeRemote = isRemote
			? (dbStatus.remoteServers || []).find((s) => s.id === dbStatus.activeSource?.id)
			: null;
		const sourceBadge = document.getElementById('backupSourceBadge');
		if (sourceBadge) {
			if (isRemote) {
				sourceBadge.textContent = `Remote • ${activeRemote?.name || activeRemote?.url || 'Server'}`;
				sourceBadge.classList.remove('hidden');
			} else {
				sourceBadge.classList.add('hidden');
			}
		}

		const selector = document.getElementById('backupDbSelector');
		if (selector && dbListData.status === 'success') {
			const databases = dbListData.databases || [];
			selector.innerHTML = databases.map((db) => {
				const label = escapeHtml(db.name.replace(/\.db$/i, ''));
				const suffix = !db.exists ? ' (deleted)' : (!db.hasBackups ? ' (no backups)' : '');
				return `<option value="${escapeAttr(db.name)}">${label}${suffix}</option>`;
			}).join('');

			const preferredDb = isRemote
				? (dbListData.activeDb || activeRemote?.status?.activeDb || activeRemote?.remote_db)
				: (dbListData.activeDb || dbStatus.active);
			if (preferredDb && databases.some((d) => d.name === preferredDb)) {
				selector.value = preferredDb;
			}
		}

		const settingsRes = await getBackupSettings();
		if (settingsRes.status === 'success' && settingsRes.settings) {
			currentBackupSettings = settingsRes.settings;
			_updateBackupSettingsUI();
		}

		const selectedDb = selector?.value;
		if (selectedDb) await window.loadBackupsForDb(selectedDb);
	} catch (e) {
		console.error('Failed to initialize backup modal:', e);
	}

	modal.classList.remove('hidden');
	void modal.offsetWidth;
	modal.classList.remove('opacity-0');
	modal.querySelector('#backupModalContent')?.classList.remove('scale-95');
	safeCreateIcons(modal);
};

window.closeBackupModal = () => {
	const modal = document.getElementById('backupModal');
	if (!modal) return;
	modal.classList.add('opacity-0');
	setTimeout(() => modal.classList.add('hidden'), 300);
};

window.loadBackupsForDb = async (dbName) => {
	const container = document.getElementById('backupListContainer');
	const countEl = document.getElementById('backupCount');
	if (!container) return;

	container.innerHTML = `
		<div class="py-8 text-center text-zinc-400 text-sm">
			<i data-lucide="loader-2" class="w-6 h-6 mx-auto mb-2 animate-spin"></i>
			Loading backups...
		</div>
	`;
	safeCreateIcons(container);

	try {
		const result = await getBackups(dbName);
		const backups = result.backups || [];

		if (countEl) countEl.textContent = `${backups.length} backup${backups.length !== 1 ? 's' : ''}`;

		if (backups.length === 0) {
			container.innerHTML = `
				<div class="py-8 text-center">
					<div class="w-12 h-12 mx-auto mb-3 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center">
						<i data-lucide="archive-x" class="w-6 h-6 text-zinc-400"></i>
					</div>
					<p class="text-sm text-zinc-500 dark:text-zinc-400">No backups yet</p>
					<p class="text-xs text-zinc-400 mt-1">Create your first backup using the button above</p>
				</div>
			`;
		} else {
			container.innerHTML = backups.map((backup) => `
				<div class="group bg-white dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-700 rounded-xl p-4 flex items-center justify-between hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors">
					<div class="flex items-center gap-3">
						<div class="w-10 h-10 rounded-lg bg-emerald-100 dark:bg-emerald-500/20 flex items-center justify-center">
							<i data-lucide="hard-drive" class="w-5 h-5 text-emerald-600 dark:text-emerald-400"></i>
						</div>
						<div>
							<div class="font-bold text-zinc-900 dark:text-white text-sm">${escapeHtml(backup.date_formatted || '')}</div>
							<div class="text-xs text-zinc-500 dark:text-zinc-400">${escapeHtml(backup.size_human || '')}</div>
						</div>
					</div>
					<div class="flex items-center gap-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
						<button data-backup-path="${escapeAttr(String(backup.path || '').replace(/\\/g, '/'))}" data-db-name="${escapeAttr(dbName)}"
							onclick="window.restoreBackupConfirm(this.dataset.backupPath, this.dataset.dbName)"
							class="p-2 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors" title="Restore">
							<i data-lucide="rotate-ccw" class="w-4 h-4"></i>
						</button>
						<button data-filename="${escapeAttr(backup.filename || '')}" data-db-name="${escapeAttr(dbName)}"
							onclick="window.deleteBackupConfirm(this.dataset.dbName, this.dataset.filename)"
							class="p-2 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors" title="Delete">
							<i data-lucide="trash-2" class="w-4 h-4"></i>
						</button>
					</div>
				</div>
			`).join('');
		}
		safeCreateIcons(container);
	} catch (e) {
		console.error('Failed to load backups:', e);
		container.innerHTML = '<div class="py-8 text-center text-red-500 text-sm">Failed to load backups</div>';
	}
};

window.triggerManualBackup = async () => {
	const dbName = document.getElementById('backupDbSelector')?.value;
	if (!dbName) {
		showToast('Please select a database first', 'warning');
		return;
	}

	const btn = document.getElementById('btnCreateBackup');
	if (btn) {
		btn.disabled = true;
		btn.innerHTML = '<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Creating...';
		safeCreateIcons(btn);
	}

	try {
		const result = await createBackup(dbName);
		if (result.status === 'success') {
			showToast(`Backup created: ${result.backup?.filename}`, 'success');
			await window.loadBackupsForDb(dbName);
		} else {
			showToast(`Failed to create backup: ${result.message}`, 'error');
		}
	} catch (e) {
		showToast(`Backup failed: ${e.message}`, 'error');
	} finally {
		if (btn) {
			btn.disabled = false;
			btn.innerHTML = '<i data-lucide="plus" class="w-4 h-4"></i> Create Backup Now';
			safeCreateIcons(btn);
		}
	}
};

window.restoreBackupConfirm = (backupPath, dbName) => {
	showConfirmationModal(
		'Restore Backup?',
		`This will replace "${dbName}" with the selected backup. A safety copy will be created before restoration. This action cannot be undone.`,
		async () => {
			try {
				const result = await restoreBackup(backupPath, dbName, true);
				if (result.status === 'success') {
					showToast('Backup restored successfully. Reloading library...', 'success');
					await loadItems();
					window.refreshLibraryUI();
				} else {
					showToast(`Restore failed: ${result.message}`, 'error');
				}
			} catch (e) {
				showToast(`Restore failed: ${e.message}`, 'error');
			}
		},
		'warning'
	);
};

window.deleteBackupConfirm = (dbName, filename) => {
	showConfirmationModal(
		'Delete Backup?',
		'Are you sure you want to delete this backup? This cannot be undone.',
		async () => {
			try {
				const result = await deleteBackup(dbName, filename);
				if (result.status === 'success') {
					showToast('Backup deleted', 'success');
					await window.loadBackupsForDb(dbName);
				} else {
					showToast(`Delete failed: ${result.message}`, 'error');
				}
			} catch (e) {
				showToast(`Delete failed: ${e.message}`, 'error');
			}
		},
		'warning'
	);
};

window.updateBackupSetting = async (key, value) => {
	currentBackupSettings[key] = value;
	try {
		await saveBackupSettings(currentBackupSettings);
	} catch (e) {
		console.error('Failed to save backup setting:', e);
	}
};

function _updateBackupSettingsUI() {
	const enabledEl = document.getElementById('setting-backupEnabled');
	const frequencyEl = document.getElementById('setting-backupFrequency');
	const maxBackupsEl = document.getElementById('setting-maxBackups');

	if (enabledEl) enabledEl.checked = currentBackupSettings.enabled !== false;
	if (frequencyEl) frequencyEl.value = currentBackupSettings.frequencyDays || 7;
	if (maxBackupsEl) maxBackupsEl.value = currentBackupSettings.maxBackups || 3;
}

// =============================================================================
// FILTER, SORT & VIEW HANDLERS
// =============================================================================

window.setFilterType = (type) => {
	const maxTypes = getEnabledTypes(state).length || 5;
	if (state.isMultiSelect) {
		if (type === 'All') {
			state.filterTypes = ['All'];
		} else {
			if (state.filterTypes.includes('All')) state.filterTypes = [];
			if (state.filterTypes.includes(type)) {
				state.filterTypes = state.filterTypes.filter((t) => t !== type);
				if (state.filterTypes.length === 0) state.filterTypes = ['All'];
			} else {
				state.filterTypes.push(type);
				if (state.filterTypes.length >= maxTypes) state.filterTypes = ['All'];
			}
		}
	} else {
		state.filterTypes = [type];
	}
	renderFilters();
	renderGrid();
};

window.setFilterGroupType = (type) => {
	if (state.isMultiSelect) {
		if (type === 'All') {
			state.filterGroupTypes = ['All'];
		} else {
			if (state.filterGroupTypes.includes('All')) state.filterGroupTypes = [];
			if (state.filterGroupTypes.includes(type)) {
				state.filterGroupTypes = state.filterGroupTypes.filter((t) => t !== type);
				if (state.filterGroupTypes.length === 0) state.filterGroupTypes = ['All'];
			} else {
				state.filterGroupTypes.push(type);
				if (state.filterGroupTypes.length >= 4) state.filterGroupTypes = ['All'];
			}
		}
	} else {
		state.filterGroupTypes = [type];
	}
	renderFilters();
	renderGrid();
};

window.setFilterStatus = (status) => {
	const maxStatuses = getEnabledStatuses(state).length || 6;
	if (state.isMultiSelect) {
		if (status === 'All') {
			state.filterStatuses = ['All'];
		} else {
			if (state.filterStatuses.includes('All')) state.filterStatuses = [];
			if (state.filterStatuses.includes(status)) {
				state.filterStatuses = state.filterStatuses.filter((s) => s !== status);
				if (state.filterStatuses.length === 0) state.filterStatuses = ['All'];
			} else {
				state.filterStatuses.push(status);
				if (state.filterStatuses.length >= maxStatuses) state.filterStatuses = ['All'];
			}
		}
	} else {
		state.filterStatuses = [status];
	}
	state.filterRatings = [];
	renderFilters();
	renderGrid();
};

window.setFilterRating = (r) => {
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
};

window.setSortBy = (field) => {
	setState('sortBy', field);
	renderFilters();
	renderGrid();
};

window.setSortOrder = (order) => {
	setState('sortOrder', order);
	renderFilters();
	renderGrid();
};

function applyGridContainerClasses(mode) {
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

window.setViewMode = (mode) => {
	setState('viewMode', mode);
	syncViewModeUI();
	applyGridContainerClasses(mode);
	renderGrid();
};

window.toggleViewMode = () => {
	window.setViewMode(state.viewMode === 'grid' ? 'list' : 'grid');
};

// =============================================================================
// UI SYNCHRONIZATION HELPERS
// =============================================================================

function syncMultiSelectUI() {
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

function syncHiddenUI() {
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

function syncDetailsUI() {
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

function syncHiddenOnlyUI() {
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

function syncViewModeUI() {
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
// TOGGLE HANDLERS
// =============================================================================

window.toggleMultiSelect = () => {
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
};

window.toggleHidden = () => {
	setState('isHidden', !state.isHidden);
	syncHiddenUI();
	if (!state.isHidden && state.filterHiddenOnly) {
		window.toggleHiddenOnly();
	}
	renderFilters();
	renderGrid();
};

window.toggleDetails = () => {
	setState('showDetails', !state.showDetails);
	syncDetailsUI();
	renderFilters();
	renderGrid();
};

window.toggleHiddenOnly = () => {
	setState('filterHiddenOnly', !state.filterHiddenOnly);
	syncHiddenOnlyUI();
	renderFilters();
	renderGrid();
};

const MOBILE_SEARCH_CLASSES = [
	'max-lg:absolute', 'max-lg:inset-0', 'max-lg:w-full',
	'max-lg:bg-white', 'max-lg:dark:bg-[#0c0c0e]', 'max-lg:rounded-2xl', 'max-lg:px-3'
];

window.toggleSearch = () => {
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
};

window.openMobileSearch = () => {
	if (window.innerWidth < 768) {
		window.toggleMobileSearchDrawer(true);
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
};

window.toggleMobileFilterStrip = () => {
	const next = state.mobileFilterStripOpen === false;
	setState('mobileFilterStripOpen', next);
	renderFilters();
};

window.toggleMobileSearchDrawer = (forceState) => {
	const drawer = document.getElementById('mobileSearchDrawer');
	const btn = document.getElementById('mobileSearchToggleBtn');
	const input = document.getElementById('mobileSearchInput');
	if (!drawer) return;

	const shouldOpen = typeof forceState === 'boolean'
		? forceState
		: drawer.classList.contains('hidden');

	if (shouldOpen) {
		window.closeMobileMoreSheet?.();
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
};

let mobileMoreOutsideHandler = null;

window.closeMobileMoreSheet = () => {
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
};

window.toggleMobileMoreSheet = () => {
	const sheet = document.getElementById('mobileMoreSheet');
	const btn = document.getElementById('mobileMoreToggleBtn');
	if (!sheet) return;

	if (!sheet.classList.contains('hidden')) {
		window.closeMobileMoreSheet();
		return;
	}

	window.toggleMobileSearchDrawer(false);
	sheet.classList.remove('hidden');
	sheet.classList.add('flex');
	btn?.classList.add('text-indigo-600', 'dark:text-indigo-400', 'bg-indigo-500/10', 'font-black');
	btn?.classList.remove('text-zinc-500', 'dark:text-zinc-400');

	if (mobileMoreOutsideHandler) {
		document.removeEventListener('click', mobileMoreOutsideHandler);
	}
	mobileMoreOutsideHandler = (e) => {
		if (!sheet.contains(e.target) && !btn?.contains(e.target)) {
			window.closeMobileMoreSheet();
		}
	};
	setTimeout(() => {
		if (mobileMoreOutsideHandler) document.addEventListener('click', mobileMoreOutsideHandler);
	}, 0);
};

let sortMenuOutsideHandler = null;

function closeSortMenu() {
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

window.toggleSortMenu = () => {
	const container = document.getElementById('sortMenuContainer');
	const btn = document.getElementById('sortMobileToggle');
	const indicator = document.getElementById('sortActiveIndicator');
	if (!container) return;

	const isCurrentlyOpen = !container.classList.contains('hidden');
	if (isCurrentlyOpen) {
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
};

// =============================================================================
// SEARCH & SMART FILTER
// =============================================================================

window.smartFilter = (e, key, val) => {
	if (e) e.stopPropagation();
	const input = document.getElementById('searchInput');
	if (!input) return;

	let term = val;
	const isQuoted = val.length > 1
		&& ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")));
	if (!isQuoted && val.includes(' ')) term = `"${val}"`;

	const newFilter = `${key}=${term}`;
	if (!input.value.includes(newFilter)) {
		input.value = `${input.value} ${newFilter}`.trim();
		renderGrid();
	}
	window.closeDetail?.();
};

window.clearSearch = () => {
	const input = document.getElementById('searchInput');
	if (input) input.value = '';
	const mobileInput = document.getElementById('mobileSearchInput');
	if (mobileInput) mobileInput.value = '';
	renderGrid();
};

// =============================================================================
// IMAGE PREVIEW
// =============================================================================

window.previewImage = (input) => {
	if (!input?.files?.[0]) return;
	const file = input.files[0];
	const reader = new FileReader();
	reader.onload = (e) => {
		const img = document.getElementById('previewImg');
		if (img) {
			delete img.dataset.externalUrl;
			img.src = e.target.result;
			img.classList.remove('hidden');
		}
		document.getElementById('previewPlaceholder')?.classList.add('hidden');
		const nameEl = document.getElementById('currentCoverName');
		if (nameEl) nameEl.innerText = file.name;
	};
	reader.readAsDataURL(file);
};

// =============================================================================
// ENTRY SAVE
// =============================================================================

let isWizardSaving = false;

window.saveEntry = async () => {
	if (isWizardSaving) return;
	const submitBtn = document.getElementById('submitBtn');

	try {
		isWizardSaving = true;
		if (submitBtn) {
			submitBtn.disabled = true;
			submitBtn.classList.add('opacity-50', 'cursor-not-allowed');
			submitBtn.innerHTML = '<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Saving';
			safeCreateIcons(submitBtn);
		}

		const editorArea = document.getElementById('imageEditorArea');
		if (editorArea && !editorArea.classList.contains('hidden') && window.imageEditor?.saveCropPromise) {
			try {
				await window.imageEditor.saveCropPromise();
			} catch (err) {
				console.warn('Failed to auto-save crop:', err);
			}
		}

		const status = document.getElementById('status')?.value || 'Planning';
		const rawRating = parseInt(document.getElementById('rating')?.value, 10);

		const data = {
			id: document.getElementById('itemId')?.value || '',
			type: document.getElementById('type')?.value || '',
			status,
			title: document.getElementById('title')?.value || 'Untitled',
			authors: [...state.currentAuthors],
			alternateTitles: [...state.currentAlternateTitles],
			universe: document.getElementById('universe')?.value || '',
			series: document.getElementById('series')?.value || '',
			seriesNumber: document.getElementById('seriesNumber')?.value || '',
			description: document.getElementById('description')?.value || '',
			notes: document.getElementById('notes')?.value || '',
			review: document.getElementById('review')?.value || '',
			progress: document.getElementById('progress')?.value || '',
			rating: ['Planning', 'Reading/Watching'].includes(status) ? null : (Number.isNaN(rawRating) ? null : rawRating),
			children: [...state.currentChildren],
			externalLinks: [...state.currentLinks],
			isHidden: Boolean(document.getElementById('isHidden')?.checked),
			abbreviations: [...state.currentAbbreviations],
			tags: [...state.currentTags],
			releaseDate: document.getElementById('releaseDate')?.value || null,
			episodeCount: parseInt(document.getElementById('episodeCount')?.value, 10) || null,
			volumeCount: parseInt(document.getElementById('volumeCount')?.value, 10) || null,
			chapterCount: parseInt(document.getElementById('chapterCount')?.value, 10) || null,
			pageCount: parseInt(document.getElementById('pageCount')?.value, 10) || null,
			wordCount: parseInt(document.getElementById('wordCount')?.value, 10) || null,
			avgDurationMinutes: parseInt(document.getElementById('avgDurationMinutes')?.value, 10) || null,
			rereadCount: parseInt(document.getElementById('rereadCount')?.value, 10) || 0,
			completedAt: document.getElementById('completedAt')?.value || null
		};

		const pendingAuth = document.getElementById('authorInput')?.value?.trim();
		if (pendingAuth && !data.authors.includes(pendingAuth)) data.authors.push(pendingAuth);

		const pendingTag = document.getElementById('tagInput')?.value?.trim();
		if (pendingTag && !data.tags.includes(pendingTag)) {
			data.tags.push(pendingTag);
			if (!state.allTags?.[pendingTag]) {
				try {
					await saveTag(pendingTag, getRandomPastelHex(), '');
				} catch (tagErr) {
					console.warn('Failed to persist pending tag metadata:', tagErr);
				}
			}
		}

		const pendingAltTitle = document.getElementById('altTitleInput')?.value?.trim();
		if (pendingAltTitle && !data.alternateTitles.includes(pendingAltTitle)) {
			data.alternateTitles.push(pendingAltTitle);
		}

		const pendingAbbr = document.getElementById('abbrInput')?.value?.trim().toUpperCase();
		if (pendingAbbr && !data.abbreviations.includes(pendingAbbr)) {
			data.abbreviations.push(pendingAbbr);
		}

		const formData = new FormData();
		formData.append('data', JSON.stringify(data));

		const file = document.getElementById('coverImage')?.files?.[0];
		if (file) {
			formData.append('image', file);
		} else {
			const externalUrl = document.getElementById('previewImg')?.dataset?.externalUrl;
			if (externalUrl) formData.append('cover_url', externalUrl);
		}

		const savedItem = await saveItem(formData);
		let calendarCreated = false;

		const addToCalendar = document.getElementById('addToCalendar');
		if (addToCalendar?.checked && savedItem.item) {
			const calDateRaw = document.getElementById('calDate')?.value;
			if (calDateRaw) {
				const calPayload = {
					date: calDateRaw,
					time: null,
					content: document.getElementById('calContent')?.value || '',
					itemId: savedItem.item.id,
					isTracked: true
				};

				if (document.getElementById('calRecurring')?.checked) {
					calPayload.recurrence = {
						frequency: document.getElementById('calFreq')?.value || 'weekly',
						count: parseInt(document.getElementById('calCount')?.value, 10) || 12,
						useCounter: Boolean(document.getElementById('calUseCounter')?.checked),
						startCount: parseInt(document.getElementById('calStartCount')?.value, 10) || 1,
						prefix: document.getElementById('calPrefix')?.value || ''
					};
				}

				try {
					const calRes = await fetch('/api/releases', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify(calPayload)
					});
					calendarCreated = calRes.ok;
					if (!calRes.ok) showToast('Item saved, but failed to create calendar events.', 'warning');
				} catch (calErr) {
					console.error('Failed to create calendar events:', calErr);
					showToast('Item saved, but failed to create calendar events.', 'warning');
				}
			}
		}

		if (document.body.classList.contains('quick-add-mode')) {
			const overlay = document.createElement('div');
			overlay.className = 'fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-sm animate-enter';
			overlay.innerHTML = `
				<div class="bg-white dark:bg-zinc-900 rounded-3xl p-8 flex flex-col items-center gap-4 shadow-2xl transform scale-110 border border-zinc-200 dark:border-zinc-800">
					<div class="w-16 h-16 rounded-full bg-emerald-500/10 flex items-center justify-center">
						<i data-lucide="check" class="w-8 h-8 text-emerald-500"></i>
					</div>
					<h3 class="text-xl font-bold text-zinc-800 dark:text-white">Saved</h3>
				</div>
			`;
			document.body.appendChild(overlay);
			safeCreateIcons(overlay);

			await new Promise((r) => setTimeout(r, 800));
			if (window.pywebview?.api) {
				await window.pywebview.api.notify_update();
				await window.pywebview.api.close_quick_add();
			}
			window.close();
			return;
		}

		const wasEditMode = state.isEditMode;
		state.isDirty = false;
		closeModal();
		await loadItems();
		window.refreshLibraryUI();

		const actionMsg = wasEditMode
			? 'Item updated successfully.'
			: (calendarCreated ? 'Added to library & calendar.' : 'Added to library.');

		showRichToast({
			title: wasEditMode ? `Updated '${savedItem.item.title}'` : `Added '${savedItem.item.title}'`,
			message: actionMsg,
			coverUrl: savedItem.item.coverUrl,
			type: 'success'
		});
	} catch (e) {
		console.error('Error saving entry:', e);
		showToast(`Failed to save entry: ${e.message}`, 'error');
	} finally {
		isWizardSaving = false;
		if (submitBtn) {
			submitBtn.disabled = false;
			submitBtn.classList.remove('opacity-50', 'cursor-not-allowed');
			submitBtn.innerHTML = state.isEditMode ? 'Save Changes' : 'Finish';
		}
	}
};

// =============================================================================
// DETAIL MODAL
// =============================================================================

let currentDetailItemId = null;

function getFilteredSortedItems() {
	const searchInput = document.getElementById('searchInput');
	return filterAndSortItems(state.items, state, searchInput?.value || '');
}

function updateDetailNavButtons() {
	const filteredItems = getFilteredSortedItems();
	const currentIndex = filteredItems.findIndex((i) => i.id === currentDetailItemId);
	const prevBtn = document.getElementById('detailNavPrev');
	const nextBtn = document.getElementById('detailNavNext');

	const isPrevDisabled = currentIndex <= 0;
	const isNextDisabled = currentIndex >= filteredItems.length - 1 || currentIndex === -1;

	if (prevBtn) prevBtn.disabled = isPrevDisabled;
	if (nextBtn) nextBtn.disabled = isNextDisabled;

	const mobilePrev = document.getElementById('detailMobileNavPrev');
	const mobileNext = document.getElementById('detailMobileNavNext');
	if (mobilePrev) mobilePrev.disabled = isPrevDisabled;
	if (mobileNext) mobileNext.disabled = isNextDisabled;
}

function applyDetailThemeColor(item) {
	const typeColorVar = `var(--col-${(item.type || 'book').toLowerCase()})`;
	const modalContent = document.getElementById('detailModalContent');
	const prevBtn = document.getElementById('detailNavPrev');
	const nextBtn = document.getElementById('detailNavNext');

	if (modalContent) {
		modalContent.style.setProperty('--theme-col', typeColorVar);
		modalContent.style.borderColor = typeColorVar;
		modalContent.classList.add('border-[color:var(--theme-col)]');
	}
	prevBtn?.style.setProperty('--theme-col', typeColorVar);
	nextBtn?.style.setProperty('--theme-col', typeColorVar);
}

window.openDetail = (id) => {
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
};

window.navigateDetail = (direction) => {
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
};

window.scrollDetailContent = (direction, largeStep = false, instant = false) => {
	const detailContent = document.getElementById('detailContent');
	if (!detailContent) return;

	const scrollablePanel = detailContent.querySelector('.overflow-y-auto') || detailContent;
	const scrollAmount = largeStep ? 200 : (instant ? 25 : 50);
	scrollablePanel.scrollBy({
		top: direction * scrollAmount,
		behavior: instant ? 'auto' : 'smooth'
	});
};

window.closeDetail = () => {
	const modal = document.getElementById('detailModal');
	if (!modal) return;
	modal.classList.add('opacity-0');
	currentDetailItemId = null;
	setTimeout(() => modal.classList.add('hidden'), 300);
};

window.editFromDetail = (id) => {
	window.closeDetail();
	window.openModal(id);
};

window.deleteFromDetail = async (id) => {
	const item = state.items.find((i) => i.id === id);
	const title = item?.title || 'Entry';
	const coverUrl = item?.coverUrl;

	const deleted = await deleteItem(id);
	if (deleted) {
		window.closeDetail();
		await loadItems();
		window.refreshLibraryUI();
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
};

// =============================================================================
// INITIALIZATION & UNIFIED KEYBOARD SHORTCUTS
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

const CLOSABLE_OVERLAY_IDS = [
	'confirmationModal', 'createDbModal', 'remoteDbModal', 'optimizationModal',
	'externalSearchModal', 'addEventModal', 'monthYearPicker', 'calendarDayDetail',
	'calendarModal', 'backupModal', 'updateGuideModal', 'detailModal', 'modal',
	'settingsModal', 'statsModal', 'exportModal', 'infoModal',
	'sortMenuContainer', 'mobileMoreSheet', 'mobileSearchDrawer'
];

function isElementVisible(id) {
	const el = document.getElementById(id);
	return Boolean(el && !el.classList.contains('hidden'));
}

function hasOpenOverlay() {
	return CLOSABLE_OVERLAY_IDS.some(isElementVisible);
}

/**
 * Closes only the topmost visible modal or overlay.
 * @returns {boolean} True if a modal/overlay handled the close action
 */
function closeTopmostModal(activeEl) {
	const isVisible = isElementVisible;

	if (isVisible('confirmationModal')) {
		closeConfirmationModal();
		return true;
	}
	if (isVisible('createDbModal')) {
		window.closeCreateDbModal?.();
		return true;
	}
	if (isVisible('remoteDbModal')) {
		window.closeRemoteDbModal?.();
		return true;
	}
	if (isVisible('optimizationModal')) {
		const optCloseBtn = document.getElementById('optCloseBtn');
		if (!optCloseBtn?.disabled) {
			window.closeOptimizationModal?.();
		}
		return true;
	}
	if (isVisible('externalSearchModal')) {
		closeExternalSearchModal();
		return true;
	}
	if (isVisible('addEventModal')) {
		window.closeAddEventModal?.();
		return true;
	}
	if (isVisible('monthYearPicker')) {
		window.closeMonthYearPicker?.();
		return true;
	}
	if (isVisible('calendarDayDetail')) {
		window.closeDayDetail?.();
		return true;
	}
	if (isVisible('calendarModal')) {
		window.closeCalendarModal?.();
		return true;
	}
	if (isVisible('backupModal')) {
		window.closeBackupModal?.();
		return true;
	}
	if (isVisible('updateGuideModal')) {
		window.closeUpdateGuide?.();
		return true;
	}
	if (isVisible('detailModal')) {
		window.closeDetail();
		return true;
	}
	if (isVisible('modal')) {
		const wizardModal = document.getElementById('modal');
		const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');
		if (isInput && wizardModal?.contains(activeEl)) {
			activeEl.blur();
		} else {
			closeModal();
		}
		return true;
	}
	if (isVisible('settingsModal')) {
		closeSettingsModal();
		return true;
	}
	if (isVisible('statsModal')) {
		window.closeStatsModal?.();
		return true;
	}
	if (isVisible('exportModal')) {
		closeExportModal();
		return true;
	}
	if (isVisible('infoModal')) {
		window.closeInfoModal?.();
		return true;
	}
	if (isVisible('sortMenuContainer')) {
		closeSortMenu();
		return true;
	}
	if (isVisible('mobileMoreSheet')) {
		window.closeMobileMoreSheet?.();
		return true;
	}
	if (isVisible('mobileSearchDrawer')) {
		window.toggleMobileSearchDrawer?.(false);
		return true;
	}
	return false;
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
			window.toggleMobileSearchDrawer(false);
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

	document.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') {
			if (closeTopmostModal(document.activeElement)) {
				e.preventDefault();
			}
			return;
		}

		const blockingModals = [
			'modal', 'detailModal', 'infoModal', 'statsModal',
			'exportModal', 'settingsModal', 'calendarModal', 'externalSearchModal',
			'backupModal', 'createDbModal', 'optimizationModal', 'updateGuideModal'
		];
		const isAnyModalOpen = blockingModals.some((id) => {
			const el = document.getElementById(id);
			return el && !el.classList.contains('hidden');
		});

		const detailModal = document.getElementById('detailModal');
		const isDetailModalOpen = detailModal && !detailModal.classList.contains('hidden');
		const targetTag = e.target.tagName;
		const isEditable = targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT' || e.target.isContentEditable;
		if (isDetailModalOpen && !isEditable) {
			const isCtrl = e.ctrlKey || e.metaKey;
			const key = e.key.toLowerCase();

			if (e.key === 'ArrowLeft' || key === 'a') {
				e.preventDefault();
				window.navigateDetail(-1);
				return;
			}
			if (e.key === 'ArrowRight' || key === 'd') {
				e.preventDefault();
				window.navigateDetail(1);
				return;
			}
			if (key === 'w' || e.key === 'ArrowUp') {
				e.preventDefault();
				window.scrollDetailContent(-1, isCtrl, e.repeat);
				return;
			}
			if (key === 's' || e.key === 'ArrowDown') {
				e.preventDefault();
				window.scrollDetailContent(1, isCtrl, e.repeat);
				return;
			}
		}

		if (isEditable) return;

		if (isAnyModalOpen) {
			const extSearch = document.getElementById('externalSearchModal');
			if (!extSearch || extSearch.classList.contains('hidden')) {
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
			if (key === 'n') window.openModal();
			if (key === 't' && !state.appSettings?.disabledFeatures?.includes('stats')) window.openStatsModal?.();
			if (key === 'c' && !state.appSettings?.disabledFeatures?.includes('calendar')) window.openCalendarModal?.();
			if (key === 'o') window.toggleSortMenu();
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
		if (key === 'w' || e.key === 'ArrowUp') {
			e.preventDefault();
			window.scrollBy({ top: -scrollAmount, behavior: scrollBehavior });
		}
		if (key === 's' || e.key === 'ArrowDown') {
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

export function toggleAdvancedFilters() {
	const newState = !state.advancedFiltersEnabled;
	setState('advancedFiltersEnabled', newState);

	const dot = document.querySelector('#sidebarToggleDot .dot');
	const dotBg = document.getElementById('sidebarToggleDot');
	dot?.classList.toggle('translate-x-4', newState);
	dotBg?.classList.toggle('bg-indigo-500', newState);

	renderFilters();
	window.setViewMode(state.viewMode);
}

window.syncSidebarFilter = (key, value) => {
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
};

window.syncSidebarTitleSearch = (value) => {
	const searchInput = document.getElementById('searchInput');
	if (!searchInput) return;

	const filterRegex = /(series|collection|universe|author|tags?|type|status)=("([^"]*)"|([^"\s]+))/gi;
	const filters = (searchInput.value || '').match(filterRegex) || [];
	searchInput.value = `${value.trim()} ${filters.join(' ')}`.trim();
	renderGrid();
};
