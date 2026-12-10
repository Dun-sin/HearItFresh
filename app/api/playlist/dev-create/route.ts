import { NextResponse } from 'next/server';
import { getProvider, isProviderName } from '@/app/lib/providers';
import { replaceSpotifyPlaylist } from '@/app/lib/providers/spotify';
import type {
	ProviderAuthCtx,
	ProviderPlaylist,
	ProviderTrackRef,
} from '@/app/lib/providers/types';
import {
	addGeneratedSongsForUser,
	markSpotifyPlaylistReplaced,
} from '@/app/lib/db';
import { getSessionUserId } from '@/app/lib/session';

export async function POST(req: Request) {
	try {
		const {
			provider,
			tracks,
			playlistName,
			description,
			guestCredentials,
			replacePlaylistId,
		} = await req.json();
		const userId = getSessionUserId(req);

		const resolvedProvider = isProviderName(provider) ? provider : 'spotify';
		const musicProvider = getProvider(resolvedProvider);
		const authCtx: ProviderAuthCtx = {
			userId,
			guestCredentials,
		};

		let playlistInfo: ProviderPlaylist | null = null;
		let replacedExisting = false;
		let replaceAccountFailed = false;

		if (
			resolvedProvider === 'spotify' &&
			typeof replacePlaylistId === 'string' &&
			replacePlaylistId.trim()
		) {
			const replaced = await replaceSpotifyPlaylist(
				replacePlaylistId.trim(),
				playlistName,
				description,
				tracks,
				authCtx,
			);
			if (replaced.status === 'replaced') {
				playlistInfo = replaced.playlist;
				replacedExisting = true;
			}
			replaceAccountFailed = replaced.status === 'userAccountFailed';
		}

		if (!playlistInfo) {
			const createCtx: ProviderAuthCtx = replaceAccountFailed ? {} : authCtx;
			const created = await musicProvider.createPlaylist(
				playlistName,
				description,
				createCtx,
			);

			if ('isError' in created) {
				return NextResponse.json(
					{
						error:
							created.err instanceof Error
								? created.err.message
								: String(created.err),
					},
					{ status: 500 },
				);
			}

			await musicProvider.addTracksToPlaylist(
				tracks,
				created.externalId,
				createCtx,
			);
			playlistInfo = replaceAccountFailed
				? { ...created, ownedByUser: false, userAccountFailed: true }
				: created;
		}

		if (userId) {
			if (replacedExisting) {
				await markSpotifyPlaylistReplaced(userId, playlistInfo.externalId);
			}
			await addGeneratedSongsForUser(
				userId,
				tracks.map((t: ProviderTrackRef) => t.externalId),
				resolvedProvider,
			);
		}

		return NextResponse.json({
			playlistId: playlistInfo.externalId,
			link: playlistInfo.link,
			name: playlistInfo.name,
			provider: resolvedProvider,
			ownedByUser: playlistInfo.ownedByUser,
			userAccountFailed: playlistInfo.userAccountFailed,
			replacedExisting,
		});
	} catch (error: any) {
		console.error('dev-create playlist failed:', error);
		return NextResponse.json(
			{ error: error?.message || 'Failed to create playlist' },
			{ status: 500 },
		);
	}
}
