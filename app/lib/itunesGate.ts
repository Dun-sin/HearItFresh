import { axiosErrors } from './retry';

const DEFAULT_BLOCK_MS = 60_000;
// iTunes answers 403 as well as 429 when it rate-limits
const RATE_LIMIT_STATUSES = new Set([403, 429]);

let blockedUntil = 0;

/** iTunes limits per server IP, so one 429 means every iTunes caller should stay away until it lifts. */
export const isItunesBlocked = () => Date.now() < blockedUntil;

/** True (and blocks iTunes) when `err` is an iTunes rate limit. */
export function blockItunesIfRateLimited(err: unknown): boolean {
	const status = axiosErrors.status(err);
	if (status === undefined || !RATE_LIMIT_STATUSES.has(status)) return false;

	const wait = axiosErrors.retryAfterMs(err) ?? DEFAULT_BLOCK_MS;
	const until = Date.now() + wait;
	if (until > blockedUntil) {
		blockedUntil = until;
		console.warn(`iTunes rate limit, skipping iTunes for ${Math.round(wait / 1000)}s`);
	}
	return true;
}
