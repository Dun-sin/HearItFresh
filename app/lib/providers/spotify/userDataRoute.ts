import { NextResponse } from 'next/server';

import { spotifyErrors } from '../../retry';
import { formatApiError } from '../../utils';
import {
	SPOTIFY_RATE_LIMITED_ERROR,
	SPOTIFY_RECONNECT_REQUIRED_ERROR,
} from '../../userFacingErrors';
import { SpotifyNotConnectedError } from '.';
import type { ProviderAuthCtx } from '../types';
import { getSessionUserId } from '../../session';

export const spotifyUserDataRoute =
	<T extends object>(load: (ctx: ProviderAuthCtx, body?: any) => Promise<T>) =>
	async (req: Request) => {
		let body: any;
		try {
			body = await req.json();
		} catch {
			return NextResponse.json(
				{ error: 'Request body must be valid JSON.' },
				{ status: 400 },
			);
		}

		try {
			return NextResponse.json(
				await load(
					{
						userId: getSessionUserId(req),
						guestCredentials: body?.guestCredentials,
					},
					body,
				),
			);
		} catch (err) {
			if (err instanceof SpotifyNotConnectedError) {
				return NextResponse.json(
					{ error: SPOTIFY_RECONNECT_REQUIRED_ERROR },
					{ status: 401 },
				);
			}

			const status = spotifyErrors.status(err);
			console.error(`[spotify] user data request failed: ${formatApiError(err)}`);
			if (status === 401 || status === 403) {
				return NextResponse.json(
					{ error: SPOTIFY_RECONNECT_REQUIRED_ERROR },
					{ status: 403 },
				);
			}
			if (status === 429) {
				return NextResponse.json(
					{ error: SPOTIFY_RATE_LIMITED_ERROR },
					{ status: 429 },
				);
			}
			return NextResponse.json(
				{ error: 'Failed to load your Spotify data' },
				{ status: 500 },
			);
		}
	};
