'use client';

import React, {
	ReactNode,
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from 'react';
import axios from 'axios';

import type { GuestCredentials } from '../lib/clientUtils';
import { PROVIDER_NAMES, type ProviderName } from '../lib/providers/types';

const GUEST_MODE_KEY = 'hif_guest_mode';
const GUEST_CREDENTIALS_KEY = 'hif_guest_credentials';

export type GuestCredentialsMap = Partial<Record<ProviderName, GuestCredentials>>;

const readGuestCredentials = (): GuestCredentialsMap => {
	try {
		const raw = sessionStorage.getItem(GUEST_CREDENTIALS_KEY);
		return raw ? (JSON.parse(raw) as GuestCredentialsMap) : {};
	} catch {
		return {};
	}
};

const writeGuestCredentials = (value: GuestCredentialsMap) => {
	try {
		if (Object.keys(value).length > 0) {
			sessionStorage.setItem(GUEST_CREDENTIALS_KEY, JSON.stringify(value));
		} else {
			sessionStorage.removeItem(GUEST_CREDENTIALS_KEY);
		}
	} catch {}
};

interface User {
	display_name: string;
	user_id: string;
	profile_image_url: string;
}

interface AuthProviderProps {
	children: ReactNode;
}

interface AuthContextProps {
	isLoggedIn: boolean;
	isGuest: boolean;
	isAuthHydrated: boolean;
	isAuthInProgress: boolean;
	user: User | null;
	accessToken: string | null;
	logIn: () => void;
	logOut: () => void;
	continueAsGuest: () => void;
	exitGuestMode: () => void;
	authInProgress: (state: boolean) => void;
	setUserData: (data: User | null) => void;
	setAccessToken: (token: string | null) => void;
	guestCredentials: GuestCredentialsMap;
	setGuestCredentials: (
		provider: ProviderName,
		creds: GuestCredentials | null,
	) => void;
	/** The guest's own credentials for a provider; always undefined once signed in. */
	guestCredentialsFor: (provider: ProviderName) => GuestCredentials | undefined;
	isProviderConnected: (provider: ProviderName) => boolean;
	refreshConnection: (provider: ProviderName) => Promise<void>;
}

const AuthContext = createContext<AuthContextProps | undefined>(undefined);

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
	const [isLoggedIn, setLoggedIn] = useState(false);
	const [isGuest, setIsGuest] = useState(false);
	const [user, setUser] = useState<User | null>(null);
	const [accessToken, setAccessTokenState] = useState<string | null>(null);
	const [guestCredentials, setGuestCredentialsState] =
		useState<GuestCredentialsMap>({});
	const [storedConnections, setStoredConnections] = useState<
		Partial<Record<ProviderName, boolean>>
	>({});
	const [isAuthInProgress, setAuthInProgress] = useState(false);
	const [isAuthHydrated, setAuthHydrated] = useState(false);
	const userId = user?.user_id;

	const refreshConnection = useCallback(
		async (provider: ProviderName) => {
			if (!userId) return;
			let connected = false;
			try {
				const { data } = await axios.get(`/api/${provider}/status`, {
					params: { userId },
				});
				connected = Boolean(data.connected);
			} catch {}
			setStoredConnections((current) => ({ ...current, [provider]: connected }));
		},
		[userId],
	);

	useEffect(() => {
		setStoredConnections({});
		if (userId) PROVIDER_NAMES.forEach(refreshConnection);
	}, [userId, refreshConnection]);

	useEffect(() => {
		try {
			if (localStorage.getItem(GUEST_MODE_KEY) === 'true') setIsGuest(true);
		} catch {
			// Storage can be unavailable (private mode / blocked cookies) — the
			// guest just re-picks "continue without logging in" in that case.
		}
		setGuestCredentialsState(readGuestCredentials());
		setAuthHydrated(true);
	}, []);

	const clearGuestCredentials = () => {
		writeGuestCredentials({});
		setGuestCredentialsState({});
	};

	const logOut = () => {
		setLoggedIn(false);
		setIsGuest(false);
		setAuthInProgress(false);
		setAccessTokenState(null);
		clearGuestCredentials();
		localStorage.clear();
		axios.post('/api/auth/logout').catch((error) => {
			console.error('Failed to clear the server session', error);
		});
	};

	const logIn = () => {
		setIsGuest(false);
		setLoggedIn(true);
		setAuthInProgress(false);
		clearGuestCredentials();
		try {
			localStorage.removeItem(GUEST_MODE_KEY);
		} catch {}
	};

	const continueAsGuest = () => {
		setIsGuest(true);
		setAuthInProgress(false);
		try {
			localStorage.setItem(GUEST_MODE_KEY, 'true');
		} catch {}
	};

	/**
	 * Drops guest mode so the login screen comes back — this is the only way
	 * out for someone who picked "continue without logging in", since that
	 * choice now survives a reload.
	 */
	const exitGuestMode = () => {
		setIsGuest(false);
		try {
			localStorage.removeItem(GUEST_MODE_KEY);
		} catch {}
	};

	const authInProgress = (state: boolean) => setAuthInProgress(state);

	const setUserData = (data: User | null) => setUser(data);
	const setAccessToken = (token: string | null) => setAccessTokenState(token);
	const setGuestCredentials = (
		provider: ProviderName,
		creds: GuestCredentials | null,
	) => {
		setGuestCredentialsState((current) => {
			const next = { ...current };
			if (creds) next[provider] = creds;
			else delete next[provider];
			writeGuestCredentials(next);
			return next;
		});
	};
	const guestCredentialsFor = (provider: ProviderName) =>
		userId ? undefined : guestCredentials[provider];
	const isProviderConnected = (provider: ProviderName) =>
		userId ? Boolean(storedConnections[provider]) : Boolean(guestCredentials[provider]);

	const value = useMemo(
		() => ({
			isLoggedIn,
			isGuest,
			isAuthHydrated,
			isAuthInProgress,
			user,
			accessToken,
			logOut,
			logIn,
			continueAsGuest,
			exitGuestMode,
			authInProgress,
			setUserData,
			setAccessToken,
			guestCredentials,
			setGuestCredentials,
			guestCredentialsFor,
			isProviderConnected,
			refreshConnection,
		}),
		[
			isLoggedIn,
			isGuest,
			isAuthHydrated,
			isAuthInProgress,
			user,
			accessToken,
			guestCredentials,
			storedConnections,
			refreshConnection,
		],
	);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextProps => {
	const context = useContext(AuthContext);
	if (!context) {
		throw new Error('useAuth must be used within an AuthProvider');
	}
	return context;
};
