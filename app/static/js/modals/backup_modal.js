/**
 * @fileoverview Backup management modal handlers for UpNext.
 * @module modals/backup_modal
 */

import {
	loadItems, getDbStatus,
	getBackups, createBackup, restoreBackup, deleteBackup,
	getBackupSettings, saveBackupSettings
} from '../api_service.js';
import { escapeHtml, escapeAttr, safeCreateIcons } from '../dom_utils.js';
import { showConfirmationModal } from '../main_helpers.js';
import { showToast } from '../toast.js';

let currentBackupSettings = { enabled: true, frequencyDays: 7, maxBackups: 3 };
let backupFetchController = null;

function updateBackupSettingsUI() {
	const enabledEl = document.getElementById('setting-backupEnabled');
	const frequencyEl = document.getElementById('setting-backupFrequency');
	const maxBackupsEl = document.getElementById('setting-maxBackups');

	if (enabledEl) enabledEl.checked = currentBackupSettings.enabled !== false;
	if (frequencyEl) frequencyEl.value = currentBackupSettings.frequencyDays || 7;
	if (maxBackupsEl) maxBackupsEl.value = currentBackupSettings.maxBackups || 3;
}

export async function openBackupModal() {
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
			updateBackupSettingsUI();
		}

		const selectedDb = selector?.value;
		if (selectedDb) await loadBackupsForDb(selectedDb);
	} catch (e) {
		console.error('Failed to initialize backup modal:', e);
	}

	modal.classList.remove('hidden');
	void modal.offsetWidth;
	modal.classList.remove('opacity-0');
	modal.querySelector('#backupModalContent')?.classList.remove('scale-95');
	safeCreateIcons(modal);
}

export function closeBackupModal() {
	const modal = document.getElementById('backupModal');
	if (!modal) return;
	modal.classList.add('opacity-0');
	setTimeout(() => modal.classList.add('hidden'), 300);
}

export async function loadBackupsForDb(dbName) {
	const container = document.getElementById('backupListContainer');
	const countEl = document.getElementById('backupCount');
	if (!container) return;

	if (backupFetchController) backupFetchController.abort();
	const controller = new AbortController();
	backupFetchController = controller;

	container.innerHTML = `
		<div class="py-8 text-center text-zinc-400 text-sm">
			<i data-lucide="loader-2" class="w-6 h-6 mx-auto mb-2 animate-spin"></i>
			Loading backups...
		</div>
	`;
	safeCreateIcons(container);

	try {
		const result = await getBackups(dbName, controller.signal);
		if (backupFetchController !== controller || result.status === 'aborted') return;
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
}

export async function triggerManualBackup() {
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
			await loadBackupsForDb(dbName);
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
}

export function restoreBackupConfirm(backupPath, dbName) {
	showConfirmationModal(
		'Restore Backup?',
		`This will replace "${dbName}" with the selected backup. A safety copy will be created before restoration. This action cannot be undone.`,
		async () => {
			try {
				const result = await restoreBackup(backupPath, dbName, true);
				if (result.status === 'success') {
					showToast('Backup restored successfully. Reloading library...', 'success');
					await loadItems();
				} else {
					showToast(`Restore failed: ${result.message}`, 'error');
				}
			} catch (e) {
				showToast(`Restore failed: ${e.message}`, 'error');
			}
		},
		'warning'
	);
}

export function deleteBackupConfirm(dbName, filename) {
	showConfirmationModal(
		'Delete Backup?',
		'Are you sure you want to delete this backup? This cannot be undone.',
		async () => {
			try {
				const result = await deleteBackup(dbName, filename);
				if (result.status === 'success') {
					showToast('Backup deleted', 'success');
					await loadBackupsForDb(dbName);
				} else {
					showToast(`Delete failed: ${result.message}`, 'error');
				}
			} catch (e) {
				showToast(`Delete failed: ${e.message}`, 'error');
			}
		},
		'warning'
	);
}

export async function updateBackupSetting(key, value) {
	currentBackupSettings[key] = value;
	try {
		await saveBackupSettings(currentBackupSettings);
	} catch (e) {
		console.error('Failed to save backup setting:', e);
	}
}

window.openBackupModal = openBackupModal;
window.closeBackupModal = closeBackupModal;
window.loadBackupsForDb = loadBackupsForDb;
window.triggerManualBackup = triggerManualBackup;
window.restoreBackupConfirm = restoreBackupConfirm;
window.deleteBackupConfirm = deleteBackupConfirm;
window.updateBackupSetting = updateBackupSetting;
