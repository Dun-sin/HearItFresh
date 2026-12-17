import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	createPlayList: vi.fn(),
	addTracksToPlayList: vi.fn(),
	replaceTracksInPlayList: vi.fn(),
	updatePlaylistDetails: vi.fn(),
	getOwnedPlaylistSummary: vi.fn(),
	getAllTracksInAPlaylist: vi.fn(),
	getListeningTracks: vi.fn(),
	getPlaylistOwnerId: vi.fn(),
	getCurrentUserPlaylists: vi.fn(),
	findLastOwnedSpotifyPlaylistId: vi.fn(),
	getDummyApi: vi.fn(),
	resolveSpotifyUserAuth: vi.fn(),
	dropSpotifyConnection: vi.fn(),
	catalogApi: { name: 'catalog' },
}));

vi.mock('../../spotify', () => ({
	createPlayList: mocks.createPlayList,
	addTracksToPlayList: mocks.addTracksToPlayList,
	replaceTracksInPlayList: mocks.replaceTracksInPlayList,
	updatePlaylistDetails: mocks.updatePlaylistDetails,
	getOwnedPlaylistSummary: mocks.getOwnedPlaylistSummary,
	removeTracksFromPlaylists: vi.fn(),
	getArtistDiscographyTracks: vi.fn(),
	getPlaylistDetails: vi.fn(),
	getAllTracksInAPlaylist: mocks.getAllTracksInAPlaylist,
	getCurrentUserPlaylists: mocks.getCurrentUserPlaylists,
	getListeningTracks: mocks.getListeningTracks,
	getPlaylistOwnerId: mocks.getPlaylistOwnerId,
}));
vi.mock('../../db', () => ({
	findLastOwnedSpotifyPlaylistId: mocks.findLastOwnedSpotifyPlaylistId,
}));
vi.mock('../../spotifyApi', () => ({ default: mocks.catalogApi, ensureCatalogAuth: vi.fn() }));
vi.mock('../../utils', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../utils')>()),
	shuffle: <T,>(items: T[]) => [...items],
}));
vi.mock('../../spotify-dummy-auth', () => ({ getDummyApi: mocks.getDummyApi }));
vi.mock('./auth', () => ({
	resolveSpotifyUserAuth: mocks.resolveSpotifyUserAuth,
	dropSpotifyConnection: mocks.dropSpotifyConnection,
}));

import {
	SpotifyNotConnectedError,
	findLastOwnedSpotifyPlaylist,
	getListeningSuggestions,
	replaceSpotifyPlaylist,
	spotifyProvider,
} from '.';

const userApi = { name: 'user' };
const dummyApi = { name: 'dummy' };
const connected = { status: 'ok', auth: { api: userApi, spotifyUserId: 'me' } };
const created = { id: 'spotify:playlist:pl1', link: 'https://open.spotify.com/playlist/pl1', name: 'Mix' };
const tracks = [{ provider: 'spotify' as const, externalId: 't1' }];
const track = (id: string, name = `Song ${id}`) => ({
	id,
	name,
	is_local: false,
	artists: [{ name: 'Artist' }],
	album: { name: 'Album', images: [] },
});

beforeEach(() => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	mocks.getDummyApi.mockResolvedValue(dummyApi);
	mocks.resolveSpotifyUserAuth.mockResolvedValue({ status: 'none' });
	mocks.createPlayList.mockResolvedValue(created);
});

describe('createPlaylist', () => {
	it("creates a private playlist in a connected user's own library", async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		const result = await spotifyProvider.createPlaylist('Mix', 'desc', { userId: 'u1' });

		expect(mocks.createPlayList).toHaveBeenCalledWith('Mix', 'desc', undefined, userApi, false);
		expect(result).toEqual({
			provider: 'spotify',
			externalId: 'pl1',
			link: created.link,
			name: 'Mix',
			ownedByUser: true,
		});
	});

	it('creates a public playlist on the app account when Spotify is not connected', async () => {
		const result = await spotifyProvider.createPlaylist('Mix', 'desc', {});
		expect(mocks.createPlayList).toHaveBeenCalledWith('Mix', 'desc', undefined, dummyApi);
		expect(result).toMatchObject({ ownedByUser: false });
		expect(result).not.toHaveProperty('userAccountFailed');
	});

	it('drops a rejected connection, falls back to the app account and flags it', async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.createPlayList
			.mockResolvedValueOnce({ isError: true, err: { statusCode: 403 } })
			.mockResolvedValueOnce(created);

		const result = await spotifyProvider.createPlaylist('Mix', 'desc', { userId: 'u1' });
		expect(mocks.dropSpotifyConnection).toHaveBeenCalledWith({ userId: 'u1' });
		expect(result).toMatchObject({ ownedByUser: false, userAccountFailed: true });
	});

	it('reports other failures without falling back, so the run can retry', async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.createPlayList.mockResolvedValue({ isError: true, err: { statusCode: 500 } });

		const result = await spotifyProvider.createPlaylist('Mix', 'desc', { userId: 'u1' });
		expect(result).toEqual({ isError: true, err: { statusCode: 500 } });
		expect(mocks.dropSpotifyConnection).not.toHaveBeenCalled();
	});
});

describe('addTracksToPlaylist', () => {
	beforeEach(() => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
	});

	it("writes with the user's account to playlists they own", async () => {
		mocks.getPlaylistOwnerId.mockResolvedValue('me');
		await spotifyProvider.addTracksToPlaylist(tracks, 'pl1', { userId: 'u1' });
		expect(mocks.addTracksToPlayList).toHaveBeenCalledWith(['spotify:track:t1'], 'pl1', userApi);
	});

	it('writes with the app account to playlists it made before the user connected', async () => {
		mocks.getPlaylistOwnerId.mockResolvedValue('hearitfresh-app');
		await spotifyProvider.addTracksToPlaylist(tracks, 'old', { userId: 'u1' });
		expect(mocks.addTracksToPlayList.mock.calls[0][2]).toBe(dummyApi);
	});

	it('does not mistake a rate limit for "not the owner"', async () => {
		mocks.getPlaylistOwnerId.mockRejectedValue({ statusCode: 429 });
		await expect(
			spotifyProvider.addTracksToPlaylist(tracks, 'pl1', { userId: 'u1' }),
		).rejects.toEqual({ statusCode: 429 });
		expect(mocks.addTracksToPlayList).not.toHaveBeenCalled();
	});
});

describe('getAllTracksInPlaylist', () => {
	it("tries the user's token, then the catalogue token, then throws the error", async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.getAllTracksInAPlaylist
			.mockResolvedValueOnce({ statusCode: 404 })
			.mockResolvedValueOnce({ statusCode: 404 });

		await expect(
			spotifyProvider.getAllTracksInPlaylist('private', { userId: 'u1' }),
		).rejects.toEqual({ statusCode: 404 });
		expect(mocks.getAllTracksInAPlaylist.mock.calls.map((c) => c[1])).toEqual([
			userApi,
			mocks.catalogApi,
		]);
	});
});

describe('getListeningSuggestions', () => {
	const ok = (value: unknown[]) => ({ status: 'fulfilled', value });

	it('requires a connected account', async () => {
		await expect(getListeningSuggestions({})).rejects.toBeInstanceOf(SpotifyNotConnectedError);
	});

	it('mixes the listening signals in turn and removes duplicate songs', async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.getListeningTracks.mockResolvedValue([
			ok([track('top1'), track('top2')]),
			ok([track('top1'), track('dup', 'Song top2 - Live')]),
			{ status: 'rejected', reason: { statusCode: 403 } },
			ok([track('liked1')]),
		]);

		const result = await getListeningSuggestions({ userId: 'u1' });
		expect(result.map((t) => t.externalId)).toEqual(['top1', 'liked1', 'top2']);
	});

	it('returns unseen songs first when excludeIds are provided and wraps around if needed', async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.getListeningTracks.mockResolvedValue([
			ok([track('s1'), track('s2'), track('s3')]),
			ok([track('l1'), track('l2')]),
		]);

		const nextBunch = await getListeningSuggestions({ userId: 'u1' }, 2, [
			's1',
			'l1',
		]);
		expect(nextBunch.map((t) => t.externalId)).toEqual(['s2', 'l2']);

		const wrapped = await getListeningSuggestions({ userId: 'u1' }, 3, [
			's1',
			'l1',
			's2',
			'l2',
		]);
		expect(wrapped.map((t) => t.externalId)).toEqual(['s3', 's1', 'l1']);
	});

	it('throws the first error when every signal failed', async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.getListeningTracks.mockResolvedValue([
			{ status: 'rejected', reason: { statusCode: 403 } },
			{ status: 'rejected', reason: { statusCode: 500 } },
		]);
		await expect(getListeningSuggestions({ userId: 'u1' })).rejects.toEqual({ statusCode: 403 });
	});
});

describe('findLastOwnedSpotifyPlaylist & replaceSpotifyPlaylist', () => {
	it('returns null if the last playlist is no longer owned by the connected user', async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.findLastOwnedSpotifyPlaylistId.mockResolvedValue('pl1');
		mocks.getOwnedPlaylistSummary.mockResolvedValue({
			id: 'pl1',
			name: 'Old Mix',
			ownerId: 'someone-else',
			link: 'https://open.spotify.com/playlist/pl1',
			totalTracks: 20,
		});

		await expect(findLastOwnedSpotifyPlaylist({ userId: 'u1' })).resolves.toBeNull();
	});

	it('only offers playlists the app created, never one the user named similarly', async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.findLastOwnedSpotifyPlaylistId.mockResolvedValue(null);
		mocks.getCurrentUserPlaylists.mockResolvedValue([
			{ id: 'mine', name: 'HearItFresh favourites', owner: { id: 'me' } },
			{
				id: 'app',
				name: 'HearItFresh - Lyrics Inspired@hearitfresh.favour.dev',
				owner: { id: 'me' },
				tracks: { total: 40 },
			},
		]);

		await expect(findLastOwnedSpotifyPlaylist({ userId: 'u1' })).resolves.toMatchObject({
			id: 'app',
		});
	});

	it('replaces tracks in-place when the user still owns the playlist', async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.getOwnedPlaylistSummary.mockResolvedValue({
			id: 'pl1',
			name: 'Old Mix',
			ownerId: 'me',
			link: 'https://open.spotify.com/playlist/pl1',
			totalTracks: 20,
		});
		mocks.replaceTracksInPlayList.mockResolvedValue(undefined);
		mocks.updatePlaylistDetails.mockResolvedValue(undefined);

		const result = await replaceSpotifyPlaylist('pl1', 'New Mix', 'desc', tracks, {
			userId: 'u1',
		});

		expect(mocks.replaceTracksInPlayList).toHaveBeenCalledWith(
			['spotify:track:t1'],
			'pl1',
			userApi,
		);
		expect(result).toEqual({
			status: 'replaced',
			playlist: {
				provider: 'spotify',
				externalId: 'pl1',
				link: 'https://open.spotify.com/playlist/pl1',
				name: 'New Mix',
				ownedByUser: true,
			},
		});
	});

	it('reports a rejected token as an account failure and drops the connection', async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.getOwnedPlaylistSummary.mockRejectedValue({ statusCode: 401 });

		const result = await replaceSpotifyPlaylist('pl1', 'New Mix', 'desc', tracks, {
			userId: 'u1',
		});

		expect(result).toEqual({ status: 'userAccountFailed' });
		expect(mocks.dropSpotifyConnection).toHaveBeenCalledWith({ userId: 'u1' });
		expect(mocks.replaceTracksInPlayList).not.toHaveBeenCalled();
	});

	it('lets a rate limit fail the step instead of quietly creating a duplicate', async () => {
		mocks.resolveSpotifyUserAuth.mockResolvedValue(connected);
		mocks.getOwnedPlaylistSummary.mockRejectedValue({ statusCode: 429 });

		await expect(
			replaceSpotifyPlaylist('pl1', 'New Mix', 'desc', tracks, { userId: 'u1' }),
		).rejects.toEqual({ statusCode: 429 });
		expect(mocks.dropSpotifyConnection).not.toHaveBeenCalled();
	});
});
