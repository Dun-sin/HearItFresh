'use client';

import Link from 'next/link';

import Header from './Header';

import { OptionsProvider } from '../context/optionsContext';

const MainContainer = ({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) => {
	return (
		<OptionsProvider>
			<div className='min-h-[100dvh] bg-canvas text-ink relative flex flex-col transition-colors duration-200'>
				<header
					className='translucent-chrome sticky top-0 z-30 w-full bg-canvas/85 backdrop-blur-xl'
					style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
					<div className='mx-auto w-full max-w-[1280px] px-4 sm:px-8'>
						<Header />
					</div>
				</header>

				<main className='relative z-0 flex-1 w-full'>
					<div className='mx-auto w-full max-w-[1280px] px-4 sm:px-8 pt-4 pb-12 sm:pt-6 sm:pb-16'>
						{children}
					</div>
				</main>

				{/* z-30: must stay clickable above the z-20 sign-in overlay */}
				<footer
					className='relative z-30 w-full py-6'
					style={{
						paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0px))',
					}}>
					<div className='mx-auto w-full max-w-[1280px] px-4 sm:px-8 flex flex-wrap items-center justify-between gap-4 text-t-sm text-ink-muted'>
						<span>HearItFresh</span>
						<div className='flex items-center gap-6'>
							<Link
								href='/privacy-policy'
								className='transition-colors duration-150 hover:text-ink underline-offset-4 hover:underline'>
								Privacy Policy
							</Link>
							<a
								href='https://www.youtube.com/t/terms'
								target='_blank'
								rel='noopener noreferrer'
								className='transition-colors duration-150 hover:text-ink underline-offset-4 hover:underline'>
								YouTube Terms of Service
							</a>
						</div>
					</div>
				</footer>
			</div>
		</OptionsProvider>
	);
};

export default MainContainer;
