/**
 * Where AI apps' calls go, as the side panel says it (DEC-230): a line in
 * the card of the tab in front, not a tooltip (DEC-160), the pin toggle
 * ("Pin" or "Pinned") and "Pin this tab instead".
 */

import type { TabView, TargetView } from "../protocol.ts";

export const TARGET_PREFIX = "AI apps work in: ";

/** What the panel shows of where AI apps work. */
export interface TargetShown {
	/** The line: the tab calls go to, by its title. */
	line: string;
	/** A tab is pinned: the toggle says "Pinned" and is pressed. */
	pinned: boolean;
	/** Nothing pinned: whether "Pin" can pin the tab in front (the extension may read it). */
	canPin: boolean;
	/** "Pin this tab instead" is there: the tab in front, readable, is not the pinned tab. */
	instead: boolean;
	/** What the toggle does, under it. */
	note: string;
}

/** The extension may read the tab in front: its tools could be read, or it has none. */
const readable = (
	tab: TabView | undefined,
): tab is TabView & { tabId: number } =>
	tab?.tabId !== undefined && tab.webmcp !== undefined;

export function targetShown(
	tab: TabView | undefined,
	target: TargetView | undefined,
): TargetShown {
	const pinned = target?.pinned;
	if (pinned === undefined) {
		const canPin = readable(tab);
		return {
			line: `${TARGET_PREFIX}${canPin ? tab.title : "the tab in front"}`,
			pinned: false,
			canPin,
			instead: false,
			note: canPin
				? "Nothing is pinned: AI apps work in the tab in front, and follow it when you switch tabs. Pin keeps them in this tab."
				: "Nothing is pinned: AI apps work in the tab in front. This one can be pinned once tab-mcp may read it.",
		};
	}
	const title = pinned.title === "" ? undefined : pinned.title;
	return {
		line: pinned.closed
			? `${TARGET_PREFIX}${title ?? "the pinned tab"} (closed)`
			: `${TARGET_PREFIX}${title ?? "a tab tab-mcp may not read now"}`,
		pinned: true,
		canPin: false,
		instead: readable(tab) && tab.tabId !== pinned.tabId,
		note: pinned.closed
			? "The pinned tab was closed: AI apps' calls fail until you unpin it or pin another tab."
			: "AI apps work in the pinned tab wherever you are, until you unpin it or pin another tab. An AI app can pin a tab too.",
	};
}
