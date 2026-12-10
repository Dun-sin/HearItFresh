import { PROVIDER_NAMES, type MusicProvider, type ProviderName } from './types';
import { spotifyProvider } from './spotify';
import { youtubeProvider } from './youtube';

export function getProvider(name: ProviderName): MusicProvider {
	switch (name) {
		case 'spotify':
			return spotifyProvider;
		case 'youtube':
			return youtubeProvider;
	}
}

export function isProviderName(value: unknown): value is ProviderName {
	return PROVIDER_NAMES.includes(value as ProviderName);
}
