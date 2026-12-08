import Modal from './Modal';

/**
 * Shown before generating a YouTube Music playlist when there's no existing
 * connection. Unlike a window.open() popup, "Connect" here does a normal full-page
 * redirect to Google's consent screen — window.open + postMessage back turned
 * out to be unreliable: Next.js's default Cross-Origin-Opener-Policy header
 * cuts the popup off from the opener the moment it navigates to accounts.google.com,
 * breaking both the `popup.closed` poll and `window.opener.postMessage`.
 */
const ConnectYoutubePrompt = ({
	onConnect,
	onCancel,
}: {
	onConnect: () => void;
	onCancel: () => void;
}) => {
	return (
		<Modal
			title='Connect your YouTube account'
			onClose={onCancel}
			className='gap-4'>
			<p className='px-2 text-t-md text-ink-muted'>
				To generate a YouTube Music playlist, HearItFresh needs permission to
				create a playlist in your YouTube account. You&apos;ll be taken to
				Google to sign in and approve access, then brought back here.
			</p>
			<div className='flex items-center justify-end gap-2'>
				<button
					type='button'
					onClick={onCancel}
					className='inline-flex h-10 items-center rounded-[12px] bg-surface-subtle px-4 text-t-sm font-medium text-ink-muted transition-colors duration-150 hover:text-ink active:scale-[0.97]'>
					Cancel
				</button>
				<button
					type='button'
					onClick={onConnect}
					className='inline-flex h-10 items-center rounded-[12px] bg-brand px-4 text-t-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.97]'>
					Connect YouTube Music
				</button>
			</div>
		</Modal>
	);
};

export default ConnectYoutubePrompt;
