/**
 * @fileoverview Local & Remote Server DB Manager, .db Import/Export, Backups,
 * Tag Manager, API Keys, and Theme settings for UpNext Mobile / Android.
 * @module mobile/mobile_databases
 */

import { state, saveUIState } from '../state.js';
import {
	getDbStatus,
	selectDatabase,
	createDatabase,
	deleteDatabase,
	testRemoteDatabase,
	addRemoteDatabase,
	removeRemoteDatabase,
	getBackups,
	createBackup,
	restoreBackup,
	deleteBackup,
	saveTag,
	deleteTag
} from '../api_service.js';
import { escapeHtml, escapeAttr } from '../dom_utils.js';
import {
	openSheet,
	confirmAction,
	mobileToast,
	refreshIcons
} from './mobile_nav_stack.js';

let latestDbStatus = null;
let reloadAllCallback = null;

export function setDatabaseReloadCallback(fn) {
	reloadAllCallback = fn;
}

export async function refreshTopDbPill() {
	const status = await getDbStatus(false);
	latestDbStatus = status;
	const pillText = document.getElementById('mActiveDbLabel');
	const remoteDot = document.getElementById('mRemoteIndicator');
	if (!pillText) return status;

	const activeSource = status.activeSource || { type: 'local', db_name: status.active };
	if (activeSource.type === 'remote') {
		const matched = (status.remoteServers || []).find((s) => s.id === activeSource.id);
		const dbLabel = String(activeSource.remote_db || matched?.remote_db || 'Remote').replace(/\.db$/i, '');
		const srvName = matched?.name || 'Remote';
		pillText.textContent = `${dbLabel} · ${srvName}`;
		remoteDot?.classList.remove('m-hidden');
	} else {
		pillText.textContent = String(status.active || 'library.db').replace(/\.db$/i, '');
		remoteDot?.classList.add('m-hidden');
	}
	return status;
}

export async function openQuickDbSwitcherSheet() {
	openSheet({
		id: 'quick-db-switcher',
		title: 'Switch Library',
		render: async (body, close) => {
			body.innerHTML = '<div class="m-empty">Probing libraries...</div>';
			const status = await getDbStatus(true);
			latestDbStatus = status;
			body.innerHTML = buildLibraryCardsHtml(status);
			wireLibraryCardEvents(body, status, async () => {
				close();
				await reloadAllCallback?.();
			});
			refreshIcons(body);
		}
	});
}

function buildLibraryCardsHtml(status) {
	const available = status.available || [];
	const activeSource = status.activeSource || { type: 'local', db_name: status.active };
	const remoteServers = status.remoteServers || [];
	const canManageRemote = status.canManageRemote !== false;

	const localCards = available.map((dbName) => {
		const isActive = activeSource.type !== 'remote' && dbName === status.active;
		return `
			<div class="m-list-row" style="${isActive ? 'border-color:var(--m-accent);' : ''}">
				<button type="button" data-select-local="${escapeAttr(dbName)}" style="flex:1;min-width:0;display:flex;align-items:center;gap:10px;background:transparent;border:none;padding:2px 0;text-align:left;">
					<div class="m-brand-logo"><i data-lucide="database" style="width:16px;height:16px;color:var(--m-accent);"></i></div>
					<div style="min-width:0;flex:1;">
						<div style="font-size:14px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(dbName.replace(/\.db$/i, ''))}</div>
						<div style="font-size:11px;color:var(--m-text-muted);">Local on-device (${escapeHtml(dbName)})</div>
					</div>
				</button>
				${isActive
					? '<span class="m-chip is-active" style="height:26px;font-size:10px;">Active</span>'
					: (available.length > 1
						? `<button type="button" class="m-icon-btn" style="width:32px;height:32px;color:var(--m-danger);" data-del-local="${escapeAttr(dbName)}" aria-label="Delete database"><i data-lucide="trash-2" style="width:14px;height:14px;"></i></button>`
						: '')
				}
			</div>
		`;
	}).join('');

	const remoteCards = remoteServers.map((srv) => {
		const probe = srv.status || {};
		const dbs = (probe.ready && Array.isArray(probe.availableDbs) && probe.availableDbs.length)
			? probe.availableDbs
			: (srv.remote_db ? [srv.remote_db] : []);
		const serverLabel = srv.name || srv.url;

		if (!probe.ready || dbs.length === 0) {
			return `
				<div class="m-list-row" style="border-color:var(--m-warn);">
					<div style="flex:1;min-width:0;">
						<div style="font-size:13.5px;font-weight:700;">${escapeHtml(serverLabel)}</div>
						<div style="font-size:11px;color:var(--m-warn);">${escapeHtml(probe.message || 'Server unreachable — tap Libraries tab to test')}</div>
					</div>
					${canManageRemote ? `<button type="button" class="m-icon-btn" style="width:32px;height:32px;color:var(--m-danger);" data-unlink-remote="${escapeAttr(srv.id)}" data-unlink-name="${escapeAttr(serverLabel)}"><i data-lucide="unlink" style="width:14px;height:14px;"></i></button>` : ''}
				</div>
			`;
		}

		const activeRemDb = activeSource.remote_db || probe.activeDb || srv.remote_db;
		return dbs.map((dbName) => {
			const isActive = activeSource.type === 'remote' && activeSource.id === srv.id && activeRemDb === dbName;
			return `
				<div class="m-list-row" style="${isActive ? 'border-color:var(--m-accent);' : ''}">
					<button type="button" data-select-remote="${escapeAttr(srv.id)}" data-remote-db="${escapeAttr(dbName)}" style="flex:1;min-width:0;display:flex;align-items:center;gap:10px;background:transparent;border:none;padding:2px 0;text-align:left;">
						<div class="m-brand-logo"><i data-lucide="globe" style="width:16px;height:16px;color:var(--m-accent);"></i></div>
						<div style="min-width:0;flex:1;">
							<div style="font-size:14px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(dbName.replace(/\.db$/i, ''))}</div>
							<div style="font-size:11px;color:var(--m-accent);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Remote • ${escapeHtml(serverLabel)}</div>
						</div>
					</button>
					${isActive
						? '<span class="m-chip is-active" style="height:26px;font-size:10px;">Active</span>'
						: (canManageRemote ? `<button type="button" class="m-icon-btn" style="width:32px;height:32px;" data-unlink-remote="${escapeAttr(srv.id)}" data-unlink-name="${escapeAttr(serverLabel)}" title="Unlink"><i data-lucide="unlink" style="width:13px;height:13px;"></i></button>` : '')
					}
				</div>
			`;
		}).join('');
	}).join('');

	return `
		${status.remoteAlert ? `<div class="m-section" style="border-color:var(--m-warn);font-size:12px;color:var(--m-warn);">${escapeHtml(status.remoteAlert)}</div>` : ''}
		<div class="m-list">${localCards}${remoteCards}</div>
	`;
}

function wireLibraryCardEvents(root, status, onSwitched) {
	root.querySelectorAll('[data-select-local]').forEach((btn) => {
		btn.addEventListener('click', async () => {
			const dbName = btn.dataset.selectLocal;
			const res = await selectDatabase({ db_name: dbName });
			if (res.status === 'success') {
				mobileToast(`Switched to ${dbName}`, 'success');
				await onSwitched?.();
			} else {
				mobileToast(res.message || 'Could not switch database', 'error');
			}
		});
	});

	root.querySelectorAll('[data-select-remote]').forEach((btn) => {
		btn.addEventListener('click', async () => {
			const remoteId = btn.dataset.selectRemote;
			const remoteDb = btn.dataset.remoteDb;
			const res = await selectDatabase({ source_type: 'remote', remote_id: remoteId, remote_db: remoteDb });
			if (res.status === 'success') {
				mobileToast(`Connected to ${remoteDb}`, 'success');
				await onSwitched?.();
			} else {
				mobileToast(res.message || 'Remote connection failed', 'error');
			}
		});
	});

	root.querySelectorAll('[data-del-local]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const dbName = btn.dataset.delLocal;
			confirmAction({
				title: 'Delete Local Database?',
				message: `Delete "${dbName}" permanently from this device?`,
				confirmLabel: 'Delete',
				danger: true,
				onConfirm: async () => {
					const res = await deleteDatabase(dbName);
					if (res.status === 'success') {
						mobileToast(`Deleted ${dbName}`, 'success');
						await renderSystemTab();
					} else {
						mobileToast(res.message || 'Delete failed', 'error');
					}
				}
			});
		});
	});

	root.querySelectorAll('[data-unlink-remote]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const id = btn.dataset.unlinkRemote;
			const label = btn.dataset.unlinkName;
			confirmAction({
				title: 'Unlink Remote Server?',
				message: `Unlink "${label}" from this device? Remote data will not be deleted.`,
				confirmLabel: 'Unlink',
				danger: true,
				onConfirm: async () => {
					const res = await removeRemoteDatabase(id);
					if (res.status === 'success') {
						mobileToast('Unlinked remote server', 'success');
						await onSwitched?.();
						await renderSystemTab();
					} else {
						mobileToast(res.message || 'Unlink failed', 'error');
					}
				}
			});
		});
	});
}

export async function renderSystemTab() {
	const container = document.getElementById('mTabSystem');
	if (!container) return;
	container.innerHTML = '<div class="m-empty">Loading databases &amp; settings...</div>';

	const status = await getDbStatus(true);
	latestDbStatus = status;
	const canManageLocal = status.canManageRemote !== false;
	const isDark = document.documentElement.classList.contains('dark');
	const activeDbForBackups = status.activeSource?.type === 'remote'
		? (status.activeSource.remote_db || 'library.db')
		: (status.active || 'library.db');

	container.innerHTML = `
		<div style="font-size:18px;font-weight:800;margin-bottom:12px;">Libraries &amp; System</div>

		<div class="m-section">
			<div class="m-section-title">
				<span>Local &amp; Remote Databases</span>
			</div>
			${buildLibraryCardsHtml(status)}
			${canManageLocal ? `
				<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:11px;">
					<button type="button" id="mNewLocalDbBtn" class="m-btn">
						<i data-lucide="plus" style="width:15px;height:15px;"></i>
						<span>New Local DB</span>
					</button>
					<button type="button" id="mLinkRemoteBtn" class="m-btn m-btn-primary">
						<i data-lucide="globe" style="width:15px;height:15px;"></i>
						<span>Link Server</span>
					</button>
				</div>
				<label class="m-btn m-btn-block" style="margin-top:8px;cursor:pointer;">
					<i data-lucide="folder-input" style="width:15px;height:15px;"></i>
					<span>Import .db File from Device</span>
					<input type="file" id="mImportDbFile" accept=".db,application/x-sqlite3,application/octet-stream" class="m-hidden">
				</label>
			` : ''}
		</div>

		<div class="m-section">
			<div class="m-section-title">Backups &amp; Exports</div>
			<button type="button" id="mOpenBackupsBtn" class="m-btn m-btn-block" style="margin-bottom:8px;">
				<i data-lucide="archive" style="width:15px;height:15px;"></i>
				<span>Manage Backups (${escapeHtml(activeDbForBackups)})</span>
			</button>
			<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">
				<a href="/api/export?format=db" class="m-btn" style="text-decoration:none;">.db File</a>
				<a href="/api/export?format=json_pure" class="m-btn" style="text-decoration:none;">JSON</a>
				<a href="/api/export?format=csv" class="m-btn" style="text-decoration:none;">CSV</a>
			</div>
		</div>

		<div class="m-section">
			<div class="m-section-title">Appearance &amp; Organization</div>
			<div class="m-row-2" style="margin-bottom:8px;">
				<button type="button" id="mToggleThemeBtn" class="m-btn">
					<i data-lucide="${isDark ? 'sun' : 'moon'}" style="width:15px;height:15px;"></i>
					<span>${isDark ? 'Light Theme' : 'Dark Theme'}</span>
				</button>
				<button type="button" id="mOpenTagsBtn" class="m-btn">
					<i data-lucide="tags" style="width:15px;height:15px;"></i>
					<span>Manage Tags</span>
				</button>
			</div>
			<button type="button" id="mOpenApiKeysBtn" class="m-btn m-btn-block">
				<i data-lucide="key" style="width:15px;height:15px;"></i>
				<span>External API Keys (TMDB / Books / Comics)</span>
			</button>
			${!window.UPNEXT_IS_ANDROID ? `
				<a href="/?view=desktop" class="m-btn m-btn-block" style="margin-top:8px;text-decoration:none;">
					<i data-lucide="monitor" style="width:15px;height:15px;"></i>
					<span>Open Classic Desktop View</span>
				</a>
			` : ''}
		</div>

		<div style="text-align:center;font-size:11.5px;color:var(--m-text-faint);padding:6px 0;">
			UpNext v${escapeHtml(window.UPNEXT_VERSION || '2.0.0')}${window.UPNEXT_IS_ANDROID ? ' · Standalone Android App' : ' · Mobile Touch Shell'}
		</div>
	`;

	wireLibraryCardEvents(container, status, async () => {
		await reloadAllCallback?.();
		await renderSystemTab();
	});

	container.querySelector('#mNewLocalDbBtn')?.addEventListener('click', openCreateDbSheet);
	container.querySelector('#mLinkRemoteBtn')?.addEventListener('click', openLinkRemoteSheet);
	container.querySelector('#mOpenBackupsBtn')?.addEventListener('click', () => openBackupsSheet(activeDbForBackups));
	container.querySelector('#mOpenTagsBtn')?.addEventListener('click', openTagManagerSheet);
	container.querySelector('#mOpenApiKeysBtn')?.addEventListener('click', openApiKeysSheet);

	container.querySelector('#mImportDbFile')?.addEventListener('change', async (e) => {
		const file = e.target.files?.[0];
		if (!file) return;
		const fd = new FormData();
		fd.append('file', file);
		fd.append('select', '1');
		try {
			const resp = await fetch('/api/database/import', { method: 'POST', body: fd });
			const data = await resp.json();
			if (!resp.ok || data.status !== 'success') {
				throw new Error(data.message || 'Import failed');
			}
			mobileToast(`Imported ${data.db_name}`, 'success');
			await reloadAllCallback?.();
			await renderSystemTab();
		} catch (err) {
			mobileToast(err.message || 'Could not import .db file', 'error');
		}
	});

	container.querySelector('#mToggleThemeBtn')?.addEventListener('click', () => {
		const nextDark = !document.documentElement.classList.contains('dark');
		document.documentElement.classList.toggle('dark', nextDark);
		saveUIState('theme', nextDark ? 'dark' : 'light');
		renderSystemTab();
	});

	refreshIcons(container);
}

function openCreateDbSheet() {
	openSheet({
		id: 'create-db-sheet',
		title: 'New Local Database',
		render: (body, close) => {
			body.innerHTML = `
				<form id="mCreateDbForm">
					<div class="m-field">
						<label for="mNewDbName">Database Name</label>
						<input id="mNewDbName" class="m-input" placeholder="e.g. anime_vault" pattern="[A-Za-z0-9_-]{1,64}" required>
					</div>
					<button type="submit" class="m-btn m-btn-primary m-btn-block">Create &amp; Switch</button>
				</form>
			`;
			body.querySelector('#mCreateDbForm')?.addEventListener('submit', async (e) => {
				e.preventDefault();
				const name = body.querySelector('#mNewDbName').value.trim();
				const res = await createDatabase(name);
				if (res.status === 'success') {
					await selectDatabase({ db_name: res.db_name || `${name.replace(/\.db$/i, '')}.db` });
					close();
					mobileToast('Created local database', 'success');
					await reloadAllCallback?.();
					await renderSystemTab();
				} else {
					mobileToast(res.message || 'Failed to create database', 'error');
				}
			});
		}
	});
}

function openLinkRemoteSheet() {
	openSheet({
		id: 'link-remote-sheet',
		title: 'Link Remote UpNext Server',
		render: (body, close) => {
			body.innerHTML = `
				<div class="m-field">
					<label for="mRemUrl">Server URL (Tailscale / LAN / HTTPS) *</label>
					<input id="mRemUrl" class="m-input" placeholder="http://100.x.y.z:5000" required>
				</div>
				<div class="m-field">
					<label for="mRemName">Display Label (optional)</label>
					<input id="mRemName" class="m-input" placeholder="Home Server">
				</div>
				<div id="mRemTargetWrap" class="m-field m-hidden">
					<label for="mRemDbSelect">Remote Database</label>
					<select id="mRemDbSelect" class="m-select"></select>
				</div>
				<div id="mRemProbeStatus" style="font-size:12.5px;margin-bottom:11px;color:var(--m-text-muted);"></div>
				<div class="m-row-2">
					<button type="button" id="mTestRemBtn" class="m-btn">Test Connection</button>
					<button type="button" id="mConnectRemBtn" class="m-btn m-btn-primary">Link &amp; Connect</button>
				</div>
			`;

			const statusEl = body.querySelector('#mRemProbeStatus');
			const targetWrap = body.querySelector('#mRemTargetWrap');
			const targetSel = body.querySelector('#mRemDbSelect');

			body.querySelector('#mTestRemBtn')?.addEventListener('click', async () => {
				const url = body.querySelector('#mRemUrl').value.trim();
				if (!url) return;
				statusEl.textContent = 'Testing handshake...';
				const probe = await testRemoteDatabase(url);
				if (probe.ready) {
					statusEl.style.color = 'var(--m-success)';
					statusEl.textContent = `Ready (v${probe.remoteAppVersion || '?'}) · R/W OK · Schema compatible`;
					if (Array.isArray(probe.availableDbs) && probe.availableDbs.length) {
						targetSel.innerHTML = probe.availableDbs.map((d) => `<option value="${escapeAttr(d)}" ${d === probe.activeDb ? 'selected' : ''}>${escapeHtml(d)}</option>`).join('');
						targetWrap.classList.remove('m-hidden');
					}
				} else {
					statusEl.style.color = 'var(--m-danger)';
					statusEl.textContent = probe.message || 'Server failed verification';
				}
			});

			body.querySelector('#mConnectRemBtn')?.addEventListener('click', async () => {
				const url = body.querySelector('#mRemUrl').value.trim();
				const name = body.querySelector('#mRemName').value.trim();
				const remote_db = !targetWrap.classList.contains('m-hidden') ? targetSel.value : undefined;
				if (!url) {
					mobileToast('Enter a server URL', 'error');
					return;
				}
				const res = await addRemoteDatabase({ url, name, remote_db, connect: true });
				if (res.status === 'success') {
					close();
					mobileToast(res.message || 'Remote server linked!', 'success');
					await reloadAllCallback?.();
					await renderSystemTab();
				} else {
					statusEl.style.color = 'var(--m-danger)';
					statusEl.textContent = res.message || 'Could not link server';
				}
			});
		}
	});
}

function openBackupsSheet(dbName) {
	openSheet({
		id: 'backups-sheet',
		title: `Backups · ${dbName}`,
		render: async (body) => {
			const renderList = async () => {
				body.innerHTML = '<div class="m-empty">Loading backups...</div>';
				const res = await getBackups(dbName);
				const list = res.backups || [];
				body.innerHTML = `
					<button type="button" id="mCreateBackupNow" class="m-btn m-btn-primary m-btn-block" style="margin-bottom:12px;">
						<i data-lucide="plus" style="width:15px;height:15px;"></i>
						<span>Create Snapshot Backup Now</span>
					</button>
					${list.length === 0 ? '<div class="m-empty">No backups created yet for this library.</div>' : `
						<div class="m-list">
							${list.map((b) => `
								<div class="m-list-row">
									<div class="m-list-info">
										<div class="m-list-title" style="font-size:13px;">${escapeHtml(b.filename)}</div>
										<div class="m-list-meta">${escapeHtml([b.created_at || b.date || '', b.size_mb ? `${b.size_mb} MB` : ''].filter(Boolean).join(' · '))}</div>
									</div>
									<button type="button" class="m-btn" style="min-height:32px;padding:0 10px;font-size:12px;" data-restore-path="${escapeAttr(b.path || b.filename)}">Restore</button>
									<button type="button" class="m-icon-btn" style="width:32px;height:32px;color:var(--m-danger);" data-del-bkp="${escapeAttr(b.filename)}">
										<i data-lucide="trash-2" style="width:14px;height:14px;"></i>
									</button>
								</div>
							`).join('')}
						</div>
					`}
				`;
				body.querySelector('#mCreateBackupNow')?.addEventListener('click', async () => {
					const created = await createBackup(dbName);
					if (created.status === 'success') {
						mobileToast('Backup created', 'success');
						await renderList();
					} else {
						mobileToast(created.message || 'Backup failed', 'error');
					}
				});
				body.querySelectorAll('[data-restore-path]').forEach((btn) => {
					btn.addEventListener('click', () => {
						confirmAction({
							title: 'Restore Backup?',
							message: `Overwrite "${dbName}" with this backup snapshot?`,
							confirmLabel: 'Restore',
							danger: true,
							onConfirm: async () => {
								const r = await restoreBackup(btn.dataset.restorePath, dbName, true);
								if (r.status === 'success') {
									mobileToast('Backup restored!', 'success');
									await reloadAllCallback?.();
									await renderList();
								} else {
									mobileToast(r.message || 'Restore failed', 'error');
								}
							}
						});
					});
				});
				body.querySelectorAll('[data-del-bkp]').forEach((btn) => {
					btn.addEventListener('click', async () => {
						const r = await deleteBackup(dbName, btn.dataset.delBkp);
						if (r.status === 'success') {
							mobileToast('Backup deleted', 'success');
							await renderList();
						}
					});
				});
				refreshIcons(body);
			};
			await renderList();
		}
	});
}

function openTagManagerSheet() {
	openSheet({
		id: 'tags-sheet',
		title: 'Manage Tags',
		render: (body) => {
			const renderTags = () => {
				const tags = Object.values(state.allTags || {});
				body.innerHTML = `
					<form id="mTagForm" style="display:flex;gap:8px;margin-bottom:12px;">
						<input id="mTagName" class="m-input" placeholder="New tag name" required>
						<input id="mTagColor" type="color" value="#6366f1" style="width:44px;height:42px;border:none;border-radius:10px;background:transparent;padding:0;flex-shrink:0;">
						<button type="submit" class="m-btn m-btn-primary" style="flex-shrink:0;">Save</button>
					</form>
					<div class="m-list">
						${tags.length === 0 ? '<div class="m-empty">No custom tags yet.</div>' : tags.map((t) => `
							<div class="m-list-row">
								<span style="width:14px;height:14px;border-radius:50%;background:${escapeAttr(t.color || '#6366f1')};flex-shrink:0;"></span>
								<div class="m-list-info"><div class="m-list-title">${escapeHtml(t.name)}</div></div>
								<button type="button" class="m-icon-btn" style="width:32px;height:32px;color:var(--m-danger);" data-del-tag="${escapeAttr(t.name)}">
									<i data-lucide="trash-2" style="width:14px;height:14px;"></i>
								</button>
							</div>
						`).join('')}
					</div>
				`;
				body.querySelector('#mTagForm')?.addEventListener('submit', async (e) => {
					e.preventDefault();
					try {
						await saveTag(body.querySelector('#mTagName').value.trim(), body.querySelector('#mTagColor').value);
						mobileToast('Tag saved', 'success');
						renderTags();
					} catch (err) {
						mobileToast(err.message || 'Could not save tag', 'error');
					}
				});
				body.querySelectorAll('[data-del-tag]').forEach((btn) => {
					btn.addEventListener('click', async () => {
						await deleteTag(btn.dataset.delTag);
						renderTags();
					});
				});
				refreshIcons(body);
			};
			renderTags();
		}
	});
}

function openApiKeysSheet() {
	openSheet({
		id: 'apikeys-sheet',
		title: 'External Provider API Keys',
		render: async (body, close) => {
			let configured = {};
			try {
				const cfg = await (await fetch('/api/config')).json();
				configured = cfg.apiKeys || {};
			} catch {
				// Ignore
			}
			body.innerHTML = `
				<p style="font-size:12.5px;color:var(--m-text-muted);margin-top:0;">
					AniList, TVMaze, MangaDex, and OpenLibrary work out-of-the-box without keys. Add optional keys below for TMDB, Google Books, or Comic Vine.
				</p>
				<form id="mKeysForm">
					<div class="m-field">
						<label for="mKeyTmdb">TMDB API Key ${configured.tmdb ? '(Configured)' : ''}</label>
						<input id="mKeyTmdb" type="password" class="m-input" placeholder="Leave blank to keep existing">
					</div>
					<div class="m-field">
						<label for="mKeyGbooks">Google Books API Key ${configured.googlebooks ? '(Configured)' : ''}</label>
						<input id="mKeyGbooks" type="password" class="m-input" placeholder="Leave blank to keep existing">
					</div>
					<div class="m-field">
						<label for="mKeyCvine">Comic Vine API Key ${configured.comicvine ? '(Configured)' : ''}</label>
						<input id="mKeyCvine" type="password" class="m-input" placeholder="Leave blank to keep existing">
					</div>
					<button type="submit" class="m-btn m-btn-primary m-btn-block">Save Keys</button>
				</form>
			`;
			body.querySelector('#mKeysForm')?.addEventListener('submit', async (e) => {
				e.preventDefault();
				const updates = {};
				const tmdb = body.querySelector('#mKeyTmdb').value.trim();
				const gbooks = body.querySelector('#mKeyGbooks').value.trim();
				const cvine = body.querySelector('#mKeyCvine').value.trim();
				if (tmdb) updates.tmdb = tmdb;
				if (gbooks) updates.googlebooks = gbooks;
				if (cvine) updates.comicvine = cvine;
				const resp = await fetch('/api/external/update-key', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(updates)
				});
				if (resp.ok) {
					close();
					mobileToast('API keys updated', 'success');
				} else {
					mobileToast('Could not save API keys', 'error');
				}
			});
		}
	});
}
