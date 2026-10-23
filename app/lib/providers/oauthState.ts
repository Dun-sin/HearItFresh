import { createHmac, timingSafeEqual } from 'crypto';

/** How long a signed connect `state` value stays valid for. */
const STATE_TTL_MS = 10 * 60 * 1000;

const sign = (payload: string) =>
	createHmac('sha256', process.env.SECRET_KEY as string)
		.update(payload)
		.digest('hex');

export function signOAuthState(userId?: string | null): string {
	const expiresAt = Date.now() + STATE_TTL_MS;
	const payload = `${userId ?? ''}.${expiresAt}`;
	return Buffer.from(`${payload}.${sign(payload)}`).toString('base64url');
}

export type OAuthStateResult = { ok: true; userId: string | null } | { ok: false };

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

		// `< 0`, not `<= 0`: a guest's payload has no subject, so it's
		// `.<expiresAt>` and the separator legitimately sits at index 0.
		const payloadLastDot = payload.lastIndexOf('.');
		if (payloadLastDot < 0) return { ok: false };
		const userId = payload.slice(0, payloadLastDot);
		const expiresAt = Number(payload.slice(payloadLastDot + 1));
		if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) {
			return { ok: false };
		}
		return { ok: true, userId: userId || null };
	} catch {
		return { ok: false };
	}
}
