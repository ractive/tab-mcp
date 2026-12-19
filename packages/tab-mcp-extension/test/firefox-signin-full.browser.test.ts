/**
 * The rest of the extension's sign-in in Firefox, in the full browser run
 * only (browser-full.yml; locally `bun run test:browser firefox`): the
 * provider's refusal on the sign-in page and in the panel, the sign-in tab
 * closed before the provider answered, two Firefoxes signed in with one
 * e-mail address listing each other (one at Google, one at GitHub after
 * choosing that address on the extension's page, DEC-239), an organisation
 * allowed for auto-connect in one listed and announced in the other and
 * removed there (iteration 55), renaming one and removing the other. The
 * smoke part is
 * firefox-signin-smoke.browser.test.ts.
 *
 * Needs Firefox 140 or newer, as firefox-smoke.browser.test.ts.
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
import { step } from "../../../test/step.ts";
import { LIST_TABS_HINT } from "../../tab-mcp/src/signin/route.ts";
import { testGroupKey } from "../../tab-mcp/test/signin-fixture.ts";
import { TEST_CONFIRM_DELAY_MS } from "../src/sidepanel/card.ts";
import { TAB_CLOSED } from "../src/worker/signin.ts";
import { findFirefox, Tab } from "./firefox.ts";
import { useFirefox } from "./firefox-e2e.ts";
import {
	buildFirefox,
	clickSignIn,
	ORIGIN,
	openSide,
	otherTabs,
	SIGNED_IN,
	type Side,
	signInPage,
	untilView,
} from "./firefox-signin.ts";
import {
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
	startSignInRelay,
	twoAddresses,
} from "./signin-relay.ts";

setDefaultTimeout(30_000);

const binary = browserTests ? findFirefox() : undefined;
const firefoxOk = useFirefox(binary);

/** The name the first Firefox is renamed to. */
const NEW_NAME = "work Firefox";

describe.skipIf(!firefoxOk)("signing in at the relay (Firefox, full)", () => {
	let relay: SignInRelay;
	let built: Awaited<ReturnType<typeof buildFirefox>>;
	let side: Side;
	let second: Side | undefined;

	beforeAll(async () => {
		relay = await startSignInRelay({ autoConnect: true });
		built = await buildFirefox();
		side = await openSide(binary as string, built.outdir, relay);
	}, 90_000);

	afterAll(async () => {
		await second?.stop();
		await side?.stop();
		await relay?.stop();
		built?.remove();
	});

	/** Close every sign-in tab, and wait until they are gone. */
	async function closeOtherTabs(): Promise<void> {
		for (const t of await otherTabs(side))
			await new Tab(side.firefox, t.context).close().catch(() => {});
		for (const end = Date.now() + 5_000; Date.now() < end; await Bun.sleep(100))
			if ((await otherTabs(side)).length === 0) return;
		expect(await otherTabs(side)).toEqual([]);
	}

	test("the provider refuses: its page and the panel say so, the tab stays open", async () => {
		relay.fakes.deny = "access_denied";
		try {
			await clickSignIn(side, "google");
			const page = await signInPage(side);
			const said =
				"Google did not sign you in: the sign-in was cancelled or refused.";
			expect(await page.waitFor(PAGE_ANSWER)).toEqual({
				ok: false,
				text: said,
			});
			expect(await page.eval<string>("location.href")).toBe(
				`${ORIGIN}/signin.html`,
			);
			const shown = await untilView(side, relay, (v) => v.problem !== null);
			expect(shown).toMatchObject({
				problem: said,
				pending: null,
				signedIn: null,
				buttons: ["google", "github"],
			});
			// Still open a while later (a sign-in that ends closes its tab as the
			// worker takes the answer, which the panel shows by now).
			await Bun.sleep(300);
			expect((await otherTabs(side)).map((t) => t.url)).toEqual([
				`${ORIGIN}/signin.html`,
			]);
		} finally {
			await closeOtherTabs();
			relay.reset();
		}
	});

	test("the sign-in tab closed while the provider has not answered: the panel says so", async () => {
		const held = gate();
		relay.fakes.hold = held.promise;
		try {
			const authorized = relay.fakes.authorizeRequests.length;
			await clickSignIn(side, "google");
			await untilView(side, relay, (v) => v.pending !== null);
			for (
				const end = Date.now() + 10_000;
				relay.fakes.authorizeRequests.length === authorized;
				await Bun.sleep(50)
			)
				if (Date.now() > end) throw new Error("the provider was never asked");
			const tabs = await otherTabs(side);
			expect(tabs).toHaveLength(1);
			await new Tab(side.firefox, tabs[0]?.context as string).close();
			const shown = await untilView(side, relay, (v) => v.problem !== null);
			expect(shown).toMatchObject({
				problem: TAB_CLOSED,
				pending: null,
				signedIn: null,
				buttons: ["google", "github"],
			});
		} finally {
			await closeOtherTabs();
			held.open();
			relay.reset();
		}
	});

	test("two Firefoxes signed in with the same address, one at Google, one at GitHub after choosing it, list each other", async () => {
		await step("the first signs in", async () => {
			await clickSignIn(side, "google");
			const shown = await untilView(side, relay, (v) => v.members.length === 1);
			expect(shown.signedIn).toBe(SIGNED_IN);
		});
		const other = await openSide(binary as string, built.outdir, relay);
		second = other;
		twoAddresses(relay, "alice@gmail.example");
		try {
			await step(
				"the second signs in with GitHub: its page asks which address",
				async () => {
					await clickSignIn(other, "github");
					const page = await signInPage(other);
					expect(await page.waitFor(PAGE_ANSWER)).toEqual({
						choose: ["alice@github.example", "alice@gmail.example"],
					});
					expect(await page.eval<boolean>(PICK("alice@gmail.example"))).toBe(
						true,
					);
				},
			);
			await step(
				"signed in as that address, in the first's group",
				async () => {
					const shown = await untilView(
						other,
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
				},
			);
		} finally {
			relay.reset();
		}
		await step("the first lists it and announces it", async () => {
			const shown = await untilView(side, relay, (v) => v.notice !== null);
			expect(shown.members).toHaveLength(2);
			expect(
				shown.members.filter((m) => m.endsWith("with GitHub")),
			).toHaveLength(1);
			expect(shown.notice).toContain(
				"signed in with your e-mail address and is now one of your browsers",
			);
		});
	}, 90_000);

	test("auto-connect (iteration 55): an organisation allowed in the first is listed and announced in the second, which can remove it for both", async () => {
		const other = second;
		const issuers = relay.issuers;
		if (other === undefined || issuers === undefined)
			throw new Error("no second Firefox, or no test issuers");
		const untilAuto = async (
			at: Side,
			check: (v: AutoConnectView) => boolean,
		) => {
			const end = Date.now() + 20_000;
			let last: AutoConnectView | undefined;
			for (;;) {
				last = await at.panel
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
		await step(
			"the first allows an organisation by its Issuer URL",
			async () => {
				await untilAuto(side, (v) => v.shown && v.form);
				await side.panel.eval(ADD_ORGANISATION(issuers.acme));
				await untilAuto(side, (v) => v.confirm !== null);
				await side.panel.waitFor(READY("#trust-allow"));
				await side.panel.eval(`document.getElementById("trust-allow").click()`);
				const shown = await untilAuto(side, (v) => v.trusts.length === 1);
				expect(shown.trusts).toEqual([
					`Claude ${issuers.acme} · allowed in this browser`,
				]);
			},
		);
		await step("the second lists it, and announces it", async () => {
			const shown = await untilAuto(other, (v) => v.trusts.length === 1);
			expect(shown.trusts[0]).toStartWith(
				`Claude ${issuers.acme} · allowed in “`,
			);
			const account = await untilView(other, relay, (v) =>
				(v.notice ?? "").includes("Auto-connect from Claude"),
			);
			expect(account.notice).toContain(`(${issuers.acme}) was allowed in “`);
		});
		await step("Remove in the second ends it for both", async () => {
			const remove = JSON.stringify(
				`#trusts button[data-trust="${issuers.acme}"]`,
			);
			await other.panel.eval(`document.querySelector(${remove}).click()`);
			await Bun.sleep(TEST_CONFIRM_DELAY_MS + 50);
			await other.panel.eval(`document.querySelector(${remove}).click()`);
			await untilAuto(other, (v) => v.trusts.length === 0);
			await untilAuto(side, (v) => v.trusts.length === 0);
			expect(
				await relay.store.listTrusts(testGroupKey("alice@gmail.example")),
			).toEqual([]);
		});
	}, 90_000);

	test("Rename in the first names it so in the second and for the AI app; Remove there signs the second out, and the AI app no longer reaches it", async () => {
		const other = second;
		if (other === undefined) throw new Error("no second Firefox");
		const app = await groupClient(relay, "tab-mcp-extension-firefox");
		try {
			const self = await side.panel.eval<string>(SELF_ID);
			const otherId = await other.panel.eval<string>(SELF_ID);
			/** The second's tab, as the AI app's list_tabs names it. */
			let otherTab = "";
			await step("the AI app reaches both through the relay", async () => {
				const listed = await listTabs(app);
				expect(listed.browsers.map((x) => x.member).sort()).toEqual(
					[self, otherId].sort(),
				);
				otherTab =
					listed.tabs.find((t) => t.tab.startsWith(`${otherId}:`))?.tab ?? "";
				expect(otherTab).not.toBe("");
				const info = await callTool(app, "page_info", { tab: otherTab });
				expect(info.isError).toBeFalsy();
				expect(info.structuredContent).toMatchObject({
					url: `${other.site}/plain.html`,
				});
			});
			await step("Rename in the first: its field, Save", async () => {
				await side.panel.eval(
					`document.querySelector('button[data-rename="${self}"]').click()`,
				);
				const field = `#members li[data-member="${self}"] input`;
				await side.panel.waitFor(
					`document.querySelector(${JSON.stringify(field)}) !== null`,
				);
				await side.panel.eval(`(() => {
					document.querySelector(${JSON.stringify(field)}).value = ${JSON.stringify(NEW_NAME)};
					document.querySelector('#members li[data-member="${self}"] button[type="submit"]').click();
				})()`);
				const shown = await untilView(side, relay, (v) =>
					v.members.includes(`${NEW_NAME} This browser online · with Google`),
				);
				expect(shown.members).toHaveLength(2);
			});
			await step("the second lists the first by its new name", async () => {
				const shown = await untilView(other, relay, (v) =>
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
				const remove = JSON.stringify(`button[data-remove="${otherId}"]`);
				await side.panel.eval(`document.querySelector(${remove}).click()`);
				expect(
					await side.panel.eval(
						`[document.querySelector(${remove}).textContent, document.querySelector(${remove}).hasAttribute("data-armed"), document.getElementById("members-note").textContent]`,
					),
				).toEqual([
					"Remove? Click again",
					true,
					"Removing a browser signs it out: AI apps connected to all your browsers can no longer reach it. If it signs in again, you are told here.",
				]);
				// The second click confirms only after the panel's delay.
				await Bun.sleep(TEST_CONFIRM_DELAY_MS + 50);
				await side.panel.eval(`document.querySelector(${remove}).click()`);
			});
			await step("the second is signed out and says why", async () => {
				const shown = await untilView(other, relay, (v) => v.signedIn === null);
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
					side,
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
					listed.tabs.filter((t) => t.tab.startsWith(`${otherId}:`)),
				).toEqual([]);
				const info = await callTool(app, "page_info", { tab: otherTab });
				expect(info.isError).toBe(true);
				expect(info.content[0]?.text).toContain(LIST_TABS_HINT);
			});
		} finally {
			await app.close();
		}
	}, 90_000);
});
