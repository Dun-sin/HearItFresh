import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	resolve: {
		alias: { '@': path.resolve(import.meta.dirname, '.') },
	},
	test: {
		environment: 'node',
		include: ['app/**/*.test.ts'],
		setupFiles: ['./test/setup.ts'],
		mockReset: true,
		restoreMocks: true,
		unstubEnvs: true,
	},
});
