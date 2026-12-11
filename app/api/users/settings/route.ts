import { NextResponse } from 'next/server';
import prisma from '@/app/lib/prisma';
import { getSessionUserId } from '@/app/lib/session';
import { sanitizeUserSettings } from '@/app/lib/userSettings';

export async function GET(req: Request) {
	const userId = getSessionUserId(req);
	if (!userId) {
		return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
	}

	try {
		const user = await prisma.user.findUnique({
			where: { userId },
			select: { settings: true },
		});

		return NextResponse.json({
			settings: user?.settings ? sanitizeUserSettings(user.settings) : null,
		});
	} catch (error) {
		console.error('[api/users/settings] Failed to load settings:', error);
		return NextResponse.json(
			{ error: 'Could not load settings.' },
			{ status: 500 },
		);
	}
}

export async function PUT(req: Request) {
	const userId = getSessionUserId(req);
	if (!userId) {
		return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
	}

	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return NextResponse.json(
			{ error: 'Request body must be valid JSON.' },
			{ status: 400 },
		);
	}

	const settings = sanitizeUserSettings(body);

	try {
		const { count } = await prisma.user.updateMany({
			where: { userId },
			data: { settings: settings as any },
		});
		if (count === 0) {
			return NextResponse.json({ error: 'User not found' }, { status: 404 });
		}
	} catch (error) {
		console.error('[api/users/settings] Failed to save settings:', error);
		return NextResponse.json(
			{ error: 'Could not save settings.' },
			{ status: 500 },
		);
	}

	return NextResponse.json({ settings });
}
