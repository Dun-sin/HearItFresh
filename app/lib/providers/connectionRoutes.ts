import { NextResponse } from 'next/server';

import { decrypt, encrypt } from '../utils';
import { requestOrigin } from '../requestOrigin';
import { getSessionUserId } from '../session';
import {
	deleteConnection,
	describeOAuthError,
	exchangeCode,
	expiresAtFrom,
	isConnected,
	revokeQuietly,
	storeConnection,
	type ProviderOAuth,
} from './connections';
import { signOAuthState, verifyOAuthState } from './oauthState';
import { spotifyOAuth } from './spotify/auth';
import { youtubeOAuth } from './youtube/auth';
import type { ProviderName } from './types';

const providerOAuth: Record<ProviderName, ProviderOAuth> = {
	spotify: spotifyOAuth,
	youtube: youtubeOAuth,
};

const loopbackOrigin = (origin: string) => {
	const url = new URL(origin);
	if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
	return url.origin;
};

const callbackOrigin = (origin: string, oauth: ProviderOAuth) =>
	oauth.useLoopbackIp ? loopbackOrigin(origin) : origin;

const callbackUrl = (origin: string, oauth: ProviderOAuth) =>
	`${callbackOrigin(origin, oauth)}/api/${oauth.provider}/callback`;

export const connectRoute = (provider: ProviderName) => async (req: Request) => {
	const oauth = providerOAuth[provider];
	const origin = requestOrigin(req);
	const oauthOrigin = callbackOrigin(origin, oauth);
	const state = signOAuthState(
		getSessionUserId(req),
		origin !== oauthOrigin ? origin : null,
	);
	return NextResponse.redirect(
		oauth.authorizeUrl(callbackUrl(origin, oauth), state),
	);
};

export const callbackRoute = (provider: ProviderName) => async (req: Request) => {
	const oauth = providerOAuth[provider];
	const url = new URL(req.url);
	const origin = requestOrigin(req);
	const code = url.searchParams.get('code');
	const rawState = url.searchParams.get('state');
	const providerError = url.searchParams.get('error');

	const state = rawState ? verifyOAuthState(rawState) : { ok: false as const };
	const returnOrigin = state.ok && state.returnOrigin ? state.returnOrigin : origin;

	const fail = (reason: string) => {
		console.error(`[${provider}/callback] error: ${reason}`);
		return NextResponse.redirect(
			`${returnOrigin}/?${provider}=error&reason=${encodeURIComponent(reason)}`,
		);
	};

	if (providerError) return fail(`${oauth.label} returned error=${providerError}`);

	if (!state.ok) {
		return fail(rawState ? 'state signature invalid or expired' : 'missing state param');
	}
	if (!code) return fail('missing code param');

	let tokens: Awaited<ReturnType<typeof exchangeCode>>;
	try {
		tokens = await exchangeCode(oauth, code, callbackUrl(origin, oauth));
	} catch (error) {
		return fail(`token exchange failed (${describeOAuthError(error)})`);
	}

	const { refreshToken } = tokens;
	if (!refreshToken) return fail(`${oauth.label} did not return a refresh token`);

	let providerAccountId: string | null = null;
	if (oauth.fetchAccountId) {
		try {
			providerAccountId = await oauth.fetchAccountId(tokens.accessToken);
		} catch (error) {
			return fail(`couldn't read your account (${describeOAuthError(error)})`);
		}
	}

	const query = new URLSearchParams({
		[provider]: 'connected',
		...(oauth.connectedParams ? await oauth.connectedParams(tokens.accessToken) : {}),
	});

	if (state.userId) {
		try {
			await storeConnection(oauth, {
				userId: state.userId,
				tokens: { ...tokens, refreshToken },
				providerAccountId,
			});
		} catch (error: any) {
			return fail(`couldn't save the connection (${error?.message ?? 'unknown error'})`);
		}
		return NextResponse.redirect(`${returnOrigin}/?${query}`);
	}

	const fragment = new URLSearchParams({
		at: tokens.accessToken,
		rt: encrypt(refreshToken),
		exp: expiresAtFrom(tokens.expiresIn).toISOString(),
		...(providerAccountId ? { aid: providerAccountId } : {}),
	});
	return NextResponse.redirect(`${returnOrigin}/?${query}#${fragment}`);
};

export const statusRoute = (provider: ProviderName) => async (req: Request) => {
	const userId = getSessionUserId(req);
	if (!userId) return NextResponse.json({ connected: false });

	try {
		return NextResponse.json({ connected: await isConnected(provider, userId) });
	} catch (error: any) {
		console.error(`[${provider}/status] lookup failed:`, error?.message);
		return NextResponse.json(
			{ error: 'Failed to check connection' },
			{ status: 500 },
		);
	}
};

export const disconnectRoute = (provider: ProviderName) => async (req: Request) => {
	let body: any;
	try {
		body = await req.json();
	} catch {
		return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
	}

	const oauth = providerOAuth[provider];
	const userId = getSessionUserId(req);
	try {
		if (userId) {
			await deleteConnection(oauth, userId);
		} else if (body?.guestRefreshToken) {
			await revokeQuietly(oauth, decrypt(body.guestRefreshToken));
		} else {
			return NextResponse.json(
				{ error: 'Sign in or provide guestRefreshToken' },
				{ status: 400 },
			);
		}
		return NextResponse.json({ ok: true });
	} catch (error: any) {
		console.error(`[${provider}/disconnect] failed:`, error?.message);
		return NextResponse.json({ error: 'Failed to disconnect' }, { status: 500 });
	}
};
