import pLimit from 'p-limit';
import { findSimilarSongs } from '../db';
import { syncSongEmbedding } from '../processSong';
import { isAlternateVersion } from '../songKey';
import { DB_SIMILAR_SONGS_LIMIT, formatApiError } from '../utils';
import type { ProviderName } from '../providers/types';
import { hasActiveThemeFilter } from '../themes/filter';
import { isInstrumental, paceOf } from '../pace/mix';
import { syncAudioFeatures } from '../pace/persist';
import { createPaceBudget } from '../pace/reccobeats';
import type { AudioEmbeddingPair } from '../audio/embed';
import {
	createAudioBudget,
	syncAudioEmbeddings,
	type AudioEmbeddableRow,
} from '../audio/persist';
import { scoreAudioAgainstSeeds } from '../audio/similarity';
import {
	CUTOFF,
	byRankDesc,
	keepInYearRange,
	keepMatchingThemes,
	markFillIns,
	scoreAgainstSeeds,
	titleKey,
	uniqueSongs,
	type RankedRef,
	type ScoringFilters,
} from './shared';
import type { PlaylistHistory } from './history';

export type DbMatch = RankedRef & { title: string };

type DbMatchFilters = Omit<ScoringFilters, 'seedAudioEmbeddings'> & {
	/** Awaited only once the lyric matches are in, so seed audio can still be loading. */
	seedAudioEmbeddings?: AudioEmbeddingPair[] | Promise<AudioEmbeddingPair[]>;
};

const EMBED_SYNC_CONCURRENCY = 8;

async function currentEmbedding(
	song: any,
	signal?: AbortSignal,
): Promise<number[] | null> {
	try {
		return await syncSongEmbedding(song, signal, { deferOutdated: true });
	} catch (err) {
		if (signal?.aborted) throw err;
		console.error(`Failed to embed ${song.title}, leaving it out: ${formatApiError(err)}`);
		return null;
	}
}

async function scoreDbMatches(
	dbSimilar: any[],
	seedEmbeddings: number[][],
	provider: ProviderName,
	{
		signal,
		themeFilters,
		yearRange,
		paceBudget = createPaceBudget(),
		seedAudioEmbeddings: seedAudioInput = [],
		audioBudget = createAudioBudget(),
		ignoreGenre = false,
		enforceAudioCutoff = true,
	}: DbMatchFilters,
): Promise<DbMatch[]> {
	const limit = pLimit(EMBED_SYNC_CONCURRENCY);
	const embedded = await Promise.all(
		dbSimilar
			.filter(
				(song: any) =>
					!isInstrumental(song.title ?? '') && !isAlternateVersion(song.title ?? ''),
			)
			.map((song: any) =>
				limit(async () => ({ song, emb: await currentEmbedding(song, signal) })),
			),
	);

	const survivors = embedded.flatMap(({ song, emb }) => {
		if (!emb) return [];

		const scored = scoreAgainstSeeds(emb, seedEmbeddings);
		if (scored.maxScore < CUTOFF) return [];

		return [{ song, scored }];
	});

	const themed = hasActiveThemeFilter(themeFilters)
		? await keepMatchingThemes(survivors, themeFilters, signal)
		: survivors;

	const matches = await keepInYearRange(themed, yearRange, signal);
	const seedAudioEmbeddings = await seedAudioInput;

	const [features, audioEmbeddings] = await Promise.all([
		syncAudioFeatures(
			matches.map(({ song }) => song),
			paceBudget,
			signal,
		),
		seedAudioEmbeddings.length > 0
			? syncAudioEmbeddings(
					matches.map(({ song }) => song as AudioEmbeddableRow),
					audioBudget,
					signal,
				)
			: Promise.resolve(new Map<string, AudioEmbeddingPair | null>()),
	]);

	const scored = matches
		.filter(({ song }) => !isInstrumental(song.title ?? '', features.get(song.id)))
		.map(({ song, scored }) => ({
			provider,
			externalId: song.externalId,
			title: song.title ?? '',
			artistName: song.artist ?? '',
			...scored,
			...scoreAudioAgainstSeeds(
				audioEmbeddings.get(song.id),
				seedAudioEmbeddings,
				{ ignoreGenre },
			),
			pace: paceOf(features.get(song.id)),
			fromDb: true,
		}));

	const ranked = markFillIns(scored, enforceAudioCutoff).sort(byRankDesc);

	return uniqueSongs(
		ranked,
		(m) => m.title,
		(m) => m.artistName,
	);
}

export async function findDbMatches(
	seedEmbeddings: number[][],
	seedIds: string[],
	history: PlaylistHistory,
	provider: ProviderName,
	filters: DbMatchFilters = {},
): Promise<DbMatch[]> {
	const excludeIds = [...seedIds, ...history.ids];
	const dbSimilar = await findSimilarSongs(
		seedEmbeddings,
		excludeIds,
		DB_SIMILAR_SONGS_LIMIT,
		provider,
	);

	const unheard = dbSimilar.filter(
		(song: any) =>
			!history.titles.has(titleKey(song.title ?? '', song.artist ?? '')),
	);

	return scoreDbMatches(unheard, seedEmbeddings, provider, filters);
}
