/**
 * The relay address set by policy (iteration 54, DEC-238) in Chrome for
 * Testing, in the full browser run: a real extension policy set through
 * Chrome's policy test page (`chrome://policy/test`, managed-policy.ts),
 * changed while Chrome runs, as an administrator's change reaches a running
 * Chrome: none, valid, not valid, taken away. The pull requests' case (a
 * valid policy) is extension-managed.browser.test.ts. The unit tests
 * (managed.test.ts, connection.test.ts, sidepanel.test.ts) stub
 * `storage.managed`; this is the browser's own policy path, its schema and
 * its `storage.onChanged`.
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
import { browserTests } from "../../../test/browser-gate.ts";
import { managedProblemText, managedRelay } from "../src/worker/managed.ts";
import { chromeMajor, findChromeForTesting } from "./browser.ts";
import { type ChromeSide, chromeSide, SEND, STORED } from "./managed-policy.ts";

setDefaultTimeout(30_000);

const NOT_VALID = "http://example.com";

const found = browserTests ? findChromeForTesting() : undefined;
const chrome =
	found !== undefined && chromeMajor(found) >= 156 ? found : undefined;
if (browserTests && chrome === undefined && process.env["CI"])
	throw new Error(
		"Chrome for Testing 156 or newer is needed for the extension's end-to-end tests in CI",
	);

describe.skipIf(chrome === undefined)(
	"the relay address by policy, changed (Chrome)",
	() => {
		let side: ChromeSide;

		beforeAll(async () => {
			side = await chromeSide(chrome as string);
		}, 90_000);

		afterAll(async () => {
			await side?.stop();
		});

		test("no policy: the user's relay, Settings to change", async () => {
			expect(
				await side.browser.extensionWorker?.eval(
					"chrome.storage.managed.get(null).then((items) => JSON.stringify(items))",
				),
			).toBe("{}");
			expect(await side.view()).toMatchObject({
				relay: side.user.url,
				readOnly: false,
				note: null,
				save: true,
				problem: null,
				blocked: [],
			});
			expect(await side.connect()).toStartWith(side.user.url);
		});

		test("a valid policy: the organization's relay, fixed; the user's kept", async () => {
			const { org, user, panel } = side;
			await side.policy({ relay: org.url });
			const shown = await side.untilView(
				(v) => v.relay === org.url && v.readOnly && !v.on,
				"the organization's relay not shown, or AI access still on",
			);
			expect(shown).toMatchObject({
				note: "Set by your organization.",
				save: false,
				problem: null,
				address: "",
				blocked: [],
			});
			expect(await side.connect()).toStartWith(org.url);
			expect(await panel.eval(STORED("relay"))).toBe(user.url);
			// The address is not the user's to change while the policy sets it.
			await panel.eval(SEND({ type: "set-relay", relay: user.url }));
			// Run by now (`SEND`); a moment for what it would have started.
			await Bun.sleep(200);
			expect(await side.view()).toMatchObject({
				relay: org.url,
				readOnly: true,
			});
			expect((await side.view()).address).toStartWith(org.url);
		});

		test("a policy that is not valid: AI access off, connect refused, the panel says why", async () => {
			const { panel } = side;
			await side.policy({ relay: NOT_VALID });
			const expected = managedProblemText(managedRelay(NOT_VALID));
			expect(expected).toStartWith(
				"The server address set by your organization does not work: “http://example.com”.",
			);
			const shown = await side.untilView(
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
			// The panel takes no click; the worker refuses the command itself.
			await panel.click("#connect");
			await panel.eval(SEND({ type: "connect" }));
			// Run by now (`SEND`); a moment for what it would have started.
			await Bun.sleep(200);
			expect(await side.view()).toMatchObject({
				on: false,
				address: "",
				problem: expected,
			});
			expect(await panel.eval(STORED("relay"))).toBe(side.user.url);
		});

		test("the policy taken away: the user's relay again, Settings to change", async () => {
			await side.policy({});
			const shown = await side.untilView(
				(v) => v.relay === side.user.url && !v.readOnly,
				"the user's relay not back",
			);
			expect(shown).toMatchObject({
				note: null,
				save: true,
				problem: null,
				on: false,
				blocked: [],
			});
			expect(await side.connect()).toStartWith(side.user.url);
		});
	},
);
