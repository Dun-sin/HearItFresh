import axios from 'axios';
import SpotifyWebApi from "spotify-web-api-node";

const EXPIRY_BUFFER_MS = 60 * 1000;

const spotifyApi = new SpotifyWebApi({
	clientId: process.env.SPOTIFY_CLIENT_ID,
	clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
	redirectUri: process.env.REDIRECT_URL,
});

let catalogToken: { token: string; expiresAt: number } | null = null;
let inFlight: Promise<string> | null = null;

async function fetchCatalogToken(): Promise<string> {
	const { data } = await axios.post(
		'https://accounts.spotify.com/api/token',
		new URLSearchParams({ grant_type: 'client_credentials' }),
		{
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				Authorization:
					'Basic ' +
					Buffer.from(
						`${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`,
					).toString('base64'),
			},
		},
	);
	catalogToken = {
		token: data.access_token,
		expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 - EXPIRY_BUFFER_MS,
	};
	return data.access_token;
}

/** The shared client only ever holds an app (client-credentials) token: catalog reads, never user data. */
export async function ensureCatalogAuth(): Promise<void> {
	let token = catalogToken && Date.now() < catalogToken.expiresAt ? catalogToken.token : null;
	if (!token) {
		inFlight ??= fetchCatalogToken().finally(() => {
			inFlight = null;
		});
		token = await inFlight;
	}
	spotifyApi.setAccessToken(token);
}

export default spotifyApi;
