import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	addUserHistory: vi.fn(),
	getUserHistory: vi.fn(),
	removeUserHistory: vi.fn(),
}));

vi.mock('@/app/lib/db', () => db);

import { GET } from './route';
import { SESSION_COOKIE, createSessionToken } from '@/app/lib/session';

const getHistory = (pathUserId: string, sessionUserId?: string) =>
	GET(
		new Request(`http://localhost/api/users/${pathUserId}/history`, {
			headers: sessionUserId
				? { cookie: `${SESSION_COOKIE}=${createSessionToken(sessionUserId)}` }
				: {},
		}),
		{ params: { userId: pathUserId } },
	);

describe('/api/users/:userId/history', () => {
	it("only serves the signed-in user's own history", async () => {
		db.getUserHistory.mockResolvedValue([{ text: 'pl1' }]);

		expect((await getHistory('victim')).status).toBe(401);
		expect((await getHistory('victim', 'u1')).status).toBe(403);
		expect(db.getUserHistory).not.toHaveBeenCalled();

		const own = await getHistory('u1', 'u1');
		expect(await own.json()).toEqual({ message: [{ text: 'pl1' }] });
		expect(db.getUserHistory).toHaveBeenCalledWith('u1');
	});
});
