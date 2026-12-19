/**
 * Auto-connect (iteration 55): an AI app presents an identity assertion
 * (an ID-JAG, draft-ietf-oauth-identity-assertion-authz-grant) signed by its
 * organisation's issuer for one member, at `/token` with the JWT bearer
 * grant (RFC 7523), and gets an access token for the group of the member's
 * e-mail address. This file holds the parts without the relay's state: the
 * issuers' keys (discovery, then the key set), the claim checks and their
 * texts. `server.ts` runs them in the order of Claude's developer guide.
 *
 * Every `error_description` here is shown verbatim to the admin who runs
 * Claude's "Test connection": it says what to do, and never which issuers
 * the relay trusts.
 */

import { JwksCache, type KeySource } from "../jwt.ts";
import { hashToken } from "../tokens.ts";
import { ClientMetadataError } from "./cimd.ts";
import { DomainCache } from "./domain-cache.ts";

/** The grant type (RFC 7523 §2.1). */
export const JWT_BEARER_GRANT = "urn:ietf:params:oauth:grant-type:jwt-bearer";
/** The profile the metadata names (draft §6.1). */
export const ID_JAG_PROFILE = "urn:ietf:params:oauth:grant-profile:id-jag";
/** The `typ` header of an ID-JAG (draft §3.1), compared case-insensitively. */
export const ID_JAG_TYPE = "oauth-id-jag+jwt";
/** The algorithms accepted: RS256 (mandatory) and ES256 (Claude's). */
export const ID_JAG_ALGORITHMS = ["ES256", "RS256"] as const;
/** Clock skew allowed for `exp`, `iat` and `nbf` (Claude: at most 60 s). */
export const ID_JAG_SKEW_MS = 60_000;
/** The longest `exp - iat` accepted (Claude's is 45 s). */
export const ID_JAG_MAX_LIFETIME_MS: number = 10 * 60_000;
/** A group reaches auto-connect only while a member signed in this recently (owner). */
export const FRESH_SIGN_IN_MS: number = 30 * 86_400_000;
/** Trusts per group. */
export const MAX_TRUSTS = 8;
const MAX_JTI = 256;
const MAX_ISSUERS = 1000;
/** The first wait after an issuer's fetch failed; it doubles up to `MAX_BACKOFF_MS`. */
const BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 15 * 60_000;

/** Why an assertion was refused: the reason for the log, the answer for the client. */
export class IdJagRefusal extends Error {
	override name = "IdJagRefusal";
	readonly reason: string;
	readonly status: number;
	readonly code: string;
	constructor(
		reason: string,
		description: string,
		code = "invalid_grant",
		status = 400,
	) {
		super(description);
		this.reason = reason;
		this.code = code;
		this.status = status;
	}
}

/**
 * The one text for an assertion whose issuer is not accepted for its
 * address, and for one that does not verify: the same, so that it does not
 * tell anyone whether a group trusts an issuer.
 */
export const NOT_ACCEPTED_TEXT =
	"tab-mcp does not accept this identity assertion: its issuer is not one this relay accepts for the asserted e-mail address, or its signature does not verify with the issuer's published keys (or they could not be loaded right now). A tab-mcp user allows auto-connect from their organisation in the tab-mcp browser extension (Settings > Auto-connect), signed in with the e-mail address of their account.";

/** `access_denied`: a valid assertion for an address with no place here (draft §4.4.3). */
export const NO_GROUP_TEXT =
	"No browser signed in with this e-mail address allows auto-connect from this organisation, or none signed in during the last 30 days. Its user can allow it in the tab-mcp extension's panel.";

export const KEYS_UNAVAILABLE_TEXT =
	"The issuer's signing keys could not be loaded right now: tab-mcp reads them from the issuer's discovery document (<issuer>/.well-known/openid-configuration, which must name the issuer and an https jwks_uri). Try again shortly.";

/** The parts of an assertion read before its signature is checked. */
export interface UntrustedIdJag {
	iss: string;
	/** The `email` claim, if it is a string. */
	email?: string;
}

/**
 * One key set per issuer: its discovery document
 * (`<iss>/.well-known/openid-configuration`, then RFC 8414's
 * `/.well-known/oauth-authorization-server<path>`) must name the issuer
 * exactly and an https `jwks_uri`, read again with every fetch of the keys;
 * the keys as `JwksCache` keeps them (10 minutes, an unknown `kid` looked
 * for again, the last good keys for an hour after a failure).
 *
 * Every Claude organisation's issuer is on one host, so nothing here is
 * per host or domain (review of #279): at most 1000 issuers, each its own
 * slot, least recently used first out; fetches are charged to the issuer
 * (`load` gets it). An issuer whose documents fail waits before the next
 * try, 30 s doubling to 15 minutes, and one that fails `check` (at
 * `trust.add`) leaves no key set behind, so made-up issuers cannot push
 * out real ones. A refusal by the fetch's rate limits is no failure of the
 * issuer: it neither starts a wait nor tries the second discovery address.
 */
export class IssuerKeySets {
	readonly #sets = new DomainCache<JwksCache>(MAX_ISSUERS, 1);
	/** Issuers whose last fetch failed, oldest first: the wait and its error. */
	readonly #failing = new Map<
		string,
		{ count: number; until: number; error: unknown }
	>();
	readonly #load: (url: string, issuer: string) => Promise<unknown>;
	readonly #now: () => number;

	constructor(
		load: (url: string, issuer: string) => Promise<unknown>,
		now: () => number = Date.now,
	) {
		this.#load = load;
		this.#now = now;
	}

	/** How many issuers have a key set (for tests). */
	get size(): number {
		return this.#sets.size;
	}

	for(issuer: string): KeySource {
		const known = this.#sets.get(issuer);
		if (known !== undefined) return known;
		const set = new JwksCache(
			() => this.#guarded(issuer, () => this.#jwksUri(issuer)),
			{
				load: async (url) => {
					const doc = await this.#guarded(issuer, () =>
						this.#load(url, issuer),
					);
					this.#failing.delete(issuer);
					return doc;
				},
				now: this.#now,
			},
		);
		this.#sets.set(issuer, issuer, set, this.#now());
		return set;
	}

	/**
	 * Whether the issuer publishes keys now (`trust.add` asks before it
	 * stores a trust): `"ok"`, `"not_found"` (no discovery document that
	 * names it, or no keys: a wrong URL) or `"unavailable"` (not reachable
	 * now, or the fetch limits refused). An issuer that fails keeps no key
	 * set; its wait stays.
	 */
	async check(issuer: string): Promise<"ok" | IssuerProblem> {
		try {
			const keys = await this.for(issuer).keys(undefined);
			if (keys.length > 0) return "ok";
			this.#sets.delete(issuer);
			return "not_found";
		} catch (error) {
			this.#sets.delete(issuer);
			return issuerProblem(error);
		}
	}

	/** Run a fetch of the issuer's unless it is waiting after a failure; a failure starts or doubles the wait. */
	async #guarded<T>(issuer: string, fetch: () => Promise<T>): Promise<T> {
		const now = this.#now();
		const failed = this.#failing.get(issuer);
		if (failed !== undefined && now < failed.until) throw failed.error;
		try {
			return await fetch();
		} catch (error) {
			if (!isRateLimited(error)) {
				const count = (failed?.count ?? 0) + 1;
				const wait = Math.min(
					BACKOFF_MS * 2 ** Math.min(count - 1, 10),
					MAX_BACKOFF_MS,
				);
				this.#failing.delete(issuer);
				this.#failing.set(issuer, { count, until: now + wait, error });
				if (this.#failing.size > MAX_ISSUERS) {
					const oldest = this.#failing.keys().next().value;
					if (oldest !== undefined) this.#failing.delete(oldest);
				}
			}
			throw error;
		}
	}

	async #jwksUri(issuer: string): Promise<string> {
		const url = new URL(issuer);
		const path = url.pathname === "/" ? "" : url.pathname;
		const candidates = [
			`${issuer}/.well-known/openid-configuration`,
			`${url.origin}/.well-known/oauth-authorization-server${path}`,
		];
		let last: unknown;
		for (const candidate of candidates) {
			let doc: unknown;
			try {
				doc = await this.#load(candidate, issuer);
			} catch (error) {
				// Refused by the limits: the second address would be too.
				if (isRateLimited(error)) throw error;
				// One address down outweighs another's 404: try again later.
				if (last === undefined || issuerProblem(error) === "unavailable") {
					last = error;
				}
				continue;
			}
			const d = (doc ?? {}) as Record<string, unknown>;
			if (d["issuer"] !== issuer) {
				throw new Error("the discovery document names another issuer");
			}
			const jwksUri = d["jwks_uri"];
			// `load` refuses anything but https on the default port at a
			// public address (the CIMD fetch's rules).
			if (typeof jwksUri !== "string") {
				throw new Error("the discovery document has no jwks_uri");
			}
			return jwksUri;
		}
		throw last instanceof Error ? last : new Error("no discovery document");
	}
}

/** Why an issuer's keys cannot be had. */
export type IssuerProblem = "not_found" | "unavailable";

function isRateLimited(error: unknown): boolean {
	return (
		error instanceof ClientMetadataError &&
		(error.reason === "rate_limited" || error.reason === "requester_limited")
	);
}

/**
 * A fetch that failed for now (the limits, a timeout, the network, a 5xx
 * or 429) is `"unavailable"`; anything else (404, not JSON, another
 * issuer, no `jwks_uri`, no keys, an address the relay does not fetch) is
 * `"not_found"`: the URL is wrong.
 */
export function issuerProblem(error: unknown): IssuerProblem {
	if (!(error instanceof ClientMetadataError)) return "not_found";
	if (isRateLimited(error)) return "unavailable";
	const d = error.detail;
	return d.startsWith("fetch_failed:") ||
		d.startsWith("status_5") ||
		d === "status_429"
		? "unavailable"
		: "not_found";
}

/** The issuer and address of an assertion, read without trusting it. */
export function untrusted(payload: Record<string, unknown>): UntrustedIdJag {
	const iss = payload["iss"];
	if (typeof iss !== "string" || iss === "") {
		throw new IdJagRefusal("no_issuer", NOT_ACCEPTED_TEXT);
	}
	const email = payload["email"];
	return typeof email === "string" ? { iss, email } : { iss };
}

/** A header's `typ`, compared case-insensitively (RFC 7515 §4.1.9). */
export function checkType(header: Record<string, unknown>): void {
	const typ = header["typ"];
	if (typeof typ !== "string" || typ.toLowerCase() !== ID_JAG_TYPE) {
		throw new IdJagRefusal(
			"typ",
			`The assertion's typ header must be ${ID_JAG_TYPE}.`,
		);
	}
}

/** `aud`: the relay's issuer exactly, a string or an array of one. */
export function checkAudience(
	payload: Record<string, unknown>,
	issuer: string,
): void {
	let list: string[];
	try {
		list = audiences(payload);
	} catch {
		list = [];
	}
	if (list.length !== 1 || list[0] !== issuer) {
		throw new IdJagRefusal(
			"aud",
			`The assertion's aud must be this relay's issuer, ${issuer}, alone.`,
		);
	}
}

function audiences(payload: Record<string, unknown>): string[] {
	const aud = payload["aud"];
	if (typeof aud === "string") return [aud];
	if (Array.isArray(aud) && aud.every((a) => typeof a === "string")) {
		return aud as string[];
	}
	throw new Error("aud");
}

function seconds(
	payload: Record<string, unknown>,
	name: string,
): number | undefined {
	const v = payload[name];
	if (v === undefined) return undefined;
	if (typeof v !== "number" || !Number.isFinite(v)) {
		throw new IdJagRefusal(
			"claims",
			`The assertion's ${name} must be a number.`,
		);
	}
	return v * 1000;
}

/**
 * `exp` not passed and `iat` not in the future, with 60 s of skew; `nbf`,
 * if present (Claude sends `iat` − 15 s), passed; `exp - iat` at most ten
 * minutes. Returns until when its `jti` must be remembered.
 */
export function checkTimes(
	payload: Record<string, unknown>,
	now: number,
): number {
	const exp = seconds(payload, "exp");
	const iat = seconds(payload, "iat");
	if (exp === undefined || iat === undefined) {
		throw new IdJagRefusal("times", "The assertion needs exp and iat.");
	}
	if (exp <= now - ID_JAG_SKEW_MS) {
		throw new IdJagRefusal(
			"expired",
			"The assertion has expired (clocks may differ by at most 60 seconds).",
		);
	}
	if (iat > now + ID_JAG_SKEW_MS) {
		throw new IdJagRefusal(
			"iat",
			"The assertion was issued in the future (clocks may differ by at most 60 seconds).",
		);
	}
	const nbf = seconds(payload, "nbf");
	if (nbf !== undefined && nbf > now + ID_JAG_SKEW_MS) {
		throw new IdJagRefusal(
			"nbf",
			"The assertion is not valid yet (nbf; clocks may differ by at most 60 seconds).",
		);
	}
	if (exp - iat > ID_JAG_MAX_LIFETIME_MS) {
		throw new IdJagRefusal(
			"lifetime",
			"The assertion lives longer than 10 minutes (exp - iat).",
		);
	}
	return exp + ID_JAG_SKEW_MS;
}

/** `jti`: 1-256 characters. */
export function checkJti(payload: Record<string, unknown>): string {
	const jti = payload["jti"];
	if (typeof jti !== "string" || jti === "" || jti.length > MAX_JTI) {
		throw new IdJagRefusal(
			"jti",
			"The assertion needs a jti of 1-256 characters.",
		);
	}
	return jti;
}

/** The replay store's key of an assertion: its issuer and `jti`, hashed. */
export function idJagNonceKey(issuer: string, jti: string): string {
	return hashToken(JSON.stringify(["id-jag", issuer, jti]));
}

/**
 * An MCP address as compared (Claude's rule): trailing slash, host letter
 * case and default port ignored; anything else must match.
 */
export function normaliseResource(value: string): string | undefined {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return undefined;
	}
	const href = url.href;
	return url.pathname.endsWith("/") && url.search === "" && url.hash === ""
		? href.slice(0, -1)
		: href;
}

/**
 * The `resource` claim (required, owner) and parameter: each value of the
 * claim one of the relay's MCP addresses that auto-connect serves; the
 * parameter, if sent, one the claim names (`invalid_target` otherwise).
 * Returns the app the token is for: the parameter's, else the claim's first.
 */
export function resourceApp(
	claim: unknown,
	parameter: string | undefined,
	appOf: (normalised: string) => string | undefined,
	example: string,
): string {
	const values =
		typeof claim === "string"
			? [claim]
			: Array.isArray(claim) &&
					claim.length > 0 &&
					claim.every((c) => typeof c === "string")
				? (claim as string[])
				: undefined;
	if (values === undefined) {
		throw new IdJagRefusal(
			"no_resource",
			`The assertion names no resource. It must name the MCP address the connector uses, such as ${example}.`,
		);
	}
	const apps = new Map<string, string>();
	for (const value of values) {
		const normalised = normaliseResource(value);
		const app = normalised === undefined ? undefined : appOf(normalised);
		if (normalised === undefined || app === undefined) {
			throw new IdJagRefusal(
				"resource",
				`The assertion's resource is not an MCP address of this relay that auto-connect serves, such as ${example}.`,
			);
		}
		apps.set(normalised, app);
	}
	if (parameter !== undefined) {
		const normalised = normaliseResource(parameter);
		const app = normalised === undefined ? undefined : apps.get(normalised);
		if (app === undefined) {
			throw new IdJagRefusal(
				"resource_parameter",
				"The resource parameter must be an MCP address that the assertion's resource claim names.",
				"invalid_target",
			);
		}
		return app;
	}
	return [...apps.values()][0] as string;
}

/**
 * Grant ids one trust and client may take in turn: a client's `/revoke`
 * leaves the grant id revoked (a tombstone, for the grant's lifetime), and
 * the next assertion takes the next id, so revoking ends the tokens but not
 * auto-connect (review of #279). Past these, auto-connect from that client
 * needs the trust added anew (a new seed).
 */
export const MAX_GRANT_GENERATIONS = 32;

/**
 * The id of an auto-connect grant: one per trust (its seed), client and
 * generation (0 until the client revokes it).
 */
export function autoConnectGrantId(
	grantSeed: string,
	clientId: string,
	generation = 0,
): string {
	return `g_${hashToken(JSON.stringify(["id-jag grant", grantSeed, clientId, generation])).slice(0, 16)}`;
}

/** The client revoked its grant of this trust too often (`MAX_GRANT_GENERATIONS`). */
export const REVOKED_TOO_OFTEN_TEXT =
	"This AI app ended its auto-connect connection to these browsers too often recently, so tab-mcp does not connect it again on its own. A user of the browsers can stop and allow auto-connect from this organisation again in the tab-mcp browser extension (Settings > Auto-connect).";

/** A short, stable mark of an issuer for the log: never the URL's path. */
export function issuerMark(issuer: string): {
	issuer: string;
	issuerHash: string;
} {
	let host = "(not a URL)";
	try {
		host = new URL(issuer).host.slice(0, 100);
	} catch {
		// keep the marker
	}
	return { issuer: host, issuerHash: hashToken(issuer).slice(0, 8) };
}

/** The e-mail address's domain, lower-case. */
export function emailDomain(email: string): string {
	return (email.trim().toLowerCase().split("@").at(-1) ?? "").replace(
		/\.$/,
		"",
	);
}
