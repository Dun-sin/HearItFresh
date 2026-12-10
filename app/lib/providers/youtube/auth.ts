import axios from 'axios';

import {
	getGuestAccessToken,
	getStoredAccessToken,
	type ProviderOAuth,
} from '../connections';
import { hasYoutubeChannel } from './client';
import type { ProviderAuthCtx } from '../types';

const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube';

export const youtubeOAuth: ProviderOAuth = {
	provider: 'youtube',
	label: 'Google',

	authorizeUrl(redirectUri, state) {
		const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
		url.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID || '');
		url.searchParams.set('redirect_uri', redirectUri);
		url.searchParams.set('response_type', 'code');
		url.searchParams.set('scope', YOUTUBE_SCOPE);
		url.searchParams.set('access_type', 'offline');
		url.searchParams.set('prompt', 'consent');
		url.searchParams.set('state', state);
		return url.toString();
	},

	async requestToken(params) {
		const { data } = await axios.post(
			'https://oauth2.googleapis.com/token',
			new URLSearchParams({
				...params,
				client_id: process.env.GOOGLE_CLIENT_ID || '',
				client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
			}).toString(),
			{ headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
		);
		return {
			accessToken: data.access_token,
			refreshToken: data.refresh_token,
			expiresIn: data.expires_in,
			scope: data.scope,
		};
	},

	async revoke(refreshToken) {
		await axios.post(
			'https://oauth2.googleapis.com/revoke',
			new URLSearchParams({ token: refreshToken }),
			{ headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
		);
	},

	async connectedParams(accessToken): Promise<Record<string, string>> {
		const hasChannel = await hasYoutubeChannel(accessToken).catch(() => true);
		return hasChannel ? {} : { channel: 'none' };
	},
};

export async function resolveYoutubeAccessToken(
	ctx: ProviderAuthCtx,
): Promise<string> {
	if (ctx.guestCredentials) {
		return getGuestAccessToken(youtubeOAuth, ctx.guestCredentials);
	}
	if (!ctx.userId) {
		throw new Error('No user id provided for YouTube token lookup');
	}

	const stored = await getStoredAccessToken(youtubeOAuth, ctx.userId);
	if (stored.status === 'ok') return stored.accessToken;
	throw new Error(
		stored.status === 'revoked'
			? 'Your YouTube connection has expired or was revoked. Please reconnect your YouTube account.'
			: 'YouTube account not connected for this user',
	);
}
