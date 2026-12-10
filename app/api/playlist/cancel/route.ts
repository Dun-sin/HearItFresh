import { inngest } from '@/app/inngest/client';
import prisma from '@/app/lib/prisma';
import { getSessionUserId } from '@/app/lib/session';

export async function POST(req: Request) {
	const { cancellationId, generatedPlaylistId } = await req.json();

	if (!cancellationId) {
		return Response.json(
			{ error: 'No cancellationId provided' },
			{ status: 400 },
		);
	}

	try {
		await inngest.send({
			name: 'playlist/cancel',
			data: { cancellationId },
		});
	} catch (error) {
		console.error('[cancel] Inngest cancel failed:', error);
		return Response.json({ error: 'Failed to cancel run' }, { status: 500 });
	}

	const userId = getSessionUserId(req);
	if (generatedPlaylistId && userId) {
		try {
			await prisma.generatedPlaylist.updateMany({
				where: { id: generatedPlaylistId, userId },
				data: { status: 'cancelled', errorMessage: 'Generation was cancelled' },
			});
		} catch (error) {
			console.error('[cancel] Failed to mark record cancelled:', error);
		}
	}

	return Response.json({ success: true });
}
