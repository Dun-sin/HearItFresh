import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getTracks: vi.fn() }));

vi.mock('./db/spotifyArtists', () => ({
	getStoredArtistsByName: vi.fn(async (keys: string[]) => keys.map(() => null)),
	getStoredReleases: vi.fn(async (ids: string[]) => ids.map(() => null)),
	saveResolvedArtists: vi.fn(),
	saveReleases: vi.fn(),
}));

vi.mock('./spotify', async (importOriginal) => ({
	...(await importOriginal<typeof import('./spotify')>()),
	getTracks: mocks.getTracks,
}));

import {
	getAllTracks,
	detectPlaylistProvider,
	extractPlaylistId,
	extractYoutubePlaylistId,
	isSpotifyPlaylistPermissionError,
	pickRelatedArtists,
} from './helpers';

describe('getAllTracks', () => {
	it('takes 2 songs per release even when each track has a different lead artist', async () => {
		mocks.getTracks.mockResolvedValue(
			['HUNTR/X', 'TWICE', 'Saja Boys', 'Rumi', 'EJAE'].map((artistName, i) => ({
				name: `song-${i}`,
				albumName: 'Soundtrack',
				albumId: 'ost',
				uri: `spotify:track:${i}`,
				id: `${i}`,
				artistName,
			})),
		);

		const tracks = await getAllTracks(['ost'], 2, true);

		expect(tracks).toHaveLength(2);
	});
});

describe('pickRelatedArtists', () => {
	it('gives each group equal turns however many lists it has', () => {
		const related = Array.from({ length: 5 }, (_, seed) =>
			Array.from({ length: 10 }, (_, i) => `related-${seed}-${i}`),
		);
		const genre = [Array.from({ length: 10 }, (_, i) => `genre-${i}`)];

		const picked = pickRelatedArtists([related, genre], ['genre-0'], 10) as string[];

		expect(picked.filter((a) => a.startsWith('genre'))).toHaveLength(5);
		expect(picked).not.toContain('genre-0');
		expect(new Set(picked.filter((a) => a.startsWith('related')).map((a) => a.split('-')[1])).size).toBe(5);
	});
});

describe('detectPlaylistProvider', () => {
	it('accepts Spotify and YouTube / YouTube Music playlist links', () => {
		expect(
			detectPlaylistProvider(' https://open.spotify.com/playlist/37i9dQZF1DX?si=abc '),
		).toEqual({ provider: 'spotify' });
		expect(detectPlaylistProvider('https://www.youtube.com/playlist?list=PL1')).toEqual({
			provider: 'youtube',
		});
		expect(detectPlaylistProvider('https://music.youtube.com/playlist?list=PL1')).toEqual({
			provider: 'youtube',
		});
	});

	it('names unsupported services so users know why', () => {
		expect(detectPlaylistProvider('https://music.apple.com/us/playlist/x/pl.1')).toEqual({
			provider: 'unsupported',
			label: 'Apple Music',
		});
		expect(detectPlaylistProvider('https://on.soundcloud.com/abc')).toEqual({
			provider: 'unsupported',
			label: 'SoundCloud',
		});
	});

	it('rejects non-playlist links and non-links', () => {
		expect(detectPlaylistProvider('https://www.youtube.com/watch?v=abc')).toEqual({
			provider: 'unknown',
		});
		expect(detectPlaylistProvider('https://open.spotify.com/album/123')).toEqual({
			provider: 'unknown',
		});
		expect(detectPlaylistProvider('not a link')).toEqual({ provider: 'unknown' });
	});
});

describe('playlist ids', () => {
	it('extracts ids from Spotify and YouTube links', () => {
		expect(extractPlaylistId('https://open.spotify.com/playlist/abc123?si=x')).toBe('abc123');
		expect(extractYoutubePlaylistId('https://music.youtube.com/playlist?list=PLxyz&si=1')).toBe(
			'PLxyz',
		);
	});
});

describe('isSpotifyPlaylistPermissionError', () => {
	it('detects private playlists (403 or 404) so users are asked to make them public', () => {
		expect(isSpotifyPlaylistPermissionError({ statusCode: 403 })).toBe(true);
		expect(isSpotifyPlaylistPermissionError({ statusCode: 404, error: 'Failed' })).toBe(true);
		expect(isSpotifyPlaylistPermissionError({ message: 'Forbidden' })).toBe(true);
	});

	it('ignores other failures', () => {
		expect(isSpotifyPlaylistPermissionError({ statusCode: 500 })).toBe(false);
		expect(isSpotifyPlaylistPermissionError(undefined)).toBe(false);
	});
});
