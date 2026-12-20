import {
	cacheYoutubeIdForSpotifyId,
	filterUnclaimedYoutubeIds,
	getCachedYoutubeIds,
	getSong,
	getSongEmbeddings,
	getSongsByExternalIds,
	type LeanSong,
} from '../db';
import {
	calculateCosineSimilarity,
	formatApiError,
	DB_SIMILAR_SONGS_LIMIT,
} from '../utils';
import { YOUTUBE_QUOTA_EXHAUSTED_ERROR } from '../userFacingErrors';
import { isAlternateVersion, titleKey } from '../songKey';
import { inYearRange, hasYearRange, type YearRange } from '../releaseYear/range';
import { earliestReleaseYears, recordCandidateYears } from '../releaseYear/persist';
import { getProvider } from '../providers';
import { hasActiveThemeFilter, passesThemeFilter } from '../themes/filter';
import { syncSongThemes, type ClassifiableRow } from '../themes/persist';
import type { ThemeFilters } from '../themes/slugs';
import {
	usesSeedLyrics,
	usesSeedSound,
	type SeedRole,
} from '../seedRoles';
import { MIN_SEEDS } from '../seedLimits';
import type { ArtistMatchSummary } from '../artistSummary';
import {
	hasPaceMix,
	interleaveByPace,
	isInstrumental,
	paceOf,
	paceTargets,
	pickPaceMix,
	type AudioFeatures,
	type Pace,
	type PaceMix,
	type Paced,
} from '../pace/mix';
import { syncAudioFeatures } from '../pace/persist';
import { createPaceBudget, type PaceBudget } from '../pace/reccobeats';
import type { AudioEmbeddingPair } from '../audio/embed';
import {
	createAudioBudget,
	createAudioQueue,
	fillMissingGenres,
	syncAudioEmbeddings,
	withStoredAudio,
	type AudioBudget,
	type AudioEmbeddableRow,
} from '../audio/persist';
import {
	AUDIO_CUTOFF,
	DIFFERENT_SOUND_MAX_SIMILARITY,
	balanceBySeedSound,
	blendLyricAndAudioRank,
	filterDifferentSound,
	hasSoundMix,
	passesAudioCutoff,
	pickAndInterleaveSoundMix,
	scoreAudioAgainstSeeds,
	type AudioScore,
	type SoundMix,
} from '../audio/similarity';
import type {
	ProviderAuthCtx,
	ProviderName,
	ProviderTrackRef,
} from '../providers/types';

import pLimit, { type LimitFunction } from 'p-limit';
import { processSong } from '../processSong';

const THRESHOLD = 0.65;
const CLASSIFY_CONCURRENCY = 8;
export const CUTOFF = 0.5;
const HIT_BONUS = 0.05;
export const PLAYLIST_SIZE = 100;
// resolving to YouTube spends search quota, so only the best of each batch is resolved
export const RESOLVE_HEADROOM = 20;

const MIN_PACE_MIX_TRACKS = 10;
export const MIN_DIFFERENT_SOUND_TRACKS = 30;
const MAX_TRACKS_PER_ARTIST_WITH_PACE = 2;

const differentSoundUnmetError = (found: number) =>
	`Only ${found} songs sounded different enough from your seeds, and at least ${MIN_DIFFERENT_SOUND_TRACKS} are needed. Try other seed songs or turn Different sound off.`;

const YEAR_RANGE_UNMET_ERROR =
	'None of the matching songs were released in the years you picked. Try a wider range.';

const paceMixUnmetError =(found: number) =>
	`Only ${found} matching songs fit the fast/slow mix you picked, and at least ${MIN_PACE_MIX_TRACKS} are needed. Try a different mix or turn the pace filter off.`;

export type SeedInput = {
	id: string;
	name: string;
	artist: string[];
	album?: string;
	role?: SeedRole;
};

export type GenerationResult = {
	tracks: ProviderTrackRef[];
	error?: string;
	unmet?: 'different_sound';
	summary?: ArtistMatchSummary;
};

export type CandidateTrack = {
	spotifyId: string;
	name: string;
	artistName: string;
	albumName?: string;
	releaseYear?: number;
};

const earliestOf = (...years: (number | null | undefined)[]) => {
	const known = years.filter((y): y is number => typeof y === 'number');
	return known.length > 0 ? Math.min(...known) : null;
};

export type Score = {
	maxScore: number;
	hitRatio: number;
	/** Failed the sound check; only fills the playlist once passing tracks run out. */
	fillIn?: boolean;
} & Partial<AudioScore>;

const UNRANKED: Score = { maxScore: 0, hitRatio: 0 };

export type ScoredCandidate = CandidateTrack & Score & Paced;

export type RankedRef = ProviderTrackRef &
	Score &
	Paced & { artistName: string; fromDb?: boolean };

export type ResolvedRefs = { refs: RankedRef[]; quotaExhausted: boolean };

type ProcessedSong = NonNullable<Awaited<ReturnType<typeof processSong>>>;

type ScoredWithSong = ScoredCandidate & { song: ProcessedSong };

export function createAbortGuard(signal?: AbortSignal) {
	return () => {
		if (signal?.aborted) {
			throw new Error('Aborted');
		}
	};
}

export { titleKey };

/** Keeps the first (best-ranked) version of each song; expects rank order. */
export function uniqueSongs<T>(
	ranked: T[],
	titleOf: (t: T) => string,
	artistOf: (t: T) => string,
): T[] {
	const seen = new Set<string>();

	return ranked.filter((t) => {
		const key = titleKey(titleOf(t), artistOf(t));
		if (seen.has(key)) return false;

		seen.add(key);
		return true;
	});
}

export function parseEmbedding(value: unknown): number[] | null {
	if (Array.isArray(value)) return value;
	if (typeof value !== 'string') return null;

	try {
		const parsed = JSON.parse(value);
		return Array.isArray(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

export function scoreAgainstSeeds(
	emb: number[],
	seedEmbeddings: number[][],
): Score {
	const scores = seedEmbeddings.map((seedEmb) =>
		calculateCosineSimilarity(emb, seedEmb),
	);

	return {
		maxScore: Math.max(...scores),
		hitRatio: scores.filter((s) => s >= THRESHOLD).length / scores.length,
	};
}

const lyricRankOf = (t: Score) => t.maxScore + HIT_BONUS * t.hitRatio;

// strength of the single best match leads; matching several seeds is only a nudge,
// blended with MERT + CLAP sonic similarity when available
const rankOf = (t: Score) =>
	blendLyricAndAudioRank(lyricRankOf(t), t.audioScore);

export const byRankDesc = (a: Score, b: Score) => rankOf(b) - rankOf(a);

const balancedRank = <T extends Score>(tracks: T[]): T[] => [
	...balanceBySeedSound(tracks.filter((t) => !t.fillIn), rankOf),
	...balanceBySeedSound(tracks.filter((t) => t.fillIn), rankOf),
];

/** With the sonic cutoff enforced, tracks below it stay as fill-ins instead of being dropped. */
export function markFillIns<T extends Score>(tracks: T[], enforceAudioCutoff: boolean): T[] {
	if (!enforceAudioCutoff) return tracks;

	const marked = tracks.map((t) =>
		passesAudioCutoff(t.audioScore) ? t : { ...t, fillIn: true },
	);
	const fillIns = marked.filter((t) => t.fillIn).length;
	if (fillIns > 0) {
		console.log(
			`[Audio Cutoff] ${fillIns}/${tracks.length} tracks below sonic cutoff kept as fill-ins`,
		);
	}
	return marked;
}

const withoutFillIns = <T extends Score>(tracks: T[]) => tracks.filter((t) => !t.fillIn);

export const toRef = ({ provider, externalId }: RankedRef): ProviderTrackRef => ({
	provider,
	externalId,
});

export async function getAndParseSeedEmbeddings(
	seedSpotifyIds: string[],
	provider: ProviderName = 'spotify',
): Promise<number[][]> {
	const rawEmbeddings = await getSongEmbeddings(seedSpotifyIds, provider);

	return rawEmbeddings
		.map((row: any) => parseEmbedding(row.embedding))
		.filter(Boolean) as number[][];
}

function matchingSeedIds(
	seeds: SeedInput[],
	processed: ({ themes?: string[] | null } | null)[],
	themeFilters?: ThemeFilters,
): string[] {
	const allIds = seeds.map((s) => s.id);
	if (!hasActiveThemeFilter(themeFilters)) return allIds;

	const allowed = seeds
		.filter((_, i) => passesThemeFilter(processed[i]?.themes, themeFilters))
		.map((s) => s.id);

	if (allowed.length < MIN_SEEDS) {
		console.log(
			`Only ${allowed.length}/${seeds.length} seeds clear the theme filter, matching on all of them`,
		);
		return allIds;
	}

	if (allowed.length < allIds.length) {
		console.log(
			`Matching on ${allowed.length}/${seeds.length} seeds; the rest carry a restricted theme`,
		);
	}
	return allowed;
}

export async function prepareSeedEmbeddings(
	seeds: SeedInput[],
	provider: ProviderName,
	signal?: AbortSignal,
	themeFilters?: ThemeFilters,
	audioBudget: AudioBudget = createAudioBudget(),
	{ allowSoundOnly = false }: { allowSoundOnly?: boolean } = {},
): Promise<
	| { seedEmbeddings: number[][]; seedAudio: Promise<AudioEmbeddingPair[]> }
	| { error: string }
> {
	const throwIfAborted = createAbortGuard(signal);

	throwIfAborted();
	const stored = await Promise.all(seeds.map((seed) => getSong(seed.id, provider)));

	// audio only needs a row id, so seeds already stored start it while their lyrics are processed
	const earlyRows = seeds.flatMap((seed, i) => {
		const row = stored[i];
		return usesSeedSound(seed.role) && row ? [row as AudioEmbeddableRow] : [];
	});
	const earlyAudio = syncAudioEmbeddings(earlyRows, audioBudget, signal);
	earlyAudio.catch(() => {});

	// Only seeds that use lyrics go through lyrics/theme processing; soundOnly
	// seeds skip lyrics so instrumentals or non-English tracks work seamlessly.
	const processed = await Promise.all(
		seeds.map(async (seed, i) => {
			throwIfAborted();
			if (!usesSeedLyrics(seed.role)) return stored[i];
			return await processSong(
				{
					id: seed.id,
					title: seed.name,
					artist: seed.artist[0] || 'Unknown Artist',
					album: seed.album || 'Unknown Album',
					provider,
				},
				signal,
				{ existing: stored[i] },
			);
		}),
	);

	throwIfAborted();
	const lyricSeeds = seeds.filter((s) => usesSeedLyrics(s.role));
	const lyricProcessed = seeds.flatMap((s, i) =>
		usesSeedLyrics(s.role) ? [processed[i]] : [],
	);
	const allowedLyricIds = matchingSeedIds(
		lyricSeeds,
		lyricProcessed,
		themeFilters,
	);
	const seedEmbeddings = await getAndParseSeedEmbeddings(allowedLyricIds, provider);

	if (
		!seeds ||
		seeds.length < MIN_SEEDS ||
		(seedEmbeddings.length === 0 && !allowSoundOnly)
	) {
		return {
			error:
				'At least 5 seed songs with valid lyrics embeddings are required to generate a playlist.',
		};
	}

	const allowedLyricSet = new Set(allowedLyricIds);
	const soundRows: AudioEmbeddableRow[] = [];
	seeds.forEach((seed, i) => {
		if (!usesSeedSound(seed.role)) return;
		if (usesSeedLyrics(seed.role) && !allowedLyricSet.has(seed.id)) return;

		const row = processed[i];
		if (row) {
			soundRows.push(row as AudioEmbeddableRow);
		} else {
			soundRows.push({
				id: `ephemeral:${seed.id}`,
				title: seed.name,
				artist: seed.artist[0] || 'Unknown Artist',
				persist: false,
			});
		}
	});

	const earlyIds = new Set(earlyRows.map((row) => row.id));
	const seedAudio = (async () => {
		const [early, late] = await Promise.all([
			earlyAudio,
			syncAudioEmbeddings(
				soundRows.filter((row) => !earlyIds.has(row.id)),
				audioBudget,
				signal,
			),
		]);
		const syncedAudio = new Map(
			soundRows.map((row) => [row.id, early.get(row.id) ?? late.get(row.id) ?? null]),
		);
		await fillMissingGenres(soundRows, syncedAudio, signal);
		return [...syncedAudio.values()].filter(
			(pair): pair is AudioEmbeddingPair => Boolean(pair && (pair.mert || pair.clap)),
		);
	})();
	// callers await it later; this only keeps an early failure from crashing as unhandled
	seedAudio.catch(() => {});

	if (seedEmbeddings.length === 0 && (await seedAudio).length === 0) {
		return {
			error:
				"We couldn't read the lyrics or sound of your seed songs. Try different seeds.",
		};
	}

	return { seedEmbeddings, seedAudio };
}

export type ScoringFilters = {
	signal?: AbortSignal;
	themeFilters?: ThemeFilters;
	yearRange?: YearRange;
	paceBudget?: PaceBudget;
	seedAudioEmbeddings?: AudioEmbeddingPair[];
	audioBudget?: AudioBudget;
	ignoreGenre?: boolean;
	enforceAudioCutoff?: boolean;
	syncFeatures?: boolean;
	/** Sonically checked tracks the caller still needs; audio stops once they're found. */
	audioTarget?: { count: number; differentSound?: boolean };
};

/** Drops songs whose earliest known release falls outside the range. */
export async function keepInYearRange<
	T extends { song: { id: string; spotifyId: string | null; title: string; artist: string; releaseYear?: number | null } },
>(rows: T[], yearRange: YearRange | undefined, signal?: AbortSignal): Promise<T[]> {
	if (!hasYearRange(yearRange)) return rows;

	const years = await earliestReleaseYears(
		rows.map(({ song }) => song),
		signal,
	);
	return rows.filter(({ song }) => inYearRange(years.get(song.id), yearRange));
}

// lrclib is a free community service; lyric fetches time out, so slots don't pile up
export const LYRIC_SEARCH_CONCURRENCY = 40;
// well above LYRIC_SEARCH_CONCURRENCY so songs with lyrics can embed while others are still searching
const TRACK_SCORING_CONCURRENCY = 120;
const KNOWN_SONG_CHUNK = 100;
const KNOWN_SONG_CONCURRENCY = 4;

/**
 * Stored rows for the candidates, keyed by Spotify id; null means no row. An id
 * whose chunk failed is left out, so processSong looks it up on its own.
 */
async function lookUpKnownSongs(spotifyIds: string[]): Promise<Map<string, LeanSong | null>> {
	const ids = [...new Set(spotifyIds)];
	const chunks = Array.from({ length: Math.ceil(ids.length / KNOWN_SONG_CHUNK) }, (_, i) =>
		ids.slice(i * KNOWN_SONG_CHUNK, (i + 1) * KNOWN_SONG_CHUNK),
	);
	const limit = pLimit(KNOWN_SONG_CONCURRENCY);
	const known = new Map<string, LeanSong | null>();

	await Promise.all(
		chunks.map((chunk) =>
			limit(async () => {
				try {
					const rows = await getSongsByExternalIds(chunk, 'spotify');
					const bySpotifyId = new Map(rows.map((row) => [row.spotifyId, row]));
					for (const id of chunk) known.set(id, bySpotifyId.get(id) ?? null);
				} catch (err) {
					console.warn(
						`Batched song lookup failed for ${chunk.length} tracks: ${formatApiError(err)}`,
					);
				}
			}),
		),
	);
	return known;
}

export async function scoreTracks(
	newTracks: CandidateTrack[],
	seedEmbeddings: number[][],
	lyricSearchLimit: LimitFunction,
	{
		signal,
		themeFilters,
		yearRange,
		paceBudget = createPaceBudget(),
		seedAudioEmbeddings = [],
		audioBudget = createAudioBudget(),
		ignoreGenre = false,
		enforceAudioCutoff = true,
		syncFeatures = true,
		audioTarget,
	}: ScoringFilters = {},
): Promise<ScoredCandidate[]> {
	const filtering = hasActiveThemeFilter(themeFilters);
	const ranking = seedEmbeddings.length > 0;

	const audioQueue =
		seedAudioEmbeddings.length > 0
			? createAudioQueue({
					budget: audioBudget,
					signal,
					target: audioTarget?.count,
					passes: (pair) => {
						const { audioScore } = scoreAudioAgainstSeeds(pair, seedAudioEmbeddings, {
							ignoreGenre,
						});
						if (typeof audioScore !== 'number') return false;
						return audioTarget?.differentSound
							? audioScore < DIFFERENT_SOUND_MAX_SIMILARITY
							: audioScore >= AUDIO_CUTOFF;
					},
				})
			: null;
	// the year filter drops tracks in one batch, so audio waits for it
	const streamAudio = !hasYearRange(yearRange);
	const themeLimit = pLimit(CLASSIFY_CONCURRENCY);
	const themeChecks: Promise<{ kept: ScoredWithSong | null } | { error: unknown }>[] = [];

	const checkThemes = (candidate: ScoredWithSong) => {
		const kept = filtering
			? themeLimit(async () =>
					(await matchesThemes(candidate.song, themeFilters, signal))
						? candidate
						: null,
				)
			: Promise.resolve(candidate);

		themeChecks.push(
			kept.then(
				async (kept) => {
					if (kept && streamAudio && audioQueue) {
						const row = await withStoredAudio(kept.song as AudioEmbeddableRow);
						audioQueue.add(row, lyricRankOf(kept));
					}
					return { kept };
				},
				(error) => ({ error }),
			),
		);
	};

	const scorable = newTracks.filter(
		(track) => !isInstrumental(track.name) && !isAlternateVersion(track.name),
	);
	const known = await lookUpKnownSongs(scorable.map((track) => track.spotifyId));

	const trackLimit = pLimit(TRACK_SCORING_CONCURRENCY);
	const scoredTracks = await Promise.all(
		scorable.map((track) =>
			trackLimit(async () => {
				if (signal?.aborted) return null;
				try {
					// Candidate tracks are always sourced from Spotify's catalog
					// (via getEveryAlbum/getAllTracks) regardless of the target
					// provider — only resolveSpotifyTracksToRefs maps them onto
					// the target provider afterward — so this id is always a
					// Spotify id.
					const processed = await processSong(
						{
							id: track.spotifyId,
							title: track.name,
							artist: track.artistName,
							album: track.albumName ?? 'Unknown Album',
							provider: 'spotify',
						},
						signal,
						{
							classifyThemes: false,
							existing: known.get(track.spotifyId),
							deferReembed: true,
							lyricSearchLimit,
						},
					);
					if (signal?.aborted) return null;
					const emb = processed?.embeddingData;
					if (!emb) {
						return null;
					}

					const scored = ranking ? scoreAgainstSeeds(emb, seedEmbeddings) : UNRANKED;
					if (ranking && scored.maxScore < CUTOFF) {
						return null;
					}

					const candidate: ScoredWithSong = { ...track, ...scored, song: processed };
					checkThemes(candidate);
					return candidate;
				} catch (e) {
					console.error(
						`✗ Error processing "${track.name}": ${formatApiError(e)}`,
					);
					return null;
				}
			}),
		),
	);

	const survivors = scoredTracks.filter(
		(t): t is ScoredWithSong => t !== null,
	);

	let themed: ScoredWithSong[];
	let kept: ScoredWithSong[];
	try {
		const [, checks] = await Promise.all([
			recordCandidateYears(
				survivors.map(({ song, releaseYear }) => ({
					songId: song.id,
					year: releaseYear,
				})),
			),
			Promise.all(themeChecks),
		]);
		const failed = checks.find((check) => 'error' in check);
		if (failed && 'error' in failed) throw failed.error;
		themed = checks.flatMap((check) => ('kept' in check && check.kept ? [check.kept] : []));

		kept = await keepInYearRange(
			themed.map((c) => ({
				...c,
				song: {
					...c.song,
					releaseYear: earliestOf(c.song.releaseYear, c.releaseYear),
				},
			})),
			yearRange,
			signal,
		);
	} catch (err) {
		audioQueue?.cancel();
		throw err;
	}

	console.log(
		`[Scoring Summary] ${survivors.length}/${newTracks.length} tracks ${ranking ? 'passed cutoff' : 'have lyrics'}` +
			(filtering ? ` (${survivors.length - themed.length} dropped on themes)` : '') +
			(hasYearRange(yearRange)
				? ` (${themed.length - kept.length} dropped on release year)`
				: ''),
	);

	if (!streamAudio && audioQueue) {
		const rows = await Promise.all(
			kept.map(({ song }) => withStoredAudio(song as AudioEmbeddableRow)),
		);
		rows.forEach((row, i) => audioQueue.add(row, lyricRankOf(kept[i])));
	}

	const [features, audio] = await Promise.all([
		syncFeatures
			? syncAudioFeatures(
					kept.map(({ song }) => song),
					paceBudget,
					signal,
				)
			: Promise.resolve(new Map<string, AudioFeatures | null>()),
		audioQueue ? audioQueue.finish() : Promise.resolve(null),
	]);
	const audioEmbeddings = audio?.pairs ?? new Map<string, AudioEmbeddingPair | null>();

	// once the target is met, a track never checked would only slip past the sonic filter
	const audioChecked = (id: string) => !audio?.targetMet || audio.checked.has(id);
	const unchecked = kept.filter(({ song }) => !audioChecked(song.id)).length;
	if (unchecked > 0) {
		console.log(
			`[Audio] Enough tracks matched the seeds' sound, skipped ${unchecked} lower-ranked tracks`,
		);
	}

	const scored = kept
		.filter(
			({ name, song }) =>
				audioChecked(song.id) && !isInstrumental(name, features.get(song.id)),
		)
		.map(({ song, ...candidate }) => ({
			...candidate,
			...scoreAudioAgainstSeeds(
				audioEmbeddings.get(song.id),
				seedAudioEmbeddings,
				{ ignoreGenre },
			),
			pace: paceOf(features.get(song.id)),
		}));

	const ranked = markFillIns(scored, enforceAudioCutoff).sort(byRankDesc);

	return uniqueSongs(
		ranked,
		(c) => c.name,
		(c) => c.artistName,
	);
}

/** Keeps each artist's best-ranked tracks up to the cap; expects rank order. */
function capPerArtist<T extends { artistName: string }>(ranked: T[]): T[] {
	const counts = new Map<string, number>();

	return ranked.filter(({ artistName }) => {
		const artist = artistName.toLowerCase().trim();
		const count = counts.get(artist) ?? 0;
		if (count >= MAX_TRACKS_PER_ARTIST_WITH_PACE) return false;

		counts.set(artist, count + 1);
		return true;
	});
}

/** The pace-mixed playlist, best-ranked first, before interleaving. */
function pickPacedTracks<T extends RankedRef>(
	refs: T[],
	paceMix: PaceMix,
	preserveOrder: boolean = false,
): T[] {
	const ranked = capPerArtist(preserveOrder ? refs : balancedRank(refs));
	return pickPaceMix(ranked, paceMix, PLAYLIST_SIZE);
}

function differentSoundEligible<T extends Partial<AudioScore>>(refs: T[]): T[] {
	const hasAnyAudio = refs.some(
		(r) => typeof r.audioScore === 'number' && Number.isFinite(r.audioScore),
	);
	if (!hasAnyAudio) return refs;

	return refs.filter(
		(r) =>
			typeof r.audioScore === 'number' &&
			Number.isFinite(r.audioScore) &&
			r.audioScore < DIFFERENT_SOUND_MAX_SIMILARITY,
	);
}

export function fillableCount(
	refs: RankedRef[],
	paceMix?: PaceMix,
	isDifferentSound?: boolean,
): number {
	const good = withoutFillIns(refs);
	const eligible = isDifferentSound ? differentSoundEligible(good) : good;
	return hasPaceMix(paceMix)
		? pickPacedTracks(eligible, paceMix).length
		: eligible.length;
}

/** Best candidates worth resolving, budgeted per pace bucket when a mix is set. */
export function selectForResolve(
	scored: ScoredCandidate[],
	existing: (Paced & Score)[],
	paceMix?: PaceMix,
	isDifferentSound?: boolean,
): ScoredCandidate[] {
	const good = withoutFillIns(existing);
	const eligibleExisting = isDifferentSound ? differentSoundEligible(good) : good;

	if (!hasPaceMix(paceMix)) {
		return balancedRank(scored).slice(
			0,
			Math.max(PLAYLIST_SIZE - eligibleExisting.length, 0) + RESOLVE_HEADROOM,
		);
	}

	const eligible = capPerArtist(balancedRank(scored));
	const target = paceTargets(PLAYLIST_SIZE, paceMix);
	const take = (pace: Pace) => {
		const need =
			target[pace] - eligibleExisting.filter((r) => r.pace === pace).length;
		if (need <= 0) return [];

		const headroom = Math.ceil((RESOLVE_HEADROOM * target[pace]) / PLAYLIST_SIZE);
		return eligible.filter((c) => c.pace === pace).slice(0, need + headroom);
	};

	const chosen = new Set([...take('fast'), ...take('slow')]);
	return scored.filter((c) => chosen.has(c));
}

/**
 * Themes are resolved only for tracks that already cleared the cutoff, in their
 * own pool — classifying inside the track pool would hold a track slot open for
 * a second network hop and throttle everything behind it.
 */
export async function keepMatchingThemes<T extends { song: ClassifiableRow }>(
	survivors: T[],
	themeFilters: ThemeFilters | undefined,
	signal?: AbortSignal,
): Promise<T[]> {
	const limit = pLimit(CLASSIFY_CONCURRENCY);

	const checked = await Promise.all(
		survivors.map((candidate) =>
			limit(async () =>
				(await matchesThemes(candidate.song, themeFilters, signal)) ? candidate : null,
			),
		),
	);

	return checked.filter((c): c is Awaited<T> => c !== null);
}

async function matchesThemes(
	song: ClassifiableRow,
	themeFilters: ThemeFilters | undefined,
	signal?: AbortSignal,
): Promise<boolean> {
	const themes = (await syncSongThemes(song, signal)) ?? song.themes ?? [];
	return passesThemeFilter(themes, themeFilters);
}

export async function resolveSpotifyTracksToRefs(
	candidates: ScoredCandidate[],
	provider: ProviderName,
	authCtx: ProviderAuthCtx,
): Promise<ResolvedRefs> {
	const withScore = (c: ScoredCandidate, externalId: string): RankedRef => ({
		provider,
		externalId,
		maxScore: c.maxScore,
		hitRatio: c.hitRatio,
		audioScore: c.audioScore,
		mertScore: c.mertScore,
		clapScore: c.clapScore,
		audioSeed: c.audioSeed,
		pace: c.pace,
		artistName: c.artistName,
		fillIn: c.fillIn,
	});

	if (provider === 'spotify') {
		return {
			refs: candidates.map((c) => withScore(c, c.spotifyId)),
			quotaExhausted: false,
		};
	}

	const youtube = getProvider('youtube');
	if (!youtube.searchTrackVideo) return { refs: [], quotaExhausted: false };

	const searchTrackVideo = youtube.searchTrackVideo!;

	const cached = await getCachedYoutubeIds(candidates.map((c) => c.spotifyId));
	const needsSearch = candidates.filter((c) => !cached.has(c.spotifyId));

	const limit = pLimit(8);
	const searched = new Map<string, string>();

	let quotaExhausted = false;

	await Promise.all(
		needsSearch.map((c) =>
			limit(async () => {
				if (quotaExhausted) return;
				try {
					const videoId = await searchTrackVideo(
						{ name: c.name, artistName: c.artistName, albumName: c.albumName },
						authCtx,
					);
					if (videoId) searched.set(c.spotifyId, videoId);
				} catch (e: any) {
					const status = e?.response?.status;
					if (status === 403 || status === 429) {
						quotaExhausted = true;
						console.warn(
							`YouTube search quota/rate limit reached (${status}) — continuing with ${cached.size + searched.size} resolved tracks`,
						);
						return;
					}
					console.warn(
						`YouTube: search failed for "${c.name}": ${formatApiError(e)}`,
					);
				}
			}),
		),
	);

	// A video already claimed by a different song means this match is wrong —
	// search landed on someone else's track — so drop it rather than repeat it.
	const unclaimed = await filterUnclaimedYoutubeIds([
		...new Set(searched.values()),
	]);

	const seenVideoIds = new Set<string>();
	const refs: RankedRef[] = [];

	for (const candidate of candidates) {
		const searchedId = searched.get(candidate.spotifyId);
		const videoId = cached.get(candidate.spotifyId) ?? searchedId;
		if (!videoId || seenVideoIds.has(videoId)) continue;
		if (searchedId && !unclaimed.has(searchedId)) continue;
		seenVideoIds.add(videoId);

		if (searchedId) {
			await cacheYoutubeIdForSpotifyId(candidate.spotifyId, videoId);
		}
		refs.push(withScore(candidate, videoId));
	}

	return { refs, quotaExhausted };
}

/**
 * Runs after selection, so the same tracks make the playlist either way — db
 * matches are pgvector nearest neighbours and would otherwise take every top
 * slot on similarity alone.
 */
function dbMatchesLast(tracks: RankedRef[]): RankedRef[] {
	return [
		...tracks.filter((t) => !t.fromDb),
		...tracks.filter((t) => t.fromDb),
	];
}

export async function finalizeTracks(
	refs: RankedRef[],
	{
		quotaExhausted,
		paceMix,
		soundMix,
		isDifferentSound,
		yearRange,
	}: {
		quotaExhausted: boolean;
		paceMix?: PaceMix;
		soundMix?: SoundMix;
		isDifferentSound?: boolean;
		yearRange?: YearRange;
	},
): Promise<GenerationResult> {
	const targetSize = hasPaceMix(paceMix) ? refs.length : PLAYLIST_SIZE;
	const hasCustomSoundOrder = Boolean(isDifferentSound) || hasSoundMix(soundMix);
	const pool = isDifferentSound
		? filterDifferentSound(refs, targetSize, HIT_BONUS)
		: hasSoundMix(soundMix)
			? pickAndInterleaveSoundMix(refs, soundMix, targetSize, HIT_BONUS)
			: balancedRank(refs);

	const selected = hasPaceMix(paceMix)
		? interleaveByPace(pickPacedTracks(pool, paceMix, hasCustomSoundOrder))
		: pool.slice(0, PLAYLIST_SIZE);

	const finalTracks = dbMatchesLast(selected).map(toRef);

	if (quotaExhausted && finalTracks.length <= DB_SIMILAR_SONGS_LIMIT) {
		return { tracks: [], error: YOUTUBE_QUOTA_EXHAUSTED_ERROR };
	}

	if (isDifferentSound && finalTracks.length < MIN_DIFFERENT_SOUND_TRACKS) {
		return {
			tracks: [],
			error: differentSoundUnmetError(finalTracks.length),
			unmet: 'different_sound',
		};
	}

	if (hasPaceMix(paceMix) && finalTracks.length < MIN_PACE_MIX_TRACKS) {
		return { tracks: [], error: paceMixUnmetError(finalTracks.length) };
	}

	if (finalTracks.length === 0 && hasYearRange(yearRange)) {
		return { tracks: [], error: YEAR_RANGE_UNMET_ERROR };
	}

	return { tracks: finalTracks };
}
