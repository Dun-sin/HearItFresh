import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	generateSeedPlaylist: vi.fn(),
	discardUnwritableUserPlaylist: vi.fn(),
	replaceSpotifyPlaylist: vi.fn(),
	addGeneratedSongsForUser: vi.fn(),
	markSpotifyPlaylistReplaced: vi.fn(),
	findUnique: vi.fn(),
	update: vi.fn(),
	updateMany: vi.fn(),
	weeklyFindMany: vi.fn(),
	weeklyUpdateMany: vi.fn(),
	spotify: { createPlaylist: vi.fn(), addTracksToPlaylist: vi.fn() },
	youtube: { createPlaylist: vi.fn(), addTracksToPlaylist: vi.fn() },
}));

vi.mock('./client', () => ({
	inngest: {
		createFunction: (config: unknown, trigger: unknown, handler: unknown) => ({
			config,
			trigger,
			handler,
		}),
	},
}));
vi.mock('../lib/generatePlaylist', () => ({
	generateSeedPlaylist: mocks.generateSeedPlaylist,
	generateArtistPlaylist: vi.fn(),
}));
vi.mock('../lib/providers', () => ({
	getProvider: (name: 'spotify' | 'youtube') => mocks[name],
}));
vi.mock('../lib/providers/spotify', () => ({
	discardUnwritableUserPlaylist: mocks.discardUnwritableUserPlaylist,
	replaceSpotifyPlaylist: mocks.replaceSpotifyPlaylist,
	isAuthRejection: (err: any) => err?.statusCode === 401 || err?.statusCode === 403,
}));
vi.mock('../lib/prisma', () => ({
	default: {
		generatedPlaylist: {
			findUnique: mocks.findUnique,
			update: mocks.update,
			updateMany: mocks.updateMany,
		},
		weeklyMix: {
			findMany: mocks.weeklyFindMany,
			updateMany: mocks.weeklyUpdateMany,
		},
	},
}));
vi.mock('../lib/db', () => ({
	addGeneratedSongsForUser: mocks.addGeneratedSongsForUser,
	markSpotifyPlaylistReplaced: mocks.markSpotifyPlaylistReplaced,
}));
vi.mock('../lib/helpers', () => ({ buildArtistPlaylistName: (name: string) => `Songs from ${name}` }));

import { generatePlaylist, scheduleWeeklyMixes } from './functions';
import { SpotifyAppAccountUnavailableError } from '../lib/spotify-dummy-auth';
import { SPOTIFY_APP_ACCOUNT_UNAVAILABLE_ERROR } from '../lib/userFacingErrors';

const handler = (generatePlaylist as any).handler as (ctx: unknown) => Promise<any>;

// Mirrors Inngest: a failed step reaches the function as an error carrying the original name and message.
const createStep = () => {
	const ran: string[] = [];
	const step = {
		run: async (id: string, fn: () => unknown) => {
			ran.push(id);
			try {
				return await fn();
			} catch (err: any) {
				throw Object.assign(new Error(err?.message ?? String(err)), {
					name: err?.name ?? 'Error',
				});
			}
		},
	};
	return { step, ran };
};

const seeds = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, name: 'n', artist: ['a'] }));
const tracks = [
	{ provider: 'spotify', externalId: 't1' },
	{ provider: 'spotify', externalId: 't2' },
];
const userPlaylist = {
	provider: 'spotify',
	externalId: 'user-pl',
	link: 'https://open.spotify.com/playlist/user-pl',
	name: 'Mix',
	ownedByUser: true,
};
const appPlaylist = {
	provider: 'spotify',
	externalId: 'app-pl',
	link: 'https://open.spotify.com/playlist/app-pl',
	name: 'Mix',
	ownedByUser: false,
};

const run = (data: Record<string, unknown> = {}) => {
	const { step, ran } = createStep();
	const result = handler({
		event: {
			id: 'event-1',
			data: {
				seeds,
				options: {},
				userId: 'u1',
				generatedPlaylistId: 'g1',
				provider: 'spotify',
				...data,
			},
		},
		step,
		runId: 'run-1',
	});
	return { result, ran };
};

beforeEach(() => {
	mocks.generateSeedPlaylist.mockResolvedValue({ tracks });
	mocks.findUnique.mockResolvedValue({ event: { id: 'event-1' } });
	mocks.spotify.createPlaylist.mockResolvedValue(userPlaylist);
	mocks.spotify.addTracksToPlaylist.mockResolvedValue(undefined);
});

describe('generatePlaylist Inngest function', () => {
	it("adds the tracks to the user's own playlist when everything works", async () => {
		const { result, ran } = run();

		expect(await result).toEqual({
			playlistId: 'user-pl',
			link: userPlaylist.link,
			name: 'Mix',
			ownedByUser: true,
		});
		expect(ran).not.toContain('create-fallback-playlist');
		expect(mocks.updateMany).toHaveBeenCalledWith({
			where: { inngestRunId: 'run-1' },
			data: expect.objectContaining({
				playlistId: 'user-pl',
				ownedByUser: true,
				status: 'completed',
			}),
		});
	});

	it('replaces an existing Spotify playlist in-place and marks older runs as replaced', async () => {
		mocks.replaceSpotifyPlaylist.mockResolvedValueOnce({
			status: 'replaced',
			playlist: userPlaylist,
		});

		const { result, ran } = run({ replacePlaylistId: 'user-pl' });

		expect(await result).toEqual({
			playlistId: 'user-pl',
			link: userPlaylist.link,
			name: 'Mix',
			ownedByUser: true,
			replacedExisting: true,
		});
		expect(ran).toContain('replace-playlist');
		expect(ran).not.toContain('create-playlist');
		expect(mocks.markSpotifyPlaylistReplaced).toHaveBeenCalledWith('u1', 'user-pl', 'g1');
	});

	it("creates on the app account and tells the user when replace finds their token rejected", async () => {
		mocks.replaceSpotifyPlaylist.mockResolvedValueOnce({ status: 'userAccountFailed' });
		mocks.spotify.createPlaylist.mockResolvedValueOnce(appPlaylist);

		const { result } = run({ replacePlaylistId: 'user-pl' });

		expect(await result).toMatchObject({
			playlistId: 'app-pl',
			ownedByUser: false,
			userAccountFailed: true,
		});
		expect(mocks.spotify.createPlaylist).toHaveBeenCalledWith(
			expect.any(String),
			expect.any(String),
			{},
		);
		expect(mocks.spotify.addTracksToPlaylist).toHaveBeenCalledWith(tracks, 'app-pl', {});
		expect(mocks.markSpotifyPlaylistReplaced).not.toHaveBeenCalled();
	});

	it("moves to the app account when the user's token dies before tracks are added", async () => {
		mocks.spotify.addTracksToPlaylist
			.mockRejectedValueOnce({ statusCode: 401 })
			.mockResolvedValueOnce(undefined);
		mocks.spotify.createPlaylist
			.mockResolvedValueOnce(userPlaylist)
			.mockResolvedValueOnce(appPlaylist);

		const { result, ran } = run();

		expect(await result).toEqual({
			playlistId: 'app-pl',
			link: appPlaylist.link,
			name: 'Mix',
			ownedByUser: false,
			userAccountFailed: true,
		});
		expect(ran).toEqual(
			expect.arrayContaining([
				'discard-unwritable-user-playlist',
				'create-fallback-playlist',
				'add-tracks-to-fallback-playlist',
			]),
		);
		expect(mocks.discardUnwritableUserPlaylist).toHaveBeenCalledWith('user-pl', {
			userId: 'u1',
			guestCredentials: undefined,
		});
		expect(mocks.spotify.createPlaylist).toHaveBeenLastCalledWith(
			expect.any(String),
			expect.any(String),
			{},
		);
		expect(mocks.spotify.addTracksToPlaylist).toHaveBeenLastCalledWith(tracks, 'app-pl', {});
		expect(mocks.updateMany.mock.calls[0][0].data).toMatchObject({
			playlistId: 'app-pl',
			playlistLink: appPlaylist.link,
		});
	});

	it('fails with the user-facing message when the app account is also unavailable', async () => {
		mocks.spotify.addTracksToPlaylist.mockRejectedValueOnce({ statusCode: 403 });
		mocks.spotify.createPlaylist
			.mockResolvedValueOnce(userPlaylist)
			.mockResolvedValueOnce({ isError: true, err: new SpotifyAppAccountUnavailableError(null) });

		const { result } = run();

		await expect(result).rejects.toMatchObject({
			name: 'NonRetriableError',
			message: SPOTIFY_APP_ACCOUNT_UNAVAILABLE_ERROR,
		});
	});

	it.each([
		['a rate limit on the user playlist', userPlaylist, { statusCode: 429 }, 'spotify'],
		['a 403 on an app-owned playlist', appPlaylist, { statusCode: 403 }, 'spotify'],
		['a 403 on YouTube', { ...userPlaylist, provider: 'youtube' }, { statusCode: 403 }, 'youtube'],
	] as const)('does not fall back for %s', async (_label, created, error, provider) => {
		const providerMock = mocks[provider];
		providerMock.createPlaylist.mockResolvedValue(created);
		providerMock.addTracksToPlaylist.mockRejectedValue(error);

		const { result, ran } = run({ provider });

		await expect(result).rejects.toBeTruthy();
		expect(ran).not.toContain('create-fallback-playlist');
		expect(mocks.discardUnwritableUserPlaylist).not.toHaveBeenCalled();
	});
});

describe('scheduleWeeklyMixes', () => {
	const schedule = (scheduleWeeklyMixes as any).handler as (ctx: unknown) => Promise<any>;
	const hourAgo = new Date(Date.now() - 60 * 60 * 1000);

	it('only dispatches due mixes it claimed, and moves every claimed mix into the future', async () => {
		mocks.weeklyFindMany.mockResolvedValue([
			{ id: 'won', userId: 'u1', refreshDay: 1, timezone: 'UTC', lastRunAt: null, nextRunAt: hourAgo },
			{ id: 'lost', userId: 'u2', refreshDay: 1, timezone: 'UTC', lastRunAt: null, nextRunAt: hourAgo },
			{ id: 'legacy', userId: 'u3', refreshDay: 1, timezone: 'UTC', lastRunAt: null, nextRunAt: null },
			{ id: 'broken', userId: 'u4', refreshDay: 1, timezone: 'UTC', lastRunAt: null, nextRunAt: hourAgo },
		]);
		mocks.weeklyUpdateMany.mockImplementation(async ({ where }: any) => {
			if (where.id === 'broken') throw new Error('db down');
			return { count: where.id === 'lost' ? 0 : 1 };
		});
		const sendEvent = vi.fn();
		const { step } = createStep();

		await schedule({ step: { ...step, sendEvent } });

		expect(sendEvent).toHaveBeenCalledTimes(1);
		expect(sendEvent.mock.calls[0][1].map((e: any) => e.data.weeklyMixId)).toEqual(['won']);
		for (const [{ where, data }] of mocks.weeklyUpdateMany.mock.calls) {
			expect(where.nextRunAt).toBe(
				where.id === 'legacy' ? null : hourAgo,
			);
			expect(data.nextRunAt.getTime()).toBeGreaterThan(Date.now());
		}
	});
});
