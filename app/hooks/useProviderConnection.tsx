import { useState } from 'react';
import axios from 'axios';

import { useAuth } from '@/app/context/authContext';
import { connectUrl } from '@/app/lib/clientUtils';
import type { ProviderName } from '@/app/lib/providers/types';

export default function useProviderConnection(provider: ProviderName) {
	const {
		user,
		isGuest,
		guestCredentials,
		setGuestCredentials,
		isProviderConnected,
		refreshConnection,
	} = useAuth();
	const userId = user?.user_id;

	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const connect = () => {
		setError(null);
		window.location.href = connectUrl(provider, userId);
	};

	const disconnect = async () => {
		setBusy(true);
		setError(null);
		try {
			await axios.post(
				`/api/${provider}/disconnect`,
				userId
					? { userId }
					: { guestRefreshToken: guestCredentials[provider]?.refreshToken },
			);
			if (userId) await refreshConnection(provider);
			else setGuestCredentials(provider, null);
		} catch {
			setError('Failed to disconnect.');
		} finally {
			setBusy(false);
		}
	};

	return {
		available: Boolean(userId || isGuest),
		connected: isProviderConnected(provider),
		busy,
		error,
		connect,
		disconnect,
	};
}
