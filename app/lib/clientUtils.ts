'use client';

import type { GuestCredentials, ProviderName } from './providers/types';

const PENDING_PLAYLIST_LINK_KEY = 'hif_pending_playlist_link';

export const addToUrl = (key: string, value: string) => {
  if (typeof window === 'undefined') {
		return;
	}
	try {
		const searchParams = new URLSearchParams(window.location.search);
		searchParams.set(key, value);
		const newUrl = `${window.location.pathname}?${searchParams.toString()}`;
		window.history.pushState({}, '', newUrl);
	} catch (error) {
		console.log('Error adding to url', error);
	}
};

export const copyToClipboard = async (textToCopy: string) => {
	if ('clipboard' in navigator) {
		return await navigator.clipboard.writeText(textToCopy);
	} else {
		return document.execCommand('copy', true, textToCopy);
	}
};

export const getFromUrl = (key: string) => {
	const searchParams = new URLSearchParams(window.location.search);
	return searchParams.get(key);
};

export type { GuestCredentials };

export function savePendingPlaylistLink(link: string) {
	if (typeof window === 'undefined') return;
	window.sessionStorage.setItem(PENDING_PLAYLIST_LINK_KEY, link);
}

export function takePendingPlaylistLink(): string | null {
	if (typeof window === 'undefined') return null;
	const link = window.sessionStorage.getItem(PENDING_PLAYLIST_LINK_KEY);
	window.sessionStorage.removeItem(PENDING_PLAYLIST_LINK_KEY);
	return link;
}

export const connectUrl = (provider: ProviderName, userId?: string | null) =>
	userId
		? `/api/${provider}/connect?userId=${encodeURIComponent(userId)}`
		: `/api/${provider}/connect`;

export type ConnectRedirectResult =
	| {
			status: 'connected';
			params: URLSearchParams;
			guestCredentials?: GuestCredentials;
	  }
	| { status: 'error'; reason?: string };

export function consumeConnectRedirect(
	provider: ProviderName,
): ConnectRedirectResult | null {
	if (typeof window === 'undefined') return null;

	const params = new URLSearchParams(window.location.search);
	const outcome = params.get(provider);
	if (!outcome) return null;

	const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
	const accessToken = hash.get('at');
	const refreshToken = hash.get('rt');
	const expiresAt = hash.get('exp');
	const providerAccountId = hash.get('aid') ?? undefined;

	const url = new URL(window.location.href);
	for (const key of [provider, 'reason', 'channel']) url.searchParams.delete(key);
	url.hash = '';
	window.history.replaceState({}, '', url.toString());

	if (outcome !== 'connected') {
		return { status: 'error', reason: params.get('reason') ?? undefined };
	}

	return {
		status: 'connected',
		params,
		...(accessToken && refreshToken && expiresAt
			? {
					guestCredentials: {
						accessToken,
						refreshToken,
						expiresAt,
						providerAccountId,
					},
				}
			: {}),
	};
}
