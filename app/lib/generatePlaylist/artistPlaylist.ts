'use server';

import { formatApiError } from '../utils';
import { getProvider } from '../providers';
import type { ProviderAuthCtx, ProviderName } from '../providers/types';
import type { GenerationOptions } from '@/app/types';

import pLimit from 'p-limit';
import { ensureCatalogAuth } from '../spotifyApi';
import {
	createAbortGuard,
	finalizeTracks,
	prepareSeedEmbeddings,
	resolveSpotifyTracksToRefs,
	scoreTracks,
	selectForResolve,
	LYRIC_SCORING_CONCURRENCY,
	titleKey,
	uniqueSongs,
	type CandidateTrack,
	type GenerationResult,
	type SeedInput,
} from './shared';
import { loadPlaylistHistory } from './history';
import { hasActiveThemeFilter } from '../themes/filter';
import { warmAudioEmbedding, type AudioEmbeddingPair } from '../audio/embed';
import { NO_SEEDS_OR_THEMES_ERROR } from '../userFacingErrors';

/**
 * Artist-only generation path. Instead of expanding through related artists,
 * this pulls the selected artist's full discography, scores those tracks
 * against the provided lyric/embedding seeds, keeps the tracks that pass the
 * similarity cutoff, ranks by strongest match, and returns up to 100 refs.
 * With no seeds, the theme filters alone narrow the discography, which keeps
 * its original order.
 */
export async function generateArtistPlaylist(
	artist: { id: string; name: string },
	seeds: SeedInput[],
	userId?: string,
	provider: ProviderName = 'spotify',
	signal?: AbortSignal,
	guestCredentials?: ProviderAuthCtx['guestCredentials'],
	filters?: Pick<GenerationOptions, 'themeFilters' | 'paceMix' | 'yearRange'>,
): Promise<GenerationResult> {
	const authCtx: ProviderAuthCtx = { userId, guestCredentials };
	const throwIfAborted = createAbortGuard(signal);

	const seeded = seeds.length > 0;
	if (!seeded && !hasActiveThemeFilter(filters?.themeFilters)) {
		return { tracks: [], error: NO_SEEDS_OR_THEMES_ERROR };
	}

	try {
		throwIfAborted();
		if (seeded) warmAudioEmbedding();
		await ensureCatalogAuth();
		console.log(
			`Generating artist playlist for ${artist.name} (provider=${provider}, ${seeded ? `${seeds.length} seeds` : 'themes only'})...`,
		);

		const seedSpotifyIds = seeds.map((s) => s.id);

		let seedEmbeddings: number[][] = [];
		let seedAudioEmbeddings: AudioEmbeddingPair[] = [];
		if (seeded) {
			const prepared = await prepareSeedEmbeddings(
				seeds,
				provider,
				signal,
				filters?.themeFilters,
				undefined,
				{ allowSoundOnly: true },
			);
			if ('error' in prepared) {
				return { tracks: [], error: prepared.error };
			}
			seedEmbeddings = prepared.seedEmbeddings;
			seedAudioEmbeddings = prepared.seedAudioEmbeddings;
		}

		throwIfAborted();
		// For Spotify, `artist.id` is the Spotify artist id. For YouTube the same
		// field is interpreted as a YouTube channel id (artist search is
		// Spotify-only in v1, so the YouTube path here is best-effort).
		const providerImpl = getProvider(provider);
		const discography = await providerImpl.getArtistDiscographyTracks(
			artist.id,
			signal,
			authCtx,
			filters?.yearRange,
		);
		if (!discography || discography.length === 0) {
			return {
				tracks: [],
				error: `No tracks could be fetched for ${artist.name}.`,
			};
		}
		const history = await loadPlaylistHistory(userId, provider);
		const checkedTrackIds = new Set<string>([
			...seedSpotifyIds,
			...history.ids,
		]);
		const checkedTrackTitles = new Set<string>(history.titles);
		const isExcluded = (t: (typeof discography)[number]) =>
			checkedTrackIds.has(t.externalId) ||
			checkedTrackTitles.has(titleKey(t.name, t.artistNames[0]));

		const uniqueTracks = uniqueSongs(
			discography,
			(t) => t.name,
			(t) => t.artistNames[0],
		);
		const considered = uniqueTracks.filter((t) => !isExcluded(t)).length;

		const newTracks: CandidateTrack[] = discography
			.filter((t) => !isExcluded(t))
			.map((t) => ({
				spotifyId: t.externalId,
				name: t.name,
				artistName: t.artistNames[0],
				albumName: t.albumName,
				releaseYear: t.releaseYear,
			}));
		const pLimitInstance = pLimit(LYRIC_SCORING_CONCURRENCY);
		const scoredTracks = await scoreTracks(
			newTracks,
			seedEmbeddings,
			pLimitInstance,
			{
				signal,
				themeFilters: filters?.themeFilters,
				yearRange: filters?.yearRange,
				seedAudioEmbeddings,
				// one artist's catalogue is small: sound reorders it instead of cutting it down
				enforceAudioCutoff: false,
				syncFeatures: Boolean(filters?.paceMix),
			},
		);
		throwIfAborted();

		const { refs, quotaExhausted } = await resolveSpotifyTracksToRefs(
			selectForResolve(scoredTracks, [], filters?.paceMix),
			provider,
			authCtx,
		);

		const result = await finalizeTracks(refs, {
			quotaExhausted,
			paceMix: filters?.paceMix,
			yearRange: filters?.yearRange,
		});
		if (result.error || result.tracks.length === 0) return result;

		return {
			...result,
			summary: {
				artistName: artist.name,
				considered,
				alreadyHeard: uniqueTracks.length - considered,
				matched: scoredTracks.length,
			},
		};
	} catch (error: any) {
		console.error('Error generating artist playlist:', formatApiError(error));
		return { tracks: [], error: error?.message || 'Unknown error' };
	}
}
