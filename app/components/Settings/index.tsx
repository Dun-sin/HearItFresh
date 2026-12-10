'use client';

import { useState } from 'react';
import { useAuth } from '@/app/context/authContext';
import {
	useOptions,
	type PlaylistDeliveryMode,
} from '@/app/context/optionsContext';

import Modal from '../Modal';
import ScrollFade from '../ScrollFade';
import { PaceAndSoundPanel, ThemesPanel } from '../AdvancedFilters';
import ConnectionRow from './ConnectionRow';

const PLAYLIST_DELIVERY_OPTIONS: {
	value: PlaylistDeliveryMode;
	label: string;
}[] = [
	{ value: 'ask', label: 'Ask every time' },
	{ value: 'replace', label: 'Always replace last' },
	{ value: 'new', label: 'Always create new' },
];

export type SettingsTab = 'themes' | 'audio' | 'account';

const Settings = ({
	onClose,
	initialTab = 'themes',
}: {
	onClose: () => void;
	initialTab?: SettingsTab;
}) => {
	const { isGuest, logOut, exitGuestMode } = useAuth();
	const {
		themeFilters,
		paceMix,
		soundMix,
		ignoreGenre,
		playlistDelivery,
		setPlaylistDelivery,
	} = useOptions();
	const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);

	const themeCount = Object.keys(themeFilters).length;
	const audioCount =
		(paceMix ? 1 : 0) + (soundMix ? 1 : 0) + (ignoreGenre ? 1 : 0);

	return (
		<Modal
			title='Settings'
			onClose={onClose}
			maxWidthClass='sm:max-w-xl'
			className='gap-3'>
			{/* Concentric tab bar: 32px modal (p-3) -> 20px bar (p-1 = 4px) -> 16px tabs */}
			<div
				role='tablist'
				aria-label='Settings sections'
				className='grid grid-cols-3 gap-1 rounded-[20px] bg-surface-subtle p-1 shrink-0'>
				<button
					type='button'
					role='tab'
					aria-selected={activeTab === 'themes'}
					onClick={() => setActiveTab('themes')}
					className={`flex h-9 items-center justify-center gap-2 rounded-[16px] px-3 text-t-sm font-semibold transition-[background-color,color,transform] duration-150 ease-ease-out-expo active:scale-[0.98] ${
						activeTab === 'themes'
							? 'bg-surface text-ink shadow-sm'
							: 'text-ink-muted hover:text-ink'
					}`}>
					<span>Themes</span>
					{themeCount > 0 && (
						<span className='rounded-[8px] bg-blocked/15 px-1.5 py-0.5 text-t-sm font-semibold text-blocked tabular-nums leading-none'>
							{themeCount}
						</span>
					)}
				</button>

				<button
					type='button'
					role='tab'
					aria-selected={activeTab === 'audio'}
					onClick={() => setActiveTab('audio')}
					className={`flex h-9 items-center justify-center gap-2 rounded-[16px] px-3 text-t-sm font-semibold transition-[background-color,color,transform] duration-150 ease-ease-out-expo active:scale-[0.98] ${
						activeTab === 'audio'
							? 'bg-surface text-ink shadow-sm'
							: 'text-ink-muted hover:text-ink'
					}`}>
					<span>Pace &amp; sound</span>
					{audioCount > 0 && (
						<span className='rounded-[8px] bg-brand/15 px-1.5 py-0.5 text-t-sm font-semibold text-brand tabular-nums leading-none'>
							{audioCount}
						</span>
					)}
				</button>

				<button
					type='button'
					role='tab'
					aria-selected={activeTab === 'account'}
					onClick={() => setActiveTab('account')}
					className={`flex h-9 items-center justify-center gap-2 rounded-[16px] px-3 text-t-sm font-semibold transition-[background-color,color,transform] duration-150 ease-ease-out-expo active:scale-[0.98] ${
						activeTab === 'account'
							? 'bg-surface text-ink shadow-sm'
							: 'text-ink-muted hover:text-ink'
					}`}>
					<span>Account</span>
				</button>
			</div>

			<ScrollFade
				orientation='vertical'
				fadeColor='surface'
				className='flex-1 min-h-0 flex flex-col rounded-[20px]'
				scrollClassName='flex-1 min-h-0 max-h-[62dvh] flex flex-col gap-3'>
				{activeTab === 'themes' && <ThemesPanel />}

				{activeTab === 'audio' && <PaceAndSoundPanel />}

				{activeTab === 'account' && (
					<div className='flex flex-col gap-3'>
						<div className='flex flex-col gap-2 rounded-[20px] bg-surface-subtle p-3'>
							<h3 className='px-1 text-t-sm font-semibold uppercase tracking-wide text-ink-muted'>
								Connections
							</h3>
							<div className='divide-y divide-line/10'>
								<ConnectionRow
									provider='spotify'
									name='Spotify'
									disconnectedStatus="Optional — otherwise playlists are made on HearItFresh's account"
								/>
								<ConnectionRow
									provider='youtube'
									name='YouTube Music'
									disconnectedStatus='Required for YouTube Music playlists'
								/>
							</div>
							{isGuest && (
								<p className='px-1 text-t-sm text-ink-faint'>
									As a guest, connections last until you close this tab. Sign in
									to keep them.
								</p>
							)}
						</div>

						<div className='flex flex-col gap-2 rounded-[20px] bg-surface-subtle p-3'>
							<div className='flex flex-col gap-0.5 px-1'>
								<h3 className='text-t-sm font-semibold uppercase tracking-wide text-ink-muted'>
									Spotify library
								</h3>
								<p className='text-t-sm text-ink-muted'>
									When connected to Spotify, choose whether new mixes replace
									your last playlist or create a fresh one.
								</p>
							</div>
							<div
								role='radiogroup'
								aria-label='Spotify playlist delivery'
								className='grid grid-cols-3 gap-1 rounded-[16px] bg-surface p-1'>
								{PLAYLIST_DELIVERY_OPTIONS.map((opt) => {
									const active = playlistDelivery === opt.value;
									return (
										<button
											key={opt.value}
											type='button'
											role='radio'
											aria-checked={active}
											onClick={() => setPlaylistDelivery(opt.value)}
											className={`flex h-9 items-center justify-center rounded-[12px] px-2 text-t-sm font-semibold transition-[background-color,color,transform] duration-150 ease-ease-out-expo active:scale-[0.98] ${
												active
													? 'bg-brand text-white shadow-sm'
													: 'text-ink-muted hover:text-ink'
											}`}>
											{opt.label}
										</button>
									);
								})}
							</div>
						</div>

						<div className='flex items-center justify-between gap-4 rounded-[20px] bg-surface-subtle p-3'>
							<div className='flex flex-col gap-1 pl-1'>
								<span className='text-t-md font-semibold text-ink'>
									Account
								</span>
								<span className='text-t-sm text-ink-muted'>
									{isGuest
										? 'You are currently browsing as a guest.'
										: 'Sign out of HearItFresh on this device.'}
								</span>
							</div>

							<button
								type='button'
								onClick={() => {
									if (isGuest) exitGuestMode();
									else logOut();
									onClose();
								}}
								className='inline-flex h-9 shrink-0 items-center rounded-[8px] bg-surface px-4 text-t-sm font-semibold text-ink transition-[color,background-color,transform] duration-150 ease-ease-out-expo hover:text-brand active:scale-[0.97]'>
								{isGuest ? 'Sign in' : 'Sign out'}
							</button>
						</div>
					</div>
				)}
			</ScrollFade>
		</Modal>
	);
};

export default Settings;
