import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prisma = vi.hoisted(() => ({
	user: { findUnique: vi.fn(), update: vi.fn() },
	generatedPlaylist: { findMany: vi.fn(), findFirst: vi.fn() },
}));

const NOW = new Date();

vi.mock('../prisma', () => ({ default: prisma }));
vi.mock('../providers', () => ({
	getProvider: () => ({ getPlaylistDetails: vi.fn().mockResolvedValue(null) }),
	isProviderName: (value: unknown) => value === 'spotify' || value === 'youtube',
}));

import {
	addGeneratedSongsForUser,
	addUserHistory,
	findLastOwnedSpotifyPlaylistId,
	removeUserHistory,
} from '.';

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	prisma.generatedPlaylist.findMany.mockResolvedValue([]);
});

afterEach(() => {
	vi.useRealTimers();
});

describe('history storage', () => {
	it('adds a new entry and refreshes an existing one instead of duplicating it', async () => {
		prisma.user.findUnique.mockResolvedValue({
			history: [{ text: 'pl1', lastUsed: 'old', sourcePlaylist: { id: 'pl1', name: 'Old' } }],
		});
		await addUserHistory('u1', 'pl1', { id: 'pl1', name: 'New', provider: 'youtube' });
		await addUserHistory('u1', 'pl2', { id: 'pl2', name: 'Other' });

		expect(prisma.user.update.mock.calls[0][0].data.history).toEqual([
			{
				text: 'pl1',
				lastUsed: NOW.toISOString(),
				sourcePlaylist: { id: 'pl1', name: 'New', provider: 'youtube' },
			},
		]);
		expect(prisma.user.update.mock.calls[1][0].data.history).toHaveLength(2);
	});

	it('never writes derived display fields back, and cleans old ones', async () => {
		prisma.user.findUnique.mockResolvedValue({
			history: [{ text: 'pl1', lastUsed: 'x', kind: 'artist', generatedPlaylists: [{ id: 'g' }] }],
		});
		prisma.generatedPlaylist.findMany.mockResolvedValue([
			{ id: 'g1', sourcePlaylistId: 'pl1', status: 'completed', createdAt: new Date() },
		]);

		await addUserHistory('u1', 'pl2', { id: 'pl2', name: 'Other' });
		expect(prisma.user.update.mock.calls[0][0].data.history).toEqual([
			{ text: 'pl1', lastUsed: 'x' },
			{ text: 'pl2', lastUsed: NOW.toISOString(), sourcePlaylist: { id: 'pl2', name: 'Other' } },
		]);
	});

	it('removes only the matching entry', async () => {
		prisma.user.findUnique.mockResolvedValue({
			history: [{ text: 'a', lastUsed: 'x' }, { text: 'pl1', lastUsed: 'y' }],
		});
		expect(await removeUserHistory('u1', 'pl1')).toBe('success');
		expect(prisma.user.update.mock.calls[0][0].data.history).toEqual([{ text: 'a', lastUsed: 'x' }]);
	});
});

describe('addGeneratedSongsForUser', () => {
	it('remembers generated songs per provider without duplicates', async () => {
		prisma.user.findUnique.mockResolvedValue({ generatedSongIds: ['spotify:a'] });
		await addGeneratedSongsForUser('u1', ['a', 'b'], 'spotify');
		expect(prisma.user.update).toHaveBeenCalledWith({
			where: { userId: 'u1' },
			data: { generatedSongIds: ['spotify:a', 'spotify:b'] },
		});
	});
});

describe('findLastOwnedSpotifyPlaylistId', () => {
	it('never offers a Weekly playlist as the one-off replace target', async () => {
		prisma.generatedPlaylist.findFirst.mockResolvedValue({ playlistId: 'pl1' });
		expect(await findLastOwnedSpotifyPlaylistId('u1')).toBe('pl1');
		expect(prisma.generatedPlaylist.findFirst.mock.calls[0][0].where.OR).toEqual([
			{ sourcePlaylistId: null },
			{ NOT: { sourcePlaylistId: { startsWith: 'spotify:weekly' } } },
		]);
	});
});
