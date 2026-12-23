/**
 * Engine cases on pages/editor.html, in both browsers (engine-cases.ts):
 * typing into an editor that keeps its own selection, and references for
 * what a page makes a control of without a control's role.
 */

import { expect, test } from "bun:test";
import { type EnginePage, refOf } from "./engine-page.ts";

const textIn = (p: EnginePage, id: string) =>
	p.page<string>(`document.getElementById("${id}").innerText`);

export function editors(h: () => EnginePage): void {
	test("an editor that puts its own selection back: its text is replaced, or added to at its end, all the same", async () => {
		const p = await h().open("editor.html");
		const text = (await p.snapshot()).outline;
		// The lines of an editor apart, not "first linesecond line".
		expect(text).toMatch(
			/textbox \(label\) "Code" \[e\d+\]: "first line second line"/,
		);
		const code = refOf(text, "Code");
		const replaced = await p.act([{ op: "type", ref: code, text: "new" }]);
		expect(replaced.error).toBeUndefined();
		expect((await textIn(p, "editor")).trim()).toBe("new");

		const again = await h().open("editor.html");
		const added = await again.act([
			{
				op: "type",
				ref: refOf((await again.snapshot()).outline, "Code"),
				text: " and more",
				clear: false,
			},
		]);
		expect(added.error).toBeUndefined();
		expect((await textIn(again, "editor")).trim()).toMatch(
			/^first line\n+second line\s+and more$/,
		);
	});

	test("an editor that lets nothing move its selection: nothing is typed, and the step says so", async () => {
		const p = await h().open("editor.html?deaf");
		const result = await p.act([
			{
				op: "type",
				ref: refOf((await p.snapshot()).outline, "Code"),
				text: "new",
			},
		]);
		expect(JSON.stringify(result)).toContain(
			"The editor keeps its own selection",
		);
		expect(await textIn(p, "editor")).not.toContain("new");
	});

	test("an editor that takes the text and keeps its own: the step says so", async () => {
		const p = await h().open("editor.html?readonly");
		const { outline } = await p.snapshot();
		const result = await p.act([
			{ op: "type", ref: refOf(outline, "Code"), text: "new" },
		]);
		expect(result.steps[0]?.notes).toContain(
			"The editor did not take the text.",
		);
	});

	test("an editor without a selection of its own hears no key", async () => {
		const p = await h().open("editor.html");
		const text = (await p.snapshot()).outline;
		await p.page(
			`(window.keys = [], document.getElementById("plain").addEventListener("keydown", (e) => window.keys.push(e.key)), true)`,
		);
		const note = refOf(text, "Note");
		await p.act([{ op: "type", ref: note, text: "three", clear: false }]);
		expect(await textIn(p, "plain")).toMatch(/^one\n+twothree$/);
		await p.act([{ op: "type", ref: note, text: "four" }]);
		expect((await textIn(p, "plain")).trim()).toBe("four");
		expect(await p.page<string[]>("window.keys")).toEqual([]);
	});

	test("a calendar's day, a grid's cell, a list entry and a row that open on a click have references", async () => {
		const p = await h().open("editor.html");
		const text = (await p.snapshot()).outline;
		expect(text).toMatch(/gridcell "5" \[e\d+\]/);
		expect(text).toMatch(/gridcell "6" \[disabled\] \[e\d+\]/);
		// The entry is only its link's box: the link has the reference.
		expect(text).toMatch(/listitem:\n\s+- link "News" \[e\d+\]/);
		expect(text).toContain("listitem: Only text");
		expect(text).toMatch(/button \(unnamed: trash-can, row-delete\) \[e\d+\]/);
		const row = /row "Alpha" \[(e\d+)\]/.exec(text)?.[1] ?? "";
		const result = await p.act([
			{ op: "click", ref: { role: "gridcell", name: "5" } },
			{ op: "click", ref: refOf(text, "Room 7") },
			{ op: "click", ref: refOf(text, "Mail from Ada") },
			{ op: "click", ref: row },
		]);
		expect(result.error).toBeUndefined();
		const clicked = await p.page<string[]>("window.clicked");
		expect(clicked.slice(0, 3)).toEqual(["5", "Room 7", "mail"]);
		expect(clicked).toHaveLength(4);
	});
}
