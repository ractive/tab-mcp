/**
 * Issuers' keys for auto-connect (iteration 55, review of #279): one cache
 * slot and one fetch budget per issuer, not per host (every Claude
 * organisation's issuer is on identity.anthropic.com), a wait after an
 * issuer's failure, and no slot for an issuer that `trust.add` found
 * wanting, so made-up issuers cannot push out real ones.
 */
import { describe, expect, test } from "bun:test";
import {
	ClientMetadataError,
	ClientMetadataFetcher,
} from "../src/oauth/cimd.ts";
import { IssuerKeySets } from "../src/oauth/id-jag.ts";
import { signingKey } from "./oidc-fixture.ts";

const HOST = "https://identity.anthropic.com/issuers";
const key = await signingKey("ES256", "k1");

/** Loads of real issuers (`real…`) answer; any other answers 404. */
function issuers(now: { t: number }) {
	const loads: string[] = [];
	let limited = false;
	const sets = new IssuerKeySets(
		async (url) => {
			loads.push(url);
			if (limited) {
				throw new ClientMetadataError("rate_limited", "limited");
			}
			const m = /^(https:\/\/[^/]+\/issuers\/[^/]+)\/(.*)$/.exec(url);
			const iss = m?.[1] ?? "";
			if (!iss.includes("/real")) {
				throw new ClientMetadataError("fetch_failed", "no", "status_404");
			}
			if (m?.[2] === ".well-known/openid-configuration") {
				return { issuer: iss, jwks_uri: `${iss}/jwks.json` };
			}
			return { keys: [key.publicJwk] };
		},
		() => now.t,
	);
	return {
		sets,
		loads,
		limit(on: boolean) {
			limited = on;
		},
	};
}

describe("the issuers' key cache", () => {
	test("a real issuer's keys stay while 2000 made-up issuers are checked, and while 150 more real ones on its host are", async () => {
		const now = { t: 1_800_000_000_000 };
		const { sets, loads } = issuers(now);
		expect(await sets.check(`${HOST}/real0`)).toBe("ok");
		const fetched = loads.length;
		for (let i = 0; i < 2000; i++) {
			expect(await sets.check(`${HOST}/made-up${i}`)).toBe("not_found");
		}
		// No slot for any of them.
		expect(sets.size).toBe(1);
		for (let i = 1; i <= 150; i++) {
			expect(await sets.check(`${HOST}/real${i}`)).toBe("ok");
		}
		expect(sets.size).toBe(151);
		const before = loads.length;
		expect(await sets.for(`${HOST}/real0`).keys("k1")).toHaveLength(1);
		expect(loads.length).toBe(before);
		expect(fetched).toBe(2);
	});

	test("an issuer that failed waits: 30 s, then 60 s; the second discovery address is tried, but not after a refusal by the limits", async () => {
		const now = { t: 1_800_000_000_000 };
		const { sets, loads, limit } = issuers(now);
		const bad = `${HOST}/gone`;
		expect(await sets.check(bad)).toBe("not_found");
		expect(loads).toEqual([
			`${bad}/.well-known/openid-configuration`,
			"https://identity.anthropic.com/.well-known/oauth-authorization-server/issuers/gone",
		]);
		expect(await sets.check(bad)).toBe("not_found");
		now.t += 29_000;
		expect(await sets.check(bad)).toBe("not_found");
		expect(loads).toHaveLength(2);
		now.t += 2_000;
		expect(await sets.check(bad)).toBe("not_found");
		expect(loads).toHaveLength(4);
		now.t += 31_000;
		expect(await sets.check(bad)).toBe("not_found");
		expect(loads).toHaveLength(4);
		now.t += 30_000;
		expect(await sets.check(bad)).toBe("not_found");
		expect(loads).toHaveLength(6);
		// Refused by the fetch limits: unavailable, one address only, no wait.
		limit(true);
		const other = `${HOST}/real-limited`;
		expect(await sets.check(other)).toBe("unavailable");
		expect(loads).toHaveLength(7);
		limit(false);
		expect(await sets.check(other)).toBe("ok");
	});
});

describe("the issuers' fetch budget", () => {
	function fetcher(now: { t: number }) {
		const f = new ClientMetadataFetcher({
			lookup: async () => ["93.184.216.34"],
			now: () => now.t,
			fetch: (async () =>
				Response.json({ ok: true })) as unknown as typeof fetch,
		});
		return { f };
	}
	const reason = (p: Promise<unknown>) =>
		p.then(
			() => "ok",
			(e: unknown) => (e as ClientMetadataError).reason,
		);

	test("per issuer: one Claude organisation's issuer cannot use up the others' on identity.anthropic.com", async () => {
		const now = { t: 1_800_000_000_000 };
		const { f } = fetcher(now);
		const a = `${HOST}/a`;
		for (let i = 0; i < 6; i++) {
			expect(await reason(f.fetchIssuerDocument(`${a}/jwks.json`, a))).toBe(
				"ok",
			);
		}
		expect(await reason(f.fetchIssuerDocument(`${a}/jwks.json`, a))).toBe(
			"rate_limited",
		);
		// 60 other organisations on the same host, each its own share.
		for (let i = 0; i < 60; i++) {
			const b = `${HOST}/org${i}`;
			expect(await reason(f.fetchIssuerDocument(`${b}/jwks.json`, b))).toBe(
				"ok",
			);
		}
		now.t += 5_000;
		expect(await reason(f.fetchIssuerDocument(`${a}/jwks.json`, a))).toBe("ok");
	});

	test("any other host keeps the usual host share", async () => {
		const now = { t: 1_800_000_000_000 };
		const { f } = fetcher(now);
		for (let i = 0; i < 5; i++) {
			const iss = `https://idp.example/t${i}`;
			expect(await reason(f.fetchIssuerDocument(`${iss}/keys`, iss))).toBe(
				"ok",
			);
		}
		const sixth = "https://idp.example/t5";
		expect(await reason(f.fetchIssuerDocument(`${sixth}/keys`, sixth))).toBe(
			"rate_limited",
		);
	});
});
