import { Song } from './generated/prisma';
import type { ProviderName } from './lib/providers/types';
import type { ThemeFilters } from './lib/themes/slugs';
import type { PaceMix } from './lib/pace/mix';
import type { SoundMix } from './lib/audio/similarity';
import type { YearRange } from './lib/releaseYear/range';
import type { SeedRole } from './lib/seedRoles';
import type { ArtistMatchSummary } from './lib/artistSummary';

export type {
	ThemeSlug,
	ThemeFilterState,
	ThemeFilters,
} from './lib/themes/slugs';

export type GenerationOptions = {
	isNotPopular: boolean;
	isDifferent: boolean;
	isDifferentSound?: boolean;
	ignoreGenre?: boolean;
	themeFilters?: ThemeFilters;
	paceMix?: PaceMix;
	soundMix?: SoundMix;
	yearRange?: YearRange;
};

export type singleTrack = {
	name: string;
	albumName: string;
	uri: string;
	id: string;
	artistName: string;
	releaseYear?: number;
	albumId?: string;
};


export type SongInput = Pick<Song, 'id' | 'title' | 'artist' | 'album'> & {
	provider?: ProviderName;
};

export type { ProviderName };

export type trackTypes = singleTrack[];

export type playlistSongDetails = {
	id: string;
	name: string;
	artist: string[];
	image?: string;
};

export type playlistDetails = {
	id: string;
	link: string;
	name: string;
};

export type loadingType = {
	isLoading: boolean;
	message: null | string;
};

export type HistoryKind = 'artist' | 'playlist';

export interface HistoryEntry {
	text: string;
	lastUsed: Date;
	kind?: HistoryKind;
	sourcePlaylist?: SourcePlaylist;
	generatedPlaylists?: GeneratedPlaylistHistory[];
}

export type SourcePlaylist = {
	id: string;
	name: string;
	imageUrl?: string | null;
	totalTracks?: number | null;
	provider?: ProviderName;
};

export type GeneratedPlaylistHistory = {
	playlistId: string | null;
	playlistName: string | null;
	playlistLink: string | null;
	provider?: string | null;
	ownedByUser?: boolean;
	replacedAt?: Date | string | null;
	completedAt: Date | string | null;
	createdAt: Date | string;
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
	role?: SeedRole;
};

export type SpotifyTrack = SongInput;

export type LRCLibResult = {
	instrumental?: boolean;
	plainLyrics?: string;
	artistName?: string;
	trackName?: string;
};
export type GuestGeneration = {
	runId: string | null;
	eventId: string | null;
	link?: string | null;
	name?: string | null;
	artistSummary?: ArtistMatchSummary | null;
	startedAt: number;
};
