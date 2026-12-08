import './globals.css';
import 'react-toastify/dist/ReactToastify.css';

import { AuthProvider } from './context/authContext';
import { Inter } from 'next/font/google';
import type { Metadata, Viewport } from 'next';
import MainContainer from './components/mainContainer';
import { ThemeProvider } from './context/themeContext';
import { ToastContainer } from 'react-toastify';

import Content from './components/ConnectSpotify/Content';

export const metadata: Metadata = {
	title: 'HearItFresh',
	description: 'Discover Fresh Tracks that Fit Your Style',
};

export const viewport: Viewport = {
	width: 'device-width',
	initialScale: 1,
	viewportFit: 'cover',
	interactiveWidget: 'resizes-content',
	themeColor: [
		{ media: '(prefers-color-scheme: light)', color: '#F3F6F5' },
		{ media: '(prefers-color-scheme: dark)', color: '#090E0C' },
	],
};

const inter = Inter({ subsets: ['latin'] });

export default function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	return (
		<html lang='en' className='dark' suppressHydrationWarning>
			<body className={inter.className}>
				<AuthProvider>
					<ThemeProvider>
						<div className='relative min-h-[100dvh]'>
							<MainContainer>
								{children}
								<ToastContainer
									position='bottom-right'
									autoClose={2800}
									hideProgressBar
									closeOnClick
									pauseOnHover={false}
								/>
							</MainContainer>
							<Content />
						</div>
					</ThemeProvider>
				</AuthProvider>
			</body>
		</html>
	);
}
