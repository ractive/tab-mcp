/**
 * Runs of steps (`control/engine.ts`) on happy-dom: the question and its
 * Allow, the refusals, keys, an address that moves during a run.
 */

import { describe, expect, test } from "bun:test";
import { Engine, STALE_PAGE, staleElement } from "../src/control/engine.ts";
import type { RunRequest, Step } from "../src/control/protocol.ts";
import { clickRisk } from "../src/control/risk.ts";
import { $, PAGE, testPages } from "./control-dom.ts";

const { page } = testPages();

describe("runs of steps", () => {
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
	const request = (
		engine: Engine,
		steps: Step[],
		more: Partial<RunRequest> = {},
	): RunRequest => ({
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

	test("several steps in one call: click, type, choose, then the snapshot", async () => {
		const document = page(`
			<button id="count" onclick="">Add one</button><output id="n">0</output>
			<input id="name" aria-label="Name">
			<select aria-label="Size"><option>S</option><option>M</option></select>`);
		let clicks = 0;
		$(document, "#count").addEventListener("click", () => {
			clicks++;
			$(document, "#n").textContent = String(clicks);
		});
		const changes: string[] = [];
		$(document, "#name").addEventListener("input", (e) =>
			changes.push((e.target as HTMLInputElement).value),
		);
		const engine = new Engine(document, fast);
		const { outline: text } = engine.snapshot();
		const result = await engine.run(
			request(
				engine,
				[
					{ op: "click", ref: refOf(text, "Add one") },
					{ op: "type", ref: refOf(text, "Name"), text: "Ada" },
					{ op: "select", ref: refOf(text, "Size"), values: ["M"] },
				],
				{ snapshot: {} },
			),
		);
		expect(result.error).toBeUndefined();
		expect(result.steps).toHaveLength(3);
		expect(clicks).toBe(1);
		expect(changes.at(-1)).toBe("Ada");
		expect(($(document, "select") as HTMLSelectElement).value).toBe("M");
		expect(result.snapshot?.outline).toContain('option "M" [selected]');
	});

	test("a risky step stops the run with a question; after Allow it runs if the page is as it was", async () => {
		const document = page(
			`<form id="f"><input name="qty" value="1"><button>Place order</button></form>`,
		);
		let submits = 0;
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			submits++;
			$(document, "#f").setAttribute("data-sent", String(submits));
		});
		const engine = new Engine(document, fast);
		const ref = refOf(engine.snapshot().outline, "Place order");
		const asked = await engine.run(request(engine, [{ op: "click", ref }]));
		expect(asked.ask).toMatchObject({
			index: 0,
			verb: "click",
			target: "button “Place order”",
			reasons: ["it submits a form", "its words say “place order”"],
		});
		expect(submits).toBe(0);
		const allowed = await engine.run(
			request(engine, [{ op: "click", ref }], {
				allowed: { index: 0, token: asked.ask?.token ?? "" },
			}),
		);
		expect(allowed.error).toBeUndefined();
		expect(submits).toBe(1);
		// A token answers one question once.
		const again = await engine.run(
			request(engine, [{ op: "click", ref }], {
				allowed: { index: 0, token: asked.ask?.token ?? "" },
			}),
		);
		expect(again.error?.message).toBe(
			"The page changed while the user was asked; nothing was done.",
		);
	});

	test("a form changed while the user was asked: nothing is done", async () => {
		const document = page(
			`<form id="f"><input name="to" value="alice"><button>Send</button></form>`,
		);
		let submits = 0;
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			submits++;
		});
		const engine = new Engine(document, fast);
		const ref = refOf(engine.snapshot().outline, "Send");
		const asked = await engine.run(request(engine, [{ op: "click", ref }]));
		(document.querySelector("input") as HTMLInputElement).value = "mallory";
		const result = await engine.run(
			request(engine, [{ op: "click", ref }], {
				allowed: { index: 0, token: asked.ask?.token ?? "" },
			}),
		);
		expect(result.error?.message).toBe(
			"The page changed while the user was asked; nothing was done.",
		);
		expect(submits).toBe(0);
	});

	test("an Allow is for the address asked about: a link the page points elsewhere meanwhile is not clicked", async () => {
		const document = page(
			`<a id="a" href="https://partner.example/" target="_blank">Partner</a>`,
		);
		let clicks = 0;
		$(document, "#a").addEventListener("click", (e) => {
			e.preventDefault();
			clicks++;
		});
		const engine = new Engine(document, fast);
		const ref = refOf(engine.snapshot().outline, "Partner");
		const asked = await engine.run(request(engine, [{ op: "click", ref }]));
		expect(asked.ask?.reasons).toEqual([
			"it goes to another site: https://partner.example",
		]);
		$(document, "#a").setAttribute("href", "https://evil.example/");
		const result = await engine.run(
			request(engine, [{ op: "click", ref }], {
				allowed: { index: 0, token: asked.ask?.token ?? "" },
			}),
		);
		expect(result.error?.message).toBe(
			"The page changed while the user was asked; nothing was done.",
		);
		expect(clicks).toBe(0);
	});

	test("an address resolves as the browser resolves it: under a <base> to another site, '#top' goes there", () => {
		const document = page(
			`<a id="a" href="#top" target="_blank">Top</a><a id="b" href="#top">Here</a>`,
		);
		const base = document.createElement("base");
		base.setAttribute("href", "https://other.example/");
		document.head.append(base);
		const context = { href: PAGE };
		expect(clickRisk($(document, "#a"), context).reasons).toEqual([
			"it goes to another site: https://other.example",
		]);
		base.remove();
		expect(clickRisk($(document, "#b"), context).reasons).toEqual([]);
	});

	test("refused: another page's key, another origin, a changed element, a password field", async () => {
		const document = page(
			`<button id="b">Save</button><input type="password" aria-label="Password">`,
		);
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const save = refOf(text, "Save");
		// Another document's key: nothing runs, and the page as it is now comes along (finding 2).
		const otherKey = await engine.run(
			request(engine, [{ op: "click", ref: save }], { key: "zzzzzz" }),
		);
		expect(otherKey.error).toEqual({
			index: 0,
			message: STALE_PAGE,
			stale: "page",
		});
		expect(otherKey.steps).toEqual([]);
		expect(otherKey.snapshot?.key).toBe(engine.key);
		expect(otherKey.snapshot?.outline).toContain(`button "Save" [${save}]`);
		expect(
			(
				await engine.run(
					request(engine, [{ op: "click", ref: save }], {
						origin: "https://other.example",
					}),
				)
			).error?.message,
		).toBe(
			"The page in the tab is now of another site. Call browser_snapshot again.",
		);
		expect(
			(
				await engine.run(
					request(engine, [
						{ op: "type", ref: refOf(text, "Password"), text: "x" },
					]),
				)
			).error?.message,
		).toBe("The user must type into this field themselves.");
		$(document, "#b").textContent = "Delete";
		// Only its name changed: the element as it is now, with its new reference.
		const renamed = await engine.run(
			request(engine, [{ op: "click", ref: save }]),
		);
		expect(renamed.error).toEqual({
			index: 0,
			message: staleElement(save),
			stale: "element",
		});
		expect(renamed.snapshot?.outline).toMatch(/^- button "Delete" \[e\d+\]$/);
	});

	test("a step that fails stops the run: the steps before it ran, the ones after did not", async () => {
		const document = page(
			`<button id="a">One</button><select aria-label="L"><option>x</option></select><button id="c">Three</button>`,
		);
		const clicked: string[] = [];
		// Each click changes the page: one without a reaction would end the batch.
		for (const id of ["a", "c"])
			$(document, `#${id}`).addEventListener("click", () => {
				clicked.push(id);
				$(document, `#${id}`).setAttribute("data-done", "");
			});
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const result = await engine.run(
			request(engine, [
				{ op: "click", ref: refOf(text, "One") },
				{ op: "select", ref: refOf(text, "L"), values: ["nope"] },
				{ op: "click", ref: refOf(text, "Three") },
			]),
		);
		expect(result.steps).toHaveLength(1);
		expect(result.error).toEqual({
			index: 1,
			message: 'No option "nope" in this list. Its options: "x".',
		});
		expect(clicked).toEqual(["a"]);
	});

	test("a click the page does not react to says so", async () => {
		const document = page(`<button>Nothing</button>`);
		const engine = new Engine(document, fast);
		const result = await engine.run(
			request(engine, [
				{ op: "click", ref: refOf(engine.snapshot().outline, "Nothing") },
			]),
		);
		expect(result.steps[0]?.notes).toEqual([
			"The page did not react to the click (no change seen).",
		]);
	});

	test("L10: Enter on a submit input sends its form; Enter on a link to a new tab opens it, as a click does", async () => {
		const document = page(
			`<form id="f"><input id="s" type="submit" value="Send"></form><a id="a" href="/help" target="_blank">Help</a>`,
		);
		let submits = 0;
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			submits++;
		});
		const engine = new Engine(document, fast);
		engine.snapshot();
		for (const id of ["s", "a"]) {
			($(document, `#${id}`) as HTMLElement).focus();
			const enter: Step[] = [{ op: "key", key: "Enter" }];
			const asked = await engine.run(request(engine, enter));
			const done = await engine.run(
				request(engine, enter, {
					allowed: { index: 0, token: asked.ask?.token ?? "" },
				}),
			);
			expect(done.error).toBeUndefined();
			expect(done.steps[0]?.opens).toBe(
				id === "a" ? new URL("/help", PAGE).href : undefined,
			);
		}
		expect(submits).toBe(1);
	});

	test("keys: Enter in a field submits its form after the question; Tab moves the focus", async () => {
		const document = page(
			`<form id="f"><input id="a" aria-label="A"><input id="b" aria-label="B"><button>Go</button></form>`,
		);
		let submits = 0;
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			submits++;
		});
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const tab = await engine.run(
			request(engine, [{ op: "key", key: "Tab", ref: refOf(text, "A") }]),
		);
		expect(tab.error).toBeUndefined();
		expect(document.activeElement?.id).toBe("b");
		const enter = await engine.run(
			request(engine, [{ op: "key", key: "Enter" }]),
		);
		expect(enter.ask?.reasons).toEqual([
			"it may send or act: Enter in a field",
			"it submits a form",
		]);
		await engine.run(
			request(engine, [{ op: "key", key: "Enter" }], {
				allowed: { index: 0, token: enter.ask?.token ?? "" },
			}),
		);
		expect(submits).toBe(1);
	});

	test("the address moves during a run (pushState): the run stops there, before the next step, and reads nothing", async () => {
		const document = page(
			`<button id="one">Settings</button><button id="two">Generate</button>`,
			"https://github.com/foo",
		);
		const window = document.defaultView as unknown as Window;
		$(document, "#one").addEventListener("click", () =>
			window.history.pushState({}, "", "/settings/tokens"),
		);
		let second = 0;
		$(document, "#two").addEventListener("click", () => second++);
		const engine = new Engine(document, fast);
		const text = engine.snapshot().outline;
		const result = await engine.run({
			key: engine.key,
			origin: "https://github.com",
			href: "https://github.com/foo",
			ask: "risky",
			steps: [
				{ op: "click", ref: refOf(text, "Settings") },
				{ op: "click", ref: refOf(text, "Generate") },
			],
			snapshot: {},
		});
		expect(result.steps).toHaveLength(1);
		expect(result.moved).toBe("https://github.com/settings/tokens");
		expect(result.snapshot).toBeUndefined();
		expect(second).toBe(0);
		// No steps: a read of a page that moved is refused the same way.
		const read = await engine.run({
			origin: "https://github.com",
			href: "https://github.com/foo",
			ask: "risky",
			steps: [],
			snapshot: {},
		});
		expect(read.moved).toBe("https://github.com/settings/tokens");
		expect(read.snapshot).toBeUndefined();
		// A fragment is no move.
		window.history.pushState({}, "", "/settings/tokens#top");
		const same = await engine.run({
			origin: "https://github.com",
			href: "https://github.com/settings/tokens",
			ask: "risky",
			steps: [],
			snapshot: {},
		});
		expect(same.snapshot).toBeDefined();
	});

	test("a key without ref: the question names the focused element, and an Allow is for that element only", async () => {
		const document = page(
			`<form><textarea id="c" aria-label="Comment"></textarea></form><button id="del">Remove</button>`,
		);
		let clicked = 0;
		$(document, "#del").addEventListener("click", () => clicked++);
		const engine = new Engine(document, fast);
		engine.snapshot();
		($(document, "#c") as HTMLElement).focus();
		const asked = await engine.run(
			request(engine, [{ op: "key", key: "Enter" }]),
		);
		expect(asked.ask?.target).toBe("textbox “Comment”");
		// The page moves the focus while the user is asked.
		($(document, "#del") as HTMLElement).focus();
		const after = await engine.run(
			request(engine, [{ op: "key", key: "Enter" }], {
				allowed: { index: 0, token: asked.ask?.token ?? "" },
			}),
		);
		expect(after.error?.message).toStartWith(
			"The page changed while the user was asked; nothing was done.",
		);
		expect(clicked).toBe(0);
	});

	test("clicking a checkbox is a reaction, though no DOM node changes", async () => {
		const document = page(`<label><input type="checkbox"> Gift</label>`);
		const engine = new Engine(document, fast);
		const result = await engine.run(
			request(engine, [
				{ op: "click", ref: refOf(engine.snapshot().outline, "Gift") },
			]),
		);
		expect(($(document, "input") as HTMLInputElement).checked).toBe(true);
		expect(result.steps[0]?.notes).toEqual([]);
	});
});
