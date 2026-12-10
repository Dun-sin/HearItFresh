import { NextResponse } from 'next/server';
import { resolveYoutubeAccessToken } from '@/app/lib/providers/youtube/auth';
import { hasYoutubeChannel } from '@/app/lib/providers/youtube/client';
import { getSessionUserId } from '@/app/lib/session';

export async function POST(req: Request) {
	const { guestCredentials } = await req.json();
	const userId = getSessionUserId(req);

	if (!userId && !guestCredentials) {
		return NextResponse.json(
			{ error: 'userId or guestCredentials is required' },
			{ status: 400 },
		);
	}

	try {
		const accessToken = await resolveYoutubeAccessToken({
			userId,
			guestCredentials,
		});
		return NextResponse.json({
			hasChannel: await hasYoutubeChannel(accessToken),
		});
	} catch (error: any) {
		console.error('[youtube/channel] check failed:', error?.message);
		return NextResponse.json(
			{ error: 'Failed to check YouTube channel' },
			{ status: 500 },
		);
	}
}
