/**
 * The auto-connect settings (iteration 55): TAB_MCP_ID_JAG_ISSUERS (the
 * operator's issuers) and TAB_MCP_ID_JAG_USER_ISSUERS (patterns users may
 * allow), their refusals at start, and the trust messages' parsing.
 */
import { describe, expect, test } from "bun:test";
import {
	ConfigError,
	configFromEnv,
	resolveConfig,
	unknownEnvNames,
} from "../src/config.ts";
import { parseTabMessage } from "../src/protocol.ts";
import {
	compilePattern,
	IssuerSettings,
	issuerUrlProblem,
	isVendorIssuer,
	patternExample,
	validateOperatorIssuers,
	validateUserIssuers,
} from "../src/signin/issuers.ts";
import { TEST_HASH_KEY } from "./signin-fixture.ts";

const SIGN_IN = {
	TAB_MCP_SIGN_IN_APPS: "tab-mcp-extension",
	TAB_MCP_SIGN_IN_GOOGLE_CLIENT_ID: "g-id",
	TAB_MCP_SIGN_IN_GOOGLE_CLIENT_SECRET: "g-secret",
	TAB_MCP_HASH_KEY: TEST_HASH_KEY,
	TAB_MCP_PUBLIC_URL: "https://relay.example",
};
const CLAUDE = "https://identity.anthropic.com/issuers/*";

function configError(env: Record<string, string>): ConfigError {
	try {
		resolveConfig({ ...configFromEnv(env) });
	} catch (e) {
		if (e instanceof ConfigError) return e;
		throw e;
	}
	throw new Error("no error");
}

describe("issuer URLs and patterns", () => {
	test("the AI vendors' issuers", () => {
		expect(isVendorIssuer("https://identity.anthropic.com/issuers/org_1")).toBe(
			true,
		);
		expect(isVendorIssuer("https://auth.openai.com/issuers/ws-AB_9")).toBe(
			true,
		);
		for (const not of [
			"https://identity.anthropic.com/issuers/",
			"https://identity.anthropic.com/issuers/a/b",
			"https://identity.anthropic.com.evil.example/issuers/a",
			"http://identity.anthropic.com/issuers/a",
			"https://login.acme.example/issuers/a",
		]) {
			expect(isVendorIssuer(not)).toBe(false);
		}
	});

	test("an issuer URL: https, canonical, no credentials, query, fragment or trailing slash", () => {
		expect(issuerUrlProblem("https://idp.example", false)).toBeUndefined();
		expect(issuerUrlProblem("https://idp.example/t/1", false)).toBeUndefined();
		expect(issuerUrlProblem("http://127.0.0.1:9/x", true)).toBeUndefined();
		const cases: [unknown, RegExp][] = [
			["http://idp.example", /https/],
			["https://IDP.example", /canonical/],
			["https://idp.example:443/x", /canonical/],
			["https://idp.example/a/../b", /canonical/],
			["https://u:p@idp.example", /credentials/],
			["https://idp.example/?a=1", /query/],
			["https://idp.example/#x", /fragment/],
			["https://idp.example/x/", /must not end with \//],
			["", /not a URL/],
			[42, /not a URL/],
			[`https://idp.example/${"x".repeat(2048)}`, /too long/],
		];
		for (const [value, problem] of cases) {
			expect(issuerUrlProblem(value, false)).toMatch(problem);
		}
	});

	test("a pattern: * only as a whole path segment, matching one segment", () => {
		const re = compilePattern(CLAUDE, false);
		if (typeof re === "string") throw new Error(re);
		expect(re.test("https://identity.anthropic.com/issuers/org_1")).toBe(true);
		expect(re.test("https://identity.anthropic.com/issuers/a/b")).toBe(false);
		expect(re.test("https://identity.anthropic.com/issuers/")).toBe(false);
		expect(re.test("https://identity.anthropic.com/issuers/a.b")).toBe(false);
		expect(re.test("https://identity.anthropicXcom/issuers/a")).toBe(false);
		for (const bad of [
			"https://*.anthropic.com/issuers/x",
			"https://identity.anthropic.com/issuers/org-*",
			"https://identity.anthropic.com/issuers/*/",
			"http://identity.anthropic.com/issuers/*",
		]) {
			expect(typeof compilePattern(bad, false)).toBe("string");
		}
		expect(patternExample(CLAUDE)).toBe(
			"https://identity.anthropic.com/issuers/…",
		);
	});

	test("IssuerSettings: an operator issuer's exact match first, then the patterns", () => {
		const settings = new IssuerSettings(
			[
				{
					issuer: "https://identity.anthropic.com/issuers/acme",
					name: "Acme's Claude",
				},
			],
			[{ pattern: CLAUDE, name: "Claude" }],
		);
		expect(settings.configured).toBe(true);
		expect(
			settings.policy("https://identity.anthropic.com/issuers/acme"),
		).toMatchObject({ kind: "operator", name: "Acme's Claude" });
		expect(
			settings.policy("https://identity.anthropic.com/issuers/other"),
		).toMatchObject({ kind: "user", name: "Claude" });
		expect(settings.policy("https://idp.example")).toBeUndefined();
		expect(new IssuerSettings().configured).toBe(false);
	});
});

describe("the settings", () => {
	test("operator issuers: an identity provider must name its domains; a vendor's need not", () => {
		expect(
			validateOperatorIssuers(
				[
					{
						issuer: "https://login.acme.example",
						name: "Acme",
						domains: ["Acme.Example.", "acme.example"],
						clients: ["https://claude.ai/oauth/claude-code-client-metadata"],
					},
					{
						issuer: "https://identity.anthropic.com/issuers/x",
						name: "Claude",
					},
				],
				false,
			),
		).toEqual([
			{
				issuer: "https://login.acme.example",
				name: "Acme",
				domains: ["acme.example"],
				clients: ["https://claude.ai/oauth/claude-code-client-metadata"],
			},
			{ issuer: "https://identity.anthropic.com/issuers/x", name: "Claude" },
		]);
		const cases: [unknown, RegExp][] = [
			[
				[{ issuer: "https://login.acme.example", name: "Acme" }],
				/entry 1: https:\/\/login\.acme\.example is not a Claude or OpenAI issuer, so it must name the e-mail domains/,
			],
			[
				[{ issuer: "https://a.example", name: "A", domains: [] }],
				/domains must be a list/,
			],
			[
				[{ issuer: "https://a.example", name: "A", domains: ["localhost"] }],
				/domain names/,
			],
			[[{ issuer: "https://a.example", name: "" }], /name must be/],
			[[{ issuer: "https://a.example", name: "A", extra: 1 }], /unknown key/],
			[
				[
					{ issuer: "https://a.example", name: "A", domains: ["a.example"] },
					{ issuer: "https://a.example", name: "B", domains: ["a.example"] },
				],
				/entry 2: issuer listed twice/,
			],
			[
				[
					{
						issuer: "https://a.example",
						name: "A",
						domains: ["a.example"],
						clients: ["http://claude.ai/x"],
					},
				],
				/clients/,
			],
			[{}, /JSON array/],
			[new Array(101).fill({}), /at most 100/],
		];
		for (const [input, message] of cases) {
			expect(() => validateOperatorIssuers(input, false)).toThrow(message);
		}
	});

	test("user patterns", () => {
		expect(
			validateUserIssuers([{ pattern: CLAUDE, name: "Claude" }], false),
		).toEqual([{ pattern: CLAUDE, name: "Claude" }]);
		for (const [input, message] of [
			[[{ pattern: "https://*.example/x", name: "X" }], /whole path segment/],
			[[{ pattern: CLAUDE }], /name must be/],
			[
				[
					{ pattern: CLAUDE, name: "A" },
					{ pattern: CLAUDE, name: "B" },
				],
				/listed twice/,
			],
		] as [unknown, RegExp][]) {
			expect(() => validateUserIssuers(input, false)).toThrow(message);
		}
	});

	test("from the environment: JSON, known names, refusals that name the setting", () => {
		const env = {
			...SIGN_IN,
			TAB_MCP_ID_JAG_ISSUERS: JSON.stringify([
				{
					issuer: "https://login.acme.example",
					name: "Acme",
					domains: ["acme.example"],
				},
			]),
			TAB_MCP_ID_JAG_USER_ISSUERS: JSON.stringify([
				{ pattern: CLAUDE, name: "Claude" },
			]),
		};
		expect(unknownEnvNames(env)).toEqual([]);
		const config = resolveConfig({ ...configFromEnv(env) });
		expect(config.idJagIssuers).toEqual([
			{
				issuer: "https://login.acme.example",
				name: "Acme",
				domains: ["acme.example"],
			},
		]);
		expect(config.idJagUserIssuers).toEqual([
			{ pattern: CLAUDE, name: "Claude" },
		]);
		// An empty list is no setting.
		expect(
			resolveConfig({
				...configFromEnv({ ...SIGN_IN, TAB_MCP_ID_JAG_USER_ISSUERS: "[]" }),
			}).idJagUserIssuers,
		).toBeUndefined();
		expect(() =>
			configFromEnv({ TAB_MCP_ID_JAG_ISSUERS: "{not json" }),
		).toThrow(/TAB_MCP_ID_JAG_ISSUERS must be a JSON array/);
		const noDomains = configError({
			...SIGN_IN,
			TAB_MCP_ID_JAG_ISSUERS: JSON.stringify([
				{ issuer: "https://login.acme.example", name: "Acme" },
			]),
		});
		expect(noDomains.key).toBe("idJagIssuers");
		expect(noDomains.message).toMatch(
			/^TAB_MCP_ID_JAG_ISSUERS: entry 1: .* must name the e-mail domains/,
		);
		// Auto-connect needs browser sign-in.
		const noSignIn = configError({
			TAB_MCP_PUBLIC_URL: "https://relay.example",
			TAB_MCP_ID_JAG_USER_ISSUERS: JSON.stringify([
				{ pattern: CLAUDE, name: "Claude" },
			]),
		});
		expect(noSignIn.key).toBe("idJagUserIssuers");
		expect(noSignIn.message).toMatch(/needs browser sign-in/);
		// Without development, http is refused.
		expect(
			configError({
				...SIGN_IN,
				TAB_MCP_ID_JAG_USER_ISSUERS: JSON.stringify([
					{ pattern: "http://idp.example/*", name: "X" },
				]),
			}).message,
		).toMatch(/must be https/);
	});
});

describe("trust messages", () => {
	const v2 = { signIn: true, signInV2: true };
	test("trust.add and trust.remove: signin.v2 only, an issuer of 1-2048 characters", () => {
		for (const type of ["trust.add", "trust.remove"] as const) {
			expect(
				parseTabMessage(
					JSON.stringify({ type, issuer: "https://a.example", x: 1 }),
					v2,
				),
			).toEqual({ ok: true, message: { type, issuer: "https://a.example" } });
			for (const issuer of [undefined, "", 7, "x".repeat(2049)]) {
				expect(parseTabMessage(JSON.stringify({ type, issuer }), v2).ok).toBe(
					false,
				);
			}
			expect(
				parseTabMessage(JSON.stringify({ type, issuer: "https://a.example" }), {
					signIn: true,
				}),
			).toMatchObject({ ok: true, unknown: true, type });
		}
	});
});
