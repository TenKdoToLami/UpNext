import { describe, expect, it } from 'vitest';
import { toggleMultiSelectValue } from '../../app/static/js/ui_controls.js';

describe('toggleMultiSelectValue', () => {
	it('replaces the list with the clicked value in single-select mode', () => {
		expect(toggleMultiSelectValue(['All'], 'Book', 5, false)).toEqual(['Book']);
		expect(toggleMultiSelectValue(['Book'], 'Anime', 5, false)).toEqual(['Anime']);
		expect(toggleMultiSelectValue(['Book'], 'All', 5, false)).toEqual(['All']);
	});

	it('resets to All when All is clicked in multi-select mode', () => {
		expect(toggleMultiSelectValue(['Book', 'Anime'], 'All', 5, true)).toEqual(['All']);
	});

	it('adds and removes items cleanly in multi-select mode', () => {
		expect(toggleMultiSelectValue(['All'], 'Book', 5, true)).toEqual(['Book']);
		expect(toggleMultiSelectValue(['Book'], 'Anime', 5, true)).toEqual(['Book', 'Anime']);
		expect(toggleMultiSelectValue(['Book', 'Anime'], 'Book', 5, true)).toEqual(['Anime']);
	});

	it('collapses back to All when removing the last item or selecting all items', () => {
		expect(toggleMultiSelectValue(['Book'], 'Book', 5, true)).toEqual(['All']);
		expect(toggleMultiSelectValue(['Book', 'Anime'], 'Manga', 3, true)).toEqual(['All']);
	});
});
