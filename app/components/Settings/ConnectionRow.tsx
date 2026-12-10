'use client';

import useProviderConnection from '@/app/hooks/useProviderConnection';
import type { ProviderName } from '@/app/lib/providers/types';

const ConnectionRow = ({
	provider,
	name,
	disconnectedStatus,
}: {
	provider: ProviderName;
	name: string;
	disconnectedStatus: string;
}) => {
	const { available, connected, busy, error, connect, disconnect } =
		useProviderConnection(provider);

	if (!available) return null;

	return (
		<div className='flex flex-col gap-1 py-3'>
			<div className='flex items-center justify-between gap-3'>
				<div className='min-w-0'>
					<p className='text-fbase font-semibold'>{name}</p>
					<p className='text-xs text-slate-500'>
						{connected ? 'Playlists are saved to your library' : disconnectedStatus}
					</p>
				</div>
				<button
					type='button'
					onClick={connected ? disconnect : connect}
					disabled={busy}
					className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-semibold transition-opacity hover:opacity-80 disabled:opacity-50 ${
						connected ? 'border border-rose-300 text-rose-600' : 'bg-brand text-lightest'
					}`}>
					{busy ? '…' : connected ? 'Disconnect' : 'Connect'}
				</button>
			</div>
			{error && <p className='text-xs text-red-500'>{error}</p>}
		</div>
	);
};

export default ConnectionRow;
