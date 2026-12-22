/**
 * The harness of the Firefox sign-in end-to-end tests
 * (firefox-signin-smoke.browser.test.ts, firefox-signin-full.browser.test.ts):
 * the Firefox test build installed as a temporary add-on, its panel set to
 * a relay with browser sign-in and the relay's fake providers
 * (`signin-relay.ts`) and connected, as `firefox-e2e.ts`'s `start` does with
 * a relay without sign-in. The sign-in tab is Firefox's own: it loads the
 * relay and the fakes on 127.0.0.1 and ends at `moz-extension://…/signin.html`.
 */

import { expect } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { browserTempDir } from "../../../test/browser-dirs.ts";
import { build, FIREFOX_ID } from "../scripts/build.ts";
import { SIGN_IN_DATA } from "../src/browser.ts";
import { Firefox, Tab } from "./firefox.ts";
import { findPanel, setRelay, UUID } from "./firefox-e2e.ts";
import { serve } from "./serve-pages.ts";
import {
	ACCOUNT_VIEW,
	type AccountView,
	READY,
	type SignInRelay,
	signInButton,
} from "./signin-relay.ts";

export const ORIGIN = `moz-extension://${UUID}`;

/** One Firefox with the test build, its panel connected to the relay. */
export interface Side {
	firefox: Firefox;
	panel: Tab;
	/** The page's tab, in a window of its own. */
	tab: Tab;
	site: string;
	/** The tabs open once set up (Firefox's first, about:blank): not the sign-in's. */
	before: Set<string>;
	stop(): Promise<void>;
}

/** The Firefox test build, made once per file into a folder of its own. */
export async function buildFirefox(): Promise<{
	outdir: string;
	remove(): void;
}> {
	const dir = browserTempDir("firefox-signin-build-");
	const outdir = join(dir, "dist");
	await build({ outdir, firefox: true, test: true, minify: false });
	return {
		outdir,
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
}

/**
 * A Firefox with the test build, its panel connected to `relay`. The
 * sign-in's data is allowed before (`allowSignInData`), unless `ask`: then
 * the first sign-in asks for it.
 */
export async function openSide(
	binary: string,
	outdir: string,
	relay: SignInRelay,
	options: { ask?: boolean } = {},
): Promise<Side> {
	const server = serve();
	let firefox: Firefox | undefined;
	const stop = async () => {
		await firefox?.close();
		server.stop(true);
	};
	try {
		firefox = await Firefox.launch(binary, {
			prefs: {
				"extensions.webextensions.uuids": JSON.stringify({
					[FIREFOX_ID]: UUID,
				}),
			},
		});
		expect(await firefox.installExtension(outdir)).toBe(FIREFOX_ID);
		if (options.ask !== true) await allowSignInData(firefox);
		const panel = await findPanel(firefox);
		const site = `http://localhost:${server.port}`;
		const tab = await firefox.newTab(`${site}/plain.html`, "window");
		await setRelay(panel, relay.url);
		await panel.eval(`document.getElementById("connect").click()`);
		await panel.waitFor(
			`document.getElementById("address").textContent`,
			15_000,
		);
		const before = new Set((await firefox.tabs()).map((t) => t.context));
		return { firefox, panel, tab, site, before, stop };
	} catch (error) {
		await stop();
		throw error;
	}
}

export const view = (side: Side) => side.panel.eval<AccountView>(ACCOUNT_VIEW);

/** Wait until the panel's card passes `check`; the card and the relay's log in the error. */
export async function untilView(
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
				`the panel's card stayed ${JSON.stringify(last)}; the relay logged: ${relay.logs.slice(-8).join(" | ")}; the tabs: ${JSON.stringify(await side.firefox.tabs().catch(() => []))}`,
			);
		await Bun.sleep(100);
	}
}

/**
 * "Sign in with <provider>", once its wait is over: a real click, as the
 * panel asks for the sign-in's data in it (`permissions.request` needs the
 * user's gesture, also when the data was allowed before).
 */
export async function clickSignIn(side: Side, provider: string): Promise<void> {
	await side.panel.waitFor(READY(signInButton(provider)));
	await side.panel.click(signInButton(provider));
}

/**
 * Firefox's doorhanger of an extension's `permissions.request`, read and
 * answered through its notification: the doorhanger itself shows only in
 * the window in front, which in headless Firefox need not be the panel's.
 */
const PROMPT = `PopupNotifications.getNotification("addon-webext-permissions")`;

/** What Firefox's permission doorhanger says, in any window, or `null`. */
export async function permissionPrompt(side: Side): Promise<string | null> {
	const texts = await side.firefox.evalChrome<string | null>(
		`(() => { const n = ${PROMPT}; return n ? [n.message, n.mainAction.label, ...n.secondaryActions.map((a) => a.label), JSON.stringify(n.options.customElementOptions?.strings ?? {})].join(" ") : null; })()`,
	);
	return texts.find((t) => t !== null) ?? null;
}

/** Wait for Firefox's permission doorhanger; what it says. */
export async function untilPermissionPrompt(side: Side): Promise<string> {
	const end = Date.now() + 10_000;
	for (;;) {
		const text = await permissionPrompt(side);
		if (text !== null) return text;
		if (Date.now() > end) throw new Error("Firefox asked for no permission");
		await Bun.sleep(100);
	}
}

/** Answer Firefox's permission doorhanger: Allow or Deny. */
export async function answerPermissionPrompt(
	side: Side,
	allow: boolean,
): Promise<void> {
	const answered = await side.firefox.evalChrome<boolean>(
		`(() => { const n = ${PROMPT}; if (!n) return false; (${allow ? "n.mainAction" : "n.secondaryActions[0]"}).callback(); PopupNotifications.remove(n); return true; })()`,
	);
	if (!answered.includes(true)) throw new Error("no permission doorhanger");
}

/**
 * The sign-in's data allowed before (`SIGN_IN_DATA`, as the panel asks for
 * it): granted from Firefox's own code, for the tests that are about the
 * sign-in itself.
 */
export async function allowSignInData(firefox: Firefox): Promise<void> {
	await firefox.evalChrome(
		`(async () => { const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs"); const { WebExtensionPolicy: P } = globalThis; const extension = P.getByID(${JSON.stringify(FIREFOX_ID)}).extension; await ExtensionPermissions.add(${JSON.stringify(FIREFOX_ID)}, { permissions: [], origins: [], data_collection: ${JSON.stringify([...SIGN_IN_DATA])} }, extension); })()`,
	);
}

/** The top-level tabs opened since the side was set up: the sign-in's. */
export async function otherTabs(
	side: Side,
): Promise<{ context: string; url: string }[]> {
	return (await side.firefox.tabs()).filter((t) => !side.before.has(t.context));
}

/** The sign-in tab once it shows the extension's page. */
export async function signInPage(side: Side): Promise<Tab> {
	const end = Date.now() + 15_000;
	for (;;) {
		const found = (await side.firefox.tabs()).find((t) =>
			t.url.startsWith(`${ORIGIN}/signin.html`),
		);
		if (found) return new Tab(side.firefox, found.context);
		if (Date.now() > end)
			throw new Error(
				`no sign-in page; the tabs: ${JSON.stringify(await side.firefox.tabs())}`,
			);
		await Bun.sleep(100);
	}
}

export const SIGNED_IN = "Signed in as alice@gmail.example with Google";
