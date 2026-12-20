'use server';

import { formatApiError } from '../utils';
import type { GenerationOptions } from '@/app/types';
import type { ProviderAuthCtx, ProviderName } from '../providers/types';
import { ensureCatalogAuth } from '../spotifyApi';
import {
	PLAYLIST_SIZE,
	createAbortGuard,
	fillableCount,
	finalizeTracks,
	prepareSeedEmbeddings,
	type GenerationResult,
	type SeedInput,
} from './shared';
import { findDbMatches } from './dbMatches';
import { expandWithRelatedArtists } from './relatedArtists';
import { loadPlaylistHistory } from './history';
import { createPaceBudget } from '../pace/reccobeats';
import { createAudioBudget, createSeedAudioBudget } from '../audio/persist';
import { hasSoundMix } from '../audio/similarity';
import { warmAudioEmbedding } from '../audio/embed';

export async function generateSeedPlaylist(
	seeds: SeedInput[],
	options: GenerationOptions,
	userId?: string,
	provider: ProviderName = 'spotify',
	signal?: AbortSignal,
	guestCredentials?: ProviderAuthCtx['guestCredentials'],
): Promise<GenerationResult> {
	const authCtx: ProviderAuthCtx = { userId, guestCredentials };
	const throwIfAborted = createAbortGuard(signal);

	try {
		throwIfAborted();
		warmAudioEmbedding();
		await ensureCatalogAuth();
		console.log(`Generating seed playlist (provider=${provider})...`);

		const seedAudioBudget = createSeedAudioBudget();
		const audioBudget = createAudioBudget();
		const prepared = await prepareSeedEmbeddings(
			seeds,
			provider,
			signal,
			options?.themeFilters,
			seedAudioBudget,
		);
		if ('error' in prepared) {
			return { tracks: [], error: prepared.error };
		}
		const { seedEmbeddings, seedAudioEmbeddings } = prepared;
		const paceBudget = createPaceBudget();
		const history = await loadPlaylistHistory(userId, provider);

		const paceMix = options?.paceMix;
		const soundMix = options?.soundMix;
		const isDifferentSound = options?.isDifferentSound;
		const enforceAudioCutoff = !isDifferentSound && !hasSoundMix(soundMix);

		const dbMatches = await findDbMatches(
			seedEmbeddings,
			seeds.map((s) => s.id),
			history,
			provider,
			{
				signal,
				themeFilters: options?.themeFilters,
				yearRange: options?.yearRange,
				paceBudget,
				seedAudioEmbeddings,
				audioBudget,
				ignoreGenre: options?.ignoreGenre,
				enforceAudioCutoff,
			},
		);
		throwIfAborted();

		if (PLAYLIST_SIZE - fillableCount(dbMatches, paceMix, isDifferentSound) <= 10) {
			return await finalizeTracks(dbMatches, {
				quotaExhausted: false,
				paceMix,
				soundMix,
				isDifferentSound,
				yearRange: options?.yearRange,
			});
		}

		const { refs, quotaExhausted } = await expandWithRelatedArtists({
			seeds,
			options,
			seedEmbeddings,
			seedAudioEmbeddings,
			existing: dbMatches,
			history,
			provider,
			authCtx,
			paceBudget,
			audioBudget,
			signal,
		});

		return await finalizeTracks(refs, {
			quotaExhausted,
			paceMix,
			soundMix,
			isDifferentSound,
			yearRange: options?.yearRange,
		});
	} catch (error: any) {
		console.error('Error generating seed playlist:', formatApiError(error));
		return { tracks: [], error: error?.message || 'Unknown error' };
	}
}
