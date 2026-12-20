import axios from 'axios';
import { axiosErrors, withRetry } from '../retry';
import { formatApiError } from '../utils';
import { blockItunesIfRateLimited, isItunesBlocked } from '../itunesGate';

export type PreviewLookupInput = {
	title: string;
	artist: string;
	isrc?: string | null;
};

export type PreviewResult = {
	url: string;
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
const DEEZER_TRACK_URL = 'https://api.deezer.com/track';
const REQUEST_TIMEOUT_MS = 10_000;
const RETRYABLE_STATUSES = [429, 500, 502, 503, 504];
// a rate-limited iTunes is skipped for Deezer, never waited on
const ITUNES_RETRYABLE_STATUSES = [500, 502, 503, 504];

async function itunesRequest<T>(request: () => Promise<T>): Promise<T | null> {
	if (isItunesBlocked()) return null;
	try {
		return await request();
	} catch (err) {
		if (blockItunesIfRateLimited(err)) return null;
		throw err;
	}
}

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
	const response = await itunesRequest(() =>
		withRetry(
			() =>
				axios.get(ITUNES_LOOKUP_URL, {
					params: { isrc },
					timeout: REQUEST_TIMEOUT_MS,
					signal,
				}),
			{
				errors: axiosErrors,
				label: 'iTunes ISRC lookup',
				retryOn: ITUNES_RETRYABLE_STATUSES,
				signal,
			},
		),
	);
	const data = response?.data;

	const match = (data?.results ?? []).find((r: any) => typeof r?.previewUrl === 'string' && r.previewUrl);
	if (!match) return null;

	return {
		url: match.previewUrl,
		isrc,
		genre: appleGenreOf(match),
	};
}

const DEEZER_QUOTA_ERROR_CODE = 4;

// Deezer reports its 50-per-5s quota as a 200 with an error body
async function deezerGet(url: string, params: object, label: string, signal?: AbortSignal) {
	const { data } = await withRetry(
		async () => {
			const response = await axios.get(url, { params, timeout: REQUEST_TIMEOUT_MS, signal });
			if (response.data?.error?.code === DEEZER_QUOTA_ERROR_CODE) {
				throw Object.assign(new Error('Deezer quota exceeded'), { response: { status: 429 } });
			}
			return response;
		},
		{ errors: axiosErrors, label, retryOn: RETRYABLE_STATUSES, signal },
	);
	return data;
}

async function lookupDeezerByIsrc(
	isrc: string,
	signal?: AbortSignal,
): Promise<PreviewResult | null> {
	const data = await deezerGet(
		`${DEEZER_TRACK_URL}/isrc:${encodeURIComponent(isrc)}`,
		{},
		'Deezer ISRC lookup',
		signal,
	);
	if (typeof data?.preview !== 'string' || !data.preview) return null;

	return { url: data.preview, isrc };
}

// "(feat. X)", "[Live]" and "- Remastered 2011" make Deezer's exact-field search miss the song
const searchableTitle = (title: string) =>
	title
		.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
		.replace(/\s+-\s+.*$/, '')
		.replace(/"/g, '')
		.replace(/\s+/g, ' ')
		.trim() || title.replace(/"/g, '').trim();

async function searchDeezerPreview(
	title: string,
	artist: string,
	signal?: AbortSignal,
): Promise<PreviewResult | null> {
	const cleanTitle = searchableTitle(title);
	const cleanArtist = artist.replace(/"/g, '').trim();
	const queries = [
		`track:"${cleanTitle}" artist:"${cleanArtist}"`,
		`${cleanArtist} ${cleanTitle}`,
	];

	for (const query of queries) {
		const data = await deezerGet(
			DEEZER_SEARCH_URL,
			{ q: query, limit: 5 },
			'Deezer preview search',
			signal,
		);

		const items: any[] = data?.data ?? [];
		const match = items.find(
			(item) =>
				typeof item?.preview === 'string' &&
				item.preview &&
				matchesTrack(title, artist, item?.title, item?.artist?.name),
		);
		if (match) {
			return {
				url: match.preview,
				isrc: typeof match.isrc === 'string' ? match.isrc : null,
			};
		}
	}
	return null;
}

async function searchItunesPreview(
	title: string,
	artist: string,
	country: 'US' | 'GB',
	signal?: AbortSignal,
): Promise<PreviewResult | null> {
	const response = await itunesRequest(() =>
		withRetry(
			() =>
				axios.get(ITUNES_SEARCH_URL, {
					params: { term: `${artist} ${searchableTitle(title)}`, entity: 'song', country, limit: 5 },
					timeout: REQUEST_TIMEOUT_MS,
					signal,
				}),
			{
				errors: axiosErrors,
				label: `iTunes preview search (${country})`,
				retryOn: ITUNES_RETRYABLE_STATUSES,
				signal,
			},
		),
	);

	const items: any[] = response?.data?.results ?? [];
	const match = items.find(
		(item) =>
			typeof item?.previewUrl === 'string' &&
			item.previewUrl &&
			matchesTrack(title, artist, item?.trackName, item?.artistName),
	);

	if (!match) return null;

	return {
		url: match.previewUrl,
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
 * `preview_url` field. Deezer goes first (ISRC, then search) because its quota
 * is far larger; iTunes (ISRC, US, then GB for UK/European releases) is only
 * the fallback, which keeps it free for genre lookups.
 */
export async function findAudioPreview(
	input: PreviewLookupInput,
	signal?: AbortSignal,
): Promise<PreviewResult | null> {
	const { title, artist, isrc } = input;
	type Attempt = [label: string, run: () => Promise<PreviewResult | null>];
	const attempts: Attempt[] = [];
	if (isrc) attempts.push(['Deezer ISRC lookup', () => lookupDeezerByIsrc(isrc, signal)]);
	attempts.push(['Deezer preview search', () => searchDeezerPreview(title, artist, signal)]);
	if (isrc) attempts.push(['iTunes ISRC lookup', () => lookupItunesByIsrc(isrc, signal)]);
	attempts.push(
		['iTunes US preview search', () => searchItunesPreview(title, artist, 'US', signal)],
		['iTunes GB preview search', () => searchItunesPreview(title, artist, 'GB', signal)],
	);

	for (const [label, attempt] of attempts) {
		try {
			const match = await attempt();
			if (match) return { ...match, isrc: match.isrc ?? isrc ?? null };
		} catch (err) {
			if (signal?.aborted) throw err;
			console.warn(`${label} failed for "${title}": ${formatApiError(err)}`);
		}
		if (signal?.aborted) throw new Error('Aborted');
	}
	return null;
}
