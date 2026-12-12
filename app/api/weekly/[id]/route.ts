import { NextResponse } from 'next/server';
import prisma from '@/app/lib/prisma';
import { inngest } from '@/app/inngest/client';
import { findConnection } from '@/app/lib/db';
import { getSessionUserId } from '@/app/lib/session';
import {
	MAX_ACTIVE_WEEKLY_MIXES,
	buildWeeklyMixName,
	buildWeeklyOptionsKey,
	editWeeklyGenerationOptions,
	isWeeklySettingsMode,
	storedGenerationOptions,
	weeklyIdentityOf,
	weeklySettingsModeOf,
	type StoredWeeklyOptions,
} from '@/app/lib/weekly';
import {
	isWeekday,
	nextWeeklyRunAt,
	normalizeTimezone,
} from '@/app/lib/weekly/schedule';

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
	Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const isUniqueViolation = (err: unknown) =>
	(err as { code?: string } | null)?.code === 'P2002';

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

	const hasEnabled = body?.enabled !== undefined;
	const hasMode = body?.settingsMode !== undefined;
	const hasOptions = body?.options !== undefined;
	const hasSnapshot = body?.snapshot !== undefined;
	const hasRefreshDay = body?.refreshDay !== undefined;
	const hasTimezone = body?.timezone !== undefined;

	if (
		!hasEnabled &&
		!hasMode &&
		!hasOptions &&
		!hasSnapshot &&
		!hasRefreshDay &&
		!hasTimezone
	) {
		return NextResponse.json(
			{ error: 'Nothing to update.' },
			{ status: 400 },
		);
	}
	if (hasEnabled && typeof body.enabled !== 'boolean') {
		return NextResponse.json(
			{ error: '`enabled` must be a boolean.' },
			{ status: 400 },
		);
	}
	if (hasMode && !isWeeklySettingsMode(body.settingsMode)) {
		return NextResponse.json(
			{ error: '`settingsMode` must be "follow" or "snapshot".' },
			{ status: 400 },
		);
	}
	if (
		(hasOptions && !isPlainObject(body.options)) ||
		(hasSnapshot && !isPlainObject(body.snapshot))
	) {
		return NextResponse.json(
			{ error: '`options` and `snapshot` must be objects.' },
			{ status: 400 },
		);
	}

	if (hasRefreshDay && !isWeekday(body.refreshDay)) {
		return NextResponse.json(
			{ error: '`refreshDay` must be a whole number from 0 (Sunday) to 6.' },
			{ status: 400 },
		);
	}
	if (hasTimezone && normalizeTimezone(body.timezone) !== body.timezone) {
		return NextResponse.json(
			{ error: '`timezone` must be a valid IANA time zone.' },
			{ status: 400 },
		);
	}

	const nextEnabled: boolean = hasEnabled ? body.enabled : existing.enabled;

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

	const stored = (existing.options ?? {}) as unknown as StoredWeeklyOptions;
	type Edits = { optionsKey: string; name: string; options: StoredWeeklyOptions };
	let edits: Edits | null = null;

	if (hasMode || hasOptions || hasSnapshot) {
		const nextStored: StoredWeeklyOptions = {
			...stored,
			generationOptions: editWeeklyGenerationOptions(
				storedGenerationOptions(stored),
				{
					options: hasOptions ? body.options : undefined,
					snapshot: hasSnapshot ? body.snapshot : undefined,
				},
			),
			settingsMode: hasMode ? body.settingsMode : weeklySettingsModeOf(stored),
		};
		const identity = weeklyIdentityOf(nextStored);
		const optionsKey = buildWeeklyOptionsKey(identity);

		if (optionsKey !== existing.optionsKey) {
			const clash = await prisma.weeklyMix.findUnique({
				where: { userId_optionsKey: { userId, optionsKey } },
				select: { name: true },
			});
			if (clash) {
				return NextResponse.json(
					{ error: `You already have "${clash.name}" with these options.` },
					{ status: 409 },
				);
			}
		}

		edits = {
			optionsKey,
			name: buildWeeklyMixName(identity).slice(0, 100),
			options: nextStored,
		};
	}

	const queueFirstRun =
		nextEnabled && !existing.enabled && !existing.playlistId && !existing.lastRunAt;

	const refreshDay: number = hasRefreshDay ? body.refreshDay : existing.refreshDay;
	const timezone: string = hasTimezone ? body.timezone : existing.timezone;
	const reschedule =
		refreshDay !== existing.refreshDay ||
		timezone !== existing.timezone ||
		(nextEnabled && !existing.enabled);
	const now = Date.now();
	const nextRunAt = reschedule
		? nextWeeklyRunAt({
				refreshDay,
				timezone,
				lastRunAt: queueFirstRun ? new Date(now) : existing.lastRunAt,
				now,
			})
		: undefined;

	let updated;
	try {
		updated = await prisma.weeklyMix.update({
			where: { id: existing.id },
			data: {
				enabled: nextEnabled,
				...(nextEnabled && !existing.enabled
					? { pausedReason: null, consecutiveSkips: 0 }
					: {}),
				...(queueFirstRun ? { lastSkippedAt: null } : {}),
				...(nextRunAt ? { refreshDay, timezone, nextRunAt } : {}),
				...(edits
					? {
							optionsKey: edits.optionsKey,
							name: edits.name,
							options: edits.options as any,
						}
					: {}),
			},
		});
	} catch (err) {
		if (isUniqueViolation(err)) {
			return NextResponse.json(
				{ error: 'You already have a Weekly mix with these options.' },
				{ status: 409 },
			);
		}
		console.error('[api/weekly/:id] Failed to update weekly mix:', err);
		return NextResponse.json(
			{ error: 'Could not update the Weekly mix.' },
			{ status: 500 },
		);
	}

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
