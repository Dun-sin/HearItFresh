import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ send: vi.fn(), create: vi.fn(), update: vi.fn() }));

vi.mock('@/app/inngest/client', () => ({ inngest: { send: mocks.send } }));
vi.mock('@/app/lib/prisma', () => ({
	default: { generatedPlaylist: { create: mocks.create, update: mocks.update } },
}));

import { POST } from './route';
import { SESSION_COOKIE, createSessionToken } from '@/app/lib/session';

const seeds = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, name: 'n', artist: ['a'] }));
const post = (body: unknown, sessionUserId?: string) =>
	POST(new Request('http://localhost/api/playlist/generate', {
		method: 'POST',
		body: JSON.stringify(body),
		headers: sessionUserId
			? { cookie: `${SESSION_COOKIE}=${createSessionToken(sessionUserId)}` }
			: {},
	}));

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	mocks.send.mockResolvedValue({ ids: ['event-1'] });
	mocks.create.mockResolvedValue({ id: 'gen-1' });
	mocks.update.mockResolvedValue({});
});

describe('POST /api/playlist/generate', () => {
	it('treats a request without a session as a guest, whatever userId it claims', async () => {
		const guestCredentials = { accessToken: 'a', refreshToken: 'r', expiresAt: 'e' };
		const res = await post({ seeds, options: {}, userId: 'victim', guestCredentials });

		expect(await res.json()).toEqual({ mode: 'guest', eventId: 'event-1', generatedPlaylistId: null });
		expect(mocks.create).not.toHaveBeenCalled();
		expect(mocks.send.mock.calls[0][0].data).toMatchObject({
			userId: null,
			persistResult: false,
			guestCredentials,
		});
	});

	it("records the generation for the session's user and saves the event for retries", async () => {
		const res = await post(
			{ seeds, options: {}, userId: 'victim', provider: 'youtube', sourcePlaylistId: 'pl1' },
			'u1',
		);

		expect(await res.json()).toEqual({ eventId: 'event-1', generatedPlaylistId: 'gen-1' });
		expect(mocks.create).toHaveBeenCalledWith({
			data: { userId: 'u1', sourcePlaylistId: 'pl1', provider: 'youtube', status: 'pending', seeds },
		});
		const eventData = mocks.send.mock.calls[0][0].data;
		expect(eventData).toMatchObject({ userId: 'u1', generatedPlaylistId: 'gen-1', persistResult: true });
		expect(mocks.update).toHaveBeenCalledWith({
			where: { id: 'gen-1' },
			data: { event: { name: 'playlist/generate', id: 'event-1', data: eventData } },
		});
	});

	it('marks the record failed when the job cannot be queued', async () => {
		mocks.send.mockRejectedValue(new Error('inngest down'));
		const res = await post({ seeds, options: {} }, 'u1');
		expect(res.status).toBe(500);
		expect(mocks.update).toHaveBeenCalledWith({
			where: { id: 'gen-1' },
			data: { status: 'failed', errorMessage: 'inngest down' },
		});
	});
});
