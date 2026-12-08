import pLimit from 'p-limit';
import { setSongAudioEmbeddings } from '../db';
import { formatApiError } from '../utils';
import {
	AUDIO_EMBEDDING_VERSION,
	embedAudioPreview,
	isAudioEmbeddingEnabled,
	parseAudioIntensity,
	type AudioEmbeddingPair,
	type AudioIntensity,
} from './embed';
import { findAudioPreview } from './preview';

export type AudioEmbeddableRow = {
	id: string;
	title: string;
	artist: string;
	isrc?: string | null;
	clapEmbedding?: unknown;
	mertEmbedding?: unknown;
	audioIntensity?: unknown;
	audioEmbeddingVersion?: number | null;
	/** Set to false for ephemeral sound-only seeds that don't have a Song row in DB yet. */
	persist?: boolean;
};

/** Lookup time left for audio embedding in one generation run. */
export type AudioBudget = { remainingMs: number };

const LOOKUP_BUDGET_MS = 45_000;
const SEED_WARMUP_BUDGET_MS = 30_000;
const AUDIO_SYNC_CONCURRENCY = 8;

export const createAudioBudget = (): AudioBudget => ({
	remainingMs: LOOKUP_BUDGET_MS,
});

/** Separate budget for seed songs so a cold GPU container start doesn't starve candidate scoring. */
export const createSeedAudioBudget = (): AudioBudget => ({
	remainingMs: SEED_WARMUP_BUDGET_MS,
});

export function parseStoredVector(value: unknown): number[] | null {
	if (Array.isArray(value)) return value;
	if (typeof value !== 'string') return null;

	try {
		const parsed = JSON.parse(value);
		return Array.isArray(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

function cachedPair(row: AudioEmbeddableRow): AudioEmbeddingPair | null {
	if (row.audioEmbeddingVersion !== AUDIO_EMBEDDING_VERSION) return null;
	const clap = parseStoredVector(row.clapEmbedding);
	const mert = parseStoredVector(row.mertEmbedding);
	const intensity = parseAudioIntensity(row.audioIntensity);
	if (!clap && !mert) return null;
	return { clap, mert, intensity };
}

/**
 * Returns MERT + CLAP embeddings per song id, lazily resolving 30s previews
 * and embedding any rows missing the current version (within `budget`).
 * If `AUDIO_EMBEDDING_URL` is unset, returns whatever is already cached in DB.
 */
export async function syncAudioEmbeddings(
	rows: AudioEmbeddableRow[],
	budget: AudioBudget,
	signal?: AbortSignal,
): Promise<Map<string, AudioEmbeddingPair | null>> {
	const results = new Map<string, AudioEmbeddingPair | null>(
		rows.map((row) => [row.id, cachedPair(row)]),
	);

	if (!isAudioEmbeddingEnabled()) {
		return results;
	}

	const missing = rows.filter((row) => !results.get(row.id));
	if (missing.length === 0) return results;

	if (budget.remainingMs <= 0) {
		console.warn(
			`Audio embedding budget used up, skipping ${missing.length} tracks`,
		);
		return results;
	}

	const startedAt = Date.now();
	const budgetSignal = AbortSignal.timeout(budget.remainingMs);
	const requestSignal = signal
		? AbortSignal.any([signal, budgetSignal])
		: budgetSignal;

	const toPersist: {
		songId: string;
		clap: number[] | null;
		mert: number[] | null;
		intensity?: AudioIntensity | null;
		version: number;
		isrc?: string | null;
	}[] = [];

	const limit = pLimit(AUDIO_SYNC_CONCURRENCY);

	try {
		await Promise.all(
			missing.map((row) =>
				limit(async () => {
					if (requestSignal.aborted) return;
					try {
						const preview = await findAudioPreview(
							{ title: row.title, artist: row.artist, isrc: row.isrc },
							requestSignal,
						);
						if (!preview || requestSignal.aborted) return;

						const pair = await embedAudioPreview(preview.url, requestSignal);
						if (!pair) return;

						results.set(row.id, pair);
						if (row.persist !== false) {
							toPersist.push({
								songId: row.id,
								clap: pair.clap,
								mert: pair.mert,
								intensity: pair.intensity ?? null,
								version: AUDIO_EMBEDDING_VERSION,
								isrc: preview.isrc ?? row.isrc ?? null,
							});
						}
					} catch (err) {
						if (signal?.aborted) throw err;
						if (!budgetSignal.aborted) {
							console.warn(
								`Audio embedding sync failed for "${row.title}": ${formatApiError(err)}`,
							);
						}
					}
				}),
			),
		);
	} finally {
		budget.remainingMs -= Date.now() - startedAt;
	}

	if (toPersist.length > 0) {
		try {
			await setSongAudioEmbeddings(toPersist);
		} catch (err) {
			console.error(
				`Failed to store audio embeddings for ${toPersist.length} songs: ${formatApiError(err)}`,
			);
		}
	}

	return results;
}
