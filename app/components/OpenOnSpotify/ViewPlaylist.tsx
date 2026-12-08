import { PlaylistViewProvider } from '@/app/context/PlaylistViewContext';
import Modal from '../Modal';
import StartedEditing from './StartedEditing';
import TrackList from './TrackList';

const ViewPlaylist = ({ handleClick }: { handleClick: () => void }) => {
	return (
		<PlaylistViewProvider>
			<Modal title='Generated Playlist' onClose={handleClick} className='gap-4'>
				<TrackList />
				<StartedEditing />
			</Modal>
		</PlaylistViewProvider>
	);
};

export default ViewPlaylist;
