'use client';

import React, {
	ReactNode,
	createContext,
	useContext,
	useEffect,
	useState,
} from 'react';

interface ThemeContextProps {
	isDarkMode: boolean;
	toggleDarkMode: () => void;
}

const THEME_STORAGE_KEY = 'hearitfresh-theme';
const LIGHT_THEME_COLOR = '#F3F6F5';
const DARK_THEME_COLOR = '#090E0C';

const ThemeContext = createContext<ThemeContextProps | undefined>(undefined);

interface ThemeProviderProps {
	children: ReactNode;
}

function syncDocumentTheme(dark: boolean) {
	if (typeof document === 'undefined') return;
	document.documentElement.classList.toggle('dark', dark);
	const meta = document.querySelector('meta[name="theme-color"]');
	if (meta) {
		meta.setAttribute('content', dark ? DARK_THEME_COLOR : LIGHT_THEME_COLOR);
	}
}

export const ThemeProvider: React.FC<ThemeProviderProps> = ({ children }) => {
	const [isDarkMode, setDarkMode] = useState(true);

	useEffect(() => {
		try {
			const stored = localStorage.getItem(THEME_STORAGE_KEY);
			const initialDark = stored === 'light' ? false : true;
			setDarkMode(initialDark);
			syncDocumentTheme(initialDark);
		} catch {
			syncDocumentTheme(true);
		}
	}, []);

	const toggleDarkMode = () => {
		setDarkMode((prevMode) => {
			const nextMode = !prevMode;
			syncDocumentTheme(nextMode);
			try {
				localStorage.setItem(THEME_STORAGE_KEY, nextMode ? 'dark' : 'light');
			} catch {
				// Ignore storage errors
			}
			return nextMode;
		});
	};

	return (
		<ThemeContext.Provider value={{ isDarkMode, toggleDarkMode }}>
			{children}
		</ThemeContext.Provider>
	);
};

export const useTheme = (): ThemeContextProps => {
	const context = useContext(ThemeContext);
	if (!context) {
		throw new Error('useTheme must be used within a ThemeProvider');
	}
	return context;
};
