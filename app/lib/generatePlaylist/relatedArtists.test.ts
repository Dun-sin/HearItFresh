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
	LYRIC_SEARCH_CONCURRENCY: 25,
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

const expand = (existing: any = []) =>
	expandWithRelatedArtists({
		seeds: [{ artist: ['seed-artist'] }] as any,
		options: { isNotPopular: false, isDifferent: false } as any,
		seedEmbeddings: [],
		existing,
		history: { ids: new Set(), titles: new Set() } as any,
		provider: 'spotify',
		authCtx: { userId: 'u1' } as any,
		paceBudget: {} as any,
	});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.fetchRelatedArtistPool.mockResolvedValue([ARTISTS]);
	mocks.getEveryAlbum.mockImplementation(async (artists: string[]) => ({
		albums: artists.map((a) => ({ id: `album-${a}` })),
		spare: [],
	}));
	mocks.getAllTracks.mockImplementation(async (albums: { id: string }[]) =>
		albums.map(({ id }) => ({
			id: `track-${id}`,
			name: `Song ${id}`,
			artistName: id,
			albumName: id,
		})),
	);
	mocks.scoreTracks.mockResolvedValue([]);
});

const roundOneAlbumLookups = () => {
	const scoredAt = mocks.scoreTracks.mock.invocationCallOrder[0];
	return mocks.getEveryAlbum.mock.calls.filter(
		(_, i) => mocks.getEveryAlbum.mock.invocationCallOrder[i] < scoredAt,
	) as [string[]][];
};

describe('expandWithRelatedArtists pool top-up', () => {
	it('never fetches more than 120 artists in a round', async () => {
		await expand();

		// 80, then a top-up of 40 more; the pool is still short but the cap is reached
		expect(roundOneAlbumLookups().map(([artists]) => artists.length)).toEqual([80, 40]);
		expect(mocks.scoreTracks.mock.calls[0][0]).toHaveLength(120);
	});

	it("draws on fetched artists' unused releases before fetching new artists", async () => {
		mocks.getEveryAlbum.mockImplementation(async (artists: string[]) => ({
			albums: artists.map((a) => ({ id: `album-${a}` })),
			spare: artists.map((a) =>
				Array.from({ length: 5 }, (_, i) => ({ id: `spare-${a}-${i}` })),
			),
		}));

		await expand();

		expect(roundOneAlbumLookups()).toHaveLength(1);
		const scored = mocks.scoreTracks.mock.calls[0][0] as { name: string }[];
		expect(scored.length).toBeGreaterThan(400);
		const releasesUsed = (artist: string) =>
			scored.filter((t) => t.name.startsWith(`Song spare-${artist}-`)).length;
		expect(releasesUsed('artist-0')).toBeGreaterThan(0);
		expect(releasesUsed('artist-79')).toBeGreaterThan(0);
	});

	it('drops candidates the late DB matches already cover, and keeps those matches', async () => {
		const dbMatch = {
			externalId: 'track-album-artist-0',
			title: 'Song album-artist-1',
			artistName: 'album-artist-1',
		};
		let resolveMatches!: (rows: unknown[]) => void;
		const pending = new Promise((resolve) => (resolveMatches = resolve));

		const result = expand(pending);
		await vi.waitFor(() => expect(mocks.getEveryAlbum).toHaveBeenCalled());
		resolveMatches([dbMatch]);
		const { refs } = await result;

		const scored = mocks.scoreTracks.mock.calls[0][0] as { spotifyId: string }[];
		const ids = scored.map((t) => t.spotifyId);
		expect(ids).not.toContain('track-album-artist-0');
		expect(ids).not.toContain('track-album-artist-1');
		expect(refs).toContainEqual(dbMatch);
	});

	it('still scores what it already fetched when a top-up fails', async () => {
		mocks.getEveryAlbum
			.mockImplementationOnce(async (artists: string[]) => ({
				albums: artists.map((a) => ({ id: `album-${a}` })),
				spare: [],
			}))
			.mockRejectedValueOnce(new Error('spotify down'));

		await expand();

		expect(mocks.scoreTracks.mock.calls[0][0]).toHaveLength(80);
	});
});
