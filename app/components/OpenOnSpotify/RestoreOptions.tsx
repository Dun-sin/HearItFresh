import React from 'react';
import { usePlaylistView } from '@/app/context/PlaylistViewContext';

type RestoreOptionsTypes = {
	selectedTracksToRestore: string[];
	handleRestoreSelected: () => void;
};

const RestoreOptions = ({
	selectedTracksToRestore,
	handleRestoreSelected,
}: RestoreOptionsTypes) => {
	const { restoreAllTracks } = usePlaylistView();

	return (
		<div className='flex flex-wrap items-center gap-2'>
			<button
				type='button'
				onClick={restoreAllTracks}
				className='h-8 rounded-[8px] bg-surface px-3 text-t-sm font-medium text-brand transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-brand hover:text-white active:scale-[0.97]'>
				Restore all
			</button>
			{selectedTracksToRestore.length > 0 && (
				<button
					type='button'
					className='h-8 rounded-[8px] bg-brand px-3 text-t-sm font-medium text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.97]'
					onClick={handleRestoreSelected}>
					Restore selected ({selectedTracksToRestore.length})
				</button>
			)}
		</div>
	);
};

export default RestoreOptions;
