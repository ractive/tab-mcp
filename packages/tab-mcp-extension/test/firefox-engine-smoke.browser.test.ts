/**
 * Browser control's engine in a real page of the test Firefox, on every
 * pull request: the suite engine-cases.ts, as Chrome runs it
 * (engine.browser.test.ts), with `control.js` in a sandbox of the page and
 * no extension (engine-page.ts). The sandbox sees the page through
 * Firefox's wrappers, as a content script does.
 *
 * Runs with `bun run test:browser` only (test/browser-gate.ts).
 */

import { afterAll, beforeAll, describe, setDefaultTimeout } from "bun:test";
import { browserTests } from "../../../test/browser-gate.ts";
import { engineCases } from "./engine-cases.ts";
import { EnginePage, engineScript } from "./engine-page.ts";
import { Firefox, findFirefox, firefoxMajor } from "./firefox.ts";
import { serve } from "./serve-pages.ts";

setDefaultTimeout(30_000);

const found = browserTests ? findFirefox() : undefined;
const binary =
	found !== undefined && firefoxMajor(found) >= 140 ? found : undefined;
if (browserTests && binary === undefined && process.env["CI"])
	throw new Error(
		"Firefox 140 or newer is needed for the engine's tests in CI",
	);

describe.skipIf(binary === undefined)(
	"browser control's engine in a page (Firefox)",
	() => {
		let firefox: Firefox;
		let server: ReturnType<typeof serve>;
		let engine: EnginePage;

		beforeAll(async () => {
			const script = await engineScript(true);
			server = serve();
			firefox = await Firefox.launch(binary as string);
			const site = `http://localhost:${server.port}`;
			const tab = await firefox.newTab(`${site}/plain.html`);
			engine = new EnginePage(
				{
					site,
					other: `http://127.0.0.1:${server.port}`,
					goto: (url) => tab.navigate(url),
					page: (expression) => tab.eval(expression),
					world: (expression) => tab.eval(expression, "tab-mcp-engine"),
					click: (selector) => tab.click(selector),
					tab: (back) => tab.pressTab(back),
				},
				script,
			);
		}, 60_000);

		afterAll(async () => {
			await firefox?.close();
			server?.stop(true);
		});

		engineCases(() => engine);
	},
);
