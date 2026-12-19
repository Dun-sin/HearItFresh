'use client';

import React, { useEffect, useState } from 'react';
import { Icon } from '@iconify/react';

import HistoryCard from './HistoryCard';
import ScrollFade from '../ScrollFade';
import axios from 'axios';
import { toast } from 'react-toastify';
import { useAuth } from '@/app/context/authContext';
import { useHistory } from '@/app/context/HistoryContext';
import { useLoading } from '@/app/context/loadingContext';
import { addToUrl } from '@/app/lib/clientUtils';
import { isListeningSourceId } from '@/app/lib/helpers';
import { isWeeklySourceId } from '@/app/lib/weekly';
import { useGeneralState } from '@/app/context/generalStateContext';

const HistorySkeletonRow = () => (
	/* Concentric skeleton: outer 20px, padding 8px -> artwork & actions 12px */
	<div
		aria-hidden='true'
		className='flex items-center justify-between gap-3 rounded-[20px] bg-surface-subtle p-2'>
		<div className='flex min-w-0 flex-1 items-center gap-3'>
			<div className='h-12 w-12 shrink-0 rounded-[12px] bg-line/[0.08] animate-pulse' />
			<div className='flex min-w-0 flex-1 flex-col gap-2'>
				<div className='h-3.5 w-3/4 rounded-[4px] bg-line/[0.1] animate-pulse' />
				<div className='h-3 w-1/2 rounded-[4px] bg-line/[0.06] animate-pulse' />
			</div>
		</div>
		<div className='flex shrink-0 items-center gap-2'>
			<div className='h-8 w-16 rounded-[12px] bg-line/[0.08] animate-pulse' />
			<div className='h-8 w-8 rounded-[12px] bg-line/[0.06] animate-pulse' />
			<div className='h-8 w-8 rounded-[12px] bg-line/[0.06] animate-pulse' />
		</div>
	</div>
);

const History = () => {
	const { user, isGuest, isAuthHydrated, exitGuestMode, finishBootTask } =
		useAuth();
	const { history, setHistory } = useHistory();
	const [isRetrying, setIsRetrying] = useState(false);
	const [isLoadingHistory, setIsLoadingHistory] = useState(false);
	const { setLoading, setLoadingMessage } = useLoading();
	const { setPlayListData } = useGeneralState();

	useEffect(() => {
		getHistory();
	}, [user]);

	async function getHistory() {
		if (!user) {
			setIsLoadingHistory(false);
			return;
		}

		setIsLoadingHistory(true);
		try {
			const response = await axios.get(`api/users/${user.user_id}/history`);
			const data = response?.data?.message
				?.map(
					({
						text,
						lastUsed,
						kind,
						sourcePlaylist,
						generatedPlaylists,
					}: {
						text: string;
						lastUsed: string;
						kind?: 'artist' | 'playlist';
						sourcePlaylist?: {
							id: string;
							name: string;
							imageUrl?: string | null;
							totalTracks?: number | null;
						};
						generatedPlaylists?: any[];
					}) => ({
						text,
						lastUsed: new Date(lastUsed),
						kind,
						sourcePlaylist,
						generatedPlaylists,
					}),
				)
				?.sort(
					(
						a: {
							text: string;
							lastUsed: Date;
							sourcePlaylist?: { id: string };
						},
						b: {
							text: string;
							lastUsed: Date;
							sourcePlaylist?: { id: string };
						},
					) => {
						const aId = a.sourcePlaylist?.id ?? a.text;
						const bId = b.sourcePlaylist?.id ?? b.text;
						const aPinned = isWeeklySourceId(aId) || isListeningSourceId(aId);
						const bPinned = isWeeklySourceId(bId) || isListeningSourceId(bId);
						if (aPinned !== bPinned) return aPinned ? -1 : 1;
						return b.lastUsed.getTime() - a.lastUsed.getTime();
					},
				);

			setHistory(data ?? []);
		} catch (error) {
			console.error('[getHistory] Error:', error);
		} finally {
			setIsLoadingHistory(false);
			finishBootTask('history');
		}
	}

	const handleRetry = async (generatedPlaylistId: string) => {
		setIsRetrying(true);
		setLoading(true);
		setLoadingMessage('Retrying playlist generation...');

		try {
			const response = await axios.post('/api/playlist/retry', {
				generatedPlaylistId,
			});
			const retryId = response.data.generatedPlaylistId;

			await pollPendingGeneration(retryId);
		} catch (error) {
			console.error('Failed to retry playlist:', error);
			toast.error('Failed to retry playlist generation. Please try again.');
		} finally {
			setIsRetrying(false);
			setLoading(false);
			setLoadingMessage(null);
		}
	};

	const pollPendingGeneration = async (retryId: string) => {
		const userId = user?.user_id;
		if (!userId) return;

		while (true) {
			const { data } = await axios.post('/api/playlist/reconcile', {
				userId,
				generatedPlaylistId: retryId,
			});
			const currentStatus = data.status ?? data.active?.status;
			const waitCondition =
				(!currentStatus && !data.updated?.length) ||
				currentStatus === 'Running' ||
				currentStatus === 'Scheduled' ||
				currentStatus === 'Pending';

			if (waitCondition) {
				await new Promise((resolve) => setTimeout(resolve, 10000));
				continue;
			}

			const completed = data.updated?.find(
				(item: any) =>
					item.status === 'Completed' && item.output?.link && item.output?.name,
			);

			if (completed) {
				addToUrl('link', completed.output.link.split('/').at(-1) as string);
				setPlayListData({
					link: completed.output.link,
					name: completed.output.name,
				});
				await getHistory();
				toast.success('Playlist generated successfully!');
			}

			break;
		}
	};

	const showLoading = !isAuthHydrated || (Boolean(user) && isLoadingHistory);
	const items = history ?? [];

	return (
		/* Concentric panel: outer 32px, padding 12px -> inner rows & scroll viewport 20px */
		<section
			aria-label='Generation history'
			className='flex flex-col gap-3 rounded-[32px] bg-surface p-3 shadow-card dark:shadow-card-dark w-full min-h-0 max-h-[65dvh] lg:max-h-[calc(100dvh-104px)]'>
			<div className='flex items-center justify-between gap-2 px-2 pt-1 shrink-0'>
				<h2 className='flex items-center gap-2 text-t-md font-semibold text-ink'>
					<Icon
						icon='material-symbols:history-rounded'
						className='h-4 w-4 text-brand shrink-0'
					/>
					<span>Generation history</span>
				</h2>

				{user && !showLoading && items.length > 0 && (
					<span className='rounded-[8px] bg-brand/15 px-2 py-0.5 text-t-sm font-semibold text-brand tabular-nums'>
						{items.length}
					</span>
				)}
			</div>

			<ScrollFade
				orientation='vertical'
				fadeColor='surface'
				hideScrollbar
				className='flex-1 min-h-0 flex flex-col rounded-[20px]'
				scrollClassName='flex-1 min-h-0 max-h-[calc(65dvh-64px)] lg:max-h-[calc(100dvh-168px)]'
				contentClassName='flex flex-col gap-2 pb-1'>
				{showLoading ? (
					<div
						role='status'
						aria-label='Loading generation history'
						className='flex flex-col gap-2'>
						<HistorySkeletonRow />
						<HistorySkeletonRow />
						<HistorySkeletonRow />
						<HistorySkeletonRow />
					</div>
				) : !user ? (
					<div className='flex flex-col items-center justify-center gap-3 rounded-[20px] bg-surface-subtle p-8 text-center'>
						<span className='flex h-10 w-10 items-center justify-center rounded-[12px] bg-brand/15 text-brand'>
							<Icon
								icon='material-symbols:library-music-outline-rounded'
								className='h-5 w-5'
							/>
						</span>
						<div className='flex flex-col gap-1 max-w-xs'>
							<p className='text-t-md font-semibold text-ink'>
								{isGuest
									? 'Sign in to save history'
									: 'Your recent playlists live here'}
							</p>
							<p className='text-t-sm text-ink-muted'>
								Keep a list of every source playlist you generate from and reuse
								seed tracks in one click.
							</p>
						</div>
						{isGuest && (
							<button
								type='button'
								onClick={exitGuestMode}
								className='h-9 rounded-[12px] bg-brand px-4 text-t-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.97]'>
								Sign in with Google
							</button>
						)}
					</div>
				) : items.length > 0 ? (
					items.map(
						({ text, lastUsed, sourcePlaylist, generatedPlaylists }) => (
							<HistoryCard
								text={text}
								lastUsed={lastUsed}
								sourcePlaylist={sourcePlaylist}
								generatedPlaylists={generatedPlaylists}
								onRetry={handleRetry}
								isRetrying={isRetrying}
								key={sourcePlaylist?.id ?? text}
							/>
						),
					)
				) : (
					<div className='flex flex-col items-center justify-center gap-3 rounded-[20px] bg-surface-subtle p-8 text-center'>
						<span className='flex h-10 w-10 items-center justify-center rounded-[12px] bg-brand/15 text-brand'>
							<Icon
								icon='material-symbols:library-music-outline-rounded'
								className='h-5 w-5'
							/>
						</span>
						<div className='flex flex-col gap-1 max-w-xs'>
							<p className='text-t-md font-semibold text-ink'>
								No playlists yet
							</p>
							<p className='text-t-sm text-ink-muted'>
								Playlists you generate will appear here so you can reopen them
								or reuse your seed tracks anytime.
							</p>
						</div>
					</div>
				)}
			</ScrollFade>
		</section>
	);
};

export default History;
