'use client';

import React, { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@iconify/react';

const VIEWPORT_PADDING = 12;
const GAP = 8;

const InfoTooltip = ({
	label,
	width = 256,
	children,
}: {
	label: string;
	width?: number;
	children: ReactNode;
}) => {
	const triggerRef = useRef<HTMLButtonElement | null>(null);
	const [open, setOpen] = useState(false);
	const [mounted, setMounted] = useState(false);
	const [coords, setCoords] = useState<{
		top: number;
		left: number;
		placement: 'top' | 'bottom';
	} | null>(null);

	useEffect(() => setMounted(true), []);

	const updatePosition = useCallback(() => {
		const el = triggerRef.current;
		if (!el) return;

		const rect = el.getBoundingClientRect();
		const maxLeft = Math.max(
			VIEWPORT_PADDING,
			window.innerWidth - width - VIEWPORT_PADDING,
		);
		const idealLeft = rect.left + rect.width / 2 - width / 2;
		const left = Math.min(Math.max(VIEWPORT_PADDING, idealLeft), maxLeft);

		// Prefer opening below when near the top (e.g. under the sticky header)
		const preferBottom = rect.top < 180;
		const placement: 'top' | 'bottom' = preferBottom ? 'bottom' : 'top';
		const top = placement === 'bottom' ? rect.bottom + GAP : rect.top - GAP;

		setCoords({ top, left, placement });
	}, [width]);

	useEffect(() => {
		if (!open) return;
		updatePosition();

		window.addEventListener('scroll', updatePosition, true);
		window.addEventListener('resize', updatePosition);
		return () => {
			window.removeEventListener('scroll', updatePosition, true);
			window.removeEventListener('resize', updatePosition);
		};
	}, [open, updatePosition]);

	return (
		<>
			<button
				ref={triggerRef}
				type='button'
				aria-label={label}
				onMouseEnter={() => {
					updatePosition();
					setOpen(true);
				}}
				onMouseLeave={() => setOpen(false)}
				onFocus={() => {
					updatePosition();
					setOpen(true);
				}}
				onBlur={() => setOpen(false)}
				onClick={() => {
					updatePosition();
					setOpen((prev) => !prev);
				}}
				className='inline-flex items-center justify-center rounded-full text-ink-faint transition-colors duration-150 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 cursor-help shrink-0'>
				<Icon
					icon='material-symbols:info-outline-rounded'
					className='h-4 w-4'
				/>
			</button>

			{mounted &&
				open &&
				coords &&
				createPortal(
					<div
						role='tooltip'
						style={{
							position: 'fixed',
							top: coords.top,
							left: coords.left,
							width,
							transform:
								coords.placement === 'top' ? 'translateY(-100%)' : undefined,
						}}
						className='pointer-events-none z-[60]'>
						<div className='rounded-[12px] bg-surface-elevated p-3 text-t-sm text-ink shadow-popover ring-1 ring-line/[0.1] animate-panel-enter'>
							{children}
						</div>
					</div>,
					document.body,
				)}
		</>
	);
};

export default InfoTooltip;
