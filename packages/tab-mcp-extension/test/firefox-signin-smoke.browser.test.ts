/**
 * The extension's sign-in at the relay in Firefox, on every pull request
 * (DEC-231 to DEC-233): the panel's button, Firefox's own tab at the relay's
 * `/signin`, the fake provider, the relay's callback and the redirect to
 * `moz-extension://…/signin.html`, which hands the code to the event page;
 * signed in, the tab closed; and Sign out. What Chrome's file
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
import { findFirefox } from "./firefox.ts";
import { useFirefox } from "./firefox-e2e.ts";
import {
	buildFirefox,
	clickSignIn,
	openSide,
	otherTabs,
	SIGNED_IN,
	type Side,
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
		side = await openSide(binary as string, built.outdir, relay);
	}, 90_000);

	afterAll(async () => {
		await side?.stop();
		await relay?.stop();
		built?.remove();
	});

	test("Sign in with Google: signed in through Firefox's tab, which closes", async () => {
		const offered = await untilView(side, relay, (v) => v.buttons.length > 0);
		expect(offered.buttons).toEqual(["google", "github"]);
		const authorized = relay.fakes.authorizeRequests.length;
		await clickSignIn(side, "google");
		const shown = await untilView(side, relay, (v) => v.members.length > 0);
		expect(shown).toMatchObject({
			buttons: [],
			pending: null,
			signedIn: SIGNED_IN,
			problem: null,
			signOut: true,
		});
		expect(shown.members).toHaveLength(1);
		expect(shown.members[0]).toContain("this browser");
		expect(relay.fakes.authorizeRequests.length).toBe(authorized + 1);
		for (const end = Date.now() + 5_000; Date.now() < end; await Bun.sleep(100))
			if ((await otherTabs(side)).length === 0) break;
		expect(await otherTabs(side)).toEqual([]);
	});

	test("Sign out: the panel offers the sign-in again", async () => {
		await side.panel.waitFor(READY("#sign-out"));
		await side.panel.eval(`document.getElementById("sign-out").click()`);
		const shown = await untilView(side, relay, (v) => v.buttons.length > 0);
		expect(shown).toMatchObject({
			buttons: ["google", "github"],
			signedIn: null,
			members: [],
			signOut: false,
		});
	});
});
