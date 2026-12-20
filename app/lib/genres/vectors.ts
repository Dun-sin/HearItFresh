import { calculateCosineSimilarity } from '../utils';
import file from './clapGenres.json';

export const CLAP_GENRE_MODEL = 'laion/larger_clap_music_and_speech';
export const GENRE_PROMPT = 'This audio is a {genre} song.';

export type GenreVector = { name: string; family: string; vector: number[] };

export type GenreVectorsFile = {
	version: number;
	model: string;
	prompt: string;
	genres: GenreVector[];
};

export type GenreScore = { name: string; family: string; score: number };

const genreFile = file as GenreVectorsFile;

export const GENRES_VERSION = genreFile.version;
export const GENRES: readonly GenreVector[] = genreFile.genres;

export const GENRE_MIN_SCORE = 0.25;

export const hasGenreVectors = () => GENRES.length > 0;

/** Every genre scored against a song's CLAP audio vector, best first. */
export function rankGenres(clap: number[]): GenreScore[] {
	return GENRES.map(({ name, family, vector }) => ({
		name,
		family,
		score: calculateCosineSimilarity(clap, vector),
	})).sort((a, b) => b.score - a.score);
}
