/**
 * The agent benchmark's results: one JSON file a run, `<out>/<arm>/<task>-<n>.json`,
 * at most `MAX_RUNS` a task and arm in one `--out` folder; the tasks an arm
 * could not run, in `<out>/<arm>/skipped.jsonl`; and the report over them.
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Tokens } from "./stream.ts";
import { ARMS, type Arm, missedIn, type Task, taskById } from "./tasks.ts";

/**
 * At most this many runs a task and arm until the owner has seen numbers (the
 * plan). Counted per `--out` folder: another folder starts again at 1.
 */
export const MAX_RUNS = 3;

export interface PageCheck {
	ok: boolean;
	detail: string;
}

export interface RunRecord {
	task: string;
	arm: Arm;
	/** 1 to MAX_RUNS. */
	run: number;
	/** ISO time of the start. */
	at: string;
	/** The model the session reported (or, by hand, the one used). */
	model: string;
	effort?: string;
	/** The command line, the token left out (it is in the environment only). */
	command?: string[];
	/** Variables set for the child (`PINNED_ENV`), and those left out of its environment, by name. */
	env?: { pinned: Record<string, string>; dropped: string[] };
	claudeVersion?: string;
	exitCode?: number;
	/** The run's tab-mcp tools at its start (init's `tools`). */
	initTools?: string[];
	/** From the harness's start of the process to its end. */
	wallMs: number | null;
	/** The session's own duration, as Claude Code counts it. */
	durationMs?: number | null;
	/** Time in the model's API, as Claude Code counts it. */
	apiMs: number | null;
	/**
	 * Time outside the model: the session's duration minus the API's time
	 * (tools, the page, the extension, the relay, Claude Code itself).
	 */
	outsideMs: number | null;
	turns: number | null;
	toolCalls: number | null;
	tools?: string[];
	/** Calls whose result was an error. */
	toolErrors: number | null;
	toolErrorTexts?: { tool: string; text: string }[];
	/** Calls refused for want of permission. */
	denied: number | null;
	/**
	 * Calls outside the arm: the other arm's tools, or not tab-mcp's. Most
	 * are refused ("No such tool available") and run nothing: only those that
	 * ran fail the run (`offArmRan`); the report counts all as tries.
	 */
	offArm?: string[];
	/** Questions in the side panel the harness answered ("Allow", once each). */
	questions?: number;
	tokens: Tokens | null;
	costUsd: number | null;
	answer: string;
	page?: PageCheck;
	/** Answer patterns the answer did not match. */
	missed: string[];
	ok: boolean;
	/** Why the run failed apart from the checks (a crash, a timeout). */
	error?: string;
	/** Claude in Chrome: whether it was a new session with nothing before. */
	freshSession?: boolean;
	/**
	 * Claude in Chrome, run by the harness: the calls that only opened,
	 * listed or closed its tabs, chose the browser or first loaded the start
	 * page (the harness does that for the other arms), left out of
	 * `toolCalls`; turns, tokens and times still include them. Its presence
	 * marks a run by the harness, not by hand.
	 */
	setupCalls?: number;
	/**
	 * Claude in Chrome's actions by kind (setup, read, act, script, navigate,
	 * wait), a batch's items each.
	 */
	toolKinds?: Record<string, number>;
	/**
	 * Claude in Chrome: the sessions around the run, not counted in it (the
	 * reset before, the check and the closing of the tabs after).
	 */
	helpers?: {
		costUsd: number | null;
		/** Whether the task's state was reset before the run (`Task.reset`). */
		reset: boolean;
		/** Whether the check session closed the run's tab. */
		closed: boolean;
		error?: string;
	};
	notes?: string;
}

/** A task an arm could not run: no model ran, no run counted. */
export interface Skip {
	task: string;
	arm: Arm;
	at: string;
	reason: string;
}

export const recordPath = (
	out: string,
	arm: Arm,
	task: string,
	run: number,
): string => join(out, arm, `${task}-${run}.json`);

/** The next free run number of `task` in `arm`, or `undefined` once MAX_RUNS are there. */
export function nextRun(
	out: string,
	arm: Arm,
	task: string,
): number | undefined {
	for (let run = 1; run <= MAX_RUNS; run++)
		if (!existsSync(recordPath(out, arm, task, run))) return run;
	return undefined;
}

export async function saveRecord(
	out: string,
	record: RunRecord,
): Promise<string> {
	mkdirSync(join(out, record.arm), { recursive: true });
	const path = recordPath(out, record.arm, record.task, record.run);
	if (existsSync(path)) throw new Error(`${path} is there already`);
	await Bun.write(path, `${JSON.stringify(record, null, "\t")}\n`);
	return path;
}

export function saveSkip(out: string, skip: Skip): void {
	mkdirSync(join(out, skip.arm), { recursive: true });
	appendFileSync(
		join(out, skip.arm, "skipped.jsonl"),
		`${JSON.stringify(skip)}\n`,
	);
}

/** A refused call of a tool the session does not have (`--disallowedTools`). */
const NO_SUCH_TOOL = /No such tool available/;

/**
 * The calls outside the arm that ran: `offArm` without those refused as
 * "No such tool available", which ran nothing and so changed nothing.
 */
export function offArmRan(
	record: Pick<RunRecord, "offArm" | "toolErrorTexts">,
): string[] {
	const refused = (record.toolErrorTexts ?? [])
		.filter((e) => NO_SUCH_TOOL.test(e.text))
		.map((e) => e.tool);
	return (record.offArm ?? []).filter((tool) => {
		const i = refused.indexOf(tool);
		if (i === -1) return true;
		refused.splice(i, 1);
		return false;
	});
}

/**
 * Whether the run did the task: no failure, every check passed, no call
 * outside the arm that ran (a refused try is only counted, in the report).
 */
export function succeeded(
	task: Task,
	record: Pick<
		RunRecord,
		"page" | "missed" | "offArm" | "toolErrorTexts" | "error"
	>,
): boolean {
	return (
		record.error === undefined &&
		(task.check.page === undefined || record.page?.ok === true) &&
		record.missed.length === 0 &&
		offArmRan(record).length === 0
	);
}

/**
 * A record scored again by today's checks (answer patterns, the off-arm
 * rule, a page check's `recheck` of the recorded detail), so that the
 * report of older records follows a fix of a check. A page check without
 * a `recheck` stays as recorded; an unknown task's record too.
 */
export function rescore(record: RunRecord): RunRecord {
	let task: Task;
	try {
		task = taskById(record.task);
	} catch {
		return record;
	}
	const missed = missedIn(task, record.answer);
	const again =
		record.page && task.check.recheck
			? task.check.recheck(record.page.detail)
			: undefined;
	const page =
		record.page && again !== undefined
			? { ...record.page, ok: again }
			: record.page;
	const scored = { ...record, missed, ...(page ? { page } : {}) };
	return { ...scored, ok: succeeded(task, scored) };
}

/** What the Claude in Chrome arm's file holds before the session's numbers are filled in. */
export function chromeTemplate(task: Task): Record<string, unknown> {
	return {
		task: task.id,
		arm: "chrome",
		model: "",
		freshSession: null,
		wallMs: null,
		apiMs: null,
		turns: null,
		toolCalls: null,
		toolErrors: null,
		denied: null,
		tokens: null,
		costUsd: null,
		answer: "",
		...(task.check.page === undefined
			? {}
			: { page: { ok: false, detail: "(the check's result here)" } }),
		notes: "",
	};
}

const nullableNumber = (value: unknown, name: string): number | null => {
	if (value === null || value === undefined) return null;
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
		throw new Error(`${name} must be a number of 0 or more, or null`);
	return value;
};

function tokensOf(value: unknown): Tokens | null {
	if (value === null || value === undefined) return null;
	const t = value as Record<string, unknown>;
	const keys = ["input", "cacheCreation", "cacheRead", "output"] as const;
	if (
		typeof value !== "object" ||
		!keys.every(
			(k) =>
				typeof t[k] === "number" &&
				Number.isFinite(t[k]) &&
				(t[k] as number) >= 0,
		)
	)
		throw new Error(
			"tokens must be null or { input, cacheCreation, cacheRead, output }, each a number of 0 or more",
		);
	return {
		input: t["input"] as number,
		cacheCreation: t["cacheCreation"] as number,
		cacheRead: t["cacheRead"] as number,
		output: t["output"] as number,
	};
}

/**
 * A Claude in Chrome run as filled in (`chromeTemplate`), checked and
 * completed: its run number, the answer patterns, success.
 */
export function chromeRecord(
	filled: Record<string, unknown>,
	out: string,
	now = new Date(),
): RunRecord {
	if (filled["arm"] !== "chrome")
		throw new Error(
			'only the Claude in Chrome arm is recorded by hand ("arm": "chrome")',
		);
	const task = taskById(String(filled["task"]));
	const run = nextRun(out, "chrome", task.id);
	if (run === undefined)
		throw new Error(
			`${task.id} has ${MAX_RUNS} Claude in Chrome runs already (at most ${MAX_RUNS} a task and arm)`,
		);
	if (typeof filled["model"] !== "string" || filled["model"].trim() === "")
		throw new Error("model must name the model the session ran on");
	if (typeof filled["freshSession"] !== "boolean")
		throw new Error(
			"freshSession must say whether the session was new, with nothing before the prompt",
		);
	if (typeof filled["answer"] !== "string")
		throw new Error("answer must be the final answer's text");
	const page = filled["page"] as PageCheck | undefined;
	if (
		task.check.page !== undefined &&
		(typeof page?.ok !== "boolean" || typeof page.detail !== "string")
	)
		throw new Error(
			"page must be the page check's result, { ok: boolean, detail: string }",
		);
	const wallMs = nullableNumber(filled["wallMs"], "wallMs");
	const apiMs = nullableNumber(filled["apiMs"], "apiMs");
	const record: RunRecord = {
		task: task.id,
		arm: "chrome",
		run,
		at: typeof filled["at"] === "string" ? filled["at"] : now.toISOString(),
		model: filled["model"],
		freshSession: filled["freshSession"],
		wallMs,
		apiMs,
		outsideMs: wallMs !== null && apiMs !== null ? wallMs - apiMs : null,
		turns: nullableNumber(filled["turns"], "turns"),
		toolCalls: nullableNumber(filled["toolCalls"], "toolCalls"),
		toolErrors: nullableNumber(filled["toolErrors"], "toolErrors"),
		denied: nullableNumber(filled["denied"], "denied"),
		tokens: tokensOf(filled["tokens"]),
		costUsd: nullableNumber(filled["costUsd"], "costUsd"),
		answer: filled["answer"],
		...(task.check.page === undefined || page === undefined ? {} : { page }),
		missed: missedIn(task, filled["answer"]),
		ok: false,
		...(typeof filled["notes"] === "string" && filled["notes"] !== ""
			? { notes: filled["notes"] }
			: {}),
	};
	record.ok = succeeded(task, record);
	return record;
}

/** Every run in `out`. */
export async function loadRecords(out: string): Promise<RunRecord[]> {
	const records: RunRecord[] = [];
	for (const arm of ARMS) {
		const dir = join(out, arm);
		if (!existsSync(dir)) continue;
		for (const name of readdirSync(dir).sort())
			if (/^[a-z0-9-]+-\d+\.json$/.test(name))
				records.push(await Bun.file(join(dir, name)).json());
	}
	return records;
}

/** Every skip in `out`. */
export async function loadSkips(out: string): Promise<Skip[]> {
	const skips: Skip[] = [];
	for (const arm of ARMS) {
		const file = Bun.file(join(out, arm, "skipped.jsonl"));
		if (!(await file.exists())) continue;
		for (const line of (await file.text()).split("\n"))
			if (line.trim() !== "") skips.push(JSON.parse(line));
	}
	return skips;
}

const median = (values: number[]): number | undefined => {
	if (values.length === 0) return undefined;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1
		? sorted[mid]
		: ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
};

const known = (values: (number | null | undefined)[]): number[] =>
	values.filter(
		(v): v is number => typeof v === "number" && Number.isFinite(v),
	);

const show = (value: number | undefined): string =>
	value === undefined ? "-" : Math.round(value).toLocaleString("en-US");

/** Failed and refused calls; unknown when neither was counted. */
const errorsOf = (r: RunRecord): number | null =>
	r.toolErrors === null && r.denied === null
		? null
		: (r.toolErrors ?? 0) + (r.denied ?? 0);

/** A markdown table: per task and arm, the successes and the medians; then the skips. */
export function report(records: RunRecord[], skips: Skip[] = []): string {
	const rows = [
		"| Task | Arm | Runs | Right | Wall s | Outside model s | Turns | Tool calls | Errors | Off-arm tries | Input tokens | Output tokens |",
		"| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
	];
	const groups = new Map<string, RunRecord[]>();
	for (const record of records.map(rescore)) {
		// Runs by hand count every call: a row of their own.
		const arm =
			record.arm === "chrome" && record.setupCalls === undefined
				? "chrome (by hand)"
				: record.arm;
		const key = `${record.task}\u0000${arm}`;
		groups.set(key, [...(groups.get(key) ?? []), record]);
	}
	for (const [key, runs] of [...groups].sort(([a], [b]) =>
		a.localeCompare(b),
	)) {
		const [task, arm] = key.split("\u0000");
		const seconds = (values: (number | null)[]) => {
			const m = median(known(values));
			return m === undefined ? undefined : m / 1000;
		};
		const input = runs.map((r) =>
			r.tokens
				? r.tokens.input + r.tokens.cacheCreation + r.tokens.cacheRead
				: null,
		);
		rows.push(
			`| ${task} | ${arm} | ${runs.length} | ${runs.filter((r) => r.ok).length} | ${show(seconds(runs.map((r) => r.wallMs)))} | ${show(seconds(runs.map((r) => r.outsideMs)))} | ${show(median(known(runs.map((r) => r.turns))))} | ${show(median(known(runs.map((r) => r.toolCalls))))} | ${show(median(known(runs.map(errorsOf))))} | ${runs.reduce((n, r) => n + (r.offArm?.length ?? 0), 0)} | ${show(median(known(input)))} | ${show(median(known(runs.map((r) => r.tokens?.output))))} |`,
		);
	}
	const skipped = [
		...new Map(skips.map((s) => [`${s.task} ${s.arm}`, s])).values(),
	]
		.sort((a, b) => `${a.task} ${a.arm}`.localeCompare(`${b.task} ${b.arm}`))
		.map((s) => `- ${s.task} (${s.arm}): ${s.reason}`);
	return `${rows.join("\n")}\n\nMedians over the runs ("-": not known), scored by today's checks; "Errors" counts failed and refused tool calls; "Off-arm tries": calls of tools outside the arm over all runs, most refused as not there (only one that ran fails its run); input tokens include the cached ones. Claude in Chrome's tool calls leave out those that only open, list or close its own tabs, choose the browser or first load the start page (\`setupCalls\` in its records), which the harness does for the other arms; its turns, tokens and times include them. It runs in the owner's profile, with its cache and cookies (only the task's own state is reset), where the other arms start with the site's data cleared. "chrome (by hand)": runs recorded with \`record\`, every call counted.\n${skipped.length > 0 ? `\nNot run (the last reason each):\n\n${skipped.join("\n")}\n` : ""}`;
}
