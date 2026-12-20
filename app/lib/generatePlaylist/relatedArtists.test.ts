import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	fetchRelatedArtistPool: vi.fn(),
	getEveryAlbum: vi.fn(),
	getAllTracks: vi.fn(),
	scoreTracks: vi.fn(),
}));

vi.mock('../helpers', () => ({
	fetchRelatedArtistPool: mocks.fetchRelatedArtistPool,
	getEveryAlbum: mocks.getEveryAlbum,
	getAllTracks: mocks.getAllTracks,
	artistNameOf: (a: string) => a,
	pickRelatedArtists: (pool: string[][][], excluded: string[], max = 80) =>
		pool.flat(2).filter((a) => !excluded.includes(a)).slice(0, max),
}));
vi.mock('../genres/pool', () => ({ fetchGenreArtistGroups: async () => [] }));
vi.mock('./shared', () => ({
	PLAYLIST_SIZE: 100,
	RESOLVE_HEADROOM: 20,
	LYRIC_SCORING_CONCURRENCY: 25,
	createAbortGuard: () => () => {},
	fillableCount: (refs: unknown[]) => refs.length,
	scoreTracks: mocks.scoreTracks,
	selectForResolve: () => [],
	resolveSpotifyTracksToRefs: async () => ({ refs: [], quotaExhausted: false }),
	titleKey: (title: string, artist: string) => `${title}|${artist}`,
}));
vi.mock('../spotify', () => ({
	getSpotifyStats: () => ({ calls: 0, rateLimited: 0, failed: 0 }),
}));
vi.mock('../audio/similarity', () => ({ hasSoundMix: () => false }));

import { expandWithRelatedArtists } from './relatedArtists';

const ARTISTS = Array.from({ length: 400 }, (_, i) => `artist-${i}`);

const expand = () =>
	expandWithRelatedArtists({
		seeds: [{ artist: ['seed-artist'] }] as any,
		options: { isNotPopular: false, isDifferent: false } as any,
		seedEmbeddings: [],
		existing: [],
		history: { ids: new Set(), titles: new Set() } as any,
		provider: 'spotify',
		authCtx: { userId: 'u1' } as any,
		paceBudget: {} as any,
	});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.fetchRelatedArtistPool.mockResolvedValue([ARTISTS]);
	mocks.getEveryAlbum.mockImplementation(async (artists: string[]) =>
		artists.map((a) => `album-${a}`),
	);
	mocks.getAllTracks.mockImplementation(async (albums: string[]) =>
		albums.map((album) => ({
			id: `track-${album}`,
			name: `Song ${album}`,
			artistName: album,
			albumName: album,
		})),
	);
	mocks.scoreTracks.mockResolvedValue([]);
});

describe('expandWithRelatedArtists pool top-up', () => {
	it('tops the pool up before scoring, in one scoring pass per round', async () => {
		await expand();

		// 80 + 200 + 120 (pool runs dry) = 400, all scored together in round 1
		expect(mocks.getEveryAlbum).toHaveBeenCalledTimes(3);
		expect(mocks.scoreTracks.mock.calls[0][0]).toHaveLength(400);
	});

	it('still scores what it already fetched when a top-up fails', async () => {
		mocks.getEveryAlbum
			.mockImplementationOnce(async (artists: string[]) =>
				artists.map((a) => `album-${a}`),
			)
			.mockRejectedValueOnce(new Error('spotify down'));

		await expand();

		expect(mocks.scoreTracks.mock.calls[0][0]).toHaveLength(80);
	});
});
