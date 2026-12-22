/**
 * What differs between Chrome and Firefox (iteration 44), in one place:
 * Chrome's side panel is Firefox's sidebar, and Firefox's notifications have
 * no buttons. The build decides (`scripts/build.ts --firefox`, a `define`);
 * without it (the unit tests) it is Chrome.
 */

import type { PanelCommand } from "./protocol.ts";

declare const TAB_MCP_FIREFOX: boolean | undefined;

/** `true` in the Firefox build only. */
export const FIREFOX: boolean =
	typeof TAB_MCP_FIREFOX !== "undefined" && TAB_MCP_FIREFOX;

/** What the browser says of itself: `navigator`, the parts read here. */
export interface BrowserSigns {
	userAgent?: string;
	/** Chromium's User-Agent Client Hints (not in Firefox). */
	userAgentData?: { brands?: readonly { brand: string }[] };
}

/**
 * The browser's name, for the texts that name it: Firefox (the build), or
 * of the Chromium browsers that get the Chrome build Edge and Chrome by
 * their brands (`navigator.userAgentData`), Edge also by "Edg/" in the user
 * agent where there are none. `undefined` for the rest (Brave, Opera,
 * Vivaldi, Chromium and Chrome for Testing say only "Chromium"): no name is
 * better than a wrong one.
 */
export function browserNamed(
	firefox: boolean,
	signs: BrowserSigns | undefined,
): "Firefox" | "Edge" | "Chrome" | undefined {
	if (firefox) return "Firefox";
	const brands = signs?.userAgentData?.brands?.map((b) => b.brand) ?? [];
	if (brands.includes("Microsoft Edge")) return "Edge";
	if (brands.includes("Google Chrome")) return "Chrome";
	if (brands.length === 0 && /\bEdg\//.test(signs?.userAgent ?? ""))
		return "Edge";
	return undefined;
}

/** The browser's name at the start of a sentence: "Edge asks you first", "Your browser asks you first". */
export function browserAtStart(name: string | undefined): string {
	return name ?? "Your browser";
}

/** The browser's name within a sentence: "in Edge's toolbar", "in your browser's toolbar". */
export function browserWithin(name: string | undefined): string {
	return name ?? "your browser";
}

const NAMED = browserNamed(
	FIREFOX,
	(globalThis as { navigator?: BrowserSigns }).navigator,
);

/** The browser's name at the start of a sentence, in the panel's, the notifications' and the tools' words. */
export const BROWSER: string = browserAtStart(NAMED);

/** The browser's name within a sentence ("your browser" where it has none). */
export const BROWSER_WITHIN: string = browserWithin(NAMED);

/** What the panel is called: Chrome's side panel, Firefox's sidebar. */
export const PANEL: string = FIREFOX ? "sidebar" : "side panel";

/** The extension's name, the same in every browser (DEC-193). */
export const PRODUCT = "tab-mcp browser extension";

/**
 * The panel's static texts that name the browser: by element id, the text
 * that replaces index.html's (which names no browser) as the panel starts.
 */
export const PANEL_TEXTS: Readonly<Record<string, string>> = {
	"host-access-note": `This lets tab-mcp read every ${FIREFOX ? "page" : "tab"} without a click. ${BROWSER} asks you first.`,
	// Settings' one place for the permission (iteration 61): what it is for.
	"all-sites-note": `To take screenshots, and to read every ${FIREFOX ? "page" : "tab"} without a click on tab-mcp's icon. ${BROWSER} asks you first.`,
};

/**
 * The words after "Give access to all sites" on the panel's button, per
 * browser: none now (the owner may add one, "(recommended)" say). The one
 * place of the button's label is `allSitesButton`.
 */
const ALL_SITES_SUFFIX: Readonly<{ chrome: string; firefox: string }> = {
	chrome: "",
	firefox: "",
};

/** The panel's button that asks for access to all sites, as it reads. */
export const allSitesButton: string = [
	"Give access to all sites",
	FIREFOX ? ALL_SITES_SUFFIX.firefox : ALL_SITES_SUFFIX.chrome,
]
	.filter((part) => part !== "")
	.join(" ");

/** The pages the browser keeps extensions out of, in the user's words. */
export const STORE_TEXT: string = FIREFOX
	? "Firefox does not let extensions read addons.mozilla.org and Mozilla's account and support sites."
	: `${BROWSER} does not let extensions read the Chrome Web Store.`;

/**
 * What a sign-in at the relay sends besides what the extension always does:
 * the e-mail address the provider gives, and the sign-in itself. Firefox's
 * optional data collection permissions (Firefox 140), asked for when the
 * user starts a sign-in (`askBeforeSignIn`); Chrome has none.
 */
export const SIGN_IN_DATA = [
	"personallyIdentifyingInfo",
	"authenticationInfo",
] as const;

/**
 * What the panel says when the user did not allow `SIGN_IN_DATA`: true
 * signed out and for a browser signed in that signs in again ("Sign in
 * again", Settings > Auto-connect), which stays signed in.
 */
export const SIGN_IN_DECLINED =
	"Signing in needs your permission to share your e-mail address with the relay.";

/** Firefox's `permissions.request`, the part used here. */
export type RequestDataCollection = (permissions: {
	data_collection: string[];
}) => Promise<boolean>;

/**
 * The panel's `send`, in Firefox: "Sign in with …" asks for `SIGN_IN_DATA`
 * first, at once in the click (it needs the user's gesture). Firefox
 * answers without asking when the user allowed it before. Allowed, the
 * sign-in starts; not, or not asked (Firefox refused the request), the
 * worker says why (`sign-in-declined`). Every other command goes as it is.
 */
export function askBeforeSignIn(
	send: (command: PanelCommand) => void,
	request: RequestDataCollection,
): (command: PanelCommand) => void {
	return (command) => {
		if (command.type !== "sign-in") {
			send(command);
			return;
		}
		let asked: Promise<boolean>;
		try {
			asked = request({ data_collection: [...SIGN_IN_DATA] });
		} catch (error) {
			asked = Promise.reject(error);
		}
		asked.then(
			(given) => send(given ? command : { type: "sign-in-declined" }),
			() => send({ type: "sign-in-declined" }),
		);
	};
}

/** Firefox's `browser.sidebarAction`, the part used here. */
export interface SidebarAction {
	open(): Promise<void>;
	isOpen(details: { windowId?: number }): Promise<boolean>;
	setPanel(details: { windowId?: number; panel: string }): Promise<void>;
}

/** `browser.sidebarAction`: only in Firefox. */
export function sidebarAction(): SidebarAction | undefined {
	if (!FIREFOX) return undefined;
	return (globalThis as { browser?: { sidebarAction?: SidebarAction } }).browser
		?.sidebarAction;
}

/**
 * The panel pages Firefox shows in the sidebar of window `windowId`: one, or
 * none while the sidebar is closed, still loading or empty. The worker's own
 * list of panels cannot say so: Firefox may end the event page without
 * telling the panel, which then connects again only when it notices
 * (`liveness.ts`), and not at all while hidden.
 */
export function sidebarViews(windowId: number): Window[] {
	if (!FIREFOX) return [];
	const { browser } = globalThis as unknown as {
		browser?: {
			extension?: {
				getViews(filter: { type: "sidebar"; windowId: number }): Window[];
			};
		};
	};
	return browser?.extension?.getViews({ type: "sidebar", windowId }) ?? [];
}

/**
 * Open Firefox's sidebar: `open()` takes no window and opens it in the
 * window in front, which need not be `windowId` (a question's notification
 * clicked while another window is in front). Rejects unless `windowId`'s
 * sidebar is open after it. `open()` is called at once, in the gesture.
 */
export function openSidebar(
	action: SidebarAction | undefined,
	windowId: number,
): Promise<void> {
	if (action === undefined)
		return Promise.reject(new Error("no sidebarAction"));
	return action.open().then(async () => {
		if (!(await action.isOpen({ windowId })))
			throw new Error("the sidebar opened in another window");
	});
}

/**
 * Open the panel for `tabId` in `windowId`: Chrome's side panel, or
 * Firefox's sidebar (`openSidebar`; it needs the user's gesture, as Chrome's
 * does, so no `await` before this).
 */
export function openPanel(options: {
	tabId?: number;
	windowId: number;
}): Promise<void> {
	if (FIREFOX) return openSidebar(sidebarAction(), options.windowId);
	return chrome.sidePanel.open(
		options.tabId === undefined
			? { windowId: options.windowId }
			: { tabId: options.tabId, windowId: options.windowId },
	);
}

/** A notification's options; Firefox takes no buttons and no `requireInteraction`. */
export function notificationOptions(
	options: chrome.notifications.NotificationCreateOptions,
): chrome.notifications.NotificationCreateOptions {
	if (!FIREFOX) return options;
	const { buttons: _b, requireInteraction: _r, ...rest } = options;
	return rest;
}

/**
 * A question's notification as the worker creates it: its text
 * (`notificationText` in worker/questions.ts) and the extension's icon
 * (`chrome.runtime.getURL("icons/icon-128.png")`). The browser tests create
 * one with the same options.
 */
export function questionNotification(
	text: {
		title: string;
		message: string;
		contextMessage: string;
		buttons: readonly string[];
	},
	iconUrl: string,
): chrome.notifications.NotificationCreateOptions {
	return notificationOptions({
		type: "basic",
		iconUrl,
		title: text.title,
		message: text.message,
		contextMessage: text.contextMessage,
		buttons: text.buttons.map((title) => ({ title })),
		requireInteraction: true,
		priority: 2,
	});
}
