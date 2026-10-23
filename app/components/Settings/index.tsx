'use client';

import { useAuth } from '@/app/context/authContext';

import Modal from '../Modal';
import ConnectionRow from './ConnectionRow';

const Settings = ({ onClose }: { onClose: () => void }) => {
	const { isGuest, logOut, exitGuestMode } = useAuth();

	return (
		<Modal title='Settings' onClose={onClose} className='gap-4 overflow-y-auto'>
			<div>
				<h3 className='text-sm font-semibold uppercase tracking-wide opacity-60'>
					Connections
				</h3>
				<div className='divide-y divide-gray/40'>
					<ConnectionRow
						provider='spotify'
						name='Spotify'
						disconnectedStatus="Optional — otherwise playlists are made on HearItFresh's account"
					/>
					<ConnectionRow
						provider='youtube'
						name='YouTube Music'
						disconnectedStatus='Required for YouTube Music playlists'
					/>
				</div>
				{isGuest && (
					<p className='text-xs text-slate-400'>
						As a guest, connections last until you close this tab. Sign in to
						keep them.
					</p>
				)}
			</div>

			<div className='border-t border-gray/40 pt-4'>
				<button
					type='button'
					onClick={() => {
						if (isGuest) exitGuestMode();
						else logOut();
						onClose();
					}}
					className='rounded-lg border-2 border-brand px-4 py-2 text-sm font-semibold text-brand transition-colors hover:bg-brand hover:text-lightest'>
					{isGuest ? 'Sign in' : 'Sign out'}
				</button>
			</div>
		</Modal>
	);
};

export default Settings;
