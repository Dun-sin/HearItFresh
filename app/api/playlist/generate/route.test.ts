import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ send: vi.fn(), create: vi.fn(), update: vi.fn() }));

vi.mock('@/app/inngest/client', () => ({ inngest: { send: mocks.send } }));
vi.mock('@/app/lib/prisma', () => ({
	default: { generatedPlaylist: { create: mocks.create, update: mocks.update } },
}));

import { POST } from './route';

const seeds = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, name: 'n', artist: ['a'] }));
const post = (body: unknown) =>
	POST(new Request('http://localhost/api/playlist/generate', {
		method: 'POST',
		body: JSON.stringify(body),
	}));

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	mocks.send.mockResolvedValue({ ids: ['event-1'] });
	mocks.create.mockResolvedValue({ id: 'gen-1' });
	mocks.update.mockResolvedValue({});
});

describe('POST /api/playlist/generate', () => {
	it('rejects an invalid request with the validation message', async () => {
		const res = await post({ seeds: seeds.slice(0, 2), options: {} });
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({ error: 'Pick 5 to 10 seed songs.' });
		expect(mocks.send).not.toHaveBeenCalled();
	});

	it('queues a guest generation with their credentials and stores nothing', async () => {
		const guestCredentials = { accessToken: 'a', refreshToken: 'r', expiresAt: 'e' };
		const res = await post({ seeds, options: {}, provider: 'spotify', guestCredentials });

		expect(await res.json()).toEqual({ mode: 'guest', eventId: 'event-1', generatedPlaylistId: null });
		expect(mocks.create).not.toHaveBeenCalled();
		expect(mocks.send.mock.calls[0][0].data).toMatchObject({
			userId: null,
			persistResult: false,
			guestCredentials,
		});
	});

	it('records a signed-in generation and saves the event for retries', async () => {
		const res = await post({ seeds, options: {}, userId: 'u1', provider: 'youtube', sourcePlaylistId: 'pl1' });

		expect(await res.json()).toEqual({ eventId: 'event-1', generatedPlaylistId: 'gen-1' });
		expect(mocks.create).toHaveBeenCalledWith({
			data: { userId: 'u1', sourcePlaylistId: 'pl1', provider: 'youtube', status: 'pending', seeds },
		});
		const eventData = mocks.send.mock.calls[0][0].data;
		expect(eventData).toMatchObject({ generatedPlaylistId: 'gen-1', persistResult: true });
		expect(mocks.update).toHaveBeenCalledWith({
			where: { id: 'gen-1' },
			data: { event: { name: 'playlist/generate', id: 'event-1', data: eventData } },
		});
	});

	it('marks the record failed when the job cannot be queued', async () => {
		mocks.send.mockRejectedValue(new Error('inngest down'));
		const res = await post({ seeds, options: {}, userId: 'u1' });
		expect(res.status).toBe(500);
		expect(mocks.update).toHaveBeenCalledWith({
			where: { id: 'gen-1' },
			data: { status: 'failed', errorMessage: 'inngest down' },
		});
	});
});
