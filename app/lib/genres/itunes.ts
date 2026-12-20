import axios from 'axios';
import { axiosErrors, withRetry } from '../retry';
import { blockItunesIfRateLimited, isItunesBlocked } from '../itunesGate';

const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';
const REQUEST_TIMEOUT_MS = 10_000;
const RETRYABLE_STATUSES = [500, 502, 503, 504];
// iTunes' max; its ranking puts big names first, so depth is where niche artists are
const SEARCH_LIMIT = 200;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_LIMIT = 500;

const NON_MUSIC_GENRES = new Set([
	'fitness & workout',
	"children's music",
	'comedy',
	'spoken word',
	'karaoke',
	'sound effects',
	'audiobooks',
	'fiction',
	'nonfiction',
	'podcasts',
]);

const JUNK_NAME =
	/\b(type beats?|beats|instrumentals?|karaoke|tribute|covers?|lullab(y|ies)|workout|fitness|sergeant|field recordings?|sound effects|meditation|relaxing|sleep|study|white noise|playlist|hits|hub|various artists|traditional|anonymous)\b/i;

const cache = new Map<string, { at: number; artists: string[] }>();

const normalize = (text: string) =>
	text
		.toLowerCase()
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

type ItunesArtist = {
	artistName?: string;
	artistType?: string;
	primaryGenreName?: string;
};

const bareName = (text: string) =>
	normalize(text)
		.replace(/^the /, '')
		.replace(/ /g, '')
		.replace(/s$/, '');

// one-word handles like "NinDjent0" or "ConsciousKeys"; a plain word like "Metallica" is a real name
const isHandle = (name: string) => !/\s/.test(name) && /\d|.\p{Lu}/u.test(name);

// a name built on the genre's own words is almost always a label, channel or parody
const namedAfterGenre = (name: string, genre: string) => {
	const nameWords = new Set(normalize(name).split(' ').map(bareName));
	const genreWords = normalize(genre).split(' ').map(bareName).filter((w) => w.length > 2);
	return (
		bareName(name) === bareName(genre) ||
		genreWords.some((word) => nameWords.has(word) || bareName(name) === word) ||
		(isHandle(name) && genreWords.some((word) => word.length > 3 && bareName(name).includes(word)))
	);
};

export function keepRealArtists(
	genre: string,
	results: ItunesArtist[],
	{ exactGenre = false }: { exactGenre?: boolean } = {},
): string[] {
	const seen = new Set<string>();

	return results.flatMap((result) => {
		const name = result.artistName?.trim();
		if (!name) return [];
		if (result.artistType && result.artistType !== 'Artist') return [];
		const primaryGenre = result.primaryGenreName?.toLowerCase() ?? '';
		if (NON_MUSIC_GENRES.has(primaryGenre)) return [];
		if (exactGenre && primaryGenre !== genre.toLowerCase()) return [];

		const key = normalize(name);
		if (!key || seen.has(key)) return [];
		if (namedAfterGenre(name, genre)) return [];
		if (JUNK_NAME.test(name)) return [];

		seen.add(key);
		return [name];
	});
}

/**
 * Artists Apple files under a genre, junk filtered out; cached per process.
 * `exactGenre` is for Apple's own genre names: only artists whose main genre is
 * that one, since broad ones also match producers and writers.
 */
export async function getGenreArtists(
	genre: string,
	signal?: AbortSignal,
	{ exactGenre = false }: { exactGenre?: boolean } = {},
): Promise<string[]> {
	const cacheKey = `${exactGenre ? 'apple:' : ''}${normalize(genre)}`;
	const hit = cache.get(cacheKey);
	if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.artists;
	if (isItunesBlocked()) return [];

	let data: any;
	try {
		({ data } = await withRetry(
			() =>
				axios.get(ITUNES_SEARCH_URL, {
					params: {
						term: genre,
						media: 'music',
						entity: 'musicArtist',
						attribute: 'genreIndex',
						limit: SEARCH_LIMIT,
					},
					timeout: REQUEST_TIMEOUT_MS,
					signal,
				}),
			{
				errors: axiosErrors,
				label: `iTunes genre artists (${genre})`,
				retryOn: RETRYABLE_STATUSES,
				attempts: 3,
				signal,
			},
		));
	} catch (err) {
		if (blockItunesIfRateLimited(err)) return [];
		throw err;
	}

	const artists = keepRealArtists(genre, data?.results ?? [], { exactGenre });

	if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
	cache.set(cacheKey, { at: Date.now(), artists });
	return artists;
}
