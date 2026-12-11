import { calculateCosineSimilarity } from '../utils';
import type { AudioEmbeddingPair, AudioIntensity } from './embed';

export type SoundMix = { similar: number };

export const DEFAULT_SOUND_MIX: SoundMix = { similar: 50 };
/** Minimum sonic similarity required in default matching mode (tracks without previews pass through). */
export const AUDIO_CUTOFF = 0.42;
/** Tracks scoring at or above this sonic similarity are excluded in "different sound" mode. */
export const DIFFERENT_SOUND_MAX_SIMILARITY = 0.55;

export function passesAudioCutoff(audioScore?: number | null): boolean {
	if (typeof audioScore !== 'number' || !Number.isFinite(audioScore)) {
		return true;
	}
	return audioScore >= AUDIO_CUTOFF;
}

export type AudioScore = {
	audioScore: number | null;
	mertScore: number | null;
	clapScore: number | null;
	intensityGap: number | null;
	/** Index of the seed whose sound this track matches best. */
	audioSeed: number | null;
};

const NO_AUDIO_SCORE: AudioScore = {
	audioScore: null,
	mertScore: null,
	clapScore: null,
	intensityGap: null,
	audioSeed: null,
};

/**
 * Model blend when both MERT and CLAP are present:
 * - MERT (70%): pure musicality (harmony, rhythm, vocal phrasing)
 * - CLAP (30%): gentle genre/vibe guardrail
 * Combined with the isolated-vocal intensity penalty (harshness, flux, loudness)
 * to separate screamy/intense delivery from clean or soft vocals.
 */
export const DEFAULT_MERT_WEIGHT = 0.7;
export const DEFAULT_CLAP_WEIGHT = 0.3;
export const DEFAULT_AUDIO_RANK_WEIGHT = 0.35;

const INTENSITY_PENALTY_WEIGHT = 0.55;
const MERT_COSINE_FLOOR = 0.7;
const MERT_COSINE_CEIL = 0.98;

const clamp01 = (n: number) => Math.min(Math.max(n, 0), 1);

export function calibrateMertCosine(rawCosine: number): number {
	return clamp01(
		(rawCosine - MERT_COSINE_FLOOR) / (MERT_COSINE_CEIL - MERT_COSINE_FLOOR),
	);
}

/**
 * Normalized [0, 1] distance in isolated-vocal harshness (>2.5 kHz), flux, and
 * loudness. Harshness leads since it cleanly separates screamy vs. clean vs. soft vocals.
 */
export function intensityDistance(
	a: AudioIntensity | null | undefined,
	b: AudioIntensity | null | undefined,
): number | null {
	if (!a || !b) return null;
	const dHarsh = Math.min(Math.abs(a.harshness - b.harshness) / 0.18, 1);
	const dFlux = Math.min(Math.abs(a.flux - b.flux) / 0.2, 1);
	const dLoud = Math.min(Math.abs(a.p90_db - b.p90_db) / 10.0, 1);
	return 0.5 * dHarsh + 0.3 * dFlux + 0.2 * dLoud;
}

export type ScoreAudioOptions = {
	ignoreGenre?: boolean;
};

/**
 * Scores a candidate track against every seed (MERT + CLAP + intensity penalty)
 * and keeps the strongest match across the seed set.
 * When `ignoreGenre` is true, CLAP's genre/vibe weight is dropped so matching
 * relies purely on MERT (production, groove, vocal delivery) + intensity.
 */
export function scoreAudioAgainstSeeds(
	candidate: AudioEmbeddingPair | null | undefined,
	seedAudios: AudioEmbeddingPair[],
	{ ignoreGenre = false }: ScoreAudioOptions = {},
): AudioScore {
	if (!candidate || seedAudios.length === 0) return NO_AUDIO_SCORE;

	let best: AudioScore | null = null;

	for (const [seedIndex, seed] of seedAudios.entries()) {
		const rawMert =
			candidate.mert &&
			seed.mert &&
			candidate.mert.length === seed.mert.length
				? calculateCosineSimilarity(candidate.mert, seed.mert)
				: null;
		const rawClap =
			candidate.clap &&
			seed.clap &&
			candidate.clap.length === seed.clap.length
				? calculateCosineSimilarity(candidate.clap, seed.clap)
				: null;

		const mertScore = rawMert !== null ? calibrateMertCosine(rawMert) : null;
		const clapScore = rawClap !== null ? clamp01(rawClap) : null;

		let baseScore: number | null = null;
		if (ignoreGenre && mertScore !== null) {
			baseScore = mertScore;
		} else if (mertScore !== null && clapScore !== null) {
			baseScore =
				DEFAULT_MERT_WEIGHT * mertScore + DEFAULT_CLAP_WEIGHT * clapScore;
		} else if (mertScore !== null) {
			baseScore = mertScore;
		} else if (clapScore !== null) {
			baseScore = clapScore;
		}

		if (baseScore === null) continue;

		const gap = intensityDistance(candidate.intensity, seed.intensity);
		const adjusted =
			gap !== null
				? baseScore * (1 - INTENSITY_PENALTY_WEIGHT * gap)
				: baseScore;

		if (!best || (best.audioScore ?? -1) < adjusted) {
			best = {
				audioScore: adjusted,
				mertScore,
				clapScore,
				intensityGap: gap,
				audioSeed: seedIndex,
			};
		}
	}

	return best ?? NO_AUDIO_SCORE;
}

/**
 * Groups tracks by the seed they sound most like and takes them round-robin,
 * each group in rank order, so a seed whose sound is easy to match can't fill
 * the top of the playlist. Tracks with no audio score form their own group.
 */
export function balanceBySeedSound<T extends { audioSeed?: number | null }>(
	tracks: T[],
	rankOf: (t: T) => number,
): T[] {
	const byRank = (a: T, b: T) => rankOf(b) - rankOf(a);
	const groups = new Map<number, T[]>();
	for (const track of [...tracks].sort(byRank)) {
		const key = track.audioSeed ?? -1;
		const group = groups.get(key);
		if (group) group.push(track);
		else groups.set(key, [track]);
	}

	const lists = [...groups.values()];
	if (lists.length <= 1) return lists[0] ?? [];

	const balanced: T[] = [];
	const depth = Math.max(...lists.map((list) => list.length));
	for (let i = 0; i < depth; i++) {
		balanced.push(
			...lists.flatMap((list) => (i < list.length ? [list[i]] : [])).sort(byRank),
		);
	}
	return balanced;
}

/** Blends lyrics rank with sonic similarity; falls back to lyrics-only if audio is unavailable. */
export function blendLyricAndAudioRank(
	lyricRank: number,
	audioScore: number | null | undefined,
	audioWeight: number = DEFAULT_AUDIO_RANK_WEIGHT,
): number {
	if (typeof audioScore !== 'number' || !Number.isFinite(audioScore)) {
		return lyricRank;
	}
	return (1 - audioWeight) * lyricRank + audioWeight * audioScore;
}

export function hasSoundMix(mix?: SoundMix | null): mix is SoundMix {
	const similar = mix?.similar;
	return (
		typeof similar === 'number' &&
		Number.isFinite(similar) &&
		similar >= 0 &&
		similar <= 100
	);
}

/**
 * Selects up to `max` tracks honoring the requested `% similar / % different`
 * sound split and interleaves them evenly.
 *
 * - The "similar" share picks tracks with the highest (lyrics + similar sound) rank.
 * - The "different" share picks tracks with the highest (lyrics + inverted sound) rank,
 *   so you get lyrically matching tracks that sound noticeably different.
 * - If no tracks have audio scores yet, falls back gracefully to lyrics rank order.
 */
export function pickAndInterleaveSoundMix<
	T extends {
		maxScore: number;
		hitRatio: number;
		audioScore?: number | null;
		audioSeed?: number | null;
	},
>(tracks: T[], mix: SoundMix, max: number, hitBonus: number = 0.05): T[] {
	const lyricRank = (t: T) => t.maxScore + hitBonus * t.hitRatio;
	const hasAnyAudio = tracks.some(
		(t) => typeof t.audioScore === 'number' && Number.isFinite(t.audioScore),
	);

	if (!hasAnyAudio) {
		return [...tracks].sort((a, b) => lyricRank(b) - lyricRank(a)).slice(0, max);
	}

	const total = Math.min(max, tracks.length);
	const similarCount = Math.round((total * mix.similar) / 100);
	const differentCount = total - similarCount;

	const bySimilar = balanceBySeedSound(tracks, (t) =>
		blendLyricAndAudioRank(lyricRank(t), t.audioScore),
	);
	const byDifferent = [...tracks].sort((a, b) => {
		const invA = typeof a.audioScore === 'number' ? 1 - a.audioScore : null;
		const invB = typeof b.audioScore === 'number' ? 1 - b.audioScore : null;
		return (
			blendLyricAndAudioRank(lyricRank(b), invB) -
			blendLyricAndAudioRank(lyricRank(a), invA)
		);
	});

	const chosen = new Set<T>();
	const similarPicked: T[] = [];
	const differentPicked: T[] = [];

	// Pick from the smaller requested bucket first so neither side gets starved
	const takeFrom = (source: T[], dest: T[], target: number) => {
		for (const item of source) {
			if (dest.length >= target) break;
			if (chosen.has(item)) continue;
			chosen.add(item);
			dest.push(item);
		}
	};

	if (differentCount <= similarCount) {
		takeFrom(byDifferent, differentPicked, differentCount);
		takeFrom(bySimilar, similarPicked, similarCount);
	} else {
		takeFrom(bySimilar, similarPicked, similarCount);
		takeFrom(byDifferent, differentPicked, differentCount);
	}

	// Interleave evenly (same algorithm as interleaveByPace)
	const combinedTotal = similarPicked.length + differentPicked.length;
	const ordered: T[] = [];
	let s = 0;
	let d = 0;

	for (let i = 1; i <= combinedTotal; i++) {
		const simBehind = (i * similarPicked.length) / combinedTotal - s;
		const diffBehind = (i * differentPicked.length) / combinedTotal - d;

		if (
			s < similarPicked.length &&
			(d >= differentPicked.length || simBehind >= diffBehind)
		) {
			ordered.push(similarPicked[s++]);
		} else {
			ordered.push(differentPicked[d++]);
		}
	}

	return ordered;
}

/**
 * Strict "nothing should sound like my seeds" filter: removes tracks whose sonic
 * similarity meets or exceeds `DIFFERENT_SOUND_MAX_SIMILARITY`, then ranks
 * survivors by lyrical match + sonic dissimilarity.
 */
export function filterDifferentSound<
	T extends { maxScore: number; hitRatio: number; audioScore?: number | null },
>(tracks: T[], max: number, hitBonus: number = 0.05): T[] {
	const lyricRank = (t: T) => t.maxScore + hitBonus * t.hitRatio;
	const scored = tracks.filter(
		(t) => typeof t.audioScore === 'number' && Number.isFinite(t.audioScore),
	);

	if (scored.length === 0) {
		return [...tracks].sort((a, b) => lyricRank(b) - lyricRank(a)).slice(0, max);
	}

	const differentOnly = scored.filter(
		(t) => (t.audioScore as number) < DIFFERENT_SOUND_MAX_SIMILARITY,
	);
	const pool = differentOnly.length > 0 ? differentOnly : scored;

	return [...pool]
		.sort(
			(a, b) =>
				blendLyricAndAudioRank(lyricRank(b), 1 - (b.audioScore as number)) -
				blendLyricAndAudioRank(lyricRank(a), 1 - (a.audioScore as number)),
		)
		.slice(0, max);
}
