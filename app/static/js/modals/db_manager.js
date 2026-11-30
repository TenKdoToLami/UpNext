/**
 * @fileoverview Database selection, creation, deletion, and auto-launch manager.
 * @module modals/db_manager
 */

import { state, cancelPendingSave, saveAppSettings } from '../state.js';
import { escapeHtml, escapeAttr, safeCreateIcons } from '../dom_utils.js';
import { getDbStatus, selectDatabase, createDatabase, deleteDatabase, loadItems } from '../api_service.js';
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
		const { available, active } = await getDbStatus();

		const forcedRestart = sessionStorage.getItem('forceDbSelect');
		if (forcedRestart) sessionStorage.removeItem('forceDbSelect');

		const autoLaunch = state.appSettings?.autoLaunchDb ?? false;
		const shouldSkip = !forceRender && !forcedRestart
			&& (available.length <= 1 || (autoLaunch && active && available.includes(active)));

		if (shouldSkip || document.body.classList.contains('quick-add-mode')) {
			if (document.body.classList.contains('quick-add-mode') && !active && available.length > 0) {
				await selectDatabase(available[0]);
			}
			await loadItems();
			return;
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

		container.innerHTML = available.map((db) => `
			<div class="group relative flex items-center justify-between gap-3 w-full p-2 pr-2 rounded-2xl bg-white dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-800 hover:border-indigo-500 dark:hover:border-indigo-500 hover:shadow-lg hover:-translate-y-0.5 transition-all duration-300 overflow-hidden">
				<button onclick="window.handleDbSelect('${escapeAttr(db)}', this)"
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
					${db === active ? `
						<span class="flex-shrink-0 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-500/10 px-3 py-1.5 rounded-full border border-emerald-200 dark:border-emerald-500/20">
							<i data-lucide="check" class="w-3 h-3"></i> Active
						</span>
					` : `
						<button onclick="window.handleDeleteDb('${escapeAttr(db)}')"
							class="p-2 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors opacity-0 group-hover:opacity-100"
							title="Delete Library">
							<i data-lucide="trash-2" class="w-4 h-4"></i>
						</button>
						<i data-lucide="chevron-right" class="w-5 h-5 text-zinc-300 dark:text-zinc-700 group-hover:text-indigo-400 group-hover:translate-x-1 transition-all"></i>
					`}
				</div>
			</div>
		`).join('');

		footer.innerHTML = `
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
			window.refreshLibraryUI?.();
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

window.openCreateDbModal = openCreateDbModal;
window.closeCreateDbModal = closeCreateDbModal;
window.submitCreateDb = submitCreateDb;
window.handleDbSelect = handleDbSelect;
window.handleDeleteDb = handleDeleteDb;
window.restartToDbSelect = restartToDbSelect;
window.toggleAutoLaunch = toggleAutoLaunch;
