import axios from 'axios';
import type { LimitFunction } from 'p-limit';
import { createBatcher } from './batcher';
import { addEmbeddingToSong, clearSongEmbedding, getSong } from './db';
import { axiosErrors, withRetry } from './retry';
import { Song } from '../generated/prisma';
import { SpotifyTrack } from '../types';
import { getWeightedCentroid } from './utils';
import { embedSong } from './lyrics';
import { syncSongThemes } from './themes/persist';
import { queueReembed } from './embedding/backfill';
import { describeSync, planSync } from './themes/versions';
import {
	chunkForEmbedding,
	EMBEDDING_VERSION,
	prepareLyricsForEmbedding,
} from './embedding/prepare';


export type EmbeddableRow = {
	id: string;
	title: string;
	lyrics: string | null;
	embedding: unknown;
	embeddingVersion: number | null;
};

const EMBED_BATCH_SIZE = 64;
// songs finish their lyric lookups a few hundred ms apart; a shorter wait sends most chunks alone
const EMBED_BATCH_WAIT_MS = 75;
const EMBED_TIMEOUT_MS = 15_000;

let extractor: any = null;

const parseStoredEmbedding = (value: unknown): number[] | null =>
	typeof value === 'string'
		? JSON.parse(value)
		: Array.isArray(value)
			? value
			: null;

async function getExtractor() {
	if (!extractor) {
		const transformers = (await import('@huggingface/transformers')) as any;
		const pipeline = transformers.default?.pipeline ?? transformers.pipeline;
		extractor = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
	}
	return extractor;
}

async function getEmbeddingDev(
	text: string,
	signal?: AbortSignal,
): Promise<number[]> {
	if (signal?.aborted) throw new Error('Aborted');
	const ext = await getExtractor();
	if (signal?.aborted) throw new Error('Aborted');
	const output = await ext(text, { pooling: 'mean', normalize: true });
	if (signal?.aborted) throw new Error('Aborted');
	return Array.from(output.data) as number[];
}

async function getEmbeddingsProd(texts: string[]): Promise<number[][]> {
	const { data } = await withRetry(
		() =>
			axios.post<{ data: { index: number; embedding: number[] }[] }>(
				'https://api.deepinfra.com/v1/openai/embeddings',
				{
					model: 'sentence-transformers/all-MiniLM-L6-v2',
					input: texts,
					encoding_format: 'float',
				},
				{
					headers: { Authorization: `Bearer ${process.env.DEEPINFRA_TOKEN}` },
					timeout: EMBED_TIMEOUT_MS,
				},
			),
		{ errors: axiosErrors, label: 'DeepInfra embeddings', retryOn: [429, 500, 502, 503, 504] },
	);
	return [...data.data]
		.sort((a, b) => a.index - b.index)
		.map((item) => item.embedding);
}

// one request carries chunks from every song being embedded at the same moment
const embedChunkProd = createBatcher(getEmbeddingsProd, {
	maxSize: EMBED_BATCH_SIZE,
	waitMs: EMBED_BATCH_WAIT_MS,
});

export async function processSong(
	spotifyTrack: SpotifyTrack,
	signal?: AbortSignal,
	{
		classifyThemes = true,
		existing: known,
		deferReembed = false,
		lyricSearchLimit,
	}: {
		classifyThemes?: boolean;
		/** The track's row from a batched lookup, or null when it has none; skips the per-song query. */
		existing?: (Song & { embedding: unknown }) | null;
		/** Leave a song with an outdated stored embedding out of this run and queue it for re-embedding. */
		deferReembed?: boolean;
		lyricSearchLimit?: LimitFunction;
	} = {},
): Promise<(Song & { embeddingData?: number[] | null }) | null> {
	if (signal?.aborted) throw new Error('Aborted');
	const existing =
		known !== undefined
			? known
			: await getSong(spotifyTrack.id, spotifyTrack.provider ?? 'spotify');

	if (existing) {
		if (!existing.isComplete) {
			try {
				const refreshed = await embedSong(spotifyTrack, existing, signal, {
					classifyThemes,
					lyricSearchLimit,
				});
				if (refreshed) return refreshed;
			} catch (err: any) {
				if (signal?.aborted) throw new Error('Aborted');
				console.error(
					`Failed to upgrade incomplete song ${existing.title}, returning as-is:`,
					err,
				);
			}
		}

		const pendingSync = classifyThemes
			? describeSync(planSync(existing))
			: null;
		if (pendingSync) {
			if (signal?.aborted) throw new Error('Aborted');
			console.log(`Themes for ${existing.title}: ${pendingSync}`);
		}

		const [embeddingData, syncedThemes] = await Promise.all([
			syncSongEmbedding(existing, signal, { deferOutdated: deferReembed }),
			pendingSync ? syncSongThemes(existing, signal) : null,
		]);

		if (!existing.lyrics?.trim()) return null;

		const themes = syncedThemes ?? existing.themes ?? [];
		return { ...existing, themes, embeddingData };
	}

	const song = await embedSong(spotifyTrack, undefined, signal, {
		classifyThemes,
		lyricSearchLimit,
	});

	return song;
}

export async function getEmbedding(
	lyrics: string,
	signal?: AbortSignal,
): Promise<number[] | null> {
	const chunks = chunkForEmbedding(prepareLyricsForEmbedding(lyrics));
	if (chunks.length === 0) return null;

	if (signal?.aborted) throw new Error('Aborted');
	const embeddings =
		process.env.NODE_ENV === 'production'
			? await Promise.all(chunks.map(({ text }) => embedChunkProd(text)))
			: await Promise.all(
					chunks.map(({ text }) => getEmbeddingDev(text, signal)),
				);
	if (signal?.aborted) throw new Error('Aborted');
	return getWeightedCentroid(
		embeddings,
		chunks.map(({ tokens }) => tokens),
	);
}

export async function syncSongEmbedding(
	row: EmbeddableRow,
	signal?: AbortSignal,
	{ deferOutdated = false }: { deferOutdated?: boolean } = {},
): Promise<number[] | null> {
	const stored = parseStoredEmbedding(row.embedding);
	if (stored && row.embeddingVersion === EMBEDDING_VERSION) return stored;
	if (!row.lyrics) return stored;
	// an older-version vector is never scored: it's left out until the backfill replaces it
	if (stored && deferOutdated) {
		queueReembed(row.id);
		return null;
	}

	if (signal?.aborted) throw new Error('Aborted');
	console.log(`Re-embedding ${row.title}`);
	const embedding = await getEmbedding(row.lyrics, signal);
	if (signal?.aborted) throw new Error('Aborted');
	if (!embedding) {
		if (stored) await clearSongEmbedding(row.id);
		return null;
	}

	await addEmbeddingToSong(row.id, embedding, EMBEDDING_VERSION);
	return embedding;
}
