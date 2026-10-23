import { MAX_SEEDS, MIN_SEEDS } from './seedLimits';

export const SPOTIFY_APP_ACCOUNT_UNAVAILABLE_ERROR =
	"Spotify playlists can't be created on HearItFresh's account right now. Connect your Spotify account in Settings to create it in your own library.";

export const SPOTIFY_PUBLIC_PLAYLIST_ERROR =
	'Spotify could not access this playlist. Please make the playlist public, then try again.';

export const YOUTUBE_QUOTA_EXHAUSTED_ERROR =
	"YouTube's daily search limit was reached, so we couldn't match any songs. Try a Spotify playlist instead, or come back tomorrow.";

export const NO_SEEDS_OR_THEMES_ERROR = `Pick ${MIN_SEEDS} to ${MAX_SEEDS} seed songs or switch off at least one theme to build an artist playlist.`;

export const SPOTIFY_RECONNECT_REQUIRED_ERROR =
	'Reconnect your Spotify account in Settings to use your listening history and playlists.';

export const SPOTIFY_NO_LISTENING_HISTORY_ERROR =
	"There isn't enough listening history on your Spotify account yet. Pick one of your playlists instead.";

export const SPOTIFY_RATE_LIMITED_ERROR =
	'Spotify is busy right now. Please try again in a minute.';

const USER_FACING_ERRORS = new Set<string>([
	SPOTIFY_APP_ACCOUNT_UNAVAILABLE_ERROR,
	SPOTIFY_RECONNECT_REQUIRED_ERROR,
	SPOTIFY_NO_LISTENING_HISTORY_ERROR,
	SPOTIFY_RATE_LIMITED_ERROR,
	SPOTIFY_PUBLIC_PLAYLIST_ERROR,
	YOUTUBE_QUOTA_EXHAUSTED_ERROR,
	NO_SEEDS_OR_THEMES_ERROR,
]);

export const isUserFacingError = (message: unknown): message is string =>
	typeof message === 'string' && USER_FACING_ERRORS.has(message);
