/**
 * The Allow decision (finding 8 of iteration 59), run through the engine
 * on happy-dom: every combination of the site's setting for the run, the
 * user's Allow (none, one step's question, the batch's question, a token
 * the page does not know), the step's risk when asked and now (none, the
 * same reasons, more reasons, other ones, refused), the page changed while
 * asked, steps other than those asked about, and the offset after the
 * batch's own address move. Written against the engine as it was before
 * `decide()`, so that every row that does not change says the refactor
 * kept its behaviour.
 *
 * The run's steps are "click Go, click More" (with "click Next", which
 * moves the address, first for the rows after a move). Go's risk is set by
 * its title; Go is in a form whose field "To" the question's state covers.
 *
 * Below it, `decide()` (`src/control/consent.ts`) on its own: every
 * combination of the level, the step's finding and the Allow's cover, one
 * line each, and `coverOf()`, which says what an Allow covers.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import {
	type Asked,
	askOf,
	asksFirst,
	type Cover,
	coverOf,
	type Decision,
	decide,
	gate,
	type Level,
	levelOf,
	READ_ONLY,
} from "../src/control/consent.ts";
import { ALLOWED_BATCH, ALLOWED_ONE, Engine } from "../src/control/engine.ts";
import type {
	AskMode,
	RunRequest,
	RunResult,
	Step,
} from "../src/control/protocol.ts";
import { LEAKS_SECRET, type Risk } from "../src/control/risk.ts";

const PAGE = "https://shop.example/products/1";
const MOVED = "https://shop.example/products/1/step2";
const CHANGED = "The page changed while the user was asked; nothing was done.";
const EVERY = "the site is set to ask before every step";

let windows: Window[] = [];
afterEach(() => {
	for (const w of windows) w.close();
	windows = [];
});

const FIXTURE = `<form id="f"><input name="to" value="alice" aria-label="To"><button type="button" id="go">Go</button></form><button type="button" id="next">Next</button><button type="button" id="more">More</button><p id="log"></p>`;

function page(): Document {
	const window = new Window({
		url: PAGE,
		settings: { disableIframePageLoading: true },
	});
	windows.push(window);
	const document = window.document as unknown as Document;
	document.body.innerHTML = FIXTURE;
	const log = $(document, "#log");
	for (const id of ["go", "next", "more"])
		$(document, `#${id}`).addEventListener("click", () => {
			log.textContent = `${log.textContent ?? ""}${id} `;
			if (id === "next") document.defaultView?.history.pushState({}, "", MOVED);
		});
	return document;
}

const $ = (document: Document, selector: string): Element => {
	const found = document.querySelector(selector);
	if (!found) throw new Error(`no ${selector}`);
	return found;
};

const fast = {
	layout: false,
	waits: {
		reaction: 2,
		late: 4,
		quiet: 2,
		cap: 20,
		scroll: 1,
		ready: 20,
		poll: 1,
		waitFor: 20,
	},
} as const;

const refOf = (text: string, name: string) => {
	const line = text.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name} in\n${text}`);
	return ref;
};

/** Go's words (its title), which make its click risky or not. */
type Words = "" | "delete" | "delete, place order" | "place order";

const TITLES: Record<Words, string | undefined> = {
	"": undefined,
	delete: "Delete",
	"delete, place order": "Delete and place order",
	"place order": "Place order",
};

function setWords(document: Document, words: Words) {
	const go = $(document, "#go");
	const title = TITLES[words];
	if (title === undefined) go.removeAttribute("title");
	else go.setAttribute("title", title);
}

/** Go's click refused now: a scripted submission of a GET form whose field is a password field with a value. */
function refuse(document: Document) {
	$(document, "#go").setAttribute("onclick", "this.form.submit()");
	$(document, "input[name=to]").setAttribute(
		"autocomplete",
		"current-password",
	);
}

interface Row {
	/** The site's setting for the run after the question. */
	mode: AskMode;
	/**
	 * The Allow the run gets: none; one step's question (asked while the
	 * site asks at the risk check, "one"; or in a batch the user allowed,
	 * for a step risky only after the batch's question, "one-every"); the
	 * batch's question ("Ask before every action"); a token the page does
	 * not know.
	 */
	allow: "none" | "one" | "one-every" | "batch" | "unknown";
	/** Go's words when the user was asked. */
	asked?: Words;
	/** Go's words now, or its click refused now. */
	now: Words | "refused";
	/** The form's field changed while the user was asked (or after the batch's own move). */
	changed?: true;
	/** The batch's first step moved the address; the next run's offset. */
	moved?: number;
	/** The run's steps are not those asked about (More before Go). */
	other?: true;
	/** The batch's Allow was used by a run before. */
	used?: true;
	/** The offset the run gets (no move). */
	offset?: number;
	/** What the run did. */
	expect: string;
}

const run = (
	engine: Engine,
	steps: Step[],
	ask: AskMode,
	more: Partial<RunRequest> = {},
) =>
	engine.run({
		key: engine.key,
		origin: new URL(PAGE).origin,
		href: PAGE,
		ask,
		steps,
		...more,
	});

const short = (reason: string) =>
	reason === EVERY
		? "every action"
		: (/^its words say “(.*)”$/.exec(reason)?.[1] ?? reason);

/** A run's result in words: what was done, how it ended, a question, an error. */
function said(result: RunResult, document: Document): string {
	const log = ($(document, "#log").textContent ?? "").trim();
	const parts = [`did ${log === "" ? "nothing" : log}`];
	if (result.ended)
		parts.push(
			`ended: ${
				result.ended.message === ALLOWED_ONE
					? "allowed one"
					: result.ended.message === ALLOWED_BATCH
						? "allowed batch"
						: result.ended.message
			}`,
		);
	if (result.ask)
		parts.push(
			result.ask.steps
				? "asks about the batch"
				: `asks about step ${result.ask.index + 1} (${result.ask.reasons.map(short).sort().join(", ")})`,
		);
	if (result.error)
		parts.push(
			`error: ${
				result.error.message === CHANGED
					? "changed while asked"
					: result.error.message === LEAKS_SECRET
						? "refused"
						: result.error.message
			}`,
		);
	if (result.moved !== undefined) parts.push("moved");
	return parts.join(", ");
}

async function outcome(row: Row): Promise<string> {
	const document = page();
	const engine = new Engine(document, fast);
	const text = engine.snapshot().outline;
	const go: Step = { op: "click", ref: refOf(text, "Go") };
	const more: Step = { op: "click", ref: refOf(text, "More") };
	const next: Step = { op: "click", ref: refOf(text, "Next") };
	const steps = row.moved === undefined ? [go, more] : [next, go, more];
	let runSteps = steps;
	let href = PAGE;
	let allowed: RunRequest["allowed"];
	setWords(document, row.allow === "one-every" ? "" : (row.asked ?? ""));
	const question = async (ask: AskMode, batch: boolean) => {
		const asked = await run(engine, steps, ask);
		if (!asked.ask || (asked.ask.steps !== undefined) !== batch)
			throw new Error(`no question: ${JSON.stringify(asked)}`);
		return asked.ask.token;
	};
	switch (row.allow) {
		case "none":
			break;
		case "one":
			allowed = { index: 0, token: await question("risky", false) };
			break;
		case "one-every": {
			const token = await question("every", true);
			// Go is risky only after the batch's question: a question of its own.
			setWords(document, row.asked ?? "");
			const asked = await run(engine, steps, "every", {
				allowed: { index: 0, token, offset: 0 },
			});
			if (!asked.ask || asked.ask.steps !== undefined)
				throw new Error(`no question: ${JSON.stringify(asked)}`);
			allowed = { index: 0, token: asked.ask.token };
			break;
		}
		case "batch": {
			const token = await question("every", true);
			allowed = { index: 0, token, offset: row.offset ?? 0 };
			if (row.used) await run(engine, steps, "every", { allowed });
			if (row.moved !== undefined) {
				const first = await run(engine, steps, "every", { allowed });
				if (first.moved !== MOVED || first.steps.length !== 1)
					throw new Error(`no move: ${JSON.stringify(first)}`);
				allowed = { ...allowed, offset: row.moved };
				href = MOVED;
				runSteps = steps.slice(1);
			}
			break;
		}
		case "unknown":
			allowed = {
				index: 0,
				token: "f".repeat(24),
				...(row.offset === undefined ? {} : { offset: row.offset }),
			};
	}
	$(document, "#log").textContent = "";
	if (row.now === "refused") refuse(document);
	else setWords(document, row.now);
	if (row.changed)
		($(document, "input[name=to]") as HTMLInputElement).value = "mallory";
	if (row.other) runSteps = [more, go];
	const result = await run(engine, runSteps, row.mode, {
		href,
		...(allowed ? { allowed } : {}),
	});
	return said(result, document);
}

/**
 * The rows, by Allow. "asks about step 1" is a question about Go alone;
 * its reasons are what the question shows.
 */
const ROWS: Row[] = [
	// No Allow: the risk check asks, or the batch's question first.
	{ mode: "risky", allow: "none", now: "", expect: "did go more" },
	{
		mode: "risky",
		allow: "none",
		now: "delete",
		expect: "did nothing, asks about step 1 (delete)",
	},
	{
		mode: "every",
		allow: "none",
		now: "",
		expect: "did nothing, asks about the batch",
	},
	{
		mode: "every",
		allow: "none",
		now: "delete",
		expect: "did nothing, asks about the batch",
	},
	{
		mode: "risky",
		allow: "none",
		now: "refused",
		expect: "did nothing, error: refused",
	},
	{
		mode: "every",
		allow: "none",
		now: "refused",
		expect: "did nothing, error: refused",
	},

	// One step's question, asked at the risk check: its state, then one step.
	{
		mode: "risky",
		allow: "one",
		asked: "delete",
		now: "",
		expect: "did go, ended: allowed one",
	},
	{
		mode: "risky",
		allow: "one",
		asked: "delete",
		now: "delete",
		expect: "did go, ended: allowed one",
	},
	{
		// A reason the question did not show: asked again (the subset rule, as for a batch).
		mode: "risky",
		allow: "one",
		asked: "delete",
		now: "delete, place order",
		expect: "did nothing, asks about step 1 (delete, place order)",
	},
	{
		mode: "risky",
		allow: "one",
		asked: "delete",
		now: "place order",
		expect: "did nothing, asks about step 1 (place order)",
	},
	{
		mode: "risky",
		allow: "one",
		asked: "delete",
		now: "delete",
		changed: true,
		expect: "did nothing, error: changed while asked",
	},
	{
		// Not risky now: no state compared.
		mode: "risky",
		allow: "one",
		asked: "delete",
		now: "",
		changed: true,
		expect: "did go, ended: allowed one",
	},
	{
		mode: "risky",
		allow: "one",
		asked: "delete",
		now: "refused",
		expect: "did nothing, error: refused",
	},
	{
		// The site turned to "Ask before every action" while asked.
		mode: "every",
		allow: "one",
		asked: "delete",
		now: "",
		expect: "did go, ended: allowed one",
	},
	{
		mode: "every",
		allow: "one",
		asked: "delete",
		now: "delete",
		expect: "did go, ended: allowed one",
	},
	{
		mode: "every",
		allow: "one",
		asked: "delete",
		now: "delete, place order",
		expect: "did nothing, asks about step 1 (delete, place order)",
	},
	{
		// The site's own reason is a reason: the state is compared.
		mode: "every",
		allow: "one",
		asked: "delete",
		now: "",
		changed: true,
		expect: "did nothing, error: changed while asked",
	},
	{
		mode: "every",
		allow: "one",
		asked: "delete",
		now: "delete",
		changed: true,
		expect: "did nothing, error: changed while asked",
	},
	{
		// Another step first: not risky, so it runs, and the Allow's one step is it.
		mode: "risky",
		allow: "one",
		asked: "delete",
		now: "delete",
		other: true,
		expect: "did more, ended: allowed one",
	},
	{
		mode: "every",
		allow: "one",
		asked: "delete",
		now: "delete",
		other: true,
		expect: "did nothing, error: changed while asked",
	},

	// One step's question in a batch the user allowed (Go risky only after the batch's question).
	{
		mode: "every",
		allow: "one-every",
		asked: "delete",
		now: "delete",
		expect: "did go, ended: allowed one",
	},
	{
		mode: "every",
		allow: "one-every",
		asked: "delete",
		now: "delete, place order",
		expect: "did nothing, asks about step 1 (delete, place order)",
	},
	{
		mode: "risky",
		allow: "one-every",
		asked: "delete",
		now: "delete",
		expect: "did go, ended: allowed one",
	},

	// The batch's question: its steps, the risky ones' reasons and state.
	{
		mode: "every",
		allow: "batch",
		asked: "",
		now: "",
		expect: "did go more",
	},
	{
		// Risky only now: a question of its own.
		mode: "every",
		allow: "batch",
		asked: "",
		now: "delete",
		expect: "did nothing, asks about step 1 (delete)",
	},
	{
		mode: "every",
		allow: "batch",
		asked: "delete",
		now: "delete",
		expect: "did go, ended: allowed batch",
	},
	{
		// Risky when asked, not now: it runs, and the batch goes on.
		mode: "every",
		allow: "batch",
		asked: "delete",
		now: "",
		expect: "did go more",
	},
	{
		mode: "every",
		allow: "batch",
		asked: "delete",
		now: "delete, place order",
		expect: "did nothing, asks about step 1 (delete, place order)",
	},
	{
		mode: "every",
		allow: "batch",
		asked: "delete",
		now: "place order",
		expect: "did nothing, asks about step 1 (place order)",
	},
	{
		mode: "every",
		allow: "batch",
		asked: "delete",
		now: "delete",
		changed: true,
		expect: "did nothing, error: changed while asked",
	},
	{
		// No risky step: no state to compare.
		mode: "every",
		allow: "batch",
		asked: "",
		now: "",
		changed: true,
		expect: "did go more",
	},
	{
		mode: "every",
		allow: "batch",
		asked: "",
		now: "refused",
		expect: "did nothing, error: refused",
	},
	{
		// The site turned "Ask before every action" off while asked.
		mode: "risky",
		allow: "batch",
		asked: "",
		now: "",
		expect: "did go more",
	},
	{
		mode: "risky",
		allow: "batch",
		asked: "delete",
		now: "delete",
		expect: "did go, ended: allowed batch",
	},
	{
		mode: "risky",
		allow: "batch",
		asked: "",
		now: "delete",
		expect: "did nothing, asks about step 1 (delete)",
	},
	{
		mode: "risky",
		allow: "batch",
		asked: "delete",
		now: "delete, place order",
		expect: "did nothing, asks about step 1 (delete, place order)",
	},
	{
		mode: "every",
		allow: "batch",
		asked: "",
		now: "",
		other: true,
		expect: "did nothing, error: changed while asked",
	},
	{
		// Used up: the run that used it was over.
		mode: "every",
		allow: "batch",
		asked: "",
		now: "",
		used: true,
		expect: "did nothing, error: changed while asked",
	},
	{
		// An offset with no run before: not the page as asked.
		mode: "every",
		allow: "batch",
		asked: "",
		now: "",
		offset: 1,
		expect: "did nothing, error: changed while asked",
	},

	// After the batch's own address move (Next): the rest at offset 1.
	{
		mode: "every",
		allow: "batch",
		asked: "delete",
		now: "delete",
		moved: 1,
		expect: "did go, ended: allowed batch",
	},
	{
		mode: "every",
		allow: "batch",
		asked: "",
		now: "",
		moved: 1,
		expect: "did go more",
	},
	{
		mode: "every",
		allow: "batch",
		asked: "delete",
		now: "delete, place order",
		moved: 1,
		expect: "did nothing, asks about step 1 (delete, place order)",
	},
	{
		// After its first run the batch's own effects are its doing: no state compared.
		mode: "every",
		allow: "batch",
		asked: "delete",
		now: "delete",
		moved: 1,
		changed: true,
		expect: "did go, ended: allowed batch",
	},
	{
		// A wrong offset: Go is not the step asked about at that place.
		mode: "every",
		allow: "batch",
		asked: "",
		now: "",
		moved: 2,
		expect: "did nothing, asks about step 1 (every action)",
	},
	{
		mode: "risky",
		allow: "batch",
		asked: "delete",
		now: "delete",
		moved: 1,
		expect: "did go, ended: allowed batch",
	},

	// A token the page does not know (another document's, evicted): never an Allow.
	{
		mode: "risky",
		allow: "unknown",
		now: "",
		expect: "did go, ended: allowed one",
	},
	{
		mode: "risky",
		allow: "unknown",
		now: "delete",
		expect: "did nothing, error: changed while asked",
	},
	{
		mode: "every",
		allow: "unknown",
		now: "",
		expect: "did nothing, error: changed while asked",
	},
	{
		mode: "every",
		allow: "unknown",
		now: "delete",
		offset: 1,
		expect: "did nothing, error: changed while asked",
	},
];

const label = (row: Row) =>
	[
		row.mode === "every" ? "every action" : "risk check",
		`allow ${row.allow}`,
		row.asked === undefined ? undefined : `asked “${row.asked}”`,
		`now “${row.now}”`,
		row.changed ? "changed" : undefined,
		row.moved === undefined ? undefined : `moved, offset ${row.moved}`,
		row.offset === undefined ? undefined : `offset ${row.offset}`,
		row.other ? "other steps" : undefined,
		row.used ? "used" : undefined,
	]
		.filter((part) => part !== undefined)
		.join(", ");

describe("the Allow decision, through the engine (finding 8)", () => {
	for (const row of ROWS)
		test(`${label(row)}: ${row.expect}`, async () => {
			expect(await outcome(row)).toBe(row.expect);
		});

	test("the rows are distinct", () => {
		const labels = ROWS.map(label);
		expect(new Set(labels).size).toBe(labels.length);
	});
});

/*
 * `decide()` itself: every combination of the level (3 "Ask before every
 * action", 4 the risk check), the step's finding now and the Allow's cover,
 * one line each. The steps: "act" an action the risk check finds nothing
 * in, "wait" a `wait_for` (no action), "A" risky for reason A, "AB" for A
 * and another reason B, "B" for B only, "refuse" refused. The covers:
 * "none" no Allow for the step; "one" one step's question, the page as
 * asked, A shown; "one-level" the same with only the level's own reason
 * shown; "one-changed" one step's, the page changed since; "unknown" a
 * token the page does not know; "batch" the batch's, the step listed and
 * risky when asked for A; "batch-plain" listed, not risky when asked.
 * The decisions: "run"; "stop one" and "stop batch" run it and end the
 * run after it (one step's Allow; the batch's first risky step); "ask X"
 * a question for reasons X ("every": the level's own); "changed";
 * "refuse".
 */
const DECISIONS = `
	4 act    none         run
	4 act    one          stop one
	4 act    one-level    stop one
	4 act    one-changed  stop one
	4 act    unknown      stop one
	4 act    batch        run
	4 act    batch-plain  run
	4 wait   none         run
	4 wait   one          stop one
	4 wait   one-level    stop one
	4 wait   one-changed  stop one
	4 wait   unknown      stop one
	4 wait   batch        run
	4 wait   batch-plain  run
	4 A      none         ask A
	4 A      one          stop one
	4 A      one-level    ask A
	4 A      one-changed  changed
	4 A      unknown      changed
	4 A      batch        stop batch
	4 A      batch-plain  ask A
	4 AB     none         ask AB
	4 AB     one          ask AB
	4 AB     one-level    ask AB
	4 AB     one-changed  changed
	4 AB     unknown      changed
	4 AB     batch        ask AB
	4 AB     batch-plain  ask AB
	4 B      none         ask B
	4 B      one          ask B
	4 B      one-level    ask B
	4 B      one-changed  changed
	4 B      unknown      changed
	4 B      batch        ask B
	4 B      batch-plain  ask B
	4 refuse none         refuse
	4 refuse one          refuse
	4 refuse one-level    refuse
	4 refuse one-changed  refuse
	4 refuse unknown      refuse
	4 refuse batch        refuse
	4 refuse batch-plain  refuse
	3 act    none         ask every
	3 act    one          stop one
	3 act    one-level    stop one
	3 act    one-changed  changed
	3 act    unknown      changed
	3 act    batch        run
	3 act    batch-plain  run
	3 wait   none         run
	3 wait   one          stop one
	3 wait   one-level    stop one
	3 wait   one-changed  stop one
	3 wait   unknown      stop one
	3 wait   batch        run
	3 wait   batch-plain  run
	3 A      none         ask A
	3 A      one          stop one
	3 A      one-level    ask A
	3 A      one-changed  changed
	3 A      unknown      changed
	3 A      batch        stop batch
	3 A      batch-plain  ask A
	3 AB     none         ask AB
	3 AB     one          ask AB
	3 AB     one-level    ask AB
	3 AB     one-changed  changed
	3 AB     unknown      changed
	3 AB     batch        ask AB
	3 AB     batch-plain  ask AB
	3 B      none         ask B
	3 B      one          ask B
	3 B      one-level    ask B
	3 B      one-changed  changed
	3 B      unknown      changed
	3 B      batch        ask B
	3 B      batch-plain  ask B
	3 refuse none         refuse
	3 refuse one          refuse
	3 refuse one-level    refuse
	3 refuse one-changed  refuse
	3 refuse unknown      refuse
	3 refuse batch        refuse
	3 refuse batch-plain  refuse
`;

const A = "its words say “delete”";
const B = "it submits a form";
const REFUSED = "The user must type into this field themselves.";

const STEPS: Record<string, { acts: boolean; risk: Risk }> = {
	act: { acts: true, risk: { reasons: [] } },
	wait: { acts: false, risk: { reasons: [] } },
	A: { acts: true, risk: { reasons: [A] } },
	AB: { acts: true, risk: { reasons: [A, B] } },
	B: { acts: true, risk: { reasons: [B] } },
	refuse: { acts: true, risk: { refuse: REFUSED, reasons: [] } },
};

const COVERS: Record<string, Cover | undefined> = {
	none: undefined,
	one: { one: true, same: true, risky: true, shown: [A] },
	"one-level": { one: true, same: true, risky: true, shown: [EVERY] },
	"one-changed": { one: true, same: false, risky: true, shown: [A] },
	unknown: { one: true, same: false, risky: true, shown: [] },
	batch: { one: false, same: true, risky: true, shown: [A] },
	"batch-plain": { one: false, same: true, risky: false, shown: [] },
};

const NAMES: Record<string, string> = { [A]: "A", [B]: "B", [EVERY]: "every" };

/** A decision as the table writes it. */
function written(decision: Decision): string {
	switch (decision.do) {
		case "run-then-stop":
			return `stop ${decision.allowed}`;
		case "ask":
			return `ask ${decision.reasons.map((r) => NAMES[r] ?? r).join("")}`;
		default:
			return decision.do;
	}
}

const lines = DECISIONS.trim()
	.split("\n")
	.map((line) => line.trim().split(/\s+/));

describe("decide(): every combination (finding 8)", () => {
	for (const [level, step, cover, ...decision] of lines)
		test(`level ${level}, ${step}, ${cover}: ${decision.join(" ")}`, () => {
			const facts = STEPS[step ?? ""];
			if (!facts || !(cover && cover in COVERS)) throw new Error("no row");
			expect(
				written(
					decide({
						level: Number(level) as Level,
						yolo: false,
						...facts,
						cover: COVERS[cover],
					}),
				),
			).toBe(decision.join(" "));
		});

	test("the table holds every combination once", () => {
		const keys = lines.map(
			([level, step, cover]) => `${level} ${step} ${cover}`,
		);
		const all = ["4", "3"].flatMap((level) =>
			Object.keys(STEPS).flatMap((step) =>
				Object.keys(COVERS).map((cover) => `${level} ${step} ${cover}`),
			),
		);
		expect(keys).toEqual(all);
	});

	test("a refusal says the risk check's reason", () => {
		expect(
			decide({
				level: 4,
				yolo: false,
				acts: true,
				risk: { refuse: REFUSED, reasons: [] },
				cover: COVERS["one"],
			}),
		).toEqual({ do: "refuse", message: REFUSED });
	});

	test("levels 1 and 2, and Never ask (owner, 2026-12-21; Never ask not reachable until PR 3)", () => {
		const facts = (level: Level, yolo: boolean, step: string) => ({
			level,
			yolo,
			...(STEPS[step] as { acts: boolean; risk: Risk }),
			cover: undefined,
		});
		// No step runs at levels 1 and 2 (the gate asks first: `gate()`); a refusal keeps its reason.
		for (const level of [1, 2] as const) {
			expect(decide(facts(level, false, "act"))).toEqual({
				do: "refuse",
				message: READ_ONLY,
			});
			for (const yolo of [false, true])
				expect(decide(facts(level, yolo, "refuse"))).toEqual({
					do: "refuse",
					message: REFUSED,
				});
		}
		// Never ask lifts every level, 1 and 2 too: no question and no end
		// after a risky step; the hard rules stay.
		for (const level of [1, 2, 3, 4] as const) {
			for (const step of ["act", "wait", "A", "AB"])
				expect(decide(facts(level, true, step))).toEqual({ do: "run" });
			expect(decide(facts(level, true, "refuse"))).toEqual({
				do: "refuse",
				message: REFUSED,
			});
			expect(asksFirst(level, true)).toBe(false);
		}
		expect(asksFirst(3, false)).toBe(true);
		expect(asksFirst(4, false)).toBe(false);
	});

	test("the stored setting as a level, and the gate before a call (iteration 61)", () => {
		// No entry: level 1; values stored by 0.6 keep their meaning.
		expect(levelOf(undefined)).toBe(1);
		expect(levelOf("read")).toBe(2);
		expect(levelOf("every")).toBe(3);
		expect(levelOf("risky")).toBe(4);
		for (const level of [2, 3, 4] as const)
			expect(levelOf(askOf(level))).toBe(level);
		// A call asks where the site is below what it needs; Never ask lifts every site.
		const cells: string[] = [];
		for (const need of [2, 3] as const)
			for (const level of [1, 2, 3, 4] as const)
				cells.push(`${need}@${level}:${gate(level, need, false)}`);
		expect(cells).toEqual([
			"2@1:ask",
			"2@2:go",
			"2@3:go",
			"2@4:go",
			"3@1:ask",
			"3@2:ask",
			"3@3:go",
			"3@4:go",
		]);
		for (const need of [2, 3] as const)
			for (const level of [1, 2, 3, 4] as const)
				expect(gate(level, need, true)).toBe("go");
	});
});

describe("coverOf(): what an Allow says about a step", () => {
	const one: Asked = {
		one: true,
		href: PAGE,
		steps: ['{"op":"click","ref":"e1"}'],
		risky: [true],
		reasons: [[A]],
		states: ["s"],
		verified: true,
	};
	const batch: Asked = {
		one: false,
		href: PAGE,
		steps: ['{"op":"click","ref":"e1"}', '{"op":"click","ref":"e2"}'],
		risky: [false, true],
		reasons: [[], [A]],
		states: [undefined, "s"],
		verified: true,
	};
	const e1 = '{"op":"click","ref":"e1"}';
	const e2 = '{"op":"click","ref":"e2"}';
	const state = (value: string) => () => value;

	test("no Allow covers nothing", () => {
		expect(coverOf(one, undefined, 0, e1, state("s"))).toBeUndefined();
	});

	test("one step's: its index only, the same when its state is", () => {
		const allowed = { index: 0 };
		expect(coverOf(one, allowed, 0, e1, state("s"))).toEqual({
			one: true,
			same: true,
			risky: true,
			shown: [A],
		});
		expect(coverOf(one, allowed, 0, e1, state("t"))?.same).toBe(false);
		expect(coverOf(one, allowed, 1, e2, state("s"))).toBeUndefined();
	});

	test("an unknown token: one step's that matches no page", () => {
		expect(
			coverOf(undefined, { index: 0, offset: 1 }, 0, e1, state("s")),
		).toEqual({ one: true, same: false, risky: true, shown: [] });
		expect(coverOf(undefined, { index: 0 }, 1, e1, state("s"))).toBeUndefined();
	});

	test("a batch's: the step listed at its place after the offset, once verified", () => {
		const allowed = { index: 0, offset: 0 };
		expect(coverOf(batch, allowed, 0, e1, state("x"))).toEqual({
			one: false,
			same: true,
			risky: false,
			shown: [],
		});
		expect(coverOf(batch, allowed, 1, e2, state("x"))).toEqual({
			one: false,
			same: true,
			risky: true,
			shown: [A],
		});
		// After an address move: the run's step 0 is the batch's step 1.
		expect(
			coverOf(batch, { index: 0, offset: 1 }, 0, e2, state("x"))?.risky,
		).toBe(true);
		// Not the step listed at that place, past its end, or not verified.
		expect(
			coverOf(batch, { index: 0, offset: 1 }, 0, e1, state("x")),
		).toBeUndefined();
		expect(coverOf(batch, allowed, 2, e1, state("x"))).toBeUndefined();
		expect(
			coverOf({ ...batch, verified: false }, allowed, 0, e1, state("x")),
		).toBeUndefined();
	});
});
