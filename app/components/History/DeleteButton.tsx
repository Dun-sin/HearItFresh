'use client';

import { useState } from 'react';
import axios from 'axios';
import { Icon } from '@iconify/react';
import { toast } from 'react-toastify';
import { useHistory } from '@/app/context/HistoryContext';
import Modal from '../Modal';

type DeleteButtonType = {
	id: string;
	text: string;
	playlistName?: string;
};

const DeleteButton = ({ id, text, playlistName }: DeleteButtonType) => {
	const { removeHistoryItem } = useHistory();
	const [confirmOpen, setConfirmOpen] = useState(false);
	const [isDeleting, setIsDeleting] = useState(false);

	const handleConfirmDelete = async () => {
		if (isDeleting) return;
		setIsDeleting(true);
		try {
			const response = await axios.delete(`/api/users/${id}/history`, {
				data: { text },
			});
			if (response.status === 200) {
				removeHistoryItem(text);
				setConfirmOpen(false);
				toast.success('Removed from history');
			} else {
				toast.error(`Couldn't delete history item`);
			}
		} catch (error) {
			console.error('[DeleteButton] Failed to delete history item:', error);
			toast.error(`Couldn't delete history item`);
		} finally {
			setIsDeleting(false);
		}
	};

	const displayName = playlistName || text;

	return (
		<>
			<button
				type='button'
				aria-label={`Delete ${displayName} from history`}
				title='Delete history entry'
				className='flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] bg-surface text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-blocked/15 hover:text-blocked active:scale-95 disabled:opacity-50'
				onClick={() => setConfirmOpen(true)}
				disabled={isDeleting}>
				<Icon
					icon={isDeleting ? 'mdi:loading' : 'mdi:delete-outline'}
					className={`h-4 w-4 ${isDeleting ? 'animate-spin' : ''}`}
				/>
			</button>

			{confirmOpen && (
				<Modal
					title='Remove from history'
					onClose={() => {
						if (!isDeleting) setConfirmOpen(false);
					}}
					maxWidthClass='sm:max-w-sm'
					className='gap-4'>
					<p className='px-2 text-t-md text-ink-muted'>
						Remove{' '}
						<span className='font-semibold text-ink'>
							&ldquo;{displayName}&rdquo;
						</span>{' '}
						from your generation history? Your saved playlists on Spotify or
						YouTube Music won&apos;t be affected.
					</p>

					<div className='flex items-center justify-end gap-2'>
						<button
							type='button'
							disabled={isDeleting}
							onClick={() => setConfirmOpen(false)}
							className='inline-flex h-10 items-center rounded-[12px] bg-surface-subtle px-4 text-t-sm font-medium text-ink-muted transition-colors duration-150 hover:text-ink active:scale-[0.97] disabled:opacity-50'>
							Cancel
						</button>
						<button
							type='button'
							disabled={isDeleting}
							onClick={handleConfirmDelete}
							className='inline-flex h-10 items-center gap-2 rounded-[12px] bg-blocked px-4 text-t-sm font-semibold text-white transition-[background-color,transform,opacity] duration-150 ease-ease-out-expo hover:bg-blocked/90 active:scale-[0.97] disabled:opacity-60'>
							{isDeleting && (
								<Icon icon='mdi:loading' className='h-4 w-4 animate-spin' />
							)}
							<span>{isDeleting ? 'Removing…' : 'Remove'}</span>
						</button>
					</div>
				</Modal>
			)}
		</>
	);
};

export default DeleteButton;
