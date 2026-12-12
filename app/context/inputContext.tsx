'use client';

import React, {
	ReactNode,
	RefObject,
	createContext,
	useCallback,
	useContext,
	useMemo,
	useRef,
	useState,
} from 'react';
import type { WeeklySettingsMode } from '@/app/lib/weekly';
import type { WorkspaceOptions } from './optionsContext';

export type SeedSource = 'listening' | 'weekly' | 'library' | 'link';

export type SeedRequest =
	| { kind: 'listening' }
	| { kind: 'playlist'; link: string };

export type WeeklyMixEdit = {
	id: string;
	/** 0 = Sunday … 6 = Saturday, in the user's local time. */
	refreshDay: number;
	settingsMode: WeeklySettingsMode;
	/** Snapshot mode only: replace the saved Settings with the current ones on update. */
	useCurrentSettings: boolean;
	/** The Options the user had before editing, put back when editing ends. */
	restore: WorkspaceOptions;
};

export type WeeklyCreateBlock = 'exists' | 'active-cap' | 'saved-cap';

interface InputContextProps {
	artistName: RefObject<HTMLInputElement>;
	spotifyPlaylist: RefObject<HTMLInputElement>;
	playlistLink: string;
	hasPlaylistLink: boolean;
	setPlaylistLink: (link: string) => void;
	artistArray: string[];
	setArtistArray: (artists: string[]) => void;
	/** null until the user picks one; the default then depends on what's connected. */
	seedSource: SeedSource | null;
	setSeedSource: (source: SeedSource) => void;
	seedRequest: SeedRequest | null;
	requestSeeds: (request: SeedRequest) => void;
	clearSeedRequest: () => void;
	weeklyRefreshKey: number;
	bumpWeeklyRefresh: () => void;
	editingWeeklyMix: WeeklyMixEdit | null;
	setEditingWeeklyMix: React.Dispatch<React.SetStateAction<WeeklyMixEdit | null>>;
	/** Why the current Options can't become a new Weekly mix, if they can't. */
	weeklyCreateBlock: WeeklyCreateBlock | null;
	setWeeklyCreateBlock: (block: WeeklyCreateBlock | null) => void;
}

const InputContext = createContext<InputContextProps | undefined>(undefined);

const InputProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
	const artistName = useRef<HTMLInputElement>(null);
	const [artistArray, setArtistArray] = useState<string[]>([]);
	const spotifyPlaylist = useRef<HTMLInputElement>(null);
	const [playlistLink, setPlaylistLinkState] = useState('');
	const [seedSource, setSeedSource] = useState<SeedSource | null>(null);
	const [seedRequest, setSeedRequest] = useState<SeedRequest | null>(null);
	const [weeklyRefreshKey, setWeeklyRefreshKey] = useState(0);
	const [editingWeeklyMix, setEditingWeeklyMix] =
		useState<WeeklyMixEdit | null>(null);
	const [weeklyCreateBlock, setWeeklyCreateBlock] =
		useState<WeeklyCreateBlock | null>(null);

	const setPlaylistLink = useCallback((link: string) => {
		if (spotifyPlaylist.current && spotifyPlaylist.current.value !== link) {
			spotifyPlaylist.current.value = link;
		}
		setPlaylistLinkState(link);
	}, []);

	const clearSeedRequest = useCallback(() => setSeedRequest(null), []);
	const bumpWeeklyRefresh = useCallback(
		() => setWeeklyRefreshKey((k) => k + 1),
		[],
	);

	const value = useMemo(
		() => ({
			artistName,
			artistArray,
			setArtistArray,
			spotifyPlaylist,
			playlistLink,
			hasPlaylistLink: playlistLink.trim().length > 0,
			setPlaylistLink,
			seedSource,
			setSeedSource,
			seedRequest,
			requestSeeds: setSeedRequest,
			clearSeedRequest,
			weeklyRefreshKey,
			bumpWeeklyRefresh,
			editingWeeklyMix,
			setEditingWeeklyMix,
			weeklyCreateBlock,
			setWeeklyCreateBlock,
		}),
		[
			artistArray,
			artistName,
			spotifyPlaylist,
			playlistLink,
			setPlaylistLink,
			seedSource,
			seedRequest,
			clearSeedRequest,
			weeklyRefreshKey,
			bumpWeeklyRefresh,
			editingWeeklyMix,
			weeklyCreateBlock,
		],
	);

	return (
		<InputContext.Provider value={value}>{children}</InputContext.Provider>
	);
};

const useInput = (): InputContextProps => {
	const context = useContext(InputContext);
	if (!context) {
		throw new Error('useInput must be used within an InputProvider');
	}
	return context;
};

export { InputProvider, useInput };
