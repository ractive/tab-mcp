/**
 * End to end, filling in the code on the relay's pairing page (DEC-203): the
 * test build in Chrome for Testing, connected to a relay in this process,
 * and an AI app (the MCP SDK's client) whose `/authorize` page opens in that
 * Chrome (`oauth.ts`). The pages come from the network (the relay, a
 * look-alike on another port of 127.0.0.1, the AI app's callback), not
 * through the DevTools Protocol: the form posts with a body.
 *
 * The test build has host access to every site at install, so the pairing
 * page's script is registered at once. Chrome's prompt for access to the
 * relay's site alone ("Fill in the code for me") cannot be answered from
 * here and is not tested end to end.
 *
 * Needs Chrome for Testing 156 or newer, as `extension.browser.test.ts`.
 */

import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { browserTempDir } from "../../../test/browser-dirs.ts";
import { browserTests } from "../../../test/browser-gate.ts";
import { step } from "../../../test/step.ts";
import { build } from "../scripts/build.ts";
import {
	Browser,
	chromeMajor,
	findChromeForTesting,
	type Page,
} from "./browser.ts";
import {
	ALWAYS_CLIENT_NAME,
	authorizeUrl,
	CLIENT_NAME,
	type OAuthStack,
	startOAuth,
	toolsAfter,
} from "./oauth.ts";

setDefaultTimeout(60_000);

const found = browserTests ? findChromeForTesting() : undefined;
const chrome =
	found !== undefined && chromeMajor(found) >= 156 ? found : undefined;
if (browserTests && chrome === undefined && process.env["CI"])
	throw new Error(
		"Chrome for Testing 156 or newer is needed for the extension's end-to-end tests in CI",
	);

interface Stack {
	oauth: OAuthStack;
	browser: Browser;
	panel: Page;
	address: string;
	stop(): Promise<void>;
}

/** The test build in one Chrome for the file, made once. */
let shared:
	| Promise<{ browser: Browser; extension: string; dir: string }>
	| undefined;
/** A test had it: the next one gets the extension anew. */
let used = false;
let launches = 0;

afterAll(async () => {
	const done = await shared?.catch(() => undefined);
	await done?.browser.close();
	if (done) rmSync(done.dir, { recursive: true, force: true });
	if (launches > 0)
		console.log(
			`fill.browser.test.ts: ${launches} Chrome launch${launches === 1 ? "" : "es"}`,
		);
});

/** Starts so far, to say which one found its Chrome gone. */
let starts = 0;

/**
 * The file's Chrome, ready for the next test: the extension as just
 * installed. One that is gone (a crash, or Bun killing a timed-out test's
 * processes) or whose reinstall failed is closed and launched again, and
 * the log says so: one failure no longer takes the rest of the file down.
 */
async function ready(): Promise<{ browser: Browser; extension: string }> {
	starts++;
	shared ??= (async () => {
		const dir = browserTempDir("fill-build-");
		const extension = join(dir, "dist");
		await build({ outdir: extension, test: true, minify: false });
		launches++;
		const browser = await Browser.launch(chrome as string, { extension });
		return { browser, extension, dir };
	})();
	const current = await shared;
	let why: string | undefined;
	if (!current.browser.running || current.browser.closed)
		why = `it was gone (${current.browser.ended})`;
	else if (used)
		try {
			await current.browser.reinstall(current.extension);
		} catch (error) {
			why = `its reinstall failed: ${error instanceof Error ? error.message : error}`;
		}
	used = true;
	if (why === undefined) return current;
	console.log(
		`fill.browser.test.ts: relaunched Chrome at start ${starts}: ${why}`,
	);
	await current.browser.close();
	launches++;
	const again = {
		...current,
		browser: await Browser.launch(chrome as string, {
			extension: current.extension,
		}),
	};
	shared = Promise.resolve(again);
	return again;
}

/**
 * A start for one test: the extension as just installed in the file's
 * Chrome, a relay with its OAuth sign-in of this test's own, a new tab and
 * every other tab closed, the panel open, set to the relay and connected.
 * `stop()` ends the relay; the Chrome stays for the next test.
 */
async function start(): Promise<Stack> {
	const oauth = await startOAuth("tab-mcp-extension");
	// Once however often it is called.
	let stopped: Promise<void> | undefined;
	const stop = () => (stopped ??= oauth.stop());
	try {
		const { browser } = await ready();
		const tab = await browser.newPage(oauth.blank);
		await browser.closeTabsBut(tab);
		await browser.clickIcon(tab);
		const id = browser.extensionId;
		const panel = await browser.attach(
			(
				await browser.waitForTarget(
					(t) => t.url === `chrome-extension://${id}/sidepanel/index.html`,
				)
			).targetId,
		);
		await panel.waitFor(`document.getElementById("relay").value !== ""`);
		// Not clicked while Chrome has yet to size the panel (0×0): lost.
		await panel.waitFor(`innerWidth > 0 && innerHeight > 0`);
		const relay = oauth.relay.url;
		await panel.eval(`document.querySelector("details.settings").open = true`);
		await panel.eval(`(() => {
			document.getElementById("relay").value = ${JSON.stringify(relay)};
			document.getElementById("relay-form").requestSubmit();
			document.getElementById("relay").value = "";
		})()`);
		await panel.waitFor(
			`document.getElementById("relay").value === ${JSON.stringify(relay)}`,
		);
		await panel.click("#connect");
		const address = await panel.waitFor<string>(
			`document.getElementById("address").textContent`,
			15_000,
		);
		return { oauth, browser, panel, address, stop };
	} catch (error) {
		await stop();
		throw error;
	}
}

/** The panel's question cards, as text. */
const questions = (stack: Stack) =>
	stack.panel.eval<string[]>(
		`[...document.querySelectorAll("[data-question]")].map((c) => c.textContent)`,
	);

const questionCount = (n: number) =>
	`document.querySelectorAll("[data-question]").length === ${n}`;

/** The buttons of the newest question card. */
const questionButtons = (stack: Stack) =>
	stack.panel.eval<string[]>(
		`[...([...document.querySelectorAll("[data-question]")].at(-1)?.querySelectorAll("button") ?? [])].map((b) => b.textContent)`,
	);

/** The hosts under "Filled in without asking for:". */
const alwaysHosts = (stack: Stack) =>
	stack.panel.eval<string[]>(
		`[...document.querySelectorAll("#fill-always-list .always-host")].map((e) => e.textContent)`,
	);

/** A sign-in page of the AI app on a public name, the one "Always allow" is for. */
const alwaysPage = (stack: Stack) =>
	authorizeUrl(stack.oauth, stack.address, stack.oauth.alwaysClientId);

/** Answer the newest question in the side panel. */
async function answer(
	stack: Stack,
	value: "allow" | "deny" | "site",
): Promise<void> {
	// Allow counts only once the panel has been focused a while.
	await stack.panel.send("Emulation.setFocusEmulationEnabled", {
		enabled: true,
	});
	const selector = `[...document.querySelectorAll('[data-question] button[data-answer="${value}"]')].at(-1)`;
	await stack.panel.waitFor(
		`${selector} && ${selector}.getAttribute("aria-disabled") !== "true"`,
	);
	await stack.panel.eval(`${selector}.id = "e2e-answer"`);
	await stack.panel.click("#e2e-answer");
	await stack.panel.eval(
		`document.getElementById("e2e-answer")?.removeAttribute("id")`,
	);
}

/** Whether the "Fill in the code for me" switch is there, on, and says so. */
const fillSwitch = (stack: Stack) =>
	stack.panel.eval<[boolean, boolean, string | null]>(
		`[!document.getElementById("fill-label").hidden, document.getElementById("fill-switch").checked, document.getElementById("fill-switch").getAttribute("aria-checked")]`,
	);

/**
 * How long a test waits to see that nothing comes: a question, a code
 * filled in. The pairing script runs by the page's load (`document_idle`)
 * or not at all, and a question or a fill follows it in a few messages.
 */
const NOTHING_COMES_MS = 300;

/** The pairing page's script ran in `page` (its flag in the extension's world). */
async function scriptRan(page: Page): Promise<boolean> {
	const world = await page.isolatedWorld("tab-mcp browser extension");
	return page.eval<boolean>(`globalThis.__tabMcpPairingPage === true`, world);
}

/**
 * "Fill in the code for me" turned on by a real click (`permissions.request`
 * needs the user's gesture), and the worker's script registered: as the
 * first test does, for the tests that start from it on.
 */
async function fillOn(stack: Stack): Promise<void> {
	await stack.panel.click("#fill-switch");
	await stack.panel.waitFor(`document.getElementById("fill-switch").checked`);
	const end = Date.now() + 5_000;
	for (;;) {
		const page = await stack.browser.newPage(stack.oauth.lookAlike);
		const ran = await scriptRan(page);
		await page.close();
		if (ran) return;
		if (Date.now() > end) throw new Error("the script was not registered");
		await Bun.sleep(200);
	}
}

describe.skipIf(chrome === undefined)(
	"filling in the code on the relay's page (the test build)",
	() => {
		let stack: Stack;
		beforeEach(async () => {
			stack = await start();
		});
		afterEach(async () => {
			await stack?.stop();
			stack = undefined as unknown as Stack;
		});

		test("off by default, also with access to all sites: no question; Fill in the code for me turns it on", async () => {
			const host = new URL(stack.oauth.relay.url).host;
			// The test build has access to all sites: Chrome asks nothing, and
			// the line is the same with the switch off and on.
			expect(
				await stack.panel.waitFor<string>(
					`!document.getElementById("fill").hidden && document.getElementById("fill-text").textContent`,
				),
			).toBe(
				`When on: if an AI app opens the sign-in page of ${host} in this browser, tab-mcp asks you, then fills in the code.`,
			);
			expect(await fillSwitch(stack)).toEqual([true, false, "false"]);
			// Off: the relay's page has no script of it, and asks nothing.
			const { url } = await authorizeUrl(stack.oauth, stack.address);
			const page = await stack.browser.newPage(url);
			expect(await scriptRan(page)).toBe(false);
			await Bun.sleep(NOTHING_COMES_MS);
			expect(await questions(stack)).toEqual([]);
			await page.close();
			// A real click: `permissions.request` needs the user's gesture.
			await stack.panel.click("#fill-switch");
			expect(await fillSwitch(stack)).toEqual([true, true, "true"]);
			// The worker took it: the script is registered (on the look-alike,
			// which it refuses, so no question).
			const end = Date.now() + 5_000;
			for (;;) {
				const page = await stack.browser.newPage(stack.oauth.lookAlike);
				const ran = await scriptRan(page);
				await page.close();
				if (ran) break;
				if (Date.now() > end) throw new Error("the script was not registered");
				await Bun.sleep(200);
			}
			expect(await fillSwitch(stack)).toEqual([true, true, "true"]);
		}, 60_000);

		test("Allow fills in the code and the AI app is paired, also with the pairing view closed", async () => {
			// Filling in turned on, as the first test does.
			await fillOn(stack);
			await step(
				"the page going withdraws the question",
				async () => {
					const { url } = await authorizeUrl(stack.oauth, stack.address);
					const page = await stack.browser.newPage(url);
					await stack.panel.waitFor(questionCount(1));
					await page.close();
					await stack.panel.waitFor(questionCount(0));
				},
				60_000,
			);
			await step(
				"Don't allow fills in nothing, and typing the code by hand pairs as before",
				async () => {
					const { url, provider, transport } = await authorizeUrl(
						stack.oauth,
						stack.address,
					);
					const page = await stack.browser.newPage(url);
					await stack.panel.waitFor(questionCount(1));
					const [card] = await questions(stack);
					const host = new URL(stack.oauth.cimd.origin).host;
					expect(card).toContain(
						`Connect ${CLIENT_NAME} (${host}) to the tab-mcp browser extension?`,
					);
					expect(card).toContain(`AI app's site (verified) ${host}`);
					// localhost does not qualify for "Always allow" (DEC-213).
					expect(await questionButtons(stack)).toEqual([
						"Don't allow",
						"Allow",
					]);
					await answer(stack, "deny");
					await stack.panel.waitFor(questionCount(0));
					await Bun.sleep(NOTHING_COMES_MS);
					expect(
						await page.eval<string>(`document.getElementById("code").value`),
					).toBe("");
					// By hand: the letters from the panel (the relay takes them with
					// or without the dash), typed and sent.
					const code = await stack.panel.waitFor<string>(
						`(() => { const c = (document.getElementById("code").textContent ?? "").replace(/[^A-Z]/g, ""); return c.length === 8 && c; })()`,
					);
					await page.eval(`document.getElementById("code").focus()`);
					await page.send("Input.insertText", { text: code });
					const callback = stack.oauth.nextCallback();
					await page.click('button[value="connect"]');
					await transport.finishAuth(await callback);
					expect(provider.tokens()?.access_token).toBeString();
					await page.close();
				},
				60_000,
			);
			await step(
				"Allow fills in the code and the AI app is paired, also with the pairing view closed",
				async () => {
					// One app is paired now: the panel shows no code, so the worker
					// starts pairing for the fill itself.
					await stack.panel.waitFor(
						`document.getElementById("pairing").hidden === true`,
					);
					const { url, provider } = await authorizeUrl(
						stack.oauth,
						stack.address,
					);
					const callback = stack.oauth.nextCallback();
					const page = await stack.browser.newPage(url);
					await stack.panel.waitFor(questionCount(1));
					await answer(stack, "allow");
					const params = await callback;
					expect(params.get("state")).toBe("fill-state");
					expect(await toolsAfter(stack.address, provider, params)).toContain(
						"page_info",
					);
					await page.close().catch(() => {});
					// The panel lists both AI apps.
					await stack.panel.waitFor(
						`document.querySelectorAll("#grants li").length === 2`,
					);
				},
				60_000,
			);
			await step(
				"Always allow (DEC-213): the same host's next pages are filled in without a question, with a notice; the fourth in ten minutes asks",
				async () => {
					const host = stack.oauth.alwaysHost;
					const opened: Page[] = [];
					const open = async (url: string) => {
						const page = await stack.browser.newPage(url);
						opened.push(page);
						return page;
					};
					try {
						const first = await alwaysPage(stack);
						let callback = stack.oauth.nextCallback();
						let page = await open(first.url);
						await stack.panel.waitFor(questionCount(1));
						expect(await questionButtons(stack)).toEqual([
							"Don't allow",
							"Allow once",
							"Always allow",
						]);
						const [card] = await questions(stack);
						expect(card).toContain(
							`Always allow: from now on tab-mcp fills in the code for ${host} without asking`,
						);
						await answer(stack, "site");
						expect((await callback).get("code")).toBeString();
						await page.close().catch(() => {});
						await stack.panel.waitFor(questionCount(0));
						expect(await alwaysHosts(stack)).toEqual([host]);
						const notice = `Filled in the code for ${ALWAYS_CLIENT_NAME} (${host}).`;
						const filledNotifications = () =>
							stack.panel.eval<number>(
								`chrome.notifications.getAll().then((all) => Object.keys(all).filter((id) => id.startsWith("filled:")).length)`,
							);
						const before = await filledNotifications();
						for (let i = 1; i <= 3; i++) {
							const { url } = await alwaysPage(stack);
							callback = stack.oauth.nextCallback();
							page = await open(url);
							// Filled in and sent: no question on the way.
							expect((await callback).get("code")).toBeString();
							expect(await questions(stack)).toEqual([]);
							await page.close().catch(() => {});
							expect(
								await stack.panel.waitFor<string>(
									`!document.getElementById("fill-notice").hidden && document.getElementById("fill-notice").textContent`,
								),
							).toBe(notice);
							await stack.panel.waitFor(
								`chrome.notifications.getAll().then((all) => Object.keys(all).filter((id) => id.startsWith("filled:")).length >= ${before + i})`,
							);
						}
						// The brake: the fourth without a question in ten minutes asks,
						// with all three answers.
						const fourth = await alwaysPage(stack);
						page = await open(fourth.url);
						await stack.panel.waitFor(questionCount(1));
						expect(await questionButtons(stack)).toEqual([
							"Don't allow",
							"Allow once",
							"Always allow",
						]);
						await answer(stack, "deny");
						await stack.panel.waitFor(questionCount(0));
					} finally {
						// A page left open keeps its question, and the dialog over the
						// panel: the next test would click into it.
						for (const page of opened) await page.close().catch(() => {});
					}
				},
				60_000,
			);
			await step(
				"the switch turned off: off again, the page has no script and asks nothing",
				async () => {
					// AI access on, with the AI apps the steps before paired.
					await stack.panel.eval(
						`document.getElementById("state").dataset.state === "off" && document.getElementById("ai-switch").click()`,
					);
					await stack.panel.waitFor(
						`document.getElementById("state").dataset.state === "on"`,
						15_000,
					);
					await stack.panel.eval(`document.getElementById("add-app").click()`);
					await stack.panel.waitFor(
						`document.getElementById("pairing").hidden === false`,
					);
					expect(await fillSwitch(stack)).toEqual([true, true, "true"]);
					await stack.panel.click("#fill-switch");
					expect(await fillSwitch(stack)).toEqual([true, false, "false"]);
					const { url } = await authorizeUrl(stack.oauth, stack.address);
					// The unregistration may still be on its way: a page after it.
					const end = Date.now() + 5_000;
					for (;;) {
						const page = await stack.browser.newPage(url);
						const ran = await scriptRan(page);
						if (!ran) {
							await Bun.sleep(NOTHING_COMES_MS);
							expect(await questions(stack)).toEqual([]);
							await page.close();
							break;
						}
						await page.close();
						if (Date.now() > end)
							throw new Error("the script stayed registered");
						await Bun.sleep(200);
					}
				},
				60_000,
			);
		}, 310_000);

		test("a question stays in place when the panel behind it, the dialog or the focus hint change (classic scrollbars)", async () => {
			// Filling in turned on, as the first test does.
			await fillOn(stack);
			// Scrollbars that take room, as on Linux and Windows (macOS lays
			// them over the page). Nothing that changes while a question waits
			// may change its width or move its buttons between a look and a
			// click (CI, 2026-11-22): the panel behind getting taller or shorter
			// than the panel, the dialog's own content going past its height
			// (questions stacking up), the focus hint coming or going. The
			// dialog stays within the panel's edge, scrollbar left out ("the
			// look" in extension.browser.test.ts).
			await stack.panel.eval(
				`document.head.append(Object.assign(document.createElement("style"), { id: "e2e-scrollbars", textContent: "::-webkit-scrollbar { width: 15px; height: 15px; } ::-webkit-scrollbar-thumb { background: #888; }" }))`,
			);
			const { url } = await authorizeUrl(stack.oauth, stack.address);
			const page = await stack.browser.newPage(url);
			try {
				await stack.panel.waitFor(questionCount(1));
				// The question's width and its "Don't allow" button's place,
				// and whether the dialog reaches past the panel's edge.
				const placeOf = `(() => { const card = [...document.querySelectorAll("[data-question]")].at(-1); const b = card.querySelector('button[data-answer="deny"]').getBoundingClientRect(); const dialog = document.getElementById("questions"); const inside = dialog.getBoundingClientRect().right <= document.documentElement.clientWidth; return [card.clientWidth, b.left, b.top, b.width].map(Math.round).join() + (inside ? "" : " past the edge"); })()`;
				const place = () => stack.panel.eval<string>(placeOf);
				const scrolls = () =>
					stack.panel.eval<boolean>(
						`document.documentElement.scrollHeight > innerHeight`,
					);
				// The page behind taller than the panel: it scrolls.
				await stack.panel.eval(
					`document.body.append(Object.assign(document.createElement("div"), { id: "e2e-tall", style: "height: 2000px" }))`,
				);
				expect(await scrolls()).toBe(true);
				// The scrollbar takes room here, or this test proves nothing.
				expect(
					await stack.panel.eval<number>(
						`innerWidth - document.documentElement.clientWidth`,
					),
				).toBeGreaterThan(0);
				const scrolling = await place();
				expect(scrolling).not.toContain("past the edge");
				// Nothing behind but the dialog: it does not scroll. (From the top:
				// scrolled down, the panel keeps the height a click found it at.)
				await stack.panel.eval(`scrollTo(0, 0)`);
				await stack.panel.waitFor(
					`!(parseFloat(document.querySelector("main").style.minHeight.split(",")[1]) > innerHeight)`,
				);
				await stack.panel.eval(
					`document.head.append(Object.assign(document.createElement("style"), { id: "e2e-short", textContent: "body *:not(:has(#questions), #questions, #questions *) { display: none !important; }" }))`,
				);
				expect(await scrolls()).toBe(false);
				expect(await place()).toBe(scrolling);
				// The dialog's own content past its height: it scrolls itself.
				await stack.panel.eval(
					`document.getElementById("questions").append(Object.assign(document.createElement("div"), { id: "e2e-stack", style: "height: 2000px; flex: none" }))`,
				);
				expect(
					await stack.panel.eval<boolean>(
						`(() => { const d = document.getElementById("questions"); return d.scrollHeight > d.clientHeight; })()`,
					),
				).toBe(true);
				expect(await place()).toBe(scrolling);
				await stack.panel.eval(`document.getElementById("e2e-stack").remove()`);
				expect(await place()).toBe(scrolling);
				// The focus hint shown and hidden, measured in one go (the
				// panel sets it from its focus every 100 ms).
				const hint = await stack.panel.eval<string[]>(
					`(() => { const h = document.getElementById("focus-hint"); const was = h.hidden; h.hidden = false; const shown = ${placeOf}; h.hidden = true; const hidden = ${placeOf}; h.hidden = was; return [shown, hidden]; })()`,
				);
				expect(hint).toEqual([scrolling, scrolling]);
			} finally {
				await stack.panel.eval(
					`for (const id of ["e2e-tall", "e2e-short", "e2e-stack", "e2e-scrollbars"]) document.getElementById(id)?.remove()`,
				);
				await page.close();
				await stack.panel.waitFor(questionCount(0));
			}
		});
	},
);
