import { NextResponse } from 'next/server';
import { getProvider, isProviderName } from '@/app/lib/providers';
import type {
	ProviderAuthCtx,
	ProviderTrackRef,
} from '@/app/lib/providers/types';
import { addGeneratedSongsForUser } from '@/app/lib/db';

export async function POST(req: Request) {
	try {
		const {
			provider,
			tracks,
			playlistName,
			description,
			userId,
			guestCredentials,
		} = await req.json();

		const resolvedProvider = isProviderName(provider) ? provider : 'spotify';
		const musicProvider = getProvider(resolvedProvider);
		const authCtx: ProviderAuthCtx = {
			userId,
			guestCredentials,
		};

		const playlistInfo = await musicProvider.createPlaylist(
			playlistName,
			description,
			authCtx,
		);

		if ('isError' in playlistInfo) {
			return NextResponse.json(
				{
					error:
						playlistInfo.err instanceof Error
							? playlistInfo.err.message
							: String(playlistInfo.err),
				},
				{ status: 500 },
			);
		}

		await musicProvider.addTracksToPlaylist(
			tracks,
			playlistInfo.externalId,
			authCtx,
		);

		if (userId) {
			await addGeneratedSongsForUser(
				userId,
				tracks.map((t: ProviderTrackRef) => t.externalId),
				resolvedProvider,
			);
		}

		return NextResponse.json({
			link: playlistInfo.link,
			name: playlistInfo.name,
			provider: resolvedProvider,
			ownedByUser: playlistInfo.ownedByUser,
			userAccountFailed: playlistInfo.userAccountFailed,
		});
	} catch (error: any) {
		console.error('dev-create playlist failed:', error);
		return NextResponse.json(
			{ error: error?.message || 'Failed to create playlist' },
			{ status: 500 },
		);
	}
}
