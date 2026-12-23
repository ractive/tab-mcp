/**
 * The focus events a page misses while its window is not in front
 * (`control/focus.ts`), on happy-dom. It sends focus events whatever the
 * window, so here the focus is moved as a browser does it for a window
 * behind: only `document.activeElement` changes. In the browsers:
 * `focusInAHiddenTab` (acting.ts).
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { PageFocus } from "../src/control/focus.ts";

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

	test("a run begins: a field the page has focused by itself is not told of; one it moved the focus to since is", () => {
		active = $("a");
		focus.begin();
		focus.follow();
		expect(events).toEqual([]);
		// The page moves it in answer to a step.
		active = $("b");
		focus.follow();
		expect(taken()).toEqual(["focus b ()", "focusin b ()"]);
		// And once more after the run.
		active = $("c");
		focus.begin();
		expect(taken()).toEqual([
			"blur b (c)",
			"focusout b (c)",
			"focus c (b)",
			"focusin c (b)",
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
