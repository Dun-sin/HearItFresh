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
	RESOLVE_HEADROOM,
	createAbortGuard,
	fillableCount,
	resolveSpotifyTracksToRefs,
	scoreTracks,
	selectForResolve,
	LYRIC_SCORING_CONCURRENCY,
	titleKey,
	type CandidateTrack,
	type RankedRef,
	type ResolvedRefs,
	type SeedInput,
} from './shared';
import type { DbMatch } from './dbMatches';
import type { PlaylistHistory } from './history';
import { hasPaceMix, isInstrumental } from '../pace/mix';
import { hasYearRange } from '../releaseYear/range';
import { hasActiveThemeFilter } from '../themes/filter';
import { relatedSourceArtists } from '../seedRoles';
import { getSpotifyStats } from '../spotify';
import type { PaceBudget } from '../pace/reccobeats';
import type { AudioEmbeddingPair } from '../audio/embed';
import type { AudioBudget } from '../audio/persist';
import { hasSoundMix } from '../audio/similarity';
import { fetchGenreArtistGroups } from '../genres/pool';

type FetchLimits = { maxArtists: number; albumsPerArtist?: number };

const DEFAULT_MAX_ARTISTS = 80;
const PACED_MAX_ARTISTS = 160;
const THEMED_MAX_ARTISTS = 150;
const MAX_FETCH_ARTISTS = 200;

const MIN_EMBEDDING_POOL = 500;
const MAX_POOL_TOP_UPS = 2;
// fewer artists than this can return under 30 albums, which makes getEveryAlbum sleep and retry
const MIN_TOP_UP_ARTISTS = 20;
const TOP_UP_HEADROOM = 1.2;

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

		try {
			if (!artistPool) {
				const [related, genreGroups] = await Promise.all([
					fetchRelatedArtistPool(targetArtists, options, signal),
					fetchGenreArtistGroups({
						seeds: seedAudioEmbeddings,
						ignoreGenre: options?.ignoreGenre,
						isNotPopular: options?.isNotPopular,
						signal,
					}),
				]);
				artistPool = [related, ...genreGroups];
			}
			const pool = artistPool;
			throwIfAborted();

			const newTracks: CandidateTrack[] = [];
			const poolIds = new Set<string>();
			const poolTitles = new Set<string>();
			let artistsFetched = 0;

			const fetchCandidates = async (maxArtists?: number) => {
				const fetchStartedAt = Date.now();
				const statsBefore = getSpotifyStats();
				const finalList = pickRelatedArtists(
					pool,
					usedArtistNames,
					maxArtists,
				);
				if (finalList.length === 0) return false;

				usedArtistNames.push(...finalList.map(artistNameOf));
				artistsFetched += finalList.length;

				const albums = await getEveryAlbum(finalList, signal, {
					maxAlbumsPerArtist: fetchLimits?.albumsPerArtist,
					yearRange: options?.yearRange,
				});
				throwIfAborted();

				const aiTracks = ((await getAllTracks(
					albums,
					2,
					true,
					signal,
				)) ?? []) as any[];
				throwIfAborted();

				const before = newTracks.length;
				for (const t of aiTracks) {
					const key = titleKey(t.name, t.artistName);
					if (
						checkedTrackIds.has(t.id) ||
						checkedTrackTitles.has(key) ||
						poolIds.has(t.id) ||
						poolTitles.has(key) ||
						isInstrumental(t.name)
					)
						continue;
					poolIds.add(t.id);
					poolTitles.add(key);
					newTracks.push({
						spotifyId: t.id,
						name: t.name,
						artistName: t.artistName,
						albumName: t.albumName,
						releaseYear: t.releaseYear,
					});
				}

				const stats = getSpotifyStats();
				console.log(
					`Round ${attempt + 1} fetch: ${finalList.length} artists, ${albums.length} albums, ${aiTracks.length} tracks, ${newTracks.length - before} new (pool ${newTracks.length}) in ${((Date.now() - fetchStartedAt) / 1000).toFixed(1)}s (Spotify: ${stats.calls - statsBefore.calls} calls, ${stats.rateLimited - statsBefore.rateLimited} rate-limited, ${stats.failed - statsBefore.failed} failed)`,
				);
				return true;
			};

			if (!(await fetchCandidates(fetchLimits?.maxArtists))) break;

			for (
				let topUp = 0;
				topUp < MAX_POOL_TOP_UPS && newTracks.length < MIN_EMBEDDING_POOL;
				topUp++
			) {
				const tracksPerArtist = newTracks.length / Math.max(artistsFetched, 1);
				const shortfall = MIN_EMBEDDING_POOL - newTracks.length;
				const wanted =
					tracksPerArtist > 0
						? Math.ceil((shortfall / tracksPerArtist) * TOP_UP_HEADROOM)
						: MAX_FETCH_ARTISTS;
				try {
					const fetched = await fetchCandidates(
						Math.min(Math.max(wanted, MIN_TOP_UP_ARTISTS), MAX_FETCH_ARTISTS),
					);
					if (!fetched) break;
				} catch (e) {
					if (signal?.aborted) throw e;
					console.warn(
						`Round ${attempt + 1} top-up failed, scoring the ${newTracks.length} tracks already fetched: ${formatApiError(e)}`,
					);
					break;
				}
			}

			if (newTracks.length === 0) continue;

			const scoringStartedAt = Date.now();
			const pLimitInstance = pLimit(LYRIC_SCORING_CONCURRENCY);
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
					audioTarget:
						paced || hasSoundMix(options?.soundMix)
							? undefined
							: {
									count:
										Math.max(
											PLAYLIST_SIZE -
												fillableCount(
													accumulatedRefs,
													undefined,
													options?.isDifferentSound,
												),
											0,
										) + RESOLVE_HEADROOM,
									differentSound: options?.isDifferentSound,
								},
				},
			);
			throwIfAborted();
			console.log(
				`Round ${attempt + 1} scoring: ${scoredTracks.length}/${newTracks.length} tracks passed in ${((Date.now() - scoringStartedAt) / 1000).toFixed(1)}s`,
			);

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
