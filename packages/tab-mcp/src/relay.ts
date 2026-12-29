import type { Server, ServerWebSocket } from "bun";
import { version } from "../package.json" with { type: "json" };
import { groupAddress, groupOf, shortAddress } from "./address.ts";
import { readBodyWithDeadline } from "./body.ts";
import {
	ANY_FIREFOX_EXTENSION,
	autoConnectConfigured,
	isAppId,
	largestMessageBytes,
	MIN_MESSAGE_BYTES,
	type RelayConfig,
	resolveConfig,
	type Site,
	type StoreKind,
	shownOrigin,
	signInAllowed,
	siteFor,
} from "./config.ts";
import {
	Exchange,
	RelayErrorCode,
	type RpcId,
	rpcErrorBody,
} from "./exchange.ts";
import { clientHost } from "./grants.ts";
import { commonHeaderRoutes, withCommonHeaders } from "./headers.ts";
import { APPLE_TOUCH_ICON, FAVICON_ICO, FAVICON_SVG } from "./icons.ts";
import { MISMATCH_TEXT, TabAssertionVerifier } from "./identity.ts";
import { forwardedIp, ipPrefixKey, ipSessionKeys } from "./ip.ts";
import { JwtError, type KeySource } from "./jwt.ts";
import { createLogger, errorFields, type Logger, truncateIp } from "./log.ts";
import {
	discoverStandIn,
	isRetryable,
	type NotOpenPhase,
	notOpenAnswer,
	type RelayInfo,
} from "./notopen.ts";
import { pageHeaders, STYLESHEET } from "./oauth/html.ts";
import { CodeIndex, type PairingPool } from "./oauth/pairing.ts";
import {
	AuthorizationServer,
	type AuthorizationTestMode,
} from "./oauth/server.ts";
import {
	CloseCode,
	type GrantInfo,
	MCP_PROTOCOL_VERSION,
	PROTOCOL_VERSION_META_KEY,
	type RelayMessage,
	SUBPROTOCOL,
} from "./protocol.ts";
import { STORE_UNAVAILABLE_TEXT, TabSession } from "./session.ts";
import { AccountPairing } from "./signin/accounts.ts";
import { BrowserSignIn, type GroupTarget } from "./signin/browser.ts";
import {
	FollowedListen,
	type FollowHost,
	MAX_FOLLOWED_BODY_BYTES,
	wantsToolChanges,
} from "./signin/follow.ts";
import { IssuerSettings } from "./signin/issuers.ts";
import type { SignInEndpoints } from "./signin/providers.ts";
import {
	ANSWERED_BY_META,
	answeredText,
	browserName,
	editResponse,
	failed,
	findResponse,
	joinTabLists,
	LIST_TABS_HINT,
	type MemberAnswer,
	nameMember,
	shownTab,
	splitTab,
	type ToolCall,
	toolCall,
	toolError,
	toolResult,
	withBrowser,
	withTab,
} from "./signin/route.ts";
import { guardStore, hasBindings, hasTrusts } from "./store/guard.ts";
import { MemoryTokenStore } from "./store/memory.ts";
import { SqliteTokenStore } from "./store/sqlite.ts";
import type { TokenRecord, TokenStore } from "./store/types.ts";
import { hashToken } from "./tokens.ts";

export const VERSION: string = version;

const RELAY_INFO: RelayInfo = { name: "tab-mcp", version };

/** Settles the race between an exchange and its page going away. */
const RETRY = Symbol("retry");

/** The one mismatched header Claude sends today (claude-code #93290, DEC-033). */
const CLAUDE_MISMATCHED_HEADER = "2025-11-25";

/**
 * Listen streams one grant may hold on a page at once: they have no request
 * timer, so without a cap one AI app could take every concurrency slot.
 */
const MAX_LISTEN_STREAMS_PER_GRANT = 2;
/**
 * Listen streams the relay holds for one group's AI apps at once (DEC-250):
 * they stay without a browser, so no browser's slots bound them. In all, at
 * most `maxSessions`.
 */
const MAX_FOLLOWED_PER_GROUP = 32;

/**
 * How long this instance remembers a revocation for requests that were
 * authenticated before it and have not reached the page yet (a request that
 * waited for its page checks its token again in the store anyway).
 */
const REVOCATION_MEMORY_MS = 120_000;
/** A second "revoke all" of an address within this time is a no-op. */
const REVOKE_ALL_REPEAT_MS = 1000;
/** At most this many remembered revocations of each kind (oldest go first). */
const MAX_REMEMBERED_REVOCATIONS = 10_000;

/** The answer to a request whose grant was revoked while it was in flight. */
const REVOKED_TEXT = "This AI app was disconnected from the page.";
/** The same, when the grant reached its end (90 days after pairing). */
const EXPIRED_TEXT = "The connection to this page has expired.";

/**
 * Bun closes a WebSocket whose frame is over `maxPayloadLength` (1009). Frames
 * up to this many times the largest site limit get a `too_large` error instead
 * and the session stays; they are refused by length, before parsing.
 */
const FRAME_HEADROOM = 4;

/**
 * Refusals of a tab assertion that say nothing about the user: the relay could
 * not check (signing keys or store unavailable, an unexpected error).
 */
const TRANSIENT_REFUSALS = new Set([
	"jwks_unavailable",
	"store_unavailable",
	"relay_busy",
	"error",
]);

/** The text for requests that cannot be checked against the page's user. */
const UNCHECKED_TEXT =
	"The relay cannot check the page's user right now. Try again shortly.";

/** `Retry-After` (seconds) for answers that ask an AI app to try again soon. */
const RETRY_AFTER_S = "5";

/** Request headers forwarded to the tab (protocol: tunnelled MCP requests). */
const FORWARDED_HEADERS = new Set([
	"content-type",
	"accept",
	"mcp-method",
	"mcp-name",
	"traceparent",
	"tracestate",
]);

export interface CreateRelayOptions
	extends Omit<Partial<RelayConfig>, "store"> {
	/**
	 * The token store: a `TokenStore` instance (e.g. Prisma, Redis), or the name
	 * of a built-in one (`"sqlite"`, the default, at `sqlitePath`; `"memory"`).
	 */
	store?: StoreKind | TokenStore;
	/** Logger; defaults to JSON lines on stdout at `logLevel`. */
	logger?: Logger;
}

/**
 * The public URL in development without `publicUrl`: the loopback address the
 * relay listens on, so the addresses match the URL the page was given;
 * `localhost` for any other host (`0.0.0.0`, `::`, a name).
 */
export function developmentUrl(host: string, port: number): string {
	if (host === "127.0.0.1") return `http://127.0.0.1:${port}`;
	if (host === "::1" || host === "[::1]") return `http://[::1]:${port}`;
	return `http://localhost:${port}`;
}

export interface Relay {
	/** The external origin (issuer and address base). */
	readonly url: string;
	/** The port the server listens on. */
	readonly port: number;
	readonly config: RelayConfig;
	/** The MCP address of an app's pages: `<url>/s/<app>/mcp` (DEC-196). */
	addressFor(app: string): string;
	/** The address ids of the pages of an app that are connected now. */
	pagesOf(app: string): string[];
	/** Number of connected tab sessions. */
	readonly sessionCount: number;
	/** Close all sessions (bye `shutdown`, close 4004) and stop the server. */
	stop(): Promise<void>;
}

/** What `/healthz` says about the token store (DEC-099). */
type StoreHealth = "ok" | "store_unavailable" | "store_timeout";
/** How long the health probe waits for the store. */
const HEALTH_STORE_TIMEOUT_MS = 1000;
/** How long a probe's answer is reused. */
const HEALTH_REUSE_MS = 1000;
/** A store key no token ever has (a token's hash is of `tmcp_…`). */
const HEALTH_PROBE_HASH = hashToken("tab-mcp /healthz probe");

interface WsData {
	/** The first of `ipKeys`: the IP (prefix) key the session counts under. */
	ip: string;
	/** Every key of the per-IP session limit (`ipSessionKeys`). */
	ipKeys: string[];
	origin: string;
	site: Site;
	session?: TabSession;
}

/**
 * Test-only relaxations, never reachable from configuration or the package's
 * public API (`createTestRelay` is not exported from the package): CIMD
 * fetches from loopback test servers, shorter code lifetimes and windows.
 */
export interface RelayTestHooks extends AuthorizationTestMode {
	pairingCodeTtlMs?: number;
	/** How long an open `oidc` dialog counts (`PAIRING_WINDOW_MS`). */
	pairingWindowMs?: number;
	/** Keys for tab assertions instead of fetching the JWKS URL. */
	assertionKeys?: KeySource;
	/** A smaller relay-wide replay cache for tab assertions. */
	maxSeenAssertions?: number;
	/** Loopback fakes of the sign-in providers (DEC-231). */
	signInEndpoints?: SignInEndpoints;
	/** A shorter life of a browser's sign-in than 90 days. */
	bindingLifetimeMs?: number;
}

interface Body {
	value: Record<string, unknown>;
	text: string;
}

/**
 * How long a member has to answer its part of a group's `list_tabs`
 * (DEC-232): a member that has not answered by then is listed without its
 * tabs. Below the keep-alive interval, so the joined answer starts before
 * any proxy gives up on a silent request.
 */
const FANOUT_TIMEOUT_MS = 15_000;
/** The joined `list_tabs` lists tabs up to this many characters; the rest are counted. */
const LIST_TABS_BUDGET = 256 * 1024;

type LogDone = (
	status: number,
	method: string,
	extra?: Record<string, string | number>,
) => void;

/** A group grant's request, with what `handleMcp` found out about it (DEC-232). */
interface GroupRequest {
	req: Request;
	app: string;
	auth: TokenRecord;
	group: string;
	body: Body;
	rpcId: RpcId | undefined;
	method: string;
	headers: Record<string, string>;
	waitMs: number;
	isListen: boolean;
	clientHostName: string;
	logDone: LogDone;
	refused: (
		result: "missing" | "invalid" | "unavailable",
		reason?: string,
	) => Response;
	closed: () => Response;
	/** `held`: the grant's listen streams that no browser has open now. */
	full: (session: TabSession, held?: number) => Response | undefined;
	idle: (on: boolean) => void;
}

/** The member a group grant's request goes to (DEC-232). */
interface GroupRoute {
	session: TabSession;
	member: string;
	label: string;
	fallback?: GroupTarget["fallback"];
	/** The browser's own tab id for the `tab` argument, when the call named one. */
	tab?: string;
}

function json(
	status: number,
	value: unknown,
	headers?: Record<string, string>,
): Response {
	const h = new Headers(headers);
	h.set("content-type", "application/json");
	return new Response(JSON.stringify(value), { status, headers: h });
}

function rpcError(
	status: number,
	rpcId: RpcId | undefined,
	code: number,
	message: string,
	headers: Record<string, string>,
	data?: unknown,
): Response {
	return new Response(rpcErrorBody(rpcId, code, message, data), {
		status,
		headers: { ...headers, "content-type": "application/json" },
	});
}

function rpcIdOf(body: Record<string, unknown>): RpcId | undefined {
	if (!("id" in body)) return undefined;
	const id = body["id"];
	return typeof id === "string" || typeof id === "number" ? id : null;
}

/** A loggable MCP method name (attacker-controlled input, so constrained). */
function methodForLog(body: Record<string, unknown>): string {
	const m = body["method"];
	return typeof m === "string" && /^[A-Za-z0-9_/.-]{1,64}$/.test(m) ? m : "?";
}

function metaVersion(body: Record<string, unknown>): unknown {
	const params = body["params"];
	if (typeof params !== "object" || params === null) return undefined;
	const meta = (params as Record<string, unknown>)["_meta"];
	if (typeof meta !== "object" || meta === null) return undefined;
	return (meta as Record<string, unknown>)[PROTOCOL_VERSION_META_KEY];
}

const DOCS_URL = "https://ractive.ch/tab-mcp/";

const INDEX_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>tab-mcp relay</title>
<link rel="stylesheet" href="${STYLESHEET}">
<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png"></head>
<body><main class="home">
<header class="brand"><img src="/favicon.svg" alt="" width="56" height="56">
<div><h1>tab-mcp relay</h1><p class="help">Version ${VERSION}</p></div></header>
<p class="lead">This server passes MCP requests from AI apps to the tools a web page offers in a browser tab.</p>
<p>A page offers its tools with the tab-mcp client library, which connects it to this relay. A page that offers its tools with the browser's WebMCP reaches it through the tab-mcp browser extension, which passes those tools on.</p>
<div class="flow" role="img" aria-label="An AI app sends MCP requests to the relay, which passes them over a WebSocket to the browser tab.">
<span class="node">AI app</span><span class="link">MCP</span><span class="node relay">relay</span><span class="link">WebSocket</span><span class="node">browser tab</span>
</div>
<p>Every page of a web app connects to the relay under one address. An AI app added with that address connects to one page with the code that page shows; it can then call that page's tools while the tab is open. The relay does not log request contents.</p>
<p class="actions"><a class="button primary" href="${DOCS_URL}">Documentation</a><a class="button" href="${DOCS_URL}connect/">Connect an AI app</a></p>
<footer>Source code: <a href="https://github.com/ractive/tab-mcp">github.com/ractive/tab-mcp</a>. Status: <a href="/healthz">/healthz</a>.</footer>
</main></body></html>`;

function icon(body: string | Uint8Array<ArrayBuffer>, type: string): Response {
	return new Response(body, {
		headers: {
			"content-type": type,
			"content-security-policy": "default-src 'none'",
			"cache-control": "public, max-age=86400",
		},
	});
}

/** Start a relay. Returns once the server listens. */
export function createRelay(options: CreateRelayOptions = {}): Relay {
	return startRelay(options, undefined);
}

/**
 * A relay with test hooks. Only for this repository's tests: it refuses to
 * start outside development and logs a warning.
 */
export function createTestRelay(
	options: CreateRelayOptions,
	hooks: RelayTestHooks,
): Relay {
	if (options.development !== true) {
		throw new Error("test hooks need development: true");
	}
	return startRelay(options, hooks);
}

function startRelay(
	options: CreateRelayOptions,
	hooks: RelayTestHooks | undefined,
): Relay {
	const { store: storeOption, logger: givenLogger, ...partial } = options;
	const tokenStore = typeof storeOption === "object" ? storeOption : undefined;
	const config = resolveConfig(
		typeof storeOption === "string"
			? { ...partial, store: storeOption }
			: partial,
	);
	const logger = givenLogger ?? createLogger(config.logLevel);
	const ownsStore = tokenStore === undefined;
	// Every failure of the store is a `StoreFailure` from here on, so it can
	// be told from other errors wherever it surfaces (RQ 5, DEC-131).
	const store: TokenStore = guardStore(
		tokenStore ??
			(config.store === "sqlite"
				? new SqliteTokenStore(config.sqlitePath)
				: new MemoryTokenStore()),
	);

	const sessions = new Map<string, TabSession>();
	const allSessions = new Set<TabSession>();
	/** The pairing codes the pages show now, each with its session (DEC-196). */
	const codes = new CodeIndex<TabSession>();
	const perIp = new Map<string, number>();
	/** The per-IP keys each session counts under, released with it. */
	const sessionIpKeys = new Map<TabSession, string[]>();
	/** Requests waiting for their page, per address (DEC-074). */
	const waiters = new Map<string, Set<(s: TabSession | undefined) => void>>();
	let waitingCount = 0;
	/**
	 * Each address's last session: its app name, for "open <name>", and its
	 * site's limits, for requests that come while the page is away: how many
	 * may wait, and how large a body may be (RQ 12).
	 */
	const lastSeen = new Map<
		string,
		{
			appName: string | undefined;
			maxConcurrentRequests: number;
			maxMessageBytes: number;
		}
	>();
	let claudeWorkarounds = 0;
	let publicUrl = config.publicUrl ?? "";
	/** Tab assertions (identity binding, DEC-076), when configured. */
	const assertions =
		config.oidc === undefined
			? undefined
			: new TabAssertionVerifier(
					config.oidc,
					hooks?.assertionKeys,
					hooks?.maxSeenAssertions,
				);

	const corsHeaders: Record<string, string> = config.cors
		? {
				"access-control-allow-origin": "*",
				"access-control-expose-headers":
					"www-authenticate, mcp-protocol-version",
			}
		: {};

	/** Tombstones outlive every token issued before the revocation (DEC-063). */
	const revokeOptions = () => {
		const now = Date.now();
		return { now, keepUntil: now + config.grantLifetimeMs };
	};

	/**
	 * Revocations on this instance, remembered for a while: a request that was
	 * authenticated before one and has not been forwarded yet is refused
	 * right before it would reach the page. Per grant (until when), and per
	 * address (when: grants created up to then are revoked, as the store's
	 * tombstone says).
	 */
	const revokedGrants = new Map<string, number>();
	const revokedAddresses = new Map<string, { at: number; until: number }>();
	/** When each address last had all its grants revoked by its tab (RS 3). */
	const revokedAllAt = new Map<string, number>();
	/** Revocations of every grant of an address that are under way. */
	const revokingAll = new Map<string, Promise<void>>();

	function remember<V>(map: Map<string, V>, key: string, value: V): void {
		map.delete(key);
		map.set(key, value);
		if (map.size <= MAX_REMEMBERED_REVOCATIONS) return;
		const oldest = map.keys().next().value;
		if (oldest !== undefined) map.delete(oldest);
	}

	function sweepRevocations(now: number): void {
		for (const [id, until] of revokedGrants) {
			if (until <= now) revokedGrants.delete(id);
		}
		for (const [id, a] of revokedAddresses) {
			if (a.until <= now) revokedAddresses.delete(id);
		}
		for (const [id, at] of revokedAllAt) {
			if (now - at >= REVOKE_ALL_REPEAT_MS) revokedAllAt.delete(id);
		}
	}

	/** Whether this token's grant was revoked on this instance lately. */
	function revokedLately(record: TokenRecord): boolean {
		const now = Date.now();
		const until = revokedGrants.get(record.grantId);
		if (until !== undefined && until > now) return true;
		const address = revokedAddresses.get(record.addressId);
		return (
			address !== undefined &&
			address.until > now &&
			record.grantCreatedAt <= address.at
		);
	}

	/**
	 * Every grant of an address was revoked at `at` (Disconnect all apps, revoke all,
	 * sign-out): remember it. With `dropRequests` (Disconnect all apps, revoke all)
	 * the authorization codes made for the address go too, so none of them
	 * makes a grant afterwards; after a sign-out they stay, to tell the
	 * browser that nobody is signed in (a code is refused by the store's
	 * tombstone, which dates from after it).
	 */
	function addressRevoked(
		addressId: string,
		at: number,
		dropRequests: boolean,
	): void {
		remember(revokedAddresses, addressId, {
			at,
			until: at + REVOCATION_MEMORY_MS,
		});
		if (dropRequests) auth.addressRevoked(addressId);
	}

	/**
	 * A grant ended: tell the page, and end the grant's requests in flight on
	 * it, listen streams included; requests still on their way are refused
	 * before they reach it.
	 */
	function grantRemoved(
		addressId: string,
		grantId: string,
		reason: "revoked" | "reuse_detected" | "expired",
	): void {
		remember(revokedGrants, grantId, Date.now() + REVOCATION_MEMORY_MS);
		const group = groupOf(addressId);
		if (group !== undefined) {
			groupGrantEnded(group, grantId, reason);
			return;
		}
		const session = sessions.get(addressId);
		if (session === undefined) return;
		if (session.ready) session.grantRemoved(grantId, reason);
		const ended = session.failGrant(
			grantId,
			401,
			RelayErrorCode.signedOut,
			reason === "expired" ? EXPIRED_TEXT : REVOKED_TEXT,
			{ "www-authenticate": wwwAuthenticate(session.app ?? "", true) },
		);
		if (ended > 0) {
			logger.info("grant.requests_ended", {
				address: shortAddress(addressId),
				requests: ended,
			});
		}
	}

	/**
	 * The app of each group grant that had a request (DEC-232): its requests
	 * that end with it are answered for that app's address, which a member's
	 * session (of the Chrome or the Firefox app) does not say.
	 */
	const groupGrantApps = new Map<string, string>();
	/** The member that answered a group grant's last `tools/list`, by grant. */
	const listedBy = new Map<string, string>();

	/** The group grants' open listen streams, which follow the browser that answers (DEC-250). */
	const followed = new Set<FollowedListen>();
	/** Those sent to a browser that has not answered yet: they count too. */
	const starting = new Set<{ group: string }>();
	let nextFollowed = 0;

	/**
	 * A group grant ended (DEC-232): its requests in flight end on every
	 * session that has one, and the members get `group` without it. Every
	 * session, not only the group's members online now: one that left the
	 * group (removed, signed out, expired, signed in with another account)
	 * keeps the requests it got as a member, a listen stream without end
	 * among them (review of PR 258). Grant ids are unique, so another
	 * session has none of its requests.
	 */
	function groupGrantEnded(
		group: string,
		grantId: string,
		reason: "revoked" | "reuse_detected" | "expired",
	): void {
		const app = groupGrantApps.get(grantId);
		groupGrantApps.delete(grantId);
		listedBy.delete(grantId);
		const text = reason === "expired" ? EXPIRED_TEXT : REVOKED_TEXT;
		let ended = 0;
		// First: each ends its stream on the browser that has it.
		for (const listen of [...followed]) {
			if (listen.grantId !== grantId) continue;
			listen.client.fail(401, RelayErrorCode.signedOut, text, false);
			ended++;
		}
		for (const session of allSessions) {
			ended += session.failGrant(grantId, 401, RelayErrorCode.signedOut, text, {
				"www-authenticate": wwwAuthenticate(app ?? session.app ?? "", true),
			});
		}
		if (ended > 0) {
			logger.info("grant.requests_ended", {
				address: shortAddress(groupAddress(group)),
				requests: ended,
			});
		}
		signIn?.grantsChanged(group);
	}

	/**
	 * Every grant of the address was revoked: the page also hears of those it
	 * lists that `listGrants` no longer returned (expired since the last
	 * sweep, or added meanwhile), so its list ends empty and its `signOut()`
	 * settles.
	 */
	function allRemoved(addressId: string): void {
		const session = sessions.get(addressId);
		for (const grantId of [...(session?.grantIds ?? [])])
			grantRemoved(addressId, grantId, "revoked");
	}

	/**
	 * Tell each connected page of the grants it lists that have no usable
	 * token left, with `grant.removed` `expired`, and end their requests in
	 * flight: the grant ran out, or another instance revoked it (it cannot
	 * tell which); the store's sweep does not say which grants it deleted. One
	 * `listGrants` per page that lists a grant, one after another.
	 */
	async function sweepExpiredGrants(): Promise<void> {
		for (const [addressId, session] of [...sessions]) {
			if (!session.ready || session.grantIds.size === 0) continue;
			// Only grants the page knew before the read: one added meanwhile is
			// not in the list yet, and is not expired.
			const known = [...session.grantIds];
			const live = new Set(
				(await store.listGrants(addressId, Date.now())).map((g) => g.grantId),
			);
			if (sessions.get(addressId) !== session || !session.ready) continue;
			for (const grantId of known) {
				if (live.has(grantId) || !session.grantIds.has(grantId)) continue;
				grantRemoved(addressId, grantId, "expired");
				logger.info("grant.expired", { address: shortAddress(addressId) });
			}
		}
	}

	/** Auto-connect's issuers (iteration 55), when a `TAB_MCP_ID_JAG_*` setting is set. */
	const issuers = autoConnectConfigured(config)
		? new IssuerSettings(
				config.idJagIssuers,
				config.idJagUserIssuers,
				config.development,
			)
		: undefined;
	if (issuers !== undefined && !hasTrusts(store)) {
		if (ownsStore) void store.close?.();
		throw new Error(
			"auto-connect (TAB_MCP_ID_JAG_ISSUERS, TAB_MCP_ID_JAG_USER_ISSUERS) needs a token store with trusts (putTrust, getTrust, listTrusts, deleteTrust)",
		);
	}

	/** Browsers' sign-in and their groups (DEC-231), when configured. */
	let signIn: BrowserSignIn | undefined;
	if (config.signIn !== undefined) {
		if (!hasBindings(store)) {
			if (ownsStore) void store.close?.();
			throw new Error(
				"browser sign-in (TAB_MCP_SIGN_IN_APPS) needs a token store with bindings (putBinding, getBinding, listBindings, renameBinding, deleteBinding)",
			);
		}
		signIn = new BrowserSignIn(
			{
				config,
				logger,
				store,
				publicUrl: () => publicUrl,
				sessionOf: (addressId) => readySession(addressId),
				groupGrantRemoved: (group, grantId, reason) => {
					if (reason === "expired") {
						logger.info("grant.expired", {
							address: shortAddress(groupAddress(group)),
						});
					}
					grantRemoved(groupAddress(group), grantId, reason);
				},
				answererChanged: (group) => {
					if (closing) return;
					for (const listen of [...followed]) {
						if (listen.group === group) listen.check();
					}
				},
				listening: () => followed,
				groupMerged: (from, to) => {
					for (const listen of [...followed, ...starting]) {
						if (listen.group === from) listen.group = to;
					}
				},
				...(issuers === undefined
					? {}
					: {
							issuers,
							checkIssuer: (issuer: string) => auth.checkIssuer(issuer),
						}),
			},
			{
				...(hooks?.signInEndpoints === undefined
					? {}
					: { endpoints: hooks.signInEndpoints }),
				...(hooks?.bindingLifetimeMs === undefined
					? {}
					: { bindingLifetimeMs: hooks.bindingLifetimeMs }),
			},
		);
	}

	const host = {
		config,
		logger,
		store,
		codes,
		...(signIn === undefined ? {} : { signIn }),
		...(hooks?.pairingCodeTtlMs === undefined
			? {}
			: { pairingCodeTtlMs: hooks.pairingCodeTtlMs }),
		...(hooks?.pairingWindowMs === undefined
			? {}
			: { pairingWindowMs: hooks.pairingWindowMs }),
		publicUrl: () => publicUrl,
		async revokeGrant(session: TabSession, grantId: string): Promise<boolean> {
			const addressId = session.addressId;
			if (addressId === undefined) return false;
			const grants = await store.listGrants(addressId, Date.now());
			if (!grants.some((g) => g.grantId === grantId)) return false;
			await store.revoke({ grantId }, revokeOptions());
			logger.info("oauth.revoked", {
				address: shortAddress(addressId),
				by: "tab",
			});
			grantRemoved(addressId, grantId, "revoked");
			return true;
		},
		async revokeAll(session: TabSession, fromHello = false): Promise<void> {
			const addressId = session.addressId;
			if (addressId === undefined) return;
			// A `grants.revokeAll` frame within a second of a finished revocation
			// costs no store write (RS 3). A `hello` with `revokeAll` always
			// revokes: its `session` message must list only what is left (DEC-095).
			const last = revokedAllAt.get(addressId);
			if (
				!fromHello &&
				last !== undefined &&
				Date.now() - last < REVOKE_ALL_REPEAT_MS
			) {
				return;
			}
			// One revocation of an address at a time: a repeat waits for the one
			// under way, then (a frame) is done or (a hello) revokes again.
			const running = revokingAll.get(addressId);
			if (running !== undefined) {
				const ok = await running.then(
					() => true,
					() => false,
				);
				if (ok && !fromHello) return;
			}
			const work = (async () => {
				const grants = await store.listGrants(addressId, Date.now());
				const options = revokeOptions();
				await store.revoke({ addressId }, options);
				addressRevoked(addressId, options.now, true);
				logger.info("oauth.revoked_all", {
					address: shortAddress(addressId),
					grants: grants.length,
				});
				for (const g of grants) grantRemoved(addressId, g.grantId, "revoked");
				allRemoved(addressId);
				// A `hello` that takes the address back is "Disconnect all
				// apps": the page then replaces its secret, and the address is
				// never used again. Its sign-in goes too, or its group would keep
				// a member that never comes back (review of PR 259).
				if (fromHello) await signIn?.addressTakenBack(addressId);
			})();
			revokingAll.set(addressId, work);
			try {
				await work;
				remember(revokedAllAt, addressId, Date.now());
			} finally {
				if (revokingAll.get(addressId) === work) revokingAll.delete(addressId);
			}
		},
		/**
		 * Called one at a time per session (the session chains `identity` and
		 * `identity.logout`), so a slow check never lands after a later sign-out.
		 * Always answers the tab once: `identity.bound` or `identity_refused`.
		 */
		async bindIdentity(
			session: TabSession,
			assertion: string,
			round?: number,
		): Promise<void> {
			const addressId = session.addressId;
			if (addressId === undefined) return;
			const echo = round === undefined ? {} : { round };
			// The page waits for this answer; a dropped one (backpressure) is
			// logged, and the page's timeout gives up on it (the round tells a late
			// answer from a new one).
			const answer = (message: RelayMessage) => {
				if (!session.send(message)) {
					logger.warn("identity.answer_dropped", {
						address: shortAddress(addressId),
						type: message.type,
					});
				}
			};
			const refuse = (reason: string, message: string, cause?: unknown) => {
				// Fail closed: a refused assertion also ends an earlier binding,
				// and the requests made under it. When the relay could not check
				// (keys or store unavailable), the AI app is told to try again,
				// not to sign in again, until an assertion is checked.
				const transient = TRANSIENT_REFUSALS.has(reason);
				session.identityUnchecked = transient;
				if (session.identity !== undefined) {
					session.identity = undefined;
					if (transient) {
						failPending(session, UNCHECKED_TEXT, true);
					} else {
						failPending(session, "The page's user is no longer signed in.");
					}
				}
				logger.info("identity.refused", {
					address: shortAddress(addressId),
					reason,
					...(cause === undefined ? {} : errorFields(cause)),
				});
				answer({ type: "error", code: "identity_refused", message, ...echo });
			};
			if (session.site.pairing !== "oidc" || assertions === undefined) {
				refuse("not_oidc", "this page's site does not use identity binding");
				return;
			}
			let key: string;
			try {
				key = await assertions.verify(
					assertion,
					`${publicUrl}/s/${session.app}/mcp`,
				);
			} catch (error) {
				// JwtError messages are fixed texts; what an inner error says
				// (the JWKS URL, a fetch error) goes to the log by name (RS 12).
				refuse(
					error instanceof JwtError ? error.reason : "error",
					`the identity assertion was refused: ${error instanceof JwtError ? error.message : "the relay could not check it"}`,
					error instanceof JwtError ? error.cause : error,
				);
				return;
			}
			if (!session.ready) return; // closed meanwhile
			const changed = session.identity !== key;
			if (changed && session.identity !== undefined) {
				// Another person now: nothing more for the old one, before any I/O.
				session.identity = undefined;
				failPending(session, "The page's user changed.");
			}
			// Grants made for someone else (or with a code) end now (DEC-077).
			let revoked = 0;
			try {
				const grants = await store.listGrants(addressId, Date.now());
				for (const g of grants.filter((g) => g.subject !== key)) {
					await store.revoke({ grantId: g.grantId }, revokeOptions());
					grantRemoved(addressId, g.grantId, "revoked");
					revoked++;
				}
			} catch (error) {
				logger.error("store.error", {
					op: "identity",
					...errorFields(error),
				});
				refuse("store_unavailable", "the relay cannot check grants right now");
				return;
			}
			if (!session.ready) return;
			session.identity = key;
			session.identityUnchecked = false;
			answer({ type: "identity.bound", ...echo });
			logger.info("identity.bound", {
				address: shortAddress(addressId),
				changed,
				revoked,
			});
			host.ready(session); // requests waiting for a signed-in page go on
		},
		async signOut(session: TabSession): Promise<void> {
			const addressId = session.addressId;
			if (addressId === undefined) return;
			if (session.site.pairing !== "oidc") {
				session.send({
					type: "error",
					code: "identity_refused",
					message: "this page's site does not use identity binding",
				});
				return;
			}
			// First the binding and the requests in flight: they end even if the
			// store fails below.
			session.identity = undefined;
			session.identityUnchecked = false;
			failPending(session, "The page's user signed out.");
			try {
				const grants = await store.listGrants(addressId, Date.now());
				const options = revokeOptions();
				await store.revoke({ addressId }, options);
				addressRevoked(addressId, options.now, false);
				logger.info("identity.signed_out", {
					address: shortAddress(addressId),
					grants: grants.length,
				});
				for (const g of grants) grantRemoved(addressId, g.grantId, "revoked");
				allRemoved(addressId);
			} catch (error) {
				// The grants stay, but work only for a page bound to their person.
				// The page is told, as for a failed revocation: its `signOut()`
				// waits for the grants to go.
				logger.error("store.error", { op: "signOut", ...errorFields(error) });
				session.refused("store_unavailable", STORE_UNAVAILABLE_TEXT, {
					type: "identity.logout",
				});
			}
		},
		claimAddress(session: TabSession): TabSession | undefined {
			const id = session.addressId;
			if (id === undefined) return undefined;
			const previous = sessions.get(id);
			sessions.set(id, session);
			return previous === session ? undefined : previous;
		},
		released(session: TabSession): void {
			allSessions.delete(session);
			if (
				session.addressId !== undefined &&
				sessions.get(session.addressId) === session
			) {
				sessions.delete(session.addressId);
			}
			for (const key of sessionIpKeys.get(session) ?? [session.ip]) {
				releaseIp(key);
			}
			sessionIpKeys.delete(session);
		},
		ready(session: TabSession): void {
			const id = session.addressId;
			if (id === undefined) return;
			const appName = session.appName ?? lastSeen.get(id)?.appName;
			lastSeen.delete(id);
			lastSeen.set(id, {
				appName,
				maxConcurrentRequests: session.limits.maxConcurrentRequests,
				maxMessageBytes: session.limits.maxMessageBytes,
			});
			// Bounded: forget the oldest addresses first.
			if (lastSeen.size > config.maxSessions * 2) {
				const oldest = lastSeen.keys().next().value;
				if (oldest !== undefined) lastSeen.delete(oldest);
			}
			const waiting = waiters.get(id);
			if (waiting !== undefined) for (const wake of [...waiting]) wake(session);
		},
	};

	/**
	 * End a session's requests in flight with `-31009`; the page is told to stop
	 * them. 401 with `WWW-Authenticate`, or, when the relay could not check
	 * (`transient`), 503 with `Retry-After`, so AI apps keep their tokens.
	 */
	function failPending(
		session: TabSession,
		message: string,
		transient = false,
	): void {
		const headers: Record<string, string> = transient
			? { "retry-after": RETRY_AFTER_S }
			: session.app === undefined
				? {}
				: { "www-authenticate": wwwAuthenticate(session.app, true) };
		for (const exchange of [...session.pending.values()]) {
			exchange.fail(
				transient ? 503 : 401,
				RelayErrorCode.signedOut,
				message,
				true,
				headers,
			);
		}
	}

	/**
	 * The pages of an app, as pairing finds one among them (DEC-196). A code
	 * counts only at the address of its page's app, and is not used up by a
	 * try at another app's.
	 */
	function pool(app: string): PairingPool {
		return {
			redeem(code) {
				const s = codes.owner(code);
				if (
					s === undefined ||
					!s.ready ||
					s.app !== app ||
					s.addressId === undefined ||
					s.site.pairing !== "code"
				) {
					return undefined;
				}
				return s.codes.redeem(code) ? { addressId: s.addressId } : undefined;
			},
			signedIn(identity, since) {
				let found: TabSession | undefined;
				for (const s of sessions.values()) {
					if (
						s.ready &&
						s.app === app &&
						s.site.pairing === "oidc" &&
						s.pairingOpen &&
						s.identity === identity &&
						s.openedAt <= since &&
						(found === undefined || s.openedAt >= found.openedAt)
					) {
						found = s;
					}
				}
				return found?.addressId === undefined
					? undefined
					: { addressId: found.addressId };
			},
		};
	}

	function readySession(
		addressId: string,
		usable: (s: TabSession) => boolean = () => true,
	): TabSession | undefined {
		const s = sessions.get(addressId);
		return s?.ready === true && usable(s) ? s : undefined;
	}

	/**
	 * Whether a session can take a grant's requests: a grant with a subject, or
	 * any grant on an `oidc` site, needs a page that proved who its user is
	 * (DEC-077). Whether it is the same person is checked after the wait.
	 */
	function usableFor(subject: string | undefined) {
		return (s: TabSession) =>
			(subject === undefined && s.site.pairing === "code") ||
			s.identity !== undefined;
	}

	/**
	 * The page's ready session, waiting up to `waitMs` for it (DEC-074).
	 * `undefined` when it does not come in time or too many requests wait
	 * already; `"aborted"` when the AI app gave up.
	 */
	function waitForPage(
		addressId: string,
		signal: AbortSignal,
		waitMs: number,
		usable: (s: TabSession) => boolean,
	): Promise<TabSession | undefined | "aborted"> {
		const now = readySession(addressId, usable);
		if (now !== undefined) return Promise.resolve(now);
		if (waitMs === 0 || closing) {
			return Promise.resolve(undefined);
		}
		const set = waiters.get(addressId) ?? new Set();
		// A waiting request holds its body and a socket like a forwarded one: at
		// most maxConcurrentRequests per address (its site's, as far as known,
		// so none gets 429 when the page comes), maxSessions in all.
		const limit =
			sessions.get(addressId)?.limits.maxConcurrentRequests ??
			lastSeen.get(addressId)?.maxConcurrentRequests ??
			config.maxConcurrentRequests;
		if (set.size >= limit || waitingCount >= config.maxSessions) {
			return Promise.resolve(undefined);
		}
		return new Promise((resolve) => {
			let timer: Timer | undefined;
			let settled = false;
			const done = (result: TabSession | undefined | "aborted") => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				signal.removeEventListener("abort", onAbort);
				set.delete(wake);
				waitingCount--;
				if (set.size === 0 && waiters.get(addressId) === set) {
					waiters.delete(addressId);
				}
				resolve(result);
			};
			const wake = (session: TabSession | undefined) => {
				if (session === undefined || usable(session)) done(session);
			};
			const onAbort = () => done("aborted");
			set.add(wake);
			waiters.set(addressId, set);
			waitingCount++;
			timer = setTimeout(() => done(undefined), waitMs);
			signal.addEventListener("abort", onAbort, { once: true });
			if (signal.aborted) onAbort();
		});
	}

	function releaseIp(ip: string): void {
		const n = (perIp.get(ip) ?? 1) - 1;
		if (n <= 0) perIp.delete(ip);
		else perIp.set(ip, n);
	}

	let warnedForwarded = false;
	/**
	 * The client's address: from the trusted proxy's header, with a port
	 * stripped (RS 15); a value that is not an address falls back to the
	 * socket's, so a malformed header never gives each connection a limiter
	 * key of its own.
	 */
	function clientIp(req: Request, server: Server<WsData>): string {
		let raw: string | undefined;
		if (config.trustProxy === "x-real-ip") {
			raw = req.headers.get("x-real-ip")?.trim() || undefined;
		} else if (config.trustProxy === "x-forwarded-for") {
			raw = (req.headers.get("x-forwarded-for") ?? "")
				.split(",")
				.map((s) => s.trim())
				.filter((s) => s !== "")
				.at(-1);
		}
		if (raw !== undefined) {
			const ip = forwardedIp(raw);
			if (ip !== undefined) return ip;
			if (!warnedForwarded) {
				warnedForwarded = true;
				logger.warn("relay.bad_forwarded_ip", {
					header: config.trustProxy,
					message:
						"the trusted proxy header holds no IP address; using the socket address",
				});
			}
		}
		return server.requestIP(req)?.address ?? "unknown";
	}

	const auth = new AuthorizationServer(
		{
			config,
			logger,
			store,
			publicUrl: () => publicUrl,
			pool,
			identityOf: (addressId) => readySession(addressId)?.identity,
			showsBrowser: (addressId) =>
				groupOf(addressId) !== undefined ||
				readySession(addressId)?.grantNames === true,
			grantAdded: (addressId: string, grant: GrantInfo) => {
				const group = groupOf(addressId);
				if (group !== undefined) {
					signIn?.grantsChanged(group);
					return;
				}
				const session = sessions.get(addressId);
				if (session?.ready) session.grantAdded(grant);
			},
			grantRemoved: (addressId, grantId, reason) =>
				grantRemoved(
					addressId,
					grantId,
					reason as "revoked" | "reuse_detected" | "expired",
				),
			...(signIn === undefined
				? {}
				: {
						accounts: new AccountPairing(
							signIn.providers,
							{
								logger,
								store,
								publicUrl: () => publicUrl,
								groupKey: (email) => signIn.groupKey(email),
								mergeLegacy: (legacyKey, group) =>
									signIn.mergeLegacy(legacyKey, group),
							},
							(app) => signInAllowed(config, app),
						),
						...(issuers === undefined
							? {}
							: {
									autoConnect: {
										issuers,
										groupKey: (email: string) => signIn.groupKey(email),
									},
								}),
					}),
		},
		hooks,
	);
	if (hooks !== undefined) {
		logger.warn("relay.test_hooks", {
			message: "test hooks are on: never use this relay outside tests",
		});
	}

	function handleTab(
		req: Request,
		server: Server<WsData>,
	): Response | undefined {
		const origin = req.headers.get("origin");
		const site = siteFor(config, origin);
		if (site === undefined) {
			logger.info("tab.refused", { reason: "origin" });
			return json(403, { error: "origin_not_allowed" });
		}
		const offered = (req.headers.get("sec-websocket-protocol") ?? "")
			.split(",")
			.map((s) => s.trim());
		if (!offered.includes(SUBPROTOCOL)) {
			return json(426, {
				error: "unsupported_protocol",
				supported: [SUBPROTOCOL],
			});
		}
		const realIp = clientIp(req, server);
		// Counted per /64 and per /56 for IPv6 (DEC-061): one subscriber owns
		// a whole /64, often a whole /56 (256 /64s).
		const ipKeys = ipSessionKeys(realIp);
		const ip = ipKeys[0] ?? realIp;
		if (allSessions.size >= config.maxSessions) {
			logger.warn("tab.refused", { reason: "max_sessions" });
			return json(429, { error: "too_many_sessions" });
		}
		if (ipKeys.some((k) => (perIp.get(k) ?? 0) >= config.maxSessionsPerIp)) {
			logger.warn("tab.refused", {
				reason: "max_sessions_per_ip",
				ip: truncateIp(realIp),
			});
			return json(429, { error: "too_many_sessions" });
		}
		for (const k of ipKeys) perIp.set(k, (perIp.get(k) ?? 0) + 1);
		const ok = server.upgrade(req, {
			data: {
				ip,
				ipKeys,
				origin: shownOrigin(site, origin),
				site,
			},
			headers: { "Sec-WebSocket-Protocol": SUBPROTOCOL },
		});
		if (ok) return undefined;
		for (const k of ipKeys) releaseIp(k);
		return json(400, { error: "websocket_upgrade_expected" });
	}

	function wwwAuthenticate(app: string, presented: boolean): string {
		const metadata = `${publicUrl}/.well-known/oauth-protected-resource/s/${app}/mcp`;
		const error = presented ? ', error="invalid_token"' : "";
		return `Bearer resource_metadata="${metadata}", scope="tools"${error}`;
	}

	/**
	 * The token's record: it says which page the request is for (its address
	 * id), and is valid only at the address of that page's app (DEC-196).
	 */
	async function authenticate(
		req: Request,
		app: string,
	): Promise<TokenRecord | "missing" | "invalid" | "unavailable"> {
		const header = req.headers.get("authorization");
		if (header === null) return "missing";
		const match = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i.exec(header.trim());
		const token = match?.[1];
		if (token === undefined) return "invalid";
		let record: TokenRecord | undefined;
		try {
			record = await store.get(hashToken(token));
		} catch (error) {
			logger.error("store.error", { op: "get", ...errorFields(error) });
			return "unavailable";
		}
		if (
			record === undefined ||
			record.kind !== "access" ||
			record.app !== app ||
			record.expiresAt <= Date.now() ||
			!record.scopes.includes("tools")
		) {
			return "invalid";
		}
		return record;
	}

	async function readBody(
		req: Request,
		maxBytes: number,
	): Promise<Body | Response> {
		// Our own deadline answers 408 and closes the connection (DEC-048).
		const read = await readBodyWithDeadline(
			req,
			maxBytes,
			config.bodyTimeoutMs,
		);
		if (!read.ok) {
			if (read.reason === "timeout") {
				return rpcError(
					408,
					undefined,
					-32600,
					"The request body did not arrive in time.",
					{ ...corsHeaders, connection: "close" },
				);
			}
			if (read.reason === "unreadable") {
				return rpcError(
					400,
					undefined,
					-32700,
					"Could not read the request body.",
					corsHeaders,
				);
			}
			return rpcError(
				413,
				undefined,
				-32600,
				"Request body too large.",
				corsHeaders,
			);
		}
		const bytes = read.bytes;
		let text: string;
		let value: unknown;
		try {
			text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
			value = JSON.parse(text);
		} catch {
			return rpcError(400, undefined, -32700, "Parse error.", corsHeaders);
		}
		if (typeof value !== "object" || value === null || Array.isArray(value)) {
			return rpcError(
				400,
				undefined,
				-32600,
				"The body must be one JSON-RPC message (no batches).",
				corsHeaders,
			);
		}
		return { value: value as Record<string, unknown>, text };
	}

	/** DEC-033 / DEC-040: the protocol-version pre-check. */
	function checkVersion(
		req: Request,
		body: Record<string, unknown>,
		rpcId: RpcId | undefined,
	): Response | { forwardVersion: string } {
		const header = req.headers.get("mcp-protocol-version");
		// An initialize in a 2026-07-28 envelope is an ordinary request for a
		// method the tab does not have: forwarded, so the tab answers 404 and
		// -32601 like any removed method.
		if (
			body["method"] === "initialize" &&
			!(
				header === MCP_PROTOCOL_VERSION &&
				metaVersion(body) === MCP_PROTOCOL_VERSION
			)
		) {
			const params = body["params"] as Record<string, unknown> | undefined;
			const requested =
				typeof params?.["protocolVersion"] === "string"
					? params["protocolVersion"]
					: (header ?? null);
			return rpcError(
				400,
				rpcId,
				-32022,
				`Unsupported protocol version: ${String(requested)}. This server supports only ${MCP_PROTOCOL_VERSION}.`,
				corsHeaders,
				{ supported: [MCP_PROTOCOL_VERSION], requested },
			);
		}
		if (header === MCP_PROTOCOL_VERSION) return { forwardVersion: header };
		if (
			header === CLAUDE_MISMATCHED_HEADER &&
			metaVersion(body) === MCP_PROTOCOL_VERSION
		) {
			// Logged once per process; the running count is in /healthz.
			if (++claudeWorkarounds === 1) {
				logger.info("mcp.claude_header_workaround", {
					message:
						"accepting MCP-Protocol-Version 2025-11-25 with a 2026-07-28 body (claude-code #93290); counted in /healthz",
				});
			}
			return { forwardVersion: MCP_PROTOCOL_VERSION };
		}
		if (header === null) {
			return rpcError(
				400,
				rpcId,
				-32020,
				"Missing MCP-Protocol-Version header.",
				corsHeaders,
			);
		}
		return rpcError(
			400,
			rpcId,
			-32022,
			`Unsupported protocol version: ${header}. This server supports only ${MCP_PROTOCOL_VERSION}.`,
			corsHeaders,
			{ supported: [MCP_PROTOCOL_VERSION], requested: header },
		);
	}

	async function handleMcp(
		req: Request,
		server: Server<WsData>,
		app: string,
	): Promise<Response> {
		const started = Date.now();
		/** The page the token is for, once the token is known. */
		let page: string | undefined;
		const logDone = (
			status: number,
			method: string,
			extra: Record<string, string | number> = {},
		) =>
			logger.info("mcp.request", {
				app,
				...(page === undefined ? {} : { address: shortAddress(page) }),
				method,
				status,
				durationMs: Date.now() - started,
				...extra,
			});

		// Known once the body is parsed; the refusals below read them then.
		let rpcId: RpcId | undefined;
		let method = "?";

		/** The answer to a token that does not authenticate (now or after the wait). */
		const refused = (
			result: "missing" | "invalid" | "unavailable",
			reason?: string,
		): Response => {
			if (result === "unavailable") {
				// Not the token's fault: a 401 would make clients drop valid tokens.
				logDone(503, method, { reason: "store_unavailable" });
				return rpcError(
					503,
					rpcId,
					RelayErrorCode.storeUnavailable,
					"The relay cannot check tokens right now. Try again shortly.",
					{ ...corsHeaders, "retry-after": RETRY_AFTER_S },
				);
			}
			logDone(401, method, reason === undefined ? {} : { reason });
			return json(
				401,
				{
					error: "invalid_token",
					error_description:
						result === "missing"
							? "Authorization required."
							: "The access token is not valid.",
				},
				{
					...corsHeaders,
					"www-authenticate": wwwAuthenticate(app, result === "invalid"),
				},
			);
		};

		// The token is looked up before the body is read (RS 8): only an
		// authenticated request may send up to the page's limit (while the
		// page is away, its site's as last seen, else the instance's: RQ 12).
		// Without a valid token the body
		// may be MIN_MESSAGE_BYTES, which every version probe fits; a larger
		// one is not parsed and gets the 401 (or 503) it would get after the
		// version check anyway (DEC-040 keeps that order for what is parsed).
		const auth = await authenticate(req, app);
		if (typeof auth !== "string") page = auth.addressId;
		const body = await readBody(
			req,
			page !== undefined
				? (sessions.get(page)?.limits.maxMessageBytes ??
						lastSeen.get(page)?.maxMessageBytes ??
						config.maxMessageBytes)
				: MIN_MESSAGE_BYTES,
		);
		if (body instanceof Response) {
			if (typeof auth === "string" && body.status === 413) return refused(auth);
			logDone(body.status, "?");
			return body;
		}
		rpcId = rpcIdOf(body.value);
		method = methodForLog(body.value);

		const version = checkVersion(req, body.value, rpcId);
		if (version instanceof Response) {
			logDone(version.status, method);
			return version;
		}
		if (typeof auth === "string") return refused(auth);
		const addressId = auth.addressId;

		const headers: Record<string, string> = {};
		for (const [k, v] of req.headers) {
			const key = k.toLowerCase();
			if (FORWARDED_HEADERS.has(key) || key.startsWith("mcp-param-"))
				headers[key] = v;
		}
		headers["mcp-protocol-version"] = version.forwardVersion;

		const clientHostName = clientHost(auth.clientId);
		const isListen = body.value["method"] === "subscriptions/listen";
		// `server/discover` does not wait: clients use it as the protocol-era
		// probe with a short timeout (Claude Code: 5 s, then it falls back to
		// the legacy handshake), and the stand-in answer has `ttlMs: 0`.
		const waitMs =
			body.value["method"] === "server/discover" ||
			// Only small requests wait: a waiting request holds its body, and
			// tool calls are small (review of iteration 8).
			Buffer.byteLength(body.text) > MIN_MESSAGE_BYTES
				? 0
				: config.pageWaitMs;
		const closed = () => {
			logDone(499, method, { outcome: "client_closed" });
			return new Response(null, { status: 499 });
		};

		// Only now, for an authenticated request, switch off Bun's idle timer:
		// our own timers (the page wait, the request timer) and keep-alives take
		// over (Bun research, finding 1). Body reading and every unauthenticated
		// path keep the idle timeout, so a stalled client cannot hold a socket.
		// It is switched on again on every exit, while the response is still in
		// progress: Bun ignores a timeout set once the response has finished.
		const idle = (on: boolean) =>
			server.timeout(req, on ? config.httpIdleTimeoutS : 0);
		const usable = usableFor(auth.subject);

		/** The page's session to forward to, or the answer when there is none. */
		/** `resent`: the page went away mid-request and this sends it again. */
		const admit = async (resent: boolean): Promise<TabSession | Response> => {
			const waited = resent || readySession(addressId, usable) === undefined;
			let found = await waitForPage(addressId, req.signal, waitMs, usable);
			// The AI app may have gone while the body was read, the token checked
			// or the page awaited: then forward nothing (the abort event has
			// already fired and would not cancel the exchange, which would hold a
			// slot until the timeout).
			if (found === "aborted" || req.signal.aborted) return closed();
			if (found === undefined) {
				return pageNotOpen(body.value, rpcId, addressId, logDone, method);
			}
			if (waited) {
				// The token was checked before the wait (up to pageWaitMs): its
				// grant may have been revoked meanwhile, also on another
				// instance, or by the page that just connected (Disconnect all apps).
				const again = await authenticate(req, app);
				if (typeof again === "string") return refused(again, "revoked");
				if (req.signal.aborted) return closed();
				found = readySession(addressId, usable);
				if (found === undefined) {
					return pageNotOpen(body.value, rpcId, addressId, logDone, method);
				}
			}
			const session = found;
			// Identity binding: only the person the grant was made for (DEC-077).
			if (
				(auth.subject !== undefined || session.site.pairing === "oidc") &&
				session.identity !== auth.subject
			) {
				logDone(401, method, { reason: "identity_mismatch" });
				return json(
					401,
					{ error: "invalid_token", error_description: MISMATCH_TEXT },
					{
						...corsHeaders,
						"www-authenticate": `${wwwAuthenticate(app, true)}, error_description="${MISMATCH_TEXT}"`,
					},
				);
			}
			// The body was read with the instance's limit if the page was not
			// open yet; its site may allow less.
			if (Buffer.byteLength(body.text) > session.limits.maxMessageBytes) {
				logDone(413, method);
				return rpcError(
					413,
					rpcId,
					-32600,
					"Request body too large.",
					corsHeaders,
				);
			}
			return session;
		};

		/**
		 * The 429 when the page has no room for this request. Called in the same
		 * synchronous step as `forward`, which counts it: a check before an
		 * await would let requests released together all pass (code review
		 * 2026-11-22, CR-01). A refused or cancelled request, or one the page
		 * lost, leaves `pending` when its exchange ends.
		 */
		const full = (session: TabSession, held = 0): Response | undefined => {
			if (session.pending.size >= session.limits.maxConcurrentRequests) {
				logDone(429, method);
				return rpcError(
					429,
					rpcId,
					RelayErrorCode.overloaded,
					"Too many requests at once for this page.",
					corsHeaders,
				);
			}
			if (
				isListen &&
				session.listenStreams(auth.grantId) + held >=
					MAX_LISTEN_STREAMS_PER_GRANT
			) {
				logDone(429, method, { reason: "listen_streams" });
				return rpcError(
					429,
					rpcId,
					RelayErrorCode.overloaded,
					"Too many listen streams at once for this AI app.",
					corsHeaders,
				);
			}
			return undefined;
		};

		// A group grant (DEC-232): the relay chooses the member.
		if (auth.group !== undefined) {
			return groupMcp({
				req,
				app,
				auth,
				group: auth.group,
				body,
				rpcId,
				method,
				headers,
				waitMs,
				isListen,
				clientHostName,
				logDone,
				refused,
				closed,
				full,
				idle,
			});
		}

		if (readySession(addressId, usable) === undefined && waitMs > 0) {
			idle(false);
		}
		let retried = false;
		for (;;) {
			const admitted = await admit(retried);
			if (admitted instanceof Response) {
				idle(true);
				return admitted;
			}
			const session = admitted;
			// Revoked on this instance since the token was checked: refused
			// here, in the same step as the forward (nothing can come between).
			if (revokedLately(auth)) {
				idle(true);
				return refused("invalid", "revoked");
			}
			const refusal = full(session);
			if (refusal !== undefined) {
				idle(true);
				return refusal;
			}
			idle(false);
			let retry: () => void = () => {};
			const retrying = new Promise<typeof RETRY>((resolve) => {
				retry = () => resolve(RETRY);
			});
			const mayRetry =
				!retried && waitMs > 0 && isRetryable(body.value["method"]);
			const exchange = session.forward({
				headers,
				body: body.text,
				rpcId,
				isListen,
				grant: {
					grantId: auth.grantId,
					clientId: auth.clientId,
					scopes: auth.scopes,
				},
				extraHeaders: corsHeaders,
				onDone: (e: Exchange) => {
					if (e.outcome === "page_gone_retry") return; // logged once, at the end
					idle(true);
					logDone(e.status, method, {
						session: session.sessionId,
						client: clientHostName,
						outcome: e.outcome,
						...(e.outcome === "page_gone" ? { reason: "page_not_open" } : {}),
					});
				},
				pageGone: (waiting) => {
					if (waiting && mayRetry && !req.signal.aborted) {
						retry();
						return { retry: true };
					}
					const answer = notOpenAnswer(
						body.value,
						rpcId,
						session.appName,
						closing ? "restarting_gone" : "gone",
						RELAY_INFO,
					);
					if (answer !== undefined) return { retry: false, body: answer };
					// A notification: an HTTP error, which says "restarting" too.
					return !closing
						? { retry: false }
						: {
								retry: false,
								error: {
									status: 503,
									code: RelayErrorCode.restarting,
									message: "The relay is restarting.",
									headers: { "retry-after": RETRY_AFTER_S },
								},
							};
				},
			});
			const onAbort = () => exchange.clientClosed();
			req.signal.addEventListener("abort", onAbort, { once: true });
			const result = await Promise.race([exchange.response, retrying]);
			if (result !== RETRY) return result;
			req.signal.removeEventListener("abort", onAbort);
			retried = true;
		}
	}

	// Group grants (DEC-232)

	/**
	 * A group grant's request: the relay chooses the member (a `tab`
	 * argument's, the pin's, or the one whose window had the focus last),
	 * takes the member off the `tab` argument, and names the member in the
	 * result. `list_tabs` goes to every member online.
	 */
	async function groupMcp(g: GroupRequest): Promise<Response> {
		const sign = signIn;
		if (sign === undefined || g.auth.addressId !== groupAddress(g.group)) {
			// No sign-in on this relay, or a record that does not hold
			// together: no browser of the group can be reached.
			return groupNotOpen(g);
		}
		remember(groupGrantApps, g.auth.grantId, g.app);
		const call = toolCall(g.body.value, g.app);
		g.idle(false);
		if (call?.name === "list_tabs") {
			const answer = await groupListTabs(g, sign);
			g.idle(true);
			return answer;
		}
		let retried = false;
		for (;;) {
			const route = await routeGroup(g, sign, call, retried);
			if (route instanceof Response) {
				g.idle(true);
				return route;
			}
			const { session } = route;
			// Revoked on this instance since the token was checked: refused in
			// the same step as the forward.
			if (revokedLately(g.auth)) {
				g.idle(true);
				return g.refused("invalid", "revoked");
			}
			let held = 0;
			if (g.isListen) {
				for (const listen of followed) {
					if (listen.grantId === g.auth.grantId && !listen.on(session)) held++;
				}
			}
			// A larger one stays on the browser it goes to, as a page's does.
			const follows =
				g.isListen &&
				wantsToolChanges(g.body.value) &&
				Buffer.byteLength(g.body.text) <= MAX_FOLLOWED_BODY_BYTES;
			const refusal =
				g.full(session, held) ??
				(follows ? tooManyFollowed(g, g.group) : undefined);
			if (refusal !== undefined) {
				g.idle(true);
				return refusal;
			}
			const place = { group: g.group };
			if (follows) starting.add(place);
			let taken = false;
			let retry: () => void = () => {};
			const retrying = new Promise<typeof RETRY>((resolve) => {
				retry = () => resolve(RETRY);
			});
			const mayRetry =
				!retried && g.waitMs > 0 && isRetryable(g.body.value["method"]);
			const headers =
				route.tab !== undefined && g.headers["mcp-param-tab"] !== undefined
					? { ...g.headers, "mcp-param-tab": route.tab }
					: g.headers;
			const exchange = session.forward({
				headers,
				body:
					route.tab === undefined
						? g.body.text
						: // Only the tab's value changes; a body whose `tab` cannot
							// be found in its text goes as it came (the member then
							// refuses the group's id).
							(withTab(g.body.text, route.tab) ?? g.body.text),
				rpcId: g.rpcId,
				isListen: g.isListen,
				grant: {
					grantId: g.auth.grantId,
					clientId: g.auth.clientId,
					scopes: g.auth.scopes,
				},
				extraHeaders: corsHeaders,
				onDone: (e: Exchange) => {
					starting.delete(place);
					if (e.outcome === "page_gone_retry") return;
					// The AI app's own stream is logged at its end (`followListen`).
					if (taken) return;
					g.idle(true);
					g.logDone(e.status, g.method, {
						session: session.sessionId,
						client: g.clientHostName,
						outcome: e.outcome,
						...(e.outcome === "page_gone" ? { reason: "page_not_open" } : {}),
					});
				},
				pageGone: (waiting) => {
					if (waiting && mayRetry && !g.req.signal.aborted) {
						retry();
						return { retry: true };
					}
					const answer = notOpenAnswer(
						g.body.value,
						g.rpcId,
						undefined,
						closing ? "restarting_gone" : "group_gone",
						RELAY_INFO,
					);
					if (answer !== undefined) return { retry: false, body: answer };
					return !closing
						? { retry: false }
						: {
								retry: false,
								error: {
									status: 503,
									code: RelayErrorCode.restarting,
									message: "The relay is restarting.",
									headers: { "retry-after": RETRY_AFTER_S },
								},
							};
				},
			});
			const onAbort = () => exchange.clientClosed();
			g.req.signal.addEventListener("abort", onAbort, { once: true });
			const result = await Promise.race([exchange.response, retrying]);
			if (
				result !== RETRY &&
				!exchange.done &&
				result.status === 200 &&
				follows &&
				g.rpcId !== undefined
			) {
				taken = true;
				starting.delete(place);
				g.req.signal.removeEventListener("abort", onAbort);
				return followListen(g, place.group, g.rpcId, sign, {
					session,
					exchange,
					response: result,
				});
			}
			if (result !== RETRY) {
				if (g.method === "tools/list")
					remember(listedBy, g.auth.grantId, route.member);
				const text = answeredText(route.member, route.label, route.fallback);
				return editResponse(result, g.rpcId, (body, message) => {
					// `use_tab` pins for the group once the member pinned it
					// (it pins only a tab it may read).
					if (
						call?.name === "use_tab" &&
						route.tab !== undefined &&
						!failed(message)
					) {
						void sign.pin(g.group, route.member, route.tab);
					}
					return nameMember(body, call !== undefined, {
						member: route.member,
						label: route.label,
						text,
					});
				});
			}
			g.req.signal.removeEventListener("abort", onAbort);
			retried = true;
		}
	}

	/** The 429 when the relay holds as many listen streams as it may, for the group or in all. */
	function tooManyFollowed(
		g: GroupRequest,
		group: string,
	): Response | undefined {
		const all = [...followed, ...starting];
		if (
			all.length < config.maxSessions &&
			all.filter((l) => l.group === group).length < MAX_FOLLOWED_PER_GROUP
		)
			return undefined;
		g.logDone(429, g.method, { reason: "held_streams" });
		return rpcError(
			429,
			g.rpcId,
			RelayErrorCode.overloaded,
			"Too many listen streams at once.",
			corsHeaders,
		);
	}

	/**
	 * A group grant's listen stream, begun by a browser of the group: the
	 * relay holds the AI app's, which follows the browser that answers
	 * (`FollowedListen`), and ends with the AI app, the grant or the relay.
	 */
	function followListen(
		g: GroupRequest,
		group: string,
		rpcId: RpcId,
		sign: BrowserSignIn,
		first: { session: TabSession; exchange: Exchange; response: Response },
	): Promise<Response> {
		const { limits, sessionId } = first.session;
		const client: Exchange = new Exchange({
			id: `g${++nextFollowed}`,
			grantId: g.auth.grantId,
			rpcId,
			isListen: true,
			requestTimeoutMs: limits.requestTimeoutMs,
			keepAliveMs: limits.keepAliveMs,
			maxBodyBytes: limits.maxMessageBytes,
			extraHeaders: corsHeaders,
			cancel: () => {}, // `onDone` follows, and ends the browser's stream
			onDone: (e) => {
				followed.delete(listen);
				listen.ended();
				g.idle(true);
				g.logDone(e.status, g.method, {
					session: sessionId,
					client: g.clientHostName,
					outcome: e.outcome,
				});
			},
			// Only the relay's stop ends it so: a browser that goes does not.
			pageGone: () => {
				const body = notOpenAnswer(
					g.body.value,
					rpcId,
					undefined,
					"restarting_gone",
					RELAY_INFO,
				);
				return { retry: false, ...(body === undefined ? {} : { body }) };
			},
		});
		const host: FollowHost = {
			maxEventBytes: limits.maxMessageBytes,
			// While the pin's is away, one that took its place keeps the stream.
			target: (group, on) =>
				sign.answering(group) ??
				(on !== undefined && sign.onlineMembers(group).includes(on)
					? on
					: undefined),
			granted: async (of) => {
				try {
					const grants = await store.listGrants(groupAddress(of), Date.now());
					return grants.some((grant) => grant.grantId === g.auth.grantId);
				} catch (error) {
					logger.error("store.error", {
						op: "listGrants",
						for: "listen",
						...errorFields(error),
					});
					return undefined;
				}
			},
			// Ended here, it would have ended the stream: it ran out, or
			// another instance revoked it, as for the sweep.
			refuse: (stream) =>
				stream.fail(401, RelayErrorCode.signedOut, EXPIRED_TEXT, false),
			// One slot stays free: held streams must not take a browser's last
			// one from the calls.
			open: (session) =>
				session.pending.size + 1 >= session.limits.maxConcurrentRequests ||
				Buffer.byteLength(g.body.text) > session.limits.maxMessageBytes
					? undefined
					: session.forward({
							headers: g.headers,
							body: g.body.text,
							rpcId,
							isListen: true,
							grant: {
								grantId: g.auth.grantId,
								clientId: g.auth.clientId,
								scopes: g.auth.scopes,
							},
							extraHeaders: {},
							onDone: () => {},
							pageGone: () => ({ retry: false }),
						}),
		};
		const listen: FollowedListen = new FollowedListen(
			{
				grantId: g.auth.grantId,
				group,
				rpcId,
				listedBy: listedBy.get(g.auth.grantId),
			},
			client,
			first,
			host,
		);
		followed.add(listen);
		if (g.req.signal.aborted) client.clientClosed();
		else
			g.req.signal.addEventListener("abort", () => client.clientClosed(), {
				once: true,
			});
		return client.response;
	}

	/**
	 * The member a group grant's request goes to, waiting up to `waitMs` for
	 * it (or for any member) to come online; or the answer when there is
	 * none. A call whose `tab` names a member, or a pin, goes to that member
	 * or fails with the reason: never to another browser. Only the list of
	 * tools, and the stream that tells of its changes, come from another one
	 * while the pin's is not there: an AI app that connects then would have no
	 * tool, not even list_tabs and use_tab to work in another tab.
	 */
	async function routeGroup(
		g: GroupRequest,
		sign: BrowserSignIn,
		call: ToolCall | undefined,
		resent: boolean,
	): Promise<GroupRoute | Response> {
		let labels: Map<string, string>;
		try {
			labels = await sign.labels(g.group);
		} catch (error) {
			logger.error("store.error", {
				op: "listBindings",
				...errorFields(error),
			});
			return g.refused("unavailable");
		}
		const routing = sign.routing(g.group);
		const labelOf = (member: string) => labels.get(member) ?? "Browser";
		const listsTools =
			g.method === "tools/list" ||
			(g.isListen && wantsToolChanges(g.body.value));
		let wanted: string | undefined;
		let tab: string | undefined;
		let offline = "";
		if (call !== undefined && call.tab !== undefined) {
			const shown = shownTab(
				typeof call.tab === "string" ? call.tab : JSON.stringify(call.tab),
			);
			const parts =
				typeof call.tab === "string" ? splitTab(call.tab) : undefined;
			if (parts === undefined || !labels.has(parts.member)) {
				return groupAnswer(
					g,
					`Not a tab id of the user's browsers from list_tabs: ${shown}. ${withBrowser(call.tab, labels)}${LIST_TABS_HINT}`,
					"unknown_tab",
				);
			}
			wanted = parts.member;
			tab = parts.tab;
			offline = `The tab ${shown} is in ${browserName(labelOf(wanted))}, which is not online; nothing was done in another tab. ${LIST_TABS_HINT}`;
		} else if (routing.pin !== undefined) {
			const { member } = routing.pin;
			if (labels.has(member)) {
				wanted = member;
				offline = `The pinned tab is in ${browserName(labelOf(member))}, which is not online; nothing was done in another tab. ${LIST_TABS_HINT}`;
			} else if (!listsTools) {
				return groupAnswer(
					g,
					`The pinned tab was in a browser that is no longer signed in with the user's account; nothing was done in another tab. ${LIST_TABS_HINT}`,
					"pin_removed",
				);
			}
		}
		const pick = (): GroupRoute | undefined => {
			if (wanted !== undefined) {
				const session = sign.memberSession(g.group, wanted);
				// At once, without a wait for the pin's: the stream tells of it.
				if (session === undefined)
					return listsTools && !closing ? lastUsed() : undefined;
				return {
					session,
					member: wanted,
					label: labelOf(wanted),
					...(tab === undefined ? {} : { tab }),
				};
			}
			return lastUsed();
		};
		/** The browser whose window had the focus last, else the one online last. */
		const lastUsed = (): GroupRoute | undefined => {
			const target = sign.target(g.group);
			return target === undefined
				? undefined
				: {
						session: target.session,
						member: target.member,
						label: labelOf(target.member),
						...(target.fallback === undefined
							? {}
							: { fallback: target.fallback }),
					};
		};
		const none = () =>
			wanted === undefined
				? groupNotOpen(g)
				: groupAnswer(g, offline, "member_offline");
		let route = pick();
		let waited = resent;
		if (route === undefined) {
			waited = true;
			const came = await sign.waitForMember(
				g.group,
				listsTools ? undefined : wanted,
				g.req.signal,
				closing ? 0 : g.waitMs,
			);
			if (g.req.signal.aborted) return g.closed();
			if (!came) return none();
		}
		if (waited) {
			// The token was checked before the wait: its grant may have been
			// revoked meanwhile.
			const again = await authenticate(g.req, g.app);
			if (typeof again === "string") return g.refused(again, "revoked");
			if (g.req.signal.aborted) return g.closed();
		}
		route = pick();
		if (route === undefined) return none();
		if (Buffer.byteLength(g.body.text) > route.session.limits.maxMessageBytes) {
			g.logDone(413, g.method);
			return rpcError(
				413,
				g.rpcId,
				-32600,
				"Request body too large.",
				corsHeaders,
			);
		}
		return route;
	}

	/**
	 * `list_tabs` for a group: the same request to every member online (each
	 * lists only its own tabs, and none sees another's), the answers joined
	 * with ids `<member>:<tab>` and the members' labels.
	 */
	async function groupListTabs(
		g: GroupRequest,
		sign: BrowserSignIn,
	): Promise<Response> {
		let sessions = sign.onlineMembers(g.group);
		if (sessions.length === 0) {
			await sign.waitForMember(
				g.group,
				undefined,
				g.req.signal,
				closing ? 0 : g.waitMs,
			);
			if (g.req.signal.aborted) return g.closed();
			const again = await authenticate(g.req, g.app);
			if (typeof again === "string") return g.refused(again, "revoked");
			sessions = sign.onlineMembers(g.group);
			if (sessions.length === 0) return groupNotOpen(g);
		}
		let labels: Map<string, string>;
		try {
			labels = await sign.labels(g.group);
		} catch (error) {
			logger.error("store.error", {
				op: "listBindings",
				...errorFields(error),
			});
			return g.refused("unavailable");
		}
		const routing = sign.routing(g.group);
		if (revokedLately(g.auth)) return g.refused("invalid", "revoked");
		const asked = await Promise.all(sessions.map((s) => askMember(g, s)));
		const answers: MemberAnswer[] = [];
		const members = new Set(labels.keys());
		for (const s of sessions) members.add(s.member?.memberId ?? "");
		for (const member of members) {
			const i = sessions.findIndex((s) => s.member?.memberId === member);
			const label = labels.get(member) ?? "Browser";
			answers.push(
				i < 0
					? { member, label, online: false }
					: { member, label, online: true, ...asked[i] },
			);
		}
		const target = routing.pin !== undefined ? undefined : sign.target(g.group);
		const joined = joinTabLists(
			answers,
			routing,
			target === undefined
				? undefined
				: {
						member: target.member,
						label: labels.get(target.member) ?? "Browser",
					},
			LIST_TABS_BUDGET,
			g.app,
		);
		const answering = answers.filter((a) => a.result !== undefined);
		const text =
			answering.length === 0
				? "No browser of the group answered."
				: `Answered by ${answering.map((a) => browserName(a.label)).join(", ")}: each lists only its own tabs.`;
		g.logDone(200, g.method, {
			outcome: "list_tabs",
			members: sessions.length,
			answered: answering.length,
		});
		return new Response(
			toolResult(g.rpcId, joined, [text], {
				[ANSWERED_BY_META]: {
					members: answering.map((a) => ({ member: a.member, label: a.label })),
				},
			}),
			{
				status: 200,
				headers: { ...corsHeaders, "content-type": "application/json" },
			},
		);
	}

	/**
	 * One member's part of a group's `list_tabs`: a request the relay makes
	 * itself on the member's session, with the AI app's grant, answered
	 * within `FANOUT_TIMEOUT_MS`.
	 */
	async function askMember(
		g: GroupRequest,
		session: TabSession,
	): Promise<{ result?: Record<string, unknown>; error?: string }> {
		if (session.pending.size >= session.limits.maxConcurrentRequests) {
			return { error: "It is busy: too many requests at once." };
		}
		// The member's own limit, as for a call routed to it (review of PR 258).
		if (Buffer.byteLength(g.body.text) > session.limits.maxMessageBytes) {
			return { error: "The request is too large for it." };
		}
		const exchange = session.forward({
			headers: g.headers,
			body: g.body.text,
			rpcId: g.rpcId,
			isListen: false,
			grant: {
				grantId: g.auth.grantId,
				clientId: g.auth.clientId,
				scopes: g.auth.scopes,
			},
			extraHeaders: {},
			onDone: () => {},
			pageGone: () => ({ retry: false }),
		});
		let timer: Timer | undefined;
		const late = new Promise<"late">((resolve) => {
			timer = setTimeout(() => resolve("late"), FANOUT_TIMEOUT_MS);
		});
		const onAbort = () => exchange.clientClosed();
		g.req.signal.addEventListener("abort", onAbort, { once: true });
		try {
			const response = await Promise.race([exchange.response, late]);
			const text =
				response === "late"
					? "late"
					: await Promise.race([response.text(), late]);
			if (response === "late" || text === "late") {
				exchange.clientClosed();
				return { error: "It did not answer in time." };
			}
			const message = findResponse(
				text,
				response.headers.get("content-type") ?? "",
				g.rpcId,
			);
			const result = message?.["result"];
			if (typeof result !== "object" || result === null) {
				return { error: "Its answer was not a list of tabs." };
			}
			if ((result as Record<string, unknown>)["isError"] === true) {
				return { error: "Its list_tabs failed." };
			}
			return { result: result as Record<string, unknown> };
		} finally {
			clearTimeout(timer);
			g.req.signal.removeEventListener("abort", onAbort);
		}
	}

	/**
	 * An answer the relay gives for a group grant's request it cannot route
	 * (HTTP 200): a tool result with `isError` for a tool call, the stand-in
	 * result for `server/discover` (an error there makes clients fall back to
	 * the old handshake, DEC-074), else a JSON-RPC error `-31001`; a
	 * notification gets 503.
	 */
	function groupAnswer(
		g: GroupRequest,
		text: string,
		reason: string,
	): Response {
		if (g.rpcId === undefined) {
			g.logDone(503, g.method, { reason });
			return rpcError(
				503,
				undefined,
				RelayErrorCode.pageNotOpen,
				text,
				corsHeaders,
			);
		}
		g.logDone(200, g.method, { reason });
		const method = g.body.value["method"];
		return new Response(
			method === "tools/call"
				? toolError(g.rpcId, text)
				: method === "server/discover"
					? discoverStandIn(g.rpcId, text, RELAY_INFO)
					: rpcErrorBody(g.rpcId, RelayErrorCode.pageNotOpen, text),
			{
				status: 200,
				headers: { ...corsHeaders, "content-type": "application/json" },
			},
		);
	}

	/** No browser of the group is online: "the page is not open" for a group (or the relay stops). */
	function groupNotOpen(g: GroupRequest): Response {
		const phase: NotOpenPhase = closing ? "restarting" : "group_offline";
		const reason = closing ? "restarting" : "group_offline";
		const answer = notOpenAnswer(
			g.body.value,
			g.rpcId,
			undefined,
			phase,
			RELAY_INFO,
		);
		if (answer === undefined) {
			g.logDone(503, g.method, { reason });
			return closing
				? rpcError(
						503,
						g.rpcId,
						RelayErrorCode.restarting,
						"The relay is restarting.",
						{ ...corsHeaders, "retry-after": RETRY_AFTER_S },
					)
				: rpcError(
						503,
						g.rpcId,
						RelayErrorCode.pageNotOpen,
						"No browser of the group is online.",
						corsHeaders,
					);
		}
		g.logDone(200, g.method, { reason });
		return new Response(answer, {
			status: 200,
			headers: { ...corsHeaders, "content-type": "application/json" },
		});
	}

	/**
	 * DEC-074: HTTP 200 and a JSON-RPC message, not an HTTP error status. While
	 * the relay stops, the answer says it restarts (iteration 11, finding 5).
	 */
	function pageNotOpen(
		value: Record<string, unknown>,
		rpcId: RpcId | undefined,
		addressId: string,
		logDone: (
			status: number,
			method: string,
			extra?: Record<string, string | number>,
		) => void,
		method: string,
	): Response {
		// Open but not signed in (identity binding) reads differently.
		const open = sessions.get(addressId);
		if (
			!closing &&
			open?.ready === true &&
			open.identity === undefined &&
			open.identityUnchecked
		) {
			// The relay could not check the page's user: not the user's errand.
			logDone(503, method, { reason: "identity_unchecked" });
			return rpcError(503, rpcId, RelayErrorCode.signedOut, UNCHECKED_TEXT, {
				...corsHeaders,
				"retry-after": RETRY_AFTER_S,
			});
		}
		const phase: NotOpenPhase = closing
			? "restarting"
			: open?.ready === true &&
					open.identity === undefined &&
					open.site.pairing === "oidc"
				? "signed_out"
				: "not_open";
		const reason = phase === "restarting" ? "restarting" : "page_not_open";
		const answer = notOpenAnswer(
			value,
			rpcId,
			open?.appName ?? lastSeen.get(addressId)?.appName,
			phase,
			RELAY_INFO,
		);
		if (answer === undefined) {
			// A notification: the spec requires an HTTP error status.
			logDone(503, method, { reason });
			return phase === "restarting"
				? rpcError(
						503,
						rpcId,
						RelayErrorCode.restarting,
						"The relay is restarting.",
						{ ...corsHeaders, "retry-after": RETRY_AFTER_S },
					)
				: rpcError(
						503,
						rpcId,
						RelayErrorCode.pageNotOpen,
						"The page is not open.",
						corsHeaders,
					);
		}
		logDone(200, method, { reason });
		return new Response(answer, {
			status: 200,
			headers: { ...corsHeaders, "content-type": "application/json" },
		});
	}

	function preflight(req: Request): Response {
		if (!config.cors)
			return new Response(null, { status: 405, headers: { allow: "POST" } });
		const requested = req.headers.get("access-control-request-headers") ?? "";
		return new Response(null, {
			status: 204,
			headers: {
				...corsHeaders,
				"access-control-allow-methods": "POST, OPTIONS",
				"access-control-allow-headers":
					requested !== ""
						? requested
						: "authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name",
				"access-control-max-age": "600",
			},
		});
	}

	const methodNotAllowed = () =>
		new Response(null, {
			status: 405,
			headers: { ...corsHeaders, allow: "POST" },
		});

	const postOnly = () =>
		new Response(null, { status: 405, headers: { allow: "POST, OPTIONS" } });

	/**
	 * Whether the token store answers (DEC-099): one cheap read of a hash that
	 * never exists, with a deadline. One probe at a time, and its answer is
	 * reused for a second, so a flood of `/healthz` does not reach the store.
	 */
	let probe: Promise<StoreHealth> | undefined;
	let probed: { at: number; result: StoreHealth } | undefined;
	async function runProbe(): Promise<StoreHealth> {
		let timer: Timer | undefined;
		const deadline = new Promise<"store_timeout">((resolve) => {
			timer = setTimeout(
				() => resolve("store_timeout"),
				HEALTH_STORE_TIMEOUT_MS,
			);
		});
		// Inside a promise chain, so a store that throws synchronously is a
		// failed probe like any other.
		const read = Promise.resolve()
			.then(() => store.get(HEALTH_PROBE_HASH))
			.then(() => "ok" as const);
		read.catch(() => {}); // a late rejection after the deadline
		try {
			const result = await Promise.race([read, deadline]);
			if (result === "store_timeout") {
				logger.warn("health.store", { error: "timeout" });
			}
			return result;
		} catch (error) {
			logger.warn("health.store", { ...errorFields(error) });
			return "store_unavailable";
		} finally {
			clearTimeout(timer);
		}
	}
	function storeHealth(): Promise<StoreHealth> {
		if (probe !== undefined) return probe;
		const now = Date.now();
		if (probed !== undefined && now - probed.at < HEALTH_REUSE_MS) {
			return Promise.resolve(probed.result);
		}
		const current = runProbe().catch((): StoreHealth => "store_unavailable");
		probe = current;
		void current.then((result) => {
			probed = { at: Date.now(), result };
			if (probe === current) probe = undefined;
		});
		return current;
	}

	const largest = largestMessageBytes(config);
	const ipOf = (req: Request, srv: Server<WsData>) =>
		ipPrefixKey(clientIp(req, srv));
	const server = Bun.serve({
		port: config.port,
		hostname: config.host,
		development: false,
		maxRequestBodySize: largest + 1024,
		idleTimeout: config.httpIdleTimeoutS,
		// Every answer passes through `withCommonHeaders` (nosniff).
		routes: commonHeaderRoutes({
			"/healthz": {
				// no-store: a CDN in front caches answers without cache headers
				// (bunny for 30 days), and a deploy check would read the old version.
				GET: async () => {
					const store = await storeHealth();
					if (store !== "ok") {
						// A reason code only: never the store's error (DEC-099).
						return json(
							503,
							{ status: "unhealthy", reason: store, version: VERSION },
							{ "cache-control": "no-store" },
						);
					}
					return json(
						200,
						{
							status: "ok",
							version: VERSION,
							counters: { claudeHeaderWorkaround: claudeWorkarounds },
						},
						{ "cache-control": "no-store" },
					);
				},
			},
			"/": {
				GET: () =>
					// The sign-in page's headers: no script, no form.
					new Response(INDEX_HTML, {
						headers: pageHeaders({ cacheControl: "public, max-age=3600" }),
					}),
			},
			// The relay's icon, for the AI apps' connector lists and browser tabs.
			"/favicon.ico": { GET: () => icon(FAVICON_ICO, "image/x-icon") },
			"/favicon.svg": { GET: () => icon(FAVICON_SVG, "image/svg+xml") },
			"/apple-touch-icon.png": {
				GET: () => icon(APPLE_TOUCH_ICON, "image/png"),
			},
			"/tab": (req, srv) => handleTab(req, srv),
			"/.well-known/oauth-authorization-server": {
				GET: () => auth.metadata(),
				OPTIONS: () => auth.preflight("GET"),
			},
			"/.well-known/oauth-protected-resource/s/:app/mcp": {
				GET: (req) => auth.protectedResource(req.params.app),
				OPTIONS: () => auth.preflight("GET"),
			},
			"/authorize": {
				GET: (req, srv) => auth.authorize(req, ipOf(req, srv)),
				POST: (req, srv) => auth.authorizeSubmit(req, ipOf(req, srv)),
			},
			"/authorize/callback": {
				// One callback for every flow: a browser's sign-in has a `state`
				// of its own form (DEC-231); everything else is identity binding's.
				GET: (req, srv) =>
					signIn !== undefined &&
					BrowserSignIn.owns(new URL(req.url).searchParams.get("state"))
						? signIn.callback(req, ipOf(req, srv))
						: auth.authorizeCallback(req, ipOf(req, srv)),
			},
			"/signin": {
				GET: (req, srv) =>
					signIn === undefined
						? new Response("Not found", { status: 404 })
						: signIn.visit(req, ipOf(req, srv)),
				POST: (req, srv) =>
					signIn === undefined
						? new Response("Not found", { status: 404 })
						: signIn.proceed(req, ipOf(req, srv)),
			},
			"/authorize.css": { GET: () => auth.stylesheet() },
			"/token": {
				POST: (req, srv) => auth.token(req, ipOf(req, srv)),
				OPTIONS: () => auth.preflight("POST"),
				GET: postOnly,
			},
			"/revoke": {
				POST: (req, srv) => auth.revoke(req, ipOf(req, srv)),
				OPTIONS: () => auth.preflight("POST"),
				GET: postOnly,
			},
			"/s/:app/mcp": {
				POST: (req, srv) => {
					const app = req.params.app;
					if (!isAppId(app)) return new Response("Not found", { status: 404 });
					return handleMcp(req, srv, app);
				},
				OPTIONS: (req) => preflight(req),
				GET: methodNotAllowed,
				DELETE: methodNotAllowed,
				PUT: methodNotAllowed,
				PATCH: methodNotAllowed,
			},
		}),
		fetch: () => withCommonHeaders(new Response("Not found", { status: 404 })),
		// A handler that throws: one JSON log line with the error's name only
		// (DEC-047), not Bun's own output with message and stack (RQ 20).
		error(error) {
			logger.error("http.handler_error", { ...errorFields(error) });
			return withCommonHeaders(
				new Response("Internal error", {
					status: 500,
					headers: { "content-type": "text/plain; charset=utf-8" },
				}),
			);
		},
		websocket: {
			data: {} as WsData,
			maxPayloadLength: largest * FRAME_HEADROOM,
			backpressureLimit: config.backpressureLimitBytes,
			closeOnBackpressureLimit: false,
			idleTimeout: 120,
			sendPings: true,
			perMessageDeflate: false,
			open(ws: ServerWebSocket<WsData>) {
				const session = new TabSession(
					ws,
					ws.data.ip,
					ws.data.origin,
					ws.data.site,
					host,
				);
				ws.data.session = session;
				allSessions.add(session);
				sessionIpKeys.set(session, ws.data.ipKeys);
			},
			message(ws: ServerWebSocket<WsData>, message: string | Buffer) {
				ws.data.session?.handleFrame(
					typeof message === "string" ? message : new Uint8Array(message),
				);
			},
			close(ws: ServerWebSocket<WsData>, code: number) {
				ws.data.session?.closed(code);
			},
		},
	});

	let stopping: Promise<void> | undefined;
	/** Set at once by `stop()`, before the sessions end (their requests read it). */
	let closing = false;
	const port = server.port ?? config.port;
	if (publicUrl === "") publicUrl = developmentUrl(config.host, port);

	/** A `sweepExpiredGrants` is running. */
	let sweepingGrants = false;
	const sweep = setInterval(() => {
		auth.sweep();
		signIn?.sweep(Date.now());
		sweepRevocations(Date.now());
		// The figures to size TAB_MCP_MAX_SESSIONS by before refusals start
		// (RQ 6), every sweep (10 minutes by default).
		logger.info("relay.stats", {
			sessions: allSessions.size,
			maxSessions: config.maxSessions,
			waitingRequests: waitingCount,
			pendingAuthorizations: auth.pendingCount,
			...(signIn === undefined ? {} : { signIns: signIn.flowCount }),
		});
		// Inside a promise chain, so a store that throws synchronously is a
		// logged failure, not an uncaught exception in the timer (RQ 10).
		Promise.resolve()
			.then(() => store.deleteExpired(Date.now()))
			.then((n) => {
				if (n > 0) logger.debug("store.swept", { deleted: n });
			})
			.catch((error: unknown) =>
				logger.error("store.error", {
					op: "deleteExpired",
					...errorFields(error),
				}),
			);
		// The pages hear of their expired grants (one run at a time).
		if (!sweepingGrants) {
			sweepingGrants = true;
			sweepExpiredGrants()
				.then(() => signIn?.sweepGroupGrants(Date.now()))
				.catch((error: unknown) =>
					logger.error("store.error", {
						op: "listGrants",
						...errorFields(error),
					}),
				)
				.finally(() => {
					sweepingGrants = false;
				});
		}
	}, config.sweepIntervalMs);

	const siteCount =
		config.allowedOrigins === "*"
			? "*"
			: config.allowedOrigins.length + config.sites.length;
	if (config.allowedOrigins === "*") {
		logger.warn("relay.open_relay", {
			message:
				"TAB_MCP_ALLOWED_ORIGINS=* lets any website open tab sessions on this relay",
		});
	} else if (siteCount === 0) {
		logger.warn("relay.no_origins", {
			message:
				"TAB_MCP_ALLOWED_ORIGINS and TAB_MCP_SITES are empty: no page can connect",
		});
	} else if (config.allowedOrigins.includes(ANY_FIREFOX_EXTENSION)) {
		logger.info("relay.firefox_extensions", {
			message: `${ANY_FIREFOX_EXTENSION} lets any Firefox extension's pages open tab sessions on this relay (paired by code)`,
		});
	}
	logger.info("relay.start", {
		version: VERSION,
		url: publicUrl,
		port,
		store: ownsStore ? config.store : "custom",
		origins: siteCount,
	});

	return {
		url: publicUrl,
		port,
		config,
		addressFor: (app) => `${publicUrl}/s/${app}/mcp`,
		pagesOf: (app) =>
			[...sessions].flatMap(([id, s]) =>
				s.ready && s.app === app ? [id] : [],
			),
		get sessionCount() {
			return allSessions.size;
		},
		stop() {
			closing = true;
			stopping ??= (async () => {
				clearInterval(sweep);
				for (const set of [...waiters.values()]) {
					for (const wake of [...set]) wake(undefined);
				}
				signIn?.wakeAll();
				for (const listen of [...followed]) listen.client.tabGone();
				for (const session of [...allSessions]) {
					session.end(
						CloseCode.shuttingDown,
						"relay shutting down",
						"shutdown",
					);
				}
				await Bun.sleep(20); // let close frames leave
				await server.stop(true);
				if (ownsStore) await store.close?.();
				logger.info("relay.stop", {});
			})();
			return stopping;
		},
	};
}
