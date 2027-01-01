import { beforeEach, describe, expect, it, vi } from 'vitest';
import { state } from '../../app/static/js/state.js';
import { canStepProgress, renderStepProgressButton } from '../../app/static/js/format_utils.js';
import { generateCardHtml } from '../../app/static/js/card_renderer.js';
import '../../app/static/js/quick_progress.js';

const watching = (progress) => ({ id: 'a1', title: 'Show', type: 'Anime', status: 'Reading/Watching', progress });

describe('canStepProgress', () => {
	it('accepts in-progress items with a single counter', () => {
		for (const progress of ['Ep 8/12', 'Ch 42', '34h', '15', '95 / 180 pages']) {
			expect(canStepProgress(watching(progress)), progress).toBe(true);
		}
	});

	it('rejects empty, finished, or ambiguous progress', () => {
		for (const progress of ['', undefined, 'halfway', 'Ep 12/12', 'S2 E5', 'Vol 3 Ch 18', '12.5']) {
			expect(canStepProgress(watching(progress)), String(progress)).toBe(false);
		}
	});

	it('rejects items that are not in progress', () => {
		for (const status of ['Planning', 'Completed', 'Dropped', 'On Hold', 'Anticipating']) {
			expect(canStepProgress({ ...watching('Ep 1/12'), status }), status).toBe(false);
		}
	});

	it('labels the button and escapes the title', () => {
		const html = renderStepProgressButton({ ...watching('Ep 1/12'), title: '"><b>x' });
		expect(html).toContain('aria-label="Add 1 to progress of');
		expect(html).not.toContain('<b>');
	});
});

describe('stepProgress', () => {
	let item;

	beforeEach(() => {
		item = watching('Ep 10/12');
		state.items = [item];
		state.viewMode = 'grid';
		state.showDetails = false;
		state.appSettings.hiddenFields = [];
		globalThis.CSS ??= {};
		CSS.escape ??= (value) => value;
		window.openDetail = vi.fn();
		document.body.innerHTML = `<div id="gridContainer">${generateCardHtml(item)}</div>`;
	});

	const button = () => document.querySelector('[data-step-progress-id]');
	const respondWith = (changes) => vi.fn(async () => new Response(
		JSON.stringify({ status: 'success', item: { ...item, ...changes } })
	));

	it('hides the button when the progress field is hidden', () => {
		state.appSettings.hiddenFields = ['progress'];
		expect(generateCardHtml(item)).not.toContain('data-step-progress-id');
	});

	it('sends one request for repeated clicks and updates the card without opening it', async () => {
		globalThis.fetch = respondWith({ progress: 'Ep 11/12' });
		button().click();
		button().click();
		await vi.waitFor(() => expect(item.progress).toBe('Ep 11/12'));

		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch.mock.calls[0][0]).toBe('/api/items/a1/progress');
		expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ delta: 1 });
		expect(document.getElementById('gridContainer').textContent).toContain('Ep 11/12');
		expect(window.openDetail).not.toHaveBeenCalled();
	});

	it('removes the button once the item is completed', async () => {
		globalThis.fetch = respondWith({ progress: 'Ep 12/12', status: 'Completed' });
		button().click();
		await vi.waitFor(() => expect(item.status).toBe('Completed'));
		expect(button()).toBeNull();
	});

	it('keeps the old progress and allows a retry after a failure', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		globalThis.fetch = vi.fn(async () => new Response('{}', { status: 500 }));
		button().click();
		await vi.waitFor(() => expect(button().getAttribute('aria-busy')).toBe('false'));
		expect(item.progress).toBe('Ep 10/12');

		globalThis.fetch = respondWith({ progress: 'Ep 11/12' });
		button().click();
		await vi.waitFor(() => expect(item.progress).toBe('Ep 11/12'));
	});
});
