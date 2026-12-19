/**
 * The relay address set by policy (iteration 54, DEC-238) in Firefox, on
 * every pull request: a Firefox started with a real `policies.json`
 * (`3rdparty` → `Extensions` → `tab-mcp@ractive.ch` → `relay`, through
 * `browser.policies.alternatePath`, managed-policy.ts) and the Firefox test
 * build as a temporary add-on, which reads it from `storage.managed`: the
 * organization's relay is the one used, fixed in Settings. No policy, one
 * that is not valid, and changes (a restart, for Firefox) are in
 * firefox-managed-full.browser.test.ts; Chrome's in
 * extension-managed.browser.test.ts.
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
import { rmSync } from "node:fs";
import { startTestRelay, type TestRelay } from "@ractive-ch/tab-mcp/testing";
import { browserTempDir } from "../../../test/browser-dirs.ts";
import { browserTests } from "../../../test/browser-gate.ts";
import { findFirefox } from "./firefox.ts";
import { useFirefox } from "./firefox-e2e.ts";
import { buildFirefox } from "./firefox-signin.ts";
import {
	firefoxPolicy,
	firefoxWithPolicy,
	MANAGED_VIEW,
	type ManagedView,
	type PolicyFirefox,
	STORED,
	until,
} from "./managed-policy.ts";

setDefaultTimeout(30_000);

const binary = browserTests ? findFirefox() : undefined;
const firefoxOk = useFirefox(binary);

describe.skipIf(!firefoxOk)("the relay address by policy (Firefox)", () => {
	let org: TestRelay;
	let built: Awaited<ReturnType<typeof buildFirefox>>;
	let dir: string;
	let side: PolicyFirefox;

	const view = () => side.panel.eval<ManagedView>(MANAGED_VIEW);

	beforeAll(async () => {
		org = startTestRelay();
		built = await buildFirefox();
		dir = browserTempDir("firefox-policy-");
		side = await firefoxWithPolicy(
			binary as string,
			built.outdir,
			dir,
			firefoxPolicy(org.url),
		);
	}, 90_000);

	afterAll(async () => {
		await side?.stop();
		await org?.stop();
		built?.remove();
		if (dir) rmSync(dir, { recursive: true, force: true });
	});

	test("a valid policy: the organization's relay, fixed, and AI access to it", async () => {
		expect(
			await side.panel.eval(
				`browser.storage.managed.get("relay").then((items) => items.relay)`,
			),
		).toBe(org.url);
		const shown = await until(
			view,
			(v) => v.relay === org.url,
			"the organization's relay not shown",
		);
		expect(shown).toMatchObject({
			readOnly: true,
			note: "Set by your organization.",
			save: false,
			problem: null,
			blocked: [],
		});
		await side.panel.eval(`document.getElementById("connect").click()`);
		const on = await until(view, (v) => v.address !== "", "no address");
		expect(on.address).toStartWith(org.url);
		// The policy's address is not stored as the user's.
		expect(await side.panel.eval(STORED("relay"))).toBeNull();
	});
});
