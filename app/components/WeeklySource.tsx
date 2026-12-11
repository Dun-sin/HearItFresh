'use client';

import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Icon } from '@iconify/react';
import { toast } from 'react-toastify';

import { useAuth } from '@/app/context/authContext';
import { useInput } from '@/app/context/inputContext';
import { useOptions } from '@/app/context/optionsContext';
import { connectUrl } from '@/app/lib/clientUtils';
import {
	MAX_ACTIVE_WEEKLY_MIXES,
	buildWeeklyMixName,
	buildWeeklyOptionsKey,
} from '@/app/lib/weekly';

export type WeeklyMixItem = {
	id: string;
	optionsKey: string;
	name: string;
	enabled: boolean;
	pausedReason: string | null;
	consecutiveSkips: number;
	playlistId: string | null;
	playlistLink: string | null;
	lastRunAt: string | null;
	lastSkippedAt: string | null;
	createdAt: string;
	updatedAt: string;
};

type LoadState =
	| { status: 'loading' }
	| { status: 'error'; message: string }
	| { status: 'ready'; mixes: WeeklyMixItem[] };

type FirstRunState = 'generating' | 'failed' | 'stalled' | null;

const FIRST_RUN_POLL_MS = 5000;
const FIRST_RUN_STALE_MS = 15 * 60 * 1000;

const getFirstRunState = (mix: WeeklyMixItem): FirstRunState => {
	if (mix.lastRunAt || !mix.enabled || mix.pausedReason) return null;
	if (mix.lastSkippedAt) return 'failed';
	return Date.now() - new Date(mix.updatedAt).getTime() > FIRST_RUN_STALE_MS
		? 'stalled'
		: 'generating';
};

const formatUpdatedDate = (value: string) =>
	new Date(value).toLocaleDateString(undefined, {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
	});

const WeeklySource = () => {
	const { user, exitGuestMode } = useAuth();
	const { weeklyRefreshKey } = useInput();
	const {
		isNotPopularArtists,
		isDifferentSound,
		yearRange,
	} = useOptions();

	const [state, setState] = useState<LoadState>({ status: 'loading' });
	const [busyId, setBusyId] = useState<string | null>(null);

	const userId = user?.user_id;

	useEffect(() => {
		if (!userId) return;
		let cancelled = false;
		setState((prev) =>
			prev.status === 'ready' ? prev : { status: 'loading' },
		);

		axios
			.get('/api/weekly')
			.then(({ data }) => {
				if (!cancelled) {
					setState({ status: 'ready', mixes: data.mixes ?? [] });
				}
			})
			.catch((err) => {
				if (cancelled) return;
				setState({
					status: 'error',
					message:
						err?.response?.data?.error ||
						"Couldn't load your Weekly mixes. Please try again.",
				});
			});

		return () => {
			cancelled = true;
		};
	}, [userId, weeklyRefreshKey]);

	const mixes = state.status === 'ready' ? state.mixes : [];
	const generatingIds = mixes
		.filter((m) => getFirstRunState(m) === 'generating')
		.map((m) => m.id)
		.join(',');

	useEffect(() => {
		if (!userId || !generatingIds) return;
		let cancelled = false;
		const timer = setInterval(() => {
			axios
				.get('/api/weekly')
				.then(({ data }) => {
					if (!cancelled) {
						setState({ status: 'ready', mixes: data.mixes ?? [] });
					}
				})
				.catch((err) => {
					console.warn('[weekly] Failed to refresh mix status:', err);
				});
		}, FIRST_RUN_POLL_MS);
		return () => {
			cancelled = true;
			clearInterval(timer);
		};
	}, [userId, generatingIds]);

	const previousFirstRun = useRef(new Map<string, FirstRunState>());
	useEffect(() => {
		if (state.status !== 'ready') return;
		const previous = previousFirstRun.current;
		for (const mix of state.mixes) {
			if (previous.get(mix.id) !== 'generating') continue;
			if (mix.lastRunAt) {
				toast.success(`"${mix.name}" is ready in your Spotify library.`);
			} else if (mix.lastSkippedAt) {
				toast.info(
					`Couldn't make "${mix.name}" yet. We'll try again on Monday.`,
				);
			}
		}
		previousFirstRun.current = new Map(
			state.mixes.map((m) => [m.id, getFirstRunState(m)]),
		);
	}, [state]);

	if (!userId) {
		return (
			<div className='flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[20px] bg-surface-subtle p-3'>
				<p className='px-1 text-t-sm text-ink-muted'>
					Sign in to create self-updating Weekly mixes that refresh every Monday
					in your Spotify library.
				</p>
				<button
					type='button'
					onClick={exitGuestMode}
					className='h-9 shrink-0 rounded-[12px] bg-brand px-4 text-t-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.98]'>
					Sign in
				</button>
			</div>
		);
	}

	const currentIdentity = {
		isNotPopular: isNotPopularArtists,
		isDifferentSound,
		artist: null,
		yearRange,
	};
	const draftName = buildWeeklyMixName(currentIdentity);
	const draftKey = buildWeeklyOptionsKey(currentIdentity);

	const activeCount = mixes.filter((m) => m.enabled).length;
	const alreadyExists = mixes.some((m) => m.optionsKey === draftKey);
	const atActiveCap = activeCount >= MAX_ACTIVE_WEEKLY_MIXES;
	const needsReconnect = mixes.some(
		(m) => m.pausedReason === 'reconnect_required',
	);

	const handleToggle = async (mix: WeeklyMixItem) => {
		if (busyId) return;
		const nextEnabled = !mix.enabled;
		if (nextEnabled && activeCount >= MAX_ACTIVE_WEEKLY_MIXES) {
			toast.info(
				`You can have up to ${MAX_ACTIVE_WEEKLY_MIXES} active Weekly mixes at a time. Turn one off first.`,
			);
			return;
		}
		setBusyId(mix.id);
		try {
			const { data } = await axios.patch(`/api/weekly/${mix.id}`, {
				enabled: nextEnabled,
			});
			setState((prev) =>
				prev.status === 'ready'
					? {
							status: 'ready',
							mixes: prev.mixes.map((m) => (m.id === mix.id ? data.mix : m)),
						}
					: prev,
			);
		} catch (err: any) {
			toast.error(
				err?.response?.data?.error || 'Failed to update Weekly mix.',
			);
		} finally {
			setBusyId(null);
		}
	};

	const handleDelete = async (mix: WeeklyMixItem) => {
		if (busyId) return;
		setBusyId(mix.id);
		try {
			await axios.delete(`/api/weekly/${mix.id}`);
			setState((prev) =>
				prev.status === 'ready'
					? {
							status: 'ready',
							mixes: prev.mixes.filter((m) => m.id !== mix.id),
						}
					: prev,
			);
			toast.success(`Removed "${mix.name}"`);
		} catch (err: any) {
			toast.error(
				err?.response?.data?.error || 'Failed to delete Weekly mix.',
			);
		} finally {
			setBusyId(null);
		}
	};

	return (
		<div className='flex flex-col gap-3'>
			{needsReconnect && (
				<div
					role='alert'
					className='flex flex-wrap items-center justify-between gap-2 rounded-[20px] bg-blocked/10 px-3 py-2.5 text-t-sm text-blocked'>
					<span className='flex items-center gap-2 font-medium'>
						<Icon
							icon='material-symbols:error-outline-rounded'
							className='h-4 w-4 shrink-0'
						/>
						Your Spotify connection expired — reconnect to resume your Weekly
						mixes.
					</span>
					<a
						href={connectUrl('spotify', userId)}
						className='inline-flex h-7 items-center rounded-[10px] bg-surface px-3 text-t-sm font-semibold text-ink transition-colors hover:text-brand'>
						Reconnect Spotify
					</a>
				</div>
			)}

			{/* Draft preview driven by the Options card below */}
			<div className='flex items-center justify-between gap-3 rounded-[20px] bg-surface-subtle p-3'>
				<div className='flex items-center gap-2.5 min-w-0'>
					<span className='flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-brand/15 text-brand'>
						<Icon
							icon='material-symbols:event-repeat-rounded'
							className='h-4 w-4'
						/>
					</span>
					<div className='min-w-0'>
						<p className='text-t-md font-semibold text-ink truncate'>
							{draftName}
						</p>
						<p className='text-t-sm text-ink-muted'>
							{alreadyExists
								? 'Already saved below — toggle it on or tweak Options for another.'
								: atActiveCap
									? `Limit reached (${MAX_ACTIVE_WEEKLY_MIXES} active) — turn one off below to save another.`
									: 'Refreshes every Monday from your top listens. Week 1 generates on save.'}
						</p>
					</div>
				</div>

				<span className='shrink-0 rounded-[8px] bg-surface px-2 py-0.5 text-t-sm font-semibold text-ink-muted tabular-nums'>
					{activeCount} / {MAX_ACTIVE_WEEKLY_MIXES} active
				</span>
			</div>

			{state.status === 'loading' && (
				<div className='rounded-[20px] bg-surface-subtle px-4 py-3 text-t-sm text-ink-muted'>
					Loading your Weekly mixes…
				</div>
			)}

			{state.status === 'error' && (
				<div
					role='alert'
					className='flex items-center gap-2 rounded-[20px] bg-blocked/10 px-4 py-3 text-t-sm font-medium text-blocked'>
					<Icon
						icon='material-symbols:error-outline-rounded'
						className='h-4 w-4 shrink-0'
					/>
					<span>{state.message}</span>
				</div>
			)}

			{state.status === 'ready' && mixes.length > 0 && (
				<div className='flex flex-col gap-2 rounded-[20px] bg-surface-subtle p-2'>
					<div className='flex items-center justify-between px-2 pt-1'>
						<h3 className='text-t-sm font-semibold text-ink-muted'>
							Your weekly mixes
						</h3>
					</div>

					<div className='flex flex-col gap-2'>
						{mixes.map((mix) => {
							const isBusy = busyId === mix.id;
							const firstRun = getFirstRunState(mix);
							const statusText =
								mix.pausedReason === 'reconnect_required'
									? 'Paused · Reconnect Spotify'
									: mix.pausedReason === 'inactive'
										? 'Auto-paused after 10 quiet weeks'
										: !mix.enabled
											? 'Paused'
											: mix.lastRunAt
												? `Last updated: ${formatUpdatedDate(mix.lastRunAt)}`
												: firstRun === 'failed'
													? "Couldn't make your first mix · Trying again Monday"
													: firstRun === 'stalled'
														? 'Still working on your first mix · Check back later'
														: 'Generating your first mix…';

							return (
								<div
									key={mix.id}
									className='flex items-center justify-between gap-3 rounded-[12px] bg-surface p-2.5 ring-1 ring-inset ring-line/[0.06]'>
									<div className='min-w-0 flex-1 flex flex-col gap-0.5'>
										<span className='text-t-md font-medium text-ink truncate'>
											{mix.name}
										</span>
										<div className='flex flex-wrap items-center gap-2 text-t-sm text-ink-muted'>
											<span
												aria-live='polite'
												className={`inline-flex items-center gap-1 ${
													mix.pausedReason === 'reconnect_required'
														? 'text-blocked font-medium'
														: ''
												}`}>
												{firstRun === 'generating' && (
													<Icon
														icon='mdi:loading'
														className='h-3.5 w-3.5 animate-spin'
													/>
												)}
												{statusText}
											</span>
											{mix.playlistLink && (
												<>
													<span aria-hidden='true' className='text-ink-faint'>
														·
													</span>
													<a
														href={mix.playlistLink}
														target='_blank'
														rel='noopener noreferrer'
														className='inline-flex items-center gap-0.5 font-medium text-brand hover:underline'>
														<span>Spotify</span>
														<Icon
															icon='material-symbols:open-in-new-rounded'
															className='h-3 w-3'
														/>
													</a>
												</>
											)}
										</div>
									</div>

									<div className='flex shrink-0 items-center gap-2'>
										<button
											type='button'
											role='switch'
											aria-checked={mix.enabled}
											aria-label={`${mix.enabled ? 'Disable' : 'Enable'} ${mix.name}`}
											disabled={isBusy}
											onClick={() => handleToggle(mix)}
											className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${
												mix.enabled ? 'bg-brand' : 'bg-ink-faint/40'
											}`}>
											<span
												className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-150 ease-ease-out-expo ${
													mix.enabled ? 'translate-x-4' : 'translate-x-0'
												}`}
											/>
										</button>

										<button
											type='button'
											disabled={isBusy}
											onClick={() => handleDelete(mix)}
											aria-label={`Delete ${mix.name}`}
											title='Delete weekly mix'
											className='flex h-7 w-7 items-center justify-center rounded-[8px] text-ink-muted transition-colors duration-150 hover:bg-blocked/10 hover:text-blocked active:scale-95 disabled:opacity-40'>
											<Icon
												icon='material-symbols:delete-outline-rounded'
												className='h-4 w-4'
											/>
										</button>
									</div>
								</div>
							);
						})}
					</div>
				</div>
			)}
		</div>
	);
};

export default WeeklySource;
