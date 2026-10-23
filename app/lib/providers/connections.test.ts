import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	findConnection: vi.fn(),
	saveConnection: vi.fn(),
	updateConnectionTokens: vi.fn(),
	removeConnection: vi.fn(),
}));

vi.mock('../db', () => db);

import {
	deleteConnection,
	getGuestAccessToken,
	getStoredAccessToken,
	type ProviderOAuth,
} from './connections';
import { decrypt, encrypt } from '../utils';

const NOW = new Date('2026-10-23T12:00:00Z');
const inMinutes = (m: number) => new Date(NOW.getTime() + m * 60_000);
const oauth = (overrides: Partial<ProviderOAuth> = {}): ProviderOAuth => ({
	provider: 'spotify',
	label: 'Spotify',
	authorizeUrl: vi.fn(),
	requestToken: vi.fn(),
	...overrides,
});
const stored = (expiresAt: Date) => ({
	accessToken: encrypt('old-token'),
	refreshToken: encrypt('refresh'),
	expiresAt,
	providerAccountId: 'acct',
});

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	vi.useRealTimers();
});

describe('getStoredAccessToken', () => {
	it('reports no connection', async () => {
		db.findConnection.mockResolvedValue(null);
		expect(await getStoredAccessToken(oauth(), 'u1')).toEqual({ status: 'none' });
	});

	it('uses a fresh stored token without refreshing', async () => {
		const provider = oauth();
		db.findConnection.mockResolvedValue(stored(inMinutes(30)));
		expect(await getStoredAccessToken(provider, 'u1')).toEqual({
			status: 'ok',
			accessToken: 'old-token',
			providerAccountId: 'acct',
		});
		expect(provider.requestToken).not.toHaveBeenCalled();
	});

	it('refreshes a token about to expire and stores the new one encrypted', async () => {
		db.findConnection.mockResolvedValue(stored(inMinutes(4)));
		const provider = oauth({
			requestToken: vi.fn().mockResolvedValue({ accessToken: 'new-token', expiresIn: 3600 }),
		});

		expect(await getStoredAccessToken(provider, 'u1')).toMatchObject({
			status: 'ok',
			accessToken: 'new-token',
		});
		const saved = db.updateConnectionTokens.mock.calls[0][2];
		expect(decrypt(saved.accessToken)).toBe('new-token');
		expect(decrypt(saved.refreshToken)).toBe('refresh');
		expect(saved.expiresAt).toEqual(inMinutes(60));
	});

	it('removes a revoked connection', async () => {
		db.findConnection.mockResolvedValue(stored(inMinutes(-1)));
		const provider = oauth({
			requestToken: vi.fn().mockRejectedValue({
				response: { status: 400, data: { error: 'invalid_grant' } },
			}),
		});
		expect(await getStoredAccessToken(provider, 'u1')).toEqual({ status: 'revoked' });
		expect(db.removeConnection).toHaveBeenCalledWith('u1', 'spotify');
	});

	it('keeps the connection on temporary failures', async () => {
		db.findConnection.mockResolvedValue(stored(inMinutes(-1)));
		const err = { response: { status: 503 } };
		await expect(
			getStoredAccessToken(oauth({ requestToken: vi.fn().mockRejectedValue(err) }), 'u1'),
		).rejects.toBe(err);
		expect(db.removeConnection).not.toHaveBeenCalled();
	});
});

describe('getGuestAccessToken', () => {
	it('refreshes an expired guest token with the decrypted refresh token', async () => {
		const provider = oauth({ requestToken: vi.fn().mockResolvedValue({ accessToken: 'fresh' }) });
		expect(
			await getGuestAccessToken(provider, {
				accessToken: 'stale',
				refreshToken: encrypt('guest-refresh'),
				expiresAt: inMinutes(1).toISOString(),
			}),
		).toBe('fresh');
		expect(provider.requestToken).toHaveBeenCalledWith({
			grant_type: 'refresh_token',
			refresh_token: 'guest-refresh',
		});
	});
});

describe('deleteConnection', () => {
	it('revokes the token when supported and always removes the connection', async () => {
		const revoke = vi.fn().mockRejectedValue(new Error('down'));
		db.findConnection.mockResolvedValue(stored(inMinutes(30)));
		await deleteConnection(oauth({ revoke }), 'u1');
		expect(revoke).toHaveBeenCalledWith('refresh');
		expect(db.removeConnection).toHaveBeenCalledWith('u1', 'spotify');
	});
});
