import { NextResponse } from 'next/server';
import prisma from '@/app/lib/prisma';
import { inngest } from '@/app/inngest/client';
import { addUserHistory, findConnection } from '@/app/lib/db';
import { getSessionUserId } from '@/app/lib/session';
import {
	MAX_ACTIVE_WEEKLY_MIXES,
	WEEKLY_SOURCE_ID,
	WEEKLY_SOURCE_NAME,
	buildWeeklyGenerationOptions,
	buildWeeklyMixName,
	buildWeeklyOptionsKey,
	isWeeklySettingsMode,
	type StoredWeeklyOptions,
} from '@/app/lib/weekly';
import {
	localWeekday,
	nextWeeklyRunAt,
	normalizeTimezone,
} from '@/app/lib/weekly/schedule';
import type { GenerationOptions } from '@/app/types';

const MAX_SAVED_WEEKLY_MIXES = 10;

export async function GET(req: Request) {
	const userId = getSessionUserId(req);
	if (!userId) {
		return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
	}

	const mixes = await prisma.weeklyMix.findMany({
		where: { userId },
		orderBy: [{ enabled: 'desc' }, { createdAt: 'desc' }],
	});

	return NextResponse.json({
		mixes,
		maxActive: MAX_ACTIVE_WEEKLY_MIXES,
	});
}

export async function POST(req: Request) {
	const userId = getSessionUserId(req);
	if (!userId) {
		return NextResponse.json(
			{ error: 'Sign in to create Weekly mixes.' },
			{ status: 401 },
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

	const connection = await findConnection(userId, 'spotify');
	if (!connection) {
		return NextResponse.json(
			{ error: 'Connect your Spotify account to create a Weekly mix.' },
			{ status: 400 },
		);
	}

	const generationOptions = buildWeeklyGenerationOptions(
		(body?.options ?? {}) as Partial<GenerationOptions>,
	);

	const identity = {
		isNotPopular: generationOptions.isNotPopular,
		isDifferentSound: generationOptions.isDifferentSound,
		artist: null,
		yearRange: generationOptions.yearRange,
	};

	const optionsKey = buildWeeklyOptionsKey(identity);
	const name = buildWeeklyMixName(identity).slice(0, 100);

	const existing = await prisma.weeklyMix.findUnique({
		where: { userId_optionsKey: { userId, optionsKey } },
	});
	if (existing) {
		return NextResponse.json(
			{
				error: `You already have "${existing.name}". Toggle it on or choose different options.`,
			},
			{ status: 409 },
		);
	}

	const [activeCount, totalCount] = await Promise.all([
		prisma.weeklyMix.count({ where: { userId, enabled: true } }),
		prisma.weeklyMix.count({ where: { userId } }),
	]);
	if (totalCount >= MAX_SAVED_WEEKLY_MIXES) {
		return NextResponse.json(
			{
				error: `You can save up to ${MAX_SAVED_WEEKLY_MIXES} Weekly mixes. Delete an unused one first.`,
			},
			{ status: 400 },
		);
	}
	if (activeCount >= MAX_ACTIVE_WEEKLY_MIXES) {
		return NextResponse.json(
			{
				error: `You can have up to ${MAX_ACTIVE_WEEKLY_MIXES} active Weekly mixes at a time. Turn one off first.`,
			},
			{ status: 400 },
		);
	}

	const storedOptions: StoredWeeklyOptions = {
		generationOptions,
		artist: null,
		settingsMode: isWeeklySettingsMode(body?.settingsMode)
			? body.settingsMode
			: 'follow',
	};

	const now = Date.now();
	const timezone = normalizeTimezone(body?.timezone);
	const refreshDay = localWeekday(now, timezone);

	const mix = await prisma.weeklyMix.create({
		data: {
			userId,
			optionsKey,
			name,
			options: storedOptions as any,
			enabled: true,
			refreshDay,
			timezone,
			nextRunAt: nextWeeklyRunAt({
				refreshDay,
				timezone,
				lastRunAt: new Date(now),
				now,
			}),
		},
	});

	await addUserHistory(userId, WEEKLY_SOURCE_ID, {
		id: WEEKLY_SOURCE_ID,
		name: WEEKLY_SOURCE_NAME,
		provider: 'spotify',
	});

	try {
		await inngest.send({
			name: 'weekly/run',
			data: {
				weeklyMixId: mix.id,
				userId,
				immediate: true,
			},
		});
	} catch (err) {
		console.error('[api/weekly] Failed to queue initial weekly run:', err);
	}

	return NextResponse.json({ mix }, { status: 201 });
}
