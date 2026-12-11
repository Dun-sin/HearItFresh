import { formatRelativeTime } from '@/app/lib/utils';
import {
	isListeningSourceId,
	LISTENING_SOURCE_NAME,
} from '@/app/lib/helpers';
import {
	formatYearRangeLabel,
	isWeeklySourceId,
	WEEKLY_SOURCE_NAME,
} from '@/app/lib/weekly';

import DeleteButton from './DeleteButton';
import ScrollFade from '../ScrollFade';
import { Icon } from '@iconify/react';
import { PROVIDER_META } from '../OpenOnSpotify';
import { useAuth } from '@/app/context/authContext';
import { useState } from 'react';
import useReuseSeeds from '@/app/hooks/useReuseSeeds';
import {
	GeneratedPlaylistHistory,
	SeedTrackHistory,
	SourcePlaylist,
} from '@/app/types';

const fallbackPlaylistArtwork = (name: string) =>
	`https://placehold.co/224x224/18231f/8fa39c?text=${encodeURIComponent(
		name.slice(0, 14),
	)}`;

type HistoryCardType = {
	text: string;
	lastUsed: Date;
	sourcePlaylist?: SourcePlaylist;
	generatedPlaylists?: GeneratedPlaylistHistory[];
	onRetry?: (generatedPlaylistId: string) => void;
	isRetrying?: boolean;
};

const HistoryCard = ({
	text,
	lastUsed,
	sourcePlaylist,
	generatedPlaylists,
}: HistoryCardType) => {
	const { user } = useAuth();
	const { reuseSeeds, startFromPlaylist, isReuseDisabled } = useReuseSeeds();
	const [isExpanded, setIsExpanded] = useState(false);
	const playlistId = sourcePlaylist?.id ?? text;
	const isListening = isListeningSourceId(playlistId);
	const isWeekly = isWeeklySourceId(playlistId);
	const playlistName = isListening
		? (sourcePlaylist?.name ?? LISTENING_SOURCE_NAME)
		: isWeekly
			? WEEKLY_SOURCE_NAME
			: (sourcePlaylist?.name ?? text);
	const playlistArt =
		sourcePlaylist?.imageUrl ?? fallbackPlaylistArtwork(playlistName);
	const playlistTrackCount = sourcePlaylist?.totalTracks;
	const sourceProvider = sourcePlaylist?.provider;

	const items = generatedPlaylists ?? [];
	const hasGeneratedPlaylists = items.length > 0;

	if (!user) return null;

	return (
		/* Concentric row: outer 20px (32 - 12), padding 8px -> artwork, action buttons & expanded block 12px */
		<article className='flex w-full flex-col gap-2 rounded-[20px] bg-surface-subtle p-2 transition-colors duration-150'>
			<div className='flex items-start justify-between gap-3'>
				<button
					type='button'
					aria-expanded={hasGeneratedPlaylists ? isExpanded : undefined}
					onClick={() => {
						if (hasGeneratedPlaylists) setIsExpanded((current) => !current);
					}}
					className={`flex min-w-0 flex-1 items-start gap-3 text-left rounded-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${
						hasGeneratedPlaylists ? 'cursor-pointer' : 'cursor-default'
					}`}>
					<div className='relative shrink-0'>
						{isListening || isWeekly ? (
							<div className='flex h-12 w-12 items-center justify-center rounded-[12px] bg-brand/15 text-brand'>
								<Icon
									icon={
										isWeekly
											? 'material-symbols:event-repeat-rounded'
											: 'material-symbols:headphones-rounded'
									}
									className='h-6 w-6'
								/>
							</div>
						) : (
							<img
								src={playlistArt}
								alt={playlistName}
								loading='lazy'
								className='h-12 w-12 rounded-[12px] object-cover bg-canvas'
							/>
						)}
						{sourceProvider && (
							<span
								title={
									sourceProvider === 'youtube'
										? 'From YouTube Music'
										: 'From Spotify'
								}
								className='absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-surface shadow-sm'>
								<Icon
									icon={PROVIDER_META[sourceProvider].icon}
									className='h-3 w-3'
								/>
							</span>
						)}
					</div>

					<div className='min-w-0 flex-1 flex flex-col gap-1'>
						{/* Long titles wrap cleanly to 2 lines max */}
						<h3 className='line-clamp-2 break-words text-t-md font-medium text-ink leading-snug'>
							{playlistName}
						</h3>
						<div className='flex flex-wrap items-center gap-2 text-t-sm text-ink-muted'>
							<span>{formatRelativeTime(lastUsed)}</span>
							{typeof playlistTrackCount === 'number' && (
								<>
									<span aria-hidden='true' className='text-ink-faint'>
										·
									</span>
									<span className='tabular-nums'>
										{playlistTrackCount} tracks
									</span>
								</>
							)}
						</div>
					</div>
				</button>

				<div className='flex shrink-0 items-center gap-2'>
					{!isWeekly && (
						<button
							type='button'
							onClick={() =>
								startFromPlaylist(playlistId, sourceProvider ?? 'spotify')
							}
							disabled={isReuseDisabled}
							title='Load this playlist and pick your own seeds'
							className='inline-flex h-8 w-16 items-center justify-center gap-1 rounded-[12px] bg-brand/15 text-t-sm font-semibold text-brand transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-brand hover:text-white active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50'>
							<Icon
								icon='material-symbols:music-note-rounded'
								className='h-3.5 w-3.5 shrink-0'
							/>
							<span>Use</span>
						</button>
					)}

					{hasGeneratedPlaylists ? (
						<button
							type='button'
							aria-label={
								isExpanded ? 'Collapse history card' : 'Expand history card'
							}
							aria-expanded={isExpanded}
							onClick={() => setIsExpanded((current) => !current)}
							className='flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] bg-surface text-ink-muted transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:text-ink active:scale-95'>
							<svg
								aria-hidden='true'
								viewBox='0 0 24 24'
								fill='none'
								className={`h-4 w-4 transition-transform duration-200 ease-ease-out-expo ${
									isExpanded ? 'rotate-180' : ''
								}`}
								stroke='currentColor'
								strokeWidth='2.25'
								strokeLinecap='round'
								strokeLinejoin='round'>
								<path d='m6 9 6 6 6-6' />
							</svg>
						</button>
					) : (
						/* Fixed-width placeholder keeps Use & Delete aligned across every row */
						<span aria-hidden='true' className='h-8 w-8 shrink-0' />
					)}

					<DeleteButton
						id={user.user_id}
						text={text}
						playlistName={playlistName}
					/>
				</div>
			</div>

			{isExpanded && hasGeneratedPlaylists && (
				<ScrollFade
					orientation='vertical'
					fadeColor='surface-subtle'
					showScrollHint
					scrollHintLabel='More playlists'
					hideScrollbar
					className='animate-panel-enter rounded-[12px]'
					scrollClassName='max-h-[48dvh] lg:max-h-[calc(100dvh-320px)]'
					contentClassName='flex flex-col gap-2'>
					{items.map((playlist) => (
						<GeneratedPlaylistBlock
							key={playlist.id}
							playlist={playlist}
							onReuseSeeds={() =>
								reuseSeeds(
									playlistId,
									playlist.seeds ?? [],
									sourceProvider ??
										(playlist.provider === 'youtube' ? 'youtube' : 'spotify'),
								)
							}
							isReuseDisabled={isReuseDisabled}
						/>
					))}
				</ScrollFade>
			)}
		</article>
	);
};

export default HistoryCard;

const GeneratedPlaylistBlock = ({
	playlist,
	onReuseSeeds,
	isReuseDisabled,
}: {
	playlist: GeneratedPlaylistHistory;
	onReuseSeeds: () => void;
	isReuseDisabled: boolean;
}) => {
	const artistInfo = getArtistInfo(playlist.event);
	const hasArtistDirection = Boolean(artistInfo?.name);
	const status = playlist.status?.toLowerCase();
	const isCompleted = status === 'completed';
	const isReplaced = isCompleted && Boolean(playlist.replacedAt);
	const isInUserLibrary =
		isCompleted && !isReplaced && Boolean(playlist.ownedByUser);
	const seeds = playlist.seeds ?? [];
	const seedCount = seeds.length;
	const statusLabel = getStatusLabel(playlist.status);
	const statusStyles = getStatusStyles(playlist.status);
	const dateLabel = formatRelativeTime(
		playlist.completedAt ?? playlist.createdAt,
	);
	const options = playlist.event?.data?.options;

	const optionTags = [
		options?.isNotPopular ? 'Less popular artists' : null,
		options?.isDifferent ? 'Different genre' : null,
		options?.isDifferentSound ? 'Different sound' : null,
		formatYearRangeLabel(options?.yearRange),
	].filter(Boolean) as string[];

	return (
		/* Concentric inner block: outer 12px, padding 4px -> seed artwork & action buttons 8px */
		<div className='rounded-[12px] bg-surface p-1 flex flex-col gap-2'>
			<div className='flex flex-wrap items-center justify-between gap-2 px-2 pt-2'>
				<div className='flex flex-wrap items-center gap-2'>
					<h4 className='text-t-sm font-semibold text-ink'>Seed tracks</h4>
					<span
						className={`inline-flex items-center gap-1 rounded-[8px] px-2 py-0.5 text-t-sm font-medium ${statusStyles.wrapper}`}>
						<span className={`${statusStyles.icon} text-t-sm`} />
						{statusLabel}
					</span>
					{isInUserLibrary && (
						<span className='inline-flex items-center gap-1 rounded-[8px] bg-brand/15 px-2 py-0.5 text-t-sm font-medium text-brand'>
							<Icon
								icon='material-symbols:library-music-outline-rounded'
								className='h-3.5 w-3.5 shrink-0'
							/>
							In your library
						</span>
					)}
					{isReplaced && (
						<span
							title='A newer mix replaced the tracks in this playlist'
							className='inline-flex items-center gap-1 rounded-[8px] bg-surface-subtle px-2 py-0.5 text-t-sm font-medium text-ink-muted'>
							<Icon
								icon='material-symbols:swap-horiz-rounded'
								className='h-3.5 w-3.5 shrink-0'
							/>
							Replaced
						</span>
					)}
				</div>

				{hasArtistDirection && (
					<div className='flex min-w-0 items-center gap-2 rounded-[8px] bg-surface-subtle p-1 pr-2'>
						<div className='h-5 w-5 shrink-0 overflow-hidden rounded-[4px] bg-surface'>
							<img
								src={
									artistInfo?.image ??
									'https://placehold.co/160x160/18231f/8fa39c?text=A'
								}
								alt={artistInfo?.name ?? 'Artist'}
								className='h-full w-full object-cover'
							/>
						</div>
						<p className='truncate text-t-sm font-medium text-ink max-w-[128px]'>
							{artistInfo?.name}
						</p>
					</div>
				)}
			</div>

			{seedCount > 0 && (
				<ScrollFade
					orientation='horizontal'
					fadeColor='surface'
					showScrollHint
					hintPositionClass='top-10 -translate-y-1/2'
					className='rounded-[8px]'
					scrollClassName='flex snap-x snap-mandatory scroll-px-1 gap-2 px-1 pb-1'>
					{seeds.map((seed, index) => {
						const { title, artist } = getSeedLabel(seed);
						const isFaded = !isCompleted && index > 0;
						return (
							<div
								key={`${playlist.id}-${seed.id ?? title}-${index}`}
								className='w-20 shrink-0 snap-start flex flex-col gap-1'>
								<div
									className={`aspect-square overflow-hidden rounded-[8px] bg-surface-subtle ${
										isFaded ? 'opacity-60 grayscale' : ''
									}`}>
									<img
										src={
											seed.image ||
											`https://placehold.co/224x224/18231f/8fa39c?text=${encodeURIComponent(
												title.slice(0, 14),
											)}`
										}
										alt={title}
										loading='lazy'
										className='h-full w-full object-cover'
									/>
								</div>
								<p className='truncate text-t-sm font-medium text-ink'>
									{title}
								</p>
								<p className='truncate text-t-sm text-ink-muted'>{artist}</p>
							</div>
						);
					})}
				</ScrollFade>
			)}

			<div className='flex flex-wrap items-center justify-between gap-2 px-1 pb-1'>
				<div className='flex min-w-0 flex-wrap items-center gap-2 pl-1'>
					<p className='text-t-sm text-ink-muted'>
						Generated {dateLabel} · {seedCount}{' '}
						{seedCount === 1 ? 'seed' : 'seeds'}
					</p>
					{isCompleted &&
						optionTags.length > 0 &&
						optionTags.map((tag) => <Tag key={tag} text={tag} />)}
				</div>

				<div className='flex flex-wrap items-center gap-2'>
					{seedCount > 0 && (
						<button
							type='button'
							onClick={onReuseSeeds}
							disabled={isReuseDisabled}
							className='inline-flex h-8 items-center gap-1 rounded-[8px] bg-surface-subtle px-3 text-t-sm font-medium text-ink transition-[color,transform] duration-150 ease-ease-out-expo hover:text-brand active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50'>
							<Icon icon='uil:redo' className='h-3.5 w-3.5' />
							<span>Reuse seeds</span>
						</button>
					)}
					{isCompleted && playlist.playlistLink && !isReplaced && (
						<a
							href={playlist.playlistLink}
							target='_blank'
							rel='noopener noreferrer'
							className='inline-flex h-8 items-center gap-1 rounded-[8px] bg-brand px-3 text-t-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.97]'>
							<span>
								{playlist.provider === 'youtube' ? 'YouTube Music' : 'Spotify'}
							</span>
							<Icon
								icon='material-symbols:open-in-new-rounded'
								className='h-3.5 w-3.5'
							/>
						</a>
					)}
				</div>
			</div>
		</div>
	);
};

const getStatusLabel = (status?: string) => {
	const normalizedStatus = status?.toLowerCase();
	if (normalizedStatus === 'completed') return 'Completed';
	if (normalizedStatus === 'failed') return 'Failed';
	if (normalizedStatus === 'cancelled' || normalizedStatus === 'canceled')
		return 'Cancelled';
	if (normalizedStatus === 'pending' || normalizedStatus === 'running')
		return 'Processing';
	return status ?? 'Unknown';
};

const getStatusStyles = (status?: string) => {
	const normalizedStatus = status?.toLowerCase();
	if (normalizedStatus === 'completed')
		return {
			wrapper: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
			icon: 'icon-[uil--check-circle]',
		};
	if (normalizedStatus === 'pending' || normalizedStatus === 'running')
		return {
			wrapper: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
			icon: 'icon-[uil--spinner-alt] animate-spin',
		};
	return {
		wrapper: 'bg-blocked/15 text-blocked',
		icon: 'icon-[uil--times-circle]',
	};
};

const getSeedLabel = (seed: SeedTrackHistory) => {
	const artist = Array.isArray(seed.artist)
		? seed.artist[0]
		: (seed.artist ?? 'Unknown Artist');
	return {
		title: seed.name ?? 'Unknown track',
		artist,
	};
};

const getArtistInfo = (event: any) => {
	const artistName =
		event?.data?.options?.artistName ?? event?.data?.artistName;
	if (!artistName) return null;

	return {
		name: artistName,
		image: event?.data?.options?.artistImage ?? event?.data?.artistImage,
	};
};

const Tag = ({ text }: { text: string }) => (
	<span className='rounded-[8px] bg-brand/15 px-2 py-0.5 text-t-sm font-medium text-brand'>
		{text}
	</span>
);
