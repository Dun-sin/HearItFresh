'use client';

import React from 'react';
import History from './History';
import Options from './Options';
import PlaylistInput from './PlaylistInput';
import ResultLink from './ResultLink';
import SubmitButton from './SubmitButton';

const Workspace = () => {
	return (
		/* Two-column 60/40 workspace above 1024px, stacked below; both columns align flush at top */
		<div className='grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-6 lg:gap-8 items-start w-full'>
			{/* Order: (1) Input + playlist display -> (2) Loading + sticky button -> (3) Collapsible options */}
			<div className='flex flex-col gap-4 min-w-0'>
				{/* Concentric ladder: outer 32px, padding 12px -> direct children 20px */}
				<section className='rounded-[32px] bg-surface p-3 shadow-card dark:shadow-card-dark flex flex-col gap-3'>
					<PlaylistInput />
				</section>

				<SubmitButton />

				<ResultLink />

				<Options />
			</div>

			{/* Sticky independently-scrolling right-hand History panel (40%) */}
			<aside className='min-w-0 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-104px)] flex flex-col'>
				<History />
			</aside>
		</div>
	);
};

export default Workspace;
