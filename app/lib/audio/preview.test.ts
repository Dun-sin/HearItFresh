import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('axios', () => ({ default: { get: mocks.get } }));

import { findAudioPreview } from './preview';

const rateLimited = Object.assign(new Error('rate limited'), {
	response: { status: 429, headers: { 'retry-after': '45' } },
});
const itunesCalls = () => mocks.get.mock.calls.filter(([url]) => String(url).includes('itunes')).length;

beforeEach(() => {
	mocks.get.mockReset();
});

describe('findAudioPreview', () => {
	it('takes Deezer’s preview without spending an iTunes call', async () => {
		mocks.get.mockResolvedValue({
			data: { preview: 'https://deezer/isrc.mp3' },
		});

		const preview = await findAudioPreview({ title: 'Song', artist: 'Artist', isrc: 'GBAAA0000001' });

		expect(preview?.url).toBe('https://deezer/isrc.mp3');
		expect(itunesCalls()).toBe(0);
	});

	it('falls back past a rate-limited iTunes without waiting, then leaves iTunes alone', async () => {
		mocks.get.mockImplementation(async (url: string) => {
			if (url.includes('itunes')) throw rateLimited;
			return { data: { data: [] } };
		});

		const startedAt = Date.now();
		expect(await findAudioPreview({ title: 'Song', artist: 'Artist' })).toBeNull();
		expect(Date.now() - startedAt).toBeLessThan(1_000);

		const callsAfterBlock = itunesCalls();
		await findAudioPreview({ title: 'Song', artist: 'Artist' });
		expect(itunesCalls()).toBe(callsAfterBlock);
	});
});
