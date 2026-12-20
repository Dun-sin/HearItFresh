'use server';

import { randomUUID } from 'crypto';
import { SpotifyTrack, HistoryKind } from '@/app/types';
import type { ProviderName } from '../providers/types';
import { compareGeneratedPlaylists, interleaveBySeed } from '../utils';
import { isListeningSourceId, LISTENING_SOURCE_NAME } from '../helpers';
import {
	isWeeklySourceId,
	WEEKLY_SOURCE_ID,
	WEEKLY_SOURCE_NAME,
} from '../weekly';
import prisma from '../prisma';
import { Song } from '../../generated/prisma';
import { getProvider, isProviderName } from '../providers';
import type { AudioFeatures } from '../pace/mix';

export interface HistoryEntry {
	text: string;
	lastUsed: string;
	kind?: HistoryKind;
	sourcePlaylist?: {
		id: string;
		name: string;
		imageUrl?: string | null;
		provider?: ProviderName;
	};
	generatedPlaylists?: GeneratedPlaylistHistory[];
	[key: string]: any;
}

export type GeneratedPlaylistHistory = {
	playlistId: string | null;
	playlistName: string | null;
	playlistLink: string | null;
	provider?: string | null;
	ownedByUser?: boolean;
	replacedAt?: Date | null;
	completedAt: Date | null;
	createdAt: Date;
	status?: string;
	errorMessage?: string | null;
	retryCount?: number;
	id?: string;
	seeds?: SeedTrackHistory[] | null;
	event?: any;
};

export type SeedTrackHistory = {
	id?: string;
	name?: string;
	artist?: string[] | string;
	album?: string;
	image?: string;
};

const APPEND_GENRE = (param: string) =>
	`genres = CASE
               WHEN ${param}::text IS NULL OR ${param}::text = ANY(COALESCE(genres, '{}')) THEN genres
               ELSE array_append(COALESCE(genres, '{}'), ${param}::text)
             END`;

// kind and generatedPlaylists are derived on read; writing them back would copy every generation into the user row
const toStoredEntry = ({ kind, generatedPlaylists, ...entry }: HistoryEntry) =>
	entry;
const SONG_COLUMNS = [
	'id',
	'title',
	'artist',
	'album',
	'lyrics',
	'summary',
	'"embeddingVersion"',
	'"isComplete"',
	'"createdAt"',
	'"spotifyId"',
	'"youtubeId"',
	'themes',
	'"themesRaw"',
	'"themesQuestionVersions"',
	'"themesDeriveVersion"',
	'"audioFeatures"',
	'isrc',
	'"audioIntensity"',
	'"audioEmbeddingVersion"',
	'"releaseYear"',
	'genres',
];

// prisma can't deserialize pgvector, so vectors come back as text
const VECTOR_COLUMNS = ['embedding', '"clapEmbedding"', '"mertEmbedding"'];

/** Song's columns for raw SQL; `alias` prefixes each one for joins. */
function songColumns({
	alias,
	vectors = false,
}: { alias?: string; vectors?: boolean | 'lyrics' } = {}) {
	const prefix = alias ? `${alias}.` : '';
	const vectorColumns =
		vectors === 'lyrics' ? ['embedding'] : vectors ? VECTOR_COLUMNS : [];
	return [
		...SONG_COLUMNS.map((column) => `${prefix}${column}`),
		...vectorColumns.map((column) => `${prefix}${column}::text AS ${column}`),
	].join(', ');
}

function idColumn(provider: ProviderName): 'spotifyId' | 'youtubeId' {
	return provider === 'youtube' ? 'youtubeId' : 'spotifyId';
}

/**
 * Guard for ids that get interpolated straight into the raw SQL below (the
 * vector queries can't parameterize these lists). Must allow `-` and `_`:
 * YouTube video ids are base64url, so roughly a third of them contain one,
 * and the old `[a-zA-Z0-9]`-only guard silently dropped those from every
 * embedding lookup — invisible on the Spotify path, whose ids are base62.
 * Still injection-safe: no quotes, semicolons, or backslashes get through.
 */
function isSafeExternalId(id: string): boolean {
	return /^[a-zA-Z0-9_-]+$/.test(id);
}

export const encodeGeneratedSongId = (
	provider: ProviderName,
	externalId: string,
) => `${provider}:${externalId}`;

export const decodeGeneratedSongId = (
	entry: string,
): { provider: ProviderName; externalId: string } | null => {
	const idx = entry.indexOf(':');
	if (idx <= 0) return null;
	const provider = entry.slice(0, idx);
	const externalId = entry.slice(idx + 1);
	if (provider !== 'spotify' && provider !== 'youtube') return null;
	return { provider, externalId };
};

async function getStoredHistory(userId: string): Promise<HistoryEntry[]> {
	const user = await prisma.user.findUnique({ where: { userId } });
	return (user?.history as unknown as HistoryEntry[] | null) ?? [];
}

export async function addUserHistory(
	userId: string,
	artists: string,
	sourcePlaylist?: { id: string; name: string; provider?: string },
): Promise<{ message: string; history: HistoryEntry[] }> {
	try {
		const lastUsed = new Date();
		const lastUsedString = lastUsed.toISOString();
		const entryText = sourcePlaylist?.id ?? artists;
		const { provider, ...sourcePlaylistFields } = sourcePlaylist ?? {};
		const newObject: HistoryEntry = {
			text: entryText,
			lastUsed: lastUsedString,
			...(sourcePlaylist
				? {
						sourcePlaylist: {
							...(sourcePlaylistFields as { id: string; name: string }),
							...(isProviderName(provider) ? { provider } : {}),
						},
					}
				: {}),
		};

		const currentHistory = (await getStoredHistory(userId)).map(toStoredEntry);

		const artistExists = currentHistory.some(
			(entry: HistoryEntry) => entry.text === entryText,
		);

		const updatedHistory = artistExists
			? currentHistory.map((entry: HistoryEntry) =>
					entry.text === entryText
						? { ...entry, ...newObject, lastUsed: lastUsedString }
						: entry,
				)
			: [...currentHistory, newObject];

		await prisma.user.update({
			where: { userId },
			data: { history: updatedHistory },
		});

		const updatedResult = await getUserHistory(userId);
		return { message: 'success', history: updatedResult ?? [] };
	} catch (error) {
		console.error('Error updating history:', error);
		return { message: 'error', history: [] };
	}
}

export async function removeUserHistory(
	userId: string,
	artistToRemove: string,
): Promise<string> {
	try {
		const updatedHistory = (await getStoredHistory(userId))
			.filter(
				(entry: HistoryEntry) =>
					entry.text !== artistToRemove &&
					entry.sourcePlaylist?.id !== artistToRemove,
			)
			.map(toStoredEntry);

		await prisma.user.update({
			where: { userId },
			data: { history: updatedHistory },
		});

		console.log('History entry removed');
		return 'success';
	} catch (error) {
		console.error('Error removing history:', error);
		return 'error';
	}
}

export async function getUserHistory(
	userId: string,
): Promise<HistoryEntry[] | null | undefined> {
	try {
		const userHistory = await getStoredHistory(userId);
		const getSourcePlaylistId = (entry: HistoryEntry) =>
			entry.sourcePlaylist?.id ??
			(!entry.text.includes(',') ? entry.text : null);

		const sourcePlaylistIds = userHistory
			.map(getSourcePlaylistId)
			.filter((id): id is string => Boolean(id));

		if (sourcePlaylistIds.length === 0) return userHistory;

		const generatedPlaylists = await prisma.generatedPlaylist.findMany({
			where: {
				userId,
				sourcePlaylistId: { in: sourcePlaylistIds },
				status: { in: ['pending', 'completed', 'failed', 'cancelled'] },
			},
			orderBy: [{ completedAt: 'desc' }, { createdAt: 'desc' }],
			select: {
				id: true,
				sourcePlaylistId: true,
				playlistId: true,
				playlistName: true,
				playlistLink: true,
				provider: true,
				ownedByUser: true,
				replacedAt: true,
				completedAt: true,
				createdAt: true,
				status: true,
				seeds: true,
				errorMessage: true,
				retryCount: true,
				event: true,
			},
		});

		const playlistsBySource = generatedPlaylists.reduce((acc, playlist) => {
			if (!playlist.sourcePlaylistId) return acc;
			const playlists = acc.get(playlist.sourcePlaylistId) ?? [];
			playlists.push({
				id: playlist.id,
				playlistId: playlist.playlistId,
				playlistName: playlist.playlistName,
				playlistLink: playlist.playlistLink,
				provider: playlist.provider,
				ownedByUser: playlist.ownedByUser,
				replacedAt: playlist.replacedAt,
				completedAt: playlist.completedAt,
				createdAt: playlist.createdAt,
				status: playlist.status,
				seeds: playlist.seeds as SeedTrackHistory[] | null,
				errorMessage: playlist.errorMessage,
				retryCount: playlist.retryCount,
				event: playlist.event as any,
			});
			acc.set(playlist.sourcePlaylistId, playlists);
			return acc;
		}, new Map<string, GeneratedPlaylistHistory[]>());

		// entries saved before the source provider was stored fall back to the landing provider
		const sourceProviderById = new Map<string, ProviderName>(
			userHistory.flatMap((entry) => {
				const id = getSourcePlaylistId(entry);
				if (!id) return [];
				const stored = entry.sourcePlaylist?.provider;
				const landing = playlistsBySource.get(id)?.[0]?.provider;
				const provider: ProviderName = isProviderName(stored)
					? stored
					: isProviderName(landing)
						? landing
						: 'spotify';
				return [[id, provider] as const];
			}),
		);

		const sourcePlaylistDetails = await Promise.all(
			sourcePlaylistIds.map(async (id) => {
				if (isListeningSourceId(id) || isWeeklySourceId(id))
					return [id, null] as const;
				try {
					const details = await getProvider(
						sourceProviderById.get(id) ?? 'spotify',
					).getPlaylistDetails(id, { userId });
					return [
						id,
						details as {
							imageUrl?: string | null;
							totalTracks?: number | null;
						} | null,
					] as const;
				} catch (error) {
					console.error(`Failed to fetch source playlist ${id}:`, error);
					return [id, null] as const;
				}
			}),
		);
		const sourcePlaylistById = new Map(sourcePlaylistDetails);

		return userHistory
			.map((entry) => {
				const sourcePlaylistId = getSourcePlaylistId(entry) ?? '';
				const sourcePlaylistDetails = sourcePlaylistById.get(sourcePlaylistId);
				const generated = playlistsBySource.get(sourcePlaylistId) ?? [];

				const sortedGenerated = [...generated].sort(compareGeneratedPlaylists);

				const isArtistEntry = sortedGenerated.some((playlist: any) =>
					Boolean(
						playlist?.event?.data?.options?.artistName ??
						playlist?.event?.data?.artistName,
					),
				);

				const artistEvent = sortedGenerated.find((playlist: any) =>
					Boolean(
						playlist?.event?.data?.options?.artistName ??
						playlist?.event?.data?.artistName,
					),
				)?.event?.data;

				const artistImage = artistEvent?.artistImage;
				const artistName = artistEvent?.artistName;

				return {
					...entry,
					kind: (isArtistEntry ? 'artist' : 'playlist') as HistoryKind,
					sourcePlaylist: {
						...(entry.sourcePlaylist ?? {
							id: sourcePlaylistId,
							name: isListeningSourceId(sourcePlaylistId)
								? LISTENING_SOURCE_NAME
								: isWeeklySourceId(sourcePlaylistId)
									? WEEKLY_SOURCE_NAME
									: entry.text,
						}),
						provider: sourceProviderById.get(sourcePlaylistId) ?? 'spotify',
						...(sourcePlaylistDetails?.imageUrl
							? { imageUrl: sourcePlaylistDetails.imageUrl }
							: {}),
						...(sourcePlaylistDetails?.totalTracks != null
							? { totalTracks: sourcePlaylistDetails.totalTracks }
							: {}),
					},
					generatedPlaylists: sortedGenerated,
				};
			})
			.sort((a, b) => {
				const aId = a.sourcePlaylist?.id ?? a.text;
				const bId = b.sourcePlaylist?.id ?? b.text;
				const aPinned = isWeeklySourceId(aId) || isListeningSourceId(aId);
				const bPinned = isWeeklySourceId(bId) || isListeningSourceId(bId);
				if (aPinned !== bPinned) return aPinned ? -1 : 1;
				const aDate = new Date(a.lastUsed).getTime();
				const bDate = new Date(b.lastUsed).getTime();
				return bDate - aDate;
			});
	} catch (error) {
		console.error('Error fetching user history:', error);
		throw error;
	}
}

export async function getSong(
	externalId: string,
	provider: ProviderName = 'spotify',
): Promise<
	| (Song & {
			embedding: string | number[] | null;
			clapEmbedding: string | number[] | null;
			mertEmbedding: string | number[] | null;
	  })
	| null
> {
	const col = idColumn(provider);
	const row = await prisma.$queryRawUnsafe<
		Array<
			Song & {
				embedding: string | number[] | null;
				clapEmbedding: string | number[] | null;
				mertEmbedding: string | number[] | null;
			}
		>
	>(
		`SELECT ${songColumns({ vectors: true })}
     FROM "Song"
     WHERE "${col}" = $1
     LIMIT 1`,
		externalId,
	);
	return row[0] ?? null;
}

export type LeanSong = Song & { embedding: string | number[] | null };

/** Songs by external id, without the audio vectors: those load separately for the few tracks that reach audio. */
export async function getSongsByExternalIds(
	externalIds: string[],
	provider: ProviderName = 'spotify',
): Promise<LeanSong[]> {
	const safeIds = externalIds.filter((id) => isSafeExternalId(id));
	if (safeIds.length === 0) return [];

	return prisma.$queryRawUnsafe<LeanSong[]>(
		`SELECT ${songColumns({ vectors: 'lyrics' })}
     FROM "Song"
     WHERE "${idColumn(provider)}" = ANY($1::text[])`,
		safeIds,
	);
}

export async function getSongsByIds(songIds: string[]): Promise<LeanSong[]> {
	if (songIds.length === 0) return [];

	return prisma.$queryRawUnsafe<LeanSong[]>(
		`SELECT ${songColumns({ vectors: 'lyrics' })}
     FROM "Song"
     WHERE id = ANY($1::text[])`,
		songIds,
	);
}

export async function getStoredAudioEmbeddings(songIds: string[]): Promise<
	{ id: string; clapEmbedding: string | null; mertEmbedding: string | null }[]
> {
	if (songIds.length === 0) return [];

	return prisma.$queryRawUnsafe(
		`SELECT id, "clapEmbedding"::text AS "clapEmbedding", "mertEmbedding"::text AS "mertEmbedding"
     FROM "Song"
     WHERE id = ANY($1::text[])`,
		songIds,
	);
}

export type SongThemesInput = {
	themes: string[];
	raw: unknown;
	questionVersions: Record<string, string>;
	deriveVersion: number;
};

export type SongEmbeddingInput = {
	embedding: number[];
	version: number;
};

export async function addSong(
	songInput: SpotifyTrack,
	lyrics: string,
	summary?: string | null,
	provider: ProviderName = 'spotify',
	themesInput?: SongThemesInput,
	embeddingInput?: SongEmbeddingInput,
): Promise<Song> {
	const col = idColumn(provider);
	const [song] = await prisma.$queryRawUnsafe<Song[]>(
		`INSERT INTO "Song" (
			id, title, artist, album, lyrics, summary, "isComplete", "${col}",
			themes, "themesRaw", "themesQuestionVersions", "themesDeriveVersion",
			embedding, "embeddingVersion"
		)
		VALUES (
			$1, $2, $3, $4, $5, $6, true, $7,
			$8::text[], $9::jsonb, $10::jsonb, $11,
			$12::vector, $13
		)
		RETURNING ${songColumns()}`,
		randomUUID(),
		songInput.title,
		songInput.artist,
		songInput.album ?? null,
		lyrics,
		summary ?? null,
		songInput.id,
		themesInput?.themes ?? [],
		themesInput ? JSON.stringify(themesInput.raw) : null,
		themesInput ? JSON.stringify(themesInput.questionVersions) : null,
		themesInput?.deriveVersion ?? null,
		embeddingInput ? `[${embeddingInput.embedding.join(',')}]` : null,
		embeddingInput?.version ?? null,
	);
	return song;
}

export async function getCachedYoutubeIds(
	spotifyIds: string[],
): Promise<Map<string, string>> {
	const safeIds = spotifyIds.filter((id) => isSafeExternalId(id));
	if (safeIds.length === 0) return new Map();

	const rows = await prisma.song.findMany({
		where: { spotifyId: { in: safeIds }, youtubeId: { not: null } },
		select: { spotifyId: true, youtubeId: true },
	});

	return new Map(
		rows
			.filter((r) => r.spotifyId && r.youtubeId)
			.map((r) => [r.spotifyId as string, r.youtubeId as string]),
	);
}

/** Of the given video ids, the ones no Song row has claimed yet. */
export async function filterUnclaimedYoutubeIds(
	youtubeIds: string[],
): Promise<Set<string>> {
	const safeIds = youtubeIds.filter((id) => isSafeExternalId(id));
	if (safeIds.length === 0) return new Set();

	const taken = await prisma.song.findMany({
		where: { youtubeId: { in: safeIds } },
		select: { youtubeId: true },
	});

	const takenIds = new Set(taken.map((r) => r.youtubeId));
	return new Set(safeIds.filter((id) => !takenIds.has(id)));
}

export async function cacheYoutubeIdForSpotifyId(
	spotifyId: string,
	youtubeId: string,
): Promise<void> {
	try {
		await prisma.song.updateMany({
			where: { spotifyId, youtubeId: null },
			data: { youtubeId },
		});
	} catch (e: any) {
		if (e?.code === 'P2002') {
			console.log(
				`youtubeId ${youtubeId} is already cached for another song; skipping for ${spotifyId}`,
			);
			return;
		}
		console.error('Failed to cache youtubeId for song', spotifyId, e);
	}
}

export async function updateSong(
	songId: string,
	lyrics: string,
	themesInput?: SongThemesInput,
	embeddingInput?: SongEmbeddingInput,
): Promise<Song> {
	const sets = ['lyrics = $2', '"isComplete" = true'];
	const params: unknown[] = [songId, lyrics];

	if (themesInput) {
		sets.push(
			`themes = $${params.push(themesInput.themes)}::text[]`,
			`"themesRaw" = $${params.push(JSON.stringify(themesInput.raw))}::jsonb`,
			`"themesQuestionVersions" = $${params.push(JSON.stringify(themesInput.questionVersions))}::jsonb`,
			`"themesDeriveVersion" = $${params.push(themesInput.deriveVersion)}`,
		);
	}

	if (embeddingInput) {
		sets.push(
			`embedding = $${params.push(`[${embeddingInput.embedding.join(',')}]`)}::vector`,
			`"embeddingVersion" = $${params.push(embeddingInput.version)}`,
		);
	}

	const [updated] = await prisma.$queryRawUnsafe<Song[]>(
		`UPDATE "Song" SET ${sets.join(', ')}
		WHERE id = $1
		RETURNING ${songColumns()}`,
		...params,
	);
	return updated;
}

export async function setSongThemes(
	songId: string,
	themes: string[],
	raw: unknown,
	questionVersions: Record<string, string>,
	deriveVersion: number,
) {
	return await prisma.song.update({
		where: { id: songId },
		data: {
			themes,
			themesRaw: raw as any,
			themesQuestionVersions: questionVersions as any,
			themesDeriveVersion: deriveVersion,
		},
	});
}

export async function setDerivedThemes(
	songId: string,
	themes: string[],
	deriveVersion: number,
) {
	return await prisma.song.update({
		where: { id: songId },
		data: { themes, themesDeriveVersion: deriveVersion },
	});
}

export async function setAudioFeatures(
	entries: { songId: string; features: AudioFeatures }[],
) {
	await prisma.$transaction(
		entries.map(({ songId, features }) =>
			prisma.song.update({
				where: { id: songId },
				data: { audioFeatures: features },
			}),
		),
	);
}

export async function setSongAudioEmbeddings(
	entries: {
		songId: string;
		clap: number[] | null;
		mert: number[] | null;
		intensity?: { p90_db: number; harshness: number; flux: number } | null;
		version: number;
		isrc?: string | null;
		genre?: string | null;
	}[],
) {
	if (entries.length === 0) return;

	await prisma.$transaction(
		entries.map(({ songId, clap, mert, intensity, version, isrc, genre }) =>
			prisma.$executeRawUnsafe(
				`UPDATE "Song"
         SET "clapEmbedding" = COALESCE($1::vector, "clapEmbedding"),
             "mertEmbedding" = COALESCE($2::vector, "mertEmbedding"),
             "audioIntensity" = COALESCE($3::jsonb, "audioIntensity"),
             "audioEmbeddingVersion" = $4,
             isrc = COALESCE($5, isrc),
             ${APPEND_GENRE('$7')}
         WHERE id = $6`,
				clap ? `[${clap.join(',')}]` : null,
				mert ? `[${mert.join(',')}]` : null,
				intensity ? JSON.stringify(intensity) : null,
				version,
				isrc ?? null,
				songId,
				genre ?? null,
			),
		),
	);
}

export async function addSongGenres(
	entries: { songId: string; genre: string }[],
) {
	if (entries.length === 0) return;

	await prisma.$transaction(
		entries.map(({ songId, genre }) =>
			prisma.$executeRawUnsafe(
				`UPDATE "Song" SET ${APPEND_GENRE('$2')} WHERE id = $1`,
				songId,
				genre,
			),
		),
	);
}

export async function addEmbeddingToSong(
	songId: string,
	embedding: number[],
	version: number,
) {
	return await prisma.$queryRawUnsafe(
		`UPDATE "Song" SET embedding = $1::vector, "embeddingVersion" = $3 WHERE id = $2 RETURNING id`,
		embedding,
		songId,
		version,
	);
}

export async function clearSongEmbedding(songId: string) {
	return await prisma.$executeRawUnsafe(
		`UPDATE "Song" SET embedding = NULL, "embeddingVersion" = NULL WHERE id = $1`,
		songId,
	);
}
export async function findSimilarSongs(
	seedEmbeddings: number[][],
	excludeIds: string[],
	limit: number = 24,
	provider: ProviderName = 'spotify',
): Promise<any[]> {
	if (seedEmbeddings.length === 0) return [];

	const col = idColumn(provider);
	const perSeedLimit = Math.ceil(limit / seedEmbeddings.length) * 2;

	const safeExcludes = excludeIds.filter((id) => isSafeExternalId(id));
	const excludeClause =
		safeExcludes.length > 0
			? `AND s."${col}" NOT IN (${safeExcludes.map((id) => `'${id}'`).join(',')})`
			: '';

	// one pass ranking every seed beats a LATERAL scan per seed by ~10x
	const rows = await prisma.$queryRawUnsafe<any[]>(
		`
    WITH seed AS MATERIALIZED (
      SELECT ord::int AS ord, vec::vector AS v
      FROM unnest($1::text[]) WITH ORDINALITY AS t(vec, ord)
    ),
    scored AS (
      SELECT seed.ord, s.id, s.embedding <=> seed.v AS distance
      FROM "Song" s CROSS JOIN seed
      WHERE s.embedding IS NOT NULL
        AND s.lyrics IS NOT NULL AND btrim(s.lyrics) <> ''
        AND s."${col}" IS NOT NULL
        ${excludeClause}
    ),
    nearest AS MATERIALIZED (
      SELECT ord, id, distance, rank
      FROM (
        SELECT ord, id, distance,
               row_number() OVER (PARTITION BY ord ORDER BY distance) AS rank
        FROM scored
      ) ranked
      WHERE rank <= $2
    )
    SELECT nearest.ord AS "seedIndex", nearest.distance, s."${col}" AS "externalId",
           ${songColumns({ alias: 's', vectors: true })}
    FROM nearest JOIN "Song" s ON s.id = nearest.id
    ORDER BY nearest.ord, nearest.rank
  `,
		seedEmbeddings.map((embedding) => `[${embedding.join(',')}]`),
		perSeedLimit,
	);

	const bySeed: any[][] = seedEmbeddings.map(() => []);
	for (const { seedIndex, ...song } of rows) {
		bySeed[seedIndex - 1]?.push(song);
	}

	return interleaveBySeed(bySeed, limit, (song) => song.id);
}

export async function getSongEmbeddings(
	ids: string[],
	provider: ProviderName = 'spotify',
): Promise<{ embedding: string | number[] }[]> {
	const col = idColumn(provider);
	const safeIds = ids.filter((id) => isSafeExternalId(id));
	if (safeIds.length === 0) return [];

	const list = safeIds.map((id) => `'${id}'`).join(',');
	return await prisma.$queryRawUnsafe(`
    SELECT embedding::text AS embedding FROM "Song"
    WHERE "${col}" IN (${list}) AND embedding IS NOT NULL
      AND lyrics IS NOT NULL AND btrim(lyrics) <> ''
  `);
}

export async function recordReleaseYears(
	entries: { songId: string; year: number }[],
) {
	if (entries.length === 0) return;

	await prisma.$executeRawUnsafe(
		`UPDATE "Song" AS s
     SET "releaseYear" = LEAST(COALESCE(s."releaseYear", v.year), v.year)
     FROM unnest($1::text[], $2::int[]) AS v(id, year)
     WHERE s.id = v.id`,
		entries.map((e) => e.songId),
		entries.map((e) => e.year),
	);
}

export async function getReleaseYearsByArtists(
	artists: string[],
): Promise<{ title: string; artist: string; releaseYear: number }[]> {
	if (artists.length === 0) return [];

	return prisma.$queryRawUnsafe(
		`SELECT title, artist, "releaseYear" FROM "Song"
     WHERE artist = ANY($1::text[]) AND "releaseYear" IS NOT NULL`,
		artists,
	);
}

export async function getSongTitles(
	externalIds: string[],
	provider: ProviderName = 'spotify',
): Promise<{ title: string; artist: string }[]> {
	const safeIds = externalIds.filter((id) => isSafeExternalId(id));
	if (safeIds.length === 0) return [];

	return prisma.song.findMany({
		where: { [idColumn(provider)]: { in: safeIds } },
		select: { title: true, artist: true },
	});
}

export async function getUserGeneratedSongIds(
	userId: string,
): Promise<string[]> {
	try {
		const user = await prisma.user.findUnique({
			where: { userId },
			select: { generatedSongIds: true },
		});
		return user?.generatedSongIds ?? [];
	} catch (error) {
		console.error('Error fetching user generated songs:', error);
		return [];
	}
}

export async function findConnection(userId: string, provider: ProviderName) {
	return prisma.providerConnection.findUnique({
		where: { userId_provider: { userId, provider } },
	});
}

export async function saveConnection(params: {
	userId: string;
	provider: ProviderName;
	providerAccountId?: string | null;
	accessToken: string;
	refreshToken: string;
	expiresAt: Date;
	scope?: string | null;
}) {
	const { userId, provider, ...rest } = params;
	const data = {
		...rest,
		providerAccountId: rest.providerAccountId ?? null,
		scope: rest.scope ?? null,
	};
	return prisma.providerConnection.upsert({
		where: { userId_provider: { userId, provider } },
		create: { userId, provider, ...data },
		update: data,
	});
}

export async function updateConnectionTokens(
	userId: string,
	provider: ProviderName,
	data: { accessToken: string; refreshToken: string; expiresAt: Date },
) {
	return prisma.providerConnection.update({
		where: { userId_provider: { userId, provider } },
		data,
	});
}

export async function removeConnection(userId: string, provider: ProviderName) {
	await prisma.providerConnection.deleteMany({ where: { userId, provider } });
}

export async function findLastOwnedSpotifyPlaylistId(
	userId: string,
): Promise<string | null> {
	const record = await prisma.generatedPlaylist.findFirst({
		where: {
			userId,
			provider: 'spotify',
			status: 'completed',
			ownedByUser: true,
			playlistId: { not: null },
			// a one-off "replace" must never target a Weekly playlist
			OR: [
				{ sourcePlaylistId: null },
				{ NOT: { sourcePlaylistId: { startsWith: WEEKLY_SOURCE_ID } } },
			],
		},
		orderBy: [{ completedAt: 'desc' }, { createdAt: 'desc' }],
		select: { playlistId: true },
	});
	return record?.playlistId ?? null;
}

export async function markSpotifyPlaylistReplaced(
	userId: string,
	playlistId: string,
	excludeGeneratedPlaylistId?: string | null,
): Promise<void> {
	await prisma.generatedPlaylist.updateMany({
		where: {
			userId,
			provider: 'spotify',
			playlistId,
			status: 'completed',
			replacedAt: null,
			...(excludeGeneratedPlaylistId
				? { id: { not: excludeGeneratedPlaylistId } }
				: {}),
		},
		data: { replacedAt: new Date() },
	});
}

export async function addGeneratedSongsForUser(
	userId: string,
	ids: string[],
	provider: ProviderName = 'spotify',
): Promise<void> {
	try {
		const existingIds = await getUserGeneratedSongIds(userId);
		const encoded = ids.map((id) => encodeGeneratedSongId(provider, id));
		const uniqueIds = [...new Set([...existingIds, ...encoded])];
		await prisma.user.update({
			where: { userId },
			data: { generatedSongIds: uniqueIds },
		});
	} catch (error) {
		console.error('Error adding generated songs for user:', error);
	}
}
