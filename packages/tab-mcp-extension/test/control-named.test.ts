/**
 * Targets by role and name (iteration 59, finding 1) on happy-dom: one
 * match, none, several, the question on the element found.
 */

import { describe, expect, test } from "bun:test";
import { Engine } from "../src/control/engine.ts";
import { sameName } from "../src/control/outline.ts";
import type { RunRequest, Step } from "../src/control/protocol.ts";
import { $, PAGE, testPages } from "./control-dom.ts";

const { page } = testPages();

describe("targets by role and name (iteration 59, finding 1)", () => {
	const fast = {
		layout: false,
		waits: {
			reaction: 5,
			late: 20,
			quiet: 5,
			cap: 100,
			scroll: 1,
			ready: 200,
			poll: 2,
			waitFor: 150,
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
		const found = text.split("\n").find((l) => l.includes(`"${name}"`));
		const ref = /\[(e\d+)\]/.exec(found ?? "")?.[1];
		if (!ref) throw new Error(`no ref for ${name} in\n${text}`);
		return ref;
	};
	/** A list whose rows open a menu: what a click brings up has no reference yet. */
	const menuPage = () => {
		const document = page(`
			<ul>
				<li>Alpha <button id="more-a">More</button></li>
				<li>Beta <button id="more-b">Options</button></li>
			</ul>
			<div role="menu" id="menu" hidden>
				<div role="menuitem" tabindex="0" id="rename">Rename</div>
				<div role="menuitem" tabindex="0" id="archive">Move to  archive</div>
			</div>`);
		const clicked: string[] = [];
		for (const id of ["more-a", "more-b"])
			$(document, `#${id}`).addEventListener("click", () =>
				$(document, "#menu").removeAttribute("hidden"),
			);
		for (const id of ["rename", "archive"])
			$(document, `#${id}`).addEventListener("click", () => {
				clicked.push(id);
				$(document, "#menu").setAttribute("hidden", "");
			});
		return { document, clicked };
	};

	test("one match: a menu item an earlier step of the batch brought up, in one call; its case and spacing aside", async () => {
		const { document, clicked } = menuPage();
		const engine = new Engine(document, fast);
		const more = refOf(engine.snapshot().outline, "More");
		const result = await run(
			engine,
			[
				{ op: "click", ref: more },
				// Lower case and other spaces than the page's "Move to  archive".
				{ op: "click", ref: { role: "menuitem", name: "move to archive" } },
			],
			{ changes: { batch: crypto.randomUUID(), first: true } },
		);
		expect(result.error).toBeUndefined();
		expect(result.ended).toBeUndefined();
		expect(result.steps).toHaveLength(2);
		expect(clicked).toEqual(["archive"]);
		// And the words without spaces, as a name joins inline text.
		$(document, "#menu").removeAttribute("hidden");
		const joined = await run(engine, [
			{ op: "click", ref: { role: "menuitem", name: "MOVETOARCHIVE" } },
		]);
		expect(joined.error).toBeUndefined();
		expect(clicked).toEqual(["archive", "archive"]);
	});

	test("none: the step fails and lists what shows of the role and with the name, with references; a hidden one does not count", async () => {
		const { document, clicked } = menuPage();
		const engine = new Engine(document, fast);
		// The menu is hidden: its items do not show, so none matches.
		const hidden = await run(engine, [
			{ op: "click", ref: { role: "menuitem", name: "Rename" } },
		]);
		expect(hidden.error?.index).toBe(0);
		expect(hidden.error?.message).toMatch(
			/^No menuitem "Rename" shows in the page now\. No menuitem element shows\.$/,
		);
		$(document, "#menu").removeAttribute("hidden");
		const outline = engine.snapshot().outline;
		const rename = refOf(outline, "Rename");
		const archive = refOf(outline, "Move to archive");
		const more = refOf(outline, "More");
		const typo = await run(engine, [
			{ op: "click", ref: { role: "menuitem", name: "Delete" } },
		]);
		expect(typo.error?.message).toBe(
			`No menuitem "Delete" shows in the page now. The menuitem elements that show: menuitem "Rename" [${rename}], menuitem "Move to archive" [${archive}].`,
		);
		const otherRole = await run(engine, [
			{ op: "click", ref: { role: "link", name: "More" } },
		]);
		expect(otherRole.error?.message).toBe(
			`No link "More" shows in the page now. With that name: button "More" [${more}] in "Alpha". No link element shows.`,
		);
		expect(clicked).toEqual([]);
		// The retry with a listed reference is one call.
		const retry = await run(engine, [{ op: "click", ref: rename }]);
		expect(retry.error).toBeUndefined();
		expect(clicked).toEqual(["rename"]);
	});

	test("several: the step fails, lists each with its reference and row, and none is clicked", async () => {
		const document = page(`
			<ul>
				<li>Alpha <button id="a">Edit</button></li>
				<li>Beta <button id="b">edit</button></li>
			</ul>
			<button id="c">Next</button>`);
		const clicked: string[] = [];
		for (const id of ["a", "b", "c"])
			$(document, `#${id}`).addEventListener("click", () => {
				clicked.push(id);
				$(document, `#${id}`).setAttribute("data-clicked", "");
			});
		const engine = new Engine(document, fast);
		const outline = engine.snapshot().outline;
		const [a, b] = [...outline.matchAll(/button "[Ee]dit" \[(e\d+)\]/g)].map(
			(m) => m[1],
		);
		const result = await run(engine, [
			{ op: "click", ref: refOf(outline, "Next") },
			{ op: "click", ref: { role: "button", name: "Edit" } },
		]);
		expect(result.error).toEqual({
			index: 1,
			message: `2 elements show as button "Edit", so none was chosen: button "Edit" [${a}] in "Alpha", button "edit" [${b}] in "Beta". Give the reference of the one you mean.`,
		});
		// The step before it ran; the ambiguous one did not.
		expect(clicked).toEqual(["c"]);
	});

	test("the ready wait: a next step's element by role and name is waited for until it shows", async () => {
		const document = page(
			`<button id="open">Open</button><div id="slot"></div>`,
		);
		let saved = 0;
		$(document, "#open").addEventListener("click", () => {
			$(document, "#slot").setAttribute("aria-busy", "true");
			setTimeout(() => {
				const dialog = document.createElement("div");
				dialog.setAttribute("role", "dialog");
				dialog.setAttribute("aria-label", "Settings");
				const save = document.createElement("button");
				save.textContent = "Save";
				save.addEventListener("click", () => saved++);
				dialog.append(save);
				$(document, "#slot").append(dialog);
			}, 40);
		});
		const engine = new Engine(document, fast);
		const result = await run(engine, [
			{ op: "click", ref: refOf(engine.snapshot().outline, "Open") },
			{ op: "click", ref: { role: "button", name: "Save" } },
		]);
		expect(result.error).toBeUndefined();
		expect(saved).toBe(1);
	});

	test("the risk check and the question are on the resolved element; an Allow is for that element only", async () => {
		const document = page(`
			<ul>
				<li id="alpha">Alpha <button id="del-a">Delete</button></li>
			</ul>`);
		const deleted: string[] = [];
		$(document, "#del-a").addEventListener("click", () => {
			deleted.push("alpha");
			$(document, "#alpha").remove();
		});
		const engine = new Engine(document, fast);
		engine.snapshot();
		const step: Step = { op: "click", ref: { role: "button", name: "delete" } };
		const asked = await run(engine, [step]);
		expect(asked.ask).toMatchObject({
			index: 0,
			verb: "click",
			target: "button “Delete” in “Alpha”",
			reasons: ["its words say “delete”"],
		});
		expect(deleted).toEqual([]);
		// The row drawn again with another element of that name: not the one allowed.
		const li = $(document, "#alpha");
		li.innerHTML = `Gamma <button id="del-g">Delete</button>`;
		$(document, "#del-g").addEventListener("click", () =>
			deleted.push("gamma"),
		);
		const other = await run(engine, [step], {
			allowed: { index: 0, token: asked.ask?.token ?? "" },
		});
		expect(other.error?.message).toBe(
			"The page changed while the user was asked; nothing was done.",
		);
		expect(deleted).toEqual([]);
		// Asked again, allowed: it runs, on the element the question named.
		const again = await run(engine, [step]);
		expect(again.ask?.target).toBe("button “Delete” in “Gamma”");
		const allowed = await run(engine, [step], {
			allowed: { index: 0, token: again.ask?.token ?? "" },
		});
		expect(allowed.error).toBeUndefined();
		expect(deleted).toEqual(["gamma"]);
	});

	test("Ask before every action: one not shown yet is listed by its role and name; it runs if it weighs nothing, and asks again if it does", async () => {
		const { document, clicked } = menuPage();
		const engine = new Engine(document, fast);
		const more = refOf(engine.snapshot().outline, "More");
		const steps: Step[] = [
			{ op: "click", ref: more },
			{ op: "click", ref: { role: "menuitem", name: "Rename" } },
		];
		const asked = await run(engine, steps, { ask: "every" });
		expect(asked.ask).toMatchObject({
			verb: "do",
			target: "2 steps",
			steps: [
				{ verb: "click", target: "button “More” in “Alpha”", reasons: [] },
				{ verb: "click", target: "menuitem “Rename”", reasons: [] },
			],
		});
		const allowed = await run(engine, steps, {
			ask: "every",
			allowed: { index: 0, token: asked.ask?.token ?? "", offset: 0 },
		});
		expect(allowed.error).toBeUndefined();
		expect(allowed.ask).toBeUndefined();
		expect(clicked).toEqual(["rename"]);
		// A menu item that weighs something once it shows: asked about again, on itself.
		$(document, "#rename").textContent = "Delete";
		const risky: Step[] = [
			{ op: "click", ref: more },
			{ op: "click", ref: { role: "menuitem", name: "Delete" } },
		];
		const first = await run(engine, risky, { ask: "every" });
		const ran = await run(engine, risky, {
			ask: "every",
			allowed: { index: 0, token: first.ask?.token ?? "", offset: 0 },
		});
		expect(ran.steps).toHaveLength(1);
		expect(ran.ask).toMatchObject({
			index: 1,
			verb: "click",
			target: "menuitem “Delete”",
			reasons: ["its words say “delete”"],
		});
		expect(clicked).toEqual(["rename"]);
	});

	test("Ask before every action: several that show so fail the question at once", async () => {
		const document = page(
			`<button>Edit</button><button>Edit</button><button id="x">X</button>`,
		);
		const engine = new Engine(document, fast);
		const result = await run(
			engine,
			[{ op: "click", ref: { role: "button", name: "Edit" } }],
			{ ask: "every" },
		);
		expect(result.ask).toBeUndefined();
		expect(result.error?.message).toMatch(
			/^2 elements show as button "Edit", so none was chosen: /,
		);
	});

	test("wait_for by role and name: until one shows, or none does; not in time, the step fails naming it", async () => {
		const document = page(`<button id="b">Go</button><div id="slot"></div>`);
		// The page answers the click at once and shows the dialog later: with
		// nothing at once, the timer would race the end of the click's wait
		// for a reaction (25 ms here), and a slow machine ends the batch there.
		$(document, "#b").addEventListener("click", () => {
			$(document, "#slot").innerHTML =
				`<div role="status" aria-label="Sending">…</div>`;
			setTimeout(() => {
				$(document, "#slot").innerHTML =
					`<div role="dialog" aria-label="Order  received"><button>OK</button></div>`;
			}, 20);
		});
		const engine = new Engine(document, fast);
		const shown = await run(engine, [
			{ op: "click", ref: refOf(engine.snapshot().outline, "Go") },
			{
				op: "wait_for",
				named: { role: "dialog", name: "order received" },
				timeout: 5000,
			},
			{
				op: "wait_for",
				named: { role: "status", name: "Sending" },
				gone: true,
			},
			{ op: "click", ref: { role: "button", name: "OK" } },
		]);
		expect(shown.error).toBeUndefined();
		expect(shown.ended).toBeUndefined();
		expect(shown.steps).toHaveLength(4);
		const late = await run(engine, [
			{ op: "wait_for", named: { role: "alert", name: "Shipped" } },
		]);
		expect(late.error).toEqual({
			index: 0,
			message: 'alert "Shipped" did not show within 0.2 s.',
		});
		const stays = await run(engine, [
			{
				op: "wait_for",
				named: { role: "dialog", name: "Order received" },
				gone: true,
			},
		]);
		expect(stays.error?.message).toBe(
			'dialog "Order received" still showed after 0.2 s.',
		);
	});

	test("a role and name needs the page key, as a reference does; a name of signs only is not every unnamed one", async () => {
		const document = page(
			`<button aria-label="">x</button><button id="close">×</button><button></button>`,
		);
		let closed = 0;
		$(document, "#close").addEventListener("click", () => closed++);
		const engine = new Engine(document, fast);
		const { key: _, ...noKey } = {
			key: engine.key,
			origin: new URL(PAGE).origin,
			href: PAGE,
			ask: "risky" as const,
		};
		const without = await engine.run({
			...noKey,
			steps: [{ op: "click", ref: { role: "button", name: "×" } }],
		});
		expect(without.error?.message).toBe(
			"A ref needs its page key: give page from the snapshot's first line.",
		);
		const signs = await run(engine, [
			{ op: "click", ref: { role: "button", name: "×" } },
		]);
		expect(signs.error).toBeUndefined();
		expect(closed).toBe(1);
		expect(sameName("", "×")).toBe(false);
		expect(sameName("Close", "Clone")).toBe(false);
		expect(sameName("Hacker Newsnew", "hacker news new")).toBe(true);
		// Numbers as written: the spaces and signs between digits count (review of PR 345).
		expect(sameName("Pay $100", "Pay $1.00")).toBe(false);
		expect(sameName("Transfer 1,000", "Transfer 10.00")).toBe(false);
		expect(sameName("Pay $1.00", "pay 1.00")).toBe(true);
	});

	test("a role and name that shows on no control (a dialog): said so, with the controls in it", async () => {
		const document = page(
			`<div role="dialog" aria-label="Settings"><button>Save</button><button>Close</button></div>`,
		);
		const engine = new Engine(document, fast);
		const outline = engine.snapshot().outline;
		const result = await run(engine, [
			{ op: "click", ref: { role: "dialog", name: "Settings" } },
		]);
		expect(result.error?.message).toBe(
			`dialog "Settings" shows, but a step does not act on a dialog: act on a control in it: button "Save" [${refOf(outline, "Save")}], button "Close" [${refOf(outline, "Close")}].`,
		);
	});

	test("a calendar's cell that shows no sign of taking clicks: a click, a hover by its name; its Allow is for it", async () => {
		const document = page(`
			<table role="grid" id="days"><tr role="row">
				<td role="gridcell" id="nine">9 Nov</td>
				<td role="gridcell" id="ten">10 Nov</td>
				<td role="gridcell">11 Nov <button>Add</button></td>
				<td role="gridcell">12 Nov</td><td role="gridcell" id="twelve">12 Nov</td>
			</tr></table>`);
		const clicked: string[] = [];
		$(document, "#days").addEventListener("click", (event) =>
			clicked.push((event.target as Element).id),
		);
		const engine = new Engine(document, fast);
		expect(engine.snapshot().outline).not.toMatch(/"10 Nov" \[/);
		const cell = (name: string): Step => ({
			op: "click",
			ref: { role: "gridcell", name },
		});
		const ran = await run(engine, [cell("10 Nov")]);
		expect(ran.error).toBeUndefined();
		expect(clicked).toEqual(["ten"]);
		// With a question for every step: named as the cell, bound to it.
		const asked = await run(engine, [cell("9 Nov")], { ask: "every" });
		expect(asked.ask?.steps).toEqual([
			{ verb: "click", target: "gridcell “9 Nov” in “10 Nov”", reasons: [] },
		]);
		const allowed = { index: 0, token: asked.ask?.token ?? "", offset: 0 };
		await run(engine, [cell("9 Nov")], { ask: "every", allowed });
		expect(clicked).toEqual(["ten", "nine"]);
		// Several: none is taken.
		const two = await run(engine, [cell("12 Nov")]);
		expect(two.error?.message).toStartWith(
			'2 elements show as gridcell "12 Nov", so none was chosen',
		);
		const [, second] = two.error?.message.match(/\[(e\d+)\]/g) ?? [];
		const chosen = await run(engine, [
			{ op: "click", ref: second?.slice(1, -1) ?? "" },
		]);
		expect(chosen.error).toBeUndefined();
		expect(clicked.pop()).toBe("twelve");
		// After another step too it is there at once, not after the longest wait.
		const began = Date.now();
		const slow = new Engine(document, {
			...fast,
			waits: { ...fast.waits, ready: 5_000 },
		});
		await run(slow, [
			{ op: "wait_for", text: "12 Nov" },
			{ op: "hover", ref: { role: "gridcell", name: "10 Nov" } },
		]);
		expect(Date.now() - began).toBeLessThan(3_000);
		// A control in it: that one is meant, or not; a text or a key has no use for a cell.
		const holds = await run(engine, [cell("11 Nov Add")]);
		expect(holds.error?.message).toContain(
			'act on a control in it: button "Add"',
		);
		for (const step of [
			{ op: "type", ref: { role: "gridcell", name: "9 Nov" }, text: "8" },
			{ op: "key", ref: { role: "gridcell", name: "10 Nov" }, key: "8" },
		] as Step[])
			expect((await run(engine, [step])).error).toBeDefined();
		expect(clicked).toEqual(["ten", "nine"]);
	});

	test("Ask before every action: after a step whose element does not show yet, a key without in is not judged where the focus was (review of PR 345)", async () => {
		const document = page(`
			<textarea aria-label="Notes"></textarea>
			<div role="button" tabindex="-1" id="reply">Reply</div>
			<div id="slot"></div>`);
		const keys: string[] = [];
		$(document, "#reply").addEventListener("click", () => {
			const field = document.createElement("input");
			field.setAttribute("aria-label", "Reply");
			field.addEventListener("keydown", (e) =>
				keys.push(`reply:${(e as KeyboardEvent).key}`),
			);
			$(document, "#slot").append(field);
		});
		$(document, "textarea").addEventListener("keydown", (e) =>
			keys.push(`notes:${(e as KeyboardEvent).key}`),
		);
		const engine = new Engine(document, fast);
		const outline = engine.snapshot().outline;
		($(document, "textarea") as HTMLTextAreaElement).focus();
		const steps: Step[] = [
			{ op: "click", ref: refOf(outline, "Reply") },
			{ op: "type", ref: { role: "textbox", name: "Reply" }, text: "Hi" },
			{ op: "key", key: "Enter" },
		];
		const asked = await run(engine, steps, { ask: "every" });
		expect(asked.ask?.steps).toEqual([
			{ verb: "click", target: "button “Reply”", reasons: [] },
			{ verb: "type into", target: "textbox “Reply”", reasons: [], text: "Hi" },
			{
				verb: "press Enter in",
				target: "the element the focus is in by then",
				reasons: [],
			},
		]);
		const ran = await run(engine, steps, {
			ask: "every",
			allowed: { index: 0, token: asked.ask?.token ?? "", offset: 0 },
		});
		// Enter in the new field weighs something: asked again, on that field.
		expect(ran.steps).toHaveLength(2);
		expect(ran.ask).toMatchObject({ index: 2, target: "textbox “Reply”" });
		expect(keys).toEqual([]);
	});
});
