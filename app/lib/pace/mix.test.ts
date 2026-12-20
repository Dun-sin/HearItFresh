import { describe, expect, it } from 'vitest';
import { paceOf, type AudioFeatures } from './mix';

const features = (overrides: Partial<AudioFeatures>): AudioFeatures => ({
	tempo: 120,
	energy: 0.5,
	danceability: 0.5,
	valence: 0.5,
	acousticness: 0.1,
	instrumentalness: 0,
	liveness: 0.1,
	loudness: -6,
	speechiness: 0.05,
	key: 0,
	mode: 1,
	...overrides,
});

describe('paceOf', () => {
	it('calls a heavy, dark song fast on energy and tempo, whatever its mood', () => {
		expect(paceOf(features({ tempo: 113, energy: 0.98, danceability: 0.48, valence: 0.1 }))).toBe('fast');
		expect(paceOf(features({ tempo: 150, energy: 0.4, danceability: 0.7, valence: 0.9 }))).toBe('slow');
	});
});
