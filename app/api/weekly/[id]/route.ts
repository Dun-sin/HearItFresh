import { NextResponse } from 'next/server';
import prisma from '@/app/lib/prisma';
import { inngest } from '@/app/inngest/client';
import { findConnection } from '@/app/lib/db';
import { getSessionUserId } from '@/app/lib/session';
import { MAX_ACTIVE_WEEKLY_MIXES } from '@/app/lib/weekly';

export async function PATCH(
	req: Request,
	{ params }: { params: { id: string } },
) {
	const userId = getSessionUserId(req);
	if (!userId) {
		return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
	}

	const existing = await prisma.weeklyMix.findFirst({
		where: { id: params.id, userId },
	});
	if (!existing) {
		return NextResponse.json(
			{ error: 'Weekly mix not found' },
			{ status: 404 },
		);
	}

	let body: any;
	try {
		body = await req.json();
	} catch {
		return NextResponse.json(
			{ error: 'Request body must be valid JSON.' },
			{ status: 400 },
		);
	}

	if (typeof body?.enabled !== 'boolean') {
		return NextResponse.json(
			{ error: '`enabled` boolean is required.' },
			{ status: 400 },
		);
	}

	const nextEnabled = body.enabled;

	if (nextEnabled && !existing.enabled) {
		const connection = await findConnection(userId, 'spotify');
		if (!connection) {
			return NextResponse.json(
				{ error: 'Connect your Spotify account to enable this Weekly mix.' },
				{ status: 400 },
			);
		}

		const activeCount = await prisma.weeklyMix.count({
			where: { userId, enabled: true, id: { not: existing.id } },
		});
		if (activeCount >= MAX_ACTIVE_WEEKLY_MIXES) {
			return NextResponse.json(
				{
					error: `You can have up to ${MAX_ACTIVE_WEEKLY_MIXES} active Weekly mixes at a time. Turn another one off first.`,
				},
				{ status: 400 },
			);
		}
	}

	const queueFirstRun =
		nextEnabled && !existing.playlistId && !existing.lastRunAt;

	const updated = await prisma.weeklyMix.update({
		where: { id: existing.id },
		data: {
			enabled: nextEnabled,
			...(nextEnabled
				? { pausedReason: null, consecutiveSkips: 0 }
				: {}),
			...(queueFirstRun ? { lastSkippedAt: null } : {}),
		},
	});

	if (queueFirstRun) {
		try {
			await inngest.send({
				name: 'weekly/run',
				data: {
					weeklyMixId: updated.id,
					userId,
					immediate: true,
				},
			});
		} catch (err) {
			console.error('[api/weekly/:id] Failed to queue initial weekly run:', err);
		}
	}

	return NextResponse.json({ mix: updated });
}

export async function DELETE(
	req: Request,
	{ params }: { params: { id: string } },
) {
	const userId = getSessionUserId(req);
	if (!userId) {
		return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
	}

	const existing = await prisma.weeklyMix.findFirst({
		where: { id: params.id, userId },
	});
	if (!existing) {
		return NextResponse.json(
			{ error: 'Weekly mix not found' },
			{ status: 404 },
		);
	}

	await prisma.weeklyMix.delete({ where: { id: existing.id } });
	return NextResponse.json({ ok: true });
}
