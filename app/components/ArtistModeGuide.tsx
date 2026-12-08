'use client';

import React from 'react';
import { Icon } from '@iconify/react';
import type { ArtistModeStatus } from '@/app/lib/artistMode';
import { openSettingsModal } from './Header';

type PendingStatus = Exclude<ArtistModeStatus, { kind: 'ready' }>;

const plural = (count: number, word: string) =>
	`${count} ${word}${count === 1 ? '' : 's'}`;

const ThemesLink = () => (
	<button
		type='button'
		onClick={() => openSettingsModal('themes')}
		className='font-semibold text-brand underline underline-offset-2 hover:text-brand-hover'>
		Settings → Themes
	</button>
);

const Message = ({
	status,
	artistName,
}: {
	status: PendingStatus;
	artistName: string;
}) => {
	switch (status.kind) {
		case 'needsInput':
			if (status.hasSongs) {
				return (
					<p>
						Pick 5–10 seed songs above, or exclude a theme in <ThemesLink /> to
						skip seeds.
					</p>
				);
			}
			return (
				<div className='flex flex-col gap-2'>
					<p className='font-medium text-ink'>
						Shape your {artistName} playlist with either or both:
					</p>
					<ul className='flex flex-col gap-1 pl-4 list-disc'>
						<li>
							<span className='font-semibold text-ink'>Seed songs:</span> add a
							playlist link above and pick 5–10 songs. {artistName}&apos;s songs
							are ranked by how closely their lyrics match.
						</li>
						<li>
							<span className='font-semibold text-ink'>Themes:</span> exclude
							what you don&apos;t want in <ThemesLink />. Songs carrying those
							themes are left out.
						</li>
					</ul>
				</div>
			);
		case 'loadPlaylist':
			return (
				<p>
					Generate will load that playlist so you can pick 5–10 seed songs.
					{status.restrictedThemes > 0 &&
						' To skip seeds and use only your themes, clear the link.'}
				</p>
			);
		case 'needsSeeds':
			return (
				<p>
					Pick {plural(status.missing, 'more seed song')}.
					{status.restrictedThemes > 0 &&
						' Or use Clear to go with your themes only.'}
				</p>
			);
	}
};

const ArtistModeGuide = ({
	status,
	artistName,
}: {
	status: PendingStatus;
	artistName: string;
}) => (
	<div
		role='status'
		aria-live='polite'
		className='flex items-start gap-3 rounded-[20px] bg-brand/[0.1] p-3 text-t-sm text-ink-muted'>
		<Icon
			icon='material-symbols:info-outline-rounded'
			aria-hidden='true'
			className='mt-0.5 h-4 w-4 shrink-0 text-brand'
		/>
		<Message status={status} artistName={artistName} />
	</div>
);

export default ArtistModeGuide;
