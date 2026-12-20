import { beforeEach, describe, expect, it, vi } from 'vitest';
import pLimit from 'p-limit';

const mocks = vi.hoisted(() => ({
	getCachedYoutubeIds: vi.fn(),
	filterUnclaimedYoutubeIds: vi.fn(),
	cacheYoutubeIdForSpotifyId: vi.fn(),
	processSong: vi.fn(),
	syncAudioFeatures: vi.fn(),
	earliestReleaseYears: vi.fn(),
	recordCandidateYears: vi.fn(),
	searchTrackVideo: vi.fn(),
	getSong: vi.fn(),
	getSongEmbeddings: vi.fn(),
	syncAudioEmbeddings: vi.fn(),
}));

vi.mock('../db', () => ({
	getSong: mocks.getSong,
	getSongEmbeddings: mocks.getSongEmbeddings,
	getCachedYoutubeIds: mocks.getCachedYoutubeIds,
	filterUnclaimedYoutubeIds: mocks.filterUnclaimedYoutubeIds,
	cacheYoutubeIdForSpotifyId: mocks.cacheYoutubeIdForSpotifyId,
}));
vi.mock('../processSong', () => ({ processSong: mocks.processSong }));
vi.mock('../themes/persist', () => ({ syncSongThemes: vi.fn() }));
vi.mock('../pace/persist', () => ({ syncAudioFeatures: mocks.syncAudioFeatures }));
vi.mock('../releaseYear/persist', () => ({
	earliestReleaseYears: mocks.earliestReleaseYears,
	recordCandidateYears: mocks.recordCandidateYears,
}));
vi.mock('../providers', () => ({
	getProvider: () => ({ searchTrackVideo: mocks.searchTrackVideo }),
}));
vi.mock('../audio/persist', async (importOriginal) => ({
	...(await importOriginal<typeof import('../audio/persist')>()),
	syncAudioEmbeddings: mocks.syncAudioEmbeddings,
	fillMissingGenres: vi.fn(),
}));

import {
	PLAYLIST_SIZE,
	fillableCount,
	finalizeTracks,
	prepareSeedEmbeddings,
	resolveSpotifyTracksToRefs,
	scoreTracks,
	type RankedRef,
} from './shared';
import type { AudioEmbeddableRow } from '../audio/persist';
import { YOUTUBE_QUOTA_EXHAUSTED_ERROR } from '../userFacingErrors';

const ref = (id: string, maxScore: number, extra: Partial<RankedRef> = {}): RankedRef => ({
	provider: 'spotify',
	externalId: id,
	maxScore,
	hitRatio: 0,
	artistName: `artist-${id}`,
	...extra,
});

beforeEach(() => {
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	mocks.syncAudioFeatures.mockResolvedValue(new Map());
	mocks.earliestReleaseYears.mockResolvedValue(new Map());
	mocks.getCachedYoutubeIds.mockResolvedValue(new Map());
	mocks.filterUnclaimedYoutubeIds.mockImplementation(async (ids: string[]) => new Set(ids));
});

describe('finalizeTracks', () => {
	it('returns the best tracks, capped at the playlist size, with catalogue songs last', async () => {
		const refs = [
			ref('db', 0.99, { fromDb: true }),
			...Array.from({ length: 120 }, (_, i) => ref(`t${i}`, i / 1000)),
		];
		const { tracks, error } = await finalizeTracks(refs, { quotaExhausted: false });

		expect(error).toBeUndefined();
		expect(tracks).toHaveLength(PLAYLIST_SIZE);
		expect(tracks[0]).toEqual({ provider: 'spotify', externalId: 't119' });
		expect(tracks.at(-1)).toEqual({ provider: 'spotify', externalId: 'db' });
	});

	it("gives every seed's sound an equal share so an easy-to-match sound can't fill the playlist", async () => {
		const refs = [
			...Array.from({ length: 150 }, (_, i) =>
				ref(`easy${i}`, 0.9, { audioScore: 0.9, audioSeed: 0 }),
			),
			...Array.from({ length: 30 }, (_, i) =>
				ref(`rare${i}`, 0.6, { audioScore: 0.5, audioSeed: 1 }),
			),
		];
		const { tracks } = await finalizeTracks(refs, { quotaExhausted: false });

		expect(tracks).toHaveLength(PLAYLIST_SIZE);
		expect(tracks.filter((t) => t.externalId.startsWith('rare'))).toHaveLength(30);
		expect(tracks[0].externalId.startsWith('easy')).toBe(true);
		expect(tracks[1].externalId.startsWith('rare')).toBe(true);
	});

	it('fills gaps with below-cutoff tracks only after every passing track, without counting them as enough', async () => {
		const refs = [
			...Array.from({ length: 60 }, (_, i) => ref(`fill${i}`, 0.99, { fillIn: true })),
			...Array.from({ length: 80 }, (_, i) => ref(`pass${i}`, 0.5)),
		];
		const { tracks } = await finalizeTracks(refs, { quotaExhausted: false });

		expect(tracks).toHaveLength(PLAYLIST_SIZE);
		expect(tracks.slice(0, 80).every((t) => t.externalId.startsWith('pass'))).toBe(true);
		expect(fillableCount(refs)).toBe(80);
	});

	it('keeps the fast/slow split, using fill-ins only for the pace that runs short', async () => {
		const refs = [
			...Array.from({ length: 60 }, (_, i) => ref(`fast${i}`, 0.5, { pace: 'fast' })),
			...Array.from({ length: 30 }, (_, i) => ref(`slow${i}`, 0.5, { pace: 'slow' })),
			...Array.from({ length: 40 }, (_, i) =>
				ref(`fillslow${i}`, 0.99, { pace: 'slow', fillIn: true }),
			),
			...Array.from({ length: 40 }, (_, i) =>
				ref(`fillfast${i}`, 0.99, { pace: 'fast', fillIn: true }),
			),
		];
		const { tracks } = await finalizeTracks(refs, {
			quotaExhausted: false,
			paceMix: { fast: 50 },
		});
		const ids = tracks.map((t) => t.externalId);

		expect(ids.filter((id) => id.startsWith('fast'))).toHaveLength(50);
		expect(ids.filter((id) => id.startsWith('slow'))).toHaveLength(30);
		expect(ids.filter((id) => id.startsWith('fillslow'))).toHaveLength(20);
		expect(ids.some((id) => id.startsWith('fillfast'))).toBe(false);
	});

	it('fails with the YouTube quota message when the quota left too few songs', async () => {
		const refs = Array.from({ length: 24 }, (_, i) => ref(`t${i}`, 0.9));
		expect(await finalizeTracks(refs, { quotaExhausted: true })).toEqual({
			tracks: [],
			error: YOUTUBE_QUOTA_EXHAUSTED_ERROR,
		});
	});

	it('explains when too few songs fit the pace mix', async () => {
		const result = await finalizeTracks(
			[ref('f', 0.9, { pace: 'fast' }), ref('s', 0.9, { pace: 'slow' })],
			{ quotaExhausted: false, paceMix: { fast: 50 } },
		);
		expect(result.tracks).toEqual([]);
		expect(result.error).toContain('Only 2 matching songs fit the fast/slow mix');
	});

	it('refuses a different-sound playlist instead of padding it with similar-sounding songs', async () => {
		const refs = [
			...Array.from({ length: 3 }, (_, i) => ref(`diff${i}`, 0.9, { audioScore: 0.3 })),
			...Array.from({ length: 200 }, (_, i) => ref(`same${i}`, 0.9, { audioScore: 0.8 })),
		];
		const result = await finalizeTracks(refs, {
			quotaExhausted: false,
			isDifferentSound: true,
		});
		expect(result.tracks).toEqual([]);
		expect(result.unmet).toBe('different_sound');
		expect(result.error).toContain('Only 3 songs sounded different enough');
	});

	it('explains an empty result caused by the release-year filter', async () => {
		const result = await finalizeTracks([], {
			quotaExhausted: false,
			yearRange: { from: 1960, to: 1961 },
		});
		expect(result.error).toContain('released in the years you picked');
	});
});

describe('resolveSpotifyTracksToRefs (YouTube)', () => {
	const candidate = (id: string) => ({
		spotifyId: id,
		name: `Song ${id}`,
		artistName: `artist-${id}`,
		maxScore: 0.9,
		hitRatio: 0,
	});

	it('uses cached videos, searches the rest, and skips videos claimed by other songs', async () => {
		mocks.getCachedYoutubeIds.mockResolvedValue(new Map([['a', 'yt-a']]));
		mocks.searchTrackVideo.mockResolvedValueOnce('yt-b').mockResolvedValueOnce('yt-taken');
		mocks.filterUnclaimedYoutubeIds.mockResolvedValue(new Set(['yt-b']));

		const result = await resolveSpotifyTracksToRefs(
			[candidate('a'), candidate('b'), candidate('c')],
			'youtube',
			{},
		);
		expect(result.refs.map((r) => r.externalId)).toEqual(['yt-a', 'yt-b']);
		expect(mocks.cacheYoutubeIdForSpotifyId).toHaveBeenCalledWith('b', 'yt-b');
	});

	it('stops searching and reports when the YouTube quota runs out', async () => {
		mocks.searchTrackVideo.mockRejectedValue({ response: { status: 403 } });
		const result = await resolveSpotifyTracksToRefs(
			Array.from({ length: 30 }, (_, i) => candidate(`c${i}`)),
			'youtube',
			{},
		);
		expect(result.quotaExhausted).toBe(true);
		expect(mocks.searchTrackVideo.mock.calls.length).toBeLessThan(30);
	});
});

describe('scoreTracks', () => {
	it('keeps lyrically similar songs above the cutoff, best first, skipping instrumentals', async () => {
		const embeddings: Record<string, number[] | null> = {
			close: [1, 0],
			near: [0.6, 0.8],
			far: [0, 1],
			nolyrics: null,
		};
		mocks.processSong.mockImplementation(async ({ id }: { id: string }) => ({
			id: `db-${id}`,
			spotifyId: id,
			title: id,
			artist: 'a',
			embeddingData: embeddings[id],
			audioFeatures: null,
		}));

		const result = await scoreTracks(
			['near', 'far', 'close', 'nolyrics'].map((id) => ({
				spotifyId: id,
				name: `Song ${id}`,
				artistName: `artist-${id}`,
			})).concat({ spotifyId: 'inst', name: 'Theme (Instrumental)', artistName: 'x' }),
			[[1, 0]],
			pLimit(5),
		);

		expect(result.map((r) => r.spotifyId)).toEqual(['close', 'near']);
		expect(mocks.processSong).not.toHaveBeenCalledWith(
			expect.objectContaining({ id: 'inst' }),
			undefined,
			expect.anything(),
		);
	});
});

describe('prepareSeedEmbeddings', () => {
	it("starts stored seeds' audio before their lyrics finish, and embeds every seed once", async () => {
		const seeds = ['a', 'b', 'c', 'd', 'new'].map((id) => ({
			id,
			name: `Song ${id}`,
			artist: [`artist-${id}`],
			role: 'expand' as const,
		}));
		const row = (id: string) => ({ id: `db-${id}`, title: `Song ${id}`, artist: `artist-${id}` });
		mocks.getSong.mockImplementation(async (id: string) => (id === 'new' ? null : row(id)));
		let finishLyrics!: () => void;
		const lyricsDone = new Promise<void>((resolve) => {
			finishLyrics = resolve;
		});
		mocks.processSong.mockImplementation(async ({ id }: { id: string }) => {
			await lyricsDone;
			return { ...row(id), themes: [] };
		});
		mocks.getSongEmbeddings.mockResolvedValue(seeds.map(() => ({ embedding: [1, 0] })));
		mocks.syncAudioEmbeddings.mockImplementation(
			async (rows: AudioEmbeddableRow[]) =>
				new Map(rows.map((r) => [r.id, { clap: [1], mert: null }])),
		);
		const embeddedIds = () =>
			mocks.syncAudioEmbeddings.mock.calls.flatMap((call) =>
				(call[0] as AudioEmbeddableRow[]).map((r) => r.id),
			);

		const pending = prepareSeedEmbeddings(seeds, 'spotify');
		await vi.waitFor(() => expect(embeddedIds()).toEqual(['db-a', 'db-b', 'db-c', 'db-d']));

		finishLyrics();
		const prepared = await pending;
		if ('error' in prepared) throw new Error(prepared.error);
		expect(await prepared.seedAudio).toHaveLength(5);
		expect(embeddedIds().sort()).toEqual(['db-a', 'db-b', 'db-c', 'db-d', 'db-new']);
	});
});
