import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	findMany: vi.fn(),
	update: vi.fn(),
	getInngestRunStatus: vi.fn(),
}));

vi.mock('@/app/lib/prisma', () => ({
	default: { generatedPlaylist: { findMany: mocks.findMany, update: mocks.update } },
}));
vi.mock('@/app/lib/inngest', async (importOriginal) => ({
	...(await importOriginal<typeof import('@/app/lib/inngest')>()),
	getInngestRunStatus: mocks.getInngestRunStatus,
	getInngestEventRuns: vi.fn(),
}));

import { POST } from './route';

const post = (body: unknown) =>
	POST(new Request('http://localhost/api/playlist/reconcile', {
		method: 'POST',
		body: JSON.stringify(body),
	}));

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date('2026-10-23T12:00:00Z'));
	mocks.update.mockResolvedValue({});
});

describe('POST /api/playlist/reconcile', () => {
	it('reports a run still in progress so the client resumes polling', async () => {
		mocks.findMany.mockResolvedValue([{ id: 'g1', inngestRunId: 'r1' }]);
		mocks.getInngestRunStatus.mockResolvedValue({ runId: 'r1', rootSpan: { status: 'Running' } });

		expect(await (await post({ userId: 'u1' })).json()).toEqual({
			status: 'Running',
			active: { generatedPlaylistId: 'g1', status: 'Running' },
		});
	});

	it('saves a completed playlist the client missed', async () => {
		const output = { link: 'https://open.spotify.com/playlist/pl1', name: 'Mix' };
		mocks.findMany.mockResolvedValue([{ id: 'g1', inngestRunId: 'r1' }]);
		mocks.getInngestRunStatus.mockResolvedValue({ runId: 'r1', rootSpan: { status: 'Completed', output } });

		expect(await (await post({ userId: 'u1' })).json()).toEqual({
			updated: [{ generatedPlaylistId: 'g1', status: 'Completed', output }],
		});
		expect(mocks.update).toHaveBeenCalledWith({
			where: { id: 'g1' },
			data: {
				playlistName: 'Mix',
				playlistLink: output.link,
				playlistId: 'pl1',
				status: 'completed',
				errorMessage: null,
				completedAt: new Date('2026-10-23T12:00:00Z'),
			},
		});
	});

	it('records a failed run with its message', async () => {
		mocks.findMany.mockResolvedValue([{ id: 'g1', inngestRunId: 'r1' }]);
		mocks.getInngestRunStatus.mockResolvedValue({
			runId: 'r1',
			rootSpan: { status: 'Failed', error: { message: 'Too few songs' } },
		});
		await post({ userId: 'u1' });
		expect(mocks.update).toHaveBeenCalledWith({
			where: { id: 'g1' },
			data: { status: 'failed', errorMessage: 'Too few songs' },
		});
	});
});
