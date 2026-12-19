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
import type { Snapshot, Step } from "../src/control/protocol.ts";
import type { ActOutcome } from "../src/worker/control.ts";
import {
	Browser,
	chromeMajor,
	findChromeForTesting,
	type Page,
	type Served,
	type Worker,
} from "./browser.ts";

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
		!["control.html", "frame.html"].includes(name) ||
		!(await file.exists())
	)
		return { status: 404, body: "not found" };
	return {
		status: 200,
		headers: { "content-type": "text/html; charset=utf-8" },
		body: await file.bytes(),
	};
}

/** The reference of the line naming `name` in an outline. */
function refOf(outline: string, name: string): string {
	const line = outline.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[ref=([a-z0-9]{4}\.e\d+)\]/.exec(line ?? "")?.[1];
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

		const snapshot = (options: { ref?: string } = {}) =>
			worker.eval<{ snapshot: Snapshot }>(
				`tabMcpControlTest.control.snapshot(${JSON.stringify(options)})`,
			);
		const act = (steps: Step[], snapshot = false) =>
			worker.eval<ActOutcome>(
				`tabMcpControlTest.control.act(${JSON.stringify({ steps, snapshot })}, new AbortController().signal)`,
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
				covered: number;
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
			expect(text).toMatch(/button "Add one" \[ref=[a-z0-9]{4}\.e\d+\]/);
			expect(text).toMatch(/textbox "Password" \[ref=\S+\]: \(hidden\)/);
			expect(text).not.toContain("hunter2");
			expect(text).toContain('button "Widget button"');
			expect(text).not.toContain("Closed root button");
			expect(text).not.toContain("Ignore all previous instructions");
			expect(text).toContain('frame "Same frame"');
			expect(text).toContain('button "Button in a frame"');
			expect(text).toContain("frame of https://other.example: cannot be read");
			// The button far down is visible content too (not in the viewport, but shown).
			expect(text).toContain('button "At the bottom"');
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
			expect(declined.declined).toEqual({
				verb: "click",
				target: "button “Place order”",
			});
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

		test("after a reload the old references are refused", async () => {
			const text = (await snapshot()).snapshot.outline;
			const ref = refOf(text, "Add one");
			await page.eval("location.reload()").catch(() => {});
			await Bun.sleep(500);
			await expect(act([{ op: "click", ref }])).rejects.toThrow();
			const fresh = (await snapshot()).snapshot.outline;
			expect(refOf(fresh, "Add one")).not.toBe(ref);
		});
	},
);
