'use client';

import { useState } from 'react';
import Modal from './Modal';
import type { LastOwnedSpotifyPlaylist } from '@/app/lib/providers/spotify';

export type ReplacePlaylistDecision =
	| { action: 'replace'; remember: boolean }
	| { action: 'new'; remember: boolean }
	| { action: 'cancel' };

const ReplacePlaylistPrompt = ({
	lastPlaylist,
	onDecide,
}: {
	lastPlaylist: LastOwnedSpotifyPlaylist;
	onDecide: (decision: ReplacePlaylistDecision) => void;
}) => {
	const [remember, setRemember] = useState(false);

	const trackCountLabel =
		lastPlaylist.totalTracks !== null
			? ` (${lastPlaylist.totalTracks} ${lastPlaylist.totalTracks === 1 ? 'song' : 'songs'})`
			: '';

	return (
		<Modal
			title='Replace your last playlist?'
			onClose={() => onDecide({ action: 'cancel' })}
			className='gap-4'>
			<p className='px-2 text-t-md text-ink-muted'>
				You already have{' '}
				<span className='font-semibold text-ink'>{lastPlaylist.name}</span>
				{trackCountLabel} in your Spotify library. Replace its tracks to keep
				your library tidy, or create a fresh playlist?
			</p>

			<label className='flex cursor-pointer items-center gap-2.5 rounded-[16px] bg-surface-subtle px-3 py-2.5 text-t-sm text-ink-muted select-none'>
				<input
					type='checkbox'
					checked={remember}
					onChange={(e) => setRemember(e.target.checked)}
					className='h-4 w-4 rounded border-line/30 text-brand focus:ring-brand/60'
				/>
				<span>
					Remember my choice{' '}
					<span className='text-ink-faint'>
						(you can change this anytime in Settings)
					</span>
				</span>
			</label>

			<div className='flex flex-wrap items-center justify-end gap-2'>
				<button
					type='button'
					onClick={() => onDecide({ action: 'new', remember })}
					className='inline-flex h-10 items-center rounded-[12px] bg-surface-subtle px-4 text-t-sm font-semibold text-ink transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-elevated active:scale-[0.97]'>
					Create fresh playlist
				</button>
				<button
					type='button'
					onClick={() => onDecide({ action: 'replace', remember })}
					className='inline-flex h-10 items-center rounded-[12px] bg-brand px-4 text-t-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.97]'>
					Replace last playlist
				</button>
			</div>
		</Modal>
	);
};

export default ReplacePlaylistPrompt;
