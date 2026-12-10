import type { Song } from '../../generated/prisma';
import type { YearRange } from '../releaseYear/range';

export const PROVIDER_NAMES = ['spotify', 'youtube'] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

export type GuestCredentials = {
	accessToken: string;
	/** Encrypted by the server before it reaches the browser. */
	refreshToken: string;
	expiresAt: string;
	providerAccountId?: string;
};

export type ProviderAuthCtx = {
	userId?: string | null;
	guestCredentials?: GuestCredentials | null;
};

export type ProviderTrackRef = { provider: ProviderName; externalId: string };

export type ProviderTrack = ProviderTrackRef & {
	name: string;
	albumName?: string;
	artistNames: string[];
	imageUrl?: string | null;
	releaseYear?: number;
};

export type ProviderPlaylist = {
	provider: ProviderName;
	externalId: string;
	link: string;
	name: string;
	ownedByUser?: boolean;
	userAccountFailed?: boolean;
};

export interface MusicProvider {
	readonly name: ProviderName;

	ensureAuth(ctx: { userId?: string | null }): Promise<void>;

	createPlaylist(
		name: string,
		description: string,
		ctx: ProviderAuthCtx,
	): Promise<ProviderPlaylist | { isError: true; err: unknown }>;

	addTracksToPlaylist(
		tracks: ProviderTrackRef[],
		playlistExternalId: string,
		ctx: ProviderAuthCtx,
	): Promise<void>;

	removeTracksFromPlaylist(
		tracks: ProviderTrackRef[],
		playlistExternalId: string,
		ctx: ProviderAuthCtx,
	): Promise<void>;

	searchArtist(
		name: string,
		ctx?: ProviderAuthCtx,
	): Promise<{ id: string; name: string } | null>;

	getArtistDiscographyTracks(
		artistId: string,
		signal?: AbortSignal,
		ctx?: ProviderAuthCtx,
		/** Providers with album data skip albums released outside this window. */
		yearRange?: YearRange,
	): Promise<ProviderTrack[]>;

	getPlaylistDetails(
		externalId: string,
		ctx?: ProviderAuthCtx,
	): Promise<{
		id: string;
		name: string;
		imageUrl?: string | null;
		totalTracks?: number | null;
	} | null>;

	getAllTracksInPlaylist(
		externalId: string,
		ctx?: ProviderAuthCtx,
	): Promise<ProviderTrack[]>;

	searchTrackVideo?(
		track: { name: string; artistName: string; albumName?: string },
		ctx?: ProviderAuthCtx,
	): Promise<string | null>;
}

export type { Song };
