'use client';

import React, { useState } from 'react';
import { Icon } from '@iconify/react';
import { useOptions } from '@/app/context/optionsContext';
import {
	GENERAL_THEME_SLUGS,
	LOVE_CATCH_ALL_SLUG,
	LOVE_TYPE_THEME_SLUGS,
	THEME_LABELS,
	type ThemeSlug,
} from '@/app/lib/themes/slugs';
import { DEFAULT_PACE_MIX } from '@/app/lib/pace/mix';
import { DEFAULT_SOUND_MIX } from '@/app/lib/audio/similarity';

const PACE_STEP = 10;
const SOUND_STEP = 10;

const REJECTABLE_LOVE_SLUGS = [
	...LOVE_TYPE_THEME_SLUGS,
	LOVE_CATCH_ALL_SLUG,
] as const;

const ToggleSwitch = ({ checked }: { checked: boolean }) => (
	<span
		aria-hidden='true'
		className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-brand/60 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface ${
			checked ? 'bg-brand' : 'bg-ink-faint/40'
		}`}>
		<span
			className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-150 ease-ease-out-expo ${
				checked ? 'translate-x-4' : 'translate-x-0'
			}`}
		/>
	</span>
);

const STEP_TICKS = [10, 20, 30, 40, 50, 60, 70, 80, 90];

const SplitSlider = ({
	value,
	step = 10,
	leftLabel,
	rightLabel,
	ariaLabel,
	ariaValueText,
	onChange,
}: {
	value: number;
	step?: number;
	leftLabel: string;
	rightLabel: string;
	ariaLabel: string;
	ariaValueText: string;
	onChange: (value: number) => void;
}) => {
	const [dragging, setDragging] = useState(false);

	return (
		<div className='flex flex-col gap-2 rounded-[8px] bg-surface p-3'>
			<div className='flex items-center justify-between gap-2 text-t-sm tabular-nums'>
				<span className='inline-flex items-center gap-2 font-semibold text-ink'>
					<span
						aria-hidden='true'
						className='h-2 w-2 rounded-full bg-brand shrink-0'
					/>
					<span>
						{value}% {leftLabel}
					</span>
				</span>
				<span className='inline-flex items-center gap-2 font-medium text-ink-muted'>
					<span>
						{100 - value}% {rightLabel}
					</span>
					<span
						aria-hidden='true'
						className='h-2 w-2 rounded-full bg-ink-faint/45 shrink-0'
					/>
				</span>
			</div>

			<div className='group relative flex h-8 w-full items-center select-none'>
				{/* Visual track with active fill and subtle 10% step ticks */}
				<div className='relative h-2.5 w-full overflow-hidden rounded-full bg-surface-subtle'>
					<div
						className='h-full rounded-full bg-brand transition-[width] duration-75 ease-out'
						style={{
							width:
								value === 0
									? '0%'
									: value === 100
										? '100%'
										: `calc(${value}% + ${10 - (value / 100) * 20}px)`,
						}}
					/>
					{STEP_TICKS.map((tick) => (
						<span
							key={tick}
							aria-hidden='true'
							style={{
								left: `calc(${tick}% + ${10 - (tick / 100) * 20}px)`,
							}}
							className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-1 w-1 rounded-full transition-colors duration-100 ${
								tick < value ? 'bg-white/45' : 'bg-ink-faint/35'
							}`}
						/>
					))}
				</div>

				{/* Native range input for full keyboard, screen-reader, and touch scrubbing */}
				<input
					type='range'
					min={0}
					max={100}
					step={step}
					value={value}
					onChange={(e) => onChange(Number(e.target.value))}
					onPointerDown={() => setDragging(true)}
					onPointerUp={() => setDragging(false)}
					onPointerCancel={() => setDragging(false)}
					onBlur={() => setDragging(false)}
					aria-label={ariaLabel}
					aria-valuetext={ariaValueText}
					className='peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 touch-pan-y'
				/>

				{/* Tactile thumb aligned 1:1 with native range thumb travel (stays flush at 0% and 100%) */}
				<span
					aria-hidden='true'
					style={{ left: `calc(${value}% - ${(value / 100) * 20}px)` }}
					className={`pointer-events-none absolute top-1/2 -translate-y-1/2 h-5 w-5 rounded-full bg-white shadow-md ring-2 ring-brand transition-[transform,box-shadow] duration-150 ease-ease-out-expo peer-focus-visible:ring-4 peer-focus-visible:ring-brand/35 ${
						dragging
							? 'scale-110 ring-4 ring-brand/30'
							: 'group-hover:scale-105'
					}`}
				/>
			</div>
		</div>
	);
};

const ThemeChip = ({ theme }: { theme: ThemeSlug }) => {
	const { themeFilters, setThemeFilter } = useOptions();
	const blocked = themeFilters[theme] === 'restrict';

	return (
		<button
			type='button'
			aria-pressed={blocked}
			title={
				blocked
					? `Excluded: songs about ${THEME_LABELS[theme].toLowerCase()} are kept out. Click to allow.`
					: `Allowed: click to exclude songs about ${THEME_LABELS[theme].toLowerCase()}.`
			}
			onClick={() => setThemeFilter(theme, blocked ? 'neutral' : 'restrict')}
			className={`inline-flex h-8 items-center gap-2 rounded-[8px] px-3 text-t-sm font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-ease-out-expo active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${
				blocked
					? 'bg-blocked/15 text-blocked ring-1 ring-inset ring-blocked/45 hover:bg-blocked/20'
					: 'bg-surface text-ink hover:bg-surface-elevated'
			}`}>
			{blocked ? (
				<Icon
					icon='material-symbols:block-rounded'
					className='h-3.5 w-3.5 shrink-0'
				/>
			) : (
				<span
					aria-hidden='true'
					className='h-1.5 w-1.5 shrink-0 rounded-full bg-brand'
				/>
			)}
			<span>{THEME_LABELS[theme]}</span>
		</button>
	);
};

export const ThemesPanel = () => {
	const { themeFilters, setThemeFiltersFor, resetThemeFilters } = useOptions();
	const rejectingAllRomance = themeFilters[LOVE_CATCH_ALL_SLUG] === 'restrict';
	const restrictedCount = Object.keys(themeFilters).length;
	const otherRestrictedCount = GENERAL_THEME_SLUGS.filter(
		(slug) => themeFilters[slug] === 'restrict',
	).length;

	return (
		<div className='flex flex-col gap-3'>
			<p className='px-1 text-t-sm text-ink-muted'>
				Everything is allowed by default. Click any theme to exclude songs
				carrying it. Saved automatically.
			</p>

			{/* Concentric card: 32px modal (p-3) -> 20px card (p-3) -> 8px chips & actions */}
			<div className='rounded-[20px] bg-surface-subtle p-3 flex flex-col gap-3'>
				<div className='flex flex-wrap items-center justify-between gap-2'>
					<span className='pl-1 text-t-md font-semibold text-ink'>Romance</span>
					<button
						type='button'
						aria-pressed={rejectingAllRomance}
						onClick={() =>
							setThemeFiltersFor(
								REJECTABLE_LOVE_SLUGS,
								rejectingAllRomance ? 'neutral' : 'restrict',
							)
						}
						className={`inline-flex h-8 items-center gap-1 rounded-[8px] px-3 text-t-sm font-medium transition-[background-color,color,transform] duration-150 ease-ease-out-expo active:scale-[0.97] ${
							rejectingAllRomance
								? 'bg-blocked text-white hover:bg-blocked/90'
								: 'bg-surface text-ink-muted hover:text-blocked'
						}`}>
						<Icon
							icon={
								rejectingAllRomance
									? 'material-symbols:check-rounded'
									: 'material-symbols:block-rounded'
							}
							className='h-3.5 w-3.5'
						/>
						<span>
							{rejectingAllRomance ? 'Allow all romance' : 'Block all romance'}
						</span>
					</button>
				</div>

				{rejectingAllRomance && (
					<p className='px-1 text-t-sm text-ink-muted'>
						All romance is excluded. Click a specific type below to allow only
						that kind.
					</p>
				)}

				<div className='flex flex-wrap gap-2'>
					{LOVE_TYPE_THEME_SLUGS.map((theme) => (
						<ThemeChip key={theme} theme={theme} />
					))}
					<ThemeChip theme='love_gendered' />
				</div>
			</div>

			{/* Concentric card: 32px modal (p-3) -> 20px card (p-3) -> 8px chips */}
			<div className='rounded-[20px] bg-surface-subtle p-3 flex flex-col gap-3'>
				<div className='flex items-center justify-between gap-2'>
					<span className='pl-1 text-t-md font-semibold text-ink'>
						Other themes
					</span>
					{otherRestrictedCount > 0 && (
						<span className='rounded-[8px] bg-blocked/15 px-2 py-0.5 text-t-sm font-semibold text-blocked tabular-nums'>
							{otherRestrictedCount} excluded
						</span>
					)}
				</div>

				<div className='flex flex-wrap gap-2'>
					{GENERAL_THEME_SLUGS.map((theme) => (
						<ThemeChip key={theme} theme={theme} />
					))}
				</div>
			</div>

			{restrictedCount > 0 && (
				<div className='flex items-center justify-between gap-2 px-1'>
					<span className='text-t-sm text-ink-muted tabular-nums'>
						{restrictedCount} {restrictedCount === 1 ? 'theme' : 'themes'}{' '}
						excluded
					</span>
					<button
						type='button'
						onClick={resetThemeFilters}
						className='h-8 rounded-[8px] bg-surface-subtle px-3 text-t-sm font-medium text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-elevated hover:text-ink active:scale-[0.97]'>
						Reset themes
					</button>
				</div>
			)}
		</div>
	);
};

export const PaceAndSoundPanel = () => {
	const {
		paceMix,
		setPaceMix,
		soundMix,
		setSoundMix,
		isDifferentSound,
		ignoreGenre,
		setIgnoreGenre,
	} = useOptions();

	const paceEnabled = paceMix !== null;
	const fast = paceMix?.fast ?? DEFAULT_PACE_MIX.fast;

	const soundEnabled = soundMix !== null;
	const similar = soundMix?.similar ?? DEFAULT_SOUND_MIX.similar;

	const hasAny = paceEnabled || soundEnabled || ignoreGenre;

	const resetAll = () => {
		setPaceMix(null);
		setSoundMix(null);
		setIgnoreGenre(false);
	};

	return (
		<div className='flex flex-col gap-3'>
			<p className='px-1 text-t-sm text-ink-muted'>
				Fine-tune tempo balance and audio matching. Saved automatically across
				visits.
			</p>

			{/* Concentric card: 32px modal (p-3) -> 20px card (p-3) -> 8px inner items */}
			<div className='rounded-[20px] bg-surface-subtle p-3 flex flex-col gap-3'>
				<span className='pl-1 text-t-md font-semibold text-ink'>Pace</span>

				<label className='flex items-center justify-between gap-3 rounded-[8px] bg-surface p-3 cursor-pointer select-none'>
					<div className='flex flex-col gap-1 min-w-0'>
						<span className='text-t-md font-medium text-ink leading-tight'>
							Fast / slow split
						</span>
						<span className='text-t-sm text-ink-muted leading-snug'>
							Control the tempo mix of generated tracks
						</span>
					</div>
					<input
						type='checkbox'
						checked={paceEnabled}
						onChange={(e) =>
							setPaceMix(e.target.checked ? DEFAULT_PACE_MIX : null)
						}
						className='sr-only peer'
					/>
					<ToggleSwitch checked={paceEnabled} />
				</label>

				{paceEnabled && (
					<div className='flex flex-col gap-2'>
						<SplitSlider
							value={fast}
							step={PACE_STEP}
							leftLabel='fast'
							rightLabel='slow'
							ariaLabel='Share of fast songs'
							ariaValueText={`${fast}% fast, ${100 - fast}% slow`}
							onChange={(next) => setPaceMix({ fast: next })}
						/>

						<p className='rounded-[8px] bg-caution/10 p-3 text-t-sm text-caution'>
							Heads up: only songs with pace data can be used, and the playlist
							shrinks to keep this exact split, so you may get fewer songs than
							usual.
						</p>
					</div>
				)}
			</div>

			{/* Concentric card: 32px modal (p-3) -> 20px card (p-3) -> 8px inner items */}
			<div className='rounded-[20px] bg-surface-subtle p-3 flex flex-col gap-3'>
				<span className='pl-1 text-t-md font-semibold text-ink'>Sound</span>

				<label className='flex items-center justify-between gap-3 rounded-[8px] bg-surface p-3 cursor-pointer select-none'>
					<div className='flex flex-col gap-1 min-w-0'>
						<span className='text-t-md font-medium text-ink leading-tight'>
							Ignore genre
						</span>
						<span className='text-t-sm text-ink-muted leading-snug'>
							Match production, groove, and vocal feel only
						</span>
					</div>
					<input
						type='checkbox'
						checked={ignoreGenre}
						onChange={(e) => setIgnoreGenre(e.target.checked)}
						className='sr-only peer'
					/>
					<ToggleSwitch checked={ignoreGenre} />
				</label>

				<label
					className={`flex items-center justify-between gap-3 rounded-[8px] bg-surface p-3 select-none ${
						isDifferentSound
							? 'cursor-not-allowed opacity-55'
							: 'cursor-pointer'
					}`}>
					<div className='flex flex-col gap-1 min-w-0'>
						<span className='text-t-md font-medium text-ink leading-tight'>
							Similar / different sound split
						</span>
						<span className='text-t-sm text-ink-muted leading-snug'>
							{isDifferentSound
								? 'Turn off "Different sound" in Options to set a custom split'
								: 'Blend tracks close to your seeds with contrasting sounds'}
						</span>
					</div>
					<input
						type='checkbox'
						checked={soundEnabled}
						disabled={isDifferentSound}
						onChange={(e) =>
							setSoundMix(e.target.checked ? DEFAULT_SOUND_MIX : null)
						}
						className='sr-only peer'
					/>
					<ToggleSwitch checked={soundEnabled} />
				</label>

				{soundEnabled && !isDifferentSound && (
					<div className='flex flex-col gap-2'>
						<SplitSlider
							value={similar}
							step={SOUND_STEP}
							leftLabel='similar sound'
							rightLabel='different sound'
							ariaLabel='Share of similar sounding songs'
							ariaValueText={`${similar}% similar sound, ${100 - similar}% different sound`}
							onChange={(next) => setSoundMix({ similar: next })}
						/>

						<p className='px-1 text-t-sm text-ink-muted'>
							Keeps lyrical matches while mixing tracks that sound close to your
							seeds with tracks that sound noticeably different.
						</p>
					</div>
				)}
			</div>

			{hasAny && (
				<div className='flex items-center justify-end px-1'>
					<button
						type='button'
						onClick={resetAll}
						className='h-8 rounded-[8px] bg-surface-subtle px-3 text-t-sm font-medium text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-elevated hover:text-ink active:scale-[0.97]'>
						Reset pace and sound
					</button>
				</div>
			)}
		</div>
	);
};

export default ThemesPanel;
