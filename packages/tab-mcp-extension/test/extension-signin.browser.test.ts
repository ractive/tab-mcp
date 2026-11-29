/**
 * The extension's sign-in at the relay, end to end in Chrome for Testing
 * (DEC-231 to DEC-233): the test build, its side panel opened by a click on
 * the icon and connected to a relay of this repository in this process with
 * browser sign-in on, and the relay's fakes of the providers
 * (`signin-relay.ts`). The panel's button opens a normal tab at the relay's
 * `/signin`; the tab goes to the fake provider, back to the relay's
 * callback and on to the extension's `signin.html`, which hands the code to
 * the worker. Unit tests cover each part (test/signin.test.ts,
 * signin-page.test.ts, the relay's signin.test.ts); this is the whole way,
 * through Chrome's own redirects and tabs.
 *
 * The sign-in tab is not the test's: Chrome loads it from the relay and the
 * fakes on 127.0.0.1 over the network, not through the DevTools Protocol
 * as the test's https pages are.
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
import { step } from "../../../test/step.ts";
import { build } from "../scripts/build.ts";
import { TAB_CLOSED } from "../src/worker/signin.ts";
import {
	Browser,
	chromeMajor,
	findChromeForTesting,
	type Page,
	type Served,
} from "./browser.ts";
import {
	ACCOUNT_VIEW,
	type AccountView,
	gate,
	PAGE_ANSWER,
	READY,
	type SignInRelay,
	signInButton,
	startSignInRelay,
} from "./signin-relay.ts";

setDefaultTimeout(30_000);

const SITE = "https://site.test";

const found = browserTests ? findChromeForTesting() : undefined;
const chrome =
	found !== undefined && chromeMajor(found) >= 156 ? found : undefined;
if (browserTests && chrome === undefined && process.env["CI"])
	throw new Error(
		"Chrome for Testing 156 or newer is needed for the extension's end-to-end tests in CI",
	);

async function serve(url: string): Promise<Served> {
	const { origin, pathname } = new URL(url);
	const name = pathname.slice(1);
	const file = Bun.file(join(import.meta.dir, "pages", name));
	if (origin !== SITE || name !== "plain.html" || !(await file.exists()))
		return { status: 404, body: "not found" };
	return {
		status: 200,
		headers: { "content-type": "text/html; charset=utf-8" },
		body: await file.bytes(),
	};
}

/** One Chrome with the test build, its panel connected to the relay. */
interface Side {
	browser: Browser;
	/** The tab the icon was clicked on. */
	tab: Page;
	panel: Page;
	panelUrl: string;
	origin: string;
}

async function openSide(extension: string, relay: SignInRelay): Promise<Side> {
	const browser = await Browser.launch(chrome as string, {
		extension,
		serve,
	});
	try {
		const origin = `chrome-extension://${browser.extensionId}`;
		const panelUrl = `${origin}/sidepanel/index.html`;
		const tab = await browser.newPage(`${SITE}/plain.html`);
		// Chrome's first tab (about:blank) goes: every other tab is the sign-in's.
		await browser.closeTabsBut(tab);
		await browser.clickIcon(tab);
		const target = await browser.waitForTarget((t) => t.url === panelUrl);
		const panel = await browser.attach(target.targetId);
		await panel.waitFor(`document.getElementById("relay").value !== ""`);
		await panel.waitFor(`innerWidth > 0 && innerHeight > 0`);
		// The relay under "Settings", saved without a click (as
		// extension.browser.test.ts's setRelay).
		await panel.eval(`document.querySelector("details.settings").open = true`);
		await panel.eval(`(() => {
			document.getElementById("relay").value = ${JSON.stringify(relay.url)};
			document.getElementById("relay-form").requestSubmit();
			document.getElementById("relay").value = "";
		})()`);
		await panel.waitFor(
			`document.getElementById("relay").value === ${JSON.stringify(relay.url)}`,
		);
		await panel.click("#connect");
		await panel.waitFor(
			`document.getElementById("address").textContent`,
			15_000,
		);
		return { browser, tab, panel, panelUrl, origin };
	} catch (error) {
		await browser.close();
		throw error;
	}
}

const view = (side: Side) => side.panel.eval<AccountView>(ACCOUNT_VIEW);

/** Wait until the panel's card passes `check`; the card and the relay's log in the error. */
async function untilView(
	side: Side,
	relay: SignInRelay,
	check: (v: AccountView) => boolean,
	timeoutMs = 15_000,
): Promise<AccountView> {
	const end = Date.now() + timeoutMs;
	let last: AccountView | undefined;
	for (;;) {
		last = await view(side).catch(() => last);
		if (last !== undefined && check(last)) return last;
		if (Date.now() > end)
			throw new Error(
				`the panel's card stayed ${JSON.stringify(last)}; the relay logged: ${relay.logs.slice(-8).join(" | ")}; the worker said: ${side.browser.extensionWorker?.console.slice(-5).join(" | ") || "nothing"}`,
			);
		await Bun.sleep(100);
	}
}

/** The tabs (pages) other than the side's own tab and its panel. */
async function otherTabs(
	side: Side,
): Promise<{ targetId: string; url: string }[]> {
	const { targetInfos } = (await side.browser.send("Target.getTargets")) as {
		targetInfos: { targetId: string; type: string; url: string }[];
	};
	return targetInfos.filter(
		(t) =>
			t.type === "page" &&
			t.targetId !== side.tab.targetId &&
			t.url !== side.panelUrl,
	);
}

/** Wait until the only tabs are the side's own and its panel. */
async function noOtherTabs(side: Side): Promise<void> {
	for (const end = Date.now() + 5_000; Date.now() < end; await Bun.sleep(100))
		if ((await otherTabs(side)).length === 0) return;
	expect(await otherTabs(side)).toEqual([]);
}

/** Click "Sign in with <provider>" once its wait is over. */
async function clickSignIn(side: Side, provider: string): Promise<void> {
	await side.panel.waitFor(READY(signInButton(provider)));
	await side.panel.click(signInButton(provider));
}

/** The sign-in tab once it shows the extension's page: attached, its answer read. */
async function signInPage(
	side: Side,
): Promise<{ page: Page; answer: { ok: boolean; text: string } }> {
	const target = await side.browser.waitForTarget(
		(t) => t.type === "page" && t.url.startsWith(`${side.origin}/signin.html`),
		15_000,
	);
	const page = await side.browser.attach(target.targetId);
	const answer = await page.waitFor<{ ok: boolean; text: string }>(PAGE_ANSWER);
	return { page, answer };
}

/** The tab in front of the last focused window, as the worker sees it. */
const inFront = (side: Side) =>
	side.browser.extensionWorker?.eval<string>(
		`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t?.url ?? "")`,
	);

const SIGNED_IN = "Signed in as alice@gmail.example with Google";

describe.skipIf(chrome === undefined)(
	"signing in at the relay (Chrome)",
	() => {
		let relay: SignInRelay;
		let dir: string;
		let extension: string;
		let a: Side;
		let b: Side | undefined;

		beforeAll(async () => {
			relay = await startSignInRelay();
			dir = browserTempDir("extension-signin-build-");
			extension = join(dir, "dist");
			await build({ outdir: extension, test: true, minify: false });
			a = await openSide(extension, relay);
		}, 90_000);

		afterAll(async () => {
			await b?.browser.close();
			await a?.browser.close();
			await relay?.stop();
			if (dir) rmSync(dir, { recursive: true, force: true });
		});

		test("the panel offers the relay's providers, in its order", async () => {
			const shown = await untilView(a, relay, (v) => v.buttons.length > 0);
			// Under Connect your AI app; Your browsers shows only signed in.
			expect(shown).toMatchObject({
				card: false,
				buttons: ["google", "github"],
				signedIn: null,
				members: [],
				signOut: false,
			});
		});

		test("Sign in with Google: a tab at the relay, the provider, the extension's page; signed in, the tab closed, back on the page", async () => {
			const authorized = relay.fakes.authorizeRequests.length;
			await clickSignIn(a, "google");
			const shown = await untilView(a, relay, (v) => v.members.length > 0);
			expect(shown).toMatchObject({
				card: true,
				buttons: [],
				pending: null,
				signedIn: SIGNED_IN,
				problem: null,
				signOut: true,
			});
			expect(shown.members).toHaveLength(1);
			expect(shown.members[0]).toContain("this browser");
			expect(shown.members[0]).toContain("online");
			// The tab went through the fake provider, with the relay's client and
			// its callback.
			const asked = relay.fakes.authorizeRequests.slice(authorized);
			expect(asked.map((r) => r.provider)).toEqual(["google"]);
			expect(asked[0]?.query.get("client_id")).toBe(
				relay.fakes.clients.google.clientId,
			);
			expect(asked[0]?.query.get("redirect_uri")).toBe(
				`${relay.url}/authorize/callback`,
			);
			// The worker closed the sign-in tab, and the user is on the page again.
			await noOtherTabs(a);
			expect(await inFront(a)).toBe(`${SITE}/plain.html`);
		});

		test("Sign out: the relay ends it, the panel offers the sign-in again", async () => {
			await a.panel.waitFor(READY("#sign-out"));
			await a.panel.click("#sign-out");
			const shown = await untilView(a, relay, (v) => v.buttons.length > 0);
			expect(shown).toMatchObject({
				buttons: ["google", "github"],
				signedIn: null,
				members: [],
				signOut: false,
				problem: null,
			});
		});

		test("the provider refuses: its page and the panel say so, the tab stays open", async () => {
			relay.fakes.deny = "access_denied";
			try {
				await clickSignIn(a, "google");
				const { page, answer } = await signInPage(a);
				const said =
					"Google did not sign you in: the sign-in was cancelled or refused.";
				expect(answer).toEqual({ ok: false, text: said });
				// The code and the error are out of the address bar.
				expect(await page.eval<string>("location.href")).toBe(
					`${a.origin}/signin.html`,
				);
				const shown = await untilView(a, relay, (v) => v.problem !== null);
				expect(shown).toMatchObject({
					problem: said,
					pending: null,
					signedIn: null,
					buttons: ["google", "github"],
				});
				// Still open a while later: the user reads why there.
				await Bun.sleep(1_000);
				expect((await otherTabs(a)).map((t) => t.url)).toEqual([
					`${a.origin}/signin.html`,
				]);
				await page.close();
				await noOtherTabs(a);
			} finally {
				relay.reset();
			}
		});

		test("the sign-in tab closed while the provider has not answered: the panel says so", async () => {
			const held = gate();
			relay.fakes.hold = held.promise;
			try {
				const authorized = relay.fakes.authorizeRequests.length;
				await clickSignIn(a, "google");
				await untilView(a, relay, (v) => v.pending !== null);
				// The tab is at the provider, which does not answer.
				for (
					const end = Date.now() + 10_000;
					relay.fakes.authorizeRequests.length === authorized;
					await Bun.sleep(50)
				)
					if (Date.now() > end) throw new Error("the provider was never asked");
				const [tab, ...more] = await otherTabs(a);
				expect(more).toEqual([]);
				if (tab === undefined) throw new Error("no sign-in tab");
				await a.browser.send("Target.closeTarget", { targetId: tab.targetId });
				const shown = await untilView(a, relay, (v) => v.problem !== null);
				expect(shown).toMatchObject({
					problem: TAB_CLOSED,
					pending: null,
					signedIn: null,
					buttons: ["google", "github"],
				});
			} finally {
				// No tab of this test goes on to sign in once the provider answers.
				for (const t of await otherTabs(a))
					await a.browser
						.send("Target.closeTarget", { targetId: t.targetId })
						.catch(() => {});
				held.open();
				relay.reset();
			}
		});

		test("two Chromes signed in with the same account see each other; a pin in one is 'A tab in …' in the other", async () => {
			await step("the first signs in again", async () => {
				await clickSignIn(a, "google");
				await untilView(a, relay, (v) => v.members.length === 1);
			});
			const second = await openSide(extension, relay);
			b = second;
			await step("the second signs in with the same account", async () => {
				await clickSignIn(second, "google");
				const shown = await untilView(
					second,
					relay,
					(v) => v.members.length === 2,
				);
				expect(shown.signedIn).toBe(SIGNED_IN);
				expect(
					shown.members.filter((m) => m.includes("this browser")),
				).toHaveLength(1);
			});
			await step("the first lists it and announces it", async () => {
				const shown = await untilView(a, relay, (v) => v.members.length === 2);
				expect(shown.members.every((m) => m.includes("online"))).toBe(true);
				const shownNotice = await untilView(a, relay, (v) => v.notice !== null);
				expect(shownNotice.notice).toContain(
					"signed in with your account and is now one of your browsers",
				);
			});
			await step("a pin in the second names it in the first", async () => {
				await second.panel.waitFor(READY("#pin"));
				await second.panel.click("#pin");
				await second.panel.waitFor(
					`document.getElementById("pin").getAttribute("aria-pressed") === "true"`,
				);
				const label = await a.panel.waitFor<string>(
					`(() => { const t = document.getElementById("tab-title-text").textContent; return t.startsWith("A tab in ") && t; })()`,
					10_000,
				);
				// The second's own label, as its row names it.
				const own = (await view(second)).members.find((m) =>
					m.includes("this browser"),
				);
				expect(label).toBe(`A tab in ${own?.split(" this browser")[0]}`);
				// Pinned in the group: the first's button says so too.
				await a.panel.waitFor(
					`document.getElementById("pin").getAttribute("aria-pressed") === "true"`,
				);
			});
			await step("Unpin in the first unpins in the second", async () => {
				await a.panel.waitFor(READY("#pin"));
				await a.panel.click("#pin");
				await second.panel.waitFor(
					`document.getElementById("pin").getAttribute("aria-pressed") === "false"`,
				);
				await a.panel.waitFor(
					`!document.getElementById("tab-title-text").textContent.startsWith("A tab in ")`,
				);
			});
		}, 90_000);
	},
);
