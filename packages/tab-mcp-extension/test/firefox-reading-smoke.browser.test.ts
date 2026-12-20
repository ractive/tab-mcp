/**
 * Browser control's reading part in the test Firefox (iteration 57, PR 3),
 * on every pull request: the switch in the panel, `browser_snapshot`
 * through the relay to the AI app (the whole result at most 50,000
 * characters), and `browser_screenshot`, which needs the click on the icon
 * (`activeTab`) as in Chrome. The scenarios are Chrome's
 * (extension.browser.test.ts): test/reading.ts.
 *
 * Runs with `bun run test:browser` only (test/browser-gate.ts).
 */

import {
	afterAll,
	beforeAll,
	describe,
	setDefaultTimeout,
	test,
} from "bun:test";
import { browserTests } from "../../../test/browser-gate.ts";
import { findFirefox } from "./firefox.ts";
import {
	call,
	clickIcon,
	SharedFirefox,
	type Stack,
	start,
	toolNames,
	useFirefox,
} from "./firefox-e2e.ts";
import {
	atMostTheLimit,
	offByDefault,
	pictures,
	type Reading,
	readsThePage,
	removeInSettings,
	switchOn,
} from "./reading.ts";

setDefaultTimeout(30_000);

const firefoxOk = useFirefox(browserTests ? findFirefox() : undefined);
const firefox = new SharedFirefox();
afterAll(() => firefox.close());

describe.skipIf(!firefoxOk)("browser control, reading (Firefox)", () => {
	let stack: Stack;
	const h = (): Reading => {
		const port = new URL(stack.site).port;
		return {
			site: stack.site,
			// Firefox's pages are on localhost; 127.0.0.1 is the other origin.
			other: `http://127.0.0.1:${port}`,
			firefox: true,
			call: (name, args) => call(stack, name, args),
			toolNames: () => toolNames(stack),
			panel: (expression) => stack.panel.eval(expression),
			click: (selector) => stack.panel.click(selector),
			page: (expression) => stack.tab.eval(expression),
		};
	};

	beforeAll(async () => {
		stack = await start("control.html", {}, firefox);
	}, 90_000);

	afterAll(async () => {
		await stack?.client.close();
		await stack?.stop();
	});

	test("off by default; switched on in the panel, the two tools come", async () => {
		await offByDefault(h());
		await switchOn(h());
	});

	test("browser_snapshot: the header, references, what is left out, find, only, ref, max", () =>
		readsThePage(h()));

	test("the whole text result is at most 50,000 characters on a page that reaches the limit", () =>
		atMostTheLimit(h()));

	test("browser_screenshot: refused before the click on the icon, a JPEG after it", () =>
		pictures(h(), () => clickIcon(stack), false));

	test("Remove in Settings: off for the site; a call hears why", () =>
		removeInSettings(h()));
});
