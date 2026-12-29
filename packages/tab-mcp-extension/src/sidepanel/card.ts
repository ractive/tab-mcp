/**
 * What the side panel's "AI access" card shows for a state: the next step is
 * the one that stands out. Off: "Turn on AI access". On with no app paired:
 * the address and the code at once. Apps paired: the apps, and "+ Connect
 * another AI app" as a link, which shows the address and code again. Also the
 * tab card's texts, in the user's words.
 */

import { BROWSER, BROWSER_WITHIN, FIREFOX, STORE_TEXT } from "../browser.ts";
import type { GrantView, PanelState, TabView } from "../protocol.ts";
import type { NoAccessReason } from "../tabs.ts";
import { TEST_BUILD } from "../test-build.ts";

const STATUS_TEXT: Record<PanelState["status"], string> = {
	off: "AI access is off",
	connecting: "Connecting…",
	retrying: "Connection lost · reconnecting…",
	waiting: "Ready · no AI app connected yet",
	on: "Connected",
};

export interface CardView {
	stateText: string;
	/**
	 * The state line is shown. Not while connected with apps paired: their
	 * rows' green dots say it, and a line with a dot and their names above
	 * them reads as one more app. It stays for screen readers (a status).
	 */
	stateShown: boolean;
	/** The AI access switch is on (also while connecting or retrying). */
	switchOn: boolean;
	/** The primary "Turn on AI access". */
	turnOn: boolean;
	/** The address and the code (pairing on in the worker). */
	pairing: boolean;
	/** "+ Connect another AI app". */
	addApp: boolean;
	/** "Done" under the code: only when adding another app. */
	done: boolean;
	/** The address, shown only while pairing. */
	address: string;
	/** What the extension does and which relay it uses: no app paired yet (EQ 7). */
	intro: boolean;
	/** Disconnect works: only while connected, through the relay (EQ 8). */
	disconnect: boolean;
	/** Why the paired apps have no Disconnect now ("" when they have). */
	grantsNote: string;
}

/** The AI app's own name, else its host. */
export const ownName = (grant: Pick<GrantView, "name" | "host">): string =>
	grant.name || grant.host;

/** The user's name for the AI app, if any, then its own: "Work laptop, Claude Code". */
export const bothNames = (grant: GrantView): string =>
	grant.label === undefined
		? ownName(grant)
		: `${grant.label}, ${ownName(grant)}`;

/**
 * The connected AI apps by name, each name once: "Claude Code (3), ChatGPT".
 * One the user renamed is listed under that name.
 */
export function appNames(
	grants: readonly Pick<GrantView, "name" | "host" | "label">[],
): string {
	const counts = new Map<string, number>();
	for (const g of grants) {
		const name = g.label ?? ownName(g);
		counts.set(name, (counts.get(name) ?? 0) + 1);
	}
	return [...counts]
		.map(([name, n]) => (n > 1 ? `${name} (${n})` : name))
		.join(", ");
}

/** The card for `state`; `adding`: the user asked to add another app. */
export function cardView(state: PanelState, adding: boolean): CardView {
	const connected = state.status === "waiting" || state.status === "on";
	// The AI apps connected to all the browsers of the account count too (DEC-233).
	const grants = [...state.grants, ...(state.signIn?.grants ?? [])];
	const paired = grants.length > 0;
	const pairing = connected && (!paired || adding);
	return {
		stateText:
			state.status === "on"
				? `Connected · ${appNames(grants)}`
				: state.status === "off" && paired
					? "AI access is off · your AI apps are kept for next time"
					: STATUS_TEXT[state.status],
		stateShown: !(state.status === "on" && paired),
		switchOn: state.status !== "off",
		turnOn: state.status === "off",
		pairing,
		addApp: connected && paired && !pairing,
		done: pairing && paired,
		address: pairing ? (state.address ?? "") : "",
		intro: !paired,
		disconnect: connected,
		grantsNote:
			!paired || connected
				? ""
				: state.status === "off"
					? "Turn on AI access to disconnect an AI app."
					: "You can disconnect an AI app once the connection is back.",
	};
}

/**
 * The small line under an AI app's name: its own name where the user gave it
 * another, its host, how it is connected, and the browser it was connected
 * with. That one is a hint (the browser said it), so it comes last and only
 * says how the app was connected.
 */
export function appDetails(grant: GrantView, group: boolean): string {
	return [
		grant.label === undefined ? "" : grant.name,
		grant.label !== undefined || grant.name !== "" ? grant.host : "",
		group && grant.autoConnect !== undefined
			? `auto-connect from ${grant.autoConnect.name}`
			: "",
		group ? "all your browsers" : "",
		grant.browser === undefined ? "" : `connected using ${grant.browser}`,
	]
		.filter((t) => t !== "")
		.join(" · ");
}

const isSignedIn = (state: PanelState): boolean =>
	state.signIn !== undefined &&
	(state.signIn.members !== undefined || state.signIn.account !== undefined);

/**
 * The button's own words: signed in it also signs this browser out, and
 * says so before the first click (owner, 2026-11-29: "I pressed disconnect
 * all AI apps, and then I was also signed out").
 */
export function disconnectAllLabel(state: PanelState): string {
	return isSignedIn(state)
		? "Disconnect all AI apps and sign out"
		: "Disconnect all AI apps";
}

/**
 * What "Disconnect all AI apps" asks before it acts, "" when it acts at once:
 * it replaces this browser's secret, so every AI app connected to it has to
 * connect again, and, signed in (DEC-233), this browser leaves the group of
 * its account, which the AI apps connected to all of them reached it through.
 * "Never ask" goes off with it (DEC-254), said while it is on.
 */
export function disconnectAllNote(state: PanelState): string {
	const own = state.grants.length > 0;
	const signIn = state.signIn;
	const signedIn = isSignedIn(state);
	if (!own && !signedIn && (signIn?.grants?.length ?? 0) === 0) return "";
	const parts = [
		own
			? "This disconnects every AI app connected to this browser. Each one has to be connected again with a new code."
			: "",
		signedIn
			? `${own ? "It also signs" : "This signs"} this browser out: the AI apps connected to all your browsers can no longer reach this one.`
			: "",
		state.neverAsk === true ? "It also turns off Never ask (YOLO)." : "",
		"Click again to confirm.",
	];
	return parts.filter((p) => p !== "").join(" ");
}

/** What the extension does, with the relay's host, for a first look (EQ 7). */
export function introText(relay: string): string {
	let host = relay;
	try {
		host = new URL(relay).host || relay;
	} catch {
		// Shown as it is.
	}
	return `Lets an AI app such as Claude or ChatGPT work with a page in this browser: see which page it is, navigate it and use its tools. The connection goes through the tab-mcp server at ${host}.`;
}

/**
 * The words in the click's line after which the panel shows the
 * extension's own icon (`main.ts`), so that the user knows what to look for.
 */
export const ICON_AFTER = "Click the tab-mcp icon";

// Where an icon that is not pinned sits: Chrome's puzzle-piece (Extensions)
// menu; Firefox's extensions panel, which its Extensions button (a puzzle
// piece, Firefox 109 and later) opens.
const CLICK_ICON = FIREFOX
	? `${ICON_AFTER} in Firefox's toolbar or extensions panel to let it read this page. Firefox asks again on every new page.`
	: `${ICON_AFTER} in ${BROWSER_WITHIN}'s toolbar or puzzle-piece menu to let it read this tab.`;
// A pinned tab that is not in front: the click is there, not here (the
// card's title goes to it).
const CLICK_ICON_PINNED = FIREFOX
	? "Go to the pinned tab and click the tab-mcp icon there, in Firefox's toolbar or extensions panel, to let it read that page. Firefox asks again on every new page."
	: `Go to the pinned tab and click the tab-mcp icon there, in ${BROWSER_WITHIN}'s toolbar or puzzle-piece menu, to let it read that tab.`;
const BROWSER_PAGE = `${BROWSER} does not let extensions read browser pages.`;

/**
 * Why the tab cannot be read, in the panel's words (EQ 6). Chrome hides the
 * address of a page the extension may not read and of its own pages alike:
 * with host access on all sites a hidden address can only be a browser page,
 * without it either, and the click on the icon helps only on a web page.
 * `pinned`: the card's tab is a pinned tab that is not in front
 * (`cardSubject`), so the click is in that tab.
 */
export function noAccessText(
	reason: NoAccessReason,
	allSites: boolean,
	pinned = false,
): string {
	const click = pinned ? CLICK_ICON_PINNED : CLICK_ICON;
	switch (reason) {
		case "hidden":
			return allSites ? BROWSER_PAGE : click;
		case "no-grant":
			return click;
		case "browser-page":
			return BROWSER_PAGE;
		case "web-store":
			return STORE_TEXT;
		case "not-site":
			return "tab-mcp can only read web pages (http or https).";
	}
}

/**
 * The tab card's line about the page's tools, when it has none to list
 * (EQ 7): none while the extension's own WebMCP is on its way, and its own
 * line for a page that got it late and registered nothing (DEC-223).
 */
export function webmcpNote(
	tab: TabView | undefined,
): "no-webmcp" | "late-webmcp" | "no-tools" | undefined {
	if (tab?.webmcp === undefined || tab.webmcp.pending) return undefined;
	if (!tab.webmcp.available) return "no-webmcp";
	if (tab.webmcp.tools > 0) return undefined;
	return tab.webmcp.late ? "late-webmcp" : "no-tools";
}

/** "A", "A and B", "A, B and C". */
const listOf = (names: string[]) =>
	names.length < 2
		? (names[0] ?? "")
		: `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * The tab card's lines about a page with the client library (DEC-207): that
 * it has tab-mcp built in (`builtIn`), and which AI apps connected to the
 * extension are connected to the page directly too (`both`), by name and
 * host as the page announced them. Such an app sees the page's tools twice.
 */
export function libraryNotes(
	tab: TabView | undefined,
	grants: PanelState["grants"],
	subject = "this page",
): { builtIn: boolean; both?: string } {
	const library = tab?.library;
	if (library === undefined) return { builtIn: false };
	const names = [
		...new Set(
			grants
				.filter((g) =>
					library.apps.some((a) => a.host === g.host && a.name === g.name),
				)
				.map((g) => (g.name ? `${g.name} (${g.host})` : g.host)),
		),
	];
	if (names.length === 0) return { builtIn: true };
	const one = names.length === 1;
	return {
		builtIn: true,
		both: `${listOf(names)} ${one ? "is" : "are"} also connected to ${subject} directly, so ${one ? "it sees" : "they see"} the page's tools twice. Disconnect ${one ? "it" : "them"} in one place: above in this panel, or on the page.`,
	};
}

/** A confirming click this soon after the first one (a double click) counts as nothing. */
export const CONFIRM_DELAY_MS = 750;
/** The test build's delay (`TEST_BUILD`): its tests need not sit it out. */
export const TEST_CONFIRM_DELAY_MS = 100;
/** The delay of this build. */
export const confirmDelayMs = TEST_BUILD
	? TEST_CONFIRM_DELAY_MS
	: CONFIRM_DELAY_MS;

/**
 * How long a question must have been shown before its Allow counts, and how
 * long the focus must have been in the panel, or a pointer that did not come
 * in over the panel's edge over it (DEC-253). As long as Chrome's own
 * permission questions ignore a click.
 */
export const ALLOW_DELAY_MS = 500;
/** The test build's wait (`TEST_BUILD`): its tests need not sit it out. */
export const TEST_ALLOW_DELAY_MS = 100;
/** The wait of this build. */
export const allowDelayMs = TEST_BUILD ? TEST_ALLOW_DELAY_MS : ALLOW_DELAY_MS;

/** How long a control waits after the layout moved under the pointer (EQ 11). */
export const MOVED_DELAY_MS = 750;
/** The wait of this build. */
export const movedDelayMs = TEST_BUILD ? TEST_ALLOW_DELAY_MS : MOVED_DELAY_MS;

/**
 * What is left of a wait after a move, for a mouse that comes into the panel
 * `now` (DEC-256): nothing, once what moved has been in its new place for as
 * long as a question before its Allow. Sooner the wait stays: the user may
 * have aimed at what was there before.
 */
export function waitForMouse(until: number, now: number): number {
	return now >= until - movedDelayMs + allowDelayMs ? 0 : until;
}

/** Whether a second click, `now`, confirms a first one at `armedAt`. */
export function confirms(armedAt: number, now: number): boolean {
	return now - armedAt >= confirmDelayMs;
}

/** How long the switch shows the user's flip while waiting for the worker. */
export const SWITCH_WAIT_MS = 10_000;

/** The user's last flip of the AI access switch, until the state follows. */
export interface SwitchIntent {
	on: boolean;
	until: number;
}

/**
 * The switch as shown: the user's flip, until a state that matches it comes
 * (a state sent before the connect or stop was done would flip it back) or
 * the wait runs out.
 */
export function switchShown(
	stateOn: boolean,
	intent: SwitchIntent | undefined,
	now: number,
): { checked: boolean; intent: SwitchIntent | undefined } {
	if (intent === undefined || stateOn === intent.on || now >= intent.until)
		return { checked: stateOn, intent: undefined };
	return { checked: intent.on, intent };
}

/**
 * Call `redraw` once `intent` has run out, if it is still the user's last
 * flip (`current()`): `switchShown` drops it only when it is asked again.
 */
export function switchExpiry(
	intent: SwitchIntent,
	current: () => SwitchIntent | undefined,
	redraw: () => void,
	now: () => number = Date.now,
	schedule: (run: () => void, ms: number) => unknown = setTimeout,
): void {
	schedule(
		() => {
			if (current() === intent) redraw();
		},
		Math.max(0, intent.until - now()),
	);
}

/** The switch for a whole site (DEC-237), with the host as the tab card shows it. */
export const alwaysAllowSite = (host: string): string =>
	`Always allow all tools on ${host}`;
/**
 * What it adds, under it, plainly (DEC-245): the tools the site marks to
 * confirm, which nothing else lets run unasked, and those nobody has seen yet.
 */
export const ALLOW_SITE_NOTE =
	"Also the tools this site marks to confirm, such as an order or a payment, and the tools it offers later.";

/**
 * "Always allow all tools on <host>": there where tools can be allowed and
 * the page lists some, and wherever it is on, so that it can be turned off
 * on a page of the site without tools.
 */
export function allowSiteView(tab: TabView | undefined): {
	shown: boolean;
	checked: boolean;
} {
	const checked = tab?.canAllow === true && tab.siteAllowed === true;
	return {
		shown: tab?.canAllow === true && (tab.tools.length > 0 || checked),
		checked,
	};
}

/**
 * What the tools' switches do on `site`, and when tab-mcp asks (DEC-245): a
 * line over the tool list, for everyone, not a tooltip on each switch
 * (DEC-160).
 */
export const toolsNote = (site: string, neverAsk = false): string =>
	`Offer, off: tab-mcp leaves the tool out on ${site}, for every connected AI app. ${
		neverAsk
			? "tab-mcp does not ask you before any of them while Never ask (YOLO) is on."
			: "tab-mcp asks you before the tools marked “always asks”; about the others, the AI app decides."
	}`;

/** The tools fold's line (iteration 61): "This page's tools (5)". */
export const toolsTitle = (count: number): string =>
	`This page's tools (${count})`;

/**
 * What the tools fold says at its end without being opened: how many ask
 * first, how many are left out (DEC-245); every one runs without asking
 * while "Always allow all tools on <host>" is on, and none asks while
 * "Never ask" is (the strip says why).
 */
export function toolsValue(tab: TabView | undefined, neverAsk = false): string {
	const tools = tab?.tools ?? [];
	if (tools.length === 0) return "";
	const leftOut = tools.filter(
		(t) => t.problem !== undefined || !t.offered,
	).length;
	const asks = tools.filter(
		(t) => t.problem === undefined && t.offered && t.consequential,
	).length;
	const parts = [
		!neverAsk && tab?.canAllow === true && tab.siteAllowed === true
			? "all run without asking"
			: asks > 0 && !neverAsk
				? `${asks} ask${asks === 1 ? "s" : ""} first`
				: neverAsk
					? "none ask"
					: "none ask first",
		...(leftOut > 0 ? [`${leftOut} left out`] : []),
	];
	return parts.join(" · ");
}

/** A consequential tool's badge (DEC-245). */
export const ALWAYS_ASKS = "always asks";
/**
 * Its badge while "Always allow all tools on <host>" is on: that switch, over
 * the list, says why. As wide as "always asks" (style.css), so that no row
 * wraps or unwraps with the switch.
 */
export const RUNS_UNASKED = "won't ask";
/** Its badge while "Never ask (YOLO)" is on (DEC-248). */
export const NEVER_ASKS = "runs without asking: Never ask (YOLO) is on";

/** What a tool's row shows at its end, before "Details" (DEC-245). */
export interface ToolRowView {
	/** What it does, if the page says: read only, or ask first. */
	badge?: { text: string; kind: "" | "asks" | "unasked" };
	/** Its "Offer" switch, where tools can be left out and it has no other problem. */
	offer: boolean;
}

/** The row of `tool` in `tab`'s list. */
export function toolRowView(
	tab: TabView | undefined,
	tool: TabView["tools"][number],
	neverAsk = false,
): ToolRowView {
	if (tool.problem !== undefined)
		return { badge: { text: "left out", kind: "" }, offer: false };
	const offer = tab?.canAllow === true;
	if (tool.consequential)
		return {
			badge: neverAsk
				? { text: NEVER_ASKS, kind: "" }
				: offer && tab?.siteAllowed === true
					? { text: RUNS_UNASKED, kind: "unasked" }
					: { text: ALWAYS_ASKS, kind: "asks" },
			offer,
		};
	if (tool.readOnly) return { badge: { text: "only reads", kind: "" }, offer };
	return { offer };
}
