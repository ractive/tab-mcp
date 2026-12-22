/**
 * Hover, a click at a point and drag (iteration 59, PR 7) in a real page,
 * `pages/pointer.html`: the same checks in Chrome
 * (extension-control.browser.test.ts) and Firefox
 * (firefox-control-smoke.browser.test.ts).
 *
 * - A hover opens a menu the page opens on mouseenter, and its item is
 *   clicked by role and name in the same call (the event is synthetic:
 *   `isTrusted` false, which the page records).
 * - A click at a point of a canvas lands there (the page's `offsetX`),
 *   and the answer names the canvas.
 * - HTML drag and drop: the draggable card has a reference and
 *   `[draggable]`; a drag onto the "Done" heading by role and name moves
 *   it, through the page's own `setData` and `getData`.
 * - A knob the page drags with pointer events moves to a point.
 * - A point in a same-origin frame clicks its button; one in a frame of
 *   another site is refused, and so is a drag into it.
 */

import { expect } from "bun:test";
import type {
	Snapshot,
	SnapshotOptions,
	Step,
} from "../src/control/protocol.ts";
import type { ActOutcome } from "../src/worker/control.ts";

/** What the scenario needs of a browser's harness, on `pages/pointer.html`. */
export interface Pointing {
	snapshot(options?: SnapshotOptions): Promise<Snapshot>;
	/** The steps, the answer with the change list. */
	act(steps: Step[]): Promise<ActOutcome>;
	/** Evaluate in the page. */
	page<T>(expression: string): Promise<T>;
}

interface PointerState {
	hovered: number;
	saved: number;
	dots: [number, number][];
	moved: [string, string][];
	knob: number;
	trusted: boolean[];
}

/** The reference of the line naming `name`. */
function refOf(outline: string, name: string): string {
	const line = outline.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name} in\n${outline}`);
	return ref;
}

/** The viewport point at `x`, `y` within the element `selector` names (CSS pixels). */
const pointIn = (h: Pointing, selector: string, x: number, y: number) =>
	h.page<{ x: number; y: number }>(
		`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + ${x}, y: r.top + ${y} }; })()`,
	);

export async function pointing(h: Pointing): Promise<void> {
	const state = () => h.page<PointerState>("window.pointerState");
	const text = (await h.snapshot()).outline;

	// A hover opens the menu; its item by role and name in the same call.
	const hovered = await h.act([
		{ op: "hover", ref: refOf(text, "File") },
		{ op: "click", ref: { role: "menuitem", name: "Save as" } },
	]);
	expect(hovered.error).toBeUndefined();
	expect(await state()).toMatchObject({
		hovered: 1,
		saved: 1,
		trusted: [false],
	});

	// A click at a point of the canvas: there, and the answer names the canvas.
	const dot = await pointIn(h, "#pad", 30, 40);
	const clicked = await h.act([{ op: "click", ref: dot }]);
	expect(clicked.error).toBeUndefined();
	// Within a pixel: a box at a fraction of a pixel rounds either way.
	const [dotted] = (await state()).dots;
	expect(Math.abs((dotted?.[0] ?? 0) - 30)).toBeLessThanOrEqual(1);
	expect(Math.abs((dotted?.[1] ?? 0) - 40)).toBeLessThanOrEqual(1);
	expect(clicked.steps[0]?.notes[0]).toBe('The point was on img "Pad".');

	// HTML drag and drop: the card has a reference; onto the heading "Done".
	const card =
		/clickable \[draggable\] \[(e\d+)\]:\n\s+- heading "Fix login bug"/.exec(
			text,
		)?.[1];
	expect(card).toBeDefined();
	const dropped = await h.act([
		{
			op: "drag",
			ref: card as string,
			to: { role: "heading", name: "Done" },
		},
	]);
	expect(dropped.error).toBeUndefined();
	expect(dropped.steps[0]?.notes).toEqual([]);
	expect((await state()).moved).toEqual([["bug", "done"]]);
	expect(
		await h.page("document.querySelector('#done #card-bug') !== null"),
	).toBe(true);

	// A knob the page drags with pointer events: to the track's far end.
	const end = await pointIn(h, "#track", 290, 12);
	const slid = await h.act([
		{ op: "drag", ref: refOf(text, "Volume"), to: end },
	]);
	expect(slid.error).toBeUndefined();
	expect((await state()).knob).toBe(100);

	// A same-origin frame: the point is in its document, its button clicked.
	const inFrame = await pointIn(h, "#same", 20, 12);
	const framed = await h.act([{ op: "click", ref: inFrame }]);
	expect(framed.error).toBeUndefined();
	expect(
		await h.page("document.getElementById('same').contentWindow.clicks"),
	).toBe(1);
	expect(framed.steps[0]?.notes[0]).toMatch(
		/^The point was on button "Button in a frame"/,
	);

	// A frame of another site: refused, a drag into it too.
	const inCross = await pointIn(h, "#cross", 20, 12);
	const cross = await h.act([{ op: "click", ref: inCross }]);
	expect(cross.error).toMatch(
		/^The point \(\d+, \d+\) is in a frame of another site \(.+\): browser control does not act in it, so nothing was done\.$/,
	);
	const into = await h.act([
		{ op: "drag", ref: refOf(text, "Volume"), to: inCross },
	]);
	expect(into.error).toMatch(/is in a frame of another site/);
}
