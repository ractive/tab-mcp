/**
 * The agent benchmark's results: one JSON file a run, `<out>/<arm>/<task>-<n>.json`,
 * at most `MAX_RUNS` a task and arm; and the report over them.
 */

import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Tokens } from "./stream.ts";
import { ARMS, type Arm, missedIn, type Task, taskById } from "./tasks.ts";

/** At most this many runs a task and arm until the owner has seen numbers (the plan). */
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
	/** The model asked for (`--model`) and the one the session reported. */
	model: string;
	effort?: string;
	/** The command line, the token left out (it is in the environment only). */
	command?: string[];
	claudeVersion?: string;
	exitCode?: number;
	wallMs: number | null;
	/** Time in the model's API, as Claude Code counts it. */
	apiMs: number | null;
	/** Wall time outside the model: tools, the page, the extension, the relay. */
	outsideMs: number | null;
	turns: number | null;
	toolCalls: number | null;
	tools?: string[];
	/** Calls whose result was an error. */
	toolErrors: number | null;
	toolErrorTexts?: { tool: string; text: string }[];
	/** Calls refused for want of permission. */
	denied: number | null;
	/** Calls of the other arm's tools (page tools in the control arm, say). */
	offArm?: string[];
	/** Questions in the side panel the harness answered. */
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
	notes?: string;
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
	await Bun.write(path, `${JSON.stringify(record, null, "\t")}\n`);
	return path;
}

/** Whether the run did the task: no failure, every check passed, no other arm's tools. */
export function succeeded(
	task: Task,
	record: Pick<RunRecord, "page" | "missed" | "offArm" | "error">,
): boolean {
	return (
		record.error === undefined &&
		(task.check.page === undefined || record.page?.ok === true) &&
		record.missed.length === 0 &&
		(record.offArm ?? []).length === 0
	);
}

/** What the Claude in Chrome arm's file holds before the main session fills it in. */
export function chromeTemplate(
	task: Task,
	model: string,
): Record<string, unknown> {
	return {
		task: task.id,
		arm: "chrome",
		model,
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

/**
 * A Claude in Chrome run as the main session filled it in (`chromeTemplate`),
 * checked and completed: its run number, the answer patterns, success.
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
	const tokens = filled["tokens"] as Tokens | null | undefined;
	const wallMs = nullableNumber(filled["wallMs"], "wallMs");
	const apiMs = nullableNumber(filled["apiMs"], "apiMs");
	const record: RunRecord = {
		task: task.id,
		arm: "chrome",
		run,
		at: typeof filled["at"] === "string" ? filled["at"] : now.toISOString(),
		model: String(filled["model"] ?? ""),
		wallMs,
		apiMs,
		outsideMs: wallMs !== null && apiMs !== null ? wallMs - apiMs : null,
		turns: nullableNumber(filled["turns"], "turns"),
		toolCalls: nullableNumber(filled["toolCalls"], "toolCalls"),
		toolErrors: nullableNumber(filled["toolErrors"], "toolErrors"),
		denied: nullableNumber(filled["denied"], "denied"),
		tokens: tokens ?? null,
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

const median = (values: number[]): number | undefined => {
	if (values.length === 0) return undefined;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1
		? sorted[mid]
		: ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
};

const known = (values: (number | null | undefined)[]): number[] =>
	values.filter((v): v is number => typeof v === "number");

const show = (value: number | undefined, unit = ""): string =>
	value === undefined
		? "-"
		: `${Math.round(value).toLocaleString("en-US")}${unit}`;

/** A markdown table: per task and arm, the successes and the medians. */
export function report(records: RunRecord[]): string {
	const rows = [
		"| Task | Arm | Runs | Right | Wall s | Outside model s | Turns | Tool calls | Errors | Input tokens | Output tokens |",
		"| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
	];
	const groups = new Map<string, RunRecord[]>();
	for (const record of records) {
		const key = `${record.task}\u0000${record.arm}`;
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
			`| ${task} | ${arm} | ${runs.length} | ${runs.filter((r) => r.ok).length} | ${show(seconds(runs.map((r) => r.wallMs)))} | ${show(seconds(runs.map((r) => r.outsideMs)))} | ${show(median(known(runs.map((r) => r.turns))))} | ${show(median(known(runs.map((r) => r.toolCalls))))} | ${show(median(known(runs.map((r) => (r.toolErrors ?? 0) + (r.denied ?? 0)))))} | ${show(median(known(input)))} | ${show(median(known(runs.map((r) => r.tokens?.output))))} |`,
		);
	}
	return `${rows.join("\n")}\n\nMedians over the runs; "Errors" counts failed and refused tool calls; input tokens include the cached ones.\n`;
}
