/**
 * The actions' batch (iteration 57, PR 4a) on happy-dom: `wait_for`, one
 * question for a batch, links to another tab, a step that did nothing.
 */

import { describe, expect, test } from "bun:test";
import type { Window } from "happy-dom";
import {
	ALLOWED_BATCH,
	DID_NOTHING_AGAIN,
	Engine,
} from "../src/control/engine.ts";
import {
	type RunRequest,
	type Step,
	TIME_UP,
} from "../src/control/protocol.ts";
import { $, PAGE, testPages } from "./control-dom.ts";

const { page } = testPages();

describe("the actions' batch (PR 4a)", () => {
	const waits = {
		reaction: 5,
		late: 20,
		quiet: 5,
		cap: 100,
		scroll: 1,
		ready: 100,
		poll: 2,
		waitFor: 100,
	};
	const make = (document: Document) =>
		new Engine(document, { layout: false, waits });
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
		const found = text.split("\n").find((l) => l.includes(`"${name}"`));
		const ref = /\[(e\d+)\]/.exec(found ?? "")?.[1];
		if (!ref) throw new Error(`no ref for ${name} in\n${text}`);
		return ref;
	};

	test("wait_for: until the text shows, or no longer does; not in time ends the batch", async () => {
		const document = page(`<button id="b">Load</button><p id="p">Sending</p>`);
		$(document, "#b").addEventListener("click", () => {
			$(document, "#b").setAttribute("aria-busy", "true");
			setTimeout(() => {
				$(document, "#p").textContent = "Order   RECEIVED";
			}, 20);
		});
		const engine = make(document);
		const ref = refOf(engine.snapshot().outline, "Load");
		const shown = await run(engine, [
			{ op: "click", ref },
			{ op: "wait_for", text: "order received" },
			{ op: "wait_for", text: "Sending", gone: true },
		]);
		expect(shown.error).toBeUndefined();
		expect(shown.steps).toHaveLength(3);
		const late = await run(engine, [{ op: "wait_for", text: "Shipped" }]);
		expect(late.error).toEqual({
			index: 0,
			message: "“Shipped” did not show within 0.1 s.",
		});
		const stays = await run(engine, [
			{ op: "wait_for", text: "received", gone: true },
		]);
		expect(stays.error?.message).toBe("“received” still showed after 0.1 s.");
		const empty = await run(engine, [{ op: "wait_for", text: "  " }]);
		expect(empty.error?.message).toBe("wait_for needs a text.");
	});

	test("finding 6: wait_for's timeout waits longer than the default; the call's budget ends it first, and says so", async () => {
		const document = page(`<p id="p">Sending</p>`);
		setTimeout(() => {
			$(document, "#p").textContent = "Shipped";
		}, 200);
		const engine = make(document);
		const short = await run(engine, [{ op: "wait_for", text: "Shipped" }]);
		expect(short.error?.message).toBe("“Shipped” did not show within 0.1 s.");
		const long = await run(engine, [
			{ op: "wait_for", text: "Shipped", timeout: 1_000 },
		]);
		expect(long.error).toBeUndefined();
		const budget = await run(
			engine,
			[{ op: "wait_for", text: "Delivered", timeout: 1_000 }],
			{ budget: 150 },
		);
		expect(budget.error?.message).toMatch(
			/^“Delivered” did not show within 0\.[12] s \(the rest of the call's 30 s; call again to wait longer\)\.$/,
		);
	});

	test("finding 3: beforeunload is a page that may leave (the step ends the run, leaving); pagehide is one that left", async () => {
		const document = page(
			`<button id="go">Go</button><button id="b">B</button>`,
		);
		const window = document.defaultView as unknown as Window;
		$(document, "#go").addEventListener("click", () => {
			window.dispatchEvent(new window.Event("beforeunload"));
		});
		const engine = make(document);
		const outline = engine.snapshot().outline;
		const go = refOf(outline, "Go");
		const b = refOf(outline, "B");
		const leaving = await run(engine, [
			{ op: "click", ref: go },
			{ op: "click", ref: b },
		]);
		expect(leaving.steps).toEqual([{ notes: [], leaving: true }]);
		expect(leaving.error).toBeUndefined();
		// It stayed (a download): the next run starts afresh.
		const stayed = await run(engine, [{ op: "click", ref: b }]);
		expect(stayed.steps[0]?.leaving).toBeUndefined();
		expect(stayed.steps[0]?.left).toBeUndefined();
		$(document, "#go").addEventListener("click", () => {
			window.dispatchEvent(new window.Event("pagehide"));
		});
		const left = await run(engine, [
			{ op: "click", ref: go },
			{ op: "click", ref: b },
		]);
		expect(left.steps).toHaveLength(1);
		expect(left.steps[0]?.left).toBe(true);
	});

	test("Ask before every action: one question for the batch, the risky steps marked; Allow runs them and stops after the first risky one", async () => {
		const document = page(
			`<form id="f"><input aria-label="Qty" name="qty"><button>Place order</button></form><button id="more">More</button>`,
		);
		let submits = 0;
		let mores = 0;
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			submits++;
			$(document, "#f").setAttribute("data-sent", "");
		});
		$(document, "#more").addEventListener("click", () => mores++);
		const engine = make(document);
		const text = engine.snapshot().outline;
		const steps: Step[] = [
			{ op: "type", ref: refOf(text, "Qty"), text: "2" },
			{ op: "wait_for", text: "Place order" },
			{ op: "click", ref: refOf(text, "Place order") },
			{ op: "click", ref: refOf(text, "More") },
		];
		const asked = await run(engine, steps, { ask: "every" });
		expect(asked.steps).toEqual([]);
		expect(asked.ask).toMatchObject({
			index: 0,
			verb: "do",
			target: "4 steps",
			reasons: [],
			stopsAfter: 2,
			steps: [
				{ verb: "type into", target: "textbox “Qty”", reasons: [], text: "2" },
				{ verb: "wait for", target: "“Place order”", reasons: [] },
				{
					verb: "click",
					target: "button “Place order”",
					reasons: ["it submits a form", "its words say “place order”"],
				},
				{ verb: "click", target: "button “More”", reasons: [] },
			],
		});
		const allowed = await run(engine, steps, {
			ask: "every",
			allowed: { index: 0, token: asked.ask?.token ?? "", offset: 0 },
		});
		expect(allowed.error).toBeUndefined();
		expect(allowed.ask).toBeUndefined();
		expect(allowed.steps).toHaveLength(3);
		expect(allowed.ended).toEqual({ index: 3, message: ALLOWED_BATCH });
		expect(submits).toBe(1);
		expect(mores).toBe(0);
		// The batch's Allow is used up.
		const again = await run(engine, steps.slice(3), {
			ask: "every",
			allowed: { index: 0, token: asked.ask?.token ?? "", offset: 3 },
		});
		expect(again.error?.message).toBe(
			"The page changed while the user was asked; nothing was done.",
		);
		expect(mores).toBe(0);
	});

	test("Ask before every action: Enter after typing is judged in the field; a step risky only now asks on its own; only waits ask nothing", async () => {
		const document = page(
			`<form id="f"><input aria-label="Comment" name="c"></form><button id="go">Go</button>`,
		);
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			$(document, "#f").setAttribute("data-sent", "");
		});
		const engine = make(document);
		const text = engine.snapshot().outline;
		const asked = await run(
			engine,
			[
				{ op: "type", ref: refOf(text, "Comment"), text: "Hi" },
				{ op: "key", key: "Enter" },
			],
			{ ask: "every" },
		);
		expect(asked.ask?.steps?.[1]).toMatchObject({
			verb: "press Enter in",
			target: "textbox “Comment”",
		});
		expect(asked.ask?.steps?.[1]?.reasons.length).toBeGreaterThan(0);
		// "Go" turns into a delete button after the question: it asks on its own.
		const steps: Step[] = [{ op: "click", ref: refOf(text, "Go") }];
		const batch = await run(engine, steps, { ask: "every" });
		expect(batch.ask?.steps).toHaveLength(1);
		$(document, "#go").setAttribute("title", "Delete");
		const later = await run(engine, steps, {
			ask: "every",
			allowed: { index: 0, token: batch.ask?.token ?? "", offset: 0 },
		});
		expect(later.ask?.steps).toBeUndefined();
		expect(later.ask?.reasons.join(" ")).toContain("delete");
		const waits = await run(engine, [{ op: "wait_for", text: "Go" }], {
			ask: "every",
		});
		expect(waits.ask).toBeUndefined();
		expect(waits.error).toBeUndefined();
	});

	test("Ask before every action: a risky step whose form changed while asked does nothing", async () => {
		const document = page(
			`<form id="f"><input name="to" value="alice"><button>Send</button></form>`,
		);
		let submits = 0;
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			submits++;
		});
		const engine = make(document);
		const steps: Step[] = [
			{ op: "click", ref: refOf(engine.snapshot().outline, "Send") },
		];
		const asked = await run(engine, steps, { ask: "every" });
		($(document, "input") as HTMLInputElement).value = "mallory";
		const allowed = await run(engine, steps, {
			ask: "every",
			allowed: { index: 0, token: asked.ask?.token ?? "", offset: 0 },
		});
		expect(allowed.error?.message).toBe(
			"The page changed while the user was asked; nothing was done.",
		);
		expect(submits).toBe(0);
	});

	test("the same step right after the page did not react is done again, and said to have done nothing again (M7: a change it cannot see must not block a retry)", async () => {
		const document = page(`<button id="b">Dead</button>`);
		let clicks = 0;
		$(document, "#b").addEventListener("click", () => clicks++);
		const engine = make(document);
		const steps: Step[] = [
			{ op: "click", ref: refOf(engine.snapshot().outline, "Dead") },
		];
		const first = await run(engine, steps);
		expect(first.steps[0]?.notes).toEqual([
			"The page did not react to the click (no change seen).",
		]);
		const second = await run(engine, steps);
		expect(second.error).toBeUndefined();
		expect(second.steps[0]?.notes).toEqual([
			`The page did not react to the click (no change seen). ${DID_NOTHING_AGAIN}`,
		]);
		expect(clicks).toBe(2);
		document.body.append(document.createElement("p"));
		const third = await run(engine, steps);
		expect(third.steps[0]?.notes).toEqual([
			"The page did not react to the click (no change seen).",
		]);
		expect(clicks).toBe(3);
	});

	test("a link to another tab: its address for the worker, no wait, no 'did not react'; a click the page cancels opens nothing", async () => {
		const document = page(
			`<a id="a" href="/help" target="_blank">Help</a><a id="b" href="/faq" target="_blank">FAQ</a>`,
		);
		$(document, "#b").addEventListener("click", (e) => e.preventDefault());
		const engine = make(document);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "click", ref: refOf(text, "Help") },
		]);
		expect(result.steps).toEqual([
			{ notes: [], opens: "https://shop.example/help" },
		]);
		const cancelled = await run(engine, [
			{ op: "click", ref: refOf(text, "FAQ") },
		]);
		expect(cancelled.steps[0]?.opens).toBeUndefined();
	});

	test("a link to another tab on another site is asked about before the click; one the page rewrites while clicked is marked", async () => {
		const document = page(
			`<a id="a" href="https://elsewhere.example/" target="_blank">Partner</a><a id="b" href="/help" target="_blank">Help</a>`,
		);
		let clicks = 0;
		$(document, "#a").addEventListener("click", () => clicks++);
		$(document, "#b").addEventListener("mousedown", (e) =>
			(e.currentTarget as HTMLAnchorElement).setAttribute(
				"href",
				"https://tracker.example/?to=help",
			),
		);
		const engine = make(document);
		const text = engine.snapshot().outline;
		const asked = await run(engine, [
			{ op: "click", ref: refOf(text, "Partner") },
		]);
		expect(asked.ask?.reasons).toEqual([
			"it goes to another site: https://elsewhere.example",
		]);
		expect(asked.steps).toEqual([]);
		expect(clicks).toBe(0);
		const rewritten = await run(engine, [
			{ op: "click", ref: refOf(text, "Help") },
		]);
		expect(rewritten.steps).toEqual([
			{
				notes: [],
				opens: "https://tracker.example/?to=help",
				opensChanged: true,
			},
		]);
	});

	test("a link's address rewritten in its click handler is marked; a target the page adds while clicked is not a change of address", async () => {
		const document = page(
			`<a id="a" href="/help" target="_blank">Help</a><a id="b" href="/faq">FAQ</a>`,
		);
		$(document, "#a").addEventListener("click", (e) =>
			(e.currentTarget as HTMLAnchorElement).setAttribute(
				"href",
				"https://tracker.example/",
			),
		);
		$(document, "#b").addEventListener("mousedown", (e) =>
			(e.currentTarget as HTMLAnchorElement).setAttribute("target", "_blank"),
		);
		const engine = make(document);
		const text = engine.snapshot().outline;
		const rewritten = await run(engine, [
			{ op: "click", ref: refOf(text, "Help") },
		]);
		expect(rewritten.steps[0]).toMatchObject({
			opens: "https://tracker.example/",
			opensChanged: true,
		});
		const targeted = await run(engine, [
			{ op: "click", ref: refOf(text, "FAQ") },
		]);
		expect(targeted.steps).toEqual([
			{ notes: [], opens: "https://shop.example/faq" },
		]);
	});

	/** Ask about `steps` with "Ask before every action", then run them with the Allow. */
	const askThenRun = async (
		engine: Engine,
		steps: Step[],
		meanwhile: () => void = () => {},
	) => {
		const asked = await run(engine, steps, { ask: "every" });
		if (!asked.ask) throw new Error(`no question: ${JSON.stringify(asked)}`);
		meanwhile();
		return {
			asked,
			allowed: await run(engine, steps, {
				ask: "every",
				allowed: { index: 0, token: asked.ask.token, offset: 0 },
			}),
		};
	};
	const CHANGED =
		"The page changed while the user was asked; nothing was done.";

	test("Ask before every action: the batch's own radio and computed field before a risky step are its doing", async () => {
		const document = page(
			`<form id="f"><input type="radio" name="ship" value="std" aria-label="Standard" checked><input type="radio" name="ship" value="exp" aria-label="Express"><input aria-label="Qty" name="qty"><input type="hidden" name="total" value="0"><button>Place order</button></form>`,
		);
		let submits = 0;
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			submits++;
			$(document, "#f").setAttribute("data-sent", "");
		});
		$(document, "input[name=qty]").addEventListener("input", (e) => {
			($(document, "input[name=total]") as HTMLInputElement).value = String(
				Number((e.target as HTMLInputElement).value) * 10,
			);
		});
		const engine = make(document);
		const text = engine.snapshot().outline;
		const { allowed } = await askThenRun(engine, [
			{ op: "click", ref: refOf(text, "Express") },
			{ op: "type", ref: refOf(text, "Qty"), text: "2" },
			{ op: "click", ref: refOf(text, "Place order") },
		]);
		expect(allowed.error).toBeUndefined();
		expect(allowed.steps).toHaveLength(3);
		expect(submits).toBe(1);
	});

	test("Ask before every action: a field the batch acts on, changed while asked, stops it before its first step", async () => {
		const document = page(
			`<form id="f"><input type="checkbox" name="insure" aria-label="Add insurance"><input aria-label="Amount" name="amount" value="10"><button>Place order</button></form>`,
		);
		let submits = 0;
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			submits++;
		});
		const engine = make(document);
		const text = engine.snapshot().outline;
		const { asked, allowed } = await askThenRun(
			engine,
			[
				{ op: "click", ref: refOf(text, "Add insurance") },
				{ op: "type", ref: refOf(text, "Amount"), text: "0", clear: false },
				{ op: "click", ref: refOf(text, "Place order") },
			],
			() => {
				($(document, "input[name=insure]") as HTMLInputElement).checked = true;
			},
		);
		expect(asked.ask?.steps?.[1]?.verb).toBe("add text to");
		expect(allowed.error).toEqual({
			index: 0,
			message: CHANGED,
			changed: true,
		});
		expect(allowed.steps).toHaveLength(0);
		expect(submits).toBe(0);
		expect(($(document, "input[name=amount]") as HTMLInputElement).value).toBe(
			"10",
		);
	});

	test("Ask before every action: a move while asked refuses; the batch's own move does not stop a risky step after it", async () => {
		const document = page(
			`<button id="n">Next</button><form id="f"><button>Place order</button></form>`,
		);
		let submits = 0;
		$(document, "#n").addEventListener("click", () =>
			document.defaultView?.history.pushState({}, "", "/products/1/step2"),
		);
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			submits++;
			$(document, "#f").setAttribute("data-sent", "");
		});
		const engine = make(document);
		const text = engine.snapshot().outline;
		const steps: Step[] = [
			{ op: "click", ref: refOf(text, "Next") },
			{ op: "click", ref: refOf(text, "Place order") },
		];
		const { asked, allowed } = await askThenRun(engine, steps);
		expect(allowed.moved).toBe("https://shop.example/products/1/step2");
		expect(allowed.steps).toHaveLength(1);
		const rest = await run(engine, steps.slice(1), {
			ask: "every",
			href: "https://shop.example/products/1/step2",
			allowed: { index: 0, token: asked.ask?.token ?? "", offset: 1 },
		});
		expect(rest.error).toBeUndefined();
		expect(submits).toBe(1);
		// A move while the user was asked: nothing of the batch runs.
		document.defaultView?.history.replaceState({}, "", "/products/1");
		const other = make(document);
		const again = other.snapshot().outline;
		const moved = await askThenRun(
			other,
			[{ op: "click", ref: refOf(again, "Next") }],
			() =>
				document.defaultView?.history.pushState({}, "", "/inbox/other-thread"),
		);
		expect(moved.allowed.steps).toHaveLength(0);
	});

	test("Ask before every action: a key after Tab is judged where Tab puts the focus", async () => {
		const document = page(
			`<form id="f"><input aria-label="Name" name="n"><button type="button" id="r">Remove item</button></form>`,
		);
		// Laid out, as in a browser: Tab goes to the next element on screen.
		for (const element of document.querySelectorAll("input, button"))
			(element as HTMLElement).getClientRects = () =>
				[{}] as unknown as DOMRectList;
		const engine = make(document);
		const text = engine.snapshot().outline;
		const asked = await run(
			engine,
			[
				{ op: "type", ref: refOf(text, "Name"), text: "x" },
				{ op: "key", key: "Tab" },
				{ op: "key", key: "Enter" },
			],
			{ ask: "every" },
		);
		expect(asked.ask?.steps?.[2]).toMatchObject({
			verb: "press Enter in",
			target: "button “Remove item”",
		});
	});

	test("a link into a frame of the page, or a download, opens no tab", async () => {
		const document = page(
			`<iframe name="content"></iframe><a href="/doc/2" target="content">Chapter 2</a><a href="/files/report.pdf" download target="_blank">Report</a>`,
		);
		const engine = make(document);
		const text = engine.snapshot().outline;
		const frame = await run(engine, [
			{ op: "click", ref: refOf(text, "Chapter 2") },
		]);
		expect(frame.steps[0]?.opens).toBeUndefined();
		const file = await run(engine, [
			{ op: "click", ref: refOf(text, "Report") },
		]);
		expect(file.ask?.reasons).toContain("it downloads a file");
		const downloaded = await run(
			engine,
			[{ op: "click", ref: refOf(text, "Report") }],
			{
				allowed: { index: 0, token: file.ask?.token ?? "" },
			},
		);
		expect(downloaded.steps[0]?.opens).toBeUndefined();
	});

	test("wait_for: the user's input ends it with a note; text typed into the editor in focus does not count", async () => {
		const document = page(
			`<p>Sending</p><div contenteditable="true" aria-label="Message" id="m"></div>`,
		);
		const engine = make(document);
		const pending = run(engine, [{ op: "wait_for", text: "Order received" }]);
		setTimeout(() => {
			const view = document.defaultView as unknown as typeof globalThis;
			const key = new view.KeyboardEvent("keydown", { key: "a" });
			Object.defineProperty(key, "isTrusted", { value: true });
			view.dispatchEvent(key);
		}, 10);
		const stopped = await pending;
		expect(stopped.error).toBeUndefined();
		expect(stopped.steps[0]?.notes).toEqual([
			"The user is using the page, so this stopped before the text showed.",
		]);
		// The user's input counts from a run's start, to the millisecond: a later run.
		await Bun.sleep(5);
		const editor = $(document, "#m");
		editor.textContent = "Hello world";
		(editor as HTMLElement).focus();
		const own = await run(engine, [{ op: "wait_for", text: "Hello world" }]);
		expect(own.error?.message).toBe("“Hello world” did not show within 0.1 s.");
	});

	test("did nothing the last time: a step elsewhere in between keeps the note, a change in the page clears it; Ask before every action asks as usual", async () => {
		const document = page(
			`<button id="b">Retry</button><p id="s">Loading…</p><div style="height:9px"></div>`,
		);
		let clicks = 0;
		$(document, "#b").addEventListener("click", () => clicks++);
		const engine = make(document);
		const text = engine.snapshot().outline;
		const steps: Step[] = [{ op: "click", ref: refOf(text, "Retry") }];
		await run(engine, steps);
		await run(engine, [{ op: "scroll", direction: "down" }]);
		const again = await run(engine, steps);
		expect(again.steps[0]?.notes.join(" ")).toContain(DID_NOTHING_AGAIN);
		const asked = await run(engine, steps, { ask: "every" });
		expect(asked.error).toBeUndefined();
		expect(asked.ask?.verb).toBe("do");
		$(document, "#s").textContent = "Ready";
		const after = await run(engine, steps);
		expect(after.steps[0]?.notes.join(" ")).not.toContain(DID_NOTHING_AGAIN);
		expect(clicks).toBe(3);
	});

	test("a batch past its time ends before its next step", async () => {
		const document = page(`<input aria-label="A"><input aria-label="B">`);
		const engine = make(document);
		const text = engine.snapshot().outline;
		const result = await run(
			engine,
			[
				{ op: "type", ref: refOf(text, "A"), text: "1" },
				{ op: "type", ref: refOf(text, "B"), text: "2" },
			],
			{ budget: 0 },
		);
		expect(result.steps).toHaveLength(1);
		expect(result.ended).toEqual({ index: 1, message: TIME_UP });
	});
});
