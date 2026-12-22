/**
 * Browser control's engine in a real page of Chrome for Testing: the suite
 * engine-cases.ts, with `control.js` in an isolated world of the page and
 * no extension (engine-page.ts). Firefox runs the same one
 * (firefox-engine-smoke.browser.test.ts).
 *
 * Runs with `bun run test:browser` only (test/browser-gate.ts).
 */

import { afterAll, beforeAll, describe, setDefaultTimeout } from "bun:test";
import { join } from "node:path";
import { browserTests } from "../../../test/browser-gate.ts";
import {
	Browser,
	chromeMajor,
	findChromeForTesting,
	type Page,
	type Served,
} from "./browser.ts";
import { engineCases } from "./engine-cases.ts";
import { EnginePage, engineScript } from "./engine-page.ts";

setDefaultTimeout(30_000);

const found = browserTests ? findChromeForTesting() : undefined;
const chrome =
	found !== undefined && chromeMajor(found) >= 156 ? found : undefined;
if (browserTests && chrome === undefined && process.env["CI"])
	throw new Error(
		"Chrome for Testing 156 or newer is needed for the engine's tests in CI",
	);

const SITE = "https://control.example";
const OTHER = "https://other.example";

/** The test pages, on both origins. */
async function serve(url: string): Promise<Served> {
	const { origin, pathname } = new URL(url);
	const name = pathname.slice(1);
	const file = Bun.file(join(import.meta.dir, "pages", name));
	if (
		![SITE, OTHER].includes(origin) ||
		!/^[a-z]+\.(html|css)$/.test(name) ||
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

/** The engine's world in the page's document as it is now; the same one until the next load. */
async function worldOf(page: Page) {
	const { executionContextId } = (await page.send("Page.createIsolatedWorld", {
		frameId: page.targetId,
		worldName: "tab-mcp-engine",
	})) as { executionContextId: number };
	return { sessionId: page.sessionId, contextId: executionContextId };
}

describe.skipIf(chrome === undefined)(
	"browser control's engine in a page (Chrome)",
	() => {
		let browser: Browser;
		let engine: EnginePage;

		beforeAll(async () => {
			const script = await engineScript(false);
			browser = await Browser.launch(chrome as string, { serve });
			const page = await browser.newPage(`${SITE}/plain.html`);
			let world = await worldOf(page);
			engine = new EnginePage(
				{
					site: SITE,
					other: OTHER,
					goto: async (url) => {
						await page.goto(url);
						world = await worldOf(page);
					},
					page: (expression) => page.eval(expression),
					world: (expression) => page.eval(expression, world),
					click: (selector) => page.click(selector),
					tab: async (back) => {
						for (const type of ["rawKeyDown", "keyUp"])
							await page.send("Input.dispatchKeyEvent", {
								type,
								key: "Tab",
								code: "Tab",
								windowsVirtualKeyCode: 9,
								modifiers: back ? 8 : 0,
							});
					},
				},
				script,
			);
		}, 60_000);

		afterAll(() => browser?.close());

		engineCases(() => engine);
	},
);
