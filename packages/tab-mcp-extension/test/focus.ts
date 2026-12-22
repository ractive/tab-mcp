/**
 * Where the focus goes (finding 10 of iteration 59), on
 * `pages/focus.html`; cases of engine-cases.ts, in Chrome and Firefox.
 *
 * - `tabOrder`: the engine's Tab against the browser's own, forward and
 *   back: positive `tabindex`, nested open shadow roots, a slot, a host
 *   with `tabindex="-1"`, one that delegates its focus, an editor, inert,
 *   disabled (by a fieldset too) and hidden elements; of two modal
 *   dialogs the one on top.
 * - `keysAfterTab`: the question names the element a key after Tab acts
 *   on, at level 3 before anything runs and at level 4 when it is its
 *   turn; where the page takes Tab elsewhere, the element that really has
 *   the focus is weighed.
 * - `pressFocus`: what a click focuses, and takes the focus from.
 */

import { expect } from "bun:test";
import type { Step } from "../src/control/protocol.ts";
import { type EnginePage, refOf } from "./engine-page.ts";

const focused = (p: EnginePage) => p.page<string>("focusedName()");
const clicked = (p: EnginePage) => p.page<string[]>("focusState.clicked");
const TAB: Step = { op: "key", key: "Tab" };

/** The order the HTML standard gives the page, which both browsers have. */
const ORDER = [
	"Positive one",
	"Positive two",
	"Plain first",
	"Outer first",
	"Slotted",
	"Inner positive",
	"Inner plain",
	"Outer last",
	"Delegated field",
	"Editor",
	"Plain last",
];

export async function tabOrder(p: EnginePage): Promise<void> {
	for (const back of [false, true]) {
		const key = back ? "Shift+Tab" : "Tab";
		const start = back ? "Plain last" : "Positive one";
		const wanted = back ? ORDER.toReversed() : ORDER;
		const put = () =>
			p.page(
				`[...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(start)}).focus()`,
			);
		// The browser's own Tab.
		await put();
		const real = [await focused(p)];
		for (let i = 1; i < ORDER.length; i++) {
			await p.tab(back);
			real.push(await focused(p));
		}
		expect(real, `the browser's ${key}`).toEqual(wanted);
		// The engine's.
		await put();
		const engine = [await focused(p)];
		for (let i = 1; i < ORDER.length; i++) {
			const done = await p.act([{ op: "key", key }]);
			expect(done.error).toBeUndefined();
			engine.push(await focused(p));
		}
		expect(engine, `the engine's ${key}`).toEqual(wanted);
		// Past the end it goes round: there is no browser window to go on to.
		await p.act([{ op: "key", key }]);
		expect(await focused(p)).toBe(wanted[0] as string);
	}
	// Two modal dialogs, the one on top first in the page.
	await p.page(
		'(() => { document.getElementById("press").inert = false; for (const id of ["lower", "upper"]) document.getElementById(id).showModal(); document.activeElement.blur(); })()',
	);
	const done = await p.act([TAB]);
	expect(done.error).toBeUndefined();
	expect(await focused(p)).toBe("Upper button");
}

export async function keysAfterTab(open: () => Promise<EnginePage>) {
	const ENTER: Step = { op: "key", key: "Enter" };
	// Level 3: the one question names each step's element; Allow acts on it.
	let p = await open();
	let text = (await p.snapshot()).outline;
	const steps: Step[] = [
		{ op: "click", ref: refOf(text, "Outer first") },
		TAB,
		TAB,
		ENTER,
	];
	const asked = await p.act(steps, { ask: "every" });
	expect(asked.steps).toEqual([]);
	expect(await clicked(p)).toEqual([]);
	expect(asked.ask?.steps?.at(-1)).toMatchObject({
		target: "button “Inner positive”",
	});
	const done = await p.allow(steps, asked, { ask: "every" });
	expect(done.error).toBeUndefined();
	expect(done.ask).toBeUndefined();
	expect(await clicked(p)).toEqual(["Outer first", "Inner positive"]);

	// One Allow is for the element the question named, also where the other
	// one would be asked about with the same words.
	p = await open();
	await p.page('tabGoesTo("Plain last")');
	text = (await p.snapshot()).outline;
	const elsewhere: Step[] = [
		{ op: "click", ref: refOf(text, "Outer first") },
		TAB,
		ENTER,
	];
	const first = await p.act(elsewhere, { ask: "every" });
	expect(first.ask?.steps?.at(-1)).toMatchObject({
		target: "button “Slotted”",
	});
	const again = await p.allow(elsewhere, first, { ask: "every" });
	expect(again.steps).toHaveLength(2);
	expect(again.ask).toMatchObject({ target: "button “Plain last”" });
	expect(await clicked(p)).toEqual(["Outer first"]);

	// The page takes Tab to another element: it is weighed, not the predicted one.
	for (const ask of ["every", "risky"] as const) {
		p = await open();
		await p.page(
			'(() => { const b = document.createElement("button"); b.type = "button"; b.textContent = "Delete account"; document.body.append(b); tabGoesTo("Delete account"); })()',
		);
		text = (await p.snapshot()).outline;
		const moved: Step[] = [
			{ op: "click", ref: refOf(text, "Outer first") },
			TAB,
			ENTER,
		];
		let result = await p.act(moved, { ask });
		if (ask === "every") {
			expect(result.ask?.steps?.at(-1)).toMatchObject({
				target: "button “Slotted”",
			});
			result = await p.allow(moved, result, { ask });
		}
		expect(result.steps).toHaveLength(2);
		expect(result.ask).toMatchObject({
			target: "button “Delete account”",
			reasons: [
				"it may send or act: Enter on a button or link",
				"its words say “delete”",
			],
		});
		expect(await clicked(p)).toEqual(["Outer first"]);
	}
}

export async function pressFocus(p: EnginePage): Promise<void> {
	const text = (await p.snapshot()).outline;
	const at = (selector: string) =>
		p.page<{ x: number; y: number }>(
			`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
		);
	const focus = () => p.page<string>("document.activeElement?.id ?? ''");
	const act = async (step: Step) => {
		const done = await p.act([step]);
		expect(done.error).toBeUndefined();
	};
	await act({ op: "click", ref: refOf(text, "Field") });
	expect(await focus()).toBe("field");
	// A toolbar button that cancels the mousedown leaves the focus in the field.
	await act({ op: "click", ref: refOf(text, "Bold") });
	expect(await focus()).toBe("field");
	// The question foresaw Bold: Enter in the field was not allowed with it.
	const enter: Step[] = [
		{ op: "click", ref: refOf(text, "Bold") },
		{ op: "key", key: "Enter" },
	];
	const asked = await p.act(enter, { ask: "every" });
	expect(asked.ask?.steps?.at(-1)).toMatchObject({ target: "button “Bold”" });
	const again = await p.allow(enter, asked, { ask: "every" });
	expect(again.steps).toHaveLength(1);
	expect(again.ask).toMatchObject({ target: "textbox “Field”" });
	// A click nothing reacts to is said, though it takes the focus away.
	const dead = await p.act([
		{ op: "click", ref: await at("#dead-icon") },
		{ op: "click", ref: refOf(text, "Bold") },
	]);
	expect(dead.steps).toHaveLength(1);
	expect(dead.steps[0]?.notes.join()).toContain("did not react");
	expect(await focus()).toBe("");
	// The icon in a button: the button has it.
	await act({ op: "click", ref: await at("#icon") });
	expect(await focus()).toBe("icon-button");
	// Text that takes no focus takes it away, as a mouse's click does.
	await p.page("document.getElementById('field').focus()");
	await p.click("#text");
	expect(await focus()).toBe("");
	await p.page("document.getElementById('field').focus()");
	await act({ op: "click", ref: await at("#text") });
	expect(await focus()).toBe("");
	// A link without an address takes none either, whatever its role.
	await p.page("document.getElementById('field').focus()");
	await p.click("#no-link a");
	expect(await focus()).toBe("");
	await p.page("document.getElementById('field').focus()");
	await act({ op: "click", ref: await at("#no-link a") });
	expect(await focus()).toBe("");
	// A drag's press moves it as a click's does, and the question foresees it.
	await p.page("document.getElementById('field').focus()");
	const { x, y } = await at("#icon");
	const drag = await p.act(
		[
			{ op: "drag", ref: { x, y }, to: { x: x + 1, y } },
			{ op: "key", key: "Enter" },
		],
		{ ask: "every" },
	);
	expect(drag.ask?.steps?.at(-1)).toMatchObject({ target: "button “★”" });
}
