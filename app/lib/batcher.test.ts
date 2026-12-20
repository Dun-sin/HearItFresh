import { describe, expect, it, vi } from 'vitest';
import { createBatcher } from './batcher';

describe('createBatcher', () => {
	it('hands each caller its own result, splitting at maxSize, and fails the whole batch together', async () => {
		const run = vi.fn(async (keys: number[]) => {
			if (keys.includes(13)) throw new Error('boom');
			return keys.map((key) => key * 10);
		});
		const load = createBatcher(run, { maxSize: 3, waitMs: 5 });

		await expect(Promise.all([1, 2, 3, 4].map(load))).resolves.toEqual([10, 20, 30, 40]);
		expect(run.mock.calls.map(([keys]) => keys)).toEqual([[1, 2, 3], [4]]);

		const failed = await Promise.allSettled([load(12), load(13)]);
		expect(failed.map((result) => result.status)).toEqual(['rejected', 'rejected']);
	});
});
