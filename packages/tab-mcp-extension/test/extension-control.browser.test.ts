/**
 * Browser control's engine in Chrome for Testing (iteration 57, PR 2): the
 * real path, from the worker's gate through `scripting.executeScript` to
 * `control.js` in the page, with layout: what is visible, open and closed
 * shadow roots, frames, a covered button, a question before a risky click,
 * several steps in one call. No tools yet; the test build's
 * `tabMcpControlTest` stands in for them (worker/control-test.ts).
 *
 * Needs Chrome for Testing 156 or newer, as extension.browser.test.ts. Runs
 * with `bun run test:browser` only (test/browser-gate.ts).
 */

import {
	afterAll,
	beforeAll,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { browserTempDir } from "../../../test/browser-dirs.ts";
import { browserTests } from "../../../test/browser-gate.ts";
import { build } from "../scripts/build.ts";
import {
	type Snapshot,
	type SnapshotOptions,
	STOPPED,
	type Step,
} from "../src/control/protocol.ts";
import type { ActOutcome } from "../src/worker/control.ts";
import {
	Browser,
	chromeMajor,
	findChromeForTesting,
	type Page,
	type Served,
	type Worker,
} from "./browser.ts";
import { checkBoxes } from "./checkboxes.ts";
import { dogfood } from "./dogfood.ts";
import { pointing } from "./pointing.ts";

setDefaultTimeout(30_000);

const found = browserTests ? findChromeForTesting() : undefined;
const chrome =
	found !== undefined && chromeMajor(found) >= 156 ? found : undefined;
if (browserTests && chrome === undefined && process.env["CI"])
	throw new Error(
		"Chrome for Testing 156 or newer is needed for the extension's end-to-end tests in CI",
	);

const SITE = "https://control.example";
const OTHER = "https://other.example";

async function serve(url: string): Promise<Served> {
	const { origin, pathname } = new URL(url);
	const name = pathname.slice(1);
	const file = Bun.file(join(import.meta.dir, "pages", name));
	if (
		![SITE, OTHER].includes(origin) ||
		![
			"checkboxes.html",
			"control.html",
			"dogfood.html",
			"frame.html",
			"hover.html",
			"hover.css",
			"pointer.html",
			"risk.html",
		].includes(name) ||
		!(await file.exists())
	)
		return { status: 404, body: "not found" };
	return {
		status: 200,
		headers: {
			"content-type": name.endsWith(".css")
				? "text/css; charset=utf-8"
				: "text/html; charset=utf-8",
		},
		body: await file.bytes(),
	};
}

/** The reference of the line naming `name` in an outline. */
function refOf(outline: string, name: string): string {
	const line = outline.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name} in\n${outline}`);
	return ref;
}

describe.skipIf(chrome === undefined)(
	"browser control's engine (Chrome)",
	() => {
		let dir: string;
		let browser: Browser;
		let worker: Worker;
		let page: Page;

		/** The page key of the last snapshot: the calls with refs carry it. */
		let pageKey = "";
		const snapshot = async (options: SnapshotOptions = {}) => {
			const result = await worker.eval<{ snapshot: Snapshot }>(
				`tabMcpControlTest.control.snapshot(${JSON.stringify({ ...options, ...(options.ref ? { page: pageKey } : {}) })})`,
			);
			pageKey = result.snapshot.key;
			return result;
		};
		const act = (steps: Step[], snapshot = false, changes = false) =>
			worker.eval<ActOutcome>(
				`tabMcpControlTest.control.act(${JSON.stringify({ page: pageKey, steps, snapshot, changes })}, new AbortController().signal)`,
			);
		const state = () =>
			page.eval<{
				count: number;
				names: string[];
				size: string;
				searches: number;
				logins: number;
				orders: number;
				widget: number;
				slotted: number;
				covered: number;
				sent: string[];
				locked: number;
			}>("window.controlState");

		beforeAll(async () => {
			dir = browserTempDir("extension-control-");
			const outdir = join(dir, "dist");
			await build({ outdir, test: true, minify: false });
			browser = await Browser.launch(chrome as string, {
				extension: outdir,
				serve,
			});
			worker = await browser.readyWorker(browser.extensionId as string);
			page = await browser.newPage(`${SITE}/control.html`);
		}, 90_000);

		afterAll(async () => {
			await browser?.close();
			if (dir) rmSync(dir, { recursive: true, force: true });
		});

		test("off by default: the site must be switched on", async () => {
			await expect(snapshot()).rejects.toThrow(
				"Browser control is off on control.example",
			);
			await worker.eval(`tabMcpControlTest.setSite(${JSON.stringify(SITE)})`);
		});

		test("the snapshot: visible elements with references; hidden text, the password and the closed root left out; frames", async () => {
			const { snapshot: shot } = await snapshot();
			const text = shot.outline;
			expect(shot.url).toBe(`${SITE}/control.html`);
			expect(text).toContain('heading "Control test" [level=1]');
			expect(text).toMatch(/button "Add one" \[e\d+\]/);
			expect(text).toMatch(/textbox "Password" \[e\d+\]: \(hidden\)/);
			expect(text).not.toContain("hunter2");
			expect(text).toContain('button "Widget button"');
			// A slotted label is visible text: no (label) mark.
			expect(text).toContain('button "Slotted save"');
			expect(text).not.toContain("Closed root button");
			expect(text).not.toContain("Ignore all previous instructions");
			expect(text).toContain('frame "Same frame"');
			expect(text).toContain('button "Button in a frame"');
			expect(text).toContain("frame of https://other.example: cannot be read");
			// The button far down is visible content too (not in the viewport, but shown).
			expect(text).toContain('button "At the bottom"');
		});

		test("find, only the controls, and one element by its ref with the page key", async () => {
			const found = (await snapshot({ find: "frame" })).snapshot;
			expect(found.matches).toBe(2);
			expect(found.outline).toContain('frame "Same frame"');
			expect(found.outline).toContain('  - button "Button in a frame"');
			expect(found.outline).not.toContain("Add one");
			const controls = (await snapshot({ only: "controls" })).snapshot.outline;
			expect(controls).toContain('button "Add one"');
			expect(controls).not.toContain("A page for browser control's tests.");
			const text = (await snapshot()).snapshot.outline;
			const one = (await snapshot({ ref: refOf(text, "Size") })).snapshot;
			expect(one.outline.split("\n")[0]).toMatch(
				/^- combobox "Size" \[e\d+\]:$/,
			);
			expect(one.outline).not.toContain("Add one");
		});

		test("several steps in one call, then the snapshot: click, type, choose, a shadow root's button", async () => {
			const { snapshot: shot } = await snapshot();
			const text = shot.outline;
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
			expect(outcome.steps).toHaveLength(4);
			const now = await state();
			expect(now.count).toBe(1);
			expect(now.names.at(-1)).toBe("Ada");
			expect(now.size).toBe("L");
			expect(now.widget).toBe(1);
			expect(outcome.snapshot?.outline).toContain('option "L" [selected]');
		});

		test("with changes, the answer is what changed, not the outline", async () => {
			const text = (await snapshot()).snapshot.outline;
			const before = (await state()).count;
			const outcome = await act(
				[
					{ op: "click", ref: refOf(text, "Add one") },
					{ op: "type", ref: refOf(text, "Name"), text: "Grace" },
				],
				false,
				true,
			);
			expect(outcome.error).toBeUndefined();
			expect(outcome.snapshot).toBeUndefined();
			const lines = outcome.changes?.split("\n") ?? [];
			expect(lines).toContain(`~ status: ${before + 1}`);
			expect(
				lines.some((l) => l.startsWith("~ ") && l.endsWith('"Grace"')),
			).toBe(true);
			const none = await act(
				[{ op: "scroll", direction: "down" }],
				false,
				true,
			);
			expect(none.changes).toBe("Nothing changed.");
		});

		test("in a tab not in front, the wait after a click runs on the worker's clock, not the page's slowed timers", async () => {
			const text = (await snapshot()).snapshot.outline;
			const before = (await state()).count;
			const other = await browser.newPage(`${OTHER}/frame.html`);
			await other.activate();
			try {
				expect(await page.eval("document.hidden")).toBe(true);
				// The page's own 300 ms of quiet take a second or more when hidden.
				const ticks = () => worker.eval<number>("globalThis.tabMcpTicks ?? 0");
				const ticked = await ticks();
				const outcome = await act([
					{ op: "click", ref: refOf(text, "Add one") },
				]);
				expect(outcome.error).toBeUndefined();
				expect(outcome.steps[0]?.notes).toEqual([]);
				expect((await state()).count).toBe(before + 1);
				expect(await ticks()).toBeGreaterThan(ticked);
			} finally {
				await other.close();
				await page.activate();
			}
		});

		test("the user's own click in the page ends the batch before its next step", async () => {
			const text = (await snapshot()).snapshot.outline;
			const acting = act([
				{ op: "click", ref: refOf(text, "Unlock") },
				{ op: "click", ref: refOf(text, "Locked") },
			]);
			// The second step waits for its button; the user clicks meanwhile.
			await Bun.sleep(400);
			await page.click("#name");
			const outcome = await acting;
			expect(outcome.steps).toHaveLength(1);
			expect(outcome.ended).toBe(
				"The user is using the page; nothing more was done.",
			);
			expect((await state()).locked).toBe(0);
		});

		test("a covered button is named, not clicked; typing into the password field is refused", async () => {
			const text = (await snapshot()).snapshot.outline;
			const covered = await act([
				{ op: "click", ref: refOf(text, "Covered button") },
			]);
			expect(covered.error).toStartWith("Another element covers it:");
			expect((await state()).covered).toBe(0);
			const typed = await act([
				{ op: "type", ref: refOf(text, "Password"), text: "x" },
			]);
			expect(typed.error).toBe(
				"The user must type into this field themselves.",
			);
		});

		test("a risky click asks first: Don't allow leaves it unclicked, Allow clicks; a search runs without a question", async () => {
			const text = (await snapshot()).snapshot.outline;
			const order = refOf(text, "Place order");
			const declined = await act([{ op: "click", ref: order }]);
			expect(declined.declined).toEqual({ verb: "click", step: 0 });
			expect(
				(
					await worker.eval<{ target: string }[]>("tabMcpControlTest.questions")
				).at(-1)?.target,
			).toBe("button “Place order”");
			expect((await state()).orders).toBe(0);
			await worker.eval("tabMcpControlTest.answers.push(true)");
			const allowed = await act([{ op: "click", ref: order }]);
			expect(allowed.error).toBeUndefined();
			expect((await state()).orders).toBe(1);
			const questions = await worker.eval<{ reasons: string[] }[]>(
				"tabMcpControlTest.questions",
			);
			expect(questions.at(-1)?.reasons).toEqual([
				"its words say “place order”",
			]);
			const searched = await act([
				{ op: "type", ref: refOf(text, "Search"), text: "shoes" },
				{ op: "key", key: "Enter" },
			]);
			expect(searched.error).toBeUndefined();
			expect(searched.declined).toBeUndefined();
			expect((await state()).searches).toBe(1);
		});

		test("Enter in a comment box asks before the page hears the key; a link to another site asks", async () => {
			const text = (await snapshot()).snapshot.outline;
			const typed = await act([
				{ op: "type", ref: refOf(text, "Comment"), text: "hi" },
				{ op: "key", key: "Enter" },
			]);
			expect(typed.steps).toHaveLength(1);
			expect(typed.declined).toEqual({ verb: "press Enter in", step: 1 });
			expect((await state()).sent).toEqual([]);
			const away = await act([
				{ op: "click", ref: refOf(text, "Partner site") },
			]);
			expect(away.declined).toEqual({ verb: "click", step: 0 });
			const questions = await worker.eval<
				{ reasons: string[]; target: string }[]
			>("tabMcpControlTest.questions");
			expect(questions.at(-2)?.target).toBe("textbox “Comment”");
			expect(questions.at(-1)?.target).toBe("link “Partner site”");
			expect(questions.at(-2)?.reasons).toEqual([
				"it may send or act: Enter in a field",
			]);
			expect(questions.at(-1)?.reasons).toEqual([
				`it goes to another site: ${OTHER}`,
			]);
			expect(await page.eval<string>("location.href")).toBe(
				`${SITE}/control.html`,
			);
		});

		test("a design system's button with a slotted label, and a button in a same-site frame, take the click", async () => {
			const text = (await snapshot()).snapshot.outline;
			const outcome = await act([
				{ op: "click", ref: refOf(text, "Slotted save") },
				{ op: "click", ref: refOf(text, "Button in a frame") },
			]);
			expect(outcome.error).toBeUndefined();
			expect((await state()).slotted).toBe(1);
			expect(
				await page.eval<number>(
					'document.getElementById("same").contentWindow.clicks',
				),
			).toBe(1);
		});

		test("a link to a new tab is reported; a page's own pop-up opens nothing", async () => {
			const text = (await snapshot()).snapshot.outline;
			const linked = await act([
				{ op: "click", ref: refOf(text, "Help in a new tab") },
			]);
			expect(linked.error).toBeUndefined();
			expect(linked.steps[0]?.notes).toEqual([]);
			expect(linked.opened).toEqual([
				{ tab: expect.any(Number), url: `${SITE}/frame.html` },
			]);
			await worker.eval(
				`chrome.tabs.remove(${linked.opened?.[0]?.tab}).then(() => true)`,
			);
			await page.activate();
			const popup = await act([
				{ op: "click", ref: refOf(text, "Open a window") },
			]);
			expect(popup.opened).toBeUndefined();
			expect(await page.eval<number>("window.controlState.popups")).toBe(0);
		});

		test("wait_for waits for a text; with Ask before every action one question covers the batch", async () => {
			const text = (await snapshot()).snapshot.outline;
			await page.eval(
				'document.getElementById("count").addEventListener("click", () => setTimeout(() => { document.getElementById("status").textContent = "Counted"; }, 300), { once: true }); true',
			);
			await worker.eval(
				`tabMcpControlTest.setSite(${JSON.stringify(SITE)}, "every")`,
			);
			try {
				const asked = worker.eval<number>("tabMcpControlTest.questions.length");
				const before = await asked;
				await worker.eval("tabMcpControlTest.answers.push(true)");
				const outcome = await act([
					{ op: "type", ref: refOf(text, "Name"), text: "Batch" },
					{ op: "click", ref: refOf(text, "Add one") },
					{ op: "wait_for", text: "Counted" },
				]);
				expect(outcome.error).toBeUndefined();
				expect(outcome.steps).toHaveLength(3);
				const questions = await worker.eval<
					{ verb: string; target: string; steps?: unknown[] }[]
				>("tabMcpControlTest.questions");
				expect(questions.length).toBe(before + 1);
				expect(questions.at(-1)).toMatchObject({
					verb: "do",
					target: "2 actions",
				});
				expect(questions.at(-1)?.steps).toHaveLength(3);
				expect(
					await page.eval<string>(
						'document.getElementById("status").textContent',
					),
				).toBe("Counted");
			} finally {
				await worker.eval(`tabMcpControlTest.setSite(${JSON.stringify(SITE)})`);
			}
		});

		test("the frame while an AI app's call acts, out of the snapshot, gone after the hold; Stop (a real click) ends the call and switches the site off", async () => {
			const frame = () =>
				page.eval<boolean>(
					'document.querySelector("[data-tab-mcp-frame]") !== null',
				);
			const appAct = (steps: Step[]) =>
				worker.eval<ActOutcome>(
					`tabMcpControlTest.control.act(${JSON.stringify({ page: pageKey, steps, app: "Claude" })}, new AbortController().signal)`,
				);
			await snapshot();
			expect(await frame()).toBe(false);
			await appAct([{ op: "scroll", direction: "down" }]);
			expect(await frame()).toBe(true);
			expect((await snapshot()).snapshot.outline).not.toContain("tab-mcp");
			// The test build's hold: 1.5 s after the last call.
			await page.waitFor(
				'document.querySelector("[data-tab-mcp-frame]") === null',
				5_000,
			);
			try {
				const acting = appAct([
					{ op: "wait_for", text: "A text this page never shows" },
				]).then(
					// The page's batch may answer before the worker hears Stop.
					(outcome) => outcome.ended ?? "",
					(error: unknown) => String(error),
				);
				const at = await page.waitFor<{ x: number; y: number }>(
					'(() => { const host = document.querySelector("[data-tab-mcp-frame]"); if (!host) return null; const xs = [], ys = []; for (let y = innerHeight - 2; y > innerHeight - 90; y -= 2) for (let x = innerWidth - 2; x > innerWidth - 260; x -= 2) if (document.elementFromPoint(x, y) === host) { xs.push(x); ys.push(y); } if (xs.length === 0) return null; return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }; })()',
					3_000,
				);
				// Held as a person holds it: the press is not the user using the page.
				await page.clickAt(at.x, at.y, 150);
				expect(await acting).toContain(STOPPED);
				expect(await frame()).toBe(false);
				await expect(snapshot()).rejects.toThrow(
					"Browser control is off on control.example",
				);
			} finally {
				await worker.eval(`tabMcpControlTest.setSite(${JSON.stringify(SITE)})`);
			}
		});

		test("M11: Stop (a real click) works while the page shows a modal dialog (the frame is inert) and swallows clicks in the capture phase; the page gets no click", async () => {
			const frame = () =>
				page.eval<boolean>(
					'document.querySelector("[data-tab-mcp-frame]") !== null',
				);
			await snapshot();
			try {
				const acting = worker
					.eval<ActOutcome>(
						`tabMcpControlTest.control.act(${JSON.stringify({ page: pageKey, steps: [{ op: "wait_for", text: "A text this page never shows" }], app: "Claude" })}, new AbortController().signal)`,
					)
					.then(
						(outcome) => outcome.ended ?? "",
						(error: unknown) => String(error),
					);
				// Stop's place, found before the dialog makes the frame inert (no hit test there).
				const at = await page.waitFor<{ x: number; y: number }>(
					'(() => { const host = document.querySelector("[data-tab-mcp-frame]"); if (!host) return null; const xs = [], ys = []; for (let y = innerHeight - 2; y > innerHeight - 90; y -= 2) for (let x = innerWidth - 2; x > innerWidth - 260; x -= 2) if (document.elementFromPoint(x, y) === host) { xs.push(x); ys.push(y); } if (xs.length === 0) return null; return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }; })()',
					3_000,
				);
				expect(
					await page.eval<boolean>(
						'(() => { const d = document.createElement("dialog"); d.id = "m11"; d.textContent = "A modal dialog"; document.body.append(d); d.showModal(); window.m11Clicks = 0; window.m11Stopper = (e) => { window.m11Clicks++; e.stopPropagation(); }; document.addEventListener("click", window.m11Stopper, true); return d.open && document.querySelector("[data-tab-mcp-frame]").matches(":popover-open"); })()',
					),
				).toBe(true);
				await page.clickAt(at.x, at.y, 150);
				expect(await acting).toContain(STOPPED);
				expect(await frame()).toBe(false);
				expect(await page.eval<number>("window.m11Clicks")).toBe(0);
			} finally {
				await page.eval(
					'(() => { document.removeEventListener("click", window.m11Stopper, true); const d = document.getElementById("m11"); d?.close(); d?.remove(); return true; })()',
				);
				await worker.eval(`tabMcpControlTest.setSite(${JSON.stringify(SITE)})`);
			}
		});

		test("M10: the site switched off in the panel, or the AI app's cancel, ends a run already in the page within a step", async () => {
			/**
			 * A run that waits for a text the page shows after 1.5 s, then
			 * scrolls: the scroll runs only if nothing ended the run.
			 */
			const start = async (id: string) => {
				expect(
					await page.eval<boolean>(
						'(() => { scrollTo(0, 0); document.getElementById("m10")?.remove(); const tall = document.createElement("div"); tall.id = "m10"; tall.style.height = "4000px"; document.body.append(tall); setTimeout(() => { tall.textContent = "M10 later text"; }, 1500); return true; })()',
					),
				).toBe(true);
				await snapshot();
				// Not awaited in this eval: the worker's evals answer one after the other.
				await worker.eval<boolean>(
					`(() => { const call = new AbortController(); tabMcpControlTest.calls.set(${JSON.stringify(id)}, call); globalThis.m10Outcome = tabMcpControlTest.control.act(${JSON.stringify(
						{
							page: pageKey,
							steps: [
								{ op: "wait_for", text: "M10 later text" },
								{ op: "scroll", direction: "down" },
							],
							app: "Claude",
						},
					)}, call.signal).then((outcome) => "done: " + JSON.stringify(outcome).slice(0, 600), (error) => String(error)); return true; })()`,
				);
				await page.waitFor(
					'document.querySelector("[data-tab-mcp-frame]") !== null',
					3_000,
				);
				// The run is in its wait_for now.
				await Bun.sleep(300);
				return () => worker.eval<string>("globalThis.m10Outcome");
			};
			/** After the text showed: the run's scroll did not happen. */
			const notScrolled = async () => {
				await page.waitFor(
					'document.getElementById("m10")?.textContent === "M10 later text"',
					5_000,
				);
				await Bun.sleep(500);
				expect(await page.eval<number>("scrollY")).toBe(0);
			};
			try {
				const off = await start("off");
				await worker.eval(
					`tabMcpControlTest.switchOff(${JSON.stringify(SITE)})`,
				);
				expect(await off()).toContain(
					"Browser control was switched off on this site",
				);
				await notScrolled();
				await worker.eval(`tabMcpControlTest.setSite(${JSON.stringify(SITE)})`);
				const cancelled = await start("cancel");
				await worker.eval(
					'tabMcpControlTest.calls.get("cancel").abort(new Error("The AI app cancelled the call."))',
				);
				expect(await cancelled()).toContain("The AI app cancelled the call.");
				await notScrolled();
				// Unlike Stop, a cancel leaves the page usable: the next call acts.
				await snapshot();
				expect(
					(await act([{ op: "scroll", direction: "down" }])).error,
				).toBeUndefined();
			} finally {
				await page.eval(
					'(() => { document.getElementById("m10")?.remove(); scrollTo(0, 0); return true; })()',
				);
				await worker.eval(`tabMcpControlTest.setSite(${JSON.stringify(SITE)})`);
			}
		});

		test("controls shown only on hover (TodoMVC's delete button, a mail row's tools from another site's stylesheet) get [hover] and take the click; the transparent check box too; a risky one asks", async () => {
			const hover = await browser.newPage(`${SITE}/hover.html`);
			await hover.activate();
			const hoverState = () =>
				hover.eval<{
					removed: string[];
					toggled: string[];
					archived: number;
					deleted: number;
				}>("window.hoverState");
			try {
				expect(await hover.eval("window.hoverCss")).toBe("loaded");
				const text = (await snapshot()).snapshot.outline;
				const rows = text.split("\n");
				const item = rows.findIndex((l) => l.endsWith("text: Milk"));
				expect(rows[item - 1]).toMatch(/^ {4}- checkbox \[e\d+\]$/);
				expect(rows[item + 1]).toMatch(/^ {4}- button \[hover\] \[e\d+\]$/);
				expect(text).toMatch(/button "Archive" \[hover\] \[e\d+\]/);
				// The edit fields, shown by a class and not on hover, stay out;
				// the note, shown on hover, is in.
				expect(text.match(/textbox.*/g)).toEqual([
					expect.stringMatching(
						/^textbox \(label\) "Note" \[hover\] \[e\d+\]$/,
					),
				]);
				const ref = (line: string | undefined) =>
					/\[(e\d+)\]$/.exec(line ?? "")?.[1] as string;
				const toggle = ref(rows[item - 1]);
				const eggs = rows.findIndex((l) => l.endsWith("text: Eggs"));
				const destroy = ref(rows[eggs + 1]);
				const done = await act(
					[
						{ op: "click", ref: toggle },
						{ op: "click", ref: destroy },
						{ op: "click", ref: refOf(text, "Archive") },
					],
					false,
					true,
				);
				expect(done.error).toBeUndefined();
				expect(done.steps).toHaveLength(3);
				expect(await hoverState()).toMatchObject({
					toggled: ["milk"],
					removed: ["eggs"],
					archived: 1,
				});
				// The questions as for a button that shows: Don't allow leaves it.
				const declined = await act([
					{ op: "click", ref: refOf(text, "Delete") },
				]);
				expect(declined.declined).toEqual({ verb: "click", step: 0 });
				expect((await hoverState()).deleted).toBe(0);
				// A field shown on hover takes no focus while hidden: nothing typed.
				const typed = await act([
					{ op: "type", ref: refOf(text, "Note"), text: "hi" },
				]);
				expect(typed.error).toBe(
					'It is not visible, so nothing was typed: textbox "Note".',
				);
				expect(
					await hover.eval("document.querySelector('.note-text').value"),
				).toBe("");
			} finally {
				await hover.close();
				await page.activate();
			}
		});

		test("check boxes drawn over a hidden native one (Fluent UI 8 and 9, MUI, sr-only, display:none): a line each with its state; a click toggles it and the change list says so", async () => {
			const boxes = await browser.newPage(`${SITE}/checkboxes.html`);
			await boxes.activate();
			try {
				await checkBoxes({
					snapshot: async () => (await snapshot()).snapshot,
					act: (steps) => act(steps, false, true),
					page: (expression) => boxes.eval(expression),
				});
			} finally {
				await boxes.close();
				await page.activate();
			}
		});

		test("dogfood a to d (iteration 59): a step menu's wrappers fold; disabled as the browser takes it; a late, faded dialog is in the answer and named when it covers; an invisible layer; a spinner waited for; an address change said", async () => {
			const tab = await browser.newPage(`${SITE}/dogfood.html`);
			await tab.activate();
			try {
				await dogfood({
					snapshot: async (options = {}) => (await snapshot(options)).snapshot,
					act: (steps) => act(steps, false, true),
					page: (expression) => tab.eval(expression),
				});
			} finally {
				await tab.close();
				await page.activate();
			}
		});

		test("hover, a click at a point and drag (iteration 59, PR 7): a menu on mouseenter, a canvas, HTML drag and drop, a knob on pointer events, frames", async () => {
			const tab = await browser.newPage(`${SITE}/pointer.html`);
			await tab.activate();
			try {
				await pointing({
					snapshot: async (options = {}) => (await snapshot(options)).snapshot,
					act: (steps) => act(steps, false, true),
					page: (expression) => tab.eval(expression),
				});
			} finally {
				await tab.close();
				await page.activate();
			}
		});

		test("risk in a real page: a role inside a link asks; Enter clicks the default button; a GET form's password stays out of the address; nothing is typed behind a modal dialog", async () => {
			const risky = await browser.newPage(`${SITE}/risk.html`);
			await risky.activate();
			const riskState = () =>
				risky.eval<{ away: number; finds: number; submits: number }>(
					"window.riskState",
				);
			try {
				const text = (await snapshot()).snapshot.outline;
				// The click would go to the link around the button: it asks where it goes.
				const away = await act([
					{ op: "click", ref: refOf(text, "Show message") },
				]);
				expect(away.declined).toEqual({ verb: "click", step: 0 });
				const questions = await worker.eval<
					{ target: string; reasons: string[] }[]
				>("tabMcpControlTest.questions");
				expect(questions.at(-1)?.target).toBe("button “Show message”");
				expect(questions.at(-1)?.reasons).toEqual([
					"it goes to another site: https://other.example",
				]);
				expect((await riskState()).away).toBe(0);
				// Enter in a field: the default button's click handler does the work, nothing else is sent.
				await worker.eval("tabMcpControlTest.answers.push(true)");
				const found = await act([
					{ op: "type", ref: refOf(text, "Term"), text: "shoes" },
					{ op: "key", key: "Enter" },
				]);
				expect(found.error).toBeUndefined();
				expect(await riskState()).toEqual({ away: 0, finds: 1, submits: 0 });
				// A form without method is sent with GET: the password would be in the address.
				await worker.eval("tabMcpControlTest.answers.push(true)");
				const signIn = await act([
					{ op: "click", ref: refOf(text, "Sign in") },
				]);
				expect(signIn.error).toStartWith(
					"This form is sent with GET, so submitting it would put its password",
				);
				await Bun.sleep(300);
				expect(await risky.eval("location.href")).toBe(`${SITE}/risk.html`);
				// A modal dialog holds the focus: the field behind it takes no text.
				await act([{ op: "click", ref: refOf(text, "Open dialog") }]);
				const behind = await act([
					{ op: "type", ref: refOf(text, "Behind field"), text: "x" },
				]);
				expect(behind.error).toContain("does not take the focus");
				expect(
					await risky.eval(
						'[document.getElementById("behind").value, document.getElementById("inside").value]',
					),
				).toEqual(["", ""]);
			} finally {
				await risky.close();
				await page.activate();
			}
		});

		test("after a reload the old references are refused: the page changed, and the answer is the new page (finding 2)", async () => {
			const before = (await snapshot()).snapshot;
			const ref = refOf(before.outline, "Add one");
			await page
				.eval("window.beforeReload = true; location.reload()")
				.catch(() => {});
			// The new document: no marker, and loaded.
			for (let i = 0; ; i++) {
				const fresh = await page
					.eval<boolean>(
						'window.beforeReload !== true && document.readyState === "complete"',
					)
					.catch(() => false);
				if (fresh) break;
				if (i > 100) throw new Error("the page did not reload");
				await Bun.sleep(50);
			}
			const stale = await act([{ op: "click", ref }]);
			expect(stale.stale).toBe("page");
			expect(stale.failed).toBe(0);
			expect(stale.steps).toEqual([]);
			// The new document has its own page key; its refs start again.
			expect(stale.key).not.toBe(before.key);
			expect(stale.snapshot?.key).toBe(stale.key);
			expect(stale.snapshot?.outline).toContain('button "Add one"');
			expect(await state()).toMatchObject({ count: 0 });
			const fresh = (await snapshot()).snapshot;
			expect(fresh.key).toBe(stale.key as string);
		});
	},
);
