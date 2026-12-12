import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getSessionUserId: vi.fn(),
	inngestSend: vi.fn(),
	findFirst: vi.fn(),
	updateMany: vi.fn(),
}));

vi.mock('@/app/lib/session', () => ({
	getSessionUserId: mocks.getSessionUserId,
}));
vi.mock('@/app/inngest/client', () => ({
	inngest: { send: mocks.inngestSend },
}));
vi.mock('@/app/lib/prisma', () => ({
	default: {
		weeklyMix: {
			findFirst: mocks.findFirst,
			updateMany: mocks.updateMany,
		},
	},
}));

import { POST } from './route';

const HOUR = 60 * 60 * 1000;

const run = () =>
	POST(new Request('http://localhost/api/weekly/w1/run', { method: 'POST' }), {
		params: { id: 'w1' },
	});

const mixRow = (overrides: Record<string, unknown> = {}) => ({
	id: 'w1',
	userId: 'u1',
	enabled: true,
	playlistId: 'pl1',
	lastRunAt: new Date(Date.now() - 3 * 24 * HOUR),
	lastSkippedAt: null,
	manualRunAt: null,
	updatedAt: new Date(Date.now() - 3 * 24 * HOUR),
	...overrides,
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.getSessionUserId.mockReturnValue('u1');
	mocks.findFirst.mockResolvedValue(mixRow());
	mocks.updateMany.mockResolvedValue({ count: 1 });
	mocks.inngestSend.mockResolvedValue(undefined);
});

describe('POST /api/weekly/:id/run', () => {
	it('queues an immediate run and records it', async () => {
		const res = await run();

		expect(res.status).toBe(202);
		expect(mocks.updateMany.mock.calls[0][0].data.manualRunAt).toBeInstanceOf(Date);
		expect(mocks.inngestSend).toHaveBeenCalledWith({
			name: 'weekly/run',
			data: { weeklyMixId: 'w1', userId: 'u1', immediate: true },
		});
	});

	it('allows one manual run a day', async () => {
		mocks.findFirst.mockResolvedValue(
			mixRow({ manualRunAt: new Date(Date.now() - 23 * HOUR) }),
		);
		const res = await run();

		expect(res.status).toBe(429);
		expect(mocks.updateMany).not.toHaveBeenCalled();
		expect(mocks.inngestSend).not.toHaveBeenCalled();
	});

	it('queues nothing when a simultaneous request claimed the run first', async () => {
		mocks.updateMany.mockResolvedValue({ count: 0 });
		const res = await run();

		expect(res.status).toBe(409);
		expect(mocks.inngestSend).not.toHaveBeenCalled();
	});

	it('releases the daily run when it could not be queued', async () => {
		mocks.inngestSend.mockRejectedValue(new Error('inngest down'));
		const res = await run();

		expect(res.status).toBe(502);
		const [claim, release] = mocks.updateMany.mock.calls.map((c) => c[0]);
		expect(release.where.manualRunAt).toBe(claim.data.manualRunAt);
		expect(release.data.manualRunAt).toBeNull();
	});
});
