import type { GenerationOptions } from '@/app/types';
import type { YearRange } from '../releaseYear/range';
import { isThemeSlug, type ThemeFilters } from '../themes/slugs';
import { MAX_SEEDS } from '../seedLimits';
import { sanitizeUserSettings } from '../userSettings';
import { cleanMusicMetadata, shuffle } from '../utils';

export const MAX_ACTIVE_WEEKLY_MIXES = 2;
export const MAX_SAVED_WEEKLY_MIXES = 10;
export const WEEKLY_ACTIVITY_MIN_SHARE = 0.3;
export const WEEKLY_MAX_CONSECUTIVE_SKIPS = 10;
export const WEEKLY_SEED_COUNT = MAX_SEEDS;
const WEEKLY_SEED_SHORTLIST_FACTOR = 2;
export const WEEKLY_MIN_PLAYLIST_AGE_MS = 4 * 24 * 60 * 60 * 1000;

export const WEEKLY_MANUAL_RUN_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const WEEKLY_RUN_STALE_MS = 15 * 60 * 1000;

/** A playlist this young is kept until its next refresh day so the user has time to listen to it. */
export function isWeeklyPlaylistTooFresh(
	lastRunAt: Date | string | null | undefined,
	now: number = Date.now(),
): boolean {
	if (!lastRunAt) return false;
	const ranAt = new Date(lastRunAt).getTime();
	return Number.isFinite(ranAt) && now - ranAt < WEEKLY_MIN_PLAYLIST_AGE_MS;
}

const timeOf = (value: Date | string | null | undefined) =>
	value ? new Date(value).getTime() : NaN;

/** When the mix can next be run by hand, or null if it can be run now. */
export function weeklyManualRunAvailableAt(
	manualRunAt: Date | string | null | undefined,
	now: number = Date.now(),
): Date | null {
	const at = timeOf(manualRunAt) + WEEKLY_MANUAL_RUN_COOLDOWN_MS;
	return Number.isFinite(at) && at > now ? new Date(at) : null;
}

export type WeeklyRunProgress = 'running' | 'stalled' | null;

/** A manual run is in progress until a later success or failure is recorded. */
export function weeklyManualRunProgress(
	mix: {
		enabled: boolean;
		manualRunAt: Date | string | null;
		lastRunAt: Date | string | null;
		lastSkippedAt: Date | string | null;
	},
	now: number = Date.now(),
): WeeklyRunProgress {
	const requested = timeOf(mix.manualRunAt);
	if (!mix.enabled || !Number.isFinite(requested)) return null;
	const settled = Math.max(
		timeOf(mix.lastRunAt) || 0,
		timeOf(mix.lastSkippedAt) || 0,
	);
	if (settled >= requested) return null;
	return now - requested > WEEKLY_RUN_STALE_MS ? 'stalled' : 'running';
}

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

/** 'follow' runs with the user's current Settings; 'snapshot' runs with the Settings saved on the mix. */
export type WeeklySettingsMode = 'follow' | 'snapshot';

/** Full snapshot stored in WeeklyMix.options JSON column (identity Options + snapshotted Settings). */
export type StoredWeeklyOptions = {
	generationOptions: GenerationOptions;
	artist?: WeeklyArtistSelection | null;
	settingsMode?: WeeklySettingsMode;
};

export const isWeeklySettingsMode = (v: unknown): v is WeeklySettingsMode =>
	v === 'follow' || v === 'snapshot';

// mixes saved before modes existed have none and already follow live Settings
export const weeklySettingsModeOf = (
	stored?: Pick<StoredWeeklyOptions, 'settingsMode'> | null,
): WeeklySettingsMode =>
	stored?.settingsMode === 'snapshot' ? 'snapshot' : 'follow';

const DEFAULT_GENERATION_OPTIONS: GenerationOptions = {
	isNotPopular: false,
	isDifferent: false,
};

export const storedGenerationOptions = (
	stored?: StoredWeeklyOptions | null,
): GenerationOptions => stored?.generationOptions ?? DEFAULT_GENERATION_OPTIONS;

export function weeklyIdentityOf(
	stored?: StoredWeeklyOptions | null,
): WeeklyIdentityOptions {
	const gen = storedGenerationOptions(stored);
	return {
		isNotPopular: gen.isNotPopular,
		isDifferentSound: gen.isDifferentSound,
		artist: stored?.artist ?? null,
		yearRange: gen.yearRange,
	};
}

const sanitizeYear = (raw: unknown): number | undefined => {
	if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
	const yr = Math.trunc(raw);
	return yr >= 1900 && yr <= 2100 ? yr : undefined;
};

const sanitizePct = (raw: unknown): number | undefined => {
	if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
	return raw >= 0 && raw <= 100 ? Math.round(raw) : undefined;
};

const sanitizeThemeFilters = (raw: unknown): ThemeFilters | undefined => {
	if (!raw || typeof raw !== 'object') return undefined;
	const clean: ThemeFilters = {};
	for (const [slug, state] of Object.entries(raw as Record<string, unknown>)) {
		if (isThemeSlug(slug) && state === 'restrict') {
			clean[slug] = 'restrict';
		}
	}
	return Object.keys(clean).length > 0 ? clean : undefined;
};

/** Sanitizes untrusted client options into the shape stored on a Weekly mix. */
export function buildWeeklyGenerationOptions(
	raw: Partial<GenerationOptions>,
): GenerationOptions {
	const themeFilters = sanitizeThemeFilters(raw.themeFilters);
	const paceFast = sanitizePct(raw.paceMix?.fast);
	const soundSimilar = sanitizePct(raw.soundMix?.similar);
	const yearFrom = sanitizeYear(raw.yearRange?.from);
	const yearTo = sanitizeYear(raw.yearRange?.to);
	const yearRange =
		yearFrom !== undefined || yearTo !== undefined
			? {
					...(yearFrom !== undefined ? { from: yearFrom } : {}),
					...(yearTo !== undefined ? { to: yearTo } : {}),
				}
			: undefined;

	return {
		isNotPopular: Boolean(raw.isNotPopular),
		isDifferent: Boolean(raw.isDifferent),
		...(raw.isDifferentSound ? { isDifferentSound: true } : {}),
		...(raw.ignoreGenre ? { ignoreGenre: true } : {}),
		...(themeFilters ? { themeFilters } : {}),
		...(paceFast !== undefined ? { paceMix: { fast: paceFast } } : {}),
		...(!raw.isDifferentSound && soundSimilar !== undefined
			? { soundMix: { similar: soundSimilar } }
			: {}),
		...(yearRange ? { yearRange } : {}),
	};
}

/** Applies an edit; omitted parts keep their stored values, and a given part replaces its stored part entirely. */
export function editWeeklyGenerationOptions(
	current: GenerationOptions,
	edit: {
		options?: Partial<GenerationOptions>;
		snapshot?: Partial<GenerationOptions>;
	},
): GenerationOptions {
	const identity = edit.options
		? {
				isNotPopular: edit.options.isNotPopular,
				isDifferentSound: edit.options.isDifferentSound,
				yearRange: edit.options.yearRange,
				...(typeof edit.options.isDifferent === 'boolean'
					? { isDifferent: edit.options.isDifferent }
					: {}),
			}
		: {};
	const settings = edit.snapshot
		? {
				themeFilters: edit.snapshot.themeFilters,
				paceMix: edit.snapshot.paceMix,
				soundMix: edit.snapshot.soundMix,
				ignoreGenre: edit.snapshot.ignoreGenre,
			}
		: {};

	return buildWeeklyGenerationOptions({ ...current, ...identity, ...settings });
}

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

export function resolveWeeklyGenerationOptions(
	stored: StoredWeeklyOptions | null | undefined,
	userSettings: unknown,
): GenerationOptions {
	const gen = storedGenerationOptions(stored);
	return weeklySettingsModeOf(stored) === 'follow'
		? applyUserSettingsToWeeklyOptions(gen, userSettings)
		: gen;
}

const settingsKey = (gen: GenerationOptions) =>
	JSON.stringify([
		Object.keys(gen.themeFilters ?? {}).sort(),
		gen.paceMix?.fast ?? null,
		gen.soundMix?.similar ?? null,
		Boolean(gen.ignoreGenre),
	]);

export const sameWeeklySettings = (a: GenerationOptions, b: GenerationOptions) =>
	settingsKey(a) === settingsKey(b);

export function describeWeeklySettings(gen: GenerationOptions): string[] {
	const labels: string[] = [];
	const themes = Object.keys(gen.themeFilters ?? {}).length;
	if (themes > 0) {
		labels.push(`${themes} theme${themes === 1 ? '' : 's'} restricted`);
	}
	if (gen.paceMix) labels.push(`${gen.paceMix.fast}% fast`);
	if (gen.soundMix) labels.push(`${gen.soundMix.similar}% similar sound`);
	if (gen.ignoreGenre) labels.push('Ignoring genre');
	return labels;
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
 * lightly deprioritizes seeds used in the previous week, picks at random from the best
 * 2× count so seeds vary week to week, and caps tracks per primary artist at 2 so one
 * artist doesn't dominate the entire seed set.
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

	const shortlistSize = count * WEEKLY_SEED_SHORTLIST_FACTOR;
	const ordered = [
		...shuffle(scored.slice(0, shortlistSize)),
		...scored.slice(shortlistSize),
	];

	const picked: WeeklyCandidateTrack[] = [];
	const pickedPerArtist = new Map<string, number>();

	for (const item of ordered) {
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

export type WeeklyActivityDecision =
	| { refresh: true; matches: number; required: number }
	| {
			refresh: false;
			matches: number;
			required: number;
			consecutiveSkips: number;
			optedOut: boolean;
	  };

/**
 * Refreshes once 30% of last week's playlist shows up in recent listening.
 * Only weeks with no plays at all count toward auto-pause.
 */
export function decideWeeklyActivity({
	lastTrackIds,
	activityTrackIds,
	consecutiveSkips,
}: {
	lastTrackIds: string[];
	activityTrackIds: Iterable<string>;
	consecutiveSkips: number;
}): WeeklyActivityDecision {
	const matches = countWeeklyActivityMatches(lastTrackIds, activityTrackIds);
	const required = Math.max(
		1,
		Math.ceil(new Set(lastTrackIds).size * WEEKLY_ACTIVITY_MIN_SHARE),
	);
	if (matches >= required) return { refresh: true, matches, required };

	const nextSkips = matches === 0 ? consecutiveSkips + 1 : 0;
	return {
		refresh: false,
		matches,
		required,
		consecutiveSkips: nextSkips,
		optedOut: nextSkips >= WEEKLY_MAX_CONSECUTIVE_SKIPS,
	};
}
