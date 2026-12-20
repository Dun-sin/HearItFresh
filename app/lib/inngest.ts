import axios from 'axios';
import {
	normalizeOutput,
	normalizeStatus,
	PlaylistOutput,
} from './utils';

const getInngestV2BaseUrl = () => {
	return process.env.NODE_ENV === 'production' && !process.env.INNGEST_DEV
		? 'https://api.inngest.com/v2'
		: 'http://localhost:8288/api/v2';
};

const inngestGet = async (url: string, errorMessage: string) => {
	try {
		const { data } = await axios.get(url, {
			headers: {
				Authorization: `Bearer ${process.env.INNGEST_SIGNING_KEY}`,
			},
		});
		return data;
	} catch (err) {
		if (axios.isAxiosError(err) && err.response) {
			// a run that just started isn't queryable yet; pollers treat that as running
			const log = err.response.status === 404 ? console.warn : console.error;
			log(`[inngest] GET ${url} failed (${err.response.status}):`, err.response.data);
			throw new Error(`${errorMessage}: ${err.response.status}`);
		}
		throw err;
	}
};

export type InngestRunStatus =
	| 'Pending'
	| 'Running'
	| 'Scheduled'
	| 'Completed'
	| 'Cancelled'
	| 'Failed';

export type InngestTraceSpan = {
	id?: string;
	status?: string;
	output?: unknown;
	input?: unknown;
	error?: unknown;
	errorMessage?: unknown;
	[key: string]: unknown;
};

export type InngestRun = {
	runId?: string;
	run_id?: string;
	id?: string;
	status?: string;
	output?: unknown;
	rootSpan?: InngestTraceSpan;
	errorMessage?: unknown;
	[key: string]: unknown;
};

export type NormalizedInngestRun = {
	runId: string | null;
	status: InngestRunStatus | null;
	output: PlaylistOutput | null;
	raw: InngestRun;
};

const TERMINAL_STATUSES: InngestRunStatus[] = [
	'Completed',
	'Failed',
	'Cancelled',
];
const ACTIVE_STATUSES: InngestRunStatus[] = ['Running', 'Scheduled', 'Pending'];

/**
 * Normalizes the v2 API run object into the app's canonical shape at the
 * adapter boundary so callers never re-implement status/output mapping.
 *
 * Supports both the flat event-runs response (`{ run_id, status, output }`)
 * and the trace response wrapper (`{ runId, rootSpan }`), where the actual
 * run identifier lives on the wrapper and status/output live on `rootSpan`.
 */
export function normalizeRun(
	run: InngestRun | null | undefined,
): NormalizedInngestRun {
	if (!run) {
		return { runId: null, status: null, output: null, raw: {} as InngestRun };
	}

	const source: InngestRun = run.rootSpan ?? run;

	const runId = run.runId ?? run.run_id ?? run.id ?? null;
	const status = (normalizeStatus(source.status) as InngestRunStatus) ?? null;
	const output = normalizeOutput(source.output);

	return { runId, status, output, raw: run };
}

const messageOf = (value: unknown, depth = 0): string | null => {
	if (!value || depth > 3) return null;
	if (typeof value === 'string') {
		try {
			return messageOf(JSON.parse(value), depth + 1);
		} catch {
			return null;
		}
	}
	if (typeof value !== 'object') return null;

	const record = value as Record<string, unknown>;
	if (typeof record.errorMessage === 'string' && record.errorMessage) {
		return record.errorMessage;
	}
	const error = record.error as { message?: unknown } | undefined;
	if (error && typeof error.message === 'string' && error.message) {
		return error.message;
	}
	if (typeof record.message === 'string' && record.message) {
		return record.message;
	}
	return messageOf(record.output, depth + 1);
};

export function extractRunErrorMessage(
	raw: InngestRun | null | undefined,
): string | null {
	if (!raw) return null;
	return messageOf(raw) ?? messageOf(raw.rootSpan);
}

/**
 * The status a poller can act on: terminal statuses pass through, a Completed
 * run without its output yet and anything unrecognised read as Running.
 */
export function pollableStatus(
	status: InngestRunStatus | null,
	output: PlaylistOutput | null,
): InngestRunStatus {
	if (status === 'Failed' || status === 'Cancelled') return status;
	if (status === 'Completed') return output ? 'Completed' : 'Running';
	if (status === 'Pending' || status === 'Scheduled') return status;
	return 'Running';
}

/**
 * Returns the canonical active status of a run, or false for terminal/null runs.
 * Active statuses are `Running`, `Scheduled`, and `Pending`.
 */
export function isRunActive(run: InngestRun | null | undefined): boolean {
	const { status } = normalizeRun(run);
	return status !== null && ACTIVE_STATUSES.includes(status);
}

export function selectCurrentRun(runs: InngestRun[]): InngestRun | null {
	if (!runs || runs.length === 0) return null;

	const terminalRun = runs.find((run) => {
		const status = normalizeStatus(run.status);
		return TERMINAL_STATUSES.includes(status as InngestRunStatus);
	});

	const activeRun = runs.find((run) => {
		const status = normalizeStatus(run.status);
		return ACTIVE_STATUSES.includes(status as InngestRunStatus);
	});

	return terminalRun ?? activeRun ?? runs[0] ?? null;
}

export const getCurrentRunForEvent = async (
	eventId: string,
): Promise<InngestRun | null> => {
	const runs = await getInngestEventRuns(eventId);
	const run = selectCurrentRun(runs);
	const runId = run?.run_id ?? run?.id;
	const status = normalizeStatus(run?.status);

	if (!runId) return run;
	if (run?.output) return run;

	const isTerminal = TERMINAL_STATUSES.includes(status as InngestRunStatus);
	if (!isTerminal) return run;

	try {
		return (await getInngestRunStatus(runId)) ?? run;
	} catch {
		return run;
	}
};

export const getInngestRunStatus = async (
	runId: string,
): Promise<InngestRun | null> => {
	const baseUrl = getInngestV2BaseUrl();
	try {
		const json = await inngestGet(
			`${baseUrl}/runs/${runId}`,
			'Failed to fetch run status',
		);
		return ((json?.data ?? json) as InngestRun) ?? null;
	} catch {
		const json = await inngestGet(
			`${baseUrl}/runs/${runId}/trace?include_output=true`,
			'Failed to fetch run status',
		);
		return (json.data as InngestRun) ?? null;
	}
};

export const getInngestEventRuns = async (
	eventId: string,
): Promise<InngestRun[]> => {
	const baseUrl = getInngestV2BaseUrl();

	const json = await inngestGet(
		`${baseUrl}/events/${eventId}/runs?includeOutput=true`,
		'Failed to fetch event runs',
	);

	if (Array.isArray(json.data)) {
		return json.data as InngestRun[];
	}

	if (Array.isArray(json.data?.runs)) {
		return json.data.runs as InngestRun[];
	}

	if (Array.isArray(json.runs)) {
		return json.runs as InngestRun[];
	}

	return [];
};
