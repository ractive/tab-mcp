/**
 * The tab↔relay protocol, version 1 (`tab-mcp.v1`).
 *
 * One WebSocket per tab session; text frames with one JSON object each. The
 * normative description is `docs/protocol.md`.
 */

import {
	isAppId,
	isAppName,
	MAX_APP_ID,
	MAX_APP_NAME,
	type PairingKind,
} from "./config.ts";
import { MAX_JWT_BYTES } from "./jwt.ts";
import { MAX_EMAIL } from "./signin/email.ts";

export const SUBPROTOCOL = "tab-mcp.v1";

/**
 * The capability a tab names in `hello.capabilities` to get the sign-in
 * and group messages (DEC-231). A session that does not name it (nor
 * `signin.v2`) gets none of them, and its `signin.*` and `member.*` messages
 * are unknown types, as before.
 */
export const SIGN_IN_CAPABILITY = "signin.v1";

/**
 * The second form of the sign-in messages (DEC-239): a group is a verified
 * e-mail address. A session that names it gets `signin.choose` (and may
 * send `signin.pick`), `group.members[].provider` and `signin.ended`
 * `rekeyed`; one that names only `signin.v1` signs in with the provider's
 * primary address and gets none of them.
 */
export const SIGN_IN_V2_CAPABILITY = "signin.v2";

/**
 * `hello.capabilities`: the tab shows and changes the names its user gives
 * the connected AI apps. Only a session that names it gets `label` and
 * `browser` in its grants, `session.grantNames`, and may send `grant.rename`
 * and `group.grant.rename`; any other gets the grants as before.
 */
export const GRANT_NAMES_CAPABILITY = "grant.names";

/** The longest e-mail address in `signin.choose` and `signin.pick` (defined in `signin/email.ts`). */
export { MAX_EMAIL };

/**
 * Most addresses in one `signin.choose`: the GitHub provider reads at most
 * this many of the account's addresses (one page of `GET /user/emails`).
 */
export const MAX_CHOICES = 100;

/** Most capabilities in one `hello`; each is 1-32 of `a-z`, `0-9`, `.`, `-`. */
export const MAX_CAPABILITIES = 16;
const CAPABILITY = /^[a-z0-9][a-z0-9.-]{0,31}$/;

/** The longest member label (as an app name). */
export const MAX_LABEL: number = MAX_APP_NAME;

/** The only MCP revision the relay serves (DEC-033). */
export const MCP_PROTOCOL_VERSION = "2026-07-28";

/** `_meta` key that carries the protocol version in every 2026-07-28 request. */
export const PROTOCOL_VERSION_META_KEY =
	"io.modelcontextprotocol/protocolVersion";

export const CloseCode = {
	normal: 1000,
	policyViolation: 1008,
	tooLarge: 1009,
	sessionExpired: 4001,
	idleTimeout: 4002,
	heartbeatLost: 4003,
	shuttingDown: 4004,
	replaced: 4005,
	/** The tab sent more control messages than its budget (`rate_limited`). */
	rateLimited: 4008,
} as const;

export type ByeReason = "replaced" | "expired" | "idle" | "shutdown" | "user";

export interface Limits {
	maxMessageBytes: number;
	maxBodyBytes: number;
	requestTimeoutMs: number;
	idleTimeoutMs: number;
	heartbeatMs: number;
	keepAliveMs: number;
	maxConcurrentRequests: number;
}

/** Who is calling, as the tab sees it (passed to the MCP handler as `authInfo`). */
export interface GrantRef {
	grantId: string;
	clientId: string;
	scopes: string[];
}

/** A connected AI app as listed to the tab. */
export interface GrantInfo {
	grantId: string;
	client: { id: string; name: string; host: string };
	createdAt: string;
	/** `grant.names` only: the name a user gave the app; absent, none. */
	label?: string;
	/**
	 * `grant.names` only: the browser and system the app was connected with
	 * ("Firefox on macOS"), as its User-Agent said. A hint: nothing checks it.
	 */
	browser?: string;
	/**
	 * `signin.v2` only, in `group.grants` (iteration 55): an auto-connect
	 * grant, made through the group's trust of this issuer. Its
	 * `group.grant.revoke` removes the trust ("Stop auto-connect").
	 */
	autoConnect?: { issuer: string; name: string };
}

/** The longest issuer URL in `trust.add` and `trust.remove` (iteration 55). */
export const MAX_ISSUER = 2048;

/**
 * What the relay offers for auto-connect (iteration 55), in
 * `session.signIn.autoConnect`: the operator's issuers, offered with
 * "Allow", and the kinds a user may add, with an example URL.
 */
export interface AutoConnectOffer {
	operator: { issuer: string; name: string }[];
	user: { name: string; example: string }[];
}

/** One trust of a group, in `group.autoConnect.trusts`. */
export interface TrustInfo {
	issuer: string;
	/** The operator's name for it, or its kind ("Claude"). */
	name: string;
	addedAt: string;
	/** The member that added it. */
	addedBy: string;
}

/** `group.autoConnect` (`signin.v2` sessions on a relay with auto-connect). */
export interface GroupAutoConnect {
	/**
	 * A member signed in during the last 30 days: auto-connect works only
	 * then (the address was verified recently).
	 */
	fresh: boolean;
	trusts: TrustInfo[];
	maxTrusts: number;
}

// Relay → tab

export interface SessionMessage {
	type: "session";
	sessionId: string;
	address: string;
	origin: string;
	/** The name `/authorize` shows: the site's configured name, else the page's. */
	appName?: string;
	/** How AI apps pair with this page: `code` or `oidc` (DEC-079). */
	pairing: PairingKind;
	expiresAt: string;
	limits: Limits;
	grants: GrantInfo[];
	/**
	 * `grant.names` only: the AI apps can be renamed here (`grant.rename`,
	 * `group.grant.rename`). Absent where the token store keeps no names.
	 */
	grantNames?: true;
	/**
	 * The providers this browser can sign in with (DEC-231): only to a session
	 * that named `signin.v1` and whose app may sign in.
	 */
	signIn?: {
		providers: { id: string; name: string }[];
		/** This browser's member id, while it is signed in (a `group` message follows). */
		member?: string;
		/**
		 * No `member` because the relay could not read this browser's sign-in
		 * (a store failure): it may still be signed in. Without `member` and
		 * `unknown`, it is not signed in.
		 */
		unknown?: true;
		/**
		 * `signin.v2` only (iteration 55): the relay offers auto-connect.
		 * Absent: no auto-connect here.
		 */
		autoConnect?: AutoConnectOffer;
		/**
		 * `signin.v2` only (DEC-239): this browser signed in before groups
		 * were e-mail addresses, so its group is its account's (as `group`'s
		 * `legacy`). It stays signed in; a sign-in again joins the group of
		 * the account's e-mail address.
		 */
		legacy?: true;
	};
}
/** The URL to open for a sign-in, in a normal tab; single use. */
export interface SignInUrlMessage {
	type: "signin.url";
	provider: string;
	url: string;
	expiresAt: string;
}
/**
 * `signin.v2` only (DEC-239): the account has several verified addresses
 * (GitHub), and the user chooses which one is theirs here. Nothing is bound
 * yet: the extension answers `signin.pick` with one of `emails` before
 * `expiresAt` (2 minutes).
 */
export interface SignInChooseMessage {
	type: "signin.choose";
	provider: string;
	/** The verified addresses, the provider's primary first. Not kept by the relay. */
	emails: string[];
	expiresAt: string;
}
/** The browser is signed in and a member of the group of its verified address. */
export interface SignInDoneMessage {
	type: "signin.done";
	provider: string;
	/** "Signed in as …": the verified e-mail address (DEC-239). Not kept by the relay. */
	displayName: string;
	/**
	 * Microsoft only: a personal account (the consumer tenant) or a work or
	 * school one. The same address can name one of each, and both show it.
	 */
	kind?: "personal" | "work";
	/** This browser's member id in the group. */
	member: string;
}
export type SignInFailure =
	| "not_offered"
	| "bad_redirect"
	| "rate_limited"
	| "busy"
	| "provider_unavailable"
	| "code_refused"
	| "group_full"
	| "store_unavailable";
/**
 * Why a sign-in came back without a completion code: the reason in the
 * redirect URL (`signin_error`), which only the extension sees.
 */
export type SignInRedirectError =
	| "provider_error"
	/** Microsoft: the account's organisation must approve the relay first (DEC-232). */
	| "admin_approval"
	| "unchecked"
	| "session_gone"
	| "cancelled"
	/** The provider vouched for no e-mail address of the account (DEC-239). */
	| "no_verified_email";
export interface SignInFailedMessage {
	type: "signin.failed";
	provider?: string;
	reason: SignInFailure;
	message: string;
}
/**
 * The browser's sign-in ended: signed out here, removed by a member, 90 days
 * over, or (`signin.v2` only) the relay's groups were rekeyed: groups became
 * e-mail addresses (schema 9), or the relay's hash key changed (DEC-239).
 */
export interface SignInEndedMessage {
	type: "signin.ended";
	reason: "signed_out" | "removed" | "expired" | "rekeyed";
}
export interface GroupMember {
	id: string;
	label: string;
	online: boolean;
	/** When the member signed in. */
	signedInAt: string;
	/** `signin.v2` only: the provider the member signed in with (DEC-239). */
	provider?: string;
}
/**
 * The group's pinned tab (DEC-232): a member and the id of a tab in it, as
 * its `list_tabs` gives it. Calls without a `tab` argument go to it; with
 * nothing pinned, to the tab in front of the browser whose window had the
 * focus last.
 */
export interface GroupPin {
	member: string;
	tab: string;
}
/** The group's state, to every member when it changes and when a member connects. */
export interface GroupMessage {
	type: "group";
	provider: string;
	/** This browser's member id. */
	self: string;
	/** When this browser's sign-in ends unless it signs in again. */
	expiresAt: string;
	maxMembers: number;
	/** Every member, oldest first, this browser included. */
	members: GroupMember[];
	/** The pinned tab, while one is: calls without a `tab` argument go to it (DEC-232). */
	pin?: GroupPin;
	/**
	 * Nothing pinned: the member calls without `tab` go to now (its window had
	 * the focus last, or it is the one online longest ago … see protocol.md).
	 */
	focus?: string;
	/** The AI apps connected to the whole group (group grants), oldest first. */
	grants: GrantInfo[];
	/**
	 * `signin.v2` only (DEC-239): the group is an account's group of before
	 * groups were e-mail addresses. It works as before; the next sign-in
	 * with that account, from any browser, moves it into the address's group
	 * (the next `group` message has no `legacy`).
	 */
	legacy?: true;
	/** `signin.v2` only, on a relay with auto-connect (iteration 55): the group's trusts. */
	autoConnect?: GroupAutoConnect;
}
/** Why `trust.add` was refused (iteration 55). */
export type TrustFailure =
	| "legacy"
	| "not_allowed"
	| "not_found"
	| "unavailable"
	| "rate_limited"
	| "full"
	| "store_unavailable";
/**
 * `trust.add` was refused: this browser's sign-in is one of before groups
 * were e-mail addresses (`legacy`, DEC-239: sign in again first), the
 * issuer is not one this relay accepts (`not_allowed`), no issuer answers at that URL (`not_found`: no discovery
 * document naming it, or no keys), it cannot be reached now
 * (`unavailable`), the group added too many at once (`rate_limited`), the
 * group has its 8 trusts (`full`), or the store failed.
 */
export interface TrustFailedMessage {
	type: "trust.failed";
	issuer: string;
	reason: TrustFailure;
	message: string;
}
export interface PingMessage {
	type: "ping";
	t: number;
}
export interface ByeMessage {
	type: "bye";
	reason: string;
}
export interface HttpRequestMessage {
	type: "http.request";
	id: string;
	method: string;
	path: string;
	headers: Record<string, string>;
	body: string;
	grant: GrantRef;
}
export interface HttpCancelMessage {
	type: "http.cancel";
	id: string;
	reason: "client_closed" | "timeout" | "error";
}
export interface PairingCodeMessage {
	type: "pairing.code";
	code: string;
	expiresAt: string;
	/**
	 * Why this code comes: `start` (the dialog opened), `used` (the last one
	 * was entered), `expired`.
	 */
	reason: "start" | "used" | "expired";
}
/**
 * With identity binding (`oidc`), the answer to each `pairing.start`: a
 * sign-in pairs this page until `expiresAt` (the relay's clock), that is for
 * `expiresInMs` from now, and after it only once the page sends
 * `pairing.start` again (DEC-202). A page counts `expiresInMs` on its own
 * clock, which may differ from the relay's. From relays after 0.12.1; older
 * libraries ignore it.
 */
export interface PairingOpenMessage {
	type: "pairing.open";
	expiresAt: string;
	expiresInMs: number;
}
/**
 * A grant was made for this address, or changed (`grant.names` only: it was
 * renamed): it takes the place of the one with its id.
 */
export interface GrantAddedMessage {
	type: "grant.added";
	grant: GrantInfo;
}
export interface GrantRemovedMessage {
	type: "grant.removed";
	grantId: string;
	reason: "revoked" | "reuse_detected" | "expired";
}
/** The page's identity assertion was accepted (DEC-076). */
export interface IdentityBoundMessage {
	type: "identity.bound";
	/** The `round` of the `identity` this answers, echoed when it had one. */
	round?: number;
}
export interface ErrorMessage {
	type: "error";
	code: ErrorCode;
	message: string;
	id?: string;
	/** On `identity_refused`: the `round` of the `identity` it answers, if it had one. */
	round?: number;
	/**
	 * The page's message this error answers, on `unknown_id` and
	 * `store_unavailable` for a revocation or a sign-out (since relay 0.10.2),
	 * so that a page with several of them pending settles the right one.
	 */
	for?: ErrorAnswers;
	/** With `for: "grant.revoke"` or another message about one grant: its grant. */
	grantId?: string;
	/** With `for: "member.rename"` or `"member.remove"`: the member of that message. */
	member?: string;
	/** With `for: "trust.add"` or `"trust.remove"`: the issuer of that message. */
	issuer?: string;
}
/** The page's messages an `error` can name in `for`. */
export type ErrorAnswers =
	| "grant.revoke"
	| "grants.revokeAll"
	| "identity.logout"
	| "signin.out"
	| "member.rename"
	| "member.remove"
	| "group.unpin"
	| "group.pin"
	| "group.grant.revoke"
	| "grant.rename"
	| "group.grant.rename"
	| "trust.add"
	| "trust.remove";
export type RelayMessage =
	| SessionMessage
	| PingMessage
	| ByeMessage
	| HttpRequestMessage
	| HttpCancelMessage
	| PairingCodeMessage
	| PairingOpenMessage
	| GrantAddedMessage
	| GrantRemovedMessage
	| IdentityBoundMessage
	| SignInUrlMessage
	| SignInChooseMessage
	| SignInDoneMessage
	| SignInFailedMessage
	| SignInEndedMessage
	| GroupMessage
	| TrustFailedMessage
	| ErrorMessage;

export type ErrorCode =
	| "bad_message"
	| "unknown_type"
	| "unknown_id"
	| "too_large"
	| "rate_limited"
	| "identity_refused"
	| "store_unavailable"
	/** The page's origin may not serve the app it named (DEC-197). */
	| "app_not_allowed";

// Tab → relay

export interface HelloMessage {
	type: "hello";
	library: { name: string; version: string };
	/**
	 * The app: `id` is the `<app>` of its address `/s/<app>/mcp` (DEC-196);
	 * `name` is a self-declared name for people (DEC-045), unverified.
	 */
	app: { id: string; name?: string };
	secret: string;
	/**
	 * Revoke every grant of the address as the session claims it, before the
	 * `session` answer (which then lists none): a page taking its address back
	 * from whoever took it over (DEC-095).
	 */
	revokeAll?: boolean;
	/** What the tab understands beyond the base protocol, e.g. `signin.v1` (DEC-231). */
	capabilities?: string[];
}
/** Start a sign-in with a provider (DEC-231); answered with `signin.url` or `signin.failed`. */
export interface SignInStartMessage {
	type: "signin.start";
	provider: string;
	/** The extension's own sign-in page, exactly `<the session's origin>/signin.html`: where the relay sends the tab at the end. */
	redirectUrl: string;
	/** The member's label in the group, e.g. "Chrome on macOS". */
	label?: string;
}
/** Hand back the completion code of the redirect URL: only then is the browser bound. */
export interface SignInCompleteMessage {
	type: "signin.complete";
	code: string;
}
/** `signin.v2` only: the address chosen after `signin.choose`. */
export interface SignInPickMessage {
	type: "signin.pick";
	email: string;
}
export interface SignInOutMessage {
	type: "signin.out";
}
export interface MemberRenameMessage {
	type: "member.rename";
	member: string;
	label: string;
}
export interface MemberRemoveMessage {
	type: "member.remove";
	member: string;
}
/** Pin a tab of this browser for the group (the user's "Pin"); every member then gets `group`. */
export interface GroupPinMessage {
	type: "group.pin";
	/** The tab's id as this browser's `list_tabs` gives it (decimal). */
	tab: string;
}
/** Unpin the group's tab, in whichever browser it is (DEC-232); every member then gets `group`. */
export interface GroupUnpinMessage {
	type: "group.unpin";
}
/** Disconnect one AI app from the whole group. */
export interface GroupGrantRevokeMessage {
	type: "group.grant.revoke";
	grantId: string;
}
/**
 * `grant.names` only: name an AI app of this address (`grant.rename`,
 * answered by `grant.added`) or of the whole group (`group.grant.rename`,
 * answered by `group` to every member). An empty `label` takes the name away.
 */
export interface GrantRenameMessage {
	type: "grant.rename" | "group.grant.rename";
	grantId: string;
	label: string;
}
/**
 * `signin.v2` only (iteration 55): allow auto-connect from an issuer for the
 * whole group. Answered by `group` to every member, or `trust.failed`.
 */
export interface TrustAddMessage {
	type: "trust.add";
	issuer: string;
}
/**
 * `signin.v2` only (iteration 55): stop auto-connect from an issuer; its
 * grants end at once. Answered by `group` to every member.
 */
export interface TrustRemoveMessage {
	type: "trust.remove";
	issuer: string;
}
/** A window of this browser gained the focus (while nothing is pinned); no URL, no title. */
export interface FocusMessage {
	type: "focus";
}
export interface PongMessage {
	type: "pong";
	t: number;
}
export interface HttpResponseMessage {
	type: "http.response";
	id: string;
	status: number;
	headers: Record<string, string>;
	body: string;
}
export interface HttpResponseStartMessage {
	type: "http.response.start";
	id: string;
	status: number;
	headers: Record<string, string>;
}
export interface HttpResponseChunkMessage {
	type: "http.response.chunk";
	id: string;
	data: string;
}
export interface HttpResponseEndMessage {
	type: "http.response.end";
	id: string;
}
export interface TabErrorMessage {
	type: "error";
	code: string;
	message: string;
	id?: string;
}
export interface PairingStartMessage {
	type: "pairing.start";
}
export interface PairingStopMessage {
	type: "pairing.stop";
}
export interface GrantRevokeMessage {
	type: "grant.revoke";
	grantId: string;
}
export interface GrantsRevokeAllMessage {
	type: "grants.revokeAll";
}
/** The web app's signed statement of who the page's user is (DEC-076). */
export interface IdentityMessage {
	type: "identity";
	assertion: string;
	/** The page's number for this assertion, echoed in the answer (a lost answer cannot be mistaken for a later one). */
	round?: number;
}
/** The page's user signed out: end every AI connection (DEC-078). */
export interface IdentityLogoutMessage {
	type: "identity.logout";
}
export type TabMessage =
	| HelloMessage
	| PairingStartMessage
	| PairingStopMessage
	| GrantRevokeMessage
	| GrantsRevokeAllMessage
	| IdentityMessage
	| IdentityLogoutMessage
	| SignInStartMessage
	| SignInCompleteMessage
	| SignInPickMessage
	| SignInOutMessage
	| MemberRenameMessage
	| MemberRemoveMessage
	| GroupUnpinMessage
	| GroupPinMessage
	| GroupGrantRevokeMessage
	| GrantRenameMessage
	| TrustAddMessage
	| TrustRemoveMessage
	| FocusMessage
	| PongMessage
	| ByeMessage
	| HttpResponseMessage
	| HttpResponseStartMessage
	| HttpResponseChunkMessage
	| HttpResponseEndMessage
	| TabErrorMessage;

/** Result of parsing one frame from the tab. */
export type ParseResult =
	| { ok: true; message: TabMessage }
	/** A well-formed message of a type this relay does not know. */
	| { ok: true; unknown: true; type: string; id?: string }
	| { ok: false; error: string; id?: string };

const MAX_NAME = 200;
const MAX_ID = 128;
const MAX_HEADER_COUNT = 32;
const MAX_HEADER_VALUE = 8192;

/**
 * RFC 9110 §5.5 field value: visible ASCII, obs-text (0x80-0xFF), space and
 * tab; no other control characters (CR, LF, NUL, DEL, …) and nothing beyond
 * 0xFF, which `Headers` would reject.
 */
const FIELD_VALUE = /^[\t\x20-\x7E\x80-\xFF]*$/;

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isString(v: unknown, max: number): v is string {
	return typeof v === "string" && v.length <= max;
}

function isId(v: unknown): v is string {
	return typeof v === "string" && v.length > 0 && v.length <= MAX_ID;
}

function isStatus(v: unknown): v is number {
	return typeof v === "number" && Number.isInteger(v) && v >= 200 && v <= 599;
}

function isHeaders(v: unknown): v is Record<string, string> {
	if (!isObject(v)) return false;
	const entries = Object.entries(v);
	if (entries.length > MAX_HEADER_COUNT) return false;
	return entries.every(
		([k, val]) =>
			/^[a-z0-9-]{1,64}$/.test(k) &&
			isString(val, MAX_HEADER_VALUE) &&
			FIELD_VALUE.test(val),
	);
}

function idOf(v: Json): string | undefined {
	return isId(v["id"]) ? v["id"] : undefined;
}

export interface ParseOptions {
	/**
	 * The session offers sign-in (DEC-231): `signin.*`, `member.*`, `group.*`
	 * and `focus` are messages. Otherwise they are unknown types, as for a
	 * relay without them.
	 */
	signIn?: boolean;
	/**
	 * The session named `signin.v2` (DEC-239): `signin.pick`, `trust.add` and
	 * `trust.remove` are messages.
	 */
	signInV2?: boolean;
	/**
	 * The session was told `grantNames`: `grant.rename` is a message, and
	 * with `signIn` `group.grant.rename`.
	 */
	grantNames?: boolean;
}

/** The sign-in messages, known only to a session that offers sign-in. */
const SIGN_IN_TYPES: ReadonlySet<string> = new Set([
	"signin.start",
	"signin.complete",
	"signin.out",
	"member.rename",
	"member.remove",
	"group.unpin",
	"group.pin",
	"group.grant.revoke",
	"group.grant.rename",
	"focus",
]);

/** The messages of `signin.v2` only (DEC-239). */
const SIGN_IN_V2_TYPES: ReadonlySet<string> = new Set([
	"signin.pick",
	"trust.add",
	"trust.remove",
]);

/** A tab id as a browser's `list_tabs` gives it (DEC-230): 1-15 decimal digits. */
export const TAB_ID: RegExp = /^\d{1,15}$/;

/** A label as sent: 1-64 characters without control characters (cleaned later). */
function isLabel(v: unknown): v is string {
	return isAppName(v) && v.length <= MAX_LABEL;
}

/**
 * Parse and validate one text frame from the tab. Hand-written on purpose: the
 * relay has no schema library (DEC-014).
 */
export function parseTabMessage(
	text: string,
	options: ParseOptions = {},
): ParseResult {
	let v: unknown;
	try {
		v = JSON.parse(text);
	} catch {
		return { ok: false, error: "not JSON" };
	}
	if (!isObject(v)) return { ok: false, error: "not a JSON object" };
	const type = v["type"];
	if (typeof type !== "string" || type.length === 0 || type.length > 64) {
		return { ok: false, error: "missing type" };
	}
	const id = idOf(v);
	const bad = (error: string): ParseResult =>
		id === undefined ? { ok: false, error } : { ok: false, error, id };
	if (
		((type === "grant.rename" || type === "group.grant.rename") &&
			options.grantNames !== true) ||
		(SIGN_IN_TYPES.has(type) && options.signIn !== true) ||
		(SIGN_IN_V2_TYPES.has(type) &&
			(options.signIn !== true || options.signInV2 !== true))
	) {
		return id === undefined
			? { ok: true, unknown: true, type }
			: { ok: true, unknown: true, type, id };
	}

	switch (type) {
		case "hello": {
			const library = v["library"];
			if (
				!isObject(library) ||
				!isString(library["name"], MAX_NAME) ||
				!isString(library["version"], MAX_NAME)
			) {
				return bad("hello.library must be {name, version}");
			}
			if (typeof v["secret"] !== "string") return bad("hello.secret missing");
			const app = v["app"];
			if (!isObject(app) || !isAppId(app["id"])) {
				return bad(
					`hello.app.id must be 1-${MAX_APP_ID} characters of a-z, 0-9 and - (tab-mcp-client 0.17 or later sends it)`,
				);
			}
			if (app["name"] !== undefined && !isAppName(app["name"])) {
				return bad(`hello.app.name must be 1-${MAX_APP_NAME} characters`);
			}
			const revokeAll = v["revokeAll"];
			if (revokeAll !== undefined && typeof revokeAll !== "boolean") {
				return bad("hello.revokeAll must be a boolean");
			}
			const capabilities = v["capabilities"];
			if (
				capabilities !== undefined &&
				!(
					Array.isArray(capabilities) &&
					capabilities.length <= MAX_CAPABILITIES &&
					capabilities.every((c) => typeof c === "string" && CAPABILITY.test(c))
				)
			) {
				return bad(
					`hello.capabilities must be a list of at most ${MAX_CAPABILITIES} names of 1-32 characters of a-z, 0-9, . and -`,
				);
			}
			const hello: HelloMessage = {
				type,
				library: { name: library["name"], version: library["version"] },
				secret: v["secret"],
				app: { id: app["id"] },
			};
			if (isAppName(app["name"])) hello.app.name = app["name"];
			if (revokeAll === true) hello.revokeAll = true;
			if (capabilities !== undefined) {
				hello.capabilities = [...(capabilities as string[])];
			}
			return { ok: true, message: hello };
		}
		case "signin.start": {
			const provider = v["provider"];
			if (!isString(provider, 32) || provider === "") {
				return bad("signin.start.provider missing");
			}
			const redirectUrl = v["redirectUrl"];
			if (!isString(redirectUrl, 256) || redirectUrl === "") {
				return bad("signin.start.redirectUrl missing");
			}
			const label = v["label"];
			if (label !== undefined && !isLabel(label)) {
				return bad(`signin.start.label must be 1-${MAX_LABEL} characters`);
			}
			return {
				ok: true,
				message:
					label === undefined
						? { type, provider, redirectUrl }
						: { type, provider, redirectUrl, label },
			};
		}
		case "signin.complete": {
			const code = v["code"];
			if (!isString(code, MAX_ID) || code === "") {
				return bad("signin.complete.code missing");
			}
			return { ok: true, message: { type, code } };
		}
		case "signin.pick": {
			const email = v["email"];
			if (!isString(email, MAX_EMAIL) || email === "") {
				return bad(`signin.pick.email must be 1-${MAX_EMAIL} characters`);
			}
			return { ok: true, message: { type, email } };
		}
		case "signin.out":
			return { ok: true, message: { type } };
		case "member.rename": {
			const member = v["member"];
			const label = v["label"];
			if (!isId(member)) return bad("member.rename.member missing");
			if (!isLabel(label)) {
				return bad(`member.rename.label must be 1-${MAX_LABEL} characters`);
			}
			return { ok: true, message: { type, member, label } };
		}
		case "member.remove": {
			const member = v["member"];
			if (!isId(member)) return bad("member.remove.member missing");
			return { ok: true, message: { type, member } };
		}
		case "group.unpin":
			return { ok: true, message: { type } };
		case "group.pin": {
			const tab = v["tab"];
			if (typeof tab !== "string" || !TAB_ID.test(tab)) {
				return bad("group.pin.tab must be a tab id of 1-15 digits");
			}
			return { ok: true, message: { type, tab } };
		}
		case "group.grant.revoke": {
			const grantId = v["grantId"];
			if (!isId(grantId)) return bad("group.grant.revoke.grantId missing");
			return { ok: true, message: { type, grantId } };
		}
		case "grant.rename":
		case "group.grant.rename": {
			const { grantId, label } = v;
			if (!isId(grantId)) return bad(`${type}.grantId missing`);
			if (label !== "" && !isLabel(label)) {
				return bad(`${type}.label must be at most ${MAX_LABEL} characters`);
			}
			return { ok: true, message: { type, grantId, label } };
		}
		case "trust.add":
		case "trust.remove": {
			const issuer = v["issuer"];
			if (!isString(issuer, MAX_ISSUER) || issuer === "") {
				return bad(`${type}.issuer must be 1-${MAX_ISSUER} characters`);
			}
			return { ok: true, message: { type, issuer } };
		}
		case "focus":
			return { ok: true, message: { type } };
		case "pong": {
			const t = v["t"];
			if (typeof t !== "number") return bad("pong.t must be a number");
			return { ok: true, message: { type, t } };
		}
		case "bye": {
			const reason = v["reason"];
			return {
				ok: true,
				message: {
					type,
					reason: isString(reason, MAX_NAME) ? reason : "",
				},
			};
		}
		case "http.response": {
			if (id === undefined) return bad("http.response.id missing");
			const { status, headers, body } = v;
			if (!isStatus(status)) return bad("http.response.status invalid");
			if (!isHeaders(headers)) return bad("http.response.headers invalid");
			if (typeof body !== "string") return bad("http.response.body invalid");
			return { ok: true, message: { type, id, status, headers, body } };
		}
		case "http.response.start": {
			if (id === undefined) return bad("http.response.start.id missing");
			const { status, headers } = v;
			if (!isStatus(status)) return bad("http.response.start.status invalid");
			if (!isHeaders(headers))
				return bad("http.response.start.headers invalid");
			return { ok: true, message: { type, id, status, headers } };
		}
		case "http.response.chunk": {
			if (id === undefined) return bad("http.response.chunk.id missing");
			const data = v["data"];
			if (typeof data !== "string")
				return bad("http.response.chunk.data invalid");
			return { ok: true, message: { type, id, data } };
		}
		case "http.response.end": {
			if (id === undefined) return bad("http.response.end.id missing");
			return { ok: true, message: { type, id } };
		}
		case "pairing.start":
		case "pairing.stop":
		case "grants.revokeAll":
		case "identity.logout":
			return { ok: true, message: { type } };
		case "identity": {
			const assertion = v["assertion"];
			if (
				typeof assertion !== "string" ||
				assertion === "" ||
				assertion.length > MAX_JWT_BYTES
			) {
				return bad(
					`identity.assertion must be a JWT of at most ${MAX_JWT_BYTES} bytes`,
				);
			}
			const round = v["round"];
			if (
				round !== undefined &&
				!(Number.isSafeInteger(round) && (round as number) >= 0)
			) {
				return bad("identity.round must be a non-negative integer");
			}
			return round === undefined
				? { ok: true, message: { type, assertion } }
				: { ok: true, message: { type, assertion, round: round as number } };
		}
		case "grant.revoke": {
			const grantId = v["grantId"];
			if (!isId(grantId)) return bad("grant.revoke.grantId missing");
			return { ok: true, message: { type, grantId } };
		}
		case "error": {
			const code = v["code"];
			const message = v["message"];
			if (!isString(code, MAX_NAME)) return bad("error.code invalid");
			const m: TabErrorMessage = {
				type,
				code,
				message: isString(message, 1000) ? message : "",
			};
			if (id !== undefined) m.id = id;
			return { ok: true, message: m };
		}
		default:
			return id === undefined
				? { ok: true, unknown: true, type }
				: { ok: true, unknown: true, type, id };
	}
}
