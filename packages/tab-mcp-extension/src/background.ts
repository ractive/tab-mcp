/**
 * The service worker: home of the connection to the AI app (DEC-116), so it
 * stays while the side panel is closed. A click on the icon opens the side
 * panel and injects the content script into that tab (the click grants
 * `activeTab` for that page). With host access ("Give access to all sites", or the
 * test build) the content script is registered for every page instead, so it
 * is there after navigations and on every tab.
 *
 * Every listener is added here, at the top level, so that its event wakes the
 * worker; each worker start makes the connection again and connects if the
 * user left AI access on (after a browser start, an update, a reload).
 */

import { PAIRING_PORT, pagePort } from "@ractive-ch/tab-mcp-client/extension";
import { FIREFOX, openPanel } from "./browser.ts";
import { isControlStopMessage } from "./control/protocol.ts";
import { isTickMessage, MAX_TICK_MS } from "./control/wait.ts";
import {
	CONTENT_SCRIPT,
	CONTENT_SCRIPT_ID,
	WEBMCP_MAIN_ID,
	WEBMCP_MAIN_SCRIPT,
} from "./messages.ts";
import { attachPanel } from "./panel-port.ts";
import {
	isContentEvent,
	isHandshakeAsk,
	isPanelSender,
	PANEL_PORT,
	type SignInPageMessage,
	signInPageTab,
} from "./protocol.ts";
import { ALL_SITES, injectInto, isSitePage, SITE_MATCHES } from "./tabs.ts";
import { ALARM, Connection } from "./worker/connection.ts";
import {
	type ControlForTests,
	controlForTests,
} from "./worker/control-test.ts";
import {
	notificationRecorder,
	useNotificationApi,
} from "./worker/notifications.ts";

/** `true` only in the test build (`scripts/build.ts --test`, a `define`). */
declare const TAB_MCP_TEST: boolean;

// The Firefox test build keeps its notifications to itself (DEC-220): a
// test Firefox's system notifications reach the owner's desktop, and its own
// alert windows (`alerts.useSystemBackend: false`) take the focus from the
// panel. firefox-smoke.browser.test.ts reads them with `tabMcpNotificationRecorder()`
// (from the panel, through `runtime.getBackgroundPage()`), answers through the
// hooks below, and calls the real API once itself. Chrome's tests keep the
// real API and turn the desktop's off with a switch (test/browsers.ts).
if (TAB_MCP_TEST && FIREFOX) {
	const recorder = notificationRecorder();
	useNotificationApi(recorder);
	Object.assign(globalThis, {
		tabMcpNotificationRecorder: () => Object.fromEntries(recorder.shown),
	});
}

/** The connection, once its start has succeeded. */
let started: Connection | undefined;
let starting: Promise<Connection> | undefined;

/**
 * The connection's start, shared by every caller. A start that fails
 * (IndexedDB refused, say) is forgotten, so the next Chrome event or panel
 * message tries again; meanwhile a panel shows why.
 */
function ready(): Promise<Connection> {
	starting ??= Connection.start().then(
		(connection) => {
			started = connection;
			return connection;
		},
		(error: unknown) => {
			starting = undefined;
			console.error("tab-mcp: start", error);
			throw error;
		},
	);
	return starting;
}
void ready().catch(() => {});

const withConnection = (use: (connection: Connection) => void) =>
	void ready().then(use, () => {});

chrome.action.onClicked.addListener((tab) => {
	// `sidePanel.open` needs the click's user gesture: call it before any await.
	// With the tab, not only the window: over another extension's panel for
	// this tab (Claude in Chrome's, say), `open({ windowId })` resolves and
	// shows nothing. The panel stays the global one, for every tab without a
	// panel of its own. (`openPanelOnActionClick` would show it too, but then
	// the click grants no `activeTab`.)
	void openPanel({
		...(tab.id === undefined ? {} : { tabId: tab.id }),
		windowId: tab.windowId,
	}).catch((error: unknown) => console.warn("tab-mcp: side panel", error));
	// The click's `activeTab` lets pictures of the page be taken (DEC-244's fallback).
	if (tab.id !== undefined && tab.url)
		withConnection((c) => c.iconClicked(tab.id as number, tab.url as string));
	// Only into a page of an http(s) site (DEC-142); elsewhere page_info says why.
	// Its first injection starts here, in the click's gesture (`injectInto`).
	if (tab.id !== undefined && isSitePage(tab.url ?? ""))
		void injectInto(tab.id, tab.url ?? "")
			.then(() => withConnection((c) => c.tabChanged()))
			.catch(() => {
				// A page extensions may not run on (chrome://, the Web Store):
				// page_info says so when asked.
			});
});

/** Register the content script for every page while host access is granted. */
async function syncRegistration(): Promise<void> {
	const granted = await chrome.permissions.contains(ALL_SITES);
	const scripts: chrome.scripting.RegisteredContentScript[] = [
		{
			id: CONTENT_SCRIPT_ID,
			js: [CONTENT_SCRIPT],
			matches: SITE_MATCHES,
			// Firefox: before the page's scripts, which look for
			// `document.modelContext` while they load (the polyfill,
			// `firefox/webmcp.ts`).
			runAt: FIREFOX ? "document_start" : "document_idle",
		},
	];
	// Chrome: the polyfill for pages without Chrome's WebMCP, in the page's
	// own world before its scripts (`chrome/webmcp-main.ts`).
	if (!FIREFOX)
		scripts.push({
			id: WEBMCP_MAIN_ID,
			js: [WEBMCP_MAIN_SCRIPT],
			matches: SITE_MATCHES,
			runAt: "document_start",
			world: "MAIN",
		});
	const ids = scripts.map((s) => s.id);
	const registered = new Set(
		(await chrome.scripting.getRegisteredContentScripts({ ids })).map(
			(s) => s.id,
		),
	);
	if (granted) {
		// Also after an update that added a script: the missing ones.
		const missing = scripts.filter((s) => !registered.has(s.id));
		if (missing.length > 0)
			await chrome.scripting.registerContentScripts(missing);
	} else if (registered.size > 0)
		await chrome.scripting.unregisterContentScripts({ ids: [...registered] });
}

const sync = () =>
	void syncRegistration().catch((error: unknown) =>
		console.warn("tab-mcp: content script registration", error),
	);
chrome.runtime.onInstalled.addListener(sync);
chrome.runtime.onStartup.addListener(sync);

/**
 * Firefox, after an install, reload or update: the content script into every
 * open page it may read, at once. The page's tools outlived the script that
 * ended in the page (`firefox/webmcp.ts`), but its methods are dead objects
 * until a new script takes over, and the page's own calls throw meanwhile.
 * Chrome keeps the tools itself, and its page-world polyfill outlives the
 * extension's reload. Not after a disable and enable: Firefox tells the
 * extension nothing of it, and without a marker of its own for that a
 * first start can't be told from the event page waking; a page gets the
 * script when the worker reads its tab (`tabs.ts`) or at a click.
 */
async function reviveOpenPages(): Promise<void> {
	const tabs = await chrome.tabs.query({ url: SITE_MATCHES });
	await Promise.all(
		tabs.map((tab) =>
			tab.id === undefined
				? undefined
				: injectInto(tab.id, tab.url ?? "").catch(() => {
						// No access to its site, or a page Firefox keeps to itself.
					}),
		),
	);
}

if (FIREFOX)
	chrome.runtime.onInstalled.addListener(
		() => void reviveOpenPages().catch(() => {}),
	);

const tabChanged = () => withConnection((c) => c.tabChanged());
const permissionsChanged = () => {
	sync();
	// Access to the relay's site, or to all sites: the pairing page's script.
	withConnection((c) => c.syncFill());
	// A tab no longer readable hears "off" (DEC-221).
	withConnection((c) => c.hostAccessChanged());
	// A site whose access went: browser control off there (iteration 57).
	withConnection((c) => c.controlAccessChanged());
	tabChanged();
};
chrome.permissions.onAdded.addListener(permissionsChanged);
chrome.permissions.onRemoved.addListener(permissionsChanged);
// Another tab in front: read again unless a tab is pinned (DEC-230).
const frontChanged = () => withConnection((c) => c.frontChanged());
chrome.tabs.onActivated.addListener(frontChanged);
// What the worker kept for a tab's pairing page (DEC-213) goes with the tab.
chrome.tabs.onRemoved.addListener((tabId) =>
	withConnection((c) => c.tabClosed(tabId)),
);
chrome.tabs.onUpdated.addListener((id, change, tab) => {
	// Only the active tabs and the pinned one, and only once a page has
	// loaded: mid-navigation there is nothing to read, and the click's grant
	// may be on its way out.
	if (change.status === "complete")
		withConnection((c) => c.pageChanged(id, tab.active));
});
chrome.windows.onFocusChanged.addListener(frontChanged);
// A panel window (Firefox) goes with the window it served.
chrome.windows.onRemoved.addListener((windowId) =>
	withConnection((c) => c.windowRemoved(windowId)),
);
// Signed in, while nothing is pinned: the relay hears which browser is
// in use, nothing more (DEC-233).
chrome.windows.onFocusChanged.addListener((windowId) =>
	withConnection((c) => c.windowFocused(windowId)),
);

// Content scripts may say only this: the page's tools changed (`toolchange`)
// (it counts in an active tab or the pinned one), or the page announced the
// client library and asks what
// the extension tells such a page (DEC-207). The extension's sign-in page
// hands over how the relay sent it back (DEC-233). Commands come only over
// the side panel's port.
chrome.runtime.onMessage.addListener(
	(message: unknown, sender, sendResponse: (state: unknown) => void) => {
		// Browser control's waits in a hidden tab: a tick on this clock (iteration 57).
		if (
			isTickMessage(message) &&
			sender.id === chrome.runtime.id &&
			sender.tab !== undefined
		) {
			// The test build counts them: a test checks a hidden tab used this clock.
			if (TAB_MCP_TEST) {
				const scope = globalThis as { tabMcpTicks?: number };
				scope.tabMcpTicks = (scope.tabMcpTicks ?? 0) + 1;
			}
			setTimeout(
				() => sendResponse(true),
				Math.min(Math.max(message.tabMcpTick, 0), MAX_TICK_MS),
			);
			return true; // answers asynchronously
		}
		// The user pressed Stop in browser control's frame (iteration 57): the
		// connection's browser control, and the test build's gate.
		if (
			isControlStopMessage(message) &&
			sender.id === chrome.runtime.id &&
			sender.tab?.id !== undefined &&
			sender.frameId === 0 &&
			sender.url !== undefined
		) {
			const tabId = sender.tab.id;
			const origin = new URL(sender.url).origin;
			withConnection((c) => c.controlStop(tabId, origin));
			const { control } =
				(globalThis as { tabMcpControlTest?: ControlForTests })
					.tabMcpControlTest ?? {};
			void control?.stop(tabId, origin).catch(() => {});
			return false;
		}
		const signInTab = signInPageTab(
			message,
			sender,
			chrome.runtime.id,
			chrome.runtime.getURL("/").replace(/\/$/, ""),
		);
		if (signInTab !== undefined) {
			const page = message as SignInPageMessage;
			void ready()
				.then((connection) =>
					page.type === "signin-return"
						? connection.signInPage(signInTab, page.search)
						: connection.signInPicked(signInTab, page.email),
				)
				.then(sendResponse, () => sendResponse(undefined));
			return true; // answers asynchronously
		}
		if (isHandshakeAsk(message, sender, chrome.runtime.id)) {
			void ready().then(
				(connection) => sendResponse(connection.handshakeState()),
				() => sendResponse(undefined),
			);
			return true; // answers asynchronously
		}
		const id = sender.tab?.id;
		const active = sender.tab?.active === true;
		if (isContentEvent(message, sender, chrome.runtime.id) && id !== undefined)
			withConnection((c) => c.pageChanged(id, active));
		return false;
	},
);

chrome.runtime.onConnect.addListener((port) => {
	// The relay's pairing page (DEC-203): taken at once, its sender checked
	// once the connection has started (it knows the relay).
	if (port.name === PAIRING_PORT) {
		const page = pagePort(port);
		void ready().then(
			(connection) => connection.pairingPage(page),
			() => page.close(),
		);
		return;
	}
	if (
		port.name !== PANEL_PORT ||
		!isPanelSender(port.sender ?? {}, chrome.runtime.id, {
			origin: chrome.runtime.getURL("/").replace(/\/$/, ""),
			// Firefox: the panel in a window of its own, for a notification's
			// click (`PanelWindows`), is in a tab; so is the test build's
			// panel (WebDriver BiDi cannot reach the sidebar). The page is
			// not web accessible, and a content script's port carries its
			// page's address, not the panel's.
			inTab: FIREFOX,
		})
	) {
		port.disconnect();
		return;
	}
	attachPanel(
		ready,
		{
			postMessage: (message) => port.postMessage(message),
			onMessage: (listener) => port.onMessage.addListener(listener),
			onDisconnect: (listener) => port.onDisconnect.addListener(listener),
		},
		(connection) => connection.addPanel(port),
	);
});

// The organization's policy changed: its relay address (DEC-238).
chrome.storage.onChanged.addListener((_changes, area) => {
	if (area === "managed") withConnection((c) => c.managedChanged());
});

chrome.alarms.onAlarm.addListener((alarm) => {
	if (alarm.name === ALARM) withConnection((c) => c.keepUp());
});

/**
 * Firefox stops an idle event page after 30 s (`extensions.background.idle.timeout`),
 * its WebSocket with it; Chrome keeps a worker whose WebSocket is busy. A call
 * to an extension API resets Firefox's idle timer (a port from a content
 * script does not, nor does `persistent`, which Manifest V3 ignores), so
 * while AI access is on the event page makes one this often (iteration 44).
 * The test build every second: its tests cut Firefox's timeout to 3 s.
 */
const FIREFOX_KEEPALIVE_MS = TAB_MCP_TEST ? 1_000 : 20_000;
if (FIREFOX)
	setInterval(() => {
		if (started?.aiOn) void chrome.runtime.getPlatformInfo().catch(() => {});
	}, FIREFOX_KEEPALIVE_MS);

/**
 * A notification's answer: its button Allow; its closing is Don't allow; a
 * click on its body opens the side panel of the tab's window, where the
 * whole question is (if Chrome refuses, the notification comes back). In
 * the test build the button's function is on the worker's global object
 * too, for the DevTools Protocol, which cannot click a notification: the
 * end-to-end tests answer through the same function a click calls. Not in
 * the store build (ES 7).
 */
function notificationButton(id: string, index: number): void {
	withConnection((c) => c.notificationButton(id, index));
}
function notificationDismissed(id: string): void {
	withConnection((c) => c.notificationDismissed(id));
}
function notificationClicked(id: string): void {
	// At once, not after a promise: `sidePanel.open` needs Chrome's user
	// gesture, which this event carries only until the first `await`. A
	// worker that is still starting has no question of this notification:
	// a start clears them all.
	started?.notificationClicked(id);
}
chrome.notifications.onButtonClicked.addListener(notificationButton);
chrome.notifications.onClicked.addListener(notificationClicked);
// Not in Firefox: its notifications have no `requireInteraction` and close by
// themselves, which fires `onClosed` too (Firefox gives no `byUser`), so a
// close is no answer there; the question's own time limit, the panel and
// the badge stay.
if (!FIREFOX) chrome.notifications.onClosed.addListener(notificationDismissed);
// The Firefox test build opens the panel at install, in a tab in front (the
// tests open their pages in another window; the tab in front is then the
// page's, `tabInFront`): WebDriver BiDi can neither reach the sidebar nor
// navigate a tab to an extension's page, and headless Firefox shows one
// window only.
if (TAB_MCP_TEST && FIREFOX)
	chrome.runtime.onInstalled.addListener(
		() =>
			void chrome.tabs.create({
				url: chrome.runtime.getURL("sidepanel/index.html"),
				active: true,
			}),
	);
// Closing comes from Chrome's own events only: the tests close one with
// chrome.notifications.clear (onClosed). A click on the body too in Chrome,
// which gives no way to click one from outside; in Firefox the tests call
// the handler as its click does (Firefox gives the click no gesture either).
if (TAB_MCP_TEST)
	Object.assign(globalThis, {
		tabMcpNotificationButton: notificationButton,
		...(FIREFOX ? { tabMcpNotificationClicked: notificationClicked } : {}),
	});
// Browser control's gate with the real browser (iteration 57), until its
// tools exist: the browser tests switch sites on and answer through it.
if (TAB_MCP_TEST)
	Object.assign(globalThis, { tabMcpControlTest: controlForTests() });
