import axios from 'axios';
import SpotifyWebApi from 'spotify-web-api-node';

import { removeConnection } from '../../db';
import { formatApiError } from '../../utils';
import {
	getGuestAccessToken,
	getStoredAccessToken,
	type ProviderOAuth,
} from '../connections';
import type { ProviderAuthCtx } from '../types';

const SPOTIFY_SCOPE = [
	'playlist-modify-public',
	'playlist-modify-private',
	'playlist-read-private',
	'user-top-read',
	'user-read-recently-played',
	'user-library-read',
].join(' ');

export const spotifyOAuth: ProviderOAuth = {
	provider: 'spotify',
	label: 'Spotify',
	useLoopbackIp: true,

	authorizeUrl(redirectUri, state) {
		const url = new URL('https://accounts.spotify.com/authorize');
		url.searchParams.set('client_id', process.env.SPOTIFY_CLIENT_ID || '');
		url.searchParams.set('response_type', 'code');
		url.searchParams.set('redirect_uri', redirectUri);
		url.searchParams.set('scope', SPOTIFY_SCOPE);
		url.searchParams.set('show_dialog', 'true');
		url.searchParams.set('state', state);
		return url.toString();
	},

	async requestToken(params) {
		const credentials = Buffer.from(
			`${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`,
		).toString('base64');
		const { data } = await axios.post(
			'https://accounts.spotify.com/api/token',
			new URLSearchParams(params).toString(),
			{
				headers: {
					'Content-Type': 'application/x-www-form-urlencoded',
					Authorization: `Basic ${credentials}`,
				},
			},
		);
		return {
			accessToken: data.access_token,
			refreshToken: data.refresh_token,
			expiresIn: data.expires_in,
			scope: data.scope,
		};
	},

	async fetchAccountId(accessToken) {
		try {
			const { data } = await axios.get('https://api.spotify.com/v1/me', {
				headers: { Authorization: `Bearer ${accessToken}` },
			});
			return data.id;
		} catch (error: any) {
			if (error?.response?.status === 403) {
				throw new Error(
					'Spotify refused API access for this account (the app may be restricted to allowlisted users)',
				);
			}
			throw error;
		}
	},
};

export type SpotifyUserAuth = { api: SpotifyWebApi; spotifyUserId: string };

export type SpotifyUserAuthResult =
	| { status: 'ok'; auth: SpotifyUserAuth }
	| { status: 'none' }
	| { status: 'failed' };

const userAuth = (accessToken: string, spotifyUserId: string): SpotifyUserAuthResult => ({
	status: 'ok',
	auth: { api: new SpotifyWebApi({ accessToken }), spotifyUserId },
});

async function authFromConnection(userId: string): Promise<SpotifyUserAuthResult> {
	const stored = await getStoredAccessToken(spotifyOAuth, userId);
	if (stored.status === 'none') return { status: 'none' };
	if (stored.status === 'revoked') return { status: 'failed' };

	if (!stored.providerAccountId) {
		console.warn(`[spotify] connection for ${userId} has no Spotify user id; removing it`);
		await removeConnection(userId, 'spotify');
		return { status: 'failed' };
	}
	return userAuth(stored.accessToken, stored.providerAccountId);
}

export async function resolveSpotifyUserAuth(
	ctx: ProviderAuthCtx,
): Promise<SpotifyUserAuthResult> {
	try {
		const creds = ctx.guestCredentials;
		if (creds) {
			if (!creds.providerAccountId) return { status: 'failed' };
			const accessToken = await getGuestAccessToken(spotifyOAuth, creds);
			return userAuth(accessToken, creds.providerAccountId);
		}
		if (ctx.userId) return await authFromConnection(ctx.userId);
		return { status: 'none' };
	} catch (err) {
		console.error(
			`[spotify] couldn't use the user's Spotify account, using the app account: ${formatApiError(err)}`,
		);
		return { status: 'failed' };
	}
}

export async function dropSpotifyConnection(ctx: ProviderAuthCtx): Promise<void> {
	if (ctx.guestCredentials || !ctx.userId) return;
	try {
		await removeConnection(ctx.userId, 'spotify');
	} catch (err) {
		console.error(
			`[spotify] failed to remove connection for ${ctx.userId}: ${formatApiError(err)}`,
		);
	}
}
