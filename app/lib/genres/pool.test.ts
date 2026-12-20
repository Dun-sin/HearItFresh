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
	// each "clap" vector lists the genre names CLAP ranks first for that seed
	rankGenres: (clap: string[]) => clap.map((name) => ({ name, family: 'x', score: 0.4 })),
}));

import { fetchGenreArtistGroups, pickClapGenres } from './pool';

describe('pickClapGenres', () => {
	it('keeps only guesses two seeds agree on, never its usual wrong ones', () => {
		const seeds = [
			['k-pop', 'shoegaze'],
			['k-pop', 'shoegaze'],
			['post-punk', 'dream pop'],
		] as unknown as number[][];

		expect(pickClapGenres(seeds)).toEqual(['shoegaze']);
	});
});

describe('fetchGenreArtistGroups', () => {
	it('falls back to no genre groups when iTunes fails, so generation keeps its related artists', async () => {
		mocks.getGenreArtists.mockRejectedValue(new Error('iTunes down'));

		await expect(
			fetchGenreArtistGroups({
				seeds: [{ clap: ['shoegaze'] as unknown as number[], mert: null, genre: 'Afrobeats' }],
				ignoreGenre: true,
			}),
		).resolves.toEqual([]);
		expect(mocks.getGenreArtists).toHaveBeenCalledWith('Afrobeats', undefined, { exactGenre: true });
	});
});
