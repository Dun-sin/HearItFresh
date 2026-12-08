import { Icon } from '@iconify/react';
import { usePlaylistView } from '@/app/context/PlaylistViewContext';

type DeleteOptionsTypes = {
	restoreOption: boolean;
	toggleRestoreOption: () => void;
};

const DeleteOptions = ({
	restoreOption,
	toggleRestoreOption,
}: DeleteOptionsTypes) => {
	const { saveTracks, loading } = usePlaylistView();

	return (
		<div className='flex flex-wrap items-center justify-between gap-2'>
			<button
				type='button'
				onClick={toggleRestoreOption}
				className='inline-flex h-9 items-center gap-2 rounded-[12px] bg-surface-subtle px-3 text-t-sm font-medium text-ink-muted transition-colors duration-150 hover:text-ink active:scale-[0.97]'>
				<span>Restore removed songs</span>
				<Icon
					icon='mingcute:down-line'
					className={`h-4 w-4 transition-transform duration-150 ease-ease-out-expo ${
						restoreOption ? 'rotate-180' : ''
					}`}
				/>
			</button>

			<button
				type='button'
				onClick={saveTracks}
				disabled={loading.isLoading}
				className='inline-flex h-9 items-center rounded-[12px] bg-brand px-4 text-t-sm font-semibold text-white transition-[background-color,transform,opacity] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.97] disabled:opacity-60 disabled:cursor-not-allowed'>
				{loading.isLoading ? loading.message : 'Save changes'}
			</button>
		</div>
	);
};

export default DeleteOptions;
