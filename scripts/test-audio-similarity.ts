/**
 * Quick prototype harness to test 30s preview resolution + MERT & CLAP audio
 * similarity (including vocal intensity comparisons).
 *
 * Usage:
 *   1. Start the local audio embedding server:
 *        python scripts/audio-embed-server.py
 *   2. Run this script:
 *        AUDIO_EMBEDDING_URL=http://127.0.0.1:8100 npx tsx scripts/test-audio-similarity.ts
 */

import { findAudioPreview } from '../app/lib/audio/preview';
import { embedAudioPreview, isAudioEmbeddingEnabled } from '../app/lib/audio/embed';
import { scoreAudioAgainstSeeds } from '../app/lib/audio/similarity';
import { calculateCosineSimilarity } from '../app/lib/utils';

const SAMPLE_TRACKS = [
	{ title: 'Colour Me In', artist: 'VUKOVI', group: 'alt-rock' },
	{ title: 'Planet', artist: 'BTS', group: 'kpop' },
	{ title: "It's a Fluke", artist: 'Tiago Iorc', group: 'acoustic-pop' },
	{ title: 'Degradation', artist: 'RØRY', group: 'alt-rock' },
	{ title: 'Moat', artist: 'VOILÀ', group: 'pop-rock' },
];

async function main() {
	console.log(`Audio embedding server enabled: ${isAudioEmbeddingEnabled()}`);

	const embedded: Array<{
		label: string;
		group: string;
		previewSource: string;
		pair: Awaited<ReturnType<typeof embedAudioPreview>>;
	}> = [];

	for (const track of SAMPLE_TRACKS) {
		const preview = await findAudioPreview({
			title: track.title,
			artist: track.artist,
		});

		if (!preview) {
			console.log(`✗ No preview found for "${track.title}" — ${track.artist}`);
			continue;
		}

		console.log(`✓ Preview (${preview.source}): "${track.title}" — ${track.artist}`);
		const pair = await embedAudioPreview(preview.url);
		embedded.push({
			label: `${track.artist} - ${track.title}`,
			group: track.group,
			previewSource: preview.source,
			pair,
		});
	}

	if (!isAudioEmbeddingEnabled()) {
		console.log('\nSet AUDIO_EMBEDDING_URL=http://127.0.0.1:8100 to compute MERT + CLAP similarity.');
		return;
	}

	const valid = embedded.filter((e) => e.pair);
	console.log('\nPairwise similarity (MERT calibrated / CLAP / Combined):');
	for (let i = 0; i < valid.length; i++) {
		for (let j = i + 1; j < valid.length; j++) {
			const a = valid[i];
			const b = valid[j];
			const score = scoreAudioAgainstSeeds(b.pair!, [a.pair!]);
			const rawMert =
				a.pair?.mert && b.pair?.mert
					? calculateCosineSimilarity(a.pair.mert, b.pair.mert).toFixed(3)
					: 'n/a';
			console.log(
				`  [${a.group} vs ${b.group}] ${a.label}  <->  ${b.label}\n` +
					`    rawMERT=${rawMert}  calMERT=${score.mertScore?.toFixed(3) ?? 'n/a'}  CLAP=${score.clapScore?.toFixed(3) ?? 'n/a'}  combined=${score.audioScore?.toFixed(3) ?? 'n/a'}`,
			);
		}
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
