/**
 * What changed after an action (`control/diff.ts`): the lines compared, and
 * a run's answer with them.
 */

import { describe, expect, test } from "bun:test";
import { changes } from "../src/control/diff.ts";
import { Engine, staleElement } from "../src/control/engine.ts";
import {
	outline,
	outlineTree,
	Refs,
	type Rendered,
} from "../src/control/outline.ts";
import {
	MAX_CHANGES,
	MAX_PART,
	type RunRequest,
	type Step,
} from "../src/control/protocol.ts";
import { $, PAGE, testPages } from "./control-dom.ts";

const { page } = testPages();

describe("what changed (PR 2b)", () => {
	const line = (
		text: string,
		more: Partial<Rendered> = {},
		children: Rendered[] = [],
	): Rendered => ({ line: text, words: "", children, ...more });
	/** The list of every change, if it is one within `max`. */
	const listed = (before: Rendered[], after: Rendered[], max = 4_000) => {
		const found = changes(before, after, { max, part: max });
		return found?.kind === "list" ? found.text : undefined;
	};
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
			changes: { batch: "b1", first: true },
			...more,
		});
	const refOf = (text: string, name: string) => {
		const found = text.split("\n").find((l) => l.includes(`"${name}"`));
		const ref = /\[(e\d+)\]/.exec(found ?? "")?.[1];
		if (!ref) throw new Error(`no ref for ${name} in\n${text}`);
		return ref;
	};

	test("added, changed and removed lines under the unchanged line they are in; the rest left out", () => {
		const before = [
			line("banner", { role: "banner" }, [
				line('link "Home" [e1]', { ref: "e1" }),
			]),
			line("main", { role: "main" }, [
				line('textbox "E-mail" [e2]', { ref: "e2", role: "textbox" }),
				line('button "Continue" [e3]', { ref: "e3", role: "button" }),
			]),
		];
		const after = [
			before[0] as Rendered,
			line("main", { role: "main" }, [
				line("alert: Please enter a valid e-mail address", { role: "alert" }),
				line('textbox "E-mail" [e2]: joe@ [invalid]', {
					ref: "e2",
					role: "textbox",
				}),
			]),
		];
		expect(listed(before, after)?.split("\n")).toEqual([
			"  main:",
			"+   alert: Please enter a valid e-mail address",
			'~   textbox "E-mail" [e2]: joe@ [invalid]',
			'-   button "Continue" [e3]',
		]);
		expect(listed(before, before)).toBe("Nothing changed.");
	});

	test("lines without a reference: an inserted one is added, not every one after it changed; new text is a change", () => {
		const items = (texts: string[]) =>
			line(
				"list",
				{ role: "list" },
				texts.map((t) => line(`listitem: ${t}`, { role: "listitem" })),
			);
		expect(
			listed([items(["A", "B", "C"])], [items(["New", "A", "B", "C"])]),
		).toBe("  list:\n+   listitem: New");
		expect(
			listed(
				[line("paragraph: 3 items in the cart", { role: "paragraph" })],
				[line("paragraph: 4 items in the cart", { role: "paragraph" })],
			),
		).toBe("~ paragraph: 4 items in the cart");
	});

	test("an added part comes with what is in it; a removed one is one line", () => {
		const dialog = line('dialog "Sign in"', { role: "dialog" }, [
			line('textbox "Name" [e4]', { ref: "e4", role: "textbox" }),
			line('button "Go" [e5]', { ref: "e5", role: "button" }),
		]);
		expect(listed([], [dialog])?.split("\n")).toEqual([
			'+ dialog "Sign in":',
			'+   textbox "Name" [e4]',
			'+   button "Go" [e5]',
		]);
		expect(listed([dialog], [])).toBe('- dialog "Sign in"');
	});

	test("over the limit: none (the caller gives the outline)", () => {
		const many = Array.from({ length: 300 }, (_, i) =>
			line(`paragraph: A new paragraph number ${i}`, { role: "paragraph" }),
		);
		expect(listed([], many)).toBeUndefined();
		const some = listed([], many.slice(0, 10)) as string;
		expect(listed([], many.slice(0, 10), some.length)).toBe(some);
		expect(listed([], many.slice(0, 10), some.length - 1)).toBeUndefined();
	});

	test("over the limit: the smallest part that holds every change, else the first changes with the part the rest are in", () => {
		const fields = (n: number, from = 0) =>
			Array.from({ length: n }, (_, i) =>
				line(`textbox "Field number ${from + i}" [e${100 + from + i}]`, {
					ref: `e${100 + from + i}`,
					role: "textbox",
				}),
			);
		const banner = line("banner", { role: "banner" }, [
			line('link "Home" [e1]', { ref: "e1", role: "link" }),
		]);
		const asked: string[] = [];
		const refOf = (l: Rendered) => {
			asked.push(l.line);
			return "e90";
		};
		const options = { max: 1_000, part: 2_000, refOf };
		const form = (n: number) =>
			line('dialog "Profile"', { role: "dialog" }, fields(n));
		// A dialog that opens: it is the part, its first line with a reference.
		const opened = changes([banner], [banner, form(40)], options);
		expect(opened?.kind).toBe("part");
		const text = opened?.text ?? "";
		expect(text.split("\n").slice(0, 2)).toEqual([
			'- dialog "Profile" [e90]:',
			'  - textbox "Field number 0" [e100]',
		]);
		expect(text.length).toBeLessThanOrEqual(2_000);
		expect(asked).toEqual(['dialog "Profile"']);
		// Changes inside a part that stays: the part, whose lines did not all change.
		const main = (rows: Rendered[]) => line("main", { role: "main" }, rows);
		const inMain = changes(
			[banner, main(fields(5))],
			[banner, main([...fields(5), ...fields(35, 5)])],
			options,
		);
		expect(inMain?.kind).toBe("part");
		expect(inMain?.text).toStartWith(
			'- main [e90]:\n  - textbox "Field number 0" [e100]',
		);
		// Too long for a part: the first changes, the rest in the dialog.
		asked.length = 0;
		const long = changes([banner], [banner, form(200)], options);
		expect(long?.kind).toBe("cut");
		const cut = long?.text.split("\n") ?? [];
		expect(cut[0]).toBe('+ dialog "Profile":');
		expect(cut.at(-1)).toMatch(
			/^\(cut: \d+ more changed lines; call browser_snapshot with ref=e90 for the part they are in\)$/,
		);
		expect(long?.text.length).toBeLessThanOrEqual(1_000);
		expect(asked).toEqual(['dialog "Profile"']);
		// Changes in two places at the top level: the first ones, the rest at the top.
		const two = changes(
			[banner, main([])],
			[
				line("banner", { role: "banner" }, [
					line('link "Start" [e2]', { ref: "e2", role: "link" }),
				]),
				main(fields(200)),
			],
			options,
		);
		expect(two?.kind).toBe("cut");
		expect(two?.text.split("\n").slice(0, 3)).toEqual([
			"  banner:",
			'~   link "Start" [e2]',
			"  main:",
		]);
		// The rest are all in main: its reference.
		expect(two?.text).toEndWith(
			"call browser_snapshot with ref=e90 for the part they are in)",
		);
		const spread = changes(
			[line("main", { role: "main" }, fields(200))],
			[line("main", { role: "main" }, fields(200, 1_000)), banner],
			{ max: 1_000, part: 1_000 },
		);
		expect(spread?.text).toEndWith(
			"call browser_snapshot for the rest of the page (with find for a part of it))",
		);
		// The same on a page that fits in a part: none (the page in one answer).
		expect(
			changes(
				[line("main", { role: "main" }, fields(30))],
				[line("main", { role: "main" }, fields(30, 1_000)), banner],
				{ max: 1_000, part: 3_000 },
			),
		).toBeUndefined();
		// Nothing at the top level stayed: none (the caller gives the outline).
		expect(changes([banner], [form(200)], options)).toBeUndefined();
	});

	/** A table of `n` days with a button each, its references from `ref` on; `cell`: a day's text. */
	const table = (n: number, ref: number, cell = (day: number) => `${day} h`) =>
		line(
			"table",
			{ role: "table" },
			Array.from({ length: n }, (_, i) =>
				line("row", { role: "row" }, [
					line(`cell: ${cell(i + 1)}`, { role: "cell", words: cell(i + 1) }),
					line(`button "Edit" [e${ref + i}]`, {
						ref: `e${ref + i}`,
						role: "button",
						name: "Edit",
						words: "Edit",
					}),
				]),
			),
		);
	const options = { max: 1_000, part: 2_000, refOf: () => "e90" };

	test("a table drawn again: what changed in it, and one line for the new references of the rest", () => {
		const after = table(30, 200, (day) => (day === 9 ? "8.5 h" : `${day} h`));
		const found = changes([table(30, 100)], [after], options);
		expect(found?.kind).toBe("list");
		const lines = found?.text.split("\n") ?? [];
		expect(lines).toEqual([
			"  table:",
			"    row — cell: 8.5 h:",
			"~     cell: 8.5 h",
			"(30 more lines were drawn again with the same text: only their references are new. Name such an element by its role and name, or call browser_snapshot with ref=e90 for the new references)",
		]);
		// Nothing else changed: not "Nothing changed", as the old references are gone.
		const same = changes([table(30, 100)], [table(30, 200)], options);
		expect(same?.text).toStartWith("(30 lines were drawn again");
		// A row more, in the middle: the rows after it are not all changed ones.
		const more = table(31, 200, (day) =>
			day === 10 ? "new" : `${day > 10 ? day - 1 : day} h`,
		);
		expect(
			changes([table(30, 100)], [more], options)
				?.text.split("\n")
				.slice(0, 5),
		).toEqual([
			"  table:",
			"+   row:",
			"+     cell: new",
			'+     button "Edit" [e209]',
			expect.stringMatching(/^\(30 more lines /),
		]);
	});

	test("a few lines drawn again are listed with their new references", () => {
		const text = listed([table(2, 100)], [table(2, 200)]);
		expect(text).toBe(
			[
				"  table:",
				"    row — cell: 1 h:",
				'~     button "Edit" [e200]',
				"    row — cell: 2 h:",
				'~     button "Edit" [e201]',
			].join("\n"),
		);
	});

	test("a table drawn again in another order: the moved rows are told", () => {
		const after = table(12, 200, (day) => `${day === 1 ? 12 : day - 1} h`);
		const text = changes([table(12, 100)], [after], options)?.text ?? "";
		expect(text).toContain("+     cell: 12 h");
		expect(text).toContain("-   row — cell: 12 h");
	});

	test("rows with references drawn again in another order, each with a change: not told as the same rows", () => {
		const rows = (order: number[], ref: number, price: string) =>
			order.map((n, i) =>
				line(`row "P${n}" [e${ref + i}]`, { ref: `e${ref + i}`, role: "row" }, [
					line(`cell: ${price} ${n}`, { role: "cell" }),
				]),
			);
		const up = Array.from({ length: 12 }, (_, i) => i);
		const text =
			changes(
				[line("table", { role: "table" }, rows(up, 100, "old"))],
				[line("table", { role: "table" }, rows(up.toReversed(), 200, "new"))],
				{ ...options, max: 4_000 },
			)?.text ?? "";
		expect(text).toContain('~   row "P11" [e200]');
		expect(text).toContain('~   row "P0" [e211]');
	});

	test("too many changes beside lines drawn again: the part or the first ones, and the line for the references", () => {
		const other = (day: number) => `${day} hours and a comment about the day`;
		const long = changes(
			[line("banner"), table(100, 100)],
			[line("banner"), table(100, 300, other)],
			options,
		);
		expect(long?.kind).toBe("cut");
		expect(long?.text.length).toBeLessThanOrEqual(1_000);
		expect(long?.text).toMatch(/\(cut: \d+ more changed lines;.*\n\(100 more/);
		// All of them in the part the answer has whole: no line for them.
		const part = changes(
			[line("banner"), table(16, 100)],
			[line("banner"), table(16, 300, other)],
			options,
		);
		expect(part?.kind).toBe("part");
		expect(part?.text).not.toContain("drawn again");
	});

	test("the outline's tree has the plain outline's lines", () => {
		const document = page(
			`<main><h1>Shop</h1><a href="/p"><img alt="Shoe" src="s.png"> Shoe 12 CHF</a></main>`,
		);
		const refs = new Refs("abcdef");
		const { tree, stopped } = outlineTree(document.body, refs, {
			layout: false,
		});
		expect(stopped).toBe(false);
		const written: string[] = [];
		const write = (lines: Rendered[], pad: string) => {
			for (const one of lines) {
				written.push(`${pad}- ${one.line}${one.children.length ? ":" : ""}`);
				write(one.children, `${pad}  `);
			}
		};
		write(tree, "");
		expect(written.join("\n")).toBe(
			outline(document.body, refs, { layout: false }).outline,
		);
	});

	test("a run with changes answers with them, not the outline; nothing changed says so", async () => {
		const document = page(`
			<main><button id="add">Add one</button><p id="n">0 in the cart</p>
			<input aria-label="Name"><button id="noop">Nothing</button></main>`);
		$(document, "#add").addEventListener("click", () => {
			$(document, "#n").textContent = "1 in the cart";
			const note = document.createElement("div");
			note.setAttribute("role", "status");
			note.textContent = "Added to the cart";
			$(document, "main").append(note);
		});
		const engine = new Engine(document, fast);
		const { outline: text } = engine.snapshot();
		const result = await run(
			engine,
			[
				{ op: "click", ref: refOf(text, "Add one") },
				{ op: "type", ref: refOf(text, "Name"), text: "Ada" },
			],
			{ snapshot: {} },
		);
		expect(result.error).toBeUndefined();
		expect(result.snapshot).toBeUndefined();
		expect(result.changes?.split("\n")).toEqual([
			"  main:",
			"~   paragraph: 1 in the cart",
			`~   textbox (label) "Name" [${refOf(text, "Name")}]: "Ada"`,
			"+   status: Added to the cart",
		]);
		const none = await run(engine, [{ op: "scroll", direction: "down" }], {
			changes: { batch: "b2", first: true },
		});
		expect(none.changes).toBe("Nothing changed.");
	});

	test("too many changes at the top level: the first of them and the rest's pointer; nothing kept there: the outline instead, said as such", async () => {
		const document = page(`<button id="more">More</button>`);
		$(document, "#more").addEventListener("click", () => {
			for (let i = 0; i < 300; i++) {
				const p = document.createElement("p");
				p.textContent = `Paragraph number ${i} of the long answer`;
				document.body.append(p);
			}
		});
		const engine = new Engine(document, fast);
		const ref = refOf(engine.snapshot().outline, "More");
		const result = await run(engine, [{ op: "click", ref }]);
		expect(result.tooManyChanges).toBeUndefined();
		expect(result.changesAs).toBe("cut");
		expect(result.snapshot).toBeUndefined();
		const text = result.changes as string;
		expect(text).toStartWith(
			"+ paragraph: Paragraph number 0 of the long answer\n",
		);
		expect(text.length).toBeLessThanOrEqual(MAX_CHANGES);
		expect(text).toMatch(
			/\n\(cut: \d+ more changed lines; call browser_snapshot for the rest of the page \(with find for a part of it\)\)$/,
		);
		// The page replaced: nothing at the top level stayed.
		const other = page(`<button id="all">Replace</button>`);
		$(other, "#all").addEventListener("click", () => {
			other.body.innerHTML = Array.from(
				{ length: 300 },
				(_, i) => `<p>Paragraph number ${i} of the long answer</p>`,
			).join("");
		});
		const replaced = new Engine(other, fast);
		const all = refOf(replaced.snapshot().outline, "Replace");
		const whole = await run(replaced, [{ op: "click", ref: all }]);
		expect(whole.tooManyChanges).toBe(true);
		expect(whole.changes).toBeUndefined();
		expect(whole.snapshot?.outline).toContain("Paragraph number 299");
	});

	test("too many changes, all in one part of the page: that part as it is now, with a reference to read it again", async () => {
		const document = page(
			`<nav aria-label="Menu"><a href="/a">Overview</a> <a href="/b">Pricing</a></nav><main><h1>Overview</h1><p>Old view</p></main><button id="go">Go</button>`,
		);
		$(document, "#go").addEventListener("click", () => {
			let html = "<h1>Pricing</h1>";
			for (let i = 0; i < 170; i++)
				html += `<label>Price ${i} <input name="p${i}"></label>`;
			$(document, "main").innerHTML = html;
		});
		const engine = new Engine(document, fast);
		const ref = refOf(engine.snapshot().outline, "Go");
		const result = await run(engine, [{ op: "click", ref }]);
		expect(result.changesAs).toBe("part");
		const text = result.changes as string;
		expect(text.length).toBeGreaterThan(MAX_CHANGES);
		expect(text.length).toBeLessThanOrEqual(MAX_PART);
		const [first, second] = text.split("\n");
		expect(first).toMatch(/^- main \[(e\d+)\]:$/);
		expect(second).toBe('  - heading "Pricing" [level=1]');
		expect(text).toContain('textbox "Price 169"');
		expect(text).not.toContain("Overview");
		// Its reference reads it again; a step on it is refused.
		const part = /\[(e\d+)\]/.exec(first ?? "")?.[1] as string;
		expect(engine.snapshot({ ref: part }).outline).toContain('"Price 169"');
		const acted = await run(engine, [{ op: "click", ref: part }]);
		expect(acted.error?.message).toContain("browser_snapshot's ref");
	});

	test("a question splits the batch: the changes after Allow count from its first step", async () => {
		const document = page(
			`<form id="f"><input name="qty" aria-label="Quantity" value="1"><button>Place order</button></form><p id="done"></p>`,
		);
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			$(document, "#done").textContent = "Ordered";
		});
		const engine = new Engine(document, fast);
		const { outline: text } = engine.snapshot();
		const steps: Step[] = [
			{ op: "type", ref: refOf(text, "Quantity"), text: "2" },
			{ op: "click", ref: refOf(text, "Place order") },
		];
		const asked = await run(engine, steps);
		expect(asked.ask?.index).toBe(1);
		expect(asked.changes).toBeUndefined();
		const allowed = await run(engine, steps.slice(1), {
			allowed: { index: 0, token: asked.ask?.token ?? "" },
			changes: { batch: "b1", first: false },
		});
		expect(allowed.error).toBeUndefined();
		expect(allowed.changes?.split("\n")).toEqual([
			`~ textbox (label) "Quantity" [${refOf(text, "Quantity")}]: "2"`,
			"~ paragraph: Ordered",
		]);
	});

	test("a step that fails still says what the steps before it changed", async () => {
		const document = page(`<input aria-label="Name"><button>Save</button>`);
		const engine = new Engine(document, fast);
		const { outline: text } = engine.snapshot();
		const result = await run(engine, [
			{ op: "type", ref: refOf(text, "Name"), text: "Ada" },
			{ op: "click", ref: "e999" },
		]);
		expect(result.error?.index).toBe(1);
		expect(result.changes).toBe(
			`~ textbox (label) "Name" [${refOf(text, "Name")}]: "Ada"`,
		);
		expect(result.snapshot).toBeUndefined();
	});

	test("items without a name, told apart by what is in them: one removed or inserted at the top is one line, and a changed one says which", async () => {
		const items = (from: number, to: number) =>
			Array.from(
				{ length: to - from },
				(_, k) =>
					`<li id="i${from + k}"><input type="checkbox" aria-label="Done ${from + k}"> Task ${from + k} <button>Hide</button></li>`,
			).join("");
		const document = page(`<ul>${items(1, 9)}</ul><button id="go">Go</button>`);
		let action = () => {};
		$(document, "#go").addEventListener("click", () => action());
		const engine = new Engine(document, fast);
		const go = refOf(engine.snapshot().outline, "Go");
		action = () => $(document, "#i1").remove();
		const removed = await run(engine, [{ op: "click", ref: go }]);
		expect(removed.changes?.split("\n")).toEqual([
			"  list:",
			`-   listitem — checkbox (label) "Done 1" [e1]`,
		]);
		action = () => {
			$(document, "ul").insertAdjacentHTML("afterbegin", items(0, 1));
		};
		const inserted = await run(engine, [{ op: "click", ref: go }], {
			changes: { batch: "b2", first: true },
		});
		expect(inserted.changes?.split("\n")[1]).toBe("+   listitem:");
		expect(inserted.changes?.split("\n")).toHaveLength(5);
		action = () => {
			$(document, "#i4").childNodes[1]?.replaceWith(" Task 4, done ");
		};
		const changed = await run(engine, [{ op: "click", ref: go }], {
			changes: { batch: "b3", first: true },
		});
		const now = engine.snapshot().outline;
		const done4 = refOf(now, "Done 4");
		// The row's words changed, so its controls' refs are new (M8): the changes give them.
		const hide4 = /Task 4, done\n\s*- button "Hide" \[(e\d+)\]/.exec(now)?.[1];
		expect(changed.changes?.split("\n")).toEqual([
			"  list:",
			`    listitem — checkbox (label) "Done 4" [${done4}]:`,
			`~     checkbox (label) "Done 4" [${done4}]`,
			"~     text: Task 4, done",
			`~     button "Hide" [${hide4}]`,
		]);
	});

	test("a changed line whose lines below are the same ends without a colon", () => {
		const button = line('button "A" [e1]', { ref: "e1", role: "button" });
		expect(
			listed(
				[line('region "Cart (1)"', { role: "region" }, [button])],
				[line('region "Cart (2)"', { role: "region" }, [button])],
			),
		).toBe('~ region "Cart (2)"');
	});

	test("a very long list with one item moved: compared by its unique lines, two lines", () => {
		const list = (order: number[]) =>
			line(
				"list",
				{ role: "list" },
				order.map((k) =>
					line(`listitem: Item ${k}`, { role: "listitem", words: `Item ${k}` }),
				),
			);
		const order = Array.from({ length: 1_100 }, (_, k) => k);
		const moved = [...order.slice(1), 0];
		expect(listed([list(order)], [list(moved)])?.split("\n")).toEqual([
			"  list:",
			"-   listitem: Item 0",
			"+   listitem: Item 0",
		]);
	});

	test("hidden values stay hidden in the changes", async () => {
		const document = page(`
			<input type="password" aria-label="Password">
			<label>Card <input autocomplete="cc-number" id="cc"></label>
			<input autocomplete="one-time-code" aria-label="Code" id="otp">
			<button id="fill">Fill</button>`);
		$(document, "#fill").addEventListener("click", () => {
			($(document, "input[type=password]") as HTMLInputElement).value =
				"hunter2";
			($(document, "#cc") as HTMLInputElement).value = "4111111111111111";
			($(document, "#otp") as HTMLInputElement).value = "123456";
		});
		const engine = new Engine(document, fast);
		const ref = refOf(engine.snapshot().outline, "Fill");
		const result = await run(engine, [{ op: "click", ref }]);
		const said = JSON.stringify(result);
		expect(said).not.toContain("hunter2");
		expect(said).not.toContain("4111");
		expect(said).not.toContain("123456");
	});

	test("too different, or a walk out of time, or a later run whose batch is gone: the outline", async () => {
		const document = page(`<input aria-label="Name"><button>More</button>`);
		const engine = new Engine(document, fast);
		const shot = engine.snapshot();
		const slow = new Engine(document, { ...fast, budgetMs: -1 }, engine.refs);
		const result = await run(slow, [
			{ op: "type", ref: refOf(shot.outline, "Name"), text: "Ada" },
		]);
		expect(result.tooManyChanges).toBe(true);
		expect(result.snapshot?.stopped).toBe(true);
		const lost = await run(engine, [], {
			changes: { batch: "never-seen", first: false },
		});
		expect(lost.tooManyChanges).toBe(true);
		expect(lost.changes).toBeUndefined();
		expect(lost.snapshot?.outline).toContain('"Ada"');
	});

	test("a failed step with too many changes before it: the error and the first changes", async () => {
		const document = page(`<button id="more">More</button>`);
		$(document, "#more").addEventListener("click", () => {
			for (let k = 0; k < 300; k++) {
				const p = document.createElement("p");
				p.textContent = `Paragraph number ${k} of the long answer`;
				document.body.append(p);
			}
		});
		const engine = new Engine(document, fast);
		const ref = refOf(engine.snapshot().outline, "More");
		const result = await run(engine, [
			{ op: "click", ref },
			{ op: "click", ref: "e999" },
		]);
		expect(result.error?.index).toBe(1);
		expect(result.changesAs).toBe("cut");
		expect(result.changes).toContain("Paragraph number 0");
		expect(result.snapshot).toBeUndefined();
	});

	test("an address move within the batch: the next run, at the checked address, has the changes from the first step", async () => {
		const document = page(
			`<p id="t">Page 1</p><button id="next">Next</button>`,
		);
		$(document, "#next").addEventListener("click", () => {
			document.defaultView?.history.pushState({}, "", "/products/2");
			$(document, "#t").textContent = "Page 2";
		});
		const engine = new Engine(document, fast);
		const ref = refOf(engine.snapshot().outline, "Next");
		const first = await run(engine, [{ op: "click", ref }]);
		expect(first.moved).toBe("https://shop.example/products/2");
		expect(first.changes).toBeUndefined();
		const second = await run(engine, [], {
			href: "https://shop.example/products/2",
			changes: { batch: "b1", first: false },
		});
		expect(second.changes).toBe("~ paragraph: Page 2");
	});

	test("asking for changes does not change a step's error: a renamed button is a changed element, shown with its new reference", async () => {
		const renamed = () => {
			const document = page(`<button id="b">Save</button>`);
			const engine = new Engine(document, fast);
			const ref = refOf(engine.snapshot().outline, "Save");
			$(document, "#b").textContent = "Save draft";
			return { engine, ref };
		};
		const one = renamed();
		const plain = await one.engine.run({
			key: one.engine.key,
			origin: new URL(PAGE).origin,
			href: PAGE,
			ask: "risky",
			steps: [{ op: "click", ref: one.ref }],
		});
		const two = renamed();
		const withChanges = await run(two.engine, [{ op: "click", ref: two.ref }]);
		expect(plain.error?.message).toBe(staleElement(one.ref));
		expect(withChanges.error?.message).toBe(plain.error?.message as string);
		expect(withChanges.changes).toBe("Nothing changed.");
		expect(withChanges.snapshot?.outline).toBe(
			plain.snapshot?.outline as string,
		);
		expect(plain.snapshot?.outline).toMatch(/^- button "Save draft" \[e\d+\]$/);
		// The new reference works.
		const now = refOf(plain.snapshot?.outline as string, "Save draft");
		const again = await run(one.engine, [{ op: "click", ref: now }]);
		expect(again.error).toBeUndefined();
	});

	test("a click whose handler changes the page at once is no click without a reaction", async () => {
		const document = page(`<button id="b">Count</button><span id="n">0</span>`);
		$(document, "#b").addEventListener("click", () => {
			$(document, "#n").textContent = "1";
		});
		const engine = new Engine(document, fast);
		const ref = refOf(engine.snapshot().outline, "Count");
		const result = await run(engine, [{ op: "click", ref }]);
		expect(result.steps[0]?.notes).toEqual([]);
		expect(result.changes).toBe("~ text: 1");
	});
});
