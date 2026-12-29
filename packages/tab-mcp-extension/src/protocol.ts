/**
 * What the side panel and the service worker say to each other, and who may
 * say what (DEC-116). The connection lives in the service worker; the side
 * panel is a view that sends commands over one named port and gets the state
 * back. Content scripts reach the same `chrome.runtime` events, so every
 * message is checked for its sender: a content script may only say that its
 * page's tools changed.
 */

import { PRODUCT } from "./browser.ts";
import type { Level } from "./control/consent.ts";
import type { ContentEvent } from "./messages.ts";
import type { NoAccessReason } from "./tabs.ts";
import { MAX_ISSUER, type SignInView } from "./worker/signin.ts";

export type { SignInView } from "./worker/signin.ts";

/**
 * The extension's MCP server name: the worker's connection gives it to the
 * relay, and the side panel's setup commands name the server by it. The same
 * in every browser, as the address is (DEC-249).
 */
export const SERVER_NAME = "tab-mcp-browser-extension";

/**
 * The extension's app id: its MCP address is `<relay>/s/<APP_ID>/mcp`, the
 * same for everyone who has the extension (DEC-196), in every browser
 * (DEC-249); the code pairs an AI app with one installation. Until 0.7.0 the
 * Firefox build had its own, `tab-mcp-extension-firefox`.
 */
export const APP_ID = "tab-mcp-extension";

/** The name of the side panel's port (`chrome.runtime.connect`). */
export const PANEL_PORT = "panel";

/** The side panel's page in the build. */
export const PANEL_PATH = "/sidepanel/index.html";

/** The worker's event on a sidebar's window (Firefox): it has no port of this panel, connect again now. */
export const CONNECT_EVENT = "tab-mcp-connect";

/** A question nobody answers in this time is Don't allow. */
export const QUESTION_TIMEOUT_MS = 60_000;

/**
 * A question's answer: `site` is the code fill-in's "Always allow" (DEC-213),
 * an action's "Stop asking on <host>", and a site question's "Allow on
 * <host>" or "Allow screenshots" (iteration 61); a page tool's or a
 * navigation's question does not offer it, and takes it as "allow" (DEC-245).
 */
export type Answer = "allow" | "site" | "deny";

/** From the side panel. */
export type PanelCommand =
	/** The panel opened in window `windowId`. */
	| { type: "hello"; windowId: number }
	/**
	 * Whether the panel is on screen: another extension's panel for the tab
	 * (Claude in Chrome's) can cover it while it stays open.
	 */
	| { type: "visible"; visible: boolean }
	/**
	 * The state again, to this panel only: the panel checks that its port
	 * still carries it (`Liveness`, sidepanel/liveness.ts).
	 */
	| { type: "sync" }
	/** AI access on (the panel's button: the user's click). */
	| { type: "connect" }
	/** AI access off. */
	| { type: "stop" }
	/**
	 * Stop in the panel's dock (iteration 61): the browser-control call in
	 * tab `tabId` ends and browser control goes off for its site, as Stop
	 * in the page's frame does.
	 */
	| { type: "stop-tab"; tabId: number }
	/** The pairing view opened (`on`) or closed: codes only while it is open. */
	| { type: "pair"; on: boolean }
	/**
	 * "Recent activity" opened (`open`) or closed (DEC-226): the list comes
	 * once it opens, its changes while it is open.
	 */
	| { type: "calls"; open: boolean }
	| { type: "revoke"; grantId: string }
	| { type: "disconnect-all" }
	| { type: "set-relay"; relay: string }
	/** A tool's "Offer" switch: off leaves tool `name` out on `origin` (DEC-245). */
	| { type: "set-offered"; origin: string; name: string; on: boolean }
	/**
	 * A tool's "Details" opened: the details of tool `name` of tab `tabId`,
	 * the tab the panel shows (they come in a `tool-details` message).
	 */
	| { type: "tool-details"; tabId: number; name: string }
	/** "Always allow all tools on <host>": also the site's later tools (DEC-237). */
	| { type: "set-allowed-site"; origin: string; on: boolean }
	| { type: "answer"; id: string; answer: Answer }
	/**
	 * Filling in the code on the relay's pairing page on or off (DEC-203):
	 * on only after the panel got the relay's site from the user. `id` comes
	 * back in the state once handled (`fillAnswered`, DEC-210).
	 */
	| { type: "set-fill"; on: boolean; id: string }
	/** Remove an AI app's host from "Filled in without asking for:" (DEC-213). */
	| { type: "forget-fill-host"; host: string }
	/** "Sign in with <provider>" (DEC-233). */
	| { type: "sign-in"; provider: string }
	/**
	 * "Sign in with …" in Firefox, and the user did not allow the data a
	 * sign-in sends (`askBeforeSignIn`): no sign-in, the panel says why.
	 */
	| { type: "sign-in-declined" }
	| { type: "sign-out" }
	/** A member of the group renamed, this browser or another. */
	| { type: "rename-member"; member: string; label: string }
	/** Another member removed from the group (asked in the panel first). */
	| { type: "remove-member"; member: string }
	/** An AI app renamed, this browser's or the group's; "" takes its name away. */
	| { type: "rename-app"; grantId: string; label: string }
	/** An AI app connected to the whole group: Disconnect. */
	| { type: "revoke-group-grant"; grantId: string }
	/** OK under the sign-in's notice. */
	| { type: "dismiss-sign-in-notice" }
	/**
	 * Settings > Auto-connect (iteration 55): allow auto-connect from an
	 * organisation's issuer ("Allow" after "Add organisation", or an
	 * operator's issuer's "Allow"), for all the group's browsers.
	 */
	| { type: "trust-add"; issuer: string }
	/**
	 * "Remove" there, or "Stop auto-connect" in the AI apps' list: the trust
	 * and its AI apps end. `grantId`: the AI app's grant ("Stop
	 * auto-connect"), revoked instead when the trust is not listed.
	 */
	| { type: "trust-remove"; issuer: string; grantId?: string }
	/**
	 * "Pin this tab" or "Pin the current tab instead": pin tab `tabId`, the tab the
	 * panel shows or the tab in front (DEC-230).
	 */
	| { type: "pin"; tabId: number }
	/**
	 * "Unpin", clicked: nothing pinned, calls go to the tab in front
	 * (DEC-230); signed in, also a pin in another browser of the group.
	 */
	| { type: "unpin" }
	/**
	 * The pinned tab's title, clicked while another tab is in front: bring
	 * the pinned tab, the one pinned then, to the front (DEC-230).
	 */
	| { type: "show-pinned" }
	/**
	 * "Never ask (YOLO)" (DEC-248): on, from the warning's "Turn on" once the
	 * browser gave the access to all sites; off, from the strip or Settings.
	 * The worker takes it, as every command, only from the panel's port.
	 */
	| { type: "never-ask"; on: boolean }
	/**
	 * What AI apps may do on `origin` (iteration 61): the panel's levels, or
	 * Remove in Settings (level 1). `requested`: the panel asked the browser
	 * for the origin's access for it.
	 */
	| {
			type: "set-control";
			origin: string;
			level: Level;
			requested?: boolean;
	  };

/**
 * Where AI apps' calls go, as the panel shows it (DEC-230). The card shows
 * that tab (`PanelState.tab`): the pinned one, else the tab in front.
 */
export interface TargetView {
	/**
	 * The pinned tab, if one is (else calls go to the tab in front);
	 * `closed`: it was closed, and calls fail until it is unpinned or
	 * another is pinned.
	 */
	pinned?: { tabId: number; closed?: true };
	/**
	 * Signed in (DEC-233): the group's pin is in another browser of the
	 * group, named in `browser`; no `pinned`, and the card shows no tab of
	 * this browser (no tools, no switches).
	 */
	elsewhere?: true;
	/**
	 * With a tab pinned, the tab in front when it is another one: its id,
	 * what the panel calls it (its host, else its title, "" if the extension
	 * may not see either), and whether it may be pinned (`list_tabs` would
	 * list it).
	 */
	front?: { tabId: number; name: string; canPin: boolean };
	/**
	 * Signed in (DEC-233): the browser of the group calls without `tab` go
	 * to, as the relay last said (the pin's member, or with nothing pinned
	 * the one whose window had the focus last); `self` is this browser.
	 */
	browser?: { label: string; self: boolean };
}

/** A connected AI app. */
export interface GrantView {
	grantId: string;
	/** Its self-declared name ("" if none). */
	name: string;
	/** The host of its client id: the verified part. */
	host: string;
	/** The name a user gave it here or in another browser of the group. */
	label?: string;
	/**
	 * The browser and system it was connected with ("Firefox on macOS"), as
	 * that browser said: a hint, not verified.
	 */
	browser?: string;
	/**
	 * Connected to the group through auto-connect (iteration 55): the
	 * organisation's issuer the group trusts, and its name. Its id can
	 * change (the AI app's own revocation), its trust does not.
	 */
	autoConnect?: { issuer: string; name: string };
}

/** One action in a question of browser control. */
export interface ActionStepView {
	/** "click", "type into", "choose in", "press Enter in", "scroll", "wait for". */
	verb: string;
	/** The element's role and name, as the outline shows it (the page's text). */
	target: string;
	/** Why it looks risky; empty: it does not. */
	reasons: string[];
	/** What the AI app calls the element (`element`), if it said. */
	said?: string;
	/** For typing: the text, in full. */
	text?: string;
}

/**
 * A question of browser control: one step (`verb`, `target`, ...), or in
 * level 3 ("Also click and type, with your OK") one for the batch (`verb` "do", `steps`).
 */
export interface ActionView extends ActionStepView {
	steps?: ActionStepView[];
	/** With `steps`: the run stops after this step (counted from 0) to show the AI app the page. */
	stopsAfter?: number;
	/**
	 * "Stop asking on <host>" is offered (answer `site`): "Ask before every
	 * action" is on and nothing asked about looks risky.
	 */
	stopAsking: boolean;
}

/**
 * A question to let AI apps do more on a site (iteration 61, "ask on a new
 * site"): the level the call needs (2 read, 3 click and type), or only the
 * browser's access to all sites for a screenshot on a site that may be
 * read. `grant`: what the answer's click asks the browser for first (the
 * site's access, or all sites'); a notification cannot, so it then only
 * opens the panel.
 */
export interface AccessView {
	need: 2 | 3 | "screenshots";
	grant?: "site" | "all";
}

/** A question waiting for the user (a tool that asks first). */
export interface QuestionView {
	id: string;
	/** The AI app: its declared name and verified host. */
	app: string;
	host: string;
	/** The page's tool: its name for the AI app, and its title. */
	tool: string;
	title?: string;
	/** The site the tool acts on (a navigation: the one the tab is on). */
	origin?: string;
	/** Browser control in a frame of another site's page (iteration 62): the host of the page the tab shows. */
	inside?: string;
	/** The question is about the page's site, and the call works in its frame of this other host. */
	frameOf?: string;
	/**
	 * A navigation to another site (iteration 27): the address the tab would
	 * go to, or what is known of it (back or forward).
	 */
	navigation?: { to: string };
	/**
	 * The call is for a tab that is not the tab in front (the pinned one, or
	 * one its `tab` argument named, DEC-230): that tab's title (the page's
	 * text, "" if none), and whether it is the pinned tab. The card says so,
	 * so that two tabs of one site are not taken for each other.
	 */
	inTab?: { title: string; pinned: boolean };
	/**
	 * Not a tool: whether to fill in the extension's code on the relay's
	 * pairing page for this AI app (DEC-203). `name` is its own name for
	 * itself ("" if none); `host` above is the one the relay verified.
	 */
	pairing?: { name: string };
	/**
	 * Not a tool: an action of browser control in the page (iteration 57,
	 * "The question"). All its text through `visible()`; `args` is "".
	 */
	action?: ActionView;
	/**
	 * Not a tool's own question: a `browser_*` tool (`tool`) on a site below
	 * the level it needs (iteration 61); `args` is "". With `action`, the
	 * call's steps, which either Allow is for too.
	 */
	access?: AccessView;
	/** The arguments as JSON, invisible characters written as `\uXXXX`. */
	args: string;
	/**
	 * A page tool of an http(s) site: the card names "Always allow all tools
	 * on <host>", the only thing that lets it run unasked (DEC-245); for a
	 * pairing question, "Always allow" for the AI app's host (DEC-213).
	 */
	site: boolean;
	/** When it ends unanswered as Don't allow (epoch ms, the worker's clock). */
	expiresAt: number;
}

/** A page tool as the panel lists it. */
export interface ToolView {
	name: string;
	title?: string;
	readOnly: boolean;
	/** Marked `consequentialHint`: tab-mcp asks before every call (DEC-245). */
	consequential: boolean;
	/** Why it is not offered, other than the user's switch. */
	problem?: string;
	/** Its "Offer" switch: off, the user left it out on this site (DEC-245). */
	offered: boolean;
}

/** The tab in front, as the panel shows it. */
export interface TabView {
	/** The pinned tab, closed: `title` is the one it was last shown with, if known. */
	closed?: true;
	/**
	 * The page announced the client library (DEC-207), with the AI apps
	 * connected to it directly (the page's word).
	 */
	library?: { apps: { name: string; host: string }[] };
	/**
	 * Chrome's id of the tab: the panel tells a switch to another tab (the
	 * user's) from a change of the same tab's tools (the page's).
	 */
	tabId?: number;
	title: string;
	host: string;
	/** `undefined`: the extension may not read it, `noAccess` or `access` says why. */
	webmcp?: {
		available: boolean;
		tools: number;
		/** The extension's own WebMCP, given after the page loaded (DEC-223). */
		late?: true;
		/** No WebMCP yet, but the extension's own is on its way (DEC-223). */
		pending?: true;
	};
	/** Why it may not be read, for the panel to put in its own words (EQ 6). */
	noAccess?: NoAccessReason;
	/** Any other reason it could not be read (a page that did not answer). */
	access: string;
	origin?: string;
	tools: ToolView[];
	/**
	 * Its tools can be left out or allowed (a page of an http(s) site; an
	 * opaque origin, "null", would share one entry with every other).
	 */
	canAllow: boolean;
	/**
	 * Every tool of its site runs without asking, consequential ones and
	 * later ones too: "Always allow all tools on <host>" is on (DEC-237).
	 */
	siteAllowed?: true;
	/**
	 * Browser control for its site (iteration 57): `undefined` for a page that
	 * is no http(s) site, and while the organization turned it off.
	 */
	control?: ControlView;
}

/** Browser control for the tab's site, as the panel shows it (iteration 57). */
export interface ControlView {
	origin: string;
	host: string;
	/** What AI apps may do on it (iteration 61): 1 its tools, 2 read, 3 and 4 click and type. */
	level: Level;
	/** The browser grants the origin already: a level above 1 asks nothing. */
	granted: boolean;
	/** Why it can never be switched on here (`control/blocked.ts`). */
	blocked?:
		| { kind: "app"; name: string }
		| { kind: "relay" | "console" | "sign-in" | "vault" };
	/** The address looks like a shop's checkout or a bank: the warning line. */
	money?: true;
}

/** A field of a tool's input, as its "Details" lists it. */
export interface ToolField {
	name: string;
	/** Its type in plain words: "text", "whole number", "one of …". */
	type: string;
	/** The tool needs it. */
	required: boolean;
	/** The page's description of it, "" if none. */
	description: string;
	/**
	 * The fields of an object, or of the objects a list holds; `required`
	 * says whether that object needs them.
	 */
	fields?: ToolField[];
}

/**
 * A page tool's details, for the "Details" button of its row
 * (`worker/tool-details.ts`): the page's texts, cut, invisible characters
 * escaped; the panel shows them as text.
 */
export interface ToolDetails {
	/**
	 * The tool takes input, but not as named fields the panel can list (a
	 * schema of `anyOf`, `$ref`, `additionalProperties` …): `input` is [].
	 */
	unlisted?: true;
	/** The page's description, "" if it gave none. */
	description: string;
	/** What it takes, a field each; `undefined` for a tool that is not offered. */
	input?: ToolField[];
	/** How many more fields it has than `input` lists. */
	more?: number;
}

/** Everything the panel shows. */
export interface PanelState {
	relay: string;
	/**
	 * The relay address the organization set by policy (DEC-238): the panel
	 * shows it fixed. With `problem`, it is not valid: the extension does
	 * not connect (`relay` is then the one it used before).
	 */
	managedRelay?: { relay: string; problem?: string };
	/** off, connecting, retrying, waiting (on, no app yet), on. */
	status: "off" | "connecting" | "retrying" | "waiting" | "on";
	address?: string;
	grants: GrantView[];
	/** Connected to a relay that keeps names for AI apps: they can be renamed. */
	renameApps?: true;
	pairing: boolean;
	code?: string;
	/**
	 * A tool call of a connected AI app runs now, through any of the
	 * extension's tools; also while it waits for the user's answer. The
	 * panel's AI access switch glows while it does and a while after
	 * (DEC-225).
	 */
	calling: boolean;
	/** How many calls "Recent activity" lists (DEC-226), at most `MAX_CALLS`. */
	recentCalls: number;
	/** The last error, until the next connection. */
	problem?: string;
	/** Another tab or program took the address over. */
	replaced?: { sibling: boolean };
	/** Host access on all sites ("Give access to all sites") is granted. */
	allSites: boolean;
	/**
	 * `<all_urls>` is granted (DEC-244): `browser_screenshot` works without
	 * a click on the icon. Not with the old grant of all sites, `http://*\/*`
	 * with `https://*\/*`.
	 */
	pictures?: boolean;
	/** Filling in the code on the relay's pairing page is on (DEC-203). */
	fillCode?: boolean;
	/** Filling in went off by itself: the relay's site was taken away. */
	fillLost?: boolean;
	/** The id of the last "set-fill" the worker handled. */
	fillAnswered?: string;
	/** The AI apps' hosts filled in for without a question, at this relay (DEC-213). */
	fillAlways?: string[];
	/** The last fill without a question, while it is recent: what the panel says. */
	fillNotice?: { text: string; at: number };
	/** The tab AI apps work in (DEC-230): the pinned tab, else the tab in front. */
	tab?: TabView;
	/** The sites above level 1, with their level (Settings, "Sites AI apps can do more on"). */
	controlSites?: { origin: string; level: Level }[];
	/** The organization turned browser control off (policy `browserControl`). */
	controlOff?: true;
	/** "Never ask (YOLO)" is on (DEC-248): AI apps may do anything on every site, without asking. */
	neverAsk?: true;
	/** Hosts browser control went off on because their access was taken away. */
	controlLost?: string[];
	/** Where AI apps' calls go (DEC-230). */
	target?: TargetView;
	/**
	 * Browser-control calls running now, one per tab (iteration 61): the
	 * panel's dock names the AI app and the site, with Stop.
	 */
	working?: WorkingView[];
	/**
	 * Signing in at the relay and the group of browsers (DEC-233): only
	 * where the relay offers it, or while signed in.
	 */
	signIn?: SignInView;
	/**
	 * Without their arguments, which can be large: each question's come once
	 * per panel, in a `question-args` message before the first state that
	 * lists it.
	 */
	questions: QuestionSummary[];
	/** The questions that ran out unanswered in the last few seconds (EQ 13). */
	expired: string[];
}

/** A browser-control call running in a tab, as the panel's dock shows it. */
export interface WorkingView {
	tabId: number;
	/** The AI app's name ("" if the call named none). */
	app: string;
	origin: string;
	host: string;
}

/** A question as the repeated state lists it: all but its arguments. */
export type QuestionSummary = Omit<QuestionView, "args">;

/**
 * A call of an AI app through the extension, as "Recent activity" lists it
 * (DEC-226). Every text is cut and on one line, invisible characters
 * escaped (`worker/recent.ts`); the panel shows it as text.
 */
export interface CallView {
	/** The library's id of the call. */
	id: number;
	/** When it started (ms since the epoch). */
	at: number;
	/** The AI app: its own name ("" if none) and its verified host. */
	app: string;
	host: string;
	/** The tool as the AI app named it. */
	tool: string;
	/** A page tool's or a navigation's site: the tab's origin. */
	site?: string;
	/** The arguments as one line of JSON, cut. */
	args: string;
	state:
		| "running"
		| "waiting"
		| "ok"
		| "failed"
		| "declined"
		| "unanswered"
		| "cancelled"
		| "timeout";
	/** Allowed by the user: in its question, or by "Always allow". */
	allowed?: "once" | "always" | "unasked";
	/** A failed call's error, its first line, cut. */
	error?: string;
}

/** From the service worker. */
export type WorkerMessage =
	| { type: "state"; state: PanelState }
	/** A question's arguments, in full, once per panel. */
	| { type: "question-args"; id: string; args: string }
	/**
	 * The details a panel asked for (`tool-details`); none: the worker has
	 * not read that tool of that tab (the page dropped it, another tab).
	 */
	| { type: "tool-details"; tabId: number; name: string; details?: ToolDetails }
	/** "Recent activity", newest first: once the section opened. */
	| { type: "calls"; calls: CallView[] }
	/** A call added or changed, while the section is open. */
	| { type: "call"; call: CallView };

/**
 * What a panel shows when the worker could not start: the problem, and
 * nothing else to act on. The panel's next message or a panel that opens
 * tries again (`attachPanel`); a start that a Chrome event made meanwhile
 * attaches the panel at its next message.
 */
export function startProblem(error: unknown): PanelState {
	const why = error instanceof Error ? error.message : String(error);
	return {
		relay: "",
		status: "off",
		grants: [],
		pairing: false,
		calling: false,
		recentCalls: 0,
		problem: `The ${PRODUCT} could not start: ${why}. Close and open this panel to try again.`,
		allSites: false,
		questions: [],
		expired: [],
	};
}

/** The sender of a message or port, as far as the checks need it. */
export interface Sender {
	id?: string;
	url?: string;
	tab?: unknown;
	frameId?: number;
}

/**
 * A port from the side panel: this extension's page at the panel's path, not
 * in a tab. A content script's port has `tab`, and its `url` is the page's.
 * `origin`: the extension's pages' origin, `chrome-extension://<id>` unless
 * given (Firefox's is `moz-extension://<a UUID of this installation>`, not
 * the id). `inTab`: a panel page in a tab counts too (the Firefox test build).
 */
export function isPanelSender(
	sender: Sender,
	extensionId: string,
	options: { origin?: string; inTab?: boolean } = {},
): boolean {
	if (sender.id !== extensionId) return false;
	if (sender.tab !== undefined && !options.inTab) return false;
	try {
		const url = new URL(sender.url ?? "");
		// Not `url.origin`: it is "null" for these schemes in some engines.
		return (
			`${url.protocol}//${url.host}` ===
				(options.origin ?? `chrome-extension://${extensionId}`) &&
			url.pathname === PANEL_PATH
		);
	} catch {
		return false;
	}
}

/**
 * The extension's sign-in page (DEC-233): where the relay sends the sign-in's
 * tab back, `runtime.getURL(SIGN_IN_PAGE)`, its only redirect address. Web
 * accessible, so that the relay's redirect may reach it.
 */
export const SIGN_IN_PAGE = "signin.html";

/** What the sign-in page sends the worker: its address's query, as it came. */
export interface SignInReturn {
	type: "signin-return";
	search: string;
}

/** The address the user chose on the sign-in page (DEC-239). */
export interface SignInPick {
	type: "signin-pick";
	email: string;
}

/** What the sign-in page sends the worker. */
export type SignInPageMessage = SignInReturn | SignInPick;

function isSignInPageMessage(message: unknown): message is SignInPageMessage {
	if (typeof message !== "object" || message === null) return false;
	const m = message as { type?: unknown; search?: unknown; email?: unknown };
	return (
		(m.type === "signin-return" && typeof m.search === "string") ||
		(m.type === "signin-pick" && typeof m.email === "string")
	);
}

/**
 * The sign-in page's message, from the extension's own `signin.html` in the
 * top frame of a tab (`origin`: the extension's pages' origin, as for
 * `isPanelSender`): the tab's id, or `undefined` for anything else. A web
 * page may open the page in a tab of its own, with a code of its own: the
 * worker takes it only from the tab its sign-in runs in.
 */
export function signInPageTab(
	message: unknown,
	sender: Sender,
	extensionId: string,
	origin: string,
): number | undefined {
	if (
		sender.id !== extensionId ||
		sender.frameId !== 0 ||
		!isSignInPageMessage(message)
	)
		return undefined;
	const tab = sender.tab as { id?: unknown } | undefined;
	if (typeof tab?.id !== "number") return undefined;
	try {
		const url = new URL(sender.url ?? "");
		return `${url.protocol}//${url.host}` === origin &&
			url.pathname === `/${SIGN_IN_PAGE}`
			? tab.id
			: undefined;
	} catch {
		return undefined;
	}
}

/**
 * A one-off message (`runtime.sendMessage`) the service worker acts on: only
 * a content script's `webmcp-changed`, from a tab. Everything else, from
 * anyone, is ignored: commands come only over the panel's port.
 */
export function isContentEvent(
	message: unknown,
	sender: Sender,
	extensionId: string,
): message is ContentEvent {
	return (
		sender.id === extensionId &&
		sender.tab !== undefined &&
		typeof message === "object" &&
		message !== null &&
		(message as { type?: unknown }).type === "webmcp-changed"
	);
}

/**
 * A content script asks what the extension tells a page that announced the
 * client library (DEC-207): from this extension's content script in a tab's
 * top frame only, as only that one speaks to pages.
 */
export function isHandshakeAsk(
	message: unknown,
	sender: Sender,
	extensionId: string,
): boolean {
	return (
		sender.id === extensionId &&
		sender.tab !== undefined &&
		sender.frameId === 0 &&
		typeof message === "object" &&
		message !== null &&
		(message as { type?: unknown }).type === "handshake"
	);
}

const isString = (value: unknown): value is string => typeof value === "string";

/** A panel command, checked; `undefined` for anything else. */
export function parseCommand(message: unknown): PanelCommand | undefined {
	if (typeof message !== "object" || message === null) return undefined;
	const m = message as Record<string, unknown>;
	switch (m["type"]) {
		case "hello":
			return Number.isInteger(m["windowId"])
				? { type: "hello", windowId: m["windowId"] as number }
				: undefined;
		case "visible":
			return typeof m["visible"] === "boolean"
				? { type: "visible", visible: m["visible"] }
				: undefined;
		case "sync":
		case "connect":
		case "stop":
		case "disconnect-all":
			return { type: m["type"] };
		case "pair":
			return typeof m["on"] === "boolean"
				? { type: "pair", on: m["on"] }
				: undefined;
		case "never-ask":
			return typeof m["on"] === "boolean"
				? { type: "never-ask", on: m["on"] }
				: undefined;
		case "calls":
			return typeof m["open"] === "boolean"
				? { type: "calls", open: m["open"] }
				: undefined;
		case "stop-tab":
			return Number.isInteger(m["tabId"])
				? { type: "stop-tab", tabId: m["tabId"] as number }
				: undefined;
		case "revoke":
			return isString(m["grantId"])
				? { type: "revoke", grantId: m["grantId"] }
				: undefined;
		case "set-relay":
			return isString(m["relay"])
				? { type: "set-relay", relay: m["relay"] }
				: undefined;
		case "set-offered":
			return isString(m["origin"]) &&
				isString(m["name"]) &&
				typeof m["on"] === "boolean"
				? {
						type: "set-offered",
						origin: m["origin"],
						name: m["name"],
						on: m["on"],
					}
				: undefined;
		case "set-allowed-site":
			return isString(m["origin"]) && typeof m["on"] === "boolean"
				? { type: "set-allowed-site", origin: m["origin"], on: m["on"] }
				: undefined;
		case "tool-details":
			return Number.isInteger(m["tabId"]) && isString(m["name"])
				? {
						type: "tool-details",
						tabId: m["tabId"] as number,
						name: m["name"],
					}
				: undefined;
		case "answer":
			return isString(m["id"]) &&
				(m["answer"] === "allow" ||
					m["answer"] === "site" ||
					m["answer"] === "deny")
				? { type: "answer", id: m["id"], answer: m["answer"] }
				: undefined;
		case "set-fill":
			return typeof m["on"] === "boolean" && isString(m["id"])
				? { type: "set-fill", on: m["on"], id: m["id"] }
				: undefined;
		case "forget-fill-host":
			return isString(m["host"])
				? { type: "forget-fill-host", host: m["host"] }
				: undefined;
		case "pin":
			return Number.isSafeInteger(m["tabId"])
				? { type: "pin", tabId: m["tabId"] as number }
				: undefined;
		case "sign-in":
			return isString(m["provider"])
				? { type: "sign-in", provider: m["provider"] }
				: undefined;
		case "sign-in-declined":
		case "sign-out":
		case "dismiss-sign-in-notice":
			return { type: m["type"] };
		case "rename-member":
			return isString(m["member"]) &&
				isString(m["label"]) &&
				m["label"].length <= 256
				? { type: "rename-member", member: m["member"], label: m["label"] }
				: undefined;
		case "rename-app":
			return isString(m["grantId"]) &&
				isString(m["label"]) &&
				m["label"].length <= 256
				? { type: "rename-app", grantId: m["grantId"], label: m["label"] }
				: undefined;
		case "remove-member":
			return isString(m["member"])
				? { type: "remove-member", member: m["member"] }
				: undefined;
		case "revoke-group-grant":
			return isString(m["grantId"])
				? { type: "revoke-group-grant", grantId: m["grantId"] }
				: undefined;
		case "trust-add":
			return isString(m["issuer"]) &&
				m["issuer"] !== "" &&
				m["issuer"].length <= MAX_ISSUER
				? { type: m["type"], issuer: m["issuer"] }
				: undefined;
		case "trust-remove": {
			if (
				!isString(m["issuer"]) ||
				m["issuer"] === "" ||
				m["issuer"].length > MAX_ISSUER
			)
				return undefined;
			if (m["grantId"] === undefined)
				return { type: "trust-remove", issuer: m["issuer"] };
			return isString(m["grantId"])
				? { type: "trust-remove", issuer: m["issuer"], grantId: m["grantId"] }
				: undefined;
		}
		case "set-control":
			return isString(m["origin"]) &&
				(m["level"] === 1 ||
					m["level"] === 2 ||
					m["level"] === 3 ||
					m["level"] === 4) &&
				(m["requested"] === undefined || typeof m["requested"] === "boolean")
				? {
						type: "set-control",
						origin: m["origin"],
						level: m["level"],
						...(m["requested"] === true ? { requested: true } : {}),
					}
				: undefined;
		case "unpin":
			return { type: "unpin" };
		case "show-pinned":
			return { type: "show-pinned" };
		default:
			return undefined;
	}
}
