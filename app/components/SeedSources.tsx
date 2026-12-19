'use client';

import { useEffect, useState } from 'react';
import axios from 'axios';
import { Icon } from '@iconify/react';

import ScrollFade from './ScrollFade';
import { useAuth } from '@/app/context/authContext';
import { useInput, type SeedSource } from '@/app/context/inputContext';
import { useLoading } from '@/app/context/loadingContext';
import { useSeedSongs } from '@/app/context/seedSongsContext';
import { addPlaylistFullLinkFromID } from '@/app/lib/helpers';
import { isUserFacingError } from '@/app/lib/userFacingErrors';
import type { LibraryPlaylist } from '@/app/lib/providers/spotify';

const SOURCE_LABELS: Record<SeedSource, string> = {
	listening: 'From my listening',
	weekly: 'Weekly',
	library: 'My playlists',
	link: 'Paste a link',
};

export const SeedSourceTabs = ({
	source,
	onChange,
}: {
	source: SeedSource;
	onChange: (source: SeedSource) => void;
}) => {
	const { loading } = useLoading();

	return (
		/* Concentric tab bar: 32px card (p-3) -> 20px bar (p-1) -> 16px tabs */
		<div
			role='tablist'
			aria-label='Seed song sources'
			className='grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-[20px] bg-surface-subtle p-1'>
			{(Object.keys(SOURCE_LABELS) as SeedSource[]).map((key) => (
				<button
					key={key}
					type='button'
					role='tab'
					aria-selected={source === key}
					disabled={loading}
					onClick={() => onChange(key)}
					className={`flex h-9 items-center justify-center rounded-[16px] px-2 sm:px-3 text-t-sm font-semibold transition-[background-color,color,transform] duration-150 ease-ease-out-expo active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed truncate ${
						source === key
							? 'bg-surface text-ink shadow-sm'
							: 'text-ink-muted hover:text-ink'
					}`}>
					{SOURCE_LABELS[key]}
				</button>
			))}
		</div>
	);
};

export const ListeningSource = () => {
	const { playlistLink, setPlaylistLink, requestSeeds, seedRequest } =
		useInput();
	const { extractedSongs } = useSeedSongs();
	const { loading } = useLoading();
	const { finishBootTask } = useAuth();

	useEffect(() => {
		if (extractedSongs.length > 0 || loading) {
			finishBootTask('listening');
			return;
		}
		if (seedRequest) return;
		setPlaylistLink('');
		requestSeeds({ kind: 'listening' });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const hasListeningSuggestions =
		extractedSongs.length > 0 && !playlistLink.trim();

	return (
		<div className='flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[20px] p-3 ring-1 ring-inset ring-line/[0.08]'>
			<p className='px-1 text-t-sm text-ink-muted'>
				{hasListeningSuggestions
					? 'Want a different mix? Grab another bunch from your Spotify top tracks.'
					: "We'll suggest about 30 songs from your Spotify top tracks, then you pick your seeds."}
			</p>
			<button
				type='button'
				disabled={loading}
				onClick={() => {
					setPlaylistLink('');
					requestSeeds({ kind: 'listening' });
				}}
				className='h-9 shrink-0 rounded-[12px] bg-brand/10 px-4 text-t-sm font-semibold text-brand transition-[background-color,transform,opacity] duration-150 ease-ease-out-expo hover:bg-brand/[0.16] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed'>
				{hasListeningSuggestions ? 'Get another bunch' : 'Suggest songs'}
			</button>
		</div>
	);
};

type LibraryState =
	| { status: 'loading' }
	| { status: 'error'; message: string }
	| { status: 'ready'; playlists: LibraryPlaylist[] };

export const LibraryPlaylists = () => {
	const { user, guestCredentialsFor } = useAuth();
	const { playlistLink, setPlaylistLink, requestSeeds } = useInput();
	const { extractedSongs } = useSeedSongs();
	const { loading } = useLoading();
	const [state, setState] = useState<LibraryState>({ status: 'loading' });
	const [expanded, setExpanded] = useState(false);

	const userId = user?.user_id;
	const guestCredentials = guestCredentialsFor('spotify');

	useEffect(() => {
		let cancelled = false;
		setState({ status: 'loading' });

		axios
			.post('/api/spotify/playlists', { userId, guestCredentials })
			.then(({ data }) => {
				if (!cancelled)
					setState({ status: 'ready', playlists: data.playlists ?? [] });
			})
			.catch((err) => {
				if (cancelled) return;
				const message = err?.response?.data?.error;
				setState({
					status: 'error',
					message: isUserFacingError(message)
						? message
						: "Couldn't load your Spotify playlists. Please try again.",
				});
			});

		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [userId, guestCredentials?.refreshToken]);

	if (state.status === 'loading') {
		return (
			<div className='rounded-[20px] bg-surface-subtle px-4 py-3 text-t-sm text-ink-muted'>
				Loading your playlists…
			</div>
		);
	}
	if (state.status === 'error') {
		return (
			<div
				role='alert'
				className='flex items-center gap-2 rounded-[20px] bg-blocked/10 px-4 py-3 text-t-sm font-medium text-blocked'>
				<Icon
					icon='material-symbols:error-outline-rounded'
					className='h-4 w-4 shrink-0'
				/>
				<span>{state.message}</span>
			</div>
		);
	}
	if (state.playlists.length === 0) {
		return (
			<div className='rounded-[20px] bg-surface-subtle px-4 py-3 text-t-sm text-ink-muted'>
				You don&apos;t have any playlists on Spotify yet.
			</div>
		);
	}

	const formatTrackCount = (count: number) =>
		`${count} ${count === 1 ? 'song' : 'songs'}`;

	const selectedPlaylist =
		state.playlists.find(
			(playlist) => addPlaylistFullLinkFromID(playlist.id) === playlistLink,
		) ?? null;

	if (selectedPlaylist && !expanded) {
		return (
			/* Concentric collapsed selection: outer 20px (32 - 12), padding 8px -> artwork 12px */
			<button
				type='button'
				aria-expanded={false}
				disabled={loading}
				onClick={() => setExpanded(true)}
				className='flex w-full items-center justify-between gap-3 rounded-[20px] bg-brand/[0.1] p-2 pr-3 text-left ring-1 ring-inset ring-brand/45 transition-[background-color,box-shadow,transform] duration-150 ease-ease-out-expo hover:bg-brand/[0.14] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60'>
				<span className='flex min-w-0 items-center gap-3'>
					{selectedPlaylist.imageUrl ? (
						<img
							src={selectedPlaylist.imageUrl}
							alt=''
							className='h-12 w-12 shrink-0 rounded-[12px] object-cover bg-surface-subtle'
						/>
					) : (
						<span className='flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] bg-surface text-ink-faint'>
							<Icon
								icon='material-symbols:queue-music-rounded'
								className='h-5 w-5'
							/>
						</span>
					)}
					<span className='min-w-0 flex flex-col gap-0.5'>
						<span className='block text-t-md font-semibold text-ink truncate leading-tight'>
							{selectedPlaylist.name}
						</span>
						{selectedPlaylist.totalTracks !== null && (
							<span className='block text-t-sm text-ink-muted leading-tight'>
								{formatTrackCount(selectedPlaylist.totalTracks)}
							</span>
						)}
					</span>
				</span>

				<span className='flex shrink-0 items-center gap-1 rounded-[12px] bg-surface/80 px-2.5 py-1 text-t-sm font-medium text-brand'>
					<span>Change</span>
					<Icon
						icon='material-symbols:keyboard-arrow-down-rounded'
						className='h-4 w-4'
					/>
				</span>
			</button>
		);
	}

	return (
		/* Concentric tray: outer 20px (32 - 12), padding 8px -> inner cards 12px */
		<div className='animate-panel-enter flex flex-col gap-2 rounded-[20px] bg-surface-subtle p-2'>
			{selectedPlaylist && (
				<div className='flex items-center justify-between gap-2 px-2 pt-1'>
					<span className='text-t-sm font-medium text-ink-muted'>
						Choose a different playlist
					</span>
					<button
						type='button'
						onClick={() => setExpanded(false)}
						className='inline-flex items-center gap-1 rounded-[8px] px-2 py-0.5 text-t-sm font-medium text-ink-muted transition-colors duration-150 hover:bg-surface hover:text-ink'>
						<span>Collapse</span>
						<Icon
							icon='material-symbols:keyboard-arrow-up-rounded'
							className='h-4 w-4'
						/>
					</button>
				</div>
			)}

			<ScrollFade
				orientation='vertical'
				fadeColor='surface-subtle'
				showScrollHint
				scrollHintLabel='More playlists'
				hideScrollbar
				className='rounded-[12px]'
				scrollClassName='max-h-64'
				contentClassName='grid grid-cols-1 sm:grid-cols-2 gap-2 pb-1'>
				{state.playlists.map((playlist) => {
					const link = addPlaylistFullLinkFromID(playlist.id);
					const selected = playlistLink === link;
					return (
						<button
							key={playlist.id}
							type='button'
							disabled={loading}
							onClick={() => {
								setExpanded(false);
								if (selected && extractedSongs.length > 0) return;
								setPlaylistLink(link);
								requestSeeds({ kind: 'playlist', link });
							}}
							className={`flex items-center gap-3 rounded-[12px] p-1 text-left transition-[background-color,box-shadow,transform] duration-150 ease-ease-out-expo active:scale-[0.985] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${
								selected
									? 'bg-brand/[0.12] ring-1 ring-inset ring-brand/60'
									: 'bg-surface hover:bg-surface-elevated ring-1 ring-inset ring-line/[0.06]'
							}`}>
							{playlist.imageUrl ? (
								<img
									src={playlist.imageUrl}
									alt=''
									loading='lazy'
									className='h-12 w-12 shrink-0 rounded-[8px] object-cover bg-surface-subtle'
								/>
							) : (
								<span className='flex h-12 w-12 shrink-0 items-center justify-center rounded-[8px] bg-surface-subtle text-ink-faint'>
									<Icon
										icon='material-symbols:queue-music-rounded'
										className='h-5 w-5'
									/>
								</span>
							)}
							<span className='min-w-0 flex-1 pr-2 py-1 flex flex-col gap-0.5'>
								<span className='block text-t-md font-medium text-ink truncate leading-tight'>
									{playlist.name}
								</span>
								{playlist.totalTracks !== null && (
									<span className='block text-t-sm text-ink-muted leading-tight'>
										{formatTrackCount(playlist.totalTracks)}
									</span>
								)}
							</span>
						</button>
					);
				})}
			</ScrollFade>
		</div>
	);
};
