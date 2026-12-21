/**
 * @fileoverview Settings modal logic for UpNext.
 * Coordinates feature toggles, external API config, image settings,
 * system preferences, and delegates tags & batch optimization to submodules.
 * @module settings_logic
 */

import { state, saveAppSettings, cancelPendingSave } from './state.js';
import { safeCreateIcons } from './dom_utils.js';
import { renderGrid, renderFilters } from './render_utils.js';
import { showToast } from './toast.js';
import {
	MEDIA_TYPES, OPTIONAL_MEDIA_TYPES, STATUS_TYPES, STATUS_ICON_MAP, ICON_MAP, FEATURE_GROUPS, isMediaTypeEnabled
} from './constants.js';
import { checkSystemUpdate } from './api_service.js';
import {
	renderTagSettingsPanel,
	saveTagColor,
	saveTagDesc,
	addNewTagHandler,
	renameTagHandler,
	deleteTagHandler
} from './settings/tag_settings.js';
import {
	openOptimizationModal,
	closeOptimizationModal,
	confirmOptimization,
	runOptimization
} from './settings/image_optimizer.js';

export {
	saveTagColor,
	saveTagDesc,
	addNewTagHandler,
	renameTagHandler,
	deleteTagHandler,
	openOptimizationModal,
	closeOptimizationModal,
	confirmOptimization,
	runOptimization
};

let pendingAppSettings = null;

const collapsedGroups = new Set([
	'core_assets',
	'categorization',
	'tracking',
	'reviews',
	'series_info',
	'metadata',
	'personal',
	'calendar',
	'stats'
]);

/**
 * Persists a dismissed update version string.
 * @param {string|null} version
 */
export function dismissUpdateWarning(version) {
	if (!state.appSettings) state.appSettings = {};
	state.appSettings.dismissedUpdate = version;
	saveAppSettings({ dismissedUpdate: version });
}

/**
 * Initializes and opens the settings modal.
 */
export function openSettingsModal() {
	const modal = document.getElementById('settingsModal');
	if (!modal) return;

	modal.classList.remove('hidden');
	void modal.offsetWidth;
	modal.classList.remove('opacity-0');
	document.getElementById('settingsModalContent')?.classList.remove('scale-95');

	pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	renderSettings();
	loadExternalConfig();
	switchSettingsTab('features');
}

/**
 * Closes the settings modal.
 */
export function closeSettingsModal() {
	const modal = document.getElementById('settingsModal');
	if (!modal) return;

	modal.classList.add('opacity-0');
	document.getElementById('settingsModalContent')?.classList.add('scale-95');
	setTimeout(() => modal.classList.add('hidden'), 200);
	pendingAppSettings = null;
}

/**
 * Saves pending settings and API keys, updating the UI only when persistence completes.
 */
export async function saveSettingsAndClose() {
	const btn = document.querySelector('button[onclick="window.saveSettingsAndClose()"]');
	if (btn) {
		btn.disabled = true;
		btn.innerHTML = '<i class="animate-spin w-4 h-4 inline-block mr-1" data-lucide="loader-2"></i> Saving...';
		safeCreateIcons(btn);
	}

	cancelPendingSave();

	let hasError = false;

	const keysToUpdate = {};
	const API_KEY_FIELDS = [
		['tmdb', 'setting-tmdbApiKey'],
		['googlebooks', 'setting-googlebooksApiKey'],
		['comicvine', 'setting-comicvineApiKey'],
		['rawg', 'setting-rawgApiKey'],
		['bgg', 'setting-bggApiKey']
	];
	API_KEY_FIELDS.forEach(([keyName, inputId]) => {
		const val = document.getElementById(inputId)?.value?.trim();
		if (val) keysToUpdate[keyName] = val;
	});

	if (Object.keys(keysToUpdate).length > 0) {
		try {
			const res = await fetch('/api/external/update-key', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(keysToUpdate)
			});
			if (!res.ok) {
				hasError = true;
				showToast('Failed to save API keys', 'error');
			} else {
				API_KEY_FIELDS.forEach(([keyName, inputId]) => {
					if (keysToUpdate[keyName]) {
						const el = document.getElementById(inputId);
						if (el) {
							el.value = '';
							el.placeholder = '••••••••••••••••';
						}
						document.getElementById(`clear-${keyName}ApiKey`)?.classList.remove('hidden');
					}
				});
			}
		} catch (err) {
			hasError = true;
			console.error('Key save failed', err);
			showToast('Failed to save API keys', 'error');
		}
	}

	const configUpdate = {};
	if (pendingAppSettings) {
		configUpdate.appSettings = pendingAppSettings;
	}

	const prioritiesObj = {};
	[
		['Anime', 'priority-anime'],
		['Manga', 'priority-manga'],
		['Book', 'priority-book'],
		['Series', 'priority-series'],
		['Movie', 'priority-movie'],
		['Game', 'priority-game'],
		['Visual Novel', 'priority-visual-novel'],
		['Board Game', 'priority-board-game'],
		['Podcast', 'priority-podcast']
	].forEach(([type, selectId]) => {
		const select = document.getElementById(selectId);
		if (select) prioritiesObj[type] = select.value;
	});
	if (Object.keys(prioritiesObj).length > 0) {
		configUpdate.searchPriorities = prioritiesObj;
	}

	if (Object.keys(configUpdate).length > 0) {
		try {
			const res = await fetch('/api/config', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(configUpdate)
			});
			if (!res.ok) {
				hasError = true;
				showToast('Failed to save settings', 'error');
			} else if (pendingAppSettings) {
				state.appSettings = { ...state.appSettings, ...pendingAppSettings };
				try {
					localStorage.setItem('upnext_appSettings', JSON.stringify(state.appSettings));
				} catch {
					// Ignore storage quota errors
				}
			}
		} catch (err) {
			hasError = true;
			console.error('Config save failed', err);
			showToast('Failed to save settings', 'error');
		}
	}

	applySettingsToGlobalUI();

	if (btn) {
		btn.disabled = false;
		btn.innerHTML = 'Save Changes';
	}

	if (!hasError) {
		closeSettingsModal();
		showToast('Settings saved successfully', 'success');
	}
}

/**
 * Applies the current app settings to the global UI.
 */
export function applySettingsToGlobalUI() {
	const isDark = state.theme === 'dark';
	document.documentElement.classList.toggle('dark', isDark);

	if (state.appSettings.disabledTypes?.length > 0) {
		state.filterTypes = state.filterTypes.filter((t) => !state.appSettings.disabledTypes.includes(t));
		if (state.filterTypes.length === 0) state.filterTypes = ['All'];
	}
	if (state.appSettings.disabledStatuses?.length > 0) {
		state.filterStatuses = state.filterStatuses.filter((s) => !state.appSettings.disabledStatuses.includes(s));
		if (state.filterStatuses.length === 0) state.filterStatuses = ['All'];
	}

	renderFilters();
	renderGrid();

	const calDisabled = state.appSettings.disabledFeatures.includes('calendar');
	document.getElementById('calendarBtn')?.classList.toggle('hidden', calDisabled);
	document.getElementById('mobileBottomCalendarBtn')?.classList.toggle('hidden', calDisabled);

	const statsDisabled = state.appSettings.disabledFeatures.includes('stats');
	document.getElementById('statsBtn')?.classList.toggle('hidden', statsDisabled);
	document.getElementById('mobileBottomStatsBtn')?.classList.toggle('hidden', statsDisabled);
}

export function switchSettingsTab(tabId) {
	document.querySelectorAll('.settings-tab-btn').forEach((btn) => {
		btn.classList.remove('active', 'bg-white', 'dark:bg-zinc-900', 'shadow-sm', 'border-zinc-200', 'dark:border-zinc-800', 'text-indigo-500');
		btn.classList.add('text-zinc-500', 'dark:text-zinc-400', 'border-transparent');
		if (btn.id === `tab-${tabId}`) {
			btn.classList.add('active', 'bg-white', 'dark:bg-zinc-900', 'shadow-sm', 'border-zinc-200', 'dark:border-zinc-800', 'text-indigo-500');
			btn.classList.remove('text-zinc-500', 'dark:text-zinc-400', 'border-transparent');
		}
	});

	document.querySelectorAll('.settings-panel').forEach((panel) => panel.classList.add('hidden'));
	document.getElementById(`settings-${tabId}`)?.classList.remove('hidden');
}

// =============================================================================
// INTERACTION HANDLERS
// =============================================================================

export function toggleFeature(checkbox) {
	try {
		const feature = checkbox.dataset.feature;
		const isEnabled = checkbox.checked;
		if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));

		const disabledFeatures = new Set(pendingAppSettings.disabledFeatures);
		if (isEnabled) disabledFeatures.delete(feature);
		else disabledFeatures.add(feature);

		pendingAppSettings.disabledFeatures = Array.from(disabledFeatures);
		updateFeatureVisuals(feature, isEnabled);
	} catch (e) {
		console.error('Toggle Error:', e);
		showToast(`Error toggling feature: ${e.message}`, 'error');
	}
}

function updateFeatureVisuals(featureId, isEnabled) {
	const container = document.getElementById(`settings-group-${featureId}`);
	if (!container) return;

	const card = container.querySelector('.master-card');
	const subOptions = document.getElementById(`settings-sub-${featureId}`);
	const group = FEATURE_GROUPS.find((g) => g.id === featureId);
	const ringClass = `ring-${group?.color || 'zinc'}-500/20`;

	if (card) {
		card.classList.toggle('ring-1', isEnabled);
		card.classList.toggle(ringClass, isEnabled);
		card.classList.toggle('opacity-75', !isEnabled);
	}

	if (subOptions) {
		subOptions.classList.toggle('opacity-50', !isEnabled);
		subOptions.classList.toggle('grayscale', !isEnabled);
		subOptions.classList.toggle('pointer-events-none', !isEnabled);
		subOptions.querySelectorAll('input').forEach((input) => { input.disabled = !isEnabled; });
	}
}

export function toggleHiddenField(fieldId, isVisible) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));

	if (!isVisible) {
		if (
			(fieldId === 'calendar_upcoming' && pendingAppSettings.hiddenFields.includes('calendar_month'))
			|| (fieldId === 'calendar_month' && pendingAppSettings.hiddenFields.includes('calendar_upcoming'))
		) {
			showToast('At least one calendar view must be enabled.', 'warning');
			const checkbox = document.querySelector(`input[onchange*="${fieldId}"]`);
			if (checkbox) checkbox.checked = true;
			return;
		}
	}

	const hiddenFields = new Set(pendingAppSettings.hiddenFields);
	if (isVisible) hiddenFields.delete(fieldId);
	else hiddenFields.add(fieldId);
	pendingAppSettings.hiddenFields = Array.from(hiddenFields);
}

export function toggleGroupCollapse(groupId) {
	if (collapsedGroups.has(groupId)) collapsedGroups.delete(groupId);
	else collapsedGroups.add(groupId);

	const subContainer = document.getElementById(`settings-sub-${groupId}`);
	const chevron = document.getElementById(`chevron-${groupId}`);
	if (subContainer) {
		const hiddenNow = subContainer.classList.toggle('hidden');
		chevron?.classList.toggle('rotate-180', !hiddenNow);
	}
}

export function toggleMediaType(type, checked) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	if (OPTIONAL_MEDIA_TYPES.includes(type)) {
		const enabledOptional = new Set(pendingAppSettings.enabledOptionalTypes || []);
		if (checked) enabledOptional.add(type);
		else enabledOptional.delete(type);
		pendingAppSettings.enabledOptionalTypes = Array.from(enabledOptional);
		return;
	}
	const disabled = new Set(pendingAppSettings.disabledTypes || []);
	if (checked) disabled.delete(type);
	else disabled.add(type);
	pendingAppSettings.disabledTypes = Array.from(disabled);
}

export function toggleStatus(status, checked) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	const disabled = new Set(pendingAppSettings.disabledStatuses);
	if (checked) disabled.delete(status);
	else disabled.add(status);
	pendingAppSettings.disabledStatuses = Array.from(disabled);
}

// =============================================================================
// RENDERING
// =============================================================================

export function renderSettings() {
	const currentSettings = pendingAppSettings || state.appSettings;
	const container = document.getElementById('settings-features-container');

	if (container) {
		const colorMap = {
			indigo: { text: 'text-indigo-500', bg: 'bg-indigo-50 dark:bg-indigo-500/10', ring: 'ring-indigo-500/20' },
			emerald: { text: 'text-emerald-500', bg: 'bg-emerald-50 dark:bg-emerald-500/10', ring: 'ring-emerald-500/20' },
			amber: { text: 'text-amber-500', bg: 'bg-amber-50 dark:bg-amber-500/10', ring: 'ring-amber-500/20' },
			zinc: { text: 'text-zinc-500', bg: 'bg-zinc-100 dark:bg-zinc-800', ring: 'ring-zinc-500/20' },
			blue: { text: 'text-blue-500', bg: 'bg-blue-50 dark:bg-blue-500/10', ring: 'ring-blue-500/20' },
			fuchsia: { text: 'text-fuchsia-500', bg: 'bg-fuchsia-50 dark:bg-fuchsia-500/10', ring: 'ring-fuchsia-500/20' },
			violet: { text: 'text-violet-500', bg: 'bg-violet-50 dark:bg-violet-500/10', ring: 'ring-violet-500/20' },
			cyan: { text: 'text-cyan-500', bg: 'bg-cyan-50 dark:bg-cyan-500/10', ring: 'ring-cyan-500/20' },
			teal: { text: 'text-teal-500', bg: 'bg-teal-50 dark:bg-teal-500/10', ring: 'ring-teal-500/20' }
		};

		container.innerHTML = FEATURE_GROUPS.map((group) => {
			const isGroupDisabled = currentSettings.disabledFeatures.includes(group.id);
			const isCollapsed = collapsedGroups.has(group.id);
			const theme = colorMap[group.color] || colorMap.zinc;

			const fieldsHtml = group.fields.map((field) => {
				const isFieldHidden = currentSettings.hiddenFields.includes(field.id);
				if (field.locked === true) {
					const affectsBadges = (field.affects || []).map(
						(a) => `<span class="px-1.5 py-0.5 bg-zinc-100 dark:bg-zinc-800 text-zinc-400 text-[9px] font-bold rounded uppercase">${a}</span>`
					).join('');

					return `
						<div class="flex items-center justify-between p-3 ml-4 rounded-xl border border-zinc-100 dark:border-zinc-800/50 bg-zinc-50 dark:bg-zinc-900/30 transition-all opacity-75">
							<div class="flex flex-col flex-1 mr-4 gap-1">
								<span class="text-xs font-bold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
									<i data-lucide="lock" class="w-3 h-3 text-zinc-400"></i>
									${field.label}
								</span>
								<span class="text-xs text-zinc-400 font-medium">${field.desc}</span>
								${affectsBadges ? `<div class="flex flex-wrap gap-1 mt-0.5">${affectsBadges}</div>` : ''}
							</div>
							<div class="text-[10px] font-bold text-zinc-400 uppercase tracking-wide">Required</div>
						</div>`;
				}

				const affectsBadges = (field.affects || []).map(
					(a) => `<span class="px-1.5 py-0.5 bg-${group.color}-50 dark:bg-${group.color}-500/10 text-${group.color}-600 dark:text-${group.color}-400 text-[9px] font-bold rounded uppercase">${a}</span>`
				).join('');

				return `
					<div class="flex items-center justify-between p-3 ml-4 rounded-xl border border-zinc-100 dark:border-zinc-800/50 bg-white dark:bg-zinc-900/50 transition-all hover:border-zinc-300 dark:hover:border-zinc-700">
						<div class="flex flex-col flex-1 mr-4 gap-1">
							<span class="text-xs font-bold text-zinc-700 dark:text-zinc-300">${field.label}</span>
							<span class="text-xs text-zinc-400 font-medium">${field.desc}</span>
							${affectsBadges ? `<div class="flex flex-wrap gap-1 mt-0.5">${affectsBadges}</div>` : ''}
						</div>
						<label class="relative inline-flex items-center cursor-pointer">
							<input type="checkbox" class="sr-only peer"
								onchange="window.toggleHiddenField('${field.id}', this.checked)"
								${!isFieldHidden ? 'checked' : ''}
								${isGroupDisabled ? 'disabled' : ''}>
							<div class="w-9 h-5 bg-zinc-200 rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-gray-600 peer-checked:bg-${group.color}-600 peer-disabled:bg-zinc-300 dark:peer-disabled:bg-zinc-600 peer-disabled:opacity-70"></div>
						</label>
					</div>`;
			}).join('');

			return `
				<div id="settings-group-${group.id}" class="space-y-3 transition-all duration-300">
					<div class="master-card flex items-center justify-between p-4 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl transition-all ${!isGroupDisabled ? `ring-1 ${theme.ring}` : 'opacity-75'}">
						<div class="flex-1 flex items-center gap-3 cursor-pointer select-none" onclick="window.toggleGroupCollapse('${group.id}')">
							<i data-lucide="chevron-down" id="chevron-${group.id}" class="w-4 h-4 text-zinc-400 transition-transform duration-300 ${!isCollapsed ? 'rotate-180' : ''}"></i>
							<div class="p-2 rounded-lg ${theme.bg} ${theme.text} transition-colors">
								<i data-lucide="${group.icon}" class="w-5 h-5"></i>
							</div>
							<div>
								<div class="font-bold text-zinc-900 dark:text-white text-sm">${group.label}</div>
								<div class="text-[10px] text-zinc-500 dark:text-zinc-400">${group.desc}</div>
							</div>
						</div>
						<label class="relative inline-flex items-center cursor-pointer ml-4">
							<input type="checkbox" class="sr-only peer"
								data-feature="${group.id}"
								onchange="window.toggleFeature(this)"
								${!isGroupDisabled ? 'checked' : ''}>
							<div class="w-11 h-6 bg-zinc-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-${group.color}-300 dark:peer-focus:ring-${group.color}-800 rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-${group.color}-600"></div>
						</label>
					</div>
					${fieldsHtml ? `
					<div id="settings-sub-${group.id}" class="space-y-2 border-l-2 border-zinc-100 dark:border-zinc-800 ml-6 pl-2 transition-all duration-300 ease-in-out ${isCollapsed ? 'hidden' : ''} ${isGroupDisabled ? 'opacity-50 grayscale pointer-events-none' : ''}">
						${fieldsHtml}
					</div>` : ''}
				</div>`;
		}).join('');
	}

	const typeContainer = document.getElementById('typeVisibilityContainer');
	if (typeContainer) {
		typeContainer.innerHTML = MEDIA_TYPES.map((type) => {
			const isEnabled = isMediaTypeEnabled(type, currentSettings);
			return `
				<label class="flex items-center justify-between p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 cursor-pointer hover:border-zinc-300 dark:hover:border-zinc-700 transition-all group">
					<div class="flex items-center gap-2 min-w-0">
						<i data-lucide="${ICON_MAP[type] || 'circle'}" class="w-4 h-4 shrink-0 text-zinc-400 group-hover:text-indigo-500 transition-colors"></i>
						<span class="text-sm font-bold text-zinc-700 dark:text-zinc-300 truncate">${type}</span>
					</div>
					<input type="checkbox" onchange="window.toggleMediaType('${type}', this.checked)"
						class="w-4 h-4 shrink-0 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
						${isEnabled ? 'checked' : ''}>
				</label>`;
		}).join('');
	}

	const statusContainer = document.getElementById('statusVisibilityContainer');
	if (statusContainer) {
		statusContainer.innerHTML = STATUS_TYPES.map((status) => {
			const isDisabled = currentSettings.disabledStatuses.includes(status);
			return `
				<label class="flex items-center justify-between p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 cursor-pointer hover:border-zinc-300 dark:hover:border-zinc-700 transition-all">
					<div class="flex items-center gap-2">
						<i data-lucide="${STATUS_ICON_MAP[status]}" class="w-4 h-4 text-zinc-400"></i>
						<span class="text-sm font-bold text-zinc-700 dark:text-zinc-300">${status}</span>
					</div>
					<input type="checkbox" onchange="window.toggleStatus('${status}', this.checked)"
						class="w-4 h-4 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
						${!isDisabled ? 'checked' : ''}>
				</label>`;
		}).join('');
	}

	const autoLaunchToggle = document.getElementById('setting-autoLaunchDb');
	if (autoLaunchToggle) autoLaunchToggle.checked = Boolean(currentSettings.autoLaunchDb);

	const openWindowToggle = document.getElementById('setting-openWindowOnStart');
	if (openWindowToggle) {
		openWindowToggle.checked = currentSettings.openWindowOnStart !== undefined ? currentSettings.openWindowOnStart : true;
	}

	const trayActionSelect = document.getElementById('setting-trayClickAction');
	if (trayActionSelect) trayActionSelect.value = currentSettings.trayClickAction || 'native';

	const closeBehaviorSelect = document.getElementById('setting-closeBehavior');
	if (closeBehaviorSelect) closeBehaviorSelect.value = currentSettings.closeBehavior || 'minimize';

	const dormantModeToggle = document.getElementById('setting-dormantMode');
	if (dormantModeToggle) {
		dormantModeToggle.checked = currentSettings.dormantMode !== undefined ? currentSettings.dormantMode : true;
	}

	renderTagSettingsPanel();

	const imgFormat = document.getElementById('setting-imageFormat');
	if (imgFormat) imgFormat.value = currentSettings.imageSettings?.format || 'image/webp';

	const imgQuality = document.getElementById('setting-imageQuality');
	const qualityVal = document.getElementById('qualityVal');
	if (imgQuality) {
		const q = currentSettings.imageSettings?.quality || 0.85;
		imgQuality.value = q;
		if (qualityVal) qualityVal.innerText = `${Math.round(q * 100)}%`;
	}

	updateImageWidthButtons(currentSettings.imageSettings?.width || 800);
	syncImageSettingsUI();

	const pagModeSelect = document.getElementById('setting-paginationMode');
	if (pagModeSelect) pagModeSelect.value = currentSettings.paginationMode || 'combined';

	const defaults = { grid: 198, grid_details: 198, list: 198, list_details: 50 };
	['grid', 'grid_details', 'list', 'list_details'].forEach((k) => {
		const input = document.getElementById(`setting-ipp-${k}`);
		if (input) input.value = currentSettings.itemsPerPage?.[k] || defaults[k] || 60;
	});

	safeCreateIcons(document.getElementById('settingsModalContent'));
}

export function toggleAutoLaunchSetting(checked) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	pendingAppSettings.autoLaunchDb = checked;
}

export function toggleOpenWindowOnStart(checked) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	pendingAppSettings.openWindowOnStart = checked;
}

export function setTrayClickAction(value) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	pendingAppSettings.trayClickAction = value;
}

export function setCloseBehavior(value) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	pendingAppSettings.closeBehavior = value;
}

export function toggleDormantMode(checked) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	pendingAppSettings.dormantMode = checked;
}

export function setPaginationMode(value) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	pendingAppSettings.paginationMode = value;
}

export function setItemsPerPage(key, value) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	if (!pendingAppSettings.itemsPerPage) pendingAppSettings.itemsPerPage = {};
	pendingAppSettings.itemsPerPage[key] = parseInt(value, 10) || 60;
}

export async function saveApiKeys() {
	const tmdbKey = document.getElementById('setting-tmdbApiKey')?.value?.trim();
	const googleBooksKey = document.getElementById('setting-googlebooksApiKey')?.value?.trim();
	const comicVineKey = document.getElementById('setting-comicvineApiKey')?.value?.trim();

	const keysToUpdate = {};
	if (tmdbKey) keysToUpdate.tmdb = tmdbKey;
	if (googleBooksKey) keysToUpdate.googlebooks = googleBooksKey;
	if (comicVineKey) keysToUpdate.comicvine = comicVineKey;

	if (Object.keys(keysToUpdate).length === 0) {
		showToast('No API keys entered', 'warning');
		return;
	}

	try {
		const response = await fetch('/api/external/update-key', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(keysToUpdate)
		});

		if (response.ok) {
			showToast('API keys saved successfully', 'success');
			if (tmdbKey) {
				const el = document.getElementById('setting-tmdbApiKey');
				if (el) { el.value = ''; el.placeholder = '••••••••••••••••'; }
			}
			if (googleBooksKey) {
				const el = document.getElementById('setting-googlebooksApiKey');
				if (el) { el.value = ''; el.placeholder = '••••••••••••••••'; }
			}
			if (comicVineKey) {
				const el = document.getElementById('setting-comicvineApiKey');
				if (el) { el.value = ''; el.placeholder = '••••••••••••••••'; }
			}
		} else {
			showToast('Failed to save API keys', 'error');
		}
	} catch (error) {
		console.error('Failed to save API keys:', error);
		showToast('Failed to save API keys', 'error');
	}
}

export async function saveTmdbApiKey() {
	return saveApiKeys();
}

window.checkForUpdates = async function () {
	const btn = document.getElementById('btnCheckUpdates');
	const statusText = document.getElementById('updateStatusText');
	const resultContainer = document.getElementById('updateResultContainer');
	const currentVerDisplay = document.getElementById('currentVersionDisplay');

	if (btn) {
		btn.disabled = true;
		btn.innerHTML = '<i class="animate-spin w-3.5 h-3.5" data-lucide="loader-2"></i> Checking...';
		safeCreateIcons(btn);
	}
	resultContainer?.classList.add('hidden');

	try {
		const data = await checkSystemUpdate();
		if (data.current_version && currentVerDisplay) {
			currentVerDisplay.textContent = `v${data.current_version}`;
		}

		if (data.error) {
			if (statusText) statusText.textContent = 'Error checking for updates.';
			showToast('Could not check for updates', 'error');
		} else if (data.update_available) {
			if (statusText) statusText.textContent = 'New update available!';
			if (resultContainer) {
				resultContainer.classList.remove('hidden');
				const latestEl = document.getElementById('latestVersionDisplay');
				if (latestEl) latestEl.textContent = data.latest_version;
				window.latestUpdateData = {
					version: data.latest_version,
					currentVersion: data.current_version,
					url: data.download_url,
					releaseNotes: data.release_notes
				};
			}
		} else {
			if (statusText) statusText.textContent = 'You are most likely using the latest version.';
			showToast('You are using the latest version', 'success');
		}
	} catch (e) {
		console.error('Update check failed', e);
		if (statusText) statusText.textContent = 'Connection failed.';
	} finally {
		if (btn) {
			btn.disabled = false;
			btn.innerHTML = '<i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i> Check Now';
			safeCreateIcons(btn);
		}
	}
};

export async function clearApiKey(keyName) {
	try {
		const res = await fetch('/api/external/update-key', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ [keyName]: '' })
		});
		if (!res.ok) {
			showToast('Failed to clear API key', 'error');
			return;
		}
		const placeholders = {
			tmdb: 'Enter your TMDB API key...',
			googlebooks: 'Enter your Google Books API key...',
			comicvine: 'Enter your Comic Vine API key...',
			rawg: 'Enter your RAWG API key...',
			bgg: 'Enter your BGG Bearer token...'
		};
		const input = document.getElementById(`setting-${keyName}ApiKey`);
		if (input) {
			input.value = '';
			input.placeholder = placeholders[keyName] || 'Enter API key...';
		}
		document.getElementById(`clear-${keyName}ApiKey`)?.classList.add('hidden');
		showToast('API key cleared', 'success');
	} catch (err) {
		console.error('Failed to clear API key:', err);
		showToast('Failed to clear API key', 'error');
	}
}
window.clearApiKey = clearApiKey;

export async function loadExternalConfig() {
	try {
		const response = await fetch('/api/config');
		if (!response.ok) return;
		const config = await response.json();

		const keys = config.apiKeys || {};
		[
			['tmdb', 'Enter your TMDB API key...'],
			['googlebooks', 'Enter your Google Books API key...'],
			['comicvine', 'Enter your Comic Vine API key...'],
			['rawg', 'Enter your RAWG API key...'],
			['bgg', 'Enter your BGG Bearer token...']
		].forEach(([keyName, fallbackPlaceholder]) => {
			const input = document.getElementById(`setting-${keyName}ApiKey`);
			if (input) {
				input.value = '';
				input.placeholder = keys[keyName] ? '••••••••••••••••' : fallbackPlaceholder;
			}
			document.getElementById(`clear-${keyName}ApiKey`)?.classList.toggle('hidden', !keys[keyName]);
		});

		const priorities = config.searchPriorities || {};
		[
			['Anime', 'priority-anime'],
			['Manga', 'priority-manga'],
			['Book', 'priority-book'],
			['Series', 'priority-series'],
			['Movie', 'priority-movie'],
			['Game', 'priority-game'],
			['Visual Novel', 'priority-visual-novel'],
			['Board Game', 'priority-board-game'],
			['Podcast', 'priority-podcast']
		].forEach(([type, selectId]) => {
			if (priorities[type]) {
				const select = document.getElementById(selectId);
				if (select) select.value = priorities[type];
			}
		});
	} catch (error) {
		console.error('Failed to load external config:', error);
	}
}

window.savePrioritySearch = async function (type, source) {
	try {
		const response = await fetch('/api/external/priority', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ type, source })
		});
		if (response.ok) showToast(`${type} priority updated`, 'success');
		else showToast('Failed to update priority', 'error');
	} catch (e) {
		console.error(e);
		showToast('Connection failed', 'error');
	}
};

export function setImageSetting(key, value) {
	if (!pendingAppSettings) pendingAppSettings = JSON.parse(JSON.stringify(state.appSettings));
	if (!pendingAppSettings.imageSettings) {
		pendingAppSettings.imageSettings = { format: 'image/webp', quality: 0.85, width: 800 };
	}
	pendingAppSettings.imageSettings[key] = value;

	if (key === 'width') updateImageWidthButtons(value);
	syncImageSettingsUI();
}

function syncImageSettingsUI() {
	const currentSettings = pendingAppSettings || state.appSettings;
	const format = currentSettings.imageSettings?.format || 'image/webp';
	document.getElementById('qualitySliderContainer')?.classList.toggle('hidden', format === 'image/png');
	renderImageGuide();
}

function renderImageGuide() {
	const body = document.getElementById('imageGuideBody');
	if (!body) return;

	const currentSettings = pendingAppSettings || state.appSettings;
	const rawWidth = currentSettings.imageSettings?.width || 800;
	const activeMime = currentSettings.imageSettings?.format || 'image/webp';
	const activeQuality = currentSettings.imageSettings?.quality || 0.85;

	const widths = [400, 600, 800, 1000, 1200];
	const currentIndex = widths.indexOf(rawWidth);
	const resolvedIndex = currentIndex === -1 ? 2 : currentIndex;
	const activeWidth = widths[resolvedIndex];

	const showWidths = [];
	if (resolvedIndex > 0) showWidths.push(widths[resolvedIndex - 1]);
	showWidths.push(activeWidth);
	if (resolvedIndex < widths.length - 1) showWidths.push(widths[resolvedIndex + 1]);

	const stats = {
		'image/jpeg': { label: 'JPEG', baseQuality: 0.9, perf: 'Ultra Fast', perfLevel: 1, color: 'indigo', sizes: { 400: 50, 600: 115, 800: 260, 1000: 420, 1200: 650 } },
		'image/webp': { label: 'WebP', baseQuality: 0.85, perf: 'Fast', perfLevel: 1, color: 'emerald', sizes: { 400: 35, 600: 80, 800: 180, 1000: 300, 1200: 450 } },
		'image/avif': { label: 'AVIF', baseQuality: 0.7, perf: 'Moderate', perfLevel: 2, color: 'teal', sizes: { 400: 25, 600: 60, 800: 130, 1000: 220, 1200: 350 } },
		'image/png': { label: 'PNG', baseQuality: 1.0, perf: 'Heavy I/O', perfLevel: 3, color: 'red', sizes: { 400: 500, 600: 1500, 800: 4000, 1000: 6500, 1200: 9000 } }
	};

	const rows = [];
	showWidths.forEach((w) => {
		const isCurrentWidth = w === activeWidth;
		Object.entries(stats).forEach(([mime, data]) => {
			const isMatch = isCurrentWidth && mime === activeMime;
			let rowBg = '';
			let statusBadge = '';

			if (isMatch) {
				rowBg = 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-500/30';
				statusBadge = '<span class="text-[8px] font-bold text-emerald-600 dark:text-emerald-400 uppercase flex items-center gap-1"><i data-lucide="check-circle" class="w-2.5 h-2.5"></i> Active Configuration</span>';
			} else if (isCurrentWidth) {
				rowBg = 'bg-indigo-50/30 dark:bg-indigo-500/5';
				statusBadge = '<span class="text-[8px] font-bold text-indigo-400 uppercase">Selected Res</span>';
			}

			let sizeKB = data.sizes[w] || data.sizes[800];
			let label = data.label;
			if (mime === 'image/png') {
				label += ' (Lossless)';
			} else {
				const q = isMatch ? activeQuality : data.baseQuality;
				label += ` (${Math.round(q * 100)}%)`;
				if (isMatch && activeQuality !== data.baseQuality) {
					sizeKB *= Math.pow(activeQuality / data.baseQuality, 1.2);
				}
			}

			const sizeStr = sizeKB >= 1000 ? `~${(sizeKB / 1000).toFixed(1)} MB` : `~${sizeKB.toFixed(0)} KB`;
			const itemsPerGB = Math.round((1024 * 1024) / sizeKB).toLocaleString();
			const level = data.perfLevel;
			const barClass = level === 1 ? 'bg-emerald-500' : (level === 2 ? 'bg-blue-500' : 'bg-red-500');

			rows.push(`
				<tr class="${rowBg} transition-colors border-l-2 ${isMatch ? 'border-emerald-500' : 'border-transparent'}">
					<td class="px-4 py-2"><div class="flex flex-col"><span class="font-bold text-zinc-700 dark:text-zinc-300 whitespace-nowrap">${label}</span>${statusBadge}</div></td>
					<td class="px-3 py-2 text-zinc-500 font-mono">${w}px</td>
					<td class="px-3 py-2 text-zinc-500 text-right whitespace-nowrap">${sizeStr}</td>
					<td class="px-3 py-2 text-right"><span class="font-bold ${isMatch ? 'text-emerald-500' : `text-${data.color}-500`}">${itemsPerGB}</span></td>
					<td class="px-4 py-2">
						<div class="flex items-end gap-0.5 justify-end" title="Processing Overhead: ${data.perf}">
							<div class="w-1.5 h-1.5 rounded-t-[1px] ${level >= 1 ? barClass : 'bg-zinc-200 dark:bg-zinc-800'}"></div>
							<div class="w-1.5 h-2.5 rounded-t-[1px] ${level >= 2 ? barClass : 'bg-zinc-200 dark:bg-zinc-800'}"></div>
							<div class="w-1.5 h-4 rounded-t-[1px] ${level >= 3 ? barClass : 'bg-zinc-200 dark:bg-zinc-800'}"></div>
						</div>
					</td>
				</tr>`);
		});
	});

	body.innerHTML = rows.join('');
	safeCreateIcons(document.getElementById('settings-images'));
}

function updateImageWidthButtons(activeWidth) {
	document.querySelectorAll('.image-width-btn').forEach((btn) => {
		const btnWidth = parseInt(btn.id.replace('width-btn-', ''), 10);
		const isSelected = btnWidth === activeWidth;
		btn.classList.toggle('bg-indigo-600', isSelected);
		btn.classList.toggle('text-white', isSelected);
		btn.classList.toggle('border-indigo-600', isSelected);
		btn.classList.toggle('shadow-md', isSelected);
		btn.classList.toggle('bg-white', !isSelected);
		btn.classList.toggle('text-zinc-500', !isSelected);
		btn.classList.toggle('border-zinc-200', !isSelected);
		btn.classList.toggle('dark:bg-zinc-900', !isSelected);
		btn.classList.toggle('dark:text-zinc-400', !isSelected);
		btn.classList.toggle('dark:border-zinc-800', !isSelected);
	});
}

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
window.setImageSetting = setImageSetting;
window.setPaginationMode = setPaginationMode;
window.setItemsPerPage = setItemsPerPage;
window.renderSettings = renderSettings;
window.resetToRecommended = (key, value) => {
	const input = document.getElementById(`setting-ipp-${key}`);
	if (input) {
		input.value = value;
		setItemsPerPage(key, value);
	}
};
