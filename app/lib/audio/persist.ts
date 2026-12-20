import pLimit from 'p-limit';
import { createBatcher } from '../batcher';
import { addSongGenres, getStoredAudioEmbeddings, setSongAudioEmbeddings } from '../db';
import { formatApiError } from '../utils';
import {
	AUDIO_EMBEDDING_VERSION,
	embedAudioPreview,
	isAudioEmbeddingEnabled,
	parseAudioIntensity,
	type AudioEmbeddingPair,
	type AudioIntensity,
} from './embed';
import { findAppleGenre, findAudioPreview } from './preview';

export type AudioEmbeddableRow = {
	id: string;
	title: string;
	artist: string;
	isrc?: string | null;
	clapEmbedding?: unknown;
	mertEmbedding?: unknown;
	audioIntensity?: unknown;
	audioEmbeddingVersion?: number | null;
	genres?: string[] | null;
	/** Set to false for ephemeral sound-only seeds that don't have a Song row in DB yet. */
	persist?: boolean;
};

/** Lookup time left for audio embedding in one generation run. */
export type AudioBudget = { remainingMs: number };

const LOOKUP_BUDGET_MS = 45_000;
const SEED_WARMUP_BUDGET_MS = 30_000;
// max_containers × max_inputs in scripts/modal_audio_embed.py, plus room for preview lookups
export const AUDIO_SYNC_CONCURRENCY = 16;
const GENRE_LOOKUP_CONCURRENCY = 4;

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

const loadStoredAudio = createBatcher(
	async (songIds: string[]) => {
		const rows = await getStoredAudioEmbeddings(songIds);
		const byId = new Map(rows.map((row) => [row.id, row]));
		return songIds.map((id) => byId.get(id) ?? null);
	},
	{ maxSize: 100, waitMs: 25 },
);

/** Adds the stored audio vectors to a row that was fetched without them. */
export async function withStoredAudio<T extends AudioEmbeddableRow>(row: T): Promise<T> {
	const loaded = row.clapEmbedding !== undefined || row.mertEmbedding !== undefined;
	if (loaded || row.audioEmbeddingVersion !== AUDIO_EMBEDDING_VERSION) return row;

	try {
		const stored = await loadStoredAudio(row.id);
		return stored
			? { ...row, clapEmbedding: stored.clapEmbedding, mertEmbedding: stored.mertEmbedding }
			: row;
	} catch (err) {
		console.warn(`Loading stored audio for "${row.title}" failed: ${formatApiError(err)}`);
		return row;
	}
}

function cachedPair(row: AudioEmbeddableRow): AudioEmbeddingPair | null {
	if (row.audioEmbeddingVersion !== AUDIO_EMBEDDING_VERSION) return null;
	const clap = parseStoredVector(row.clapEmbedding);
	const mert = parseStoredVector(row.mertEmbedding);
	const intensity = parseAudioIntensity(row.audioIntensity);
	if (!clap && !mert) return null;
	return { clap, mert, intensity, genre: row.genres?.[0] ?? null };
}

type PersistableEmbedding = {
	songId: string;
	clap: number[] | null;
	mert: number[] | null;
	intensity?: AudioIntensity | null;
	version: number;
	isrc?: string | null;
	genre?: string | null;
};

async function embedRow(
	row: AudioEmbeddableRow,
	signal: AbortSignal,
): Promise<{
	pair: AudioEmbeddingPair;
	persist: PersistableEmbedding | null;
} | null> {
	const preview = await findAudioPreview(
		{ title: row.title, artist: row.artist, isrc: row.isrc },
		signal,
	);
	if (!preview || signal.aborted) return null;

	const embedded = await embedAudioPreview(preview.url, signal);
	if (!embedded) return null;
	const pair = { ...embedded, genre: preview.genre ?? row.genres?.[0] ?? null };

	return {
		pair,
		persist:
			row.persist === false
				? null
				: {
						songId: row.id,
						clap: pair.clap,
						mert: pair.mert,
						intensity: pair.intensity ?? null,
						version: AUDIO_EMBEDDING_VERSION,
						isrc: preview.isrc ?? row.isrc ?? null,
						genre: preview.genre ?? null,
					},
	};
}

async function persistEmbeddings(entries: PersistableEmbedding[]) {
	if (entries.length === 0) return;
	try {
		await setSongAudioEmbeddings(entries);
	} catch (err) {
		console.error(
			`Failed to store audio embeddings for ${entries.length} songs: ${formatApiError(err)}`,
		);
	}
}

/** Fills in Apple's genre on seed pairs that were embedded before genres were stored. */
export async function fillMissingGenres(
	rows: AudioEmbeddableRow[],
	pairs: Map<string, AudioEmbeddingPair | null>,
	signal?: AbortSignal,
): Promise<void> {
	const limit = pLimit(GENRE_LOOKUP_CONCURRENCY);
	const found: { songId: string; genre: string }[] = [];

	await Promise.all(
		rows.map((row) =>
			limit(async () => {
				const pair = pairs.get(row.id);
				if (!pair || pair.genre || signal?.aborted) return;

				const genre = await findAppleGenre(
					{ title: row.title, artist: row.artist, isrc: row.isrc },
					signal,
				);
				if (!genre) return;
				pair.genre = genre;
				if (row.persist !== false) found.push({ songId: row.id, genre });
			}),
		),
	);

	if (found.length === 0) return;
	try {
		await addSongGenres(found);
	} catch (err) {
		console.error(
			`Failed to store genres for ${found.length} seeds: ${formatApiError(err)}`,
		);
	}
}

export type AudioQueueResult = {
	pairs: Map<string, AudioEmbeddingPair | null>;
	/** Ids that were cached or sent to the embedding service. */
	checked: Set<string>;
	/** True when enough tracks passed that everything never checked ranks below them. */
	targetMet: boolean;
};

export type AudioQueue = {
	/** Queues a row; higher priority is embedded first. */
	add: (row: AudioEmbeddableRow, priority: number) => void;
	/** No more rows are coming; the budget only starts counting from here. */
	finish: () => Promise<AudioQueueResult>;
	/** Stops all embedding without waiting, for when scoring fails before `finish`. */
	cancel: () => void;
};

/**
 * Embeds rows best-first while they are still being added. Once `finish` is
 * called it keeps going until `target` passing tracks outrank every row still
 * waiting, the queue runs dry, or the budget runs out.
 */
export function createAudioQueue({
	budget,
	signal,
	passes,
	target,
}: {
	budget: AudioBudget;
	signal?: AbortSignal;
	passes: (pair: AudioEmbeddingPair) => boolean;
	target?: number;
}): AudioQueue {
	const pairs = new Map<string, AudioEmbeddingPair | null>();
	const checked = new Set<string>();
	const queued = new Set<string>();
	const passingPriorities: number[] = [];
	const waiting: { row: AudioEmbeddableRow; priority: number }[] = [];
	const toPersist: PersistableEmbedding[] = [];
	const enabled = isAudioEmbeddingEnabled();

	const budgetController = new AbortController();
	const requestSignal = signal
		? AbortSignal.any([signal, budgetController.signal])
		: budgetController.signal;

	let inFlight = 0;
	let finished = false;
	let stopped = false;
	let targetMet = false;
	let finishedAt = 0;
	let deadline: ReturnType<typeof setTimeout> | undefined;
	let settle: () => void = () => {};
	const settled = new Promise<void>((resolve) => {
		settle = resolve;
	});

	const record = (id: string, pair: AudioEmbeddingPair | null, priority: number) => {
		pairs.set(id, pair);
		checked.add(id);
		if (pair && passes(pair)) passingPriorities.push(priority);
	};

	const enoughAhead = () => {
		if (target === undefined || !finished) return false;
		const best = waiting[0]?.priority ?? -Infinity;
		return passingPriorities.filter((p) => p >= best).length >= target;
	};

	const pump = () => {
		if (!stopped && enoughAhead()) {
			stopped = true;
			targetMet = true;
		}
		while (!stopped && !requestSignal.aborted && inFlight < AUDIO_SYNC_CONCURRENCY && waiting.length > 0) {
			void run(waiting.shift()!);
		}
		if (finished && inFlight === 0 && (stopped || requestSignal.aborted || waiting.length === 0)) {
			settle();
		}
	};

	const run = async ({ row, priority }: { row: AudioEmbeddableRow; priority: number }) => {
		inFlight++;
		try {
			const embedded = await embedRow(row, requestSignal);
			if (embedded) {
				record(row.id, embedded.pair, priority);
				if (embedded.persist) toPersist.push(embedded.persist);
			} else if (!requestSignal.aborted) {
				record(row.id, null, priority);
			}
		} catch (err) {
			if (!requestSignal.aborted) {
				checked.add(row.id);
				console.warn(
					`Audio embedding sync failed for "${row.title}": ${formatApiError(err)}`,
				);
			}
		} finally {
			inFlight--;
			pump();
		}
	};

	return {
		add(row, priority) {
			if (finished || queued.has(row.id)) return;
			queued.add(row.id);
			const cached = cachedPair(row);
			if (cached || !enabled) {
				if (cached) record(row.id, cached, priority);
				else {
					pairs.set(row.id, null);
					checked.add(row.id);
				}
				return;
			}
			if (stopped) return;

			const at = waiting.findIndex((w) => w.priority < priority);
			waiting.splice(at === -1 ? waiting.length : at, 0, { row, priority });
			pump();
		},

		async finish() {
			finished = true;
			finishedAt = Date.now();
			if (budget.remainingMs <= 0) {
				if (waiting.length > 0) {
					console.warn(`Audio embedding budget used up, skipping ${waiting.length} tracks`);
				}
				budgetController.abort();
			} else {
				deadline = setTimeout(() => budgetController.abort(), budget.remainingMs);
			}
			pump();

			try {
				await settled;
			} finally {
				clearTimeout(deadline);
				budget.remainingMs -= Date.now() - finishedAt;
			}
			if (signal?.aborted) throw new Error('Aborted');

			if (budgetController.signal.aborted && waiting.length > 0) {
				console.warn(`Audio embedding budget used up, ${waiting.length} tracks left unchecked`);
			}

			await persistEmbeddings(toPersist);
			return { pairs, checked, targetMet };
		},

		cancel() {
			waiting.length = 0;
			budgetController.abort();
		},
	};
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

	const toPersist: PersistableEmbedding[] = [];

	const limit = pLimit(AUDIO_SYNC_CONCURRENCY);

	try {
		await Promise.all(
			missing.map((row) =>
				limit(async () => {
					if (requestSignal.aborted) return;
					try {
						const embedded = await embedRow(row, requestSignal);
						if (!embedded) return;

						results.set(row.id, embedded.pair);
						if (embedded.persist) toPersist.push(embedded.persist);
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

	await persistEmbeddings(toPersist);

	return results;
}
