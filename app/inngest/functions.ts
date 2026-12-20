import {
	generateArtistPlaylist,
	generateSeedPlaylist,
} from '../lib/generatePlaylist';
import { getProvider } from '../lib/providers';
import {
	discardUnwritableUserPlaylist,
	getWeeklyListeningData,
	isAuthRejection,
	replaceSpotifyPlaylist,
	SpotifyNotConnectedError,
} from '../lib/providers/spotify';
import type {
	ProviderAuthCtx,
	ProviderName,
	ProviderPlaylist,
} from '../lib/providers/types';
import { NonRetriableError, RetryAfterError } from 'inngest';
import { inngest } from './client';
import prisma from '../lib/prisma';
import pLimit from 'p-limit';
import { formatApiError } from '../lib/utils';
import { getSongsByIds } from '../lib/db';
import { syncSongEmbedding } from '../lib/processSong';
import { EMBEDDING_VERSION } from '../lib/embedding/prepare';
import { flushReembedQueue, REEMBED_EVENT } from '../lib/embedding/backfill';
import {
	getDummyApi,
	SpotifyAppAccountUnavailableError,
} from '../lib/spotify-dummy-auth';
import { spotifyErrors } from '../lib/retry';
import {
	addGeneratedSongsForUser,
	addUserHistory,
	markSpotifyPlaylistReplaced,
} from '../lib/db';
import { buildArtistPlaylistName } from '../lib/helpers';
import { validateGenerationRequest } from '../lib/generatePlaylist/validate';
import { MIN_SEEDS } from '../lib/seedLimits';
import {
	WEEKLY_SOURCE_ID,
	WEEKLY_SOURCE_NAME,
	decideWeeklyActivity,
	isWeeklyPlaylistTooFresh,
	pickCohesiveWeeklySeeds,
	resolveWeeklyGenerationOptions,
	type StoredWeeklyOptions,
} from '../lib/weekly';
import { nextWeeklyRunAt } from '../lib/weekly/schedule';

type OwnedPlaylist = { id: string; name: string };
const USER_PLAYLIST_UNWRITABLE =
	"Spotify rejected the user's token while adding tracks to their own playlist";
const STALE_PLAYLIST_BATCH_SIZE = 25;
const SPOTIFY_PLAYLIST_PAGE_SIZE = 50;
const WEEKLY_STAGGER_MS = 2 * 60 * 1000;

export const generatePlaylist = inngest.createFunction(
	{
		id: 'generate-playlist',
		timeouts: { finish: '5m' },
		cancelOn: [
			{
				event: 'playlist/cancel',
				match: 'data.cancellationId',
			},
		],
	},
	{ event: 'playlist/generate' },
	async ({ event, step, runId }) => {
		const {
			userId,
			generatedPlaylistId,
			provider = 'spotify' as ProviderName,
			persistResult = true,
			guestCredentials,
			replacePlaylistId,
		} = event.data;

		const request = validateGenerationRequest(event.data);
		if (!request.ok) throw new NonRetriableError(request.error);

		const { seeds, options, artist } = request.value;
		const isArtistMode = artist !== null;
		const artistName = artist?.name ?? '';

		const authCtx: ProviderAuthCtx = {
			userId,
			guestCredentials,
		};

		if (persistResult && generatedPlaylistId) {
			await step.run('save-run-id', async () => {
				const existingRecord = await prisma.generatedPlaylist.findUnique({
					where: { id: generatedPlaylistId },
				});

				await prisma.generatedPlaylist.update({
					where: { id: generatedPlaylistId },
					data: {
						inngestRunId: runId,
						status: 'pending',
						...(existingRecord?.event
							? {}
							: {
									event: {
										name: 'playlist/generate',
										id: event.id,
										data: event.data,
									},
								}),
					},
				});
			});
		}

		const result = await step.run('generate-playlist-tracks', async () => {
			try {
				if (artist) {
					return await generateArtistPlaylist(
						artist,
						seeds,
						userId,
						provider,
						undefined,
						guestCredentials,
						options,
					);
				}
				return await generateSeedPlaylist(
					seeds,
					options,
					userId,
					provider,
					undefined,
					guestCredentials,
				);
			} finally {
				await flushReembedQueue();
			}
		});

		if (!result.tracks?.length)
			throw new Error(result.error || 'Failed to generate tracks');

		const playlistName = isArtistMode
			? buildArtistPlaylistName(artistName)
			: 'HearItFresh - Lyrics Inspired@hearitfresh.favour.dev';
		const playlistDescription = isArtistMode
			? artistName
			: 'Created by HearItFresh';

		let replacedExisting = false;
		let playlistInfo: ProviderPlaylist;

		const replaceResult =
			provider === 'spotify' &&
			typeof replacePlaylistId === 'string' &&
			replacePlaylistId.trim()
				? await step.run('replace-playlist', async () =>
						replaceSpotifyPlaylist(
							replacePlaylistId.trim(),
							playlistName,
							playlistDescription,
							result.tracks,
							authCtx,
						),
					)
				: null;

		if (replaceResult?.status === 'replaced') {
			playlistInfo = replaceResult.playlist;
			replacedExisting = true;
		} else {
			const replaceAccountFailed = replaceResult?.status === 'userAccountFailed';
			const createCtx: ProviderAuthCtx = replaceAccountFailed ? {} : authCtx;

			const createdPlaylist = await step.run('create-playlist', async () => {
				// Each provider's own createPlaylist/addTracksToPlaylist already
				// authenticates itself (see spotifyProvider/youtubeProvider) — an
				// extra ensureAuth() here would just double the token fetch/refresh.
				const created = await getProvider(provider).createPlaylist(
					playlistName,
					playlistDescription,
					createCtx,
				);
				if ('isError' in created) throwPlaylistCreationError(created.err);
				return replaceAccountFailed
					? { ...created, ownedByUser: false, userAccountFailed: true }
					: created;
			});

			playlistInfo = createdPlaylist;

			try {
				await step.run('add-tracks-to-playlist', async () => {
					try {
						await getProvider(provider).addTracksToPlaylist(
							result.tracks,
							createdPlaylist.externalId,
							createCtx,
						);
					} catch (err) {
						if (
							provider === 'spotify' &&
							createdPlaylist.ownedByUser &&
							isAuthRejection(err)
						) {
							throw new NonRetriableError(USER_PLAYLIST_UNWRITABLE, {
								cause: err,
							});
						}
						throw err;
					}
				});
			} catch (err) {
				if (
					!(err instanceof Error) ||
					err.message !== USER_PLAYLIST_UNWRITABLE
				) {
					throw err;
				}

				await step.run('discard-unwritable-user-playlist', () =>
					discardUnwritableUserPlaylist(createdPlaylist.externalId, authCtx),
				);

				playlistInfo = await step.run('create-fallback-playlist', async () => {
					const created = await getProvider('spotify').createPlaylist(
						playlistName,
						playlistDescription,
						{},
					);
					if ('isError' in created) throwPlaylistCreationError(created.err);
					return { ...created, ownedByUser: false, userAccountFailed: true };
				});

				const fallbackPlaylistId = playlistInfo.externalId;
				await step.run('add-tracks-to-fallback-playlist', () =>
					getProvider('spotify').addTracksToPlaylist(
						result.tracks,
						fallbackPlaylistId,
						{},
					),
				);
			}
		}

		const { externalId, link, name, ownedByUser, userAccountFailed } =
			playlistInfo;
		const playListID = externalId;

		if (userId) {
			await step.run('save-generated-songs', async () => {
				await addGeneratedSongsForUser(
					userId,
					result.tracks.map((t) => t.externalId),
					provider,
				);
			});
		}

		const playlistOutput = await step.run('finalize-playlist-output', async () => {
			return {
				playlistId: playListID,
				link,
				name,
				...(ownedByUser !== undefined ? { ownedByUser } : {}),
				...(userAccountFailed ? { userAccountFailed } : {}),
				...(replacedExisting ? { replacedExisting: true } : {}),
				...(result.summary ? { summary: result.summary } : {}),
			};
		});

		if (persistResult && generatedPlaylistId) {
			await step.run('save-playlist-to-db', async () => {
				if (replacedExisting && userId) {
					await markSpotifyPlaylistReplaced(
						userId,
						playListID,
						generatedPlaylistId,
					);
				}
				await prisma.generatedPlaylist.updateMany({
					where: { inngestRunId: runId },
					data: {
						playlistName: name,
						playlistLink: link,
						playlistId: playListID,
						provider,
						ownedByUser: Boolean(ownedByUser),
						status: 'completed',
						errorMessage: null,
						completedAt: new Date(),
					} as any,
				});
			});
		}

		return playlistOutput;
	},
);

export const handleRunCancelled = inngest.createFunction(
	{ id: 'run-cancelled' },
	{ event: 'inngest/function.cancelled' },
	async ({ event, step }) => {
		if (!event.data.function_id.includes('generate-playlist')) {
			return { skipped: true };
		}

		await step.run('rollback-database-state', async () => {
			await prisma.generatedPlaylist.updateMany({
				where: {
					inngestRunId: event.data.run_id,
					status: { not: 'cancelled' },
				},
				data: {
					status: 'cancelled',
					errorMessage: 'Run was manually cancelled',
				},
			});
		});

		return { success: true };
	},
);

function rethrowIfRateLimited(err: unknown) {
	const { statusCode, headers } = (err ?? {}) as {
		statusCode?: number;
		headers?: Record<string, string>;
	};
	if (statusCode === 429) {
		const retryAfterSeconds = Number(headers?.['retry-after']) || 1;
		throw new RetryAfterError('Spotify rate limit hit', retryAfterSeconds * 1000, {
			cause: err,
		});
	}
}

function throwPlaylistCreationError(err: unknown): never {
	if (err instanceof SpotifyAppAccountUnavailableError) {
		throw new NonRetriableError(err.message, { cause: err });
	}
	rethrowIfRateLimited(err);

	const status = spotifyErrors.status(err);
	const message = err instanceof Error ? err.message : String(err);
	if (status && status >= 400 && status < 500) {
		throw new NonRetriableError(`Failed to create playlist (${status}): ${message}`, {
			cause: err,
		});
	}
	throw err instanceof Error ? err : new Error(message);
}

async function listOwnedSpotifyPlaylists(): Promise<OwnedPlaylist[]> {
	const spotifyApi = await getDummyApi();
	const { body: me } = await spotifyApi.getMe();
	const owned: OwnedPlaylist[] = [];

	for (let offset = 0; ; offset += SPOTIFY_PLAYLIST_PAGE_SIZE) {
		const { body: page } = await spotifyApi.getUserPlaylists({
			limit: SPOTIFY_PLAYLIST_PAGE_SIZE,
			offset,
		});
		for (const playlist of page.items) {
			if (playlist?.owner?.id === me.id) {
				owned.push({ id: playlist.id, name: playlist.name });
			}
		}
		if (!page.next) break;
	}

	return owned;
}

async function deleteStalePlaylistBatch(
	batch: OwnedPlaylist[],
	cutoff: Date,
	dryRun: boolean,
) {
	const spotifyApi = await getDummyApi();

	const records = await prisma.generatedPlaylist.findMany({
		where: { provider: 'spotify', playlistId: { in: batch.map((p) => p.id) } },
		select: { playlistId: true, createdAt: true },
	});
	const createdAtById = new Map(records.map((r) => [r.playlistId, r.createdAt]));

	const result = {
		deleted: [] as string[],
		unknownAge: [] as string[],
		kept: 0,
		failed: [] as { playlist: string; error: string }[],
	};

	for (const playlist of batch) {
		const label = `${playlist.name} (${playlist.id})`;

		try {
			const { body } = await spotifyApi.getPlaylist(playlist.id, {
				fields: 'followers(total),tracks(items(added_at))',
			});
			const firstAddedAt = body.tracks?.items?.[0]?.added_at;
			const createdAt =
				createdAtById.get(playlist.id) ??
				(firstAddedAt ? new Date(firstAddedAt) : null);

			if (!createdAt) {
				result.unknownAge.push(label);
				continue;
			}

			if (createdAt >= cutoff || (body.followers?.total ?? 0) > 0) {
				result.kept++;
				continue;
			}

			if (!dryRun) {
				await spotifyApi.unfollowPlaylist(playlist.id);
				await prisma.generatedPlaylist.deleteMany({
					where: { provider: 'spotify', playlistId: playlist.id },
				});
			}
			result.deleted.push(label);
		} catch (err) {
			rethrowIfRateLimited(err);
			result.failed.push({
				playlist: label,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	return result;
}

export const cleanupStalePlaylists = inngest.createFunction(
	{ id: 'cleanup-stale-playlists', concurrency: 1 },
	[{ cron: '0 3 1 * *' }, { event: 'playlist/cleanup-stale' }],
	async ({ event, step }) => {
		const dryRun = Boolean(event.data?.dryRun);

		const cutoff = await step.run('compute-cutoff', () => {
			const date = new Date();
			date.setMonth(date.getMonth() - 1);
			return date.toISOString();
		});

		const playlists = await step.run('list-owned-playlists', async () => {
			try {
				return await listOwnedSpotifyPlaylists();
			} catch (err) {
				rethrowIfRateLimited(err);
				throw err;
			}
		});

		const results = [];
		for (let i = 0; i < playlists.length; i += STALE_PLAYLIST_BATCH_SIZE) {
			const batch = playlists.slice(i, i + STALE_PLAYLIST_BATCH_SIZE);
			results.push(
				await step.run('process-batch', () =>
					deleteStalePlaylistBatch(batch, new Date(cutoff), dryRun),
				),
			);
		}

		const summary = {
			dryRun,
			scanned: playlists.length,
			deleted: results.flatMap((r) => r.deleted),
			unknownAge: results.flatMap((r) => r.unknownAge),
			kept: results.reduce((sum, r) => sum + r.kept, 0),
			failed: results.flatMap((r) => r.failed),
		};

		if (summary.failed.length > 0) {
			throw new NonRetriableError(
				`${summary.failed.length} playlist(s) failed, ${summary.deleted.length} deleted: ${JSON.stringify(summary.failed)}`,
			);
		}

		return summary;
	},
);

const REEMBED_BATCH_SIZE = 50;
const REEMBED_CONCURRENCY = 8;

export const reembedOutdatedSongs = inngest.createFunction(
	{ id: 'reembed-outdated-songs', concurrency: 1 },
	{ event: REEMBED_EVENT },
	async ({ event, step }) => {
		const songIds: string[] = [...new Set<string>(event.data?.songIds ?? [])];

		let reembedded = 0;
		for (let i = 0; i < songIds.length; i += REEMBED_BATCH_SIZE) {
			const batch = songIds.slice(i, i + REEMBED_BATCH_SIZE);
			reembedded += await step.run(`reembed-batch-${i / REEMBED_BATCH_SIZE}`, async () => {
				const rows = await getSongsByIds(batch);
				const limit = pLimit(REEMBED_CONCURRENCY);
				const results = await Promise.allSettled(
					rows.map((row) =>
						limit(async () => {
							if (row.embeddingVersion === EMBEDDING_VERSION) return false;
							await syncSongEmbedding(row);
							return true;
						}),
					),
				);
				const failed = results.filter((r) => r.status === 'rejected');
				if (failed.length > 0) {
					console.warn(
						`Re-embedding failed for ${failed.length}/${rows.length} songs: ${formatApiError((failed[0] as PromiseRejectedResult).reason)}`,
					);
				}
				return results.filter((r) => r.status === 'fulfilled' && r.value).length;
			});
		}

		return { requested: songIds.length, reembedded };
	},
);

export const scheduleWeeklyMixes = inngest.createFunction(
	{ id: 'schedule-weekly-mixes' },
	[{ cron: '0 */3 * * *' }, { event: 'weekly/schedule' }],
	async ({ step }) => {
		const mixes = await step.run('claim-due-weekly-mixes', async () => {
			const now = Date.now();
			const candidates = await prisma.weeklyMix.findMany({
				where: {
					enabled: true,
					OR: [{ nextRunAt: null }, { nextRunAt: { lte: new Date(now) } }],
				},
				select: {
					id: true,
					userId: true,
					refreshDay: true,
					timezone: true,
					lastRunAt: true,
					nextRunAt: true,
				},
				orderBy: { createdAt: 'asc' },
			});

			const claimed = await Promise.all(
				candidates.map(async (mix) => {
					const due = mix.nextRunAt !== null;
					const nextRunAt = nextWeeklyRunAt({
						refreshDay: mix.refreshDay,
						timezone: mix.timezone,
						lastRunAt: due ? new Date(now) : mix.lastRunAt,
						now,
					});
					// advance before running so a failing run isn't re-claimed every tick; old-value match blocks double claims
					try {
						const { count } = await prisma.weeklyMix.updateMany({
							where: { id: mix.id, nextRunAt: mix.nextRunAt },
							data: { nextRunAt },
						});
						return due && count === 1 ? { id: mix.id, userId: mix.userId } : null;
					} catch (err) {
						console.error(`[weekly] Failed to claim mix ${mix.id}:`, err);
						return null;
					}
				}),
			);
			return claimed.filter((m): m is { id: string; userId: string } => m !== null);
		});

		if (mixes.length === 0) return { scheduled: 0 };

		const now = Date.now();
		await step.sendEvent(
			'fan-out-weekly-runs',
			mixes.map((mix, index) => ({
				name: 'weekly/run',
				data: {
					weeklyMixId: mix.id,
					userId: mix.userId,
					immediate: false,
				},
				ts: now + index * WEEKLY_STAGGER_MS,
			})),
		);

		return { scheduled: mixes.length };
	},
);

async function pauseUserWeeklyMixesForAuth(userId: string) {
	await prisma.weeklyMix.updateMany({
		where: { userId, enabled: true },
		data: { enabled: false, pausedReason: 'reconnect_required' },
	});
}

export const runWeeklyMix = inngest.createFunction(
	{
		id: 'run-weekly-mix',
		timeouts: { finish: '5m' },
		// one run per mix at a time: an overlapping run would create a second playlist before the first saves its id
		concurrency: [{ limit: 2 }, { key: 'event.data.weeklyMixId', limit: 1 }],
		onFailure: async ({ event }) => {
			const weeklyMixId = event.data?.event?.data?.weeklyMixId as
				| string
				| undefined;
			if (!weeklyMixId) return;
			await prisma.weeklyMix.updateMany({
				where: { id: weeklyMixId },
				data: { lastSkippedAt: new Date() },
			});
		},
	},
	{ event: 'weekly/run' },
	async ({ event, step }) => {
		const weeklyMixId = event.data?.weeklyMixId as string | undefined;
		const immediate = Boolean(event.data?.immediate);
		if (!weeklyMixId) {
			throw new NonRetriableError('Missing weeklyMixId');
		}

		const mix = await step.run('load-weekly-mix', () =>
			prisma.weeklyMix.findUnique({
				where: { id: weeklyMixId },
				include: { user: { select: { settings: true } } },
			}),
		);
		if (!mix || !mix.enabled) {
			return { status: 'skipped', reason: 'disabled_or_missing' };
		}

		// not a quiet week: leaves consecutiveSkips alone so it can't count toward auto-pause
		if (!immediate && isWeeklyPlaylistTooFresh(mix.lastRunAt)) {
			return { status: 'skipped', reason: 'playlist_too_fresh' };
		}

		const listeningResult = await step.run(
			'fetch-listening-and-check-activity',
			async () => {
				try {
					const data = await getWeeklyListeningData({ userId: mix.userId });
					return { authLost: false as const, data };
				} catch (err) {
					if (err instanceof SpotifyNotConnectedError || isAuthRejection(err)) {
						await pauseUserWeeklyMixesForAuth(mix.userId);
						return { authLost: true as const };
					}
					rethrowIfRateLimited(err);
					throw err;
				}
			},
		);

		if (listeningResult.authLost) {
			return { status: 'paused', reason: 'reconnect_required' };
		}

		const { data: listening } = listeningResult;

		if (!immediate && mix.lastTrackIds.length > 0) {
			const activity = decideWeeklyActivity({
				lastTrackIds: mix.lastTrackIds,
				activityTrackIds: listening.activityTrackIds,
				consecutiveSkips: mix.consecutiveSkips,
			});
			if (!activity.refresh) {
				const { matches, required, consecutiveSkips, optedOut } = activity;
				await step.run('record-weekly-skip', () =>
					prisma.weeklyMix.update({
						where: { id: mix.id },
						data: {
							consecutiveSkips,
							lastSkippedAt: new Date(),
							...(optedOut
								? { enabled: false, pausedReason: 'inactive' }
								: {}),
						},
					}),
				);
				return {
					status: optedOut ? 'opted_out' : 'skipped',
					matches,
					required,
					consecutiveSkips,
				};
			}
		}

		const stored = (mix.options ?? {}) as unknown as StoredWeeklyOptions;
		const generationOptions = resolveWeeklyGenerationOptions(
			stored,
			mix.user.settings,
		);
		const artist = stored.artist ?? null;

		const pickedSeeds = pickCohesiveWeeklySeeds(
			listening.shortTerm,
			listening.mediumTerm,
			mix.lastSeedIds,
		);

		if (!artist && pickedSeeds.length < MIN_SEEDS) {
			await step.run('record-weekly-no-history', () =>
				prisma.weeklyMix.update({
					where: { id: mix.id },
					data: { lastSkippedAt: new Date() },
				}),
			);
			return { status: 'skipped', reason: 'not_enough_listening_history' };
		}

		const result = await step.run('generate-weekly-tracks', async () => {
			try {
				if (artist) {
					return await generateArtistPlaylist(
						artist,
						pickedSeeds,
						mix.userId,
						'spotify',
						undefined,
						undefined,
						generationOptions,
					);
				}
				return await generateSeedPlaylist(
					pickedSeeds,
					generationOptions,
					mix.userId,
					'spotify',
				);
			} finally {
				await flushReembedQueue();
			}
		});

		if (!result.tracks?.length && result.unmet === 'different_sound') {
			await step.run('record-weekly-different-sound-unmet', () =>
				prisma.weeklyMix.update({
					where: { id: mix.id },
					data: { lastSkippedAt: new Date() },
				}),
			);
			return { status: 'skipped', reason: 'not_enough_different_sound' };
		}

		if (!result.tracks?.length) {
			throw new Error(result.error || 'Failed to generate weekly tracks');
		}

		const dateLabel = new Date().toLocaleDateString('en-US', {
			month: 'short',
			day: 'numeric',
		});
		const description = `Updated ${dateLabel} by HearItFresh Weekly — save your favorites before next week`;
		const authCtx: ProviderAuthCtx = { userId: mix.userId };

		const written = await step.run('write-weekly-playlist', async () => {
			if (mix.playlistId) {
				const replaced = await replaceSpotifyPlaylist(
					mix.playlistId,
					mix.name,
					description,
					result.tracks,
					authCtx,
				);
				if (replaced.status === 'replaced') {
					return {
						authLost: false as const,
						replacedExisting: true,
						playlist: replaced.playlist,
					};
				}
				if (replaced.status === 'userAccountFailed') {
					await pauseUserWeeklyMixesForAuth(mix.userId);
					return { authLost: true as const };
				}
			}

			const created = await getProvider('spotify').createPlaylist(
				mix.name,
				description,
				authCtx,
			);
			if ('isError' in created) {
				if (isAuthRejection(created.err)) {
					await pauseUserWeeklyMixesForAuth(mix.userId);
					return { authLost: true as const };
				}
				throwPlaylistCreationError(created.err);
			}

			if (!created.ownedByUser) {
				await pauseUserWeeklyMixesForAuth(mix.userId);
				return { authLost: true as const };
			}

			try {
				await getProvider('spotify').addTracksToPlaylist(
					result.tracks,
					created.externalId,
					authCtx,
				);
			} catch (err) {
				if (isAuthRejection(err)) {
					await discardUnwritableUserPlaylist(created.externalId, authCtx);
					await pauseUserWeeklyMixesForAuth(mix.userId);
					return { authLost: true as const };
				}
				rethrowIfRateLimited(err);
				throw err;
			}

			return {
				authLost: false as const,
				replacedExisting: false,
				playlist: created,
			};
		});

		if (written.authLost) {
			return { status: 'paused', reason: 'reconnect_required' };
		}

		const { playlist, replacedExisting } = written;
		const trackIds = result.tracks.map((t) => t.externalId);
		const sourceId = WEEKLY_SOURCE_ID;

		await step.run('persist-weekly-result', async () => {
			await addGeneratedSongsForUser(mix.userId, trackIds, 'spotify');

			const now = new Date();
			// re-read: the user may have changed the day or timezone while this run was generating
			const schedule =
				(await prisma.weeklyMix.findUnique({
					where: { id: mix.id },
					select: { refreshDay: true, timezone: true },
				})) ?? mix;
			await prisma.weeklyMix.update({
				where: { id: mix.id },
				data: {
					playlistId: playlist.externalId,
					playlistLink: playlist.link,
					lastTrackIds: trackIds,
					lastSeedIds: pickedSeeds.map((s) => s.id),
					lastRunAt: now,
					nextRunAt: nextWeeklyRunAt({
						refreshDay: schedule.refreshDay,
						timezone: schedule.timezone,
						lastRunAt: now,
						now: now.getTime(),
					}),
					consecutiveSkips: 0,
					pausedReason: null,
				},
			});

			const createdRecord = await (prisma.generatedPlaylist.create as any)({
				data: {
					userId: mix.userId,
					sourcePlaylistId: sourceId,
					playlistId: playlist.externalId,
					playlistName: mix.name,
					playlistLink: playlist.link,
					provider: 'spotify',
					ownedByUser: true,
					status: 'completed',
					seeds: pickedSeeds,
					completedAt: now,
					event: {
						name: 'weekly/run',
						data: {
							options: generationOptions,
							...(artist
								? { artistName: artist.name, artistImage: artist.image }
								: {}),
						},
					},
				},
			});

			if (replacedExisting) {
				await markSpotifyPlaylistReplaced(
					mix.userId,
					playlist.externalId,
					createdRecord.id,
				);
			}

			await addUserHistory(mix.userId, sourceId, {
				id: sourceId,
				name: WEEKLY_SOURCE_NAME,
				provider: 'spotify',
			});
		});

		return {
			status: 'completed',
			playlistId: playlist.externalId,
			link: playlist.link,
			replacedExisting,
		};
	},
);