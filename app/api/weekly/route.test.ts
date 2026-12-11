import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getSessionUserId: vi.fn(),
	findConnection: vi.fn(),
	addUserHistory: vi.fn(),
	inngestSend: vi.fn(),
	findMany: vi.fn(),
	findUnique: vi.fn(),
	count: vi.fn(),
	create: vi.fn(),
}));

vi.mock('@/app/lib/session', () => ({
	getSessionUserId: mocks.getSessionUserId,
}));
vi.mock('@/app/lib/db', () => ({
	findConnection: mocks.findConnection,
	addUserHistory: mocks.addUserHistory,
}));
vi.mock('@/app/inngest/client', () => ({
	inngest: { send: mocks.inngestSend },
}));
vi.mock('@/app/lib/prisma', () => ({
	default: {
		weeklyMix: {
			findMany: mocks.findMany,
			findUnique: mocks.findUnique,
			count: mocks.count,
			create: mocks.create,
		},
	},
}));

import { GET, POST } from './route';

const post = (body: unknown) =>
	POST(
		new Request('http://localhost/api/weekly', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		}),
	);

beforeEach(() => {
	mocks.getSessionUserId.mockReturnValue('u1');
	mocks.findConnection.mockResolvedValue({ id: 'c1' });
	mocks.findUnique.mockResolvedValue(null);
	mocks.count.mockResolvedValue(0);
	mocks.create.mockImplementation(async ({ data }: any) => ({
		id: 'w1',
		...data,
	}));
	mocks.inngestSend.mockResolvedValue({ ids: ['ev1'] });
});

describe('/api/weekly security & validation', () => {
	it('rejects unauthenticated GET and POST requests', async () => {
		mocks.getSessionUserId.mockReturnValue(null);
		expect((await GET(new Request('http://localhost/api/weekly'))).status).toBe(401);
		expect((await post({})).status).toBe(401);
	});

	it('strips invalid theme slugs, ignores specific artist, and strips out-of-range numbers', async () => {
		const res = await post({
			options: {
				isNotPopular: true,
				themeFilters: { evil_slug: 'restrict', explicit: 'allow' },
				paceMix: { fast: 999 },
				yearRange: { from: 1200, to: 2020 },
			},
			artist: {
				id: 'abc123',
				name: 'Valid Artist',
				image: 'javascript:alert(1)',
			},
		});

		expect(res.status).toBe(201);
		const created = mocks.create.mock.calls[0][0].data;
		expect(created.options.artist).toBeNull();
		expect(created.options.generationOptions).toEqual({
			isNotPopular: true,
			isDifferent: false,
			yearRange: { to: 2020 },
		});
	});

	it('enforces the max 2 active weekly mixes cap', async () => {
		mocks.count.mockResolvedValueOnce(2).mockResolvedValueOnce(2);
		const res = await post({ options: { isNotPopular: true } });
		expect(res.status).toBe(400);
		expect(mocks.create).not.toHaveBeenCalled();
	});
});
