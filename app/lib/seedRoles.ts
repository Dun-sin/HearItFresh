export const SEED_ROLES = ['expand', 'skipMain', 'skipAll', 'soundOnly'] as const;

export type SeedRole = (typeof SEED_ROLES)[number];

const SINGLE_ARTIST_ROLES: readonly SeedRole[] = [
	'expand',
	'skipAll',
	'soundOnly',
];

export const isSeedRole = (value: unknown): value is SeedRole =>
	SEED_ROLES.includes(value as SeedRole);

export function nextSeedRole(role: SeedRole, artistCount: number): SeedRole {
	const cycle = artistCount <= 1 ? SINGLE_ARTIST_ROLES : SEED_ROLES;
	const idx = cycle.indexOf(role);
	return cycle[(idx + 1) % cycle.length];
}

export function relatedSourceArtists(seed: {
	artist: string[];
	role?: unknown;
}): string[] {
	if (seed.role === 'skipAll' || seed.role === 'soundOnly') return [];
	if (seed.role === 'skipMain') return seed.artist.slice(1);
	return seed.artist;
}

export const usesSeedLyrics = (role?: unknown): boolean => role !== 'soundOnly';

export const usesSeedSound = (role?: unknown): boolean => role !== 'skipAll';
