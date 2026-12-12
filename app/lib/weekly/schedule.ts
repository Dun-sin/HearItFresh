import { WEEKLY_MIN_PLAYLIST_AGE_MS } from '.';

export const WEEKLY_REFRESH_HOUR = 6;
export const DEFAULT_WEEKLY_REFRESH_DAY = 1;

const WEEKDAY_ABBRS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const isWeekday = (v: unknown): v is number =>
	typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 6;

export function normalizeTimezone(tz: unknown): string {
	if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return 'UTC';
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: tz });
		return tz;
	} catch {
		return 'UTC';
	}
}

export const browserTimezone = (): string =>
	normalizeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);

function zonedParts(instant: number, timeZone: string) {
	const parts: Record<string, string> = {};
	for (const { type, value } of new Intl.DateTimeFormat('en-US', {
		timeZone,
		hourCycle: 'h23',
		weekday: 'short',
		year: 'numeric',
		month: 'numeric',
		day: 'numeric',
		hour: 'numeric',
		minute: 'numeric',
		second: 'numeric',
	}).formatToParts(new Date(instant))) {
		parts[type] = value;
	}
	return {
		year: Number(parts.year),
		month: Number(parts.month),
		day: Number(parts.day),
		hour: Number(parts.hour) % 24,
		minute: Number(parts.minute),
		second: Number(parts.second),
		weekday: WEEKDAY_ABBRS.indexOf(parts.weekday),
	};
}

const offsetAt = (instant: number, timeZone: string) => {
	const p = zonedParts(instant, timeZone);
	return (
		Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) -
		Math.floor(instant / 1000) * 1000
	);
};

// second pass corrects the guess when it lands on the other side of a DST change
function zonedTimeToUtc(
	year: number,
	month: number,
	day: number,
	hour: number,
	timeZone: string,
): number {
	const guess = Date.UTC(year, month - 1, day, hour);
	const first = guess - offsetAt(guess, timeZone);
	return guess - offsetAt(first, timeZone);
}

export const localWeekday = (instant: number, timezone: string): number =>
	zonedParts(instant, normalizeTimezone(timezone)).weekday;

/**
 * The next 6am local on `refreshDay` that is after `now` and at least the
 * minimum playlist age after `lastRunAt`, so a fresh playlist always survives a few days.
 */
export function nextWeeklyRunAt({
	refreshDay,
	timezone,
	lastRunAt,
	now = Date.now(),
}: {
	refreshDay: number;
	timezone: string;
	lastRunAt?: Date | string | null;
	now?: number;
}): Date {
	const tz = normalizeTimezone(timezone);
	const day = isWeekday(refreshDay) ? refreshDay : DEFAULT_WEEKLY_REFRESH_DAY;
	const last = lastRunAt ? new Date(lastRunAt).getTime() : NaN;
	const notBefore = Number.isFinite(last)
		? Math.max(now, last + WEEKLY_MIN_PLAYLIST_AGE_MS)
		: now;

	const start = zonedParts(notBefore, tz);
	for (let i = 0; i <= 14; i++) {
		const date = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
		if (date.getUTCDay() !== day) continue;
		const at = zonedTimeToUtc(
			date.getUTCFullYear(),
			date.getUTCMonth() + 1,
			date.getUTCDate(),
			WEEKLY_REFRESH_HOUR,
			tz,
		);
		if (at > notBefore) return new Date(at);
	}
	throw new Error(`No ${WEEKDAY_ABBRS[day]} found after ${new Date(notBefore).toISOString()}`);
}

// 2023-01-01 was a Sunday, so day n of that week names weekday n
export const weekdayName = (day: number, style: 'long' | 'short' = 'long') =>
	new Date(Date.UTC(2023, 0, 1 + day)).toLocaleDateString(undefined, {
		weekday: style,
		timeZone: 'UTC',
	});

export const formatWeeklyRunDate = (at: Date | string, timezone: string) =>
	new Date(at).toLocaleDateString(undefined, {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		timeZone: normalizeTimezone(timezone),
	});
