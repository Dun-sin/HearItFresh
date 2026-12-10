import { describe, expect, it } from 'vitest';

import {
	detectPlaylistProvider,
	extractPlaylistId,
	extractYoutubePlaylistId,
	isSpotifyPlaylistPermissionError,
} from './helpers';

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
