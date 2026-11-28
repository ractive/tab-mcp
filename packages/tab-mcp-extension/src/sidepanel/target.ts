/**
 * Where AI apps' calls go, as the side panel says it (DEC-230). The card
 * shows that tab, under the heading "AI apps work in" with the pin toggle
 * ("Pin" or "Pinned") beside it; with a tab pinned and another in front,
 * the card ends with the tab the user is on and "Pin this tab instead".
 * All of it is text, not a tooltip (DEC-160).
 */

import type { TabView, TargetView } from "../protocol.ts";

/** What the panel shows of where AI apps work. */
export interface TargetShown {
	/** The card's tab, by its title: "(closed)" after a pinned tab that was closed. */
	title: string;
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
	if (pinned === undefined) {
		const canPin = readable(tab);
		return {
			title,
			pinned: false,
			canPin,
			instead: false,
			note: canPin
				? "Nothing is pinned: AI apps work in the tab in front, and follow it when you switch tabs. Pin keeps them in this tab."
				: "Nothing is pinned: AI apps work in the tab in front. This one can be pinned once tab-mcp may read it.",
		};
	}
	const front = target?.front;
	return {
		title: pinned.closed ? `${title} (closed)` : title,
		pinned: true,
		canPin: false,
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
