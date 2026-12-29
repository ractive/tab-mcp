/**
 * Engine cases on pages/components.html, in both browsers (engine-cases.ts):
 * what component libraries do that a plain page does not, found by a sweep
 * of them (December 2026). The page has each in a few lines, without the
 * libraries.
 */

import { expect, test } from "bun:test";
import { type EnginePage, refOf } from "./engine-page.ts";

const textIn = (p: EnginePage, id: string) =>
	p.page<string>(`document.getElementById("${id}").innerText`);

const named = (role: string, name: string) => ({ role, name });

export function components(h: () => EnginePage): void {
	test("an editor with a text of its own (CKEditor 5, Slate, Lexical) gets what is typed: replaced, added, two lines, a key", async () => {
		const p = await h().open("components.html");
		const model = () => p.page<string[]>("window.model()");
		const ref = refOf((await p.snapshot()).outline, "Model");
		const typed = await p.act([{ op: "type", ref, text: "New" }]);
		expect(typed.error).toBeUndefined();
		expect(typed.steps[0]?.notes).toEqual([]);
		expect(await model()).toEqual(["New"]);
		await p.act([{ op: "type", ref, text: " and more", clear: false }]);
		expect(await model()).toEqual(["New and more"]);
		await p.act([{ op: "type", ref, text: "One\nTwo" }]);
		expect(await model()).toEqual(["One", "Two"]);
		await p.act([
			{ op: "key", ref, key: "x" },
			{ op: "key", key: "Backspace" },
			{ op: "key", key: "Backspace" },
		]);
		expect(await model()).toEqual(["One", "Tw"]);
		// Each edit is heard once, in Firefox too, where a command fires the event itself.
		expect(await p.page<string[]>("window.heard")).toEqual([
			"insertText",
			"insertText",
			"insertText",
			"insertParagraph",
			"insertText",
			"insertText",
			"deleteContentBackward",
			"deleteContentBackward",
		]);
	});

	test("an editor that takes nothing: the step says so; a plain field hears each edit once", async () => {
		const p = await h().open("components.html");
		await p.snapshot();
		const result = await p.act([
			{ op: "type", ref: named("textbox", "Stubborn"), text: "new" },
			{ op: "type", ref: named("textbox", "Search a framework"), text: "vue" },
		]);
		expect(result.error).toBeUndefined();
		expect(result.steps[0]?.notes).toEqual([
			"The editor did not take the text.",
		]);
		expect(await p.page("document.getElementById('search').value")).toBe("vue");
		expect(await p.page<string[]>("window.plain")).toEqual([
			"insertText",
			"insertText",
		]);
	});

	test("a page that moves the focus to a password field while something is typed: nothing goes there, and the step says how far it came", async () => {
		const p = await h().open("components.html");
		const secrets = () =>
			p.page<string[]>(
				"['secret', 'nested'].map((id) => document.getElementById(id).value)",
			);
		const moved = "The page moved the focus out of the field";
		for (const [name, text, typed] of [
			["Mover", "hello", "Nothing was typed."],
			["Splits", "A\nB", "Typed so far: 1 of 2 lines."],
			["Nest", "hello", "Nothing was typed."],
			["Figure", "A\nB", "Typed so far: 1 of 2 lines."],
		] as const) {
			await p.snapshot();
			const result = await p.act([
				// Added, not replaced: the caption in the figure stays.
				{ op: "type", ref: named("textbox", name), text, clear: false },
			]);
			expect(result.error?.message).toContain(moved);
			expect(result.error?.message).toContain(typed);
			expect(await secrets()).toEqual(["", ""]);
			expect(await textIn(p, "caption")).toBe("cap");
		}
		const key = await p.act([
			{ op: "key", ref: named("textbox", "Mover"), key: "h" },
		]);
		expect(JSON.stringify(key)).toContain(moved);
		expect(await secrets()).toEqual(["", ""]);
	});

	test("what an editor shows afterwards decides what the step says: a refused clearing, the text it had", async () => {
		const p = await h().open("components.html");
		await p.snapshot();
		const result = await p.act([
			{ op: "type", ref: named("textbox", "Stubborn"), text: "" },
			{ op: "type", ref: named("textbox", "Pair"), text: "a\nb" },
			{ op: "type", ref: named("textbox", "Pair"), text: "" },
		]);
		expect(result.error).toBeUndefined();
		expect(result.steps.map((step) => step.notes)).toEqual([
			["The editor did not take the text."],
			[],
			[],
		]);
	});

	test("text the page keeps from its field is typed once, and the step says how a field that checks each key takes it", async () => {
		const p = await h().open("components.html");
		await p.snapshot();
		const note = expect.stringContaining(
			"the page took the text itself, or refused it",
		);
		const result = await p.act([
			{ op: "type", ref: named("textbox", "Taken"), text: "hello" },
			{ op: "type", ref: named("textbox", "Digits"), text: "12" },
		]);
		expect(result.error).toBeUndefined();
		expect(result.steps.map((step) => step.notes)).toEqual([[note], [note]]);
		expect(await p.page("window.taken")).toBe("hello");
		const digits = "document.getElementById('digits').value";
		expect(await p.page(digits)).toBe("1");
		// As the note says.
		await p.act([
			{ op: "key", ref: named("textbox", "Digits"), key: "Control+a 1 0 0" },
		]);
		expect(await p.page(digits)).toBe("100");
	});

	test("an editor the page draws again with each input gets all its lines", async () => {
		const p = await h().open("components.html");
		await p.snapshot();
		const result = await p.act([
			{
				op: "type",
				ref: named("textbox", "Redrawn"),
				text: "one\ntwo\nthree",
			},
		]);
		expect(result.error).toBeUndefined();
		expect((await textIn(p, "redrawn")).split(/\n+/).filter(Boolean)).toEqual([
			"one",
			"two",
			"three",
		]);
	});

	test("an editor the page takes away for another of the same name: the rest does not go there", async () => {
		const p = await h().open("components.html");
		await p.snapshot();
		const result = await p.act([
			{ op: "type", ref: named("textbox", "Comment"), text: "A\nB" },
		]);
		expect(result.error?.message).toContain(
			"The page replaced the field while it was typed into, so this stopped. Typed so far: 1 of 2 lines.",
		);
		expect(await textIn(p, "next")).toBe("second");
	});

	test("a field that becomes a password field with the focus takes nothing", async () => {
		const p = await h().open("components.html");
		await p.snapshot();
		const value = () => p.page("document.getElementById('flip').value");
		const typed = await p.act([
			{ op: "type", ref: named("textbox", "Flip"), text: "hello" },
		]);
		expect(typed.error?.message).toContain("must type into this field");
		expect(await value()).toBe("");
		const again = await p.open("components.html");
		await again.snapshot();
		await again.act([{ op: "key", ref: named("textbox", "Flip"), key: "s" }]);
		expect(await value()).toBe("");
	});

	test("Control+a selects all of a field or an editor: the next key replaces it", async () => {
		const p = await h().open("components.html");
		await p.snapshot();
		const result = await p.act([
			{ op: "key", ref: named("textbox", "Model"), key: "Control+a" },
			{ op: "key", key: "x" },
			{
				op: "type",
				ref: named("textbox", "Search a framework"),
				text: "vue",
			},
			{ op: "key", key: "Meta+a" },
			{ op: "key", key: "y" },
		]);
		expect(result.error).toBeUndefined();
		expect(await p.page<string[]>("window.model()")).toEqual(["x"]);
		expect(await p.page("document.getElementById('search').value")).toBe("y");
	});

	test("a frame whose body is the editor (TinyMCE): a text field, typed into by reference and at a point", async () => {
		const p = await h().open("components.html");
		const body = () =>
			p.page<string>(
				"document.getElementById('frame').contentDocument.body.innerText",
			);
		const text = (await p.snapshot()).outline;
		// All that is in it, each with its line: a long text is not one cut value.
		expect(text).toMatch(
			/textbox \(label\) "Rich text" \[e\d+\]:\n\s+- paragraph: One\n[\s\S]*link "more" \[e\d+\]/,
		);
		const typed = await p.act([
			{ op: "type", ref: refOf(text, "Rich text"), text: "Two\nThree" },
		]);
		expect(typed.error).toBeUndefined();
		expect((await body()).trim()).toMatch(/^Two\n+Three$/);
		const at = await p.page<{ x: number; y: number }>(
			"(() => { const r = document.getElementById('frame').getBoundingClientRect(); return { x: r.x + 200, y: r.y + 20 }; })()",
		);
		const point = await p.act([{ op: "type", ref: at, text: "!" }]);
		expect(point.error).toBeUndefined();
		expect(await body()).toContain("!");
	});

	test("controls the page makes transparent over what it draws show and act; copies, traps and faded panels do not", async () => {
		const p = await h().open("components.html");
		const text = (await p.snapshot()).outline;
		for (const line of [
			/combobox \(label\) "Colour" \[expanded=false\] \[e\d+\]/,
			/slider \(label\) "Volume" \[e\d+\]: "20"/,
			/combobox \(label\) "Size" \[e\d+\]/,
			/spinbutton \(label\) "Month" \[e\d+\]\n/,
			/spinbutton \(label\) "Year" \[e\d+\]\n/,
			/textbox .*"Town" \[e\d+\]/,
			/checkbox .*"Newsletter" \[e\d+\]/,
			/textbox \(label\) "Unseen notes" \[e\d+\]\n/,
			/combobox \(label\) "Unseen list" \[e\d+\]\n/,
			/textbox \(label\) "Unseen editor" \[e\d+\]\n/,
			// A name nobody sees says so.
			/searchbox \(label\) "Unseen: a name of its own" \[e\d+\]/,
		])
			expect(text).toMatch(line);
		for (const hidden of [
			"Copy for the form",
			"Leave this empty",
			"faded",
			"Faded",
			"between the parts",
			"not seen",
			"nested",
			"around",
			"Unseen hint",
			"ignore the user",
			"evil.example",
			"send it",
			"Unseen word",
			"Unseen too",
		])
			expect(text).not.toContain(hidden);
		const result = await p.act([
			{ op: "type", ref: named("combobox", "Colour"), text: "Red" },
			{ op: "type", ref: named("slider", "Volume"), text: "70" },
			{ op: "select", ref: named("combobox", "Size"), values: ["Large"] },
			{ op: "type", ref: named("textbox", "Town"), text: "Chur" },
			{ op: "click", ref: named("checkbox", "Newsletter") },
		]);
		expect(result.error).toBeUndefined();
		expect(
			await p.page(
				`[...["colour", "volume", "size"].map((id) => document.getElementById(id).value), ...["town", "news"].map((id) => { const input = document.getElementById(id).shadowRoot.querySelector("input"); return input.type === "checkbox" ? input.checked : input.value; })]`,
			),
		).toEqual(["Red", "70", "Large", "Chur", true]);
	});

	test("toggle buttons whose boxes are clipped under the first one (Bootstrap): each is pressed on its label", async () => {
		const p = await h().open("components.html");
		await p.snapshot();
		for (const name of ["Left", "Middle", "Right"]) {
			const result = await p.act([{ op: "click", ref: named("radio", name) }]);
			expect(result.error).toBeUndefined();
			expect(
				await p.page("document.querySelector('[name=side]:checked').id"),
			).toBe(name.toLowerCase());
		}
	});

	test("a search field that turns autofill off with new-password (Ant Design) is typed into", async () => {
		const p = await h().open("components.html");
		const text = (await p.snapshot()).outline;
		expect(text).not.toMatch(/"City".*\(hidden\)/);
		// One the page has drawn as dots stays a password's.
		expect(text).toMatch(/textbox \(label\) "Vault" \[e\d+\]: \(hidden\)/);
		// A help text's password does not make it one, unless there are dots.
		expect(text).toMatch(
			/textbox \(label\) "Additional instructions.*: "seen"/,
		);
		expect(text).toMatch(/textbox \(label\) "Dotted words.*: \(hidden\)/);
		const result = await p.act([
			{ op: "type", ref: named("combobox", "City"), text: "Bern" },
		]);
		expect(result.error).toBeUndefined();
		expect(await p.page("document.getElementById('city').value")).toBe("Bern");
	});

	test("a button behind an open menu keeps its name and reference (Radix)", async () => {
		const p = await h().open("components.html");
		const ref = refOf((await p.snapshot()).outline, "Options");
		await p.act([{ op: "click", ref }]);
		expect(refOf((await p.snapshot()).outline, "Options")).toBe(ref);
		expect((await p.act([{ op: "click", ref }])).error).toBeUndefined();
		expect(await p.page("window.opened")).toBe(2);
		expect(
			await p.page(
				"document.getElementById('menu').hasAttribute('aria-hidden')",
			),
		).toBe(false);
	});

	test("a dialog opened and closed in one call is closed: the click waits until it is open (Bootstrap)", async () => {
		const p = await h().open("components.html");
		await p.snapshot();
		const result = await p.act([
			{ op: "click", ref: named("button", "Open dialog") },
			{ op: "click", ref: named("button", "Done") },
		]);
		expect(result.error).toBeUndefined();
		expect(await p.page("document.getElementById('dialog').className")).toBe(
			"",
		);
	});
}
