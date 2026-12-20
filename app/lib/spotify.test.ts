import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getAlbums: vi.fn() }));

vi.mock('./spotifyApi', () => ({ default: { getAlbums: mocks.getAlbums } }));

import { getTracks } from './spotify';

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
