import { createHmac, timingSafeEqual } from 'crypto';
import type { NextResponse } from 'next/server';

export const SESSION_COOKIE = 'hif_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

const sign = (payload: string) =>
	createHmac('sha256', process.env.SECRET_KEY as string)
		.update(`session:${payload}`)
		.digest('base64url');

export function createSessionToken(userId: string): string {
	const payload = Buffer.from(
		JSON.stringify({ u: userId, e: Date.now() + SESSION_TTL_SECONDS * 1000 }),
	).toString('base64url');
	return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | null | undefined): string | null {
	if (!token) return null;
	const dot = token.indexOf('.');
	if (dot <= 0) return null;

	const payload = token.slice(0, dot);
	const sig = Buffer.from(token.slice(dot + 1));
	const expected = Buffer.from(sign(payload));
	if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) {
		return null;
	}

	try {
		const { u, e } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
		if (typeof u !== 'string' || !u) return null;
		if (typeof e !== 'number' || Date.now() > e) return null;
		return u;
	} catch {
		return null;
	}
}

function readCookie(req: Request, name: string): string | null {
	const header = req.headers.get('cookie');
	if (!header) return null;
	for (const part of header.split(';')) {
		const eq = part.indexOf('=');
		if (eq === -1) continue;
		if (part.slice(0, eq).trim() === name) {
			return decodeURIComponent(part.slice(eq + 1).trim());
		}
	}
	return null;
}

export const getSessionUserId = (req: Request): string | null =>
	verifySessionToken(readCookie(req, SESSION_COOKIE));

const cookieOptions = {
	httpOnly: true,
	sameSite: 'lax' as const,
	secure: process.env.NODE_ENV === 'production',
	path: '/',
};

export function setSessionCookie(res: NextResponse, userId: string): NextResponse {
	res.cookies.set(SESSION_COOKIE, createSessionToken(userId), {
		...cookieOptions,
		maxAge: SESSION_TTL_SECONDS,
	});
	return res;
}

export function clearSessionCookie(res: NextResponse): NextResponse {
	res.cookies.set(SESSION_COOKIE, '', { ...cookieOptions, maxAge: 0 });
	return res;
}
