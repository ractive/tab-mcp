/**
 * Engine cases on pages/components.html, in both browsers (engine-cases.ts):
 * what component libraries do that a plain page does not, found by a sweep
 * of them (December 2026). The page has each in a few lines, without the
 * libraries.
 */

import { expect, test } from "bun:test";
import { type EnginePage, refOf } from "./engine-page.ts";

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
		expect(text).toMatch(/textbox \(label\) "Rich text" \[e\d+\]: "One"/);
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
			/spinbutton \(label\) "Month" \[e\d+\]: "MM"/,
			/spinbutton \(label\) "Year" \[e\d+\]: "YYYY"/,
			/textbox .*"Town" \[e\d+\]/,
			/checkbox .*"Newsletter" \[e\d+\]/,
		])
			expect(text).toMatch(line);
		for (const hidden of [
			"Copy for the form",
			"Leave this empty",
			"faded",
			"Faded",
			"between the parts",
			"not seen",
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
		expect((await p.snapshot()).outline).not.toContain("(hidden)");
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
