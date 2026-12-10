import { NextResponse } from 'next/server';
import { getProvider, isProviderName } from '@/app/lib/providers';
import type { ProviderAuthCtx, ProviderTrack } from '@/app/lib/providers/types';
import { titleKey } from '@/app/lib/songKey';
import { getSessionUserId } from '@/app/lib/session';

const getSpotifyStatusCode = (err: any) =>
	err?.statusCode ?? err?.status ?? err?.response?.status ?? 500;

function deduplicatePlaylistTracks(tracks: ProviderTrack[]): ProviderTrack[] {
	const seenIds = new Set<string>();
	const seenTitles = new Set<string>();

	return tracks.filter((track) => {
		const id = track?.externalId?.trim();
		if (!id || seenIds.has(id)) return false;

		const key = titleKey(track.name ?? '', track.artistNames?.[0] ?? '');
		if (seenTitles.has(key)) return false;

		seenIds.add(id);
		seenTitles.add(key);
		return true;
	});
}

export async function POST(req: Request) {
	try {
		const { playlistId, provider, guestCredentials } = await req.json();
		const userId = getSessionUserId(req);

		if (!playlistId) {
			return NextResponse.json(
				{ error: 'Playlist ID is required' },
				{ status: 400 },
			);
		}

		const resolvedProvider = isProviderName(provider) ? provider : 'spotify';
		const musicProvider = getProvider(resolvedProvider);
		const authCtx: ProviderAuthCtx = {
			userId,
			guestCredentials,
		};

		const [tracks, playlist] = await Promise.all([
			musicProvider.getAllTracksInPlaylist(playlistId, authCtx),
			musicProvider.getPlaylistDetails(playlistId, authCtx),
		]);

		if (!Array.isArray(tracks)) {
			throw tracks;
		}

		return NextResponse.json({
			tracks: deduplicatePlaylistTracks(tracks),
			provider: resolvedProvider,
			playlist:
				playlist && typeof playlist === 'object' && 'id' in playlist
					? playlist
					: { id: playlistId, name: playlistId },
		});
	} catch (err: any) {
		const status = getSpotifyStatusCode(err);

		console.error('Error extracting playlist tracks:', err);

		return NextResponse.json(
			{
				error: 'Failed to extract playlist tracks',
				statusCode: status,
			},
			{ status },
		);
	}
}
