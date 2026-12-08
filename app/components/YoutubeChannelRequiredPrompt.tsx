import Modal from './Modal';

const YoutubeChannelRequiredPrompt = ({ onClose }: { onClose: () => void }) => {
	return (
		<Modal
			title='You need a YouTube channel'
			onClose={onClose}
			className='gap-4'>
			<p className='px-2 text-t-md text-ink-muted'>
				Your YouTube account is connected, but it doesn&apos;t have a YouTube
				channel yet. YouTube only lets accounts with a channel save playlists,
				so HearItFresh can&apos;t create your playlist until you make one.
			</p>
			<div className='flex items-center justify-end gap-2'>
				<button
					type='button'
					onClick={onClose}
					className='inline-flex h-10 items-center rounded-[12px] bg-surface-subtle px-4 text-t-sm font-medium text-ink-muted transition-colors duration-150 hover:text-ink active:scale-[0.97]'>
					Close
				</button>
				<a
					href='https://www.youtube.com/create_channel'
					target='_blank'
					rel='noopener noreferrer'
					className='inline-flex h-10 items-center rounded-[12px] bg-brand px-4 text-t-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.97]'>
					Create a YouTube channel
				</a>
			</div>
		</Modal>
	);
};

export default YoutubeChannelRequiredPrompt;
