import { formatApiError } from '../utils';
import {
	getAllTracks,
	getEveryAlbum,
	fetchRelatedArtistPool,
	pickRelatedArtists,
	artistNameOf,
	type RelatedArtistPool,
} from '../helpers';
import type { GenerationOptions } from '@/app/types';
import type { ProviderAuthCtx, ProviderName } from '../providers/types';

import pLimit from 'p-limit';
import {
	PLAYLIST_SIZE,
	createAbortGuard,
	fillableCount,
	resolveSpotifyTracksToRefs,
	scoreTracks,
	selectForResolve,
	titleKey,
	type CandidateTrack,
	type RankedRef,
	type ResolvedRefs,
	type SeedInput,
} from './shared';
import type { DbMatch } from './dbMatches';
import type { PlaylistHistory } from './history';
import { hasPaceMix } from '../pace/mix';
import { hasYearRange } from '../releaseYear/range';
import { hasActiveThemeFilter } from '../themes/filter';
import { relatedSourceArtists } from '../seedRoles';
import { getSpotifyStats } from '../spotify';
import type { PaceBudget } from '../pace/reccobeats';
import type { AudioEmbeddingPair } from '../audio/embed';
import type { AudioBudget } from '../audio/persist';
import { hasSoundMix } from '../audio/similarity';

type FetchLimits = { maxArtists: number; albumsPerArtist?: number };

const DEFAULT_MAX_ARTISTS = 80;
const PACED_MAX_ARTISTS = 160;
const THEMED_MAX_ARTISTS = 150;
const MAX_FETCH_ARTISTS = 200;

function resolveFetchLimits(
	options?: GenerationOptions,
): FetchLimits | undefined {
	const paced = hasPaceMix(options?.paceMix);
	const themed = hasActiveThemeFilter(options?.themeFilters);
	const strictCount =
		Number(Boolean(options?.isDifferentSound)) +
		Number(hasYearRange(options?.yearRange)) +
		Number(Boolean(options?.isNotPopular));

	if (!paced && !themed && strictCount === 0) return undefined;

	let maxArtists = paced
		? PACED_MAX_ARTISTS
		: themed
			? THEMED_MAX_ARTISTS
			: DEFAULT_MAX_ARTISTS;

	if (paced && themed) maxArtists += 30;
	maxArtists += strictCount * 30;
	maxArtists = Math.min(maxArtists, MAX_FETCH_ARTISTS);

	const albumsPerArtist =
		paced && !themed && strictCount === 0
			? 2
			: hasYearRange(options?.yearRange) && !paced
				? 4
				: 3;

	return { maxArtists, albumsPerArtist };
}

export async function expandWithRelatedArtists({
	seeds,
	options,
	seedEmbeddings,
	seedAudioEmbeddings = [],
	existing,
	history,
	provider,
	authCtx,
	paceBudget,
	audioBudget,
	signal,
}: {
	seeds: SeedInput[];
	options: GenerationOptions;
	seedEmbeddings: number[][];
	seedAudioEmbeddings?: AudioEmbeddingPair[];
	existing: DbMatch[];
	history: PlaylistHistory;
	provider: ProviderName;
	authCtx: ProviderAuthCtx;
	paceBudget: PaceBudget;
	audioBudget?: AudioBudget;
	signal?: AbortSignal;
}): Promise<ResolvedRefs> {
	const throwIfAborted = createAbortGuard(signal);

	let hitQuotaLimit = false;
	const accumulatedRefs: RankedRef[] = [...existing];
	const checkedTrackIds = new Set<string>([
		...history.ids,
		...existing.map((r) => r.externalId),
	]);
	const checkedTrackTitles = new Set<string>([
		...history.titles,
		...existing.map((r) => titleKey(r.title, r.artistName)),
	]);
	const targetArtists = Array.from(
		new Set(seeds.flatMap(relatedSourceArtists)),
	);
	const usedArtistNames: string[] = Array.from(
		new Set(seeds.flatMap((s) => s.artist)),
	);
	let artistPool: RelatedArtistPool | null = null;

	const ROUND_2_MIN_TRACKS = 70;
	const paced = hasPaceMix(options?.paceMix);
	const attempts = paced ? 1 : 2;
	const fetchLimits = resolveFetchLimits(options);

	for (let attempt = 0; attempt < attempts; attempt++) {
		const target = attempt === 0 ? PLAYLIST_SIZE : ROUND_2_MIN_TRACKS;
		if (
			fillableCount(
				accumulatedRefs,
				options?.paceMix,
				options?.isDifferentSound,
			) >= target
		)
			break;
		throwIfAborted();

		const roundStartedAt = Date.now();
		const statsBefore = getSpotifyStats();

		try {
			artistPool ??= await fetchRelatedArtistPool(
				targetArtists,
				options,
				signal,
			);
			throwIfAborted();

			const finalList = pickRelatedArtists(
				artistPool,
				usedArtistNames,
				fetchLimits?.maxArtists,
			);
			if (finalList.length === 0) break;

			usedArtistNames.push(...finalList.map(artistNameOf));

			const albums = await getEveryAlbum(finalList, signal, {
				maxAlbumsPerArtist: fetchLimits?.albumsPerArtist,
				yearRange: options?.yearRange,
			});
			throwIfAborted();

			const aiTracks = (await getAllTracks(
				albums as string[],
				2,
				true,
				signal,
			)) as any[];

			const stats = getSpotifyStats();
			console.log(
				`Round ${attempt + 1}: ${finalList.length} artists, ${albums.length} albums, ${aiTracks?.length ?? 0} tracks in ${((Date.now() - roundStartedAt) / 1000).toFixed(1)}s (Spotify: ${stats.calls - statsBefore.calls} calls, ${stats.rateLimited - statsBefore.rateLimited} rate-limited, ${stats.failed - statsBefore.failed} failed)`,
			);

			if (!aiTracks || aiTracks.length === 0) continue;

			const newTracks = aiTracks
				.filter(
					(t: any) =>
						!checkedTrackIds.has(t.id) &&
						!checkedTrackTitles.has(titleKey(t.name, t.artistName)),
				)
				.map(
					(t: any): CandidateTrack => ({
						spotifyId: t.id,
						name: t.name,
						artistName: t.artistName,
						albumName: t.albumName,
						releaseYear: t.releaseYear,
					}),
				);

			const pLimitInstance = pLimit(15);
			const scoredTracks = await scoreTracks(
				newTracks,
				seedEmbeddings,
				pLimitInstance,
				{
					signal,
					themeFilters: options?.themeFilters,
					yearRange: options?.yearRange,
					paceBudget,
					seedAudioEmbeddings,
					audioBudget,
					ignoreGenre: options?.ignoreGenre,
					enforceAudioCutoff:
						!options?.isDifferentSound && !hasSoundMix(options?.soundMix),
				},
			);
			throwIfAborted();

			const acceptedTracks = selectForResolve(
				scoredTracks,
				accumulatedRefs,
				options?.paceMix,
				options?.isDifferentSound,
			);

			const { refs: newRefs, quotaExhausted } =
				await resolveSpotifyTracksToRefs(acceptedTracks, provider, authCtx);
			if (quotaExhausted) hitQuotaLimit = true;

			accumulatedRefs.push(...newRefs);
			newRefs.forEach((r) => checkedTrackIds.add(r.externalId));
			acceptedTracks.forEach((t) =>
				checkedTrackTitles.add(titleKey(t.name, t.artistName)),
			);
		} catch (e) {
			if (signal?.aborted) throw e;
			console.warn(
				`Expansion attempt ${attempt + 1} failed, keeping ${accumulatedRefs.length} tracks: ${formatApiError(e)}`,
			);
			break;
		}
	}

	return { refs: accumulatedRefs, quotaExhausted: hitQuotaLimit };
}
