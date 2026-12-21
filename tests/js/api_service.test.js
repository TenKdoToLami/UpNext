import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createBackup,
	getBackups,
	getDbStatus,
	loadItems,
	selectDatabase
} from '../../app/static/js/api_service.js';
import { state } from '../../app/static/js/state.js';

function mockJsonResponse(body, { ok = true, status = 200 } = {}) {
	return Promise.resolve({
		ok,
		status,
		json: () => Promise.resolve(body)
	});
}

describe('api_service', () => {
	const originalFetch = global.fetch;

	beforeEach(() => {
		state.items = [];
		state.allTags = {};
		window.showGridLoading = vi.fn();
		window.hideGridLoading = vi.fn();
		window.refreshLibraryUI = vi.fn();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.spyOn(console, 'warn').mockImplementation(() => {});
	});

	afterEach(() => {
		global.fetch = originalFetch;
		vi.restoreAllMocks();
	});

	it('getDbStatus queries probe flag and falls back on network failure', async () => {
		global.fetch = vi.fn(() => mockJsonResponse({ active: 'main.db', available: ['main.db'] }));
		const res = await getDbStatus(true);
		expect(global.fetch).toHaveBeenCalledWith('/api/database/status?probe=1', {});
		expect(res.active).toBe('main.db');

		global.fetch = vi.fn(() => mockJsonResponse({ message: 'offline' }, { ok: false, status: 503 }));
		const fallback = await getDbStatus();
		expect(fallback).toEqual({ needsSelection: false, available: [], remoteServers: [] });
	});

	it('selectDatabase posts normalized object or db_name payload', async () => {
		global.fetch = vi.fn(() => mockJsonResponse({ status: 'success' }));
		await selectDatabase('vault.db');
		expect(global.fetch).toHaveBeenCalledWith('/api/database/select', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ db_name: 'vault.db' })
		});

		await selectDatabase({ remote_id: 'r1', remote_db: 'shared.db' });
		expect(global.fetch).toHaveBeenCalledWith('/api/database/select', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ remote_id: 'r1', remote_db: 'shared.db' })
		});
	});

	it('getBackups handles AbortError gracefully without logging an error', async () => {
		const abortErr = new Error('aborted');
		abortErr.name = 'AbortError';
		global.fetch = vi.fn(() => Promise.reject(abortErr));
		const res = await getBackups('main.db');
		expect(res).toEqual({ status: 'aborted', backups: [] });
	});

	it('createBackup encodes dbName and returns error shape on HTTP failure', async () => {
		global.fetch = vi.fn(() => mockJsonResponse({ status: 'success', backup: { filename: 'b.db' } }));
		const ok = await createBackup('my lib.db');
		expect(global.fetch).toHaveBeenCalledWith('/api/backups/my%20lib.db', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' }
		});
		expect(ok.status).toBe('success');

		global.fetch = vi.fn(() => mockJsonResponse({ message: 'Disk full' }, { ok: false, status: 500 }));
		const fail = await createBackup('main.db');
		expect(fail).toEqual({ status: 'error', message: 'Disk full' });
	});

	it('loadItems populates state and refreshes UI while calling loading hooks', async () => {
		global.fetch = vi.fn((url) => {
			if (url === '/api/items') return mockJsonResponse([{ id: '1', title: 'Dune' }]);
			if (url === '/api/tags') return mockJsonResponse({ sci: { color: '#fff' } });
			return mockJsonResponse({});
		});

		await loadItems();
		expect(window.showGridLoading).toHaveBeenCalledTimes(1);
		expect(window.hideGridLoading).toHaveBeenCalledTimes(1);
		expect(window.refreshLibraryUI).toHaveBeenCalledTimes(1);
		expect(state.items).toEqual([{ id: '1', title: 'Dune' }]);
		expect(state.allTags).toEqual({ sci: { color: '#fff' } });
	});
});
