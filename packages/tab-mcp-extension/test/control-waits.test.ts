/**
 * The waits after each kind of step and the rules that end a batch
 * (`control/wait.ts`, `Engine.run`), on happy-dom with short waits.
 */

import { describe, expect, test } from "bun:test";
import {
	ALLOWED_ONE,
	Engine,
	NO_REACTION,
	USER_ACTED,
} from "../src/control/engine.ts";
import type { RunRequest, Step } from "../src/control/protocol.ts";
import { Mutations, timerTick } from "../src/control/wait.ts";
import { $, PAGE, testPages } from "./control-dom.ts";

const { page } = testPages();

describe("the waits and the rules of a batch (PR 2c)", () => {
	const waits = {
		reaction: 5,
		late: 20,
		quiet: 30,
		cap: 500,
		scroll: 1,
		ready: 300,
		poll: 2,
	};
	/** An engine whose ticks are counted. */
	const counted = (document: Document, waited = waits) => {
		const ticks: number[] = [];
		const engine = new Engine(document, {
			layout: false,
			waits: waited,
			tick: (ms) => {
				ticks.push(ms);
				return timerTick(ms);
			},
		});
		return { engine, ticks };
	};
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

	test("typing and a choice wait for nothing; a scroll for a frame", async () => {
		const document = page(
			`<input aria-label="Name"><select aria-label="Size"><option>S</option><option>M</option></select>`,
		);
		const { engine, ticks } = counted(document);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "type", ref: refOf(text, "Name"), text: "Ada" },
			{ op: "select", ref: refOf(text, "Size"), values: ["M"] },
		]);
		expect(result.error).toBeUndefined();
		expect(ticks).toEqual([]);
		await run(engine, [{ op: "scroll", direction: "down" }]);
		expect(ticks).toEqual([waits.scroll]);
	});

	test("a click the page does not react to ends the batch: the steps after it are not done", async () => {
		const document = page(`<button>Dead</button><button id="b">Next</button>`);
		let nexts = 0;
		$(document, "#b").addEventListener("click", () => nexts++);
		const { engine } = counted(document);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "click", ref: refOf(text, "Dead") },
			{ op: "click", ref: refOf(text, "Next") },
		]);
		expect(result.steps).toHaveLength(1);
		expect(result.steps[0]?.notes).toEqual([
			"The page did not react to the click (no change seen).",
		]);
		expect(result.ended).toEqual({ index: 1, message: NO_REACTION });
		expect(result.error).toBeUndefined();
		expect(nexts).toBe(0);
	});

	test("a reaction that comes late is still one; the last step waits until the page is quiet", async () => {
		const document = page(`<button id="b">Load</button><p id="p">-</p>`);
		$(document, "#b").addEventListener("click", () => {
			setTimeout(() => {
				$(document, "#p").textContent = "Loading";
				setTimeout(() => {
					$(document, "#p").textContent = "Loaded";
				}, 15);
			}, 12);
		});
		const { engine } = counted(document);
		const result = await run(
			engine,
			[{ op: "click", ref: refOf(engine.snapshot().outline, "Load") }],
			{ snapshot: {} },
		);
		expect(result.steps[0]?.notes).toEqual([]);
		expect(result.snapshot?.outline).toContain("Loaded");
	});

	test("the last step's wait ends early once the page brought something, not for a stand-in, an empty box, words that go on, what nobody sees or the same drawn again", async () => {
		/** What the click adds at once, and whether the answer has the dialog that comes 150 ms later. */
		const waitsFor = async (added: string) => {
			const document = page(`<button id="b">Open</button><div id="r"></div>`);
			$(document, "#b").addEventListener("click", () => {
				$(document, "#r").innerHTML = added;
				if (added === "again")
					$(document, "#b").outerHTML = "<button disabled>Open</button>";
				setTimeout(() => {
					document.body.insertAdjacentHTML(
						"beforeend",
						`<div role="dialog" aria-label="Late">Sure?</div>`,
					);
				}, 150);
			});
			const { engine } = counted(document, {
				...waits,
				reaction: 100,
				late: 300,
				quiet: 10,
				cap: 1000,
			});
			const result = await run(
				engine,
				[{ op: "click", ref: refOf(engine.snapshot().outline, "Open") }],
				{ snapshot: {} },
			);
			return result.snapshot?.outline.includes('"Late"');
		};
		const [menu, ...others] = await Promise.all([
			waitsFor(`<div role="menu"><div role="menuitem">Download</div></div>`),
			waitsFor(`<div class="MuiSkeleton-root"></div>`),
			waitsFor(`<div><p>Rows</p><i aria-busy="true"></i></div>`),
			waitsFor(`<div class="backdrop"></div>`),
			waitsFor(`<p>Saving…</p>`),
			waitsFor(""),
			waitsFor(`<h2>Order</h2><p>Loading</p>`),
			waitsFor(`<h2>Order</h2><i class="h-5 animate-spin"></i>`),
			waitsFor(`<img src="data:," style="display:none">`),
			waitsFor(`<p style="display:none">Hidden</p>`),
			waitsFor("again"),
			waitsFor(`<h2>Order</h2><sl-spinner></sl-spinner>`),
			waitsFor(`<div><h2>Order</h2><p>Fetching orders…</p></div>`),
			waitsFor(
				`<h2>Order</h2><div style="display:contents"><div class="skeleton"></div></div>`,
			),
		]);
		expect(menu).toBe(false);
		expect(others.map((late) => late === true)).not.toContain(false);
	});

	test("a step followed by another waits until that one's element can be acted on", async () => {
		const document = page(
			`<button id="open">Open</button><button id="go" disabled>Go</button>`,
		);
		let gone = 0;
		$(document, "#open").addEventListener("click", () => {
			$(document, "#open").setAttribute("aria-busy", "true");
			setTimeout(() => $(document, "#go").removeAttribute("disabled"), 40);
		});
		$(document, "#go").addEventListener("click", () => {
			gone++;
			$(document, "#go").textContent = "Gone";
		});
		const { engine } = counted(document);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "click", ref: refOf(text, "Open") },
			{ op: "click", ref: refOf(text, "Go") },
		]);
		expect(result.error).toBeUndefined();
		expect(result.steps).toHaveLength(2);
		expect(gone).toBe(1);
	});

	test("after Allow the allowed step runs and the batch ends", async () => {
		const document = page(
			`<form id="f"><button>Place order</button></form><button id="more">More</button>`,
		);
		let submits = 0;
		let mores = 0;
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			submits++;
			$(document, "#f").setAttribute("data-sent", "");
		});
		$(document, "#more").addEventListener("click", () => mores++);
		const { engine } = counted(document);
		const text = engine.snapshot().outline;
		const steps: Step[] = [
			{ op: "click", ref: refOf(text, "Place order") },
			{ op: "click", ref: refOf(text, "More") },
		];
		const asked = await run(engine, steps);
		expect(asked.ask?.index).toBe(0);
		const allowed = await run(engine, steps, {
			allowed: { index: 0, token: asked.ask?.token ?? "" },
		});
		expect(submits).toBe(1);
		expect(allowed.steps).toHaveLength(1);
		expect(allowed.ended).toEqual({ index: 1, message: ALLOWED_ONE });
		expect(mores).toBe(0);
	});

	test("the user's own click or key in the page ends the batch before the next step", async () => {
		const document = page(
			`<button id="a">One</button><button id="b">Two</button>`,
		);
		let twos = 0;
		$(document, "#a").addEventListener("click", () => {
			$(document, "#a").setAttribute("data-done", "");
			// The user presses a key meanwhile (a trusted event; the engine's own are not).
			const view = document.defaultView as unknown as typeof globalThis;
			const key = new view.KeyboardEvent("keydown", { key: "x" });
			Object.defineProperty(key, "isTrusted", { value: true });
			view.dispatchEvent(key);
		});
		$(document, "#b").addEventListener("click", () => twos++);
		const { engine } = counted(document);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "click", ref: refOf(text, "One") },
			{ op: "click", ref: refOf(text, "Two") },
		]);
		expect(result.steps).toHaveLength(1);
		expect(result.ended).toEqual({ index: 1, message: USER_ACTED });
		expect(twos).toBe(0);
		// Input before a run does not count.
		const again = await run(engine, [{ op: "click", ref: refOf(text, "One") }]);
		expect(again.ended).toBeUndefined();
	});

	/** A stand-in for the browser's execCommand on a field: the value changes, the DOM does not. */
	const fieldCommands = (
		document: Document,
		field: HTMLTextAreaElement | HTMLInputElement,
	) => {
		(document as unknown as { execCommand: unknown }).execCommand = (
			command: string,
			_ui: boolean,
			value?: string,
		) => {
			if (command === "insertText") field.value += value ?? "";
			else if (command === "insertLineBreak") field.value += "\n";
			return true;
		};
	};

	test("a click on a text field waits for nothing and does not end the batch", async () => {
		const document = page(`<input aria-label="Search">`);
		const { engine, ticks } = counted(document);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "click", ref: refOf(text, "Search") },
			{ op: "type", ref: refOf(text, "Search"), text: "shoes" },
		]);
		expect(result.ended).toBeUndefined();
		expect(result.steps.map((s) => s.notes)).toEqual([[], []]);
		expect(($(document, "input") as HTMLInputElement).value).toBe("shoes");
		expect(ticks).toEqual([]);
	});

	test("a component a step before brought up is watched: a change in it is a reaction to a click by name", async () => {
		const document = page(`<button id="b">Mount</button>`);
		$(document, "#b").addEventListener("click", () => {
			const [one, two] = ["x-a", "x-b"].map((tag) => {
				const host = document.createElement(tag);
				document.body.append(host);
				return host.attachShadow({ mode: "open" });
			}) as [ShadowRoot, ShadowRoot];
			one.innerHTML = "<button>Add one</button>";
			two.innerHTML = "<p>0</p>";
			one.querySelector("button")?.addEventListener("click", () => {
				(two.querySelector("p") as Element).textContent = "1";
			});
		});
		const { engine } = counted(document);
		const add = {
			op: "click",
			ref: { role: "button", name: "Add one" },
		} as const;
		const result = await run(engine, [
			{ op: "click", ref: refOf(engine.snapshot().outline, "Mount") },
			add,
			add,
		]);
		expect(result.ended).toBeUndefined();
		expect(result.steps).toHaveLength(3);
	});

	test("what changes in a hidden component is no reaction to a click by name", async () => {
		const document = page(
			`<button>Nothing</button><div style="display:none"><x-h></x-h></div>`,
		);
		const root = $(document, "x-h").attachShadow({ mode: "open" });
		const beat = setInterval(() => {
			root.innerHTML = `<p>${Math.random()}</p>`;
		}, 5);
		try {
			const { engine } = counted(document);
			const result = await run(engine, [
				{ op: "click", ref: { role: "button", name: "Nothing" } },
			]);
			expect(result.steps[0]?.notes).toEqual([
				"The page did not react to the click (no change seen).",
			]);
		} finally {
			clearInterval(beat);
		}
	});

	test("a menu whose entries go on (Rename…) is a result, a button that redraws itself is not", () => {
		const document = page(`<x-b role="button"></x-b><div id="r"></div>`);
		const button = $(document, "x-b");
		const root = button.attachShadow({ mode: "open" });
		const shows = () => true;
		const own = new Mutations(document, button, [root]);
		root.innerHTML = "<span>Submitting now</span>";
		own.flush();
		expect(own.count).toBeGreaterThan(0);
		expect(own.brought(shows)).toBe(false);
		own.stop();
		const menu = new Mutations(document, button);
		$(document, "#r").innerHTML =
			`<div role="menu"><div role="menuitem">Rename…</div></div>`;
		menu.flush();
		expect(menu.brought(shows)).toBe(true);
		menu.stop();
	});

	test("a change only inside the shadow root the button sits in is a reaction", async () => {
		const document = page(`<x-w id="w"></x-w><button id="b">Next</button>`);
		const root = $(document, "#w").attachShadow({ mode: "open" });
		root.innerHTML = `<button>Widget</button><span id="s">0</span>`;
		let nexts = 0;
		(root.querySelector("button") as HTMLElement).addEventListener(
			"click",
			() => {
				(root.querySelector("#s") as HTMLElement).textContent = "1";
			},
		);
		$(document, "#b").addEventListener("click", () => nexts++);
		const { engine } = counted(document);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "click", ref: refOf(text, "Widget") },
			{ op: "click", ref: refOf(text, "Next") },
		]);
		expect(result.steps[0]?.notes).toEqual([]);
		expect(result.ended).toBeUndefined();
		expect(nexts).toBe(1);
	});

	test("a change to another control's value, with no mutation, is a reaction", async () => {
		const document = page(
			`<button id="plus">Increase</button><input id="q" aria-label="Qty" value="1"><button id="add">Add to basket</button>`,
		);
		$(document, "#plus").addEventListener("click", () => {
			const q = $(document, "#q") as HTMLInputElement;
			q.value = String(Number(q.value) + 1);
		});
		let added = 0;
		$(document, "#add").addEventListener("click", () => added++);
		const { engine } = counted(document);
		const text = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "click", ref: refOf(text, "Increase") },
			{ op: "click", ref: refOf(text, "Add to basket") },
		]);
		expect(result.steps[0]?.notes).toEqual([]);
		expect(result.ended).toBeUndefined();
		expect(added).toBe(1);
	});

	test("keys other than Enter wait for nothing; Enter in a textarea is a reaction by its value", async () => {
		const document = page(`<textarea aria-label="Notes"></textarea>`);
		const area = $(document, "textarea") as HTMLTextAreaElement;
		fieldCommands(document, area);
		const { engine, ticks } = counted(document);
		const ref = refOf(engine.snapshot().outline, "Notes");
		const keys = await run(engine, [
			{ op: "key", key: "ArrowRight", ref },
			{ op: "key", key: "Escape", ref },
		]);
		expect(keys.ended).toBeUndefined();
		expect(ticks).toEqual([]);
		await run(engine, [{ op: "type", ref, text: "line1" }]);
		const enter: Step[] = [{ op: "key", key: "Enter", ref }];
		const asked = await run(engine, enter);
		const allowed = await run(engine, enter, {
			allowed: { index: 0, token: asked.ask?.token ?? "" },
		});
		expect(allowed.error).toBeUndefined();
		expect(allowed.steps[0]?.notes).toEqual([
			'The focus is now on textbox "Notes" [e1].',
		]);
		expect(area.value).toBe("line1\n");
	});

	test("a submit is judged the same whether or not its field had focus before", async () => {
		const document = page(
			`<form id="f" role="search"><input type="search" aria-label="Find"></form><button id="n">Next</button>`,
		);
		$(document, "#f").addEventListener("submit", (e) => e.preventDefault());
		const { engine } = counted(document);
		const text = engine.snapshot().outline;
		const steps: Step[] = [
			{ op: "type", ref: refOf(text, "Find"), text: "x", submit: true },
			{ op: "click", ref: refOf(text, "Next") },
		];
		const blurred = await run(engine, steps);
		// Another element: the page changed, so the same steps may run again.
		document.body.append(document.createElement("i"));
		($(document, "input") as HTMLInputElement).focus();
		const focused = await run(engine, steps);
		expect(blurred.ended).toEqual({ index: 1, message: NO_REACTION });
		expect(focused.ended).toEqual(blurred.ended);
		expect(focused.steps[0]?.notes).toEqual(blurred.steps[0]?.notes);
	});

	test("a scroll to a disabled element does not wait for it to be enabled", async () => {
		const document = page(
			`<button id="a">Open</button><button id="z" disabled>Later</button>`,
		);
		$(document, "#a").addEventListener("click", () =>
			$(document, "#a").setAttribute("data-x", "1"),
		);
		const { engine } = counted(document);
		const text = engine.snapshot().outline;
		const started = Date.now();
		const result = await run(engine, [
			{ op: "click", ref: refOf(text, "Open") },
			{ op: "scroll", ref: refOf(text, "Later") },
		]);
		expect(result.error).toBeUndefined();
		expect(result.steps).toHaveLength(2);
		expect(Date.now() - started).toBeLessThan(waits.ready);
	});

	test("a last typing step whose answer is read sees what the page shows a moment later", async () => {
		const document = page(`<input aria-label="Search"><ul id="r"></ul>`);
		$(document, "input").addEventListener("input", () =>
			setTimeout(() => {
				$(document, "#r").innerHTML = "<li>Result one</li>";
			}, 2),
		);
		const { engine } = counted(document);
		const result = await run(
			engine,
			[
				{
					op: "type",
					ref: refOf(engine.snapshot().outline, "Search"),
					text: "o",
				},
			],
			{ snapshot: {} },
		);
		expect(result.snapshot?.outline).toContain("Result one");
	});

	test("an allowed step that moves the page both ends the batch and says it moved", async () => {
		const document = page(
			`<form id="f"><button>Place order</button></form><button id="m">More</button>`,
		);
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			document.defaultView?.history.pushState({}, "", "/orders/42");
		});
		const { engine } = counted(document);
		const text = engine.snapshot().outline;
		const steps: Step[] = [
			{ op: "click", ref: refOf(text, "Place order") },
			{ op: "click", ref: refOf(text, "More") },
		];
		const asked = await run(engine, steps);
		expect(asked.ask?.index).toBe(0);
		const allowed = await run(engine, steps, {
			allowed: { index: 0, token: asked.ask?.token ?? "" },
		});
		expect(allowed.ended).toEqual({ index: 1, message: ALLOWED_ONE });
		expect(allowed.moved).toBeTruthy();
		expect(allowed.url).toContain("/orders/42");
	});
});
