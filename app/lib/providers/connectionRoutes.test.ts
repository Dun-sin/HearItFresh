import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	post: vi.fn(),
	get: vi.fn(),
	saveConnection: vi.fn(),
}));

vi.mock('axios', () => ({ default: { post: mocks.post, get: mocks.get } }));
vi.mock('../db', () => ({
	findConnection: vi.fn(),
	removeConnection: vi.fn(),
	saveConnection: mocks.saveConnection,
	updateConnectionTokens: vi.fn(),
}));

import { callbackRoute, connectRoute } from './connectionRoutes';
import { SESSION_COOKIE, createSessionToken } from '../session';

beforeEach(() => {
	mocks.post.mockReset();
	mocks.get.mockReset();
	mocks.saveConnection.mockReset();
});

describe('connectionRoutes', () => {
	it('rewrites localhost to 127.0.0.1 for Spotify authorize redirect_uri', async () => {
		const res = await connectRoute('spotify')(
			new Request('http://localhost:3000/api/spotify/connect', {
				headers: { host: 'localhost:3000' },
			}),
		);

		const location = new URL(res.headers.get('location')!);
		expect(location.origin).toBe('https://accounts.spotify.com');
		expect(location.searchParams.get('redirect_uri')).toBe(
			'http://127.0.0.1:3000/api/spotify/callback',
		);
	});

	it('keeps non-localhost origins untouched for Spotify', async () => {
		const res = await connectRoute('spotify')(
			new Request('https://hearitfresh.com/api/spotify/connect', {
				headers: { host: 'hearitfresh.com', 'x-forwarded-proto': 'https' },
			}),
		);

		const location = new URL(res.headers.get('location')!);
		expect(location.searchParams.get('redirect_uri')).toBe(
			'https://hearitfresh.com/api/spotify/callback',
		);
	});

	it('keeps localhost for YouTube authorize redirect_uri', async () => {
		const res = await connectRoute('youtube')(
			new Request('http://localhost:3000/api/youtube/connect', {
				headers: { host: 'localhost:3000' },
			}),
		);

		const location = new URL(res.headers.get('location')!);
		expect(location.searchParams.get('redirect_uri')).toBe(
			'http://localhost:3000/api/youtube/callback',
		);
	});

	it('exchanges Spotify code with 127.0.0.1 and redirects back to the original localhost origin', async () => {
		const connectRes = await connectRoute('spotify')(
			new Request('http://localhost:3000/api/spotify/connect', {
				headers: {
					host: 'localhost:3000',
					cookie: `${SESSION_COOKIE}=${createSessionToken('u1')}`,
				},
			}),
		);
		const state = new URL(connectRes.headers.get('location')!).searchParams.get('state')!;

		mocks.post.mockResolvedValue({
			data: {
				access_token: 'access-1',
				refresh_token: 'refresh-1',
				expires_in: 3600,
				scope: 'playlist-modify-public',
			},
		});
		mocks.get.mockResolvedValue({ data: { id: 'sp-user-1' } });
		mocks.saveConnection.mockResolvedValue(undefined);

		const callbackRes = await callbackRoute('spotify')(
			new Request(
				`http://127.0.0.1:3000/api/spotify/callback?code=abc&state=${encodeURIComponent(state)}`,
				{ headers: { host: '127.0.0.1:3000' } },
			),
		);

		const tokenParams = new URLSearchParams(mocks.post.mock.calls[0][1]);
		expect(tokenParams.get('redirect_uri')).toBe(
			'http://127.0.0.1:3000/api/spotify/callback',
		);
		expect(callbackRes.headers.get('location')).toBe(
			'http://localhost:3000/?spotify=connected',
		);
		expect(mocks.saveConnection).toHaveBeenCalledWith(
			expect.objectContaining({ userId: 'u1', providerAccountId: 'sp-user-1' }),
		);
	});

	it('ignores a userId in the query and stores nothing without a session', async () => {
		const connectRes = await connectRoute('spotify')(
			new Request('https://hearitfresh.com/api/spotify/connect?userId=victim', {
				headers: { host: 'hearitfresh.com', 'x-forwarded-proto': 'https' },
			}),
		);
		const state = new URL(connectRes.headers.get('location')!).searchParams.get('state')!;
		mocks.post.mockResolvedValue({
			data: { access_token: 'a', refresh_token: 'r', expires_in: 3600 },
		});
		mocks.get.mockResolvedValue({ data: { id: 'attacker' } });

		const callbackRes = await callbackRoute('spotify')(
			new Request(
				`https://hearitfresh.com/api/spotify/callback?code=abc&state=${encodeURIComponent(state)}`,
				{ headers: { host: 'hearitfresh.com', 'x-forwarded-proto': 'https' } },
			),
		);

		expect(mocks.saveConnection).not.toHaveBeenCalled();
		expect(callbackRes.headers.get('location')).toContain('#at=');
	});
});
