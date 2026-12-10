import { afterEach, vi } from 'vitest';

process.env.SECRET_KEY ??= 'test-secret-key';
process.env.SPOTIFY_CLIENT_ID ??= 'spotify-client-id';
process.env.SPOTIFY_CLIENT_SECRET ??= 'spotify-client-secret';
process.env.SPOTIFY_DUMMY_REFRESH_TOKEN ??= 'dummy-refresh-token';
process.env.GOOGLE_CLIENT_ID ??= 'google-client-id';
process.env.GOOGLE_CLIENT_SECRET ??= 'google-client-secret';

afterEach(() => {
	vi.useRealTimers();
});
