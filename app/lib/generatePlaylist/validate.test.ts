import { describe, expect, it } from 'vitest';

import { validateGenerationRequest } from './validate';
import { NO_SEEDS_OR_THEMES_ERROR } from '../userFacingErrors';

const seeds = (n: number) =>
	Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `Song ${i}`, artist: [`A${i}`] }));

describe('validateGenerationRequest', () => {
	it('accepts 5 to 10 seeds', () => {
		expect(validateGenerationRequest({ seeds: seeds(5), options: {} }).ok).toBe(true);
		expect(validateGenerationRequest({ seeds: seeds(10), options: {} }).ok).toBe(true);
	});

	it('rejects too few or too many seeds', () => {
		for (const n of [4, 11]) {
			expect(validateGenerationRequest({ seeds: seeds(n), options: {} })).toEqual({
				ok: false,
				error: 'Pick 5 to 10 seed songs.',
			});
		}
	});

	it('rejects malformed seeds and unknown themes', () => {
		expect(
			validateGenerationRequest({ seeds: [...seeds(4), { id: '', name: 'x', artist: [] }] }),
		).toMatchObject({ ok: false });
		expect(
			validateGenerationRequest({ seeds: seeds(5), options: { themeFilters: { dancing: 'restrict' } } }),
		).toEqual({ ok: false, error: 'Unknown themes: dancing.' });
	});

	it('allows artist mode with no seeds when a theme is restricted', () => {
		const result = validateGenerationRequest({
			seeds: [],
			options: { themeFilters: { violence: 'restrict' } },
			artistId: 'a1',
			artistName: 'SZA',
		});
		expect(result.ok && result.value.artist).toEqual({ id: 'a1', name: 'SZA' });
	});

	it('explains what artist mode needs when it has neither seeds nor themes', () => {
		expect(
			validateGenerationRequest({ seeds: [], options: {}, artistId: 'a1', artistName: 'SZA' }),
		).toEqual({ ok: false, error: NO_SEEDS_OR_THEMES_ERROR });
	});
});
