import { beforeEach, describe, expect, it, vi } from 'vitest';

const OVERDUE = [1, 2, 3].map((id) => ({ id, date: '2020-01-01', time: null, isTracked: true }));
const ITEM = {
	id: 'a1', type: 'Anime', title: 'Show', status: 'Reading/Watching',
	progress: 'Ep 1/3', episodeCount: 3, lastActivityAt: '2020-01-01T00:00:00'
};

/** Stands in for the read-only server, including its limit on overdue items. */
async function serverFetch(url) {
	const { pathname, searchParams } = new URL(url, window.location.origin);
	const body = pathname === '/api/releases/overdue'
		? { count: OVERDUE.length, items: OVERDUE.slice(0, Number(searchParams.get('limit'))) }
		: [ITEM];
	return new Response(JSON.stringify(body));
}

const post = (url, body) => window.fetch(url, { method: 'POST', body }).then((r) => r.json());

describe('demo_overlay', () => {
	beforeEach(async () => {
		// Newer Node versions shadow jsdom's localStorage with a non-functional global
		const store = new Map();
		vi.stubGlobal('localStorage', {
			getItem: (key) => store.get(key) ?? null,
			setItem: (key, value) => store.set(key, value)
		});
		vi.resetModules();
		window.fetch = serverFetch;
		await import('../../app/static/js/demo_overlay.js');
	});

	it('reports the full overdue count regardless of limit', async () => {
		const data = await (await window.fetch('/api/releases/overdue?limit=1')).json();
		expect(data.count).toBe(3);
		expect(data.items).toHaveLength(1);
	});

	it('updates lastActivityAt on progress but not on plain edits', async () => {
		const form = new FormData();
		form.append('data', JSON.stringify({ ...ITEM, lastActivityAt: undefined, title: 'Typo fixed' }));
		const edited = (await post('/api/items', form)).item;
		expect(edited.title).toBe('Typo fixed');
		expect(edited.lastActivityAt).toBe(ITEM.lastActivityAt);

		const stepped = (await post('/api/items/a1/progress', JSON.stringify({ delta: 1 }))).item;
		expect(stepped.progress).toBe('Ep 2/3');
		expect(stepped.lastActivityAt > ITEM.lastActivityAt).toBe(true);
	});
});
