import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getAlbums: vi.fn(),
	getArtistAlbums: vi.fn(),
	getStoredReleases: vi.fn(),
}));

vi.mock('./spotifyApi', () => ({
	default: { getAlbums: mocks.getAlbums, getArtistAlbums: mocks.getArtistAlbums },
}));
vi.mock('./db/spotifyArtists', () => ({
	getStoredArtistsByName: vi.fn(async (keys: string[]) => keys.map(() => null)),
	getStoredReleases: mocks.getStoredReleases,
	saveResolvedArtists: vi.fn(),
	saveReleases: vi.fn(),
}));

import { getArtistAlbumsById, getTracks } from './spotify';

const track = (name: string, artistId: string) => ({
	name,
	id: name,
	uri: `spotify:track:${name}`,
	artists: [{ id: artistId, name: artistId }],
});

describe('getTracks', () => {
	it('keeps only the credited artist’s tracks from a release they appear on', async () => {
		mocks.getAlbums.mockResolvedValue({
			body: {
				albums: [
					{
						id: 'compilation',
						name: 'Summer Hits',
						album_type: 'compilation',
						release_date: '2024-06-01',
						artists: [{ id: 'various', name: 'Various Artists' }],
						tracks: { items: [track('feature', 'target'), track('other-1', 'x'), track('other-2', 'y')] },
					},
					{
						id: 'own',
						name: 'Own Album',
						album_type: 'album',
						release_date: '2023-01-01',
						artists: [{ id: 'target', name: 'target' }],
						tracks: { items: [track('own-1', 'target'), track('guest', 'z')] },
					},
				],
			},
		});

		const tracks = await getTracks([{ id: 'compilation', artistIds: ['target'] }, 'own']);

		expect(Array.isArray(tracks) && tracks.map((t) => t.name).sort()).toEqual([
			'feature',
			'guest',
			'own-1',
		]);
	});
});

describe('getArtistAlbumsById', () => {
	const release = { id: 'rel', name: 'Record', release_date: '2020-01-01', total_tracks: 10 };

	it('uses a stored release list without asking Spotify, and asks Spotify when the stored read fails', async () => {
		mocks.getStoredReleases.mockResolvedValueOnce([[release]]);
		const stored = await getArtistAlbumsById({ id: 'a1', name: 'A', followers: 1 }, 50);
		expect(stored.picked.map((p) => p.id)).toEqual(['rel']);
		expect(mocks.getArtistAlbums).not.toHaveBeenCalled();

		mocks.getStoredReleases.mockRejectedValueOnce(new Error('db down'));
		mocks.getArtistAlbums.mockResolvedValueOnce({ body: { items: [release] } });
		const fetched = await getArtistAlbumsById({ id: 'a2', name: 'B', followers: 1 }, 50);
		expect(fetched.picked.map((p) => p.id)).toEqual(['rel']);
		expect(mocks.getArtistAlbums).toHaveBeenCalledTimes(1);
	});
});
