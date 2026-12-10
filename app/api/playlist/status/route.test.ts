import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	findUnique: vi.fn(),
	getInngestRunStatus: vi.fn(),
	getCurrentRunForEvent: vi.fn(),
	getSessionUserId: vi.fn(),
}));

vi.mock('@/app/lib/prisma', () => ({
	default: { generatedPlaylist: { findUnique: mocks.findUnique, findFirst: vi.fn() } },
}));
vi.mock('@/app/lib/session', () => ({
	getSessionUserId: mocks.getSessionUserId,
}));
vi.mock('@/app/lib/inngest', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/app/lib/inngest')>()),
	getInngestRunStatus: mocks.getInngestRunStatus,
	getCurrentRunForEvent: mocks.getCurrentRunForEvent,
}));

import { GET } from './route';
import { SPOTIFY_APP_ACCOUNT_UNAVAILABLE_ERROR } from '@/app/lib/userFacingErrors';

const get = (params: Record<string, string>) =>
	GET(new Request(`http://localhost/api/playlist/status?${new URLSearchParams(params)}`));
const failedRun = (message: string) => ({
	runId: 'r1',
	rootSpan: { status: 'Failed', error: { message } },
});

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	mocks.getSessionUserId.mockReturnValue('u1');
});

describe('GET /api/playlist/status', () => {
	it('returns a finished guest playlist with its account flags', async () => {
		const output = { link: 'https://pl', name: 'Mix', ownedByUser: true };
		mocks.getInngestRunStatus.mockResolvedValue({ runId: 'r1', rootSpan: { status: 'Completed', output } });

		expect(await (await get({ runId: 'r1' })).json()).toEqual({
			status: 'Completed',
			output,
			runId: 'r1',
			lastPlaylist: output,
		});
	});

	it('shows user-facing failure messages and hides internal ones', async () => {
		mocks.getInngestRunStatus.mockResolvedValueOnce(failedRun(SPOTIFY_APP_ACCOUNT_UNAVAILABLE_ERROR));
		expect((await (await get({ runId: 'r1' })).json()).errorMessage).toBe(
			SPOTIFY_APP_ACCOUNT_UNAVAILABLE_ERROR,
		);

		mocks.getInngestRunStatus.mockResolvedValueOnce(failedRun('TypeError: x is undefined'));
		expect(await (await get({ runId: 'r1' })).json()).not.toHaveProperty('errorMessage');
	});

	it('reports a guest event as pending until its run exists', async () => {
		mocks.getCurrentRunForEvent.mockResolvedValue(null);
		expect(await (await get({ eventId: 'e1' })).json()).toMatchObject({ status: 'Pending', runId: null });
	});

	it('returns 404 for an unknown signed-in generation', async () => {
		mocks.findUnique.mockResolvedValue(null);
		expect((await get({ generatedPlaylistId: 'missing' })).status).toBe(404);
	});

	it('falls back to persisted DB state when Inngest trace lookup returns 500', async () => {
		mocks.getInngestRunStatus.mockRejectedValueOnce(
			new Error('Failed to fetch run status: 500'),
		);
		mocks.findUnique.mockResolvedValueOnce({
			id: 'g1',
			userId: 'u1',
			inngestRunId: 'r1',
			status: 'completed',
			playlistId: 'pl1',
			playlistLink: 'https://open.spotify.com/playlist/pl1',
			playlistName: 'Mix',
			ownedByUser: true,
		});

		const res = await get({ generatedPlaylistId: 'g1', userId: 'u1' });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			status: 'Completed',
			output: {
				link: 'https://open.spotify.com/playlist/pl1',
				name: 'Mix',
				playlistId: 'pl1',
				ownedByUser: true,
			},
			runId: 'r1',
			lastPlaylist: {
				link: 'https://open.spotify.com/playlist/pl1',
				name: 'Mix',
			},
		});
	});

	it('keeps polling as Running when Inngest trace lookup returns 500 for an in-progress run', async () => {
		mocks.getInngestRunStatus.mockRejectedValueOnce(
			new Error('Failed to fetch run status: 500'),
		);
		mocks.findUnique.mockResolvedValueOnce({
			id: 'g1',
			userId: 'u1',
			inngestRunId: 'r1',
			status: 'pending',
			playlistId: null,
			playlistLink: null,
			playlistName: null,
		});

		const res = await get({ generatedPlaylistId: 'g1', userId: 'u1' });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			status: 'Running',
			output: null,
			runId: 'r1',
		});
	});
});
