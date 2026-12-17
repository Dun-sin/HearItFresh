import {
	createPlayList,
	addTracksToPlayList,
	replaceTracksInPlayList,
	updatePlaylistDetails,
	getOwnedPlaylistSummary,
	removeTracksFromPlaylists,
	getArtistDiscographyTracks as spotifyGetArtistDiscography,
	getPlaylistDetails as spotifyGetPlaylistDetails,
	getAllTracksInAPlaylist,
	getCurrentUserPlaylists,
	getListeningTracks,
	getWeeklyListeningSnapshot,
	getPlaylistOwnerId,
} from '../../spotify';
import { findLastOwnedSpotifyPlaylistId } from '../../db';
import type SpotifyWebApi from 'spotify-web-api-node';
import type { YearRange } from '../../releaseYear/range';
import spotifyApi, { ensureCatalogAuth } from '../../spotifyApi';
import { getDummyApi } from '../../spotify-dummy-auth';
import { spotifyErrors } from '../../retry';
import { cleanMusicMetadata, formatApiError, shuffle } from '../../utils';
import { dropSpotifyConnection, resolveSpotifyUserAuth } from './auth';
import type {
	MusicProvider,
	ProviderAuthCtx,
	ProviderPlaylist,
	ProviderTrack,
	ProviderTrackRef,
} from '../types';

const SPOTIFY_PLAYLIST_URI_PREFIX = 'spotify:playlist:';
const SPOTIFY_TRACK_URI_PREFIX = 'spotify:track:';

const stripPlaylistPrefix = (uri: string) =>
	uri.startsWith(SPOTIFY_PLAYLIST_URI_PREFIX)
		? uri.slice(SPOTIFY_PLAYLIST_URI_PREFIX.length)
		: uri;

const isPlaylistDetails = (details: any) =>
	Boolean(details) && typeof details === 'object' && !('message' in details);

const LISTENING_SUGGESTION_COUNT = 30;
const normalizeWeeklyTrack = (track: SpotifyApi.TrackObjectFull) => ({
	id: track.id,
	name: track.name,
	artist: (track.artists ?? [])
		.map((a) => a?.name)
		.filter((n): n is string => Boolean(n)),
	image: track.album?.images?.[0]?.url ?? undefined,
});

export type WeeklyListeningData = {
	shortTerm: Array<{
		id: string;
		name: string;
		artist: string[];
		image?: string;
	}>;
	mediumTerm: Array<{
		id: string;
		name: string;
		artist: string[];
		image?: string;
	}>;
	activityTrackIds: string[];
};

export type LibraryPlaylist = {
	id: string;
	name: string;
	imageUrl: string | null;
	totalTracks: number | null;
	ownedByUser: boolean;
};
export const isAuthRejection = (err: unknown) => {
	const status = spotifyErrors.status(err);
	return status === 401 || status === 403;
};

async function ensureAuth(): Promise<void> {
	await ensureCatalogAuth();
}

async function catalogApi(): Promise<SpotifyWebApi> {
	await ensureCatalogAuth();
	return spotifyApi;
}

async function userAuthOrNull(ctx: ProviderAuthCtx) {
	const resolved = await resolveSpotifyUserAuth(ctx);
	return resolved.status === 'ok' ? resolved.auth : null;
}

/** Playlists made before the user connected belong to the dummy account, so writes follow the owner. */
async function apiForPlaylist(
	playlistId: string,
	ctx: ProviderAuthCtx,
): Promise<SpotifyWebApi> {
	const user = await userAuthOrNull(ctx);
	if (!user) return getDummyApi();

	let ownerId: string | null = null;
	try {
		ownerId = await getPlaylistOwnerId(playlistId, user.api);
	} catch (err) {
		if (!isAuthRejection(err)) throw err;
	}

	return ownerId === user.spotifyUserId ? user.api : getDummyApi();
}

async function createPlaylist(
	name: string,
	description: string,
	ctx: ProviderAuthCtx,
): Promise<ProviderPlaylist | { isError: true; err: unknown }> {
	const toPlaylist = (
		res: { id: string; link: string; name: string },
		ownedByUser: boolean,
		userAccountFailed = false,
	): ProviderPlaylist => ({
		provider: 'spotify',
		externalId: stripPlaylistPrefix(res.id),
		link: res.link,
		name: res.name,
		ownedByUser,
		...(userAccountFailed ? { userAccountFailed } : {}),
	});

	const resolved = await resolveSpotifyUserAuth(ctx);
	let userAccountFailed = resolved.status === 'failed';

	if (resolved.status === 'ok') {
		// private: it lives in the user's own library; app-account playlists stay public so links work
		const res = await createPlayList(
			name,
			description,
			undefined,
			resolved.auth.api,
			false,
		);
		if (!('isError' in res)) return toPlaylist(res, true);
		if (!isAuthRejection(res.err)) return { isError: true, err: res.err };

		console.warn(
			'[spotify] user token rejected while creating a playlist; falling back to the app account',
		);
		await dropSpotifyConnection(ctx);
		userAccountFailed = true;
	}

	let dummyApi: SpotifyWebApi;
	try {
		dummyApi = await getDummyApi();
	} catch (err) {
		return { isError: true, err };
	}

	const res = await createPlayList(name, description, undefined, dummyApi);
	if ('isError' in res) return { isError: true, err: res.err };
	return toPlaylist(res, false, userAccountFailed);
}

async function addTracksToPlaylist(
	tracks: ProviderTrackRef[],
	playlistExternalId: string,
	ctx: ProviderAuthCtx,
): Promise<void> {
	const api = await apiForPlaylist(playlistExternalId, ctx);
	const uris = tracks.map((t) => `${SPOTIFY_TRACK_URI_PREFIX}${t.externalId}`);
	await addTracksToPlayList(uris, playlistExternalId, api);
}

async function removeTracksFromPlaylist(
	tracks: ProviderTrackRef[],
	playlistExternalId: string,
	ctx: ProviderAuthCtx,
): Promise<void> {
	const api = await apiForPlaylist(playlistExternalId, ctx);
	const uris = tracks.map((t) => ({
		uri: `${SPOTIFY_TRACK_URI_PREFIX}${t.externalId}`,
	}));
	await removeTracksFromPlaylists(playlistExternalId, uris, api);
}

export async function discardUnwritableUserPlaylist(
	playlistId: string,
	ctx: ProviderAuthCtx,
): Promise<void> {
	const user = await userAuthOrNull(ctx);
	if (user) {
		try {
			await user.api.unfollowPlaylist(playlistId);
		} catch (err) {
			console.warn(
				`[spotify] couldn't remove unwritable playlist ${playlistId}: ${formatApiError(err)}`,
			);
		}
	}
	await dropSpotifyConnection(ctx);
}

async function searchArtist(
	name: string,
	_ctx?: ProviderAuthCtx,
): Promise<{ id: string; name: string } | null> {
	await ensureAuth();
	try {
		const data = await spotifyApi.searchArtists(name, { limit: 1 });
		const match = data.body.artists?.items?.[0];
		return match ? { id: match.id, name: match.name } : null;
	} catch (e) {
		console.error('Spotify searchArtist failed', e);
		return null;
	}
}

async function getArtistDiscographyTracks(
	artistId: string,
	signal?: AbortSignal,
	_ctx?: ProviderAuthCtx,
	yearRange?: YearRange,
): Promise<ProviderTrack[]> {
	await ensureAuth();
	const tracks = await spotifyGetArtistDiscography(artistId, signal, yearRange);
	return tracks.map((t) => ({
		provider: 'spotify',
		externalId: t.id,
		name: t.name,
		albumName: t.albumName,
		artistNames: [t.artistName],
		releaseYear: t.releaseYear,
	}));
}

async function getPlaylistDetails(externalId: string, ctx?: ProviderAuthCtx) {
	const user = await userAuthOrNull(ctx ?? {});
	let details: any = user
		? await spotifyGetPlaylistDetails(externalId, user.api)
		: null;
	if (!isPlaylistDetails(details)) {
		details = await spotifyGetPlaylistDetails(externalId, await catalogApi());
	}
	if (!isPlaylistDetails(details)) return null;
	return {
		id: externalId,
		name: details.name,
		imageUrl: details.imageUrl ?? null,
		totalTracks: details.totalTracks ?? null,
	};
}

async function getAllTracksInPlaylist(
	externalId: string,
	ctx?: ProviderAuthCtx,
): Promise<ProviderTrack[]> {
	const user = await userAuthOrNull(ctx ?? {});
	let items = user ? await getAllTracksInAPlaylist(externalId, user.api) : null;
	if (!Array.isArray(items)) {
		items = await getAllTracksInAPlaylist(externalId, await catalogApi());
	}
	if (!Array.isArray(items)) throw items;
	return items
		.map((item: any) => item?.track)
		.filter(Boolean)
		.map(toProviderTrack);
}

function toProviderTrack(track: any): ProviderTrack {
	const artistNames: string[] = (track.artists ?? [])
		.map((artist: any) => artist?.name)
		.filter(Boolean);
	return {
		provider: 'spotify',
		externalId: track.id,
		name: track.name,
		albumName: track.album?.name,
		artistNames: artistNames.length > 0 ? artistNames : ['Unknown Artist'],
		imageUrl: track.album?.images?.[0]?.url ?? null,
	};
}

export class SpotifyNotConnectedError extends Error {
	constructor() {
		super('No usable Spotify connection for this user');
		this.name = 'SpotifyNotConnectedError';
	}
}

async function requireUserApi(ctx: ProviderAuthCtx): Promise<SpotifyWebApi> {
	const user = await userAuthOrNull(ctx);
	if (!user) throw new SpotifyNotConnectedError();
	return user.api;
}

/** Takes a random track from each listening signal in turn so no single one dominates the suggestions. */
export async function getListeningSuggestions(
	ctx: ProviderAuthCtx,
	limit = LISTENING_SUGGESTION_COUNT,
	excludeIds: string[] = [],
): Promise<ProviderTrack[]> {
	const results = await getListeningTracks(await requireUserApi(ctx));

	const lists = results
		.filter(
			(r): r is PromiseFulfilledResult<SpotifyApi.TrackObjectFull[]> =>
				r.status === 'fulfilled',
		)
		.map((r) => shuffle(r.value.filter((track) => track?.id && !track.is_local)));
	if (lists.length === 0) {
		throw (results[0] as PromiseRejectedResult).reason;
	}

	const seen = new Set<string>();
	const allPicked: ProviderTrack[] = [];
	const longest = Math.max(...lists.map((list) => list.length));

	for (let i = 0; i < longest; i++) {
		for (const list of lists) {
			const track = list[i];
			if (!track) continue;

			const titleKey = `${cleanMusicMetadata(track.name).toLowerCase()}|${track.artists?.[0]?.name?.toLowerCase() ?? ''}`;
			if (seen.has(track.id) || seen.has(titleKey)) continue;
			seen.add(track.id);
			seen.add(titleKey);
			allPicked.push(toProviderTrack(track));
		}
	}

	if (excludeIds.length === 0) {
		return allPicked.slice(0, limit);
	}

	const excluded = new Set(excludeIds);
	const fresh = allPicked.filter((t) => !excluded.has(t.externalId));
	if (fresh.length >= limit) {
		return fresh.slice(0, limit);
	}

	const fallback = allPicked.filter((t) => excluded.has(t.externalId));
	return [...fresh, ...fallback].slice(0, limit);
}



export async function getWeeklyListeningData(
	ctx: ProviderAuthCtx,
): Promise<WeeklyListeningData> {
	const api = await requireUserApi(ctx);
	const { shortTerm, mediumTerm, recentlyPlayed, saved } =
		await getWeeklyListeningSnapshot(api);

	const results = [shortTerm, mediumTerm, recentlyPlayed, saved];
	const anyFulfilled = results.some((r) => r.status === 'fulfilled');
	if (!anyFulfilled) {
		throw (results[0] as PromiseRejectedResult).reason;
	}

	const extract = (
		r: PromiseSettledResult<SpotifyApi.TrackObjectFull[]>,
	): SpotifyApi.TrackObjectFull[] =>
		r.status === 'fulfilled'
			? r.value.filter((t) => Boolean(t?.id) && !t.is_local)
			: [];

	const shortTracks = extract(shortTerm);
	const mediumTracks = extract(mediumTerm);
	const recentTracks = extract(recentlyPlayed);
	const savedTracks = extract(saved);

	const activitySet = new Set<string>();
	for (const track of [...shortTracks, ...recentTracks, ...savedTracks]) {
		activitySet.add(track.id);
	}

	return {
		shortTerm: shortTracks.map(normalizeWeeklyTrack),
		mediumTerm: mediumTracks.map(normalizeWeeklyTrack),
		activityTrackIds: Array.from(activitySet),
	};
}

export async function getLibraryPlaylists(
	ctx: ProviderAuthCtx,
): Promise<LibraryPlaylist[]> {
	const user = await userAuthOrNull(ctx);
	if (!user) throw new SpotifyNotConnectedError();

	const playlists = await getCurrentUserPlaylists(user.api);
	return playlists
		.filter((playlist) => playlist?.id)
		.map((playlist) => ({
			id: playlist.id,
			name: playlist.name,
			imageUrl: playlist.images?.[0]?.url ?? null,
			totalTracks: playlist.tracks?.total ?? null,
			ownedByUser: playlist.owner?.id === user.spotifyUserId,
		}));
}

export type LastOwnedSpotifyPlaylist = {
	id: string;
	name: string;
	link: string;
	totalTracks: number | null;
};

// every playlist the app creates carries this suffix; a looser match could replace one the user made
const isHearItFreshPlaylistName = (name?: string | null) =>
	Boolean(name?.toLowerCase().includes('@hearitfresh.favour.dev'));

/**
 * Returns the user's last HearItFresh-created Spotify playlist if it still exists
 * and is still owned by the connected Spotify account, otherwise null.
 */
export async function findLastOwnedSpotifyPlaylist(
	ctx: ProviderAuthCtx,
	candidatePlaylistId?: string | null,
): Promise<LastOwnedSpotifyPlaylist | null> {
	const user = await userAuthOrNull(ctx);
	if (!user) return null;

	const playlistId =
		candidatePlaylistId ||
		(ctx.userId ? await findLastOwnedSpotifyPlaylistId(ctx.userId) : null);

	if (playlistId) {
		const summary = await getOwnedPlaylistSummary(playlistId, user.api);
		if (summary && summary.ownerId === user.spotifyUserId) {
			return {
				id: summary.id,
				name: summary.name,
				link: summary.link,
				totalTracks: summary.totalTracks,
			};
		}
	}

	// Fallback: check the user's Spotify library for an existing HearItFresh playlist
	// they own (covers dev mode and playlists created before owned_by_user was tracked).
	try {
		const playlists = await getCurrentUserPlaylists(user.api);
		const match = playlists.find(
			(p) =>
				p?.id &&
				p.owner?.id === user.spotifyUserId &&
				isHearItFreshPlaylistName(p.name),
		);
		if (match) {
			return {
				id: match.id,
				name: match.name,
				link:
					match.external_urls?.spotify ??
					`https://open.spotify.com/playlist/${match.id}`,
				totalTracks:
					typeof match.tracks?.total === 'number' ? match.tracks.total : null,
			};
		}
	} catch (err) {
		console.warn(
			`[spotify] failed to scan user playlists for last HearItFresh playlist: ${formatApiError(err)}`,
		);
	}

	return null;
}

export type ReplacePlaylistResult =
	| { status: 'replaced'; playlist: ProviderPlaylist }
	| { status: 'unavailable' }
	| { status: 'userAccountFailed' };

/**
 * Replaces all tracks in an existing user-owned Spotify playlist in place.
 * `unavailable`: create a fresh playlist as usual. `userAccountFailed`: the
 * user's token was rejected, so create on the app account and say so.
 */
export async function replaceSpotifyPlaylist(
	playlistId: string,
	name: string,
	description: string,
	tracks: ProviderTrackRef[],
	ctx: ProviderAuthCtx,
): Promise<ReplacePlaylistResult> {
	const resolved = await resolveSpotifyUserAuth(ctx);
	if (resolved.status === 'failed') return { status: 'userAccountFailed' };
	if (resolved.status === 'none') return { status: 'unavailable' };
	const { api, spotifyUserId } = resolved.auth;

	let summary: Awaited<ReturnType<typeof getOwnedPlaylistSummary>>;
	try {
		summary = await getOwnedPlaylistSummary(playlistId, api);
		if (!summary || summary.ownerId !== spotifyUserId) {
			return { status: 'unavailable' };
		}
		const uris = tracks.map((t) => `${SPOTIFY_TRACK_URI_PREFIX}${t.externalId}`);
		await replaceTracksInPlayList(uris, playlistId, api);
	} catch (err) {
		if (!isAuthRejection(err)) throw err;
		console.warn(
			`[spotify] user token rejected while replacing playlist ${playlistId}; falling back to the app account`,
		);
		await dropSpotifyConnection(ctx);
		return { status: 'userAccountFailed' };
	}

	try {
		await updatePlaylistDetails(playlistId, name, description, api);
	} catch (err) {
		console.warn(
			`[spotify] replaced tracks in ${playlistId} but couldn't update its name: ${formatApiError(err)}`,
		);
	}

	return {
		status: 'replaced',
		playlist: {
			provider: 'spotify',
			externalId: summary.id,
			link: summary.link,
			name,
			ownedByUser: true,
		},
	};
}

export const spotifyProvider: MusicProvider = {
	name: 'spotify',
	ensureAuth,
	createPlaylist,
	addTracksToPlaylist,
	removeTracksFromPlaylist,
	searchArtist,
	getArtistDiscographyTracks,
	getPlaylistDetails,
	getAllTracksInPlaylist,
};
