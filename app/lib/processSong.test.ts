import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	queueReembed: vi.fn(),
	addEmbeddingToSong: vi.fn(),
	post: vi.fn(),
}));

vi.mock('./embedding/backfill', () => ({ queueReembed: mocks.queueReembed }));
vi.mock('./db', () => ({
	addEmbeddingToSong: mocks.addEmbeddingToSong,
	clearSongEmbedding: vi.fn(),
	getSong: vi.fn(),
}));
vi.mock('./lyrics', () => ({ embedSong: vi.fn() }));
vi.mock('./themes/persist', () => ({ syncSongThemes: vi.fn() }));
vi.mock('axios', () => ({ default: { post: mocks.post } }));

import { syncSongEmbedding } from './processSong';
import { EMBEDDING_VERSION } from './embedding/prepare';

describe('syncSongEmbedding with deferOutdated', () => {
	it('leaves an outdated embedding unscored and queues the song instead of re-embedding it', async () => {
		const row = {
			id: 'song-1',
			title: 'Old Song',
			lyrics: 'some lyrics here',
			embedding: JSON.stringify([0.1, 0.2, 0.3]),
			embeddingVersion: EMBEDDING_VERSION - 1,
		};

		expect(await syncSongEmbedding(row, undefined, { deferOutdated: true })).toBeNull();
		expect(mocks.queueReembed).toHaveBeenCalledWith('song-1');
		expect(mocks.post).not.toHaveBeenCalled();
		expect(mocks.addEmbeddingToSong).not.toHaveBeenCalled();
	});
});
