import { getLibraryPlaylists } from '@/app/lib/providers/spotify';
import { spotifyUserDataRoute } from '@/app/lib/providers/spotify/userDataRoute';

export const POST = spotifyUserDataRoute(async (ctx) => ({
	playlists: await getLibraryPlaylists(ctx),
}));
