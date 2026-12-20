type Pending<K, V> = {
	key: K;
	resolve: (value: V) => void;
	reject: (reason: unknown) => void;
};

/**
 * Collects keys requested close together and resolves them with one `run`
 * call; `run` returns one value per key, in the same order.
 */
export function createBatcher<K, V>(
	run: (keys: K[]) => Promise<V[]>,
	{ maxSize, waitMs }: { maxSize: number; waitMs: number },
): (key: K) => Promise<V> {
	let pending: Pending<K, V>[] = [];
	let timer: ReturnType<typeof setTimeout> | undefined;

	const flush = () => {
		clearTimeout(timer);
		timer = undefined;
		const batch = pending;
		pending = [];
		if (batch.length === 0) return;

		run(batch.map((item) => item.key)).then(
			(values) => {
				batch.forEach((item, i) => {
					if (i < values.length) item.resolve(values[i]);
					else item.reject(new Error(`Batch returned ${values.length} of ${batch.length} results`));
				});
			},
			(err) => batch.forEach((item) => item.reject(err)),
		);
	};

	return (key) =>
		new Promise<V>((resolve, reject) => {
			pending.push({ key, resolve, reject });
			if (pending.length >= maxSize) flush();
			else timer ??= setTimeout(flush, waitMs);
		});
}
