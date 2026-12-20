/**
 * Builds app/lib/genres/clapGenres.json: the genre list songs are classified
 * against, as CLAP text vectors.
 *
 * A candidate genre is kept only if iTunes genre search returns enough real
 * artists for it, so every stored genre can also be explored.
 *
 * Usage (needs the /embed-text endpoint deployed):
 *   npx tsx scripts/build-genre-vectors.ts
 *   npx tsx scripts/build-genre-vectors.ts --skip-itunes   # re-embed the current list
 */

import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { embedClapTexts } from '../app/lib/audio/embed';
import { getGenreArtists } from '../app/lib/genres/itunes';
import { isItunesBlocked } from '../app/lib/itunesGate';
import {
	CLAP_GENRE_MODEL,
	GENRE_PROMPT,
	type GenreVectorsFile,
} from '../app/lib/genres/vectors';
import { formatApiError, sleep } from '../app/lib/utils';

const OUTPUT = join(__dirname, '../app/lib/genres/clapGenres.json');
const MIN_ITUNES_ARTISTS = 15;
// iTunes allows roughly 20 searches a minute
const ITUNES_SPACING_MS = 3_200;

const CANDIDATES: Record<string, string[]> = {
	pop: [
		'pop', 'dance pop', 'synth-pop', 'electropop', 'indie pop', 'dream pop',
		'bedroom pop', 'art pop', 'k-pop', 'j-pop', 'c-pop', 'power pop',
		'hyperpop', 'city pop', 'latin pop', 'chamber pop', 'baroque pop',
	],
	rock: [
		'rock', 'indie rock', 'alternative rock', 'classic rock', 'hard rock',
		'punk rock', 'pop punk', 'post-punk', 'emo', 'grunge', 'garage rock',
		'psychedelic rock', 'progressive rock', 'shoegaze', 'post-rock',
		'math rock', 'surf rock', 'britpop', 'soft rock', 'folk rock',
		'blues rock', 'stoner rock', 'noise rock', 'southern rock',
	],
	metal: [
		'heavy metal', 'metalcore', 'death metal', 'black metal', 'doom metal',
		'thrash metal', 'nu metal', 'progressive metal', 'power metal', 'djent',
	],
	'hip hop': [
		'hip hop', 'trap', 'drill', 'uk drill', 'boom bap', 'conscious hip hop',
		'gangsta rap', 'cloud rap', 'lo-fi hip hop', 'grime', 'phonk', 'emo rap',
		'jazz rap',
	],
	'r&b': [
		'r&b', 'alternative r&b', 'neo soul', 'soul', 'funk', 'motown',
		'quiet storm', 'new jack swing', 'disco', 'gospel',
	],
	electronic: [
		'house', 'deep house', 'tech house', 'techno', 'trance', 'dubstep',
		'drum and bass', 'edm', 'electro', 'ambient', 'idm', 'downtempo',
		'trip hop', 'chillwave', 'synthwave', 'vaporwave', 'uk garage',
		'breakbeat', 'hardstyle', 'future bass',
	],
	african: [
		'afrobeats', 'afrobeat', 'afropop', 'amapiano', 'highlife', 'afro house',
		'bongo flava', 'gqom', 'alte', 'juju',
	],
	'latin & caribbean': [
		'reggaeton', 'latin trap', 'bachata', 'salsa', 'cumbia', 'merengue',
		'bossa nova', 'samba', 'mpb', 'regional mexican', 'corridos', 'tango',
		'reggae', 'dancehall', 'dub', 'soca', 'ska',
	],
	'folk & country': [
		'folk', 'indie folk', 'americana', 'country', 'alt-country', 'bluegrass',
		'singer-songwriter', 'acoustic', 'celtic',
	],
	'jazz, blues & classical': [
		'jazz', 'smooth jazz', 'bebop', 'jazz fusion', 'vocal jazz', 'swing',
		'blues', 'delta blues', 'classical', 'opera', 'contemporary classical',
		'film score', 'lounge',
	],
	world: ['bollywood', 'bhangra', 'flamenco', 'fado', 'chanson'],
	christian: ['worship', 'contemporary christian'],
};

async function validateWithItunes(
	candidates: { name: string; family: string }[],
) {
	const kept: typeof candidates = [];

	for (const [i, candidate] of candidates.entries()) {
		try {
			while (isItunesBlocked()) await sleep(5_000);
			let artists = await getGenreArtists(candidate.name);
			while (isItunesBlocked()) {
				await sleep(5_000);
				if (!isItunesBlocked()) artists = await getGenreArtists(candidate.name);
			}
			const ok = artists.length >= MIN_ITUNES_ARTISTS;
			console.log(
				`${ok ? '✓' : '✗'} ${candidate.name}: ${artists.length} artists` +
					(ok ? ` (${artists.slice(0, 4).join(', ')})` : ''),
			);
			if (ok) kept.push(candidate);
		} catch (err) {
			console.log(`✗ ${candidate.name}: iTunes failed, ${formatApiError(err)}`);
		}
		if (i < candidates.length - 1) await sleep(ITUNES_SPACING_MS);
	}

	return kept;
}

function currentGenres() {
	const file = JSON.parse(readFileSync(OUTPUT, 'utf8')) as GenreVectorsFile;
	return file.genres.map(({ name, family }) => ({ name, family }));
}

async function main() {
	const skipItunes = process.argv.includes('--skip-itunes');
	const candidates = Object.entries(CANDIDATES).flatMap(([family, names]) =>
		names.map((name) => ({ name, family })),
	);

	const genres = skipItunes
		? currentGenres()
		: await validateWithItunes(candidates);

	if (!skipItunes) {
		console.log(`\nKept ${genres.length}/${candidates.length} genres`);
	}

	const vectors = await embedClapTexts(
		genres.map(({ name }) => GENRE_PROMPT.replace('{genre}', name)),
	);

	const previous = (() => {
		try {
			return JSON.parse(readFileSync(OUTPUT, 'utf8')) as GenreVectorsFile;
		} catch {
			return null;
		}
	})();

	const file: GenreVectorsFile = {
		version: (previous?.version ?? 0) + 1,
		model: CLAP_GENRE_MODEL,
		prompt: GENRE_PROMPT,
		genres: genres.map((genre, i) => ({
			...genre,
			vector: vectors[i].map((v) => Math.round(v * 1e5) / 1e5),
		})),
	};

	writeFileSync(OUTPUT, `${JSON.stringify(file)}\n`);
	console.log(`Wrote ${file.genres.length} genres (version ${file.version}) to ${OUTPUT}`);
}

main().catch((err) => {
	console.error(formatApiError(err));
	process.exit(1);
});
