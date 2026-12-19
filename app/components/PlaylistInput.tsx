'use client';

import React, { useEffect } from 'react';
import { Icon } from '@iconify/react';

import ScrollFade from './ScrollFade';
import InfoTooltip from './InfoTooltip';
import { useAuth } from '@/app/context/authContext';
import { useGeneralState } from '@/app/context/generalStateContext';
import { useInput } from '@/app/context/inputContext';
import { useLoading } from '@/app/context/loadingContext';
import { useOptions } from '@/app/context/optionsContext';
import { useSeedSongs } from '@/app/context/seedSongsContext';
import { connectUrl } from '@/app/lib/clientUtils';
import { PROVIDER_META } from './OpenOnSpotify';
import {
	SEED_ROLES,
	relatedSourceArtists,
	type SeedRole,
} from '@/app/lib/seedRoles';
import { MIN_ARTIST_SEEDS, MIN_SEEDS } from '@/app/lib/seedLimits';
import useSeedSource from '@/app/hooks/useSeedSource';
import { LibraryPlaylists, ListeningSource, SeedSourceTabs } from './SeedSources';
import WeeklySource from './WeeklySource';import { hasActiveThemeFilter } from '@/app/lib/themes/filter';

const UNSELECTED_CLASS =
	'bg-surface hover:bg-surface-elevated ring-1 ring-inset ring-line/[0.06]';

const SEED_ROLE_UI: Record<
	SeedRole,
	{
		card: string;
		dot: string;
		badge: string;
		label: string;
		description: string;
	}
> = {
	expand: {
		card: 'bg-brand/[0.12] ring-1 ring-inset ring-brand/60',
		dot: 'bg-brand',
		badge: 'bg-brand/15 text-brand',
		label: 'Similar artists',
		description:
			"Also searches artists similar to this song's artists for songs with matching lyrics and sound.",
	},
	skipMain: {
		card: 'bg-amber-500/[0.12] ring-1 ring-inset ring-amber-500/60',
		dot: 'bg-amber-500',
		badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
		label: 'Features only',
		description:
			'Same, but only starts from the featured artists, not the main one.',
	},
	skipAll: {
		card: 'bg-fuchsia-500/[0.12] ring-1 ring-inset ring-fuchsia-500/60',
		dot: 'bg-fuchsia-500',
		badge: 'bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300',
		label: 'Lyrics only',
		description: `Only its lyrics are used. Its sound and artists aren't used (at least ${MIN_ARTIST_SEEDS} seeds must include artists).`,
	},
	soundOnly: {
		card: 'bg-sky-500/[0.12] ring-1 ring-inset ring-sky-500/60',
		dot: 'bg-sky-500',
		badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
		label: 'Sound only',
		description:
			"Only its sound is used (production, beat, vocals). Its lyrics and artists aren't used.",
	},
};

const ARTIST_SEED_ROLES: readonly SeedRole[] = ['expand', 'skipAll', 'soundOnly'];

const ARTIST_SEED_ROLE_TEXT: Partial<
	Record<SeedRole, { label: string; description: string }>
> = {
	expand: {
		label: 'Lyrics + sound',
		description: 'Uses both its lyrics and its sound.',
	},
	skipAll: {
		label: 'Lyrics only',
		description: "Only its lyrics are used. Its sound isn't.",
	},
};

const PlaylistInput = () => {
	const { loading } = useLoading();
	const {
		user,
		isAuthHydrated,
		isProviderConnected,
		connectionsReady,
		finishBootTask,
	} = useAuth();
	const { errorMessages } = useGeneralState();
	const { spotifyPlaylist, playlistLink, setPlaylistLink } = useInput();
	const { selectedArtist, themeFilters } = useOptions();
	const isArtistMode = Boolean(selectedArtist);
	const seedsOptional = isArtistMode && hasActiveThemeFilter(themeFilters);
	const { spotifyConnected, source, setSeedSource } = useSeedSource();
	const youtubeConnected = isProviderConnected('youtube');

	const {
		extractedSongs,
		selectedSeedIds,
		seedRoles,
		clickSeed,
		removeSeed,
		clearSelection,
		clearSeeds,
		selectAllSeeds,
	} = useSeedSongs();

	const artistSeedCount = extractedSongs.filter(
		(s) =>
			seedRoles.has(s.id) &&
			relatedSourceArtists({ artist: s.artist, role: seedRoles.get(s.id) })
				.length > 0,
	).length;
	const needsMoreArtistSeeds =
		!isArtistMode &&
		selectedSeedIds.size >= MIN_SEEDS &&
		artistSeedCount < MIN_ARTIST_SEEDS;

	const visibleRoles: readonly SeedRole[] = isArtistMode
		? ARTIST_SEED_ROLES
		: SEED_ROLES;
	const roleText = (role: SeedRole) =>
		(isArtistMode ? ARTIST_SEED_ROLE_TEXT[role] : undefined) ?? SEED_ROLE_UI[role];

	const seedCountReady =
		selectedSeedIds.size >= MIN_SEEDS && selectedSeedIds.size <= 10;

	useEffect(() => {
		if (spotifyPlaylist && spotifyPlaylist.current) {
			spotifyPlaylist.current.disabled = loading;
		}
	}, [loading, spotifyPlaylist, source]);

	useEffect(() => {
		if (connectionsReady && (!spotifyConnected || source !== 'listening')) {
			finishBootTask('listening');
		}
	}, [connectionsReady, spotifyConnected, source, finishBootTask]);

	const optionalTag = seedsOptional && (
		<span className='rounded-[8px] bg-brand/10 px-2 py-0.5 text-t-sm font-medium text-brand'>
			Optional
		</span>
	);

	const linkSection = (
		<div className='flex flex-col gap-2 w-full'>
			<div className='flex flex-wrap items-center justify-between gap-2 px-2 pt-1'>
				<label
					htmlFor='spotifyPlaylist'
					className='flex items-center gap-2 text-t-md font-semibold text-ink'>
					<span>Playlist link</span>
					{!spotifyConnected && optionalTag}
				</label>

				<div className='flex items-center gap-2'>
					{extractedSongs.length === 0 && (
						<span className='hidden sm:inline text-t-sm text-ink-muted'>
							Paste a Spotify or YouTube Music link to pick seed songs
						</span>
					)}
					<InfoTooltip
						label='Upload a playlist to select songs for matching'
						width={240}>
						Paste any public Spotify or YouTube Music playlist link to pick
						5–10 seed tracks and discover matching songs.
					</InfoTooltip>
				</div>
			</div>

			{/* Concentric inside 32px card with 12px padding -> 20px */}
			<div className='relative flex items-center'>
				<Icon
					icon='material-symbols:link-rounded'
					className='pointer-events-none absolute left-4 h-5 w-5 text-ink-faint'
				/>
				<input
					id='spotifyPlaylist'
					type='url'
					inputMode='url'
					autoCapitalize='none'
					autoCorrect='off'
					spellCheck={false}
					name='spotifyPlaylist'
					placeholder='Paste a Spotify or YouTube Music playlist link...'
					className='h-12 w-full rounded-[20px] border-0 bg-surface-subtle pl-11 pr-4 text-t-md text-ink placeholder:text-ink-faint ring-1 ring-inset ring-line/[0.08] transition-[background-color,box-shadow] duration-150 ease-ease-out-expo focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand disabled:opacity-55 disabled:cursor-not-allowed'
					ref={spotifyPlaylist}
					value={playlistLink}
					onChange={(e) => setPlaylistLink(e.target.value)}
					aria-label='playlistLink'
				/>
			</div>

			{errorMessages.notCorrectSpotifyLink === true && (
				<p
					role='alert'
					className='flex items-center gap-2 px-2 text-t-sm font-medium text-blocked'>
					<Icon
						icon='material-symbols:error-outline-rounded'
						className='h-4 w-4 shrink-0'
					/>
					Not a valid Spotify or YouTube Music playlist link
				</p>
			)}
		</div>
	);

	const showConnectHint =
		isAuthHydrated &&
		source !== 'weekly' &&
		extractedSongs.length === 0 &&
		(!spotifyConnected || !youtubeConnected);

	const connectHint = showConnectHint && (
		<div className='flex flex-wrap items-center justify-between gap-2 rounded-[12px] bg-surface-subtle/60 px-2.5 py-1.5 text-t-sm text-ink-muted'>
			<span>
				{!spotifyConnected && !youtubeConnected
					? 'Connect an account to save playlists to your library'
					: !spotifyConnected
						? 'Connect Spotify to pick from your listening & save to your library'
						: 'Connect YouTube Music to create playlists there too'}
			</span>
			<div className='flex flex-wrap items-center gap-1'>
				{!spotifyConnected && (
					<a
						href={connectUrl('spotify', user?.user_id)}
						className='inline-flex h-6 items-center gap-1 rounded-[8px] bg-surface px-2 text-t-sm font-medium text-ink ring-1 ring-inset ring-line/[0.06] transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-elevated hover:text-brand active:scale-[0.97]'>
						<Icon
							icon={PROVIDER_META.spotify.icon}
							className='h-3 w-3 shrink-0'
						/>
						<span>Spotify</span>
					</a>
				)}
				{!youtubeConnected && (
					<a
						href={connectUrl('youtube', user?.user_id)}
						className='inline-flex h-6 items-center gap-1 rounded-[8px] bg-surface px-2 text-t-sm font-medium text-ink ring-1 ring-inset ring-line/[0.06] transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-elevated hover:text-brand active:scale-[0.97]'>
						<Icon
							icon={PROVIDER_META.youtube.icon}
							className='h-3 w-3 shrink-0'
						/>
						<span>YouTube Music</span>
					</a>
				)}
			</div>
		</div>
	);

	return (
		<div className='flex flex-col w-full gap-3'>
			{spotifyConnected ? (
				<div className='flex flex-col w-full gap-3'>
					<div className='flex flex-wrap items-center justify-between gap-2 px-2 pt-1'>
						<h2 className='flex items-center gap-2 text-t-md font-semibold text-ink'>
							<span>
								{source === 'weekly' ? 'Weekly mixes' : 'Choose your seed songs'}
							</span>
							{source !== 'weekly' && optionalTag}
						</h2>
					</div>					<SeedSourceTabs source={source} onChange={setSeedSource} />
					{source === 'listening' && <ListeningSource />}
					{source === 'weekly' && <WeeklySource />}
					{source === 'library' && <LibraryPlaylists />}
					{source === 'link' && linkSection}
				</div>
			) : (
				linkSection
			)}

			{connectHint}

			{source !== 'weekly' && extractedSongs.length > 0 && (
				/* Concentric tray: outer 20px (32 - 12), padding 8px -> inner cards 12px */
				<div className='animate-panel-enter flex flex-col gap-3 rounded-[20px] bg-surface-subtle p-2'>
					<div className='flex flex-wrap items-start justify-between gap-2 px-2 pt-2'>
						<div className='flex flex-col gap-1'>
							<h3 className='text-t-md font-semibold text-ink'>
								Select seed songs{' '}
								<span className='font-normal text-ink-muted'>
									(5–10{seedsOptional ? ', optional' : ''})
								</span>
							</h3>
							<p className='text-t-sm text-ink-muted'>
								We use these to find lyrically and sonically similar tracks.
							</p>
						</div>

						<div className='flex items-center gap-2'>
							<span
								className={`inline-flex items-center rounded-[12px] px-3 py-1 text-t-sm font-semibold tabular-nums transition-colors duration-150 ${
									seedCountReady
										? 'bg-brand/15 text-brand'
										: 'bg-surface text-ink-muted'
								}`}>
								{selectedSeedIds.size} / 10 selected
							</span>
							<button
								type='button'
								disabled={loading}
								onClick={() => {
									clearSeeds();
									setPlaylistLink('');
								}}
								aria-label='Close seed songs'
								title='Close seed songs'
								className='flex h-8 w-8 items-center justify-center rounded-[12px] bg-surface text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-elevated hover:text-ink active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60'>
								<Icon
									icon='material-symbols:close-rounded'
									className='h-4 w-4'
								/>
							</button>
						</div>
					</div>

					{needsMoreArtistSeeds && (
						<div
							role='alert'
							className='flex items-start gap-2 rounded-[12px] bg-blocked/10 p-3 text-t-sm text-blocked'>
							<Icon
								icon='material-symbols:warning-outline-rounded'
								className='h-4 w-4 shrink-0 mt-0.5'
							/>
							<span>
								At least {MIN_ARTIST_SEEDS} selected songs must include artists
								to find related music ({artistSeedCount}/{MIN_ARTIST_SEEDS}).
								Tap a &ldquo;Lyrics only&rdquo; or &ldquo;Sound only&rdquo; song
								to switch it back or add another seed.
							</span>
						</div>
					)}

					<div className='flex flex-wrap items-center justify-between gap-2 px-2'>
						<div className='flex flex-wrap items-center gap-3 text-t-sm text-ink-muted'>
							<span className='text-ink-faint'>Tap again to cycle:</span>
							{visibleRoles.map((role) => (
								<span key={role} className='inline-flex items-center gap-1'>
									<span
										className={`h-2 w-2 rounded-full ${SEED_ROLE_UI[role].dot}`}
									/>
									<span>{roleText(role).label}</span>
								</span>
							))}
							<InfoTooltip label='What the seed colours mean' width={264}>
								<div className='flex flex-col gap-2'>
									{visibleRoles.map((role) => (
										<span key={role}>
											<span className='font-semibold'>
												{roleText(role).label}:
											</span>{' '}
											<span className='text-ink-muted'>
												{roleText(role).description}
											</span>
										</span>
									))}
								</div>
							</InfoTooltip>
						</div>

						<div className='flex items-center gap-2'>
							<button
								onClick={selectAllSeeds}
								type='button'
								className='h-8 rounded-[12px] bg-surface px-3 text-t-sm font-medium text-ink transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:text-brand active:scale-[0.97]'>
								Select 10
							</button>
							<button
								onClick={clearSelection}
								disabled={selectedSeedIds.size === 0}
								type='button'
								className='h-8 rounded-[12px] px-3 text-t-sm font-medium text-ink-muted transition-[background-color,color,transform,opacity] duration-150 ease-ease-out-expo hover:bg-surface hover:text-ink active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed'>
								Clear
							</button>
						</div>
					</div>

					<ScrollFade
						orientation='vertical'
						fadeColor='surface-subtle'
						showScrollHint
						scrollHintLabel='More songs'
						hideScrollbar
						className='rounded-[12px]'
						scrollClassName='max-h-[340px]'
						contentClassName='grid grid-cols-1 sm:grid-cols-2 gap-2 pb-1'>
						{extractedSongs.map((song) => {
							const selected = seedRoles.has(song.id);
							const storedRole = seedRoles.get(song.id);
							const role =
								isArtistMode && storedRole === 'skipMain' ? 'expand' : storedRole;
							const roleUi = SEED_ROLE_UI[role ?? 'expand'];
							const roleDescription = role ? roleText(role).description : undefined;

							return (
								/* Concentric seed card: outer 12px, uniform padding 4px -> artwork & X button 8px */
								<div
									key={song.id}
									role='button'
									tabIndex={0}
									onClick={() => clickSeed(song.id, isArtistMode)}
									onKeyDown={(e) => {
										if (e.key === 'Enter' || e.key === ' ') {
											e.preventDefault();
											clickSeed(song.id, isArtistMode);
										}
									}}
									title={roleDescription}
									className={`group relative cursor-pointer rounded-[12px] p-1 flex items-center gap-3 text-left transition-[background-color,box-shadow,transform] duration-150 ease-ease-out-expo active:scale-[0.985] select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${
										selected ? roleUi.card : UNSELECTED_CLASS
									}`}>
									{song.image ? (
										<img
											src={song.image}
											alt={song.name}
											loading='lazy'
											className='h-12 w-12 shrink-0 rounded-[8px] object-cover bg-surface-subtle'
										/>
									) : (
										<div className='h-12 w-12 shrink-0 rounded-[8px] bg-surface-subtle flex items-center justify-center text-ink-faint'>
											<Icon
												icon='material-symbols:music-note-rounded'
												className='h-5 w-5'
											/>
										</div>
									)}

									<div className='min-w-0 flex-1 pr-2 py-1 flex flex-col gap-1'>
										<span className='text-t-md font-medium text-ink truncate leading-tight'>
											{song.name}
										</span>
										<span className='text-t-sm text-ink-muted truncate leading-tight'>
											{song.artist.join(', ')}
										</span>
										{role && role !== 'expand' && (
											<span
												className={`inline-flex w-fit items-center gap-1 rounded-[4px] px-2 py-0.5 text-t-sm font-medium leading-tight ${roleUi.badge}`}>
												<span
													className={`h-1.5 w-1.5 rounded-full ${roleUi.dot}`}
												/>
												{roleText(role).label}
											</span>
										)}
									</div>

									{/* Hover-only X button (not stuck visible on click focus) */}
									{selected && (
										<button
											type='button'
											onClick={(e) => {
												e.stopPropagation();
												removeSeed(song.id);
											}}
											aria-label={`Remove ${song.name} from seeds`}
											className='absolute top-1 right-1 flex h-6 w-6 items-center justify-center rounded-[8px] bg-surface text-ink-muted shadow-sm opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto [@media(hover:none)_and_(pointer:coarse)]:opacity-100 [@media(hover:none)_and_(pointer:coarse)]:pointer-events-auto transition-[opacity,background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-blocked hover:text-white active:scale-90'>
											<Icon
												icon='material-symbols:close-rounded'
												className='h-4 w-4'
											/>
										</button>
									)}
								</div>
							);
						})}
					</ScrollFade>
				</div>
			)}
		</div>
	);
};

export default PlaylistInput;
