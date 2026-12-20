type Stat = { count: number; totalMs: number; maxMs: number; firstAt: number; lastAt: number };

const enabled = () => process.env.GENERATION_TIMINGS === '1';
const stats = new Map<string, Stat>();

function record(stage: string, startedAt: number, ms: number) {
	const stat = stats.get(stage);
	const endedAt = startedAt + ms;
	if (!stat) {
		stats.set(stage, { count: 1, totalMs: ms, maxMs: ms, firstAt: startedAt, lastAt: endedAt });
		return;
	}
	stat.count++;
	stat.totalMs += ms;
	stat.maxMs = Math.max(stat.maxMs, ms);
	stat.firstAt = Math.min(stat.firstAt, startedAt);
	stat.lastAt = Math.max(stat.lastAt, endedAt);
}

/** Times `fn` under `stage` when GENERATION_TIMINGS=1; otherwise just runs it. */
export async function timed<T>(stage: string, fn: () => Promise<T>): Promise<T> {
	if (!enabled()) return fn();
	const startedAt = performance.now();
	try {
		return await fn();
	} finally {
		record(stage, startedAt, performance.now() - startedAt);
	}
}

/** Records a duration the caller measured, under `stage`, when GENERATION_TIMINGS=1. */
export function recordTiming(stage: string, ms: number) {
	if (enabled()) record(stage, performance.now() - ms, ms);
}

/** Prints every stage timed since the last call, in the order they started, then resets. */
export function printTimings(label: string) {
	if (!enabled() || stats.size === 0) return;

	const seconds = (ms: number) => Number((ms / 1000).toFixed(2));
	const rows = [...stats.entries()]
		.sort(([, a], [, b]) => a.firstAt - b.firstAt)
		.map(([stage, s]) => ({
			stage,
			calls: s.count,
			'span s': seconds(s.lastAt - s.firstAt),
			'sum s': seconds(s.totalMs),
			'avg s': seconds(s.totalMs / s.count),
			'max s': seconds(s.maxMs),
		}));

	console.log(`[Timings] ${label}`);
	console.table(rows);
	stats.clear();
}
