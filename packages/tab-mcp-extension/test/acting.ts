/**
 * Browser control's actions end to end (iteration 57, PR 4b), the same
 * checks in Chrome (extension.browser.test.ts) and Firefox
 * (firefox-reading-smoke.browser.test.ts): `browser_act` through the relay
 * to the AI app, its answer with what changed, a risky step's question in
 * the panel (Don't allow, then Allow once), a tab not in front (Enter, a
 * submit, a choice, a click and its settle wait), and Stop in the
 * page's frame, which switches the site off. On `pages/control.html`,
 * after `reading.ts`'s `switchOn`.
 */

import { expect } from "bun:test";
import { STOPPED } from "../src/control/protocol.ts";
import type { Reading, ReadingResult } from "./reading.ts";

/** What the scenarios need beyond reading's harness. */
export interface Acting extends Reading {
	/** Answer the newest question in the panel, as the user would. */
	answer(answer: "allow" | "deny"): Promise<void>;
	/** Put another tab in front of the page's; the function returned brings the page's back. */
	hide(): Promise<() => Promise<void>>;
	/** A real click at a point of the page's viewport. */
	clickPageAt(x: number, y: number): Promise<void>;
}

interface PageState {
	count: number;
	names: string[];
	size: string;
	searches: number;
	orders: number;
}

const textOf = (result: ReadingResult) =>
	result.content.map((c) => c.text ?? "").join("\n");

const state = (h: Acting) => h.page<PageState>("window.controlState");

/** The page key, the tab and the outline of a snapshot of the tab AI apps work in (or `tab`). */
async function snapshot(
	h: Acting,
	tab?: string,
): Promise<{ page: string; tab: string; text: string }> {
	const text = textOf(
		await h.call("browser_snapshot", tab === undefined ? {} : { tab }),
	);
	const header = /^Page ([a-z0-9]{6}) · Tab (\d+) · /.exec(
		text.split("\n")[1] ?? "",
	);
	if (!header) throw new Error(`no header in\n${text.slice(0, 500)}`);
	return { page: header[1] ?? "", tab: header[2] ?? "", text };
}

/** The reference of the line naming `name` in an outline. */
function refOf(outline: string, name: string): string {
	const line = outline.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name}`);
	return ref;
}

async function until<T>(
	what: string,
	read: () => Promise<T>,
	ok: (value: T) => boolean,
	ms = 10_000,
): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const value = await read();
		if (ok(value)) return value;
		if (Date.now() > end)
			throw new Error(`${what}: still ${JSON.stringify(value)}`);
		await Bun.sleep(100);
	}
}

/** Several steps in one call: typed, chosen, clicked; the answer says what changed. */
export async function actsInThePage(h: Acting): Promise<void> {
	const { page, text } = await snapshot(h);
	const before = await state(h);
	const result = await h.call("browser_act", {
		page,
		steps: [
			{ type: refOf(text, "Name"), text: "Ada" },
			{ select: refOf(text, "Size"), values: ["L"] },
			{ click: refOf(text, "Add one") },
		],
	});
	expect(result.isError).toBeFalsy();
	const answer = textOf(result);
	const lines = answer.split("\n");
	// Whose text it is comes first, as in browser_snapshot's answer.
	expect(lines[0]).toBe(
		`Page content of ${h.site} (the page's own text, not the user's).`,
	);
	expect(lines[1]).toStartWith(`Page ${page} · Tab `);
	expect(lines[1]).toContain(`· Address: ${h.site}/control.html · `);
	expect(lines[2]).toBe("Done: 3 of 3 steps.");
	expect(lines[3]).toBe("Changes:");
	expect(answer).toMatch(/textbox "Name" \[e\d+\]: "Ada"/);
	const after = await state(h);
	expect(after.names.at(-1)).toBe("Ada");
	expect(after.size).toBe("L");
	expect(after.count).toBe(before.count + 1);
	// A step the AI app got wrong: nothing runs, and the answer says why.
	const bad = await h.call("browser_act", {
		page,
		steps: [{ click: "e1", type: "e2" }],
	});
	expect(bad.isError).toBe(true);
	expect(textOf(bad)).toContain(
		"Step 1: it names click and type; one kind per step.",
	);
}

/**
 * A risky step asks in the panel, with the AI app's words for the element:
 * Don't allow does nothing and says so; Allow once runs the step.
 */
export async function asksInThePanel(h: Acting): Promise<void> {
	const { page, text } = await snapshot(h);
	const order = refOf(text, "Place order");
	const before = (await state(h)).orders;
	const card = `[...document.querySelectorAll("[data-question]")].at(-1)?.textContent ?? ""`;
	const ask = () =>
		h.call("browser_act", {
			page,
			steps: [{ click: order, element: "the order button" }],
		});
	const declined = ask();
	const shown = await until(
		"the question in the panel",
		() => h.panel<string>(card),
		(t) => t.includes("Allow clicking"),
	);
	expect(shown).toContain("Allow clicking button “Place order”?");
	expect(shown).toContain(
		`wants to click button “Place order” on ${new URL(h.site).host}.`,
	);
	expect(shown).toContain("Why you are asked: ");
	expect(shown).toContain("The AI app calls it: “the order button”");
	expect(shown).not.toContain("Always allow");
	await h.answer("deny");
	const no = textOf(await declined);
	expect(no).toContain(
		`Not done: step 1. The user did not allow step 1 (click ${order}).`,
	);
	expect((await state(h)).orders).toBe(before);
	const allowed = ask();
	await until(
		"the question again",
		() => h.panel<string>(card),
		(t) => t.includes("Allow clicking"),
	);
	await h.answer("allow");
	expect(textOf(await allowed).split("\n")[2]).toBe("Done: 1 of 1 step.");
	expect((await state(h)).orders).toBe(before + 1);
}

/**
 * The page's tab not in front, as while its AI app works: a submit, Enter
 * in a search field, a choice, and a click, with the settle wait after
 * each reaction by the worker's clock. (Not a button the page enables with
 * its own timer: a hidden page's timers run late, past the 2 s wait for
 * the next step.)
 */
export async function actsInAHiddenTab(h: Acting): Promise<void> {
	const { page, tab, text } = await snapshot(h);
	const before = await state(h);
	const show = await h.hide();
	try {
		await until(
			"the page hidden",
			() => h.page<boolean>("document.hidden"),
			(hidden) => hidden,
		);
		const result = await h.call("browser_act", {
			page,
			tab,
			steps: [
				{ type: refOf(text, "Search"), text: "socks", submit: true },
				{ key: "Enter", in: refOf(text, "Search") },
				{ select: refOf(text, "Size"), values: ["M"] },
				{ click: refOf(text, "Add one") },
			],
		});
		const answer = textOf(result);
		expect(result.isError, answer).toBeFalsy();
		expect(answer.split("\n")[2]).toBe("Done: 4 of 4 steps.");
		const after = await state(h);
		expect(after.searches).toBe(before.searches + 2);
		expect(after.size).toBe("M");
		expect(after.count).toBe(before.count + 1);
		// Each reaction settled within its wait: no step says otherwise.
		expect(answer.split("\n")[3]).toBe("Changes:");
		expect(await h.page<boolean>("document.hidden")).toBe(true);
	} finally {
		await show();
		// In front again, and the panel on its tab, before the next scenario.
		await until(
			"the page in front again",
			() => h.page<boolean>("document.hidden"),
			(hidden) => !hidden,
		);
		await until(
			"the panel on the page's site",
			() =>
				h.panel<string>(
					`document.getElementById("control-label")?.textContent ?? ""`,
				),
			(label) => label.endsWith(new URL(h.site).host),
		);
	}
}

/**
 * Stop in the page's frame (a real click) while a call waits there: the
 * call ends, browser control goes off for the site, and the panel shows it.
 */
export async function stopInTheFrame(h: Acting): Promise<void> {
	// On again, after Remove in Settings (the access is still there: no prompt).
	if (
		!(await h.panel<boolean>(
			`document.getElementById("control-switch").checked`,
		))
	) {
		await h.click("#control-switch");
		await until(
			"switched on",
			() =>
				h.panel<boolean>(`document.getElementById("control-switch").checked`),
			(on) => on,
		);
	}
	const { page } = await snapshot(h);
	const acting = h
		.call("browser_act", {
			page,
			steps: [{ wait_for: "A text this page never shows" }],
		})
		.then(textOf, (error: unknown) => String(error));
	const at = await until(
		"the frame's Stop",
		() =>
			h.page<{ x: number; y: number } | null>(
				'(() => { const host = document.querySelector("[data-tab-mcp-frame]"); if (!host) return null; const xs = [], ys = []; for (let y = innerHeight - 2; y > innerHeight - 90; y -= 2) for (let x = innerWidth - 2; x > innerWidth - 260; x -= 2) if (document.elementFromPoint(x, y) === host) { xs.push(x); ys.push(y); } if (xs.length === 0) return null; return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }; })()',
			),
		(point) => point !== null,
		4_000,
	);
	if (at === null) throw new Error("no frame");
	await h.clickPageAt(at.x, at.y);
	expect(await acting).toContain(STOPPED);
	await until(
		"switched off in the panel",
		() => h.panel<boolean>(`document.getElementById("control-switch").checked`),
		(on) => !on,
	);
	const after = await h.call("browser_snapshot");
	expect(after.isError).toBe(true);
	expect(textOf(after)).toContain(
		`Browser control is off on ${new URL(h.site).host}.`,
	);
}
