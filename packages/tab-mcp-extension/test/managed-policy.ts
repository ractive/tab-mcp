/**
 * The relay address set by policy (DEC-238), for the browser tests of
 * extension-managed*.browser.test.ts (Chrome) and firefox-managed-*.browser.test.ts:
 * a real policy, read by the browser and handed to the extension's
 * `storage.managed`, not a stub of it.
 *
 * - Chrome for Testing: its policy test page, `chrome://policy/test`, which
 *   takes extension policies too (a namespace per extension id) and applies
 *   them at once through Chrome's policy service: the schema check, the
 *   managed storage and `storage.onChanged` ("managed") as with a policy
 *   from the platform. Chrome for Testing on macOS takes no policy from
 *   `defaults write` in its own domain (`com.google.chrome.for.testing`,
 *   `….extensions.<id>`): chrome://policy shows none, neither for Chrome nor
 *   for the extension; the platform's other places (configuration profiles,
 *   `/etc/opt/chrome/policies` on Linux) are the machine's, not a test's.
 * - Firefox: a `policies.json` in a folder of the test's, named by the pref
 *   `browser.policies.alternatePath`, which Firefox takes only in automation
 *   (`Cu.isInAutomation`: the pref
 *   `security.turn_off_all_security_so_that_viruses_can_take_over_this_computer`
 *   and `MOZ_DISABLE_NONLOCAL_CONNECTIONS=1`, which refuses every connection
 *   to an address that is not this machine's). The same JSON policies
 *   provider as a `distribution/policies.json` next to Firefox, without a
 *   change to the test Firefox's installation. Firefox reads policy only at
 *   its start (MDN), and the temporary add-on gets it from
 *   `3rdparty` → `Extensions` → `tab-mcp@ractive.ch`.
 */

import { expect } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { startTestRelay, type TestRelay } from "@ractive-ch/tab-mcp/testing";
import { browserTempDir } from "../../../test/browser-dirs.ts";
import { build, FIREFOX_ID } from "../scripts/build.ts";
import { PANEL_PORT, type PanelCommand } from "../src/protocol.ts";
import { Browser, type Page, type Served } from "./browser.ts";
import { Firefox, type Tab } from "./firefox.ts";
import { findPanel, UUID } from "./firefox-e2e.ts";

/** What the panel shows of the relay address and AI access. */
export interface ManagedView {
	/** The address in Settings. */
	relay: string;
	readOnly: boolean;
	/** "Set by your organization.", if shown. */
	note: string | null;
	/** The Save button shown. */
	save: boolean;
	/** The panel's problem line, if shown. */
	problem: string | null;
	/** The AI access switch on. */
	on: boolean;
	/** The controls that take no click (`aria-disabled`). */
	blocked: string[];
	/** The address the AI apps use, once connected. */
	address: string;
}

export const MANAGED_VIEW = `(() => {
	const $ = (id) => document.getElementById(id);
	return {
		relay: $("relay").value,
		readOnly: $("relay").readOnly,
		note: $("relay-managed").hidden ? null : $("relay-managed").textContent.trim(),
		save: !$("relay-save").hidden,
		problem: $("problem").hidden ? null : $("problem").textContent,
		on: $("ai-switch").checked,
		blocked: ["ai-switch", "connect", "disconnect-all"].filter((id) => $(id).getAttribute("aria-disabled") === "true"),
		address: $("address").textContent,
	};
})()`;

/**
 * A setting the worker keeps (IndexedDB `tab-mcp`, store `settings`,
 * `worker/kv.ts`), read in an extension page: the panel's.
 */
export const STORED = (key: string) => `new Promise((resolve, reject) => {
	const open = indexedDB.open("tab-mcp");
	open.onerror = () => reject(open.error);
	open.onsuccess = () => {
		const db = open.result;
		const read = db.transaction("settings").objectStore("settings").get(${JSON.stringify(key)});
		read.onsuccess = () => { db.close(); resolve(read.result ?? null); };
		read.onerror = () => { db.close(); reject(read.error); };
	};
})`;

/**
 * `command` sent to the worker from an extension page on a port of its own,
 * as a panel sends it: past the panel's own refusal of a click on a control
 * that takes none, so the test sees the worker's. Resolves once the worker
 * has run it: the worker runs a panel's commands one after the other, so
 * the answer to a "calls" sent after it comes only then (iteration 56: no
 * fixed wait for a refusal).
 */
export const SEND = (
	command: PanelCommand,
) => `new Promise((resolve, reject) => {
	const port = chrome.runtime.connect({ name: ${JSON.stringify(PANEL_PORT)} });
	// The worker went (a restart) or never answered: fail here, saying so,
	// not at the test's timeout.
	const timer = setTimeout(() => {
		port.disconnect();
		reject(new Error(${JSON.stringify(`the worker did not run ${command.type} in 5 s`)}));
	}, 5000);
	port.onDisconnect.addListener(() => {
		clearTimeout(timer);
		reject(new Error("the worker's port closed before it ran the command"));
	});
	port.onMessage.addListener((message) => {
		if (message?.type !== "calls") return;
		clearTimeout(timer);
		port.disconnect();
		resolve(true);
	});
	port.postMessage(${JSON.stringify(command)});
	port.postMessage({ type: "calls", open: true });
})`;

/**
 * Set the extension `id`'s policy in Chrome to `values` (none: `{}`), as
 * mandatory user policy from the platform, through `chrome://policy/test`
 * in a window of its own (the side panel's window keeps its tab in front).
 * Each call replaces the test policies before.
 */
export async function setChromePolicy(
	browser: Browser,
	id: string,
	values: Record<string, unknown>,
): Promise<void> {
	const page = await browser.newPage("chrome://policy/test", { window: true });
	try {
		await page.eval(`import("chrome://policy/test/policy_test_browser_proxy.js").then(async (m) => {
			const rows = Object.entries(${JSON.stringify(values)}).map(([name, value]) => ({
				namespace: ${JSON.stringify(id)},
				name,
				value,
				source: m.SourceNamesToValues.platform,
				scope: m.ScopeNamesToValues.user,
				level: m.LevelNamesToValues.mandatory,
			}));
			await m.PolicyTestBrowserProxy.applyTestPolicies(JSON.stringify(rows), "");
			return true;
		})`);
	} finally {
		await page.close();
	}
}

const SITE = "https://site.test";

/** The test page, served through the DevTools Protocol. */
async function serve(url: string): Promise<Served> {
	const { origin, pathname } = new URL(url);
	if (origin !== SITE || pathname !== "/plain.html")
		return { status: 404, body: "not found" };
	return {
		status: 200,
		headers: { "content-type": "text/html; charset=utf-8" },
		body: await Bun.file(join(import.meta.dir, "pages", "plain.html")).bytes(),
	};
}

/** A Chrome with the test build, its side panel, and two relays. */
export interface ChromeSide {
	browser: Browser;
	panel: Page;
	/** The user's relay, saved in Settings; and the organization's. */
	user: TestRelay;
	org: TestRelay;
	view(): Promise<ManagedView>;
	/** Wait until the panel's view passes `check`. */
	untilView(
		check: (v: ManagedView) => boolean,
		what: string,
	): Promise<ManagedView>;
	/** The extension's policy now `values` (none: `{}`). */
	policy(values: Record<string, unknown>): Promise<void>;
	/** AI access on with the panel's button; the address the AI apps get. */
	connect(): Promise<string>;
	stop(): Promise<void>;
}

/**
 * Chrome for Testing (`binary`) with the test build, no policy, its side
 * panel opened by a click on the icon, and the user's relay (one of two
 * started here) saved in Settings, as extension.browser.test.ts's setRelay.
 */
export async function chromeSide(binary: string): Promise<ChromeSide> {
	const user = startTestRelay();
	const org = startTestRelay();
	const dir = browserTempDir("managed-build-");
	let browser: Browser | undefined;
	const stop = async () => {
		await browser?.close();
		await user.stop();
		await org.stop();
		rmSync(dir, { recursive: true, force: true });
	};
	try {
		const outdir = join(dir, "dist");
		await build({ outdir, test: true, minify: false });
		const b = await Browser.launch(binary, { extension: outdir, serve });
		browser = b;
		const id = b.extensionId as string;
		const tab = await b.newPage(`${SITE}/plain.html`);
		await b.closeTabsBut(tab);
		await b.clickIcon(tab);
		const panelUrl = `chrome-extension://${id}/sidepanel/index.html`;
		const target = await b.waitForTarget((t) => t.url === panelUrl);
		const panel = await b.attach(target.targetId);
		await panel.waitFor(`document.getElementById("relay").value !== ""`);
		await panel.waitFor(`innerWidth > 0 && innerHeight > 0`);
		await panel.eval(`document.querySelector("details.settings").open = true`);
		await panel.eval(`(() => {
			document.getElementById("relay").value = ${JSON.stringify(user.url)};
			document.getElementById("relay-form").requestSubmit();
			document.getElementById("relay").value = "";
		})()`);
		await panel.waitFor(
			`document.getElementById("relay").value === ${JSON.stringify(user.url)}`,
		);
		const view = () => panel.eval<ManagedView>(MANAGED_VIEW);
		const untilView = (check: (v: ManagedView) => boolean, what: string) =>
			until(view, check, what).catch((error: unknown) => {
				throw new Error(
					`${error}; the worker said: ${b.extensionWorker?.console.slice(-5).join(" | ") || "nothing"}`,
				);
			});
		return {
			browser: b,
			panel,
			user,
			org,
			view,
			untilView,
			policy: (values) => setChromePolicy(b, id, values),
			async connect() {
				await panel.click("#connect");
				return (await untilView((v) => v.address !== "", "no address")).address;
			},
			stop,
		};
	} catch (error) {
		await stop();
		throw error;
	}
}

/** The Firefox policy that sets the extension's `relay` to `relay`. */
export function firefoxPolicy(relay: unknown): Record<string, unknown> {
	return {
		policies: {
			"3rdparty": { Extensions: { [FIREFOX_ID]: { relay } } },
		},
	};
}

/**
 * What a Firefox needs to start with `policy` (a `policies.json`'s
 * content), written into `dir`: its prefs and environment.
 */
export async function firefoxPolicyLaunch(
	dir: string,
	policy: Record<string, unknown>,
): Promise<{
	prefs: Record<string, string | boolean>;
	env: Record<string, string>;
}> {
	const file = join(dir, "policies.json");
	await Bun.write(file, JSON.stringify(policy));
	return {
		prefs: {
			"browser.policies.alternatePath": file,
			"security.turn_off_all_security_so_that_viruses_can_take_over_this_computer": true,
		},
		env: { MOZ_DISABLE_NONLOCAL_CONNECTIONS: "1" },
	};
}

/** A Firefox with the test build, started with a policy or none. */
export interface PolicyFirefox {
	firefox: Firefox;
	panel: Tab;
	stop(): Promise<void>;
}

/**
 * Start `binary` with `policy` (a `policies.json`'s content, written into
 * `dir`; `undefined`: none) and install the Firefox test build in `outdir`
 * as a temporary add-on; its panel once the worker's state is in it. With
 * `profile`, that profile is kept for the next start, and so is the
 * add-on's storage when Firefox removes the temporary add-on
 * (`extensions.webextensions.keepStorageOnUninstall`): the next start
 * installs it again with its settings, as a restart finds an installed
 * extension's. Firefox reads policy only at its start, so a change of
 * policy is a restart.
 */
export async function firefoxWithPolicy(
	binary: string,
	outdir: string,
	dir: string,
	policy: Record<string, unknown> | undefined,
	profile?: string,
): Promise<PolicyFirefox> {
	const launch =
		policy === undefined
			? { prefs: {}, env: {} }
			: await firefoxPolicyLaunch(dir, policy);
	const firefox = await Firefox.launch(binary, {
		prefs: {
			"extensions.webextensions.uuids": JSON.stringify({ [FIREFOX_ID]: UUID }),
			"extensions.webextensions.keepStorageOnUninstall": true,
			"extensions.webextensions.keepUuidOnUninstall": true,
			...launch.prefs,
		},
		env: launch.env,
		...(profile !== undefined ? { profile } : {}),
	});
	try {
		expect(await firefox.installExtension(outdir)).toBe(FIREFOX_ID);
		const panel = await findPanel(firefox);
		await panel.waitFor(`document.getElementById("relay")?.value !== ""`);
		return { firefox, panel, stop: () => firefox.close() };
	} catch (error) {
		await firefox.close();
		throw error;
	}
}

/** Wait until `read()` passes `check`; the last value in the error. */
export async function until<T>(
	read: () => Promise<T>,
	check: (value: T) => boolean,
	what: string,
	timeoutMs = 15_000,
): Promise<T> {
	const end = Date.now() + timeoutMs;
	let last: T | undefined;
	let failed: unknown;
	for (;;) {
		try {
			last = await read();
			if (check(last)) return last;
		} catch (error) {
			failed = error;
		}
		if (Date.now() > end)
			throw new Error(
				`${what}: still ${JSON.stringify(last)}${failed ? ` (${failed})` : ""}`,
			);
		await Bun.sleep(100);
	}
}
