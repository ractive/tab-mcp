/**
 * The relay address set by policy (iteration 54, DEC-238) in Firefox, in the
 * full browser run: one profile, Firefox started four times with another
 * `policies.json` each (managed-policy.ts), since Firefox reads policy only
 * at its start: none (the user's relay, Settings to change), a valid one
 * (the organization's relay replaces the user's, which stays stored), one
 * that is not valid (AI access off, connect refused, the panel says why),
 * none again (the user's relay back). Each start compares the policy with
 * the one the worker saw last, the way a change while Firefox was closed
 * reaches it. A valid policy from the first start is
 * firefox-managed-smoke.browser.test.ts.
 *
 * Needs Firefox 140 or newer, as firefox-smoke.browser.test.ts.
 */

import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { startTestRelay, type TestRelay } from "@ractive-ch/tab-mcp/testing";
import { browserTempDir } from "../../../test/browser-dirs.ts";
import { browserTests } from "../../../test/browser-gate.ts";
import { DEFAULT_RELAY } from "../src/relay.ts";
import {
	FIREFOX_NO_POLICY,
	managedProblemText,
	managedRelay,
} from "../src/worker/managed.ts";
import { findFirefox } from "./firefox.ts";
import { setRelay, useFirefox } from "./firefox-e2e.ts";
import { buildFirefox } from "./firefox-signin.ts";
import {
	firefoxPolicy,
	firefoxWithPolicy,
	MANAGED_VIEW,
	type ManagedView,
	type PolicyFirefox,
	SEND,
	STORED,
	until,
} from "./managed-policy.ts";

setDefaultTimeout(60_000);

const NOT_VALID = "http://example.com";

const binary = browserTests ? findFirefox() : undefined;
const firefoxOk = useFirefox(binary);

describe.skipIf(!firefoxOk)(
	"the relay address by policy, changed (Firefox)",
	() => {
		let user: TestRelay;
		let org: TestRelay;
		let built: Awaited<ReturnType<typeof buildFirefox>>;
		let dir: string;
		let profile: string;
		let side: PolicyFirefox | undefined;

		const panel = () => (side as PolicyFirefox).panel;
		const view = () => panel().eval<ManagedView>(MANAGED_VIEW);
		/** Firefox (again) with the same profile and `policy`. */
		async function start(policy: Record<string, unknown> | undefined) {
			side = await firefoxWithPolicy(
				binary as string,
				built.outdir,
				dir,
				policy,
				profile,
			);
		}
		async function connect(): Promise<string> {
			await panel().eval(`document.getElementById("connect").click()`);
			return (await until(view, (v) => v.address !== "", "no address")).address;
		}

		beforeAll(async () => {
			user = startTestRelay();
			org = startTestRelay();
			built = await buildFirefox();
			dir = browserTempDir("firefox-policy-");
			profile = join(dir, "profile");
		}, 90_000);

		afterEach(async () => {
			await side?.stop();
			side = undefined;
		});

		afterAll(async () => {
			await user?.stop();
			await org?.stop();
			built?.remove();
			if (dir) rmSync(dir, { recursive: true, force: true });
		});

		test("no policy: the user's relay, Settings to change", async () => {
			await start(undefined);
			expect(
				await panel().eval(
					`browser.storage.managed.get("relay").then(() => "read", (error) => String(error))`,
				),
			).toContain(FIREFOX_NO_POLICY);
			expect(await view()).toMatchObject({
				relay: DEFAULT_RELAY,
				readOnly: false,
				note: null,
				save: true,
				problem: null,
				blocked: [],
			});
			await setRelay(panel(), user.url);
			expect(await connect()).toStartWith(user.url);
		});

		test("a valid policy at the next start: the organization's relay; the user's kept", async () => {
			await start(firefoxPolicy(org.url));
			const shown = await until(
				view,
				(v) => v.relay === org.url,
				"the organization's relay not shown",
			);
			// A change of relay: AI access off, for the user to turn on.
			expect(shown).toMatchObject({
				readOnly: true,
				note: "Set by your organization.",
				save: false,
				problem: null,
				on: false,
				blocked: [],
			});
			expect(await panel().eval(STORED("relay"))).toBe(user.url);
			expect(await connect()).toStartWith(org.url);
			// The address is not the user's to change while the policy sets it.
			await panel().eval(SEND({ type: "set-relay", relay: user.url }));
			// Run by now (`SEND`); a moment for what it would have started.
			await Bun.sleep(200);
			expect(await view()).toMatchObject({ relay: org.url, readOnly: true });
			expect(await panel().eval(STORED("relay"))).toBe(user.url);
		});

		test("a policy that is not valid: AI access off, connect refused, the panel says why", async () => {
			await start(firefoxPolicy(NOT_VALID));
			const expected = managedProblemText(managedRelay(NOT_VALID));
			const shown = await until(
				view,
				(v) => v.problem === expected,
				"no problem line",
			);
			expect(shown).toMatchObject({
				relay: NOT_VALID,
				readOnly: true,
				note: "Set by your organization.",
				save: false,
				on: false,
				address: "",
				blocked: ["ai-switch", "connect", "disconnect-all"],
			});
			await panel().eval(SEND({ type: "connect" }));
			// Run by now (`SEND`); a moment for what it would have started.
			await Bun.sleep(200);
			expect(await view()).toMatchObject({
				on: false,
				address: "",
				problem: expected,
			});
			expect(await panel().eval(STORED("relay"))).toBe(user.url);
		});

		test("the policy taken away at the next start: the user's relay again", async () => {
			await start(undefined);
			const shown = await until(
				view,
				(v) => v.relay === user.url && !v.readOnly,
				"the user's relay not back",
			);
			expect(shown).toMatchObject({
				note: null,
				save: true,
				problem: null,
				on: false,
				blocked: [],
			});
			expect(await connect()).toStartWith(user.url);
		});
	},
);
