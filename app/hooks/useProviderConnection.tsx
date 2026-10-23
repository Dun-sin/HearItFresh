import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';

import { useAuth } from '@/app/context/authContext';
import { connectUrl } from '@/app/lib/clientUtils';
import type { ProviderName } from '@/app/lib/providers/types';

export default function useProviderConnection(provider: ProviderName) {
	const { user, isGuest, guestCredentials, setGuestCredentials } = useAuth();
	const userId = user?.user_id;
	const guestCreds = guestCredentials[provider];

	const [storedConnected, setStoredConnected] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const refreshStatus = useCallback(async () => {
		if (!userId) return;
		try {
			const { data } = await axios.get(`/api/${provider}/status`, {
				params: { userId },
			});
			setStoredConnected(Boolean(data.connected));
		} catch {
			setStoredConnected(false);
		}
	}, [provider, userId]);

	useEffect(() => {
		refreshStatus();
	}, [refreshStatus]);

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
				userId ? { userId } : { guestRefreshToken: guestCreds?.refreshToken },
			);
			if (userId) setStoredConnected(false);
			else setGuestCredentials(provider, null);
		} catch {
			setError('Failed to disconnect.');
		} finally {
			setBusy(false);
		}
	};

	return {
		available: Boolean(userId || isGuest),
		connected: userId ? storedConnected : Boolean(guestCreds),
		busy,
		error,
		connect,
		disconnect,
	};
}
