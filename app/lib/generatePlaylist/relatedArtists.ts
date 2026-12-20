import { formatApiError } from '../utils';
import {
	getAllTracks,
	getEveryAlbum,
	fetchRelatedArtistPool,
	pickRelatedArtists,
	artistNameOf,
	type RelatedArtistPool,
} from '../helpers';
import type { AlbumPick } from '../spotify';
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
	LYRIC_SEARCH_CONCURRENCY,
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

const DEFAULT_MAX_ARTISTS = 80;
const FILTERED_MAX_ARTISTS = 100;
const EXTRA_FILTER_ARTISTS = 10;
const MAX_FETCH_ARTISTS = 120;

const MIN_EMBEDDING_POOL = 500;
const MAX_POOL_TOP_UPS = 3;
// fewer artists than this can return under 30 albums, which makes getEveryAlbum sleep and retry
const MIN_TOP_UP_ARTISTS = 20;
const TOP_UP_HEADROOM = 1.2;

function resolveMaxArtists(options?: GenerationOptions): number {
	const filters = [
		hasPaceMix(options?.paceMix),
		hasActiveThemeFilter(options?.themeFilters),
		Boolean(options?.isDifferentSound),
		hasYearRange(options?.yearRange),
		Boolean(options?.isNotPopular),
	].filter(Boolean).length;
	const paceOrThemes =
		hasPaceMix(options?.paceMix) || hasActiveThemeFilter(options?.themeFilters);

	const base = paceOrThemes ? FILTERED_MAX_ARTISTS : DEFAULT_MAX_ARTISTS;
	const extraFilters = paceOrThemes ? filters - 1 : filters;
	return Math.min(base + extraFilters * EXTRA_FILTER_ARTISTS, MAX_FETCH_ARTISTS);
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
	/** May still be loading; artist and album fetching start without it. */
	seedAudioEmbeddings?: AudioEmbeddingPair[] | Promise<AudioEmbeddingPair[]>;
	/** May still be loading; awaited once the first candidates are fetched. */
	existing: DbMatch[] | Promise<DbMatch[]>;
	history: PlaylistHistory;
	provider: ProviderName;
	authCtx: ProviderAuthCtx;
	paceBudget: PaceBudget;
	audioBudget?: AudioBudget;
	signal?: AbortSignal;
}): Promise<ResolvedRefs> {
	const throwIfAborted = createAbortGuard(signal);

	let hitQuotaLimit = false;
	const accumulatedRefs: RankedRef[] = [];
	const checkedTrackIds = new Set<string>(history.ids);
	const checkedTrackTitles = new Set<string>(history.titles);
	let existingApplied = false;
	const applyExisting = async () => {
		if (existingApplied) return;
		existingApplied = true;
		const rows = await existing;
		accumulatedRefs.push(...rows);
		for (const row of rows) {
			checkedTrackIds.add(row.externalId);
			checkedTrackTitles.add(titleKey(row.title, row.artistName));
		}
	};
	const targetArtists = Array.from(
		new Set(seeds.flatMap(relatedSourceArtists)),
	);
	const usedArtistNames: string[] = Array.from(
		new Set(seeds.flatMap((s) => s.artist)),
	);
	let artistPool: RelatedArtistPool | null = null;

	const ROUND_2_MIN_TRACKS = 60;
	const paced = hasPaceMix(options?.paceMix);
	const attempts = paced ? 1 : 2;
	const maxArtists = resolveMaxArtists(options);
	const spareReleases: AlbumPick[][] = [];
	const fetchedReleases = new Set<string>();

	// round-robin across artists so one deep discography can't fill the top-up
	const drawSpareReleases = (wantedTracks: number): AlbumPick[] => {
		const drawn: AlbumPick[] = [];
		let expected = 0;
		while (expected < wantedTracks) {
			let progressed = false;
			for (const list of spareReleases) {
				if (expected >= wantedTracks) break;
				let release = list.shift();
				while (release && fetchedReleases.has(release.id)) release = list.shift();
				if (!release) continue;
				drawn.push(release);
				fetchedReleases.add(release.id);
				expected += release.artistIds ? 1 : 2;
				progressed = true;
			}
			if (!progressed) break;
		}
		return drawn;
	};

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
					Promise.resolve(seedAudioEmbeddings).then((seeds) =>
						fetchGenreArtistGroups({
							seeds,
							ignoreGenre: options?.ignoreGenre,
							isNotPopular: options?.isNotPopular,
							signal,
						}),
					),
				]);
				artistPool = [related, ...genreGroups];
			}
			const pool = artistPool;
			throwIfAborted();

			const newTracks: CandidateTrack[] = [];
			const poolIds = new Set<string>();
			const poolTitles = new Set<string>();
			let artistsFetched = 0;

			const addTracksFrom = async (albums: AlbumPick[]) => {
				albums.forEach((album) => fetchedReleases.add(album.id));
				const aiTracks = ((await getAllTracks(albums, 2, true, signal)) ?? []) as any[];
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
				return { tracks: aiTracks.length, added: newTracks.length - before };
			};

			const logFetch = (
				what: string,
				albums: number,
				{ tracks, added }: { tracks: number; added: number },
				startedAt: number,
				statsBefore: ReturnType<typeof getSpotifyStats>,
			) => {
				const stats = getSpotifyStats();
				console.log(
					`Round ${attempt + 1} ${what}, ${albums} albums, ${tracks} tracks, ${added} new (pool ${newTracks.length}) in ${((Date.now() - startedAt) / 1000).toFixed(1)}s (Spotify: ${stats.calls - statsBefore.calls} calls, ${stats.rateLimited - statsBefore.rateLimited} rate-limited, ${stats.failed - statsBefore.failed} failed)`,
				);
			};

			const fetchArtists = async (limit: number) => {
				const startedAt = Date.now();
				const statsBefore = getSpotifyStats();
				const finalList = pickRelatedArtists(pool, usedArtistNames, limit);
				if (finalList.length === 0) return false;

				usedArtistNames.push(...finalList.map(artistNameOf));
				artistsFetched += finalList.length;

				const { albums, spare } = await getEveryAlbum(finalList, signal, {
					yearRange: options?.yearRange,
				});
				throwIfAborted();
				spareReleases.push(...spare);

				const result = await addTracksFrom(albums);
				logFetch(`fetch: ${finalList.length} artists`, albums.length, result, startedAt, statsBefore);
				return true;
			};

			const fetchSpare = async () => {
				const startedAt = Date.now();
				const statsBefore = getSpotifyStats();
				const albums = drawSpareReleases(
					Math.ceil((MIN_EMBEDDING_POOL - newTracks.length) * TOP_UP_HEADROOM),
				);
				if (albums.length === 0) return false;

				const result = await addTracksFrom(albums);
				logFetch('spare releases', albums.length, result, startedAt, statsBefore);
				return true;
			};

			await fetchArtists(maxArtists);

			await applyExisting();
			const unseen = newTracks.filter(
				(t) =>
					!checkedTrackIds.has(t.spotifyId) &&
					!checkedTrackTitles.has(titleKey(t.name, t.artistName)),
			);
			newTracks.splice(0, newTracks.length, ...unseen);

			for (
				let topUp = 0;
				topUp < MAX_POOL_TOP_UPS && newTracks.length < MIN_EMBEDDING_POOL;
				topUp++
			) {
				try {
					if (await fetchSpare()) continue;

					const room = MAX_FETCH_ARTISTS - artistsFetched;
					if (room <= 0) break;
					const tracksPerArtist = newTracks.length / Math.max(artistsFetched, 1);
					const shortfall = MIN_EMBEDDING_POOL - newTracks.length;
					const wanted =
						tracksPerArtist > 0
							? Math.ceil((shortfall / tracksPerArtist) * TOP_UP_HEADROOM)
							: room;
					if (!(await fetchArtists(Math.min(Math.max(wanted, MIN_TOP_UP_ARTISTS), room))))
						break;
				} catch (e) {
					if (signal?.aborted) throw e;
					console.warn(
						`Round ${attempt + 1} top-up failed, scoring the ${newTracks.length} tracks already fetched: ${formatApiError(e)}`,
					);
					break;
				}
			}

			if (newTracks.length === 0) continue;

			const seedAudio = await seedAudioEmbeddings;
			const scoringStartedAt = Date.now();
			const scoredTracks = await scoreTracks(
				newTracks,
				seedEmbeddings,
				pLimit(LYRIC_SEARCH_CONCURRENCY),
				{
					signal,
					themeFilters: options?.themeFilters,
					yearRange: options?.yearRange,
					paceBudget,
					seedAudioEmbeddings: seedAudio,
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

	// a failed fetch can break out before the DB matches were merged in
	await applyExisting();
	return { refs: accumulatedRefs, quotaExhausted: hitQuotaLimit };
}
