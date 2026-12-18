/**
 * The issuers of identity assertions (ID-JAGs) a relay accepts for
 * auto-connect (DEC-239, iteration 55): the operator's own
 * (`TAB_MCP_ID_JAG_ISSUERS`, offered with "Allow") and the patterns of
 * those a signed-in user may add (`TAB_MCP_ID_JAG_USER_ISSUERS`). Either
 * way a group reaches no AI app until one of its members trusts the issuer.
 */

/** An issuer the operator names (`TAB_MCP_ID_JAG_ISSUERS`). */
export interface IdJagIssuer {
	/** The issuer URL, matched exactly (path included). */
	issuer: string;
	/** Shown in the extension's panel, e.g. "Acme's Claude". */
	name: string;
	/**
	 * The e-mail domains it may assert. Required for an issuer that is not an
	 * AI vendor's (`isVendorIssuer`): an identity provider's admin can put
	 * any address in `email`.
	 */
	domains?: string[];
	/** The client ids that may present its assertions; else any client that authenticates. */
	clients?: string[];
}

/** A pattern of issuers a user may add (`TAB_MCP_ID_JAG_USER_ISSUERS`). */
export interface IdJagUserIssuer {
	/** An issuer URL in which a path segment `*` stands for one segment of `A-Z a-z 0-9 - _` (at most 128). */
	pattern: string;
	/** The kind's name, e.g. "Claude". */
	name: string;
	clients?: string[];
}

/** What the settings say about one issuer now. */
export interface IssuerPolicy {
	kind: "operator" | "user";
	/** The operator's name for it, or the pattern's (the kind: "Claude"). */
	name: string;
	domains?: readonly string[];
	clients?: readonly string[];
}

/** Most entries in each setting. */
export const MAX_ISSUER_ENTRIES = 100;
/** The longest issuer URL or client id. */
export const MAX_ISSUER_LENGTH = 2048;
/** The longest name. */
const MAX_NAME = 64;
/** What one `*` of a pattern matches. */
const SEGMENT = "[A-Za-z0-9_-]{1,128}";

/**
 * The AI vendors' own issuers (DEC-239): the vendor signs its account's own
 * address in `email`. Claude: one per organisation; OpenAI: one per workspace.
 */
const VENDOR_ISSUERS: readonly RegExp[] = [
	new RegExp(`^https://identity\\.anthropic\\.com/issuers/${SEGMENT}$`),
	new RegExp(`^https://auth\\.openai\\.com/issuers/${SEGMENT}$`),
];

/** The hosts of the AI vendors' issuers: every organisation's issuer of one vendor is on one. */
export const VENDOR_ISSUER_HOSTS: ReadonlySet<string> = new Set([
	"identity.anthropic.com",
	"auth.openai.com",
]);

export function isVendorIssuer(issuer: string): boolean {
	return VENDOR_ISSUERS.some((re) => re.test(issuer));
}

/**
 * An issuer URL as the relay accepts it: `https:` (`http:` too in
 * development), in canonical form (as `URL` writes it, or without the `/` of
 * an empty path), no credentials, query or fragment, at most 2048
 * characters. Returns why not, or `undefined`.
 */
export function issuerUrlProblem(
	value: unknown,
	development: boolean,
): string | undefined {
	if (typeof value !== "string" || value === "") return "is not a URL";
	if (value.length > MAX_ISSUER_LENGTH) return "is too long";
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return "is not a URL";
	}
	if (url.protocol !== "https:" && !(development && url.protocol === "http:")) {
		return "must be https";
	}
	if (url.username !== "" || url.password !== "") {
		return "must not contain credentials";
	}
	if (url.search !== "" || url.hash !== "" || value.includes("#")) {
		return "must not have a query or fragment";
	}
	const bare = url.pathname === "/" ? url.href.slice(0, -1) : undefined;
	if (url.href !== value && bare !== value) {
		return "is not in canonical form (lower-case host, no default port, no dot segments)";
	}
	if (value.endsWith("/")) return "must not end with /";
	return undefined;
}

/** A pattern's form as a regular expression, or why it is not one. */
export function compilePattern(
	pattern: unknown,
	development: boolean,
): RegExp | string {
	if (typeof pattern !== "string") return "is not a string";
	const problem = issuerUrlProblem(pattern.replaceAll("*", "x"), development);
	if (problem !== undefined) return problem;
	// Scheme and host have no `*`; in the path it is a whole segment.
	const pathStart = pattern.indexOf("/", pattern.indexOf("://") + 3);
	const head = pathStart === -1 ? pattern : pattern.slice(0, pathStart);
	const path = pathStart === -1 ? "" : pattern.slice(pathStart);
	if (
		head.includes("*") ||
		path.split("/").some((s) => s.includes("*") && s !== "*")
	) {
		return "may have * only as a whole path segment";
	}
	const escaped = pattern
		.split("*")
		.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
		.join(SEGMENT);
	return new RegExp(`^${escaped}$`);
}

/** The pattern as an example for people: each `*` an ellipsis. */
export function patternExample(pattern: string): string {
	return pattern.replaceAll("*", "…");
}

/** An e-mail domain of an operator issuer, as compared: lower-case, at least one dot. */
function cleanDomain(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const d = value.trim().toLowerCase().replace(/\.$/, "");
	return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(
		d,
	) && d.length <= 253
		? d
		: undefined;
}

function cleanName(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const n = value.trim();
	if (n === "" || n.length > MAX_NAME) return undefined;
	return [...n].some((ch) => {
		const c = ch.codePointAt(0) ?? 0;
		return c < 0x20 || (c >= 0x7f && c <= 0x9f);
	})
		? undefined
		: n;
}

/** Client ids: `https:` URLs (`http:` in development), canonical. */
function cleanClients(
	value: unknown,
	development: boolean,
): string[] | undefined | string {
	if (value === undefined) return undefined;
	if (!Array.isArray(value) || value.length === 0 || value.length > 16) {
		return "clients must be a list of 1-16 client ids";
	}
	for (const c of value) {
		if (typeof c !== "string" || c.length > MAX_ISSUER_LENGTH) {
			return "clients must be client id URLs";
		}
		let url: URL;
		try {
			url = new URL(c);
		} catch {
			return `clients: not a URL: ${c.slice(0, 100)}`;
		}
		if (
			url.href !== c ||
			(url.protocol !== "https:" && !(development && url.protocol === "http:"))
		) {
			return `clients: not an https client id in canonical form: ${c.slice(0, 100)}`;
		}
	}
	return [...new Set(value as string[])];
}

/**
 * The operator's issuers, checked; throws an `Error` whose message names
 * the entry. An issuer that is not an AI vendor's must name `domains`
 * (owner, 2026-12-18): without them the relay does not start.
 */
export function validateOperatorIssuers(
	input: unknown,
	development: boolean,
): IdJagIssuer[] {
	if (!Array.isArray(input) || input.length > MAX_ISSUER_ENTRIES) {
		throw new Error(
			`must be a JSON array of at most ${MAX_ISSUER_ENTRIES} issuers`,
		);
	}
	const seen = new Set<string>();
	return input.map((entry, i) => {
		const at = `entry ${i + 1}`;
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
			throw new Error(
				`${at} must be an object {issuer, name, domains, clients}`,
			);
		}
		const e = entry as Record<string, unknown>;
		for (const key of Object.keys(e)) {
			if (!["issuer", "name", "domains", "clients"].includes(key)) {
				throw new Error(`${at}: unknown key ${key.slice(0, 40)}`);
			}
		}
		const problem = issuerUrlProblem(e["issuer"], development);
		if (problem !== undefined) throw new Error(`${at}: issuer ${problem}`);
		const issuer = e["issuer"] as string;
		if (seen.has(issuer)) throw new Error(`${at}: issuer listed twice`);
		seen.add(issuer);
		const name = cleanName(e["name"]);
		if (name === undefined) {
			throw new Error(`${at}: name must be 1-${MAX_NAME} characters`);
		}
		const out: IdJagIssuer = { issuer, name };
		const domains = e["domains"];
		if (domains !== undefined) {
			if (!Array.isArray(domains) || domains.length === 0) {
				throw new Error(`${at}: domains must be a list of e-mail domains`);
			}
			const clean = domains.map(cleanDomain);
			if (clean.some((d) => d === undefined)) {
				throw new Error(`${at}: domains must be domain names such as acme.com`);
			}
			out.domains = [...new Set(clean as string[])];
		} else if (!isVendorIssuer(issuer)) {
			throw new Error(
				`${at}: ${issuer} is not a Claude or OpenAI issuer, so it must name the e-mail domains it may assert ("domains": ["example.com"]): an identity provider's admin can put any address in an assertion`,
			);
		}
		const clients = cleanClients(e["clients"], development);
		if (typeof clients === "string") throw new Error(`${at}: ${clients}`);
		if (clients !== undefined) out.clients = clients;
		return out;
	});
}

/** The user patterns, checked; throws an `Error` whose message names the entry. */
export function validateUserIssuers(
	input: unknown,
	development: boolean,
): IdJagUserIssuer[] {
	if (!Array.isArray(input) || input.length > MAX_ISSUER_ENTRIES) {
		throw new Error(
			`must be a JSON array of at most ${MAX_ISSUER_ENTRIES} patterns`,
		);
	}
	const seen = new Set<string>();
	return input.map((entry, i) => {
		const at = `entry ${i + 1}`;
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
			throw new Error(`${at} must be an object {pattern, name, clients}`);
		}
		const e = entry as Record<string, unknown>;
		for (const key of Object.keys(e)) {
			if (!["pattern", "name", "clients"].includes(key)) {
				throw new Error(`${at}: unknown key ${key.slice(0, 40)}`);
			}
		}
		const compiled = compilePattern(e["pattern"], development);
		if (typeof compiled === "string") {
			throw new Error(`${at}: pattern ${compiled}`);
		}
		const pattern = e["pattern"] as string;
		if (seen.has(pattern)) throw new Error(`${at}: pattern listed twice`);
		seen.add(pattern);
		const name = cleanName(e["name"]);
		if (name === undefined) {
			throw new Error(`${at}: name must be 1-${MAX_NAME} characters`);
		}
		const out: IdJagUserIssuer = { pattern, name };
		const clients = cleanClients(e["clients"], development);
		if (typeof clients === "string") throw new Error(`${at}: ${clients}`);
		if (clients !== undefined) out.clients = clients;
		return out;
	});
}

/** The settings' issuers, compiled once (`TAB_MCP_ID_JAG_*`). */
export class IssuerSettings {
	readonly operator: readonly IdJagIssuer[];
	readonly user: readonly IdJagUserIssuer[];
	readonly #patterns: readonly { re: RegExp; entry: IdJagUserIssuer }[];

	constructor(
		operator: readonly IdJagIssuer[] = [],
		user: readonly IdJagUserIssuer[] = [],
		development = false,
	) {
		this.operator = operator;
		this.user = user;
		this.#patterns = user.map((entry) => {
			const re = compilePattern(entry.pattern, development);
			if (typeof re === "string") throw new Error(`pattern ${re}`);
			return { re, entry };
		});
	}

	/** Whether any issuer is configured: auto-connect is offered. */
	get configured(): boolean {
		return this.operator.length > 0 || this.user.length > 0;
	}

	/**
	 * What the settings say about `issuer` now: an operator's issuer
	 * (exactly), or one a pattern admits; `undefined` if neither.
	 */
	policy(issuer: string): IssuerPolicy | undefined {
		if (issuer.length > MAX_ISSUER_LENGTH) return undefined;
		const op = this.operator.find((o) => o.issuer === issuer);
		if (op !== undefined) {
			return {
				kind: "operator",
				name: op.name,
				...(op.domains === undefined ? {} : { domains: op.domains }),
				...(op.clients === undefined ? {} : { clients: op.clients }),
			};
		}
		const user = this.#patterns.find((p) => p.re.test(issuer))?.entry;
		if (user === undefined) return undefined;
		return {
			kind: "user",
			name: user.name,
			...(user.clients === undefined ? {} : { clients: user.clients }),
		};
	}
}
