import { describe, expect, it } from 'vitest';
import { WEEKLY_MIN_PLAYLIST_AGE_MS } from '.';
import { nextWeeklyRunAt } from './schedule';

const DAY = 24 * 60 * 60 * 1000;

describe('nextWeeklyRunAt', () => {
	it('lands on 6am local time on the refresh day, across a DST change', () => {
		// Wed 4 Mar 2026; Los Angeles moves to PDT (UTC-7) on Sun 8 Mar
		const at = nextWeeklyRunAt({
			refreshDay: 1,
			timezone: 'America/Los_Angeles',
			now: Date.UTC(2026, 2, 4, 12),
		});
		expect(at.toISOString()).toBe('2026-03-09T13:00:00.000Z');
	});

	it('skips a refresh day that comes before the minimum playlist age', () => {
		const lastRunAt = new Date();
		const tomorrow = (lastRunAt.getUTCDay() + 1) % 7;
		const at = nextWeeklyRunAt({
			refreshDay: tomorrow,
			timezone: 'UTC',
			lastRunAt,
			now: lastRunAt.getTime(),
		});

		expect(at.getTime() - lastRunAt.getTime()).toBeGreaterThanOrEqual(WEEKLY_MIN_PLAYLIST_AGE_MS);
		expect(at.getTime() - lastRunAt.getTime()).toBeLessThan(9 * DAY);
		expect(at.getUTCDay()).toBe(tomorrow);
		expect(at.getUTCHours()).toBe(6);
	});

	it('falls back to UTC for an unknown time zone', () => {
		const now = Date.now();
		expect(
			nextWeeklyRunAt({ refreshDay: 3, timezone: 'Mars/Olympus', now }).toISOString(),
		).toBe(nextWeeklyRunAt({ refreshDay: 3, timezone: 'UTC', now }).toISOString());
	});
});
