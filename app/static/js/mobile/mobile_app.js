/**
 * @fileoverview Entry controller for UpNext's standalone mobile & Android touch shell.
 * Reuses shared state, API client, filter engine, and stats calculations while avoiding
 * desktop modal/hover overhead.
 * @module mobile/mobile_app
 */

import { state, loadUIState } from '../state.js';
import {
	registerTabHandlers,
	refreshIcons,
	mobileToast
} from './mobile_nav_stack.js';
import { renderFilterStrips, renderLibraryTab } from './mobile_library.js';
import { openMobileEditor } from './mobile_editor.js';
import {
	renderCalendarTab,
	renderStatsTab,
	refreshOverdueBadge
} from './mobile_calendar_stats.js';
import {
	refreshTopDbPill,
	openQuickDbSwitcherSheet,
	renderSystemTab,
	setDatabaseReloadCallback
} from './mobile_databases.js';

let activeTab = 'library';

function setActiveTab(tab) {
	activeTab = tab;
	const sections = {
		library: document.getElementById('mTabLibrary'),
		calendar: document.getElementById('mTabCalendar'),
		stats: document.getElementById('mTabStats'),
		system: document.getElementById('mTabSystem')
	};
	for (const [key, el] of Object.entries(sections)) {
		if (el) el.classList.toggle('m-hidden', key !== tab);
	}
	document.getElementById('mLibraryFilters')?.classList.toggle('m-hidden', tab !== 'library');

	document.querySelectorAll('.m-nav-btn[data-tab]').forEach((btn) => {
		btn.classList.toggle('is-active', btn.dataset.tab === tab);
	});

	if (tab === 'library') {
		renderFilterStrips();
		renderLibraryTab(openMobileEditor);
	} else if (tab === 'calendar') {
		renderCalendarTab();
	} else if (tab === 'stats') {
		renderStatsTab();
	} else if (tab === 'system') {
		renderSystemTab();
	}
}

async function reloadAllMobileData() {
	try {
		const dbStatus = await refreshTopDbPill();
		const [itemsResp, tagsResp] = await Promise.all([
			fetch('/api/items'),
			fetch('/api/tags')
		]);
		state.items = itemsResp.ok ? await itemsResp.json() : [];
		if (tagsResp.ok) {
			const rawTags = await tagsResp.json();
			if (Array.isArray(rawTags)) {
				const map = {};
				for (const t of rawTags) {
					if (t && t.name) map[t.name] = t;
				}
				state.allTags = map;
			} else {
				state.allTags = rawTags || {};
			}
		} else {
			state.allTags = {};
		}
		await refreshOverdueBadge();
		renderFilterStrips();
		if (activeTab === 'library') renderLibraryTab(openMobileEditor);
		else if (activeTab === 'calendar') renderCalendarTab();
		else if (activeTab === 'stats') renderStatsTab();

		if (
			dbStatus &&
			dbStatus.hasConfig === false &&
			((dbStatus.available && dbStatus.available.length > 1) ||
				(dbStatus.remoteServers && dbStatus.remoteServers.length > 0))
		) {
			openQuickDbSwitcherSheet();
		}
	} catch (err) {
		console.error('Mobile reload failed:', err);
		mobileToast('Failed to load library data', 'error');
	}
}

async function initMobileApp() {
	registerTabHandlers(() => activeTab, setActiveTab);
	setDatabaseReloadCallback(reloadAllMobileData);

	try {
		await loadUIState();
	} catch {
		// Use defaults
	}

	// Top bar events
	document.getElementById('mActiveDbPill')?.addEventListener('click', openQuickDbSwitcherSheet);

	const searchBtn = document.getElementById('mSearchBtn');
	const searchWrap = document.getElementById('mSearchWrap');
	const searchInput = document.getElementById('mSearchInput');
	const searchClear = document.getElementById('mSearchClearBtn');

	searchBtn?.addEventListener('click', () => {
		if (!searchWrap) return;
		const willOpen = searchWrap.classList.contains('m-hidden');
		searchWrap.classList.toggle('m-hidden', !willOpen);
		searchBtn.classList.toggle('is-active', willOpen);
		if (willOpen) {
			if (activeTab !== 'library') setActiveTab('library');
			searchInput?.focus();
		}
	});

	searchInput?.addEventListener('input', () => {
		searchClear?.classList.toggle('m-hidden', !searchInput.value);
		renderLibraryTab(openMobileEditor);
	});

	searchClear?.addEventListener('click', () => {
		if (!searchInput) return;
		searchInput.value = '';
		searchClear.classList.add('m-hidden');
		renderLibraryTab(openMobileEditor);
		searchInput.focus();
	});

	const privacyBtn = document.getElementById('mPrivacyBtn');
	privacyBtn?.addEventListener('click', () => {
		state.isHidden = !state.isHidden;
		privacyBtn.classList.toggle('is-active', state.isHidden);
		renderFilterStrips();
		renderLibraryTab(openMobileEditor);
		mobileToast(state.isHidden ? 'Showing hidden entries' : 'Hidden entries concealed');
	});

	document.getElementById('mRefreshBtn')?.addEventListener('click', async () => {
		await reloadAllMobileData();
		mobileToast('Library refreshed', 'success');
	});

	// Bottom navigation tabs & center Add button
	document.querySelectorAll('.m-nav-btn[data-tab]').forEach((btn) => {
		btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
	});
	document.getElementById('mAddFabBtn')?.addEventListener('click', () => openMobileEditor(null));

	refreshIcons(document);
	await reloadAllMobileData();
}

document.addEventListener('DOMContentLoaded', initMobileApp);
