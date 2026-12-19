/**
 * Relay configuration: defaults (DEC-034), validation, and reading `TAB_MCP_*`
 * environment variables. The table lives in `kb/design/architecture.md`.
 */

import { decodeHashKey, MIN_HASH_KEY_BYTES } from "./signin/email.ts";
import {
	type IdJagIssuer,
	type IdJagUserIssuer,
	validateOperatorIssuers,
	validateUserIssuers,
} from "./signin/issuers.ts";

export type TrustProxy = "none" | "x-real-ip" | "x-forwarded-for";
export type LogLevel = "error" | "warn" | "info" | "debug";
export type StoreKind = "sqlite" | "memory";

/**
 * How a browser at `/authorize` proves it belongs to the tab's user (DEC-042):
 * the code shown in the tab (DEC-028, DEC-196), or identity binding at an
 * OpenID Connect provider (DEC-075).
 */
export type PairingKind = "code" | "oidc";

/** Claims the relay may compare as the subject (DEC-079); never mutable ones. */
export type SubjectClaim = "sub" | "oid";

/** The OpenID Connect provider and the tab assertion signer (DEC-079). */
export interface OidcConfig {
	/** The provider's issuer (discovery at `/.well-known/openid-configuration`). */
	issuer: string;
	/** The relay's client at the provider. */
	clientId: string;
	/** Its secret; absent for a public client (PKCE only). */
	clientSecret?: string;
	/** The ID token claim compared with the tab's subject; default `sub`. */
	subjectClaim?: SubjectClaim;
	/** Expected `iss` of the tab assertions (the web app's backend). */
	assertionIssuer: string;
	/** JWKS of the web app's backend that signs tab assertions. */
	assertionJwksUrl: string;
}

/** The providers a browser can sign in with (DEC-231). */
export const SIGN_IN_PROVIDERS = ["google", "microsoft", "github"] as const;
export type SignInProviderId = (typeof SIGN_IN_PROVIDERS)[number];

/** The relay's client at one sign-in provider (DEC-231). */
export interface SignInClient {
	clientId: string;
	/** Never logged; from the platform's secret store. */
	clientSecret: string;
}

/**
 * Browser sign-in (DEC-231): which apps' pages may sign in (the tab-mcp
 * browser extension's), and the relay's client at each provider offered.
 */
export interface SignInConfig {
	/** App ids whose sessions may sign in, e.g. `tab-mcp-extension`. */
	apps: string[];
	providers: Partial<Record<SignInProviderId, SignInClient>>;
}

/** The limits a site may set for its own tab sessions (DEC-045). */
export interface SiteLimits {
	maxMessageBytes: number;
	maxConcurrentRequests: number;
	requestTimeoutMs: number;
	keepAliveMs: number;
	idleTimeoutMs: number;
	sessionLifetimeMs: number;
	heartbeatMs: number;
}

/** One site (page origin) the relay serves, as configured (DEC-045). */
export interface SiteConfig {
	/** The page origin, e.g. `https://ractive.ch`. */
	origin: string;
	/** The app name `/authorize` shows; wins over the name the page sends. */
	name?: string;
	/** Pairing method; default `identity` of the instance (`code`). */
	pairing?: PairingKind;
	/**
	 * The apps this origin serves (the `<app>` of `/s/<app>/mcp`, DEC-197): its
	 * pages may name only these, and no origin that does not list an app here
	 * may serve it. Without it the origin's pages may name any app no site lists.
	 */
	apps?: string[];
	/** Overrides of the instance-wide limits for this site's sessions. */
	limits?: Partial<SiteLimits>;
}

/** A site with everything filled in. */
export interface Site {
	/** The origin, or `*` for the open relay's default site. */
	origin: string;
	name?: string;
	pairing: PairingKind;
	/** The only apps its pages may name, if the site lists any (DEC-197). */
	apps?: readonly string[];
	limits: SiteLimits;
}

/**
 * The smallest `maxMessageBytes` the relay accepts: MCP requests need room,
 * and the browser library refuses a session that cannot frame a response
 * chunk (below 896 bytes).
 */
export const MIN_MESSAGE_BYTES = 16_384;

/** Longest grace period for a page to (re)connect (DEC-074). */
export const MAX_PAGE_WAIT_MS = 60_000;

/** The longest app id: the `<app>` of an address `/s/<app>/mcp` (DEC-196). */
export const MAX_APP_ID = 32;

/**
 * An app id (DEC-196): 1 to 32 characters of `a-z`, `0-9` and `-`, neither
 * starting nor ending with `-`. Part of the address, so nothing that needs
 * escaping in a URL and nothing that reads differently in upper case.
 */
export function isAppId(value: unknown): value is string {
	return (
		typeof value === "string" &&
		/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(value)
	);
}

/** Longest app name (configured or sent by the page). */
export const MAX_APP_NAME = 64;

export interface RelayConfig {
	/** External origin, e.g. `https://relay.ractive.ch`. Optional only in development. */
	publicUrl?: string;
	port: number;
	host: string;
	/**
	 * Page origins allowed to open tab sessions with the instance-wide limits;
	 * `"*"` admits any (open relay). Shorthand for `sites` without overrides.
	 */
	allowedOrigins: string[] | "*";
	/** Sites with their own name, pairing method or limits (DEC-045). */
	sites: SiteConfig[];
	/**
	 * The pairing of sites without their own (`allowedOrigins` included):
	 * `code` (default, DEC-028) or `oidc` (identity binding, DEC-079).
	 */
	identity: PairingKind;
	/** The provider and assertion signer; required when a site uses `oidc`. */
	oidc?: OidcConfig;
	/** Browser sign-in (DEC-231); absent: no session can sign in. */
	signIn?: SignInConfig;
	/**
	 * `TAB_MCP_HASH_KEY` (DEC-239): at least 32 random bytes, base64 or
	 * base64url. A sign-in group's key is the HMAC of a verified e-mail
	 * address with it. Required with `signIn`; set once (a new key ends every
	 * sign-in). Never logged.
	 */
	hashKey?: string;
	/**
	 * `TAB_MCP_ID_JAG_ISSUERS` (iteration 55): the operator's issuers of
	 * identity assertions for auto-connect, offered to signed-in users with
	 * "Allow". Needs browser sign-in.
	 */
	idJagIssuers?: IdJagIssuer[];
	/**
	 * `TAB_MCP_ID_JAG_USER_ISSUERS` (iteration 55): patterns of the issuers a
	 * signed-in user may add for auto-connect. Needs browser sign-in.
	 */
	idJagUserIssuers?: IdJagUserIssuer[];
	/** Hosts whose Client ID Metadata Documents are accepted; empty = any. */
	clientIdHosts: string[];
	trustProxy: TrustProxy;
	/** CORS without credentials on the MCP endpoint (DEC-036). */
	cors: boolean;
	store: StoreKind;
	sqlitePath: string;
	maxSessions: number;
	maxSessionsPerIp: number;
	maxConcurrentRequests: number;
	requestTimeoutMs: number;
	keepAliveMs: number;
	idleTimeoutMs: number;
	/**
	 * A session that never had a grant, never started pairing, never had its
	 * user signed in and never got an MCP request is closed after this long
	 * (close code 4002), instead of `idleTimeoutMs`: it is no use to any AI
	 * app, and such sessions are what fills the session slots (DEC-097).
	 */
	unpairedIdleTimeoutMs: number;
	sessionLifetimeMs: number;
	heartbeatMs: number;
	helloTimeoutMs: number;
	/** Deadline for receiving an MCP request body (Bun's idle timer does not cover it). */
	bodyTimeoutMs: number;
	/**
	 * How long an MCP request waits for its page to (re)connect before the relay
	 * answers "the page is not open" (DEC-074); 0 answers at once.
	 */
	pageWaitMs: number;
	/** Limit for MCP request bodies and for messages from the tab. */
	maxMessageBytes: number;
	accessTokenTtlMs: number;
	refreshTokenTtlMs: number;
	/**
	 * Absolute end of a grant after pairing: refreshes slide by
	 * `refreshTokenTtlMs` but never beyond this (DEC-062).
	 */
	grantLifetimeMs: number;
	/** How often expired tokens are deleted from the store. */
	sweepIntervalMs: number;
	/** Per-socket WebSocket send buffer; beyond it sends are dropped (DEC-021). */
	backpressureLimitBytes: number;
	/** Bun's HTTP idle timeout in seconds; MCP requests switch it off per request. */
	httpIdleTimeoutS: number;
	logLevel: LogLevel;
	/** Allows `http:` public URLs and a derived public URL. */
	development: boolean;
}

export const DEFAULT_CONFIG: Readonly<RelayConfig> = {
	port: 8080,
	host: "0.0.0.0",
	allowedOrigins: [],
	sites: [],
	identity: "code",
	clientIdHosts: [],
	trustProxy: "none",
	cors: true,
	store: "sqlite",
	sqlitePath: "tab-mcp.db",
	maxSessions: 500,
	maxSessionsPerIp: 5,
	maxConcurrentRequests: 8,
	requestTimeoutMs: 300_000,
	keepAliveMs: 20_000,
	idleTimeoutMs: 3_600_000,
	unpairedIdleTimeoutMs: 600_000,
	sessionLifetimeMs: 43_200_000,
	heartbeatMs: 25_000,
	helloTimeoutMs: 10_000,
	bodyTimeoutMs: 10_000,
	pageWaitMs: 10_000,
	maxMessageBytes: 1_048_576,
	accessTokenTtlMs: 3_600_000,
	refreshTokenTtlMs: 2_592_000_000,
	grantLifetimeMs: 7_776_000_000,
	sweepIntervalMs: 600_000,
	backpressureLimitBytes: 4 * 1_048_576,
	httpIdleTimeoutS: 30,
	logLevel: "info",
	development: false,
};

export class ConfigError extends Error {
	override name = "ConfigError";
	/** The setting the error is about, when known (for the variable's name). */
	key: keyof RelayConfig | undefined;
	constructor(message: string, key?: keyof RelayConfig) {
		super(message);
		this.key = key;
	}
}

/**
 * The environment variable of each setting `configFromEnv` reads, so an
 * error of `resolveConfig` names the variable the operator set (RQ 11).
 */
export const ENV_NAMES: Readonly<Partial<Record<keyof RelayConfig, string>>> = {
	publicUrl: "TAB_MCP_PUBLIC_URL",
	port: "TAB_MCP_PORT",
	host: "TAB_MCP_HOST",
	allowedOrigins: "TAB_MCP_ALLOWED_ORIGINS",
	sites: "TAB_MCP_SITES",
	clientIdHosts: "TAB_MCP_CLIENT_ID_HOSTS",
	identity: "TAB_MCP_IDENTITY",
	trustProxy: "TAB_MCP_TRUST_PROXY",
	cors: "TAB_MCP_CORS",
	store: "TAB_MCP_STORE",
	sqlitePath: "TAB_MCP_SQLITE_PATH",
	maxSessions: "TAB_MCP_MAX_SESSIONS",
	maxSessionsPerIp: "TAB_MCP_MAX_SESSIONS_PER_IP",
	maxConcurrentRequests: "TAB_MCP_MAX_CONCURRENT_REQUESTS",
	requestTimeoutMs: "TAB_MCP_REQUEST_TIMEOUT_S",
	keepAliveMs: "TAB_MCP_KEEPALIVE_S",
	idleTimeoutMs: "TAB_MCP_IDLE_TIMEOUT_S",
	unpairedIdleTimeoutMs: "TAB_MCP_UNPAIRED_IDLE_TIMEOUT_S",
	sessionLifetimeMs: "TAB_MCP_SESSION_LIFETIME_S",
	heartbeatMs: "TAB_MCP_HEARTBEAT_S",
	bodyTimeoutMs: "TAB_MCP_BODY_TIMEOUT_S",
	pageWaitMs: "TAB_MCP_PAGE_WAIT_S",
	maxMessageBytes: "TAB_MCP_MAX_MESSAGE_BYTES",
	accessTokenTtlMs: "TAB_MCP_ACCESS_TOKEN_TTL_S",
	refreshTokenTtlMs: "TAB_MCP_REFRESH_TOKEN_TTL_S",
	grantLifetimeMs: "TAB_MCP_GRANT_LIFETIME_S",
	logLevel: "TAB_MCP_LOG_LEVEL",
	hashKey: "TAB_MCP_HASH_KEY",
	idJagIssuers: "TAB_MCP_ID_JAG_ISSUERS",
	idJagUserIssuers: "TAB_MCP_ID_JAG_USER_ISSUERS",
};

/** Every `TAB_MCP_*` variable the relay reads. */
const KNOWN_ENV: ReadonlySet<string> = new Set([
	...Object.values(ENV_NAMES),
	"TAB_MCP_OIDC_ISSUER",
	"TAB_MCP_OIDC_CLIENT_ID",
	"TAB_MCP_OIDC_CLIENT_SECRET",
	"TAB_MCP_OIDC_SUBJECT_CLAIM",
	"TAB_MCP_TAB_ASSERTION_ISSUER",
	"TAB_MCP_TAB_ASSERTION_JWKS_URL",
	"TAB_MCP_SIGN_IN_APPS",
	...SIGN_IN_PROVIDERS.flatMap((p) => [
		signInEnvName(p, "CLIENT_ID"),
		signInEnvName(p, "CLIENT_SECRET"),
	]),
]);

/** `TAB_MCP_SIGN_IN_GOOGLE_CLIENT_ID` and the like (DEC-231). */
export function signInEnvName(
	provider: SignInProviderId,
	part: "CLIENT_ID" | "CLIENT_SECRET",
): string {
	return `TAB_MCP_SIGN_IN_${provider.toUpperCase()}_${part}`;
}

/**
 * `TAB_MCP_*` variables the relay does not know: a misspelled or removed
 * setting, which would otherwise be ignored without a word (RQ 11).
 */
export function unknownEnvNames(
	env: Record<string, string | undefined>,
): string[] {
	return Object.keys(env)
		.filter((name) => name.startsWith("TAB_MCP_") && !KNOWN_ENV.has(name))
		.sort();
}

/**
 * A configuration error as the `tab-mcp` command prints it: with the
 * environment variable of the setting it is about, when there is one.
 */
export function describeConfigError(error: ConfigError): string {
	const name = error.key === undefined ? undefined : ENV_NAMES[error.key];
	return name === undefined || error.message.startsWith(name)
		? error.message
		: `${name}: ${error.message}`;
}

/** Normalise an origin (`scheme://host[:port]`), or throw. */
export function normalizeOrigin(value: string): string {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new ConfigError(`not an origin: ${value}`);
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		throw new ConfigError(`origin must be http or https: ${value}`);
	}
	if (
		(url.pathname !== "/" && url.pathname !== "") ||
		url.search !== "" ||
		url.hash !== "" ||
		url.username !== "" ||
		url.password !== ""
	) {
		throw new ConfigError(
			`an origin has no path, query or credentials (browsers send only the origin): ${value}`,
		);
	}
	return url.origin;
}

/**
 * Whether an origin is a browser extension's: Chrome's and Edge's
 * `chrome-extension://`, and on an open relay also Firefox's and Safari's
 * schemes. For wording only; `normalizePageOrigin` decides what may be listed.
 */
export function isExtensionOrigin(origin: string): boolean {
	// Only what a browser sends: Chrome's 32 letters a–p, Firefox's and
	// Safari's UUIDs. A made-up origin from a non-browser client must not be
	// called a browser extension on the pairing page.
	return /^(?:chrome-extension:\/\/[a-p]{32}|(?:moz|safari-web)-extension:\/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(
		origin,
	);
}

/**
 * The `TAB_MCP_ALLOWED_ORIGINS` entry for any Firefox extension's pages
 * (iteration 44): Firefox gives every installation its own UUID, so a list
 * cannot name one extension. Websites cannot send such an origin, as with
 * `chrome-extension://`; any Firefox extension can.
 */
export const ANY_FIREFOX_EXTENSION = "moz-extension://*";

/** Whether `origin` is what Firefox sends from an extension's page. */
export function isFirefoxExtensionOrigin(origin: string): boolean {
	return /^moz-extension:\/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
		origin,
	);
}

/**
 * Normalise a page origin, or throw: a web origin (`normalizeOrigin`), or a
 * Chrome or Edge extension's `chrome-extension://<id>`, in lower case without
 * a trailing slash, as Chrome sends it in `Origin` (DEC-108). Firefox and
 * Safari give every installation of an extension its own id, so no list can
 * name them (`ANY_FIREFOX_EXTENSION` admits all of Firefox's, in
 * `TAB_MCP_ALLOWED_ORIGINS` only).
 */
export function normalizePageOrigin(value: string): string {
	const trimmed = value.trim();
	const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed)?.[1]?.toLowerCase();
	if (scheme === "chrome-extension") {
		const id = /^chrome-extension:\/\/([a-p]{32})\/?$/i.exec(trimmed)?.[1];
		if (id === undefined) {
			throw new ConfigError(
				`not an extension origin (chrome-extension:// and the 32-letter extension id, a to p): ${value}`,
			);
		}
		return `chrome-extension://${id.toLowerCase()}`;
	}
	if (scheme === "moz-extension" || scheme === "safari-web-extension") {
		throw new ConfigError(
			`only Chrome and Edge extensions can be listed (Firefox and Safari give every installation its own id; ${ANY_FIREFOX_EXTENSION} in TAB_MCP_ALLOWED_ORIGINS admits any Firefox extension): ${value}`,
		);
	}
	if (scheme !== undefined && scheme !== "http" && scheme !== "https") {
		throw new ConfigError(
			`a page origin must be http, https or chrome-extension: ${value}`,
		);
	}
	return normalizeOrigin(value);
}

/**
 * The longest delay a timer keeps: `setTimeout` and `setInterval` take a
 * signed 32-bit number of milliseconds (about 24.8 days) and fire at once
 * for anything larger.
 */
const MAX_TIMER_MS = 2_147_483_647;

/** Settings that run a timer, instance-wide or per site (RQ 3, DEC-128). */
const TIMER_KEYS = [
	"requestTimeoutMs",
	"keepAliveMs",
	"sessionLifetimeMs",
	"heartbeatMs",
	"helloTimeoutMs",
	"bodyTimeoutMs",
	"sweepIntervalMs",
] as const;

function checkTimer(
	name: string,
	value: number,
	key?: keyof RelayConfig,
): void {
	if (value > MAX_TIMER_MS) {
		throw new ConfigError(
			`${name} must be at most ${MAX_TIMER_MS} ms (about 24.8 days): a timer fires at once beyond that`,
			key,
		);
	}
}

/** Run `fn`; a `ConfigError` it throws without a setting is about `key`. */
function withKey<T>(key: keyof RelayConfig, fn: () => T): T {
	try {
		return fn();
	} catch (error) {
		if (error instanceof ConfigError && error.key === undefined) {
			error.key = key;
		}
		throw error;
	}
}

/** A setting that must be one of `values` (a JavaScript caller may pass anything). */
function checkEnum(
	config: RelayConfig,
	key: keyof RelayConfig,
	values: readonly unknown[],
): void {
	if (!values.includes(config[key])) {
		throw new ConfigError(
			`${key} must be one of ${values.map(String).join(", ")}`,
			key,
		);
	}
}

/** Fill in defaults and validate. Throws `ConfigError` on bad values. */
export function resolveConfig(input: Partial<RelayConfig> = {}): RelayConfig {
	const config: RelayConfig = { ...DEFAULT_CONFIG, ...input };

	if (config.publicUrl !== undefined) {
		const url = config.publicUrl;
		const origin = withKey("publicUrl", () => normalizeOrigin(url));
		if (!origin.startsWith("https:") && !config.development) {
			throw new ConfigError(
				"TAB_MCP_PUBLIC_URL must be https outside development",
				"publicUrl",
			);
		}
		config.publicUrl = origin;
	} else if (!config.development) {
		throw new ConfigError("TAB_MCP_PUBLIC_URL is required", "publicUrl");
	}

	// Enums: anything else would silently take the other branch (RQ 11).
	checkEnum(config, "store", ["sqlite", "memory"]);
	checkEnum(config, "trustProxy", ["none", "x-real-ip", "x-forwarded-for"]);
	checkEnum(config, "logLevel", ["error", "warn", "info", "debug"]);
	checkEnum(config, "cors", [true, false]);

	const origins = config.allowedOrigins;
	if (origins !== "*") {
		config.allowedOrigins = withKey("allowedOrigins", () =>
			origins.map((origin) =>
				origin.trim().toLowerCase() === ANY_FIREFOX_EXTENSION
					? ANY_FIREFOX_EXTENSION
					: normalizePageOrigin(origin),
			),
		);
	}
	config.sites = withKey("sites", () =>
		config.sites.map((site) => validateSite(site)),
	);
	const seen = new Set(
		config.allowedOrigins === "*" ? [] : config.allowedOrigins,
	);
	for (const site of config.sites) {
		if (seen.has(site.origin)) {
			throw new ConfigError(`origin configured twice: ${site.origin}`, "sites");
		}
		seen.add(site.origin);
	}
	validateIdentity(config);
	validateSignIn(config);
	validateHashKey(config);
	validateAutoConnect(config);
	config.clientIdHosts = config.clientIdHosts.map((h) => {
		const host = h.trim().toLowerCase();
		if (!/^[a-z0-9.-]+(:\d+)?$/.test(host)) {
			throw new ConfigError(`not a host name: ${h}`, "clientIdHosts");
		}
		return host;
	});

	const positive: (keyof RelayConfig)[] = [
		"maxSessions",
		"maxSessionsPerIp",
		"maxConcurrentRequests",
		"requestTimeoutMs",
		"keepAliveMs",
		"idleTimeoutMs",
		"unpairedIdleTimeoutMs",
		"sessionLifetimeMs",
		"heartbeatMs",
		"helloTimeoutMs",
		"bodyTimeoutMs",
		"maxMessageBytes",
		"accessTokenTtlMs",
		"refreshTokenTtlMs",
		"grantLifetimeMs",
		"sweepIntervalMs",
		"backpressureLimitBytes",
		"httpIdleTimeoutS",
	];
	for (const key of positive) {
		const v = config[key];
		if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
			throw new ConfigError(`${key} must be a positive number`, key);
		}
	}
	for (const key of TIMER_KEYS) checkTimer(key, config[key] as number, key);
	if (
		typeof config.pageWaitMs !== "number" ||
		!Number.isFinite(config.pageWaitMs) ||
		config.pageWaitMs < 0 ||
		config.pageWaitMs > MAX_PAGE_WAIT_MS
	) {
		throw new ConfigError(
			`pageWaitMs must be 0-${MAX_PAGE_WAIT_MS} (0-${MAX_PAGE_WAIT_MS / 1000} seconds)`,
			"pageWaitMs",
		);
	}
	if (config.maxMessageBytes < MIN_MESSAGE_BYTES) {
		throw new ConfigError(
			`maxMessageBytes must be at least ${MIN_MESSAGE_BYTES} (16 KiB)`,
			"maxMessageBytes",
		);
	}
	if (config.httpIdleTimeoutS > 255) {
		throw new ConfigError("httpIdleTimeoutS must be at most 255");
	}
	if (
		!Number.isInteger(config.port) ||
		config.port < 0 ||
		config.port > 65535
	) {
		throw new ConfigError("port must be 0-65535", "port");
	}
	return config;
}

const SITE_KEYS = new Set(["origin", "name", "pairing", "apps", "limits"]);
const LIMIT_KEYS: readonly (keyof SiteLimits)[] = [
	"maxMessageBytes",
	"maxConcurrentRequests",
	"requestTimeoutMs",
	"keepAliveMs",
	"idleTimeoutMs",
	"sessionLifetimeMs",
	"heartbeatMs",
];

/** An app name: 1-64 characters, no control characters. */
export function isAppName(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.trim().length > 0 &&
		value.length <= MAX_APP_NAME &&
		![...value].some((ch) => {
			const c = ch.codePointAt(0) ?? 0;
			return c < 0x20 || (c >= 0x7f && c <= 0x9f);
		})
	);
}

function validateSite(input: unknown): SiteConfig {
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		throw new ConfigError("a site must be an object with an origin");
	}
	const site = input as Record<string, unknown>;
	for (const key of Object.keys(site)) {
		if (!SITE_KEYS.has(key)) throw new ConfigError(`unknown site key: ${key}`);
	}
	if (typeof site["origin"] !== "string") {
		throw new ConfigError("a site needs an origin");
	}
	const out: SiteConfig = { origin: normalizePageOrigin(site["origin"]) };
	if (site["name"] !== undefined) {
		if (!isAppName(site["name"])) {
			throw new ConfigError(
				`site name must be 1-${MAX_APP_NAME} characters: ${out.origin}`,
			);
		}
		out.name = site["name"];
	}
	const pairing = site["pairing"];
	if (pairing !== undefined) {
		if (pairing !== "code" && pairing !== "oidc") {
			throw new ConfigError(`pairing must be "code" or "oidc": ${out.origin}`);
		}
		out.pairing = pairing;
	}
	const apps = site["apps"];
	if (apps !== undefined) {
		if (!Array.isArray(apps) || apps.length === 0 || !apps.every(isAppId)) {
			throw new ConfigError(
				`site apps must be a list of app ids (1-${MAX_APP_ID} characters of a-z, 0-9 and -): ${out.origin}`,
			);
		}
		out.apps = [...new Set(apps)];
	}
	const limits = site["limits"];
	if (limits !== undefined) {
		if (typeof limits !== "object" || limits === null) {
			throw new ConfigError(`site limits must be an object: ${out.origin}`);
		}
		const given = limits as Record<string, unknown>;
		const parsed: Partial<SiteLimits> = {};
		for (const [key, value] of Object.entries(given)) {
			if (!(LIMIT_KEYS as readonly string[]).includes(key)) {
				throw new ConfigError(`unknown site limit: ${key}`);
			}
			if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
				throw new ConfigError(`site limit ${key} must be a positive number`);
			}
			if ((TIMER_KEYS as readonly string[]).includes(key)) {
				checkTimer(`site limit ${key}`, value);
			}
			parsed[key as keyof SiteLimits] = value;
		}
		if (
			parsed.maxMessageBytes !== undefined &&
			parsed.maxMessageBytes < MIN_MESSAGE_BYTES
		) {
			throw new ConfigError(
				`site limit maxMessageBytes must be at least ${MIN_MESSAGE_BYTES}`,
			);
		}
		out.limits = parsed;
	}
	return out;
}

/** An https URL (http only in development) without query or fragment. */
function checkUrl(value: unknown, name: string, development: boolean): string {
	if (typeof value !== "string" || value === "") {
		throw new ConfigError(`${name} is required for identity binding`);
	}
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new ConfigError(`${name} is not a URL: ${value}`);
	}
	if (url.protocol !== "https:" && !(development && url.protocol === "http:")) {
		throw new ConfigError(`${name} must be https: ${value}`);
	}
	if (
		url.search !== "" ||
		url.hash !== "" ||
		url.username !== "" ||
		url.password !== ""
	) {
		throw new ConfigError(
			`${name} has no query, fragment or credentials: ${value}`,
		);
	}
	return value;
}

/** Whether any site pairs by identity, and the OIDC settings it needs (DEC-079). */
function validateIdentity(config: RelayConfig): void {
	if (config.identity !== "code" && config.identity !== "oidc") {
		throw new ConfigError('identity must be "code" or "oidc"');
	}
	const used =
		config.sites.some((s) => (s.pairing ?? config.identity) === "oidc") ||
		(config.identity === "oidc" &&
			config.allowedOrigins !== "*" &&
			// Firefox's extensions pair by code (`siteFor`).
			config.allowedOrigins.some((o) => o !== ANY_FIREFOX_EXTENSION));
	if (config.identity === "oidc" && config.allowedOrigins === "*") {
		throw new ConfigError(
			"TAB_MCP_IDENTITY=oidc cannot be used with TAB_MCP_ALLOWED_ORIGINS=* (one provider cannot vouch for any website's users)",
		);
	}
	const oidc = config.oidc;
	if (oidc === undefined) {
		if (used) {
			throw new ConfigError(
				"identity binding (oidc) needs TAB_MCP_OIDC_ISSUER, TAB_MCP_OIDC_CLIENT_ID, TAB_MCP_TAB_ASSERTION_ISSUER and TAB_MCP_TAB_ASSERTION_JWKS_URL",
			);
		}
		return;
	}
	const dev = config.development;
	checkUrl(oidc.issuer, "TAB_MCP_OIDC_ISSUER", dev);
	checkUrl(oidc.assertionJwksUrl, "TAB_MCP_TAB_ASSERTION_JWKS_URL", dev);
	if (typeof oidc.clientId !== "string" || oidc.clientId === "") {
		throw new ConfigError(
			"TAB_MCP_OIDC_CLIENT_ID is required for identity binding",
		);
	}
	if (
		oidc.clientSecret !== undefined &&
		typeof oidc.clientSecret !== "string"
	) {
		throw new ConfigError("TAB_MCP_OIDC_CLIENT_SECRET must be a string");
	}
	if (typeof oidc.assertionIssuer !== "string" || oidc.assertionIssuer === "") {
		throw new ConfigError(
			"TAB_MCP_TAB_ASSERTION_ISSUER is required for identity binding",
		);
	}
	const claim = oidc.subjectClaim ?? "sub";
	if (claim !== "sub" && claim !== "oid") {
		throw new ConfigError(
			'TAB_MCP_OIDC_SUBJECT_CLAIM must be "sub" or "oid" (a stable identifier, never email or a user name)',
		);
	}
	config.oidc = { ...oidc, subjectClaim: claim };
}

/**
 * Browser sign-in (DEC-231): a list of app ids and, for each provider
 * offered, a client id and its secret. Apps without a provider, providers
 * without an app and a provider with only one of the two stop the relay.
 */
function validateSignIn(config: RelayConfig): void {
	const signIn = config.signIn as unknown;
	if (signIn === undefined) return;
	if (typeof signIn !== "object" || signIn === null) {
		throw new ConfigError("signIn must be an object", "signIn");
	}
	const { apps, providers: given = {} } = signIn as Partial<SignInConfig>;
	if (!Array.isArray(apps) || !apps.every(isAppId)) {
		throw new ConfigError(
			`TAB_MCP_SIGN_IN_APPS must be app ids (1-${MAX_APP_ID} characters of a-z, 0-9 and -)`,
			"signIn",
		);
	}
	if (typeof given !== "object" || given === null) {
		throw new ConfigError("signIn.providers must be an object", "signIn");
	}
	const providers: Partial<Record<SignInProviderId, SignInClient>> = {};
	for (const [id, client] of Object.entries(given)) {
		if (!(SIGN_IN_PROVIDERS as readonly string[]).includes(id)) {
			throw new ConfigError(
				`unknown sign-in provider ${id} (one of ${SIGN_IN_PROVIDERS.join(", ")})`,
				"signIn",
			);
		}
		if (client === undefined) continue;
		const provider = id as SignInProviderId;
		const c = client as Partial<SignInClient> | null;
		if (typeof c?.clientId !== "string" || c.clientId.trim() === "") {
			throw new ConfigError(
				`${signInEnvName(provider, "CLIENT_ID")} is required with ${signInEnvName(provider, "CLIENT_SECRET")}`,
				"signIn",
			);
		}
		if (typeof c.clientSecret !== "string" || c.clientSecret === "") {
			throw new ConfigError(
				`${signInEnvName(provider, "CLIENT_SECRET")} is required with ${signInEnvName(provider, "CLIENT_ID")}`,
				"signIn",
			);
		}
		providers[provider] = {
			clientId: c.clientId.trim(),
			clientSecret: c.clientSecret,
		};
	}
	const unique = [...new Set(apps)];
	const offered = Object.keys(providers).length > 0;
	if (unique.length > 0 && !offered) {
		throw new ConfigError(
			"TAB_MCP_SIGN_IN_APPS needs a sign-in provider (TAB_MCP_SIGN_IN_GOOGLE_CLIENT_ID and TAB_MCP_SIGN_IN_GOOGLE_CLIENT_SECRET, or the same for MICROSOFT or GITHUB)",
			"signIn",
		);
	}
	if (unique.length === 0 && offered) {
		throw new ConfigError(
			"sign-in providers are set, but TAB_MCP_SIGN_IN_APPS names no app that may sign in",
			"signIn",
		);
	}
	config.signIn = { apps: unique, providers };
}

/**
 * `TAB_MCP_HASH_KEY` (DEC-239): base64 or base64url of at least 32 bytes,
 * and required with browser sign-in (no unkeyed fallback). The message never
 * shows the value.
 */
function validateHashKey(config: RelayConfig): void {
	const key = config.hashKey as unknown;
	if (key === undefined) {
		if (config.signIn !== undefined) {
			throw new ConfigError(
				`TAB_MCP_HASH_KEY is required with browser sign-in (TAB_MCP_SIGN_IN_APPS): at least ${MIN_HASH_KEY_BYTES} random bytes, base64, for example from "openssl rand -base64 32". Set it once: a new key signs every browser out`,
				"hashKey",
			);
		}
		return;
	}
	if (typeof key !== "string" || decodeHashKey(key) === undefined) {
		throw new ConfigError(
			`TAB_MCP_HASH_KEY must be at least ${MIN_HASH_KEY_BYTES} bytes, base64 or base64url (for example from "openssl rand -base64 32")`,
			"hashKey",
		);
	}
}

/**
 * Auto-connect's issuers (iteration 55): both settings checked, empty lists
 * dropped. Either needs browser sign-in (and so `TAB_MCP_HASH_KEY`). An
 * operator's issuer that is not a Claude or OpenAI one without `domains`
 * stops the relay (owner, 2026-12-18).
 */
function validateAutoConnect(config: RelayConfig): void {
	const settings = [
		["idJagIssuers", validateOperatorIssuers],
		["idJagUserIssuers", validateUserIssuers],
	] as const;
	for (const [key, validate] of settings) {
		const value = config[key] as unknown;
		if (value === undefined) continue;
		let checked: unknown[];
		try {
			checked = validate(value, config.development);
		} catch (error) {
			throw new ConfigError(
				`${ENV_NAMES[key]}: ${error instanceof Error ? error.message : String(error)}`,
				key,
			);
		}
		if (checked.length === 0) {
			delete config[key];
			continue;
		}
		if (config.signIn === undefined || config.signIn.apps.length === 0) {
			throw new ConfigError(
				`${ENV_NAMES[key]} needs browser sign-in (TAB_MCP_SIGN_IN_APPS, a provider and TAB_MCP_HASH_KEY): auto-connect finds a user's browsers by the e-mail address they signed in with`,
				key,
			);
		}
		(config as unknown as Record<string, unknown>)[key] = checked;
	}
}

/** Whether auto-connect is configured (either `TAB_MCP_ID_JAG_*` setting). */
export function autoConnectConfigured(config: RelayConfig): boolean {
	return (
		(config.idJagIssuers?.length ?? 0) > 0 ||
		(config.idJagUserIssuers?.length ?? 0) > 0
	);
}

/** Whether the sessions of `app` may sign in (DEC-231). */
export function signInAllowed(config: RelayConfig, app: string): boolean {
	return config.signIn?.apps.includes(app) === true;
}

/** The instance-wide limits, the defaults of every site. */
export function defaultLimits(config: RelayConfig): SiteLimits {
	return {
		maxMessageBytes: config.maxMessageBytes,
		maxConcurrentRequests: config.maxConcurrentRequests,
		requestTimeoutMs: config.requestTimeoutMs,
		keepAliveMs: config.keepAliveMs,
		idleTimeoutMs: config.idleTimeoutMs,
		sessionLifetimeMs: config.sessionLifetimeMs,
		heartbeatMs: config.heartbeatMs,
	};
}

/**
 * The site for a page origin, or `undefined` if the relay does not serve it.
 * Configured sites win; `allowedOrigins` origins and, on an open relay, any
 * other origin get the instance-wide defaults.
 */
export function siteFor(
	config: RelayConfig,
	origin: string | null,
): Site | undefined {
	const defaults = defaultLimits(config);
	const configured =
		origin === null ? undefined : config.sites.find((s) => s.origin === origin);
	if (configured !== undefined) {
		const site: Site = {
			origin: configured.origin,
			pairing: configured.pairing ?? config.identity,
			limits: { ...defaults, ...configured.limits },
		};
		if (configured.name !== undefined) site.name = configured.name;
		if (configured.apps !== undefined) site.apps = configured.apps;
		return site;
	}
	if (
		config.allowedOrigins === "*" ||
		(origin !== null &&
			origin !== ANY_FIREFOX_EXTENSION &&
			config.allowedOrigins.includes(origin))
	) {
		return {
			origin: config.allowedOrigins === "*" ? "*" : (origin ?? ""),
			pairing: config.allowedOrigins === "*" ? "code" : config.identity,
			limits: defaults,
		};
	}
	// Any Firefox extension's page: by pairing code, as on an open relay
	// (no identity provider can vouch for any extension's users).
	if (
		origin !== null &&
		config.allowedOrigins.includes(ANY_FIREFOX_EXTENSION) &&
		isFirefoxExtensionOrigin(origin)
	)
		return { origin, pairing: "code", limits: defaults };
	return undefined;
}

/**
 * Whether a page of `site` may serve `app` (DEC-197): one of the site's own
 * apps if it lists any; otherwise any app that no site lists.
 */
export function appAllowed(
	config: RelayConfig,
	site: Site,
	app: string,
): boolean {
	if (site.apps !== undefined) return site.apps.includes(app);
	return !config.sites.some((s) => s.apps?.includes(app) === true);
}

/**
 * The pairing methods the pages of `app` can have, `code` first: what the
 * pairing page offers before it knows which page is meant (DEC-196). From
 * the configuration alone, never from the pages connected right now.
 */
export function pairingKindsOf(
	config: RelayConfig,
	app: string,
): PairingKind[] {
	const kinds = new Set<PairingKind>();
	const listing = config.sites.filter((s) => s.apps?.includes(app) === true);
	if (listing.length > 0) {
		for (const s of listing) kinds.add(s.pairing ?? config.identity);
	} else {
		for (const s of config.sites) {
			if (s.apps === undefined) kinds.add(s.pairing ?? config.identity);
		}
		if (config.allowedOrigins === "*") kinds.add("code");
		else {
			for (const origin of config.allowedOrigins) {
				// Firefox's extensions pair by code (`siteFor`).
				kinds.add(origin === ANY_FIREFOX_EXTENSION ? "code" : config.identity);
			}
		}
	}
	return (["code", "oidc"] as const).filter((k) => kinds.has(k));
}

/** The longest page origin the relay keeps (RFC 1035 names fit with room to spare). */
const MAX_ORIGIN_LENGTH = 255;

/**
 * The origin a session keeps, shows on the pairing page and logs (RS 6,
 * DEC-130). A listed site's origin matched the list exactly. On an open
 * relay any `Origin` header is admitted, so only a serialised web origin
 * (`new URL(o).origin === o`, http or https) or a browser extension's origin
 * of at most 255 characters is kept; anything else, such as free text from
 * a program, is treated as no origin (`""`).
 */
export function shownOrigin(site: Site, origin: string | null): string {
	if (origin === null) return "";
	if (site.origin !== "*") return origin;
	if (origin.length > MAX_ORIGIN_LENGTH) return "";
	if (isExtensionOrigin(origin)) return origin;
	try {
		const url = new URL(origin);
		return (url.protocol === "https:" || url.protocol === "http:") &&
			url.origin === origin
			? origin
			: "";
	} catch {
		return "";
	}
}

/** The largest message limit of any site (Bun's server-wide limits). */
export function largestMessageBytes(config: RelayConfig): number {
	return Math.max(
		config.maxMessageBytes,
		...config.sites.map((s) => s.limits?.maxMessageBytes ?? 0),
	);
}

type Env = Record<string, string | undefined>;

/**
 * A number of seconds as milliseconds. Checked here, in seconds, so the
 * error speaks the variable's unit: a value that rounds to 0 ms is not
 * positive, and a timer setting (`timer`) stops at 2^31-1 ms.
 */
function seconds(env: Env, name: string, timer = false): number | undefined {
	const raw = env[name];
	if (raw === undefined || raw === "") return undefined;
	const n = Number(raw);
	const ms = Math.round(n * 1000);
	if (!Number.isFinite(n) || ms <= 0) {
		throw new ConfigError(`${name} must be a positive number of seconds`);
	}
	if (timer && ms > MAX_TIMER_MS) {
		throw new ConfigError(
			`${name} must be at most ${Math.floor(MAX_TIMER_MS / 1000)} seconds (about 24.8 days): a timer fires at once beyond that`,
		);
	}
	return ms;
}

/** Like `seconds`, but 0 is allowed (it switches the feature off). */
function secondsOrZero(env: Env, name: string): number | undefined {
	const raw = env[name];
	if (raw === undefined || raw === "") return undefined;
	const n = Number(raw);
	if (!Number.isFinite(n) || n < 0) {
		throw new ConfigError(`${name} must be 0 or a positive number of seconds`);
	}
	return Math.round(n * 1000);
}

function integer(env: Env, name: string): number | undefined {
	const raw = env[name];
	if (raw === undefined || raw === "") return undefined;
	const n = Number(raw);
	if (!Number.isInteger(n) || n < 0) {
		throw new ConfigError(`${name} must be a whole number`);
	}
	return n;
}

function oneOf<T extends string>(
	env: Env,
	name: string,
	values: readonly T[],
): T | undefined {
	const raw = env[name];
	if (raw === undefined || raw === "") return undefined;
	if (!(values as readonly string[]).includes(raw)) {
		throw new ConfigError(`${name} must be one of ${values.join(", ")}`);
	}
	return raw as T;
}

/** Read `TAB_MCP_*` variables (and `NODE_ENV`) into a partial config. */
export function configFromEnv(env: Env): Partial<RelayConfig> {
	const out: Partial<RelayConfig> = {};
	const set = <K extends keyof RelayConfig>(
		key: K,
		value: RelayConfig[K] | undefined,
	) => {
		if (value !== undefined) out[key] = value;
	};

	set("development", env["NODE_ENV"] === "development" ? true : undefined);
	const publicUrl = env["TAB_MCP_PUBLIC_URL"];
	if (publicUrl !== undefined && publicUrl !== "") out.publicUrl = publicUrl;
	set("port", integer(env, "TAB_MCP_PORT"));
	const host = env["TAB_MCP_HOST"];
	if (host !== undefined && host !== "") out.host = host;

	const origins = env["TAB_MCP_ALLOWED_ORIGINS"];
	if (origins !== undefined) {
		const trimmed = origins.trim();
		out.allowedOrigins =
			trimmed === "*"
				? "*"
				: trimmed
						.split(",")
						.map((s) => s.trim())
						.filter((s) => s !== "");
	}

	const sites = env["TAB_MCP_SITES"];
	if (sites !== undefined && sites.trim() !== "") {
		let parsed: unknown;
		try {
			parsed = JSON.parse(sites);
		} catch {
			throw new ConfigError("TAB_MCP_SITES must be a JSON array of sites");
		}
		if (!Array.isArray(parsed)) {
			throw new ConfigError("TAB_MCP_SITES must be a JSON array of sites");
		}
		out.sites = parsed as SiteConfig[];
	}
	const hosts = env["TAB_MCP_CLIENT_ID_HOSTS"];
	if (hosts !== undefined && hosts.trim() !== "") {
		out.clientIdHosts = hosts
			.split(",")
			.map((h) => h.trim())
			.filter((h) => h !== "");
	}

	set("identity", oneOf(env, "TAB_MCP_IDENTITY", ["code", "oidc"] as const));
	const oidcVars = {
		issuer: env["TAB_MCP_OIDC_ISSUER"],
		clientId: env["TAB_MCP_OIDC_CLIENT_ID"],
		clientSecret: env["TAB_MCP_OIDC_CLIENT_SECRET"],
		subjectClaim: env["TAB_MCP_OIDC_SUBJECT_CLAIM"],
		assertionIssuer: env["TAB_MCP_TAB_ASSERTION_ISSUER"],
		assertionJwksUrl: env["TAB_MCP_TAB_ASSERTION_JWKS_URL"],
	};
	if (Object.values(oidcVars).some((v) => v !== undefined && v !== "")) {
		const oidc: OidcConfig = {
			issuer: oidcVars.issuer ?? "",
			clientId: oidcVars.clientId ?? "",
			assertionIssuer: oidcVars.assertionIssuer ?? "",
			assertionJwksUrl: oidcVars.assertionJwksUrl ?? "",
		};
		if (oidcVars.clientSecret !== undefined && oidcVars.clientSecret !== "") {
			oidc.clientSecret = oidcVars.clientSecret;
		}
		if (oidcVars.subjectClaim !== undefined && oidcVars.subjectClaim !== "") {
			oidc.subjectClaim = oidcVars.subjectClaim as SubjectClaim;
		}
		out.oidc = oidc;
	}
	const signInApps = env["TAB_MCP_SIGN_IN_APPS"] ?? "";
	const providers: Partial<Record<SignInProviderId, SignInClient>> = {};
	for (const p of SIGN_IN_PROVIDERS) {
		const clientId = env[signInEnvName(p, "CLIENT_ID")] ?? "";
		const clientSecret = env[signInEnvName(p, "CLIENT_SECRET")] ?? "";
		if (clientId !== "" || clientSecret !== "") {
			providers[p] = { clientId, clientSecret };
		}
	}
	if (signInApps.trim() !== "" || Object.keys(providers).length > 0) {
		out.signIn = {
			apps: signInApps
				.split(",")
				.map((s) => s.trim())
				.filter((s) => s !== ""),
			providers,
		};
	}
	const hashKey = env["TAB_MCP_HASH_KEY"];
	if (hashKey !== undefined && hashKey !== "") out.hashKey = hashKey;
	for (const [key, name] of [
		["idJagIssuers", "TAB_MCP_ID_JAG_ISSUERS"],
		["idJagUserIssuers", "TAB_MCP_ID_JAG_USER_ISSUERS"],
	] as const) {
		const raw = env[name];
		if (raw === undefined || raw.trim() === "") continue;
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			throw new ConfigError(`${name} must be a JSON array`, key);
		}
		(out as Record<string, unknown>)[key] = parsed;
	}
	set(
		"trustProxy",
		oneOf(env, "TAB_MCP_TRUST_PROXY", [
			"none",
			"x-real-ip",
			"x-forwarded-for",
		] as const),
	);
	const cors = oneOf(env, "TAB_MCP_CORS", ["on", "off"] as const);
	if (cors !== undefined) out.cors = cors === "on";
	set("store", oneOf(env, "TAB_MCP_STORE", ["sqlite", "memory"] as const));
	const sqlitePath = env["TAB_MCP_SQLITE_PATH"];
	if (sqlitePath !== undefined && sqlitePath !== "")
		out.sqlitePath = sqlitePath;

	set("maxSessions", integer(env, "TAB_MCP_MAX_SESSIONS"));
	set("maxSessionsPerIp", integer(env, "TAB_MCP_MAX_SESSIONS_PER_IP"));
	set("maxConcurrentRequests", integer(env, "TAB_MCP_MAX_CONCURRENT_REQUESTS"));
	set("requestTimeoutMs", seconds(env, "TAB_MCP_REQUEST_TIMEOUT_S", true));
	set("keepAliveMs", seconds(env, "TAB_MCP_KEEPALIVE_S", true));
	set("idleTimeoutMs", seconds(env, "TAB_MCP_IDLE_TIMEOUT_S"));
	set("unpairedIdleTimeoutMs", seconds(env, "TAB_MCP_UNPAIRED_IDLE_TIMEOUT_S"));
	set("sessionLifetimeMs", seconds(env, "TAB_MCP_SESSION_LIFETIME_S", true));
	set("heartbeatMs", seconds(env, "TAB_MCP_HEARTBEAT_S", true));
	set("bodyTimeoutMs", seconds(env, "TAB_MCP_BODY_TIMEOUT_S", true));
	set("pageWaitMs", secondsOrZero(env, "TAB_MCP_PAGE_WAIT_S"));
	set("maxMessageBytes", integer(env, "TAB_MCP_MAX_MESSAGE_BYTES"));
	set("accessTokenTtlMs", seconds(env, "TAB_MCP_ACCESS_TOKEN_TTL_S"));
	set("refreshTokenTtlMs", seconds(env, "TAB_MCP_REFRESH_TOKEN_TTL_S"));
	set("grantLifetimeMs", seconds(env, "TAB_MCP_GRANT_LIFETIME_S"));
	set(
		"logLevel",
		oneOf(env, "TAB_MCP_LOG_LEVEL", [
			"error",
			"warn",
			"info",
			"debug",
		] as const),
	);
	return out;
}
