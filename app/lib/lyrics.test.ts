import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('axios', () => ({ default: { get: mocks.get } }));
vi.mock('./db', () => ({ addSong: vi.fn(), updateSong: vi.fn() }));
vi.mock('./processSong', () => ({ getEmbedding: vi.fn() }));
vi.mock('./themes/classify', () => ({ classifySongThemes: vi.fn() }));

import { embedSong } from './lyrics';

const track = { id: 't1', title: 'Song', artist: 'Artist', album: 'Album', provider: 'spotify' } as any;
const lrclibCalls = () =>
	mocks.get.mock.calls.filter(([url]) => String(url).includes('lrclib.net')).length;

afterEach(() => {
	vi.useRealTimers();
});

describe('lrclib rate limit', () => {
	it('stops calling lrclib until its Retry-After has passed', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		mocks.get.mockImplementation(async (url: string) => {
			if (url.includes('lrclib.net')) {
				throw { response: { status: 429, headers: { 'retry-after': '10' } } };
			}
			return { data: {} };
		});

		await embedSong(track);
		await embedSong(track);
		expect(lrclibCalls()).toBe(1);

		vi.setSystemTime(Date.now() + 14_000);
		await embedSong(track);
		expect(lrclibCalls()).toBe(2);
	});
});
