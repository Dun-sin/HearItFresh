import {
	addUserHistory,
	getUserHistory,
	removeUserHistory,
} from '@/app/lib/db';
import { getSessionUserId } from '@/app/lib/session';

import { NextResponse } from 'next/server';

type Params = { params: { userId: string } };

type Authorization =
	| { ok: true; userId: string }
	| { ok: false; response: NextResponse };

function authorize(req: Request, { params }: Params): Authorization {
	const sessionUserId = getSessionUserId(req);
	if (!sessionUserId) {
		return {
			ok: false,
			response: NextResponse.json({ error: 'Not signed in' }, { status: 401 }),
		};
	}
	if (sessionUserId !== params.userId) {
		return {
			ok: false,
			response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
		};
	}
	return { ok: true, userId: sessionUserId };
}

export async function PUT(req: Request, context: Params) {
	const auth = authorize(req, context);
	if (!auth.ok) return auth.response;

	const { artists, sourcePlaylist } = await req.json();

	if (!artists) {
		return Response.json({ error: 'Invalid request' }, { status: 400 });
	}

	try {
		const response = await addUserHistory(auth.userId, artists, sourcePlaylist);

		if (response.message === 'success') {
			return NextResponse.json({ status: 200 });
		} else {
			return NextResponse.json(
				{ message: `Could not update user history` },
				{ status: 400 },
			);
		}
	} catch (error) {
		return NextResponse.json({ error }, { status: 400 });
	}
}

export async function GET(req: Request, context: Params) {
	const auth = authorize(req, context);
	if (!auth.ok) return auth.response;

	try {
		const response = await getUserHistory(auth.userId);
		return NextResponse.json({ message: response }, { status: 200 });
	} catch (error) {
		return NextResponse.json({ error }, { status: 400 });
	}
}

export async function DELETE(req: Request, context: Params) {
	const auth = authorize(req, context);
	if (!auth.ok) return auth.response;

	try {
		const body = await req.json();
		const target = body?.text ?? body?.sourcePlaylistId;
		if (!target || typeof target !== 'string') {
			return NextResponse.json(
				{ error: 'Missing history entry identifier' },
				{ status: 400 },
			);
		}

		const result = await removeUserHistory(auth.userId, target);
		if (result === 'success') {
			return NextResponse.json({ message: 'success' }, { status: 200 });
		}
		return NextResponse.json(
			{ error: 'Could not delete history item' },
			{ status: 500 },
		);
	} catch (error) {
		return NextResponse.json({ error }, { status: 400 });
	}
}
