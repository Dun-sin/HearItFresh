import pLimit from 'p-limit';
import { formatApiError, shuffle } from '../utils';
import { isPopularArtistByFollowers, resolveArtistsWithFollowers } from '../spotify';
import type { ArtistGroup } from '../helpers';
import type { AudioEmbeddingPair } from '../audio/embed';
import { getGenreArtists } from './itunes';
import { GENRES, hasGenreVectors, rankGenres, GENRE_MIN_SCORE } from './vectors';

const MAX_APPLE_GENRES = 4;
const CLAP_GUESSES_PER_SEED = 2;
const MAX_CLAP_GENRES = 3;
const MIN_SEEDS_AGREEING = 2;
// CLAP's most common wrong top guesses in scripts/test-genre-accuracy.ts; Apple's genre still catches real ones
const UNRELIABLE_CLAP_GENRES = new Set([
	'k-pop',
	'j-pop',
	'contemporary christian',
	'electropop',
	'dance pop',
]);
const MAX_OTHER_GENRES = 4;
const ITUNES_CONCURRENCY = 3;
// each name costs a Spotify search in the follower filter
const NOT_POPULAR_NAMES_PER_GENRE = 8;

type GenreSearch = { genre: string; apple: boolean };

const byCountThenScore = <T extends { count: number; score: number }>(a: T, b: T) =>
	b.count - a.count || b.score - a.score;

/** The seeds' Apple genres, most shared first. */
export function pickAppleGenres(seeds: AudioEmbeddingPair[]): string[] {
	const tally = new Map<string, { name: string; count: number; score: number }>();
	for (const { genre } of seeds) {
		if (!genre) continue;
		const key = genre.toLowerCase();
		const entry = tally.get(key) ?? { name: genre, count: 0, score: 0 };
		entry.count++;
		tally.set(key, entry);
	}
	return [...tally.values()].sort(byCountThenScore).slice(0, MAX_APPLE_GENRES).map(({ name }) => name);
}

/**
 * CLAP's genre guesses that at least two seeds agree on; a lone guess is too
 * often wrong to spend a genre's worth of artists on. Used for exploring only.
 */
export function pickClapGenres(seedClaps: number[][], exclude: string[] = []): string[] {
	if (!hasGenreVectors()) return [];
	const excluded = new Set(exclude.map((g) => g.toLowerCase()));
	const tally = new Map<string, { name: string; count: number; score: number }>();

	for (const clap of seedClaps) {
		for (const { name, score } of rankGenres(clap).slice(0, CLAP_GUESSES_PER_SEED)) {
			const key = name.toLowerCase();
			if (score < GENRE_MIN_SCORE || excluded.has(key) || UNRELIABLE_CLAP_GENRES.has(key)) {
				continue;
			}
			const entry = tally.get(name) ?? { name, count: 0, score: 0 };
			entry.count++;
			entry.score += score;
			tally.set(name, entry);
		}
	}

	return [...tally.values()]
		.filter(({ count }) => count >= MIN_SEEDS_AGREEING)
		.sort(byCountThenScore)
		.slice(0, MAX_CLAP_GENRES)
		.map(({ name }) => name);
}

/** Random genres outside the seeds' families, one per family, for Ignore genre. */
export function pickOtherGenres(seedGenres: string[]): string[] {
	const taken = new Set(seedGenres.map((g) => g.toLowerCase()));
	const seedFamilies = new Set(
		GENRES.filter(({ name }) => taken.has(name.toLowerCase())).map(({ family }) => family),
	);
	const byFamily = new Map<string, string[]>();
	for (const { name, family } of GENRES) {
		if (taken.has(name.toLowerCase()) || seedFamilies.has(family)) continue;
		byFamily.set(family, [...(byFamily.get(family) ?? []), name]);
	}

	return shuffle([...byFamily.values()])
		.slice(0, MAX_OTHER_GENRES)
		.map((names) => shuffle(names)[0]);
}

async function genreLists(
	searches: GenreSearch[],
	isNotPopular: boolean,
	signal?: AbortSignal,
): Promise<ArtistGroup> {
	const limit = pLimit(ITUNES_CONCURRENCY);

	const lists = await Promise.all(
		searches.map(({ genre, apple }) =>
			limit(async () => {
				try {
					const names = shuffle(await getGenreArtists(genre, signal, { exactGenre: apple }));
					if (!isNotPopular) return names;

					const keep = (followers: number) => !isPopularArtistByFollowers(followers);
					const artists = await resolveArtistsWithFollowers(
						names.slice(0, NOT_POPULAR_NAMES_PER_GENRE),
						keep,
						signal,
					);
					return artists.filter(({ followers }) => keep(followers));
				} catch (err) {
					if (signal?.aborted) throw err;
					console.warn(`Genre artists for "${genre}" failed: ${formatApiError(err)}`);
					return [];
				}
			}),
		),
	);

	return lists.filter((list) => list.length > 0);
}

/**
 * Artist groups found by genre: the seeds' own genres (Apple's, then CLAP's
 * guesses) and, with Ignore genre, genres from other families. Never throws
 * except on abort; a failure only means fewer groups.
 */
export async function fetchGenreArtistGroups({
	seeds,
	ignoreGenre,
	isNotPopular,
	signal,
}: {
	seeds: AudioEmbeddingPair[];
	ignoreGenre?: boolean;
	isNotPopular?: boolean;
	signal?: AbortSignal;
}): Promise<ArtistGroup[]> {
	if (seeds.length === 0) return [];

	try {
		const apple = pickAppleGenres(seeds);
		const clap = pickClapGenres(
			seeds.flatMap(({ clap }) => (clap ? [clap] : [])),
			apple,
		);
		const other = ignoreGenre ? pickOtherGenres([...apple, ...clap]) : [];
		console.log(
			`[Genres] apple: ${apple.join(', ') || 'none'} | clap: ${clap.join(', ') || 'none'}` +
				(ignoreGenre ? ` | other: ${other.join(', ') || 'none'}` : ''),
		);

		const groups = await Promise.all([
			genreLists(
				[
					...apple.map((genre) => ({ genre, apple: true })),
					...clap.map((genre) => ({ genre, apple: false })),
				],
				Boolean(isNotPopular),
				signal,
			),
			genreLists(
				other.map((genre) => ({ genre, apple: false })),
				Boolean(isNotPopular),
				signal,
			),
		]);
		return groups.filter((group) => group.length > 0);
	} catch (err) {
		if (signal?.aborted) throw err;
		console.warn(`Genre artist lookup failed, using related artists only: ${formatApiError(err)}`);
		return [];
	}
}
