'use client';

import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@iconify/react';
import axios from 'axios';

import { useAuth } from '@/app/context/authContext';
import { consumeYoutubeConnectRedirect } from '@/app/lib/clientUtils';

type YTStatus = {
	connected: boolean;
	scope?: string | null;
	expiresAt?: string | null;
};

const ConnectYoutube = () => {
	const { user, isGuest, youtubeGuestCredentials, setYoutubeGuestCredentials } =
		useAuth();
	const userId = user?.user_id;

	const [status, setStatus] = useState<YTStatus | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const refreshStatus = useCallback(async () => {
		if (!userId) {
			setStatus({ connected: false });
			return;
		}
		try {
			const { data } = await axios.get('/api/youtube/status', {
				params: { userId },
			});
			setStatus({
				connected: Boolean(data.connected),
				scope: data.scope,
				expiresAt: data.expiresAt,
			});
		} catch {
			setStatus({ connected: false });
		}
	}, [userId]);

	useEffect(() => {
		refreshStatus();
	}, [refreshStatus]);

	useEffect(() => {
		const result = consumeYoutubeConnectRedirect();
		if (!result) return;

		if (result.status !== 'connected') {
			console.error('[YouTube connect] failed:', result.reason);
			setError(
				`YouTube connection failed${result.reason ? `: ${result.reason}` : ''}. Please try again.`,
			);
			return;
		}

		refreshStatus();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const handleConnect = () => {
		setError(null);
		window.location.href = userId
			? `/api/youtube/connect?userId=${encodeURIComponent(userId)}`
			: '/api/youtube/connect';
	};

	const handleDisconnect = async () => {
		setLoading(true);
		setError(null);
		try {
			await axios.post(
				'/api/youtube/disconnect',
				userId
					? { userId }
					: { guestRefreshToken: youtubeGuestCredentials?.refreshToken },
			);
			if (!userId) setYoutubeGuestCredentials(null);
			setStatus({ connected: false });
		} catch {
			setError('Failed to disconnect YouTube account.');
		} finally {
			setLoading(false);
		}
	};

	if (!userId && !isGuest) return null;

	const connected = userId
		? Boolean(status?.connected)
		: Boolean(youtubeGuestCredentials);

	return (
		/* Concentric: 32px modal (p-3) -> 20px card (p-3) -> 8px badge & buttons */
		<div className='flex flex-col gap-3 rounded-[20px] bg-surface-subtle p-3 w-full'>
			<div className='flex items-center justify-between gap-2'>
				<div className='flex items-center gap-2 pl-1'>
					<Icon icon='logos:youtube-icon' className='h-5 w-5 shrink-0' />
					<h3 className='text-t-md font-semibold text-ink'>
						YouTube Music connection
					</h3>
				</div>

				<span
					className={`inline-flex items-center rounded-[8px] px-2 py-1 text-t-sm font-medium ${
						connected
							? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
							: 'bg-surface text-ink-muted'
					}`}>
					{connected ? 'Connected' : 'Not connected'}
				</span>
			</div>

			<p className='px-1 text-t-sm text-ink-muted'>
				{connected
					? 'Your YouTube account is connected. Generated playlists will be created in your YouTube Music library.'
					: 'Connect your YouTube account to generate playlists directly in your YouTube Music library.'}
			</p>

			{!userId && (
				<p className='px-1 text-t-sm text-ink-faint'>
					You&apos;re using HearItFresh as a guest, so this connection
					isn&apos;t saved to our servers — it lasts until you close this tab.
					Sign in if you want it remembered between visits.
				</p>
			)}

			{error && (
				<p className='px-1 text-t-sm font-medium text-blocked'>{error}</p>
			)}

			{connected ? (
				<button
					type='button'
					onClick={handleDisconnect}
					disabled={loading}
					className='self-start inline-flex h-9 items-center rounded-[8px] bg-blocked/15 px-4 text-t-sm font-semibold text-blocked transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-blocked hover:text-white active:scale-[0.97] disabled:opacity-50'>
					{loading ? 'Disconnecting…' : 'Disconnect YouTube'}
				</button>
			) : (
				<button
					type='button'
					onClick={handleConnect}
					disabled={loading}
					className='self-start inline-flex h-9 items-center rounded-[8px] bg-brand px-4 text-t-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.97] disabled:opacity-50'>
					Connect YouTube Music
				</button>
			)}
		</div>
	);
};

export default ConnectYoutube;
