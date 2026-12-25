/**
 * The extension's sign-in at the relay in Firefox, on every pull request
 * (DEC-231 to DEC-233): the panel's button, Firefox's own tab at the relay's
 * `/signin`, the fake provider, the relay's callback and the redirect to
 * `moz-extension://…/signin.html`, which hands the code to the event page;
 * signed in, the tab closed; and Sign out. Before it, Firefox asks for
 * the data a sign-in sends (its optional data collection permissions):
 * declined, no sign-in and the panel says why; allowed, the sign-in; the
 * next sign-in does not ask again. What Chrome's file
 * (extension-signin.browser.test.ts) covers besides runs for Firefox in
 * firefox-signin-full.browser.test.ts.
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
import { SIGN_IN_DECLINED } from "../src/browser.ts";
import { TEST_CONFIRM_DELAY_MS } from "../src/sidepanel/card.ts";
import { findFirefox } from "./firefox.ts";
import { useFirefox } from "./firefox-e2e.ts";
import {
	answerPermissionPrompt,
	buildFirefox,
	clickSignIn,
	openSide,
	otherTabs,
	permissionPrompt,
	SIGNED_IN,
	type Side,
	untilPermissionPrompt,
	untilView,
} from "./firefox-signin.ts";
import { READY, type SignInRelay, startSignInRelay } from "./signin-relay.ts";

setDefaultTimeout(30_000);

const binary = browserTests ? findFirefox() : undefined;
const firefoxOk = useFirefox(binary);

describe.skipIf(!firefoxOk)("signing in at the relay (Firefox)", () => {
	let relay: SignInRelay;
	let built: Awaited<ReturnType<typeof buildFirefox>>;
	let side: Side;

	beforeAll(async () => {
		relay = await startSignInRelay();
		built = await buildFirefox();
		side = await openSide(binary as string, built.outdir, relay, {
			ask: true,
		});
	}, 90_000);

	afterAll(async () => {
		await side?.stop();
		await relay?.stop();
		built?.remove();
	});

	test("Sign in with Google, the sign-in's data declined: no sign-in, the panel says why", async () => {
		const offered = await untilView(side, relay, (v) => v.buttons.length > 0);
		expect(offered.buttons).toEqual(["google", "github"]);
		const authorized = relay.fakes.authorizeRequests.length;
		await clickSignIn(side, "google");
		const prompt = await untilPermissionPrompt(side);
		expect(prompt).toContain("requests additional data collection");
		expect(prompt).toContain("personally identifying information");
		expect(prompt).toContain("authentication information");
		await answerPermissionPrompt(side, false);
		const shown = await untilView(side, relay, (v) => v.problem !== null);
		expect(shown).toMatchObject({
			buttons: ["google", "github"],
			pending: null,
			signedIn: null,
			problem: SIGN_IN_DECLINED,
		});
		expect(relay.fakes.authorizeRequests.length).toBe(authorized);
		expect(await otherTabs(side)).toEqual([]);
	});

	test("Sign in with Google, allowed: signed in through Firefox's tab, which closes", async () => {
		const authorized = relay.fakes.authorizeRequests.length;
		await clickSignIn(side, "google");
		await untilPermissionPrompt(side);
		await answerPermissionPrompt(side, true);
		const shown = await untilView(side, relay, (v) => v.members.length > 0);
		expect(shown).toMatchObject({
			buttons: [],
			pending: null,
			signedIn: SIGNED_IN,
			problem: null,
			signOut: true,
		});
		expect(shown.members).toHaveLength(1);
		expect(shown.members[0]).toContain("This browser");
		expect(relay.fakes.authorizeRequests.length).toBe(authorized + 1);
		for (const end = Date.now() + 5_000; Date.now() < end; await Bun.sleep(100))
			if ((await otherTabs(side)).length === 0) break;
		expect(await otherTabs(side)).toEqual([]);
	});

	test("Sign out: the panel offers the sign-in again", async () => {
		// In this browser's row, asked first, as Remove.
		const signOut = "#members button[data-sign-out]";
		await side.panel.waitFor(READY(signOut));
		const click = `document.querySelector(${JSON.stringify(signOut)}).click()`;
		await side.panel.eval(click);
		await Bun.sleep(TEST_CONFIRM_DELAY_MS + 50);
		await side.panel.eval(click);
		const shown = await untilView(side, relay, (v) => v.buttons.length > 0);
		expect(shown).toMatchObject({
			buttons: ["google", "github"],
			signedIn: null,
			members: [],
			signOut: false,
		});
	});

	test("Sign in again: allowed before, Firefox does not ask", async () => {
		await clickSignIn(side, "google");
		await untilView(side, relay, (v) => v.signedIn === SIGNED_IN);
		expect(await permissionPrompt(side)).toBeNull();
	});
});
