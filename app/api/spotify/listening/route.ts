import { getListeningSuggestions } from '@/app/lib/providers/spotify';
import { spotifyUserDataRoute } from '@/app/lib/providers/spotify/userDataRoute';

export const POST = spotifyUserDataRoute(async (ctx, body) => {
	const excludeIds = Array.isArray(body?.excludeIds)
		? body.excludeIds.filter(
				(id: unknown): id is string => typeof id === 'string',
			)
		: [];
	return {
		tracks: await getListeningSuggestions(ctx, undefined, excludeIds),
	};
});
