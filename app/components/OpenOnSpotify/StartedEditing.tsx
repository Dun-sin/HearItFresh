import DeleteOptions from './DeleteOptions';
import RestoreOptions from './RestoreOptions';
import ScrollFade from '../ScrollFade';
import { usePlaylistView } from '@/app/context/PlaylistViewContext';
import useRestoreSongs from '@/app/hooks/useRestoreSongs';

const StartedEditing = () => {
	const { tracksDeleted, startedEditing } = usePlaylistView();
	const {
		restoreOption,
		toggleRestoreOption,
		selectedTracksToRestore,
		handleRestoreSelected,
		handleCheckboxChange,
	} = useRestoreSongs();

	if (!startedEditing) return null;

	return (
		<div className='flex flex-col gap-3'>
			<DeleteOptions
				restoreOption={restoreOption}
				toggleRestoreOption={toggleRestoreOption}
			/>

			{restoreOption && (
				/* Concentric tray: outer 20px (32 - 12), padding 8px -> inner items 12px */
				<section className='animate-panel-enter flex flex-col gap-2 rounded-[20px] bg-surface-subtle p-2'>
					{tracksDeleted.length > 0 && (
						<RestoreOptions
							selectedTracksToRestore={selectedTracksToRestore}
							handleRestoreSelected={handleRestoreSelected}
						/>
					)}
					<ScrollFade
						orientation='vertical'
						fadeColor='surface-subtle'
						className='rounded-[12px]'
						scrollClassName='grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48'>
						{tracksDeleted.map(({ name, id, artist }) => (
							<label
								key={id}
								htmlFor={`restore-${id}`}
								className='flex items-center gap-2 rounded-[12px] bg-surface p-2 cursor-pointer transition-colors duration-150 hover:bg-surface-elevated'>
								<input
									type='checkbox'
									name={name}
									id={`restore-${id}`}
									className='h-4 w-4 rounded border-line/[0.25] text-brand focus:ring-brand/40'
									onChange={() => handleCheckboxChange(id)}
								/>
								<div className='flex flex-col min-w-0 flex-1'>
									<p className='text-t-sm font-medium text-ink truncate'>
										{name}
									</p>
									<p className='text-t-sm text-ink-muted truncate'>
										{artist.join(', ')}
									</p>
								</div>
							</label>
						))}
					</ScrollFade>
				</section>
			)}
		</div>
	);
};

export default StartedEditing;
