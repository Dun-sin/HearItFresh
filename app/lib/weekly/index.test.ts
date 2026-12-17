import { afterEach, describe, expect, it, vi } from 'vitest';

const shuffleMock = vi.hoisted(() => vi.fn(<T,>(items: T[]) => [...items]));
vi.mock('../utils', async (importOriginal) => ({
	...(await importOriginal<typeof import('../utils')>()),
	shuffle: shuffleMock,
}));
import {
	applyUserSettingsToWeeklyOptions,
	buildWeeklyMixName,
	buildWeeklyOptionsKey,
	countWeeklyActivityMatches,
	decideWeeklyActivity,
	editWeeklyGenerationOptions,
	isWeeklyPlaylistTooFresh,
	pickCohesiveWeeklySeeds,
	resolveWeeklyGenerationOptions,
	type WeeklyCandidateTrack,
} from '.';

const t = (id: string, artist: string, name = `Track ${id}`): WeeklyCandidateTrack => ({
	id,
	name,
	artist: [artist],
});

describe('weekly options key & naming', () => {
	it('produces the same key for identical Options regardless of extra fields', () => {
		expect(
			buildWeeklyOptionsKey({ isNotPopular: true, yearRange: { from: 2010, to: 2019 } }),
		).toBe(
			buildWeeklyOptionsKey({
				isNotPopular: true,
				isDifferentSound: false,
				artist: null,
				yearRange: { from: 2010, to: 2019 },
			}),
		);
	});

	it('differentiates distinct Options combinations', () => {
		const base = buildWeeklyOptionsKey({});
		const nonPop = buildWeeklyOptionsKey({ isNotPopular: true });
		const diffSound = buildWeeklyOptionsKey({ isDifferentSound: true });
		const artist = buildWeeklyOptionsKey({ artist: { id: 'a1', name: 'Drake' } });
		const years = buildWeeklyOptionsKey({ yearRange: { from: 2015 } });

		expect(new Set([base, nonPop, diffSound, artist, years]).size).toBe(5);
	});

	it('formats readable weekly mix names', () => {
		expect(buildWeeklyMixName({})).toBe('HearItFresh Weekly');
		expect(
			buildWeeklyMixName({
				isNotPopular: true,
				yearRange: { from: 2010, to: 2019 },
			}),
		).toBe('HearItFresh Weekly · Less popular · 2010–2019');
		expect(
			buildWeeklyMixName({
				artist: { id: 'a1', name: 'PVRIS' },
				isDifferentSound: true,
			}),
		).toBe('HearItFresh Weekly · PVRIS · Different sound');
	});
});

describe('pickCohesiveWeeklySeeds', () => {
	it('prioritizes short-term tracks with repeated artist habits and caps per artist at 2', () => {
		const shortTerm = [
			t('1', 'ArtistA'),
			t('2', 'ArtistA'),
			t('3', 'ArtistA'),
			t('4', 'ArtistB'),
			t('5', 'ArtistB'),
			t('6', 'ArtistC'),
			t('7', 'ArtistD'),
			t('8', 'ArtistE'),
		];
		const picked = pickCohesiveWeeklySeeds(shortTerm, [], [], 6);
		expect(picked).toHaveLength(6);
		expect(picked.filter((x) => x.artist[0] === 'ArtistA')).toHaveLength(2);
		expect(picked.filter((x) => x.artist[0] === 'ArtistB')).toHaveLength(2);
	});

	it('rotates away from last week seeds when other strong short-term tracks exist', () => {
		const shortTerm = [
			t('1', 'A'),
			t('2', 'B'),
			t('3', 'C'),
			t('4', 'D'),
			t('5', 'E'),
			t('6', 'F'),
			t('7', 'G'),
		];
		const picked = pickCohesiveWeeklySeeds(shortTerm, [], ['1', '2'], 5);
		const ids = picked.map((x) => x.id);
		expect(ids).toContain('3');
		expect(ids).toContain('4');
		expect(ids).toContain('5');
		expect(ids).toContain('6');
	});

	afterEach(() => shuffleMock.mockImplementation((items) => [...items]));

	it('varies seeds by picking at random from only the best 2× count', () => {
		shuffleMock.mockImplementation((items) => [...items].reverse());
		const shortTerm = Array.from({ length: 30 }, (_, i) => t(`${i}`, `Artist${i}`));

		const ids = pickCohesiveWeeklySeeds(shortTerm, [], [], 5).map((x) => x.id);

		expect(ids).toEqual(['9', '8', '7', '6', '5']);
	});
});

describe('applyUserSettingsToWeeklyOptions', () => {
	const stored = {
		isNotPopular: true,
		isDifferent: false,
		isDifferentSound: true,
		yearRange: { from: 2010 },
		ignoreGenre: true,
		themeFilters: { grief: 'restrict' as const },
		paceMix: { fast: 70 },
	};

	it('keeps the snapshot when the user has never saved settings', () => {
		expect(applyUserSettingsToWeeklyOptions(stored, null)).toBe(stored);
	});

	it('replaces snapshotted settings with live ones but keeps mix identity', () => {
		expect(
			applyUserSettingsToWeeklyOptions(stored, {
				themeFilters: {},
				paceMix: null,
				soundMix: { similar: 40 },
				ignoreGenre: false,
			}),
		).toEqual({
			isNotPopular: true,
			isDifferent: false,
			isDifferentSound: true,
			yearRange: { from: 2010 },
		});
	});
});

describe('weekly settings modes & edits', () => {
	it('follows live Settings by default but keeps the saved snapshot in snapshot mode', () => {
		const stored = {
			generationOptions: { isNotPopular: true, isDifferent: false, paceMix: { fast: 70 } },
		};
		const live = { paceMix: { fast: 20 } };

		expect(resolveWeeklyGenerationOptions(stored, live).paceMix).toEqual({ fast: 20 });
		expect(
			resolveWeeklyGenerationOptions({ ...stored, settingsMode: 'snapshot' }, live).paceMix,
		).toEqual({ fast: 70 });
	});

	it('editing Options keeps the snapshot, and a new snapshot drops what it omits', () => {
		const current = {
			isNotPopular: false,
			isDifferent: true,
			themeFilters: { grief: 'restrict' as const },
			paceMix: { fast: 70 },
		};

		expect(
			editWeeklyGenerationOptions(current, {
				options: { isNotPopular: true, yearRange: { from: 2010 } },
			}),
		).toEqual({ ...current, isNotPopular: true, yearRange: { from: 2010 } });

		expect(
			editWeeklyGenerationOptions(current, { snapshot: { soundMix: { similar: 40 } } }),
		).toEqual({ isNotPopular: false, isDifferent: true, soundMix: { similar: 40 } });
	});
});

describe('isWeeklyPlaylistTooFresh', () => {
	it('keeps a playlist made days before Monday until the following Monday', () => {
		const now = Date.now();
		const daysAgo = (d: number) => new Date(now - d * 24 * 60 * 60 * 1000);

		expect(isWeeklyPlaylistTooFresh(daysAgo(1), now)).toBe(true);
		expect(isWeeklyPlaylistTooFresh(daysAgo(3.9).toISOString(), now)).toBe(true);
		expect(isWeeklyPlaylistTooFresh(daysAgo(4), now)).toBe(false);
		expect(isWeeklyPlaylistTooFresh(null, now)).toBe(false);
	});
});

describe('countWeeklyActivityMatches', () => {
	it('counts unique overlaps between last week tracks and recent listening signals', () => {
		expect(
			countWeeklyActivityMatches(
				['t1', 't2', 't3', 't4', 't5', 't6'],
				['t2', 't4', 't6', 't99', 't2'],
			),
		).toBe(3);
	});
});

describe('decideWeeklyActivity', () => {
	const lastTrackIds = Array.from({ length: 100 }, (_, i) => `t${i}`);

	it('refreshes at 30% listened, and only fully silent weeks count toward auto-pause', () => {
		const played = (n: number) => lastTrackIds.slice(0, n);

		expect(
			decideWeeklyActivity({ lastTrackIds, activityTrackIds: played(30), consecutiveSkips: 4 }),
		).toMatchObject({ refresh: true, matches: 30, required: 30 });

		expect(
			decideWeeklyActivity({ lastTrackIds, activityTrackIds: played(29), consecutiveSkips: 9 }),
		).toMatchObject({ refresh: false, consecutiveSkips: 0, optedOut: false });

		expect(
			decideWeeklyActivity({ lastTrackIds, activityTrackIds: ['other'], consecutiveSkips: 9 }),
		).toMatchObject({ refresh: false, consecutiveSkips: 10, optedOut: true });
	});
});
