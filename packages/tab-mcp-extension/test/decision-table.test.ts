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
 * The YOLO column is PR 3's ("Never ask (YOLO)", not built yet): the steps'
 * cells come from `gate()` and `decide()` with `yolo` true, which PR 2
 * already wires; the page tools' and the navigation's are the brief's.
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
import {
	clickRisk,
	dragRisk,
	keyRisk,
	parseKey,
	type Risk,
	scrollRisk,
	selectRisk,
	typeRisk,
} from "../src/control/risk.ts";
import { consequentialOf, type Hints, readOnlyOf } from "../src/hints.ts";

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
<canvas id="canvas" aria-label="Diagram"></canvas>`;

/** The risk check's findings for each kind of step, on one page. */
function risks(document: Document): {
	pointer: Risk[];
	ordinary: Risk[];
	risky: Risk[];
	secret: Risk[];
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
		],
		secret: [typeRisk($(document, "#password"), context)],
	};
}

const COLUMNS: { column: Column; level: Level; yolo: boolean }[] = [
	{ column: "1", level: 1, yolo: false },
	{ column: "2", level: 2, yolo: false },
	{ column: "3", level: 3, yolo: false },
	{ column: "4", level: 4, yolo: false },
	// PR 3: "Never ask" on, the site at level 1 (it lifts every level).
	{ column: "YOLO", level: 1, yolo: true },
];

const pageTool = (hints: Hints, yolo: boolean): string =>
	yolo || !consequentialOf(hints) ? "runs" : "asks";

/** A reading call (need 2): the level's gate, then it runs. */
function reading(level: Level, yolo: boolean): string {
	return gate(level, 2, yolo) === "go" ? "runs" : "asks level, then runs";
}

/** A step (need 3): the level's gate, with what `decide()` says at the level the user's Allow gives. */
function step(level: Level, yolo: boolean, risk: Risk): string {
	const need: Need = 3;
	const asked = gate(level, need, yolo) === "ask";
	const decision = decide({
		level: asked ? need : level,
		yolo,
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

describe("the decision table (iteration 61, PR 2)", () => {
	test("each cell is what the code does", () => {
		const document = page(FIXTURE);
		const found = risks(document);
		// The risky findings are risky, the ordinary ones not, the secret refused.
		for (const risk of found.risky) {
			expect(risk.refuse).toBeUndefined();
			expect(risk.reasons.length).toBeGreaterThan(0);
		}
		for (const risk of [...found.pointer, ...found.ordinary])
			expect(risk).toEqual({ reasons: [] });
		expect(found.secret[0]?.refuse).toBeDefined();
		expect(readOnlyOf({ readOnlyHint: true })).toBe(true);

		const computed: Record<string, Record<Column, string>> = {};
		for (const row of Object.keys(TABLE))
			computed[row] = {} as Record<Column, string>;
		for (const { column, level, yolo } of COLUMNS) {
			const set = (row: string, cell: string) => {
				(computed[row] as Record<Column, string>)[column] = cell;
			};
			set("page tool, read-only", pageTool({ readOnlyHint: true }, yolo));
			set("page tool, ordinary", pageTool({}, yolo));
			set(
				"page tool, consequential",
				pageTool({ consequentialHint: true }, yolo),
			);
			set("snapshot", reading(level, yolo));
			set("screenshot", reading(level, yolo));
			set(
				"hover / click at a point / drag",
				one(found.pointer.map((r) => step(level, yolo, r))),
			);
			set(
				"click / type / key / scroll / select",
				one(found.ordinary.map((r) => step(level, yolo, r))),
			);
			set("risky step", one(found.risky.map((r) => step(level, yolo, r))));
			// The navigation tools ask at every level (navigation.test.ts); PR 3 lifts it.
			set("going to another site", yolo ? "runs" : "asks");
			set(
				"typing into a password or card field",
				one(found.secret.map((r) => step(level, yolo, r))),
			);
		}
		expect(computed).toEqual(TABLE);
	});
});
