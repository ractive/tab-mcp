/**
 * The focus events a page misses while its window is not in front
 * (`control/focus.ts`), on happy-dom. It sends focus events whatever the
 * window, so here the focus is moved as a browser does it for a window
 * behind: only `document.activeElement` changes. In the browsers:
 * `focusInAHiddenTab` (acting.ts).
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { Engine } from "../src/control/engine.ts";
import { PageFocus } from "../src/control/focus.ts";
import type { RunRequest, Step } from "../src/control/protocol.ts";
import { $ as find, PAGE, testPages } from "./control-dom.ts";

let window: Window;
let document: Document;
let active: Element;
let inFront: boolean;
let events: string[];
let focus: PageFocus;

const $ = (id: string): Element => {
	const found = document.getElementById(id);
	if (!found) throw new Error(`no ${id}`);
	return found;
};

beforeEach(() => {
	window = new Window({ url: "https://shop.example/" });
	document = window.document as unknown as Document;
	document.body.innerHTML = `<input id="a"><input id="b"><input id="c">`;
	active = document.body;
	inFront = false;
	events = [];
	Object.defineProperty(document, "activeElement", { get: () => active });
	document.hasFocus = () => inFront;
	for (const type of ["blur", "focusout", "focus", "focusin"])
		document.addEventListener(
			type,
			(event) => {
				const { target, relatedTarget } = event as FocusEvent;
				events.push(
					`${type} ${(target as Element).id} (${(relatedTarget as Element | null)?.id ?? ""})`,
				);
			},
			true,
		);
	focus = new PageFocus(() => document);
	focus.watch(window as unknown as globalThis.Window);
});
afterEach(() => window.close());

const moveTo = (element: Element) => {
	active = element;
	focus.tell();
};
const taken = () => events.splice(0);

describe("PageFocus", () => {
	test("behind other windows: focus and focusin where it went, blur and focusout where it was, once", () => {
		moveTo($("a"));
		expect(taken()).toEqual(["focus a ()", "focusin a ()"]);
		moveTo($("b"));
		expect(taken()).toEqual([
			"blur a (b)",
			"focusout a (b)",
			"focus b (a)",
			"focusin b (a)",
		]);
		focus.tell();
		focus.follow();
		expect(taken()).toEqual([]);
		moveTo(document.body);
		expect(taken()).toEqual(["blur b ()", "focusout b ()"]);
	});

	test("in front, the browser tells the page: nothing is sent", () => {
		inFront = true;
		moveTo($("a"));
		moveTo($("b"));
		expect(events).toEqual([]);
	});

	test("the user left the window (the browser's blur): the same field is told of again once a step acts in it", () => {
		moveTo($("a"));
		$("a").dispatchEvent(
			new window.FocusEvent("blur") as unknown as globalThis.Event,
		);
		taken();
		focus.tell();
		expect(taken()).toEqual(["focus a ()", "focusin a ()"]);
	});

	test("the browser's blur of an element never heard of (moved to within a shadow root): the page is in no field", () => {
		moveTo($("a"));
		taken();
		$("b").dispatchEvent(
			new window.FocusEvent("blur") as unknown as globalThis.Event,
		);
		taken();
		focus.tell();
		expect(taken()).toEqual(["focus a ()", "focusin a ()"]);
	});

	test("a run begins: a field the page has focused by itself is not told of; one it moves the focus to since is", () => {
		active = $("a");
		focus.begin();
		expect(focus.follow()).toBe(false);
		expect(events).toEqual([]);
		// The page moves it in answer to a step.
		active = $("b");
		expect(focus.follow()).toBe(true);
		expect(taken()).toEqual(["focus b ()", "focusin b ()"]);
		// Moved between runs: beginning one says nothing yet, a step there does.
		active = $("c");
		focus.begin();
		expect(taken()).toEqual([]);
		focus.tell();
		expect(taken()).toEqual([
			"blur b (c)",
			"focusout b (c)",
			"focus c (b)",
			"focusin c (b)",
		]);
	});

	test("a field that keeps the focus on blur: the one that never had it hears nothing", () => {
		moveTo($("a"));
		taken();
		$("a").addEventListener("blur", () => {
			active = $("a");
		});
		moveTo($("b"));
		expect(taken()).toEqual([
			"blur a (b)",
			"focusout a (b)",
			"focus a ()",
			"focusin a ()",
		]);
	});

	test("a field gone from the page hears nothing", () => {
		moveTo($("a"));
		taken();
		$("a").remove();
		moveTo($("b"));
		expect(taken()).toEqual(["focus b ()", "focusin b ()"]);
	});

	test("a page that moves the focus on when it hears of it is followed, and not for ever", () => {
		$("a").addEventListener("focus", () => {
			active = $("b");
		});
		moveTo($("a"));
		expect(taken()).toEqual([
			"focus a ()",
			"focusin a ()",
			"blur a (b)",
			"focusout a (b)",
			"focus b (a)",
			"focusin b (a)",
		]);
		$("b").addEventListener("focus", () => {
			active = $("a");
		});
		moveTo($("c"));
		taken();
		moveTo($("a"));
		expect(events.length).toBeLessThan(30);
	});
});

/** The engine on a page behind another window: `focus()` and `blur()` move `activeElement`, and send nothing. */
describe("the engine in a page that is not in front", () => {
	const { page } = testPages();
	const fast = {
		layout: false,
		waits: {
			reaction: 60,
			late: 60,
			quiet: 20,
			cap: 200,
			scroll: 1,
			ready: 100,
			poll: 2,
		},
	} as const;

	function behind(html: string) {
		const document = page(html);
		let active: Element = document.body;
		Object.defineProperty(document, "activeElement", {
			get: () => (active.isConnected ? active : document.body),
		});
		document.hasFocus = () => false;
		for (const element of document.querySelectorAll<HTMLElement>("*")) {
			element.focus = () => {
				active = element;
			};
			element.blur = () => {
				if (active === element) active = document.body;
			};
		}
		const heard: string[] = [];
		for (const type of ["focus", "blur"])
			document.addEventListener(
				type,
				(event) => heard.push(`${type} ${(event.target as Element).id}`),
				true,
			);
		const engine = new Engine(document, fast);
		const at = (id: string) => find(document, `#${id}`) as HTMLElement;
		const run = (steps: Step[], more: Partial<RunRequest> = {}) =>
			engine.run({
				key: engine.key,
				origin: new URL(PAGE).origin,
				href: PAGE,
				ask: "risky",
				steps,
				...more,
			});
		const refs = async () => {
			const { snapshot } = await run([], { snapshot: {} });
			return (name: string) =>
				new RegExp(`"${name}".*\\[(e\\d+)\\]`).exec(
					snapshot?.outline ?? "",
				)?.[1] ?? "";
		};
		return { at, heard, run, refs };
	}

	const OPEN = `<button id="open">Open</button><input id="q" aria-label="Query"><button id="gone">Delete account</button><input id="secret" type="password" aria-label="Password">`;

	test.each([
		["Space", "gone"],
		["x", "secret"],
	])(
		"the page moves the focus on as it hears of it: %s is not pressed on %s, which nobody weighed",
		async (key, to) => {
			const { at, run } = behind(OPEN);
			const pressed: string[] = [];
			at(to).addEventListener("keydown", () => pressed.push(to));
			at(to).addEventListener("click", () => pressed.push(to));
			at("q").addEventListener("focus", () => at(to).focus());
			at("q").focus();
			const result = await run([{ op: "key", key }]);
			expect(result.error?.message).toContain("The page moved the focus");
			expect(pressed).toEqual([]);
		},
	);

	test("a key where the focus is: the field hears that it is there, first", async () => {
		const { at, heard, run } = behind(OPEN);
		at("q").focus();
		at("q").addEventListener("keydown", () => heard.push("key"));
		await run([{ op: "key", key: "ArrowDown" }]);
		expect(heard).toEqual(["focus q", "key"]);
	});

	test("a dialog that puts the focus in its field a moment after the click: told in the same call", async () => {
		const { at, heard, run, refs } = behind(OPEN);
		const ref = await refs();
		at("open").addEventListener("click", () => {
			at("open").textContent = "Opening";
			setTimeout(() => at("q").focus(), 10);
		});
		const result = await run([{ op: "click", ref: ref("Open") }]);
		expect(result.error).toBeUndefined();
		expect(heard).toEqual(["focus open", "blur open", "focus q"]);
	});

	test("reading, a question and a step that is refused tell the page nothing", async () => {
		const { at, heard, run, refs } = behind(OPEN);
		const ref = await refs();
		await run([{ op: "click", ref: ref("Query") }]);
		expect(heard.splice(0)).toEqual(["focus q"]);
		at("gone").focus();
		await run([], { snapshot: {} });
		expect((await run([{ op: "key", key: "Enter" }])).ask).toBeDefined();
		at("secret").focus();
		expect((await run([{ op: "key", key: "x" }])).error).toBeDefined();
		expect(heard).toEqual([]);
	});

	test("Tab, and a press the page cancels, whose handler moves the focus itself", async () => {
		const { at, heard, run, refs } = behind(OPEN);
		const ref = await refs();
		at("open").addEventListener("mousedown", (event) => {
			event.preventDefault();
			at("q").focus();
		});
		await run([{ op: "click", ref: ref("Open") }]);
		expect(heard.splice(0)).toEqual(["focus q"]);
		await run([{ op: "key", key: "Tab" }]);
		expect(heard).toEqual(["blur q", "focus gone"]);
	});
});
