/**
 * The relay address set by policy (iteration 54, DEC-238) in Chrome for
 * Testing, on every pull request: a real extension policy set through
 * Chrome's policy test page (`chrome://policy/test`, managed-policy.ts)
 * while Chrome runs, read by the worker from `storage.managed`. One case, a
 * valid policy over the user's relay; none, not valid and taken away are in
 * extension-managed-full.browser.test.ts (the full run).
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
import { chromeMajor, findChromeForTesting } from "./browser.ts";
import { type ChromeSide, chromeSide, STORED } from "./managed-policy.ts";

setDefaultTimeout(30_000);

const found = browserTests ? findChromeForTesting() : undefined;
const chrome =
	found !== undefined && chromeMajor(found) >= 156 ? found : undefined;
if (browserTests && chrome === undefined && process.env["CI"])
	throw new Error(
		"Chrome for Testing 156 or newer is needed for the extension's end-to-end tests in CI",
	);

describe.skipIf(chrome === undefined)(
	"the relay address by policy (Chrome)",
	() => {
		let side: ChromeSide;

		beforeAll(async () => {
			side = await chromeSide(chrome as string);
		}, 90_000);

		afterAll(async () => {
			await side?.stop();
		});

		test("a valid policy: the organization's relay, fixed; the user's kept", async () => {
			const { org, user } = side;
			await side.policy({ relay: org.url });
			const shown = await side.untilView(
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
			expect(await side.connect()).toStartWith(org.url);
			expect(await side.panel.eval(STORED("relay"))).toBe(user.url);
		});
	},
);
