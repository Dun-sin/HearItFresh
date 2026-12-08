import { calculateCosineSimilarity } from '../utils';
import type { AudioEmbeddingPair, AudioIntensity } from './embed';

export type SoundMix = { similar: number };

export const DEFAULT_SOUND_MIX: SoundMix = { similar: 50 };
/** Minimum sonic similarity required in default matching mode (tracks without previews pass through). */
export const AUDIO_CUTOFF = 0.38;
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
};

/**
 * Model blend when both MERT and CLAP are present:
 * - MERT (55%): pure musicality (harmony, rhythm, vocal phrasing)
 * - CLAP (45%): broad sonic vibe, genre & production style
 * Combined with the loudness/harshness/flux intensity penalty to separate
 * screamy/intense delivery from soft delivery within the same genre.
 */
export const DEFAULT_MERT_WEIGHT = 0.55;
export const DEFAULT_CLAP_WEIGHT = 0.45;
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

/** Normalized [0, 1] distance in loudness, high-frequency harshness, and spectral flux. */
export function intensityDistance(
	a: AudioIntensity | null | undefined,
	b: AudioIntensity | null | undefined,
): number | null {
	if (!a || !b) return null;
	const dLoud = Math.min(Math.abs(a.p90_db - b.p90_db) / 12.0, 1);
	const dHarsh = Math.min(Math.abs(a.harshness - b.harshness) / 0.25, 1);
	const dFlux = Math.min(Math.abs(a.flux - b.flux) / 0.15, 1);
	return 0.45 * dLoud + 0.35 * dHarsh + 0.2 * dFlux;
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
	if (!candidate || seedAudios.length === 0) {
		return {
			audioScore: null,
			mertScore: null,
			clapScore: null,
			intensityGap: null,
		};
	}

	let best: AudioScore | null = null;

	for (const seed of seedAudios) {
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
			};
		}
	}

	return (
		best ?? {
			audioScore: null,
			mertScore: null,
			clapScore: null,
			intensityGap: null,
		}
	);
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
	T extends { maxScore: number; hitRatio: number; audioScore?: number | null },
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

	const bySimilar = [...tracks].sort(
		(a, b) =>
			blendLyricAndAudioRank(lyricRank(b), b.audioScore) -
			blendLyricAndAudioRank(lyricRank(a), a.audioScore),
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
