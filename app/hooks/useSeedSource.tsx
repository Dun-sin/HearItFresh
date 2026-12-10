import { useAuth } from '@/app/context/authContext';
import { useInput, type SeedSource } from '@/app/context/inputContext';

export default function useSeedSource() {
	const { isProviderConnected } = useAuth();
	const { seedSource, setSeedSource } = useInput();
	const spotifyConnected = isProviderConnected('spotify');

	const source: SeedSource = spotifyConnected ? (seedSource ?? 'listening') : 'link';
	return { spotifyConnected, source, setSeedSource };
}
