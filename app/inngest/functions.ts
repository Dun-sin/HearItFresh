import {
	generateArtistPlaylist,
	generateSeedPlaylist,
} from '../lib/generatePlaylist';
import { getProvider } from '../lib/providers';
import {
	discardUnwritableUserPlaylist,
	isAuthRejection,
	replaceSpotifyPlaylist,
} from '../lib/providers/spotify';
import type {
	ProviderAuthCtx,
	ProviderName,
	ProviderPlaylist,
} from '../lib/providers/types';
import { NonRetriableError, RetryAfterError } from 'inngest';
import { inngest } from './client';
import prisma from '../lib/prisma';
import {
	getDummyApi,
	SpotifyAppAccountUnavailableError,
} from '../lib/spotify-dummy-auth';
import { spotifyErrors } from '../lib/retry';
import {
	addGeneratedSongsForUser,
	markSpotifyPlaylistReplaced,
} from '../lib/db';
import { buildArtistPlaylistName } from '../lib/helpers';
import { validateGenerationRequest } from '../lib/generatePlaylist/validate';

const USER_PLAYLIST_UNWRITABLE =
	"Spotify rejected the user's token while adding tracks to their own playlist";
const STALE_PLAYLIST_BATCH_SIZE = 25;
const SPOTIFY_PLAYLIST_PAGE_SIZE = 50;

type OwnedPlaylist = { id: string; name: string };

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