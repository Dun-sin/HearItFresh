import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ send: vi.fn(), findUnique: vi.fn(), update: vi.fn() }));

vi.mock('@/app/inngest/client', () => ({ inngest: { send: mocks.send } }));
vi.mock('@/app/lib/prisma', () => ({
	default: { generatedPlaylist: { findUnique: mocks.findUnique, update: mocks.update } },
}));

import { POST } from './route';
import { SESSION_COOKIE, createSessionToken } from '@/app/lib/session';

const event = { name: 'playlist/generate', id: 'e1', data: { userId: 'owner' } };
const retry = (sessionUserId: string) =>
	POST(new Request('http://localhost/api/playlist/retry', {
		method: 'POST',
		body: JSON.stringify({ generatedPlaylistId: 'g1' }),
		headers: { cookie: `${SESSION_COOKIE}=${createSessionToken(sessionUserId)}` },
	}));

beforeEach(() => {
	mocks.findUnique.mockResolvedValue({
		id: 'g1',
		userId: 'owner',
		status: 'failed',
		inngestRunId: null,
		event,
	});
	mocks.send.mockResolvedValue({ ids: ['e2'] });
});

describe('POST /api/playlist/retry', () => {
	it("refuses to re-run another user's generation", async () => {
		const res = await retry('someone-else');
		expect(res.status).toBe(400);
		expect(mocks.send).not.toHaveBeenCalled();
		expect(mocks.update).not.toHaveBeenCalled();
	});

	it("re-runs the owner's own failed generation", async () => {
		const res = await retry('owner');
		expect(await res.json()).toEqual({ generatedPlaylistId: 'g1' });
		expect(mocks.send).toHaveBeenCalledWith({ name: event.name, data: event.data });
	});
});
