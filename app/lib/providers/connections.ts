import {
	findConnection,
	removeConnection,
	saveConnection,
	updateConnectionTokens,
} from '../db';
import { decrypt, encrypt } from '../utils';
import type { GuestCredentials, ProviderName } from './types';

/** Refresh buffer: treat a token as expired this many ms before its real expiry. */
const EXPIRY_BUFFER_MS = 5 * 60 * 1000;

export type OAuthTokens = {
	accessToken: string;
	refreshToken?: string;
	expiresIn?: number;
	scope?: string;
};

export type ProviderOAuth = {
	provider: ProviderName;
	label: string;
	/** Rewrite `localhost` callback origins to `127.0.0.1` (required by Spotify's OAuth rules). */
	useLoopbackIp?: boolean;
	authorizeUrl(redirectUri: string, state: string): string;
	requestToken(params: Record<string, string>): Promise<OAuthTokens>;
	fetchAccountId?(accessToken: string): Promise<string>;
	revoke?(refreshToken: string): Promise<void>;
	/** Extra query params appended to the post-connect redirect. */
	connectedParams?(accessToken: string): Promise<Record<string, string>>;
};

export type StoredAccessToken =
	| { status: 'ok'; accessToken: string; providerAccountId: string | null }
	| { status: 'none' }
	| { status: 'revoked' };

export const expiresAtFrom = (expiresIn?: number) =>
	new Date(Date.now() + (expiresIn ?? 3600) * 1000);

const isFresh = (expiresAt: Date | string) =>
	Date.now() < new Date(expiresAt).getTime() - EXPIRY_BUFFER_MS;

const isRevokedGrant = (err: any) =>
	err?.response?.status === 400 && err?.response?.data?.error === 'invalid_grant';

export const exchangeCode = (oauth: ProviderOAuth, code: string, redirectUri: string) =>
	oauth.requestToken({
		grant_type: 'authorization_code',
		code,
		redirect_uri: redirectUri,
	});

const refreshAccessToken = (oauth: ProviderOAuth, refreshToken: string) =>
	oauth.requestToken({ grant_type: 'refresh_token', refresh_token: refreshToken });

export async function getStoredAccessToken(
	oauth: ProviderOAuth,
	userId: string,
): Promise<StoredAccessToken> {
	const conn = await findConnection(userId, oauth.provider);
	if (!conn) return { status: 'none' };

	if (isFresh(conn.expiresAt)) {
		return {
			status: 'ok',
			accessToken: decrypt(conn.accessToken),
			providerAccountId: conn.providerAccountId,
		};
	}

	try {
		const tokens = await refreshAccessToken(oauth, decrypt(conn.refreshToken));
		await updateConnectionTokens(userId, oauth.provider, {
			accessToken: encrypt(tokens.accessToken),
			refreshToken: tokens.refreshToken
				? encrypt(tokens.refreshToken)
				: conn.refreshToken,
			expiresAt: expiresAtFrom(tokens.expiresIn),
		});
		return {
			status: 'ok',
			accessToken: tokens.accessToken,
			providerAccountId: conn.providerAccountId,
		};
	} catch (err) {
		if (!isRevokedGrant(err)) throw err;
		console.warn(`[${oauth.provider}] connection for ${userId} was revoked; removing it`);
		await removeConnection(userId, oauth.provider);
		return { status: 'revoked' };
	}
}

export async function getGuestAccessToken(
	oauth: ProviderOAuth,
	creds: GuestCredentials,
): Promise<string> {
	if (isFresh(creds.expiresAt)) return creds.accessToken;
	const tokens = await refreshAccessToken(oauth, decrypt(creds.refreshToken));
	return tokens.accessToken;
}

export async function storeConnection(
	oauth: ProviderOAuth,
	params: {
		userId: string;
		tokens: OAuthTokens & { refreshToken: string };
		providerAccountId: string | null;
	},
): Promise<void> {
	await saveConnection({
		userId: params.userId,
		provider: oauth.provider,
		providerAccountId: params.providerAccountId,
		accessToken: encrypt(params.tokens.accessToken),
		refreshToken: encrypt(params.tokens.refreshToken),
		expiresAt: expiresAtFrom(params.tokens.expiresIn),
		scope: params.tokens.scope ?? null,
	});
}

export async function revokeQuietly(oauth: ProviderOAuth, refreshToken: string) {
	if (!oauth.revoke) return;
	try {
		await oauth.revoke(refreshToken);
	} catch {}
}

export async function deleteConnection(
	oauth: ProviderOAuth,
	userId: string,
): Promise<void> {
	const conn = await findConnection(userId, oauth.provider);
	if (conn) await revokeQuietly(oauth, decrypt(conn.refreshToken));
	await removeConnection(userId, oauth.provider);
}

export async function isConnected(provider: ProviderName, userId: string) {
	return Boolean(await findConnection(userId, provider));
}

export function describeOAuthError(error: any): string {
	const body = error?.response?.data;
	if (body?.error_description) return `${body.error}: ${body.error_description}`;
	if (body?.error?.message) return `${error.response.status}: ${body.error.message}`;
	if (typeof body?.error === 'string') return body.error;
	return error?.message || 'unknown error';
}
