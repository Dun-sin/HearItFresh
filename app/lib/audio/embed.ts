import axios from 'axios';
import { axiosErrors, withRetry } from '../retry';
import { formatApiError } from '../utils';

export const AUDIO_EMBEDDING_VERSION = 2;
export const CLAP_DIM = 512;
export const MERT_DIM = 768;

export type AudioIntensity = {
	p90_db: number;
	harshness: number;
	flux: number;
};

export type AudioEmbeddingPair = {
	clap: number[] | null;
	mert: number[] | null;
	intensity?: AudioIntensity | null;
	/** Apple's genre for the track, when known. */
	genre?: string | null;
};

export function parseAudioIntensity(value: unknown): AudioIntensity | null {
	if (!value || typeof value !== 'object') return null;
	const src = value as Record<string, unknown>;
	const p90_db = src.p90_db;
	const harshness = src.harshness;
	const flux = src.flux;
	if (
		typeof p90_db !== 'number' ||
		!Number.isFinite(p90_db) ||
		typeof harshness !== 'number' ||
		!Number.isFinite(harshness) ||
		typeof flux !== 'number' ||
		!Number.isFinite(flux)
	) {
		return null;
	}
	return { p90_db, harshness, flux };
}

const REQUEST_TIMEOUT_MS = 45_000;
const RETRYABLE_STATUSES = [429, 500, 502, 503, 504];

export function getAudioEmbeddingUrl(): string | null {
	const raw = process.env.AUDIO_EMBEDDING_URL?.trim();
	return raw ? raw.replace(/\/+$/, '') : null;
}

export function isAudioEmbeddingEnabled(): boolean {
	return getAudioEmbeddingUrl() !== null;
}

function l2Normalize(vec: number[]): number[] {
	let normSq = 0;
	for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
	const norm = Math.sqrt(normSq);
	if (!Number.isFinite(norm) || norm === 0) return vec;
	return vec.map((v) => v / norm);
}

function validateVector(value: unknown, expectedDim: number): number[] | null {
	if (!Array.isArray(value) || value.length !== expectedDim) return null;
	const nums: number[] = new Array(expectedDim);
	for (let i = 0; i < expectedDim; i++) {
		const v = value[i];
		if (typeof v !== 'number' || !Number.isFinite(v)) return null;
		nums[i] = v;
	}
	return l2Normalize(nums);
}

const WARMUP_TIMEOUT_MS = 90_000;

/** Starts a GPU container without waiting, so its cold start overlaps lyric work. */
export function warmAudioEmbedding(): void {
	const baseUrl = getAudioEmbeddingUrl();
	if (!baseUrl) return;

	axios
		.get(`${baseUrl}/health`, { timeout: WARMUP_TIMEOUT_MS })
		.catch((err) =>
			console.warn(`Audio embedding warm-up failed: ${formatApiError(err)}`),
		);
}

function authHeaders(): Record<string, string> {
	const token = process.env.AUDIO_EMBEDDING_TOKEN?.trim();
	return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Calls the configured audio embedding service (`scripts/audio-embed-server.py`
 * locally, or a deployed Modal/Replicate endpoint in prod) to extract both
 * MERT-v1-95M (768-dim pure musicality) and LAION-CLAP (512-dim timbre/vibe)
 * embeddings from a 30s preview URL.
 */
export async function embedAudioPreview(
	previewUrl: string,
	signal?: AbortSignal,
): Promise<AudioEmbeddingPair | null> {
	const baseUrl = getAudioEmbeddingUrl();
	if (!baseUrl) return null;

	try {
		const { data } = await withRetry(
			() =>
				axios.post(
					`${baseUrl}/embed`,
					{ url: previewUrl, models: ['mert', 'clap'] },
					{
						headers: {
							'Content-Type': 'application/json',
							...authHeaders(),
						},
						timeout: REQUEST_TIMEOUT_MS,
						signal,
					},
				),
			{
				errors: axiosErrors,
				label: 'Audio embedding service',
				retryOn: RETRYABLE_STATUSES,
				signal,
			},
		);

		const clap = validateVector(data?.clap, CLAP_DIM);
		const mert = validateVector(data?.mert, MERT_DIM);
		const intensity = parseAudioIntensity(data?.intensity);
		if (!clap && !mert) return null;

		return { clap, mert, intensity };
	} catch (err) {
		if (signal?.aborted) throw err;
		console.warn(
			`Audio embedding failed for ${previewUrl}: ${formatApiError(err)}`,
		);
		return null;
	}
}

const MAX_TEXTS_PER_REQUEST = 256;

/** CLAP text vectors, in the same space as the audio vectors, for each text. */
export async function embedClapTexts(texts: string[]): Promise<number[][]> {
	const baseUrl = getAudioEmbeddingUrl();
	if (!baseUrl) throw new Error('AUDIO_EMBEDDING_URL is not set');

	const vectors: number[][] = [];
	for (let i = 0; i < texts.length; i += MAX_TEXTS_PER_REQUEST) {
		const chunk = texts.slice(i, i + MAX_TEXTS_PER_REQUEST);
		const { data } = await withRetry(
			() =>
				axios.post(
					`${baseUrl}/embed-text`,
					{ texts: chunk },
					{
						headers: { 'Content-Type': 'application/json', ...authHeaders() },
						timeout: REQUEST_TIMEOUT_MS,
					},
				),
			{
				errors: axiosErrors,
				label: 'CLAP text embedding',
				retryOn: RETRYABLE_STATUSES,
			},
		);

		const rows: unknown[] = Array.isArray(data?.clap) ? data.clap : [];
		if (rows.length !== chunk.length) {
			throw new Error(
				`CLAP text embedding returned ${rows.length} vectors for ${chunk.length} texts`,
			);
		}
		rows.forEach((row, j) => {
			const vector = validateVector(row, CLAP_DIM);
			if (!vector) throw new Error(`Invalid CLAP vector for "${chunk[j]}"`);
			vectors.push(vector);
		});
	}

	return vectors;
}
