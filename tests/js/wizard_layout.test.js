import { describe, expect, it } from 'vitest';
import { computeOptimalTileRows } from '../../app/static/js/wizard/form_ui.js';

describe('computeOptimalTileRows', () => {
	it('grows downwards first with balanced row splits for 1..9 items', () => {
		expect(computeOptimalTileRows(1)).toEqual([1]);
		expect(computeOptimalTileRows(2)).toEqual([1, 1]);
		expect(computeOptimalTileRows(3)).toEqual([1, 1, 1]);
		expect(computeOptimalTileRows(4)).toEqual([2, 2]);
		expect(computeOptimalTileRows(5)).toEqual([2, 2, 1]);
		expect(computeOptimalTileRows(6)).toEqual([2, 2, 2]);
		expect(computeOptimalTileRows(7)).toEqual([2, 3, 2]);
		expect(computeOptimalTileRows(8)).toEqual([3, 2, 3]);
		expect(computeOptimalTileRows(9)).toEqual([3, 3, 3]);
	});

	it('handles edge cases and preserves total item counts', () => {
		expect(computeOptimalTileRows(0)).toEqual([]);
		expect(computeOptimalTileRows(-3)).toEqual([]);

		for (let n = 1; n <= 12; n++) {
			const rows = computeOptimalTileRows(n);
			expect(rows.every((c) => c > 0)).toBe(true);
			expect(rows.reduce((sum, c) => sum + c, 0)).toBe(n);
		}
	});
});
