/**
 * Measures how well CLAP genre ranking matches songs with known genres, and how
 * coverage and precision trade off as the confidence margin rises.
 *
 * Usage (after scripts/build-genre-vectors.ts):
 *   npx tsx scripts/test-genre-accuracy.ts
 */

import 'dotenv/config';
import { findAudioPreview } from '../app/lib/audio/preview';
import { embedAudioPreview } from '../app/lib/audio/embed';
import { GENRES, hasGenreVectors, rankGenres } from '../app/lib/genres/vectors';
import { formatApiError } from '../app/lib/utils';

const SONGS: { title: string; artist: string; genres: string[] }[] = [
	{ title: 'Alison', artist: 'Slowdive', genres: ['shoegaze', 'dream pop'] },
	{ title: 'Only Shallow', artist: 'my bloody valentine', genres: ['shoegaze', 'noise rock'] },
	{ title: 'Space Song', artist: 'Beach House', genres: ['dream pop', 'indie pop', 'shoegaze'] },
	{ title: 'Essence', artist: 'Wizkid', genres: ['afrobeats', 'afropop', 'alternative r&b'] },
	{ title: 'Last Last', artist: 'Burna Boy', genres: ['afrobeats', 'afropop'] },
	{ title: 'Water', artist: 'Tyla', genres: ['amapiano', 'afropop', 'afrobeats'] },
	{ title: 'Dior', artist: 'Pop Smoke', genres: ['drill', 'trap', 'hip hop'] },
	{ title: 'Mask Off', artist: 'Future', genres: ['trap', 'hip hop'] },
	{ title: 'SICKO MODE', artist: 'Travis Scott', genres: ['trap', 'hip hop'] },
	{ title: 'N.Y. State of Mind', artist: 'Nas', genres: ['boom bap', 'hip hop', 'conscious hip hop'] },
	{ title: 'Shutdown', artist: 'Skepta', genres: ['grime', 'hip hop'] },
	{ title: 'Tennessee Whiskey', artist: 'Chris Stapleton', genres: ['country', 'americana', 'soul'] },
	{ title: 'Jolene', artist: 'Dolly Parton', genres: ['country'] },
	{ title: 'So What', artist: 'Miles Davis', genres: ['jazz', 'bebop'] },
	{ title: 'Take Five', artist: 'The Dave Brubeck Quartet', genres: ['jazz'] },
	{ title: 'Clair de Lune', artist: 'Claude Debussy', genres: ['classical', 'contemporary classical'] },
	{ title: 'Smells Like Teen Spirit', artist: 'Nirvana', genres: ['grunge', 'alternative rock', 'rock'] },
	{ title: 'Master of Puppets', artist: 'Metallica', genres: ['thrash metal', 'heavy metal'] },
	{ title: 'Strobe', artist: 'deadmau5', genres: ['house', 'edm', 'techno', 'trance'] },
	{ title: 'Windowlicker', artist: 'Aphex Twin', genres: ['idm'] },
	{ title: 'Teardrop', artist: 'Massive Attack', genres: ['trip hop', 'downtempo'] },
	{ title: 'Scary Monsters and Nice Sprites', artist: 'Skrillex', genres: ['dubstep', 'edm'] },
	{ title: 'Levels', artist: 'Avicii', genres: ['edm', 'house', 'dance pop'] },
	{ title: 'Gasolina', artist: 'Daddy Yankee', genres: ['reggaeton', 'latin pop'] },
	{ title: 'Despacito', artist: 'Luis Fonsi', genres: ['reggaeton', 'latin pop'] },
	{ title: 'Obsesión', artist: 'Aventura', genres: ['bachata'] },
	{ title: 'The Girl from Ipanema', artist: 'Stan Getz', genres: ['bossa nova', 'jazz'] },
	{ title: 'One Love', artist: 'Bob Marley', genres: ['reggae'] },
	{ title: 'Skinny Love', artist: 'Bon Iver', genres: ['indie folk', 'folk', 'singer-songwriter'] },
	{ title: 'Ho Hey', artist: 'The Lumineers', genres: ['indie folk', 'folk', 'americana', 'folk rock'] },
	{ title: 'Dynamite', artist: 'BTS', genres: ['k-pop', 'dance pop', 'pop'] },
	{ title: 'Blinding Lights', artist: 'The Weeknd', genres: ['synth-pop', 'pop', 'dance pop', 'synthwave'] },
	{ title: 'Midnight City', artist: 'M83', genres: ['synth-pop', 'electropop', 'dream pop', 'synthwave'] },
	{ title: 'bad guy', artist: 'Billie Eilish', genres: ['pop', 'electropop', 'art pop'] },
	{ title: 'Shape of You', artist: 'Ed Sheeran', genres: ['pop', 'dance pop'] },
	{ title: 'Get Lucky', artist: 'Daft Punk', genres: ['disco', 'funk', 'dance pop', 'house'] },
	{ title: "Ain't No Sunshine", artist: 'Bill Withers', genres: ['soul', 'r&b', 'funk'] },
	{ title: 'Superstition', artist: 'Stevie Wonder', genres: ['funk', 'soul', 'motown'] },
	{ title: 'Pink + White', artist: 'Frank Ocean', genres: ['alternative r&b', 'r&b', 'neo soul'] },
	{ title: 'Halo', artist: 'Beyoncé', genres: ['r&b', 'pop'] },
	{ title: 'Mr. Brightside', artist: 'The Killers', genres: ['indie rock', 'alternative rock', 'rock', 'post-punk'] },
	{ title: 'Basket Case', artist: 'Green Day', genres: ['pop punk', 'punk rock'] },
	{ title: 'Hotel California', artist: 'Eagles', genres: ['classic rock', 'soft rock', 'rock'] },
	{ title: 'Bohemian Rhapsody', artist: 'Queen', genres: ['classic rock', 'rock', 'progressive rock'] },
	{ title: 'Oh Happy Day', artist: 'The Edwin Hawkins Singers', genres: ['gospel'] },
	{ title: 'Way Maker', artist: 'Leeland', genres: ['worship', 'contemporary christian'] },
];

const MARGINS = [0, 0.005, 0.01, 0.02, 0.03, 0.05];
const MIN_SCORES = [0, 0.1, 0.15, 0.2, 0.25, 0.3];

type Result = {
	label: string;
	accepted: Set<string>;
	ranked: ReturnType<typeof rankGenres>;
};

const pct = (n: number, d: number) => (d === 0 ? '  -  ' : `${((100 * n) / d).toFixed(0).padStart(3)}%`);

async function main() {
	if (!hasGenreVectors()) {
		console.log('No genre vectors yet: run scripts/build-genre-vectors.ts first.');
		return;
	}

	const known = new Set(GENRES.map((g) => g.name));
	const results: Result[] = [];

	for (const song of SONGS) {
		const label = `${song.artist} – ${song.title}`;
		const accepted = new Set(song.genres.filter((g) => known.has(g)));
		if (accepted.size === 0) {
			console.log(`- ${label}: none of its genres survived the build, skipped`);
			continue;
		}

		try {
			const preview = await findAudioPreview({ title: song.title, artist: song.artist });
			if (!preview) {
				console.log(`- ${label}: no preview`);
				continue;
			}
			const pair = await embedAudioPreview(preview.url);
			if (!pair?.clap) {
				console.log(`- ${label}: no CLAP vector`);
				continue;
			}

			const ranked = rankGenres(pair.clap);
			results.push({ label, accepted, ranked });

			const top = ranked
				.slice(0, 3)
				.map((g) => `${accepted.has(g.name) ? '*' : ''}${g.name} ${g.score.toFixed(3)}`)
				.join(', ');
			console.log(`${accepted.has(ranked[0].name) ? '✓' : '✗'} ${label}: ${top}`);
		} catch (err) {
			console.log(`- ${label}: ${formatApiError(err)}`);
		}
	}

	const n = results.length;
	const top1 = results.filter((r) => r.accepted.has(r.ranked[0].name)).length;
	const top3 = results.filter((r) => r.ranked.slice(0, 3).some((g) => r.accepted.has(g.name))).length;

	console.log(`\n${n} songs scored. Top-1 ${pct(top1, n)}, top-3 ${pct(top3, n)}`);
	console.log('\nA song keeps its top genre only when it clears both thresholds.');
	console.log('cells: coverage (songs that keep a genre) / precision (kept genres that are right)\n');
	console.log(`min score \\ margin  ${MARGINS.map((m) => m.toFixed(3).padStart(11)).join('')}`);

	for (const minScore of MIN_SCORES) {
		const cells = MARGINS.map((margin) => {
			const kept = results.filter(
				(r) => r.ranked[0].score >= minScore && r.ranked[0].score - r.ranked[1].score >= margin,
			);
			const right = kept.filter((r) => r.accepted.has(r.ranked[0].name)).length;
			return `${pct(kept.length, n)}/${pct(right, kept.length)}`.padStart(11);
		});
		console.log(`${minScore.toFixed(2).padStart(9)}          ${cells.join('')}`);
	}
}

main().catch((err) => {
	console.error(formatApiError(err));
	process.exit(1);
});
