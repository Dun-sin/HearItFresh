import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getSessionUserId: vi.fn(),
	findConnection: vi.fn(),
	inngestSend: vi.fn(),
	findFirst: vi.fn(),
	findUnique: vi.fn(),
	count: vi.fn(),
	update: vi.fn(),
}));

vi.mock('@/app/lib/session', () => ({
	getSessionUserId: mocks.getSessionUserId,
}));
vi.mock('@/app/lib/db', () => ({ findConnection: mocks.findConnection }));
vi.mock('@/app/inngest/client', () => ({
	inngest: { send: mocks.inngestSend },
}));
vi.mock('@/app/lib/prisma', () => ({
	default: {
		weeklyMix: {
			findFirst: mocks.findFirst,
			findUnique: mocks.findUnique,
			count: mocks.count,
			update: mocks.update,
		},
	},
}));

import { PATCH } from './route';
import { WEEKLY_MIN_PLAYLIST_AGE_MS, buildWeeklyOptionsKey } from '@/app/lib/weekly';

const patch = (body: unknown) =>
	PATCH(
		new Request('http://localhost/api/weekly/w1', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		}),
		{ params: { id: 'w1' } },
	);

const snapshot = {
	isNotPopular: false,
	isDifferent: false,
	themeFilters: { grief: 'restrict' },
	paceMix: { fast: 70 },
};

const mixRow = (overrides: Record<string, unknown> = {}) => ({
	id: 'w1',
	userId: 'u1',
	enabled: true,
	playlistId: null,
	lastRunAt: null,
	refreshDay: 1,
	timezone: 'UTC',
	nextRunAt: null,
	optionsKey: buildWeeklyOptionsKey({}),
	options: { generationOptions: snapshot, artist: null, settingsMode: 'follow' },
	...overrides,
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.getSessionUserId.mockReturnValue('u1');
	mocks.findUnique.mockResolvedValue(null);
	mocks.findFirst.mockResolvedValue(mixRow());
	mocks.update.mockImplementation(async ({ data }: any) => ({ id: 'w1', ...data }));
});

describe('PATCH /api/weekly/:id', () => {
	it("can't touch another user's mix", async () => {
		mocks.findFirst.mockResolvedValue(null);
		const res = await patch({ settingsMode: 'snapshot' });

		expect(res.status).toBe(404);
		expect(mocks.findFirst.mock.calls[0][0].where).toEqual({ id: 'w1', userId: 'u1' });
		expect(mocks.update).not.toHaveBeenCalled();
	});

	it('rejects an edit that would duplicate another mix', async () => {
		mocks.findUnique.mockResolvedValue({ name: 'HearItFresh Weekly · Less popular' });
		const res = await patch({ options: { isNotPopular: true } });

		expect(res.status).toBe(409);
		expect(mocks.update).not.toHaveBeenCalled();
	});

	it('edits Options and mode without dropping the snapshot or queueing a run', async () => {
		const res = await patch({
			options: { isNotPopular: true },
			settingsMode: 'snapshot',
		});

		expect(res.status).toBe(200);
		const data = mocks.update.mock.calls[0][0].data;
		expect(data.optionsKey).toBe(buildWeeklyOptionsKey({ isNotPopular: true }));
		expect(data.name).toBe('HearItFresh Weekly · Less popular');
		expect(data.options.settingsMode).toBe('snapshot');
		expect(data.options.generationOptions).toEqual({ ...snapshot, isNotPopular: true });
		expect(mocks.inngestSend).not.toHaveBeenCalled();
	});

	it('moving the refresh day still keeps the playlist for the minimum age', async () => {
		const lastRunAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
		const tomorrow = (new Date().getUTCDay() + 1) % 7;
		mocks.findFirst.mockResolvedValue(
			mixRow({ playlistId: 'pl1', lastRunAt, refreshDay: (tomorrow + 3) % 7 }),
		);
		const res = await patch({ refreshDay: tomorrow, timezone: 'UTC' });

		expect(res.status).toBe(200);
		const { refreshDay, nextRunAt } = mocks.update.mock.calls[0][0].data;
		expect(refreshDay).toBe(tomorrow);
		expect(nextRunAt.getTime() - lastRunAt.getTime()).toBeGreaterThanOrEqual(
			WEEKLY_MIN_PLAYLIST_AGE_MS,
		);
		expect(nextRunAt.getUTCDay()).toBe(tomorrow);
		expect(mocks.inngestSend).not.toHaveBeenCalled();
	});
});
