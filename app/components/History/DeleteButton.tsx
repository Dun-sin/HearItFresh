'use client';

import { Icon } from '@iconify/react';
import { removeUserHistory } from '@/app/lib/db';
import { toast } from 'react-toastify';
import { useHistory } from '@/app/context/HistoryContext';
import { useTransition } from 'react';

type DeleteButtonType = {
	id: string;
	text: string;
};

const DeleteButton = ({ id, text }: DeleteButtonType) => {
	const { removeHistoryItem } = useHistory();
	const [isPending, startTransition] = useTransition();

	const handleClick = () => {
		startTransition(async () => {
			const response = await removeUserHistory(id, text);
			if (response === 'success') {
				toast.success('Removed from history');
				removeHistoryItem(text);
			} else if (response === 'error') {
				toast.error(`Couldn't delete history item`);
			}
		});
	};

	return (
		<button
			type='button'
			aria-label='Delete history entry'
			title='Delete history entry'
			className='flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] bg-surface text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-blocked/15 hover:text-blocked active:scale-95 disabled:opacity-50'
			onClick={handleClick}
			disabled={isPending}>
			<Icon
				icon={isPending ? 'mdi:loading' : 'mdi:delete-outline'}
				className={`h-4 w-4 ${isPending ? 'animate-spin' : ''}`}
			/>
		</button>
	);
};

export default DeleteButton;
