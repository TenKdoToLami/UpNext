import { beforeEach, describe, expect, it, vi } from 'vitest';
import { state } from '../../app/static/js/state.js';
import { canSaveEarly, showStep } from '../../app/static/js/wizard_logic.js';
import { saveEntry } from '../../app/static/js/entry_save.js';

const field = (id, value = '') => `<input id="${id}" value="${value}">`;

describe('wizard "Save now"', () => {
	let saved;

	beforeEach(() => {
		state.isEditMode = false;
		state.maxReachedStep = 1;
		document.body.innerHTML = `
			${field('type', 'Anime')}${field('status', 'Completed')}${field('title', 'Show')}${field('rating', '2')}
			${[3, 4, 9, 10].map((n) => `<div id="step-${n}" class="wizard-step"></div>`).join('')}
			<button id="nextBtn"></button>
			<button id="saveNowBtn">Save now</button>
			<button id="submitBtn">Finish</button>`;
		saved = null;
		globalThis.fetch = vi.fn(async (url, options) => {
			if (options?.method === 'POST') saved = JSON.parse(options.body.get('data'));
			return new Response(JSON.stringify(
				options?.method === 'POST' ? { status: 'success', item: { id: 'x', title: 'Show' } } : []
			));
		});
	});

	const isHidden = (id) => document.getElementById(id).classList.contains('hidden');

	it('appears after the title step and gives way to Finish on the last step', () => {
		showStep(3);
		expect(isHidden('saveNowBtn')).toBe(true);

		showStep(4);
		expect(isHidden('saveNowBtn')).toBe(false);
		expect(isHidden('nextBtn')).toBe(false);
		expect(isHidden('submitBtn')).toBe(true);

		showStep(10);
		expect(isHidden('saveNowBtn')).toBe(true);
		expect(isHidden('submitBtn')).toBe(false);
	});

	it('is not offered without a title', () => {
		document.getElementById('title').value = '  ';
		expect(canSaveEarly(4, false)).toBe(false);
	});

	it('does not save the preset rating when the review step was never reached', async () => {
		showStep(4);
		await saveEntry();
		expect(saved).toMatchObject({ title: 'Show', status: 'Completed', rating: null });
		expect(document.getElementById('saveNowBtn').textContent).toBe('Save now');
		expect(document.getElementById('submitBtn').textContent).toBe('Finish');
	});

	it('keeps the rating once the review step was passed', async () => {
		showStep(9);
		await saveEntry();
		expect(saved.rating).toBe(2);
	});

	it('keeps the rating in edit mode', async () => {
		state.isEditMode = true;
		await saveEntry();
		expect(saved.rating).toBe(2);
	});
});
