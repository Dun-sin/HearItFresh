'use client';

import React from 'react';
import { useOptions } from '@/app/context/optionsContext';

const CURRENT_YEAR = new Date().getFullYear();

const toYear = (value: string) => {
	const year = Number.parseInt(value, 10);
	return Number.isNaN(year) ? null : year;
};

const YearInput = ({
	label,
	value,
	onChange,
}: {
	label: string;
	value: number | null | undefined;
	onChange: (year: number | null) => void;
}) => (
	<input
		type='number'
		inputMode='numeric'
		min={1900}
		max={CURRENT_YEAR}
		placeholder={label}
		aria-label={`Release year ${label.toLowerCase()}`}
		value={value ?? ''}
		onChange={(e) => onChange(toYear(e.target.value))}
		className='h-9 w-24 rounded-[12px] border-0 bg-surface px-3 text-t-md tabular-nums text-ink placeholder:text-ink-faint ring-1 ring-inset ring-line/[0.08] transition-[box-shadow] duration-150 focus:outline-none focus:ring-2 focus:ring-brand'
	/>
);

const YearFilter = () => {
	const { yearRange, setYearRange } = useOptions();
	const { from, to } = yearRange;
	const reversed = from != null && to != null && from > to;
	const hasAny = from != null || to != null;

	return (
		/* Concentric: outer 20px (32 - 12), padding 8px -> inputs & Clear button 12px */
		<div className='flex flex-col gap-2 rounded-[20px] bg-surface-subtle p-2 pl-4'>
			<div className='flex flex-wrap items-center justify-between gap-2'>
				<span className='text-t-md font-medium text-ink'>Release year</span>

				<div className='flex flex-wrap items-center gap-2'>
					<YearInput
						label='From'
						value={from}
						onChange={(year) => setYearRange({ ...yearRange, from: year })}
					/>
					<span className='text-t-sm text-ink-faint'>to</span>
					<YearInput
						label='To'
						value={to}
						onChange={(year) => setYearRange({ ...yearRange, to: year })}
					/>
					{hasAny && (
						<button
							type='button'
							onClick={() => setYearRange({})}
							className='h-9 rounded-[12px] px-3 text-t-sm font-medium text-ink-muted transition-colors duration-150 hover:bg-surface hover:text-ink active:scale-95'>
							Clear
						</button>
					)}
				</div>
			</div>

			{reversed && (
				<p className='pb-1 text-t-sm text-caution'>
					&ldquo;From&rdquo; is after &ldquo;To&rdquo;, so the years will be
					swapped automatically.
				</p>
			)}
		</div>
	);
};

export default YearFilter;
