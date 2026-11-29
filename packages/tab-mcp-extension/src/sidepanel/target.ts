/**
 * Where AI apps' calls go, as the side panel says it (DEC-230). The card
 * shows that tab, under the heading "AI apps work in": before its title an
 * icon button that pins or unpins it (named for what it does, "Pin this
 * tab" or "Unpin", the owner, 2026-11-28), under the title what the state
 * means ("Follows the tab in front." / "Stays when you switch tabs.");
 * with a tab pinned and another in front, the title goes to the pinned
 * tab, and the card ends with the tab the user is on and "Pin this tab
 * instead". The state is said in text, never in a tooltip alone (DEC-160).
 */

import type { TabView, TargetView } from "../protocol.ts";

/** What the panel shows of where AI apps work. */
export interface TargetShown {
	/** The card's tab, by its title: "(closed)" after a pinned tab that was closed. */
	title: string;
	/** A tab is pinned: the icon is a filled pin (crossed out while not) and the button pressed. */
	pinned: boolean;
	/** Nothing pinned: whether the button can pin the tab shown (the extension may read it). */
	canPin: boolean;
	/** The button's name and tooltip: the action, not the state. */
	pinLabel: "Pin this tab" | "Unpin";
	/** The muted line under the title: what the state means. */
	stateLine: string;
	/** The title is a button that brings the pinned tab to the front. */
	goPinned: boolean;
	/** With a tab pinned and another in front: "You are on …", else `undefined`. */
	frontLine?: string;
	/** "Pin this tab instead" is there: that tab in front may be pinned. */
	instead: boolean;
	/** What the button does, at the card's end. */
	note: string;
}

/** The extension may read the tab: its tools could be read, or it has none. */
const readable = (
	tab: TabView | undefined,
): tab is TabView & { tabId: number } =>
	tab?.tabId !== undefined && tab.webmcp !== undefined;

/** The line under the title while nothing is pinned. */
export const FOLLOWS = "Follows the tab in front.";
/** The line under the title while a tab is pinned. */
export const STAYS = "Stays when you switch tabs.";

export function targetShown(
	tab: TabView | undefined,
	target: TargetView | undefined,
): TargetShown {
	const title = tab === undefined ? "–" : tab.title;
	const pinned = target?.pinned;
	if (pinned === undefined) {
		const canPin = readable(tab);
		return {
			title,
			pinned: false,
			canPin,
			pinLabel: "Pin this tab",
			stateLine: FOLLOWS,
			goPinned: false,
			instead: false,
			note: canPin
				? "Nothing is pinned: AI apps work in the tab in front, and follow it when you switch tabs. The pin before the title keeps them in this tab."
				: "Nothing is pinned: AI apps work in the tab in front. This one can be pinned once tab-mcp may read it.",
		};
	}
	const front = target?.front;
	return {
		title: pinned.closed ? `${title} (closed)` : title,
		pinned: true,
		canPin: false,
		pinLabel: "Unpin",
		stateLine: STAYS,
		goPinned: !pinned.closed && front !== undefined,
		...(front === undefined
			? {}
			: {
					frontLine: `You are on ${front.name === "" ? "a tab tab-mcp may not read" : front.name}.`,
				}),
		instead: front?.canPin === true,
		note: pinned.closed
			? "The pinned tab was closed: AI apps' calls fail until you unpin it or pin another tab."
			: "Pinned: AI apps work in this tab wherever you are, until you unpin it or pin another tab. An AI app can pin a tab too.",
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
