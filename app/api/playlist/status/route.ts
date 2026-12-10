import prisma from '@/app/lib/prisma';
import {
	extractRunErrorMessage,
	getInngestRunStatus,
	getCurrentRunForEvent,
	normalizeRun,
	type InngestRun,
} from '@/app/lib/inngest';
import { isUserFacingError } from '@/app/lib/userFacingErrors';
import { formatPlaylistOutput } from '@/app/lib/helpers';
import { getSessionUserId } from '@/app/lib/session';

const userFacingError = (status: string | null, raw: InngestRun) => {
	if (status !== 'Failed') return undefined;
	const message = extractRunErrorMessage(raw);
	return isUserFacingError(message) ? message : undefined;
};

export async function GET(req: Request) {
	const { searchParams } = new URL(req.url);
	const userId = getSessionUserId(req);
	const generatedPlaylistId = searchParams.get('generatedPlaylistId');
	const eventId = searchParams.get('eventId');
	const runId = searchParams.get('runId');

	// Guest: once the client learns the concrete run identity, poll that run directly
	if (runId && !generatedPlaylistId) {
		try {
			const run = await getInngestRunStatus(runId);
			const { status, output, runId: resolvedRunId, raw } = normalizeRun(run);

			return Response.json({
				status,
				output,
				runId: resolvedRunId ?? runId,
				lastPlaylist: output,
				errorMessage: userFacingError(status, raw),
			});
		} catch (error) {
			console.error('[playlist/status] run lookup failed', error);
			return Response.json(
				{ error: 'Failed to fetch run status' },
				{ status: 500 },
			);
		}
	}

	// Guest: bootstrap lookup that resolves the event to its current run. The
	// returned `runId` lets the client switch to run-based polling.
	if (eventId && !generatedPlaylistId) {
		try {
			const run = await getCurrentRunForEvent(eventId);
			const { status, output, runId: resolvedRunId, raw } = normalizeRun(run);

			return Response.json({
				status: status ?? 'Pending',
				output,
				runId: resolvedRunId ?? null,
				lastPlaylist: output,
				errorMessage: userFacingError(status, raw),
			});
		} catch (error) {
			console.error('[playlist/status] guest lookup failed', error);
			return Response.json(
				{ error: 'Failed to fetch guest run status' },
				{ status: 500 },
			);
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

	if (record.inngestRunId) {
		const persistedOutput = formatPlaylistOutput(record);
		try {
			const run = await getInngestRunStatus(record.inngestRunId);
			const { status, output, raw } = normalizeRun(run);

			return Response.json({
				status,
				output: output ?? (status === 'Completed' ? persistedOutput : null),
				runId: record.inngestRunId,
				lastPlaylist: persistedOutput,
				errorMessage: userFacingError(status, raw),
			});
		} catch (error) {
			console.error('[playlist/status] run lookup failed', error);
			const dbStatus = record.status?.toLowerCase();
			if (
				dbStatus === 'completed' &&
				persistedOutput?.link &&
				persistedOutput?.name
			) {
				return Response.json({
					status: 'Completed',
					output: {
						...persistedOutput,
						...(record.playlistId ? { playlistId: record.playlistId } : {}),
						ownedByUser: Boolean((record as any).ownedByUser),
					},
					runId: record.inngestRunId,
					lastPlaylist: persistedOutput,
				});
			}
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
			return Response.json({
				status: 'Running',
				output: null,
				runId: record.inngestRunId,
				lastPlaylist: persistedOutput,
			});
		}
	}

	let lastPlaylist = null;
	if (userId) {
		try {
			lastPlaylist = await prisma.generatedPlaylist.findFirst({
				where: {
					userId,
					status: 'completed',
				},
				orderBy: {
					completedAt: 'desc',
				},
			});
		} catch (error) {
			console.error('Failed to fetch last playlist:', error);
		}
	}

	return Response.json({
		status: 'Pending',
		output: null,
		runId: null,
		lastPlaylist:
			formatPlaylistOutput(record) ?? formatPlaylistOutput(lastPlaylist),
	});
}
