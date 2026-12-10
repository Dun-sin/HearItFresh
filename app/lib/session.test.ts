import { afterEach, describe, expect, it, vi } from 'vitest';

import {
	SESSION_COOKIE,
	createSessionToken,
	getSessionUserId,
	verifySessionToken,
} from './session';

afterEach(() => {
	vi.useRealTimers();
});

const withCookie = (cookie: string) =>
	new Request('http://localhost/api/x', { headers: { cookie } });

describe('session', () => {
	it('reads the signed-in user from the session cookie among others', () => {
		const token = createSessionToken('u1');
		expect(getSessionUserId(withCookie(`theme=dark; ${SESSION_COOKIE}=${token}`))).toBe('u1');
		expect(getSessionUserId(new Request('http://localhost/api/x'))).toBeNull();
	});

	it('rejects a token whose user was swapped or that was signed with another secret', () => {
		const [payload, sig] = createSessionToken('u1').split('.');
		const forged = Buffer.from(
			Buffer.from(payload, 'base64url').toString('utf8').replace('u1', 'victim'),
		).toString('base64url');
		expect(verifySessionToken(`${forged}.${sig}`)).toBeNull();

		const original = process.env.SECRET_KEY;
		process.env.SECRET_KEY = 'another-secret';
		const foreign = createSessionToken('u1');
		process.env.SECRET_KEY = original;
		expect(verifySessionToken(foreign)).toBeNull();
	});

	it('expires after thirty days', () => {
		vi.useFakeTimers();
		const issuedAt = Date.now();
		const token = createSessionToken('u1');

		vi.setSystemTime(issuedAt + 29 * 24 * 60 * 60 * 1000);
		expect(verifySessionToken(token)).toBe('u1');

		vi.setSystemTime(issuedAt + 31 * 24 * 60 * 60 * 1000);
		expect(verifySessionToken(token)).toBeNull();
	});
});
