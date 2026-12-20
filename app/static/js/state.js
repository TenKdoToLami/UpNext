/**
 * @fileoverview Global application state store and persistence helpers.
 * @module state
 */

import { DEFAULT_HIDDEN_FIELDS, FEATURE_GROUPS, MEDIA_TYPE_REGISTRY } from './constants.js';

/**
 * Global application state store.
 * @type {Object}
 */
export const state = {
	items: [],
	visibleLimit: 60,
	BATCH_SIZE: 60,
	currentFilteredItems: [],

	currentAuthors: [],
	currentAbbreviations: [],
	currentAlternateTitles: [],
	currentChildren: [],
	currentLinks: [],
	currentTags: [],
	allTags: {},

	filterTypes: ['All'],
	filterGroupTypes: ['All'],
	filterStatuses: ['All'],
	filterRatings: [],

	viewMode: 'grid',
	aggregationMode: 'items',
	sortBy: 'updatedAt',
	sortOrder: 'desc',
	showDetails: false,

	isHidden: false,
	isMultiSelect: false,
	filterHiddenOnly: false,
	advancedFiltersEnabled: false,
	mobileFilterStripOpen: true,

	currentStep: 1,
	maxReachedStep: 1,
	isEditMode: false,
	isDirty: false,
	TOTAL_STEPS: 12,

	theme: 'dark',

	statsChartTypes: {
		typeChart: 'doughnut',
		statusChart: 'doughnut',
		ratingChart: 'doughnut',
		growthChart: 'line',
		mediaGrowthChart: 'line',
		consumptionGrowthChart: 'line',
		consumptionSpreadChart: 'doughnut'
	},
	activeTimeframe: 'all',
	statsCustomStart: null,
	statsCustomEnd: null,
	statsStrictTrackingMomentum: false,
	statsStrictTrackingSpread: false,

	calendarView: 'month',
	mediaTypeRegistry: { ...MEDIA_TYPE_REGISTRY },

	appSettings: {
		hiddenFields: [...DEFAULT_HIDDEN_FIELDS],
		disabledFeatures: [],
		disabledTypes: [],
		enabledOptionalTypes: [],
		disabledStatuses: [],
		autoLaunchDb: false,
		openWindowOnStart: true,
		trayClickAction: 'native',
		closeBehavior: 'minimize',
		dormantMode: true,
		dismissedUpdate: null,
		paginationMode: 'combined',
		itemsPerPage: {
			grid: 198,
			grid_details: 198,
			list: 198,
			list_details: 50
		},
		imageSettings: {
			format: 'image/webp',
			quality: 0.85,
			width: 800
		},
		backupSettings: {
			enabled: true,
			frequencyDays: 7,
			maxBackups: 3
		}
	}
};

const PERSISTED_KEYS = [
	'viewMode', 'aggregationMode', 'sortBy', 'sortOrder', 'showDetails',
	'isHidden', 'isMultiSelect', 'filterHiddenOnly', 'theme',
	'statsChartTypes', 'calendarView', 'appSettings', 'activeTimeframe',
	'statsCustomStart', 'statsCustomEnd', 'statsStrictTrackingMomentum',
	'statsStrictTrackingSpread', 'advancedFiltersEnabled', 'mobileFilterStripOpen'
];

function hasNativeBridge() {
	return Boolean(window.pywebview && window.pywebview.api);
}

/**
 * Persists a single UI state property to native config, Flask API, and localStorage.
 * @param {string} key
 * @param {*} value
 */
export async function saveUIState(key, value) {
	if (hasNativeBridge()) {
		try {
			await window.pywebview.api.save_app_config(key, value);
		} catch (e) {
			console.error('Native save failed:', e);
		}
	} else {
		try {
			await fetch('/api/config', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ [key]: value })
			});
		} catch (e) {
			console.warn('API state sync failed:', e);
		}
	}

	try {
		const stored = JSON.parse(localStorage.getItem('upnext_ui_state') || '{}');
		stored[key] = value;
		localStorage.setItem('upnext_ui_state', JSON.stringify(stored));
	} catch {
		// Ignore storage quota / private-mode errors
	}
}

/**
 * Loads persisted UI state from native bridge, backend API, or localStorage.
 */
export async function loadUIState() {
	let data = {};
	let loaded = false;

	if (hasNativeBridge()) {
		try {
			const nativeData = await window.pywebview.api.get_app_config();
			if (nativeData && Object.keys(nativeData).length > 0) {
				data = nativeData;
				loaded = true;
			}
		} catch (e) {
			console.warn('Native config load failed, falling back to API:', e);
		}
	}

	if (!loaded) {
		try {
			const res = await fetch(`/api/config?t=${Date.now()}`);
			if (res.ok) {
				data = await res.json();
				loaded = true;
			}
		} catch (e) {
			console.warn('API config load failed, falling back to localStorage:', e);
		}
	}

	if (!loaded) {
		try {
			const stored = localStorage.getItem('upnext_ui_state');
			if (stored) data = JSON.parse(stored);
		} catch {
			// Use defaults
		}
	}

	if (data.mediaTypeRegistry && typeof data.mediaTypeRegistry === 'object') {
		state.mediaTypeRegistry = {
			...MEDIA_TYPE_REGISTRY,
			...data.mediaTypeRegistry
		};
	}

	PERSISTED_KEYS.forEach((key) => {
		if (data[key] === undefined) return;
		if (key === 'appSettings' && typeof data[key] === 'object' && data[key] !== null) {
			const incoming = data[key];
			state.appSettings = {
				...state.appSettings,
				...incoming,
				itemsPerPage: {
					...state.appSettings.itemsPerPage,
					...(incoming.itemsPerPage || {})
				},
				imageSettings: {
					...state.appSettings.imageSettings,
					...(incoming.imageSettings || {})
				},
				backupSettings: {
					...state.appSettings.backupSettings,
					...(incoming.backupSettings || {})
				}
			};
		} else {
			state[key] = data[key];
		}
	});
}

/**
 * Updates a state property and persists it if tracked.
 * @param {string} key
 * @param {*} value
 */
export function setState(key, value) {
	state[key] = value;
	if (PERSISTED_KEYS.includes(key)) {
		saveUIState(key, value);
	}
}

window.state = state;
window.setState = setState;

let saveSettingsTimeout = null;

/**
 * Cancels any pending debounced appSettings write.
 */
export function cancelPendingSave() {
	if (saveSettingsTimeout) {
		clearTimeout(saveSettingsTimeout);
		saveSettingsTimeout = null;
	}
}

/**
 * Merges partial settings into ``state.appSettings`` and schedules persistence.
 * @param {Object} partialSettings
 */
export function saveAppSettings(partialSettings) {
	state.appSettings = { ...state.appSettings, ...partialSettings };
	cancelPendingSave();
	saveSettingsTimeout = setTimeout(() => {
		saveSettingsTimeout = null;
		saveUIState('appSettings', state.appSettings);
	}, 800);
}

/**
 * Checks if a specific field should be visible based on hiddenFields and disabledFeatures.
 * @param {string} fieldId
 * @returns {boolean}
 */
export function isFieldVisible(fieldId) {
	if (state.appSettings?.hiddenFields?.includes(fieldId)) return false;

	const group = FEATURE_GROUPS.find(
		(g) => g.fields.some((f) => f.id === fieldId) || g.id === fieldId
	);
	if (!group) return true;

	if (state.appSettings?.disabledFeatures?.includes(group.id)) return false;
	return true;
}
