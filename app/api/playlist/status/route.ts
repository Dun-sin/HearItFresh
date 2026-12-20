import prisma from '@/app/lib/prisma';
import {
	extractRunErrorMessage,
	getInngestRunStatus,
	getCurrentRunForEvent,
	normalizeRun,
	pollableStatus,
	type InngestRun,
} from '@/app/lib/inngest';
import { isUserFacingError } from '@/app/lib/userFacingErrors';
import { formatPlaylistOutput } from '@/app/lib/helpers';
import { getSessionUserId } from '@/app/lib/session';
import { formatApiError } from '@/app/lib/utils';

const userFacingError = (status: string | null, raw: InngestRun) => {
	if (status !== 'Failed') return undefined;
	const message = extractRunErrorMessage(raw);
	return isUserFacingError(message) ? message : undefined;
};

const guestRunResponse = (run: InngestRun | null, fallbackRunId: string | null) => {
	if (!run) {
		return {
			status: 'Pending',
			output: null,
			runId: fallbackRunId,
			lastPlaylist: null,
		};
	}

	const { status, output, runId, raw } = normalizeRun(run);
	const pollable = pollableStatus(status, output);

	return {
		status: pollable,
		output: pollable === 'Completed' ? output : null,
		runId: runId ?? fallbackRunId,
		lastPlaylist: pollable === 'Completed' ? output : null,
		errorMessage: userFacingError(pollable, raw),
	};
};

export async function GET(req: Request) {
	const { searchParams } = new URL(req.url);
	const userId = getSessionUserId(req);
	const generatedPlaylistId = searchParams.get('generatedPlaylistId');
	const eventId = searchParams.get('eventId');
	const runId = searchParams.get('runId');

	// eventId first: the v2 run endpoint 404s on runs that are still in flight
	if (eventId && !generatedPlaylistId) {
		try {
			const run = await getCurrentRunForEvent(eventId);
			return Response.json(guestRunResponse(run, runId));
		} catch (error) {
			console.error('[playlist/status] guest lookup failed', error);
			return Response.json({
				status: 'Running',
				output: null,
				runId,
				lastPlaylist: null,
			});
		}
	}

	if (runId && !generatedPlaylistId) {
		try {
			const run = await getInngestRunStatus(runId);
			return Response.json(guestRunResponse(run ?? {}, runId));
		} catch (error) {
			console.warn(`[playlist/status] run lookup failed: ${formatApiError(error)}`);
			return Response.json({
				status: 'Running',
				output: null,
				runId,
				lastPlaylist: null,
			});
		}
	}

	if (!generatedPlaylistId) {
		return Response.json({ error: 'No generatedPlaylistId' }, { status: 400 });
	}

	const record = await prisma.generatedPlaylist.findUnique({
		where: { id: generatedPlaylistId },
	});

	if (!record || !userId || record.userId !== userId) {
		return Response.json(
			{ error: 'Playlist record not found' },
			{ status: 404 },
		);
	}

	const persistedOutput = formatPlaylistOutput(record);
	const dbStatus = record.status?.toLowerCase();

	if (dbStatus === 'failed') {
		return Response.json({
			status: 'Failed',
			output: null,
			runId: record.inngestRunId,
			lastPlaylist: persistedOutput,
			errorMessage: isUserFacingError(record.errorMessage)
				? record.errorMessage
				: undefined,
		});
	}

	if (dbStatus === 'cancelled') {
		return Response.json({
			status: 'Cancelled',
			output: null,
			runId: record.inngestRunId,
			lastPlaylist: persistedOutput,
		});
	}

	const run = record.inngestRunId
		? await getInngestRunStatus(record.inngestRunId).catch((error) => {
				console.warn(`[playlist/status] run lookup failed: ${formatApiError(error)}`);
				return null;
			})
		: null;
	const { status, output, raw } = normalizeRun(run);

	if (dbStatus === 'completed' && persistedOutput?.link && persistedOutput?.name) {
		return Response.json({
			status: 'Completed',
			output: {
				...persistedOutput,
				...(record.playlistId ? { playlistId: record.playlistId } : {}),
				ownedByUser: Boolean((record as any).ownedByUser),
				...(status === 'Completed' && output ? output : {}),
			},
			runId: record.inngestRunId,
			lastPlaylist: persistedOutput,
		});
	}

	if (!record.inngestRunId) {
		return Response.json({
			status: 'Pending',
			output: null,
			runId: null,
			lastPlaylist: persistedOutput,
		});
	}

	const pollable = pollableStatus(status, output);

	return Response.json({
		status: pollable,
		output: pollable === 'Completed' ? output : null,
		runId: record.inngestRunId,
		lastPlaylist: persistedOutput,
		errorMessage: userFacingError(pollable, raw),
	});
}
