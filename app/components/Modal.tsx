'use client';

import { Icon } from '@iconify/react';
import { ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

const Modal = ({
	title,
	onClose,
	className = '',
	maxWidthClass = 'sm:max-w-lg',
	children,
}: {
	title: string;
	onClose: () => void;
	className?: string;
	maxWidthClass?: string;
	children: ReactNode;
}) => {
	const [mounted, setMounted] = useState(false);

	useEffect(() => setMounted(true), []);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [onClose]);

	if (!mounted) return null;

	// portalled: ancestors like the sticky header create their own stacking context
	return createPortal(
		<div
			role='dialog'
			aria-modal='true'
			aria-label={title}
			onClick={onClose}
			className='animate-backdrop-enter fixed inset-0 h-[100dvh] w-screen bg-black/55 backdrop-blur-sm z-50 flex items-center justify-center p-4'>
			{/* Concentric dialog: outer 32px, padding 12px -> direct children 20px */}
			<div
				onClick={(e) => e.stopPropagation()}
				className={`animate-modal-enter relative bg-surface text-ink w-full ${maxWidthClass} rounded-[32px] p-3 shadow-popover flex flex-col max-h-[85dvh] overflow-hidden ${className}`}>
				<div className='flex items-center justify-between gap-3 px-2 pt-1 pb-2 shrink-0'>
					<h2 className='text-t-md font-semibold text-ink'>{title}</h2>
					<button
						type='button'
						aria-label='Close dialog'
						onClick={onClose}
						className='flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] bg-surface-subtle text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-elevated hover:text-ink active:scale-90'>
						<Icon icon='material-symbols:close-rounded' className='h-4 w-4' />
					</button>
				</div>
				{children}
			</div>
		</div>,
		document.body,
	);
};

export default Modal;
