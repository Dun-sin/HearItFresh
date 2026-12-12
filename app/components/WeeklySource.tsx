'use client';

import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Icon } from '@iconify/react';
import { toast } from 'react-toastify';

import { useAuth } from '@/app/context/authContext';
import { useInput } from '@/app/context/inputContext';
import { useOptions } from '@/app/context/optionsContext';
import { connectUrl } from '@/app/lib/clientUtils';
import { hasYearRange } from '@/app/lib/releaseYear/range';
import { openOptionsCard } from './Options';
import {
	MAX_ACTIVE_WEEKLY_MIXES,
	MAX_SAVED_WEEKLY_MIXES,
	buildWeeklyGenerationOptions,
	buildWeeklyMixName,
	buildWeeklyOptionLabels,
	buildWeeklyOptionsKey,
	describeWeeklySettings,
	sameWeeklySettings,
	storedGenerationOptions,
	weeklyManualRunAvailableAt,
	weeklyManualRunProgress,
	weeklySettingsModeOf,
	type StoredWeeklyOptions,
	type WeeklyRunProgress,
	type WeeklySettingsMode,
} from '@/app/lib/weekly';
import { RunWeeklyMixPrompt, settingsSummary } from './WeeklyMixPrompts';
import {
	browserTimezone,
	formatWeeklyRunDate,
	localWeekday,
	nextWeeklyRunAt,
	weekdayName,
} from '@/app/lib/weekly/schedule';

export type WeeklyMixItem = {
	id: string;
	optionsKey: string;
	name: string;
	options: StoredWeeklyOptions | null;
	enabled: boolean;
	pausedReason: string | null;
	consecutiveSkips: number;
	playlistId: string | null;
	playlistLink: string | null;
	lastRunAt: string | null;
	lastSkippedAt: string | null;
	refreshDay: number;
	timezone: string;
	nextRunAt: string | null;
	manualRunAt: string | null;
	createdAt: string;
	updatedAt: string;
};

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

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
	const {
		weeklyRefreshKey,
		editingWeeklyMix,
		setEditingWeeklyMix,
		setWeeklyCreateBlock,
	} = useInput();
	const {
		isNotPopularArtists,
		isDifferentSound,
		yearRange,
		themeFilters,
		paceMix,
		soundMix,
		ignoreGenre,
		applyWorkspaceOptions,
	} = useOptions();

	const [state, setState] = useState<LoadState>({ status: 'loading' });
	const [busyId, setBusyId] = useState<string | null>(null);

	const userId = user?.user_id;

	const editingRef = useRef(editingWeeklyMix);
	editingRef.current = editingWeeklyMix;
	const applyWorkspaceOptionsRef = useRef(applyWorkspaceOptions);
	applyWorkspaceOptionsRef.current = applyWorkspaceOptions;

	// leaving the Weekly tab mid-edit must not strand the mix's options in the workspace
	useEffect(
		() => () => {
			const edit = editingRef.current;
			if (!edit) return;
			applyWorkspaceOptionsRef.current(edit.restore);
			setEditingWeeklyMix(null);
		},
		[setEditingWeeklyMix],
	);

	const startEdit = (mix: WeeklyMixItem) => {
		const gen = storedGenerationOptions(mix.options);
		setEditingWeeklyMix((prev) => ({
			id: mix.id,
			refreshDay: mix.refreshDay,
			settingsMode: weeklySettingsModeOf(mix.options),
			useCurrentSettings: false,
			restore: prev?.restore ?? {
				isNotPopular: isNotPopularArtists,
				isDifferentSound,
				yearRange,
			},
		}));
		applyWorkspaceOptions({
			isNotPopular: gen.isNotPopular,
			isDifferentSound: Boolean(gen.isDifferentSound),
			yearRange: gen.yearRange ?? {},
		});
	};

	const cancelEdit = () => {
		if (!editingWeeklyMix) return;
		applyWorkspaceOptions(editingWeeklyMix.restore);
		setEditingWeeklyMix(null);
	};

	const setEditMode = (settingsMode: WeeklySettingsMode) =>
		setEditingWeeklyMix((prev) =>
			prev ? { ...prev, settingsMode, useCurrentSettings: false } : prev,
		);

	const setEditDay = (refreshDay: number) =>
		setEditingWeeklyMix((prev) => (prev ? { ...prev, refreshDay } : prev));

	const setUseCurrentSettings = (useCurrentSettings: boolean) =>
		setEditingWeeklyMix((prev) =>
			prev ? { ...prev, useCurrentSettings } : prev,
		);

	const [savingEdit, setSavingEdit] = useState(false);
	const [runPromptId, setRunPromptId] = useState<string | null>(null);
	const [startingRun, setStartingRun] = useState(false);

	const startRun = async (id: string) => {
		if (startingRun) return;
		setStartingRun(true);
		try {
			const { data } = await axios.post(`/api/weekly/${id}/run`);
			setState((prev) =>
				prev.status === 'ready'
					? {
							status: 'ready',
							mixes: prev.mixes.map((m) =>
								m.id === id ? { ...m, ...data.mix } : m,
							),
						}
					: prev,
			);
			setRunPromptId(null);
		} catch (err: any) {
			toast.error(
				err?.response?.data?.error || 'Could not update the Weekly mix.',
			);
		} finally {
			setStartingRun(false);
		}
	};

	const saveEdit = async () => {
		const edit = editingWeeklyMix;
		if (!edit || savingEdit) return;
		setSavingEdit(true);
		try {
			const { data } = await axios.patch(`/api/weekly/${edit.id}`, {
				refreshDay: edit.refreshDay,
				timezone: browserTimezone(),
				options: {
					isNotPopular: isNotPopularArtists,
					isDifferentSound: isDifferentSound || undefined,
					yearRange: hasYearRange(yearRange) ? yearRange : undefined,
				},
				settingsMode: edit.settingsMode,
				...(edit.settingsMode === 'snapshot' && edit.useCurrentSettings
					? {
							snapshot: {
								ignoreGenre: ignoreGenre || undefined,
								themeFilters,
								paceMix: paceMix ?? undefined,
								soundMix: isDifferentSound
									? undefined
									: (soundMix ?? undefined),
							},
						}
					: {}),
			});
			setState((prev) =>
				prev.status === 'ready'
					? {
							status: 'ready',
							mixes: prev.mixes.map((m) => (m.id === edit.id ? data.mix : m)),
						}
					: prev,
			);
			applyWorkspaceOptions(edit.restore);
			setEditingWeeklyMix(null);
			const saved = data.mix as WeeklyMixItem;
			toast.success(
				saved.enabled && saved.nextRunAt
					? `Changes saved. Next update: ${formatWeeklyRunDate(saved.nextRunAt, saved.timezone)}.`
					: 'Changes saved.',
			);
		} catch (err: any) {
			toast.error(err?.response?.data?.error || 'Could not save your changes.');
		} finally {
			setSavingEdit(false);
		}
	};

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
		.filter(
			(m) =>
				getFirstRunState(m) === 'generating' ||
				weeklyManualRunProgress(m) === 'running',
		)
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
	const previousManualRun = useRef(new Map<string, WeeklyRunProgress>());
	useEffect(() => {
		if (state.status !== 'ready') return;
		const previous = previousFirstRun.current;
		const previousManual = previousManualRun.current;
		for (const mix of state.mixes) {
			if (
				previousManual.get(mix.id) === 'running' &&
				weeklyManualRunProgress(mix) === null &&
				mix.enabled
			) {
				const requested = new Date(mix.manualRunAt ?? 0).getTime();
				if (mix.lastRunAt && new Date(mix.lastRunAt).getTime() >= requested) {
					toast.success(`"${mix.name}" is updated in your Spotify library.`);
				} else {
					toast.error(
						`Couldn't update "${mix.name}". You can try again tomorrow, or it updates on its own ${
							mix.nextRunAt
								? formatWeeklyRunDate(mix.nextRunAt, mix.timezone)
								: weekdayName(mix.refreshDay)
						}.`,
					);
				}
			}
			if (previous.get(mix.id) !== 'generating') continue;
			if (mix.lastRunAt) {
				toast.success(`"${mix.name}" is ready in your Spotify library.`);
			} else if (mix.lastSkippedAt) {
				toast.info(
					`Couldn't make "${mix.name}" yet. We'll try again on ${
						mix.nextRunAt
							? formatWeeklyRunDate(mix.nextRunAt, mix.timezone)
							: weekdayName(mix.refreshDay)
					}.`,
				);
			}
		}
		previousFirstRun.current = new Map(
			state.mixes.map((m) => [m.id, getFirstRunState(m)]),
		);
		previousManualRun.current = new Map(
			state.mixes.map((m) => [m.id, weeklyManualRunProgress(m)]),
		);
	}, [state]);

	const currentIdentity = {
		isNotPopular: isNotPopularArtists,
		isDifferentSound,
		artist: null,
		yearRange,
	};
	const draftName = buildWeeklyMixName(currentIdentity);
	const draftOptionLabels = buildWeeklyOptionLabels(currentIdentity);
	const draftKey = buildWeeklyOptionsKey(currentIdentity);

	const activeCount = mixes.filter((m) => m.enabled).length;
	const alreadyExists = mixes.some(
		(m) => m.optionsKey === draftKey && m.id !== editingWeeklyMix?.id,
	);
	const atActiveCap = activeCount >= MAX_ACTIVE_WEEKLY_MIXES;
	const createBlock =
		state.status !== 'ready'
			? null
			: alreadyExists
				? 'exists'
				: atActiveCap
					? 'active-cap'
					: mixes.length >= MAX_SAVED_WEEKLY_MIXES
						? 'saved-cap'
						: null;

	useEffect(() => {
		setWeeklyCreateBlock(createBlock);
	}, [createBlock, setWeeklyCreateBlock]);
	useEffect(() => () => setWeeklyCreateBlock(null), [setWeeklyCreateBlock]);

	if (!userId) {
		return (
			<div className='flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[20px] bg-surface-subtle p-3'>
				<p className='px-1 text-t-sm text-ink-muted'>
					Sign in to create self-updating Weekly mixes that refresh every week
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

	const runPromptMix = runPromptId
		? mixes.find((m) => m.id === runPromptId && m.enabled)
		: undefined;
	let runPromptNextUpdate = '';
	if (runPromptMix) {
		const after = formatWeeklyRunDate(
			nextWeeklyRunAt({
				refreshDay: runPromptMix.refreshDay,
				timezone: runPromptMix.timezone,
				lastRunAt: new Date(),
			}),
			runPromptMix.timezone,
		);
		const before = runPromptMix.nextRunAt
			? formatWeeklyRunDate(runPromptMix.nextRunAt, runPromptMix.timezone)
			: null;
		runPromptNextUpdate =
			before && before !== after ? `${after}, instead of ${before}` : after;
	}
	const editingMix = editingWeeklyMix
		? mixes.find((m) => m.id === editingWeeklyMix.id)
		: undefined;
	const currentSettings = buildWeeklyGenerationOptions({
		isDifferentSound,
		themeFilters,
		paceMix: paceMix ?? undefined,
		soundMix: soundMix ?? undefined,
		ignoreGenre,
	});
	const savedSettings = storedGenerationOptions(editingMix?.options);
	const currentSummary = settingsSummary(describeWeeklySettings(currentSettings));
	const savedSummary = settingsSummary(describeWeeklySettings(savedSettings));
	const settingsDiffer = !sameWeeklySettings(currentSettings, savedSettings);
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
			if (editingWeeklyMix?.id === mix.id) cancelEdit();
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

	const editTimezone = browserTimezone();
	const previewNextRunAt =
		editingWeeklyMix && editingMix?.enabled
			? editingWeeklyMix.refreshDay === editingMix.refreshDay &&
				editTimezone === editingMix.timezone &&
				editingMix.nextRunAt
				? editingMix.nextRunAt
				: nextWeeklyRunAt({
						refreshDay: editingWeeklyMix.refreshDay,
						timezone: editTimezone,
						lastRunAt: editingMix.lastRunAt,
					})
			: null;

	const hasChanges =
		Boolean(editingWeeklyMix && editingMix) &&
		(draftKey !== editingMix?.optionsKey ||
			editingWeeklyMix?.refreshDay !== editingMix?.refreshDay ||
			editingWeeklyMix?.settingsMode !==
				weeklySettingsModeOf(editingMix?.options) ||
			(editingWeeklyMix?.settingsMode === 'snapshot' &&
				editingWeeklyMix.useCurrentSettings &&
				settingsDiffer));

	const editForm = editingWeeklyMix && (
		<div className='animate-panel-enter border-t border-line/[0.08]'>
			<div className='flex flex-col gap-5 px-2.5 py-3'>
				<section aria-labelledby='weekly-edit-options' className='flex flex-col gap-2'>
					<div className='flex items-center justify-between gap-3'>
						<h4 id='weekly-edit-options' className='text-t-sm font-semibold text-ink'>
							Options
						</h4>
						<button
							type='button'
							onClick={openOptionsCard}
							className='inline-flex items-center gap-1 rounded-[8px] text-t-sm font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60'>
							Change options
							<Icon
								icon='material-symbols:arrow-downward-rounded'
								className='h-3.5 w-3.5'
							/>
						</button>
					</div>
					<div className='flex flex-wrap items-center gap-1'>
						{draftOptionLabels.length > 0 ? (
							draftOptionLabels.map((label) => (
								<span
									key={label}
									className='rounded-[8px] bg-brand/15 px-2 py-0.5 text-t-sm font-medium text-brand'>
									{label}
								</span>
							))
						) : (
							<span className='text-t-sm text-ink-muted'>
								None, just your top listens
							</span>
						)}
					</div>
					{alreadyExists && (
						<p role='alert' className='text-t-sm font-medium text-blocked'>
							Another of your mixes already uses these options. Change them to
							save.
						</p>
					)}
				</section>

				<section aria-labelledby='weekly-edit-day' className='flex flex-col gap-2'>
					<div className='flex flex-col gap-0.5'>
						<h4 id='weekly-edit-day' className='text-t-sm font-semibold text-ink'>
							Update day
						</h4>
						<p className='text-t-sm text-ink-muted'>
							Your playlist refreshes on this day each week, around 6am your
							time.
						</p>
					</div>
					<div
						role='radiogroup'
						aria-labelledby='weekly-edit-day'
						className='grid grid-cols-7 gap-1 rounded-[16px] bg-surface-subtle p-1'>
						{WEEK_ORDER.map((day) => {
							const selected = editingWeeklyMix.refreshDay === day;
							return (
								<button
									key={day}
									type='button'
									role='radio'
									aria-checked={selected}
									aria-label={weekdayName(day)}
									onClick={() => setEditDay(day)}
									className={`flex h-9 items-center justify-center rounded-[12px] text-t-sm font-semibold transition-[background-color,color,transform] duration-150 ease-ease-out-expo active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${
										selected
											? 'bg-surface text-ink shadow-sm'
											: 'text-ink-muted hover:text-ink'
									}`}>
									{weekdayName(day, 'short')}
								</button>
							);
						})}
					</div>
				</section>

				<section aria-labelledby='weekly-edit-settings' className='flex flex-col gap-2'>
					<div className='flex flex-col gap-0.5'>
						<h4 id='weekly-edit-settings' className='text-t-sm font-semibold text-ink'>
							Settings
						</h4>
						<p id='weekly-edit-settings-question' className='text-t-sm text-ink-muted'>
							When you change your Settings, should this mix change too?
						</p>
					</div>
					<div
						role='radiogroup'
						aria-labelledby='weekly-edit-settings-question'
						className='grid grid-cols-2 gap-1 rounded-[16px] bg-surface-subtle p-1'>
						{(
							[
								{ mode: 'follow', label: 'Yes, follow them' },
								{ mode: 'snapshot', label: 'No, keep it as is' },
							] as const
						).map(({ mode, label }) => {
							const selected = editingWeeklyMix.settingsMode === mode;
							return (
								<button
									key={mode}
									type='button'
									role='radio'
									aria-checked={selected}
									onClick={() => setEditMode(mode)}
									className={`flex h-9 items-center justify-center rounded-[12px] px-2 text-t-sm font-semibold transition-[background-color,color,transform] duration-150 ease-ease-out-expo active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${
										selected
											? 'bg-surface text-ink shadow-sm'
											: 'text-ink-muted hover:text-ink'
									}`}>
									{label}
								</button>
							);
						})}
					</div>
					<div className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1'>
						<p className='text-t-sm text-ink-muted'>
							{editingWeeklyMix.settingsMode === 'follow'
								? `Right now that's ${currentSummary}.`
								: editingWeeklyMix.useCurrentSettings
									? `Will save your current Settings: ${currentSummary}.`
									: `Saved with this mix: ${savedSummary}.${settingsDiffer ? '' : ' Same as your Settings now.'}`}
						</p>
						{editingWeeklyMix.settingsMode === 'snapshot' &&
							(settingsDiffer || editingWeeklyMix.useCurrentSettings) && (
								<button
									type='button'
									onClick={() =>
										setUseCurrentSettings(!editingWeeklyMix.useCurrentSettings)
									}
									className='rounded-[8px] text-t-sm font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60'>
									{editingWeeklyMix.useCurrentSettings
										? 'Keep the saved ones'
										: 'Use my current Settings'}
								</button>
							)}
					</div>
				</section>
			</div>

			<div className='flex flex-wrap items-center justify-between gap-2 border-t border-line/[0.08] px-2.5 py-2.5'>
				<p aria-live='polite' className='text-t-sm text-ink-muted'>
					{!hasChanges
						? 'No changes yet.'
						: previewNextRunAt
							? `Next update: ${formatWeeklyRunDate(previewNextRunAt, editTimezone)}.`
							: `Updates every ${weekdayName(editingWeeklyMix.refreshDay)} once it's on.`}
				</p>
				<div className='flex gap-2'>
					<button
						type='button'
						onClick={cancelEdit}
						disabled={savingEdit}
						className='h-9 rounded-[12px] bg-surface-subtle px-4 text-t-sm font-semibold text-ink transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-surface-elevated active:scale-[0.98] disabled:opacity-50'>
						Cancel
					</button>
					<button
						type='button'
						onClick={saveEdit}
						disabled={!hasChanges || savingEdit || alreadyExists}
						className='h-9 rounded-[12px] bg-brand px-4 text-t-sm font-semibold text-white transition-[background-color,transform,opacity] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-brand disabled:active:scale-100'>
						{savingEdit ? 'Saving…' : 'Save changes'}
					</button>
				</div>
			</div>
		</div>
	);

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

			{!editingWeeklyMix && (
				<section
					aria-labelledby='weekly-create-heading'
					className='flex flex-col gap-2 rounded-[20px] bg-surface-subtle p-2'>
					<div className='flex items-center justify-between gap-3 px-2 pt-1'>
						<h3
							id='weekly-create-heading'
							className='text-t-sm font-semibold text-ink-muted'>
							Create a weekly mix
						</h3>
						<span className='text-t-sm font-semibold text-ink-muted tabular-nums'>
							{activeCount} / {MAX_ACTIVE_WEEKLY_MIXES} active
						</span>
					</div>

					<div
						className={`flex items-start gap-2.5 rounded-[12px] p-2.5 ring-1 ring-inset ring-line/[0.06] ${
							createBlock ? 'bg-surface/60' : 'bg-surface'
						}`}>
						<span
							className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] ${
								createBlock ? 'bg-surface text-ink-muted' : 'bg-brand/15 text-brand'
							}`}>
							<Icon
								icon={
									createBlock
										? 'material-symbols:event-repeat-rounded'
										: 'material-symbols:add-rounded'
								}
								className='h-4 w-4'
							/>
						</span>
						<div className='min-w-0 flex flex-1 flex-col gap-0.5'>
							<p
								className={`text-t-md font-medium truncate ${
									createBlock ? 'text-ink-muted' : 'text-ink'
								}`}>
								{draftName}
							</p>
							<p aria-live='polite' className='text-t-sm text-ink-muted'>
								{createBlock === 'exists'
									? "You already have this mix. Change your options to create a different one."
									: createBlock === 'active-cap'
										? `You have ${MAX_ACTIVE_WEEKLY_MIXES} active mixes. Turn one off below to create another.`
										: createBlock === 'saved-cap'
											? `You've saved ${MAX_SAVED_WEEKLY_MIXES} mixes. Delete one below to create another.`
											: `Refreshes every ${weekdayName(localWeekday(Date.now(), browserTimezone()))} from your top listens. The first one is made as soon as you create it.`}
							</p>
							{createBlock === 'exists' && (
								<button
									type='button'
									onClick={openOptionsCard}
									className='mt-1 inline-flex w-fit items-center gap-1 rounded-[8px] text-t-sm font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60'>
									Change options
									<Icon
										icon='material-symbols:arrow-downward-rounded'
										className='h-3.5 w-3.5'
									/>
								</button>
							)}
						</div>
					</div>
				</section>
			)}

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
							const isEditing = editingWeeklyMix?.id === mix.id;
							const firstRun = getFirstRunState(mix);
							const manualRun = weeklyManualRunProgress(mix);
							const runAvailableAt = weeklyManualRunAvailableAt(mix.manualRunAt);
							const runBlockedReason =
								firstRun === 'generating'
									? 'Your first mix is still being made'
									: manualRun === 'running'
										? 'Updating now'
										: runAvailableAt
											? `You can update this by hand again ${runAvailableAt.toLocaleString(
													undefined,
													{ weekday: 'short', hour: 'numeric', minute: '2-digit' },
												)}`
											: null;
							const statusText =
								mix.pausedReason === 'reconnect_required'
									? 'Paused · Reconnect Spotify'
									: mix.pausedReason === 'inactive'
										? 'Auto-paused after 10 quiet weeks'
										: !mix.enabled
											? 'Paused'
											: manualRun === 'running'
												? 'Updating now…'
												: manualRun === 'stalled'
													? 'Still updating · Check back later'
													: mix.lastRunAt
														? `Last updated: ${formatUpdatedDate(mix.lastRunAt)}${
																mix.nextRunAt
																	? ` · Next: ${formatWeeklyRunDate(mix.nextRunAt, mix.timezone)}`
																	: ''
															}`
														: firstRun === 'failed'
															? `Couldn't make your first mix · Trying again ${
																	mix.nextRunAt
																		? formatWeeklyRunDate(mix.nextRunAt, mix.timezone)
																		: weekdayName(mix.refreshDay)
																}`
															: firstRun === 'stalled'
																? 'Still working on your first mix · Check back later'
																: 'Generating your first mix…';

							return (
								<div
									key={mix.id}
									className={`rounded-[12px] bg-surface ring-1 ring-inset ${
										isEditing ? 'ring-brand/60' : 'ring-line/[0.06]'
									}`}>
									<div className='flex items-center justify-between gap-3 p-2.5'>
										<div className='min-w-0 flex-1 flex flex-col gap-0.5'>
											<span className='text-t-md font-medium text-ink truncate'>
												{isEditing ? draftName : mix.name}
											</span>
											<div className='flex flex-wrap items-center gap-2 text-t-sm text-ink-muted'>
												<span
													aria-live='polite'
													className={`inline-flex items-center gap-1 ${
														mix.pausedReason === 'reconnect_required'
															? 'text-blocked font-medium'
															: ''
													}`}>
													{(firstRun === 'generating' || manualRun === 'running') && (
														<Icon
															icon='mdi:loading'
															className='h-3.5 w-3.5 animate-spin'
														/>
													)}
													{statusText}
												</span>
												{!isEditing && (
													<>
														<span aria-hidden='true' className='text-ink-faint'>
															·
														</span>
														<span>
															{weeklySettingsModeOf(mix.options) === 'snapshot'
																? 'Keeps saved Settings'
																: 'Follows your Settings'}
														</span>
													</>
												)}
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
	
										{!isEditing && (
											<div className='flex shrink-0 items-center gap-2'>
												{mix.enabled && (
													<button
														type='button'
														disabled={isBusy}
														aria-disabled={runBlockedReason !== null}
														onClick={() =>
															runBlockedReason
																? toast.info(`${runBlockedReason}.`)
																: setRunPromptId(mix.id)
														}
														aria-label={`Update ${mix.name} now`}
														title={runBlockedReason ?? 'Update now'}
														className='flex h-7 w-7 items-center justify-center rounded-[8px] text-ink-muted transition-colors duration-150 hover:bg-brand/10 hover:text-brand active:scale-95 disabled:opacity-40 aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-ink-muted'>
														<Icon
															icon='material-symbols:refresh-rounded'
															className='h-4 w-4'
														/>
													</button>
												)}

												<button
													type='button'
													disabled={isBusy}
													onClick={() => startEdit(mix)}
													aria-label={`Edit ${mix.name}`}
													title='Edit weekly mix'
													className='flex h-7 w-7 items-center justify-center rounded-[8px] text-ink-muted transition-colors duration-150 hover:bg-brand/10 hover:text-brand active:scale-95 disabled:opacity-40'>
													<Icon
														icon='material-symbols:edit-outline-rounded'
														className='h-4 w-4'
													/>
												</button>
		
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
										)}
									</div>
									{isEditing && editForm}
								</div>
							);
						})}
					</div>
				</div>
			)}

			{runPromptMix && (
				<RunWeeklyMixPrompt
					name={runPromptMix.name}
					hasPlaylist={Boolean(runPromptMix.playlistId)}
					nextUpdateLabel={runPromptNextUpdate}
					running={startingRun}
					onCancel={() => setRunPromptId(null)}
					onConfirm={() => startRun(runPromptMix.id)}
				/>
			)}
		</div>
	);
};

export default WeeklySource;
