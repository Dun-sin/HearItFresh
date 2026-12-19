'use client';

import {
	extractPlaylistId,
	formatPlaylistTracks,
	getPlaylistTracks,
	isSpotifyPlaylistPermissionError,
	detectPlaylistProvider,
	extractYoutubePlaylistId,
	LISTENING_SOURCE_ID,
	LISTENING_SOURCE_NAME,
	isListeningSourceId,
} from '@/app/lib/helpers';
import {
	isUserFacingError,
	SPOTIFY_NO_LISTENING_HISTORY_ERROR,
	SPOTIFY_PUBLIC_PLAYLIST_ERROR,
} from '@/app/lib/userFacingErrors';
import useSeedSource from '@/app/hooks/useSeedSource';

import React, { useRef, useState, useEffect } from 'react';
import axios from 'axios';
import SubmitButtionContainer from './SubmitButtonContainer';
import ConnectYoutubePrompt from './ConnectYoutubePrompt';
import ReplacePlaylistPrompt, {
	type ReplacePlaylistDecision,
} from './ReplacePlaylistPrompt';
import ArtistModeGuide from './ArtistModeGuide';
import type { LastOwnedSpotifyPlaylist } from '@/app/lib/providers/spotify';
import {
	addToUrl,
	connectUrl,
	consumeConnectRedirect,
	savePendingPlaylistLink,
	takePendingPlaylistLink,
} from '@/app/lib/clientUtils';
import type { GuestCredentialsMap } from '@/app/context/authContext';
import { toast } from 'react-toastify';
import { useAuth } from '@/app/context/authContext';
import { useGeneralState } from '@/app/context/generalStateContext';
import { useHistory } from '@/app/context/HistoryContext';
import { useInput } from '@/app/context/inputContext';
import { useLoading } from '@/app/context/loadingContext';
import { useOptions } from '@/app/context/optionsContext';
import { useSeedSongs } from '@/app/context/seedSongsContext';
import { useYoutubeChannel } from '@/app/context/youtubeChannelContext';
import {
	clearGuestGeneration,
	clearPendingGeneration,
	patchGuestGeneration,
	patchPendingGeneration,
	readGuestGeneration,
	readPendingGeneration,
	saveGuestGeneration,
	savePendingGeneration,
} from '@/app/lib/pendingGeneration';
import useGenerationCountdown from '@/app/hooks/useGenerationCountdown';
import type { ProviderName } from '@/app/lib/providers/types';
import type { SourcePlaylist } from '@/app/types';
import { hasYearRange } from '@/app/lib/releaseYear/range';
import {
	browserTimezone,
} from '@/app/lib/weekly/schedule';
import {
	buildWeeklyGenerationOptions,
	buildWeeklyMixName,
	buildWeeklyOptionLabels,
	describeWeeklySettings,
} from '@/app/lib/weekly';
import { CreateWeeklyMixPrompt, settingsSummary } from './WeeklyMixPrompts';
import {
	artistModeStatus,
	canGenerateArtistPlaylist,
} from '@/app/lib/artistMode';
import { MAX_SEEDS, MIN_ARTIST_SEEDS, MIN_SEEDS } from '@/app/lib/seedLimits';
import { relatedSourceArtists } from '@/app/lib/seedRoles';
import { parseArtistSummary } from '@/app/lib/artistSummary';

const providerOfLink = (link: string): ProviderName =>
	link.includes('youtube.com') || link.includes('youtu.be')
		? 'youtube'
		: 'spotify';

const SubmitButton = () => {
	const { loading, setLoading } = useLoading();
	const {
		setErrorMessages,
		errorMessages,
		buttonClick,
		setButtonClicked,
		playListData,
		setPlayListData,
		provider,
		setProvider,
	} = useGeneralState();
	const {
		user,
		isLoggedIn,
		isGuest: isGuestSession,
		isAuthHydrated,
		continueAsGuest,
		guestCredentials,
		setGuestCredentials,
		refreshConnection,
		isProviderConnected,
		finishBootTask,
	} = useAuth();
	const { setLoadingMessage } = useLoading();
	const {
		playlistLink,
		hasPlaylistLink,
		setPlaylistLink,
		setSeedSource,
		seedRequest,
		clearSeedRequest,
		bumpWeeklyRefresh,
		editingWeeklyMix,
		weeklyCreateBlock,
	} = useInput();
	const { source: seedSource } = useSeedSource();
	const { setHistory } = useHistory();
	const {
		isNotPopularArtists,
		isDifferentTypesOfArtists,
		isDifferentSound,
		ignoreGenre,
		selectedArtist,
		setSelectedArtist,
		themeFilters,
		paceMix,
		soundMix,
		yearRange,
		playlistDelivery,
		setPlaylistDelivery,
		applyWorkspaceOptions,
	} = useOptions();

	const {
		extractedSongs,
		setExtractedSongs,
		selectedSeedIds,
		seedRoles,
		clearSeeds,
	} = useSeedSongs();

	const selectedUniqueSongs = Array.from(
		new Map(
			extractedSongs
				.filter((s) => seedRoles.has(s.id))
				.map((s) => [s.id, s] as const),
		).values(),
	);
	const artistSeedCount = selectedUniqueSongs.filter(
		(s) =>
			relatedSourceArtists({ artist: s.artist, role: seedRoles.get(s.id) })
				.length > 0,
	).length;
	const hasEnoughArtistSeeds =
		Boolean(selectedArtist) || artistSeedCount >= MIN_ARTIST_SEEDS;

	const artistStatus = selectedArtist
		? artistModeStatus({
				extractedCount: extractedSongs.length,
				seedCount: selectedSeedIds.size,
				hasPlaylistLink,
				restrictedThemes: Object.values(themeFilters).filter(
					(state) => state === 'restrict',
				).length,
			})
		: null;
	const themesOnly = artistStatus?.kind === 'ready' && artistStatus.seeds === 0;

	const isGuest = !user?.user_id;
	const failedMessage = "We couldn't create your playlist. Please try again.";

	const abortedRef = useRef(false);
	const abortControllerRef = useRef<AbortController | null>(null);
	const activeRunIdRef = useRef<string | null>(null);
	const activeGeneratedPlaylistIdRef = useRef<string | null>(null);
	const activeEventIdRef = useRef<string | null>(null);
	const inngestStartedRef = useRef(false);
	const cancellationIdRef = useRef<string | null>(null);
	const resumedFromStorageRef = useRef(false);
	const restoredGuestResultRef = useRef(false);
	// async flows outlive the render that started them, so read credentials through a ref
	const guestCredentialsRef = useRef<GuestCredentialsMap>(guestCredentials);
	guestCredentialsRef.current = guestCredentials;
	const guestCredentialsFor = (target: ProviderName) =>
		user?.user_id ? undefined : guestCredentialsRef.current[target];
	const connectPromptResolveRef = useRef<((proceed: boolean) => void) | null>(
		null,
	);
	const replacePromptResolveRef = useRef<
		((decision: ReplacePlaylistDecision) => void) | null
	>(null);
	const [replacePromptPlaylist, setReplacePromptPlaylist] =
		useState<LastOwnedSpotifyPlaylist | null>(null);
	const [savingWeekly, setSavingWeekly] = useState(false);
	const [showWeeklyPreview, setShowWeeklyPreview] = useState(false);
	const seenListeningIdsRef = useRef<Set<string>>(new Set());

	// Terminal state flags
	const [failed, setFailed] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [showConnectPrompt, setShowConnectPrompt] = useState(false);
	const { ensureYoutubeChannel, openChannelPrompt } = useYoutubeChannel();
	const [linkAwaitingUser, setLinkAwaitingUser] = useState<string | null>(null);

	// Countdown anchor — null whenever no generation is in flight
	const [generationStartedAt, setGenerationStartedAt] = useState<number | null>(
		null,
	);
	const [generationArtistName, setGenerationArtistName] = useState<
		string | null
	>(null);
	const { exhausted } = useGenerationCountdown(generationStartedAt);

	const endGeneration = () => {
		clearPendingGeneration();
		setGenerationStartedAt(null);
		setGenerationArtistName(null);
	};

	const handleReset = () => {
		abortedRef.current = true;
		activeRunIdRef.current = null;
		activeGeneratedPlaylistIdRef.current = null;
		activeEventIdRef.current = null;
		cancellationIdRef.current = null;
		setFailed(false);
		setErrorMessage(null);
		setLoading(false);
		setButtonClicked(false);
		setLoadingMessage(null);
		clearSeeds();
		endGeneration();
	};

	useEffect(() => {
		const result = consumeConnectRedirect('youtube');
		if (!result) return;

		if (result.status !== 'connected') {
			console.error('[YouTube connect] failed:', result.reason);
			setErrorMessages({
				...errorMessages,
				error: `YouTube connection failed${result.reason ? `: ${result.reason}` : ''}. Please try again.`,
			});
			return;
		}

		const pendingLink = takePendingPlaylistLink();
		if (pendingLink) {
			setSeedSource('link');
			setPlaylistLink(pendingLink);
		}

		if (result.guestCredentials) {
			guestCredentialsRef.current = {
				...guestCredentialsRef.current,
				youtube: result.guestCredentials,
			};
			setGuestCredentials('youtube', result.guestCredentials);
		}

		if (result.params.get('channel') === 'none') {
			openChannelPrompt();
			return;
		}

		// signed-in connection: `user` isn't restored yet on mount, so resume once it is
		if (!result.guestCredentials) {
			if (pendingLink) setLinkAwaitingUser(pendingLink);
			return;
		}

		if (pendingLink) {
			setLoading(true);
			handleIfItsAPlaylistLink(pendingLink);
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useEffect(() => {
		if (!linkAwaitingUser || !user?.user_id) return;

		const link = linkAwaitingUser;
		setLinkAwaitingUser(null);
		setLoading(true);
		handleIfItsAPlaylistLink(link);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [linkAwaitingUser, user?.user_id]);

	useEffect(() => {
		if (resumedFromStorageRef.current) return;

		const record = readPendingGeneration();
		if (!record) return;

		resumedFromStorageRef.current = true;

		// A resumable guest run is proof of a guest session — don't let the
		// login overlay cover it if the flag was lost.
		if (!record.userId && !isLoggedIn) continueAsGuest();

		abortedRef.current = false;
		inngestStartedRef.current = true;
		activeGeneratedPlaylistIdRef.current = record.generatedPlaylistId;
		activeEventIdRef.current = record.eventId;
		activeRunIdRef.current = record.runId;
		cancellationIdRef.current = record.cancellationId;

		setButtonClicked(true);
		setLoading(true);
		setGenerationStartedAt(record.startedAt);
		setGenerationArtistName(record.artistName ?? null);

		pollForCompletion({ userId: record.userId }, 0)
			.catch((err) => {
				if (abortedRef.current) return;
				console.log('[resumePendingGeneration] Error:', err?.message);
				setFailed(true);
				setErrorMessage(failedMessage);
			})
			.finally(() => {
				setLoading(false);
				setButtonClicked(false);
				setLoadingMessage(null);
				endGeneration();
			});
	}, []);

	useEffect(() => {
		if (!exhausted) return;

		// Stop polling only — the Inngest run may still land in history, so we
		// deliberately don't cancel it.
		abortedRef.current = true;
		setFailed(true);
		setErrorMessage(
			isGuest
				? "This one's taking far longer than it should. Feel free to start a new one"
				: "This one's taking far longer than it should. It may still finish in the background. check your history in a bit, or start a fresh one.",
		);
		setLoading(false);
		setButtonClicked(false);
		setLoadingMessage(null);
		endGeneration();
	}, [exhausted]);

	useEffect(() => {
		if (!user?.user_id) return;
		if (resumedFromStorageRef.current) return;

		const userId = user.user_id;

		async function checkPendingGeneration() {
			const { data } = await axios.post('/api/playlist/reconcile', { userId });

			if (data.active?.generatedPlaylistId) {
				await pollPendingGeneration(data.active.generatedPlaylistId);
				return;
			}

			const completed = data.updated?.find(
				(item: any) =>
					item.status === 'Completed' && item.output?.link && item.output?.name,
			);

			if (completed) {
				createSpotifyPlaylist(
					completed.output.link,
					completed.output.name,
					userId,
					completed.output.summary,
					completed.output,
				);
			}

			if (data.updated?.length) {
				await refreshHistory();
			}
		}

		checkPendingGeneration().catch((err) =>
			console.error('[checkPendingGeneration] Error:', err),
		);
	}, [user?.user_id]);

	// Guests have no history, so their last result is restored from the stored
	// run identity — good until Inngest ages the run out.
	useEffect(() => {
		if (!isAuthHydrated || !isGuestSession || user?.user_id) return;
		if (resumedFromStorageRef.current) return;
		if (restoredGuestResultRef.current) return;
		if (playListData.link) return;

		const record = readGuestGeneration();
		if (!record) return;

		restoredGuestResultRef.current = true;

		if (record.link && record.name) {
			setPlayListData({
				link: record.link,
				name: record.name,
				provider: providerOfLink(record.link),
				artistSummary: parseArtistSummary(record.artistSummary),
			});
			addToUrl('link', record.link.split('/').at(-1) as string);
			return;
		}

		if (!record.runId && !record.eventId) return;

		(async () => {
			const params = new URLSearchParams();
			if (record.runId) params.set('runId', record.runId);
			else if (record.eventId) params.set('eventId', record.eventId);

			try {
				const { data } = await axios.get('/api/playlist/status', { params });

				if (
					data.status === 'Completed' &&
					data.output?.link &&
					data.output?.name
				) {
					const artistSummary = parseArtistSummary(data.output.summary);
					patchGuestGeneration({
						link: data.output.link,
						name: data.output.name,
						artistSummary,
						runId: data.runId ?? record.runId,
					});
					setPlayListData({
						link: data.output.link,
						name: data.output.name,
						provider: providerOfLink(data.output.link),
						artistSummary,
					});
					addToUrl('link', data.output.link.split('/').at(-1) as string);
					toast.info('Showing the last playlist we made for you.');
					return;
				}

				if (data.status === 'Failed' || data.status === 'Cancelled') {
					clearGuestGeneration();
				}
			} catch (error) {
				console.log('[restoreGuestGeneration] Error:', error);
			}
		})();
	}, [isAuthHydrated, isGuestSession, user?.user_id, playListData.link]);

	const refreshHistory = async () => {
		if (!user?.user_id) return;

		try {
			const { data } = await axios.get(`/api/users/${user.user_id}/history`);
			const history =
				data.message?.map(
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
						sourcePlaylist?: SourcePlaylist;
						generatedPlaylists?: any[];
					}) => ({
						text,
						lastUsed: new Date(lastUsed),
						kind,
						sourcePlaylist,
						generatedPlaylists,
					}),
				) ?? [];
			setHistory(history);
		} catch (err) {
			console.error('[refreshHistory] Error:', err);
		}
	};

	const pollPendingGeneration = async (generatedPlaylistId: string) => {
		if (abortedRef.current) return;

		setLoading(true);
		setButtonClicked(true);
		setGenerationStartedAt((current) => current ?? Date.now());

		try {
			const { data } = await axios.post('/api/playlist/reconcile', {
				userId: user?.user_id ?? '',
				generatedPlaylistId,
			});

			const currentStatus = data.status ?? data.active?.status;

			if (
				currentStatus === 'Running' ||
				currentStatus === 'Scheduled' ||
				currentStatus === 'Pending'
			) {
				setTimeout(() => pollPendingGeneration(generatedPlaylistId), 10000);
				return;
			}
			const completedPlaylist = data.updated?.find(
				(item: any) =>
					item.status === 'Completed' && item.output?.link && item.output?.name,
			);

			if (completedPlaylist?.output?.link && completedPlaylist?.output?.name) {
				addToUrl(
					'link',
					completedPlaylist.output.link.split('/').at(-1) as string,
				);
				setPlayListData({
					link: completedPlaylist.output.link,
					name: completedPlaylist.output.name,
					provider: providerOfLink(completedPlaylist.output.link),
					artistSummary: parseArtistSummary(completedPlaylist.output.summary),
				});
				await refreshHistory();
			}
		} catch (err) {
			console.error('[pollPendingGeneration] Error:', err);
		}

		setLoading(false);
		setButtonClicked(false);
		setLoadingMessage(null);
		endGeneration();
	};

	const handleSeedPlaylistGeneration = async () => {
		if (buttonClick === true) return;

		const seedCount = selectedSeedIds.size;
		if (!themesOnly && (seedCount < MIN_SEEDS || seedCount > MAX_SEEDS)) {
			toast.error(
				selectedArtist
					? 'Please select between 5 and 10 seed songs, or switch off a theme to skip seeds.'
					: 'Please select between 5 and 10 seed songs.',
			);
			return;
		}
		if (!hasEnoughArtistSeeds) {
			toast.error(
				`At least ${MIN_ARTIST_SEEDS} seed songs must include artists to find related music.`,
			);
			return;
		}

		// Abort any stale dev-mode controller, then reset state for a fresh run
		if (abortControllerRef.current) {
			abortControllerRef.current.abort();
			abortControllerRef.current = null;
		}
		abortedRef.current = false;
		activeRunIdRef.current = null;
		activeGeneratedPlaylistIdRef.current = null;
		activeEventIdRef.current = null;
		cancellationIdRef.current = crypto.randomUUID();

		setFailed(false);
		setErrorMessage(null);
		setErrorMessages({ ...errorMessages, error: null });

		setButtonClicked(true);
		setLoading(true);

		if (provider === 'youtube' && !(await ensureYoutubeChannel())) {
			setButtonClicked(false);
			setLoading(false);
			return;
		}

		let replacePlaylistId: string | undefined;
		if (
			provider === 'spotify' &&
			isProviderConnected('spotify') &&
			playlistDelivery !== 'new'
		) {
			try {
				setLoadingMessage('Checking your Spotify library...');
				const candidatePlaylistId =
					(user?.user_id
						? localStorage.getItem('hearitfresh-last-spotify-playlist')
						: sessionStorage.getItem(
								'hearitfresh-guest-last-spotify-playlist',
							)) ?? undefined;
				const { data } = await axios.post('/api/spotify/last-playlist', {
					userId: user?.user_id,
					guestCredentials: guestCredentialsFor('spotify'),
					candidatePlaylistId,
				});
				const lastPlaylist = (data?.playlist ??
					null) as LastOwnedSpotifyPlaylist | null;
				if (lastPlaylist) {
					if (playlistDelivery === 'replace') {
						replacePlaylistId = lastPlaylist.id;
					} else {
						setLoadingMessage(null);
						const decision = await new Promise<ReplacePlaylistDecision>(
							(resolve) => {
								replacePromptResolveRef.current = resolve;
								setReplacePromptPlaylist(lastPlaylist);
							},
						);
						if (decision.action === 'cancel') {
							setButtonClicked(false);
							setLoading(false);
							return;
						}
						if (decision.remember) {
							setPlaylistDelivery(
								decision.action === 'replace' ? 'replace' : 'new',
							);
						}
						if (decision.action === 'replace') {
							replacePlaylistId = lastPlaylist.id;
						}
					}
				}
			} catch (err) {
				console.warn(
					'[handleSeedPlaylistGeneration] Could not check last Spotify playlist; creating a fresh one:',
					err,
				);
			} finally {
				setLoadingMessage(null);
			}
		}

		const startedAt = Date.now();
		setGenerationStartedAt(startedAt);
		setGenerationArtistName(selectedArtist?.name ?? null);

		try {
			const selectedSongsData = selectedUniqueSongs.map((s) => ({
				...s,
				role: seedRoles.get(s.id),
			}));

			if (process.env.NODE_ENV === 'production') {
				// Inngest path
				inngestStartedRef.current = true;
				const rawLink = playlistLink.trim();
				const sourcePlaylistId = rawLink
					? provider === 'youtube'
						? extractYoutubePlaylistId(rawLink)
						: extractPlaylistId(rawLink)
					: provider === 'spotify' && extractedSongs.length > 0
						? LISTENING_SOURCE_ID
						: undefined;

				const payload = {
					seeds: selectedSongsData,
					options: {
						isNotPopular: isNotPopularArtists,
						isDifferent: isDifferentTypesOfArtists,
						isDifferentSound: isDifferentSound || undefined,
						ignoreGenre: ignoreGenre || undefined,
						themeFilters,
						paceMix: paceMix ?? undefined,
						soundMix: isDifferentSound ? undefined : (soundMix ?? undefined),
						yearRange: hasYearRange(yearRange) ? yearRange : undefined,
					},
					artistId: selectedArtist?.id,
					artistName: selectedArtist?.name,
					artistImage: selectedArtist?.image,
					userId: user?.user_id,
					guestCredentials: guestCredentialsFor(provider),
					provider,
					sourcePlaylistId,
					cancellationId: cancellationIdRef.current,
					replacePlaylistId,
				};
				const { data: generateData } = await axios.post(
					'/api/playlist/generate',
					payload,
				);
				if (sourcePlaylistId) {
					await addHistoryToDB(
						sourcePlaylistId,
						isListeningSourceId(sourcePlaylistId)
							? {
									id: LISTENING_SOURCE_ID,
									name: LISTENING_SOURCE_NAME,
									provider: 'spotify',
								}
							: undefined,
					);
				}
				console.log('[handleSeedPlaylistGeneration] Starting polling...');
				const { generatedPlaylistId, eventId, mode } = generateData;
				console.log(
					'[handleSeedPlaylistGeneration] Got generatedPlaylistId, starting polling...',
				);
				activeGeneratedPlaylistIdRef.current = generatedPlaylistId ?? null;
				activeEventIdRef.current = mode === 'guest' ? eventId : null;

				savePendingGeneration({
					generatedPlaylistId: activeGeneratedPlaylistIdRef.current,
					eventId: activeEventIdRef.current,
					runId: null,
					cancellationId: cancellationIdRef.current,
					userId: user?.user_id ?? null,
					startedAt,
					artistName: selectedArtist?.name,
				});

				if (isGuest) {
					saveGuestGeneration({
						runId: null,
						eventId: activeEventIdRef.current,
						startedAt,
					});
				}

				await pollForCompletion(payload, 0);
			} else {
				inngestStartedRef.current = false;
				abortControllerRef.current = new AbortController();
				activeGeneratedPlaylistIdRef.current = Math.random()
					.toString(36)
					.substring(2, 15);
				const currentPlaylistId = activeGeneratedPlaylistIdRef.current;

				const { data: resultData } = await axios.post(
					'/api/playlist/dev-generate',
					{
						seeds: selectedSongsData,
						options: {
							isNotPopular: isNotPopularArtists,
							isDifferent: isDifferentTypesOfArtists,
							isDifferentSound: isDifferentSound || undefined,
							ignoreGenre: ignoreGenre || undefined,
							themeFilters,
							paceMix: paceMix ?? undefined,
							soundMix: isDifferentSound ? undefined : (soundMix ?? undefined),
							yearRange: hasYearRange(yearRange) ? yearRange : undefined,
						},
						artistId: selectedArtist?.id,
						artistName: selectedArtist?.name,
						userId: user?.user_id,
						guestCredentials: guestCredentialsFor(provider),
						provider,
					},
					{ signal: abortControllerRef.current.signal },
				);

				if (
					activeGeneratedPlaylistIdRef.current !== currentPlaylistId ||
					abortedRef.current
				)
					return;

				if (
					resultData.error ||
					!resultData.tracks ||
					resultData.tracks.length === 0
				) {
					throw new Error(resultData.error || 'Failed to generate tracks');
				}

				const playlistName = selectedArtist
					? `Songs from ${selectedArtist.name} you might like from @hearitfresh.favour.dev`
					: 'HearItFresh - Lyrics Inspired @hearitfresh.favour.dev';

				setGenerationStartedAt(null);
				setLoadingMessage(
					replacePlaylistId
						? 'Updating your playlist on Spotify...'
						: `Creating your new playlist on ${provider === 'youtube' ? 'YouTube Music' : 'Spotify'}...`,
				);
				const { data: createData } = await axios.post(
					'/api/playlist/dev-create',
					{
						provider,
						tracks: resultData.tracks,
						playlistName,
						description: 'Created by HearItFresh',
						userId: user?.user_id,
						guestCredentials: guestCredentialsFor(provider),
						replacePlaylistId,
					},
				);
				if (
					activeGeneratedPlaylistIdRef.current !== currentPlaylistId ||
					abortedRef.current
				)
					return;

				if (createData.error) {
					throw new Error(createData.error || 'Failed to create playlist');
				}

				createSpotifyPlaylist(
					createData.link,
					createData.name,
					user?.user_id,
					resultData.summary,
					createData,
				);
			}
		} catch (err: any) {
			// Swallow errors that occurred after a user-initiated cancel
			if (abortedRef.current) return;
			console.log({ err });
			console.log('[handleSeedPlaylistGeneration] Error:', err.message);
			const serverError = err?.response?.data?.error ?? err?.message;
			setErrorMessages({
				...errorMessages,
				error: isUserFacingError(serverError)
					? serverError
					: 'Error occurred while generating playlist: feel free to retry. A playlist might have been generated, please refresh and check the history section.',
			});
			console.log(err);
		} finally {
			setLoading(false);
			setButtonClicked(false);
			setLoadingMessage(null);
			abortControllerRef.current = null;
			endGeneration();
		}
	};

	const pollForCompletion = async (
		payload: Record<string, any>,
		unexpectedRetries = 0,
	): Promise<void> => {
		const MAX_UNEXPECTED_RETRIES = 10;

		if (abortedRef.current) return;

		const generatedPlaylistId = activeGeneratedPlaylistIdRef.current;
		const eventId = activeEventIdRef.current;
		console.log(
			'[pollForCompletion] Polling for generatedPlaylistId/runId/eventId:',
			generatedPlaylistId,
			activeRunIdRef.current,
			eventId,
		);

		const params = new URLSearchParams();

		if (payload.userId && activeGeneratedPlaylistIdRef.current) {
			params.set('generatedPlaylistId', activeGeneratedPlaylistIdRef.current);
			params.set('userId', payload.userId);
		} else if (activeRunIdRef.current) {
			params.set('runId', activeRunIdRef.current);
		} else if (activeEventIdRef.current) {
			params.set('eventId', activeEventIdRef.current);
		}

		let data: any;
		try {
			({ data } = await axios.get('/api/playlist/status', { params }));
		} catch (err) {
			if (!axios.isAxiosError(err) || !err.response) throw err;
			if (abortedRef.current) return;
			await new Promise((r) => setTimeout(r, 5000));
			await pollForCompletion(payload, unexpectedRetries + 1);
			return;
		}

		if (abortedRef.current) return;

		if (!data || typeof data !== 'object') {
			if (unexpectedRetries >= MAX_UNEXPECTED_RETRIES) {
				throw new Error(
					'Polling stopped after repeatedly receiving an invalid status response',
				);
			}
			console.warn(
				'[pollForCompletion] Invalid status body — retrying in 5s...',
				`(attempt ${unexpectedRetries + 1}/${MAX_UNEXPECTED_RETRIES})`,
			);
			await new Promise((r) => setTimeout(r, 5000));
			if (!abortedRef.current) {
				await pollForCompletion(payload, unexpectedRetries + 1);
			}
			return;
		}

		if (abortedRef.current) return;

		console.log('[pollForCompletion] Status:', data.status, data);

		if (!payload.userId && data.runId) {
			activeRunIdRef.current = data.runId;
			activeEventIdRef.current = null;
			patchPendingGeneration({ runId: data.runId, eventId: null });
			patchGuestGeneration({ runId: data.runId });
		}

		if (data.status === 'Completed') {
			console.log('[pollForCompletion] Completed!');
			const playlist = data.output;
			if (playlist?.link && playlist?.name) {
				await createSpotifyPlaylist(
					playlist.link,
					playlist.name,
					payload.userId,
					playlist.summary,
					playlist,
				);
				return;
			}
			setFailed(true);
			setErrorMessage(failedMessage);
			endGeneration();
			clearGuestGeneration();
			throw new Error(failedMessage);
		} else if (data.status === 'Failed') {
			console.log('[pollForCompletion] Failed!');
			setFailed(true);
			setErrorMessage(data.errorMessage ?? failedMessage);
			endGeneration();
			clearGuestGeneration();
			if (payload.userId) void refreshHistory();
			throw new Error(failedMessage);
		} else if (data.status === 'Cancelled') {
			console.warn('[pollForCompletion] Inngest reported job as Cancelled.');
			setFailed(true);
			setErrorMessage('Generation was cancelled');
			endGeneration();
			clearGuestGeneration();
			if (payload.userId) void refreshHistory();
			return;
		} else if (
			data.status === 'Pending' ||
			data.status === 'Running' ||
			data.status === 'Scheduled'
		) {
			console.log(
				'[pollForCompletion] Still processing, polling again in 10s...',
			);
			await new Promise((resolve) => setTimeout(resolve, 10000));
			if (!abortedRef.current) {
				await pollForCompletion(payload, 0);
			}
		} else {
			if (unexpectedRetries >= MAX_UNEXPECTED_RETRIES) {
				throw new Error(
					`Polling stopped after ${MAX_UNEXPECTED_RETRIES} unexpected status responses: ${data.status}`,
				);
			}
			console.warn(
				'[pollForCompletion] Unexpected status:',
				data.status,
				`— retrying in 10s... (attempt ${unexpectedRetries + 1}/${MAX_UNEXPECTED_RETRIES})`,
			);
			await new Promise((resolve) => setTimeout(resolve, 10000));
			if (!abortedRef.current) {
				await pollForCompletion(payload, unexpectedRetries + 1);
			}
		}
	};

	/**
	 * User-initiated cancel. Stops polling and calls the Inngest cancel API.
	 * Returns to the normal "Generate Playlist" state — no Retry button shown.
	 */
	const handleCancel = async () => {
		abortedRef.current = true;
		setLoading(false);
		setButtonClicked(false);
		setLoadingMessage(null);
		endGeneration();
		const generatedPlaylistId = activeGeneratedPlaylistIdRef.current;
		const cancellationId = cancellationIdRef.current;
		abortControllerRef.current?.abort();
		abortControllerRef.current = null;
		activeRunIdRef.current = null;
		activeGeneratedPlaylistIdRef.current = null;
		activeEventIdRef.current = null;

		clearGuestGeneration();

		if (cancellationId && inngestStartedRef.current) {
			try {
				await axios.post('/api/playlist/cancel', {
					cancellationId,
					generatedPlaylistId,
				});
			} catch (e) {
				console.warn('[handleCancel] Failed to cancel Inngest run:', e);
			}
		}
		if (user?.user_id) void refreshHistory();
		cancellationIdRef.current = null;
		setFailed(false);
		setErrorMessage(null);
		toast.info('Generation cancelled.');
	};

	const handleConnectPromptConnect = () => {
		setShowConnectPrompt(false);
		window.location.href = connectUrl('youtube', user?.user_id);
	};

	const handleConnectPromptCancel = () => {
		setShowConnectPrompt(false);
		connectPromptResolveRef.current?.(false);
		connectPromptResolveRef.current = null;
	};

	const createSpotifyPlaylist = async (
		link: string,
		name: string,
		ownerUserId: string | null | undefined,
		summary?: unknown,
		account?: {
			playlistId?: string;
			ownedByUser?: boolean;
			userAccountFailed?: boolean;
			replacedExisting?: boolean;
		},
	) => {
		const derivedProvider = providerOfLink(link);
		const artistSummary = parseArtistSummary(summary);
		addToUrl('link', link.split('/').at(-1) as string);
		setPlayListData({ link, name, provider: derivedProvider, artistSummary });
		clearSeeds();
		endGeneration();
		toast.success(
			account?.replacedExisting
				? 'Playlist updated in your Spotify library'
				: account?.ownedByUser
					? 'Playlist created in your Spotify library'
					: 'Playlist Created',
		);

		if (
			derivedProvider === 'spotify' &&
			account?.ownedByUser &&
			account?.playlistId
		) {
			try {
				if (ownerUserId) {
					localStorage.setItem(
						'hearitfresh-last-spotify-playlist',
						account.playlistId,
					);
				} else {
					sessionStorage.setItem(
						'hearitfresh-guest-last-spotify-playlist',
						account.playlistId,
					);
				}
			} catch {
				// Ignore storage errors
			}
		}

		if (derivedProvider === 'spotify' && account?.userAccountFailed) {
			if (ownerUserId) refreshConnection('spotify');
			else setGuestCredentials('spotify', null);
			toast.warning(
				"We couldn't use your Spotify account, so this playlist was created on HearItFresh's Spotify account. If this keeps happening, reconnect Spotify in Settings.",
				{ autoClose: 15000 },
			);
		}

		if (!ownerUserId) {
			patchGuestGeneration({ link, name, artistSummary });
			if (derivedProvider === 'spotify' && !account?.ownedByUser) {
				toast.warning(
					'Add this playlist to your Spotify library now, or you may lose access to it later.',
					{
						autoClose: 100000,
						bodyStyle: {
							color: 'red',
						},
					},
				);
			}
		} else {
			void refreshHistory();
		}
	};

	async function handleIfItsAPlaylistLink(link: string) {
		// Reset abort flag — this is a fresh user-initiated operation
		abortedRef.current = false;
		inngestStartedRef.current = false;
		activeGeneratedPlaylistIdRef.current = Math.random()
			.toString(36)
			.substring(2, 15);
		const currentPlaylistId = activeGeneratedPlaylistIdRef.current;

		const detected = detectPlaylistProvider(link);

		if (detected.provider === 'unsupported') {
			setErrorMessages({
				...errorMessages,
				notCorrectSpotifyLink: false,
				error: `We don't support ${detected.label} playlists yet — try a Spotify or YouTube Music playlist link instead.`,
			});
			setLoading(false);
			return;
		}

		if (detected.provider === 'unknown') {
			setErrorMessages({ ...errorMessages, notCorrectSpotifyLink: true });
			setLoading(false);
			return;
		}

		setErrorMessages({
			...errorMessages,
			notCorrectSpotifyLink: false,
			error: null,
		});

		if (detected.provider === 'youtube') {
			const hasGuestCredentials = Boolean(guestCredentialsFor('youtube'));

			const alreadyConnected = hasGuestCredentials
				? true
				: user?.user_id
					? await axios
							.get('/api/youtube/status', {
								params: { userId: user.user_id },
							})
							.then(({ data }) => Boolean(data.connected))
							.catch(() => false)
					: false;

			if (!alreadyConnected) {
				savePendingPlaylistLink(link);
				const proceed = await new Promise<boolean>((resolve) => {
					connectPromptResolveRef.current = resolve;
					setShowConnectPrompt(true);
				});
				if (!proceed) {
					setLoading(false);
					return;
				}
			}

			if (!(await ensureYoutubeChannel())) {
				setLoading(false);
				return;
			}
		}

		// TODO: decouple source and landing platforms — let the source playlist come from any provider and let the user pick where the generated playlist lands (e.g. Spotify seeds → YouTube Music playlist)
		setProvider(detected.provider);
		// Artist search only resolves Spotify artist ids; a previously selected
		// artist won't work as a YouTube channel id (see Options.tsx's
		// artist-mode guard), so drop it once the detected provider is YouTube.
		if (detected.provider === 'youtube') setSelectedArtist(null);

		try {
			setLoadingMessage(
				`Connecting to ${detected.provider === 'youtube' ? 'YouTube' : 'Spotify'} to extract your playlist details...`,
			);
			const playlistId =
				detected.provider === 'youtube'
					? extractYoutubePlaylistId(link)
					: extractPlaylistId(link);

			setLoadingMessage('Retrieving all tracks from the provided playlist...');
			const playlistData = await getPlaylistTracks(
				playlistId,
				true,
				detected.provider,
				user?.user_id,
				guestCredentialsFor(detected.provider),
			);
			if (
				activeGeneratedPlaylistIdRef.current !== currentPlaylistId ||
				abortedRef.current
			)
				return;
			const playlistTracks = playlistData.tracks;
			const sourcePlaylist = playlistData.playlist ?? {
				id: playlistId,
				name: playlistId,
			};

			await addHistoryToDB(playlistId, {
				...sourcePlaylist,
				provider: detected.provider,
			});
			if (
				activeGeneratedPlaylistIdRef.current !== currentPlaylistId ||
				abortedRef.current
			)
				return;

			// Phase 1: Set extracted songs into context for the UI picker
			setExtractedSongs(formatPlaylistTracks(playlistTracks));
		} catch (err) {
			if (
				activeGeneratedPlaylistIdRef.current !== currentPlaylistId ||
				abortedRef.current
			)
				return;
			setErrorMessages({
				...errorMessages,
				error: isSpotifyPlaylistPermissionError(err)
					? SPOTIFY_PUBLIC_PLAYLIST_ERROR
					: 'Error occured while extracting playlist. Please try again later.',
			});
			console.log(err);
		} finally {
			setLoading(false);
		}
	}

	async function handleListeningSeeds(excludeIds: string[] = []) {
		abortedRef.current = false;
		inngestStartedRef.current = false;
		activeGeneratedPlaylistIdRef.current = Math.random()
			.toString(36)
			.substring(2, 15);
		const currentRequestId = activeGeneratedPlaylistIdRef.current;
		const isStale = () =>
			activeGeneratedPlaylistIdRef.current !== currentRequestId ||
			abortedRef.current;

		setErrorMessages({
			...errorMessages,
			notCorrectSpotifyLink: false,
			error: null,
		});
		setProvider('spotify');

		try {
			setLoadingMessage("Looking at what you've been listening to...");
			const { data } = await axios.post('/api/spotify/listening', {
				userId: user?.user_id,
				guestCredentials: guestCredentialsFor('spotify'),
				excludeIds,
			});
			if (isStale()) return;

			if (!data.tracks?.length) {
				setErrorMessages({
					...errorMessages,
					error: SPOTIFY_NO_LISTENING_HISTORY_ERROR,
				});
				return;
			}
			const formatted = formatPlaylistTracks(data.tracks);
			const nextIds = formatted.map((t) => t.id);
			const allWereSeen = nextIds.every((id) =>
				seenListeningIdsRef.current.has(id),
			);
			if (allWereSeen) {
				seenListeningIdsRef.current = new Set(nextIds);
			} else {
				nextIds.forEach((id) => seenListeningIdsRef.current.add(id));
			}
			setExtractedSongs(formatted);
		} catch (err: any) {
			if (isStale()) return;
			const message = err?.response?.data?.error;
			setErrorMessages({
				...errorMessages,
				error: isUserFacingError(message)
					? message
					: "Couldn't load your Spotify listening. Please try again.",
			});
		} finally {
			setLoading(false);
			setLoadingMessage(null);
			finishBootTask('listening');
		}
	}

	useEffect(() => {
		if (!seedRequest) return;
		const excludeIds =
			seedRequest.kind === 'listening' && extractedSongs.length > 0
				? Array.from(
						new Set([
							...seenListeningIdsRef.current,
							...extractedSongs.map((s) => s.id),
						]),
					)
				: [];
		if (excludeIds.length === 0) {
			seenListeningIdsRef.current.clear();
		}
		clearSeedRequest();
		clearSeeds();
		setFailed(false);
		setErrorMessage(null);
		setLoading(true);
		if (seedRequest.kind === 'listening') handleListeningSeeds(excludeIds);
		else handleIfItsAPlaylistLink(seedRequest.link);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [seedRequest]);

	const handleSaveWeeklyMix = async () => {
		if (!user?.user_id || savingWeekly) return;
		setSavingWeekly(true);
		try {
			await axios.post('/api/weekly', {
				timezone: browserTimezone(),
				options: {
					isNotPopular: isNotPopularArtists,
					isDifferent: isDifferentTypesOfArtists,
					isDifferentSound: isDifferentSound || undefined,
					ignoreGenre: ignoreGenre || undefined,
					themeFilters,
					paceMix: paceMix ?? undefined,
					soundMix: isDifferentSound ? undefined : (soundMix ?? undefined),
					yearRange: hasYearRange(yearRange) ? yearRange : undefined,
				},
			});
			applyWorkspaceOptions({
				isNotPopular: false,
				isDifferentSound: false,
				yearRange: {},
			});
			bumpWeeklyRefresh();
			void refreshHistory();
			setShowWeeklyPreview(false);
			toast.success(
				'Weekly mix created. Making your first playlist now.',
			);
		} catch (err: any) {
			toast.error(
				err?.response?.data?.error || 'Could not create the Weekly mix.',
			);
		} finally {
			setSavingWeekly(false);
		}
	};

	const handleSubmit = async () => {
		if (seedSource === 'weekly') {
			if (user?.user_id && !weeklyCreateBlock) setShowWeeklyPreview(true);
			return;
		}
		if (extractedSongs.length > 0 || themesOnly) {
			handleSeedPlaylistGeneration();
			return;
		}
		if (seedSource === 'listening') {
			setLoading(true);
			handleListeningSeeds();
			return;
		}
		const link = playlistLink.trim();
		if (!link) return;
		setLoading(true);
		handleIfItsAPlaylistLink(link);
	};

	const addHistoryToDB = async (
		text: string,
		sourcePlaylist?: { id: string; name: string; provider?: ProviderName },
	) => {
		if (!user?.user_id) {
			return { message: 'skipped', history: [] };
		}

		const userId = user.user_id;
		try {
			await axios.put(`/api/users/${userId}/history`, {
				artists: text,
				sourcePlaylist,
			});
		} catch (err) {
			console.error('[addHistoryToDB] Error:', err);
		}

		await refreshHistory();
		return { message: 'success', history: [] };
	};

	// when a playlist has been uploaded and fewer than 5 songs
	// are selected (0-4), or fewer than 4 seeds include artists,
	// the button should be disabled and greyed out.
	const isWeeklyTab = seedSource === 'weekly';
	const isBlocked = isWeeklyTab
		? savingWeekly || !user?.user_id || weeklyCreateBlock !== null
		: artistStatus
			? !canGenerateArtistPlaylist(artistStatus)
			: extractedSongs.length > 0 &&
				(selectedSeedIds.size < MIN_SEEDS || !hasEnoughArtistSeeds);

	const weeklyIdentity = {
		isNotPopular: isNotPopularArtists,
		isDifferentSound,
		artist: null,
		yearRange,
	};

	const btnClass = isBlocked ? 'bg-gray-400 text-lightest' : undefined;
	const btnText = isWeeklyTab
		? savingWeekly
			? 'Creating weekly mix…'
			: 'Create weekly mix'
		: undefined;

	return (
		<>
			{!isWeeklyTab &&
				artistStatus &&
				artistStatus.kind !== 'ready' &&
				selectedArtist &&
				!loading &&
				!failed &&
				!buttonClick && (
				<ArtistModeGuide
					status={artistStatus}
					artistName={selectedArtist.name}
				/>
			)}
			{(!isWeeklyTab || loading || failed) && (
				<SubmitButtionContainer
					handleSubmit={handleSubmit}
					onCancel={handleCancel}
					onReset={handleReset}
					failed={failed}
					errorMessage={errorMessage}
					canRetry={
						themesOnly ||
						(extractedSongs.length > 0 &&
							selectedSeedIds.size >= MIN_SEEDS &&
							hasEnoughArtistSeeds)
					}
					btnText={btnText}
					btnClass={btnClass}
					disabled={isBlocked}
					startedAt={generationStartedAt}
					artistName={generationArtistName}
				/>
			)}
			{showConnectPrompt && (
				<ConnectYoutubePrompt
					onConnect={handleConnectPromptConnect}
					onCancel={handleConnectPromptCancel}
				/>
			)}
			{isWeeklyTab && showWeeklyPreview && (
				<CreateWeeklyMixPrompt
					name={buildWeeklyMixName(weeklyIdentity)}
					optionLabels={buildWeeklyOptionLabels(weeklyIdentity)}
					settingsSummary={settingsSummary(
						describeWeeklySettings(
							buildWeeklyGenerationOptions({
								isDifferentSound,
								themeFilters,
								paceMix: paceMix ?? undefined,
								soundMix: soundMix ?? undefined,
								ignoreGenre,
							}),
						),
					)}
					creating={savingWeekly}
					onCancel={() => setShowWeeklyPreview(false)}
					onConfirm={handleSaveWeeklyMix}
				/>
			)}
			{replacePromptPlaylist && (
				<ReplacePlaylistPrompt
					lastPlaylist={replacePromptPlaylist}
					onDecide={(decision) => {
						setReplacePromptPlaylist(null);
						const resolve = replacePromptResolveRef.current;
						replacePromptResolveRef.current = null;
						resolve?.(decision);
					}}
				/>
			)}
		</>
	);
};

export default SubmitButton;
