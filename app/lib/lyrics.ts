import axios from 'axios';
import type { LimitFunction } from 'p-limit';
import { Song } from '../generated/prisma';
import { LRCLibResult, SpotifyTrack } from '../types';
import { addSong, updateSong } from './db';
import { getEmbedding } from './processSong';
import { EMBEDDING_VERSION, prepareLyricsForEmbedding } from './embedding/prepare';
import { classifySongThemes } from './themes/classify';
import { deriveThemes, DERIVE_VERSION } from './themes/derive';
import { QUESTION_VERSIONS } from './themes/questions';
import { cleanMusicMetadata, isLRCLibResult } from './utils';
import { axiosErrors } from './retry';

const LRCLIB_TIMEOUT_MS = 3_000;
// lyrics.ovh takes ~6s to say it has nothing, and 95% of its hits arrive within 2s
const LYRICS_OVH_TIMEOUT_MS = 2_000;
const LRCLIB_DEFAULT_PAUSE_MS = 5_000;
// lrclib's docs: honour Retry-After plus up to 30% jitter, or risk a temporary ban
const LRCLIB_PAUSE_JITTER = 0.3;

let lrclibPausedUntil = 0;
let lrclibKeyRejected = false;

const lrclibHeaders = () => {
	const appId = process.env.LRCLIB_APP_ID;
	const key = process.env.LRCLIB_API_KEY;
	return {
		'User-Agent': 'hearitfresh/1.0',
		...(appId ? { 'Lrclib-App-Id': appId } : {}),
		...(key ? { 'Lrclib-Api-Key': key } : {}),
	};
};

/** Every lrclib caller skips it until the pause lifts, leaving lyrics.ovh to answer. */
function pauseLrclibIfLimited(err: unknown) {
	const status = axiosErrors.status(err);
	if (status === 401) {
		if (!lrclibKeyRejected) {
			lrclibKeyRejected = true;
			console.error('lrclib rejected LRCLIB_API_KEY (401); lyrics will mostly come from lyrics.ovh');
		}
		return;
	}
	if (status !== 429 && status !== 503) return;

	const wait =
		(axiosErrors.retryAfterMs(err) ?? LRCLIB_DEFAULT_PAUSE_MS) *
		(1 + Math.random() * LRCLIB_PAUSE_JITTER);
	if (Date.now() >= lrclibPausedUntil) {
		console.warn(`lrclib rate limit (${status}), skipping lrclib for ${(wait / 1000).toFixed(1)}s`);
	}
	lrclibPausedUntil = Math.max(lrclibPausedUntil, Date.now() + wait);
}

function filterBestPlainTrack(
	results: LRCLibResult[] | null,
	targetArtist: string,
	targetTrack: string,
): LRCLibResult | null {
	if (!Array.isArray(results) || results.length === 0) return null;

	const clean = (str: string | undefined) =>
		String(str || '')
			.toLowerCase()
			.replace(/[^a-z0-9]/g, '');
	const cleanArtist = clean(targetArtist);
	const cleanTrack = clean(targetTrack);

	let candidates = results.filter((item) => {
		const itemArtist = clean(item.artistName || '');
		const itemTrack = clean(item.trackName || '');
		return (
			(itemArtist.includes(cleanArtist) || cleanArtist.includes(itemArtist)) &&
			(itemTrack.includes(cleanTrack) || cleanTrack.includes(itemTrack))
		);
	});

	candidates = candidates.filter(
		(item) =>
			item.instrumental !== true &&
			typeof item.plainLyrics === 'string' &&
			item.plainLyrics.trim().length > 0,
	);

	if (candidates.length === 0) return null;

	const score = (item: LRCLibResult) => {
		const itemArtist = clean(item.artistName);
		const itemTrack = clean(item.trackName);

		const exactArtist = itemArtist === cleanArtist ? 2 : 0;
		const exactTrack = itemTrack === cleanTrack ? 2 : 0;
		const artistIncludes =
			itemArtist.includes(cleanArtist) || cleanArtist.includes(itemArtist)
				? 1
				: 0;
		const trackIncludes =
			itemTrack.includes(cleanTrack) || cleanTrack.includes(itemTrack) ? 1 : 0;

		return exactArtist + exactTrack + artistIncludes + trackIncludes;
	};

	return [...candidates].sort((a, b) => score(b) - score(a))[0] ?? null;
}

async function getLyrics(
	artist: string,
	track: string,
	signal?: AbortSignal,
): Promise<LRCLibResult[] | null> {
	try {
		if (signal?.aborted) return null;
		if (Date.now() < lrclibPausedUntil) return null;
		artist = cleanMusicMetadata(artist);
		track = cleanMusicMetadata(track);
		const url = `https://lrclib.net/api/search?q=${encodeURIComponent(artist.toLocaleLowerCase())}+${encodeURIComponent(track.toLocaleLowerCase())}`;
		const { data } = await axios.get<unknown>(url, {
			headers: lrclibHeaders(),
			timeout: LRCLIB_TIMEOUT_MS,
			signal,
		});

		if (!Array.isArray(data)) return null;
		return data.filter(isLRCLibResult);
	} catch (err: any) {
		if (signal?.aborted) throw new Error('Aborted');
		pauseLrclibIfLimited(err);
		return null;
	}
}

async function getLyricsOvh(
	artist: string,
	track: string,
	signal?: AbortSignal,
): Promise<string | null> {
	try {
		if (signal?.aborted) return null;

		artist = cleanMusicMetadata(artist);
		track = cleanMusicMetadata(track);

		const { data } = await axios.get<unknown>(
			`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(track)}`,
			{ timeout: LYRICS_OVH_TIMEOUT_MS, signal },
		);

		if (
			!data ||
			typeof data !== 'object' ||
			!('lyrics' in data) ||
			typeof (data as { lyrics?: unknown }).lyrics !== 'string'
		) {
			return null;
		}

		return (data as { lyrics: string }).lyrics.trim() || null;
	} catch (err: any) {
		if (signal?.aborted) throw new Error('Aborted');
		return null;
	}
}

async function fetchLyricsFastest(
	artist: string,
	track: string,
	signal?: AbortSignal,
): Promise<string | null> {
	if (signal?.aborted) throw new Error('Aborted');

	const controller = new AbortController();
	const onOuterAbort = () => controller.abort();
	signal?.addEventListener('abort', onOuterAbort, { once: true });

	const toValidLyrics = (lyrics: string | null): string => {
		if (!lyrics || !prepareLyricsForEmbedding(lyrics)) {
			throw new Error('No usable lyrics');
		}
		return lyrics;
	};

	const fromLrcLib = async () => {
		const results = await getLyrics(artist, track, controller.signal);
		const bestTrack = filterBestPlainTrack(results, artist, track);
		return toValidLyrics(bestTrack?.plainLyrics?.trim() || null);
	};

	const fromLyricsOvh = async () =>
		toValidLyrics(await getLyricsOvh(artist, track, controller.signal));

	try {
		const lyrics = await Promise.any([fromLrcLib(), fromLyricsOvh()]);
		controller.abort();
		return lyrics;
	} catch {
		if (signal?.aborted) throw new Error('Aborted');
		return null;
	} finally {
		signal?.removeEventListener('abort', onOuterAbort);
	}
}

export async function embedSong(
	spotifyTrack: SpotifyTrack,
	existing?: Song,
	signal?: AbortSignal,
	{
		classifyThemes = true,
		lyricSearchLimit,
	}: {
		classifyThemes?: boolean;
		/** Caps the lyric lookups only, so embedding and saving don't hold a lookup slot. */
		lyricSearchLimit?: LimitFunction;
	} = {},
): Promise<(Song & { embeddingData?: number[] | null }) | null> {
	const search = () => fetchLyricsFastest(spotifyTrack.artist, spotifyTrack.title, signal);
	const lyrics = await (lyricSearchLimit ? lyricSearchLimit(search) : search());
	if (!lyrics) return null;

	if (signal?.aborted) throw new Error('Aborted');

	const [embeddingData, answers] = await Promise.all([
		getEmbedding(lyrics, signal),
		classifyThemes
			? classifySongThemes(
					{ title: spotifyTrack.title, artist: spotifyTrack.artist, lyrics },
					signal,
				)
			: null,
	]);
	if (signal?.aborted) throw new Error('Aborted');
	if (!embeddingData) return null;

	const themes = deriveThemes(answers);
	const themesInput = answers
		? {
				themes,
				raw: answers,
				questionVersions: QUESTION_VERSIONS,
				deriveVersion: DERIVE_VERSION,
			}
		: undefined;

	const embeddingInput = {
		embedding: embeddingData,
		version: EMBEDDING_VERSION,
	};

	const song = existing
		? await updateSong(existing.id, lyrics, themesInput, embeddingInput)
		: await addSong(
				spotifyTrack,
				lyrics,
				undefined,
				spotifyTrack.provider ?? 'spotify',
				themesInput,
				embeddingInput,
			);

	return { ...song, themes, embeddingData };
}
