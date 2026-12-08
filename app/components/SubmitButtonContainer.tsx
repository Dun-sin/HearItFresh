'use client';

import GenerationCountdown from './GenerationCountdown';
import Loading from './Loading';
import React from 'react';
import { useGeneralState } from '@/app/context/generalStateContext';
import { useLoading } from '@/app/context/loadingContext';

const SubmitButtionContainer = ({
	handleSubmit,
	onCancel,
	onReset,
	failed,
	errorMessage,
	canRetry,
	btnText,
	disabled,
	startedAt,
	artistName,
}: {
	handleSubmit: () => void;
	onCancel?: () => void;
	onReset?: () => void;
	failed?: boolean;
	errorMessage?: string | null;
	canRetry?: boolean;
	btnText?: string;
	btnClass?: string;
	disabled?: boolean;
	startedAt?: number | null;
	artistName?: string | null;
}) => {
	const { loading, loadingMessage } = useLoading();
	const { buttonClick } = useGeneralState();

	if (loading) {
		return (
			<div className='animate-panel-enter flex flex-col items-center gap-4 w-full rounded-[32px] bg-surface p-6 shadow-card dark:shadow-card-dark'>
				{startedAt ? (
					<GenerationCountdown startedAt={startedAt} artistName={artistName} />
				) : (
					<Loading loadingMessage={loadingMessage as string} />
				)}
				{onCancel && (
					<button
						type='button'
						onClick={onCancel}
						className='h-8 rounded-[12px] px-3 text-t-sm font-medium text-ink-muted transition-colors duration-150 hover:bg-surface-subtle hover:text-blocked active:scale-95'>
						Cancel generation
					</button>
				)}
			</div>
		);
	}

	if (failed) {
		/* Concentric error card: outer 24px, padding 8px -> button 16px */
		return (
			<div className='animate-panel-enter flex flex-col items-center gap-3 w-full rounded-[24px] bg-blocked/[0.1] p-2'>
				<p className='px-2 pt-2 text-t-md text-blocked text-center'>
					{errorMessage}
				</p>
				<button
					type='button'
					className='h-12 w-full rounded-[16px] bg-brand px-4 text-t-md font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.985]'
					onClick={canRetry ? handleSubmit : onReset}>
					{canRetry ? 'Try again' : 'Start a new generation'}
				</button>
			</div>
		);
	}

	if (buttonClick) return null;

	/* Sticky action bar: sticks to bottom when below fold and right under the header when scrolled past */
	return (
		<div className='sticky top-[72px] bottom-4 z-20 w-full rounded-[24px] bg-canvas/85 p-2 backdrop-blur-xl ring-1 ring-line/[0.06] shadow-card dark:shadow-card-dark'>
			<button
				type='button'
				className={`h-12 w-full rounded-[16px] px-6 text-t-md font-semibold transition-[background-color,transform,opacity] duration-150 ease-ease-out-expo focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${
					disabled
						? 'bg-surface-subtle text-ink-faint cursor-not-allowed'
						: 'bg-brand text-white shadow-sm hover:bg-brand-hover active:scale-[0.985]'
				}`}
				onClick={handleSubmit}
				disabled={disabled}>
				{btnText ?? 'Generate playlist'}
			</button>
		</div>
	);
};

export default SubmitButtionContainer;
