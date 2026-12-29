/**
 * The relay's OAuth 2.1 authorization server (DEC-006, DEC-015, DEC-031),
 * written without an OAuth library:
 *
 * - RFC 9728 protected-resource metadata per app, RFC 8414 server metadata;
 * - clients only through Client ID Metadata Documents (`cimd.ts`);
 * - `/authorize` with PKCE S256 only, exact redirect URIs (loopback port
 *   relaxed), `resource` bound to one app's address (RFC 8707), `iss` in
 *   every response (RFC 9207), and the pairing step that finds the page among
 *   the app's and binds the grant to it (DEC-042, DEC-196);
 * - `/token` for the authorization code and rotating refresh tokens (DEC-029);
 * - client authentication `none` or `private_key_jwt` (DEC-106);
 * - `/revoke` (RFC 7009).
 */

import { groupAddress, shortAddress } from "../address.ts";
import { readBodyWithDeadline } from "../body.ts";
import {
	isAppId,
	type PairingKind,
	pairingKindsOf,
	type RelayConfig,
} from "../config.ts";
import {
	constantTimeEqual,
	randomBase64url,
	sha256Base64url,
} from "../crypto.ts";
import { networkKey } from "../ip.ts";
import { decodeJwt, JWT_ALGORITHMS, JwtError, verifyJwt } from "../jwt.ts";
import { errorFields, type Logger, truncateKey } from "../log.ts";
import type { GrantInfo } from "../protocol.ts";
import { RateLimiter } from "../ratelimit.ts";
import { AccountPairing } from "../signin/accounts.ts";
import { isEmailAddress } from "../signin/email.ts";
import type { IssuerSettings } from "../signin/issuers.ts";
import type { SignInProvider } from "../signin/providers.ts";
import { StoreFailure } from "../store/guard.ts";
import { NonceSet } from "../store/memory.ts";
import type { TokenRecord, TokenStore, TrustRecord } from "../store/types.ts";
import { hashToken, issueTokenPair, newId, newToken } from "../tokens.ts";
import {
	type ClientAuth,
	type ClientMetadata,
	ClientMetadataError,
	ClientMetadataFetcher,
	isTransient,
	redirectUriMatches,
	type UrlPolicy,
} from "./cimd.ts";
import {
	assertionSubject,
	CLIENT_ASSERTION_TYPE,
	ClientKeySets,
	NonceQuota,
	quotaKey,
	verifyClientAssertion,
} from "./client-auth.ts";
import { AUTHORIZE_CSS, escapeHtml, pageHeaders, renderPage } from "./html.ts";
import {
	autoConnectGrantId,
	checkAudience,
	checkJti,
	checkTimes,
	checkType,
	emailDomain,
	FRESH_SIGN_IN_MS,
	ID_JAG_ALGORITHMS,
	ID_JAG_PROFILE,
	IdJagRefusal,
	IssuerKeySets,
	type IssuerProblem,
	idJagNonceKey,
	issuerMark,
	JWT_BEARER_GRANT,
	KEYS_UNAVAILABLE_TEXT,
	MAX_GRANT_GENERATIONS,
	NO_GROUP_TEXT,
	NOT_ACCEPTED_TEXT,
	normaliseResource,
	REVOKED_TOO_OFTEN_TEXT,
	resourceApp,
	untrusted,
} from "./id-jag.ts";
import { OidcPairing } from "./oidc.ts";
import {
	PAIRING_METHODS,
	type PairingMethod,
	type PairingPool,
	type PairingResult,
} from "./pairing.ts";
import { browserOf } from "./user-agent.ts";

/** The only scope: calling the page's tools. */
export const SCOPE = "tools";

/** How long a user has to finish the `/authorize` page. */
const PENDING_TTL_MS = 10 * 60_000;
/** Authorization codes are single-use and short-lived (RFC 6749 §4.1.2). */
const AUTH_CODE_TTL_MS = 60_000;
const MAX_PENDING = 10_000;
/**
 * Open authorization requests per IP (prefix) (DEC-061). A network at its
 * cap loses its own oldest request to a new one (DEC-088): someone who
 * loads the pairing page again and again, or an office behind one address,
 * is not refused, and no network can hold more of the relay's total.
 */
const MAX_PENDING_PER_IP = 10;
/** How long a used refresh token is kept to detect its reuse (DEC-091). */
const REFRESH_REUSE_WINDOW_MS = 24 * 60 * 60_000;
const MAX_CODES = 10_000;
const MAX_FORM_BYTES = 8192;
const MAX_STATE_LENGTH = 1024;
/**
 * Live client assertion ids per AI app host (`quotaKey`), and in all, on one instance
 * (DEC-106). An assertion is usable for at most five minutes (plus leeway),
 * so a host's share allows about 30 token requests a second.
 */
const MAX_NONCES_PER_HOST = 10_000;
/**
 * `/token` and `/revoke` requests per IP, successes included (DEC-117): access
 * tokens live an hour, so one AI app's users refresh about once an hour each;
 * 20 a second covers 72 000 connected users per egress address, and a burst
 * of 600 a restart of its clients.
 */
const TOKEN_REQUESTS_PER_IP = { capacity: 600, refillPerSecond: 20 };
const MAX_NONCES = 100_000;
/** The one text of every client authentication failure; the reason is logged. */
const CLIENT_AUTH_FAILED = "client authentication failed";

export interface AuthorizationHost {
	readonly config: RelayConfig;
	readonly logger: Logger;
	readonly store: TokenStore;
	publicUrl(): string;
	/** The connected pages of an app, as pairing finds one among them (DEC-196). */
	pool(app: string): PairingPool;
	/**
	 * Who the user of the address's connected page is (DEC-077); `undefined`
	 * when the page is not connected or nobody is signed in.
	 */
	identityOf(addressId: string): string | undefined;
	/**
	 * Whether the grants of the address are shown with their browser: a
	 * group's, or those of a connected page that named `grant.names`. For
	 * any other it is not noted.
	 */
	showsBrowser(addressId: string): boolean;
	/** Tell the address's tab, if connected. */
	grantAdded(addressId: string, grant: GrantInfo): void;
	grantRemoved(addressId: string, grantId: string, reason: string): void;
	/** An AI app's sign-in that pairs it with a group of browsers (DEC-232), when offered. */
	readonly accounts?: AccountPairing;
	/**
	 * Auto-connect (iteration 55), when a `TAB_MCP_ID_JAG_*` setting is set:
	 * the issuers the settings allow, and the group of a verified address.
	 * The store then has the trust methods (`hasTrusts`).
	 */
	readonly autoConnect?: {
		readonly issuers: IssuerSettings;
		groupKey(email: string): string;
	};
}

/** The store of a relay with auto-connect: bindings and trusts. */
type TrustStore = TokenStore &
	Required<Pick<TokenStore, "getTrust" | "listBindings">>;

/** Test-only settings; never reachable from configuration. */
export interface AuthorizationTestMode {
	/** What the CIMD fetch accepts instead of `PUBLIC_HTTPS` (a loopback test server). */
	cimdUrls?: UrlPolicy;
	/**
	 * Resolve client id host names instead of DNS (a test client under a
	 * public-looking name on loopback).
	 */
	cimdLookup?: (hostname: string) => Promise<string[]>;
	/** Hosts that get the AI vendors' issuer share (a test issuer server's). */
	cimdIssuerHosts?: readonly string[];
	authCodeTtlMs?: number;
	/** A smaller cap on open authorization requests on the instance. */
	maxPending?: number;
	/** Replace the pairing methods (a stub method proves the server needs no codes). */
	pairingMethods?: Partial<Record<PairingKind, PairingMethod>>;
	/** A smaller cap on open OIDC sign-ins. */
	oidcMaxFlows?: number;
	/** The clock of the AI apps' key sets (JWKS caching and refetching). */
	clientKeysNow?: () => number;
	/** The clock of the issuers' key sets (auto-connect). */
	issuerKeysNow?: () => number;
	/** A smaller ceiling on `/token` and `/revoke` requests per IP. */
	tokenRequestsPerIp?: { capacity: number; refillPerSecond: number };
}

interface AuthorizationRequest {
	client: ClientMetadata;
	redirectUri: string;
	state: string | undefined;
	codeChallenge: string;
	/** The app of `resource`: the `<app>` of `/s/<app>/mcp` (DEC-196). */
	app: string;
	resource: string;
	scopes: string[];
}

/** A request whose page is not known yet: pairing finds it (DEC-196). */
interface Pending extends AuthorizationRequest {
	id: string;
	expiresAt: number;
	/** The network that opened it (`networkKey`, a /56 for IPv6), for the per-network caps. */
	ip: string;
	/** The pairing methods the page offers, `code` first (`pairingKindsOf`). */
	kinds: PairingKind[];
	/** The guess limit's key a sign-in under way was charged to. */
	charged?: string;
	/** The providers of an AI app's sign-in the page offers (DEC-232). */
	accounts: SignInProvider[];
}

interface IssuedCode extends AuthorizationRequest {
	/** The address of the page pairing found: the grant is made for it. */
	addressId: string;
	/**
	 * When the code was issued: the grant's creation time, so a revocation of
	 * every grant of the address after it (its tombstone) refuses the code.
	 */
	issuedAt: number;
	expiresAt: number;
	used: boolean;
	grantId?: string;
	/** The binding key the grant is made for (identity binding, DEC-077). */
	subject?: string;
	/** The group the grant is made for (DEC-232); `addressId` is its own then. */
	group?: string;
	/** The browser the page was used in, as its User-Agent said (`browserOf`): a hint. */
	browser?: string;
}

/** The client of a token or revocation request (DEC-106). */
interface RequestClient {
	clientId: string;
	/** It proved itself with a valid `private_key_jwt` assertion. */
	assertion: boolean;
	/** Its name and host from its metadata, when it authenticated. */
	name?: string;
	host?: string;
}

/**
 * Whether a client must authenticate for every code: `private_key_jwt`
 * without `none` among its methods. With `none` listed (DEC-104) a grant may
 * start public; one made with an assertion stays bound to it (DEC-106).
 */
function assertionRequired(auth: ClientAuth): boolean {
	return auth.method === "private_key_jwt" && !auth.publicAllowed;
}

class OAuthError extends Error {
	readonly status: number;
	readonly code: string;
	constructor(status: number, code: string, description: string) {
		super(description);
		this.status = status;
		this.code = code;
	}
}

/** What the log line of a refused `/token` or `/revoke` request names. */
interface Refusal {
	endpoint: "token" | "revoke";
	/** The `grant_type` sent, if any. */
	grant?: string | undefined;
	/** The client id sent or authenticated; only its host is logged. */
	clientId?: string | undefined;
}

/** Grant types logged by name; anything else is logged as `other`. */
const KNOWN_GRANTS: ReadonlySet<string> = new Set([
	"authorization_code",
	"refresh_token",
	JWT_BEARER_GRANT,
]);

/**
 * An identity assertion was refused (auto-connect): logged as
 * `oauth.id_jag_refused`, with its reason and the issuer's host and mark.
 */
class IdJagRefused extends OAuthError {
	readonly reason: string;
	readonly issuer: string | undefined;
	constructor(refusal: IdJagRefusal, issuer: string | undefined) {
		super(refusal.status, refusal.code, refusal.message);
		this.reason = refusal.reason;
		this.issuer = issuer;
	}
}

/** A per-IP limit of `/token` and `/revoke` refused the request. */
class IpLimited extends OAuthError {}

/** The body did not arrive within the deadline: 408, and the connection closes. */
class BodyTimeout extends OAuthError {}

const TOO_MANY_REQUESTS = () =>
	new IpLimited(
		429,
		"temporarily_unavailable",
		"too many requests; try again shortly",
	);

/**
 * RFC 7636 §4.1: 43-128 unreserved characters. A code verifier, and the form
 * `/authorize` accepts for a code challenge.
 */
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

/** Parameters, refusing duplicates (RFC 6749 §3.1, §3.2). */
function single(
	params: URLSearchParams,
	names: readonly string[],
): Record<string, string | undefined> | { duplicate: string } {
	const out: Record<string, string | undefined> = {};
	for (const name of names) {
		const values = params.getAll(name);
		if (values.length > 1) return { duplicate: name };
		const value = values[0];
		out[name] = value === undefined || value === "" ? undefined : value;
	}
	return out;
}

/**
 * The origin a redirect URI sends the browser to, for CSP `form-action`.
 * CSP host sources have no syntax for an IPv6 literal: Chrome drops
 * `http://[::1]:5000` from the list and blocks the redirect (RS 18, checked
 * in Chrome 151), so a loopback redirect to `[::1]` gets the scheme source
 * `http:`. The page has no script and its one form posts to the relay; the
 * redirect target is the registered URI the relay chose.
 */
function formTarget(redirectUri: string): string {
	try {
		const u = new URL(redirectUri);
		if (u.protocol === "http:" && u.hostname.startsWith("[")) return "http:";
		return u.protocol === "http:" || u.protocol === "https:"
			? u.origin
			: u.protocol;
	} catch {
		return "'none'";
	}
}

function hostOf(url: string): string {
	try {
		const u = new URL(url);
		return u.host || u.protocol;
	} catch {
		return url;
	}
}

/** A client id's host for the log; not the text itself: it is anyone's choice. */
function logHost(clientId: string | undefined): string {
	return clientId !== undefined && URL.canParse(clientId)
		? hostOf(clientId).slice(0, 100)
		: "(not a URL)";
}

/** The OAuth endpoints and pages, mounted by the relay. */
export class AuthorizationServer {
	readonly #host: AuthorizationHost;
	readonly #cimd: ClientMetadataFetcher;
	readonly #clientKeys: ClientKeySets;
	/** The issuers' key sets (auto-connect), fetched only for an issuer that matched. */
	readonly #issuerKeys: IssuerKeySets;
	/** Used client assertion ids when the store has no `claimNonce` (per instance). */
	readonly #nonces = new NonceSet();
	readonly #nonceQuota = new NonceQuota(MAX_NONCES_PER_HOST, MAX_NONCES);
	/** Insertion order is expiry order (one lifetime for all), so sweeps stop early. */
	readonly #pending = new Map<string, Pending>();
	readonly #pendingPerIp = new Map<string, number>();
	readonly #codes = new Map<string, IssuedCode>();
	readonly #authCodeTtlMs: number;
	readonly #maxPending: number;
	readonly #methods: Partial<Record<PairingKind, PairingMethod>>;
	readonly #csrfSecret = randomBase64url(32);
	/** `/authorize` page loads per IP. */
	readonly #viewsPerIp = new RateLimiter({
		capacity: 30,
		refillPerSecond: 0.5,
		onLimited: (key) => this.#limited("authorize_views", key),
	});
	/** Form posts per IP (every action; locks out only that network). */
	readonly #attemptsPerIp = new RateLimiter({
		capacity: 20,
		refillPerSecond: 0.1,
		onLimited: (key) => this.#limited("authorize_posts", key),
	});
	/**
	 * Wrong pairing guesses (a well-formed code, a sign-in that could pair)
	 * per network (`networkKey`: an IPv6 /56), the brute-force cap (DEC-061,
	 * DEC-196): 10, then one a minute. A guess no longer belongs to an
	 * address, so there is no cap per address or across networks that a
	 * stranger could use up for a page's owner; the code's 2.56 × 10^10
	 * values carry the rest. When full it drops its oldest bucket: failing
	 * closed would let a party with that many networks refuse everyone's
	 * first guess, and dropping only gives it its networks' first ten
	 * guesses again, as often as `#attemptsPerIp` lets a network post.
	 */
	readonly #guessesPerIp = new RateLimiter({
		capacity: 10,
		refillPerSecond: 1 / 60,
		maxKeys: 100_000,
		onLimited: (key) => this.#limited("code_guesses", key),
	});
	/**
	 * Failed `/token` and `/revoke` requests per IP (prefix): once drained, a
	 * request that fails is answered 429. A request that succeeds is never
	 * refused by it, so stale tokens of some users of a hosted AI app behind
	 * shared IPs do not block the others' refreshes.
	 */
	readonly #tokenFailuresPerIp = new RateLimiter({
		capacity: 30,
		refillPerSecond: 1,
		onLimited: (key) => this.#limited("token_failures", key),
	});
	/**
	 * Every `/token` and `/revoke` request per IP (prefix), never given back:
	 * the ceiling on work and store writes from one network, successes
	 * included (a holder of many grants rotating through them). Sized for a
	 * large AI app's egress address (DEC-117).
	 */
	readonly #tokenPerIp: RateLimiter;
	/**
	 * Client assertions that failed verification (a bad signature, an
	 * unknown key, wrong claims) per network (`networkKey`: an IPv6 /56),
	 * checked before the next
	 * assertion is verified (RS 5). A client with a working key never fails
	 * here, so an AI app's egress address keeps its refreshes while stale
	 * refresh tokens of some of its users fail later, at the grant.
	 */
	readonly #assertionFailuresPerIp = new RateLimiter({
		capacity: 30,
		refillPerSecond: 0.5,
		onLimited: (key) => this.#limited("client_assertions", key),
	});
	/** Refreshes per grant: each leaves a row for the reuse window (DEC-091). */
	readonly #refreshesPerGrant = new RateLimiter({
		capacity: 20,
		refillPerSecond: 1 / 60,
	});

	constructor(host: AuthorizationHost, testMode?: AuthorizationTestMode) {
		this.#host = host;
		this.#authCodeTtlMs = testMode?.authCodeTtlMs ?? AUTH_CODE_TTL_MS;
		this.#maxPending = testMode?.maxPending ?? MAX_PENDING;
		this.#tokenPerIp = new RateLimiter({
			...(testMode?.tokenRequestsPerIp ?? TOKEN_REQUESTS_PER_IP),
			onLimited: (key) => this.#limited("token_requests", key),
		});
		const oidc = host.config.oidc;
		this.#methods = {
			...PAIRING_METHODS,
			...(oidc === undefined
				? {}
				: {
						oidc: new OidcPairing({
							config: oidc,
							publicUrl: () => host.publicUrl(),
							logger: host.logger,
							development: host.config.development,
							...(testMode?.oidcMaxFlows === undefined
								? {}
								: { maxFlows: testMode.oidcMaxFlows }),
						}),
					}),
			...testMode?.pairingMethods,
		};
		this.#cimd = new ClientMetadataFetcher({
			allowedHosts: host.config.clientIdHosts,
			logger: host.logger,
			...(testMode?.cimdUrls === undefined ? {} : { urls: testMode.cimdUrls }),
			...(testMode?.cimdLookup === undefined
				? {}
				: { lookup: testMode.cimdLookup }),
			...(testMode?.cimdIssuerHosts === undefined
				? {}
				: { issuerHosts: new Set(testMode.cimdIssuerHosts) }),
		});
		const cimd = this.#cimd;
		this.#clientKeys = new ClientKeySets(
			(url) => cimd.fetchJwks(url),
			testMode?.clientKeysNow,
		);
		this.#issuerKeys = new IssuerKeySets(
			(url, issuer) => cimd.fetchIssuerDocument(url, issuer),
			testMode?.issuerKeysNow,
		);
	}

	/**
	 * A network first ran into one of the per-network limits (RQ 6): one
	 * warning per episode, with the network shortened like every logged IP.
	 */
	#limited(limit: string, key: string): void {
		this.#host.logger.warn("oauth.rate_limited", {
			limit,
			ip: truncateKey(key),
		});
	}

	/** Open authorization requests on this instance (for `relay.stats`). */
	get pendingCount(): number {
		return this.#pending.size;
	}

	get #issuer(): string {
		return this.#host.publicUrl();
	}

	#cors(): Record<string, string> {
		return this.#host.config.cors ? { "access-control-allow-origin": "*" } : {};
	}

	#json(
		status: number,
		value: unknown,
		headers: Record<string, string> = {},
	): Response {
		return new Response(JSON.stringify(value), {
			status,
			headers: {
				"content-type": "application/json",
				...this.#cors(),
				...headers,
			},
		});
	}

	/** CORS preflight for the metadata, token and revoke endpoints. */
	preflight(methods: string): Response {
		if (!this.#host.config.cors) {
			return new Response(null, { status: 405, headers: { allow: methods } });
		}
		return new Response(null, {
			status: 204,
			headers: {
				...this.#cors(),
				"access-control-allow-methods": `${methods}, OPTIONS`,
				"access-control-allow-headers":
					"authorization, content-type, mcp-protocol-version",
				"access-control-max-age": "600",
			},
		});
	}

	// RFC 9728 and RFC 8414

	/** `/.well-known/oauth-protected-resource/s/{app}/mcp`. */
	protectedResource(app: string): Response {
		if (!isAppId(app)) return new Response("Not found", { status: 404 });
		return this.#json(
			200,
			{
				resource: `${this.#issuer}/s/${app}/mcp`,
				authorization_servers: [this.#issuer],
				scopes_supported: [SCOPE],
				bearer_methods_supported: ["header"],
				resource_name: "Tools of a web page (tab-mcp)",
			},
			{ "cache-control": "public, max-age=3600" },
		);
	}

	/**
	 * `/.well-known/oauth-authorization-server`. With auto-connect the JWT
	 * bearer grant and the ID-JAG profile are listed (never an issuer, draft
	 * §9.7); without it the document is as before.
	 */
	metadata(): Response {
		const issuer = this.#issuer;
		const auto = this.#host.autoConnect !== undefined;
		return this.#json(
			200,
			{
				issuer,
				authorization_endpoint: `${issuer}/authorize`,
				token_endpoint: `${issuer}/token`,
				revocation_endpoint: `${issuer}/revoke`,
				response_types_supported: ["code"],
				response_modes_supported: ["query"],
				grant_types_supported: [
					"authorization_code",
					"refresh_token",
					...(auto ? [JWT_BEARER_GRANT] : []),
				],
				...(auto
					? { authorization_grant_profiles_supported: [ID_JAG_PROFILE] }
					: {}),
				code_challenge_methods_supported: ["S256"],
				token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
				token_endpoint_auth_signing_alg_values_supported: JWT_ALGORITHMS,
				revocation_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
				revocation_endpoint_auth_signing_alg_values_supported: JWT_ALGORITHMS,
				scopes_supported: [SCOPE],
				client_id_metadata_document_supported: true,
				authorization_response_iss_parameter_supported: true,
				service_documentation: "https://github.com/ractive/tab-mcp",
			},
			{ "cache-control": "public, max-age=3600" },
		);
	}

	stylesheet(): Response {
		return new Response(AUTHORIZE_CSS, {
			headers: {
				"content-type": "text/css; charset=utf-8",
				"cache-control": "public, max-age=3600",
			},
		});
	}

	// /authorize

	#page(
		status: number,
		title: string,
		body: string,
		formTargets: readonly string[] = [],
		extraHeaders: Record<string, string> = {},
		scripts: readonly string[] = [],
	): Response {
		// Chrome applies form-action to the redirect after a POST, so the
		// client's redirect origin must be allowed explicitly.
		const headers = pageHeaders({
			formAction: ["'self'", ...formTargets],
			scripts,
		});
		for (const [k, v] of Object.entries(extraHeaders)) headers.append(k, v);
		return new Response(renderPage(title, body), { status, headers });
	}

	/** An error shown on the page: the redirect URI is not trusted (yet). */
	#errorPage(status: number, message: string): Response {
		return this.#page(
			status,
			"This connection cannot be made",
			`<h1>This connection cannot be made</h1>
<p role="alert">${escapeHtml(message)}</p>
<p>Go back to your AI app and try again. If it keeps happening, the AI app may not work with this relay.</p>`,
		);
	}

	/** The client's redirect URI with `error` (RFC 6749 §4.1.2.1) and `iss`. */
	#errorUrl(
		redirectUri: string,
		state: string | undefined,
		error: string,
		description: string,
	): string {
		const url = new URL(redirectUri);
		const params: Record<string, string> = {
			error,
			error_description: description,
			...(state === undefined ? {} : { state }),
			iss: this.#issuer,
		};
		for (const [k, v] of Object.entries(params)) url.searchParams.append(k, v);
		return url.href;
	}

	/**
	 * An invalid request from a client: not redirected automatically, so the
	 * relay is no open redirector for self-published clients (RFC 9700
	 * §4.11.2). The page names the destination and links to it (DEC-064).
	 */
	#invalidRequestPage(
		redirectUri: string,
		state: string | undefined,
		error: string,
		description: string,
	): Response {
		const url = this.#errorUrl(redirectUri, state, error, description);
		const host = hostOf(redirectUri);
		return this.#page(
			400,
			"This connection cannot be made",
			`<h1>This connection cannot be made</h1>
<p role="alert">The AI app sent a request this relay cannot accept: ${escapeHtml(description)} (${escapeHtml(error)}).</p>
<p>You can go back to the AI app at ${escapeHtml(host)} to tell it, or close this page.</p>
<div class="actions"><a class="button" href="${escapeHtml(url)}">Go back to ${escapeHtml(host)}</a></div>`,
		);
	}

	/** The user's own Cancel: back to the client at once (`access_denied`). */
	#redirectError(
		redirectUri: string,
		state: string | undefined,
		error: string,
		description: string,
	): Response {
		return new Response(null, {
			status: 303,
			headers: {
				location: this.#errorUrl(redirectUri, state, error, description),
				"cache-control": "no-store",
				"referrer-policy": "no-referrer",
			},
		});
	}

	#redirect(redirectUri: string, params: Record<string, string>): Response {
		const url = new URL(redirectUri);
		for (const [k, v] of Object.entries(params)) url.searchParams.append(k, v);
		return new Response(null, {
			status: 303,
			headers: {
				location: url.href,
				"cache-control": "no-store",
				"referrer-policy": "no-referrer",
			},
		});
	}

	/** GET `/authorize`: check the request, then show the pairing page. */
	async authorize(req: Request, ip: string): Promise<Response> {
		if (!this.#viewsPerIp.take(ip)) {
			return this.#errorPage(
				429,
				"Too many requests from your network. Wait a minute and try again.",
			);
		}
		const query = new URL(req.url).searchParams;
		const p = single(query, [
			"response_type",
			"client_id",
			"redirect_uri",
			"code_challenge",
			"code_challenge_method",
			"state",
			"resource",
			"scope",
		]);
		if ("duplicate" in p) {
			if (p.duplicate === "client_id" || p.duplicate === "redirect_uri") {
				return this.#errorPage(400, `The request names ${p.duplicate} twice.`);
			}
		}
		const clientId = "duplicate" in p ? query.get("client_id") : p["client_id"];
		const redirectUri =
			"duplicate" in p ? query.get("redirect_uri") : p["redirect_uri"];
		if (clientId === undefined || clientId === null) {
			return this.#errorPage(400, "The request has no client_id.");
		}
		let client: ClientMetadata;
		try {
			client = await this.#cimd.get(clientId, { requester: networkKey(ip) });
		} catch (error) {
			if (error instanceof ClientMetadataError) {
				this.#host.logger.info("oauth.client_refused", {
					reason: error.reason,
					// Not the text itself: it is anyone's choice.
					host: URL.canParse(clientId)
						? hostOf(clientId).slice(0, 100)
						: "(not a URL)",
				});
				const limited =
					error.reason === "rate_limited" ||
					error.reason === "requester_limited";
				return this.#errorPage(limited ? 429 : 400, error.message);
			}
			throw error;
		}
		if (redirectUri === undefined || redirectUri === null) {
			return this.#errorPage(400, "The request has no redirect_uri.");
		}
		if (!client.redirectUris.some((r) => redirectUriMatches(redirectUri, r))) {
			this.#host.logger.info("oauth.client_refused", {
				reason: "redirect_uri",
				host: client.host,
			});
			return this.#errorPage(
				400,
				`${client.name} asked to return to an address it has not registered (${hostOf(redirectUri)}).`,
			);
		}
		// From here on errors go back to the (now trusted) redirect URI.
		const state = "duplicate" in p ? undefined : p["state"];
		const fail = (error: string, description: string) =>
			this.#invalidRequestPage(redirectUri, state, error, description);
		if ("duplicate" in p) {
			return fail("invalid_request", `${p.duplicate} was sent more than once`);
		}
		if (state !== undefined && state.length > MAX_STATE_LENGTH) {
			return fail("invalid_request", "state is too long");
		}
		if (p["response_type"] !== "code") {
			return fail(
				"unsupported_response_type",
				"only response_type=code is supported",
			);
		}
		const challenge = p["code_challenge"];
		if (challenge === undefined) {
			return fail("invalid_request", "code_challenge is required (PKCE)");
		}
		if (p["code_challenge_method"] !== "S256") {
			return fail("invalid_request", "code_challenge_method must be S256");
		}
		if (!VERIFIER.test(challenge)) {
			return fail("invalid_request", "code_challenge is malformed");
		}
		const resource = p["resource"];
		const app = this.#appOf(resource);
		if (resource === undefined || app === undefined) {
			return fail(
				"invalid_target",
				"resource must be the MCP address of an app on this relay",
			);
		}
		const scopes = this.#grantedScopes(p["scope"]);
		if (scopes === undefined) {
			return fail("invalid_scope", `the only scope is "${SCOPE}"`);
		}

		// The address names an app, not a page (DEC-196): which page is meant
		// comes out of the pairing step. What the page offers depends on the
		// configuration alone, so a request tells nothing about which pages
		// are open (RS 10).
		const kinds: PairingKind[] = [];
		let unreachable = false;
		for (const kind of pairingKindsOf(this.#host.config, app)) {
			const method = this.#methods[kind];
			if (method === undefined) continue;
			try {
				await method.prepare?.();
				kinds.push(kind);
			} catch (error) {
				unreachable = true;
				this.#host.logger.warn("oidc.discovery_failed", {
					message:
						error instanceof Error ? error.message.slice(0, 200) : "unknown",
				});
			}
		}
		if (kinds.length === 0) {
			return unreachable
				? this.#errorPage(
						503,
						"The sign-in provider of this app cannot be reached right now. Wait a minute and try again.",
					)
				: fail("invalid_target", "this relay has no pages of that app");
		}
		// An AI app's sign-in beside the code (DEC-232): the providers whose
		// sign-in page is known now.
		const accounts =
			this.#host.accounts?.offers(app) === true
				? await this.#host.accounts.prepare()
				: [];
		this.#sweepPending();
		// Counted per /56 for IPv6, as tab sessions are (RS 1).
		const network = networkKey(ip);
		if ((this.#pendingPerIp.get(network) ?? 0) >= MAX_PENDING_PER_IP) {
			for (const p of this.#pending.values()) {
				if (p.ip !== network) continue;
				this.#dropPending(p);
				break;
			}
		}
		if (this.#pending.size >= this.#maxPending) this.#evictOne();
		const pending: Pending = {
			id: randomBase64url(24),
			expiresAt: Date.now() + PENDING_TTL_MS,
			ip: network,
			kinds,
			accounts,
			client,
			redirectUri,
			state,
			codeChallenge: challenge,
			app,
			resource,
			scopes,
		};
		this.#addPending(pending);
		return this.#pairingPage(pending, this.#browserId(req).id);
	}

	#addPending(p: Pending): void {
		this.#pending.set(p.id, p);
		this.#pendingPerIp.set(p.ip, (this.#pendingPerIp.get(p.ip) ?? 0) + 1);
	}

	/**
	 * Every open request on this instance is taken: evict one instead of
	 * refusing everyone (RS 1, DEC-129): the oldest request among those of
	 * the networks that hold the most. A request no longer names a page
	 * (DEC-196), so none is preferred for its page: a party that fills the
	 * total from many networks, one request each, pushes requests out in the
	 * order they came, and a user's request lasts as long as it takes to open
	 * that many again.
	 */
	#evictOne(): void {
		let most = 0;
		for (const n of this.#pendingPerIp.values()) most = Math.max(most, n);
		// Insertion order is age: the first one of such a network is the oldest.
		for (const p of this.#pending.values()) {
			if (this.#pendingPerIp.get(p.ip) === most) {
				this.#dropPending(p);
				return;
			}
		}
	}

	#dropPending(p: Pending): void {
		if (!this.#pending.delete(p.id)) return;
		const dec = (map: Map<string, number>, key: string) => {
			const n = (map.get(key) ?? 1) - 1;
			if (n <= 0) map.delete(key);
			else map.set(key, n);
		};
		dec(this.#pendingPerIp, p.ip);
		for (const method of Object.values(this.#methods)) method?.forget?.(p.id);
		this.#host.accounts?.forget(p.id);
	}

	/** POST `/authorize`: the pairing form (connect, cancel, try again). */
	async authorizeSubmit(req: Request, ip: string): Promise<Response> {
		// Only our own form may post here (defence in depth beside the token).
		const origin = req.headers.get("origin");
		const site = req.headers.get("sec-fetch-site");
		if (
			(origin !== null && origin !== this.#issuer) ||
			(site !== null && site !== "same-origin")
		) {
			return this.#errorPage(403, "This form can only be sent from this page.");
		}
		if (!this.#attemptsPerIp.take(ip)) {
			return this.#errorPage(
				429,
				"Too many attempts from your network. Wait a few minutes, then start again from your AI app.",
			);
		}
		const type = (req.headers.get("content-type") ?? "").split(";")[0]?.trim();
		if (type !== "application/x-www-form-urlencoded") {
			return this.#errorPage(400, "The form was not sent correctly.");
		}
		const text = await this.#readForm(req);
		if (text === "too_large") {
			return this.#errorPage(413, "The form was too large.");
		}
		if (text === "timeout") {
			const page = this.#errorPage(408, "The form did not arrive in time.");
			page.headers.set("connection", "close");
			return page;
		}
		const form = new URLSearchParams(text);
		const requestId = form.get("request_id") ?? "";
		const pending = this.#pending.get(requestId);
		if (pending === undefined || pending.expiresAt <= Date.now()) {
			return this.#errorPage(
				400,
				"This connection request has expired or was already used.",
			);
		}
		const browser = this.#browserId(req);
		const csrf = form.get("csrf") ?? "";
		if (
			browser.cookie !== undefined ||
			!Bun.CSRF.verify(csrf, {
				secret: this.#csrfSecret,
				sessionId: `${pending.id}.${browser.id}`,
				maxAge: PENDING_TTL_MS,
			})
		) {
			// A new cookie means the browser did not send ours: not the same visit.
			return this.#errorPage(
				403,
				"The form could not be checked. Your browser may block cookies for this site.",
			);
		}

		const action = form.get("action");
		if (action === "cancel") {
			this.#dropPending(pending);
			this.#host.logger.info("oauth.cancelled", {
				app: pending.app,
				client: pending.client.host,
			});
			return this.#redirectError(
				pending.redirectUri,
				pending.state,
				"access_denied",
				"the user cancelled the connection",
			);
		}
		// `connect` is the first method the page offers (the code, where the
		// app has it); `signin` is the sign-in beside a code field;
		// `account.<provider>` an AI app's sign-in with a group (DEC-232).
		const accounts = this.#host.accounts;
		const account =
			AccountPairing.isAction(action) &&
			accounts !== undefined &&
			pending.accounts.length > 0
				? accounts
				: undefined;
		const kind =
			action === "connect"
				? pending.kinds[0]
				: action === "signin" && pending.kinds.includes("oidc")
					? "oidc"
					: undefined;
		const method = kind === undefined ? undefined : this.#methods[kind];
		if (method === undefined && account === undefined) {
			return this.#pairingPage(pending, browser.id);
		}
		// Only a real guess is charged: the method calls this right before it
		// judges a well-formed answer (DEC-061); a right one is given back.
		// Per network, an IPv6 /56 as for sessions (RS 9): one subscriber's
		// /64s are not separate networks.
		const guessKey = networkKey(ip);
		let charged = false;
		const admit = () => {
			if (!this.#guessesPerIp.take(guessKey)) return false;
			charged = true;
			return true;
		};
		const context = { requestId: pending.id, browserId: browser.id };
		const result =
			account !== undefined
				? await account.check(form, admit, context)
				: await (method as PairingMethod).check(
						this.#host.pool(pending.app),
						form,
						admit,
						context,
					);
		const methodKind =
			account !== undefined ? "account" : (kind as PairingKind);
		if (result.ok === true && charged) this.#guessesPerIp.refund(guessKey);
		// The choice of address after a sign-in (DEC-239) pairs: the sign-in's
		// charge is given back, as the callback gives it back.
		if (
			result.ok === true &&
			account !== undefined &&
			pending.charged !== undefined
		) {
			this.#guessesPerIp.refund(pending.charged);
			delete pending.charged;
		}
		if (result.ok === "choose") return this.#pairingPage(pending, browser.id);
		if (result.ok === "redirect") {
			// Given back if the sign-in pairs (the callback): the people of one
			// office signing in one after another are no guesses.
			if (charged) pending.charged = guessKey;
			this.#host.logger.info("oauth.pairing_redirect", {
				app: pending.app,
				client: pending.client.host,
				method: methodKind,
			});
			return new Response(null, {
				status: 303,
				headers: {
					location: result.location,
					"cache-control": "no-store",
					"referrer-policy": "no-referrer",
					// The callback checks the cookie: it must outlive the sign-in.
					"set-cookie": this.#visitCookie(browser.id),
				},
			});
		}
		if (!result.ok) {
			this.#host.logger.info("oauth.pairing_failed", {
				app: pending.app,
				client: pending.client.host,
				reason: result.reason,
			});
			return this.#pairingPage(
				pending,
				browser.id,
				result.message,
				result.reason === "rate_limited" || result.reason === "busy"
					? 429
					: 400,
			);
		}

		return this.#paired(req, pending, methodKind, result);
	}

	/** Pairing succeeded: issue the authorization code and send the browser back. */
	#paired(
		req: Request,
		pending: Pending,
		kind: PairingKind | "account",
		result: Extract<PairingResult, { ok: true }>,
	): Response {
		this.#dropPending(pending);
		const code = randomBase64url(32);
		if (this.#codes.size >= MAX_CODES) this.#sweepCodes(true);
		const {
			id: _id,
			expiresAt: _expires,
			ip: _ip,
			kinds: _kinds,
			charged: _charged,
			accounts: _accounts,
			...request
		} = pending;
		const now = Date.now();
		const browser = this.#host.showsBrowser(result.addressId)
			? browserOf(req.headers.get("user-agent"))
			: undefined;
		this.#codes.set(hashToken(code), {
			...request,
			addressId: result.addressId,
			issuedAt: now,
			expiresAt: now + this.#authCodeTtlMs,
			used: false,
			...(result.subject === undefined ? {} : { subject: result.subject }),
			...(result.group === undefined ? {} : { group: result.group }),
			...(browser === undefined ? {} : { browser }),
		});
		this.#host.logger.info("oauth.paired", {
			address: shortAddress(result.addressId),
			app: pending.app,
			client: pending.client.host,
			method: kind,
		});
		return this.#redirect(pending.redirectUri, {
			code,
			...(pending.state === undefined ? {} : { state: pending.state }),
			iss: this.#issuer,
		});
	}

	/** GET `/authorize/callback`: the provider sends the browser back (DEC-079). */
	async authorizeCallback(req: Request, ip: string): Promise<Response> {
		if (!this.#viewsPerIp.take(ip)) {
			return this.#errorPage(
				429,
				"Too many requests from your network. Wait a minute and try again.",
			);
		}
		const params = new URL(req.url).searchParams;
		// One callback for every flow (DEC-232): an AI app's sign-in with a
		// group has a `state` of its own form; everything else is identity
		// binding's.
		const account = AccountPairing.owns(params.get("state"))
			? this.#host.accounts
			: undefined;
		const method = this.#methods.oidc;
		if (account === undefined && method?.callback === undefined) {
			return new Response("Not found", { status: 404 });
		}
		const browser = this.#browserId(req);
		if (browser.cookie !== undefined) {
			// No visit cookie: not the browser that started the sign-in.
			return this.#errorPage(
				403,
				"The sign-in could not be checked. Your browser may block cookies for this site; start again from your AI app.",
			);
		}
		this.#sweepPending();
		const { requestId, result } =
			account !== undefined
				? await account.callback(params, browser.id)
				: await (
						method as PairingMethod & {
							callback: NonNullable<PairingMethod["callback"]>;
						}
					).callback(params, browser.id, (id) => {
						const p = this.#pending.get(id);
						return p === undefined ? undefined : this.#host.pool(p.app);
					});
		const pending =
			requestId === undefined ? undefined : this.#pending.get(requestId);
		if (pending === undefined || pending.expiresAt <= Date.now()) {
			const message =
				result.ok === false
					? result.message
					: "This connection request has expired or was already used.";
			return this.#errorPage(400, message);
		}
		if (result.ok === "choose") {
			// Several verified addresses (DEC-239): the page asks which one.
			this.#host.logger.info("oauth.pairing_choose", {
				app: pending.app,
				client: pending.client.host,
			});
			return this.#pairingPage(pending, browser.id);
		}
		if (result.ok === true) {
			if (pending.charged !== undefined) {
				this.#guessesPerIp.refund(pending.charged);
			}
			return this.#paired(
				req,
				pending,
				account !== undefined ? "account" : "oidc",
				result,
			);
		}
		const message =
			result.ok === false ? result.message : "Something went wrong.";
		const reason = result.ok === false ? result.reason : "unexpected";
		this.#host.logger.info("oauth.pairing_failed", {
			app: pending.app,
			client: pending.client.host,
			reason,
		});
		return this.#pairingPage(
			pending,
			browser.id,
			message,
			reason === "mismatch" ||
				reason === "no_group" ||
				reason === "admin_approval"
				? 403
				: 400,
		);
	}

	/** The app of an MCP address of this relay, `<issuer>/s/<app>/mcp`. */
	#appOf(resource: string | undefined): string | undefined {
		if (resource === undefined) return undefined;
		const prefix = `${this.#issuer}/s/`;
		if (!resource.startsWith(prefix) || !resource.endsWith("/mcp")) {
			return undefined;
		}
		const app = resource.slice(prefix.length, -"/mcp".length);
		return isAppId(app) ? app : undefined;
	}

	/** Requested scopes reduced to what exists; `undefined` = none of them. */
	#grantedScopes(scope: string | undefined): string[] | undefined {
		if (scope === undefined) return [SCOPE];
		const requested = scope.split(" ").filter((s) => s !== "");
		if (requested.length === 0) return [SCOPE];
		return requested.includes(SCOPE) ? [SCOPE] : undefined;
	}

	/** The browser's visit id from our cookie, or a new one with its cookie. */
	#browserId(req: Request): { id: string; cookie?: string } {
		const name = this.#cookieName();
		const header = req.headers.get("cookie") ?? "";
		for (const part of header.split(";")) {
			const [k, v] = part.trim().split("=");
			if (k === name && v !== undefined && /^[A-Za-z0-9_-]{22}$/.test(v)) {
				return { id: v };
			}
		}
		const id = randomBase64url(16);
		return { id, cookie: this.#visitCookie(id) };
	}

	/**
	 * The visit cookie for `id`, valid as long as a pending request. Sent with
	 * every pairing page and with the redirect to the provider, not only when
	 * it is new (RS 17): a request opened late in an earlier visit, or a
	 * sign-in started late in this one, must not outlive the cookie it is
	 * checked against.
	 */
	#visitCookie(id: string): string {
		const secure = this.#issuer.startsWith("https:") ? "; Secure" : "";
		return `${this.#cookieName()}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${PENDING_TTL_MS / 1000}${secure}`;
	}

	#cookieName(): string {
		return this.#issuer.startsWith("https:")
			? "__Host-tab-mcp-authorize"
			: "tab-mcp-authorize";
	}

	/**
	 * A form body, at most `MAX_FORM_BYTES`, within the body deadline
	 * (DEC-128); `"too_large"` or `"timeout"` otherwise. An unreadable body
	 * (the socket closed) reads as empty.
	 */
	async #readForm(req: Request): Promise<string | "too_large" | "timeout"> {
		const read = await readBodyWithDeadline(
			req,
			MAX_FORM_BYTES,
			this.#host.config.bodyTimeoutMs,
		);
		if (read.ok) return new TextDecoder().decode(read.bytes);
		return read.reason === "unreadable" ? "" : read.reason;
	}

	#pairingPage(
		pending: Pending,
		browserId: string,
		error?: string,
		status = 200,
	): Response {
		const csrf = Bun.CSRF.generate(this.#csrfSecret, {
			sessionId: `${pending.id}.${browserId}`,
			expiresIn: PENDING_TTL_MS,
		});
		const client = pending.client;
		const clientLabel = `<strong>${escapeHtml(client.name)}</strong> (${escapeHtml(client.host)})`;
		const hidden = `<input type="hidden" name="request_id" value="${escapeHtml(pending.id)}">
<input type="hidden" name="csrf" value="${escapeHtml(csrf)}">`;
		const errorHtml =
			error === undefined
				? ""
				: `<p class="error" role="alert" id="error">${escapeHtml(error)}</p>`;
		// Renewed with every page: the form it carries lives PENDING_TTL_MS.
		const extra = { "set-cookie": this.#visitCookie(browserId) };
		const targets: string[] = [formTarget(pending.redirectUri)];
		const cancel = `<button type="submit" class="secondary" name="action" value="cancel" formnovalidate>Cancel</button>`;

		const methods = pending.kinds.flatMap((kind) => {
			const method = this.#methods[kind];
			return method === undefined ? [] : [method];
		});
		const scripts: string[] = [];
		for (const method of methods) {
			targets.push(...(method.formTargets?.() ?? []));
			scripts.push(...(method.scripts?.() ?? []));
		}
		const accounts =
			pending.accounts.length > 0 && this.#host.accounts !== undefined
				? this.#host.accounts
				: undefined;
		if (accounts !== undefined) targets.push(...accounts.formTargets());
		// A sign-in that waits for its choice of address (DEC-239): the page
		// asks only that, and Cancel.
		const choice = accounts?.renderChoice(pending.id, browserId, client.name);
		if (choice !== undefined) {
			const heading = `Connect ${client.name} from ${client.host}`;
			const body = `<h1>${escapeHtml(heading)}</h1>
${errorHtml}
<form method="post" action="/authorize">
${hidden}
${choice}
<div class="actions">
<button type="submit" class="primary" name="action" value="${AccountPairing.pickAction}">Use this address</button>
${cancel}
</div>
</form>`;
			return this.#page(status, heading, body, targets, extra, []);
		}
		// The app is named by its id, as in the address the user added: the
		// relay does not know which page is meant before the pairing step
		// finds it, and a page's own name for itself could not be checked
		// here (DEC-196). The verified host is part of the heading and
		// title, so a self-declared client name never stands alone (DEC-065).
		const app = `<strong>${escapeHtml(pending.app)}</strong>`;
		const heading = `Connect ${client.name} from ${client.host}`;
		const [first, ...others] = methods;
		// A second method (the sign-in beside a code field) has its own button,
		// which must not ask for the code.
		const alternatives = others
			.map(
				(method) => `<div class="alternative">
${method.render()}
<div class="actions">
<button type="submit" class="secondary" name="action" value="signin" formnovalidate>Sign in instead</button>
</div>
</div>`,
			)
			.join("\n");
		// `data-tab-mcp-*`: for a browser extension in this browser that fills
		// in its own code after asking its user (DEC-199). Version 1; the
		// attributes say what the page above says and never hold a code.
		const body = `<h1>${escapeHtml(heading)}</h1>
<p>You're connecting ${clientLabel} to ${app}: ${first?.kind === "oidc" ? "to the page in this browser that is signed in with your account" : "to the page or browser extension in this browser that shows the code"}.</p>
<p>${escapeHtml(client.name)} can then use that page's tools while it is open. You can disconnect it there at any time.</p>
${errorHtml}
<form method="post" action="/authorize" data-tab-mcp-pairing="1" data-app="${escapeHtml(pending.app)}" data-client-name="${escapeHtml(client.name)}" data-client-host="${escapeHtml(client.host)}">
${hidden}
${first?.render() ?? ""}
<div class="actions">
<button type="submit" class="primary" name="action" value="connect" data-tab-mcp-action="connect">Connect</button>
${cancel}
</div>
${alternatives}
${accounts?.render(client.name, pending.accounts) ?? ""}
</form>
<p class="help">After you connect, your browser goes back to ${escapeHtml(hostOf(pending.redirectUri))}. Only connect AI apps you started yourself.</p>`;
		return this.#page(status, heading, body, targets, extra, scripts);
	}

	// /token

	/** POST `/token`. */
	async token(req: Request, ip: string): Promise<Response> {
		const noStore = { "cache-control": "no-store", pragma: "no-cache" };
		if (!this.#tokenPerIp.take(ip)) {
			return this.#oauthErrorResponse(TOO_MANY_REQUESTS(), noStore);
		}
		/** What the refusal's log line names (RQ 6). */
		const refusal: Refusal = { endpoint: "token" };
		try {
			const params = await this.#formParams(req);
			const auto = this.#host.autoConnect;
			const p = single(params, [
				"grant_type",
				"client_id",
				"code",
				"redirect_uri",
				"code_verifier",
				"refresh_token",
				"resource",
				"scope",
				"client_assertion",
				"client_assertion_type",
				// Only with auto-connect: without it the answers stay as before.
				...(auto === undefined ? [] : ["assertion"]),
			]);
			if ("duplicate" in p) {
				throw new OAuthError(
					400,
					"invalid_request",
					`${p.duplicate} was sent more than once`,
				);
			}
			refusal.grant = p["grant_type"];
			refusal.clientId = p["client_id"];
			const client = await this.#authenticateClient(
				p,
				[`${this.#issuer}/token`],
				ip,
			);
			refusal.clientId = client.clientId;
			let body: Record<string, unknown>;
			if (p["grant_type"] === "authorization_code") {
				body = await this.#codeGrant(p, client);
			} else if (p["grant_type"] === "refresh_token") {
				body = await this.#refreshGrant(p, client);
			} else if (p["grant_type"] === JWT_BEARER_GRANT && auto !== undefined) {
				body = await this.#jwtBearerGrant(p, client, ip, auto);
			} else if (p["grant_type"] === undefined) {
				throw new OAuthError(400, "invalid_request", "grant_type is required");
			} else {
				throw new OAuthError(
					400,
					"unsupported_grant_type",
					"only authorization_code and refresh_token are supported",
				);
			}
			return this.#json(200, body, noStore);
		} catch (error) {
			return this.#oauthErrorResponse(
				this.#failed(error, ip),
				noStore,
				refusal,
			);
		}
	}

	/**
	 * The answer to a failed `/token` or `/revoke` request, and its log line
	 * (RQ 5, RQ 6, DEC-131): a refusal of the client's request
	 * (`invalid_grant` for an expired, revoked or foreign token, a bad
	 * client, a bad request) is `oauth.token_refused`; a per-network limit is
	 * logged by the limit itself, once; a store failure is `store.error`;
	 * anything else `oauth.error`. Both of the last answer 503, so the AI app
	 * keeps its tokens and tries again.
	 */
	#oauthErrorResponse(
		error: unknown,
		headers: Record<string, string>,
		refusal?: Refusal,
	): Response {
		if (error instanceof OAuthError) {
			if (error instanceof IdJagRefused) {
				this.#host.logger.info("oauth.id_jag_refused", {
					reason: error.reason,
					...(error.issuer === undefined ? {} : issuerMark(error.issuer)),
					status: error.status,
					error: error.code,
					client: logHost(refusal?.clientId),
				});
			} else if (
				refusal !== undefined &&
				!(error instanceof IpLimited) &&
				error.status < 500
			) {
				this.#host.logger.info("oauth.token_refused", {
					endpoint: refusal.endpoint,
					...(refusal.grant === undefined
						? {}
						: {
								grant: KNOWN_GRANTS.has(refusal.grant)
									? refusal.grant
									: "other",
							}),
					status: error.status,
					error: error.code,
					// Fixed texts of this file; none carries request data.
					reason: error.message,
					client: logHost(refusal.clientId),
				});
			}
			const extra: Record<string, string> = { ...headers };
			if (error.status === 401)
				extra["www-authenticate"] = 'Basic realm="tab-mcp"';
			if (error.status === 429 || error.status === 503)
				extra["retry-after"] = "10";
			if (error instanceof BodyTimeout) extra["connection"] = "close";
			return this.#json(
				error.status,
				{ error: error.code, error_description: error.message },
				extra,
			);
		}
		if (error instanceof StoreFailure) {
			this.#host.logger.error("store.error", {
				op: refusal?.endpoint ?? "token",
				...errorFields(error),
			});
		} else {
			this.#host.logger.error("oauth.error", errorFields(error));
		}
		return this.#json(
			503,
			{
				error: "temporarily_unavailable",
				error_description: "the relay cannot issue tokens right now",
			},
			{ ...headers, "retry-after": "10" },
		);
	}

	/**
	 * Form parameters of a token or revocation request. Client secrets, in
	 * the body or as HTTP Basic, are refused: the methods are `none` and
	 * `private_key_jwt` (DEC-106).
	 */
	async #formParams(req: Request): Promise<URLSearchParams> {
		const type = (req.headers.get("content-type") ?? "").split(";")[0]?.trim();
		if (type !== "application/x-www-form-urlencoded") {
			throw new OAuthError(
				400,
				"invalid_request",
				"the body must be application/x-www-form-urlencoded",
			);
		}
		if (req.headers.get("authorization") !== null) {
			// RFC 6749 §5.2: a client that tried to authenticate gets 401.
			throw new OAuthError(
				401,
				"invalid_client",
				"HTTP authentication is not supported (token_endpoint_auth_method none or private_key_jwt)",
			);
		}
		const text = await this.#readForm(req);
		if (text === "too_large") {
			throw new OAuthError(413, "invalid_request", "the request is too large");
		}
		if (text === "timeout") {
			throw new BodyTimeout(
				408,
				"invalid_request",
				"the request body did not arrive in time",
			);
		}
		const params = new URLSearchParams(text);
		if (params.has("client_secret")) {
			throw new OAuthError(
				400,
				"invalid_client",
				"client secrets are not supported (token_endpoint_auth_method none or private_key_jwt)",
			);
		}
		return params;
	}

	/**
	 * The client of a token or revocation request (RFC 7521 §4.2, DEC-106).
	 * Without an assertion it is the `client_id` of a public client, which
	 * the grant checks. With one, the assertion is verified against the
	 * client's current metadata, with `aud` the issuer or one of `endpoints`;
	 * `client_id` may then be left out (the assertion's `sub` names it).
	 */
	async #authenticateClient(
		p: Record<string, string | undefined>,
		endpoints: readonly string[],
		ip: string,
	): Promise<RequestClient> {
		const assertion = p["client_assertion"];
		const type = p["client_assertion_type"];
		if (assertion === undefined && type === undefined) {
			const clientId = p["client_id"];
			if (clientId === undefined) {
				throw new OAuthError(400, "invalid_request", "client_id is required");
			}
			return { clientId, assertion: false };
		}
		if (assertion === undefined || type === undefined) {
			throw new OAuthError(
				400,
				"invalid_request",
				"client_assertion and client_assertion_type go together",
			);
		}
		const clientId = p["client_id"] ?? assertionSubject(assertion);
		if (type !== CLIENT_ASSERTION_TYPE) {
			throw this.#clientAuthFailed(clientId, "assertion_type");
		}
		if (clientId === undefined) {
			throw this.#clientAuthFailed(clientId, "no_client_id");
		}
		// A network whose assertions keep failing is refused before the
		// metadata and key work (RS 5, DEC-129).
		const network = networkKey(ip);
		if (!this.#assertionFailuresPerIp.available(network)) {
			throw TOO_MANY_REQUESTS();
		}
		let client: ClientMetadata;
		try {
			// A recent copy if the host cannot be reached right now (DEC-106).
			client = await this.#cimd.get(clientId, {
				allowStale: true,
				requester: network,
			});
		} catch (error) {
			if (!(error instanceof ClientMetadataError)) throw error;
			if (error.reason === "requester_limited") throw TOO_MANY_REQUESTS();
			const reason = `metadata_${error.reason}`;
			// A private address answers like an unreachable one, so these
			// endpoints do not tell where a name points (review of PR 65).
			throw isTransient(error) || error.reason === "private_address"
				? this.#clientAuthUnavailable(clientId, reason)
				: this.#clientAuthFailed(clientId, reason);
		}
		if (client.auth.method !== "private_key_jwt") {
			throw this.#clientAuthFailed(clientId, "not_private_key_jwt");
		}
		const domain = quotaKey(clientId);
		try {
			await verifyClientAssertion(assertion, {
				clientId,
				auth: client.auth,
				keys: this.#clientKeys.for(client.auth.jwksUri),
				audiences: [this.#issuer, ...endpoints],
				claimNonce: (key, until, now) =>
					this.#claimNonce(clientId, domain, key, until, now),
				now: Date.now(),
			});
		} catch (error) {
			if (!(error instanceof JwtError)) throw error;
			// The keys could not be loaded: that says nothing about the client.
			if (error.reason === "jwks_unavailable") {
				throw this.#clientAuthUnavailable(clientId, error.reason);
			}
			this.#assertionFailuresPerIp.take(network);
			throw this.#clientAuthFailed(clientId, error.reason);
		}
		return { clientId, assertion: true, name: client.name, host: client.host };
	}

	/** `invalid_client` (401) with one text for every reason, which goes to the log. */
	#clientAuthFailed(clientId: string | undefined, reason: string): OAuthError {
		this.#host.logger.info("oauth.client_auth_failed", {
			client: logHost(clientId),
			reason,
		});
		return new OAuthError(401, "invalid_client", CLIENT_AUTH_FAILED);
	}

	/**
	 * `temporarily_unavailable` (503, with Retry-After) when the client's
	 * metadata or keys cannot be had right now, or its share of the replay
	 * store is full: the client is not told its credentials are bad, so it
	 * keeps its grant and tries again (DEC-106).
	 */
	#clientAuthUnavailable(clientId: string, reason: string): OAuthError {
		this.#host.logger.warn("oauth.client_auth_unavailable", {
			client: logHost(clientId),
			reason,
		});
		return new OAuthError(
			503,
			"temporarily_unavailable",
			"the client cannot be authenticated right now; try again shortly",
		);
	}

	/**
	 * The replay store for assertion ids: the token store's, shared by every
	 * instance; else this process's memory. Either way one AI app host
	 * holds at most its share of live entries on this instance (DEC-106).
	 */
	async #claimNonce(
		clientId: string,
		domain: string,
		key: string,
		until: number,
		now: number,
	): Promise<boolean> {
		if (this.#nonceQuota.sweep(now)) this.#nonces.sweep(now);
		const refusal = this.#nonceQuota.refusal(domain, now);
		if (refusal !== undefined) {
			throw this.#clientAuthUnavailable(clientId, `nonces_${refusal}`);
		}
		const store = this.#host.store;
		const claimed =
			store.claimNonce === undefined
				? this.#nonces.claim(key, until, now)
				: await store.claimNonce(key, until, now);
		if (claimed) this.#nonceQuota.add(domain, until);
		return claimed;
	}

	async #codeGrant(
		p: Record<string, string | undefined>,
		client: RequestClient,
	): Promise<Record<string, unknown>> {
		const clientId = client.clientId;
		const code = p["code"];
		const redirectUri = p["redirect_uri"];
		const verifier = p["code_verifier"];
		if (
			code === undefined ||
			redirectUri === undefined ||
			verifier === undefined
		) {
			throw new OAuthError(
				400,
				"invalid_request",
				"code, redirect_uri and code_verifier are required",
			);
		}
		const key = hashToken(code);
		const issued = this.#codes.get(key);
		const invalid = (why: string) => new OAuthError(400, "invalid_grant", why);
		if (issued === undefined) throw invalid("the code is not valid");
		// Before anything changes: another client (even one with a valid
		// assertion of its own), or this one without its key, neither burns
		// the code nor revokes what it produced (DEC-106).
		if (!constantTimeEqual(clientId, issued.client.clientId)) {
			throw invalid("the code was issued to another client");
		}
		if (assertionRequired(issued.client.auth) && !client.assertion) {
			throw this.#clientAuthFailed(clientId, "assertion_required");
		}
		if (issued.used) {
			// RFC 6749 §4.1.2: a code used twice revokes what it produced.
			if (issued.grantId !== undefined) {
				await this.#revokeGrant(
					issued.addressId,
					issued.grantId,
					"reuse_detected",
				);
			}
			throw invalid("the code was already used");
		}
		issued.used = true; // a failed check below burns the code too
		if (issued.expiresAt <= Date.now()) throw invalid("the code has expired");
		if (redirectUri !== issued.redirectUri) {
			throw invalid("redirect_uri does not match the authorization request");
		}
		if (p["resource"] !== undefined && p["resource"] !== issued.resource) {
			throw new OAuthError(
				400,
				"invalid_target",
				"resource does not match the authorization request",
			);
		}
		if (
			!VERIFIER.test(verifier) ||
			!constantTimeEqual(sha256Base64url(verifier), issued.codeChallenge)
		) {
			throw invalid("code_verifier does not match the code_challenge");
		}
		// Identity binding: the person paired must still be the page's user, so
		// a code issued before a sign-out or a change of user buys nothing.
		if (
			issued.subject !== undefined &&
			this.#host.identityOf(issued.addressId) !== issued.subject
		) {
			throw invalid("the page's user signed out or changed");
		}

		const now = Date.now();
		// The grant dates from the code, not from its exchange: a "Disconnect all apps"
		// or "revoke all" in between leaves a tombstone that refuses it.
		const createdAt = issued.issuedAt;
		// A retry after a store failure keeps the grant id, so tokens the failed
		// attempt did store belong to the same grant.
		const grantId = issued.grantId ?? newId("g");
		issued.grantId = grantId;
		const config = this.#host.config;
		let tokens: Awaited<ReturnType<typeof issueTokenPair>>;
		try {
			tokens = await issueTokenPair(
				this.#host.store,
				{
					grantId,
					addressId: issued.addressId,
					app: issued.app,
					clientId: issued.client.clientId,
					clientName: issued.client.name,
					scopes: issued.scopes,
					grantCreatedAt: createdAt,
					...(issued.subject === undefined ? {} : { subject: issued.subject }),
					...(issued.group === undefined ? {} : { group: issued.group }),
					...(issued.browser === undefined ? {} : { browser: issued.browser }),
					// Made with the client's key: its refreshes need it too (DEC-106).
					...(client.assertion
						? { clientAuth: "private_key_jwt" as const }
						: {}),
				},
				{
					accessTtlMs: config.accessTokenTtlMs,
					refreshTtlMs: config.refreshTokenTtlMs,
					grantEndsAt: createdAt + config.grantLifetimeMs,
					now,
				},
			);
		} catch (error) {
			// The store failed (503, "try again"): the code stays usable for the
			// retry the answer asks for (DEC-127).
			issued.used = false;
			throw error;
		}
		if (tokens === undefined) {
			// Revoked after the code was issued (code reuse, Disconnect all apps).
			throw invalid("the connection was revoked");
		}
		this.#host.logger.info("oauth.grant_created", {
			address: shortAddress(issued.addressId),
			client: issued.client.host,
		});
		this.#host.grantAdded(issued.addressId, {
			grantId,
			client: {
				id: issued.client.clientId,
				name: issued.client.name,
				host: issued.client.host,
			},
			createdAt: new Date(createdAt).toISOString(),
			...(issued.browser === undefined ? {} : { browser: issued.browser }),
		});
		return this.#tokenBody(tokens, issued.scopes);
	}

	/**
	 * The JWT bearer grant with an identity assertion (auto-connect,
	 * iteration 55): the client authenticated with `private_key_jwt`, then
	 * the assertion's checks in the order of Claude's developer guide (no
	 * key is fetched before its issuer matched), then the group of its
	 * address. One access token, no refresh token: the AI app presents a new
	 * assertion when it ends.
	 */
	async #jwtBearerGrant(
		p: Record<string, string | undefined>,
		client: RequestClient,
		ip: string,
		auto: NonNullable<AuthorizationHost["autoConnect"]>,
	): Promise<Record<string, unknown>> {
		if (!client.assertion) {
			throw new IdJagRefused(
				new IdJagRefusal(
					"no_client_auth",
					"Auto-connect needs the client to authenticate with private_key_jwt (a client_assertion); with Claude that is the client id https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client.",
					"invalid_client",
					401,
				),
				undefined,
			);
		}
		const assertion = p["assertion"];
		if (assertion === undefined) {
			throw new IdJagRefused(
				new IdJagRefusal(
					"no_assertion",
					"The request needs an assertion: the identity assertion (ID-JAG).",
					"invalid_request",
				),
				undefined,
			);
		}
		// A network whose assertions keep failing is refused before the key
		// work, as for client assertions (DEC-129).
		const network = networkKey(ip);
		if (!this.#assertionFailuresPerIp.available(network)) {
			throw TOO_MANY_REQUESTS();
		}
		const seen: { issuer?: string } = {};
		try {
			return await this.#idJag(assertion, p, client, auto, seen);
		} catch (error) {
			if (!(error instanceof IdJagRefusal)) throw error;
			if (error.code === "invalid_grant") {
				this.#assertionFailuresPerIp.take(network);
			}
			throw new IdJagRefused(error, seen.issuer);
		}
	}

	async #idJag(
		assertion: string,
		p: Record<string, string | undefined>,
		client: RequestClient,
		auto: NonNullable<AuthorizationHost["autoConnect"]>,
		seen: { issuer?: string },
	): Promise<Record<string, unknown>> {
		const now = Date.now();
		const store = this.#host.store as TrustStore;
		// 1. The issuer, read without trusting the assertion: one the
		// settings allow now, and, for one a user adds, trusted by the group
		// of the asserted address. Nothing is fetched before this.
		let decoded: ReturnType<typeof decodeJwt>;
		try {
			decoded = decodeJwt(assertion);
		} catch {
			throw new IdJagRefusal("malformed", NOT_ACCEPTED_TEXT);
		}
		const claimed = untrusted(decoded.payload);
		const iss = claimed.iss;
		seen.issuer = iss;
		const policy = auto.issuers.policy(iss);
		if (policy === undefined) {
			throw new IdJagRefusal("issuer_not_allowed", NOT_ACCEPTED_TEXT);
		}
		let trust: TrustRecord | undefined;
		if (policy.kind === "user") {
			trust = isEmailAddress(claimed.email)
				? await store.getTrust(auto.groupKey(claimed.email), iss)
				: undefined;
			if (trust === undefined) {
				throw new IdJagRefusal("issuer_not_trusted", NOT_ACCEPTED_TEXT);
			}
		}
		// 2-3. The keys from the issuer's discovery document; the signature,
		// ES256 or RS256 only.
		let verified: Awaited<ReturnType<typeof verifyJwt>>;
		try {
			verified = await verifyJwt(assertion, this.#issuerKeys.for(iss), {
				algorithms: ID_JAG_ALGORITHMS,
			});
		} catch (error) {
			if (!(error instanceof JwtError)) throw error;
			if (error.reason === "jwks_unavailable") {
				this.#host.logger.warn("oauth.id_jag_keys_unavailable", {
					...issuerMark(iss),
					...errorFields(error.cause),
				});
				// A user's issuer got here only because the address's group
				// trusts it: any answer but the untrusted one would tell that
				// (review of #279). The same text and status, and the
				// network is charged as for any refused assertion.
				if (policy.kind === "user") {
					throw new IdJagRefusal("keys_unavailable", NOT_ACCEPTED_TEXT);
				}
				throw new IdJagRefusal(
					"keys_unavailable",
					KEYS_UNAVAILABLE_TEXT,
					"temporarily_unavailable",
					503,
				);
			}
			throw new IdJagRefusal(error.reason, NOT_ACCEPTED_TEXT);
		}
		const { header, payload } = verified;
		// 4. Type. 5. Audience.
		checkType(header);
		checkAudience(payload, this.#issuer);
		// 6. Client: the one that authenticated, and one the settings allow.
		if (payload["client_id"] !== client.clientId) {
			throw new IdJagRefusal(
				"client_id",
				"The assertion's client_id must be the client that authenticated this request.",
			);
		}
		if (
			policy.clients !== undefined &&
			!policy.clients.includes(client.clientId)
		) {
			throw new IdJagRefusal(
				"client_not_allowed",
				"This relay does not accept this issuer's assertions from this client.",
			);
		}
		// 7. Subject, and the address the relay finds the browsers by.
		const sub = payload["sub"];
		if (typeof sub !== "string" || sub === "") {
			throw new IdJagRefusal("sub", "The assertion has no sub.");
		}
		const email = payload["email"];
		if (!isEmailAddress(email)) {
			throw new IdJagRefusal(
				"email",
				"The assertion names no e-mail address (email): tab-mcp finds a user's browsers by the address they signed in with.",
			);
		}
		// 8. Time, with 60 s of skew; at most ten minutes from iat to exp.
		const keepUntil = checkTimes(payload, now);
		// 9. Replay: each jti of an issuer once.
		const jti = checkJti(payload);
		if (!(await this.#claimIdJag(iss, jti, keepUntil, now))) {
			throw new IdJagRefusal(
				"replayed",
				"The assertion was already used; present a new one.",
			);
		}
		// 10. Resource: required in the claim (owner); the parameter one of it.
		const apps = this.#host.config.signIn?.apps ?? [];
		const app = resourceApp(
			payload["resource"],
			p["resource"],
			(normalised) =>
				apps.find(
					(a) => normaliseResource(`${this.#issuer}/s/${a}/mcp`) === normalised,
				),
			`${this.#issuer}/s/${apps[0] ?? "tab-mcp-extension"}/mcp`,
		);
		// Scope: absent, or naming tools (the only one; the grant is tools).
		if (this.#grantedScopes(p["scope"]) === undefined) {
			throw new IdJagRefusal(
				"scope",
				"The scope must include tools, the only scope of tab-mcp.",
				"invalid_scope",
			);
		}
		// The group: it trusts the issuer, a member signed in during the last
		// 30 days, and an operator's issuer asserts only its domains.
		const group = auto.groupKey(email);
		trust ??= await store.getTrust(group, iss);
		const denied = (reason: string) =>
			new IdJagRefusal(reason, NO_GROUP_TEXT, "access_denied");
		if (trust === undefined || trust.group !== group) throw denied("no_trust");
		if (
			policy.domains !== undefined &&
			!policy.domains.includes(emailDomain(email))
		) {
			throw denied("domain");
		}
		const bindings = await store.listBindings(group, now);
		if (!bindings.some((b) => b.createdAt >= now - FRESH_SIGN_IN_MS)) {
			throw denied(bindings.length === 0 ? "no_member" : "not_fresh");
		}
		// One grant per trust and client: every token joins it. A grant id
		// the client revoked stays refused (its tombstone): the next one is
		// taken, so a client's /revoke ends its tokens, not auto-connect.
		const address = groupAddress(group);
		const grants = await store.listGrants(address, now);
		const config = this.#host.config;
		const accessToken = newToken("access");
		const expiresAt = now + config.accessTokenTtlMs;
		const clientName = client.name ?? hostOf(client.clientId);
		let grantId = "";
		let existing: (typeof grants)[number] | undefined;
		let stored = false;
		for (let n = 0; n < MAX_GRANT_GENERATIONS && !stored; n++) {
			grantId = autoConnectGrantId(trust.grantSeed, client.clientId, n);
			existing = grants.find((g) => g.grantId === grantId);
			stored = await store.put({
				hash: hashToken(accessToken),
				kind: "access",
				grantId,
				addressId: address,
				app,
				clientId: client.clientId,
				clientName,
				scopes: [SCOPE],
				grantCreatedAt: existing?.createdAt ?? now,
				issuedAt: now,
				expiresAt,
				clientAuth: "private_key_jwt",
				group,
				issuer: iss,
			});
		}
		if (!stored) {
			throw new IdJagRefusal(
				"revoked_too_often",
				REVOKED_TOO_OFTEN_TEXT,
				"access_denied",
			);
		}
		const createdAt = existing?.createdAt ?? now;
		// The trust removed while this ran: its removal may have listed the
		// grants before this token was stored, so the token goes here.
		const still = await store.getTrust(group, iss);
		if (still?.grantSeed !== trust.grantSeed) {
			await this.#revokeGrant(address, grantId, "revoked");
			throw denied("trust_removed");
		}
		this.#host.logger.info("oauth.id_jag_granted", {
			...issuerMark(iss),
			client: client.host ?? logHost(client.clientId),
			app,
			newGrant: existing === undefined,
		});
		if (existing === undefined) {
			this.#host.grantAdded(address, {
				grantId,
				client: {
					id: client.clientId,
					name: clientName,
					host: client.host ?? hostOf(client.clientId),
				},
				createdAt: new Date(createdAt).toISOString(),
			});
		}
		return {
			access_token: accessToken,
			token_type: "Bearer",
			expires_in: Math.floor(config.accessTokenTtlMs / 1000),
			scope: SCOPE,
		};
	}

	/**
	 * Whether an issuer publishes keys now (`trust.add` asks before it stores
	 * a trust, review of #279): fetched under the issuer's own limits, and
	 * cached for its assertions.
	 */
	checkIssuer(issuer: string): Promise<"ok" | IssuerProblem> {
		return this.#issuerKeys.check(issuer);
	}

	/**
	 * The replay store for identity assertions: the token store's (shared by
	 * every instance), else this process's memory; one issuer holds at most
	 * its share of live entries on this instance, as a client host does.
	 * A store failure is a 503: the jti could not be checked.
	 */
	async #claimIdJag(
		issuer: string,
		jti: string,
		until: number,
		now: number,
	): Promise<boolean> {
		if (this.#nonceQuota.sweep(now)) this.#nonces.sweep(now);
		const domain = `id-jag ${issuer}`;
		if (this.#nonceQuota.refusal(domain, now) !== undefined) {
			throw new IdJagRefusal(
				"nonces_full",
				"Too many assertions of this issuer at once; try again shortly.",
				"temporarily_unavailable",
				503,
			);
		}
		const key = idJagNonceKey(issuer, jti);
		const store = this.#host.store;
		const claimed =
			store.claimNonce === undefined
				? this.#nonces.claim(key, until, now)
				: await store.claimNonce(key, until, now);
		if (claimed) this.#nonceQuota.add(domain, until);
		return claimed;
	}

	#tokenBody(
		tokens: { accessToken: string; refreshToken: string; expiresIn: number },
		scopes: string[],
	): Record<string, unknown> {
		return {
			access_token: tokens.accessToken,
			token_type: "Bearer",
			expires_in: tokens.expiresIn,
			refresh_token: tokens.refreshToken,
			scope: scopes.join(" "),
		};
	}

	async #refreshGrant(
		p: Record<string, string | undefined>,
		client: RequestClient,
	): Promise<Record<string, unknown>> {
		const clientId = client.clientId;
		const token = p["refresh_token"];
		if (token === undefined) {
			throw new OAuthError(400, "invalid_request", "refresh_token is required");
		}
		const invalid = (why: string) => new OAuthError(400, "invalid_grant", why);
		const hash = hashToken(token);
		const record = await this.#host.store.get(hash);
		if (record === undefined || record.kind !== "refresh") {
			throw invalid("the refresh token is not valid");
		}
		if (!constantTimeEqual(clientId, record.clientId)) {
			throw invalid("the refresh token was issued to another client");
		}
		// A grant bound to the client's key is never redeemed as a public
		// client; checked before reuse detection, so a stolen token alone
		// cannot revoke the grant either (DEC-106).
		if (record.clientAuth === "private_key_jwt" && !client.assertion) {
			throw this.#clientAuthFailed(clientId, "assertion_required");
		}
		const now = Date.now();
		if (record.expiresAt <= now) throw invalid("the refresh token has expired");
		if (record.usedAt !== undefined) {
			await this.#reuseDetected(record);
			throw invalid(
				"the refresh token was already used; the connection was revoked",
			);
		}
		if (
			p["resource"] !== undefined &&
			p["resource"] !== `${this.#issuer}/s/${record.app}/mcp`
		) {
			throw new OAuthError(
				400,
				"invalid_target",
				"resource is not the address this token belongs to",
			);
		}
		const scope = p["scope"];
		if (scope !== undefined) {
			const wanted = scope.split(" ").filter((s) => s !== "");
			if (!wanted.every((s) => record.scopes.includes(s))) {
				throw new OAuthError(400, "invalid_scope", "scope exceeds the grant");
			}
		}
		if (!this.#refreshesPerGrant.take(record.grantId, now)) {
			throw new OAuthError(
				429,
				"temporarily_unavailable",
				"too many refreshes for this connection; try again in a minute",
			);
		}
		// The new pair is stored before the old token is marked used (DEC-127):
		// if the store fails in between, the answer is "try again" (503) and
		// the old token still works for that retry. Tokens a failed attempt
		// stored belong to the grant and expire or go with it.
		const tokens = await issueTokenPair(
			this.#host.store,
			{
				grantId: record.grantId,
				addressId: record.addressId,
				app: record.app,
				clientId: record.clientId,
				clientName: record.clientName,
				scopes: record.scopes,
				grantCreatedAt: record.grantCreatedAt,
				...(record.subject === undefined ? {} : { subject: record.subject }),
				...(record.group === undefined ? {} : { group: record.group }),
				...(record.browser === undefined ? {} : { browser: record.browser }),
				// Once bound, always bound; a public grant refreshed with the
				// client's key becomes bound (DEC-106).
				...(record.clientAuth === "private_key_jwt" || client.assertion
					? { clientAuth: "private_key_jwt" as const }
					: {}),
			},
			{
				accessTtlMs: this.#host.config.accessTokenTtlMs,
				refreshTtlMs: this.#host.config.refreshTokenTtlMs,
				// Refreshes slide, but never beyond the grant's absolute end (DEC-062).
				grantEndsAt: record.grantCreatedAt + this.#host.config.grantLifetimeMs,
				now,
			},
		);
		if (tokens === undefined) {
			// The grant was revoked while this refresh ran (DEC-063).
			throw invalid("the connection was revoked");
		}
		// Atomic: of two refreshes with the same token only one marks it; the
		// other revokes the grant, the new pairs of both included. The used
		// token is kept for the reuse window only (DEC-091).
		if (
			!(await this.#host.store.markUsed(
				hash,
				now,
				now + REFRESH_REUSE_WINDOW_MS,
			))
		) {
			await this.#reuseDetected(record);
			throw invalid(
				"the refresh token was already used; the connection was revoked",
			);
		}
		this.#host.logger.debug("oauth.refreshed", {
			address: shortAddress(record.addressId),
			client: hostOf(record.clientId),
		});
		return this.#tokenBody(tokens, record.scopes);
	}

	async #reuseDetected(record: TokenRecord): Promise<void> {
		this.#host.logger.warn("oauth.refresh_reuse", {
			address: shortAddress(record.addressId),
			client: hostOf(record.clientId),
		});
		await this.#revokeGrant(record.addressId, record.grantId, "reuse_detected");
	}

	async #revokeGrant(
		addressId: string,
		grantId: string,
		reason: string,
	): Promise<void> {
		const now = Date.now();
		const n = await this.#host.store.revoke(
			{ grantId },
			{ now, keepUntil: now + this.#host.config.grantLifetimeMs },
		);
		if (n > 0) this.#host.grantRemoved(addressId, grantId, reason);
	}

	// /revoke

	/** POST `/revoke` (RFC 7009). */
	async revoke(req: Request, ip: string): Promise<Response> {
		const noStore = { "cache-control": "no-store" };
		if (!this.#tokenPerIp.take(ip)) {
			return this.#oauthErrorResponse(TOO_MANY_REQUESTS(), noStore);
		}
		const refusal: Refusal = { endpoint: "revoke" };
		try {
			const params = await this.#formParams(req);
			const p = single(params, [
				"token",
				"client_id",
				"token_type_hint",
				"client_assertion",
				"client_assertion_type",
			]);
			if ("duplicate" in p) {
				throw new OAuthError(
					400,
					"invalid_request",
					`${p.duplicate} was sent more than once`,
				);
			}
			refusal.clientId = p["client_id"];
			const token = p["token"];
			if (token === undefined) {
				throw new OAuthError(400, "invalid_request", "token is required");
			}
			// An assertion, if sent, must be valid; a public grant's tokens are
			// revoked without one, a bound grant's only with one (RFC 7009 §2.1,
			// DEC-106).
			const client = await this.#authenticateClient(
				p,
				[`${this.#issuer}/revoke`, `${this.#issuer}/token`],
				ip,
			);
			refusal.clientId = client.clientId;
			const record = await this.#host.store.get(hashToken(token));
			// RFC 7009 §2.2: an unknown token is not an error, but it counts as
			// a failure against the network's allowance.
			if (record === undefined) {
				if (!this.#tokenFailuresPerIp.take(ip)) throw TOO_MANY_REQUESTS();
				return new Response(null, {
					status: 200,
					headers: { ...this.#cors(), ...noStore },
				});
			}
			if (!constantTimeEqual(client.clientId, record.clientId)) {
				throw new OAuthError(
					400,
					"invalid_client",
					"the token was issued to another client",
				);
			}
			// A stolen token of a bound grant does not end it either.
			if (record.clientAuth === "private_key_jwt" && !client.assertion) {
				throw this.#clientAuthFailed(client.clientId, "assertion_required");
			}
			// The grant is the connection: revoking either token ends it.
			await this.#revokeGrant(record.addressId, record.grantId, "revoked");
			this.#host.logger.info("oauth.revoked", {
				address: shortAddress(record.addressId),
				client: hostOf(record.clientId),
				by: "client",
			});
			return new Response(null, {
				status: 200,
				headers: { ...this.#cors(), ...noStore },
			});
		} catch (error) {
			return this.#oauthErrorResponse(
				this.#failed(error, ip),
				noStore,
				refusal,
			);
		}
	}

	/**
	 * A `/token` or `/revoke` request failed with `error`: a client error (4xx)
	 * counts against the network's failures, and once those are used up the
	 * answer is 429 instead. Errors that are not the client's (503, 500) are
	 * not counted.
	 */
	#failed(error: unknown, ip: string): unknown {
		if (
			error instanceof OAuthError &&
			!(error instanceof IpLimited) &&
			error.status >= 400 &&
			error.status < 500 &&
			!this.#tokenFailuresPerIp.take(ip)
		) {
			return TOO_MANY_REQUESTS();
		}
		return error;
	}

	// Housekeeping

	/**
	 * Every grant of `addressId` was revoked (Disconnect all apps, revoke all): the
	 * authorization codes made for it go too, so none of them makes a grant
	 * afterwards. An open request names no page yet (DEC-196): it can only
	 * become a grant through a pairing code typed after this, which is a new
	 * connection the page's user makes, or through a sign-in, which pairs
	 * only with a session that was open when it started (`signedIn`): a page
	 * that got a new secret is a new session.
	 */
	addressRevoked(addressId: string): void {
		for (const [key, c] of this.#codes) {
			if (c.addressId === addressId) this.#codes.delete(key);
		}
	}

	/** Drop expired requests; insertion order is expiry order, so stop at the first live one. */
	#sweepPending(): void {
		const now = Date.now();
		for (const p of this.#pending.values()) {
			if (p.expiresAt > now) break;
			this.#dropPending(p);
		}
	}

	#sweepCodes(force = false): void {
		const now = Date.now();
		// Keep used codes until they expire, to detect reuse.
		for (const [key, c] of this.#codes) {
			if (c.expiresAt <= now) this.#codes.delete(key);
		}
		if (force && this.#codes.size >= MAX_CODES) {
			const drop = this.#codes.size - MAX_CODES + 1;
			for (const key of [...this.#codes.keys()].slice(0, drop)) {
				this.#codes.delete(key);
			}
		}
	}

	/** Drop expired state; the relay calls it periodically. */
	sweep(): void {
		this.#sweepPending();
		this.#sweepCodes();
		const now = Date.now();
		this.#viewsPerIp.sweep(now);
		this.#attemptsPerIp.sweep(now);
		this.#guessesPerIp.sweep(now);
		this.#tokenPerIp.sweep(now);
		this.#tokenFailuresPerIp.sweep(now);
		this.#assertionFailuresPerIp.sweep(now);
		this.#refreshesPerGrant.sweep(now);
		this.#nonces.sweep(now);
	}
}
