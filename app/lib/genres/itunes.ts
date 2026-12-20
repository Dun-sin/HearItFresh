import axios from 'axios';
import { axiosErrors, createCooldown, withRetry } from '../retry';

const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';
const REQUEST_TIMEOUT_MS = 10_000;
// iTunes answers 403 when it rate-limits
const RETRYABLE_STATUSES = [403, 429, 500, 502, 503, 504];
const SEARCH_LIMIT = 50;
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
]);

const JUNK_NAME =
	/\b(type beats?|instrumentals?|karaoke|tribute|covers?|lullab(y|ies)|workout|fitness|sergeant|field recordings?|sound effects|meditation|relaxing|sleep|study|white noise|playlist|hits|various artists)\b/i;

const cache = new Map<string, { at: number; artists: string[] }>();
const cooldown = createCooldown();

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

export function keepRealArtists(genre: string, results: ItunesArtist[]): string[] {
	const genreKey = bareName(genre);
	const seen = new Set<string>();

	return results.flatMap((result) => {
		const name = result.artistName?.trim();
		if (!name) return [];
		if (result.artistType && result.artistType !== 'Artist') return [];
		if (NON_MUSIC_GENRES.has(result.primaryGenreName?.toLowerCase() ?? '')) {
			return [];
		}

		const key = normalize(name);
		if (!key || seen.has(key)) return [];
		if (bareName(name) === genreKey) return [];
		if (JUNK_NAME.test(name)) return [];

		seen.add(key);
		return [name];
	});
}

/** Artists Apple files under a genre, junk filtered out; cached per process. */
export async function getGenreArtists(
	genre: string,
	signal?: AbortSignal,
): Promise<string[]> {
	const cacheKey = normalize(genre);
	const hit = cache.get(cacheKey);
	if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.artists;

	const { data } = await withRetry(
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
			cooldown,
		},
	);

	const artists = keepRealArtists(genre, data?.results ?? []);

	if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
	cache.set(cacheKey, { at: Date.now(), artists });
	return artists;
}
