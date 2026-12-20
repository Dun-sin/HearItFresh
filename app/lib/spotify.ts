import { playlistDetails, singleTrack, trackTypes } from '../types';
import type SpotifyWebApi from 'spotify-web-api-node';
import spotifyApi from './spotifyApi';

import pLimit from 'p-limit';

import {
	shuffle,
	convertToSubArray,
	cleanMusicMetadata,
	formatApiError,
	NON_CANONICAL_RELEASE_KEYWORDS,
} from './utils';
import { createCooldown, spotifyErrors, withRetry } from './retry';
import { isAlternateVersion } from './songKey';
import { createBatcher } from './batcher';
import {
	getStoredArtistsByName,
	getStoredReleases,
	saveReleases,
	saveResolvedArtists,
	type StoredRelease,
} from './db/spotifyArtists';
import {
	inYearRange,
	yearFromReleaseDate,
	type YearRange,
} from './releaseYear/range';

/** Spotify's rate limit is per app, so every lookup shares one cap and one 429 pause. */
const SPOTIFY_REQUEST_CONCURRENCY = 10;
const spotifyRequestLimit = pLimit(SPOTIFY_REQUEST_CONCURRENCY);
const spotifyCooldown = createCooldown();

/** Process-wide counters, so a caller can diff two snapshots to see what a step cost. */
export type SpotifyStats = { calls: number; rateLimited: number; failed: number };
const spotifyStats: SpotifyStats = { calls: 0, rateLimited: 0, failed: 0 };
export const getSpotifyStats = (): SpotifyStats => ({ ...spotifyStats });

const countedCall = async <T>(fn: () => Promise<T>): Promise<T> => {
	spotifyStats.calls++;
	try {
		return await fn();
	} catch (err) {
		if (spotifyErrors.status(err) === 429) spotifyStats.rateLimited++;
		throw err;
	}
};

const retrySpotify = <T>(
	label: string,
	fn: () => Promise<T>,
	signal?: AbortSignal,
) =>
	withRetry(() => spotifyRequestLimit(() => countedCall(fn)), {
		errors: spotifyErrors,
		label: `Spotify ${label}`,
		retryOn: [429],
		attempts: 4,
		signal,
		cooldown: spotifyCooldown,
	}).catch((err) => {
		if (!signal?.aborted) spotifyStats.failed++;
		throw err;
	});

const EDITION_KEYWORDS = [
	'deluxe',
	'edition',
	'bonus',
	'expanded',
	'anniversary',
	'remastered',
	'special',
];

const SPOTIFY_PLAYLIST_TRACK_PAGE_SIZE = 100;
const MAX_PLAYLIST_TRACKS_TO_FETCH = 500;

const LISTENING_PAGE_SIZE = 50;
const LIBRARY_PLAYLIST_PAGE_SIZE = 50;
const MAX_LIBRARY_PLAYLISTS = 200;
/**
 * Popularity is classified by Spotify follower count (see
 * `isPopularArtistByFollowers`), but Last.fm's similar-artist endpoint only
 * returns names. Every candidate therefore costs one Spotify artist lookup, so
 * lookups are concurrency-capped, cached per process, and resolved in chunks
 * that stop early once enough candidates land on the requested side of the
 * threshold.
 */
export const FOLLOWER_LOOKUP_CONCURRENCY = 10;
export const FOLLOWER_LOOKUP_CHUNK_SIZE = 20;
/**
 * `pickRelatedArtists` spreads its picks across every seed, so resolving more
 * than this per seed just burns Spotify quota.
 */
export const MAX_MATCHING_ARTISTS_PER_SEED = 40;
const SPOTIFY_ARTIST_CACHE_LIMIT = 5000;

/**
 * A Last.fm name that has been matched to a real Spotify artist. The `id` makes
 * the later album fetch free of a second search, while `followers` is what the
 * popularity filter is applied to.
 */
export type ResolvedSpotifyArtist = {
	id: string;
	name: string;
	followers: number;
};

/**
 * searched name (lowercased) -> resolved artist, or null when Spotify has no
 * such artist. Shared across seeds and retry attempts within a process so the
 * same name is never looked up twice.
 */
export const spotifyArtistCache = new Map<
	string,
	ResolvedSpotifyArtist | null
>();

/**
 * Spotify follower count that separates "popular" from "non-popular" artists.
 * Declared once here so the search route, the options UI, and the playlist
 * generation pipeline can never drift apart on what "popular" means.
 */
export const SPOTIFY_POPULAR_ARTIST_FOLLOWER_THRESHOLD = 500_000;

/**
 * Single source of truth for the popularity split: an artist is popular once
 * their Spotify follower count reaches
 * {@link SPOTIFY_POPULAR_ARTIST_FOLLOWER_THRESHOLD}. A missing count is treated
 * as 0 followers (i.e. not popular).
 */
export function isPopularArtistByFollowers(followers?: number) {
	return (followers ?? 0) >= SPOTIFY_POPULAR_ARTIST_FOLLOWER_THRESHOLD;
}

/**
 * Strips a parenthetical/bracketed edition suffix from an album title and
 * lowercases/trims the result, so variants like "Love Is Like" and
 * "Love Is Like (Deluxe)" collapse to the same base title.
 */
function normalizeAlbumTitle(name: string): string {
	const trimmed = name.trim();
	const withoutSuffix = trimmed.replace(
		/[([{][^()[\]{}]*[)\]}]?$/i,
		(suffix) => {
			const inner = suffix
				.replace(/^[([{]+|[)\]}]+$/g, '')
				.trim()
				.toLowerCase();
			if (
				EDITION_KEYWORDS.some((kw) => {
					const words = inner.split(/[\s/&-]+/);
					return words.includes(kw) || inner.includes(kw);
				})
			) {
				return '';
			}
			return suffix;
		},
	);
	return withoutSuffix.trim().toLowerCase();
}

/**
 * Drops blacklisted albums (remix/live/etc.) and collapses edition variants
 * (Deluxe/Remastered) so "Album" and "Album (Deluxe)" map to one base title.
 * Shared by both the seed-artist path and the single-artist discography path.
 */
export function deduplicateAlbums<T extends { name: string; id: string }>(
	albums: T[],
): T[] {
	const filtered = albums.filter((album) => {
		const name = album.name.toLowerCase();
		return !NON_CANONICAL_RELEASE_KEYWORDS.some((word) => name.includes(word));
	});

	const seenBaseTitles = new Map<string, T>();
	const deduplicated: T[] = [];
	for (const album of filtered) {
		const baseTitle = normalizeAlbumTitle(album.name);
		const existing = seenBaseTitles.get(baseTitle);
		if (!existing) {
			seenBaseTitles.set(baseTitle, album);
			deduplicated.push(album);
			continue;
		}
		const existingIsStandard =
			normalizeAlbumTitle(existing.name) === existing.name.trim().toLowerCase();
		const currentIsStandard =
			normalizeAlbumTitle(album.name) === album.name.trim().toLowerCase();
		if (!existingIsStandard && currentIsStandard) {
			seenBaseTitles.set(baseTitle, album);
			deduplicated[deduplicated.indexOf(existing)] = album;
		}
	}
	return deduplicated;
}

export function cacheSpotifyArtist(
	cacheKey: string,
	artist: ResolvedSpotifyArtist | null,
) {
	if (spotifyArtistCache.size >= SPOTIFY_ARTIST_CACHE_LIMIT) {
		spotifyArtistCache.clear();
	}
	spotifyArtistCache.set(cacheKey, artist);
}

const STORED_LOOKUP_BATCH = { maxSize: 200, waitMs: 25 };

/** A failed read only means asking Spotify instead, so it resolves every key to null. */
const storedOrNothing =
	<K, V>(label: string, read: (keys: K[]) => Promise<(V | null)[]>) =>
	async (keys: K[]): Promise<(V | null)[]> => {
		try {
			return await read(keys);
		} catch (err) {
			console.warn(`Reading stored Spotify ${label} failed, asking Spotify: ${formatApiError(err)}`);
			return keys.map(() => null);
		}
	};

const loadStoredArtist = createBatcher(
	storedOrNothing('artists', getStoredArtistsByName),
	STORED_LOOKUP_BATCH,
);
const loadStoredReleases = createBatcher(
	storedOrNothing('releases', getStoredReleases),
	STORED_LOOKUP_BATCH,
);

const unsavedArtists = new Map<string, ResolvedSpotifyArtist>();
const unsavedReleases = new Map<
	string,
	{ artist: ResolvedSpotifyArtist; releases: StoredRelease[] }
>();

/** Stores what Spotify returned since the last call, one query per table; failures only cost a later lookup. */
export async function saveSpotifyLookups(): Promise<void> {
	const artists = [...unsavedArtists].map(([nameKey, artist]) => ({ nameKey, artist }));
	const releases = [...unsavedReleases.values()];
	unsavedArtists.clear();
	unsavedReleases.clear();

	const results = await Promise.allSettled([
		saveResolvedArtists(artists),
		saveReleases(releases),
	]);
	for (const result of results) {
		if (result.status === 'rejected') {
			console.warn(`Saving Spotify artist lookups failed: ${formatApiError(result.reason)}`);
		}
	}
}

/**
 * Retrieves all tracks in a Spotify playlist using the provided link.
 * @async
 * @function getAllTracksInAPlaylist
 * @param {string} link - The link to the Spotify playlist.
 * @returns {Array} An array of track objects, each containing information about a track in the playlist.
 * @throws {Error} An error object with details of the error, if an error occurs while retrieving the playlist tracks.
 */
export async function getAllTracksInAPlaylist(
	link: string,
	api: SpotifyWebApi = spotifyApi,
): Promise<any> {
	try {
		const firstPage = await retrySpotify(`playlist tracks ${link}`, () =>
			api.getPlaylistTracks(link, {
				limit: SPOTIFY_PLAYLIST_TRACK_PAGE_SIZE,
				offset: 0,
			}),
		);

		const totalToFetch = Math.min(
			firstPage.body.total ?? firstPage.body.items.length,
			MAX_PLAYLIST_TRACKS_TO_FETCH,
		);

		const tracks = [...firstPage.body.items];

		for (
			let offset = SPOTIFY_PLAYLIST_TRACK_PAGE_SIZE;
			offset < totalToFetch;
			offset += SPOTIFY_PLAYLIST_TRACK_PAGE_SIZE
		) {
			const limit = Math.min(
				SPOTIFY_PLAYLIST_TRACK_PAGE_SIZE,
				totalToFetch - offset,
			);

			const page = await retrySpotify(`playlist tracks ${link}@${offset}`, () =>
				api.getPlaylistTracks(link, { limit, offset }),
			);

			tracks.push(...page.body.items);
		}

		return tracks;
	} catch (err) {
		return err;
	}
}

export async function getPlaylistDetails(
	playlistId: string,
	api: SpotifyWebApi = spotifyApi,
) {
	try {
		const data = await retrySpotify(`playlist ${playlistId}`, () =>
			api.getPlaylist(playlistId, { fields: 'id,name,images,tracks.total' }),
		);

		return {
			id: data.body.id,
			name: data.body.name,
			imageUrl: data.body.images?.[0]?.url ?? null,
			totalTracks: data.body.tracks?.total ?? null,
		};
	} catch (err) {
		return err;
	}
}

/** One list per listening signal; a signal that fails (e.g. a missing scope) is reported, not thrown. */
export async function getListeningTracks(api: SpotifyWebApi) {
	return Promise.allSettled([
		retrySpotify('top tracks (short term)', () =>
			api.getMyTopTracks({
				time_range: 'short_term',
				limit: LISTENING_PAGE_SIZE,
			}),
		).then(({ body }) => body.items),
		retrySpotify('top tracks (medium term)', () =>
			api.getMyTopTracks({
				time_range: 'medium_term',
				limit: LISTENING_PAGE_SIZE,
			}),
		).then(({ body }) => body.items),
	]);
}

/**
 * Fetches all listening signals needed for a Weekly Mix run in one parallel batch:
 * short-term & medium-term top tracks (for cohesive seed picking) plus recently played
 * and saved tracks (for the activity check against last week's playlist).
 */
export async function getWeeklyListeningSnapshot(api: SpotifyWebApi) {
	const [shortTerm, mediumTerm, recentlyPlayed, saved] =
		await Promise.allSettled([
			retrySpotify('weekly top tracks (short term)', () =>
				api.getMyTopTracks({
					time_range: 'short_term',
					limit: LISTENING_PAGE_SIZE,
				}),
			).then(({ body }) => body.items),
			retrySpotify('weekly top tracks (medium term)', () =>
				api.getMyTopTracks({
					time_range: 'medium_term',
					limit: LISTENING_PAGE_SIZE,
				}),
			).then(({ body }) => body.items),
			retrySpotify('weekly recently played', () =>
				api.getMyRecentlyPlayedTracks({ limit: LISTENING_PAGE_SIZE }),
			).then(({ body }) => body.items.map((item) => item.track)),
			retrySpotify('weekly saved tracks', () =>
				api.getMySavedTracks({ limit: LISTENING_PAGE_SIZE }),
			).then(({ body }) => body.items.map((item) => item.track)),
		]);

	return { shortTerm, mediumTerm, recentlyPlayed, saved };
}

export async function getCurrentUserPlaylists(api: SpotifyWebApi) {
	const playlists: SpotifyApi.PlaylistObjectSimplified[] = [];
	for (
		let offset = 0;
		offset < MAX_LIBRARY_PLAYLISTS;
		offset += LIBRARY_PLAYLIST_PAGE_SIZE
	) {
		const { body } = await retrySpotify(`my playlists@${offset}`, () =>
			api.getUserPlaylists({ limit: LIBRARY_PLAYLIST_PAGE_SIZE, offset }),
		);
		playlists.push(...body.items);
		if (!body.next) break;
	}
	return playlists;
}

export async function getPlaylistOwnerId(
	playlistId: string,
	api: SpotifyWebApi,
): Promise<string | null> {
	const { body } = await retrySpotify(`playlist owner ${playlistId}`, () =>
		api.getPlaylist(playlistId, { fields: 'owner(id)' }),
	);
	return body.owner?.id ?? null;
}

/**
 *   Creates a new playlist on Spotify with a specific name and description based on the provided artists.
 **/
export async function createPlayList(
	name: string,
	artists: string,
	type?: 'new' | 'old',
	api: SpotifyWebApi = spotifyApi,
	isPublic = true,
): Promise<playlistDetails | { isError: boolean; err: any }> {
	let description = '';
	if (type === 'new') {
		description = `Listen To Something New From ${artists}`;
	} else if (type === 'old') {
		description = `Listen to songs from your favourite artists ${artists}`;
	}
	try {
		const data = await retrySpotify(`create playlist "${name}"`, () =>
			api.createPlaylist(name, { description, public: isPublic }),
		);
		return {
			id: data.body.uri,
			link: data.body.external_urls.spotify,
			name: data.body.name,
		};
	} catch (err) {
		console.log(err);
		return { isError: true, err };
	}
}

/**
 *   Adds an array of track URIs to a Spotify playlist with the specified ID.
 *   @async
 *   @function addTracksToPlayList
 *   @param {string[]} tracks - An array of track URIs to add to the playlist.
 *   @param {string} playListID - The ID of the playlist to add the tracks to.
 *   @returns {Promise<Object>} A promise that resolves with the data returned by the Spotify API if successful
 *   @throws {Error} - If there is an error fetching data from the Spotify Web API.
 **/
export async function addTracksToPlayList(
	tracks: string[],
	playListID: string,
	api: SpotifyWebApi = spotifyApi,
) {
	return retrySpotify(`add ${tracks.length} tracks to ${playListID}`, () =>
		api.addTracksToPlaylist(playListID, tracks),
	);
}

export async function replaceTracksInPlayList(
	tracks: string[],
	playListID: string,
	api: SpotifyWebApi,
) {
	const firstBatch = tracks.slice(0, 100);
	await retrySpotify(`replace ${firstBatch.length} tracks in ${playListID}`, () =>
		api.replaceTracksInPlaylist(playListID, firstBatch),
	);
	for (let i = 100; i < tracks.length; i += 100) {
		await addTracksToPlayList(tracks.slice(i, i + 100), playListID, api);
	}
}

export async function updatePlaylistDetails(
	playListID: string,
	name: string,
	description: string,
	api: SpotifyWebApi,
) {
	await retrySpotify(`update playlist details ${playListID}`, () =>
		api.changePlaylistDetails(playListID, { name, description }),
	);
}

export async function getOwnedPlaylistSummary(
	playListID: string,
	api: SpotifyWebApi,
): Promise<{
	id: string;
	name: string;
	ownerId: string | null;
	link: string;
	totalTracks: number | null;
} | null> {
	try {
		const { body } = await retrySpotify(`get playlist summary ${playListID}`, () =>
			api.getPlaylist(playListID, {
				fields: 'id,name,owner(id),external_urls(spotify),tracks(total)',
			}),
		);
		if (!body?.id) return null;
		return {
			id: body.id,
			name: body.name ?? 'HearItFresh playlist',
			ownerId: body.owner?.id ?? null,
			link:
				body.external_urls?.spotify ??
				`https://open.spotify.com/playlist/${body.id}`,
			totalTracks:
				typeof body.tracks?.total === 'number' ? body.tracks.total : null,
		};
	} catch (err) {
		const status = spotifyErrors.status(err);
		if (status === 403 || status === 404) return null;
		throw err;
	}
}

/**
 *   Fetches the top albums for an already-resolved Spotify artist id, drops
 *   remixes/live records and edition duplicates, and returns up to a
 *   batch-size-dependent number of randomly selected album IDs.
 *
 *   Callers that already searched Spotify (e.g. the non-popular filtering pass,
 *   which needs follower counts anyway) reuse the id they got back instead of
 *   searching for the same artist a second time.
 *
 *   Handles one artist only: 429 responses are retried in place (honouring
 *   `retry-after`), and the function always
 *   resolves to a stable `string[]` so callers never have to special-case error
 *   objects.
 **/

export type AlbumLookupOptions = {
	yearRange?: YearRange;
};

/** A release to pull tracks from; `artistIds` limits it to tracks those artists are on. */
export type AlbumPick = { id: string; artistIds?: string[] };

/** The releases picked for an artist, plus the rest of what the lookup returned, still shuffled. */
export type ArtistReleases = { picked: AlbumPick[]; spare: AlbumPick[] };

async function fetchArtistReleases(
	artist: ResolvedSpotifyArtist,
	signal?: AbortSignal,
): Promise<StoredRelease[]> {
	const data = await retrySpotify(
		`getArtistAlbumsById ${artist.name}`,
		() =>
			spotifyApi.getArtistAlbums(artist.id, {
				limit: 50,
				include_groups: 'album,single,appears_on',
			}),
		signal,
	);
	const releases: StoredRelease[] = data.body.items.map((item) => ({
		id: item.id,
		name: item.name,
		release_date: item.release_date,
		total_tracks: item.total_tracks,
		album_group: (item as { album_group?: string }).album_group,
	}));
	unsavedReleases.set(artist.id, { artist, releases });
	return releases;
}

export async function getArtistAlbumsById(
	artist: ResolvedSpotifyArtist,
	artistsLength: number,
	signal?: AbortSignal,
	{ yearRange }: AlbumLookupOptions = {},
): Promise<ArtistReleases> {
	const artistId = artist.id;
	const maxAlbums =
		artistsLength >= 20 ? 5 : Math.max(1, Math.floor(100 / (artistsLength * 2)));

	try {
		const releases =
			(await loadStoredReleases(artistId)) ?? (await fetchArtistReleases(artist, signal));

		const deduplicated = deduplicateAlbums(releases).filter((item) =>
			inYearRange(yearFromReleaseDate(item.release_date), yearRange),
		);

		const appearsOn = (item: StoredRelease) => item.album_group === 'appears_on';

		// getAllTracks takes up to 2 tracks per release; the artist is usually on one track of a release they appear on
		const wantedTracks = maxAlbums * 2;
		const picked: AlbumPick[] = [];
		const spare: AlbumPick[] = [];
		let trackYield = 0;
		for (const release of shuffle(deduplicated)) {
			const pick: AlbumPick = appearsOn(release)
				? { id: release.id, artistIds: [artistId] }
				: { id: release.id };
			if (trackYield >= wantedTracks) {
				spare.push(pick);
				continue;
			}
			picked.push(pick);
			trackYield += pick.artistIds ? 1 : Math.min(release.total_tracks ?? 1, 2);
		}

		return { picked, spare };
	} catch (err: any) {
		if (signal?.aborted) throw err;
		console.error(
			`Error in getArtistAlbumsById for ${artist.name}: ${formatApiError(err)}`,
		);
		return { picked: [], spare: [] };
	}
}

export async function getArtistsAlbums(
	artist: string,
	artistsLength: number,
	signal?: AbortSignal,
	options?: AlbumLookupOptions,
): Promise<ArtistReleases> {
	let resolved: ResolvedSpotifyArtist | null;
	try {
		resolved = await resolveSpotifyArtist(artist, signal);
	} catch (err) {
		if (signal?.aborted) throw err;
		logLookupFailure(artist, err);
		return { picked: [], spare: [] };
	}
	if (!resolved) {
		console.log(`Artist not found: ${artist}`);
		return { picked: [], spare: [] };
	}

	return getArtistAlbumsById(resolved, artistsLength, signal, options);
}

/**
 * Fetches the full discography (albums + singles) for a given Spotify artist
 * id and returns a stable `singleTrack[]` suitable for the scoring pipeline.
 *
 * Unlike `getArtistsAlbums`, this path already has the canonical `artistId`
 * from search, so it does not re-search by name (avoiding ambiguity and
 * duplicate artist matches). 429s are retried in place honouring `retry-after`.
 */

export async function getArtistDiscographyTracks(
	artistId: string,
	signal?: AbortSignal,
	yearRange?: YearRange,
): Promise<singleTrack[]> {
	try {
		const albums = await retrySpotify(
			`discography ${artistId}`,
			() => spotifyApi.getArtistAlbums(artistId, {
				limit: 50,
				include_groups: 'album,single',
			}),
			signal,
		);

		// pick albums in the year window before fetching any of their tracks
		const deduplicatedAlbums = deduplicateAlbums(albums.body.items).filter(
			(item) => inYearRange(yearFromReleaseDate(item.release_date), yearRange),
		);

		const albumIds = [...new Set(deduplicatedAlbums.map((item) => item.id))];
		const tracks = await getTracks(albumIds as string[]);
		return Array.isArray(tracks) ? tracks : [];
	} catch (err: any) {
		if (signal?.aborted) throw err;
		console.error(
			`Error fetching discography for artist ${artistId}: ${formatApiError(err)}`,
		);
		return [];
	}
}

const MAX_TRACKS_PER_LOOKUP = 50;

/** Album release year per Spotify track id; failed batches are left out. */
export async function getTrackReleaseYears(
	trackIds: string[],
	signal?: AbortSignal,
): Promise<Map<string, number>> {
	const years = new Map<string, number>();

	for (let i = 0; i < trackIds.length; i += MAX_TRACKS_PER_LOOKUP) {
		const batch = trackIds.slice(i, i + MAX_TRACKS_PER_LOOKUP);
		try {
			const { body } = await retrySpotify(
				`track years (${batch.length})`,
				() => spotifyApi.getTracks(batch),
				signal,
			);
			for (const track of body.tracks) {
				const year = yearFromReleaseDate(track?.album?.release_date);
				if (track?.id && year) years.set(track.id, year);
			}
		} catch (err) {
			if (signal?.aborted) throw err;
			console.warn(
				`Spotify track year lookup failed for ${batch.length} tracks: ${formatApiError(err)}`,
			);
		}
	}

	return years;
}

export async function getTracks(
	albums: (string | AlbumPick)[],
	signal?: AbortSignal,
): Promise<trackTypes | { isError: boolean; err: any }> {
	const albumTracks: singleTrack[] = [];
	const singleTracks: singleTrack[] = [];
	const onlyArtists = new Map<string, Set<string>>();
	for (const album of albums) {
		if (typeof album !== 'string' && album.artistIds?.length) {
			onlyArtists.set(album.id, new Set(album.artistIds));
		}
	}
	const subArrays = convertToSubArray(
		albums.map((album) => (typeof album === 'string' ? album : album.id)),
	);
	const normalizeTrackKey = (name: string, artistName: string) =>
		`${cleanMusicMetadata(name).toLowerCase().trim()}|${cleanMusicMetadata(artistName).toLowerCase().trim()}`;

	let failedBatches = 0;
	let succeededBatches = 0;
	let lastErr: any = null;

	await Promise.all(subArrays.map(async (subArray) => {
		if (signal?.aborted) throw new Error('Aborted');
		try {
			const data = await retrySpotify(
				`albums (${subArray.length})`,
				() => spotifyApi.getAlbums(subArray),
				signal,
			);
			succeededBatches++;

			data.body.albums.forEach((item) => {
				if (!item?.tracks?.items) return;
				const dest =
					item.album_type === 'single' ? singleTracks : albumTracks;
				const only = onlyArtists.get(item.id);
				item.tracks.items.forEach((track) => {
					if (!track || isAlternateVersion(track.name)) return;
					if (only && !track.artists?.some((artist) => only.has(artist.id))) return;
					dest.push({
						name: track.name,
						albumName: item.name,
						albumId: item.id,
						uri: track.uri,
						id: track.id,
						artistName:
							track.artists?.[0]?.name ||
							item.artists?.[0]?.name ||
							'Unknown Artist',
						releaseYear: yearFromReleaseDate(item.release_date),
					});
				});
			});
		} catch (err: any) {
			if (signal?.aborted) throw err;
			failedBatches++;
			lastErr = err;
			console.warn(
				`getTracks: album batch (${subArray.length} albums) failed, keeping other batches: ${formatApiError(err)}`,
			);
		}
	}));

	if (failedBatches > 0 && succeededBatches === 0) {
		return { isError: true, err: lastErr };
	}

	// Dedupe across all batches with full albums first so a single release
	// never duplicates (or displaces) a track from an album we already fetched.
	const seenKeys = new Set<string>();
	const deduped: singleTrack[] = [];
	for (const track of [...albumTracks, ...singleTracks]) {
		const key = normalizeTrackKey(track.name, track.artistName);
		if (seenKeys.has(key)) continue;
		seenKeys.add(key);
		deduped.push(track);
	}

	return deduped;
}

export async function removeTracksFromPlaylists(
	playlistId: string,
	tracks: { uri: string }[],
	api: SpotifyWebApi = spotifyApi,
): Promise<void> {
	await retrySpotify(`remove ${tracks.length} tracks from ${playlistId}`, () =>
		api.removeTracksFromPlaylist(playlistId, tracks),
	);
}

/**
 * Resolves one artist name to the Spotify artist behind it, keeping both the id
 * and the follower count from the same `searchArtists(name, { limit: 1 })`
 * match. Follower filtering and album fetching therefore always talk about the
 * exact same artist, and the id lets the album fetch skip a second search.
 *
 * Returns null only when Spotify has no such artist. A lookup that keeps
 * failing (e.g. still rate-limited after retries) throws and is not cached, so
 * a later round can try the name again.
 */
async function resolveSpotifyArtist(
	artistName: string,
	signal?: AbortSignal,
): Promise<ResolvedSpotifyArtist | null> {
	const cacheKey = artistName.trim().toLowerCase();
	const cached = spotifyArtistCache.get(cacheKey);
	if (cached !== undefined) return cached;

	const stored = await loadStoredArtist(cacheKey);
	if (stored) {
		cacheSpotifyArtist(cacheKey, stored);
		return stored;
	}

	const data = await retrySpotify(
		`resolve artist ${artistName}`,
		() => spotifyApi.searchArtists(artistName, { limit: 1, offset: 0 }),
		signal,
	);
	const match = data.body.artists?.items?.[0];
	const resolved: ResolvedSpotifyArtist | null = match
		? {
				id: match.id,
				name: match.name,
				followers: match.followers?.total ?? 0,
			}
		: null;

	cacheSpotifyArtist(cacheKey, resolved);
	if (resolved) unsavedArtists.set(cacheKey, resolved);
	return resolved;
}

const logLookupFailure = (artistName: string, err: unknown) =>
	console.error(
		`Spotify lookup failed for ${artistName}: ${formatApiError(err)}`,
	);

/**
 * Resolves candidate artist names to real Spotify artists, returning only the
 * ones that pass the caller's popularity predicate. Each returned artist carries
 * its Spotify id, so the album fetch downstream never has to search again.
 *
 * Names that can't be resolved to a Spotify artist are dropped rather than
 * defaulted to 0 followers: without a Spotify artist there are no albums to pull
 * later, so keeping them would only waste a slot in the pool (and would silently
 * classify every unknown name as "non-popular").
 *
 * @param matchesPopularity - Predicate enforced on every resolved artist before
 * it is returned. The caller's popularity rule is authoritative at this
 * filtering boundary, so resolved artists can never slip through just because
 * they were looked up before the early-stop fired. The predicate is also used
 * to stop early once enough candidates already satisfy it; that is purely an
 * optimization and never replaces enforcement.
 */
export async function resolveArtistsWithFollowers(
	artistNames: string[],
	matchesPopularity: (followers: number) => boolean,
	signal?: AbortSignal,
): Promise<ResolvedSpotifyArtist[]> {
	const limit = pLimit(FOLLOWER_LOOKUP_CONCURRENCY);
	const resolved: ResolvedSpotifyArtist[] = [];
	let matching = 0;

	for (let i = 0; i < artistNames.length; i += FOLLOWER_LOOKUP_CHUNK_SIZE) {
		if (signal?.aborted) throw new Error('Aborted');

		const chunk = artistNames.slice(i, i + FOLLOWER_LOOKUP_CHUNK_SIZE);
		const resolvedArtists = await Promise.all(
			chunk.map((name) => {
				const result = limit(() =>
					resolveSpotifyArtist(name, signal).catch((err) => {
						if (signal?.aborted) throw err;
						logLookupFailure(name, err);
						return null;
					}),
				);
				setTimeout(() => {
					if (signal?.aborted) {
						console.log(`Aborted lookup for ${name}`);
					}
				}, 2 * 1000); // 2 seconds timeout for each lookup
				return result;
			}),
		);

		for (const artist of resolvedArtists) {
			if (artist === null) continue;

			// Enforcement: only keep artists that actually match the caller's
			// popularity predicate. The early-stop below is an optimization.
			if (!matchesPopularity(artist.followers)) continue;

			resolved.push(artist);
			matching++;
		}

		if (matching >= MAX_MATCHING_ARTISTS_PER_SEED) break;
	}

	void saveSpotifyLookups();
	return resolved;
}
