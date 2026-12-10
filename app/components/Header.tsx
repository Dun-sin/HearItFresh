'use client';

import { Icon } from '@iconify/react';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';

import { useAuth } from '../context/authContext';
import { consumeConnectRedirect } from '../lib/clientUtils';
import { useTheme } from '../context/themeContext';
import { useOptions } from '../context/optionsContext';

import Settings, { type SettingsTab } from './Settings';

export const OPEN_SETTINGS_EVENT = 'hearitfresh:open-settings';

export function openSettingsModal(tab: SettingsTab = 'themes') {
	if (typeof window === 'undefined') return;
	window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: tab }));
}

const Header = () => {
	const { isDarkMode, toggleDarkMode } = useTheme();
	const {
		isLoggedIn,
		isGuest,
		user,
		exitGuestMode,
		setGuestCredentials,
	} = useAuth();
	const { themeFilters, paceMix, soundMix, ignoreGenre } = useOptions();
	const [showSettings, setShowSettings] = useState(false);
	const [settingsTab, setSettingsTab] = useState<SettingsTab>('themes');

	const savedFilterCount =
		Object.keys(themeFilters).length +
		(paceMix ? 1 : 0) +
		(soundMix ? 1 : 0) +
		(ignoreGenre ? 1 : 0);

	useEffect(() => {
		const handler = (event: Event) => {
			const custom = event as CustomEvent<SettingsTab>;
			setSettingsTab(custom.detail ?? 'themes');
			setShowSettings(true);
		};
		window.addEventListener(OPEN_SETTINGS_EVENT, handler);
		return () => window.removeEventListener(OPEN_SETTINGS_EVENT, handler);
	}, []);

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
		<nav className='flex h-16 items-center justify-between gap-4 w-full'>
			<Link
				href='/'
				className='group flex items-center gap-3 min-w-0 rounded-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60'>
				<Image
					src='/logo.png'
					alt='HearItFresh logo'
					width={36}
					height={36}
					priority
					className='h-9 w-9 shrink-0 object-contain transition-transform duration-150 ease-ease-out-expo group-active:scale-95'
				/>
				<span className='flex flex-col min-w-0'>
					<span className='font-semibold text-t-md text-ink leading-tight truncate'>
						HearItFresh
					</span>
					<span className='hidden sm:block text-t-sm text-ink-muted leading-tight truncate'>
						Discover fresh tracks that fit your style
					</span>
				</span>
			</Link>

			<div className='flex items-center gap-2 shrink-0'>
				<a
					href='https://www.buymeacoffee.com/dunsinCodes'
					target='_blank'
					rel='noopener noreferrer'
					className='inline-flex h-9 items-center gap-2 rounded-[12px] bg-surface px-3 text-t-sm font-medium text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-subtle hover:text-ink active:scale-[0.97]'>
					<Icon
						icon='material-symbols:coffee-rounded'
						className='h-4 w-4 text-brand shrink-0'
					/>
					<span className='hidden sm:inline'>Support</span>
				</a>

				<button
					type='button'
					aria-label={
						isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'
					}
					title={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
					onClick={toggleDarkMode}
					className='inline-flex h-9 w-9 items-center justify-center rounded-[12px] bg-surface text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-subtle hover:text-ink active:scale-95'>
					{isDarkMode ? (
						<Icon icon='ic:round-light-mode' className='h-4 w-4' />
					) : (
						<Icon icon='ic:round-dark-mode' className='h-4 w-4' />
					)}
				</button>

				{(isLoggedIn || isGuest) && (
					<button
						type='button'
						aria-label={
							savedFilterCount > 0
								? `Settings (${savedFilterCount} active filters)`
								: 'Settings'
						}
						title='Settings & permanent filters'
						onClick={() => {
							setSettingsTab('themes');
							setShowSettings(true);
						}}
						className='relative inline-flex h-9 items-center justify-center gap-2 rounded-[12px] bg-surface px-3 text-t-sm font-medium text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-subtle hover:text-ink active:scale-95'>
						<Icon icon='ic:outline-settings' className='h-4 w-4 shrink-0' />
						<span className='hidden sm:inline'>Settings</span>
						{savedFilterCount > 0 && (
							<span className='rounded-[6px] bg-brand/15 px-1.5 py-0.5 text-t-sm font-semibold text-brand tabular-nums leading-none'>
								{savedFilterCount}
							</span>
						)}
					</button>
				)}

				{!isLoggedIn && isGuest && (
					<button
						type='button'
						onClick={exitGuestMode}
						className='inline-flex h-9 items-center rounded-[12px] bg-brand px-3 text-t-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.97]'>
						Sign in
					</button>
				)}

				{isLoggedIn && user && (
					/* Concentric user pill: outer 12px, padding 4px -> avatar 8px */
					<div className='flex items-center gap-2 rounded-[12px] bg-surface p-1 pr-3'>
						<div className='relative h-7 w-7 shrink-0 overflow-hidden rounded-[8px] bg-surface-subtle'>
							<Image
								src={user.profile_image_url}
								alt={`${user.display_name}'s avatar`}
								fill
								sizes='28px'
								className='object-cover'
							/>
						</div>
						<span className='hidden lg:inline max-w-[112px] truncate text-t-sm font-medium text-ink'>
							{user.display_name}
						</span>
					</div>
				)}
			</div>

			{showSettings && (
				<Settings
					initialTab={settingsTab}
					onClose={() => setShowSettings(false)}
				/>
			)}
		</nav>
	);
};

export default Header;
