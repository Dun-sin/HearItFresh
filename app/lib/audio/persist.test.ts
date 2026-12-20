import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	embedAudioPreview: vi.fn(),
	setSongAudioEmbeddings: vi.fn(),
}));

vi.mock('../db', () => ({ setSongAudioEmbeddings: mocks.setSongAudioEmbeddings }));
vi.mock('./embed', () => ({
	AUDIO_EMBEDDING_VERSION: 1,
	embedAudioPreview: mocks.embedAudioPreview,
	isAudioEmbeddingEnabled: () => true,
	parseAudioIntensity: () => null,
}));
vi.mock('./preview', () => ({
	findAudioPreview: async ({ title }: { title: string }) => ({ url: title }),
}));

import { AUDIO_SYNC_CONCURRENCY, createAudioQueue } from './persist';

const row = (id: string) => ({ id, title: id, artist: 'a' });
const pairFor = (url: string) => ({ clap: null, mert: [Number(url.split('-')[1])], intensity: null });

beforeEach(() => {
	vi.clearAllMocks();
	mocks.setSongAudioEmbeddings.mockResolvedValue(undefined);
});

describe('createAudioQueue', () => {
	it('embeds the best lyric matches first and stops once enough passing tracks outrank the rest', async () => {
		let releaseBlockers!: () => void;
		const blockersReleased = new Promise<void>((resolve) => {
			releaseBlockers = resolve;
		});
		mocks.embedAudioPreview.mockImplementation(async (url: string) => {
			if (url.startsWith('blocker')) await blockersReleased;
			return pairFor(url);
		});

		const queue = createAudioQueue({
			budget: { remainingMs: 10_000 },
			passes: (pair) => (pair.mert?.[0] ?? 100) < 100,
			target: 3,
		});

		for (let i = 0; i < AUDIO_SYNC_CONCURRENCY; i++) queue.add(row(`blocker-${100 + i}`), 100);
		const priorities = Array.from({ length: 30 }, (_, i) => i + 1).sort(() => Math.random() - 0.5);
		for (const p of priorities) queue.add(row(`song-${p}`), p);

		const finished = queue.finish();
		releaseBlockers();
		const result = await finished;

		const songOrder = mocks.embedAudioPreview.mock.calls
			.map(([url]) => Number((url as string).split('-')[1]))
			.filter((_, i) => !(mocks.embedAudioPreview.mock.calls[i][0] as string).startsWith('blocker'));
		expect(songOrder).toEqual([...songOrder].sort((a, b) => b - a));
		expect(songOrder[0]).toBe(30);
		expect(songOrder.length).toBeLessThan(30);
		expect(result.targetMet).toBe(true);
		expect(result.checked.has('song-1')).toBe(false);
		expect(mocks.setSongAudioEmbeddings).toHaveBeenCalledTimes(1);
	});

	it('keeps checking while passing tracks rank below ones still waiting', async () => {
		mocks.embedAudioPreview.mockImplementation(async (url: string) => pairFor(url));

		const queue = createAudioQueue({
			budget: { remainingMs: 10_000 },
			passes: (pair) => (pair.mert?.[0] ?? 0) <= 3,
			target: 3,
		});
		for (let p = 1; p <= 20; p++) queue.add(row(`song-${p}`), p);
		const result = await queue.finish();

		expect(result.checked.size).toBe(20);
		expect(result.targetMet).toBe(true);
	});

	it('leaves tracks unchecked when the budget runs out after finish, without throwing', async () => {
		mocks.embedAudioPreview.mockImplementation(
			(_url: string, signal: AbortSignal) =>
				new Promise((_, reject) =>
					signal.addEventListener('abort', () => reject(new Error('aborted'))),
				),
		);

		const queue = createAudioQueue({
			budget: { remainingMs: 50 },
			passes: () => true,
			target: 5,
		});
		for (let p = 1; p <= 12; p++) queue.add(row(`song-${p}`), p);
		const result = await queue.finish();

		expect(result.targetMet).toBe(false);
		expect(result.checked.size).toBe(0);
		expect(result.pairs.size).toBe(0);
	});
});
