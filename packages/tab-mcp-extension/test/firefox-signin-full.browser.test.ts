/**
 * The rest of the extension's sign-in in Firefox, in the full browser run
 * only (browser-full.yml; locally `bun run test:browser firefox`): the
 * provider's refusal on the sign-in page and in the panel, the sign-in tab
 * closed before the provider answered, and two Firefoxes signed in with one
 * account listing each other. The smoke part is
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
	gate,
	PAGE_ANSWER,
	type SignInRelay,
	startSignInRelay,
} from "./signin-relay.ts";

setDefaultTimeout(30_000);

const binary = browserTests ? findFirefox() : undefined;
const firefoxOk = useFirefox(binary);

describe.skipIf(!firefoxOk)("signing in at the relay (Firefox, full)", () => {
	let relay: SignInRelay;
	let built: Awaited<ReturnType<typeof buildFirefox>>;
	let side: Side;
	let second: Side | undefined;

	beforeAll(async () => {
		relay = await startSignInRelay();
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
			await Bun.sleep(1_000);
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

	test("two Firefoxes signed in with the same account list each other", async () => {
		await step("the first signs in", async () => {
			await clickSignIn(side, "google");
			await untilView(side, relay, (v) => v.members.length === 1);
		});
		const other = await openSide(binary as string, built.outdir, relay);
		second = other;
		await step("the second signs in with the same account", async () => {
			await clickSignIn(other, "google");
			const shown = await untilView(
				other,
				relay,
				(v) => v.members.length === 2,
			);
			expect(shown.signedIn).toBe(SIGNED_IN);
			expect(
				shown.members.filter((m) => m.includes("this browser")),
			).toHaveLength(1);
		});
		await step("the first lists it and announces it", async () => {
			const shown = await untilView(side, relay, (v) => v.notice !== null);
			expect(shown.members).toHaveLength(2);
			expect(shown.notice).toContain(
				"signed in with your account and is now one of your browsers",
			);
		});
	}, 90_000);
});
