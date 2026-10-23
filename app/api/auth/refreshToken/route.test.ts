import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));

vi.mock('axios', () => ({ default: { post: mocks.post, get: mocks.get } }));

import { POST } from './route';
import { encrypt } from '@/app/lib/utils';

const post = (body: unknown) =>
	POST(new Request('http://localhost/api/auth/refreshToken', {
		method: 'POST',
		body: JSON.stringify(body),
	}));

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	mocks.get.mockResolvedValue({ data: { name: 'Ada', id: 'google-1', picture: 'pic' } });
});

describe('POST /api/auth/refreshToken', () => {
	it('rejects a missing or corrupt refresh token instead of crashing', async () => {
		expect((await post({})).status).toBe(400);
		expect((await post({ refresh_token: 'not-encrypted' })).status).toBe(400);
		expect(mocks.post).not.toHaveBeenCalled();
	});

	it('refreshes the session with the decrypted token and returns the user', async () => {
		mocks.post.mockResolvedValue({ data: { access_token: 'new', expires_in: 3599 } });
		const stored = encrypt('g-refresh');

		const body = await (await post({ refresh_token: stored })).json();
		expect(new URLSearchParams(mocks.post.mock.calls[0][1]).get('refresh_token')).toBe('g-refresh');
		expect(body).toEqual({
			expires_in: 3599,
			refresh_token: stored,
			access_token: 'new',
			user: { display_name: 'Ada', user_id: 'google-1', profile_image_url: 'pic' },
		});
	});
});
