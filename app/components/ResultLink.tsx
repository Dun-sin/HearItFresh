'use client';

import React, { useEffect } from 'react';
import { Icon } from '@iconify/react';

import OpenOnSpotify from './OpenOnSpotify';
import {
	addPlaylistFullLinkFromID,
	addYoutubePlaylistFullLinkFromID,
} from '../lib/helpers';
import { useGeneralState } from '@/app/context/generalStateContext';
import { useLoading } from '@/app/context/loadingContext';
import { getFromUrl } from '../lib/clientUtils';

const ResultLink = () => {
	const { loading } = useLoading();
	const { playListData, errorMessages, setPlayListData } = useGeneralState();

	useEffect(() => {
		const link = getFromUrl('link');
		if (!link) return;

		// youtube ids land here as "playlist?list=<id>"; spotify ids are bare
		const listId = new URLSearchParams(link.split('?')[1] ?? '').get('list');

		setPlayListData({
			...playListData,
			link: listId
				? addYoutubePlaylistFullLinkFromID(listId)
				: addPlaylistFullLinkFromID(link),
			provider: listId ? 'youtube' : 'spotify',
		});
	}, []);

	if (loading) return null;

	if (playListData.link.length !== 0) {
		return (
			<section className='w-full animate-panel-enter'>
				<OpenOnSpotify provider={playListData.provider ?? 'spotify'} />
			</section>
		);
	}

	if (errorMessages.error !== null) {
		return (
			<section className='w-full animate-panel-enter'>
				<p
					role='alert'
					className='flex items-start gap-2 rounded-[12px] bg-blocked/[0.1] p-3 text-t-sm text-blocked'>
					<Icon
						icon='material-symbols:error-outline-rounded'
						className='h-4 w-4 shrink-0 mt-0.5'
					/>
					<span>{errorMessages.error}</span>
				</p>
			</section>
		);
	}

	return null;
};

export default ResultLink;
