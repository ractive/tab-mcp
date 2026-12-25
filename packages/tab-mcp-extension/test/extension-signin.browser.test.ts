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
 * through Chrome's own redirects and tabs. A browser signed in with GitHub
 * under the address another signed in with at Google joins its group,
 * after choosing that address on the extension's page (DEC-239).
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
import { legacyAccountKey } from "../../tab-mcp/src/signin/providers.ts";
import { LIST_TABS_HINT } from "../../tab-mcp/src/signin/route.ts";
import { testGroupKey } from "../../tab-mcp/test/signin-fixture.ts";
import { build } from "../scripts/build.ts";
import { TEST_CONFIRM_DELAY_MS } from "../src/sidepanel/card.ts";
import { TAB_CLOSED, trustFailedText } from "../src/worker/signin.ts";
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
	ADD_ORGANISATION,
	AUTO_CONNECT_VIEW,
	type AutoConnectView,
	callTool,
	gate,
	groupClient,
	listTabs,
	PAGE_ANSWER,
	PICK,
	READY,
	SELF_ID,
	type SignInRelay,
	signInButton,
	startSignInRelay,
	twoAddresses,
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

/** What the extension's sign-in page shows: done, why not, or the addresses to choose from. */
interface PageAnswer {
	ok?: boolean;
	text?: string;
	choose?: string[];
}

/** The sign-in tab once it shows the extension's page: attached, its answer read. */
async function signInPage(
	side: Side,
): Promise<{ page: Page; answer: PageAnswer }> {
	const target = await side.browser.waitForTarget(
		(t) => t.type === "page" && t.url.startsWith(`${side.origin}/signin.html`),
		15_000,
	);
	const page = await side.browser.attach(target.targetId);
	const answer = await page.waitFor<PageAnswer>(PAGE_ANSWER);
	return { page, answer };
}

/** The tab in front of the last focused window, as the worker sees it. */
const inFront = (side: Side) =>
	side.browser.extensionWorker?.eval<string>(
		`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t?.url ?? "")`,
	);

const SIGNED_IN = "Signed in as alice@gmail.example with Google";
const ADDRESS_NOTE =
	"Your e-mail address connects your browsers. Sign in with the same address in your other browsers, with Google or GitHub.";

/** The name the first Chrome is renamed to. */
const NEW_NAME = "work Chrome";

describe.skipIf(chrome === undefined)(
	"signing in at the relay (Chrome)",
	() => {
		let relay: SignInRelay;
		let dir: string;
		let extension: string;
		let a: Side;
		let b: Side | undefined;

		beforeAll(async () => {
			relay = await startSignInRelay({ autoConnect: true });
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
				addressNote: ADDRESS_NOTE,
				problem: null,
				signOut: true,
			});
			expect(shown.members).toHaveLength(1);
			expect(shown.members[0]).toEndWith("This browser online · with Google");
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

		test("Settings > Auto-connect (iteration 55): an Issuer URL checked by the relay, refused where nothing answers, allowed, listed and kept with the address's group, removed; the operator's offer allowed with one click", async () => {
			const issuers = relay.issuers;
			if (issuers === undefined) throw new Error("no test issuers");
			const group = testGroupKey("alice@gmail.example");
			const untilAuto = async (check: (v: AutoConnectView) => boolean) => {
				const end = Date.now() + 20_000;
				let last: AutoConnectView | undefined;
				for (;;) {
					last = await a.panel
						.eval<AutoConnectView>(AUTO_CONNECT_VIEW)
						.catch(() => last);
					if (last !== undefined && check(last)) return last;
					if (Date.now() > end)
						throw new Error(
							`Settings > Auto-connect stayed ${JSON.stringify(last)}; the relay logged: ${relay.logs.slice(-8).join(" | ")}`,
						);
					await Bun.sleep(100);
				}
			};
			const allow = async () => {
				await untilAuto((v) => v.confirm !== null);
				await a.panel.waitFor(READY("#trust-allow"));
				await a.panel.click("#trust-allow");
			};
			expect(await untilAuto((v) => v.shown)).toEqual({
				shown: true,
				what: "Your organisation's Claude can reach your browsers without pairing.",
				who: "Works for the Claude account with the address alice@gmail.example.",
				trusts: [],
				offers: [issuers.operator],
				form: true,
				confirm: null,
				pending: null,
				problem: null,
			});
			// Of the right form, but no issuer answers there: the relay says so.
			await a.panel.eval(ADD_ORGANISATION(issuers.missing));
			expect((await untilAuto((v) => v.confirm !== null)).confirm).toEqual([
				"Allow auto-connect from this Claude organisation?",
				issuers.missing,
			]);
			await allow();
			expect((await untilAuto((v) => v.problem !== null)).problem).toBe(
				trustFailedText("not_found", 8),
			);
			// One that answers: allowed for the address's group.
			await a.panel.eval(ADD_ORGANISATION(issuers.acme));
			await allow();
			const allowed = await untilAuto((v) => v.trusts.length === 1);
			expect(allowed).toMatchObject({
				trusts: [`Claude ${issuers.acme} · allowed in this browser`],
				pending: null,
				problem: null,
				confirm: null,
			});
			expect(
				(await relay.store.listTrusts(group)).map((t) => t.issuer),
			).toEqual([issuers.acme]);
			// Remove asks with a second click.
			const remove = `#trusts button[data-trust="${issuers.acme}"]`;
			await a.panel.click(remove);
			await Bun.sleep(TEST_CONFIRM_DELAY_MS + 50);
			await a.panel.click(remove);
			await untilAuto((v) => v.trusts.length === 0);
			expect(await relay.store.listTrusts(group)).toEqual([]);
			// The operator's own offer: Allow, once its wait is over.
			const offer = `#operator-issuers button[data-offer="${issuers.operator}"]`;
			await a.panel.waitFor(READY(offer));
			await a.panel.click(offer);
			const operator = await untilAuto((v) => v.trusts.length === 1);
			expect(operator).toMatchObject({
				trusts: [`Acme's Claude ${issuers.operator} · allowed in this browser`],
				offers: [],
			});
			// Left as it was for the tests after this one.
			const removeOperator = `#trusts button[data-trust="${issuers.operator}"]`;
			await a.panel.click(removeOperator);
			await Bun.sleep(TEST_CONFIRM_DELAY_MS + 50);
			await a.panel.click(removeOperator);
			await untilAuto((v) => v.trusts.length === 0);
		});

		test("Sign out: the relay ends it, the panel offers the sign-in again", async () => {
			// In this browser's row, asked first, as Remove.
			const signOut = "#members button[data-sign-out]";
			await a.panel.waitFor(READY(signOut));
			await a.panel.click(signOut);
			await Bun.sleep(TEST_CONFIRM_DELAY_MS + 50);
			await a.panel.click(signOut);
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
				// Still open a while later: the user reads why there. (A sign-in
				// that ends closes its tab as the worker takes the answer, which
				// the panel shows by now.)
				await Bun.sleep(300);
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

		test("an account without a verified e-mail address: its page and the panel say so, and why", async () => {
			relay.fakes.github.emails = [
				{
					email: "alice@github.example",
					primary: true,
					verified: false,
					visibility: "private",
				},
			];
			try {
				await clickSignIn(a, "github");
				const { page, answer } = await signInPage(a);
				const said =
					"This account has no verified e-mail address, so tab-mcp cannot tell who you are. Verify one at GitHub, or sign in with another provider.";
				expect(answer).toEqual({ ok: false, text: said });
				const shown = await untilView(a, relay, (v) => v.problem !== null);
				expect(shown).toMatchObject({ problem: said, signedIn: null });
				await page.close();
				await noOtherTabs(a);
			} finally {
				relay.reset();
			}
		});

		test("two Chromes signed in with the same address, one at Google, one at GitHub after choosing it, see each other; a pin in one is 'A tab in …' in the other", async () => {
			await step("the first signs in again", async () => {
				await clickSignIn(a, "google");
				await untilView(a, relay, (v) => v.members.length === 1);
			});
			const second = await openSide(extension, relay);
			b = second;
			twoAddresses(relay, "alice@gmail.example");
			await step(
				"the second signs in with GitHub: its page asks which address",
				async () => {
					await clickSignIn(second, "github");
					const { page, answer } = await signInPage(second);
					// The verified ones only, GitHub's primary first.
					expect(answer).toEqual({
						choose: ["alice@github.example", "alice@gmail.example"],
					});
					expect(
						await page.eval<string>(
							`document.getElementById("choice-heading").textContent`,
						),
					).toBe("Which e-mail address is yours here?");
					// Nothing is bound before the choice.
					expect((await view(second)).signedIn).toBeNull();
					expect(await page.eval<boolean>(PICK("alice@gmail.example"))).toBe(
						true,
					);
				},
			);
			await step(
				"signed in as that address, in the first's group",
				async () => {
					const shown = await untilView(
						second,
						relay,
						(v) => v.members.length === 2,
					);
					expect(shown.signedIn).toBe(
						"Signed in as alice@gmail.example with GitHub",
					);
					expect(
						shown.members.filter((m) => m.includes("This browser")),
					).toEqual([
						expect.stringMatching(/This browser online · with GitHub$/),
					]);
					expect(
						shown.members.filter((m) => m.endsWith("with Google")),
					).toHaveLength(1);
					// The tab closed.
					await noOtherTabs(second);
				},
			);
			relay.reset();
			await step("the first lists it and announces it", async () => {
				const shown = await untilView(a, relay, (v) => v.members.length === 2);
				expect(shown.members.every((m) => m.includes("online"))).toBe(true);
				expect(
					shown.members.filter((m) => m.endsWith("with GitHub")),
				).toHaveLength(1);
				const shownNotice = await untilView(a, relay, (v) => v.notice !== null);
				expect(shownNotice.notice).toContain(
					"signed in with your e-mail address and is now one of your browsers",
				);
			});
			await step("a pin in the second names it in the first", async () => {
				await second.panel.waitFor(READY("#pin"));
				await second.panel.click("#pin");
				await second.panel.waitFor(
					`document.getElementById("pin").dataset.pinned === "true"`,
				);
				const label = await a.panel.waitFor<string>(
					`(() => { const t = document.getElementById("tab-title-text").textContent; return t.startsWith("A tab in ") && t; })()`,
					10_000,
				);
				// The second's own label, as its row names it.
				const own = (await view(second)).members.find((m) =>
					m.includes("This browser"),
				);
				expect(label).toBe(`A tab in ${own?.split(" This browser")[0]}`);
				// Pinned in the group: the first's button says so too.
				await a.panel.waitFor(
					`document.getElementById("pin").dataset.pinned === "true"`,
				);
			});
			await step("Unpin in the first unpins in the second", async () => {
				await a.panel.waitFor(READY("#pin"));
				await a.panel.click("#pin");
				await second.panel.waitFor(
					`document.getElementById("pin").dataset.pinned === "false"`,
				);
				await a.panel.waitFor(
					`!document.getElementById("tab-title-text").textContent.startsWith("A tab in ")`,
				);
			});
		}, 90_000);

		test("browser control in a group (iteration 57): the tools per browser; another browser's tab through the relay; a browser whose site is at the first level asks", async () => {
			const second = b;
			if (second === undefined) throw new Error("no second Chrome");
			const app = await groupClient(relay, "tab-mcp-extension");
			try {
				const self = await a.panel.eval<string>(SELF_ID);
				const other = await second.panel.eval<string>(SELF_ID);
				const listed = await listTabs(app);
				const tabOf = (member: string) =>
					listed.tabs.find((t) => t.tab.startsWith(`${member}:`))?.tab ?? "";
				await step("the second site at the second level", async () => {
					await second.panel.waitFor(
						`!document.getElementById("control").hidden`,
					);
					await second.panel.click("#control-level-2");
					await second.panel.waitFor(
						`document.getElementById("control-level-2").checked`,
					);
				});
				await step(
					"pinned in the second: the AI app's list, from it, has the tools",
					async () => {
						await second.panel.waitFor(READY("#pin"));
						await second.panel.click("#pin");
						await second.panel.waitFor(
							`document.getElementById("pin").dataset.pinned === "true"`,
						);
						const end = Date.now() + 10_000;
						for (;;) {
							const names = (await app.listTools()).tools.map((t) => t.name);
							if (names.includes("browser_snapshot")) break;
							if (Date.now() > end)
								throw new Error(`no browser_snapshot in ${names}`);
							await Bun.sleep(100);
						}
					},
				);
				await step(
					"the second's tab by its id: the relay sends the call there",
					async () => {
						const result = await callTool(app, "browser_snapshot", {
							tab: tabOf(other),
						});
						expect(result.isError).toBeFalsy();
						expect(result.content[0]?.text).toContain(
							`Address: ${SITE}/plain.html`,
						);
						// Named as `tab` takes it: the answer's own id works.
						expect(result.content[0]?.text).toContain(
							` · Tab ${tabOf(other)} · `,
						);
						const tools = await callTool(app, "webmcp_tools");
						const { tab } = tools.structuredContent as { tab: string };
						expect(tab).toBe(tabOf(other));
						const again = await callTool(app, "page_info", { tab });
						expect(again.isError).toBeFalsy();
					},
				);
				await step(
					"the first's tab: its site at the first level, the call asks in the first's panel; Don't allow refuses it",
					async () => {
						// Every browser offers the tools (iteration 61); the first's
						// site lets AI apps only use its pages' tools, so it asks.
						const pending = callTool(app, "browser_snapshot", {
							tab: tabOf(self),
						});
						await a.panel.send("Emulation.setFocusEmulationEnabled", {
							enabled: true,
						});
						const deny = `[...document.querySelectorAll('[data-question] button[data-answer="deny"]')].at(-1)`;
						await a.panel.waitFor(
							`${deny} && ${deny}.getAttribute("aria-disabled") !== "true"`,
							10_000,
						);
						await a.panel.eval(`${deny}.id = "e2e-deny"`);
						await a.panel.click("#e2e-deny");
						const result = await pending;
						expect(result.isError).toBe(true);
						expect(result.content[0]?.text).toContain(
							"The user did not allow AI apps to read on",
						);
					},
				);
			} finally {
				await second.panel.click("#pin").catch(() => {});
				await app.close();
			}
		}, 90_000);

		test("Rename in the first names it so in the second and for the AI app; Remove there signs the second out, and the AI app no longer reaches it", async () => {
			const second = b;
			if (second === undefined) throw new Error("no second Chrome");
			const app = await groupClient(relay, "tab-mcp-extension");
			try {
				const self = await a.panel.eval<string>(SELF_ID);
				const other = await second.panel.eval<string>(SELF_ID);
				/** The second's tab, as the AI app's list_tabs names it. */
				let otherTab = "";
				await step("the AI app reaches both through the relay", async () => {
					const listed = await listTabs(app);
					expect(listed.browsers.map((x) => x.member).sort()).toEqual(
						[self, other].sort(),
					);
					otherTab =
						listed.tabs.find((t) => t.tab.startsWith(`${other}:`))?.tab ?? "";
					expect(otherTab).not.toBe("");
					const info = await callTool(app, "page_info", { tab: otherTab });
					expect(info.isError).toBeFalsy();
					expect(info.structuredContent).toMatchObject({
						url: `${SITE}/plain.html`,
					});
				});
				await step("Rename in the first: its field, Save", async () => {
					await a.panel.click(`button[data-rename="${self}"]`);
					const field = `#members li[data-member="${self}"] input`;
					await a.panel.waitFor(
						`document.activeElement === document.querySelector(${JSON.stringify(field)})`,
					);
					// The field holds the old name, typed over as a person would.
					await a.panel.eval(`document.activeElement.select()`);
					await a.panel.send("Input.insertText", { text: NEW_NAME });
					await a.panel.click(
						`#members li[data-member="${self}"] button[type="submit"]`,
					);
					const shown = await untilView(a, relay, (v) =>
						v.members.includes(`${NEW_NAME} This browser online · with Google`),
					);
					expect(shown.members).toHaveLength(2);
				});
				await step("the second lists the first by its new name", async () => {
					const shown = await untilView(second, relay, (v) =>
						v.members.includes(`${NEW_NAME} online · with Google`),
					);
					expect(shown.members).toHaveLength(2);
				});
				await step("the AI app's list_tabs names it so", async () => {
					const listed = await listTabs(app);
					expect(listed.browsers).toContainEqual(
						expect.objectContaining({ member: self, browser: NEW_NAME }),
					);
					const own = listed.tabs.filter((t) => t.tab.startsWith(`${self}:`));
					expect(own.length).toBeGreaterThan(0);
					expect(own.every((t) => t.browser === NEW_NAME)).toBe(true);
				});
				await step("Remove in the first asks first, in the panel", async () => {
					const remove = `button[data-remove="${other}"]`;
					await a.panel.click(remove);
					expect(
						await a.panel.eval(
							`[document.querySelector(${JSON.stringify(remove)}).textContent, document.querySelector(${JSON.stringify(remove)}).hasAttribute("data-armed"), document.getElementById("members-note").textContent]`,
						),
					).toEqual([
						"Sure?",
						true,
						"Removing signs it out: AI apps connected to all your browsers can no longer reach it.",
					]);
					// The second click confirms only after the panel's delay: a
					// double click's second click would not.
					await Bun.sleep(TEST_CONFIRM_DELAY_MS + 50);
					await a.panel.click(remove);
				});
				await step("the second is signed out and says why", async () => {
					const shown = await untilView(
						second,
						relay,
						(v) => v.signedIn === null,
					);
					expect(shown).toMatchObject({
						card: true,
						notice:
							"One of your other browsers removed this one. It is no longer signed in.",
						members: [],
						signOut: false,
						problem: null,
					});
				});
				await step("the first lists only itself", async () => {
					const shown = await untilView(
						a,
						relay,
						(v) => v.members.length === 1,
					);
					expect(shown.members).toEqual([
						`${NEW_NAME} This browser online · with Google`,
					]);
				});
				await step("the AI app no longer reaches the second", async () => {
					const listed = await listTabs(app);
					expect(listed.browsers.map((x) => x.member)).toEqual([self]);
					expect(
						listed.tabs.filter((t) => t.tab.startsWith(`${other}:`)),
					).toEqual([]);
					const info = await callTool(app, "page_info", { tab: otherTab });
					expect(info.isError).toBe(true);
					expect(info.content[0]?.text).toContain(LIST_TABS_HINT);
				});
			} finally {
				await app.close();
			}
		}, 90_000);

		test("a sign-in of before groups were e-mail addresses: signed in, with a line to sign in again; Sign in again moves it into the address's group (DEC-239)", async () => {
			const [page] = relay.relay.pagesOf("tab-mcp-extension");
			if (page === undefined)
				throw new Error("the first Chrome is not connected");
			const bound = await relay.store.getBinding(page, Date.now());
			if (bound === undefined)
				throw new Error("the first Chrome is not signed in");
			await step(
				"its binding made one of before, while AI access is off",
				async () => {
					await a.panel.waitFor(READY("#ai-switch"));
					await a.panel.click("#ai-switch");
					await a.panel.waitFor(
						`document.getElementById("state").dataset.state === "off"`,
					);
					await relay.store.putBinding(
						{
							...bound,
							group: legacyAccountKey("google", [
								relay.fakes.endpoints.googleIssuer ?? "",
								relay.fakes.google.sub,
							]),
							legacy: true,
						},
						16,
						Date.now(),
					);
					await a.panel.click("#connect");
				},
			);
			await step(
				"connected: signed in as before, and asked to sign in again",
				async () => {
					const shown = await untilView(a, relay, (v) => v.legacy !== null);
					expect(shown).toMatchObject({
						signedIn: SIGNED_IN,
						addressNote: null,
						legacy:
							"This browser signed in before tab-mcp knew you by your e-mail address. Sign in again to join the group of your e-mail address: all your browsers signed in with that address, with Google or GitHub, then work together.",
						signInAgain: "Sign in again with Google",
						signOut: true,
					});
					expect(shown.members).toHaveLength(1);
				},
			);
			await step(
				"Sign in again: the group moves into the address's, the member stays",
				async () => {
					await a.panel.waitFor(READY("#sign-in-again"));
					await a.panel.click("#sign-in-again");
					const shown = await untilView(
						a,
						relay,
						// Connected again too: before that the panel does not know
						// the relay's providers, and its note names only this one.
						(v) =>
							v.legacy === null && v.addressNote !== null && v.signOut === true,
					);
					expect(shown).toMatchObject({
						signedIn: SIGNED_IN,
						addressNote: ADDRESS_NOTE,
						signInAgain: null,
					});
					await noOtherTabs(a);
					const moved = await relay.store.getBinding(page, Date.now());
					expect(moved).toMatchObject({
						group: testGroupKey("alice@gmail.example"),
						memberId: bound.memberId,
					});
					expect(moved?.legacy).toBeUndefined();
				},
			);
		}, 90_000);
	},
);
