import { Icon } from '@iconify/react';
import Image from 'next/image';
import { playlistSongDetails } from '@/app/types';
import { usePlaylistView } from '@/app/context/PlaylistViewContext';

const TrackListItem = ({ item }: { item: playlistSongDetails }) => {
	const { artist, id, name, image } = item;
	const { deleteTrack } = usePlaylistView();

	return (
		/* Concentric row: outer 12px (20 - 8), uniform padding 4px -> artwork & remove button 8px */
		<li className='flex items-center justify-between gap-3 rounded-[12px] bg-surface p-1 transition-colors duration-150 hover:bg-surface-elevated'>
			<div className='flex items-center gap-3 min-w-0 flex-1'>
				<div className='relative h-10 w-10 shrink-0 overflow-hidden rounded-[8px] bg-surface-subtle'>
					{image ? (
						<Image
							src={image}
							alt={`${name} cover`}
							fill
							sizes='40px'
							className='object-cover'
						/>
					) : (
						<div className='flex h-full w-full items-center justify-center text-ink-faint'>
							<Icon
								icon='material-symbols:music-note-rounded'
								className='h-4 w-4'
							/>
						</div>
					)}
				</div>
				<div className='min-w-0 flex-1'>
					<p className='text-t-md font-medium text-ink truncate leading-snug'>
						{name}
					</p>
					<p className='text-t-sm text-ink-muted truncate leading-snug'>
						{artist.join(', ')}
					</p>
				</div>
			</div>

			<button
				type='button'
				aria-label={`Remove ${name}`}
				onClick={() => deleteTrack(id)}
				className='inline-flex h-8 shrink-0 items-center gap-1 rounded-[8px] bg-surface-subtle px-3 text-t-sm font-medium text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-blocked/15 hover:text-blocked active:scale-[0.96]'>
				<Icon icon='mdi:delete-outline' className='h-4 w-4' />
				<span className='hidden sm:inline'>Remove</span>
			</button>
		</li>
	);
};

export default TrackListItem;
