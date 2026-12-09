import React, {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from 'react';
import axios from 'axios';
import { extractYoutubePlaylistId, getPlaylistTracks } from '../lib/helpers';
import { loadingType, playlistSongDetails } from '../types';

import { useGeneralState } from '../context/generalStateContext';
import { useAuth } from '../context/authContext';

type PlaylistViewContextType = {
	showingTracks: playlistSongDetails[];
	loading: loadingType;
	isFetchingTracks: boolean;
	startedEditing: boolean;
	tracksDeleted: playlistSongDetails[];
	deleteTrack: (id: string) => void;
	restoreAllTracks: () => void;
	restoreSelectedTracks: (ids: string[]) => void;
	saveTracks: () => void;
};

const PlaylistViewContext = createContext<PlaylistViewContextType | undefined>(
	undefined,
);

export const usePlaylistView = () => {
	const context = useContext(PlaylistViewContext);
	if (!context) {
		throw new Error(
			'usePlaylistView must be used within a PlaylistViewProvider',
		);
	}
	return context;
};

export const PlaylistViewProvider: React.FC<{ children: React.ReactNode }> = ({
	children,
}) => {
	const { playListData } = useGeneralState();
	const { user, youtubeGuestCredentials } = useAuth();
	const provider = playListData.provider ?? 'spotify';
	const link =
		provider === 'youtube'
			? extractYoutubePlaylistId(playListData.link)
			: (playListData.link.split('/').at(-1) as string);

	const [loading, setLoading] = useState<loadingType>({
		isLoading: false,
		message: null,
	});
	const [isFetchingTracks, setIsFetchingTracks] = useState(true);
	const [startedEditing, setStartedEditing] = useState(false);
	const [tracks, setTracks] = useState<playlistSongDetails[]>([]);
	const [showingTracks, setShowingTracks] = useState<playlistSongDetails[]>([]);
	const [tracksToRemove, setTracksToRemove] = useState<string[]>([]);
	const [tracksDeleted, setTracksDeleted] = useState<playlistSongDetails[]>([]);

	useEffect(() => {
		if (showingTracks.length === 0) {
			setShowingTracks(tracks);
		}
	}, [showingTracks, tracks]);

	const getTracks = useCallback(async () => {
		// auth restores asynchronously, so skip until there's a token to send
		if (provider === 'youtube' && !user?.user_id && !youtubeGuestCredentials) {
			return;
		}

		setIsFetchingTracks(true);
		try {
			const data = await getPlaylistTracks(
				link,
				false,
				provider,
				user?.user_id,
				!user?.user_id && provider === 'youtube'
					? youtubeGuestCredentials
					: undefined,
			);

			if (!Array.isArray(data)) {
				console.error('Failed to load playlist tracks:', data);
				return;
			}

			const fetchedTracks = data.map((item: any) => ({
				id: item.externalId,
				name: item.name,
				artist: item.artistNames,
				image: item.imageUrl,
			}));

			setTracks(fetchedTracks);
			setShowingTracks(fetchedTracks);
		} finally {
			setIsFetchingTracks(false);
		}
	}, [link, provider, user?.user_id, youtubeGuestCredentials]);

	useEffect(() => {
		(async () => {
			await getTracks();
		})();
	}, [getTracks]);

	const deleteTrack = useCallback(
		(id: string) => {
			setStartedEditing(true);
			setShowingTracks((prevTracks) =>
				prevTracks.filter((track) => track.id !== id),
			);
			const deletingTrack = tracks.filter((track) => track.id === id)[0];

			setTracksDeleted((prev) => [...prev, deletingTrack]);
			setTracksToRemove((prev) => [...prev, id]);
		},
		[tracks],
	);

	const restoreAllTracks = useCallback(() => {
		setShowingTracks(tracks);
		setStartedEditing(false);
		setTracksToRemove([]);
		setTracksDeleted([]);
	}, [tracks]);

	const restoreSelectedTracks = useCallback(
		(ids: string[]) => {
			const restoringTracks = tracks.filter((track) => ids.includes(track.id));
			const remainingDeletedTracks = tracksDeleted.filter(
				(track) => !ids.includes(track.id),
			);
			const TracksToRemove = tracksToRemove.filter((id) => !ids.includes(id));

			setTracksToRemove(TracksToRemove);
			setTracksDeleted(remainingDeletedTracks);
			setShowingTracks((prev) => [...prev, ...restoringTracks]);
		},
		[tracks, tracksDeleted, tracksToRemove],
	);

	const saveTracks = useCallback(async () => {
		setLoading({ isLoading: true, message: 'Deleting Tracks....' });
		try {
			await axios.post('/api/playlist/remove-tracks', {
				provider,
				playlistId: link,
				trackIds: tracksToRemove,
				userId: user?.user_id,
				youtubeGuestCredentials:
					!user?.user_id && provider === 'youtube'
						? youtubeGuestCredentials
						: undefined,
			});
		} catch (err) {
			console.error('Failed to remove playlist tracks:', err);
		}

		await getTracks();
		setLoading({ isLoading: false, message: null });
		setTracksToRemove([]);
		setTracksDeleted([]);
		setStartedEditing(false);
	}, [
		tracksToRemove,
		provider,
		link,
		user?.user_id,
		youtubeGuestCredentials,
		getTracks,
	]);

	const value = useMemo(
		() => ({
			showingTracks,
			loading,
			isFetchingTracks,
			startedEditing,
			tracksDeleted,
			deleteTrack,
			restoreAllTracks,
			saveTracks,
			restoreSelectedTracks,
		}),
		[showingTracks, loading, isFetchingTracks, startedEditing, tracksDeleted],
	);

	return (
		<PlaylistViewContext.Provider value={value}>
			{children}
		</PlaylistViewContext.Provider>
	);
};
