'use client';

import type { ReactNode } from 'react';
import { Icon } from '@iconify/react';
import Modal from './Modal';
import {
	WEEKLY_ACTIVITY_MIN_SHARE,
	WEEKLY_MAX_CONSECUTIVE_SKIPS,
} from '../lib/weekly';

const secondaryButton =
	'inline-flex h-10 items-center rounded-[12px] bg-surface-subtle px-4 text-t-sm font-semibold text-ink transition-[background-color,color,transform] duration-150 ease-ease-out-expo hover:bg-surface-elevated active:scale-[0.97] disabled:opacity-50';
const primaryButton =
	'inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-brand px-4 text-t-sm font-semibold text-white transition-[background-color,transform] duration-150 ease-ease-out-expo hover:bg-brand-hover active:scale-[0.97] disabled:opacity-60';

export const settingsSummary = (labels: string[]) =>
	labels.length > 0
		? labels.map((l) => l[0].toLowerCase() + l.slice(1)).join(', ')
		: 'no filters';

const DetailRow =({ label, children }: { label: string; children: ReactNode }) => (
	<div className='flex flex-col gap-1 px-3 py-2.5 sm:flex-row sm:gap-4'>
		<dt className='w-28 shrink-0 text-t-sm font-semibold text-ink-muted'>{label}</dt>
		<dd className='min-w-0 text-t-sm text-ink'>{children}</dd>
	</div>
);

export const CreateWeeklyMixPrompt = ({
	name,
	optionLabels,
	settingsSummary,
	creating,
	onCancel,
	onConfirm,
}: {
	name: string;
	optionLabels: string[];
	settingsSummary: string;
	creating: boolean;
	onCancel: () => void;
	onConfirm: () => void;
}) => (
	<Modal title='Create this weekly mix?' onClose={onCancel} className='gap-3'>
		<p className='px-2 text-t-md font-semibold text-ink'>{name}</p>

		<dl className='flex flex-col divide-y divide-line/[0.06] rounded-[20px] bg-surface-subtle'>
			<DetailRow label='Options'>
				{optionLabels.length > 0 ? (
					<span className='flex flex-wrap gap-1.5'>
						{optionLabels.map((label) => (
							<span
								key={label}
								className='rounded-[8px] bg-brand/10 px-2 py-0.5 font-medium text-brand'>
								{label}
							</span>
						))}
					</span>
				) : (
					'Default options'
				)}
			</DetailRow>
			<DetailRow label='Settings'>
				Follows your Settings, so changes you make there apply here too. Right
				now that&apos;s {settingsSummary}.
			</DetailRow>
		</dl>

		<div className='flex flex-col gap-1.5 px-2 text-t-sm text-ink-muted'>
			<p>
				Each week you get new songs once you&apos;ve played or saved{' '}
				{Math.round(WEEKLY_ACTIVITY_MIN_SHARE * 100)}% of the current ones.
				Until then, the playlist stays as it is. If you don&apos;t play any of
				it for {WEEKLY_MAX_CONSECUTIVE_SKIPS} weeks in a row, the mix pauses.
			</p>
			<p>You can change the day and how it uses your Settings later with Edit.</p>
		</div>

		<div className='flex flex-wrap items-center justify-end gap-2'>
			<button type='button' onClick={onCancel} className={secondaryButton}>
				Go back
			</button>
			<button
				type='button'
				onClick={onConfirm}
				disabled={creating}
				className={primaryButton}>
				{creating && <Icon icon='mdi:loading' className='h-4 w-4 animate-spin' />}
				{creating ? 'Creating…' : 'Create weekly mix'}
			</button>
		</div>
	</Modal>
);

export const RunWeeklyMixPrompt = ({
	name,
	hasPlaylist,
	nextUpdateLabel,
	running,
	onCancel,
	onConfirm,
}: {
	name: string;
	hasPlaylist: boolean;
	nextUpdateLabel: string;
	running: boolean;
	onCancel: () => void;
	onConfirm: () => void;
}) => (
	<Modal title='Update this mix now?' onClose={onCancel} className='gap-3'>
		<div className='flex flex-col gap-1 px-2'>
			<p className='text-t-md text-ink'>
				{hasPlaylist
					? 'You’ll get a fresh set of songs. Save any you want to keep.'
					: `This makes ${name} in your Spotify library.`}
			</p>
			<p className='text-t-sm text-ink-muted'>
				Next update {nextUpdateLabel} · Once a day
			</p>
		</div>

		<div className='flex flex-wrap items-center justify-end gap-2'>
			<button type='button' onClick={onCancel} className={secondaryButton}>
				Cancel
			</button>
			<button
				type='button'
				onClick={onConfirm}
				disabled={running}
				className={primaryButton}>
				{running && <Icon icon='mdi:loading' className='h-4 w-4 animate-spin' />}
				{running ? 'Starting…' : 'Update now'}
			</button>
		</div>
	</Modal>
);
