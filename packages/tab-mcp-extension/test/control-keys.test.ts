/**
 * A key's events (`src/control/keys.ts`) and typing at a point (iteration
 * 62), key by key where the page puts the focus: a page that draws its
 * grid itself and reads the keys, on happy-dom with a stubbed hit test.
 */

import { describe, expect, test } from "bun:test";
import { Engine } from "../src/control/engine.ts";
import { keyCode, keyEvents } from "../src/control/keys.ts";
import type { RunRequest, Step } from "../src/control/protocol.ts";
import { parseKey } from "../src/control/risk.ts";
import { $, PAGE, testPages } from "./control-dom.ts";

const { page } = testPages();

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

describe("a key's numbers", () => {
	test("letters, digits, signs and named keys, as a US keyboard has them; Firefox's own three", () => {
		expect(keyCode("a", false)).toEqual({
			code: "KeyA",
			keyCode: 65,
			shift: false,
		});
		expect(keyCode("S", false)).toEqual({
			code: "KeyS",
			keyCode: 83,
			shift: true,
		});
		// 40 is Arrow Down: a "(" sent with its character's number moves the cell.
		expect(keyCode("(", false)).toEqual({
			code: "Digit9",
			keyCode: 57,
			shift: true,
		});
		expect(keyCode("=", false).keyCode).toBe(187);
		expect(keyCode("=", true).keyCode).toBe(61);
		expect(keyCode(":", false)).toEqual({
			code: "Semicolon",
			keyCode: 186,
			shift: true,
		});
		expect(keyCode(":", true).keyCode).toBe(59);
		expect(keyCode("-", true).keyCode).toBe(173);
		expect(keyCode("ArrowDown", false).keyCode).toBe(40);
		expect(keyCode("F2", false)).toEqual({
			code: "F2",
			keyCode: 113,
			shift: false,
		});
		// No key of that keyboard.
		expect(keyCode("ü", false)).toEqual({ code: "", keyCode: 0, shift: false });
	});

	test("keydown has the key's number, keypress the character's", () => {
		const key = {
			key: "(",
			shift: false,
			control: false,
			alt: false,
			meta: false,
		};
		const { down, press } = keyEvents(key);
		expect(down).toMatchObject({ key: "(", keyCode: 57, shiftKey: true });
		expect(press).toMatchObject({ keyCode: 40, charCode: 40 });
	});
});

describe("a shortcut's keys", () => {
	test("Control+Z is undo: no Shift from the capital letter; with Shift named, it is", () => {
		const events = (name: string) => {
			const key = parseKey(name);
			if (!key) throw new Error(name);
			const { key: sent, shiftKey, ctrlKey } = keyEvents(key).down;
			return { sent, shiftKey, ctrlKey };
		};
		expect(events("Control+Z")).toEqual({
			sent: "z",
			shiftKey: false,
			ctrlKey: true,
		});
		expect(events("Control+Shift+Z")).toMatchObject({ shiftKey: true });
		expect(events("Z")).toEqual({ sent: "Z", shiftKey: true, ctrlKey: false });
	});
});

/** A grid that takes keys in a hidden field and moves on Enter and Tab; its cells in `cells`. */
function grid(more = "") {
	const document = page(
		`<canvas id="grid"></canvas><div id="keys" contenteditable="true" tabindex="0"></div><input id="cell"><input id="secret" type="password">${more}`,
	);
	const canvas = $(document, "#grid");
	document.elementsFromPoint = () => [canvas];
	const keys = $(document, "#keys") as HTMLElement;
	// happy-dom has no editing commands.
	document.execCommand = (_command, _ui, text) => {
		(document.activeElement as HTMLInputElement).value += text;
		return true;
	};
	const cells: string[] = [""];
	const downs: string[] = [];
	canvas.addEventListener("mousedown", (event) => {
		event.preventDefault();
		keys.focus();
	});
	keys.addEventListener("keydown", (event) => {
		downs.push(`${event.key}:${event.keyCode}`);
		if (event.key === "Enter" || event.key === "Tab") {
			cells.push("");
			event.preventDefault();
		}
	});
	keys.addEventListener("keypress", (event) => {
		cells.push((cells.pop() ?? "") + event.key);
		event.preventDefault();
	});
	return { document, keys, cells, downs };
}

const type = (text: string): Step => ({
	op: "type",
	ref: { x: 5, y: 5 },
	text,
});

describe("typing at a point, key by key", () => {
	test("a click there, then each character with its number; a tab is Tab", async () => {
		const { document, cells, downs } = grid();
		const ran = await run(new Engine(document, fast), [type("=A1\t(2)")]);
		expect(ran.error).toBeUndefined();
		expect(cells).toEqual(["=A1", "(2)"]);
		expect(downs).toContain("Tab:9");
		expect(downs).toContain("(:57");
		expect(ran.steps).toHaveLength(1);
	});

	test("a line break is Enter, which asks first; once allowed it is pressed", async () => {
		const { document, cells } = grid();
		const engine = new Engine(document, fast);
		const asked = await run(engine, [type("1\n2")]);
		expect(asked.ask?.reasons).toEqual([
			"it may send or act: Enter in a field",
		]);
		expect(cells).toEqual([""]);
		const token = asked.ask?.token ?? "";
		const allowed = await run(engine, [type("1\n2")], {
			allowed: { index: 0, token },
		});
		expect(allowed.error).toBeUndefined();
		expect(cells.slice(-2)).toEqual(["1", "2"]);
	});

	test("the page's keydown opens an editor: the character goes there; into a password field never", async () => {
		const { document, keys } = grid();
		const cell = $(document, "#cell") as HTMLInputElement;
		keys.addEventListener("keydown", () => cell.focus());
		const ran = await run(new Engine(document, fast), [type("42")]);
		expect(ran.error).toBeUndefined();
		expect(cell.value).toBe("42");

		const other = grid();
		const secret = $(other.document, "#secret") as HTMLInputElement;
		other.keys.addEventListener("keydown", () => secret.focus());
		const stopped = await run(new Engine(other.document, fast), [type("42")]);
		expect(stopped.error?.message).toBe(
			"The focus is in a field for a password, card or code. Typed so far: 1 of 2 characters.",
		);
		expect(secret.value).toBe("");
	});

	test("a field that takes no character: the typing ends there, and says so", async () => {
		const { document, keys } = grid();
		const cell = $(document, "#cell") as HTMLInputElement;
		keys.addEventListener("keydown", () => cell.focus());
		document.execCommand = () => false;
		const ran = await run(new Engine(document, fast), [type("42")]);
		expect(ran.error?.message).toBe(
			"The field that has the focus did not take “4”. Nothing was typed.",
		);
	});

	test("no field has the focus after the click, or too much text: nothing is typed, and why", async () => {
		const document = page(`<div id="plain">Text</div>`);
		document.elementsFromPoint = () => [$(document, "#plain")];
		const engine = new Engine(document, fast);
		const none = await run(engine, [type("1")]);
		expect(none.error?.message).toBe(
			"The click there put the focus in no field that takes text. A page may take the keys itself: the same step again sends them, once the user allows it. Nothing was typed.",
		);
		const long = await run(new Engine(document, fast), [
			type("1".repeat(1_001)),
		]);
		expect(long.error?.message).toContain("at most 1,000 characters");
	});

	/** A grid without a field: a character's keydown opens the cell's editor with it, `later` ms after; Tab ends it. */
	function bare(later = 0) {
		const document = page(
			`<div id="grid" tabindex="0">Grid</div><textarea id="editor" hidden></textarea>`,
		);
		const cells: string[] = [];
		const downs: string[] = [];
		const editor = $(document, "#editor") as HTMLTextAreaElement;
		document.elementsFromPoint = () => [$(document, "#grid")];
		document.execCommand = (_command, _ui, text) => {
			editor.value += text;
			return true;
		};
		document.addEventListener("keydown", (event) => {
			downs.push(event.key);
			if (event.key === "Tab") {
				event.preventDefault();
				cells.push(editor.value);
				editor.value = "";
				editor.blur();
				editor.hidden = true;
			} else if (document.activeElement !== editor && event.key !== "x") {
				event.preventDefault();
				const { key } = event;
				const open = () => {
					editor.hidden = false;
					editor.value = key;
					editor.focus();
				};
				if (later === 0) open();
				else setTimeout(open, later);
			}
		});
		return { document, cells, downs };
	}

	test("a grid without a field: said at first, then asked about as shortcuts, then typed cell by cell", async () => {
		const { document, cells, downs } = bare(40);
		const engine = new Engine(document, fast);
		const steps = [type("12\t30\t")];
		const first = await run(engine, steps);
		expect(first.error?.message).toContain("the same step again sends them");
		expect(downs).toEqual([]);
		const second = await run(engine, steps);
		expect(second.ask?.reasons).toEqual(["it may be a keyboard shortcut"]);
		expect(downs).toEqual([]);
		const third = await run(engine, steps, {
			allowed: { index: 0, token: second.ask?.token ?? "" },
		});
		expect(third.error).toBeUndefined();
		expect(cells).toEqual(["12", "30"]);
		// Known by now: the next one asks at once, wherever the focus is.
		($(document, "#editor") as HTMLElement).focus();
		const next = await run(engine, steps);
		expect(next.ask?.reasons).toEqual(["it may be a keyboard shortcut"]);
	});

	test("a page that opens no field for a character gets one of them, not the rest", async () => {
		const { document, downs } = bare();
		const engine = new Engine(document, fast);
		const ran = await run(engine, [type("xyz")], { neverAsk: true });
		expect(ran.error?.message).toBe(
			"The page itself got “x”, a shortcut if it has one, and opened no field for it. Typed so far: 1 of 3 characters.",
		);
		expect(downs).toEqual(["x"]);
		// Asked about otherwise: the panel says that it was not.
		expect(ran.unasked).toBe(true);
	});

	test("without a field no Enter, Tab or Space, and a stop halfway asks for the rest only", async () => {
		const { document, cells, downs } = bare();
		for (const text of ["\n\n", "\t5", " "]) {
			const ran = await run(new Engine(document, fast), [type(text)], {
				neverAsk: true,
			});
			expect(ran.error?.message).toContain("needs its own step");
			// Enter in the text would have asked; the others sent nothing.
			expect(ran.unasked).toBe(text.includes("\n") ? true : undefined);
		}
		// Not asked for either: an Allow would change nothing.
		const engine = new Engine(document, fast);
		await run(engine, [type("5")]);
		for (const text of ["\t5", " a"]) {
			const ran = await run(engine, [type(text)]);
			expect(ran.ask).toBeUndefined();
			expect(ran.error?.message).toContain("needs its own step");
		}
		expect(downs).toEqual([]);
		// The field is there at first, and gone after Tab.
		const editor = $(document, "#editor") as HTMLElement;
		document.addEventListener("mousedown", (event) => event.preventDefault());
		editor.hidden = false;
		editor.focus();
		const half = await run(new Engine(document, fast), [type("12\t3")]);
		expect(half.error?.message).toContain("a step with the rest of the text");
		expect(half.error?.message).toContain("Typed so far: 3 of 4 characters.");
		expect(cells).toEqual(["12"]);
	});

	test("a read-only field at the point asks too, once it is known to take none", async () => {
		const document = page(`<input id="fixed" readonly>`);
		document.elementsFromPoint = () => [$(document, "#fixed")];
		const engine = new Engine(document, fast);
		await run(engine, [type("1")]);
		const again = await run(engine, [type("1")]);
		expect(again.ask?.reasons).toEqual(["it may be a keyboard shortcut"]);
	});

	test("a character goes to a field only if the page moves the focus there for it", async () => {
		const document = page(
			`<textarea id="message"></textarea><div role="listbox"><div role="option" id="row" tabindex="-1">Row</div></div>`,
		);
		const message = $(document, "#message") as HTMLTextAreaElement;
		const row = $(document, "#row") as HTMLElement;
		document.execCommand = (_command, _ui, text) => {
			(document.activeElement as HTMLTextAreaElement).value += text;
			return true;
		};
		// As a list that keeps the focus in its field (aria-activedescendant).
		row.focus = () => {};
		message.focus();
		const engine = new Engine(document, fast);
		const { outline } = engine.snapshot({});
		const ref = /option "Row".* \[(e\d+)\]/.exec(outline)?.[1] ?? "";
		expect(ref).not.toBe("");
		for (const key of ["Space", "a"])
			await run(engine, [{ op: "key", key, ref }], { neverAsk: true });
		expect(message.value).toBe("");
	});

	test("a key goes to what the page gave the focus for the click, wherever that is", async () => {
		const document = page(
			`<iframe id="inner"></iframe><canvas id="grid"></canvas>`,
		);
		const inner = page(`<div id="catcher" tabindex="0"></div>`);
		const canvas = $(document, "#grid");
		document.elementsFromPoint = () => [canvas];
		const frame = $(document, "#inner");
		Object.defineProperty(frame, "contentDocument", { value: inner });
		const heard: string[] = [];
		document.addEventListener("keydown", () => heard.push("page"));
		inner.addEventListener("keydown", () => heard.push("catcher"));
		canvas.addEventListener("click", () => {
			($(inner, "#catcher") as HTMLElement).focus();
			Object.defineProperty(document, "activeElement", { value: frame });
		});
		await run(new Engine(document, fast), [type("a")], { neverAsk: true });
		expect(heard).toEqual(["catcher"]);
	});

	test("in a same-origin frame a key goes to the frame's document, not the page's", async () => {
		const document = page(`<iframe id="inner"></iframe>`);
		const inner = page(`<canvas id="grid"></canvas>`);
		const canvas = $(inner, "#grid");
		document.elementsFromPoint = () => [canvas];
		const heard: string[] = [];
		document.addEventListener("keydown", () => heard.push("page"));
		inner.addEventListener("keydown", () => heard.push("frame"));
		await run(new Engine(document, fast), [type("a")], { neverAsk: true });
		expect(heard).toEqual(["frame"]);
	});

	test("without a field a key on a button is no typing: Enter and Space there need their own step", async () => {
		const document = page(`<button id="send">Send</button>`);
		const send = $(document, "#send") as HTMLButtonElement;
		document.elementsFromPoint = () => [document.body];
		let clicks = 0;
		send.addEventListener("click", () => clicks++);
		document.addEventListener("click", () => send.focus());
		for (const text of [" a", "\na"]) {
			const ran = await run(new Engine(document, fast), [type(text)], {
				neverAsk: true,
			});
			expect(ran.error?.message).toContain("needs its own step");
		}
		expect(clicks).toBe(0);
	});
});
