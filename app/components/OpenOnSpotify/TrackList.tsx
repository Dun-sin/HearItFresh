import Loading from '../Loading';
import ScrollFade from '../ScrollFade';
import TrackListItem from './TrackListItem';
import { usePlaylistView } from '@/app/context/PlaylistViewContext';

const TrackList = () => {
	const { showingTracks, isFetchingTracks } = usePlaylistView();

	if (isFetchingTracks) {
		return (
			<div className='rounded-[20px] bg-surface-subtle p-10 flex items-center justify-center'>
				<Loading loadingMessage='Loading playlist tracks…' />
			</div>
		);
	}

	if (showingTracks.length === 0) {
		return (
			<div className='rounded-[20px] bg-surface-subtle p-8 text-center text-t-md text-ink-muted'>
				No tracks remaining in this list.
			</div>
		);
	}

	/* Concentric tray: outer 20px (32 - 12), padding 8px -> inner rows 12px */
	return (
		<div className='rounded-[20px] bg-surface-subtle p-2'>
			<ScrollFade
				as='ul'
				orientation='vertical'
				fadeColor='surface-subtle'
				hideScrollbar
				className='rounded-[12px]'
				scrollClassName='max-h-[55vh]'
				contentClassName='flex flex-col gap-1'>
				{showingTracks.map((item) => (
					<TrackListItem item={item} key={item.id} />
				))}
			</ScrollFade>
		</div>
	);
};

export default TrackList;
