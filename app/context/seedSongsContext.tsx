'use client';

import React, {
	ReactNode,
	createContext,
	useCallback,
	useContext,
	useMemo,
	useState,
} from 'react';

import { playlistSongDetails } from '@/app/types';
import { nextSeedRole, type SeedRole } from '@/app/lib/seedRoles';
import { MAX_LYRICS_ONLY_SEEDS, MAX_SEEDS } from '@/app/lib/seedLimits';

interface SeedSongsContextProps {
	extractedSongs: playlistSongDetails[];
	setExtractedSongs: (songs: playlistSongDetails[]) => void;
	selectedSeedIds: Set<string>;
	seedRoles: Map<string, SeedRole>;
	clickSeed: (id: string, artistMode?: boolean) => void;
	removeSeed: (id: string) => void;
	selectSeeds: (ids: string[], roles?: Record<string, SeedRole>) => void;
	clearSelection: () => void;
	clearSeeds: () => void;
	selectAllSeeds: () => void;
}

const SeedSongsContext = createContext<SeedSongsContextProps | undefined>(
	undefined,
);

const SeedSongsProvider: React.FC<{ children: ReactNode }> = ({
	children,
}) => {
	const [extractedSongs, setExtractedSongs] = useState<playlistSongDetails[]>(
		[],
	);
	const [seedRoles, setSeedRoles] = useState<Map<string, SeedRole>>(new Map());

	const selectedSeedIds = useMemo(() => new Set(seedRoles.keys()), [seedRoles]);

	const clickSeed = useCallback(
		(id: string, artistMode = false) => {
			const artistCount = artistMode
				? 1
				: (extractedSongs.find((s) => s.id === id)?.artist.length ?? 1);

			setSeedRoles((prev) => {
				const role = prev.get(id);
				if (!role && prev.size >= MAX_SEEDS) return prev;

				let nextRole: SeedRole = role
					? nextSeedRole(role, artistCount)
					: 'expand';
				if (nextRole === 'skipAll' && !artistMode) {
					let lyricsOnlyCount = 0;
					prev.forEach((r) => {
						if (r === 'skipAll') lyricsOnlyCount++;
					});
					if (lyricsOnlyCount >= MAX_LYRICS_ONLY_SEEDS) {
						nextRole = 'expand';
					}
				}

				const next = new Map(prev);
				next.set(id, nextRole);
				return next;
			});
		},
		[extractedSongs],
	);

	const removeSeed = useCallback((id: string) => {
		setSeedRoles((prev) => {
			if (!prev.has(id)) return prev;
			const next = new Map(prev);
			next.delete(id);
			return next;
		});
	}, []);

	const selectSeeds = useCallback(
		(ids: string[], roles?: Record<string, SeedRole>) => {
			setSeedRoles(
				new Map(
					ids.slice(0, MAX_SEEDS).map((id) => [id, roles?.[id] ?? 'expand']),
				),
			);
		},
		[],
	);

	const clearSelection = useCallback(() => {
		setSeedRoles(new Map());
	}, []);

	const clearSeeds = useCallback(() => {
		setSeedRoles(new Map());
		setExtractedSongs([]);
	}, []);

	const selectAllSeeds = useCallback(() => {
		setSeedRoles(
			new Map(
				extractedSongs
					.slice(0, MAX_SEEDS)
					.map((s) => [s.id, 'expand' as SeedRole]),
			),
		);
	}, [extractedSongs]);

	const value = useMemo(
		() => ({
			extractedSongs,
			setExtractedSongs,
			selectedSeedIds,
			seedRoles,
			clickSeed,
			removeSeed,
			selectSeeds,
			clearSelection,
			clearSeeds,
			selectAllSeeds,
		}),
		[
			extractedSongs,
			selectedSeedIds,
			seedRoles,
			clickSeed,
			removeSeed,
			selectSeeds,
			clearSelection,
			clearSeeds,
			selectAllSeeds,
		],
	);

	return (
		<SeedSongsContext.Provider value={value}>
			{children}
		</SeedSongsContext.Provider>
	);
};

const useSeedSongs = (): SeedSongsContextProps => {
	const context = useContext(SeedSongsContext);
	if (!context) {
		throw new Error('useSeedSongs must be used within a SeedSongsProvider');
	}
	return context;
};

export { SeedSongsProvider, useSeedSongs };
