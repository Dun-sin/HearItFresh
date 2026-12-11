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

export type SeedSource = 'listening' | 'weekly' | 'library' | 'link';

export type SeedRequest =
	| { kind: 'listening' }
	| { kind: 'playlist'; link: string };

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
