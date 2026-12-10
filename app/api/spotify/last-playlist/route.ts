import { findLastOwnedSpotifyPlaylist } from '@/app/lib/providers/spotify';
import { spotifyUserDataRoute } from '@/app/lib/providers/spotify/userDataRoute';

export const POST = spotifyUserDataRoute(async (ctx, body) => {
	const candidatePlaylistId =
		typeof body?.candidatePlaylistId === 'string' &&
		body.candidatePlaylistId.trim()
			? body.candidatePlaylistId.trim()
			: null;
	return {
		playlist: await findLastOwnedSpotifyPlaylist(ctx, candidatePlaylistId),
	};
});
