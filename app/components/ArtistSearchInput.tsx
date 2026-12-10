'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '@iconify/react';
import axios from 'axios';
import ScrollFade from './ScrollFade';
import { useOptions } from '@/app/context/optionsContext';

type ArtistResult = {
	id: string;
	name: string;
	images: { url: string; height: number | null; width: number | null }[];
	followers: number;
	genres: string[];
};

const ArtistSearchInput = () => {
	const { setSelectedArtist } = useOptions();
	const [query, setQuery] = useState('');
	const [results, setResults] = useState<ArtistResult[]>([]);
	const [loading, setLoading] = useState(false);
	const [open, setOpen] = useState(false);
	const containerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!query.trim()) {
			setResults([]);
			setLoading(false);
			return;
		}

		setLoading(true);
		const handler = setTimeout(async () => {
			try {
				const { data } = await axios.get('/api/artists/search', {
					params: { q: query },
				});
				setResults(data.artists ?? []);
			} catch {
				setResults([]);
			} finally {
				setLoading(false);
			}
		}, 600);

		return () => clearTimeout(handler);
	}, [query]);

	useEffect(() => {
		const handleClickOutside = (event: MouseEvent) => {
			if (
				containerRef.current &&
				!containerRef.current.contains(event.target as Node)
			) {
				setOpen(false);
			}
		};
		document.addEventListener('mousedown', handleClickOutside);
		return () => document.removeEventListener('mousedown', handleClickOutside);
	}, []);

	const handleSelect = (artist: ArtistResult) => {
		setSelectedArtist({
			id: artist.id,
			name: artist.name,
			image: artist.images?.[0]?.url,
			followers: artist.followers,
			genres: artist.genres,
		});
		setQuery('');
		setResults([]);
		setOpen(false);
	};

	return (
		<div className='relative w-full' ref={containerRef}>
			<div className='relative flex items-center'>
				<Icon
					icon='material-symbols:search-rounded'
					className='pointer-events-none absolute left-4 h-5 w-5 text-ink-faint'
				/>
				<input
					type='text'
					enterKeyHint='search'
					value={query}
					onChange={(e) => {
						setQuery(e.target.value);
						setOpen(true);
					}}
					onFocus={() => setOpen(true)}
					placeholder='Search for an artist...'
					className='h-12 w-full rounded-[20px] border-0 bg-surface-subtle pl-11 pr-10 text-t-md text-ink placeholder:text-ink-faint ring-1 ring-inset ring-line/[0.08] transition-[background-color,box-shadow] duration-150 ease-ease-out-expo focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand'
					aria-label='Search for an artist'
				/>
				{loading && (
					<span
						aria-hidden='true'
						className='absolute right-4 h-4 w-4 animate-spin rounded-full border-2 border-line/[0.15] border-t-brand'
					/>
				)}
			</div>

			{open && !loading && results.length > 0 && (
				/* Concentric popover: outer 20px, padding 8px -> rows 12px (p-1 -> avatar 8px) */
				<div className='animate-panel-enter origin-top absolute z-20 mt-2 w-full rounded-[20px] bg-surface-elevated p-2 shadow-popover ring-1 ring-line/[0.08]'>
					<ScrollFade
						as='ul'
						orientation='vertical'
						fadeColor='surface-elevated'
						className='rounded-[12px]'
						scrollClassName='max-h-60 flex flex-col gap-1'>
						{results.map((artist) => (
							<li key={artist.id}>
								<button
									type='button'
									onClick={() => handleSelect(artist)}
									className='flex items-center gap-3 w-full rounded-[12px] p-1 pr-3 text-left transition-colors duration-150 hover:bg-surface-subtle active:scale-[0.99]'>
									{artist.images?.[0]?.url ? (
										<img
											src={artist.images[0].url}
											alt={artist.name}
											className='h-8 w-8 rounded-[8px] object-cover shrink-0 bg-surface-subtle'
										/>
									) : (
										<span className='h-8 w-8 rounded-[8px] bg-surface-subtle shrink-0 flex items-center justify-center text-t-sm font-semibold text-ink-muted'>
											{artist.name.charAt(0).toUpperCase()}
										</span>
									)}
									<span className='truncate text-t-md font-medium text-ink'>
										{artist.name}
									</span>
								</button>
							</li>
						))}
					</ScrollFade>
				</div>
			)}

			{open && !loading && query.trim() && results.length === 0 && (
				<div className='animate-panel-enter absolute z-20 mt-2 w-full rounded-[20px] bg-surface-elevated p-4 text-t-md text-ink-muted shadow-popover ring-1 ring-line/[0.08]'>
					No artists found
				</div>
			)}
		</div>
	);
};

export default ArtistSearchInput;
