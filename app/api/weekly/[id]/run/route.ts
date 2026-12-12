import { NextResponse } from 'next/server';
import prisma from '@/app/lib/prisma';
import { inngest } from '@/app/inngest/client';
import { getSessionUserId } from '@/app/lib/session';
import {
	WEEKLY_MANUAL_RUN_COOLDOWN_MS,
	WEEKLY_RUN_STALE_MS,
	weeklyManualRunAvailableAt,
} from '@/app/lib/weekly';

export async function POST(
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

	if (!existing.enabled) {
		return NextResponse.json(
			{ error: 'Turn this Weekly mix on to run it.' },
			{ status: 409 },
		);
	}

	const now = Date.now();
	if (
		!existing.lastRunAt &&
		!existing.lastSkippedAt &&
		now - existing.updatedAt.getTime() < WEEKLY_RUN_STALE_MS
	) {
		return NextResponse.json(
			{ error: 'Your first mix is still being made.' },
			{ status: 409 },
		);
	}

	const availableAt = weeklyManualRunAvailableAt(existing.manualRunAt, now);
	if (availableAt) {
		return NextResponse.json(
			{
				error: 'You can run each Weekly mix once a day.',
				availableAt: availableAt.toISOString(),
			},
			{ status: 429 },
		);
	}

	const requestedAt = new Date(now);
	// conditional on the cooldown so two simultaneous requests can't both claim the run
	const { count } = await prisma.weeklyMix.updateMany({
		where: {
			id: existing.id,
			userId,
			enabled: true,
			OR: [
				{ manualRunAt: null },
				{ manualRunAt: { lte: new Date(now - WEEKLY_MANUAL_RUN_COOLDOWN_MS) } },
			],
		},
		data: { manualRunAt: requestedAt },
	});
	if (count === 0) {
		return NextResponse.json(
			{ error: 'This Weekly mix is already running.' },
			{ status: 409 },
		);
	}

	try {
		await inngest.send({
			name: 'weekly/run',
			data: { weeklyMixId: existing.id, userId, immediate: true },
		});
	} catch (err) {
		console.error('[api/weekly/:id/run] Failed to queue manual run:', err);
		await prisma.weeklyMix
			.updateMany({
				where: { id: existing.id, manualRunAt: requestedAt },
				data: { manualRunAt: existing.manualRunAt },
			})
			.catch((revertErr) =>
				console.error('[api/weekly/:id/run] Failed to release manual run:', revertErr),
			);
		return NextResponse.json(
			{ error: 'Could not start the Weekly mix. Please try again.' },
			{ status: 502 },
		);
	}

	return NextResponse.json(
		{ mix: { ...existing, manualRunAt: requestedAt } },
		{ status: 202 },
	);
}
