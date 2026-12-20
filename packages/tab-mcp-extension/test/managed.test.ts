/**
 * The relay address an organization sets by policy (DEC-238): reading the
 * browser's managed storage, and which relay that makes the one to use.
 * The worker's part, a change while it runs, is in connection.test.ts.
 */

import { describe, expect, spyOn, test } from "bun:test";
import {
	FIREFOX_NO_POLICY,
	type ManagedArea,
	managedProblemText,
	readControlPolicyOff,
	readManagedRelay,
	relayToUse,
	sameManaged,
	storedManaged,
	UNREADABLE,
} from "../src/worker/managed.ts";

const COMPANY = "https://tab-mcp.company.example";
const USER = "https://relay.example";

/** Managed storage that holds `items`, or rejects with `error`. */
const area = (items: Record<string, unknown> | Error): ManagedArea => ({
	get: async (keys: string) => {
		expect(keys).toBe("relay");
		if (items instanceof Error) throw items;
		return items;
	},
});

describe("reading the organization's relay address", () => {
	test("a valid one, trimmed", async () => {
		expect(await readManagedRelay(area({ relay: ` ${COMPANY}\n` }))).toEqual({
			relay: COMPANY,
		});
		expect(await readManagedRelay(area({ relay: "wss://relay.test" }))).toEqual(
			{ relay: "wss://relay.test" },
		);
	});

	test("none set: nothing in managed storage, or no managed storage", async () => {
		expect(await readManagedRelay(area({}))).toBeUndefined();
		expect(await readManagedRelay(area({ relay: null }))).toBeUndefined();
		expect(await readManagedRelay(undefined)).toBeUndefined();
		// Firefox may also resolve with nothing where no policy is set.
		const empty: ManagedArea = {
			get: async () => undefined,
		};
		expect(await readManagedRelay(empty)).toBeUndefined();
	});

	test("Firefox's rejection where no policy is set counts as none", async () => {
		expect(
			await readManagedRelay(area(new Error(FIREFOX_NO_POLICY))),
		).toBeUndefined();
	});

	test("any other failure is not none: the policy is unknown (review of PR 276)", async () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			expect(
				await readManagedRelay(area(new Error("An unexpected error occurred"))),
			).toBe(UNREADABLE);
			const throwing: ManagedArea = {
				get: () => {
					throw new TypeError("storage.managed.get is not a function");
				},
			};
			expect(await readManagedRelay(throwing)).toBe(UNREADABLE);
		} finally {
			warn.mockRestore();
		}
	});

	test("kept in storage whole: a value that was not text stays not valid", () => {
		expect(storedManaged({ relay: COMPANY })).toEqual({ relay: COMPANY });
		expect(
			storedManaged({ relay: COMPANY, problem: "Not an address." }),
		).toEqual({ relay: COMPANY, problem: "Not an address." });
		expect(storedManaged(COMPANY)).toBeUndefined();
		expect(storedManaged({ relay: 1 })).toBeUndefined();
		expect(storedManaged(null)).toBeUndefined();
	});

	test("one that is not valid: as set, with why", async () => {
		expect(await readManagedRelay(area({ relay: "tab-mcp.company" }))).toEqual({
			relay: "tab-mcp.company",
			problem: "Not an address.",
		});
		expect(await readManagedRelay(area({ relay: "" }))).toEqual({
			relay: "",
			problem: "Not an address.",
		});
		expect(
			await readManagedRelay(area({ relay: "http://tab-mcp.company.example" })),
		).toEqual({
			relay: "http://tab-mcp.company.example",
			problem:
				"Plain http: works only for localhost; use https: for other hosts.",
		});
		expect(await readManagedRelay(area({ relay: 42 }))).toEqual({
			relay: "42",
			problem: "Not an address.",
		});
	});
});

describe("browser control off by policy (iteration 57)", () => {
	const control = (items: Record<string, unknown> | Error): ManagedArea => ({
		get: async (keys: string) => {
			expect(keys).toBe("browserControl");
			if (items instanceof Error) throw items;
			return items;
		},
	});

	test('"off", in any case and with spaces, turns it off; nothing else does', async () => {
		for (const value of ["off", "Off", " OFF\n"])
			expect(
				await readControlPolicyOff(control({ browserControl: value })),
			).toBe(true);
		for (const value of ["on", "", "disabled", false, 0])
			expect(
				await readControlPolicyOff(control({ browserControl: value })),
			).toBe(false);
		expect(await readControlPolicyOff(control({}))).toBe(false);
	});

	test("Firefox without a policy: not off; any other failure: unreadable (the worker then counts it off)", async () => {
		expect(
			await readControlPolicyOff(control(new Error(FIREFOX_NO_POLICY))),
		).toBe(false);
		expect(await readControlPolicyOff(control(new Error("broken")))).toBe(
			UNREADABLE,
		);
	});
});

describe("the relay to use", () => {
	test("the organization's when valid, none when not, else the user's", () => {
		expect(relayToUse({ relay: COMPANY }, USER)).toBe(COMPANY);
		expect(
			relayToUse({ relay: "ftp://x", problem: "Not an address." }, USER),
		).toBeUndefined();
		expect(relayToUse(undefined, USER)).toBe(USER);
	});

	test("a change is a change of the address or of its validity", () => {
		expect(sameManaged(undefined, undefined)).toBe(true);
		expect(sameManaged({ relay: COMPANY }, { relay: COMPANY })).toBe(true);
		expect(sameManaged({ relay: COMPANY }, undefined)).toBe(false);
		expect(sameManaged({ relay: COMPANY }, { relay: USER })).toBe(false);
	});

	test("the panel's words for one that is not valid name it and the reason", () => {
		expect(
			managedProblemText({
				relay: "ftp://x",
				problem: "Use an https: (or wss:) address.",
			}),
		).toBe(
			"The server address set by your organization does not work: “ftp://x”. Use an https: (or wss:) address. AI access stays off until your organization corrects it.",
		);
	});
});
