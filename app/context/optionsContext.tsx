'use client';

import React, {
	ReactNode,
	createContext,
	useContext,
	useEffect,
	useRef,
	useState,
} from 'react';
import axios from 'axios';
import type {
	ThemeFilterState,
	ThemeFilters,
	ThemeSlug,
} from '@/app/lib/themes/slugs';
import type { PaceMix } from '@/app/lib/pace/mix';
import type { SoundMix } from '@/app/lib/audio/similarity';
import type { YearRange } from '@/app/lib/releaseYear/range';
import {
	sanitizeUserSettings,
	type PlaylistDeliveryMode,
	type UserSettings,
} from '@/app/lib/userSettings';
import { useAuth } from './authContext';

export type { PlaylistDeliveryMode };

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
	applyWorkspaceOptions: (options: WorkspaceOptions) => void;
}

export type WorkspaceOptions = {
	isNotPopular: boolean;
	isDifferentSound: boolean;
	yearRange: YearRange;
};

const ADVANCED_STORAGE_KEY = 'hearitfresh-advanced-options-v1';

function parseStoredAdvancedOptions(raw: string | null): UserSettings {
	if (!raw) return {};
	try {
		return sanitizeUserSettings(JSON.parse(raw));
	} catch {
		return {};
	}
}

const SERVER_SAVE_DEBOUNCE_MS = 800;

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
	const { user, finishBootTask } = useAuth();
	const userId = user?.user_id;
	// userId whose server settings have been loaded; saves are only sent after this matches
	const [serverSyncedFor, setServerSyncedFor] = useState<string | null>(null);
	const skipNextServerSave = useRef(false);
	const previousUserId = useRef(userId);

	const resetSettings = () => {
		setThemeFilters({});
		setPaceMix(null);
		setSoundMixState(null);
		setIgnoreGenre(false);
		setPlaylistDelivery('ask');
	};

	const applySettings = (s: UserSettings) => {
		if (s.themeFilters) setThemeFilters(s.themeFilters);
		if (s.paceMix !== undefined) setPaceMix(s.paceMix);
		if (s.soundMix !== undefined) setSoundMixState(s.soundMix);
		if (s.ignoreGenre !== undefined) setIgnoreGenre(s.ignoreGenre);
		if (s.playlistDelivery !== undefined)
			setPlaylistDelivery(s.playlistDelivery);
	};

	const currentSettings = (): UserSettings => ({
		themeFilters,
		paceMix,
		soundMix,
		ignoreGenre,
		playlistDelivery,
	});

	// Local cache (guests + instant first paint)
	useEffect(() => {
		try {
			applySettings(
				parseStoredAdvancedOptions(localStorage.getItem(ADVANCED_STORAGE_KEY)),
			);
		} catch {
			// Ignore storage errors in restricted contexts
		} finally {
			setIsHydrated(true);
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useEffect(() => {
		if (!isHydrated) return;
		const signedOut = Boolean(previousUserId.current) && !userId;
		previousUserId.current = userId;
		if (!userId) {
			setServerSyncedFor(null);
			// otherwise the next account to sign in on this tab would inherit (and upload) them
			if (signedOut) resetSettings();
			return;
		}
		let cancelled = false;
		axios
			.get('/api/users/settings')
			.then(async ({ data }) => {
				if (cancelled) return;
				if (data?.settings) {
					skipNextServerSave.current = true;
					applySettings(sanitizeUserSettings(data.settings));
				} else {
					// First sign-in since settings moved server-side: upload the local copy
					await axios
						.put('/api/users/settings', currentSettings())
						.catch(() => {});
				}
				if (!cancelled) setServerSyncedFor(userId);
			})
			.catch((err) => {
				console.warn('[options] Failed to load server settings:', err);
			})
			.finally(() => finishBootTask('settings'));
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [isHydrated, userId]);

	useEffect(() => {
		if (!isHydrated) return;
		try {
			localStorage.setItem(
				ADVANCED_STORAGE_KEY,
				JSON.stringify(currentSettings()),
			);
		} catch {
			// Ignore storage errors
		}

		if (!userId || serverSyncedFor !== userId) return;
		if (skipNextServerSave.current) {
			skipNextServerSave.current = false;
			return;
		}
		const timer = setTimeout(() => {
			axios.put('/api/users/settings', currentSettings()).catch((err) => {
				console.warn('[options] Failed to save settings:', err);
			});
		}, SERVER_SAVE_DEBOUNCE_MS);
		return () => clearTimeout(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [
		isHydrated,
		userId,
		serverSyncedFor,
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

	// unlike setIsDifferentSound, never clears the user's saved soundMix
	const applyWorkspaceOptions = (options: WorkspaceOptions) => {
		setIsNotPopularArtists(options.isNotPopular);
		setIsDifferentSoundState(options.isDifferentSound);
		setYearRange(options.yearRange);
	};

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
				applyWorkspaceOptions,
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
