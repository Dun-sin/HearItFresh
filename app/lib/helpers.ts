import {
	getArtistsAlbums,
	getArtistAlbumsById,
	getTracks,
	resolveArtistsWithFollowers,
	saveSpotifyLookups,
	ResolvedSpotifyArtist,
	isPopularArtistByFollowers,
	type AlbumLookupOptions,
	type AlbumPick,
} from './spotify';
import { hasYearRange } from './releaseYear/range';
import { hasActiveThemeFilter } from './themes/filter';
import { GenerationOptions, singleTrack, trackTypes } from '../types';
import type { GuestCredentials, ProviderName } from './providers/types';

import axios from 'axios';
import pLimit from 'p-limit';

import { GoogleGenerativeAI } from '@google/generative-ai';

import { shuffle, sleep } from './utils';

export const LISTENING_SOURCE_ID = 'spotify:listening';
export const LISTENING_SOURCE_NAME = 'From your Spotify listening';
export const isListeningSourceId = (id?: string | null): boolean =>
	id === LISTENING_SOURCE_ID;

/**
 * A single artist to fetch albums for: either a raw Last.fm name (popular
 * path, which never needed a Spotify lookup) or a Spotify-resolved artist
 * (non-popular path, which carried the id back from the follower filter so the
 * album fetch skips a second search).
 */
export type AlbumLookupArtist = string | ResolvedSpotifyArtist;

export {
	YOUTUBE_QUOTA_EXHAUSTED_ERROR,
	SPOTIFY_PUBLIC_PLAYLIST_ERROR,
} from './userFacingErrors';

const DEEZER_RELATED_LIMIT = 60;
const DEEZER_RELATED_LIMIT_SPARSE = 80;
const DEEZER_RELATED_LIMIT_MAX = 100;
const SPARSE_ARTIST_POOL_THRESHOLD = 6;
/**
 * Conservative Deezer `nb_fan` pre-filter for the non-popular path.
 * Deezer's user base is much smaller than Spotify's, so artists at or above
 * this fan count are almost certainly well over the 500k Spotify follower
 * threshold. Dropping them up front saves Spotify lookups while letting
 * `resolveArtistsWithFollowers` enforce the exact Spotify cutoff on the rest.
 */
const DEEZER_OBVIOUSLY_POPULAR_FAN_THRESHOLD = 250_000;

type DeezerRelatedArtist = {
	name?: string;
	nb_fan?: number;
};
// handle logic for if the link is correct
export function isValidPlaylistLink(link: string) {
	return link.trim().startsWith('https://open.spotify.com/playlist/');
}

export function addPlaylistFullLinkFromID(id: string) {
	return 'https://open.spotify.com/playlist/' + id;
}

export function isValidYoutubePlaylistLink(link: string) {
	try {
		const url = new URL(link.trim());
		const host = url.hostname.replace(/^www\./, '');
		return (
			(host === 'youtube.com' || host === 'music.youtube.com') &&
			url.pathname === '/playlist' &&
			Boolean(url.searchParams.get('list'))
		);
	} catch {
		return false;
	}
}

export function extractYoutubePlaylistId(link: string) {
	const url = new URL(link.trim());
	return url.searchParams.get('list') ?? '';
}

export function addYoutubePlaylistFullLinkFromID(id: string) {
	return 'https://www.youtube.com/playlist?list=' + id;
}

export type DetectedPlaylistProvider =
	| { provider: ProviderName }
	| { provider: 'unsupported'; label: string }
	| { provider: 'unknown' };

const UNSUPPORTED_PLAYLIST_SERVICES: { host: string; label: string }[] = [
	{ host: 'music.apple.com', label: 'Apple Music' },
	{ host: 'tidal.com', label: 'Tidal' },
	{ host: 'deezer.com', label: 'Deezer' },
	{ host: 'music.amazon.com', label: 'Amazon Music' },
	{ host: 'soundcloud.com', label: 'SoundCloud' },
];

export function detectPlaylistProvider(link: string): DetectedPlaylistProvider {
	const trimmed = link.trim();
	if (isValidPlaylistLink(trimmed)) return { provider: 'spotify' };
	if (isValidYoutubePlaylistLink(trimmed)) return { provider: 'youtube' };

	try {
		const host = new URL(trimmed).hostname.replace(/^www\./, '');
		const unsupported = UNSUPPORTED_PLAYLIST_SERVICES.find(
			(service) => host === service.host || host.endsWith(`.${service.host}`),
		);
		if (unsupported)
			return { provider: 'unsupported', label: unsupported.label };
	} catch {
		// Not a URL at all — fall through to 'unknown'.
	}
	return { provider: 'unknown' };
}

// handle logic for if getting the playlist id from the link
export function extractPlaylistId(link: string) {
	const playlistIdStartIndex = link.lastIndexOf('/') + 1;
	const playlistIdEndIndex = link.includes('?')
		? link.indexOf('?')
		: link.length;
	return link.substring(playlistIdStartIndex, playlistIdEndIndex);
}

export function formatPlaylistOutput(
	playlist: {
		playlistLink: string | null;
		playlistName: string | null;
		completedAt: Date | null;
	} | null,
) {
	return playlist
		? {
				link: playlist.playlistLink ?? '',
				name: playlist.playlistName ?? '',
				completedAt: playlist.completedAt,
			}
		: null;
}

/**
 * Builds the artist-only playlist title, e.g.
 * `Songs from {artist} we thought you might like from @hearitfresh.fav...`.
 * If the full name exceeds Spotify's 100-character playlist-name limit, the
 * artist portion is trimmed so the source and intent stay clear.
 */
export function buildArtistPlaylistName(artistName: string): string {
	const SUFFIX = ' you might like from @hearitfresh.favour.dev';
	const PREFIX = 'Songs from ';
	const MAX_NAME_LENGTH = 100;

	const full = `${PREFIX}${artistName}${SUFFIX}`;
	if (full.length <= MAX_NAME_LENGTH) return full;

	const available = MAX_NAME_LENGTH - PREFIX.length - SUFFIX.length - 1;
	const trimmedArtist =
		artistName.length > available
			? artistName.slice(0, Math.max(available, 0)).trimEnd() + '…'
			: artistName;

	return `${PREFIX}${trimmedArtist}${SUFFIX}`;
}

export const isSpotifyPlaylistPermissionError = (err: any) => {
	const statusCode = err?.statusCode ?? err?.status ?? err?.response?.status;
	const errorStatus =
		err?.body?.error?.status ?? err?.response?.body?.error?.status;
	const message = [
		err?.message,
		err?.body?.error?.message,
		err?.body?.error,
		err?.response?.body?.error?.message,
		err?.response?.body?.error,
	]
		.filter(Boolean)
		.join(' ')
		.toLowerCase();

	// private playlists come back as 404 to anyone but their owner
	return (
		[403, 404].includes(statusCode) ||
		[403, 404].includes(errorStatus) ||
		message.includes('forbidden')
	);
};

export const logToken = (token?: string) => {
	if (!token) {
		console.log('SPOTIFY TOKEN STATUS: MISSING');
		return;
	}
	console.log(
		`SPOTIFY TOKEN STATUS: PRESENT (Starts with: ${token.substring(0, 10)}...)`,
	);
};

export const getPlaylistTracks = async (
	playlistId: string,
	includeDetails = false,
	provider: ProviderName = 'spotify',
	userId?: string | null,
	guestCredentials?: GuestCredentials,
) => {
	try {
		const { data } = await axios.post('/api/playlist/tracks', {
			playlistId,
			provider,
			userId,
			guestCredentials,
		});

		return includeDetails ? data : data.tracks;
	} catch (err) {
		throw axios.isAxiosError(err) && err.response ? err.response.data : err;
	}
};

export const formatPlaylistTracks = (playlistTracks: any[]) => {
	const seenIds = new Set<string>();
	return playlistTracks
		.filter((item: any) => {
			const id = typeof item?.externalId === 'string' ? item.externalId.trim() : '';
			if (!id || seenIds.has(id)) return false;
			seenIds.add(id);
			return true;
		})
		.map((item: any) => ({
			id: item.externalId as string,
			name: item.name as string,
			artist: item.artistNames as string[],
			image: item.imageUrl as string | undefined,
		}));
};

const API_KEY = process.env.NEXT_PUBLIC_API_KEY;
const genAI = new GoogleGenerativeAI(API_KEY as string);
const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });

/** Maximum number of concurrent Spotify album lookups. */
const ALBUM_LOOKUP_CONCURRENCY = 50;
/** Below this many albums the batch is considered too sparse to be useful. */
const MIN_USEFUL_ALBUMS = 30;
/** Cool-off before retrying a batch that came back too sparse. */
const BATCH_RETRY_DELAY_MS = 5000;

/**
 * Fetches all albums for a list of artists, shuffles them, and returns unique album IDs.
 *
 * Lookups are capped at {@link ALBUM_LOOKUP_CONCURRENCY} concurrent requests and
 * settled individually, so a handful of rate-limited artists can no longer blank
 * out the albums returned by the artists that did succeed. If the batch still
 * comes back too sparse to be useful, it is retried once after a short cool-off.
 *
 * @param artists - Array of artist names or resolved Spotify artists. Resolved
 * artists reuse their cached id for the album lookup; plain names search once.
 * @param signal - Optional abort signal
 * @param options - Release-year window
 * @param attempt - Internal batch retry counter; callers should not pass this
 * @returns The unique releases picked, and each artist's unpicked releases as spares
 */
export const getEveryAlbum = async (
	artists: AlbumLookupArtist[],
	signal?: AbortSignal,
	options: AlbumLookupOptions = {},
	attempt = 0,
): Promise<{ albums: AlbumPick[]; spare: AlbumPick[][] }> => {
	if (signal?.aborted) throw new Error('Aborted');

	const limit = pLimit(ALBUM_LOOKUP_CONCURRENCY);
	const shuffled = shuffle(artists);

	const results = await Promise.allSettled(
		shuffled.map((artist) =>
			limit(() =>
				typeof artist === 'string'
					? getArtistsAlbums(artist, shuffled.length, signal, options)
					: getArtistAlbumsById(artist, shuffled.length, signal, options),
			),
		),
	);
	void saveSpotifyLookups();

	if (signal?.aborted) throw new Error('Aborted');

	const failed = results.filter((result) => result.status === 'rejected');
	if (failed.length > 0) {
		console.warn(
			`getEveryAlbum: ${failed.length}/${results.length} artist lookups failed, keeping the rest`,
		);
	}

	// null: every track on the release is wanted
	const byId = new Map<string, Set<string> | null>();
	const spare: AlbumPick[][] = [];
	for (const result of results) {
		if (result.status !== 'fulfilled') continue;
		if (result.value.spare.length > 0) spare.push(result.value.spare);
		for (const { id, artistIds } of result.value.picked) {
			const current = byId.get(id);
			if (current === null) continue;
			if (!artistIds?.length) {
				byId.set(id, null);
				continue;
			}
			byId.set(id, new Set([...(current ?? []), ...artistIds]));
		}
	}
	const albums = shuffle(
		[...byId].map(([id, artistIds]): AlbumPick =>
			artistIds ? { id, artistIds: [...artistIds] } : { id },
		),
	);

	if (
		albums.length < MIN_USEFUL_ALBUMS &&
		artists.length > 0 &&
		attempt === 0 &&
		!hasYearRange(options.yearRange)
	) {
		console.log(
			`getEveryAlbum: only ${albums.length} album(s) from ${artists.length} artist(s), retrying batch in ${BATCH_RETRY_DELAY_MS}ms`,
		);
		await sleep(BATCH_RETRY_DELAY_MS, signal);
		return getEveryAlbum(artists, signal, options, attempt + 1);
	}

	return { albums, spare };
};

export const getAllTracks = async (
	albums: (string | AlbumPick)[],
	numTracks: number,
	returnObjects = false,
	signal?: AbortSignal,
): Promise<string[] | singleTrack[] | null> => {
	if (signal?.aborted) throw new Error('Aborted');
	if (!albums || albums.length === 0) {
		console.log('getAllTracks called with empty albums list');
		return [];
	}
	const tracks = await getTracks(albums, signal);

	if (signal?.aborted) throw new Error('Aborted');
	if (!tracks || 'isError' in tracks) {
		console.log('getTracks returned error or nothing:', tracks);
		return null;
	}
	console.log(
		`getTracks returned total ${tracks.length} tracks across all albums`,
	);

	// per release, not per lead artist: a soundtrack credits a different artist on most tracks
	const byRelease = new Map<string, trackTypes>();
	for (const item of tracks) {
		if (Object.keys(item).length === 0) continue;
		const key = item.albumId ?? `${item.albumName}|${item.artistName}`;
		byRelease.set(key, [...(byRelease.get(key) ?? []), item]);
	}
	// get two random track from each release
	const result: trackTypes = [];
	byRelease.forEach((subarray) => {
		for (let i = 0; i < numTracks; i++) {
			const randomIndex = Math.floor(Math.random() * subarray.length);
			const randomTrack = subarray.splice(randomIndex, 1)[0];
			result.push(randomTrack);
		}
	});

	const filteredResult = result.filter((item) => !!item);

	if (returnObjects) {
		return filteredResult as singleTrack[];
	}

	const allTracksID = filteredResult
		.map((item) => item.uri)
		.filter((item) => !!item)
		.flat();

	return allTracksID as string[];
};

export async function fetchSimilarArtistsFromAI(
	artistNames: string[],
	options: { isNotPopular: boolean; isDifferent: boolean },
	seeds?: { name: string; artist: string; summary?: string | null }[],
): Promise<string[]> {
	const seedContext = seeds?.length
		? `\nMy selected songs for lyrical inspiration are:\n${seeds
				.map(
					(s) =>
						`- "${s.name}" by ${s.artist}${s.summary ? `: ${s.summary}` : ''}`,
				)
				.join('\n')}\n`
		: '';
	const type = options.isDifferent ? 'completely different from' : 'similar to';
	const popularity = options.isNotPopular ? 'not popular' : 'popular';
	const prompt = `analyze the following list of musicians: '${artistNames.join(
		', ',
	)}', and identify the sub-genre that is associated with 70 - 90% of them.${seedContext}Based on this analysis${
		seeds?.length ? ' AND the lyrical themes of my selected songs' : ''
	}, please provide a list of 20 musicians who are ${popularity} and are ${type} the sub-genres. Please ensure that the resulting list does not include any of the musicians from the original list provided. Only provide the list of recommended musicians separated by commas and nothing else.`;

	const result = await model.generateContent(prompt);
	const response = await result.response;
	const text = response.text();
	console.log('RAW AI TEXT RESPONSE:', text);

	const artistList = text.replace(/:\n/g, '').trimStart().split(':');
	const lastPart = artistList.length > 0 ? artistList.at(-1) : undefined;
	let finalList = lastPart ? lastPart.split(', ') : [];

	// Try comma split directly if the colon logic failed to extract them
	if (finalList.length <= 1 && text.includes(',')) {
		finalList = text.split(',').map((s) => s.trim());
	}

	if (finalList.length > 20) finalList.length = 20;

	// Remove original artists from the final list
	const filteredList = finalList.filter(
		(artist) =>
			!artistNames.some(
				(originalArtist) =>
					originalArtist.toLowerCase() === artist.toLowerCase(),
			),
	);

	console.log('PARSED FINAL LIST:', filteredList);
	return filteredList;
}

/**
 * A candidate returned by `getRelatedArtists`: either a raw Last.fm name (the
 * popular/default path, which never touched Spotify) or a Spotify-resolved
 * artist (the non-popular path, which carries the id back from the follower
 * filter). The behavioral identity for dedup/exclusion is always the name.
 */
export type RelatedArtistCandidate = string | ResolvedSpotifyArtist;

/** Extracts the dedup/exclusion identity (the artist name) from a candidate. */
export const artistNameOf = (artist: RelatedArtistCandidate) =>
	typeof artist === 'string' ? artist : artist.name;

/** One shuffled list per source (a seed artist, a genre). */
export type ArtistGroup = RelatedArtistCandidate[][];

/** Groups (related artists, seed genres, other genres); fetched once and shared by every round. */
export type RelatedArtistPool = ArtistGroup[];

export async function fetchRelatedArtistPool(
	artistNames: string[],
	options: Pick<
		GenerationOptions,
		'isNotPopular' | 'isDifferent' | 'themeFilters' | 'isDifferentSound' | 'yearRange'
	>,
	signal?: AbortSignal,
): Promise<ArtistGroup> {
	const relatedArtistsPerSeed: ArtistGroup = [];

	for (let i = 0; i < artistNames.length; i += 3) {
		if (signal?.aborted) throw new Error('Aborted');
		const results = await Promise.all(
			artistNames.slice(i, i + 3).map(async (name) =>
				shuffle(
					await getRelatedArtists(name, options, signal, artistNames.length),
				),
			),
		);
		relatedArtistsPerSeed.push(...results);
		if (signal?.aborted) throw new Error('Aborted');
		await new Promise((r) => setTimeout(r, 300));
	}

	return shuffle(relatedArtistsPerSeed);
}

/**
 * Groups take turns, then the lists inside a group take turns, so a group with
 * many lists can't crowd out one with few. Skips excluded names; stops at `max`
 * or when the pool runs dry.
 */
export function pickRelatedArtists(
	pool: RelatedArtistPool,
	excludedNames: string[],
	max = 80,
): RelatedArtistCandidate[] {
	const taken = new Set(excludedNames.map((n) => n.toLowerCase()));
	const groups = pool.map((lists) => ({
		lists: lists.map((list) => [...list]),
		next: 0,
	}));
	const picked: RelatedArtistCandidate[] = [];

	const takeFrom = (group: (typeof groups)[number]) => {
		while (group.lists.some((list) => list.length > 0)) {
			const list = group.lists[group.next++ % group.lists.length];
			while (list.length > 0) {
				const candidate = list.shift()!;
				const name = artistNameOf(candidate).toLowerCase();
				if (taken.has(name)) continue;

				taken.add(name);
				return candidate;
			}
		}
		return null;
	};

	while (picked.length < max) {
		let progressed = false;
		for (const group of groups) {
			if (picked.length >= max) break;
			const candidate = takeFrom(group);
			if (candidate === null) continue;
			picked.push(candidate);
			progressed = true;
		}
		if (!progressed) break;
	}

	return picked;
}

export async function getRelatedArtists(
	artistName: string,
	options: Pick<
		GenerationOptions,
		'isNotPopular' | 'isDifferent' | 'themeFilters' | 'isDifferentSound' | 'yearRange'
	>,
	signal?: AbortSignal,
	sourceArtistCount?: number,
): Promise<RelatedArtistCandidate[]> {
	try {
		const { data: search } = await axios.get(
			`https://api.deezer.com/search/artist?q=${encodeURIComponent(artistName)}&limit=1`,
			{ signal },
		);
		const deezerId = search?.data?.[0]?.id;
		if (!deezerId) return [];

		const limit =
			options.isNotPopular || hasActiveThemeFilter(options.themeFilters)
				? DEEZER_RELATED_LIMIT_MAX
				: options.isDifferentSound ||
					  hasYearRange(options.yearRange) ||
					  (sourceArtistCount !== undefined &&
							sourceArtistCount < SPARSE_ARTIST_POOL_THRESHOLD)
					? DEEZER_RELATED_LIMIT_SPARSE
					: DEEZER_RELATED_LIMIT;

		const { data } = await axios.get(
			`https://api.deezer.com/artist/${deezerId}/related?limit=${limit}`,
			{ signal },
		);

		if (!Array.isArray(data?.data)) return [];

		const similarArtists = data.data as DeezerRelatedArtist[];

		const preFiltered = options.isNotPopular
			? similarArtists.filter(
					(artist) =>
						(artist.nb_fan ?? 0) < DEEZER_OBVIOUSLY_POPULAR_FAN_THRESHOLD,
				)
			: similarArtists;

		const candidates = shuffle([
			...new Map(
				preFiltered
					.map((artist) => artist.name?.trim())
					.filter((name): name is string => !!name)
					.map((name) => [name.toLowerCase(), name] as const),
			).values(),
		]);

		if (!options.isNotPopular) return shuffle(candidates);

		const shouldKeepArtist = (followers: number) =>
			!isPopularArtistByFollowers(followers);

		const artists = await resolveArtistsWithFollowers(
			candidates,
			shouldKeepArtist,
			signal,
		);

		return shuffle(
			artists.filter(({ followers }) => shouldKeepArtist(followers)),
		);
	} catch (err: any) {
		if (signal?.aborted) throw new Error('Aborted');
		console.error(`Error getting related artists for ${artistName}:`, err);
		return [];
	}
}
