import {
	addressIdFromSecret,
	isWellFormedSecret,
	shortAddress,
} from "./address.ts";
import {
	appAllowed,
	type RelayConfig,
	type Site,
	type SiteLimits,
} from "./config.ts";
import {
	Exchange,
	type PageGoneReply,
	RelayErrorCode,
	type RpcId,
} from "./exchange.ts";
import {
	cleanGrantLabel,
	grantInfo,
	renameGrant,
	withoutNames,
} from "./grants.ts";
import { errorFields, type Logger } from "./log.ts";
import { displayName, foreignDomain } from "./oauth/cimd.ts";
import {
	type CodeIndex,
	PAIRING_WINDOW_MS,
	PairingCodes,
} from "./oauth/pairing.ts";
import {
	type ByeReason,
	CloseCode,
	type ErrorAnswers,
	type ErrorCode,
	GRANT_NAMES_CAPABILITY,
	type GrantInfo,
	type GrantRef,
	type GrantRenameMessage,
	type Limits,
	parseTabMessage,
	type RelayMessage,
	SIGN_IN_V2_CAPABILITY,
	type TabMessage,
} from "./protocol.ts";
import type { BrowserSignIn, Membership } from "./signin/browser.ts";
import { StoreFailure } from "./store/guard.ts";
import type { TokenStore } from "./store/types.ts";
import { newId } from "./tokens.ts";

/** The part of Bun's `ServerWebSocket` a session uses (a fake in unit tests). */
export interface SocketLike {
	/** Bytes sent, -1 when queued under backpressure, 0 when dropped. */
	send(data: string): number;
	close(code?: number, reason?: string): void;
}

/** What a session needs from its relay. */
export interface SessionHost {
	readonly config: RelayConfig;
	readonly logger: Logger;
	readonly store: TokenStore;
	/** The external origin, e.g. `https://relay.ractive.ch`. */
	publicUrl(): string;
	/** The codes the relay's pages show, each with its session (DEC-196). */
	readonly codes: CodeIndex<TabSession>;
	/** Register a session for its address; returns the session it replaced. */
	claimAddress(session: TabSession): TabSession | undefined;
	/** Called once when a session is over. */
	released(session: TabSession): void;
	/** Called once when a session is ready for MCP requests (DEC-074). */
	ready(session: TabSession): void;
	/** The tab pressed Disconnect for one app; false if the grant is not this address's. */
	revokeGrant(session: TabSession, grantId: string): Promise<boolean>;
	/** The tab revokes every grant of its address ("Disconnect all apps"). */
	revokeAll(session: TabSession, fromHello?: boolean): Promise<void>;
	/** The page proves who its user is (DEC-076); answers the tab itself. */
	bindIdentity(
		session: TabSession,
		assertion: string,
		round?: number,
	): Promise<void>;
	/** The page's user signed out (DEC-078). */
	signOut(session: TabSession): Promise<void>;
	/** Pairing code lifetime (tests shorten it). */
	readonly pairingCodeTtlMs?: number;
	/** How long an open `oidc` dialog counts (tests shorten it). */
	readonly pairingWindowMs?: number;
	/** Browsers' sign-in (DEC-231), when the relay offers it. */
	readonly signIn?: BrowserSignIn;
}

/** One MCP request for the tab: always `POST /mcp` (protocol: tunnelled MCP requests). */
export interface ForwardInput {
	headers: Record<string, string>;
	body: string;
	rpcId: RpcId | undefined;
	isListen: boolean;
	grant: GrantRef;
	extraHeaders: Record<string, string>;
	/** Called once with the finished exchange (for the request log line). */
	onDone: (exchange: Exchange) => void;
	/** The answer when the page goes away mid-request (DEC-074). */
	pageGone?: (waiting: boolean) => PageGoneReply;
}

/** `store_unavailable`'s text when a revocation or sign-out could not be saved. */
export const STORE_UNAVAILABLE_TEXT =
	"the relay cannot change grants right now; try again shortly";

/**
 * The control budget of a session (RS 3, DEC-129): every frame from the tab
 * except `pong` and the `http.response*` answers. A page sends a handful of
 * these when its dialog opens or its user signs in; a flood of them (each
 * `grants.revokeAll` is a store write) ends the session with 4008.
 */
const CONTROL_BURST = 30;
const CONTROL_PER_SECOND = 2;
const UNMETERED_TYPES: ReadonlySet<string> = new Set([
	"pong",
	"http.response",
	"http.response.start",
	"http.response.chunk",
	"http.response.end",
]);

/** The limits announced to the tab (protocol: `session.limits`). */
export function limitsOf(limits: SiteLimits | RelayConfig): Limits {
	return {
		maxMessageBytes: limits.maxMessageBytes,
		maxBodyBytes: limits.maxMessageBytes,
		requestTimeoutMs: limits.requestTimeoutMs,
		idleTimeoutMs: limits.idleTimeoutMs,
		heartbeatMs: limits.heartbeatMs,
		keepAliveMs: limits.keepAliveMs,
		maxConcurrentRequests: limits.maxConcurrentRequests,
	};
}

/**
 * The app name a page claims, as the pairing page and the relay's texts for
 * the model show it (RS 7, DEC-130): cleaned like an AI app's name (bidi,
 * zero-width and other invisible characters removed, `displayName`), and
 * dropped when it is empty then or names a domain that is not the page
 * origin's host, its parent or a subdomain (`foreignDomain`), so
 * "saturnus on https://ractive.ch" cannot stand in front of another origin.
 */
export function pageAppName(
	name: string | undefined,
	origin: string,
): string | undefined {
	if (name === undefined) return undefined;
	const cleaned = displayName(name);
	if (cleaned === "") return undefined;
	let host = "";
	try {
		host = new URL(origin).hostname;
	} catch {
		// no origin: any domain in the name is foreign
	}
	return foreignDomain(cleaned, host) ? undefined : cleaned;
}

/**
 * The request id of a frame too large to parse, from a cheap match at its
 * start (the tab library sends `type` and `id` first); `undefined` if absent.
 */
function frameId(data: string): string | undefined {
	return /"id"\s*:\s*"([^"\\]{1,64})"/.exec(data.slice(0, 256))?.[1];
}

/** One tab's WebSocket session, from open to close. */
export class TabSession {
	readonly sessionId: string = newId("s");
	readonly ip: string;
	readonly origin: string;
	/** The site this session's origin belongs to (DEC-045). */
	readonly site: Site;
	readonly openedAt: number = Date.now();
	/** Set once `hello` was accepted. */
	addressId: string | undefined;
	/** The app the page named in `hello`: the `<app>` of its address (DEC-196). */
	app: string | undefined;
	/** The app name `/authorize` shows: the site's name, else the page's claim. */
	appName: string | undefined;
	/** Pairing codes while the tab's dialog is open (DEC-028). */
	readonly codes: PairingCodes<TabSession>;
	/**
	 * The binding key of the page's user, once an assertion was accepted
	 * (DEC-077); `undefined` while nobody is signed in.
	 */
	get identity(): string | undefined {
		return this.#identity;
	}
	set identity(key: string | undefined) {
		this.#identity = key;
		if (key !== undefined) this.#used = true;
	}
	/**
	 * The last assertion could not be checked (keys or store unavailable): while
	 * nobody is bound, AI apps are told to try again rather than to sign in.
	 */
	identityUnchecked = false;
	/**
	 * The session named `signin.v1` or `signin.v2` in its `hello` and its
	 * app may sign in (DEC-231): only then does it get the sign-in and group
	 * messages.
	 */
	signInOffered = false;
	/**
	 * Sign-in is offered and the session named `signin.v2` (DEC-239): it may
	 * be asked to choose an address, and gets what only that form has.
	 */
	signInV2 = false;
	/** The session named `grant.names`: its grants come with their names. */
	grantNames = false;
	/** It may also change them: the token store keeps names. */
	get renamesGrants(): boolean {
		return this.grantNames && this.#host.store.renameGrant !== undefined;
	}
	/**
	 * The relay could not read this browser's sign-in at its `hello` (a store
	 * failure): `session.signIn.unknown`, so that the extension keeps it.
	 */
	signInUnknown = false;
	/**
	 * The browser's place in its account's group, while it is signed in. A
	 * signed-in browser is of use to its group: it is not closed early as
	 * unpaired (DEC-097).
	 */
	get member(): Membership | undefined {
		return this.#member;
	}
	set member(member: Membership | undefined) {
		this.#member = member;
		if (member !== undefined) this.#used = true;
	}
	#member: Membership | undefined;
	readonly pending: Map<string, Exchange> = new Map();
	/**
	 * The grants the page was told of (`session`, `grant.added`) and not
	 * told removed: the expiry sweep tells it of those that expired.
	 */
	readonly #grantIds = new Set<string>();
	/** The grant of each pending listen stream (a cap per grant). */
	readonly #listenGrants = new Map<string, string>();

	readonly #ws: SocketLike;
	readonly #host: SessionHost;
	#identity: string | undefined;
	/**
	 * The session was of use: it had a grant, started pairing, had its user
	 * signed in or got an MCP request. Until then it is closed after
	 * `unpairedIdleTimeoutMs` instead of `idleTimeoutMs`.
	 */
	#used = false;
	#state: "new" | "hello" | "ready" | "ended" = "new";
	/**
	 * Until when (ms) the "Connect your AI app" dialog counts as open (OIDC
	 * pairing, DEC-079): `PAIRING_WINDOW_MS` after the last `pairing.start`,
	 * 0 once it was stopped (DEC-202).
	 */
	#dialogOpenUntil = 0;
	#identityChain: Promise<void> = Promise.resolve();
	/** Sign-in messages and bindings, one after another (DEC-231). */
	#signInChain: Promise<unknown> = Promise.resolve();
	/** Tokens of the control budget (`CONTROL_BURST`, `CONTROL_PER_SECOND`). */
	#controlTokens = CONTROL_BURST;
	#controlAt = Date.now();
	#lastRequestAt = Date.now();
	#missedPongs = 0;
	#nextRequest = 0;
	#helloTimer: Timer | undefined;
	#heartbeatTimer: Timer | undefined;
	#lifetimeTimer: Timer | undefined;

	constructor(
		ws: SocketLike,
		ip: string,
		origin: string,
		site: Site,
		host: SessionHost,
	) {
		this.#ws = ws;
		this.ip = ip;
		this.origin = origin;
		this.site = site;
		this.#host = host;
		this.codes = new PairingCodes(
			host.codes,
			this,
			(code, expiresAt, reason) => {
				this.send({
					type: "pairing.code",
					code,
					expiresAt: new Date(expiresAt).toISOString(),
					reason,
				});
			},
			host.pairingCodeTtlMs === undefined
				? {}
				: { ttlMs: host.pairingCodeTtlMs },
		);
		this.#helloTimer = setTimeout(() => {
			if (this.#state === "new") {
				this.#protocolError("bad_message", "no hello in time");
			}
		}, host.config.helloTimeoutMs);
	}

	get ready(): boolean {
		return this.#state === "ready";
	}

	/**
	 * Whether the page can be paired now: its "Connect your AI app" dialog
	 * is open and shows a code, or, with identity binding, it was opened (or
	 * continued) less than `PAIRING_WINDOW_MS` ago.
	 */
	get pairingOpen(): boolean {
		return this.site.pairing === "code"
			? this.codes.active
			: Date.now() < this.#dialogOpenUntil;
	}

	/** The limits of this session (its site's). */
	get limits(): SiteLimits {
		return this.site.limits;
	}

	/** Send one message; false if Bun dropped it under backpressure (DEC-021). */
	send(message: RelayMessage): boolean {
		if (this.#state === "ended") return false;
		let sent: number;
		try {
			sent = this.#ws.send(JSON.stringify(message));
		} catch {
			return false;
		}
		if (sent === 0) {
			this.#host.logger.warn("tab.send_dropped", {
				session: this.sessionId,
				type: message.type,
			});
			return false;
		}
		return true;
	}

	/** A frame arrived from the tab. */
	handleFrame(data: string | Uint8Array): void {
		if (this.#state === "ended") return;
		if (typeof data !== "string") {
			this.#protocolError("bad_message", "binary frames are not allowed");
			return;
		}
		// Refused by length before parsing: a page of a site with a small limit
		// must not make the relay parse frames up to the largest site's.
		if (Buffer.byteLength(data) > this.limits.maxMessageBytes) {
			const id = frameId(data);
			this.#sendError("too_large", "message exceeds maxMessageBytes", id);
			const exchange = id === undefined ? undefined : this.pending.get(id);
			exchange?.fail(
				502,
				RelayErrorCode.tooLarge,
				"The page sent a response that is too large.",
				true,
			);
			return;
		}
		const parsed = parseTabMessage(data, {
			signIn: this.signInOffered,
			signInV2: this.signInV2,
			grantNames: this.renamesGrants,
		});
		// Every frame but the answers to pings and requests counts against the
		// control budget; past it the session ends with 4008 (RS 3).
		// `focus` has a budget of its own, which drops instead of ending the
		// session: switching windows quickly is no flood (DEC-232).
		const exempt =
			parsed.ok &&
			!("unknown" in parsed) &&
			(UNMETERED_TYPES.has(parsed.message.type) ||
				parsed.message.type === "focus");
		if (!exempt && !this.#takeControl()) {
			this.#host.logger.warn("tab.rate_limited", { session: this.sessionId });
			this.#sendError("rate_limited", "too many messages");
			this.end(CloseCode.rateLimited, "rate limited");
			return;
		}
		if (!parsed.ok) {
			if (this.#state === "new") {
				this.#protocolError("bad_message", parsed.error);
				return;
			}
			this.#sendError("bad_message", parsed.error, parsed.id);
			// A malformed response must not leave its request hanging.
			const exchange =
				parsed.id === undefined ? undefined : this.pending.get(parsed.id);
			exchange?.fail(
				502,
				RelayErrorCode.badResponse,
				"The page sent an invalid response.",
				true,
			);
			return;
		}
		if ("unknown" in parsed) {
			if (this.#state === "new") {
				this.#protocolError("bad_message", "hello expected");
			} else if (parsed.id !== undefined) {
				this.#sendError(
					"unknown_type",
					`unknown type ${parsed.type}`,
					parsed.id,
				);
			}
			return;
		}
		// One bad frame must never become an unhandled rejection (it would end
		// the process): log it, tell the tab, keep the session.
		this.#handle(parsed.message).catch((error: unknown) => {
			this.#host.logger.error("tab.handler_error", {
				session: this.sessionId,
				type: parsed.message.type,
				...errorFields(error),
			});
			this.#sendError("bad_message", "the relay could not handle this message");
		});
	}

	/**
	 * A revocation the tab asked for failed. A store failure is logged as
	 * `store.error` and the tab is told `store_unavailable`: nothing was wrong
	 * with its message, and it may try again (RQ 5). Anything else goes to
	 * `tab.handler_error` as before.
	 */
	#storeFailed(
		op: string,
		error: unknown,
		about: TabMessage & { type: ErrorAnswers },
	): void {
		if (!(error instanceof StoreFailure)) throw error;
		this.#host.logger.error("store.error", { op, ...errorFields(error) });
		this.refused("store_unavailable", STORE_UNAVAILABLE_TEXT, about);
	}

	/** Take one token of the control budget; false when it is used up. */
	#takeControl(): boolean {
		const now = Date.now();
		// A clock that steps back (a correction) refills nothing, and never
		// takes tokens away: that would end a quiet session with 4008.
		const elapsed = Math.max(0, now - this.#controlAt);
		this.#controlTokens = Math.min(
			CONTROL_BURST,
			this.#controlTokens + (elapsed / 1000) * CONTROL_PER_SECOND,
		);
		this.#controlAt = now;
		if (this.#controlTokens < 1) return false;
		this.#controlTokens -= 1;
		return true;
	}

	async #handle(msg: TabMessage): Promise<void> {
		if (this.#state === "new") {
			if (msg.type !== "hello") {
				this.#protocolError("bad_message", "hello expected");
				return;
			}
			await this.#hello(
				msg.secret,
				msg.library,
				msg.app,
				msg.revokeAll === true,
				msg.capabilities ?? [],
			);
			return;
		}
		if (this.#state === "hello") return; // still answering hello
		switch (msg.type) {
			case "hello":
				this.#sendError("bad_message", "hello was already sent");
				return;
			case "pong":
				this.#missedPongs = 0;
				return;
			case "bye":
				this.end(CloseCode.normal, "bye");
				return;
			case "pairing.start":
				this.#used = true;
				if (this.site.pairing === "code") this.codes.start();
				else {
					// Each start counts anew, never longer (DEC-202).
					const window = this.#host.pairingWindowMs ?? PAIRING_WINDOW_MS;
					this.#dialogOpenUntil = Date.now() + window;
					this.send({
						type: "pairing.open",
						expiresAt: new Date(this.#dialogOpenUntil).toISOString(),
						expiresInMs: window,
					});
				}
				return;
			case "pairing.stop":
				this.codes.stop();
				this.#dialogOpenUntil = 0;
				return;
			case "identity":
				await this.#serialIdentity(() =>
					this.#host.bindIdentity(this, msg.assertion, msg.round),
				);
				return;
			case "identity.logout":
				await this.#serialIdentity(() => this.#host.signOut(this));
				return;
			case "signin.start":
			case "signin.complete":
			case "signin.pick":
			case "signin.out":
			case "member.rename":
			case "member.remove": {
				// Parsed as such only while `signInOffered` (`parseTabMessage`).
				const signIn = this.#host.signIn;
				if (signIn === undefined) return;
				await this.#serialSignIn(() =>
					msg.type === "signin.start"
						? signIn.start(this, msg.provider, msg.redirectUrl, msg.label)
						: msg.type === "signin.complete"
							? signIn.complete(this, msg.code)
							: msg.type === "signin.pick"
								? signIn.pick(this, msg.email)
								: msg.type === "signin.out"
									? signIn.signOut(this)
									: msg.type === "member.rename"
										? signIn.rename(this, msg.member, msg.label)
										: signIn.remove(this, msg.member),
				);
				return;
			}
			case "group.pin":
			case "group.unpin":
			case "group.grant.revoke": {
				// Parsed as such only while `signInOffered` (DEC-232).
				const signIn = this.#host.signIn;
				if (signIn === undefined) return;
				await this.#serialSignIn(() =>
					msg.type === "group.unpin"
						? signIn.unpin(this)
						: msg.type === "group.pin"
							? signIn.pinHere(this, msg.tab)
							: signIn.revokeGroupGrant(this, msg.grantId),
				);
				return;
			}
			case "trust.add":
			case "trust.remove": {
				// Parsed as such only while `signInV2` (iteration 55).
				const signIn = this.#host.signIn;
				if (signIn === undefined) return;
				await this.#serialSignIn(() =>
					msg.type === "trust.add"
						? signIn.addTrust(this, msg.issuer)
						: signIn.removeTrust(this, msg.issuer),
				);
				return;
			}
			case "focus":
				this.#host.signIn?.focus(this);
				return;
			case "grant.revoke":
				try {
					if (!(await this.#host.revokeGrant(this, msg.grantId))) {
						// The page lists a grant the relay does not: it is gone.
						this.#grantIds.delete(msg.grantId);
						this.refused("unknown_id", "unknown grant", msg);
					}
				} catch (error) {
					this.#storeFailed("revokeGrant", error, msg);
				}
				return;
			case "grant.rename":
			case "group.grant.rename":
				// Parsed as such only while `renamesGrants` (and `signInOffered`).
				await this.#renameGrant(msg);
				return;
			case "grants.revokeAll":
				try {
					await this.#host.revokeAll(this);
				} catch (error) {
					this.#storeFailed("revokeAll", error, msg);
				}
				return;
			case "error":
				this.#host.logger.debug("tab.error", {
					session: this.sessionId,
					code: msg.code,
				});
				return;
			case "http.response":
			case "http.response.start":
			case "http.response.chunk":
			case "http.response.end": {
				const exchange = this.pending.get(msg.id);
				if (exchange === undefined) return; // finished or cancelled: drop
				if (msg.type === "http.response") exchange.onResponse(msg);
				else if (msg.type === "http.response.start") exchange.onStart(msg);
				else if (msg.type === "http.response.chunk") exchange.onChunk(msg.data);
				else exchange.onEnd();
				if (exchange.badResponseReason !== undefined) {
					this.#sendError("bad_message", exchange.badResponseReason, msg.id);
				}
				return;
			}
		}
	}

	/** An AI app's new name: its own address's here, a group's in `signIn`. */
	async #renameGrant(msg: GrantRenameMessage): Promise<void> {
		const label = cleanGrantLabel(msg.label);
		if (label === undefined) {
			this.#sendError(
				"bad_message",
				`${msg.type}.label has no visible characters`,
			);
			return;
		}
		if (msg.type === "group.grant.rename") {
			await this.#serialSignIn(
				async () => await this.#host.signIn?.renameGroupGrant(this, msg, label),
			);
			return;
		}
		try {
			const grant = await renameGrant(
				this.#host.store,
				this.addressId ?? "",
				msg.grantId,
				label,
				this.#host.config.grantLifetimeMs,
			);
			if (grant === undefined) this.refused("unknown_id", "unknown grant", msg);
			// Not one that ended while its name was written.
			else if (this.#grantIds.has(msg.grantId))
				this.grantAdded(grantInfo(grant));
		} catch (error) {
			this.#storeFailed("renameGrant", error, msg);
		}
	}

	async #hello(
		secret: string,
		library: { name: string; version: string },
		app: { id: string; name?: string },
		revokeAll: boolean,
		capabilities: readonly string[],
	): Promise<void> {
		if (!isWellFormedSecret(secret)) {
			this.#protocolError(
				"bad_message",
				"secret must be 43 base64url characters",
			);
			return;
		}
		// Before anything is claimed: an origin that may not serve this app
		// must not end the session of the page that may (DEC-197).
		if (!appAllowed(this.#host.config, this.site, app.id)) {
			this.#host.logger.warn("tab.refused", {
				reason: "app_not_allowed",
				origin: this.origin,
				app: app.id,
			});
			this.#protocolError(
				"app_not_allowed",
				`this relay does not let ${this.origin || "this page"} serve the app "${app.id}"`,
			);
			return;
		}
		const addressId = addressIdFromSecret(secret, app.id);
		clearTimeout(this.#helloTimer);
		this.#state = "hello";
		this.addressId = addressId;
		this.app = app.id;
		const appName = app.name;
		const claimed = pageAppName(appName, this.origin);
		const appNameDropped = appName !== undefined && claimed === undefined;
		this.appName = this.site.name ?? claimed;
		const replaced = this.#host.claimAddress(this);
		if (replaced !== undefined) {
			replaced.end(
				CloseCode.replaced,
				"replaced by a newer session",
				"replaced",
			);
		}
		if (revokeAll) {
			// The page takes its address back (DEC-095): every grant goes in the
			// same step as the claim, whatever claims the address next, and the
			// `session` below lists none, which confirms it to the page.
			try {
				await this.#host.revokeAll(this, true);
			} catch (error) {
				this.#host.logger.error("store.error", {
					op: "revokeAll",
					...errorFields(error),
				});
				this.end(CloseCode.policyViolation, "could not revoke the grants");
				return;
			}
		}

		this.grantNames = capabilities.includes(GRANT_NAMES_CAPABILITY);
		let grants: GrantInfo[] = [];
		try {
			const list = await this.#host.store.listGrants(
				this.addressId,
				Date.now(),
			);
			grants = list.map((g) => this.#told(grantInfo(g)));
		} catch (error) {
			this.#host.logger.error("store.error", {
				op: "listGrants",
				...errorFields(error),
			});
			// Unknown whether the page has grants: never close it early for it.
			this.#used = true;
		}
		if (this.#state !== "hello") return; // closed meanwhile
		if (grants.length > 0) this.#used = true;
		for (const g of grants) this.#grantIds.add(g.grantId);

		// Sign-in only for a tab that asked for it: any other `hello` gets
		// today's answer, byte for byte, and no store read more (DEC-231).
		const signIn = this.#host.signIn;
		this.signInOffered = signIn?.offers(app.id, capabilities) === true;
		this.signInV2 =
			this.signInOffered && capabilities.includes(SIGN_IN_V2_CAPABILITY);
		if (signIn !== undefined && this.signInOffered) {
			await signIn.attach(this);
			if (this.#state !== "hello") return;
		}

		const limits = this.limits;
		const expiresAt = this.openedAt + limits.sessionLifetimeMs;
		this.#state = "ready";
		const sent = this.send({
			type: "session",
			sessionId: this.sessionId,
			address: `${this.#host.publicUrl()}/s/${this.app}/mcp`,
			origin: this.origin,
			...(this.appName === undefined ? {} : { appName: this.appName }),
			pairing: this.site.pairing,
			expiresAt: new Date(expiresAt).toISOString(),
			limits: limitsOf(limits),
			grants,
			...(this.renamesGrants ? { grantNames: true as const } : {}),
			...(signIn !== undefined && this.signInOffered
				? {
						signIn: {
							providers: signIn.providerList(),
							...(this.member === undefined
								? this.signInUnknown
									? { unknown: true }
									: {}
								: {
										member: this.member.memberId,
										// A sign-in of before groups were addresses (DEC-239).
										...(this.signInV2 && this.member.legacy
											? { legacy: true }
											: {}),
									}),
							...(this.signInV2 ? signIn.autoConnectOffer() : {}),
						},
					}
				: {}),
		});
		if (!sent) {
			this.end(CloseCode.policyViolation, "send failed");
			return;
		}
		this.#heartbeatTimer = setInterval(() => this.#tick(), limits.heartbeatMs);
		this.#lifetimeTimer = setTimeout(
			() =>
				this.end(
					CloseCode.sessionExpired,
					"session lifetime reached",
					"expired",
				),
			Math.max(0, expiresAt - Date.now()),
		);
		this.#host.logger.info("tab.session", {
			session: this.sessionId,
			address: shortAddress(this.addressId),
			app: this.app,
			origin: this.origin,
			library: `${library.name}@${library.version}`,
			replaced: replaced !== undefined,
			...(appNameDropped && this.site.name === undefined
				? { appNameDropped: true }
				: {}),
			...(this.signInOffered ? { signIn: true } : {}),
		});
		this.#host.ready(this);
		if (signIn !== undefined && this.signInOffered) {
			this.#serialSignIn(() => signIn.connected(this)).catch(
				(error: unknown) => {
					this.#host.logger.error("tab.handler_error", {
						session: this.sessionId,
						type: "signin.connected",
						...errorFields(error),
					});
				},
			);
		}
	}

	/**
	 * This session's sign-in work, one step after another in the order it
	 * came: its `signin.*` and `member.*` messages, and the check of its
	 * binding when it connects (DEC-231), as identity messages are.
	 */
	#serialSignIn<T>(run: () => Promise<T>): Promise<T> {
		const next = this.#signInChain.then(run);
		this.#signInChain = next.catch(() => {});
		return next;
	}

	/**
	 * Identity messages run one after another, in the order they came: frames
	 * are handled concurrently, and a slow assertion check must not finish
	 * after a later sign-out (review of PR #13).
	 */
	#serialIdentity(run: () => Promise<void>): Promise<void> {
		const next = this.#identityChain.then(run);
		this.#identityChain = next.catch(() => {});
		return next;
	}

	#tick(): void {
		if (this.#state !== "ready") return;
		if (this.#missedPongs >= 2) {
			this.end(CloseCode.heartbeatLost, "heartbeat lost");
			return;
		}
		// Idle = no MCP request and nothing in flight, listen streams included:
		// a listen stream may stay open for the session's lifetime (protocol.md),
		// which still caps it.
		if (
			this.pending.size === 0 &&
			Date.now() - this.#lastRequestAt >= this.limits.idleTimeoutMs
		) {
			this.end(CloseCode.idleTimeout, "idle", "idle");
			return;
		}
		// A session no AI app can use and nobody started to pair goes sooner:
		// such sessions are what fills the session slots (DEC-097). The
		// browser extension connects again through its alarm; a web page shows
		// that it is disconnected until its user connects again (the library
		// does not reconnect after `idle`).
		if (
			!this.#used &&
			Date.now() - this.openedAt >= this.#host.config.unpairedIdleTimeoutMs
		) {
			this.end(CloseCode.idleTimeout, "unpaired idle", "idle");
			return;
		}
		this.#missedPongs++;
		this.send({ type: "ping", t: Date.now() });
	}

	/** A grant was made for this address, or renamed: tell the tab. */
	grantAdded(grant: GrantInfo): void {
		this.#used = true;
		this.#grantIds.add(grant.grantId);
		this.send({ type: "grant.added", grant: this.#told(grant) });
	}

	/** A grant as this session may see it: its names only if it named `grant.names`. */
	#told(grant: GrantInfo): GrantInfo {
		return this.grantNames ? grant : withoutNames(grant);
	}

	/** A grant of this address ended: tell the tab. */
	grantRemoved(
		grantId: string,
		reason: "revoked" | "reuse_detected" | "expired",
	): void {
		this.#grantIds.delete(grantId);
		this.send({ type: "grant.removed", grantId, reason });
	}

	/** The grants the tab was told of and not told removed. */
	get grantIds(): ReadonlySet<string> {
		return this.#grantIds;
	}

	/**
	 * End every request in flight of one grant, listen streams included, and
	 * tell the page to stop them: the grant was revoked. Returns how many.
	 */
	failGrant(
		grantId: string,
		status: number,
		code: number,
		message: string,
		headers: Record<string, string>,
	): number {
		let n = 0;
		for (const exchange of [...this.pending.values()]) {
			if (exchange.grantId !== grantId) continue;
			exchange.fail(status, code, message, true, headers);
			n++;
		}
		return n;
	}

	/** The listen streams one grant has open on this session. */
	listenStreams(grantId: string): number {
		let n = 0;
		for (const g of this.#listenGrants.values()) if (g === grantId) n++;
		return n;
	}

	/** Tunnel one MCP request to the tab. Resolves with the AI app's response. */
	forward(input: ForwardInput): Exchange {
		this.#lastRequestAt = Date.now();
		this.#used = true;
		const id = `r${++this.#nextRequest}`;
		const limits = this.limits;
		const exchange = new Exchange({
			id,
			grantId: input.grant.grantId,
			rpcId: input.rpcId,
			isListen: input.isListen,
			requestTimeoutMs: limits.requestTimeoutMs,
			keepAliveMs: limits.keepAliveMs,
			maxBodyBytes: limitsOf(limits).maxBodyBytes,
			extraHeaders: input.extraHeaders,
			cancel: (reason) => {
				if (!this.send({ type: "http.cancel", id, reason })) {
					this.#host.logger.debug("tab.cancel_not_sent", {
						session: this.sessionId,
					});
				}
			},
			onDone: (e) => {
				this.pending.delete(id);
				this.#listenGrants.delete(id);
				this.#lastRequestAt = Date.now();
				input.onDone(e);
			},
			...(input.pageGone === undefined ? {} : { pageGone: input.pageGone }),
		});
		this.pending.set(id, exchange);
		if (input.isListen) this.#listenGrants.set(id, input.grant.grantId);
		const sent = this.send({
			type: "http.request",
			id,
			method: "POST",
			path: "/mcp",
			headers: input.headers,
			body: input.body,
			grant: input.grant,
		});
		if (!sent) {
			exchange.fail(
				503,
				RelayErrorCode.sendFailed,
				"The connection to the page is overloaded. Try again.",
				false,
			);
		}
		return exchange;
	}

	/** End the session: optional `bye`, then close the socket. Idempotent. */
	end(code: number, reason: string, bye?: ByeReason): void {
		if (this.#state === "ended") return;
		if (bye !== undefined) this.send({ type: "bye", reason: bye });
		this.#cleanup(code, reason);
		try {
			this.#ws.close(code, reason);
		} catch {
			// already closed
		}
	}

	/** The socket closed (from Bun's `close` handler). */
	closed(code: number): void {
		this.#cleanup(code, "closed");
	}

	#cleanup(code: number, reason: string): void {
		if (this.#state === "ended") return;
		const wasReady = this.#state === "ready" || this.#state === "hello";
		this.#state = "ended";
		this.codes.stop();
		this.#dialogOpenUntil = 0;
		clearTimeout(this.#helloTimer);
		clearInterval(this.#heartbeatTimer);
		clearTimeout(this.#lifetimeTimer);
		// Released first, so a request the relay sends again waits for the next
		// session instead of finding this one.
		this.#host.released(this);
		if (this.signInOffered) this.#host.signIn?.released(this);
		for (const exchange of [...this.pending.values()]) exchange.tabGone();
		if (wasReady) {
			this.#host.logger.info("tab.closed", {
				session: this.sessionId,
				code,
				reason,
				durationMs: Date.now() - this.openedAt,
			});
		}
	}

	#sendError(code: ErrorCode, message: string, id?: string): void {
		this.send(
			id === undefined
				? { type: "error", code, message }
				: { type: "error", code, message, id },
		);
	}

	/**
	 * The answer to a revocation or sign-out that did not happen, naming the
	 * message it answers (`for`, and the grant of a `grant.revoke`).
	 */
	refused(
		code: "unknown_id" | "store_unavailable",
		message: string,
		about: TabMessage & { type: ErrorAnswers },
	): void {
		this.send({
			type: "error",
			code,
			message,
			for: about.type,
			...(about.type === "grant.revoke" ||
			about.type === "group.grant.revoke" ||
			about.type === "grant.rename" ||
			about.type === "group.grant.rename"
				? { grantId: about.grantId }
				: {}),
			...(about.type === "member.rename" || about.type === "member.remove"
				? { member: about.member }
				: {}),
			...(about.type === "trust.add" || about.type === "trust.remove"
				? { issuer: about.issuer }
				: {}),
		});
	}

	/** An `error` that answers no message in particular. */
	sendError(code: ErrorCode, message: string): void {
		this.#sendError(code, message);
	}

	#protocolError(code: ErrorCode, message: string): void {
		this.#sendError(code, message);
		this.end(CloseCode.policyViolation, message);
	}
}
