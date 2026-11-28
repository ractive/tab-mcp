/**
 * Where AI apps' calls go, as the side panel says it (DEC-230). The card
 * shows that tab, under the heading "AI apps work in" with the pin toggle
 * ("Pin" or "Pinned") beside it; with a tab pinned and another in front,
 * the card ends with the tab the user is on and "Pin this tab instead".
 * Signed in (DEC-233), a line names the browser of the group calls go to,
 * and with the group's pin in another browser the card shows none of this
 * browser's tabs: that browser alone shows the tab's tools and switches.
 * All of it is text, not a tooltip (DEC-160).
 */

import type { TabView, TargetView } from "../protocol.ts";

/** What the panel shows of where AI apps work. */
export interface TargetShown {
	/** The card's tab, by its title: "(closed)" after a pinned tab that was closed. */
	title: string;
	/** Signed in: the browser calls go to, under the title (not when the title names it); else `undefined`. */
	browserLine?: string;
	/** The group's pin is in another browser: no tab of this one, no tools. */
	elsewhere: boolean;
	/** A tab is pinned: the toggle says "Pinned" and is pressed. */
	pinned: boolean;
	/** Nothing pinned: whether "Pin" can pin the tab shown (the extension may read it). */
	canPin: boolean;
	/** With a tab pinned and another in front: "You are on …", else `undefined`. */
	frontLine?: string;
	/** "Pin this tab instead" is there: that tab in front may be pinned. */
	instead: boolean;
	/** What the toggle does, at the card's end. */
	note: string;
}

/** The extension may read the tab: its tools could be read, or it has none. */
const readable = (
	tab: TabView | undefined,
): tab is TabView & { tabId: number } =>
	tab?.tabId !== undefined && tab.webmcp !== undefined;

export function targetShown(
	tab: TabView | undefined,
	target: TargetView | undefined,
): TargetShown {
	const title = tab === undefined ? "–" : tab.title;
	const pinned = target?.pinned;
	const browser = target?.browser;
	// Signed in, the pin is the group's (DEC-233).
	const group =
		browser === undefined ? "" : " The pin is the same in all your browsers.";
	if (pinned === undefined && target?.elsewhere !== true) {
		const canPin = readable(tab);
		return {
			title,
			...(browser === undefined
				? {}
				: {
						browserLine: browser.self
							? "This browser"
							: `Calls go to the tab in front of ${browser.label}, the browser you used last.`,
					}),
			elsewhere: false,
			pinned: false,
			canPin,
			instead: false,
			note: canPin
				? `Nothing is pinned: AI apps work in the tab in front, and follow it when you switch tabs. Pin keeps them in this tab.${group}`
				: `Nothing is pinned: AI apps work in the tab in front. This one can be pinned once tab-mcp may read it.${group}`,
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
		// Chrome · work"), its tab is not shown here.
		return {
			title,
			elsewhere: true,
			pinned: true,
			canPin: false,
			...frontPart,
			note: "Pinned in another of your browsers: AI apps work in that tab wherever you are, until you unpin it or pin another tab. Pinned unpins it in all your browsers.",
		};
	return {
		title: pinned.closed ? `${title} (closed)` : title,
		...(browser === undefined ? {} : { browserLine: "This browser" }),
		elsewhere: false,
		pinned: true,
		canPin: false,
		...frontPart,
		note: pinned.closed
			? `The pinned tab was closed: AI apps' calls fail until you unpin it or pin another tab.${group}`
			: `Pinned: AI apps work in this tab wherever you are, until you unpin it or pin another tab. An AI app can pin a tab too.${group}`,
	};
}
