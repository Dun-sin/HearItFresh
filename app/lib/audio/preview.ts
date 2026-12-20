import axios from 'axios';
import { axiosErrors, withRetry } from '../retry';
import { formatApiError } from '../utils';

export type PreviewLookupInput = {
	title: string;
	artist: string;
	isrc?: string | null;
};

export type PreviewResult = {
	url: string;
	source: 'itunes-isrc' | 'deezer-search' | 'itunes-search';
	isrc?: string | null;
	/** Apple's genre for the track; only iTunes matches carry one. */
	genre?: string | null;
};

const appleGenreOf = (item: any): string | null =>
	typeof item?.primaryGenreName === 'string' && item.primaryGenreName.trim()
		? item.primaryGenreName.trim()
		: null;

const ITUNES_LOOKUP_URL = 'https://itunes.apple.com/us/lookup';
const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';
const DEEZER_SEARCH_URL = 'https://api.deezer.com/search';
const REQUEST_TIMEOUT_MS = 10_000;
const RETRYABLE_STATUSES = [429, 500, 502, 503, 504];

const normalize = (text: string) =>
	text
		.toLowerCase()
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

function matchesTrack(
	expectedTitle: string,
	expectedArtist: string,
	candidateTitle?: string,
	candidateArtist?: string,
): boolean {
	if (!candidateTitle || !candidateArtist) return false;
	const expT = normalize(expectedTitle);
	const expA = normalize(expectedArtist);
	const candT = normalize(candidateTitle);
	const candA = normalize(candidateArtist);
	if (!expT || !expA || !candT || !candA) return false;

	const titleOk = candT.includes(expT) || expT.includes(candT);
	const artistOk = candA.includes(expA) || expA.includes(candA);
	return titleOk && artistOk;
}

async function lookupItunesByIsrc(
	isrc: string,
	signal?: AbortSignal,
): Promise<PreviewResult | null> {
	const { data } = await withRetry(
		() =>
			axios.get(ITUNES_LOOKUP_URL, {
				params: { isrc },
				timeout: REQUEST_TIMEOUT_MS,
				signal,
			}),
		{
			errors: axiosErrors,
			label: 'iTunes ISRC lookup',
			retryOn: RETRYABLE_STATUSES,
			signal,
		},
	);

	const match = (data?.results ?? []).find((r: any) => typeof r?.previewUrl === 'string' && r.previewUrl);
	if (!match) return null;

	return {
		url: match.previewUrl,
		source: 'itunes-isrc',
		isrc,
		genre: appleGenreOf(match),
	};
}

async function searchDeezerPreview(
	title: string,
	artist: string,
	signal?: AbortSignal,
): Promise<PreviewResult | null> {
	const cleanTitle = title.replace(/"/g, '').trim();
	const cleanArtist = artist.replace(/"/g, '').trim();
	const query = `track:"${cleanTitle}" artist:"${cleanArtist}"`;

	const { data } = await withRetry(
		() =>
			axios.get(DEEZER_SEARCH_URL, {
				params: { q: query, limit: 5 },
				timeout: REQUEST_TIMEOUT_MS,
				signal,
			}),
		{
			errors: axiosErrors,
			label: 'Deezer preview search',
			retryOn: RETRYABLE_STATUSES,
			signal,
		},
	);

	const items: any[] = data?.data ?? [];
	const match = items.find(
		(item) =>
			typeof item?.preview === 'string' &&
			item.preview &&
			matchesTrack(title, artist, item?.title, item?.artist?.name),
	);

	if (!match) return null;

	return {
		url: match.preview,
		source: 'deezer-search',
		isrc: typeof match.isrc === 'string' ? match.isrc : null,
	};
}

async function searchItunesPreview(
	title: string,
	artist: string,
	country: 'US' | 'GB',
	signal?: AbortSignal,
): Promise<PreviewResult | null> {
	const { data } = await withRetry(
		() =>
			axios.get(ITUNES_SEARCH_URL, {
				params: { term: `${artist} ${title}`, entity: 'song', country, limit: 5 },
				timeout: REQUEST_TIMEOUT_MS,
				signal,
			}),
		{
			errors: axiosErrors,
			label: `iTunes preview search (${country})`,
			retryOn: RETRYABLE_STATUSES,
			signal,
		},
	);

	const items: any[] = data?.results ?? [];
	const match = items.find(
		(item) =>
			typeof item?.previewUrl === 'string' &&
			item.previewUrl &&
			matchesTrack(title, artist, item?.trackName, item?.artistName),
	);

	if (!match) return null;

	return {
		url: match.previewUrl,
		source: 'itunes-search',
		isrc: null,
		genre: appleGenreOf(match),
	};
}

/** Apple's genre for a track, for rows embedded before genres were stored. */
export async function findAppleGenre(
	input: PreviewLookupInput,
	signal?: AbortSignal,
): Promise<string | null> {
	try {
		const byIsrc = input.isrc ? await lookupItunesByIsrc(input.isrc, signal) : null;
		const match = byIsrc ?? (await searchItunesPreview(input.title, input.artist, 'US', signal));
		return match?.genre ?? null;
	} catch (err) {
		if (signal?.aborted) throw err;
		console.warn(`Apple genre lookup failed for "${input.title}": ${formatApiError(err)}`);
		return null;
	}
}

/**
 * Resolves a 30-second audio preview URL without relying on Spotify's deprecated
 * `preview_url` field. Prefers exact ISRC lookup on iTunes, then queries iTunes US
 * and Deezer in parallel, falling back to iTunes GB for UK/European releases.
 */
export async function findAudioPreview(
	input: PreviewLookupInput,
	signal?: AbortSignal,
): Promise<PreviewResult | null> {
	if (input.isrc) {
		try {
			const exact = await lookupItunesByIsrc(input.isrc, signal);
			if (exact) return exact;
		} catch (err) {
			if (signal?.aborted) throw err;
			console.warn(
				`iTunes ISRC lookup failed for "${input.title}" (${input.isrc}): ${formatApiError(err)}`,
			);
		}
	}

	const [itunesUs, deezer] = await Promise.allSettled([
		searchItunesPreview(input.title, input.artist, 'US', signal),
		searchDeezerPreview(input.title, input.artist, signal),
	]);
	if (signal?.aborted) throw new Error('Aborted');

	const deezerMatch = deezer.status === 'fulfilled' ? deezer.value : null;
	const itunesUsMatch = itunesUs.status === 'fulfilled' ? itunesUs.value : null;

	if (itunesUsMatch) {
		return {
			...itunesUsMatch,
			isrc: deezerMatch?.isrc ?? itunesUsMatch.isrc,
		};
	}
	if (deezerMatch) return deezerMatch;

	try {
		return await searchItunesPreview(input.title, input.artist, 'GB', signal);
	} catch (err) {
		if (signal?.aborted) throw err;
		console.warn(
			`iTunes GB preview lookup failed for "${input.title}": ${formatApiError(err)}`,
		);
		return null;
	}
}
