import prisma from '../prisma';

// new releases and follower counts show up within a week
const MAX_AGE = '7 days';

export type StoredSpotifyArtist = { id: string; name: string; followers: number };

/** The release fields album picking reads, as Spotify's artist-albums endpoint returns them. */
export type StoredRelease = {
	id: string;
	name: string;
	release_date: string;
	total_tracks: number;
	album_group?: string;
};

/** Artists resolved within the last week, in the order of `nameKeys`; null where there's none. */
export async function getStoredArtistsByName(
	nameKeys: string[],
): Promise<(StoredSpotifyArtist | null)[]> {
	const rows = await prisma.$queryRawUnsafe<(StoredSpotifyArtist & { nameKey: string })[]>(
		`SELECT n.name_key AS "nameKey", a.id, a.name, a.followers
       FROM spotify_artist_names n
       JOIN spotify_artists a ON a.id = n.artist_id
      WHERE n.name_key = ANY($1::text[])
        AND a.resolved_at > now() - $2::interval`,
		nameKeys,
		MAX_AGE,
	);
	const byName = new Map(rows.map(({ nameKey, ...artist }) => [nameKey, artist]));
	return nameKeys.map((key) => byName.get(key) ?? null);
}

export async function saveResolvedArtists(
	entries: { nameKey: string; artist: StoredSpotifyArtist }[],
): Promise<void> {
	const byName = new Map(entries.map((entry) => [entry.nameKey, entry.artist]));
	if (byName.size === 0) return;
	const names = [...byName.keys()];
	const artists = [...byName.values()];

	await prisma.$executeRawUnsafe(
		`WITH input AS (
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::int[])
         AS t(name_key, id, name, followers)
     ), saved AS (
       INSERT INTO spotify_artists (id, name, followers, resolved_at)
       SELECT DISTINCT ON (id) id, name, followers, now() FROM input
       ON CONFLICT (id) DO UPDATE
         SET name = EXCLUDED.name, followers = EXCLUDED.followers, resolved_at = now()
     )
     INSERT INTO spotify_artist_names (name_key, artist_id)
     SELECT name_key, id FROM input
     ON CONFLICT (name_key) DO UPDATE SET artist_id = EXCLUDED.artist_id`,
		names,
		artists.map((a) => a.id),
		artists.map((a) => a.name),
		artists.map((a) => a.followers),
	);
}

/** Release lists fetched within the last week, in the order of `artistIds`; null where there's none. */
export async function getStoredReleases(
	artistIds: string[],
): Promise<(StoredRelease[] | null)[]> {
	const rows = await prisma.$queryRawUnsafe<{ id: string; releases: StoredRelease[] }[]>(
		`SELECT id, releases FROM spotify_artists
      WHERE id = ANY($1::text[])
        AND releases IS NOT NULL
        AND releases_fetched_at > now() - $2::interval`,
		artistIds,
		MAX_AGE,
	);
	const byId = new Map(rows.map((row) => [row.id, row.releases]));
	return artistIds.map((id) => byId.get(id) ?? null);
}

export async function saveReleases(
	entries: { artist: StoredSpotifyArtist; releases: StoredRelease[] }[],
): Promise<void> {
	const byId = new Map(entries.map((entry) => [entry.artist.id, entry]));
	if (byId.size === 0) return;
	const rows = [...byId.values()];

	await prisma.$executeRawUnsafe(
		`INSERT INTO spotify_artists (id, name, followers, resolved_at, releases, releases_fetched_at)
     SELECT id, name, followers, now(), releases::jsonb, now()
       FROM unnest($1::text[], $2::text[], $3::int[], $4::text[]) AS t(id, name, followers, releases)
     ON CONFLICT (id) DO UPDATE
       SET releases = EXCLUDED.releases, releases_fetched_at = now()`,
		rows.map((r) => r.artist.id),
		rows.map((r) => r.artist.name),
		rows.map((r) => r.artist.followers),
		rows.map((r) => JSON.stringify(r.releases)),
	);
}
