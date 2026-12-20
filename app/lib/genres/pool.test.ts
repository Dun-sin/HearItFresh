import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getGenreArtists: vi.fn() }));

vi.mock('./itunes', () => ({ getGenreArtists: mocks.getGenreArtists }));
vi.mock('../spotify', () => ({
	isPopularArtistByFollowers: () => false,
	resolveArtistsWithFollowers: vi.fn(),
}));
vi.mock('./vectors', () => ({
	GENRE_MIN_SCORE: 0,
	GENRES: [
		{ name: 'shoegaze', family: 'rock', vector: [] },
		{ name: 'trap', family: 'hip hop', vector: [] },
	],
	hasGenreVectors: () => true,
	rankGenres: () => [{ name: 'shoegaze', family: 'rock', score: 0.4 }],
}));

import { fetchGenreArtistGroups } from './pool';

describe('fetchGenreArtistGroups', () => {
	it('falls back to no genre groups when iTunes fails, so generation keeps its related artists', async () => {
		mocks.getGenreArtists.mockRejectedValue(new Error('iTunes down'));

		await expect(
			fetchGenreArtistGroups({
				seeds: [{ clap: [1], mert: null, genre: 'Afrobeats' }],
				ignoreGenre: true,
			}),
		).resolves.toEqual([]);
		expect(mocks.getGenreArtists).toHaveBeenCalledWith('Afrobeats', undefined, { exactGenre: true });
	});
});
