import type { GenerationOptions } from '@/app/types';
import type { YearRange } from '../releaseYear/range';
import { sanitizeUserSettings } from '../userSettings';
import { cleanMusicMetadata } from '../utils';

export const MAX_ACTIVE_WEEKLY_MIXES = 2;
export const WEEKLY_ACTIVITY_MIN_MATCHES = 5;
export const WEEKLY_MAX_CONSECUTIVE_SKIPS = 10;
export const WEEKLY_SEED_COUNT = 7;

export const WEEKLY_SOURCE_ID = 'spotify:weekly';
export const WEEKLY_SOURCE_NAME = 'HearItFresh Weekly';
export const WEEKLY_SOURCE_PREFIX = 'spotify:weekly:';

export const weeklySourceId = (weeklyMixId: string): string =>
	`${WEEKLY_SOURCE_PREFIX}${weeklyMixId}`;

export const isWeeklySourceId = (id?: string | null): boolean =>
	Boolean(
		id && (id === WEEKLY_SOURCE_ID || id.startsWith(WEEKLY_SOURCE_PREFIX)),
	);

export type WeeklyArtistSelection = {
	id: string;
	name: string;
	image?: string;
};

/** The workspace Options that uniquely identify a Weekly mix (independent of global Settings). */
export type WeeklyIdentityOptions = {
	isNotPopular?: boolean;
	isDifferentSound?: boolean;
	artist?: WeeklyArtistSelection | null;
	yearRange?: YearRange | null;
};

/** Full snapshot stored in WeeklyMix.options JSON column (identity Options + snapshotted Settings). */
export type StoredWeeklyOptions = {
	generationOptions: GenerationOptions;
	artist?: WeeklyArtistSelection | null;
};

const normalizeYear = (value: unknown): number | null =>
	typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null;

/**
 * Deterministic key based ONLY on workspace Options (not global Settings like themes/pace/soundMix/ignoreGenre),
 * so a user can have distinct weekly mixes per Options combination without duplicates.
 */
export function buildWeeklyOptionsKey(input: WeeklyIdentityOptions): string {
	const isNotPopular = Boolean(input.isNotPopular);
	const isDifferentSound = Boolean(input.isDifferentSound);
	const artistId = input.artist?.id?.trim() || '';
	const yearFrom = normalizeYear(input.yearRange?.from);
	const yearTo = normalizeYear(input.yearRange?.to);

	return [
		`np:${isNotPopular ? 1 : 0}`,
		`ds:${isDifferentSound ? 1 : 0}`,
		`ar:${artistId}`,
		`yf:${yearFrom ?? ''}`,
		`yt:${yearTo ?? ''}`,
	].join('|');
}

// null settings = user never synced; keep the mix's creation-time snapshot
export function applyUserSettingsToWeeklyOptions(
	stored: GenerationOptions,
	rawSettings: unknown,
): GenerationOptions {
	if (!rawSettings) return stored;
	const settings = sanitizeUserSettings(rawSettings);
	const {
		themeFilters: _themes,
		paceMix: _pace,
		soundMix: _sound,
		ignoreGenre: _ignore,
		...identity
	} = stored;
	const hasThemes = Object.keys(settings.themeFilters ?? {}).length > 0;

	return {
		...identity,
		...(settings.ignoreGenre ? { ignoreGenre: true } : {}),
		...(hasThemes ? { themeFilters: settings.themeFilters } : {}),
		...(settings.paceMix ? { paceMix: settings.paceMix } : {}),
		...(settings.soundMix && !identity.isDifferentSound
			? { soundMix: settings.soundMix }
			: {}),
	};
}

export function formatYearRangeLabel(yearRange?: YearRange | null): string | null {
	const from = normalizeYear(yearRange?.from);
	const to = normalizeYear(yearRange?.to);
	if (from === null && to === null) return null;
	if (from !== null && to !== null) return `${from}–${to}`;
	if (from !== null) return `${from}+`;
	return `≤${to}`;
}

export function buildWeeklyOptionLabels(input: WeeklyIdentityOptions): string[] {
	const labels: string[] = [];
	if (input.artist?.name) labels.push(input.artist.name);
	if (input.isNotPopular) labels.push('Less popular');
	if (input.isDifferentSound) labels.push('Different sound');
	const yearLabel = formatYearRangeLabel(input.yearRange);
	if (yearLabel) labels.push(yearLabel);
	return labels;
}

export function buildWeeklyMixName(input: WeeklyIdentityOptions): string {
	const labels = buildWeeklyOptionLabels(input);
	if (labels.length === 0) return 'HearItFresh Weekly';
	return `HearItFresh Weekly · ${labels.join(' · ')}`;
}

export type WeeklyCandidateTrack = {
	id: string;
	name: string;
	artist: string[];
	image?: string;
};

/**
 * Picks cohesive seed tracks representing the user's clearest current listening habit.
 * Favors short-term top tracks and artists that appear repeatedly across their top listens,
 * lightly deprioritizes seeds used in the previous week, and caps tracks per primary artist
 * at 2 so one artist doesn't dominate the entire seed set.
 */
export function pickCohesiveWeeklySeeds(
	shortTermTracks: WeeklyCandidateTrack[],
	mediumTermTracks: WeeklyCandidateTrack[],
	lastSeedIds: string[] = [],
	count = WEEKLY_SEED_COUNT,
): WeeklyCandidateTrack[] {
	const seen = new Set<string>();
	const pool: Array<{ track: WeeklyCandidateTrack; fromShortTerm: boolean; rank: number }> = [];

	const addList = (tracks: WeeklyCandidateTrack[], fromShortTerm: boolean) => {
		tracks.forEach((track, idx) => {
			if (!track?.id || !track.name) return;
			const primaryArtist = (track.artist[0] ?? '').toLowerCase();
			const titleKey = `${cleanMusicMetadata(track.name).toLowerCase()}|${primaryArtist}`;
			if (seen.has(track.id) || seen.has(titleKey)) return;
			seen.add(track.id);
			seen.add(titleKey);
			pool.push({ track, fromShortTerm, rank: idx });
		});
	};

	addList(shortTermTracks, true);
	addList(mediumTermTracks, false);

	if (pool.length <= count) return pool.map((p) => p.track);

	// Count artist appearances across the user's top tracks — repeated artists signal a clearer habit
	const artistCounts = new Map<string, number>();
	for (const { track } of pool) {
		const primary = (track.artist[0] ?? '').toLowerCase();
		if (!primary) continue;
		artistCounts.set(primary, (artistCounts.get(primary) ?? 0) + 1);
	}

	const prevSeeds = new Set(lastSeedIds);
	const scored = pool.map(({ track, fromShortTerm, rank }) => {
		const primary = (track.artist[0] ?? '').toLowerCase();
		const habitCount = primary ? (artistCounts.get(primary) ?? 1) : 1;
		const shortTermBonus = fromShortTerm ? 20 : 0;
		const rankScore = Math.max(0, 25 - rank);
		const habitBonus = Math.min(habitCount - 1, 4) * 6;
		const repeatPenalty = prevSeeds.has(track.id) ? 10 : 0;
		return {
			track,
			primary,
			score: shortTermBonus + rankScore + habitBonus - repeatPenalty,
		};
	});

	scored.sort((a, b) => b.score - a.score);

	const picked: WeeklyCandidateTrack[] = [];
	const pickedPerArtist = new Map<string, number>();

	for (const item of scored) {
		if (picked.length >= count) break;
		const used = item.primary ? (pickedPerArtist.get(item.primary) ?? 0) : 0;
		if (item.primary && used >= 2) continue;
		picked.push(item.track);
		if (item.primary) pickedPerArtist.set(item.primary, used + 1);
	}

	// If strict per-artist cap left us short, fill remaining slots by score
	if (picked.length < count) {
		const pickedIds = new Set(picked.map((t) => t.id));
		for (const item of scored) {
			if (picked.length >= count) break;
			if (pickedIds.has(item.track.id)) continue;
			picked.push(item.track);
			pickedIds.add(item.track.id);
		}
	}

	return picked;
}

/**
 * Counts how many unique tracks from last week's playlist appear in the user's
 * recent listening signals (short-term top tracks, recently played, or saved tracks).
 */
export function countWeeklyActivityMatches(
	lastTrackIds: string[],
	recentTrackIds: Iterable<string>,
): number {
	if (lastTrackIds.length === 0) return 0;
	const recent =
		recentTrackIds instanceof Set ? recentTrackIds : new Set(recentTrackIds);
	const matched = new Set<string>();
	for (const id of lastTrackIds) {
		if (recent.has(id)) matched.add(id);
	}
	return matched.size;
}
