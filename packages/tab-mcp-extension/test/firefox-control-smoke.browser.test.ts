/**
 * Browser control's engine in the test Firefox (iteration 57, PR 2), on
 * every pull request: Firefox cannot name a document in
 * `scripting.executeScript`, sees the page through its wrappers, and must
 * still read and act as Chrome does: off by default, the snapshot with
 * what is hidden left out, several steps in one call, a covered button,
 * one question. The test build's `tabMcpControlTest` stands in for the
 * tools (worker/control-test.ts).
 *
 * Runs with `bun run test:browser` only (test/browser-gate.ts).
 */

import {
	afterAll,
	beforeAll,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { browserTests } from "../../../test/browser-gate.ts";
import { type Snapshot, STOPPED, type Step } from "../src/control/protocol.ts";
import type { ActOutcome } from "../src/worker/control.ts";
import { checkBoxes } from "./checkboxes.ts";
import { dogfood } from "./dogfood.ts";
import { findFirefox } from "./firefox.ts";
import { SharedFirefox, type Stack, start, useFirefox } from "./firefox-e2e.ts";
import { pointing } from "./pointing.ts";

setDefaultTimeout(30_000);

const firefoxOk = useFirefox(browserTests ? findFirefox() : undefined);
const firefox = new SharedFirefox();
afterAll(() => firefox.close());

/** The reference of the line naming `name` in an outline. */
function refOf(outline: string, name: string): string {
	const line = outline.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name} in\n${outline}`);
	return ref;
}

describe.skipIf(!firefoxOk)("browser control's engine (Firefox)", () => {
	let stack: Stack;

	/** `expression` on the background page's `tabMcpControlTest` as `t`, awaited. */
	const inControl = <T>(expression: string) =>
		stack.panel.eval<T>(
			`browser.runtime.getBackgroundPage().then((bg) => { const t = bg.tabMcpControlTest; return ${expression}; }).then((r) => JSON.parse(JSON.stringify(r ?? null)))`,
		);
	/** The page key of the last snapshot: the calls with refs carry it. */
	let pageKey = "";
	const snapshot = async () => {
		const result = await inControl<{ snapshot: Snapshot }>(
			"t.control.snapshot({})",
		);
		pageKey = result.snapshot.key;
		return result;
	};
	const act = (steps: Step[], withSnapshot = false, changes = false) =>
		inControl<ActOutcome>(
			`t.control.act(${JSON.stringify({ page: pageKey, steps, snapshot: withSnapshot, changes })}, new AbortController().signal)`,
		);
	const state = () =>
		stack.tab.eval<{
			count: number;
			names: string[];
			size: string;
			searches: number;
			orders: number;
			widget: number;
			covered: number;
			slotted: number;
			sent: string[];
		}>("window.controlState");

	beforeAll(async () => {
		stack = await start("control.html", {}, firefox);
	}, 90_000);

	afterAll(async () => {
		await stack?.client.close();
		await stack?.stop();
	});

	test("off by default; switched on, the snapshot leaves out what is hidden and reads the frames", async () => {
		await expect(snapshot()).rejects.toThrow(
			"Browser control is off on localhost",
		);
		await inControl(`t.setSite(${JSON.stringify(stack.site)})`);
		const text = (await snapshot()).snapshot.outline;
		expect(text).toMatch(/button "Add one" \[e\d+\]/);
		expect(text).toMatch(/textbox "Password" \[e\d+\]: \(hidden\)/);
		expect(text).not.toContain("hunter2");
		expect(text).toContain('button "Widget button"');
		expect(text).not.toContain("Closed root button");
		expect(text).not.toContain("Ignore all previous instructions");
		expect(text).toContain('button "Button in a frame"');
		expect(text).toMatch(/frame of http:\/\/127\.0\.0\.1:\d+: cannot be read/);
	});

	test("several steps in one call; a covered button named; a risky click asks, and runs after Allow", async () => {
		const text = (await snapshot()).snapshot.outline;
		const outcome = await act(
			[
				{ op: "click", ref: refOf(text, "Add one") },
				{ op: "type", ref: refOf(text, "Name"), text: "Ada" },
				{ op: "select", ref: refOf(text, "Size"), values: ["L"] },
				{ op: "click", ref: refOf(text, "Widget button") },
			],
			true,
		);
		expect(outcome.error).toBeUndefined();
		expect(outcome.snapshot?.outline).toContain('option "L" [selected]');
		const now = await state();
		expect([now.count, now.names.at(-1), now.size, now.widget]).toEqual([
			1,
			"Ada",
			"L",
			1,
		]);
		const covered = await act([
			{ op: "click", ref: refOf(text, "Covered button") },
		]);
		expect(covered.error).toStartWith("Another element covers it:");
		const order = refOf(text, "Place order");
		expect((await act([{ op: "click", ref: order }])).declined?.verb).toBe(
			"click",
		);
		expect((await state()).orders).toBe(0);
		await inControl("t.answers.push(true)");
		expect((await act([{ op: "click", ref: order }])).error).toBeUndefined();
		expect((await state()).orders).toBe(1);
	});

	test("keys: Enter in a comment box asks before the page hears it; a search submits without a question; a slotted label's button takes the click", async () => {
		const text = (await snapshot()).snapshot.outline;
		const typed = await act([
			{ op: "type", ref: refOf(text, "Comment"), text: "hi" },
			{ op: "key", key: "Enter" },
		]);
		expect(typed.declined?.verb).toBe("press Enter in");
		expect((await state()).sent).toEqual([]);
		const searched = await act([
			{ op: "type", ref: refOf(text, "Search"), text: "shoes", submit: true },
		]);
		expect(searched.error).toBeUndefined();
		expect(searched.declined).toBeUndefined();
		const slotted = await act([
			{ op: "click", ref: refOf(text, "Slotted save") },
		]);
		expect(slotted.error).toBeUndefined();
		const now = await state();
		expect([now.searches, now.slotted]).toEqual([1, 1]);
	});

	test("a link to a new tab: Firefox blocks the click's tab, the worker opens it; a page's own pop-up opens nothing", async () => {
		const text = (await snapshot()).snapshot.outline;
		const linked = await act([
			{ op: "click", ref: refOf(text, "Help in a new tab") },
		]);
		expect(linked.error).toBeUndefined();
		expect(linked.opened).toEqual([
			{ tab: expect.any(Number), url: `${stack.site}/frame.html` },
		]);
		const site = await stack.panel.eval<number>(
			`browser.tabs.remove(${linked.opened?.[0]?.tab}).then(() => browser.tabs.query({})).then((all) => { const site = all.find((t) => t.url?.startsWith(${JSON.stringify(stack.site)})); return browser.tabs.update(site.id, { active: true }).then(() => site.id); })`,
		);
		expect(site).toEqual(expect.any(Number));
		const popup = await act([
			{ op: "click", ref: refOf(text, "Open a window") },
		]);
		expect(popup.opened).toBeUndefined();
		expect(await stack.tab.eval<number>("window.controlState.popups")).toBe(0);
	});

	test("the frame while an AI app's call acts; Stop (a real click) ends the call and switches the site off", async () => {
		await snapshot();
		const acting = inControl<ActOutcome>(
			`t.control.act(${JSON.stringify({ page: pageKey, steps: [{ op: "wait_for", text: "A text this page never shows" }], app: "Claude" })}, new AbortController().signal)`,
		).then(
			// The page's batch may answer before the background hears Stop.
			(outcome) => outcome.ended ?? "",
			(error: unknown) => String(error),
		);
		try {
			let at: { x: number; y: number } | null = null;
			for (let i = 0; i < 30 && at === null; i++) {
				at = await stack.tab.eval<{ x: number; y: number } | null>(
					'(() => { const host = document.querySelector("[data-tab-mcp-frame]"); if (!host) return null; const xs = [], ys = []; for (let y = innerHeight - 2; y > innerHeight - 90; y -= 2) for (let x = innerWidth - 2; x > innerWidth - 260; x -= 2) if (document.elementFromPoint(x, y) === host) { xs.push(x); ys.push(y); } if (xs.length === 0) return null; return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }; })()',
				);
				if (at === null) await Bun.sleep(100);
			}
			if (at === null) throw new Error("no frame with Stop in the page");
			await stack.tab.clickAt(at.x, at.y);
			expect(await acting).toContain(STOPPED);
			await expect(snapshot()).rejects.toThrow("Browser control is off on");
		} finally {
			await inControl(`t.setSite(${JSON.stringify(stack.site)})`);
		}
	});

	test("in a tab not in front, the wait after a click runs on the background's clock", async () => {
		const text = (await snapshot()).snapshot.outline;
		const before = (await state()).count;
		const tabs = await stack.panel.eval<{ site: number; other: number }>(
			`browser.tabs.query({}).then(async (all) => { const site = all.find((t) => t.url?.startsWith(${JSON.stringify(stack.site)})); const other = await browser.tabs.create({ windowId: site.windowId, url: "about:blank", active: true }); return { site: site.id, other: other.id }; })`,
		);
		try {
			await Bun.sleep(300);
			expect(await stack.tab.eval("document.hidden")).toBe(true);
			const ticked = await inControl<number>("bg.tabMcpTicks ?? 0");
			const outcome = await act([{ op: "click", ref: refOf(text, "Add one") }]);
			expect(outcome.error).toBeUndefined();
			expect(outcome.steps[0]?.notes).toEqual([]);
			expect((await state()).count).toBe(before + 1);
			expect(await inControl<number>("bg.tabMcpTicks ?? 0")).toBeGreaterThan(
				ticked,
			);
		} finally {
			await stack.panel.eval(
				`browser.tabs.remove(${tabs.other}).then(() => browser.tabs.update(${tabs.site}, { active: true })).then(() => true)`,
			);
		}
	});

	test("controls shown only on hover get [hover] and take the click (a same-site rule, another site's stylesheet); the transparent check box too", async () => {
		// The stylesheet from 127.0.0.1: another origin, whose rules the page cannot read.
		const other = stack.site.replace("localhost", "127.0.0.1");
		await stack.tab.navigate(`${stack.site}/hover.html?css=${other}`);
		try {
			expect(await stack.tab.eval("window.hoverCss")).toBe("loaded");
			const text = (await snapshot()).snapshot.outline;
			const rows = text.split("\n");
			const milk = rows.findIndex((l) => l.endsWith("text: Milk"));
			const eggs = rows.findIndex((l) => l.endsWith("text: Eggs"));
			const ref = (line: string | undefined) =>
				/^ {4}- (?:checkbox|button \[hover\]) \[(e\d+)\]$/.exec(
					line ?? "",
				)?.[1];
			const toggle = ref(rows[milk - 1]);
			const destroy = ref(rows[eggs + 1]);
			expect([toggle, destroy]).toEqual([
				expect.stringMatching(/^e\d+$/),
				expect.stringMatching(/^e\d+$/),
			]);
			expect(text).toMatch(/button "Archive" \[hover\] \[e\d+\]/);
			const done = await act([
				{ op: "click", ref: toggle as string },
				{ op: "click", ref: destroy as string },
				{ op: "click", ref: refOf(text, "Archive") },
			]);
			expect(done.error).toBeUndefined();
			expect(
				await stack.tab.eval<{
					removed: string[];
					toggled: string[];
					archived: number;
				}>("window.hoverState"),
			).toMatchObject({ toggled: ["milk"], removed: ["eggs"], archived: 1 });
		} finally {
			await stack.tab.navigate(`${stack.site}/control.html`);
		}
	});

	test("dogfood a to d (iteration 59): a step menu's wrappers fold; disabled as the browser takes it; a late, faded dialog is in the answer and named when it covers; an invisible layer; a spinner waited for; an address change said", async () => {
		await stack.tab.navigate(`${stack.site}/dogfood.html`);
		try {
			await dogfood({
				snapshot: async (options = {}) => {
					const result = await inControl<{ snapshot: Snapshot }>(
						`t.control.snapshot(${JSON.stringify(options)})`,
					);
					pageKey = result.snapshot.key;
					return result.snapshot;
				},
				act: (steps) => act(steps, false, true),
				page: (expression) => stack.tab.eval(expression),
			});
		} finally {
			await stack.tab.navigate(`${stack.site}/control.html`);
		}
	});

	test("hover, a click at a point and drag (iteration 59, PR 7): a menu on mouseenter, a canvas, HTML drag and drop, a knob on pointer events, frames", async () => {
		await stack.tab.navigate(`${stack.site}/pointer.html`);
		try {
			await pointing({
				snapshot: async (options = {}) => {
					const result = await inControl<{ snapshot: Snapshot }>(
						`t.control.snapshot(${JSON.stringify(options)})`,
					);
					pageKey = result.snapshot.key;
					return result.snapshot;
				},
				act: (steps) => act(steps, false, true),
				page: (expression) => stack.tab.eval(expression),
			});
		} finally {
			await stack.tab.navigate(`${stack.site}/control.html`);
		}
	});

	test("check boxes drawn over a hidden native one (Fluent UI 8 and 9, MUI, sr-only, display:none): a line each with its state; a click toggles it and the change list says so", async () => {
		await stack.tab.navigate(`${stack.site}/checkboxes.html`);
		try {
			await checkBoxes({
				snapshot: async () => (await snapshot()).snapshot,
				act: (steps) => act(steps, false, true),
				page: (expression) => stack.tab.eval(expression),
			});
		} finally {
			await stack.tab.navigate(`${stack.site}/control.html`);
		}
	});
});
