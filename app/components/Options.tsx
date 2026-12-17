'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '@iconify/react';
import { useInput } from '@/app/context/inputContext';
import { useOptions } from '@/app/context/optionsContext';
import { useGeneralState } from '@/app/context/generalStateContext';
import useSeedSource from '@/app/hooks/useSeedSource';
import ArtistSearchInput from './ArtistSearchInput';
import YearFilter from './YearFilter';
import { openSettingsModal } from './Header';
import { hasActiveThemeFilter } from '@/app/lib/themes/filter';

const OPEN_OPTIONS_EVENT = 'hearitfresh:open-options';

export function openOptionsCard() {
	if (typeof window === 'undefined') return;
	window.dispatchEvent(new CustomEvent(OPEN_OPTIONS_EVENT));
}

const TogglePill = ({ checked }: { checked: boolean }) => (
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

const Options = () => {
	const {
		isNotPopularArtists,
		setIsNotPopularArtists,
		selectedArtist,
		setSelectedArtist,
		isDifferentSound,
		setIsDifferentSound,
		soundMix,
		yearRange,
		themeFilters,
		paceMix,
		ignoreGenre,
	} = useOptions();
	const { provider } = useGeneralState();
	const { source: seedSource } = useSeedSource();
	const { editingWeeklyMix } = useInput();
	const [open, setOpen] = useState(false);
	const [searchOpen, setSearchOpen] = useState(false);
	const sectionRef = useRef<HTMLElement>(null);

	useEffect(() => {
		const handler = () => {
			setOpen(true);
			const reduceMotion = window.matchMedia(
				'(prefers-reduced-motion: reduce)',
			).matches;
			requestAnimationFrame(() =>
				sectionRef.current?.scrollIntoView({
					behavior: reduceMotion ? 'auto' : 'smooth',
					block: 'start',
				}),
			);
		};
		window.addEventListener(OPEN_OPTIONS_EVENT, handler);
		return () => window.removeEventListener(OPEN_OPTIONS_EVENT, handler);
	}, []);

	const isWeeklyMode = seedSource === 'weekly';
	if (isWeeklyMode) return null;

	const editingMix = null;
	const artistModeDisabled = provider === 'youtube';
	const differentSoundDisabled = soundMix !== null;
	const artistToggleActive =
		!artistModeDisabled && (Boolean(selectedArtist) || searchOpen);
	const artistFocused = !artistModeDisabled && Boolean(selectedArtist);
	const seedsOptional = artistFocused && hasActiveThemeFilter(themeFilters);
	const popularityOff = artistFocused;
	const differentSoundOff = artistFocused || differentSoundDisabled;

	const activeOptionLabels = [
		isNotPopularArtists && !popularityOff ? 'Less popular' : null,
		isDifferentSound && !differentSoundOff ? 'Different sound' : null,
		!artistModeDisabled && selectedArtist ? selectedArtist.name : null,
		yearRange.from != null || yearRange.to != null
			? `${yearRange.from ?? '…'}–${yearRange.to ?? '…'}`
			: null,
	].filter(Boolean) as string[];

	const savedSettingsCount =
		Object.keys(themeFilters).length +
		(paceMix ? 1 : 0) +
		(!artistFocused && soundMix ? 1 : 0) +
		(!artistFocused && ignoreGenre ? 1 : 0);

	return (
		/* Collapsible Options card: outer 32px, padding 12px -> direct children 20px */
		<section
			ref={sectionRef}
			className={`scroll-mt-4 rounded-[32px] bg-surface p-3 shadow-card dark:shadow-card-dark flex flex-col gap-3 ${
				editingMix ? 'ring-1 ring-inset ring-brand/40' : ''
			}`}>
			<button
				type='button'
				aria-expanded={open}
				onClick={() => setOpen((current) => !current)}
				className='flex w-full items-center justify-between gap-3 rounded-[20px] px-3 py-2 text-left transition-colors duration-150 hover:bg-surface-subtle/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60'>
				<div className='flex flex-wrap items-center gap-2 min-w-0'>
					<span className='text-t-md font-semibold text-ink'>Options</span>
					{activeOptionLabels.length > 0 ? (
						<div className='flex flex-wrap items-center gap-1'>
							{activeOptionLabels.map((label) => (
								<span
									key={label}
									className='rounded-[8px] bg-brand/15 px-2 py-0.5 text-t-sm font-medium text-brand truncate max-w-[140px]'>
									{label}
								</span>
							))}
						</div>
					) : (
						<span className='text-t-sm text-ink-muted truncate'>
							{isWeeklyMode
								? 'Optional: popularity, different sound, and release year'
								: 'Artist focus, popularity, and release year'}
						</span>
					)}
				</div>

				<svg
					aria-hidden='true'
					viewBox='0 0 24 24'
					fill='none'
					stroke='currentColor'
					strokeWidth='2.25'
					strokeLinecap='round'
					strokeLinejoin='round'
					className={`h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 ease-ease-out-expo ${
						open ? 'rotate-180' : ''
					}`}>
					<path d='m6 9 6 6 6-6' />
				</svg>
			</button>

			{editingMix && (
				<p className='-mt-2 px-3 text-t-sm text-brand'>
					You&apos;re editing a weekly mix. Save your changes on the mix
					above.
				</p>
			)}

			{open && (
				<div className='animate-panel-enter flex flex-col gap-3'>
					{/* Even 3-column grid: direct children of 32px card (p-3 = 12px) -> 20px radius */}
					<div className='grid grid-cols-1 sm:grid-cols-3 gap-2'>
						<label
							htmlFor='nonPopular'
							className={`flex items-start justify-between gap-3 rounded-[20px] p-3 select-none transition-[background-color,box-shadow,opacity] duration-150 ease-ease-out-expo ${
								popularityOff
									? 'cursor-not-allowed opacity-50 bg-surface-subtle'
									: isNotPopularArtists
										? 'cursor-pointer bg-brand/[0.12] ring-1 ring-inset ring-brand/50'
										: 'cursor-pointer bg-surface-subtle hover:bg-surface-elevated'
							}`}>
							<div className='flex flex-col gap-1 min-w-0'>
								<span className='text-t-md font-medium text-ink leading-tight'>
									Less popular artists
								</span>
								<span className='text-t-sm text-ink-muted leading-snug'>
									{popularityOff
										? 'Not used with an artist'
										: 'Dig deeper into smaller catalogs'}
								</span>
							</div>

							<input
								id='nonPopular'
								type='checkbox'
								name='nonPopular'
								checked={isNotPopularArtists && !popularityOff}
								disabled={popularityOff}
								onChange={(e) => setIsNotPopularArtists(e.target.checked)}
								className='sr-only peer'
							/>
							<TogglePill checked={isNotPopularArtists && !popularityOff} />
						</label>

						<label
							htmlFor='differentSound'
							title={
								artistFocused
									? undefined
									: differentSoundDisabled
										? 'Turn off the Sound split in Settings to use this option'
										: 'Exclude songs that sound like your seeds'
							}
							className={`flex items-start justify-between gap-3 rounded-[20px] p-3 select-none transition-[background-color,box-shadow,opacity] duration-150 ease-ease-out-expo ${
								differentSoundOff
									? 'cursor-not-allowed opacity-50 bg-surface-subtle'
									: isDifferentSound
										? 'cursor-pointer bg-brand/[0.12] ring-1 ring-inset ring-brand/50'
										: 'cursor-pointer bg-surface-subtle hover:bg-surface-elevated'
							}`}>
							<div className='flex flex-col gap-1 min-w-0'>
								<span className='text-t-md font-medium text-ink leading-tight'>
									Different sound
								</span>
								<span className='text-t-sm text-ink-muted leading-snug'>
									{artistFocused
										? 'Not used with an artist'
										: differentSoundDisabled
											? 'Turn off Sound split in Settings'
											: 'Skip tracks with similar audio'}
								</span>
							</div>

							<input
								id='differentSound'
								type='checkbox'
								name='differentSound'
								checked={isDifferentSound && !artistFocused}
								disabled={differentSoundOff}
								onChange={(e) => setIsDifferentSound(e.target.checked)}
								className='sr-only peer'
							/>
							<TogglePill checked={isDifferentSound && !artistFocused} />
						</label>

						<label
							htmlFor='specificArtist'
							className={`flex items-start justify-between gap-3 rounded-[20px] p-3 select-none transition-[background-color,box-shadow] duration-150 ease-ease-out-expo ${
								artistModeDisabled
									? 'cursor-not-allowed opacity-50 bg-surface-subtle'
									: artistToggleActive
										? 'cursor-pointer bg-brand/[0.12] ring-1 ring-inset ring-brand/50'
										: 'cursor-pointer bg-surface-subtle hover:bg-surface-elevated'
							}`}>
							<div className='flex flex-col gap-1 min-w-0'>
								<span className='text-t-md font-medium text-ink leading-tight'>
									Specific artist
								</span>
								{selectedArtist && !artistModeDisabled ? (
									<span className='flex min-w-0 items-center gap-2'>
										{selectedArtist.image ? (
											<img
												src={selectedArtist.image}
												alt=''
												className='h-6 w-6 shrink-0 rounded-full object-cover bg-surface'
											/>
										) : (
											<span className='flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand/20 text-[11px] font-semibold text-brand'>
												{selectedArtist.name.charAt(0).toUpperCase()}
											</span>
										)}
										<span className='truncate text-t-sm font-medium text-ink'>
											{selectedArtist.name}
										</span>
										<button
											type='button'
											aria-label={`Remove ${selectedArtist.name}`}
											title='Remove artist'
											onClick={(e) => {
												e.preventDefault();
												setSelectedArtist(null);
												setSearchOpen(true);
											}}
											className='flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface hover:text-ink active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60'>
											<Icon
												icon='material-symbols:close-rounded'
												className='h-3.5 w-3.5'
											/>
										</button>
									</span>
								) : (
									<span className='text-t-sm text-ink-muted leading-snug truncate'>
										{isWeeklyMode
											? 'Not available for Weekly'
											: artistModeDisabled
												? 'Spotify playlists only'
												: 'Pull tracks from one artist'}
									</span>
								)}
							</div>

							<input
								id='specificArtist'
								type='checkbox'
								name='specificArtist'
								checked={artistToggleActive}
								disabled={artistModeDisabled}
								onChange={(e) => {
									if (!e.target.checked) {
										setSelectedArtist(null);
										setSearchOpen(false);
									} else {
										setSearchOpen(true);
									}
								}}
								className='sr-only peer'
							/>
							<TogglePill checked={artistToggleActive} />
						</label>
					</div>

					{artistFocused && selectedArtist && (
						<p
							key={seedsOptional ? 'optional' : 'required'}
							role='status'
							className={`animate-panel-enter flex items-start gap-2 rounded-[20px] px-4 py-3 text-t-sm text-ink ${
								seedsOptional ? 'bg-brand/[0.1]' : 'bg-surface-subtle'
							}`}>
							<Icon
								icon={
									seedsOptional
										? 'material-symbols:check-circle-outline-rounded'
										: 'material-symbols:info-outline-rounded'
								}
								className={`mt-0.5 h-4 w-4 shrink-0 ${
									seedsOptional ? 'text-brand' : 'text-ink-muted'
								}`}
							/>
							<span>
								{seedsOptional ? (
									<>
										Seed songs are optional now. Your theme filters are enough
										for a {selectedArtist.name} playlist.
									</>
								) : (
									<>
										Pick 5–10 seed songs above, or{' '}
										<button
											type='button'
											onClick={() => openSettingsModal('themes')}
											className='font-medium text-brand underline-offset-2 hover:underline focus-visible:outline-none focus-visible:underline'>
											switch off a theme
										</button>{' '}
										to skip them.
									</>
								)}
							</span>
						</p>
					)}

					{searchOpen && !selectedArtist && !artistModeDisabled && (
						<div className='animate-panel-enter'>
							<ArtistSearchInput />
						</div>
					)}

					<YearFilter />

					<div className='flex flex-wrap items-center justify-between gap-2 rounded-[20px] bg-surface-subtle p-2 pl-4'>
						<span className='text-t-sm text-ink-muted'>
							{artistFocused
								? 'Themes and pace from Settings still apply'
								: 'Themes, pace, and sound filters persist across sessions in Settings'}
							{savedSettingsCount > 0 ? ` (${savedSettingsCount} active)` : ''}.
						</span>
						<button
							type='button'
							onClick={() => openSettingsModal('themes')}
							className='inline-flex h-8 shrink-0 items-center gap-1 rounded-[12px] bg-surface px-3 text-t-sm font-medium text-ink transition-[color,transform] duration-150 ease-ease-out-expo hover:text-brand active:scale-[0.97]'>
							<Icon icon='ic:outline-settings' className='h-3.5 w-3.5' />
							<span>Open settings</span>
						</button>
					</div>
				</div>
			)}
		</section>
	);
};

export default Options;
