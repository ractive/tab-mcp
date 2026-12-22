/**
 * Where AI apps' calls go, as the side panel says it (DEC-230). The card
 * shows that tab, under the heading "AI apps work in": before its title an
 * icon button that pins or unpins it (named for what it does, "Pin this
 * tab" or "Unpin", the owner, 2026-11-28), under the title what the state
 * means ("Follows the tab in front." / "Stays when you switch tabs.");
 * with a tab pinned and another in front, the title goes to the pinned
 * tab, and the card ends with the tab the user is on and "Pin this tab
 * instead". Signed in (DEC-233), the line under the title names the
 * browser of the group calls go to, and with the group's pin in another
 * browser the card shows
 * none of this browser's tabs ("A tab in <browser>", the button filled,
 * "Unpin" unpinning for the group, no link): that browser alone shows the
 * tab's tools and switches. The state is said in text, never in a tooltip
 * alone (DEC-160).
 *
 * The tab in front on the website of a connected AI app (a chat on
 * claude.ai, typed in this browser): the app would work in its own chat,
 * and the card says so there, with the way out (owner, 2026-11-30; before,
 * a standing note under the address said it to everyone).
 */

import type { TabView, TargetView } from "../protocol.ts";

/** What the panel shows of where AI apps work. */
export interface TargetShown {
	/** The card's tab, by its title: "(closed)" after a pinned tab that was closed. */
	title: string;
	/** The group's pin is in another browser: no tab of this one, no tools. */
	elsewhere: boolean;
	/** A tab is pinned: the icon is a filled pin (crossed out while not) and the button pressed. */
	pinned: boolean;
	/** Nothing pinned: whether the button can pin the tab shown (the extension may read it). */
	canPin: boolean;
	/** The button's name and tooltip: the action, not the state. */
	pinLabel: "Pin this tab" | "Unpin";
	/** The muted line under the title: what the state means; signed in, in which browser. */
	stateLine: string;
	/** The title is a button that brings the pinned tab to the front. */
	goPinned: boolean;
	/** With a tab pinned and another in front: "You are on …", else `undefined`. */
	frontLine?: string;
	/** "Pin this tab instead" is there: that tab in front may be pinned. */
	instead: boolean;
	/** At the card's end: what the line under the title does not say (how to pin, until when). */
	note: string;
	/** Nothing pinned, and the tab in front is a connected AI app's own website. */
	ownSite: boolean;
}

/** A host as two of them are compared: no "www." in front. */
const site = (host: string): string => host.replace(/^www\./, "");

/** A connected AI app, as far as the card needs it. */
export interface ConnectedApp {
	name: string;
	host: string;
}

/**
 * AI apps that are not a website although their verified host is one:
 * Claude Code runs in a terminal, and its client id is on claude.ai. By the
 * app's own name, all the panel knows of an app of the account besides the
 * host (owner, 2026-11-30: with Claude Code connected, claude.ai was called
 * "your AI app's own website").
 */
const NOT_A_WEBSITE: ReadonlySet<string> = new Set(["Claude Code"]);

/**
 * The tab is on the website of one of `apps`: the same host as the app's
 * verified one (claude.ai, chatgpt.com), no list of AI app sites to keep.
 * Only where the extension may see the tab's address (else `host` is "").
 */
function onAppSite(
	tab: TabView | undefined,
	apps: readonly ConnectedApp[],
): boolean {
	const host = site(tab?.host ?? "");
	return (
		host !== "" &&
		apps.some((a) => !NOT_A_WEBSITE.has(a.name) && site(a.host) === host)
	);
}

/** The extension may read the tab: its tools could be read, or it has none. */
const readable = (
	tab: TabView | undefined,
): tab is TabView & { tabId: number } =>
	tab?.tabId !== undefined && tab.webmcp !== undefined;

/** The sentence over the title while nothing is pinned (iteration 61). */
export const FOLLOWS = "AI apps work in this tab, the one in front.";
/** The sentence over the title while a tab is pinned. */
export const STAYS =
	"AI apps work in this tab, also when you switch to another.";
/** The sentence while the pinned tab is not the one in front. */
export const STAYS_OTHER =
	"AI apps work in the pinned tab, also when you switch to another.";
/** The sentence while the group's pin is in another browser (DEC-233). */
export const STAYS_ELSEWHERE =
	"AI apps work in a tab pinned in another of your browsers.";

/**
 * The line under the title, signed in (DEC-233): in which browser of the
 * group. Nothing pinned, the tab in front of this browser or of the one
 * used last; pinned in this browser, this one. (The group's pin in another
 * browser: the title names it.)
 */
function stateLine(
	pinned: boolean,
	browser: TargetView["browser"],
	other = false,
): string {
	if (browser === undefined)
		return pinned ? (other ? STAYS_OTHER : STAYS) : FOLLOWS;
	if (pinned)
		return other
			? "AI apps work in the pinned tab, in this browser, also when you switch to another."
			: "AI apps work in this tab, in this browser, also when you switch to another.";
	return browser.self
		? "AI apps work in this tab, the one in front of this browser."
		: `AI apps work in the tab in front of ${browser.label}.`;
}

/**
 * The sentence over the title after "Pin", or after "Unpin": the card keeps
 * room for it, so that neither moves the title. "" with the pin in another
 * browser, or on a tab not in front: the card then shows another tab.
 */
export function where(target: TargetView | undefined): string {
	if (target?.elsewhere === true || target?.front !== undefined) return "";
	const pinned = target?.pinned !== undefined;
	const browser = target?.browser;
	return stateLine(
		!pinned,
		browser === undefined ? undefined : { ...browser, self: true },
	);
}

/** `apps`: the connected AI apps, of this browser and of the account. */
export function targetShown(
	tab: TabView | undefined,
	target: TargetView | undefined,
	apps: readonly ConnectedApp[] = [],
): TargetShown {
	const title = tab === undefined ? "–" : tab.title;
	const pinned = target?.pinned;
	const browser = target?.browser;
	// Signed in, the pin is the group's (DEC-233).
	const group =
		browser === undefined ? "" : " All your browsers share one pin.";
	if (pinned === undefined && target?.elsewhere !== true) {
		const canPin = readable(tab);
		// Not while another browser of the account has the tab in front
		// that AI apps work in: this one's is then not theirs.
		const ownSite = browser?.self !== false && onAppSite(tab, apps);
		return {
			title,
			elsewhere: false,
			pinned: false,
			canPin,
			pinLabel: "Pin this tab",
			stateLine: stateLine(false, browser),
			goPinned: false,
			instead: false,
			// On the AI app's own website the notice says which tab to pin:
			// not this one, and nothing is left to say here.
			// No word on how to pin: the pin's name and tooltip say it, and
			// a hint that repeats its button is one line too many (owner,
			// 2026-12-06).
			note: ownSite
				? ""
				: canPin
					? group.trim()
					: `You can pin this tab once tab-mcp may read it.${group}`,
			ownSite,
		};
	}
	const front = target?.front;
	const frontPart = {
		...(front === undefined
			? {}
			: {
					frontLine: `You are on ${front.name === "" ? "a tab tab-mcp may not read" : front.name}.`,
				}),
		instead: front?.canPin === true,
	};
	if (pinned === undefined)
		// The group's pin, in another browser: the title names it ("A tab in
		// Chrome · work"), its tab is not shown here and not a link.
		return {
			title,
			elsewhere: true,
			pinned: true,
			canPin: false,
			pinLabel: "Unpin",
			stateLine: STAYS_ELSEWHERE,
			goPinned: false,
			...frontPart,
			note: "Unpin applies to all your browsers.",
			ownSite: false,
		};
	return {
		title: pinned.closed ? `${title} (closed)` : title,
		elsewhere: false,
		pinned: true,
		canPin: false,
		pinLabel: "Unpin",
		stateLine: stateLine(true, browser, front !== undefined),
		goPinned: !pinned.closed && front !== undefined,
		...frontPart,
		// The sentence over the title says what the pin does (iteration 61).
		note: pinned.closed
			? `The pinned tab was closed. AI apps cannot work until you unpin it or pin another tab.${group}`
			: group.trim(),
		ownSite: false,
	};
}

/**
 * What the card's notices call its tab, the one place that decides it: the
 * pinned tab while it is not the tab in front, else "this page", as when
 * the tab shown is the one the user is on.
 */
export interface CardSubject {
	/** At a sentence's start: "This page" or "The pinned tab". */
	Subject: string;
	/** Inside a sentence: "this page" or "the pinned tab". */
	subject: string;
	/** The card's tab is a pinned tab that is not in front. */
	pinnedElsewhere: boolean;
}

export function cardSubject(target: TargetView | undefined): CardSubject {
	const pinnedElsewhere =
		target?.pinned !== undefined && target.front !== undefined;
	return pinnedElsewhere
		? { Subject: "The pinned tab", subject: "the pinned tab", pinnedElsewhere }
		: { Subject: "This page", subject: "this page", pinnedElsewhere };
}
