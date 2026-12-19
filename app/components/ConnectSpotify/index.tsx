'use client';

import axios, { AxiosResponse } from 'axios';
import Image from 'next/image';
import { Icon } from '@iconify/react';
import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { useAuth, type BootTask } from '@/app/context/authContext';
import useRefreshToken from '@/app/hooks/useRefreshToken';

const BOOT_MESSAGES: Record<BootTask, string> = {
	connections: 'Loading your account…',
	settings: 'Loading your settings…',
	history: 'Loading your history…',
	listening: 'Finding songs from your listening…',
};

const ConnectSpotify = ({ authUrl }: { authUrl: string }) => {
	const {
		isAuthInProgress,
		isLoggedIn,
		isGuest,
		isAuthHydrated,
		authInProgress,
		logIn,
		continueAsGuest,
		setUserData,
		setAccessToken,
		pendingBootTask,
	} = useAuth();

	const [expires, setExpires] = useState<number | null>(null);
	const isExchangingCode = useRef(false);

	const currentPath = usePathname();

	const searchParams = useSearchParams();
	const router = useRouter();

	useEffect(() => {
		(async () => {
			const current = new URLSearchParams(Array.from(searchParams.entries()));
			const extractedCode = searchParams.get('code');

			if (extractedCode && extractedCode !== '') {
				if (isAuthInProgress || isExchangingCode.current) return;
				isExchangingCode.current = true;
				authInProgress(true);

				const response = await loginUser(extractedCode);
				if (response?.status === 200) {
					current.delete('code');

					const search = current.toString();
					const query = search ? `?${search}` : '';

					router.push(`${currentPath}${query}`);
				} else {
					isExchangingCode.current = false;
				}

				return;
			}

			refreshAccessToken();
		})();
	}, []);

	async function loginUser(code: string) {
		if (!code) return null;
		try {
			const response = await axios.post('/api/auth', { code });
			processResponse(response);
			return response;
		} catch (err: any) {
			console.error('Login exchange failed', err?.response?.data || err);
			authInProgress(false);
			const isExpired =
				err?.response?.data?.google_error?.error_description ===
				'Authorization code expired';
			if (isExpired) window.location.href = authUrl;
			return err?.response || null;
		}
	}

	async function refreshAccessToken() {
		if (isAuthInProgress) return;

		authInProgress(true);
		const getRefreshToken = localStorage.getItem('refresh_token');

		try {
			if (getRefreshToken) {
				const response = await axios.post('/api/auth/refreshToken', {
					refresh_token: getRefreshToken,
				});
				processResponse(response);
			} else {
				authInProgress(false);
			}
		} catch (error) {
			console.error('Failed to refresh Google access token', error);
			authInProgress(false);
		}
	}

	function storeToLocalStore(
		expires_in: number,
		refresh_token: string,
		access_token: string,
	) {
		setExpires(expires_in);

		const currentTime = Date.now();
		localStorage.setItem('expires', currentTime + expires_in * 1000 + '');

		if (access_token) {
			localStorage.setItem('access_token', access_token);
		}

		if (refresh_token) {
			localStorage.setItem('refresh_token', refresh_token);
		}
	}

	function setToGoogleAPI(
		access_token: string,
		refresh_token: string,
		expires_in: number,
	) {
		logIn();

		storeToLocalStore(expires_in, refresh_token, access_token);
	}

	function processResponse(response: AxiosResponse<any, any>) {
		const { expires_in, refresh_token, access_token, user } = response.data;
		if (response.status === 200) {
			setToGoogleAPI(access_token, refresh_token, expires_in);
			setUserData(user);
			setAccessToken(access_token);
		}
	}

	useRefreshToken(expires, refreshAccessToken);

	if (!isAuthHydrated || isGuest) return null;
	const booting = isLoggedIn && pendingBootTask !== null;
	if (isLoggedIn && !booting) return null;

	const showProgress = isAuthInProgress || booting;
	const progressMessage =
		booting && pendingBootTask
			? BOOT_MESSAGES[pendingBootTask]
			: 'Connecting your Google account…';

	return (
		<div className='animate-backdrop-enter fixed inset-0 z-20 flex items-center justify-center bg-canvas/80 backdrop-blur-md px-4'>
			{/* Concentric card: outer 28px, padding 16px -> inner buttons 12px */}
			<div className='animate-modal-enter w-full max-w-sm rounded-[28px] bg-surface p-4 shadow-popover flex flex-col items-center text-center gap-6'>
				<div className='flex flex-col items-center gap-3 pt-4 px-2'>
					<Image
						src='/logo.png'
						alt='HearItFresh logo'
						width={48}
						height={48}
						priority
						className='h-12 w-12 object-contain'
					/>

					{showProgress ? (
						<div className='flex flex-col items-center gap-3 py-2'>
							<span
								aria-hidden='true'
								className='h-6 w-6 rounded-full border-2 border-line/[0.15] border-t-brand animate-spin'
								style={{ animationDuration: '700ms' }}
							/>
							<p role='status' className='text-t-md font-medium text-ink'>
								{progressMessage}
							</p>
						</div>
					) : (
						<div className='flex flex-col gap-1'>
							<h2 className='text-t-lg font-semibold text-ink'>
								Welcome to HearItFresh
							</h2>
							<p className='text-t-sm text-ink-muted'>
								Sign in to save your generation history and reuse seed tracks,
								or jump straight in as a guest.
							</p>
						</div>
					)}
				</div>

				{!showProgress && (
					<div className='flex flex-col gap-2 w-full'>
						<a
							href={authUrl}
							className='inline-flex h-12 w-full items-center justify-center gap-2 rounded-[12px] bg-brand px-4 text-t-md font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.98]'>
							<Icon
								icon='logos:google-icon'
								className='h-4 w-4 rounded-full bg-white p-0.5'
							/>
							<span>Continue with Google</span>
						</a>

						<button
							type='button'
							onClick={continueAsGuest}
							className='inline-flex h-10 w-full items-center justify-center rounded-[12px] bg-surface-subtle px-4 text-t-sm font-medium text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-elevated hover:text-ink active:scale-[0.98]'>
							Continue without logging in
						</button>
					</div>
				)}
			</div>
		</div>
	);
};

export default ConnectSpotify;
