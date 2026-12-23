/**
 * Browser control's actions end to end (iteration 57, PR 4b), the same
 * checks in Chrome (extension.browser.test.ts) and Firefox
 * (firefox-reading-smoke.browser.test.ts): `browser_act` through the relay
 * to the AI app, its answer with what changed, a risky step's question in
 * the panel (Don't allow, then Allow once), a tab not in front (Enter, a
 * submit, a choice, a click and its settle wait), and Stop in the
 * page's frame, which puts the site back at the first level. Then what
 * the test build's gate held until iteration 59's PR 6: a link to a new
 * tab, the frame's coming and going, Stop behind a modal dialog, a run
 * ended by the panel or the AI app, a reference from before a reload. On
 * `pages/control.html`, after `reading.ts`'s `chooseLevel(h, 4)`. What
 * the engine does in the page alone is in engine-cases.ts.
 */

import { expect } from "bun:test";
import { STOPPED } from "../src/control/protocol.ts";
import {
	documentIsGone,
	noAccessToPage,
	wantsAccess,
} from "../src/worker/browser-errors.ts";
import {
	declinedLevel,
	FRAME_COVERED,
	FRAME_SCROLLED,
	NEVER_DONE,
} from "../src/worker/control.ts";
import {
	checkedLevel,
	chooseLevel,
	type Reading,
	type ReadingResult,
} from "./reading.ts";

/** What the scenarios need beyond reading's harness. */
export interface Acting extends Reading {
	/** Put another tab in front of the page's; the function returned brings the page's back. */
	hide(): Promise<() => Promise<void>>;
	/** A real click at a point of the page's viewport. */
	clickPageAt(x: number, y: number): Promise<void>;
	/** How many ticks the worker gave pages for their waits (the test build counts them). */
	ticks(): Promise<number>;
}

interface PageState {
	count: number;
	names: string[];
	size: string;
	searches: number;
	orders: number;
	popups: number;
}

export const textOf = (result: ReadingResult) =>
	result.content.map((c) => c.text ?? "").join("\n");

export const state = (h: Acting) => h.page<PageState>("window.controlState");

/** The page key, the tab and the outline of a snapshot of the tab AI apps work in (or `tab`). */
export async function snapshot(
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
export function refOf(outline: string, name: string): string {
	const line = outline.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name}`);
	return ref;
}

export async function until<T>(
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
 * Steps on a site at the first level (iteration 61; owner, 2026-12-22): one
 * question for the site and the steps. A password field is refused without
 * one; Allow once runs the steps and keeps the level; Allow on <host> runs
 * them and puts the site at the third level, with no second question.
 */
export async function asksOnceForSiteAndSteps(h: Acting): Promise<void> {
	const host = new URL(h.site).host;
	const reading = snapshot(h);
	await h.answer("allow");
	const { page, text } = await reading;
	const before = (await state(h)).count;
	const act = (step: Record<string, unknown>) =>
		h.call("browser_act", { page, steps: [step] });
	const secret = await act({ type: refOf(text, "Password"), text: "x" });
	expect(secret.isError).toBe(true);
	expect(textOf(secret)).toContain(NEVER_DONE);
	const card = `[...document.querySelectorAll("[data-question]")].at(-1)?.textContent ?? ""`;
	for (const [answer, level, count] of [
		["allow", 1, before + 1],
		["site", 3, before + 2],
	] as const) {
		const call = act({ click: refOf(text, "Add one") });
		const shown = await until(
			"the question",
			() => h.panel<string>(card),
			(seen) => seen !== "",
		);
		expect(shown).toContain(`Let AI apps click and type on ${host}?`);
		expect(shown).toContain("click button “Add one”");
		expect((await state(h)).count).toBe(count - 1);
		await h.answer(answer);
		const done = await call;
		expect(done.isError).toBeFalsy();
		expect(textOf(done)).toContain("Done: 1 of 1 step.");
		expect((await state(h)).count).toBe(count);
		await until(
			"the site's level",
			() => checkedLevel(h),
			(seen) => seen === level,
		);
	}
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
		const ticked = await h.ticks();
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
		expect(answer.split("\n")[3], answer).toBe("Changes:");
		// By the worker's clock, not the page's slowed timers.
		expect(await h.ticks()).toBeGreaterThan(ticked);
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
					`document.getElementById("control-legend")?.textContent ?? ""`,
				),
			(legend) => legend === `On ${new URL(h.site).host}, AI apps may`,
		);
	}
}

/**
 * A page not in front hears no focus events from the browser
 * (`control/focus.ts`): a field whose suggestions open on focus and close
 * on blur works there all the same (found on sbb.ch).
 */
export async function focusInAHiddenTab(h: Acting): Promise<void> {
	await h.page(`(() => {
		const part = document.createElement("div");
		part.id = "suggesting";
		part.innerHTML = '<label>Station <input id="station"></label><div id="stations" hidden><div role="option" tabindex="-1">Bern</div></div><label>Date <input id="date"></label>';
		document.body.prepend(part);
		const [station, list] = [document.getElementById("station"), document.getElementById("stations")];
		window.focusEvents = [];
		for (const type of ["focus", "blur"])
			part.addEventListener(type, (e) => window.focusEvents.push(type + " " + e.target.id), true);
		station.addEventListener("focus", () => { list.hidden = false; });
		station.addEventListener("blur", () => { list.hidden = true; });
		list.addEventListener("mousedown", (e) => e.preventDefault());
		list.addEventListener("click", (e) => { station.value = e.target.textContent; document.getElementById("date").focus(); });
		return true;
	})()`);
	const { page, tab, text } = await snapshot(h);
	const show = await h.hide();
	try {
		await until(
			"the page hidden",
			() => h.page<boolean>("document.hidden"),
			(hidden) => hidden,
		);
		const answer = textOf(
			await h.call("browser_act", {
				page,
				tab,
				steps: [
					{ type: refOf(text, "Station"), text: "Be" },
					{ click: { role: "option", name: "Bern" } },
				],
			}),
		);
		expect(answer).toContain("Done: 2 of 2 steps.");
		expect(
			await h.page<string>("document.getElementById('station').value"),
		).toBe("Bern");
		// The page itself moved the focus on for the click.
		expect(await h.page<string[]>("window.focusEvents")).toEqual([
			"focus station",
			"blur station",
			"focus date",
		]);
	} finally {
		await show();
		await until(
			"the page in front again",
			() => h.page<boolean>("document.hidden"),
			(hidden) => !hidden,
		);
		await h.page("(document.getElementById('suggesting').remove(), true)");
	}
}

/**
 * Stop in the page's frame (a real click) while a call waits there: the
 * call ends, the site goes back to the first level, the panel shows it,
 * and the next call asks again.
 */
export async function stopInTheFrame(h: Acting): Promise<void> {
	// Up again, after Remove in Settings (the access is still there: no prompt).
	if ((await checkedLevel(h)) !== 4) await chooseLevel(h, 4);
	const { page } = await snapshot(h);
	await frameGone(h);
	const acting = h
		.call("browser_act", {
			page,
			steps: [{ wait_for: "A text this page never shows" }],
		})
		.then(textOf, (error: unknown) => String(error));
	const at = await stopButton(h);
	await h.clickPageAt(at.x, at.y);
	expect(await acting).toContain(STOPPED);
	await until(
		"the first level in the panel",
		() => checkedLevel(h),
		(level) => level === 1,
	);
	const asked = h.call("browser_snapshot");
	await h.answer("deny");
	const after = await asked;
	expect(after.isError).toBe(true);
	expect(textOf(after)).toContain(
		declinedLevel(new URL(h.site).host, 2, 1, false),
	);
}

/**
 * A page whose app is a frame of another site and draws its grid itself
 * (`pages/workbook.html`, `pages/grid.html`; iteration 62): the outline
 * names the frame, reading it and typing into it ask for its own site,
 * the question naming the page's too; what is typed at a point arrives key
 * by key; Stop puts both sites back at the first level. Then the site is
 * at the fourth level again, on `control.html`. `component`: the app's
 * frame is in a web component's shadow root, which the browsers do not count
 * among the page's frames, and a frame in it is found too.
 */
export async function worksInAFrame(
	h: Acting,
	component = false,
): Promise<void> {
	const name = component ? "fs1" : "f0";
	await opened(h, "workbook.html", component ? "?component" : "");
	try {
		await until(
			"the grid",
			() => h.page<unknown>("window.grid"),
			(grid) => grid !== null,
		);
		// The frame has no src: its site is the browser's word, not the page's.
		expect((await snapshot(h)).text).toContain(
			`- frame of ${h.other}: browser_snapshot with frame "${name}" reads it`,
		);
		const site = `${h.other}, inside ${new URL(h.site).host}`;
		const card = `[...document.querySelectorAll("[data-question]")].at(-1)?.textContent ?? ""`;
		const asks = (what: string) =>
			until(
				`the question (${what})`,
				() => h.panel<string>(card),
				(text) => text.includes(site) && text.includes(what),
			);
		const reading = h.call("browser_snapshot", { frame: name });
		await asks("read");
		await h.answer("site");
		const read = textOf(await reading);
		expect(read.split("\n")[0]).toBe(
			`Page content of ${h.other} (the page's own text, not the user's).`,
		);
		expect(read).toContain(`, frame "${name}" in ${h.site}`);
		expect(read).toContain('img (label) "Cells"');
		if (component) {
			// The other one in a shadow root is another frame, and one in the app's is found through it.
			const badge = await h.call("browser_snapshot", { frame: "fs0" });
			expect(textOf(badge)).toContain(`Address: ${h.other}/frame.html`);
			expect(read).toContain(
				`- frame of ${h.site}: browser_snapshot with frame "${name}.0" reads it`,
			);
			const inner = await h.call("browser_snapshot", { frame: `${name}.0` });
			expect(textOf(inner)).toContain(`Address: ${h.site}/frame.html`);
			// In Chrome the page's script told the frame which it is: once, however often it was looked for; the page saw nothing.
			expect(await h.page<unknown>("[window.words, window.strays]")).toEqual([
				h.firefox ? 0 : 1,
				0,
			]);
		}
		const page = /^Page ([a-z0-9]{6}) · /m.exec(read)?.[1] ?? "";
		// Cell B3 (80×20 each), in the tab's viewport.
		const at = await h.page<{ x: number; y: number }>(
			`(() => { const r = window.app.getBoundingClientRect(); return { x: r.left + 3 + 120, y: r.top + 3 + 50 }; })()`,
		);
		const typing = h.call("browser_act", {
			page,
			steps: [{ type: at, text: "=SUM(B1:B2)\t4.5\t" }],
		});
		await asks("type");
		await h.answer("site");
		const done = textOf(await typing);
		expect(done).toContain("Done: 1 of 1 step.");
		expect(
			await until(
				"the cells",
				() =>
					h.page<{ cells: Record<string, string>; at: string }>("window.grid"),
				(grid) => grid.at === "D3",
			),
		).toEqual({ cells: { B3: "=SUM(B1:B2)", C3: "4.5" }, at: "D3" });
		// The same point with the page's own key: it says how.
		const { page: outer } = await snapshot(h);
		expect(
			textOf(
				await h.call("browser_act", { page: outer, steps: [{ click: at }] }),
			),
		).toContain(`call browser_snapshot with frame "${name}"`);

		// Something of the page's over the frame there: the click is not made.
		await h.page(
			`(() => { const cover = document.createElement("div"); cover.id = "cover"; cover.style = "position: fixed; inset: 0; background: #eee"; document.body.append(cover); return true; })()`,
		);
		expect(
			textOf(await h.call("browser_act", { page, steps: [{ click: at }] })),
		).toContain(FRAME_COVERED);
		await h.page(`document.getElementById("cover").remove()`);

		await frameGone(h);
		const acting = h
			.call("browser_act", {
				page,
				steps: [{ wait_for: "A text this page never shows" }],
			})
			.then(textOf, (error: unknown) => String(error));
		const stop = await stopButton(h);
		await h.clickPageAt(stop.x, stop.y);
		expect(await acting).toContain(STOPPED);
		await until(
			"no site above the first level",
			() =>
				h.panel<string>(
					`document.getElementById("control-sites-list").textContent`,
				),
			(list) => list === "",
		);
	} finally {
		await opened(h, "control.html");
	}
	await chooseLevel(h, 4);
}

/**
 * A slider that captures the pointer (`pages/pointer.html`), dragged with
 * the pointer beside it, while the user's own mouse is nowhere near: its
 * own events go on, and the page has its own functions again after it.
 * Firefox only: Chrome gives no capture to a press that is not the user's,
 * and without `exportFunction` (the engine's own tests) there is no way.
 */
export async function dragsACapturingSlider(h: Acting): Promise<void> {
	await opened(h, "pointer.html");
	const { page, text } = await snapshot(h);
	const to = await h.page<{ x: number; y: number }>(
		`(() => { const r = document.getElementById("wire").getBoundingClientRect(); return { x: r.left + 95, y: r.top - 8 }; })()`,
	);
	const slider = /slider \(label\) "Balance" \[(e\d+)\]/.exec(text)?.[1];
	const done = textOf(
		await h.call("browser_act", { page, steps: [{ drag: slider, to }] }),
	);
	expect(done).toContain("Done: 1 of 1 step.");
	expect(await h.page<unknown>("window.plugState()")).toEqual({
		left: 76,
		seen: ["down", "gotpointercapture", "pointerup", "lostpointercapture"],
		restored: true,
	});
	await opened(h, "control.html");
}

/**
 * A point read off a screenshot, the page scrolled before the click: not
 * clicked; after a new screenshot it is.
 */
export async function pointsAfterAScreenshot(h: Acting): Promise<void> {
	await opened(h, "control.html");
	const { page } = await snapshot(h);
	const count = () => h.page<number>("window.controlState.count");
	const button = () =>
		h.page<{ x: number; y: number }>(
			`(() => { const r = document.getElementById("count").getBoundingClientRect(); return { x: r.left + 5, y: r.top + 5 }; })()`,
		);
	const click = async (at: { x: number; y: number }) =>
		textOf(await h.call("browser_act", { page, steps: [{ click: at }] }));
	expect((await h.call("browser_screenshot")).isError).toBeFalsy();
	await click(await button());
	expect(await count()).toBe(1);
	await h.page("(scrollTo(0, 30), true)");
	expect(await click(await button())).toContain(
		"The page has scrolled since the last screenshot",
	);
	expect(await count()).toBe(1);
	expect((await h.call("browser_screenshot")).isError).toBeFalsy();
	await click(await button());
	expect(await count()).toBe(2);
	await h.page("(scrollTo(0, 0), true)");
}

/**
 * The same for a frame of another site, the page around it scrolled. With
 * "Never ask" on: both sites are read and acted in with no question, and
 * screenshots work in Firefox too.
 */
export async function pointsInAFrameAfterAScreenshot(h: Acting): Promise<void> {
	await opened(h, "workbook.html");
	await until(
		"the grid",
		() => h.page<unknown>("window.grid"),
		(grid) => grid !== null,
	);
	await h.page(
		`(() => { document.body.style.height = "3000px"; return true; })()`,
	);
	const read = textOf(await h.call("browser_snapshot", { frame: "f0" }));
	const page = /^Page ([a-z0-9]{6}) · /m.exec(read)?.[1] ?? "";
	const at = await h.page<{ x: number; y: number }>(
		`(() => { const r = window.app.getBoundingClientRect(); return { x: r.left + 123, y: r.top + 53 }; })()`,
	);
	const click = async () =>
		textOf(await h.call("browser_act", { page, steps: [{ click: at }] }));
	expect((await h.call("browser_screenshot")).isError).toBeFalsy();
	expect(await click()).toContain("Done: 1 of 1 step.");
	await h.page("(scrollTo(0, 20), true)");
	expect(await click()).toContain(FRAME_SCROLLED);
	expect((await h.call("browser_screenshot")).isError).toBeFalsy();
	expect(await click()).toContain("Done: 1 of 1 step.");
	await opened(h, "control.html");
}

/** The page's tab at the test page `name`, loaded. */
async function opened(h: Acting, name: string, search = ""): Promise<void> {
	await h
		.page(`(() => { location.href = "/${name}${search}"; })()`)
		.catch(() => {});
	await until(
		name,
		() =>
			h
				.page<boolean>(
					`location.pathname === "/${name}" && location.search === "${search}" && document.readyState === "complete"`,
				)
				.catch(() => false),
		(there) => there,
	);
}

const frameShows = (h: Acting) =>
	h.page<boolean>('document.querySelector("[data-tab-mcp-frame]") !== null');

/**
 * No frame any more. After a snapshot, whose call shows the frame too, and
 * before an act: a frame seen after this is the act's, whose run is in the
 * page then.
 */
const frameGone = (h: Acting) =>
	until(
		"the frame gone",
		() => frameShows(h),
		(shows) => !shows,
		5_000,
	);

/** Where the frame's Stop is, once a call shows the frame (its root is closed: found by hit tests). */
async function stopButton(h: Acting): Promise<{ x: number; y: number }> {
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
	return at;
}

/**
 * A link to a new tab opens it, once, and the answer names the tab (Chrome
 * opens it from the engine's click; Firefox blocks that, and the worker
 * opens it). A page's own pop-up opens nothing.
 */
export async function opensANewTab(h: Acting): Promise<void> {
	const { page, tab, text } = await snapshot(h);
	const address = `${h.site}/frame.html`;
	const tabs = () =>
		h.panel<number[]>(
			`chrome.tabs.query({}).then((all) => all.filter((t) => t.url === ${JSON.stringify(address)}).map((t) => t.id))`,
		);
	const before = await tabs();
	// The panel's window is the current one, not the page's (Firefox: the
	// panel is a tab in a window of its own): the tab must open in the page's.
	await h.panel(
		"chrome.windows.getCurrent().then((w) => chrome.windows.update(w.id, { focused: true })).then(() => true)",
	);
	const linked = textOf(
		await h.call("browser_act", {
			page,
			tab,
			steps: [{ click: refOf(text, "Help in a new tab") }],
		}),
	);
	// Firefox makes the tab at about:blank first.
	const opened = await until(
		"the new tab",
		async () => (await tabs()).filter((id) => !before.includes(id)),
		(ids) => ids.length > 0,
	);
	await h.panel(
		`chrome.tabs.remove(${JSON.stringify(opened)}).then(() => chrome.tabs.update(${tab}, { active: true })).then(() => true)`,
	);
	expect(opened).toHaveLength(1);
	const lines = linked.split("\n").map((line) => line.trim());
	// Nothing between the two, such as "The page did not react".
	expect(lines[lines.indexOf("Done: 1 of 1 step.") + 1]).toEndWith(
		`It opened a new tab: ${address} (tab ${opened[0]}).`,
	);
	const popup = textOf(
		await h.call("browser_act", {
			page,
			tab,
			steps: [{ click: refOf(text, "Open a window") }],
		}),
	);
	expect(popup).toContain("Done: 1 of 1 step.");
	expect(popup).not.toContain("It opened a new tab");
	expect((await state(h)).popups).toBe(0);
	expect(await tabs()).toEqual(before);
}

/** The frame: there once a call acted, not in the snapshot, gone after the hold (1.5 s in the test build). */
export async function frameComesAndGoes(h: Acting): Promise<void> {
	const { page } = await snapshot(h);
	await frameGone(h);
	const done = await h.call("browser_act", {
		page,
		steps: [{ scroll: "down" }],
	});
	expect(done.isError).toBeFalsy();
	expect(await frameShows(h)).toBe(true);
	const { text } = await snapshot(h);
	expect(await frameShows(h)).toBe(true);
	expect(text).toContain('button "Add one"');
	// Its label and its button are the extension's, not the page's.
	expect(text).not.toContain("Stop");
	expect(text).not.toContain("is using this page");
	await frameGone(h);
}

/**
 * M11 of the code review of 0.6.0: Stop takes a real click while the page
 * shows a modal dialog (the frame is inert) and swallows clicks in the
 * capture phase; the page gets no click. The site ends at the first level.
 */
export async function stopBehindADialog(h: Acting): Promise<void> {
	if ((await checkedLevel(h)) !== 4) await chooseLevel(h, 4);
	const { page } = await snapshot(h);
	await frameGone(h);
	try {
		const acting = h
			.call("browser_act", {
				page,
				steps: [{ wait_for: "A text this page never shows" }],
			})
			.then(textOf, (error: unknown) => String(error));
		// Stop's place, found before the dialog makes the frame inert (no hit test there).
		const at = await stopButton(h);
		expect(
			await h.page<boolean>(
				'(() => { const d = document.createElement("dialog"); d.id = "m11"; d.textContent = "A modal dialog"; document.body.append(d); d.showModal(); window.m11Clicks = 0; window.m11Stopper = (e) => { window.m11Clicks++; e.stopPropagation(); }; document.addEventListener("click", window.m11Stopper, true); return d.open && document.querySelector("[data-tab-mcp-frame]").matches(":popover-open"); })()',
			),
		).toBe(true);
		await h.clickPageAt(at.x, at.y);
		expect(await acting).toContain(STOPPED);
		expect(await frameShows(h)).toBe(false);
		expect(await h.page<number>("window.m11Clicks")).toBe(0);
	} finally {
		await h.page(
			'(() => { document.removeEventListener("click", window.m11Stopper, true); const d = document.getElementById("m11"); d?.close(); d?.remove(); return true; })()',
		);
	}
	await until(
		"the first level in the panel",
		() => checkedLevel(h),
		(level) => level === 1,
	);
}

/**
 * M10 of the code review of 0.6.0: the site put at the first level in the
 * panel, or the AI app's cancel, ends a run already in the page within a
 * step: it waits for a text, which shows only after the end, and its
 * scroll does not happen. After a cancel the page takes the next call.
 */
export async function endsARunInThePage(h: Acting): Promise<void> {
	if ((await checkedLevel(h)) !== 4) await chooseLevel(h, 4);
	/** A run in its `wait_for`: the frame is there. */
	const start = async (signal?: AbortSignal) => {
		await h.page(
			'(() => { scrollTo(0, 0); document.getElementById("m10")?.remove(); const tall = document.createElement("div"); tall.id = "m10"; tall.style.height = "4000px"; document.body.append(tall); })()',
		);
		const { page } = await snapshot(h);
		await frameGone(h);
		const acting = h
			.call(
				"browser_act",
				{
					page,
					steps: [{ wait_for: "M10 later text" }, { scroll: "down" }],
				},
				signal === undefined ? {} : { signal },
			)
			.then(textOf, (error: unknown) => String(error));
		await until(
			"the frame",
			() => frameShows(h),
			(shows) => shows,
			5_000,
		);
		return { acting };
	};
	/** The text shows now: a run still in the page would scroll. */
	const doesNotScroll = async () => {
		await h.page(
			'(() => { document.getElementById("m10").textContent = "M10 later text"; })()',
		);
		await Bun.sleep(600);
		expect(await h.page<number>("scrollY")).toBe(0);
	};
	try {
		const off = await start();
		await h.click("#control-level-1");
		expect(await off.acting).toContain(
			"Browser control was switched off on this site",
		);
		await doesNotScroll();
		await chooseLevel(h, 4);
		const cancel = new AbortController();
		const cancelled = await start(cancel.signal);
		cancel.abort(new Error("The AI app cancelled the call."));
		expect(await cancelled.acting).toContain("The AI app cancelled the call.");
		// The cancel is on its way through the relay to the page.
		await Bun.sleep(700);
		await doesNotScroll();
		// Unlike Stop, a cancel leaves the page usable: the next call acts.
		const { page } = await snapshot(h);
		const next = await h.call("browser_act", {
			page,
			steps: [{ scroll: "down" }],
		});
		expect(textOf(next)).toContain("Done: 1 of 1 step.");
	} finally {
		await h.page(
			'(() => { document.getElementById("m10")?.remove(); scrollTo(0, 0); })()',
		);
	}
}

/**
 * After a reload the page key and references from before are refused, and
 * the answer is the new page with its own (finding 2 of iteration 59): in
 * Chrome the browser says that the document is gone, in Firefox the engine
 * finds another key.
 */
export async function refusesOldReferences(h: Acting): Promise<void> {
	const before = await snapshot(h);
	await reloaded(h);
	const click = (from: { page: string; text: string }) =>
		h.call("browser_act", {
			page: from.page,
			steps: [{ click: refOf(from.text, "Add one") }],
		});
	const stale = textOf(await click(before));
	expect(stale).toContain("The page now:");
	const now = /^Page ([a-z0-9]{6}) · /m.exec(stale)?.[1] ?? "";
	expect(now).not.toBe("");
	expect(now).not.toBe(before.page);
	expect((await state(h)).count).toBe(0);
	const done = textOf(await click({ page: now, text: stale }));
	expect(done).toContain("Done: 1 of 1 step.");
	expect((await state(h)).count).toBe(1);
}

/**
 * A hover's menu and an HTML drag and drop on `pages/pointer.html` through
 * the tools: in the extension's own content script, whose wrappers of the
 * page's objects (a `DataTransfer`, events) are Firefox's strictest. The
 * engine's cases (engine-cases.ts) run in a sandbox there, not in a content
 * script. Leaves the tab on `control.html`.
 */
export async function hoversAndDrags(h: Acting): Promise<void> {
	await opened(h, "pointer.html");
	try {
		const { page, text } = await snapshot(h);
		const card =
			/clickable \[draggable\] \[(e\d+)\]:\n\s+- heading "Fix login bug"/.exec(
				text,
			)?.[1];
		expect(card).toBeDefined();
		const done = textOf(
			await h.call("browser_act", {
				page,
				steps: [
					{ hover: refOf(text, "File") },
					{ click: { role: "menuitem", name: "Save as" } },
					{ drag: card, to: { role: "heading", name: "Done" } },
				],
			}),
		);
		expect(done).toContain("Done: 3 of 3 steps.");
		expect(await h.page<unknown>("window.pointerState")).toMatchObject({
			hovered: 1,
			saved: 1,
			moved: [["bug", "done"]],
		});
	} finally {
		await opened(h, "control.html");
	}
}

/** The error `call` (an expression of a promise) ends with in the panel; "": none. */
const errorOf = (h: Pick<Reading, "panel">, call: string) =>
	h.panel<string>(`${call}.then(() => "", (error) => error.message)`);

/**
 * The browser's errors the worker reads by their text (browser-errors.ts),
 * from the browser itself: a page without access (`url`: one the
 * extension may not read), a picture without access to all sites.
 */
export async function browserErrors(
	h: Pick<Reading, "panel">,
	url: string,
): Promise<void> {
	const tab = await h.panel<number>(
		`chrome.tabs.create({ url: ${JSON.stringify(url)}, active: false }).then((t) => t.id)`,
	);
	try {
		await until(
			"the page loaded",
			() => h.panel<string>(`chrome.tabs.get(${tab}).then((t) => t.status)`),
			(status) => status === "complete",
		);
		const page = await errorOf(
			h,
			`chrome.scripting.executeScript({ target: { tabId: ${tab}, frameIds: [0] }, func: () => 1 })`,
		);
		expect(noAccessToPage(page), `no access: "${page}"`).toBe(true);
	} finally {
		await h.panel(`chrome.tabs.remove(${tab}).then(() => true)`);
	}
	const picture = await errorOf(h, "chrome.tabs.captureVisibleTab()");
	expect(wantsAccess(picture), `a picture: "${picture}"`).toBe(true);
}

/** The error for a document gone from its tab (Chrome, whose scripting names documents). */
export async function documentErrors(h: Acting): Promise<void> {
	const run = (target: string) =>
		`chrome.scripting.executeScript({ target: ${target}, func: () => 1 })`;
	const tab = Number((await snapshot(h)).tab);
	const id = await h.panel<string>(
		`${run(`{ tabId: ${tab} }`)}.then(([r]) => r.documentId)`,
	);
	await reloaded(h);
	const gone = await errorOf(
		h,
		run(`{ tabId: ${tab}, documentIds: [${JSON.stringify(id)}] }`),
	);
	expect(documentIsGone(gone), `a document gone: "${gone}"`).toBe(true);
}

/** The page, loaded anew. */
async function reloaded(h: Acting): Promise<void> {
	await h
		.page("(() => { window.beforeReload = true; location.reload(); })()")
		.catch(() => {});
	await until(
		"the page loaded anew",
		() =>
			h
				.page<boolean>(
					'window.beforeReload !== true && document.readyState === "complete"',
				)
				.catch(() => false),
		(fresh) => fresh,
	);
}
