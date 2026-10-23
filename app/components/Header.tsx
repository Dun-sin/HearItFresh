'use client';

import { Icon } from '@iconify/react';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';

import { useAuth } from '../context/authContext';
import { consumeConnectRedirect } from '../lib/clientUtils';

import { useTheme } from '../context/themeContext';

import Settings from './Settings';

const Header = () => {
	const { isDarkMode, toggleDarkMode } = useTheme();
	const {
		isLoggedIn,
		isGuest,
		user,

		exitGuestMode,
		setGuestCredentials,
	} = useAuth();
	const [showSettings, setShowSettings] = useState(false);

	useEffect(() => {
		const result = consumeConnectRedirect('spotify');
		if (!result) return;

		if (result.status !== 'connected') {
			console.error('[Spotify connect] failed:', result.reason);
			toast.error(
				`Spotify connection failed${result.reason ? `: ${result.reason}` : ''}. Playlists will keep being created on HearItFresh's account.`,
			);
			return;
		}

		if (result.guestCredentials) setGuestCredentials('spotify', result.guestCredentials);
		toast.success('Spotify connected. New playlists will be created in your library.');
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	return (
		<section className={`flex items-center justify-between px-6 w-full`}>
			<section className='sm:flex flex-col hidden'>
				<Link href='/'>
					<h1 className={`font-bold mb-[-6px] text-fmd flex items-center`}>
						HearItFresh
						<Icon
							icon='material-symbols:music-note-rounded'
							width='20'
							height='20'
							inline={true}
						/>
					</h1>
				</Link>
				<p className={`text-fsm dark:text-gray text-dark`}>
					Discover Fresh Tracks that Fit Your Style
				</p>
			</section>

			<section className='flex items-center gap-2 sm:gap-5 '>
				{(isLoggedIn || isGuest) && (
					<button
						aria-label='Settings'
						title='Settings'
						className='text-xl cursor-pointer text-brand transition-opacity hover:opacity-75'
						onClick={() => setShowSettings(true)}>
						<Icon
							icon='ic:outline-settings'
							className='w-5 h-5 sm:w-6 sm:h-6'
						/>
					</button>
				)}
				{!isLoggedIn && isGuest && (
					<button
						className={`text-brand underline underline-offset-1 text-fsm sm:text-fbase`}
						onClick={exitGuestMode}>
						Sign In
					</button>
				)}
				<button
					className='text-xl cursor-pointer rounded-full bg-brand p-1 text-lightest'
					onClick={toggleDarkMode}>
					{isDarkMode ? (
						<Icon icon='ic:round-dark-mode' className='w-3 h-4 sm:w-6 sm:h-6' />
					) : (
						<Icon
							icon='ic:round-light-mode'
							className='w-3 h-4 sm:w-6 sm:h-6'
						/>
					)}
				</button>
				<a
					href='https://www.buymeacoffee.com/dunsinCodes'
					target='_blank'
					className={` border-brand border-2 h-8 w-28 text-fxs rounded-lg flex items-center justify-center cursor-pointer sm:w-40 font-semibold `}>
					Buy Me A Coffee
				</a>
				{isLoggedIn && user && (
					<div className='flex items-center gap-1'>
						<div className='sm:min-h-10 sm:min-w-10 min-h-7 min-w-7 relative rounded-lg overflow-hidden'>
							<Image
								src={user.profile_image_url}
								alt={`${user.display_name}'s Pic`}
								fill
							/>
						</div>
						<p className='opacity-75 text-fsm'>{user.display_name}</p>
					</div>
				)}
			</section>

			{showSettings && <Settings onClose={() => setShowSettings(false)} />}
		</section>
	);
};

export default Header;
