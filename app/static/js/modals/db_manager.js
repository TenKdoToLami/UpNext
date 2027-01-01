/**
 * @fileoverview Database selection, creation, deletion, and auto-launch manager.
 * @module modals/db_manager
 */

import { state, cancelPendingSave, saveAppSettings } from '../state.js';
import { escapeHtml, escapeAttr, safeCreateIcons } from '../dom_utils.js';
import {
	getDbStatus,
	selectDatabase,
	createDatabase,
	deleteDatabase,
	testRemoteDatabase,
	addRemoteDatabase,
	removeRemoteDatabase,
	loadItems
} from '../api_service.js';
import { showToast, showRichToast } from '../toast.js';
import { showConfirmationModal } from '../main_helpers.js';

/**
 * Opens the Create New Library modal.
 */
export function openCreateDbModal() {
	const modal = document.getElementById('createDbModal');
	const input = document.getElementById('newDbNameInput');
	if (!modal) return;

	if (input) input.value = '';
	modal.classList.remove('hidden');
	modal.classList.add('flex');
	requestAnimationFrame(() => {
		modal.classList.remove('opacity-0');
		modal.querySelector(':scope > div:last-child')?.classList.remove('scale-95');
	});
	setTimeout(() => input?.focus(), 50);
	safeCreateIcons(modal);
}

/**
 * Closes the Create New Library modal.
 */
export function closeCreateDbModal() {
	const modal = document.getElementById('createDbModal');
	if (!modal) return;

	modal.classList.add('opacity-0');
	modal.querySelector(':scope > div:last-child')?.classList.add('scale-95');
	setTimeout(() => {
		modal.classList.add('hidden');
		modal.classList.remove('flex');
	}, 200);
}

/**
 * Validates and submits a new database name to the backend.
 */
export async function submitCreateDb() {
	const input = document.getElementById('newDbNameInput');
	const name = input ? input.value.trim() : '';
	if (!name) return;

	if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
		showToast('Invalid name. Use only letters, numbers, hyphens, and underscores.', 'error');
		return;
	}

	try {
		const res = await createDatabase(name);
		if (res.status === 'success') {
			closeCreateDbModal();
			await checkDatabaseSelection(true);
			showToast(`Library "${res.db_name}" created`, 'success');
		} else {
			showToast(`Failed to create database: ${res.message}`, 'error');
		}
	} catch (e) {
		showToast(`Failed to create database: ${e.message}`, 'error');
	}
}

/**
 * Checks available databases and prompts for selection if multiple exist (unless auto-launch is enabled).
 * @param {boolean} [forceRender=false]
 */
export async function checkDatabaseSelection(forceRender = false) {
	try {
		let statusData = await getDbStatus(forceRender);
		let {
			available = [],
			active,
			remoteServers = [],
			activeSource = { type: 'local', db_name: active },
			remoteAlert = null,
			canManageRemote = true
		} = statusData;

		const forcedRestart = sessionStorage.getItem('forceDbSelect');
		if (forcedRestart) sessionStorage.removeItem('forceDbSelect');

		const totalLibraries = available.length + remoteServers.length;
		const autoLaunch = state.appSettings?.autoLaunchDb ?? false;
		const hasValidAutoTarget = activeSource.type === 'remote'
			? Boolean(activeSource.id && remoteServers.some((r) => r.id === activeSource.id))
			: Boolean(active && available.includes(active));

		const shouldSkip = !forceRender && !forcedRestart && !remoteAlert
			&& ((totalLibraries <= 1 && remoteServers.length === 0) || (autoLaunch && hasValidAutoTarget));

		if (shouldSkip || document.body.classList.contains('quick-add-mode')) {
			if (document.body.classList.contains('quick-add-mode') && !active && available.length > 0) {
				await selectDatabase(available[0]);
			}
			await loadItems();
			return;
		}

		if (!forceRender && remoteServers.length > 0) {
			statusData = await getDbStatus(true);
			available = statusData.available || [];
			active = statusData.active;
			remoteServers = statusData.remoteServers || [];
			activeSource = statusData.activeSource || activeSource;
			remoteAlert = statusData.remoteAlert || remoteAlert;
			canManageRemote = statusData.canManageRemote !== false;
		}

		const modal = document.getElementById('dbSelectModal');
		const container = document.getElementById('dbLinksContainer');
		if (!modal || !container) {
			await loadItems();
			return;
		}

		let footer = document.getElementById('dbSelectFooter');
		if (!footer) {
			footer = document.createElement('div');
			footer.id = 'dbSelectFooter';
			footer.className = 'w-full pt-6 mt-4 border-t border-zinc-100 dark:border-zinc-800 flex flex-col gap-3';
			container.parentElement.appendChild(footer);
		}

		const alertBannerHtml = remoteAlert ? `
			<div class="w-full p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-medium text-left flex items-start gap-2.5">
				<i data-lucide="alert-triangle" class="w-4 h-4 shrink-0 mt-0.5 text-amber-500"></i>
				<div>
					<div class="font-bold uppercase tracking-wider text-[10px] mb-0.5">Remote Connection Issue</div>
					<div>${escapeHtml(remoteAlert)}</div>
				</div>
			</div>
		` : '';

		const remoteHtml = remoteServers.map((srv) => {
			const probe = srv.status;
			const serverLabel = srv.name || srv.url;
			const remoteDbs = (probe?.ready && Array.isArray(probe.availableDbs) && probe.availableDbs.length > 0)
				? probe.availableDbs
				: (srv.remote_db ? [srv.remote_db] : []);

			if (!probe?.ready || remoteDbs.length === 0) {
				let statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-zinc-500/10 text-zinc-500 border border-zinc-500/20">Unverified</span>';
				if (probe) {
					if (!probe.reachable) {
						statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20">Offline</span>';
					} else if (!probe.schemaCompatible) {
						statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">Version Mismatch</span>';
					} else if (!probe.writable) {
						statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">Read-Only</span>';
					}
				}
				return `
				<div class="group relative flex items-center justify-between gap-3 w-full p-2 pr-2 rounded-2xl bg-white dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
					<button type="button" data-db-action="select-remote" data-remote-id="${escapeAttr(srv.id)}" data-remote-db="${escapeAttr(srv.remote_db || '')}"
						class="flex-grow text-left px-4 py-3 flex items-center gap-4 relative z-10 min-w-0">
						<div class="icon-container w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-900 flex-shrink-0 flex items-center justify-center text-zinc-400">
							<i data-lucide="server" class="w-5 h-5"></i>
						</div>
						<div class="flex flex-col flex-grow min-w-0">
							<div class="flex items-center gap-2 min-w-0">
								<span class="font-bold text-zinc-700 dark:text-zinc-200 text-lg truncate">${escapeHtml(serverLabel)}</span>
								${statusBadge}
							</div>
							<span class="text-xs text-zinc-400 font-mono truncate">${escapeHtml(srv.url)}</span>
						</div>
					</button>
				</div>`;
			}

			const activeRemoteDb = activeSource.remote_db || probe.activeDb || srv.remote_db;
			return remoteDbs.map((dbName) => {
				const isActive = activeSource.type === 'remote'
					&& activeSource.id === srv.id
					&& activeRemoteDb === dbName;
				return `
				<div class="group relative flex items-center justify-between gap-3 w-full p-2 pr-2 rounded-2xl bg-white dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-800 hover:border-indigo-500 dark:hover:border-indigo-500 hover:shadow-lg hover:-translate-y-0.5 transition-all duration-300 overflow-hidden">
					<button type="button" data-db-action="select-remote" data-remote-id="${escapeAttr(srv.id)}" data-remote-db="${escapeAttr(dbName)}"
						class="flex-grow text-left px-4 py-3 flex items-center gap-4 relative z-10 min-w-0">
						<div class="icon-container w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 flex-shrink-0 flex items-center justify-center text-indigo-500 group-hover:bg-indigo-500 group-hover:text-white transition-colors">
							<i data-lucide="database" class="w-5 h-5"></i>
						</div>
						<div class="flex flex-col flex-grow min-w-0 gap-1">
							<span class="font-bold text-zinc-700 dark:text-zinc-200 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors text-lg truncate">${escapeHtml(dbName.replace(/\.db$/i, ''))}</span>
							<span class="w-fit max-w-full inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
								<i data-lucide="globe" class="w-2.5 h-2.5 shrink-0"></i>
								<span class="truncate">Remote • ${escapeHtml(serverLabel)}</span>
							</span>
						</div>
					</button>

					<div class="flex items-center gap-2 pr-2 shrink-0">
						${isActive ? `
							<span class="flex-shrink-0 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-500/10 px-3 py-1.5 rounded-full border border-emerald-200 dark:border-emerald-500/20">
								<i data-lucide="check" class="w-3 h-3"></i> Active
							</span>
						` : `
							<i data-lucide="chevron-right" class="w-5 h-5 text-zinc-300 dark:text-zinc-700 group-hover:text-indigo-400 group-hover:translate-x-1 transition-all"></i>
						`}
					</div>
				</div>`;
			}).join('');
		}).join('');

		const linkedServersBar = (remoteServers.length > 0 && canManageRemote) ? `
			<div class="flex flex-wrap items-center justify-center gap-1.5 pt-1">
				${remoteServers.map((srv) => `
					<button type="button" data-db-action="remove-remote" data-remote-id="${escapeAttr(srv.id)}" data-remote-label="${escapeAttr(srv.name || srv.url)}"
						class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-zinc-100 dark:bg-zinc-800/80 text-zinc-500 dark:text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 border border-zinc-200 dark:border-zinc-700/60 transition-colors"
						title="Unlink remote server ${escapeAttr(srv.url)}">
						<i data-lucide="server" class="w-3 h-3"></i>
						<span>${escapeHtml(srv.name || srv.url)}</span>
						<i data-lucide="x" class="w-3 h-3 opacity-70"></i>
					</button>
				`).join('')}
			</div>
		` : '';

		const localHtml = available.map((db) => {
			const isActive = activeSource.type !== 'remote' && db === active;
			return `
			<div class="group relative flex items-center justify-between gap-3 w-full p-2 pr-2 rounded-2xl bg-white dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-800 hover:border-indigo-500 dark:hover:border-indigo-500 hover:shadow-lg hover:-translate-y-0.5 transition-all duration-300 overflow-hidden">
				<button type="button" data-db-action="select-local" data-db-name="${escapeAttr(db)}"
					class="flex-grow text-left px-4 py-3 flex items-center gap-4 relative z-10">
					<div class="icon-container w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-900 flex-shrink-0 flex items-center justify-center text-zinc-400 group-hover:text-indigo-500 group-hover:bg-indigo-50 dark:group-hover:bg-indigo-500/10 transition-colors">
						<i data-lucide="database" class="w-5 h-5"></i>
					</div>
					<div class="flex flex-col flex-grow min-w-0">
						<span class="font-bold text-zinc-700 dark:text-zinc-200 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors text-lg truncate">${escapeHtml(db.replace(/\.db$/i, ''))}</span>
						<span class="text-xs text-zinc-400 font-mono truncate">${escapeHtml(db)}</span>
					</div>
				</button>

				<div class="flex items-center gap-2 pr-2">
					${isActive ? `
						<span class="flex-shrink-0 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-500/10 px-3 py-1.5 rounded-full border border-emerald-200 dark:border-emerald-500/20">
							<i data-lucide="check" class="w-3 h-3"></i> Active
						</span>
					` : `
						<button type="button" data-db-action="delete-local" data-db-name="${escapeAttr(db)}"
							class="p-2 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors opacity-100 md:opacity-0 md:group-hover:opacity-100"
							title="Delete Library" aria-label="Delete Library ${escapeAttr(db)}">
							<i data-lucide="trash-2" class="w-4 h-4"></i>
						</button>
						<i data-lucide="chevron-right" class="w-5 h-5 text-zinc-300 dark:text-zinc-700 group-hover:text-indigo-400 group-hover:translate-x-1 transition-all"></i>
					`}
				</div>
			</div>
		`;
		}).join('');

		container.innerHTML = alertBannerHtml + localHtml + remoteHtml + linkedServersBar;
		if (!container.dataset.dbDelegated) {
			container.dataset.dbDelegated = '1';
			container.addEventListener('click', (evt) => {
				const btn = evt.target.closest('button[data-db-action]');
				if (!btn || !container.contains(btn)) return;
				const action = btn.dataset.dbAction;
				if (action === 'select-local') {
					window.handleDbSelect?.(btn.dataset.dbName, btn);
				} else if (action === 'delete-local') {
					window.handleDeleteDb?.(btn.dataset.dbName);
				} else if (action === 'select-remote') {
					window.handleRemoteDbSelect?.(btn.dataset.remoteId, btn.dataset.remoteDb || '', btn);
				} else if (action === 'remove-remote') {
					window.handleRemoveRemoteDb?.(btn.dataset.remoteId, btn.dataset.remoteLabel || '');
				}
			});
		}

		footer.innerHTML = `
			<button type="button" onclick="window.refreshDatabaseSelection(this)"
				class="w-full py-2.5 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 text-zinc-600 dark:text-zinc-300 font-semibold text-xs hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors flex items-center justify-center gap-2 border border-zinc-200 dark:border-zinc-700">
				<i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
				<span>Refresh Libraries &amp; Remote Hosts</span>
			</button>

			${canManageRemote ? `
				<button onclick="window.openRemoteDbModal()"
					class="w-full py-3.5 rounded-2xl border-2 border-dashed border-indigo-300/70 dark:border-indigo-500/40 text-indigo-600 dark:text-indigo-400 font-bold hover:border-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 transition-all flex items-center justify-center gap-2 group">
					<i data-lucide="server" class="w-4 h-4"></i>
					<span>Connect Remote Server</span>
				</button>
			` : ''}

			<button onclick="window.openCreateDbModal()"
				class="w-full py-4 rounded-2xl border-2 border-dashed border-zinc-300 dark:border-zinc-700 text-zinc-400 dark:text-zinc-500 font-bold hover:border-indigo-500 hover:text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 transition-all flex items-center justify-center gap-2 group">
				<div class="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center group-hover:bg-indigo-100 dark:group-hover:bg-indigo-500/20 transition-colors">
					<i data-lucide="plus" class="w-4 h-4"></i>
				</div>
				<span>Create New Library</span>
			</button>

			<button onclick="window.openBackupModal()"
				class="w-full py-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 font-bold text-sm hover:bg-emerald-500 hover:text-white dark:hover:bg-emerald-600 transition-all flex items-center justify-center gap-2 group border border-zinc-200 dark:border-zinc-700">
				<i data-lucide="archive" class="w-4 h-4"></i>
				<span>Manage Backups</span>
			</button>

			<label class="flex items-center justify-center gap-2.5 cursor-pointer group opacity-60 hover:opacity-100 transition-all py-2">
				<input type="checkbox" id="autoLaunchCheckbox"
					onchange="window.toggleAutoLaunch(this.checked)"
					${state.appSettings?.autoLaunchDb ? 'checked' : ''}
					class="w-4 h-4 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer">
				<span class="text-xs font-medium text-zinc-500 group-hover:text-zinc-800 dark:group-hover:text-zinc-200 transition-colors select-none">
					Do not show on launch (Auto-load)
				</span>
			</label>
		`;

		const closeBtn = document.getElementById('dbSelectCloseBtn');
		if (closeBtn) {
			closeBtn.classList.toggle('hidden', !active && activeSource.type !== 'remote');
		}

		modal.classList.remove('hidden');
		void modal.offsetWidth;
		modal.classList.remove('opacity-0');
		modal.querySelector('div')?.classList.remove('scale-95');
		safeCreateIcons(modal);
	} catch (e) {
		console.error('DB Status Check Failed:', e);
		await loadItems();
	}
}

export function closeDbSelectModal() {
	const modal = document.getElementById('dbSelectModal');
	if (!modal) return;
	modal.classList.add('opacity-0');
	setTimeout(() => modal.classList.add('hidden'), 300);
	if (!state.items || state.items.length === 0) {
		loadItems();
	}
}

export async function handleDbSelect(dbName, btnElement) {
	cancelPendingSave();

	if (btnElement) {
		btnElement.style.pointerEvents = 'none';
		btnElement.classList.add('opacity-80');
	}

	try {
		const res = await selectDatabase(dbName);
		if (res.status === 'success') {
			await loadItems();
			const modal = document.getElementById('dbSelectModal');
			modal?.classList.add('opacity-0');
			setTimeout(() => modal?.classList.add('hidden'), 300);

			showRichToast({
				title: 'Library Loaded',
				message: `Switched to ${dbName}`,
				type: 'success'
			});
			return;
		}
		showToast(`Failed to switch database: ${res.message}`, 'error');
	} catch (e) {
		showToast(`Failed to switch database: ${e.message}`, 'error');
	}

	if (btnElement) {
		btnElement.style.pointerEvents = 'auto';
		btnElement.classList.remove('opacity-80');
	}
}

export async function handleDeleteDb(dbName) {
	showConfirmationModal(
		'Delete Library?',
		`Are you sure you want to delete "${dbName}"? This action cannot be undone and will permanently remove all data in this library.`,
		async () => {
			try {
				const res = await deleteDatabase(dbName);
				if (res.status === 'success') {
					showToast(`Library "${dbName}" deleted`, 'success');
					await checkDatabaseSelection(true);
				} else {
					showToast(`Failed to delete library: ${res.message}`, 'error');
				}
			} catch (e) {
				showToast(`Failed to delete library: ${e.message}`, 'error');
			}
		},
		'danger'
	);
}

export function restartToDbSelect() {
	sessionStorage.setItem('forceDbSelect', 'true');
	window.location.reload();
}

export async function toggleAutoLaunch(checked) {
	saveAppSettings({ autoLaunchDb: checked });

	try {
		await fetch('/api/config', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ appSettings: state.appSettings })
		});
	} catch (e) {
		console.error('Failed to persist auto-launch preference:', e);
	}
}

export function openRemoteDbModal() {
	const modal = document.getElementById('remoteDbModal');
	const urlInput = document.getElementById('remoteDbUrlInput');
	const nameInput = document.getElementById('remoteDbNameInput');
	const tokenInput = document.getElementById('remoteDbTokenInput');
	const verifyPanel = document.getElementById('remoteDbVerifyPanel');
	const targetWrapper = document.getElementById('remoteDbTargetWrapper');
	if (!modal) return;

	if (urlInput) urlInput.value = '';
	if (nameInput) nameInput.value = '';
	if (tokenInput) tokenInput.value = '';
	verifyPanel?.classList.add('hidden');
	targetWrapper?.classList.add('hidden');

	modal.classList.remove('hidden');
	modal.classList.add('flex');
	requestAnimationFrame(() => {
		modal.classList.remove('opacity-0');
		modal.querySelector(':scope > div:last-child')?.classList.remove('scale-95');
	});
	setTimeout(() => urlInput?.focus(), 50);
	safeCreateIcons(modal);
}

export function closeRemoteDbModal() {
	const modal = document.getElementById('remoteDbModal');
	if (!modal) return;

	modal.classList.add('opacity-0');
	modal.querySelector(':scope > div:last-child')?.classList.add('scale-95');
	setTimeout(() => {
		modal.classList.add('hidden');
		modal.classList.remove('flex');
	}, 200);
}

function _setCheckBadge(id, ok, okText, failText) {
	const el = document.getElementById(id);
	if (!el) return;
	el.textContent = ok ? okText : failText;
	el.className = `font-bold ${ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`;
}

function _formatSchemaMismatch(res) {
	if (!res.reachable) return 'Unchecked';
	const localVer = res.localAppVersion || '?';
	const remoteVer = res.remoteAppVersion || '?';
	if (localVer !== remoteVer) {
		return `Mismatch (v${localVer} vs v${remoteVer})`;
	}
	const localSig = res.localSchemaSignature || '?';
	const remoteSig = res.remoteSchemaSignature || 'none';
	return `Mismatch (v${localVer}, sig ${localSig} vs ${remoteSig})`;
}

export async function testRemoteDbConnection() {
	const url = document.getElementById('remoteDbUrlInput')?.value?.trim() || '';
	const apiToken = document.getElementById('remoteDbTokenInput')?.value?.trim() || '';
	if (!url) {
		showToast('Enter a server URL first.', 'error');
		return null;
	}

	const testBtn = document.getElementById('remoteDbTestBtn');
	if (testBtn) testBtn.disabled = true;

	try {
		const res = await testRemoteDatabase(url, apiToken || undefined);
		const panel = document.getElementById('remoteDbVerifyPanel');
		panel?.classList.remove('hidden');

		_setCheckBadge('remoteCheckExists', Boolean(res.exists), 'Found', 'Missing');
		_setCheckBadge(
			'remoteCheckRW',
			Boolean(res.readable && res.writable),
			'Read / Write OK',
			res.readable ? 'Read-Only' : 'Denied'
		);
		_setCheckBadge(
			'remoteCheckSchema',
			Boolean(res.schemaCompatible),
			`Match (v${res.remoteAppVersion || '?'}${res.remoteSchemaVersion != null ? `, s${res.remoteSchemaVersion}` : ''})`,
			_formatSchemaMismatch(res)
		);

		const msgEl = document.getElementById('remoteCheckMessage');
		if (msgEl) {
			msgEl.textContent = res.message || '';
			msgEl.className = `pt-1.5 border-t border-zinc-200 dark:border-zinc-800 text-[11px] font-medium ${
				res.ready ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'
			}`;
		}

		const targetWrapper = document.getElementById('remoteDbTargetWrapper');
		const targetSelect = document.getElementById('remoteDbTargetSelect');
		if (targetWrapper && targetSelect && Array.isArray(res.availableDbs) && res.availableDbs.length > 1) {
			targetSelect.innerHTML = res.availableDbs
				.map((db) => `<option value="${escapeAttr(db)}" ${db === res.activeDb ? 'selected' : ''}>${escapeHtml(db)}</option>`)
				.join('');
			targetWrapper.classList.remove('hidden');
		} else {
			targetWrapper?.classList.add('hidden');
		}

		return res;
	} catch (e) {
		showToast(`Verification failed: ${e.message}`, 'error');
		return null;
	} finally {
		if (testBtn) testBtn.disabled = false;
	}
}

export async function submitRemoteDb() {
	const url = document.getElementById('remoteDbUrlInput')?.value?.trim() || '';
	const name = document.getElementById('remoteDbNameInput')?.value?.trim() || '';
	const apiToken = document.getElementById('remoteDbTokenInput')?.value?.trim() || '';
	const targetWrapper = document.getElementById('remoteDbTargetWrapper');
	const remoteDb = !targetWrapper?.classList.contains('hidden')
		? document.getElementById('remoteDbTargetSelect')?.value || ''
		: '';

	if (!url) {
		showToast('Server URL is required.', 'error');
		return;
	}

	const submitBtn = document.getElementById('remoteDbSubmitBtn');
	if (submitBtn) submitBtn.disabled = true;

	try {
		const res = await addRemoteDatabase({
			url,
			name,
			remote_db: remoteDb || undefined,
			api_token: apiToken || undefined,
			connect: true
		});
		if (res.status === 'success') {
			closeRemoteDbModal();
			await loadItems();
			const modal = document.getElementById('dbSelectModal');
			modal?.classList.add('opacity-0');
			setTimeout(() => modal?.classList.add('hidden'), 300);

			showRichToast({
				title: 'Remote Server Connected',
				message: res.message || `Connected to ${url}`,
				type: 'success'
			});
			return;
		}
		await testRemoteDbConnection();
		showToast(res.message || 'Could not connect to remote server', 'error');
	} catch (e) {
		showToast(`Connection failed: ${e.message}`, 'error');
	} finally {
		if (submitBtn) submitBtn.disabled = false;
	}
}

export async function handleRemoteDbSelect(remoteId, remoteDb, btnElement) {
	cancelPendingSave();

	if (btnElement) {
		btnElement.style.pointerEvents = 'none';
		btnElement.classList.add('opacity-80');
	}

	try {
		const res = await selectDatabase({
			source_type: 'remote',
			remote_id: remoteId,
			remote_db: remoteDb || undefined
		});
		if (res.status === 'success') {
			await loadItems();
			const modal = document.getElementById('dbSelectModal');
			modal?.classList.add('opacity-0');
			setTimeout(() => modal?.classList.add('hidden'), 300);

			showRichToast({
				title: 'Remote Library Loaded',
				message: res.message || 'Connected to remote server',
				type: 'success'
			});
			return;
		}
		showToast(`Connection failed: ${res.message}`, 'error');
	} catch (e) {
		showToast(`Connection failed: ${e.message}`, 'error');
	}

	if (btnElement) {
		btnElement.style.pointerEvents = 'auto';
		btnElement.classList.remove('opacity-80');
	}
}

export async function handleRemoveRemoteDb(remoteId, label) {
	showConfirmationModal(
		'Unlink Remote Server?',
		`Remove "${label}" from this device's library list? The remote database itself will not be deleted.`,
		async () => {
			try {
				const res = await removeRemoteDatabase(remoteId);
				if (res.status === 'success') {
					showToast('Remote server unlinked', 'success');
					await checkDatabaseSelection(true);
				} else {
					showToast(`Failed to unlink: ${res.message}`, 'error');
				}
			} catch (e) {
				showToast(`Failed to unlink: ${e.message}`, 'error');
			}
		},
		'warning'
	);
}

/**
 * Re-probes local libraries and linked remote hosts inside the DB selection modal.
 * @param {HTMLButtonElement | null} btnElement
 */
export async function refreshDatabaseSelection(btnElement = null) {
	const icon = btnElement?.querySelector('svg, i');
	const label = btnElement?.querySelector('span');
	if (btnElement) btnElement.disabled = true;
	if (icon) icon.classList.add('animate-spin');
	if (label) label.textContent = 'Checking hosts...';
	try {
		await checkDatabaseSelection(true);
	} finally {
		if (btnElement && document.body.contains(btnElement)) {
			btnElement.disabled = false;
			if (icon) icon.classList.remove('animate-spin');
			if (label) label.textContent = 'Refresh Libraries & Remote Hosts';
		}
	}
}

window.openCreateDbModal = openCreateDbModal;
window.closeCreateDbModal = closeCreateDbModal;
window.submitCreateDb = submitCreateDb;
window.closeDbSelectModal = closeDbSelectModal;
window.openRemoteDbModal = openRemoteDbModal;
window.closeRemoteDbModal = closeRemoteDbModal;
window.testRemoteDbConnection = testRemoteDbConnection;
window.submitRemoteDb = submitRemoteDb;
window.handleDbSelect = handleDbSelect;
window.handleRemoteDbSelect = handleRemoteDbSelect;
window.handleDeleteDb = handleDeleteDb;
window.handleRemoveRemoteDb = handleRemoveRemoteDb;
window.restartToDbSelect = restartToDbSelect;
window.toggleAutoLaunch = toggleAutoLaunch;
window.refreshDatabaseSelection = refreshDatabaseSelection;
