import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	findUnique: vi.fn(),
	getInngestRunStatus: vi.fn(),
	getCurrentRunForEvent: vi.fn(),
}));

vi.mock('@/app/lib/prisma', () => ({
	default: { generatedPlaylist: { findUnique: mocks.findUnique, findFirst: vi.fn() } },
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
});
