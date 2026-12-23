/**
 * Hover, a click at a point and drag (iteration 59, PR 7) in the engine,
 * on happy-dom: no layout, so the hit test is the page's
 * `elementsFromPoint`, stubbed; HTML drag and drop with a real
 * `DataTransfer` and the boxes in the browser tests (`pointing.ts`).
 */

import { afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { Engine } from "../src/control/engine.ts";
import {
	type RunRequest,
	type Step,
	VIEW_GLOBAL,
} from "../src/control/protocol.ts";
import { keepView, noteView } from "../src/control/view.ts";

const PAGE = "https://board.example/";
let windows: Window[] = [];
afterEach(() => {
	for (const w of windows) w.close();
	windows = [];
	Reflect.deleteProperty(globalThis, VIEW_GLOBAL);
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

/** The hit test: what `at` returns is at every point. */
function hits(document: Document, at: () => Element | null): void {
	document.elementsFromPoint = () => {
		const element = at();
		return element ? [element] : [];
	};
}

const fast = {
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
} as const;

const run = (engine: Engine, steps: Step[], more: Partial<RunRequest> = {}) =>
	engine.run({
		key: engine.key,
		origin: new URL(PAGE).origin,
		href: PAGE,
		ask: "risky",
		steps,
		...more,
	});

const refOf = (text: string, name: string) => {
	const line = text.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name} in\n${text}`);
	return ref;
};

describe("hover (iteration 59, PR 7)", () => {
	test("a menu the page opens on mouseenter: hover, then its item by role and name, in one call", async () => {
		const document = page(`
			<nav><button id="file" aria-haspopup="menu">File</button></nav>
			<div role="menu" id="menu" hidden>
				<div role="menuitem" tabindex="0" id="save">Save as</div>
			</div>`);
		const saved: string[] = [];
		$(document, "#file").addEventListener("mouseenter", () =>
			$(document, "#menu").removeAttribute("hidden"),
		);
		$(document, "#save").addEventListener("click", () => saved.push("save"));
		const engine = new Engine(document, fast);
		const file = refOf(engine.snapshot().outline, "File");
		const result = await run(engine, [
			{ op: "hover", ref: file },
			{ op: "click", ref: { role: "menuitem", name: "Save as" } },
		]);
		expect(result.error).toBeUndefined();
		expect(result.steps).toHaveLength(2);
		expect(saved).toEqual(["save"]);
	});

	test("a hover the page does not answer (CSS :hover only) does not end the batch", async () => {
		const document = page(
			`<button id="a">Tip</button><button id="b">Next</button>`,
		);
		let clicks = 0;
		$(document, "#b").addEventListener("click", () => clicks++);
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "hover", ref: refOf(text, "Tip") },
			{ op: "click", ref: refOf(text, "Next") },
		]);
		expect(result.error).toBeUndefined();
		expect(result.ended).toBeUndefined();
		expect(clicks).toBe(1);
	});

	test("at level 3 a hover is an action the batch question lists", async () => {
		const document = page(`<button id="a">Tip</button>`);
		const engine = new Engine(document, fast);
		const asked = await run(
			engine,
			[{ op: "hover", ref: refOf(engine.snapshot().outline, "Tip") }],
			{ ask: "every" },
		);
		expect(asked.ask?.steps).toEqual([
			expect.objectContaining({
				verb: "move the pointer over",
				target: "button “Tip”",
			}),
		]);
	});
});

describe("a click at a point (iteration 59, PR 7)", () => {
	test("the element there is clicked and named in the answer, with its reference", async () => {
		const document = page(
			`<canvas id="c" role="img" aria-label="Diagram" width="300" height="200"></canvas>`,
		);
		const canvas = $(document, "#c");
		const points: [number, number][] = [];
		canvas.addEventListener("click", (event) => {
			const mouse = event as MouseEvent;
			points.push([mouse.clientX, mouse.clientY]);
		});
		hits(document, () => canvas);
		const engine = new Engine(document, fast);
		engine.snapshot();
		const result = await run(engine, [{ op: "click", ref: { x: 120, y: 80 } }]);
		expect(result.error).toBeUndefined();
		expect(points).toEqual([[120, 80]]);
		expect(result.steps[0]?.notes[0]).toBe('The point was on img "Diagram".');
	});

	test("the risk check is on the element hit: a Delete button asks, the question names it at the point; an Allow is for that element", async () => {
		const document = page(
			`<button id="del">Delete</button><button id="other">Delete</button>`,
		);
		let deleted = 0;
		$(document, "#del").addEventListener("click", () => deleted++);
		$(document, "#other").addEventListener("click", () => deleted++);
		let at: Element = $(document, "#del");
		hits(document, () => at);
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const step: Step = { op: "click", ref: { x: 10, y: 20 } };
		const asked = await run(engine, [step]);
		expect(asked.ask).toMatchObject({
			verb: "click",
			target: "button “Delete” at (10, 20)",
			reasons: ["its words say “delete”"],
		});
		expect(deleted).toBe(0);
		// Another element at the point now: the Allow does not cover it.
		at = $(document, "#other");
		const moved = await run(engine, [step], {
			allowed: { index: 0, token: asked.ask?.token ?? "" },
		});
		expect(moved.error?.message).toBe(
			"The page changed while the user was asked; nothing was done.",
		);
		expect(deleted).toBe(0);
		// The same element: it runs, and the answer names it with its reference.
		at = $(document, "#del");
		const again = await run(engine, [step]);
		const allowed = await run(engine, [step], {
			allowed: { index: 0, token: again.ask?.token ?? "" },
		});
		expect(allowed.error).toBeUndefined();
		expect(deleted).toBe(1);
		expect(allowed.steps[0]?.notes[0]).toBe(
			`The point was on button "Delete" [${/\[(e\d+)\]/.exec(text)?.[1]}].`,
		);
	});

	test("an icon inside a button: the button is what it hits, as the answer and the risk check say", async () => {
		const document = page(
			`<button id="buy"><span id="icon">🛒</span> Buy now</button>`,
		);
		hits(document, () => $(document, "#icon"));
		const engine = new Engine(document, fast);
		const asked = await run(engine, [{ op: "click", ref: { x: 5, y: 5 } }]);
		expect(asked.ask?.target).toBe("button “🛒 Buy now” at (5, 5)");
		expect(asked.ask?.reasons).toEqual(["its words say “buy”"]);
	});

	test("text in a div with a click handler: the div's words count, as for its reference (review of PR 347)", async () => {
		const document = page(
			`<div id="acct" onclick="void 0"><span id="t">Delete account</span></div>`,
		);
		hits(document, () => $(document, "#t"));
		const engine = new Engine(document, fast);
		const asked = await run(engine, [{ op: "click", ref: { x: 5, y: 5 } }]);
		expect(asked.ask?.target).toBe("clickable “Delete account” at (5, 5)");
		expect(asked.ask?.reasons).toEqual(["its words say “delete”"]);
	});

	test("a button the snapshot did not show is named as itself, not as what it is in (review of PR 347)", async () => {
		const document = page(
			`<dialog open id="d"><button id="b">Delete</button></dialog>`,
		);
		hits(document, () => $(document, "#b"));
		const engine = new Engine(document, fast);
		const asked = await run(engine, [{ op: "click", ref: { x: 5, y: 5 } }]);
		expect(asked.ask?.target).toBe("button “Delete” at (5, 5)");
	});

	test("in a frame that moved while the user was asked: the Allow holds for the same element at the AI app's own point, not for another", async () => {
		const document = page(
			`<button id="b">Delete</button><button id="c">Delete</button>`,
		);
		let at = "#b";
		hits(document, () => $(document, at));
		let clicks = 0;
		$(document, "#b").addEventListener("click", () => clicks++);
		const engine = new Engine(document, fast);
		const click = (x: number): Step => ({
			op: "click",
			ref: { x, y: 5, inTab: { x: 105, y: 55 } },
		});
		const asked = await run(engine, [click(5)]);
		expect(asked.ask?.target).toBe("button “Delete” at (105, 55)");
		const allowed = { index: 0, token: asked.ask?.token ?? "" };
		const ran = await run(engine, [click(9)], { allowed });
		expect(ran.error).toBeUndefined();
		expect(clicks).toBe(1);

		const again = await run(engine, [click(5)]);
		at = "#c";
		const other = await run(engine, [click(9)], {
			allowed: { index: 0, token: again.ask?.token ?? "" },
		});
		expect(other.error?.message).toContain("changed while the user was asked");
	});

	test("refused: a frame of another site, a point out of the viewport, nothing there; a page key is needed", async () => {
		const document = page(
			`<iframe id="f" src="https://ads.example/x" title="Ad"></iframe>`,
		);
		const frame = $(document, "#f");
		Object.defineProperty(frame, "contentDocument", { get: () => null });
		let at: Element | null = frame;
		hits(document, () => at);
		const engine = new Engine(document, fast);
		const cross = await run(engine, [{ op: "click", ref: { x: 5, y: 5 } }]);
		expect(cross.error?.message).toBe(
			"The point (5, 5) is in a frame of another site (https://ads.example): browser control does not act in it, so nothing was done.",
		);
		const outside = await run(engine, [
			{ op: "click", ref: { x: 5000, y: 5 } },
		]);
		expect(outside.error?.message).toMatch(
			/^The point \(5000, 5\) is outside the page's viewport \(1024×768 CSS pixels\)/,
		);
		at = null;
		const none = await run(engine, [{ op: "click", ref: { x: 5, y: 5 } }]);
		expect(none.error?.message).toBe(
			"Nothing in the page is at the point (5, 5).",
		);
		const keyless = await engine.run({
			origin: new URL(PAGE).origin,
			href: PAGE,
			ask: "risky",
			steps: [{ op: "click", ref: { x: 5, y: 5 } }],
		});
		expect(keyless.error?.message).toMatch(/needs its page key/);
	});

	test("a same-origin frame: the element in it at the point, the point in the frame's own viewport", async () => {
		const document = page(`<iframe id="f" title="Same"></iframe>`);
		const frame = $(document, "#f") as HTMLIFrameElement;
		const inner = page(`<button id="in">Inside</button>`);
		Object.defineProperty(frame, "contentDocument", { get: () => inner });
		frame.getBoundingClientRect = () =>
			({ left: 100, top: 50, width: 300, height: 200 }) as DOMRect;
		hits(document, () => frame);
		const seen: [number, number][] = [];
		inner.elementsFromPoint = (x, y) => {
			seen.push([x, y]);
			return [$(inner, "#in")];
		};
		let clicks = 0;
		$(inner, "#in").addEventListener("click", () => clicks++);
		const engine = new Engine(document, fast);
		const result = await run(engine, [{ op: "click", ref: { x: 130, y: 70 } }]);
		expect(result.error).toBeUndefined();
		expect(clicks).toBe(1);
		expect(seen[0]).toEqual([30, 20]);
	});
});

/** The draggable card's reference: its line has no name of its own (the heading in it says it). */
const cardOf = (text: string) => {
	const ref = /clickable \[draggable\] \[(e\d+)\]/.exec(text)?.[1];
	if (!ref) throw new Error(`no draggable card in\n${text}`);
	return ref;
};

describe("drag (iteration 59, PR 7)", () => {
	/** A board: a card the page made draggable, two columns, a trash. */
	const board = () =>
		page(`
			<section id="todo"><h2>To Do</h2>
				<div id="card" draggable="true"><h3>Fix login bug</h3></div>
			</section>
			<section id="done"><h2 id="done-title">Done</h2></section>
			<div id="trash" role="region" aria-label="Delete card"></div>`);

	test("the outline gives a draggable card a reference and says it is draggable", () => {
		const engine = new Engine(board(), fast);
		expect(engine.snapshot().outline).toMatch(
			/clickable \[draggable\] \[e\d+\]:\n {2}- heading "Fix login bug"/,
		);
	});

	test("onto a heading by role and name (any element that shows): the pointer goes there and the page's drop handler runs", async () => {
		const document = board();
		const moved: string[] = [];
		// The page's own pointer code (happy-dom keeps no DataTransfer in a DragEvent).
		$(document, "#card").addEventListener("mousedown", (e) =>
			e.preventDefault(),
		);
		document.addEventListener("pointerup", (event) => {
			const column = (event.target as Element).closest("section");
			if (column) {
				moved.push(column.id);
				column.append($(document, "#card"));
			}
		});
		hits(document, () => $(document, "#done-title"));
		const engine = new Engine(document, fast);
		const card = cardOf(engine.snapshot().outline);
		const result = await run(engine, [
			{ op: "drag", ref: card, to: { role: "heading", name: "Done" } },
		]);
		expect(result.error).toBeUndefined();
		expect(moved).toEqual(["done"]);
		expect(result.steps[0]?.notes).toEqual([]);
	});

	test("the drop target's words count: onto a trash asks, naming both ends; an Allow is for that drop target", async () => {
		const document = board();
		let up = 0;
		// HTML drag and drop: the card is draggable (happy-dom keeps no drop).
		document.addEventListener("dragstart", () => up++);
		hits(document, () => $(document, "#trash"));
		const engine = new Engine(document, fast);
		const card = cardOf(engine.snapshot().outline);
		const step: Step = {
			op: "drag",
			ref: card,
			to: { role: "region", name: "Delete card" },
		};
		const asked = await run(engine, [step]);
		expect(asked.ask).toMatchObject({
			verb: "drag",
			target: "clickable “Fix login bug” onto region “Delete card”",
			reasons: ["the drop target's words say “delete”"],
		});
		expect(up).toBe(0);
		// Another element with the same role and name now: not the one allowed.
		const trash = $(document, "#trash");
		const copy = trash.cloneNode() as Element;
		trash.replaceWith(copy);
		hits(document, () => copy);
		const swapped = await run(engine, [step], {
			allowed: { index: 0, token: asked.ask?.token ?? "" },
		});
		expect(swapped.error?.message).toBe(
			"The page changed while the user was asked; nothing was done.",
		);
		expect(up).toBe(0);
		const again = await run(engine, [step]);
		const allowed = await run(engine, [step], {
			allowed: { index: 0, token: again.ask?.token ?? "" },
		});
		expect(allowed.error).toBeUndefined();
		expect(up).toBe(1);
	});

	test("from a point to a point: both named in the answer; into another site's frame is refused", async () => {
		const document = page(
			`<canvas id="c" role="img" aria-label="Diagram"></canvas><iframe id="f" src="https://ads.example/"></iframe>`,
		);
		const canvas = $(document, "#c");
		const frame = $(document, "#f");
		Object.defineProperty(frame, "contentDocument", { get: () => null });
		let at: (x: number) => Element = () => canvas;
		document.elementsFromPoint = (x) => [at(x)];
		const moves: number[] = [];
		canvas.addEventListener("pointermove", (event) =>
			moves.push((event as PointerEvent).clientX),
		);
		const engine = new Engine(document, fast);
		const result = await run(engine, [
			{ op: "drag", ref: { x: 10, y: 10 }, to: { x: 110, y: 10 } },
		]);
		expect(result.error).toBeUndefined();
		expect(result.steps[0]?.notes).toEqual([
			'It began on img "Diagram".',
			'It ended on img "Diagram".',
		]);
		expect(moves.at(-1)).toBe(110);
		// What a canvas draws is not seen: the steps after one go on, by a point
		// on what lies over it too; elsewhere a dead click by a point ends them.
		const over = document.createElement("div");
		document.body.append(over);
		const two: Step[] = [
			{ op: "click", ref: { x: 10, y: 10 } },
			{ op: "click", ref: { x: 20, y: 10 } },
		];
		expect((await run(engine, two)).steps).toHaveLength(2);
		document.elementsFromPoint = () => [over, canvas];
		expect((await run(engine, two)).steps).toHaveLength(2);
		document.elementsFromPoint = () => [over];
		const dead = await run(engine, two);
		expect(dead.steps).toHaveLength(1);
		expect(dead.steps[0]?.notes.at(-1)).toBe(
			"The page did not react to the click (no change seen).",
		);
		document.elementsFromPoint = (x) => [at(x)];
		at = (x) => (x > 100 ? frame : canvas);
		const into = await run(engine, [
			{ op: "drag", ref: { x: 10, y: 10 }, to: { x: 200, y: 10 } },
		]);
		expect(into.error?.message).toBe(
			"The point (200, 10) is in a frame of another site (https://ads.example): browser control does not act in it, so nothing was done.",
		);
	});

	test("a part of the drop target that weighs more takes the drop: refused, naming it (review of PR 347)", async () => {
		const document = page(`
			<div id="card" draggable="true">Report</div>
			<div role="region" aria-label="Folders" id="folders">
				<div role="button" id="bin" aria-label="Delete forever">Bin</div>
			</div>`);
		let started = 0;
		document.addEventListener("dragstart", () => started++);
		hits(document, () => $(document, "#bin"));
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{
				op: "drag",
				ref: refOf(text, "Report"),
				to: { role: "region", name: "Folders" },
			},
		]);
		expect(result.error?.message).toBe(
			'The drop would land on button "Delete forever", inside the drop target, which weighs more (the drop target\'s words say “delete”): give it as the drop target, by its reference or a point, so that it is weighed. Nothing was done.',
		);
		expect(started).toBe(0);
	});

	test("a drag that starts on a control weighs the control's words (review of PR 347)", async () => {
		const document = board();
		document.body.insertAdjacentHTML(
			"beforeend",
			`<button id="del">Delete</button>`,
		);
		hits(document, () => $(document, "#done-title"));
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const asked = await run(engine, [
			{
				op: "drag",
				ref: refOf(text, "Delete"),
				to: { role: "heading", name: "Done" },
			},
		]);
		expect(asked.ask?.reasons).toEqual([
			"the dragged control's words say “delete”",
		]);
	});

	test("a batch's Allow binds a drop target by a point; one an earlier step brings up is weighed when it runs (review of PR 347)", async () => {
		const document = board();
		document.body.insertAdjacentHTML(
			"beforeend",
			`<button id="open">Show archive</button><div id="slot"></div>`,
		);
		$(document, "#open").addEventListener("click", () => {
			$(document, "#slot").innerHTML =
				`<div id="archive" role="region" aria-label="Archive"></div>`;
		});
		let started = 0;
		document.addEventListener("dragstart", () => started++);
		let at: Element = $(document, "#done-title");
		hits(document, () => at);
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const card = cardOf(text);
		// A point: another element there by the time it runs is not covered.
		const onto: Step = { op: "drag", ref: card, to: { x: 40, y: 40 } };
		const asked = await run(engine, [onto], { ask: "every" });
		expect(asked.ask?.steps).toHaveLength(1);
		at = $(document, "#todo");
		const moved = await run(engine, [onto], {
			ask: "every",
			allowed: { index: 0, token: asked.ask?.token ?? "" },
		});
		expect(moved.steps).toHaveLength(0);
		expect(started).toBe(0);
		// By role and name, brought up by the step before: the question lists it.
		const plan: Step[] = [
			{ op: "click", ref: refOf(text, "Show archive") },
			{ op: "drag", ref: card, to: { role: "region", name: "Archive" } },
		];
		const batch = await run(engine, plan, { ask: "every" });
		expect(batch.error).toBeUndefined();
		expect(batch.ask?.steps).toHaveLength(2);
		at = document.createElement("div");
		hits(document, () => document.querySelector("#archive"));
		const done = await run(engine, plan, {
			ask: "every",
			allowed: { index: 0, token: batch.ask?.token ?? "" },
		});
		expect(done.error).toBeUndefined();
		expect(done.steps).toHaveLength(2);
		expect(started).toBe(1);
	});

	test("a file field at either end is refused", async () => {
		const document = page(
			`<div id="card" draggable="true">Report</div><input type="file" aria-label="Upload">`,
		);
		hits(document, () => $(document, "input"));
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "drag", ref: refOf(text, "Report"), to: { x: 5, y: 5 } },
		]);
		expect(result.error?.message).toBe(
			"Choosing a file is for the user to do.",
		);
	});
});

describe("a point after the page scrolled", () => {
	const SCROLLED =
		/^The page has scrolled since the last screenshot, .+ \(5, 5\) now: this step did nothing\./;
	const step: Step = { op: "click", ref: { x: 5, y: 5 } };

	test("refused until the next screenshot; a failed one changes nothing", async () => {
		const document = page(
			`<div id="list"><button id="a">Open</button></div><textarea id="t"></textarea>`,
		);
		let clicks = 0;
		$(document, "#a").addEventListener("click", () => clicks++);
		let at = $(document, "#a");
		hits(document, () => at);
		const engine = new Engine(document, fast);
		engine.snapshot();
		const error = async () => (await run(engine, [step])).error?.message;
		const list = $(document, "#list");

		noteView(VIEW_GLOBAL, "one", 1_000, document);
		keepView(VIEW_GLOBAL, "one", Date.now());
		list.scrollTop = 2;
		expect(await error()).toBeUndefined();
		list.scrollTop = 30;
		expect(await error()).toMatch(SCROLLED);
		expect(clicks).toBe(1);

		// Noted, but the AI app got no picture: the older one's still.
		noteView(VIEW_GLOBAL, "two", 1_000, document);
		expect(await error()).toMatch(SCROLLED);
		keepView(VIEW_GLOBAL, "two", Date.now());
		expect(await error()).toBeUndefined();

		// A field's own text scrolls as it is typed into.
		at = $(document, "#t");
		at.scrollTop = 40;
		expect(await error()).toBeUndefined();

		// A picture whose view was not noted: no view, not the older one's.
		at = $(document, "#a");
		list.scrollTop = 60;
		expect(await error()).toMatch(SCROLLED);
		keepView(VIEW_GLOBAL, "", Date.now());
		expect(await error()).toBeUndefined();
	});

	test("a drop target too", async () => {
		const document = page(
			`<div id="list"><div id="knob" tabindex="0">Knob</div></div>`,
		);
		const engine = new Engine(document, fast);
		engine.snapshot();
		noteView(VIEW_GLOBAL, "one", 1_000, document);
		keepView(VIEW_GLOBAL, "one", Date.now());
		$(document, "#list").scrollTop = 30;
		hits(document, () => $(document, "#knob"));
		const text = engine.snapshot().outline;
		const dragged = await run(engine, [
			{ op: "drag", ref: refOf(text, "Knob"), to: { x: 5, y: 5 } },
		]);
		expect(dragged.error?.message).toMatch(SCROLLED);
	});

	test("not noted in time: no view, so nothing is refused; noted after the picture was taken, neither", async () => {
		const document = page(`<div id="list"><button id="a">Open</button></div>`);
		hits(document, () => $(document, "#a"));
		const engine = new Engine(document, fast);
		engine.snapshot();
		const list = $(document, "#list");
		const until = Date.now();
		for (const [budget, till] of [
			[-1, until + 60_000],
			[1_000, until - 1],
		] as const) {
			noteView(VIEW_GLOBAL, "one", budget, document);
			keepView(VIEW_GLOBAL, "one", till);
			list.scrollTop += 30;
			expect((await run(engine, [step])).error).toBeUndefined();
		}
	});
});
