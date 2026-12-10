import { createHmac, timingSafeEqual } from 'crypto';

/** How long a signed connect `state` value stays valid for. */
const STATE_TTL_MS = 10 * 60 * 1000;

const sign = (payload: string) =>
	createHmac('sha256', process.env.SECRET_KEY as string)
		.update(payload)
		.digest('hex');

export function signOAuthState(
	userId?: string | null,
	returnOrigin?: string | null,
): string {
	const expiresAt = Date.now() + STATE_TTL_MS;
	const payload = JSON.stringify({
		u: userId || null,
		e: expiresAt,
		...(returnOrigin ? { o: returnOrigin } : {}),
	});
	return Buffer.from(`${payload}.${sign(payload)}`).toString('base64url');
}

export type OAuthStateResult =
	| { ok: true; userId: string | null; returnOrigin: string | null }
	| { ok: false };

export function verifyOAuthState(state: string): OAuthStateResult {
	try {
		const decoded = Buffer.from(state, 'base64url').toString('utf8');
		const lastDot = decoded.lastIndexOf('.');
		if (lastDot <= 0) return { ok: false };
		const payload = decoded.slice(0, lastDot);
		const sig = decoded.slice(lastDot + 1);

		const sigBuf = Buffer.from(sig, 'hex');
		const expectedBuf = Buffer.from(sign(payload), 'hex');
		if (
			sigBuf.length !== expectedBuf.length ||
			!timingSafeEqual(sigBuf, expectedBuf)
		) {
			return { ok: false };
		}

		const parsed = JSON.parse(payload) as {
			u?: unknown;
			e?: unknown;
			o?: unknown;
		};
		if (
			typeof parsed.e !== 'number' ||
			!Number.isFinite(parsed.e) ||
			Date.now() > parsed.e
		) {
			return { ok: false };
		}
		return {
			ok: true,
			userId: typeof parsed.u === 'string' && parsed.u ? parsed.u : null,
			returnOrigin: typeof parsed.o === 'string' && parsed.o ? parsed.o : null,
		};
	} catch {
		return { ok: false };
	}
}
