'use client';

import React, { ReactNode, useCallback, useEffect, useRef, useState } from 'react';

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
	surface: 'bg-gradient-to-t from-surface via-surface/75 to-transparent',
	'surface-subtle':
		'bg-gradient-to-t from-surface-subtle via-surface-subtle/75 to-transparent',
	'surface-elevated':
		'bg-gradient-to-t from-surface-elevated via-surface-elevated/75 to-transparent',
	canvas: 'bg-gradient-to-t from-canvas via-canvas/75 to-transparent',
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

const THRESHOLD = 2;

const ScrollFade = ({
	children,
	orientation = 'vertical',
	fadeColor = 'surface',
	className = '',
	scrollClassName = '',
	as = 'div',
	fadeSizeClass,
}: {
	children: ReactNode;
	orientation?: 'vertical' | 'horizontal';
	fadeColor?: FadeSurface;
	className?: string;
	scrollClassName?: string;
	as?: 'div' | 'ul';
	fadeSizeClass?: string;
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

	const ScrollTag = as;
	const isVertical = orientation === 'vertical';
	const sizeClass = fadeSizeClass ?? (isVertical ? 'h-8' : 'w-8');

	return (
		<div className={`relative overflow-hidden ${className}`}>
			<ScrollTag
				ref={scrollRef as any}
				className={`${
					isVertical
						? 'overflow-y-auto custom-scrollbar'
						: 'overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
				} ${scrollClassName}`}>
				{children}
			</ScrollTag>

			{isVertical ? (
				<>
					<div
						aria-hidden='true'
						className={`pointer-events-none absolute inset-x-0 top-0 z-10 ${sizeClass} ${VERTICAL_TOP_CLASSES[fadeColor]} transition-opacity duration-200 ease-ease-out-expo ${
							canScrollStart ? 'opacity-100' : 'opacity-0'
						}`}
					/>
					<div
						aria-hidden='true'
						className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 ${sizeClass} ${VERTICAL_BOTTOM_CLASSES[fadeColor]} transition-opacity duration-200 ease-ease-out-expo ${
							canScrollEnd ? 'opacity-100' : 'opacity-0'
						}`}
					/>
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
				</>
			)}
		</div>
	);
};

export default ScrollFade;
