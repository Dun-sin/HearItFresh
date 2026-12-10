'use client';

import React, {
	ReactNode,
	createContext,
	useContext,
	useEffect,
	useState,
} from 'react';
import {
	isThemeSlug,
	type ThemeFilterState,
	type ThemeFilters,
	type ThemeSlug,
} from '@/app/lib/themes/slugs';
import type { PaceMix } from '@/app/lib/pace/mix';
import type { SoundMix } from '@/app/lib/audio/similarity';
import type { YearRange } from '@/app/lib/releaseYear/range';

export type PlaylistDeliveryMode = 'ask' | 'replace' | 'new';

export interface SelectedArtist {
	id: string;
	name: string;
	image?: string;
	followers?: number;
	genres?: string[];
}

interface OptionsContextProps {
	isDifferentTypesOfArtists: boolean;
	setIsDifferentTypesOfArtists: (value: boolean) => void;
	isNotPopularArtists: boolean;
	setIsNotPopularArtists: (value: boolean) => void;
	isDifferentSound: boolean;
	setIsDifferentSound: (value: boolean) => void;
	selectedArtist: SelectedArtist | null;
	setSelectedArtist: (artist: SelectedArtist | null) => void;
	themeFilters: ThemeFilters;
	setThemeFilter: (theme: ThemeSlug, state: ThemeFilterState) => void;
	setThemeFiltersFor: (
		themes: readonly ThemeSlug[],
		state: ThemeFilterState,
	) => void;
	resetThemeFilters: () => void;
	paceMix: PaceMix | null;
	setPaceMix: (mix: PaceMix | null) => void;
	soundMix: SoundMix | null;
	setSoundMix: (mix: SoundMix | null) => void;
	ignoreGenre: boolean;
	setIgnoreGenre: (value: boolean) => void;
	yearRange: YearRange;
	setYearRange: (range: YearRange) => void;
	playlistDelivery: PlaylistDeliveryMode;
	setPlaylistDelivery: (mode: PlaylistDeliveryMode) => void;
}

const ADVANCED_STORAGE_KEY = 'hearitfresh-advanced-options-v1';

interface StoredAdvancedOptions {
	themeFilters?: ThemeFilters;
	paceMix?: PaceMix | null;
	soundMix?: SoundMix | null;
	ignoreGenre?: boolean;
	playlistDelivery?: PlaylistDeliveryMode;
}

const isPlaylistDeliveryMode = (v: unknown): v is PlaylistDeliveryMode =>
	v === 'ask' || v === 'replace' || v === 'new';

function parseStoredAdvancedOptions(raw: string | null): StoredAdvancedOptions {
	if (!raw) return {};
	try {
		const parsed = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object') return {};

		const cleanThemes: ThemeFilters = {};
		if (parsed.themeFilters && typeof parsed.themeFilters === 'object') {
			for (const [slug, state] of Object.entries(parsed.themeFilters)) {
				if (isThemeSlug(slug) && state === 'restrict') {
					cleanThemes[slug] = 'restrict';
				}
			}
		}

		const paceMix =
			parsed.paceMix &&
			typeof parsed.paceMix.fast === 'number' &&
			parsed.paceMix.fast >= 0 &&
			parsed.paceMix.fast <= 100
				? { fast: parsed.paceMix.fast }
				: null;

		const soundMix =
			parsed.soundMix &&
			typeof parsed.soundMix.similar === 'number' &&
			parsed.soundMix.similar >= 0 &&
			parsed.soundMix.similar <= 100
				? { similar: parsed.soundMix.similar }
				: null;

		const ignoreGenre = Boolean(parsed.ignoreGenre);
		const playlistDelivery = isPlaylistDeliveryMode(parsed.playlistDelivery)
			? parsed.playlistDelivery
			: undefined;

		return {
			themeFilters: cleanThemes,
			paceMix,
			soundMix,
			ignoreGenre,
			playlistDelivery,
		};
	} catch {
		return {};
	}
}

const OptionsContext = createContext<OptionsContextProps | undefined>(
	undefined,
);

const OptionsProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
	const [isDifferentTypesOfArtists, setIsDifferentTypesOfArtists] =
		useState<boolean>(false);
	const [isNotPopularArtists, setIsNotPopularArtists] =
		useState<boolean>(false);
	const [selectedArtist, setSelectedArtist] = useState<SelectedArtist | null>(
		null,
	);
	const [themeFilters, setThemeFilters] = useState<ThemeFilters>({});
	const [paceMix, setPaceMix] = useState<PaceMix | null>(null);
	const [isDifferentSound, setIsDifferentSoundState] =
		useState<boolean>(false);
	const [soundMix, setSoundMixState] = useState<SoundMix | null>(null);
	const [ignoreGenre, setIgnoreGenre] = useState<boolean>(false);
	const [yearRange, setYearRange] = useState<YearRange>({});
	const [playlistDelivery, setPlaylistDelivery] =
		useState<PlaylistDeliveryMode>('ask');

	const [isHydrated, setIsHydrated] = useState(false);

	useEffect(() => {
		try {
			const stored = parseStoredAdvancedOptions(
				localStorage.getItem(ADVANCED_STORAGE_KEY),
			);
			if (stored.themeFilters) setThemeFilters(stored.themeFilters);
			if (stored.paceMix !== undefined) setPaceMix(stored.paceMix);
			if (stored.soundMix !== undefined) setSoundMixState(stored.soundMix);
			if (stored.ignoreGenre !== undefined) setIgnoreGenre(stored.ignoreGenre);
			if (stored.playlistDelivery !== undefined)
				setPlaylistDelivery(stored.playlistDelivery);
		} catch {
			// Ignore storage errors in restricted contexts
		} finally {
			setIsHydrated(true);
		}
	}, []);

	useEffect(() => {
		if (!isHydrated) return;
		try {
			const payload: StoredAdvancedOptions = {
				themeFilters,
				paceMix,
				soundMix,
				ignoreGenre,
				playlistDelivery,
			};
			localStorage.setItem(ADVANCED_STORAGE_KEY, JSON.stringify(payload));
		} catch {
			// Ignore storage errors
		}
	}, [
		isHydrated,
		themeFilters,
		paceMix,
		soundMix,
		ignoreGenre,
		playlistDelivery,
	]);

	const setIsDifferentSound = (value: boolean) => {
		setIsDifferentSoundState(value);
		if (value) setSoundMixState(null);
	};

	const setSoundMix = (mix: SoundMix | null) => {
		setSoundMixState(mix);
		if (mix) setIsDifferentSoundState(false);
	};

	const setThemeFiltersFor = (
		themes: readonly ThemeSlug[],
		state: ThemeFilterState,
	) =>
		setThemeFilters((current) => {
			const next = { ...current };
			for (const theme of themes) {
				if (state === 'neutral') {
					delete next[theme];
				} else {
					next[theme] = state;
				}
			}
			return next;
		});

	const setThemeFilter = (theme: ThemeSlug, state: ThemeFilterState) =>
		setThemeFiltersFor([theme], state);

	const resetThemeFilters = () => setThemeFilters({});

	return (
		<OptionsContext.Provider
			value={{
				isDifferentTypesOfArtists,
				setIsDifferentTypesOfArtists,
				isNotPopularArtists,
				setIsNotPopularArtists,
				isDifferentSound,
				setIsDifferentSound,
				selectedArtist,
				setSelectedArtist,
				themeFilters,
				setThemeFilter,
				setThemeFiltersFor,
				resetThemeFilters,
				paceMix,
				setPaceMix,
				soundMix,
				setSoundMix,
				ignoreGenre,
				setIgnoreGenre,
				yearRange,
				setYearRange,
				playlistDelivery,
				setPlaylistDelivery,
			}}>
			{children}
		</OptionsContext.Provider>
	);
};

const useOptions = (): OptionsContextProps => {
	const context = useContext(OptionsContext);
	if (!context) {
		throw new Error('useOptions must be used within an OptionsProvider');
	}
	return context;
};

export { OptionsProvider, useOptions };
