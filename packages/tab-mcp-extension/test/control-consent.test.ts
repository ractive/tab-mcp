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
 */

import { afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { ALLOWED_BATCH, ALLOWED_ONE, Engine } from "../src/control/engine.ts";
import type {
	AskMode,
	RunRequest,
	RunResult,
	Step,
} from "../src/control/protocol.ts";
import { LEAKS_SECRET } from "../src/control/risk.ts";

const PAGE = "https://shop.example/products/1";
const MOVED = "https://shop.example/products/1/step2";
const CHANGED = "The page changed while the user was asked; nothing was done.";
const EVERY = "the site is set to ask before every action";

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
		mode: "risky",
		allow: "one",
		asked: "delete",
		now: "delete, place order",
		expect: "did go, ended: allowed one",
	},
	{
		mode: "risky",
		allow: "one",
		asked: "delete",
		now: "place order",
		expect: "did go, ended: allowed one",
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
		expect: "did go, ended: allowed one",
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
		expect: "did go, ended: allowed one",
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
