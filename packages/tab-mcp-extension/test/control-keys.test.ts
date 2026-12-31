/**
 * A key's events (`src/control/keys.ts`) and typing at a point (iteration
 * 62), key by key where the page puts the focus: a page that draws its
 * grid itself and reads the keys, on happy-dom with a stubbed hit test.
 */

import { describe, expect, test } from "bun:test";
import { Engine } from "../src/control/engine.ts";
import { keyCode, keyEvents } from "../src/control/keys.ts";
import type { RunRequest, Step } from "../src/control/protocol.ts";
import { parseKey, parseKeys } from "../src/control/risk.ts";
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
		field: 150,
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

/** A time field as pages draw one: a part each for hours and minutes, two digits go on to the next by themselves. */
function timeField(more = "") {
	const part = (name: string) =>
		`<div role="spinbutton" aria-label="${name}" contenteditable="true" tabindex="0"></div>`;
	const document = page(
		`<button id="open">Open</button>${part("Hours")}${part("Minutes")}${more}`,
	);
	const parts = [
		...document.querySelectorAll<HTMLElement>("[role=spinbutton]"),
	];
	for (const [i, at] of parts.entries())
		at.addEventListener("keydown", (event) => {
			if (!/^[0-9]$/.test(event.key)) return;
			event.preventDefault();
			at.textContent += event.key;
			if (at.textContent.length === 2) parts[i + 1]?.focus();
		});
	return { document, parts, texts: () => parts.map((at) => at.textContent) };
}
const keys = (key: string, ref?: string): Step => ({
	op: "key",
	key,
	...(ref === undefined ? {} : { ref: { role: "button", name: ref } }),
});
const notesOf = (ran: Awaited<ReturnType<typeof run>>) =>
	ran.steps.flatMap(({ notes }) => notes);

describe("several keys in one step", () => {
	test("read: names and characters with spaces between them; words are no keys", () => {
		const names = (text: string) => {
			const parsed = parseKeys(text);
			return typeof parsed === "string" ? parsed : parsed.map(({ key }) => key);
		};
		expect(names("Tab 0 8 Shift+Tab Space F2")).toEqual([
			"Tab",
			"0",
			"8",
			"Tab",
			" ",
			"F2",
		]);
		expect(names(" ")).toEqual([" "]);
		expect(names("Control++")).toEqual(["+"]);
		expect(names("Tab 0830")).toBe("0830");
		expect(names("hello world")).toBe("hello");
	});

	test("each where the focus is by then; the answer says where it is after the last", async () => {
		const { document, texts } = timeField();
		const engine = new Engine(document, fast);
		engine.snapshot();
		const ran = await run(engine, [keys("Tab 0 8 3 0", "Open")]);
		expect(ran.error).toBeUndefined();
		expect(texts()).toEqual(["08", "30"]);
		expect(ran.steps).toHaveLength(1);
		expect(notesOf(ran).at(-1)).toBe(
			`The focus is now on spinbutton "Minutes" [${engine.refs.known(document.querySelectorAll("[role=spinbutton]")[1] as Element)}].`,
		);
	});

	test("the focus is told once, after the last key; also where nothing has it, and where a key failed", async () => {
		const { document, parts } = timeField();
		const engine = new Engine(document, fast);
		const two = await run(engine, [keys("Tab", "Open"), keys("Tab")]);
		expect(two.steps[0]?.notes).toEqual([]);
		expect(notesOf(two)).toEqual([
			expect.stringMatching(/^The focus is now on spinbutton "Minutes"/),
		]);
		parts[1]?.addEventListener("keydown", () => parts[1]?.blur());
		const none = await run(engine, [keys("Escape")]);
		expect(notesOf(none)).toContain("Nothing in the page has the focus now.");
		const failed = await run(engine, [keys("Tab 0830", "Open")]);
		expect(failed.error?.message).toContain('Not a key: "0830"');
		expect(failed.error?.message).toContain("Tab 0 8 3 0");
	});

	test("a key that weighs something elsewhere than where the step starts needs its own step", async () => {
		const { document, texts } = timeField(`<button id="send">Send</button>`);
		let sent = 0;
		$(document, "#send").addEventListener("click", () => sent++);
		const engine = new Engine(document, fast);
		(document.querySelectorAll("[role=spinbutton]")[1] as HTMLElement).focus();
		const ran = await run(engine, [keys("Tab Enter")]);
		expect(ran.ask).toBeUndefined();
		expect(ran.error?.message).toMatch(
			/^Enter where the focus is now needs its own step, .*Pressed so far: 1 of 2 keys\. The focus is now on button "Send"\.$/,
		);
		expect(sent).toBe(0);
		// Where nothing is asked, it is pressed.
		(document.querySelectorAll("[role=spinbutton]")[1] as HTMLElement).focus();
		const free = await run(engine, [keys("Tab Enter")], { neverAsk: true });
		expect(free.error).toBeUndefined();
		expect(sent).toBe(1);
		expect(texts()).toEqual(["", ""]);
	});

	test("asked about where it starts: every key there counts; the Allow is for those", async () => {
		const document = page(`<form><input aria-label="Name"></form>`);
		document.execCommand = (_command, _ui, text) => {
			(document.activeElement as HTMLInputElement).value += text;
			return true;
		};
		let sent = 0;
		$(document, "form").addEventListener("submit", (event) => {
			event.preventDefault();
			sent++;
		});
		($(document, "input") as HTMLElement).focus();
		const engine = new Engine(document, fast);
		const asked = await run(engine, [keys("a b Enter")]);
		expect(asked.ask).toMatchObject({
			verb: "press a b Enter in",
			target: "textbox “Name”",
		});
		expect(asked.ask?.reasons).toContain(
			"it may send or act: Enter in a field",
		);
		const allowed = await run(engine, [keys("a b Enter")], {
			allowed: { index: 0, token: asked.ask?.token ?? "" },
		});
		expect(allowed.error).toBeUndefined();
		expect(($(document, "input") as HTMLInputElement).value).toBe("ab");
		expect(sent).toBe(1);
	});

	test("never into a password field, which Tab goes past; a character for nothing ends it", async () => {
		const { document } = timeField(`<input type="password"><input id="last">`);
		(document.querySelectorAll("[role=spinbutton]")[1] as HTMLElement).focus();
		const engine = new Engine(document, fast);
		const secret = await run(engine, [keys("Tab a")], { neverAsk: true });
		expect(secret.error?.message).toStartWith(
			"The user must type into this field themselves. Pressed so far: 1 of 2 keys.",
		);
		const past = await run(engine, [keys("Shift+Tab Tab Tab")]);
		expect(past.error).toBeUndefined();
		expect(document.activeElement?.id).toBe("last");
		$(document, "#last").addEventListener("keydown", () =>
			($(document, "#last") as HTMLElement).blur(),
		);
		const lost = await run(engine, [keys("Escape a")], { neverAsk: true });
		expect(lost.error?.message).toStartWith("Nothing has the focus to take a.");
	});

	test("too many: none is pressed", async () => {
		const { document, texts } = timeField();
		const ran = await run(new Engine(document, fast), [
			keys(Array(51).fill("1").join(" ")),
		]);
		expect(ran.error?.message).toStartWith("At most 50 keys go in one step");
		expect(texts()).toEqual(["", ""]);
	});

	/** Buttons that say what they got, each a Tab stop. */
	const buttons = (...names: string[]) => {
		const document = page(
			names.map((name) => `<button>${name}</button>`).join(""),
		);
		const got: string[] = [];
		const all = [...document.querySelectorAll("button")];
		for (const at of all) {
			at.addEventListener("click", () => got.push(`${at.textContent} clicked`));
			at.addEventListener("keydown", (event) => {
				if (event.key.length === 1) got.push(`${at.textContent}:${event.key}`);
			});
		}
		return { document, got, all };
	};

	test("a form in another shadow root is not sent with its password in the address either", async () => {
		const { document, all } = buttons("Start");
		const host = document.createElement("div");
		document.body.append(host);
		const root = host.attachShadow({ mode: "open" });
		root.innerHTML = `<form><input type="password" value="hunter2" name="p"><button>Go</button></form>`;
		const form = root.querySelector("form") as HTMLFormElement;
		let event: Event | undefined;
		form.addEventListener("submit", (e) => {
			event = e;
		});
		all[0]?.addEventListener("keydown", (e) => {
			if (e.key === "Escape") root.querySelector("button")?.focus();
		});
		const ran = await run(
			new Engine(document, fast),
			[keys("Escape Enter", "Start")],
			{ neverAsk: true },
		);
		expect(event?.defaultPrevented).toBe(true);
		expect(ran.error?.message).toContain("It was not sent.");
	});

	test("Ask before every action: the question names where the keys after a Tab go; the Allow is for that, and no key goes elsewhere", async () => {
		const document = page(
			`<button>Open</button><input aria-label="Note"><input aria-label="Everyone">`,
		);
		document.execCommand = () => true;
		const got: string[] = [];
		const all = [...document.querySelectorAll<HTMLElement>("button, input")];
		for (const at of all)
			at.addEventListener("keydown", (event) => {
				if (event.key.length === 1)
					got.push(`${at.getAttribute("aria-label")}:${event.key}`);
			});
		const engine = new Engine(document, fast);
		const every = async (step: Step, meanwhile = () => {}) => {
			all[0]?.focus();
			const asked = await run(engine, [step], { ask: "every" });
			meanwhile();
			const allowed = { index: 0, token: asked.ask?.token ?? "", offset: 0 };
			return {
				target: asked.ask?.steps?.[0]?.target,
				ran: await run(engine, [step], { ask: "every", allowed }),
			};
		};
		const fine = await every(keys("Tab h i"));
		expect(fine.target).toBe("button “Open”, then textbox “Note”");
		expect(fine.ran.error).toBeUndefined();
		expect(got.splice(0)).toEqual(["Note:h", "Note:i"]);
		// The page moves the focus, or the next stop, while the user is asked.
		const moved = await every(keys("Tab h i"), () => all[1]?.focus());
		expect(moved.ran.ask ?? moved.ran.error).toBeDefined();
		const next = await every(keys("Tab h i", "Open"), () =>
			all[1]?.setAttribute("disabled", ""),
		);
		expect(next.ran.ask ?? next.ran.error).toBeDefined();
		all[1]?.removeAttribute("disabled");
		expect(got).toEqual([]);
		// It moves the focus once the keys go.
		all[1]?.addEventListener("focus", () => all[2]?.focus());
		const led = await every(keys("Tab h i"));
		expect(led.ran.error?.message).toContain(
			"which the user was not asked about",
		);
		expect(got).toEqual([]);
	});

	test("the page's address changes: the keys after that wait for the worker's check", async () => {
		const { document, got, all } = buttons("Next", "Other");
		all[0]?.addEventListener("click", () =>
			document.defaultView?.history.pushState({}, "", "/login"),
		);
		const ran = await run(
			new Engine(document, fast),
			[keys("Enter h i", "Next")],
			{ neverAsk: true },
		);
		expect(ran.error?.message).toContain("The page's address changed.");
		expect(got).toEqual(["Next clicked"]);
	});

	test("a link to a new tab: it opens, and the rest is not pressed", async () => {
		const document = page(
			`<a href="https://shop.example/help" target="_blank" role="button">Help</a>`,
		);
		$(document, "a").addEventListener("click", (event) =>
			event.preventDefault(),
		);
		const alone = await run(
			new Engine(document, fast),
			[keys("Enter", "Help")],
			{
				neverAsk: true,
			},
		);
		const ran = await run(
			new Engine(document, fast),
			[keys("Enter Tab", "Help")],
			{
				neverAsk: true,
			},
		);
		expect(ran.error).toBeUndefined();
		expect(ran.steps[0]?.opens).toBe(alone.steps[0]?.opens as string);
	});

	test("one Allow is for one Enter: the button may be another by the second", async () => {
		const { document, got, all } = buttons("Show price");
		all[0]?.addEventListener("click", () => {
			(all[0] as Element).textContent = "Place bid";
		});
		const engine = new Engine(document, fast);
		const step = keys("Enter Enter", "Show price");
		const asked = await run(engine, [step]);
		const ran = await run(engine, [step], {
			allowed: { index: 0, token: asked.ask?.token ?? "" },
		});
		expect(ran.error?.message).toContain("Pressed so far: 1 of 2 keys.");
		expect(got).toEqual(["Show price clicked"]);
	});

	test("never asked: a risky key after others is noted as run without a question", async () => {
		const { document, got } = buttons("Start", "Delete account");
		const engine = new Engine(document, fast);
		const plain = await run(engine, [keys("Tab Tab", "Start")], {
			neverAsk: true,
		});
		expect(plain.unasked).toBeUndefined();
		const ran = await run(engine, [keys("Tab Enter", "Start")], {
			neverAsk: true,
		});
		expect(got).toEqual(["Delete account clicked"]);
		expect(ran.unasked).toBe(true);
	});

	test("Enter before the last key: what the page does a moment later is in the answer", async () => {
		const { document, all } = buttons("Load", "Other");
		all[0]?.addEventListener("click", () =>
			setTimeout(() => {
				(all[0] as Element).textContent = "Loaded";
			}, 70),
		);
		const ran = await run(
			new Engine(document, {
				...fast,
				waits: { ...fast.waits, reaction: 200, late: 200 },
			}),
			[keys("Enter Tab", "Load")],
			{ neverAsk: true, changes: { batch: "b1", first: true } },
		);
		expect(ran.changes).toContain('"Loaded"');
	});
});
