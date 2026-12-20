import { inngest } from '@/app/inngest/client';
import { formatApiError } from '../utils';

export const REEMBED_EVENT = 'songs/reembed';

const queued = new Set<string>();

/** Queues a song whose stored lyric embedding is from an older version; generations leave it out until it's re-embedded. */
export function queueReembed(songId: string) {
	queued.add(songId);
}

export async function flushReembedQueue() {
	if (queued.size === 0) return;
	const songIds = [...queued];
	queued.clear();
	try {
		await inngest.send({ name: REEMBED_EVENT, data: { songIds } });
	} catch (err) {
		console.warn(
			`Couldn't queue ${songIds.length} songs for re-embedding: ${formatApiError(err)}`,
		);
	}
}
