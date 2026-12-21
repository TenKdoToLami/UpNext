/**
 * @fileoverview API client service for UpNext backend communication.
 * @module api_service
 */

import { state } from './state.js';
import { showToast } from './toast.js';

async function requestJson(url, options = {}) {
	const response = await fetch(url, options);
	let data = null;
	try {
		data = await response.json();
	} catch {
		data = null;
	}
	if (!response.ok) {
		const message = (data && (data.message || data.error)) || `Request failed (${response.status})`;
		throw new Error(message);
	}
	return data;
}

export async function getDbStatus(probe = false) {
	try {
		return await requestJson(`/api/database/status${probe ? '?probe=1' : ''}`);
	} catch (e) {
		console.error('Failed to fetch DB status:', e);
		return { needsSelection: false, available: [], remoteServers: [] };
	}
}

export async function selectDatabase(target) {
	const payload = typeof target === 'object' && target !== null
		? target
		: { db_name: target };
	try {
		return await requestJson('/api/database/select', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload)
		});
	} catch (e) {
		console.error('Failed to select DB:', e);
		return { status: 'error', message: e.message };
	}
}

export async function testRemoteDatabase(url, api_token) {
	try {
		const payload = api_token ? { url, api_token } : { url };
		return await requestJson('/api/database/remote/test', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload)
		});
	} catch (e) {
		console.error('Failed to test remote DB:', e);
		return { reachable: false, ready: false, message: e.message };
	}
}

export async function addRemoteDatabase({ url, name, remote_db, api_token, connect = true }) {
	try {
		return await requestJson('/api/database/remote/add', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ url, name, remote_db, api_token, connect })
		});
	} catch (e) {
		console.error('Failed to add remote DB:', e);
		return { status: 'error', message: e.message };
	}
}

export async function removeRemoteDatabase(id) {
	try {
		return await requestJson('/api/database/remote/remove', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id })
		});
	} catch (e) {
		console.error('Failed to remove remote DB:', e);
		return { status: 'error', message: e.message };
	}
}

export async function createDatabase(dbName) {
	try {
		return await requestJson('/api/database/create', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ db_name: dbName })
		});
	} catch (e) {
		console.error('Failed to create DB:', e);
		return { status: 'error', message: e.message };
	}
}

export async function deleteDatabase(dbName) {
	try {
		return await requestJson('/api/database/delete', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ db_name: dbName })
		});
	} catch (e) {
		console.error('Failed to delete DB:', e);
		return { status: 'error', message: e.message };
	}
}

export async function getBackups(dbName, signal) {
	try {
		return await requestJson(`/api/backups/${encodeURIComponent(dbName)}`, signal ? { signal } : {});
	} catch (e) {
		if (e.name === 'AbortError') return { status: 'aborted', backups: [] };
		console.error('Failed to fetch backups:', e);
		return { status: 'error', message: e.message, backups: [] };
	}
}

export async function createBackup(dbName) {
	try {
		return await requestJson(`/api/backups/${encodeURIComponent(dbName)}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' }
		});
	} catch (e) {
		console.error('Failed to create backup:', e);
		return { status: 'error', message: e.message };
	}
}

export async function restoreBackup(backupPath, dbName, force = false) {
	try {
		const res = await fetch('/api/backups/restore', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ backup_path: backupPath, db_name: dbName, force })
		});
		const data = await res.json();
		return data;
	} catch (e) {
		console.error('Failed to restore backup:', e);
		return { status: 'error', message: e.message };
	}
}

export async function deleteBackup(dbName, backupFile) {
	try {
		return await requestJson(
			`/api/backups/${encodeURIComponent(dbName)}/${encodeURIComponent(backupFile)}`,
			{ method: 'DELETE' }
		);
	} catch (e) {
		console.error('Failed to delete backup:', e);
		return { status: 'error', message: e.message };
	}
}

export async function getBackupSettings() {
	try {
		return await requestJson('/api/backups/settings');
	} catch (e) {
		console.error('Failed to fetch backup settings:', e);
		return { status: 'error', settings: {} };
	}
}

export async function saveBackupSettings(settings) {
	try {
		return await requestJson('/api/backups/settings', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(settings)
		});
	} catch (e) {
		console.error('Failed to save backup settings:', e);
		return { status: 'error', message: e.message };
	}
}

export async function checkSystemUpdate() {
	try {
		return await requestJson('/api/system/check_update');
	} catch (e) {
		console.error('Failed to check updates:', e);
		return { error: e.message };
	}
}

let _loadItemsController = null;

/**
 * Fetches all library items and tags, updates state, and refreshes the active UI.
 */
export async function loadItems() {
	if (_loadItemsController) _loadItemsController.abort();
	const controller = new AbortController();
	_loadItemsController = controller;

	if (typeof window.showGridLoading === 'function') window.showGridLoading();
	try {
		const [items, tags] = await Promise.all([
			requestJson('/api/items', { signal: controller.signal }),
			requestJson('/api/tags', { signal: controller.signal }).catch((e) => {
				if (e.name !== 'AbortError') console.warn('Failed to fetch tags:', e);
				return state.allTags;
			})
		]);
		if (_loadItemsController !== controller) return;

		state.items = items;
		if (tags && typeof tags === 'object') state.allTags = tags;

		if (typeof window.refreshLibraryUI === 'function') {
			window.refreshLibraryUI();
		}
	} catch (error) {
		if (error.name === 'AbortError') return;
		console.error('Error loading library items:', error);
	} finally {
		if (_loadItemsController === controller) {
			_loadItemsController = null;
			if (typeof window.hideGridLoading === 'function') window.hideGridLoading();
		}
	}
}

/**
 * Deletes a media item by ID after user confirmation.
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function deleteItem(id) {
	return new Promise((resolve) => {
		const performDelete = async () => {
			try {
				await requestJson(`/api/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
				resolve(true);
			} catch (error) {
				console.error('Error deleting item:', error);
				showToast('Failed to delete item. Please try again.', 'error');
				resolve(false);
			}
		};

		if (typeof window.showConfirmationModal === 'function') {
			window.showConfirmationModal(
				'Delete Entry?',
				'Are you sure you want to delete this entry? This action cannot be undone.',
				performDelete,
				'warning',
				() => resolve(false)
			);
		} else {
			if (!confirm('Are you sure you want to delete this entry? This action cannot be undone.')) {
				resolve(false);
				return;
			}
			performDelete();
		}
	});
}

export async function saveItem(formData) {
	return requestJson('/api/items', {
		method: 'POST',
		body: formData
	});
}

export async function saveTag(name, color, description = '') {
	const tagData = await requestJson('/api/tags', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ name, color, description })
	});
	state.allTags[name] = tagData;
	return tagData;
}

export async function renameTag(oldName, newName) {
	if (oldName === newName) return null;
	const newTagData = await requestJson('/api/tags/rename', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ oldName, newName })
	});
	if (state.allTags[oldName]) delete state.allTags[oldName];
	state.allTags[newName] = newTagData;

	state.items.forEach((item) => {
		if (item.tags && item.tags.includes(oldName)) {
			const idx = item.tags.indexOf(oldName);
			if (idx !== -1) {
				if (item.tags.includes(newName)) {
					item.tags.splice(idx, 1);
				} else {
					item.tags[idx] = newName;
				}
			}
		}
	});
	return newTagData;
}

export async function deleteTag(name) {
	await requestJson(`/api/tags/${encodeURIComponent(name)}`, {
		method: 'DELETE'
	});
	if (state.allTags[name]) delete state.allTags[name];
	state.items.forEach((item) => {
		if (item.tags) {
			item.tags = item.tags.filter((t) => t !== name);
		}
	});
}

window.loadItems = loadItems;
