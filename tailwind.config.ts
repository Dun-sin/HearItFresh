import type { Config } from 'tailwindcss';
import { addDynamicIconSelectors } from '@iconify/tailwind';

const config: Config = {
	darkMode: 'selector',
	future: {
		hoverOnlyWhenSupported: true,
	},
	content: [
		'./pages/**/*.{js,ts,jsx,tsx,mdx}',
		'./components/**/*.{js,ts,jsx,tsx,mdx}',
		'./app/**/*.{js,ts,jsx,tsx,mdx}',
	],
	theme: {
		extend: {
			colors: {
				brand: {
					DEFAULT: 'rgb(var(--color-brand) / <alpha-value>)',
					hover: 'rgb(var(--color-brand-hover) / <alpha-value>)',
					soft: 'rgb(var(--color-brand) / 0.14)',
				},
				canvas: 'rgb(var(--color-canvas) / <alpha-value>)',
				surface: {
					DEFAULT: 'rgb(var(--color-surface) / <alpha-value>)',
					subtle: 'rgb(var(--color-surface-subtle) / <alpha-value>)',
					elevated: 'rgb(var(--color-surface-elevated) / <alpha-value>)',
				},
				ink: {
					DEFAULT: 'rgb(var(--color-ink) / <alpha-value>)',
					muted: 'rgb(var(--color-ink-muted) / <alpha-value>)',
					faint: 'rgb(var(--color-ink-faint) / <alpha-value>)',
				},
				line: 'rgb(var(--color-line) / <alpha-value>)',
				// Legacy aliases
				darkest: '#090E0C',
				dark: '#18231F',
				medium: '#1A664F',
				gray: '#6E7F79',
				lightest: '#F4F7F6',
				blocked: 'rgb(var(--color-blocked) / <alpha-value>)',
				caution: 'rgb(var(--color-caution) / <alpha-value>)',
			},
			boxShadow: {
				card: '0 1px 2px rgba(9, 14, 12, 0.04), 0 8px 24px -10px rgba(9, 14, 12, 0.07)',
				'card-dark':
					'0 1px 0 rgba(255, 255, 255, 0.04) inset, 0 12px 28px -12px rgba(0, 0, 0, 0.55)',
				popover:
					'0 4px 12px rgba(9, 14, 12, 0.1), 0 18px 36px -12px rgba(9, 14, 12, 0.22)',
			},
			transitionTimingFunction: {
				'ease-out-expo': 'var(--ease-out)',
				'ease-in-out-expo': 'var(--ease-in-out)',
				drawer: 'var(--ease-drawer)',
			},
			/* Strict 3-size type scale: 24px (lg), 14px (md), 12px (sm) */
			fontSize: {
				't-lg': ['1.5rem', { lineHeight: '1.25', letterSpacing: '-0.02em' }],
				't-md': ['0.875rem', { lineHeight: '1.45', letterSpacing: '0' }],
				't-sm': ['0.75rem', { lineHeight: '1.4', letterSpacing: '0' }],
			},
		},
	},
	plugins: [
		require('@tailwindcss/typography'),
		require('@tailwindcss/forms'),
		addDynamicIconSelectors(),
	],
};
export default config;
