/**
 * Browser control's reading part in the test Firefox (iteration 57, PR 3),
 * on every pull request: the levels in the panel and the question on a new
 * site (iteration 61), `browser_snapshot` through the relay to the AI app
 * (the whole result at most 50,000 characters), and `browser_screenshot`,
 * which needs `<all_urls>` ("Allow screenshots" in the call's question,
 * asked for through Firefox's own prompt, DEC-244) or the click on the
 * icon on the page; and the actions (PR 4b): `browser_act`, a
 * risky step's question in the panel, a tab not in front, Stop in the
 * page's frame. The scenarios are Chrome's (extension.browser.test.ts):
 * test/reading.ts and test/acting.ts; the rest of them in Firefox is in
 * firefox-control-full.browser.test.ts, and what the engine does in the
 * page in firefox-engine-smoke.browser.test.ts.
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
import { FIREFOX_ID } from "../scripts/build.ts";
import {
	actsInAHiddenTab,
	actsInThePage,
	asksInThePanel,
	asksOnceForSiteAndSteps,
	browserErrors,
	dragsACapturingSlider,
	focusInAHiddenTab,
	opensANewTab,
	pointsAfterAScreenshot,
	pointsInAFrameAfterAScreenshot,
	stopInTheFrame,
	until,
	worksInAFrame,
} from "./acting.ts";
import { findFirefox } from "./firefox.ts";
import { firefoxActing } from "./firefox-acting.ts";
import {
	clickIcon,
	findPanel,
	SharedFirefox,
	type Stack,
	start,
	useFirefox,
} from "./firefox-e2e.ts";
import {
	answerPermissionPrompt,
	type Side,
	untilPermissionPrompt,
} from "./firefox-signin.ts";
import {
	actsWithoutAsking,
	type NeverAsking,
	offAfterAiAccess,
	offAfterStop,
	outlivesTheWorker,
	shows,
	turnsOn,
} from "./never-asking.ts";
import {
	asksOnANewSite,
	atMostTheLimit,
	chooseLevel,
	firstLevel,
	pictures,
	readsThePage,
	removeInSettings,
} from "./reading.ts";

setDefaultTimeout(30_000);

const firefoxOk = useFirefox(browserTests ? findFirefox() : undefined);
const firefox = new SharedFirefox();
afterAll(() => firefox.close());

describe.skipIf(!firefoxOk)("browser control, reading (Firefox)", () => {
	let stack: Stack;
	const h = () => firefoxActing(stack);

	beforeAll(async () => {
		stack = await start("control.html", {}, firefox);
	}, 90_000);

	afterAll(async () => {
		await stack?.client.close();
		await stack?.stop();
	});

	test("the first level by default with the three tools; a new site asks (Don't allow, Allow once), its steps in the same question; the fourth level chosen in the panel", async () => {
		await firstLevel(h());
		await asksOnANewSite(h());
		await asksOnceForSiteAndSteps(h());
		await chooseLevel(h(), 4);
	});

	test("browser_snapshot: the header, references, what is left out, find, only, ref, max", () =>
		readsThePage(h()));

	test("the whole text result is at most 50,000 characters on a page that reaches the limit", () =>
		atMostTheLimit(h()));

	test("Firefox's errors without access to a page, and to all sites, are those the worker reads", async () => {
		// The test add-on may read every http page: one of its own files.
		const own = await h().panel<string>(
			"chrome.runtime.getURL('manifest.json')",
		);
		await browserErrors(h(), own);
	});

	test("browser_screenshot: asked without access (Don't allow), the icon's click for one page; Allow screenshots in the question and Firefox's prompt, then no question, on a new page too", async () => {
		const page = `${stack.site}/control.html`;
		try {
			await pictures(h(), {
				held: false,
				clickIcon: () => clickIcon(stack),
				newPage: () => stack.tab.navigate(`${page}?${Date.now()}`),
				allowPrompt: async () => {
					const side = stack as unknown as Side;
					const text = await untilPermissionPrompt(side);
					await answerPermissionPrompt(side, true);
					return text;
				},
			});
		} finally {
			// The other scenarios as before: the old grant only, the page anew.
			await stack.panel.eval(
				`browser.permissions.remove({ origins: ["<all_urls>"] }).then(() => true)`,
			);
			await stack.tab.navigate(page);
		}
	});

	test("browser_act: several steps in one call, what changed; a bad step refused", () =>
		actsInThePage(h()));

	test("a risky step asks in the panel: Don't allow does nothing, Allow once runs it", () =>
		asksInThePanel(h()));

	test("in a tab not in front: a submit, Enter, a choice, a click and its settle wait", () =>
		actsInAHiddenTab(h()));

	test("a tab not in front hears where the focus goes: a field's suggestions open there", () =>
		focusInAHiddenTab(h()));

	test("a link to a new tab: Firefox blocks the click's tab, the background opens it once; a page's own pop-up opens nothing", () =>
		opensANewTab(h()));

	test("a frame of another site that draws its grid: read, typed into key by key, its own site asked for; Stop ends both", () =>
		worksInAFrame(h()));

	test("the same frame in a web component's shadow root, and a frame in it", () =>
		worksInAFrame(h(), true));

	test("a slider that captures the pointer: dragged with the pointer beside it", () =>
		dragsACapturingSlider(h()));

	test("Remove in Settings: back at the first level; a call asks again", () =>
		removeInSettings(h()));

	test("Stop in the page's frame (a real click) ends the call and puts the site back at the first level", () =>
		stopInTheFrame(h()));

	// "Never ask (YOLO)" (iteration 61, PR 3), on from here on.
	const yolo = (): NeverAsking => ({
		...h(),
		focusPanel: async () => {
			await stack.panel.eval(
				"browser.windows.getCurrent().then((w) => browser.windows.update(w.id, { focused: true })).then(() => true)",
			);
		},
		restartWorker: async () => {
			await stack.panel.eval(
				"browser.runtime.getBackgroundPage().then((bg) => { bg.e2eMark = true; return true; })",
			);
			// As Firefox does with an idle event page.
			await stack.firefox.evalChrome(
				`WebExtensionPolicy.getByID(${JSON.stringify(FIREFOX_ID)}).extension.terminateBackground({ disableResetIdleForTest: true }).then(() => true)`,
			);
			expect(
				await stack.panel.eval(
					"browser.runtime.getBackgroundPage().then((bg) => bg.e2eMark ?? null)",
				),
			).toBe(null);
		},
	});

	test("Never ask: on through the warning (3 s) and Firefox's prompt, then a site at the first level is read and acted on with no question, a password field refused", async () => {
		await turnsOn({
			...yolo(),
			allowPrompt: async () => {
				const side = stack as unknown as Side;
				const text = await untilPermissionPrompt(side);
				await answerPermissionPrompt(side, true);
				return text;
			},
		});
		await actsWithoutAsking(yolo());
	});

	test("a point read off a screenshot is refused once the page has scrolled, until the next one", () =>
		pointsAfterAScreenshot(yolo()));

	test("a point in a frame of another site too, once the page around it has scrolled", () =>
		pointsInAFrameAfterAScreenshot(yolo()));

	test("Never ask: still on after the event page stopped and started in the same session", () =>
		outlivesTheWorker(yolo()));

	test("Never ask: off after Stop in the page's frame; a call asks again", () =>
		offAfterStop(yolo()));

	test("Never ask: off after AI access off, and once it is on again", async () => {
		await turnsOn(yolo());
		await offAfterAiAccess(yolo());
	});

	test("Never ask: off as soon as the access to all sites is taken away in Firefox", async () => {
		await turnsOn(yolo());
		await stack.panel.eval(
			`browser.permissions.remove({ origins: ["<all_urls>"] }).then(() => true)`,
		);
		await shows(yolo(), false);
	});

	// A temporary add-on does not outlive Firefox itself, so not a restart of
	// Firefox: the add-on started anew, which empties the session's storage
	// too and keeps the rest.
	test("Never ask: off after the add-on started anew (the closest to a restart of Firefox), with AI access on again by itself", async () => {
		await turnsOn({
			...yolo(),
			allowPrompt: async () => {
				const side = stack as unknown as Side;
				const text = await untilPermissionPrompt(side);
				await answerPermissionPrompt(side, true);
				return text;
			},
		});
		const old = stack.panel.context;
		await stack.firefox.installExtension(stack.outdir);
		await until(
			"the panel anew",
			async () => (await findPanel(stack.firefox)).context,
			(context) => context !== old,
		);
		stack.panel = await findPanel(stack.firefox);
		await stack.panel.waitFor(
			`document.getElementById("state")?.dataset.state === "on"`,
			15_000,
		);
		await shows(yolo(), false);
		// What it needs is all there: only the switch itself went.
		expect(
			await stack.panel.eval(
				`browser.permissions.contains({ origins: ["<all_urls>"] })`,
			),
		).toBe(true);
	});
});
