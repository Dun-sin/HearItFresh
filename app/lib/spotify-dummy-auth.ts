// app/lib/spotify-dummy-auth.ts

import axios from 'axios';
import SpotifyWebApi from 'spotify-web-api-node';

import { SPOTIFY_APP_ACCOUNT_UNAVAILABLE_ERROR } from './userFacingErrors';

const EXPIRY_BUFFER_MS = 60 * 1000;

export class SpotifyAppAccountUnavailableError extends Error {
	constructor(cause: unknown) {
		super(SPOTIFY_APP_ACCOUNT_UNAVAILABLE_ERROR, { cause });
		this.name = 'SpotifyAppAccountUnavailableError';
	}
}

let cached: { token: string; expiresAt: number } | null = null;
let inFlight: Promise<string> | null = null;

async function refreshDummyToken(): Promise<string> {
	try {
		const { data } = await axios.post(
			'https://accounts.spotify.com/api/token',
			new URLSearchParams({
				grant_type: 'refresh_token',
				refresh_token: process.env.SPOTIFY_DUMMY_REFRESH_TOKEN || '',
			}),
			{
				headers: {
					'Content-Type': 'application/x-www-form-urlencoded',
					Authorization:
						'Basic ' +
						Buffer.from(
							`${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`,
						).toString('base64'),
				},
			},
		);
		cached = {
			token: data.access_token,
			expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 - EXPIRY_BUFFER_MS,
		};
		return data.access_token;
	} catch (err) {
		const status = axios.isAxiosError(err) ? err.response?.status : undefined;
		if (status === 400 || status === 401) {
			console.error(
				'Dummy Spotify refresh token rejected — re-run get-refresh-token.js and update SPOTIFY_DUMMY_REFRESH_TOKEN',
				axios.isAxiosError(err) ? err.response?.data : err,
			);
			throw new SpotifyAppAccountUnavailableError(err);
		}
		throw err;
	}
}

export async function getDummyAccessToken(): Promise<string> {
	if (cached && Date.now() < cached.expiresAt) return cached.token;
	inFlight ??= refreshDummyToken().finally(() => {
		inFlight = null;
	});
	return inFlight;
}

export async function getDummyApi(): Promise<SpotifyWebApi> {
	return new SpotifyWebApi({ accessToken: await getDummyAccessToken() });
}
