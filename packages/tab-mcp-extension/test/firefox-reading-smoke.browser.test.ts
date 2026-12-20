/**
 * Browser control's reading part in the test Firefox (iteration 57, PR 3),
 * on every pull request: the switch in the panel, `browser_snapshot`
 * through the relay to the AI app (the whole result at most 50,000
 * characters), and `browser_screenshot`, which needs the click on the icon
 * (`activeTab`) as in Chrome; and the actions (PR 4b): `browser_act`, a
 * risky step's question in the panel, a tab not in front, Stop in the
 * page's frame. The scenarios are Chrome's (extension.browser.test.ts):
 * test/reading.ts and test/acting.ts.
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
import {
	type Acting,
	actsInAHiddenTab,
	actsInThePage,
	asksInThePanel,
	stopInTheFrame,
} from "./acting.ts";
import { findFirefox } from "./firefox.ts";
import {
	answerInPanel,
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
	const h = (): Acting => {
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
			answer: (answer) => answerInPanel(stack, answer),
			hide: async () => {
				const tabs = await stack.panel.eval<{ site: number; other: number }>(
					`browser.tabs.query({}).then(async (all) => { const site = all.find((t) => t.url?.startsWith(${JSON.stringify(stack.site)})); const other = await browser.tabs.create({ windowId: site.windowId, url: "about:blank", active: true }); return { site: site.id, other: other.id }; })`,
				);
				return async () => {
					await stack.panel.eval(
						`browser.tabs.remove(${tabs.other}).then(() => browser.tabs.update(${tabs.site}, { active: true })).then(() => true)`,
					);
				};
			},
			clickPageAt: (x, y) => stack.tab.clickAt(x, y),
		};
	};

	beforeAll(async () => {
		stack = await start("control.html", {}, firefox);
	}, 90_000);

	afterAll(async () => {
		await stack?.client.close();
		await stack?.stop();
	});

	test("off by default; switched on in the panel, the three tools come", async () => {
		await offByDefault(h());
		await switchOn(h());
	});

	test("browser_snapshot: the header, references, what is left out, find, only, ref, max", () =>
		readsThePage(h()));

	test("the whole text result is at most 50,000 characters on a page that reaches the limit", () =>
		atMostTheLimit(h()));

	test("browser_screenshot: refused before the click on the icon, a JPEG after it", () =>
		pictures(h(), () => clickIcon(stack), false));

	test("browser_act: several steps in one call, what changed; a bad step refused", () =>
		actsInThePage(h()));

	test("a risky step asks in the panel: Don't allow does nothing, Allow once runs it", () =>
		asksInThePanel(h()));

	test("in a tab not in front: a submit, Enter, a choice, a click and its settle wait", () =>
		actsInAHiddenTab(h()));

	test("Remove in Settings: off for the site; a call hears why", () =>
		removeInSettings(h()));

	test("Stop in the page's frame (a real click) ends the call and switches the site off", () =>
		stopInTheFrame(h()));
});
