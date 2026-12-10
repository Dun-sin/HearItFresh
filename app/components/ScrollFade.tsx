'use client';

import React, { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@iconify/react';

type FadeSurface = 'surface' | 'surface-subtle' | 'surface-elevated' | 'canvas';

const VERTICAL_TOP_CLASSES: Record<FadeSurface, string> = {
	surface: 'bg-gradient-to-b from-surface via-surface/75 to-transparent',
	'surface-subtle':
		'bg-gradient-to-b from-surface-subtle via-surface-subtle/75 to-transparent',
	'surface-elevated':
		'bg-gradient-to-b from-surface-elevated via-surface-elevated/75 to-transparent',
	canvas: 'bg-gradient-to-b from-canvas via-canvas/75 to-transparent',
};

const VERTICAL_BOTTOM_CLASSES: Record<FadeSurface, string> = {
	surface: 'bg-gradient-to-t from-surface via-surface/80 to-transparent',
	'surface-subtle':
		'bg-gradient-to-t from-surface-subtle via-surface-subtle/80 to-transparent',
	'surface-elevated':
		'bg-gradient-to-t from-surface-elevated via-surface-elevated/80 to-transparent',
	canvas: 'bg-gradient-to-t from-canvas via-canvas/80 to-transparent',
};

const HORIZONTAL_LEFT_CLASSES: Record<FadeSurface, string> = {
	surface: 'bg-gradient-to-r from-surface via-surface/75 to-transparent',
	'surface-subtle':
		'bg-gradient-to-r from-surface-subtle via-surface-subtle/75 to-transparent',
	'surface-elevated':
		'bg-gradient-to-r from-surface-elevated via-surface-elevated/75 to-transparent',
	canvas: 'bg-gradient-to-r from-canvas via-canvas/75 to-transparent',
};

const HORIZONTAL_RIGHT_CLASSES: Record<FadeSurface, string> = {
	surface: 'bg-gradient-to-l from-surface via-surface/75 to-transparent',
	'surface-subtle':
		'bg-gradient-to-l from-surface-subtle via-surface-subtle/75 to-transparent',
	'surface-elevated':
		'bg-gradient-to-l from-surface-elevated via-surface-elevated/75 to-transparent',
	canvas: 'bg-gradient-to-l from-canvas via-canvas/75 to-transparent',
};

const THRESHOLD = 6;

const ScrollFade = ({
	children,
	orientation = 'vertical',
	fadeColor = 'surface',
	className = '',
	scrollClassName = '',
	contentClassName,
	as = 'div',
	fadeSizeClass,
	showScrollHint = false,
	scrollHintLabel = 'Scroll for more',
	hintPositionClass = 'top-1/2 -translate-y-1/2',
	hideScrollbar = false,
}: {
	children: ReactNode;
	orientation?: 'vertical' | 'horizontal';
	fadeColor?: FadeSurface;
	className?: string;
	scrollClassName?: string;
	contentClassName?: string;
	as?: 'div' | 'ul';
	fadeSizeClass?: string;
	showScrollHint?: boolean;
	scrollHintLabel?: string;
	hintPositionClass?: string;
	hideScrollbar?: boolean;
}) => {
	const scrollRef = useRef<HTMLElement | null>(null);
	const [canScrollStart, setCanScrollStart] = useState(false);
	const [canScrollEnd, setCanScrollEnd] = useState(false);

	const updateFades = useCallback(() => {
		const el = scrollRef.current;
		if (!el) return;

		if (orientation === 'vertical') {
			const { scrollTop, clientHeight, scrollHeight } = el;
			const scrollable = scrollHeight - clientHeight > THRESHOLD;
			setCanScrollStart(scrollable && scrollTop > THRESHOLD);
			setCanScrollEnd(
				scrollable && scrollTop + clientHeight < scrollHeight - THRESHOLD,
			);
		} else {
			const { scrollLeft, clientWidth, scrollWidth } = el;
			const scrollable = scrollWidth - clientWidth > THRESHOLD;
			setCanScrollStart(scrollable && scrollLeft > THRESHOLD);
			setCanScrollEnd(
				scrollable && scrollLeft + clientWidth < scrollWidth - THRESHOLD,
			);
		}
	}, [orientation]);

	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;

		updateFades();

		el.addEventListener('scroll', updateFades, { passive: true });
		const resizeObserver = new ResizeObserver(updateFades);
		resizeObserver.observe(el);

		const mutationObserver = new MutationObserver(updateFades);
		mutationObserver.observe(el, {
			childList: true,
			subtree: true,
			attributes: false,
		});

		return () => {
			el.removeEventListener('scroll', updateFades);
			resizeObserver.disconnect();
			mutationObserver.disconnect();
		};
	}, [updateFades]);

	const handleScrollHintClick = (direction: 'start' | 'end' = 'end') => {
		const el = scrollRef.current;
		if (!el) return;
		const sign = direction === 'start' ? -1 : 1;
		if (orientation === 'vertical') {
			el.scrollBy({
				top: sign * Math.max(160, Math.round(el.clientHeight * 0.65)),
				behavior: 'smooth',
			});
		} else {
			el.scrollBy({
				left: sign * Math.max(180, Math.round(el.clientWidth * 0.7)),
				behavior: 'smooth',
			});
		}
	};

	const ScrollTag = as;
	const isVertical = orientation === 'vertical';
	const sizeClass =
		fadeSizeClass ?? (isVertical ? (showScrollHint ? 'h-12' : 'h-8') : 'w-8');

	return (
		<div className={`relative overflow-hidden ${className}`}>
			<ScrollTag
				ref={scrollRef as any}
				className={`${
					isVertical
						? hideScrollbar
							? 'overflow-y-auto touch-pan-y [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
							: 'overflow-y-auto touch-pan-y custom-scrollbar'
						: 'overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
				} ${scrollClassName}`}>
				{contentClassName ? (
					<div className={contentClassName}>{children}</div>
				) : (
					children
				)}
			</ScrollTag>

			{isVertical ? (
				<>
					<div
						aria-hidden='true'
						className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-8 ${VERTICAL_TOP_CLASSES[fadeColor]} transition-opacity duration-200 ease-ease-out-expo ${
							canScrollStart ? 'opacity-100' : 'opacity-0'
						}`}
					/>
					<div
						aria-hidden='true'
						className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 ${sizeClass} ${VERTICAL_BOTTOM_CLASSES[fadeColor]} transition-opacity duration-200 ease-ease-out-expo ${
							canScrollEnd ? 'opacity-100' : 'opacity-0'
						}`}
					/>
					{showScrollHint && (
						<div
							className={`pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center transition-[opacity,transform] duration-200 ease-ease-out-expo ${
								canScrollEnd
									? 'opacity-100 translate-y-0'
									: 'opacity-0 translate-y-1'
							}`}>
							<button
								type='button'
								tabIndex={canScrollEnd ? 0 : -1}
								onClick={() => handleScrollHintClick('end')}
								className={`inline-flex h-7 items-center gap-1 rounded-full bg-surface/95 px-3 text-t-sm font-medium text-ink-muted shadow-sm ring-1 ring-line/[0.12] backdrop-blur-md transition-[color,background-color,transform] duration-150 ease-ease-out-expo hover:bg-surface hover:text-ink active:scale-95 ${
									canScrollEnd ? 'pointer-events-auto' : 'pointer-events-none'
								}`}>
								<span>{scrollHintLabel}</span>
								<Icon
									icon='material-symbols:keyboard-arrow-down-rounded'
									className='h-4 w-4 text-brand'
								/>
							</button>
						</div>
					)}
				</>
			) : (
				<>
					<div
						aria-hidden='true'
						className={`pointer-events-none absolute inset-y-0 left-0 z-10 ${sizeClass} ${HORIZONTAL_LEFT_CLASSES[fadeColor]} transition-opacity duration-200 ease-ease-out-expo ${
							canScrollStart ? 'opacity-100' : 'opacity-0'
						}`}
					/>
					<div
						aria-hidden='true'
						className={`pointer-events-none absolute inset-y-0 right-0 z-10 ${sizeClass} ${HORIZONTAL_RIGHT_CLASSES[fadeColor]} transition-opacity duration-200 ease-ease-out-expo ${
							canScrollEnd ? 'opacity-100' : 'opacity-0'
						}`}
					/>
					{showScrollHint && (
						<>
							<button
								type='button'
								aria-label='Scroll left'
								tabIndex={canScrollStart ? 0 : -1}
								onClick={() => handleScrollHintClick('start')}
								className={`absolute left-1 ${hintPositionClass} z-20 flex h-6 w-6 items-center justify-center rounded-full bg-surface/95 text-ink shadow-sm ring-1 ring-line/[0.12] backdrop-blur-md transition-[opacity,transform,color,background-color] duration-150 ease-ease-out-expo hover:bg-surface hover:text-brand active:scale-90 ${
									canScrollStart
										? 'opacity-100 pointer-events-auto'
										: 'opacity-0 pointer-events-none'
								}`}>
								<Icon
									icon='material-symbols:keyboard-arrow-left-rounded'
									className='h-3.5 w-3.5'
								/>
							</button>
							<button
								type='button'
								aria-label='Scroll right'
								tabIndex={canScrollEnd ? 0 : -1}
								onClick={() => handleScrollHintClick('end')}
								className={`absolute right-1 ${hintPositionClass} z-20 flex h-6 w-6 items-center justify-center rounded-full bg-surface/95 text-ink shadow-sm ring-1 ring-line/[0.12] backdrop-blur-md transition-[opacity,transform,color,background-color] duration-150 ease-ease-out-expo hover:bg-surface hover:text-brand active:scale-90 ${
									canScrollEnd
										? 'opacity-100 pointer-events-auto'
										: 'opacity-0 pointer-events-none'
								}`}>
								<Icon
									icon='material-symbols:keyboard-arrow-right-rounded'
									className='h-3.5 w-3.5'
								/>
							</button>
						</>
					)}
				</>
			)}
		</div>
	);
};

export default ScrollFade;
