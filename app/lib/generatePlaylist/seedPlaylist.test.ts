import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	findDbMatches: vi.fn(async () => []),
	expandWithRelatedArtists: vi.fn(async () => ({ refs: [], quotaExhausted: false })),
}));

vi.mock('./shared', () => ({
	PLAYLIST_SIZE: 100,
	createAbortGuard: () => () => {},
	fillableCount: () => 0,
	finalizeTracks: vi.fn(async () => ({ tracks: [] })),
	prepareSeedEmbeddings: vi.fn(async () => ({
		seedEmbeddings: [[1, 0]],
		seedAudio: Promise.resolve([]),
	})),
}));
vi.mock('./dbMatches', () => ({ findDbMatches: mocks.findDbMatches }));
vi.mock('./relatedArtists', () => ({ expandWithRelatedArtists: mocks.expandWithRelatedArtists }));
vi.mock('./history', () => ({ loadPlaylistHistory: vi.fn(async () => ({})) }));
vi.mock('../spotifyApi', () => ({ ensureCatalogAuth: vi.fn(async () => {}) }));
vi.mock('../pace/reccobeats', () => ({ createPaceBudget: () => ({}) }));
vi.mock('../audio/persist', () => ({
	createAudioBudget: () => ({ remainingMs: 45_000 }),
	createSeedAudioBudget: () => ({ remainingMs: 30_000 }),
}));
vi.mock('../audio/similarity', () => ({ hasSoundMix: () => false }));
vi.mock('../audio/embed', () => ({ warmAudioEmbedding: vi.fn() }));
vi.mock('../utils', () => ({ formatApiError: String }));

import { generateSeedPlaylist } from './seedPlaylist';

describe('generateSeedPlaylist', () => {
	it('gives the DB matches their own audio budget, since they run while candidates are fetched', async () => {
		await generateSeedPlaylist([{ id: 'seed' } as any], {} as any);

		const dbBudget = (mocks.findDbMatches.mock.calls[0] as any[])[4].audioBudget;
		const candidateBudget = (mocks.expandWithRelatedArtists.mock.calls[0] as any[])[0].audioBudget;
		expect(candidateBudget).toBeDefined();
		expect(dbBudget).not.toBe(candidateBudget);
	});
});
