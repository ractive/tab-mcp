/**
 * Public types of `@ractive-ch/tab-mcp-client`. Self-contained on purpose: the
 * published declarations must not import from other workspace packages.
 */

import type { DialogStrings } from "./strings.ts";

export type { DialogStrings };

/** A JSON Schema document (draft 2020-12) describing a tool's input object. */
export type JsonSchema = { [key: string]: unknown };

/**
 * Tool annotations: the WebMCP hints plus the MCP-only hints. The WebMCP hints
 * are mapped to MCP (DEC-022); MCP hints given here win over the mapping.
 */
export interface ToolAnnotations {
	/** The tool only reads (WebMCP and MCP). */
	readOnlyHint?: boolean;
	/** The tool's results may contain untrusted content (WebMCP). */
	untrustedContentHint?: boolean;
	/** The tool has consequences the user should approve: asks in the page first (WebMCP). */
	consequentialHint?: boolean;
	/** The tool is meant for debugging (WebMCP). */
	debugging?: boolean;
	/** MCP: the tool may destroy data. */
	destructiveHint?: boolean;
	/** MCP: calling it twice with the same arguments has no extra effect. */
	idempotentHint?: boolean;
	/** MCP: the tool talks to the open world. */
	openWorldHint?: boolean;
}

/** An AI app that calls a tool through the relay, as far as the relay knows it. */
export interface RelayClient {
	kind: "relay";
	/** The grant (connected app) the call came through. */
	grantId: string;
	/** The client's id (its Client ID Metadata Document URL). */
	id: string;
	/** Self-declared name, when known from the connected apps. */
	name?: string;
	/** Host of the client id URL: the verified part. */
	host: string;
}

/**
 * Whatever calls a mirrored tool through the browser's WebMCP
 * (unless `webmcp: false`): an agent in the browser, which may drive the tab,
 * another extension that passes on an AI app's calls, or a document of an
 * origin in the tool's `exposedTo`. Not paired and not identified: nothing
 * more is known, and the page cannot tell these apart, unless the tab-mcp
 * browser extension vouched for the call (DEC-207) or claimed it (DEC-224).
 * The library never shows such a call its confirmation (DEC-215): only the
 * page's own `onConfirm` decides, in code (not for a vouched call).
 */
export interface WebMcpClient {
	kind: "webmcp";
	/**
	 * Set when the tab-mcp browser extension ran this call for an AI app
	 * connected to it: after the user allowed the call there (a vouch: the
	 * page did not ask, no `onConfirm`), or without a question, the tool
	 * being read-only for it (a claim: `onConfirm` decides a tool that asks,
	 * as for any WebMCP call). Absent for every other agent in the browser,
	 * and with `trustExtension: false`. Alone it does not say that the user
	 * allowed the call: `allowed` does.
	 */
	via?: "tab-mcp-extension";
	/** With `via`: the AI app's own name for itself, as the extension knows it. */
	name?: string;
	/** With `via`: the host of the AI app's client id, as the relay verified it for the extension. */
	host?: string;
	/**
	 * With `via`: `true` when the user allowed this very call in the
	 * extension (asked, or the tool allowed for the site; a vouch, DEC-207),
	 * `false` when the extension ran it without asking, the tool being
	 * read-only for it (a claim, DEC-224). Only a call with `true` skips
	 * `onConfirm`; so a page that asks in `execute` itself skips its question
	 * only for `allowed: true`, never for `via` alone.
	 */
	allowed?: boolean;
}

/**
 * The tab-mcp browser extension, as it tells a page that offers its tools
 * through WebMCP (`TabMcp.extension`, DEC-207): it is serving this page, and
 * these AI apps can call the page's tools through it.
 */
export interface BrowserExtension {
	/** As the extension names itself ("tab-mcp browser extension"). */
	name: string;
	/**
	 * The AI apps connected to the extension now (each one's own name and
	 * the host the relay verified); empty while none is.
	 */
	apps: readonly { name: string; host: string }[];
	/**
	 * `true`: the extension serves only the tab in front of its window, so
	 * "while this tab is in front" may be said when telling the user that an
	 * app is connected through it. Newer extensions say `false`: an AI app
	 * can work in a pinned tab or name any tab the extension may read.
	 */
	whileInFront: boolean;
}

/**
 * This site's own assistant, which the page serves its tools to over a port
 * (`serve`). Not paired: the page chose who holds the other end of the port,
 * and `id` and `name` are what the page said in `serve`.
 */
export interface LocalClient {
	kind: "local";
	/** `ServeOptions.client.id`. */
	id: string;
	/** `ServeOptions.client.name`. */
	name?: string;
}

/**
 * Who calls a tool (`kind`): an AI app through the relay, an agent in the
 * browser, or this site's own assistant over a port.
 */
export type ToolCallClient = RelayClient | WebMcpClient | LocalClient;

/**
 * What `serve` talks over: a `MessagePort`, or an object of your own around
 * another channel. The messages are plain objects (`docs/protocol.md`, "The
 * tunnel without a relay"); `serve` sets `onmessage`.
 */
export interface TunnelPort {
	postMessage(message: unknown): void;
	onmessage: TunnelPortHandler | null;
}

/** `TunnelPort.onmessage` (declared as a method, so that a `MessagePort` fits). */
export type TunnelPortHandler = {
	handler(event: { data: unknown }): void;
}["handler"];

/** Options of `serve`. */
export interface ServeOptions {
	/** Who is on the other end: shown in confirmations, passed to `execute` and the events. */
	client: { id: string; name?: string };
	/**
	 * Approves the consequential tool calls that come through this port, in
	 * place of `TabMcpOptions.onConfirm` and the library's dialog, for
	 * example as a question in the site's own chat. Same answers as
	 * `onConfirm`; a throw is a refusal. `request.signal` aborts when the call
	 * is cancelled, times out or the serve closes. The answer must come from
	 * the user: never let the other end of the port answer it, since that is
	 * the caller that wants the tool to run. Calls through the relay keep the
	 * page's `onConfirm` or dialog, WebMCP calls the page's `onConfirm`.
	 */
	onConfirm?: ConfirmHandler;
	/**
	 * How long one request may take until its answer has ended, in
	 * milliseconds; 300000 by default, as `createTunnelFetch`, below 2^31. On
	 * expiry the call is aborted (`execute`'s signal), `toolcallend` says
	 * `cancelled`, a late answer is dropped, and the other end gets the
	 * JSON-RPC error `-31002`. A `subscriptions/listen` stream is not limited.
	 */
	requestTimeoutMs?: number;
	/** Aborting it stops serving: calls in flight are aborted, the port is let go. */
	signal?: AbortSignal;
	/**
	 * The largest piece of a response body in one message, in characters
	 * (UTF-16 units); 65536 by default, at least 64. Longer bodies are streamed.
	 */
	maxChunk?: number;
}

/** What `serve` resolves with. */
export interface ServeHandle {
	/** Stop serving this port: calls in flight are aborted, the port is let go. */
	close(): void;
}

/** Second argument of `execute`. */
export interface ToolExecuteCallbackOptions {
	/**
	 * Aborted when the caller gives up on the call or the page disconnects
	 * (a WebMCP call: when the browser cancels it).
	 */
	signal: AbortSignal;
	/** Who is calling: `client.kind` is `"relay"`, `"webmcp"` or `"local"`. */
	client: ToolCallClient;
}

/**
 * A tool in the WebMCP shape (`document.modelContext.registerTool`). `Input`
 * types `execute`'s first argument; the library checks the arguments against
 * `inputSchema` before it calls `execute`, so keep the two in step.
 */
export interface ModelContextTool<
	Input extends object = Record<string, unknown>,
> {
	/** 1–128 characters of `A–Z a–z 0–9 _ - .`. */
	name: string;
	title?: string;
	/** What the tool does, for the model. Must not be empty. */
	description: string;
	/** JSON Schema of the input object; defaults to `{ "type": "object" }`. */
	inputSchema?: JsonSchema;
	/**
	 * JSON Schema of the result object (`"type": "object"`), listed to AI apps
	 * and passed on to WebMCP. Not checked by the library. MCP wants every
	 * result of such a tool to have `structuredContent` that matches it, so
	 * `execute` should return a plain object (DEC-023), not a string.
	 */
	outputSchema?: JsonSchema;
	/** Runs the tool. Its return value becomes the result (DEC-023). */
	execute: (input: Input, options: ToolExecuteCallbackOptions) => unknown;
	annotations?: ToolAnnotations;
	/**
	 * The tool's MCP `_meta`, listed to AI apps as it is (`tools/list`), for
	 * keys such as `anthropic/alwaysLoad`. Copied as JSON when registered;
	 * not passed on to WebMCP. The library's own key
	 * `ch.ractive.tab-mcp/annotations` stays its own.
	 */
	_meta?: Record<string, unknown>;
}

/** A kind of caller (`ToolCallClient.kind`), for `ModelContextRegisterToolOptions.callers`. */
export type ToolCaller = ToolCallClient["kind"];

/** Options of `registerTool`. */
export interface ModelContextRegisterToolOptions {
	/**
	 * Aborting it unregisters the tool. Already aborted: `registerTool`
	 * rejects with its reason and registers nothing (as WebMCP).
	 */
	signal?: AbortSignal;
	/**
	 * Which callers see the tool: `"relay"` (AI apps through the relay),
	 * `"local"` (this site's own assistant over `serve`), `"webmcp"` (whatever
	 * calls through the browser's WebMCP, unless `TabMcpOptions.webmcp` is `false`). Others neither list nor
	 * call it: for them it does not exist. By default all of them, tools that
	 * ask included (DEC-209). Leave a caller out for privacy or identity, e.g.
	 * `["local"]` for data the site's own assistant may read but an AI app
	 * through the relay may not, or `["relay", "local"]` for a tool no WebMCP
	 * caller may run unasked: the library does not ask an unvouched WebMCP
	 * call (DEC-215).
	 */
	callers?: readonly ToolCaller[];
	/**
	 * WebMCP's origins of other documents in this tab that may see the tool:
	 * passed on to the native `registerTool` of a mirrored tool, which checks
	 * it (an invalid list only warns). A document of a listed origin can run
	 * the tool, and the library does not ask it (DEC-215): only `onConfirm`
	 * stops it. No effect on AI apps.
	 */
	exposedTo?: string[];
}

/** An icon the AI app may show for the page (MCP `Icon`). */
export interface Icon {
	/** An `https:` (or `http:`) URL or a `data:image/…` URI. */
	src: string;
	/** For example `"image/png"` or `"image/svg+xml"`. */
	mimeType?: string;
	/** `"48x48"`, `"any"` for SVG, …; absent: any size. */
	sizes?: string[];
	/** The background the icon is drawn for. */
	theme?: "light" | "dark";
}

/** What the page's MCP server says about itself in `server/discover`. */
export interface ServerInfo {
	name: string;
	version: string;
	title?: string;
	/**
	 * Icons the AI app may show for this page's connector. Default: the
	 * page's `<link rel="icon">` and `<link rel="apple-touch-icon">`, read
	 * when it connects; `[]` sends none. At most 8, `http(s):` or
	 * `data:image/` only.
	 */
	icons?: Icon[];
	/** Instructions for the model, e.g. how the tools fit together. */
	instructions?: string;
}

/** A part of a {@link SetupStep}'s note: plain text, or code to show as code. */
export type SetupNotePart = { text: string } | { code: string };

/**
 * How to add the page's address to one AI app, as the connect dialog shows it
 * under "How do I add it?". All strings are plain text.
 */
export interface SetupStep {
	/** The app's name as shown, such as "Claude Code". */
	app: string;
	/** What to do, a sentence or two. "Run:" when `command` follows. */
	text: string;
	/** Commands to run in a terminal, one per line, shown with a Copy button. */
	command?: string;
	/** Shown after the command (or the text): text and code, in order. */
	note?: SetupNotePart[];
}

/** Options of the library's dialogs (`TabMcpOptions.ui`). */
export interface DialogOptions {
	/**
	 * Every text the library shows a person, key by key, in one table given
	 * once: the dialogs, their setup steps and `ConnectButton` of `./react`
	 * read it. Missing keys stay English (`STRINGS` of `./strings`). `lang`
	 * is the language of the texts: the dialogs carry it, and plural forms
	 * (`Intl.PluralRules`) and lists (`Intl.ListFormat`) follow it.
	 */
	strings?: Partial<DialogStrings>;
	/** The help in the connect dialog ("How do I add it?"). */
	setup?: {
		/**
		 * The link at its end; default the guide on ractive.ch, `null` for none
		 * (then pass `instructions` too: the default steps refer to the guide).
		 */
		guide?: string | null;
		/**
		 * The steps per AI app for the page's `server.name` and address;
		 * default `setupInstructions` of `@ractive-ch/tab-mcp-client/setup`.
		 */
		instructions?: (serverName: string, address: string) => SetupStep[];
	};
}

/** A consequential tool call waiting for the user's approval. */
export interface ConfirmRequest {
	tool: { name: string; title?: string; description: string };
	arguments: Record<string, unknown>;
	client: ToolCallClient;
	/** Aborted when the call is cancelled; close the question then. */
	signal: AbortSignal;
}

/**
 * The answer to a consequential tool call: `true` runs it, `false` is a
 * refusal, `"unanswered"` says the user was asked and did not answer (e.g. a
 * question of your own that timed out). The AI app is told which.
 */
export type ConfirmAnswer = boolean | "unanswered";

/** Decides whether a consequential tool may run. */
export type ConfirmHandler = (
	request: ConfirmRequest,
) => ConfirmAnswer | Promise<ConfirmAnswer>;

/** Where the address secret is kept (`localStorage` by default). */
export interface SecretStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

export interface TabMcpOptions {
	/**
	 * The relay, e.g. `https://relay.example` or `wss://relay.example`.
	 * Without one the page offers its tools only through `serve` and WebMCP:
	 * `connect()`, `showConnectDialog()` and `disconnectAll()` reject, and no
	 * address secret is read or written.
	 */
	relay?: string;
	/** Name, version and instructions of the page's MCP server. */
	server: ServerInfo;
	/**
	 * The app id: the `<app>` of the page's MCP address
	 * `https://<relay>/s/<app>/mcp`, which every page of the app shares (an AI
	 * app is paired with one page by the code that page shows). 1 to 32
	 * characters of `a-z`, `0-9` and `-`, not starting or ending with `-`.
	 * Default: `server.name` in lower case, letters without their marks, each
	 * run of other characters as one `-`, cut to 32; a name that leaves
	 * nothing (no letter a-z, no digit) needs `app`. The relay may allow a
	 * page's origin only certain apps.
	 */
	app?: string;
	/**
	 * The page's app name for people (e.g. `saturnus`): what an AI app is told
	 * to open when the page is not open; at most 64 characters.
	 */
	appName?: string;
	/**
	 * Approves consequential tool calls; default: a dialog in the page. It
	 * gets every such call of an AI app through the relay and every WebMCP
	 * call, not one the tab-mcp browser extension vouched for. A WebMCP call is
	 * never shown the library's dialog (DEC-215): it may come from an agent
	 * that drives the tab and can click whatever the page shows, this
	 * handler's UI too, from another extension, or from an `exposedTo`
	 * origin. For it, decide in code (`request.client.kind` is `"webmcp"`),
	 * or keep the tool from WebMCP with `callers`; without a handler its call
	 * runs.
	 */
	onConfirm?: ConfirmHandler;
	/**
	 * Let the user allow tools in the library's dialogs, so that their calls
	 * run without asking for one AI app, with any arguments (DEC-200):
	 *
	 * - `true`: the confirmation offers "Always allow", and the connect
	 *   dialog a switch per tool and "Always allow everything"
	 *   under each connected AI app. Kept in `storage` next to the secret until
	 *   the AI app is disconnected (in memory with `storage: null`).
	 * - `"until-reload"`: the same, offered as "Allow until reload": kept in
	 *   memory only, until the page is reloaded or the AI app is disconnected.
	 * - unset or `false` (DEC-096): the confirmation shows only "Don't allow"
	 *   and "Allow once", and every call asks. A page can still offer its own
	 *   switches with `@ractive-ch/tab-mcp-client/allowed`, kept as with `true`.
	 *
	 * Turn it on only for tools whose calls the user does not need to check
	 * one by one: an AI app can be steered by what it reads.
	 */
	alwaysAllow?: boolean | "until-reload";
	/** Texts and help of the library's dialogs. */
	ui?: DialogOptions;
	/**
	 * Where the address secret lives; default `localStorage`. `null` keeps it
	 * only for the page's lifetime (a new secret, so no paired AI app, on every visit).
	 */
	storage?: SecretStorage | null;
	/**
	 * Storage key of the secret; default `tab-mcp:secret:<relay origin>:<server.name>`
	 * (the name URI-encoded), so pages of one site with different server names get
	 * different secrets. Changing `server.name` therefore changes the secret: set
	 * `storageKey` to keep it. Without it, a secret kept under 0.4's default
	 * `tab-mcp:secret:<relay origin>` is copied to the new key by the first page that
	 * connects, so that page keeps its AI apps.
	 */
	storageKey?: string;
	/**
	 * Identity binding: returns a tab assertion from the web app's backend for
	 * the page's signed-in user and this MCP address (`request.address` is its
	 * `aud`), or `null` when nobody is signed in. Asked after every connect
	 * and by `refreshIdentity()`; only for relays whose site pairs by `oidc`.
	 */
	identityAssertion?: IdentityAssertionHandler;
	/**
	 * Connect again by itself after the connection broke (reason `network`,
	 * `heartbeat` or `shutdown`; `state` is `reconnecting` meanwhile): after
	 * about 5, 10, 20 and 40 seconds, then every 60 seconds, and at once when
	 * the tab comes back to the front or the network returns. On by default;
	 * `false` leaves it to the page.
	 */
	reconnect?: boolean;
	/**
	 * Also register the tools with the browser's own WebMCP
	 * (`document.modelContext.registerTool()`), where it has it, so that agents
	 * in the browser can call them, without pairing. On by default; `false`
	 * keeps every tool out of WebMCP and the page out of the handshake. Every
	 * tool goes there unless its `callers` leave `"webmcp"` out, tools that ask
	 * included, marked `consequentialHint` (a tool marked only
	 * `destructiveHint` too: WebMCP has no `destructiveHint`; DEC-209), so
	 * that a caller that heeds it asks its user. The library shows an
	 * unvouched WebMCP call no question (DEC-215): it runs unless `onConfirm`
	 * refuses it. A
	 * failed native registration only warns in the console.
	 *
	 * With it, the page and the tab-mcp browser extension know of each other
	 * (DEC-207): `extension` says which AI apps reach the page through it,
	 * and a call the user allowed in the extension is not asked again here
	 * (see `trustExtension`).
	 */
	webmcp?: boolean;
	/**
	 * Unless `webmcp: false`: a WebMCP call the tab-mcp browser extension vouches
	 * for runs without `onConfirm` (the user allowed exactly that call there,
	 * a moment before), and one it vouches for or claims names its AI app and
	 * resolves with the whole MCP result, pictures included (DEC-224). On by
	 * default; `false` treats both as any other WebMCP call: `onConfirm`
	 * decides, without one it runs (DEC-215), the result as text. `extension`
	 * is reported either way.
	 */
	trustExtension?: boolean;
	/**
	 * For a browser extension that speaks more of the tab–relay protocol
	 * than the library does (the tab-mcp browser extension's sign-in at the
	 * relay, DEC-233); a page has no use for it. See `RelayMessages`.
	 */
	relayMessages?: RelayMessages;
}

/**
 * Messages of the tab–relay protocol that the library does not speak
 * itself (`docs/protocol.md`): the `capabilities` it names in `hello`, and
 * what it hands on, with a way to answer.
 */
export interface RelayMessages {
	/**
	 * Named in `hello.capabilities`: at most 16 names of 1 to 32 characters
	 * of `a-z`, `0-9`, `.` and `-`, starting with a letter or digit (else
	 * `connect()` rejects with a `TypeError`), such as `signin.v1`.
	 */
	capabilities: readonly string[];
	/**
	 * Each session's `session` message as the relay sent it, right after
	 * `connect()` resolved, and then every message of a type the library
	 * does not know, in their order, until the session ends. The objects
	 * are the relay's: check every field before you use it. `send` sends a
	 * message on that session: `false` once it is over (or the message
	 * could not be sent), a `TypeError` for a type the library sends itself
	 * (`hello`, `grant.revoke`, …).
	 */
	receive(
		message: Readonly<Record<string, unknown>>,
		send: (message: { type: string } & Record<string, unknown>) => boolean,
	): void;
}

/** The library is reconnecting by itself (`state` is `reconnecting`). */
export interface ReconnectingInfo {
	/** Why the connection ended. */
	reason: DisconnectReason;
	/** The number of the next (or running) attempt, from 1. */
	attempt: number;
	/** When that attempt starts, in milliseconds since the epoch (`Date.now()`). */
	at: number;
}

/** What the page's identity hook gets. */
export interface IdentityAssertionRequest {
	/** The MCP address: the assertion's `aud`. */
	address: string;
	/** The session the assertion is for. */
	sessionId: string;
}

export type IdentityAssertionHandler = (
	request: IdentityAssertionRequest,
) => string | null | undefined | Promise<string | null | undefined>;

/** Who the relay knows as the page's user (identity binding). */
export type IdentityState =
	/** No assertion was sent (not asked, signed out, or a `code` relay). */
	| "none"
	/** Asked the hook or waiting for the relay. */
	| "pending"
	/** The relay accepted the assertion. */
	| "bound"
	/** The relay refused it (`message` says why). */
	| "refused";

/** The session's limits, as the relay announces them. */
export interface Limits {
	maxMessageBytes: number;
	maxBodyBytes: number;
	requestTimeoutMs: number;
	idleTimeoutMs: number;
	heartbeatMs: number;
	keepAliveMs: number;
	maxConcurrentRequests: number;
}

/** A connected AI app. */
export interface Grant {
	grantId: string;
	client: { id: string; name: string; host: string };
	createdAt: string;
}

/** The current session with the relay. */
export interface SessionInfo {
	sessionId: string;
	/** The MCP address to give to the AI app. */
	address: string;
	/** The page origin the relay saw. */
	origin: string;
	/** The app name the relay shows when pairing, if any. */
	appName?: string;
	/** How AI apps pair: a code shown here, or the same sign-in (`oidc`). */
	pairing: "code" | "oidc";
	expiresAt: string;
	limits: Limits;
}

/** Why the relay sent a pairing code (`PairingCode.reason`). */
export type PairingCodeReason = "start" | "used" | "expired";

/** A pairing code to show (DEC-028). */
export interface PairingCode {
	code: string;
	expiresAt: string;
	/**
	 * Why it came: `start` (the dialog opened), `used` (the last code was
	 * entered: an AI app is about to connect), `locked` (the last one had too
	 * many wrong tries), `expired` (it timed out). Missing from older relays.
	 */
	reason?: PairingCodeReason;
}

/** Options of `connect()`. */
export interface ConnectOptions {
	/**
	 * Connect without a user action, for a page whose user turned on something
	 * like "Keep AI access on" earlier (with a click): e.g. on page load or
	 * after a `disconnected` event without `reconnect`.
	 */
	resume?: boolean;
}

/**
 * The connection to the relay. `reconnecting`: it broke, and the library
 * connects again by itself (waiting for the next attempt or making it;
 * `TabMcp.reconnecting` says which attempt and when).
 */
export type ConnectionState =
	| "disconnected"
	| "connecting"
	| "connected"
	| "reconnecting";

/** Why a session ended. */
export type DisconnectReason =
	/** `disconnect()` was called. */
	| "user"
	/** `disconnectAll()` ended the old session. */
	| "disconnect_all"
	/** Another tab connected with the same address. */
	| "replaced"
	/** The session lifetime is over. */
	| "expired"
	/** No AI app used the tools for a long time. */
	| "idle"
	/**
	 * The relay is shutting down or restarting (also close codes 1001, 1011,
	 * 1012 and 1013, which a proxy in front of it sends).
	 */
	| "shutdown"
	/** The connection stopped answering. */
	| "heartbeat"
	/** The relay refused a message. */
	| "policy"
	| "too_large"
	| "rate_limited"
	/** The relay closed the connection for another reason. */
	| "closed"
	/** The network connection broke. */
	| "network";

/** The `statechange` event. */
export interface StateChangeDetail {
	state: ConnectionState;
	/**
	 * Why it ended: on the change from `connected` (to `disconnected`, or to
	 * `reconnecting` when the connection broke), and when `disconnect()` or
	 * `disconnectAll()` ends connecting or reconnecting (`user`, `disconnect_all`).
	 */
	reason?: DisconnectReason;
}

/** The `replaced` event: who took over the page's address. */
export interface ReplacedDetail {
	/**
	 * `true`: a tab of the same page in this browser said, just before, that it
	 * took over the address; the usual, harmless cause ("Opened in another
	 * tab"). `false`: no such tab was heard (or the browser has no
	 * `BroadcastChannel`), so it may be a program with a copy of the address
	 * secret, and the AI apps paired with the address now talk to it. Offer
	 * `disconnectAll()`, which takes the address back and disconnects them
	 * (DEC-095). Script on the page's origin can make a takeover look like a
	 * sibling, so `true` is a hint, not a proof.
	 */
	sibling: boolean;
}

/** A tool call from an AI app as it starts (the `toolcall` event). */
export interface ToolCallStart {
	/** Unique in this page; `toolcallend` carries the same id. */
	id: number;
	tool: string;
	title?: string;
	arguments: Record<string, unknown>;
	client: ToolCallClient;
}

/**
 * How a tool call ended: `declined` by the user, `unanswered` (the user was
 * asked and did not answer, see `ConfirmAnswer`), `cancelled` by the AI app.
 */
export type ToolCallOutcome =
	| "ok"
	| "error"
	| "declined"
	| "unanswered"
	| "cancelled";

/** The MCP result of a tool call, as the AI app gets it. */
export interface ToolCallResult {
	content: unknown[];
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
	[key: string]: unknown;
}

/** A tool call as it ends (the `toolcallend` event). */
export interface ToolCallEnd {
	id: number;
	tool: string;
	client: ToolCallClient;
	outcome: ToolCallOutcome;
	result: ToolCallResult;
	durationMs: number;
}

/**
 * Events of `TabMcp`. Every detail is an object; a change event names the
 * new values like the properties they change (`grantschange` has `grants`,
 * the value of `mcp.grants`), and a value that is gone is `undefined`.
 */
export interface TabMcpEventMap {
	/**
	 * `state` changed (`session` with it), or, while `reconnecting`, the next
	 * attempt was scheduled (`mcp.reconnecting`). A refusal that stops
	 * reconnecting comes as `error` just before the change to `disconnected`.
	 */
	statechange: CustomEvent<StateChangeDetail>;
	/**
	 * Another tab, or a program with this page's address secret, took over
	 * the address. It follows the `statechange` with reason `replaced`, up to
	 * a second later while the library listens for a sibling tab. `sibling`
	 * says which it probably was.
	 */
	replaced: CustomEvent<ReplacedDetail>;
	/** Something went wrong outside a pending promise (e.g. a relay error message). */
	error: CustomEvent<{ error: Error }>;
	/** A new pairing code, or `undefined` when there is none (any more). */
	pairingcode: CustomEvent<{ pairingCode: PairingCode | undefined }>;
	/** `pairingUntil` changed (identity binding, DEC-202). */
	pairinguntil: CustomEvent<{ pairingUntil: string | undefined }>;
	grantschange: CustomEvent<{ grants: readonly Grant[] }>;
	/** The relay accepted or refused the page's identity, or it was cleared. */
	identitychange: CustomEvent<{
		identity: IdentityState;
		identityMessage: string | undefined;
	}>;
	toolchange: CustomEvent<{ tools: readonly string[] }>;
	/** `extension` changed: the tab-mcp browser extension, its AI apps (DEC-207). */
	extensionchange: CustomEvent<{ extension: BrowserExtension | undefined }>;
	/** An AI app called a tool (before any confirmation). */
	toolcall: CustomEvent<ToolCallStart>;
	/** That call ended; also when the user declined it, did not answer, or the AI app cancelled it. */
	toolcallend: CustomEvent<ToolCallEnd>;
}
