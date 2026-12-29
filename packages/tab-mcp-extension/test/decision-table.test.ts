/**
 * The decision table of iteration 61 (PR 2, levels per site): what an AI
 * app's call does at each level of a site, row for row the table at the top
 * of the pull request's description, which the owner reviews (redesign
 * brief, 2026-12-21).
 *
 * Computed here:
 *
 * - snapshot, screenshot, steps: `gate()` (the level a call needs, the
 *   "Ask on a new site" question) and `decide()` (`src/control/consent.ts`)
 *   with the risk check's real finding (`src/control/risk.ts`) on a page:
 *   `clickRisk` (a click by reference and at a point: the engine weighs
 *   the element at the point with it), `dragRisk`, `typeRisk`, `keyRisk`,
 *   `selectRisk`, `scrollRisk` (also a hover's: `steps.ts`).
 *
 * Documented, not computed (each is tested where it is decided):
 *
 * - page tools: whether a call asks is `consequentialOf` (`src/hints.ts`,
 *   DEC-245; the bridge and "Always allow all tools on <host>" in
 *   `worker.test.ts`); the level does not enter (level 1 is "Use this
 *   page's tools").
 * - going to another site (navigate, go_back, go_forward to another
 *   origin): the navigation tools always ask (`askFirst` in
 *   `src/worker/navigation.ts`, tested in `navigation.test.ts`), whatever
 *   the level.
 * - the worker's own use of the gate (a call's first check asks, Allow
 *   once, a later check refuses): `control-host.test.ts`.
 *
 * The YOLO column (PR 3, "Never ask (YOLO)") is not computed from the parts
 * but made by calls: the worker's `ControlHost` with the switch turned on
 * and the site at level 1, the page's real engine under it, a page tool
 * through `decide()` of `src/worker/decide.ts` and a navigation through the
 * real tools (`navigationTools`, `navigationAsk`), as the connection wires
 * them (`connection.test.ts` holds that wiring). Any question asked there
 * makes the cell "asks".
 *
 * Words: "runs"; "asks" (the question about the call or the step);
 * "asks level, then runs" ("Let AI apps read <host>?"); "asks once: site +
 * step" ("Let AI apps click and type on <host>?" with the call's steps and
 * why they look risky, one Allow for both: owner, 2026-12-22); "refused"
 * (whatever the user says, and without asking). That one question, and the
 * refusal before it, are the worker's (`control-host.test.ts`, "one
 * question for the site and the steps"). Where the browser has not given
 * the site's access yet the page cannot be read: the site's question comes
 * alone, then the step's question or its refusal.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { decide, gate, type Level, type Need } from "../src/control/consent.ts";
import { Engine } from "../src/control/engine.ts";
import type { Step } from "../src/control/protocol.ts";
import {
	clickRisk,
	dragRisk,
	frameRefusal,
	keyRisk,
	parseKey,
	type Risk,
	scrollRisk,
	selectRisk,
	typeRisk,
} from "../src/control/risk.ts";
import { consequentialOf, type Hints, readOnlyOf } from "../src/hints.ts";
import { ControlHost } from "../src/worker/control-host.ts";
import {
	decide as decidePageTool,
	navigationAsk,
} from "../src/worker/decide.ts";
import { memoryKv } from "../src/worker/kv.ts";
import {
	type NavigationChrome,
	navigationTools,
} from "../src/worker/navigation.ts";
import { memorySession } from "../src/worker/targets.ts";
import { putInFrame } from "./control-dom.ts";

type Column = "1" | "2" | "3" | "4" | "YOLO";

/** The table, as in the pull request. */
const TABLE: Record<string, Record<Column, string>> = {
	"page tool, read-only": {
		"1": "runs",
		"2": "runs",
		"3": "runs",
		"4": "runs",
		YOLO: "runs",
	},
	"page tool, ordinary": {
		"1": "runs",
		"2": "runs",
		"3": "runs",
		"4": "runs",
		YOLO: "runs",
	},
	"page tool, consequential": {
		"1": "asks",
		"2": "asks",
		"3": "asks",
		"4": "asks",
		YOLO: "runs",
	},
	snapshot: {
		"1": "asks level, then runs",
		"2": "runs",
		"3": "runs",
		"4": "runs",
		YOLO: "runs",
	},
	screenshot: {
		"1": "asks level, then runs",
		"2": "runs",
		"3": "runs",
		"4": "runs",
		YOLO: "runs",
	},
	"hover / click at a point / drag": {
		"1": "asks once: site + step",
		"2": "asks once: site + step",
		"3": "asks",
		"4": "runs",
		YOLO: "runs",
	},
	"click / type / key / scroll / select": {
		"1": "asks once: site + step",
		"2": "asks once: site + step",
		"3": "asks",
		"4": "runs",
		YOLO: "runs",
	},
	"risky step": {
		"1": "asks once: site + step",
		"2": "asks once: site + step",
		"3": "asks",
		"4": "asks",
		YOLO: "runs",
	},
	"going to another site": {
		"1": "asks",
		"2": "asks",
		"3": "asks",
		"4": "asks",
		YOLO: "runs",
	},
	"typing into a password or card field": {
		"1": "refused",
		"2": "refused",
		"3": "refused",
		"4": "refused",
		YOLO: "refused",
	},
	// DEC-254: a same-origin frame by its own address, as the page's is
	// (which the worker refuses before any of this).
	"a step in a frame that shows a sign-in, settings or vault page": {
		"1": "refused",
		"2": "refused",
		"3": "refused",
		"4": "refused",
		YOLO: "refused",
	},
};

const PAGE = "https://shop.example/products/1";
const context = { href: PAGE };
let windows: Window[] = [];
afterEach(() => {
	for (const w of windows) w.close();
	windows = [];
});

function page(html: string): Document {
	const window = new Window({
		url: PAGE,
		settings: { disableIframePageLoading: true },
	});
	windows.push(window);
	window.document.body.innerHTML = html;
	return window.document as unknown as Document;
}

const $ = (document: Document, selector: string): Element => {
	const found = document.querySelector(selector);
	if (!found) throw new Error(`no ${selector}`);
	return found;
};

const key = (text: string) => {
	const parsed = parseKey(text);
	if (!parsed) throw new Error(text);
	return parsed;
};

const FIXTURE = `
<button type="button" id="more">More</button>
<input id="name" aria-label="Name">
<select id="size" aria-label="Size"><option>S</option><option>M</option></select>
<form id="pay" action="/pay" method="post">
  <input id="email" aria-label="Email">
  <input id="password" type="password" autocomplete="current-password" aria-label="Password">
  <button id="submit">Continue</button>
</form>
<button type="button" id="delete">Delete account</button>
<a id="away" href="https://other.example/">Other shop</a>
<div id="card" draggable="true">Write the report</div>
<ul id="done" aria-label="Done"><li>Old card</li></ul>
<div id="trash" role="button" aria-label="Delete">🗑</div>
<canvas id="canvas" aria-label="Diagram"></canvas>
<input id="card-number" autocomplete="cc-number" aria-label="Card number">
<iframe id="consent" title="Consent"></iframe>
<iframe id="basket" title="Basket"></iframe>`;

/** The page with its frames: an OAuth consent page's address, and a checkout's in a route. */
function fixture(): Document {
	const document = page(FIXTURE);
	const inFrame = (selector: string, html: string, url: string) => {
		const inner = page(html);
		(
			inner.defaultView as unknown as {
				happyDOM: { setURL(url: string): void };
			}
		).happyDOM.setURL(url);
		putInFrame(document, selector, inner);
	};
	const { origin } = new URL(PAGE);
	inFrame(
		"#consent",
		`<button id="grant">Next</button>`,
		`${origin}/authorize?client_id=a&response_type=code`,
	);
	inFrame(
		"#basket",
		`<button id="apply">Apply code</button>`,
		`${origin}/app#/checkout`,
	);
	return document;
}

const framedElement = (document: Document, frame: string, selector: string) => {
	const inner = ($(document, frame) as HTMLIFrameElement).contentDocument;
	if (!inner) throw new Error(`no document in ${frame}`);
	return $(inner, selector);
};

/** The risk check's findings for each kind of step, on one page. */
function risks(document: Document): {
	pointer: Risk[];
	ordinary: Risk[];
	risky: Risk[];
	secret: Risk[];
	blocked: Risk[];
} {
	return {
		pointer: [
			// A hover weighs nothing (`steps.ts`: the scroll's risk).
			scrollRisk(),
			// A click at a point: the element there, here the canvas.
			clickRisk($(document, "#canvas"), context, "Diagram"),
			dragRisk($(document, "#card"), $(document, "#done"), context, {
				source: "Write the report",
				target: "Done",
			}),
		],
		ordinary: [
			clickRisk($(document, "#more"), context, "More"),
			typeRisk($(document, "#name"), context),
			keyRisk(key("ArrowDown"), $(document, "#name"), context),
			scrollRisk(),
			selectRisk($(document, "#size") as HTMLSelectElement, ["M"], context),
		],
		risky: [
			// A form's submission, Enter in a form with a password field,
			// delete/pay/send words, a link to another site.
			clickRisk($(document, "#submit"), context, "Continue"),
			typeRisk($(document, "#email"), context, true),
			keyRisk(key("Enter"), $(document, "#email"), context),
			clickRisk($(document, "#delete"), context, "Delete account"),
			clickRisk($(document, "#away"), context, "Other shop"),
			// A drag onto a trash: the drop target's words.
			dragRisk($(document, "#card"), $(document, "#trash"), context, {
				target: "Delete",
			}),
			// A checkout by the route in its address, and one in a frame (DEC-254).
			clickRisk($(document, "#more"), { href: `${PAGE}#/checkout` }, "More"),
			clickRisk(
				framedElement(document, "#basket", "#apply"),
				context,
				"Apply code",
			),
		],
		secret: [
			typeRisk($(document, "#password"), context),
			typeRisk($(document, "#card-number"), context),
		],
		blocked: [
			{
				refuse: frameRefusal(framedElement(document, "#consent", "#grant")),
				reasons: [],
			} as Risk,
			keyRisk(
				key("Enter"),
				framedElement(document, "#consent", "#grant"),
				context,
			),
		],
	};
}

const COLUMNS: { column: Column; level: Level }[] = [
	{ column: "1", level: 1 },
	{ column: "2", level: 2 },
	{ column: "3", level: 3 },
	{ column: "4", level: 4 },
];

const pageTool = (hints: Hints): string =>
	consequentialOf(hints) ? "asks" : "runs";

/** A reading call (need 2): the level's gate, then it runs. */
function reading(level: Level): string {
	return gate(level, 2, false) === "go" ? "runs" : "asks level, then runs";
}

/** A step (need 3): the level's gate, with what `decide()` says at the level the user's Allow gives. */
function step(level: Level, risk: Risk): string {
	const need: Need = 3;
	const asked = gate(level, need, false) === "ask";
	const decision = decide({
		level: asked ? need : level,
		yolo: false,
		acts: true,
		risk,
		cover: undefined,
	});
	const does =
		decision.do === "run"
			? "runs"
			: decision.do === "ask"
				? "asks"
				: decision.do === "refuse"
					? "refused"
					: decision.do;
	if (!asked || does === "refused") return does;
	return does === "asks"
		? "asks once: site + step"
		: `asks level, then ${does}`;
}

/** Every finding of a kind gives one cell, or the row would not be one. */
function one(cells: string[]): string {
	const unique = [...new Set(cells)];
	if (unique.length !== 1) throw new Error(`cells differ: ${unique}`);
	return unique[0] as string;
}

const CLIENT = {
	kind: "relay" as const,
	grantId: "g1",
	id: "https://claude.ai/oauth",
	name: "Claude",
	host: "claude.ai",
};

/** The worker on a page of a site at level 1, "Never ask" turned on. */
async function neverAsking(at = "#canvas") {
	const document = fixture();
	// No layout here: the element at any point is the canvas (or `at`).
	document.elementsFromPoint = () => [$(document, at)];
	const consent = ($(document, "#consent") as HTMLIFrameElement)
		.contentDocument as Document;
	consent.elementsFromPoint = () => [$(consent, "#grant")];
	const engine = new Engine(document, {
		layout: false,
		waits: {
			reaction: 5,
			late: 20,
			quiet: 5,
			cap: 100,
			scroll: 1,
			ready: 100,
			poll: 2,
		},
	});
	let asked = 0;
	const ask = async () => {
		asked++;
		return "deny" as const;
	};
	const tab = { id: 1, url: PAGE, title: "" };
	const host = new ControlHost(memoryKv(), {}, false, {
		forCall: async () => tab,
		ownMember: () => undefined,
		blocked: () => ({ relay: "https://relay.example", appHosts: [] }),
		appName: () => undefined,
		usesPattern: () => false,
		changed: () => {},
		askAction: ask,
		askSite: ask,
		aiOn: () => true,
		session: memorySession(),
		permissions: { contains: async () => true, remove: async () => true },
		getTab: async () => tab,
		browser: {
			run: async (_page, request) => ({ result: await engine.run(request) }),
			waitForLoad: async () => {},
			watchOpened: () => async () => [],
			openTab: async () => undefined,
			hideFrame: async () => {},
			cancelRun: async () => {},
		},
	});
	expect(host.levelAt(new URL(PAGE).origin)).toBe(1);
	expect(await host.neverAsk.turnOn()).toBe(true);
	return {
		host,
		tab,
		ask,
		neverAsk: async () =>
			(await host.neverAsk.active()) === undefined
				? undefined
				: host.neverAsk.ended,
		/** What a call did: whether anyone was asked, else as it ended. */
		cell: async (call: () => Promise<string>) => {
			const does = await call();
			return asked > 0 ? "asks" : does;
		},
	};
}

/** The YOLO column, by calls. */
async function neverAskColumn(): Promise<Record<string, string>> {
	const signal = new AbortController().signal;
	const ran = (work: Promise<unknown>) =>
		work.then(
			() => "runs",
			(error: Error) => error.message,
		);
	const tool = async (hints: Hints) => {
		const t = await neverAsking();
		return t.cell(async () =>
			// The bridge asks the worker only about a consequential tool (that the
			// others run without a question with it on: connection.test.ts).
			consequentialOf(hints)
				? ran(
						decidePageTool(
							{ siteAllowed: () => false, neverAsk: t.neverAsk, ask: t.ask },
							{
								tool: { name: "t", description: "" },
								arguments: {},
								client: CLIENT,
								signal,
							} as unknown as Parameters<typeof decidePageTool>[1],
							{
								tabId: 1,
								origin: new URL(PAGE).origin,
								documentId: "d",
								name: "t",
								readOnly: false,
							},
						),
					)
				: "runs",
		);
	};
	const steps = async (
		all: [string | undefined, (ref: string) => Step][],
		at?: string,
	) => {
		const cells: string[] = [];
		for (const [name, make] of all) {
			const t = await neverAsking(at);
			cells.push(
				await t.cell(async () => {
					const { snapshot } = await t.host.control.snapshot({
						client: CLIENT,
					});
					const line = snapshot.outline
						.split("\n")
						.find((l) => name !== undefined && l.includes(`"${name}"`));
					const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1] ?? "";
					if (name !== undefined && ref === "") throw new Error(`no ${name}`);
					const outcome = await t.host.control.act(
						{ page: snapshot.key, steps: [make(ref)], client: CLIENT },
						signal,
					);
					if (outcome.error === undefined) return "runs";
					return /must type into this field themselves|never works on sign-in/.test(
						outcome.error,
					)
						? "refused"
						: outcome.error;
				}),
			);
		}
		return one(cells);
	};
	const card = { role: "button", name: "Delete" };
	const reads = await neverAsking();
	const shows = await neverAsking();
	const goes = await neverAsking();
	const went: unknown[] = [];
	const navigate = navigationTools(
		{
			target: async () => goes.tab,
			current: async () => goes.tab,
			tab: async () => goes.tab,
			page: async () => ({ url: PAGE, title: "" }),
			history: async () => ({}),
			go: async (_tab: number, to: unknown) => {
				went.push(to);
				return "complete" as const;
			},
		} as unknown as NavigationChrome,
		navigationAsk({ neverAsk: goes.neverAsk, ask: goes.ask }),
		async () => {},
	).find((t) => t.name === "navigate");
	return {
		"page tool, read-only": await tool({ readOnlyHint: true }),
		"page tool, ordinary": await tool({}),
		"page tool, consequential": await tool({ consequentialHint: true }),
		snapshot: await reads.cell(() =>
			ran(reads.host.control.snapshot({ client: CLIENT })),
		),
		// The gate of `browser_screenshot`; its picture is the browser's.
		screenshot: await shows.cell(() =>
			ran(
				shows.host.control.inTab(undefined, async () => {}, {
					client: CLIENT,
					call: signal,
					tool: "browser_screenshot",
				}),
			),
		),
		"hover / click at a point / drag": await steps([
			["More", (ref) => ({ op: "hover", ref })],
			[undefined, () => ({ op: "click", ref: { x: 10, y: 10 } })],
			["More", (to) => ({ op: "drag", ref: { x: 10, y: 10 }, to })],
		]),
		"click / type / key / scroll / select": await steps([
			["More", (ref) => ({ op: "click", ref })],
			["Name", (ref) => ({ op: "type", ref, text: "Ada" })],
			["Name", (ref) => ({ op: "key", key: "ArrowDown", ref })],
			[undefined, () => ({ op: "scroll", direction: "down" })],
			["Size", (ref) => ({ op: "select", ref, values: ["M"] })],
		]),
		"risky step": await steps([
			["Continue", (ref) => ({ op: "click", ref })],
			["Email", (ref) => ({ op: "type", ref, text: "a@b.c", submit: true })],
			["Email", (ref) => ({ op: "key", key: "Enter", ref })],
			["Delete account", (ref) => ({ op: "click", ref })],
			["Other shop", (ref) => ({ op: "click", ref })],
			[undefined, () => ({ op: "drag", ref: { x: 10, y: 10 }, to: card })],
			["Apply code", (ref) => ({ op: "click", ref })],
		]),
		// Not read, so no reference: at a point in it.
		"a step in a frame that shows a sign-in, settings or vault page":
			await steps(
				[
					[undefined, () => ({ op: "click", ref: { x: 10, y: 10 } })],
					[undefined, () => ({ op: "hover", ref: { x: 10, y: 10 } })],
				],
				"#consent",
			),
		"going to another site": await goes.cell(async () => {
			const answer = await ran(
				Promise.resolve(
					navigate?.execute({ url: "https://other.example/" }, {
						signal,
						client: CLIENT,
					} as never),
				),
			);
			return went.length === 1 ? answer : "did not go";
		}),
		"typing into a password or card field": await steps([
			["Password", (ref) => ({ op: "type", ref, text: "x" })],
			["Card number", (ref) => ({ op: "type", ref, text: "4111" })],
		]),
	};
}

describe("the decision table (iteration 61, PR 2 and 3)", () => {
	test("each cell is what the code does", async () => {
		const document = fixture();
		const found = risks(document);
		// The risky findings are risky, the ordinary ones not, the secret refused.
		for (const risk of found.risky) {
			expect(risk.refuse).toBeUndefined();
			expect(risk.reasons.length).toBeGreaterThan(0);
		}
		for (const risk of [...found.pointer, ...found.ordinary])
			expect(risk).toEqual({ reasons: [] });
		for (const risk of [...found.secret, ...found.blocked])
			expect(risk.refuse).toBeDefined();
		expect(readOnlyOf({ readOnlyHint: true })).toBe(true);

		const computed: Record<string, Record<Column, string>> = {};
		for (const row of Object.keys(TABLE))
			computed[row] = {} as Record<Column, string>;
		for (const { column, level } of COLUMNS) {
			const set = (row: string, cell: string) => {
				(computed[row] as Record<Column, string>)[column] = cell;
			};
			set("page tool, read-only", pageTool({ readOnlyHint: true }));
			set("page tool, ordinary", pageTool({}));
			set("page tool, consequential", pageTool({ consequentialHint: true }));
			set("snapshot", reading(level));
			set("screenshot", reading(level));
			set(
				"hover / click at a point / drag",
				one(found.pointer.map((r) => step(level, r))),
			);
			set(
				"click / type / key / scroll / select",
				one(found.ordinary.map((r) => step(level, r))),
			);
			set("risky step", one(found.risky.map((r) => step(level, r))));
			// The navigation tools ask at every level (navigation.test.ts).
			set("going to another site", "asks");
			set(
				"typing into a password or card field",
				one(found.secret.map((r) => step(level, r))),
			);
			set(
				"a step in a frame that shows a sign-in, settings or vault page",
				one(found.blocked.map((r) => step(level, r))),
			);
		}
		for (const [row, cell] of Object.entries(await neverAskColumn()))
			(computed[row] as Record<Column, string>).YOLO = cell;
		expect(computed).toEqual(TABLE);
	});
});
