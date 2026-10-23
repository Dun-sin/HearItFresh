'use client';

import { useEffect, useState } from 'react';
import axios from 'axios';

import { useAuth } from '@/app/context/authContext';
import { useInput, type SeedSource } from '@/app/context/inputContext';
import { useLoading } from '@/app/context/loadingContext';
import { addPlaylistFullLinkFromID } from '@/app/lib/helpers';
import { isUserFacingError } from '@/app/lib/userFacingErrors';
import type { LibraryPlaylist } from '@/app/lib/providers/spotify';

const SOURCE_LABELS: Record<SeedSource, string> = {
	listening: 'From my listening',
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
		<div role='tablist' className='flex flex-wrap gap-2'>
			{(Object.keys(SOURCE_LABELS) as SeedSource[]).map((key) => (
				<button
					key={key}
					type='button'
					role='tab'
					aria-selected={source === key}
					disabled={loading}
					onClick={() => onChange(key)}
					className={`rounded-full px-3 py-1 text-fsm font-semibold border-2 transition-colors disabled:opacity-50 ${
						source === key
							? 'border-brand bg-brand text-lightest'
							: 'border-gray/40 hover:border-brand'
					}`}>
					{SOURCE_LABELS[key]}
				</button>
			))}
		</div>
	);
};

export const ListeningSource = () => {
	const { setPlaylistLink, requestSeeds } = useInput();
	const { loading } = useLoading();

	return (
		<div className='flex flex-col items-start gap-2'>
			<p className='text-fsm text-gray'>
				We&apos;ll suggest about 30 songs from what you&apos;ve been playing on
				Spotify, then you pick your seeds.
			</p>
			<button
				type='button'
				disabled={loading}
				onClick={() => {
					setPlaylistLink('');
					requestSeeds({ kind: 'listening' });
				}}
				className='rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-lightest transition-opacity hover:opacity-90 disabled:opacity-50'>
				Suggest songs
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
	const { loading } = useLoading();
	const [state, setState] = useState<LibraryState>({ status: 'loading' });

	const userId = user?.user_id;
	const guestCredentials = guestCredentialsFor('spotify');

	useEffect(() => {
		let cancelled = false;
		setState({ status: 'loading' });

		axios
			.post('/api/spotify/playlists', { userId, guestCredentials })
			.then(({ data }) => {
				if (!cancelled) setState({ status: 'ready', playlists: data.playlists ?? [] });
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
		return <p className='text-fsm text-gray'>Loading your playlists…</p>;
	}
	if (state.status === 'error') {
		return <p className='text-fsm text-red-500'>{state.message}</p>;
	}
	if (state.playlists.length === 0) {
		return (
			<p className='text-fsm text-gray'>
				You don&apos;t have any playlists on Spotify yet.
			</p>
		);
	}

	return (
		<div className='grid grid-cols-2 sm:grid-cols-3 gap-2 overflow-y-auto max-h-64 p-1 custom-scrollbar'>
			{state.playlists.map((playlist) => {
				const link = addPlaylistFullLinkFromID(playlist.id);
				const selected = playlistLink === link;
				return (
					<button
						key={playlist.id}
						type='button'
						disabled={loading}
						onClick={() => {
							setPlaylistLink(link);
							requestSeeds({ kind: 'playlist', link });
						}}
						className={`flex items-center gap-2 rounded border-2 p-2 text-left transition-colors disabled:opacity-50 ${
							selected ? 'border-brand' : 'border-gray/30 hover:border-brand'
						}`}>
						{playlist.imageUrl ? (
							<img
								src={playlist.imageUrl}
								alt=''
								className='w-10 h-10 shrink-0 rounded object-cover'
							/>
						) : (
							<span className='w-10 h-10 shrink-0 rounded bg-gray/30' />
						)}
						<span className='min-w-0'>
							<span className='block text-fxs font-bold line-clamp-2'>
								{playlist.name}
							</span>
							{playlist.totalTracks !== null && (
								<span className='block text-fxs text-gray'>
									{playlist.totalTracks} songs
								</span>
							)}
						</span>
					</button>
				);
			})}
		</div>
	);
};
