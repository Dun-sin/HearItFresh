import { NextResponse } from 'next/server';
import prisma from '@/app/lib/prisma';
import { inngest } from '@/app/inngest/client';
import { addUserHistory, findConnection } from '@/app/lib/db';
import { getSessionUserId } from '@/app/lib/session';
import { isThemeSlug, type ThemeFilters } from '@/app/lib/themes/slugs';
import {
	MAX_ACTIVE_WEEKLY_MIXES,
	WEEKLY_SOURCE_ID,
	WEEKLY_SOURCE_NAME,
	buildWeeklyMixName,
	buildWeeklyOptionsKey,
	type StoredWeeklyOptions,
} from '@/app/lib/weekly';
import type { GenerationOptions } from '@/app/types';

const MAX_SAVED_WEEKLY_MIXES = 10;

const sanitizeYear = (raw: unknown): number | undefined => {
	if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
	const yr = Math.trunc(raw);
	return yr >= 1900 && yr <= 2100 ? yr : undefined;
};

const sanitizePct = (raw: unknown): number | undefined => {
	if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
	return raw >= 0 && raw <= 100 ? Math.round(raw) : undefined;
};

const sanitizeThemeFilters = (raw: unknown): ThemeFilters | undefined => {
	if (!raw || typeof raw !== 'object') return undefined;
	const clean: ThemeFilters = {};
	for (const [slug, state] of Object.entries(raw as Record<string, unknown>)) {
		if (isThemeSlug(slug) && state === 'restrict') {
			clean[slug] = 'restrict';
		}
	}
	return Object.keys(clean).length > 0 ? clean : undefined;
};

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

	const rawOptions = (body?.options ?? {}) as Partial<GenerationOptions>;

	const themeFilters = sanitizeThemeFilters(rawOptions.themeFilters);
	const paceFast = sanitizePct(rawOptions.paceMix?.fast);
	const soundSimilar = sanitizePct(rawOptions.soundMix?.similar);
	const yearFrom = sanitizeYear(rawOptions.yearRange?.from);
	const yearTo = sanitizeYear(rawOptions.yearRange?.to);
	const yearRange =
		yearFrom !== undefined || yearTo !== undefined
			? {
					...(yearFrom !== undefined ? { from: yearFrom } : {}),
					...(yearTo !== undefined ? { to: yearTo } : {}),
				}
			: undefined;

	const generationOptions: GenerationOptions = {
		isNotPopular: Boolean(rawOptions.isNotPopular),
		isDifferent: Boolean(rawOptions.isDifferent),
		...(rawOptions.isDifferentSound ? { isDifferentSound: true } : {}),
		...(rawOptions.ignoreGenre ? { ignoreGenre: true } : {}),
		...(themeFilters ? { themeFilters } : {}),
		...(paceFast !== undefined ? { paceMix: { fast: paceFast } } : {}),
		...(!rawOptions.isDifferentSound && soundSimilar !== undefined
			? { soundMix: { similar: soundSimilar } }
			: {}),
		...(yearRange ? { yearRange } : {}),
	};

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
	};

	const mix = await prisma.weeklyMix.create({
		data: {
			userId,
			optionsKey,
			name,
			options: storedOptions as any,
			enabled: true,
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
