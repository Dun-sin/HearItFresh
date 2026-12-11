import { isThemeSlug, type ThemeFilters } from './themes/slugs';
import type { PaceMix } from './pace/mix';
import type { SoundMix } from './audio/similarity';

export type PlaylistDeliveryMode = 'ask' | 'replace' | 'new';

export type UserSettings = {
	themeFilters?: ThemeFilters;
	paceMix?: PaceMix | null;
	soundMix?: SoundMix | null;
	ignoreGenre?: boolean;
	playlistDelivery?: PlaylistDeliveryMode;
};

const isPlaylistDeliveryMode = (v: unknown): v is PlaylistDeliveryMode =>
	v === 'ask' || v === 'replace' || v === 'new';

export function sanitizeUserSettings(raw: unknown): UserSettings {
	if (!raw || typeof raw !== 'object') return {};
	const parsed = raw as Record<string, unknown>;

	const cleanThemes: ThemeFilters = {};
	if (parsed.themeFilters && typeof parsed.themeFilters === 'object') {
		for (const [slug, state] of Object.entries(
			parsed.themeFilters as Record<string, unknown>,
		)) {
			if (isThemeSlug(slug) && state === 'restrict') {
				cleanThemes[slug] = 'restrict';
			}
		}
	}

	const rawPace = parsed.paceMix as { fast?: unknown } | null | undefined;
	const paceMix =
		rawPace &&
		typeof rawPace.fast === 'number' &&
		Number.isFinite(rawPace.fast) &&
		rawPace.fast >= 0 &&
		rawPace.fast <= 100
			? { fast: Math.round(rawPace.fast) }
			: null;

	const rawSound = parsed.soundMix as { similar?: unknown } | null | undefined;
	const soundMix =
		rawSound &&
		typeof rawSound.similar === 'number' &&
		Number.isFinite(rawSound.similar) &&
		rawSound.similar >= 0 &&
		rawSound.similar <= 100
			? { similar: Math.round(rawSound.similar) }
			: null;

	const ignoreGenre = Boolean(parsed.ignoreGenre);
	const playlistDelivery = isPlaylistDeliveryMode(parsed.playlistDelivery)
		? parsed.playlistDelivery
		: 'ask';

	return {
		themeFilters: cleanThemes,
		paceMix,
		soundMix,
		ignoreGenre,
		playlistDelivery,
	};
}
