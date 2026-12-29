/**
 * The connection to the user's AI app, in the service worker (DEC-116): the
 * library's `TabMcp` with the extension's tools and the bridge to the page in
 * front, the questions of tools that ask first, and the state the side panels
 * show, and what pages with the client library are told (DEC-207). A
 * WebSocket that carries messages keeps the worker alive (Chrome 116),
 * and the relay's heartbeat (a ping every 25 s, answered) carries some even
 * when nothing else happens; the worker connects again whenever it starts
 * while the user left AI access on.
 */

import {
	type ConfirmRequest,
	type Icon,
	type ModelContextTool,
	type ReplacedDetail,
	TabMcp,
	type ToolCallClient,
} from "@ractive-ch/tab-mcp-client";
import {
	CodeFiller,
	type FillAnswer,
	type FillContext,
	type FillHost,
	type PagePort,
	relayPageOrigin,
} from "@ractive-ch/tab-mcp-client/extension";
import {
	FIREFOX,
	notificationOptions,
	openPanel,
	PANEL,
	PRODUCT,
	questionNotification,
	sidebarAction,
	sidebarViews,
} from "../browser.ts";
import { alwaysAllowable, fillAccess } from "../fill.ts";
import { BADGE_LOOK } from "../look.ts";
import type { ContentRequest, ExtensionState } from "../messages.ts";
import {
	type AccessView,
	type ActionView,
	type Answer,
	APP_ID,
	type CallView,
	CONNECT_EVENT,
	type GrantView,
	PANEL_PATH,
	type PanelCommand,
	type PanelState,
	parseCommand,
	SERVER_NAME,
	SIGN_IN_PAGE,
	type TabView,
	type TargetView,
	type WorkerMessage,
	type WorkingView,
} from "../protocol.ts";
import { relayProblem } from "../relay.ts";
import {
	ALL_SITES,
	askHistory,
	askPage,
	askTools,
	callInTab,
	EVERYWHERE,
	getTab,
	giveWebMCP,
	isSitePage,
	mayList,
	NoAccessError,
	normalTabs,
	type TargetTab,
	tabInFront,
	tabInNormalWindow,
} from "../tabs.ts";
import {
	type AllowedSites,
	allowable,
	isLeftOut,
	isSiteAllowed,
	type LeftOutTools,
	loadAllowedSites,
	loadLeftOut,
	setAllowedSite,
	setLeftOut,
} from "./allowed.ts";
import { type LookedUp, PageToolBridge } from "./bridge.ts";
import { RunningCalls } from "./calls.ts";
import type { ControlQuestion, SiteQuestion } from "./control.ts";
import {
	actionAnswerFact,
	ControlHost,
	insidePage,
	ownToolsOf,
	pageToolNames,
} from "./control-host.ts";
import { type ControlSites, loadControlSites } from "./control-sites.ts";
import { resultLimit } from "./control-text.ts";
import {
	type ControlToolsDeps,
	controlTools,
	PictureNotes,
	readPage,
} from "./control-tools.ts";
import { decide, navigationAsk } from "./decide.ts";
import {
	codeWithPairingOn,
	FILLED_PREFIX,
	FillSetting,
	failureText,
	filledNotification,
	filledText,
	HOLD_MS,
	NOTICE_MS,
	pairingAnswer,
	syncPairingScript,
	UnaskedFills,
} from "./fill.ts";
import { type Kv, openKv } from "./kv.ts";
import { LateWebMCP, mayGiveLate } from "./late-webmcp.ts";
import {
	type ManagedRelay,
	managedProblemText,
	readControlPolicyOff,
	readManagedRelay,
	relayToUse,
	sameManaged,
	UNREADABLE,
} from "./managed.ts";
import {
	goInTab,
	httpOrigin,
	type NavigationOutline,
	navigationTools,
	settledPage,
} from "./navigation.ts";
import { type NeverAskLine, neverAskLine } from "./never-ask.ts";
import { notificationApi } from "./notifications.ts";
import { PanelWindows } from "./panel-window.ts";
import { camera } from "./picture.ts";
import { argsToSend, Questions, type QuestionsHost } from "./questions.ts";
import { RecentCalls } from "./recent.ts";
import { CachedSecretStorage } from "./secret.ts";
import {
	loadAiOn,
	loadGrants,
	loadManagedSeen,
	loadRelay,
	loadRelayInUse,
	loadReplaced,
	type Replaced,
	saveAiOn,
	saveGrants,
	saveManagedSeen,
	saveRelay,
	saveRelayInUse,
	saveReplaced,
} from "./settings.ts";
import { Sidebars } from "./sidebar.ts";
import {
	browserName,
	GRANT_NAMES_CAPABILITY,
	grantNames,
	JOINED_PREFIX,
	osName,
	refusedText,
	SIGN_IN_CAPABILITY,
	SignIn,
	type SignInHost,
	type SignInPageAnswer,
	type SignInTab,
	type StoredSignIn,
} from "./signin.ts";
import { tabTools } from "./tab-tools.ts";
import {
	chromeSession,
	sessionTargetStore,
	type TabName,
	type TargetStore,
	Targets,
	tabArgument,
	tabNameFor,
} from "./targets.ts";
import { toolDetails } from "./tool-details.ts";
import { createTools, INSTRUCTIONS, tabOf } from "./tools.ts";
import { noteShown } from "./view.ts";

/** What a Disconnect while not connected says (it did nothing). */
export const DISCONNECT_WHILE_DOWN =
	"The AI app was not disconnected. Turn on AI access, wait until it is connected, then try again.";

/** What a new name for an AI app says while not connected (it was not kept). */
export const RENAME_WHILE_DOWN =
	"The AI app was not renamed. Turn on AI access, wait until it is connected, then try again.";

/** What the icon says while "Never ask" is on. */
export const NEVER_ASK_ON =
	"Never ask (YOLO) is on. AI apps may do anything on every site, without asking.";

/** "Never ask" was to go on, but what it needs does not hold (the panel's problem line). */
export const NEVER_ASK_NOT_ON =
	"Never ask was not turned on: it needs AI access on, and access to all sites.";

/** Wakes the worker while AI access is on, should the connection be down. */
export const ALARM = "tab-mcp-keepup";

/** One open side panel. */
interface Panel {
	port: chrome.runtime.Port;
	windowId?: number;
	/** Its pairing view is open. */
	pairing: boolean;
	/** On screen, as it last said (covered by another extension's panel: not). */
	visible: boolean;
	/** The questions whose arguments it got (they are sent once). */
	argsSent: Set<string>;
	/** Its "Recent activity" is open: it gets the calls' changes (DEC-226). */
	calls: boolean;
}

/**
 * A sign-in's tab (DEC-233): a normal tab in front, in the window of the
 * panel it started from (or the last focused one), and that window's tab in
 * front before it, to come back to.
 */
async function openSignInTab(
	url: string,
	windowId?: number,
): Promise<SignInTab> {
	const window =
		windowId ??
		(await chrome.windows
			.getLastFocused({ windowTypes: ["normal"] })
			.then((w) => w.id)
			.catch(() => undefined));
	const [front] =
		window === undefined
			? []
			: await chrome.tabs
					.query({ active: true, windowId: window })
					.catch(() => []);
	const tab = await chrome.tabs
		.create({
			url,
			active: true,
			...(window === undefined ? {} : { windowId: window }),
		})
		// That window closed meanwhile: the last focused one.
		.catch(() => chrome.tabs.create({ url, active: true }));
	if (tab?.id === undefined) throw new Error("no tab");
	return front?.id !== undefined && front.windowId === tab.windowId
		? { id: tab.id, from: { tabId: front.id, windowId: front.windowId } }
		: { id: tab.id };
}

/** The sign-in finished: its tab closes, and the user is back at the tab it started from. */
async function closeSignInTab(tab: SignInTab): Promise<void> {
	await chrome.tabs.remove(tab.id).catch(() => {});
	if (tab.from === undefined) return;
	await chrome.tabs.update(tab.from.tabId, { active: true });
	await chrome.windows.update(tab.from.windowId, { focused: true });
}

/** The extension's icon for the AI app's connector list (a PNG `data:` URI). */
async function iconsFor(): Promise<Icon[]> {
	try {
		const bytes = new Uint8Array(
			await (
				await fetch(chrome.runtime.getURL("icons/icon-128.png"))
			).arrayBuffer(),
		);
		let binary = "";
		for (const byte of bytes) binary += String.fromCharCode(byte);
		return [
			{
				src: `data:image/png;base64,${btoa(binary)}`,
				mimeType: "image/png",
				sizes: ["128x128"],
			},
		];
	} catch {
		return [];
	}
}

/**
 * Clear the notifications of a worker before this one (a start): its
 * questions died with it; a joined browser's stays.
 */
export async function clearNotifications(): Promise<void> {
	try {
		const all = await notificationApi().getAll();
		// A browser that joined the group is news whatever worker shows it
		// (review of PR 259); a click on it opens the panel.
		await Promise.all(
			Object.keys(all)
				.filter((id) => !id.startsWith(JOINED_PREFIX))
				.map((id) => notificationApi().clear(id)),
		);
	} catch {
		// None to clear, or notifications not available.
	}
}

const message = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

/** What the panel's status is made from. */
export interface StatusInput {
	state: TabMcp["state"];
	grants: number;
	/** The user left AI access on. */
	aiOn: boolean;
	/** The address was taken over: nothing connects by itself. */
	replaced: boolean;
}

/**
 * The status the panel shows. Down while the user left AI access on (and the
 * address was not taken over) is "retrying", not "off": the alarm connects
 * again every minute, also after a first connect that failed, which the
 * library does not retry itself (EQ 3).
 */
export function panelStatus(s: StatusInput): PanelState["status"] {
	if (s.state === "connected") return s.grants > 0 ? "on" : "waiting";
	if (s.state === "connecting") return "connecting";
	if (s.state === "reconnecting" || (s.aiOn && !s.replaced)) return "retrying";
	return "off";
}

/** The host of `url`, "" for an address without one (or none shown). */
function hostOf(url: string): string {
	try {
		return new URL(url).host;
	} catch {
		return "";
	}
}

/**
 * A navigation tool whose call "Recent activity" names with the site of the
 * tab it acts on as it starts (DEC-226).
 */
function withSite(
	tool: ModelContextTool,
	recent: RecentCalls,
	targets: Targets,
): ModelContextTool {
	return {
		...tool,
		execute: (input, options) => {
			void targets
				.forCall(tabOf(input))
				.then((tab) => {
					const { origin } = new URL(tab.url);
					if (origin !== "null") recent.note(options.signal, { site: origin });
				})
				.catch(() => {});
			return tool.execute(input, options);
		},
	};
}

export class Connection {
	readonly #storage: CachedSecretStorage;
	readonly #icons: Icon[];
	readonly #questions: Questions;
	/** Firefox: the sidebars, and an empty one's panel brought back. */
	readonly #sidebars = new Sidebars({
		isOpen: async (windowId) =>
			(await sidebarAction()?.isOpen({ windowId })) === true,
		windows: async () =>
			(await chrome.windows.getAll({ windowTypes: ["normal"] })).flatMap((w) =>
				w.id === undefined ? [] : [w.id],
			),
		filled: (windowId) => sidebarViews(windowId).length > 0,
		reconnect: (windowId) => {
			for (const view of sidebarViews(windowId))
				view.dispatchEvent(new Event(CONNECT_EVENT));
		},
		connected: (windowId) =>
			[...this.#panels].some(
				(p) =>
					p.port.sender?.tab === undefined &&
					(p.windowId === undefined || p.windowId === windowId),
			),
		load: async (windowId) => {
			// Any address but the one before; the page reads nothing of it.
			await sidebarAction()?.setPanel({
				windowId,
				panel: chrome.runtime.getURL(
					`${PANEL_PATH.slice(1)}?again=${Date.now()}`,
				),
			});
		},
	});
	/** Firefox: the sidebar, or the panel in a window of its own, for a notification's click. */
	readonly #panelWindows = new PanelWindows({
		getWindow: (windowId) => chrome.windows.get(windowId),
		createWindow: (options) => chrome.windows.create(options),
		focusWindow: (windowId) =>
			chrome.windows.update(windowId, { focused: true }),
		activateTab: (tabId) => chrome.tabs.update(tabId, { active: true }),
		sidebarShows: (windowId) => this.#sidebars.shows(windowId),
		lastNormalWindow: () =>
			chrome.windows
				.getLastFocused({ windowTypes: ["normal"] })
				.then((w) => w.id)
				.catch(() => undefined),
		url: (path) => chrome.runtime.getURL(path),
	});
	/** The relay's pairing pages in this browser (DEC-203). */
	readonly #filler: CodeFiller;
	/** Pairing is held on for a code just filled in, until this fires. */
	#fillHold: ReturnType<typeof setTimeout> | undefined;
	/** The pairing page's script registrations, one after the other. */
	#scriptSync: Promise<void> = Promise.resolve();
	/** "Fill in the code for me" (DEC-203, DEC-210). */
	readonly #fill: FillSetting;
	/** The panel's last "set-fill" the worker has handled, by its id. */
	#fillAnswered: string | undefined;
	/** Pages let through without a question, until their code comes (DEC-213). */
	readonly #unasked = new UnaskedFills();
	/** Tabs whose fill Remove withdrew: its "no code" is no problem. */
	readonly #quietFails = new Set<number>();
	/** The last fill without a question (DEC-213), for the panel's line. */
	#fillNotice: { text: string; at: number } | undefined;
	readonly #panels = new Set<Panel>();
	/** The tools the user left out, by site (DEC-245). */
	#leftOut: LeftOutTools;
	/** The sites all of whose tools run without asking (DEC-237). */
	#allowedSites: AllowedSites = [];
	#relay: string;
	/**
	 * The relay address the organization set by policy (DEC-238), if it set
	 * one: valid, it is `#relay`; not valid, the extension does not connect.
	 */
	#managed: ManagedRelay | undefined;
	/**
	 * A policy being applied, or one whose switch failed: until it is
	 * applied, nothing connects, and the alarm tries again (`keepUp`).
	 */
	#pendingManaged: { next: ManagedRelay | undefined } | undefined;
	/** The relay a switch (`#useRelay`) is on its way to, or failed to reach. */
	#switchTo: string | undefined;
	/** The policy could not be read (`UNREADABLE`): the alarm reads it again. */
	#managedUnread = false;
	#mcp: TabMcp;
	#bridge: PageToolBridge;
	#listening = new AbortController();
	/**
	 * The AI apps' calls running now (DEC-225): only the panels hear when
	 * none or some run; the badge and the pages do not change with it.
	 */
	readonly #calls = new RunningCalls(() => this.#tellPanels());
	/**
	 * "Recent activity" (DEC-226), in memory only: each change goes to the
	 * panels that have it open; the state carries only the count.
	 */
	readonly #recent = new RecentCalls(
		(call, added) => this.#callChanged(call, added),
		{
			nameOf: (grantId) =>
				[...this.#grants, ...this.#groupGrants()].find(
					(g) => g.grantId === grantId,
				)?.name,
		},
	);
	/** The count the panels were last told. */
	#recentSent = 0;
	#problem: string | undefined;
	readonly #kv: Kv;
	/** Taken over (kept in storage too, so it holds across worker restarts). */
	#replaced: Replaced | undefined;
	/** The takeover happened in this worker's life: the library knows of it. */
	#replacedHere = false;
	/** Panel commands, one after the other. */
	#commands: Promise<void> = Promise.resolve();
	#allSites = false;
	#pictures = false;
	/** The icon's clicks and the captures per tab, for the snapshot's pictures line. */
	readonly #pictureNotes = new PictureNotes(FIREFOX, chromeSession());
	#tab: TabView | undefined;
	#target: TargetView | undefined;
	/** The pinned tab's title as last shown, for the panels once it is closed. */
	#pinnedTitle: { tabId: number; title: string } | undefined;
	#tabRead = 0;
	/** Where calls go: the pinned tab, else the tab in front (DEC-230). */
	readonly #targets: Targets;
	/** Browser control (iteration 57): the sites, the policy, the gate. */
	readonly #control: ControlHost;
	/** What AI apps are told while "Never ask" is on (DEC-254). */
	readonly #neverAskLine: NeverAskLine;
	/** The `browser_*` tools as registered on a connection, until taken back. */
	#controlTools: { mcp: TabMcp; abort: AbortController } | undefined;
	/** Signed in at the relay, and the group (DEC-233). */
	readonly #signIn: SignIn;
	/** Sends the sign-in's messages on the session now (`relayMessages`). */
	#relaySend:
		| ((message: { type: string } & Record<string, unknown>) => boolean)
		| undefined;
	/** The relay of the session now takes names for AI apps (an older one does not). */
	#renameApps = false;
	/** WebMCP given late, where a page read has none (DEC-223). */
	readonly #late = new LateWebMCP(
		giveWebMCP,
		() => mayGiveLate(this.handshakeState()),
		() => void this.#readTab(),
	);
	#sending = false;
	/** What pages with the client library were told last, as JSON (DEC-207). */
	#told = "";
	/** AI access is on, as last saved. */
	#aiOn: boolean;
	/**
	 * The paired apps as the relay last listed them, kept in storage: a new
	 * worker's library knows of none until it is connected (EQ 8).
	 */
	#grants: GrantView[];

	private constructor(
		storage: CachedSecretStorage,
		icons: Icon[],
		leftOut: LeftOutTools,
		relay: string,
		replaced: Replaced | undefined,
		kv: Kv,
		aiOn: boolean,
		grants: GrantView[],
		fill: FillSetting,
		signedIn: StoredSignIn = {},
		managed?: ManagedRelay,
		controlSites: ControlSites = {},
		controlPolicyOff = false,
	) {
		this.#kv = kv;
		this.#managed = managed;
		this.#fill = fill;
		this.#aiOn = aiOn;
		this.#grants = grants;
		this.#storage = storage;
		this.#icons = icons;
		this.#leftOut = leftOut;
		this.#relay = relay;
		this.#replaced = replaced;
		this.#questions = new Questions(this.#questionsHost());
		this.#signIn = new SignIn(kv, this.#signInHost(), signedIn);
		// The browser's own pin, or, signed in, the group's (DEC-233).
		const own = sessionTargetStore(chromeSession());
		const group = this.#signIn.targetStore();
		const store: TargetStore = {
			load: () => (this.#signIn.active ? group : own).load(),
			save: (setting) => (this.#signIn.active ? group : own).save(setting),
		};
		// A pin or an unpin: the bridge offers the tools of the tab calls go
		// to now, and the panels show it.
		this.#targets = new Targets(
			store,
			{ front: tabInFront, tab: tabInNormalWindow },
			() => {
				this.tabChanged();
				void this.#readTab();
			},
		);
		this.#filler = new CodeFiller(this.#fillHost(), {
			grants: grants.map((g) => g.grantId),
		});
		this.#control = new ControlHost(kv, controlSites, controlPolicyOff, {
			forCall: (tab) => this.#targets.forCall(tab),
			ownMember: () => this.#signIn.group?.self,
			blocked: () => ({
				relay: this.#relay,
				appHosts: [...this.#grants, ...this.#groupGrants()].map((g) => g.host),
			}),
			appName: (host) =>
				[...this.#grants, ...this.#groupGrants()].find((g) => g.host === host)
					?.name,
			usesPattern: (pattern) =>
				this.#fillOn() &&
				(fillAccess(this.#relay)?.origins ?? []).includes(pattern),
			changed: () => {
				this.#syncControlTools(false);
				void this.#readTab();
				this.#changed();
			},
			aiOn: () => this.#aiOn && this.#replaced === undefined,
			unasked: (call) => this.#recent.note(call, { neverAsk: true }),
			askAction: (question, action, signal) =>
				this.#askAction(question, action, signal),
			askSite: (question, access, signal, action) =>
				this.#askSite(question, access, signal, action),
			pageTools: async (tab) => pageToolNames(this.#bridge, tab),
			working: () => this.#tellPanels(),
		});
		this.#neverAskLine = neverAskLine(this.#control.neverAsk);
		[this.#mcp, this.#bridge] = this.#create(relay);
		this.#watch(this.#mcp);
	}

	/**
	 * The connection, connected again if the user left AI access on and the
	 * address was not taken over meanwhile. A relay address the organization
	 * set, or took away, while the browser was closed changes the relay as
	 * it would while it runs (DEC-238).
	 */
	static async start(stored?: Kv): Promise<Connection> {
		// The settings live in IndexedDB, out of content scripts' reach; of
		// chrome.storage the extension uses `session` (the pinned tab) and
		// reads `managed` (the organization's relay address). The tests give
		// their own store.
		const kv = stored ?? (await openKv());
		// A previous worker's questions died with it: their notifications
		// would answer nothing.
		await clearNotifications();
		const [
			storage,
			icons,
			leftOut,
			allowedSites,
			userRelay,
			on,
			replaced,
			grants,
			fill,
			signedIn,
			seen,
			managedNow,
			inUse,
		] = await Promise.all([
			CachedSecretStorage.load(kv),
			iconsFor(),
			loadLeftOut(kv),
			loadAllowedSites(kv),
			loadRelay(kv),
			loadAiOn(kv),
			loadReplaced(kv),
			loadGrants(kv),
			FillSetting.load(kv),
			SignIn.stored(kv),
			loadManagedSeen(kv),
			readManagedRelay(),
			loadRelayInUse(kv),
		]);
		const [controlSites, controlPolicy] = await Promise.all([
			loadControlSites(kv),
			readControlPolicyOff(),
		]);
		// The relay the stored per-relay settings belong to (the paired apps,
		// the sign-in, filling in): the one in use last; before the first
		// change of relay, the one the settings then said.
		const relay = inUse ?? relayToUse(seen, userRelay) ?? userRelay;
		const connection = new Connection(
			storage,
			icons,
			leftOut,
			relay,
			replaced,
			kv,
			on,
			grants,
			fill,
			signedIn,
			seen,
			controlSites,
			// Unreadable: off until it can be read (the alarm reads it again).
			controlPolicy !== false,
		);
		connection.#allowedSites = allowedSites;
		// The policy now (as seen last, where it cannot be read), and the
		// relay it and the user's address ask for: a policy that changed while
		// the browser was closed, or a switch that a failure left halfway,
		// changes the relay as a change while it runs does.
		// A policy that cannot be read now is read again by the alarm.
		if (managedNow === UNREADABLE) {
			connection.#managedUnread = true;
			connection.#retryLater();
		}
		const managed = managedNow === UNREADABLE ? seen : managedNow;
		const wanted = relayToUse(managed, userRelay);
		// A failure here does not stop the start: nothing connects until the
		// alarm or the user's "connect" has done it again.
		if (
			!sameManaged(managed, seen) ||
			(wanted !== undefined && wanted !== relay)
		)
			await connection.#applyManaged(managed).catch((error: unknown) => {
				connection.#problem = message(error);
			});
		// "Never ask", if this browser session left it on: before anything
		// connects, and after the policy, which may have ended it.
		await connection.#control.neverAsk.load();
		connection.#showBadge();
		// Where a click on a joined browser's notification opens the panel
		// until a window gains the focus.
		void chrome.windows
			.getLastFocused()
			.then((w) => {
				if (connection.#lastWindow === undefined && w.id !== undefined)
					connection.#lastWindow = w.id;
			})
			.catch(() => {});
		connection.syncFill();
		// Started again after a crash: the sidebar is still open, and empty.
		if (FIREFOX) void connection.#sidebars.check();
		// The alarm too, not only once connected: after an update (which
		// clears alarms) with the relay out of reach, the first connect fails
		// and the library does not retry it; the alarm does (EQ 14).
		if (connection.#aiOn)
			await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
		if (connection.#aiOn && connection.#replaced === undefined)
			connection.#connect();
		return connection;
	}

	// --- The library's connection and the bridge ---

	#create(relay: string): [TabMcp, PageToolBridge] {
		const mcp: TabMcp = new TabMcp({
			relay,
			server: {
				name: SERVER_NAME,
				title: PRODUCT,
				version: chrome.runtime.getManifest().version,
				instructions: INSTRUCTIONS,
				icons: this.#icons,
			},
			app: APP_ID,
			appName: PRODUCT,
			storage: this.#storage,
			// No tool of the extension is consequential: the page tools ask in
			// the bridge, the navigation tools themselves (DEC-141).
			onConfirm: () => false,
			// Never into WebMCP (on by default, DEC-222): Firefox's event page
			// has a document, which gets `modelContext` once Firefox turns
			// WebMCP on, and the extension's tools are for its AI apps only.
			webmcp: false,
			// Sign-in at the relay and the group (DEC-233); a relay without
			// it answers as before.
			relayMessages: {
				capabilities: [SIGN_IN_CAPABILITY, GRANT_NAMES_CAPABILITY],
				receive: (message, send) => {
					if (this.#mcp !== mcp) return;
					this.#relaySend = send;
					if (message["type"] === "session") {
						this.#renameApps = message["grantNames"] === true;
						this.#changed();
					}
					this.#signIn.receive(message);
				},
			},
		});
		// Every tool of the extension's, the page's too, binds its call for
		// "Recent activity" as it runs (DEC-226).
		const recent = this.#recent;
		const targets = this.#targets;
		const bridge = new PageToolBridge(
			{
				registerTool: (tool, options) =>
					mcp.registerTool(recent.wrap(tool), options),
			},
			{
				// The tab calls go to: the tab in front, or the pinned tab.
				current: () => targets.forCall(),
				// A page without WebMCP gets the extension's own now, where it
				// may (DEC-223); its toolchange then has it read again.
				list: async (tab) => {
					const tools = await askTools(tab);
					this.#late.read(tab.id, tools);
					return tools;
				},
				// With a vouch, the state too: the page may not have it yet.
				call: (tabId, target, input, signal, vouch) =>
					callInTab(
						tabId,
						target,
						input,
						signal,
						vouch,
						vouch === undefined ? undefined : this.handshakeState(),
					),
				settled: (tabId, signal) =>
					settledPage({ tab: getTab, page: askPage }, tabId, signal),
			},
			{
				changed: () => void this.#readTab(),
				confirm: (request, tool) => this.#decide(request, tool),
				leftOut: (origin, name) => isLeftOut(this.#leftOut, origin, name),
				note: (signal, fact) => recent.note(signal, fact),
				callIn: (tabId) => targets.callIn(tabId),
			},
		);
		for (const tool of createTools(
			{ current: (tab) => targets.forCall(tab), page: askPage },
			() => bridge,
			(client) => this.#tabName(client),
			this.#neverAskLine,
		))
			void mcp.registerTool(recent.wrap(tool));
		// The tabs an AI app may use, and pinning one (DEC-230).
		for (const tool of tabTools(
			targets,
			{ tabs: normalTabs, front: tabInFront, page: askPage },
			() => bridge.refresh(),
			(client) => this.#tabName(client),
			this.#neverAskLine,
		))
			void mcp.registerTool(recent.wrap(tool));
		// Navigation (iteration 27, DEC-121): to another origin it asks
		// through the same questions, never "allowed".
		for (const tool of navigationTools(
			{
				target: (tab) => targets.forCall(tab),
				current: (tab) => targets.forCall(tab),
				tab: getTab,
				page: askPage,
				history: askHistory,
				go: goInTab,
			},
			navigationAsk({
				neverAsk: (signal) => this.#withoutAsking(signal),
				ask: (request, where) => this.#ask(request, where),
			}),
			() => bridge.refresh(),
			this.#navigationOutline(bridge),
		))
			void mcp.registerTool(recent.wrap(withSite(tool, recent, targets)));
		// Browser control's tools, while a site is on (iteration 57).
		this.#controlTools = undefined;
		if (this.#control.announced) this.#registerControlTools(mcp, bridge);
		// A new connection is not up yet: it reads the page once it is, or
		// for a panel (`#readsWanted`).
		if (this.#panels.size > 0) void bridge.refresh();
		return [mcp, bridge];
	}

	/**
	 * A question for a page tool or a navigation; "Recent activity" shows it
	 * waiting, then the answer (DEC-226).
	 */
	async #ask(
		request: Parameters<Questions["ask"]>[0],
		where: Parameters<Questions["ask"]>[1],
	): ReturnType<Questions["ask"]> {
		this.#recent.note(request.signal, { waiting: true });
		const inTab =
			where.tabId === undefined ? undefined : await this.#otherTab(where.tabId);
		const answer = await this.#questions.ask(request, {
			...where,
			...(inTab !== undefined ? { inTab } : {}),
		});
		// Neither question offers "Always allow" (DEC-245): a `site` that
		// comes anyway counts as once, in "Recent activity" too.
		this.#recent.note(request.signal, {
			answer: answer === "site" ? "allow" : answer,
		});
		return answer;
	}

	/**
	 * A question of browser control about a step (iteration 57); "Recent
	 * activity" shows its call waiting, then the answer. Without the AI app
	 * that called (no relay call), Don't allow.
	 */
	async #askAction(
		question: ControlQuestion,
		action: ActionView,
		signal: AbortSignal,
	): Promise<Answer | "timeout" | "busy"> {
		const { client, call, tab, origin } = question;
		if (client === undefined) return "deny";
		this.#recent.note(call, { waiting: true });
		const inTab = await this.#otherTab(tab.id);
		const answer = await this.#questions.askAction(
			client,
			{
				tabId: tab.id,
				origin,
				...insidePage(tab, origin),
				...(inTab !== undefined ? { inTab } : {}),
			},
			action,
			signal,
		);
		const fact = actionAnswerFact(answer, signal.aborted);
		if (fact) this.#recent.note(call, fact);
		return answer;
	}

	/**
	 * A `browser_*` call on a site below the level it needs, or a
	 * screenshot without the access to all sites (iteration 61): asked as
	 * a page tool's question is, "Recent activity" showing it waiting, then
	 * the answer.
	 */
	async #askSite(
		question: Pick<SiteQuestion, "client" | "call" | "tab" | "origin" | "tool">,
		access: AccessView,
		signal: AbortSignal,
		action?: ActionView,
	): Promise<Answer | "timeout" | "busy"> {
		const { client, call, tab, origin, tool } = question;
		if (client === undefined) return "deny";
		this.#recent.note(call, { waiting: true });
		const inTab = await this.#otherTab(tab.id);
		const answer = await this.#questions.askAccess(
			client,
			{
				tabId: tab.id,
				origin,
				...insidePage(tab, origin),
				...(inTab !== undefined ? { inTab } : {}),
			},
			tool,
			access,
			signal,
			action,
		);
		const fact = actionAnswerFact(answer, signal.aborted);
		if (fact) this.#recent.note(call, fact);
		return answer;
	}

	/**
	 * For a question about tab `tabId`: its title, and whether it is the
	 * pinned tab, if it is not the tab in front (DEC-230); else `undefined`.
	 */
	async #otherTab(
		tabId: number,
	): Promise<{ title: string; pinned: boolean } | undefined> {
		const front = await tabInFront().catch(() => undefined);
		if (front?.id === tabId) return undefined;
		const [tab, setting] = await Promise.all([
			getTab(tabId),
			this.#targets.setting(),
		]);
		return {
			title: tab?.title ?? "",
			pinned: setting.pin === tabId,
		};
	}

	/**
	 * A consequential page tool (DEC-245): on a site whose tools are all
	 * allowed (DEC-237), or with "Never ask" on, it runs; anywhere else it
	 * asks, every time.
	 */
	#decide(
		request: ConfirmRequest,
		tool: LookedUp,
	): Promise<AbortSignal | undefined> {
		return decide(
			{
				siteAllowed: (origin) => {
					const yes = isSiteAllowed(this.#allowedSites, origin);
					if (yes) this.#recent.note(request.signal, { allowedBefore: true });
					return yes;
				},
				neverAsk: (signal) => this.#withoutAsking(signal),
				ask: (r, where) => this.#ask(r, where),
			},
			request,
			tool,
		);
	}

	/**
	 * "Never ask" is on: the call of `signal` runs without the question it
	 * would have asked, and "Recent activity" says so. What it runs until
	 * (`NeverAsk.ended`); undefined: it is off.
	 */
	async #withoutAsking(signal: AbortSignal): Promise<AbortSignal | undefined> {
		const { neverAsk } = this.#control;
		if ((await neverAsk.active()) === undefined) return undefined;
		this.#recent.note(signal, { neverAsk: true });
		return neverAsk.ended;
	}

	/**
	 * Run `task` after the panel commands before it, as one of them: two
	 * writes of the allowed tools must not overlap.
	 */
	#queue(task: () => Promise<void>): Promise<void> {
		const done = this.#commands.then(task);
		this.#commands = done.catch((error: unknown) => {
			this.#problem = message(error);
			this.#changed();
		});
		return done;
	}

	#watch(mcp: TabMcp): void {
		this.#listening.abort();
		this.#listening = new AbortController();
		const { signal } = this.#listening;
		this.#calls.watch(mcp, signal);
		this.#recent.watch(mcp, signal);
		const changed = () => this.#changed();
		// `statechange` and `grantschange` have their own listeners below, which
		// call `#changed` too.
		mcp.addEventListener("pairingcode", changed, { signal });
		// The library sets its list only from the relay (connected) or empties
		// it on Disconnect all AI apps: either way the list to keep (EQ 8).
		mcp.addEventListener(
			"grantschange",
			() => {
				// The list in memory is set at once; a failed write to storage
				// is shown as the problem, not left as an unhandled rejection.
				const grants = mcp.grants.map((g) => ({
					grantId: g.grantId,
					name: g.client.name,
					host: g.client.host,
					...grantNames(g),
				}));
				// An AI app that just connected withdraws its pairing question.
				this.#filler.grantsChanged(grants);
				this.#setGrants(grants).catch((error: unknown) => {
					this.#problem = message(error);
					this.#changed();
				});
				this.#changed();
			},
			{ signal },
		);
		mcp.addEventListener(
			"statechange",
			(event) => {
				const { state, reason } = event.detail;
				// Not read while nobody needed the tools (`#readsWanted`): read as
				// the connection is being made, so that the tools offered once it
				// is up are the tab's in front, and again once it is (the content
				// script answers both with one `getTools()`).
				if (state === "connecting" || state === "connected")
					void this.#bridge.refresh();
				if (state === "connected") {
					this.#problem = undefined;
					void this.#setReplaced(undefined);
					void this.#setAiOn(true);
				} else {
					this.#relaySend = undefined;
					this.#signIn.disconnected();
					// A failed write is shown, not left unhandled (it can fail
					// with the writes of a switch of relay, DEC-238).
					if (reason === "user")
						this.#setAiOn(false).catch((error: unknown) => {
							this.#problem = message(error);
							this.#changed();
						});
				}
				this.#changed();
			},
			{ signal },
		);
		mcp.addEventListener(
			"replaced",
			(event) => {
				const { sibling } = (event as CustomEvent<ReplacedDetail>).detail;
				this.#replacedHere = true;
				void this.#setReplaced({ sibling });
				this.#changed();
			},
			{ signal },
		);
		mcp.addEventListener(
			"error",
			(event) => {
				const { error } = (event as CustomEvent<{ error: unknown }>).detail;
				// A refusal of a sign-in or group message: the sign-in's own line.
				const about = (error ?? {}) as { for?: unknown; code?: unknown };
				if (about.for === "grant.rename") {
					this.#problem =
						refusedText(String(about.code), about.for) ?? message(error);
					this.#changed();
					return;
				}
				if (
					typeof about.for === "string" &&
					this.#signIn.refused(
						about.for,
						typeof about.code === "string" ? about.code : "",
					)
				)
					return;
				this.#problem = message(error);
				this.#changed();
			},
			{ signal },
		);
	}

	#connect(): void {
		// Not to any relay while the organization's address is not valid, or
		// a policy or a switch of relay is not done (DEC-238).
		if (this.#halted()) {
			this.#changed();
			return;
		}
		this.#problem = undefined;
		// A connection made anew lists the browser_* tools only while a site is on.
		this.#syncControlTools(true);
		// The extension's rule, not the library's: only the panel's button or
		// a start with AI access left on gets here.
		this.#mcp.connect({ resume: true }).catch((error: unknown) => {
			this.#problem = message(error);
			this.#changed();
		});
	}

	/** Taken over, or not any more: in memory and in storage. */
	async #setReplaced(replaced: Replaced | undefined): Promise<void> {
		this.#replaced = replaced;
		// Taken over: AI access is off here until the user takes it back.
		if (replaced !== undefined) this.#control.neverAsk.off();
		if (replaced === undefined) this.#replacedHere = false;
		await saveReplaced(this.#kv, replaced);
	}

	/** The paired apps to show: in memory and in storage. */
	async #setGrants(grants: GrantView[]): Promise<void> {
		this.#grants = grants;
		await saveGrants(this.#kv, grants);
	}

	async #setAiOn(on: boolean): Promise<void> {
		this.#aiOn = on;
		// Off: "Never ask" goes off with it, and a pairing page's question is
		// withdrawn at once (DEC-203).
		if (!on) {
			this.#control.neverAsk.off();
			this.#filler.withdrawAll();
		}
		// What an "off" could not take out of the storage while the alarm was gone.
		else this.#control.neverAsk.retry();
		await saveAiOn(this.#kv, on);
		if (on) await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
		else await chrome.alarms.clear(ALARM);
	}

	/**
	 * Use `relay` from now on. The connection to the one before is ended
	 * first, whatever its state (left retrying, it would connect again
	 * unseen), before any write: a write that fails leaves no connection to
	 * it. The switch counts as done only with its last write, `relayInUse`;
	 * until then (`#switchTo`) nothing connects, and the alarm or the user's
	 * next "connect" does it again (DEC-238).
	 */
	async #useRelay(relay: string): Promise<void> {
		const before = this.#mcp;
		this.#switchTo = relay;
		try {
			// The old connection's events end here: a grant it reports during
			// the writes below must not come back as the new relay's list.
			this.#listening.abort();
			this.#bridge.stop();
			await before.disconnect();
			// The pages of the relay before are not this one's, and filling in
			// is off for the new one until turned on there; the old relay's
			// site is given back (DEC-203).
			this.#filler.reset();
			this.#releasePairing();
			const old = await this.#fill.reset();
			if (old !== undefined) await this.#giveBackAccess(old);
			await this.#setReplaced(undefined);
			// Apps paired through the relay before are not paired with this
			// one, and its sign-in is not this one's.
			await this.#setGrants([]);
			this.#relaySend = undefined;
			await this.#signIn.reset();
			this.#relay = relay;
			this.#problem = undefined;
			[this.#mcp, this.#bridge] = this.#create(relay);
			this.#watch(this.#mcp);
			// Last: the stored settings are this relay's only now. A failure
			// before leaves the relay before in it, and a start switches again.
			await saveRelayInUse(this.#kv, relay);
		} catch (error) {
			this.#retryLater();
			throw error;
		}
		this.#switchTo = undefined;
		this.syncFill();
		this.#changed();
	}

	// --- The organization's relay address (DEC-238) ---

	/**
	 * Why the extension does not connect: the relay address the organization
	 * set is not valid. `undefined` while it is, or none is set.
	 */
	#managedProblem(): string | undefined {
		const managed = this.#managed;
		return managed?.problem === undefined
			? undefined
			: managedProblemText(managed);
	}

	/**
	 * The organization's policy changed (`storage.onChanged`, area
	 * "managed"): read it again, after the panel commands before it. A
	 * policy that cannot be read changes nothing now; the alarm reads it
	 * again.
	 */
	managedChanged(): void {
		// Browser control off holds at once, not behind a panel's command that
		// waits on the relay; the read in the queue settles the rest.
		readControlPolicyOff().then(
			(off) => {
				if (off === true) this.#control.setPolicy(true);
			},
			() => {},
		);
		this.#queue(() => this.#readManaged()).catch(() => {});
	}

	/** Read the policy, and apply it if it changed (or a switch to it is due). */
	async #readManaged(): Promise<void> {
		const control = await readControlPolicyOff();
		if (control !== UNREADABLE) this.#control.setPolicy(control);
		const next = await readManagedRelay();
		if (next === UNREADABLE) {
			this.#managedUnread = true;
			this.#retryLater();
			return;
		}
		this.#managedUnread = false;
		if (this.#pendingManaged === undefined && sameManaged(next, this.#managed))
			return;
		await this.#applyManaged(next);
	}

	/**
	 * Nothing connects: the organization's address is not valid, or a
	 * policy or a switch of relay is not done yet.
	 */
	#halted(): boolean {
		return (
			this.#managedProblem() !== undefined ||
			this.#pendingManaged !== undefined ||
			this.#switchTo !== undefined
		);
	}

	/** The alarm, so that `keepUp` does again what failed or was not read. */
	#retryLater(): void {
		void chrome.alarms.create(ALARM, { periodInMinutes: 1 }).catch(() => {});
	}

	/**
	 * What a failure or an unreadable policy left: done again (from
	 * `keepUp` and the user's "connect"). With nothing left and AI access
	 * off, the alarm goes.
	 */
	async #retryPending(): Promise<void> {
		if (this.#managedUnread) await this.#readManaged();
		if (this.#pendingManaged !== undefined)
			await this.#applyManaged(this.#pendingManaged.next);
		else if (this.#switchTo !== undefined) await this.#useRelay(this.#switchTo);
		if (!this.#managedUnread && !this.#halted() && !this.#aiOn)
			await chrome.alarms.clear(ALARM);
	}

	/**
	 * Use the organization's relay address `next` (`undefined`: it set
	 * none). Another relay is a change as the user's in the panel is: AI
	 * access goes off for the relay before, and the user turns it on for
	 * this one (pairing is per relay anyway). An address that is not valid
	 * ends the connection, and none is made until the organization corrects
	 * it or takes it away; the user's own address is not used meanwhile, and
	 * the relay in use keeps its settings (`relayInUse`), so that a
	 * correction to it changes nothing and one to another relay resets them.
	 * The connection to a relay the policy replaces or forbids ends before
	 * any write; the policy counts as applied only once all is done, and
	 * until then (`#pendingManaged`) nothing connects and the alarm tries
	 * again.
	 */
	async #applyManaged(next: ManagedRelay | undefined): Promise<void> {
		this.#pendingManaged = { next };
		try {
			const relay =
				next === undefined
					? await loadRelay(this.#kv)
					: relayToUse(next, this.#relay);
			const change = relay !== this.#relay || this.#switchTo !== undefined;
			if (relay === undefined || change) await this.#mcp.disconnect();
			if (relay === undefined) await this.#setAiOn(false);
			else if (change) {
				await this.#setAiOn(false);
				await this.#useRelay(relay);
			}
			await saveManagedSeen(this.#kv, next);
		} catch (error) {
			this.#retryLater();
			this.#changed();
			throw error;
		}
		this.#managed = next;
		this.#pendingManaged = undefined;
		this.#changed();
	}

	// --- Chrome's events ---

	/** The user clicked the icon on the page in `tabId` (its `activeTab`: pictures of that page). */
	iconClicked(tabId: number, url: string): void {
		this.#pictureNotes.clicked(tabId, url);
	}

	/** The tab in front changed, or what may be read of it. */
	tabChanged(): void {
		// The bridge reads the tab again for the panels after its refresh.
		if (this.#readsWanted()) void this.#bridge.refresh();
	}

	/**
	 * Another tab came to the front, or another window took the focus. With
	 * a tab pinned, the tools offered are the pin's and stay so (with the
	 * group's pin in another browser, none): they are not read again (every
	 * read is a moment for Chromium issue 585631961, DEC-177); only the
	 * panels read the new tab in front.
	 */
	frontChanged(): void {
		void this.#targets.setting().then((setting) => {
			if (setting.pin !== undefined || setting.elsewhere) void this.#readTab();
			else this.tabChanged();
		});
	}

	/**
	 * A window of this browser gained the focus (`windowId`, or
	 * `WINDOW_ID_NONE` when the browser lost it): signed in, while nothing is
	 * pinned, the relay hears it (DEC-233).
	 */
	windowFocused(windowId: number): void {
		if (windowId === chrome.windows.WINDOW_ID_NONE) return;
		this.#lastWindow = windowId;
		this.#signIn.windowFocused();
		if (FIREFOX) void this.#sidebars.check();
	}

	/**
	 * The page in tab `tabId` loaded or changed its tools: read again if it
	 * is the tab whose tools are offered, the tab in front (`active`) or,
	 * with a tab pinned, the pinned one; with a tab pinned, the panels read
	 * the tab in front of their own.
	 */
	pageChanged(tabId: number, active: boolean): void {
		void this.#targets.setting().then(({ pin, elsewhere }) => {
			if (elsewhere) {
				if (active) void this.#readTab();
			} else if (pin === undefined ? active : pin === tabId) this.tabChanged();
			else if (active) void this.#readTab();
		});
	}

	/**
	 * Whether anyone needs the page's tools now: an open panel, or a
	 * connection to the relay (up or on its way). Otherwise the page is not
	 * read at all (DEC-177): every `getTools()` is a moment in which a
	 * navigation can crash Chrome (Chromium issue 585631961). A panel that
	 * opens and a connection that comes up read the page then.
	 */
	#readsWanted(): boolean {
		return this.#panels.size > 0 || this.#mcp.state !== "disconnected";
	}

	/** The worker woke for the alarm: connect if the connection is down. */
	keepUp(): void {
		// "Never ask", off but not yet forgotten by the storage: once more.
		this.#control.neverAsk.retry();
		// Through the queue: never in the middle of a change of relay (the
		// organization's, DEC-238, or the user's), which awaits its writes.
		this.#queue(async () => {
			// First what a failure or an unreadable policy left (DEC-238).
			await this.#retryPending();
			const [on, replaced] = await Promise.all([
				loadAiOn(this.#kv),
				loadReplaced(this.#kv),
			]);
			if (
				on &&
				replaced === undefined &&
				this.#mcp.state === "disconnected" &&
				this.#replaced === undefined &&
				!this.#halted()
			)
				this.#connect();
		}).catch(() => {});
	}

	/**
	 * A click on a notification's body: called at once from Chrome's event,
	 * so that `sidePanel.open` still has its user gesture. Firefox gives
	 * the click no gesture: its window comes to the front with the sidebar
	 * that is open in it, else the panel opens in a window of its own
	 * (`PanelWindows`).
	 */
	notificationClicked(id: string): void {
		if (id.startsWith(JOINED_PREFIX)) {
			// "A browser signed in with your e-mail address": the panel, where it can be
			// removed, in the window used last (review of PR 259). No await
			// before it: the gesture would be gone.
			void notificationApi()
				.clear(id)
				.catch(() => {});
			// Firefox: in the sidebar if it is open, else in a window of its
			// own, at the normal window used last
			// (the panel window, focused, would be the last window).
			if (FIREFOX) {
				void this.#panelWindows.show();
				return;
			}
			const windowId = this.#lastWindow;
			if (windowId !== undefined)
				openPanel({ windowId }).catch((error: unknown) =>
					console.warn("tab-mcp: side panel for a joined browser", error),
				);
			return;
		}
		this.#questions.notificationClicked(id);
	}

	/** A window closed: a panel window, or the window one served. */
	windowRemoved(windowId: number): void {
		this.#panelWindows.removed(windowId);
	}

	/** The window of this browser that had the focus last, if one did since the start. */
	#lastWindow: number | undefined;

	/**
	 * The side panel of the tab's window, opened now, while Chrome's event
	 * still counts as the user's gesture, and its window brought to the
	 * front (the panel's Allow needs it there; where the panel is refused,
	 * the icon's "?" is there to click). Resolves `false` if Chrome refused
	 * the panel or the tab is not known.
	 */
	#showQuestion(
		tabId: number | undefined,
		windowId: number | undefined,
	): Promise<boolean> {
		if (tabId === undefined || windowId === undefined)
			return Promise.resolve(false);
		// Firefox: the click is no gesture there, opening the sidebar would
		// be refused; one that is open shows the question already, else the
		// panel in a window of its own, at the tab's window.
		if (FIREFOX) return this.#panelWindows.show(windowId, tabId);
		const toFront = () =>
			void chrome.windows.update(windowId, { focused: true }).catch(() => {});
		// No await before this: the gesture would be gone.
		return openPanel({ tabId, windowId }).then(
			() => {
				toFront();
				return true;
			},
			(error: unknown) => {
				console.warn("tab-mcp: side panel for a question", error);
				toFront();
				return false;
			},
		);
	}

	notificationButton(id: string, index: number): void {
		this.#questions.notificationButton(id, index);
	}

	notificationDismissed(id: string): void {
		this.#questions.notificationDismissed(id);
	}

	// --- The side panels ---

	/**
	 * A side panel's port, its sender already checked. Returns what takes
	 * the panel's messages: the service worker listens on the port from the
	 * moment it connects, before the connection has started, and hands
	 * them over in their order.
	 */
	addPanel(port: chrome.runtime.Port): (message: unknown) => void {
		const panel: Panel = {
			port,
			pairing: false,
			visible: true,
			argsSent: new Set(),
			calls: false,
		};
		this.#panels.add(panel);
		if (port.sender?.tab === undefined) this.#sidebars.panelConnected();
		const receive = (raw: unknown) => {
			// Anything that is not a command is dropped.
			// The rest run one after the other: a connect still waiting on
			// storage must not end after the stop that came next, nor two
			// "allowed" writes overlap.
			const command = parseCommand(raw);
			if (command === undefined) return;
			// The panel's check of its port: answered at once, not behind a
			// command still waiting (a connect waiting on the relay).
			if (command.type === "sync") {
				this.#send(panel);
				return;
			}
			// Browser control's switch: in the control host's own order at
			// once, not behind the panel's other commands (a connect waiting
			// on the relay). The panel shows the click at once, so a call
			// that comes after it must find the site on, and the gate waits
			// for the sites' changes already begun (`ControlHost`).
			if (command.type === "set-control") {
				this.#setControl(command).catch((error: unknown) => {
					this.#problem = message(error);
					this.#changed();
				});
				return;
			}
			// "Never ask" on or off, and what turns it off: at once too, never
			// behind a command that waits.
			if (command.type === "never-ask") {
				void this.#setNeverAsk(command.on);
				return;
			}
			if (command.type === "stop-tab") {
				this.#stopTab(command.tabId);
				return;
			}
			if (
				command.type === "stop" ||
				command.type === "disconnect-all" ||
				(command.type === "set-relay" && this.#mayUseRelay(command.relay))
			)
				this.#control.neverAsk.off();
			// A failure is shown as the problem (`#queue`).
			this.#queue(() => this.#command(panel, command)).catch(() => {});
		};
		port.onDisconnect.addListener(() => {
			this.#panels.delete(panel);
			if (panel.pairing) this.#pairingOff();
			if (panel.windowId !== undefined)
				this.#questions.panelClosed(panel.windowId);
		});
		this.#send(panel);
		// The tab now, and again after the bridge's refresh: its tools may be
		// old (not read while nobody needed them, `#readsWanted`). The content
		// script answers both with one `getTools()`.
		void this.#readTab();
		void this.#bridge.refresh();
		return receive;
	}

	/**
	 * The panel's levels or Remove: each goes into the control host's order
	 * before this returns (no await before it), so a call after it waits
	 * for it.
	 */
	#setControl(
		command: Extract<PanelCommand, { type: "set-control" }>,
	): Promise<void> {
		return this.#control.setLevel(
			command.origin,
			command.level,
			command.requested === true,
		);
	}

	/** The switch "Never ask (YOLO)" (DEC-248), from the panel alone. */
	async #setNeverAsk(on: boolean): Promise<void> {
		const { neverAsk } = this.#control;
		if (!on) {
			neverAsk.off();
			return;
		}
		if (await neverAsk.turnOn()) return;
		// The panel goes by the state alone: it stays off, and says why.
		this.#problem = NEVER_ASK_NOT_ON;
		this.#changed();
	}

	/**
	 * Stop in the panel's dock: the call in tab `tabId` ends, its site goes
	 * to level 1, and "Never ask" goes off, also when the call ended just
	 * before the click.
	 */
	#stopTab(tabId: number): void {
		const { control, neverAsk } = this.#control;
		const call = control.working.find((c) => c.tabId === tabId);
		if (call !== undefined)
			control.stop(call.tabId, call.origin, true).catch(() => {});
		neverAsk.off();
	}

	/**
	 * Whether the user's `relay` is a change: the organization's address is
	 * not the user's to change, valid or not (DEC-238).
	 */
	#mayUseRelay(relay: string): boolean {
		return (
			this.#managed === undefined &&
			this.#pendingManaged === undefined &&
			relayProblem(relay) === undefined &&
			(relay !== this.#relay || this.#switchTo !== undefined)
		);
	}

	async #command(panel: Panel, command: PanelCommand): Promise<void> {
		switch (command.type) {
			case "hello":
				panel.windowId = command.windowId;
				return;
			case "visible":
				panel.visible = command.visible;
				// Hidden: the questions it alone showed go out as notifications.
				if (!command.visible && panel.windowId !== undefined)
					this.#questions.panelClosed(panel.windowId);
				return;
			case "connect":
				// What failed before is done again first. Refused while the
				// organization's address is not valid (the panel shows why,
				// `state.problem`) or what failed fails again.
				await this.#retryPending();
				if (this.#halted()) {
					this.#changed();
					return;
				}
				// The user's click takes the address back.
				await this.#setReplaced(undefined);
				await this.#setAiOn(true);
				this.#connect();
				this.#changed();
				return;
			case "stop":
				// A `statechange` with reason "user" comes only for a connection that was up.
				await this.#setAiOn(false);
				await this.#mcp.disconnect();
				this.#syncControlTools(true);
				this.#changed();
				return;
			case "pair":
				panel.pairing = command.on;
				if (command.on) this.#mcp.startPairing();
				else this.#pairingOff();
				this.#changed();
				return;
			case "calls":
				panel.calls = command.open;
				if (command.open)
					this.#post(panel, { type: "calls", calls: this.#recent.list });
				return;
			case "revoke":
				// Only the relay can disconnect an app: not while down (EQ 8). The
				// panel offers Disconnect only while connected; a refusal of the
				// relay (store_unavailable, a timeout) is shown as it is.
				this.#mcp.revoke(command.grantId).catch((error: unknown) => {
					this.#problem =
						error instanceof DOMException && error.name === "InvalidStateError"
							? DISCONNECT_WHILE_DOWN
							: message(error);
					this.#changed();
				});
				return;
			case "disconnect-all":
				// It connects to the relay: not while the organization's
				// address is not valid, or a switch is not done.
				if (this.#halted()) {
					this.#changed();
					return;
				}
				await this.#disconnectAll();
				return;
			case "set-relay":
				if (!this.#mayUseRelay(command.relay)) return;
				// AI access was on for the relay before, not for this one: the
				// user connects to it with a click.
				await this.#setAiOn(false);
				await saveRelay(this.#kv, command.relay);
				await this.#useRelay(command.relay);
				return;
			case "set-offered":
				// Off leaves the tool out: the bridge reads the tab again and
				// offers it no more (DEC-245).
				this.#leftOut = await setLeftOut(
					this.#kv,
					command.origin,
					command.name,
					!command.on,
				);
				void this.#bridge.refresh().catch(() => {});
				void this.#readTab();
				return;
			case "set-allowed-site": {
				// On: only for the site whose tools the panels list now, as
				// "Always allow all" (the origin from the panel is not taken on
				// trust). Off: whatever the tab shows by now.
				if (command.on && this.#bridge.state.origin !== command.origin) return;
				this.#allowedSites = await setAllowedSite(
					this.#kv,
					command.origin,
					command.on,
				);
				void this.#readTab();
				return;
			}
			case "tool-details": {
				// The tools the panels list: the bridge's, of the tab AI apps
				// work in.
				const state = this.#bridge.state;
				const tool =
					state.tabId === command.tabId
						? state.tools.find((t) => t.name === command.name)
						: undefined;
				this.#post(panel, {
					type: "tool-details",
					tabId: command.tabId,
					name: command.name,
					...(tool === undefined
						? {}
						: { details: toolDetails(tool, state.origin) }),
				});
				return;
			}
			case "answer":
				this.#questions.answer(command.id, command.answer);
				return;
			case "set-fill":
				await this.#setFill(command.on, command.id);
				return;
			case "forget-fill-host":
				// Its next sign-in page asks again (DEC-213), and a fill of it
				// that still waits for its code goes, as with the switch off.
				this.#unasked.withdraw(command.host);
				await this.#fill.forget(this.#relay, command.host);
				this.#changed();
				return;
			case "unpin":
				await this.#targets.unpin();
				return;
			case "sign-in":
				await this.#signIn.start(command.provider, panel.windowId);
				return;
			case "sign-in-declined":
				this.#signIn.declined();
				return;
			case "sign-out":
				this.#signIn.signOut();
				return;
			case "rename-member":
				this.#signIn.rename(command.member, command.label);
				return;
			case "rename-app":
				this.#renameApp(command.grantId, command.label);
				return;
			case "remove-member":
				this.#signIn.remove(command.member);
				return;
			case "revoke-group-grant":
				this.#signIn.revokeGrant(command.grantId);
				return;
			case "trust-add":
				this.#signIn.addTrust(command.issuer);
				return;
			case "trust-remove":
				this.#signIn.removeTrust(command.issuer, command.grantId);
				return;
			case "dismiss-sign-in-notice":
				this.#signIn.dismissNotice();
				return;
			// "set-control", "never-ask" and "stop-tab" do not come here (`addPanel`).
			case "show-pinned":
				await this.#showPinned();
				return;
			case "pin": {
				// Only the tab the panels offer to pin now ("Pin": the tab
				// shown, nothing pinned; "Pin the current tab instead": the tab in
				// front, also while the group's pin is in another browser): a
				// click on a tab shown before pins nothing.
				const target = this.#target;
				const offered =
					target?.pinned === undefined && target?.elsewhere === undefined
						? this.#tab?.tabId
						: target.front?.canPin
							? target.front.tabId
							: undefined;
				if (offered !== command.tabId) return;
				const tab = await tabInNormalWindow(command.tabId);
				if (tab === undefined) return;
				// Only a tab the extension may read, as use_tab: this throws
				// why not, which the panel shows as the problem.
				await askPage(tab);
				await this.#targets.use(tab.id);
				return;
			}
		}
	}

	/**
	 * The card's title, clicked while a tab is pinned and another is in
	 * front: the pinned tab comes to the front and its window gets the
	 * focus (`tabs.update` and `windows.update` need no permission). Only the
	 * tab pinned now, and only while it is open; nothing else is named by the
	 * panel, so an old click cannot bring another tab.
	 */
	async #showPinned(): Promise<void> {
		const { pin } = await this.#targets.setting();
		if (pin === undefined) return;
		const tab = await chrome.tabs.get(pin).catch(() => undefined);
		if (tab?.id === undefined) return;
		await chrome.tabs.update(tab.id, { active: true });
		await chrome.windows.update(tab.windowId, { focused: true });
	}

	/**
	 * Filling in the code on the relay's page on or off (DEC-203, DEC-210).
	 * On, for the relay in use: the panel has asked for its site first; if
	 * the site is gone by now (given back for an "off" just before), it
	 * stays off. Off: the questions waiting go, and the relay's site is
	 * given back unless the user gave access to all sites, which is not this
	 * feature's. The panel's command `id` comes back in the state, so the
	 * panel knows its switch shows the worker's answer.
	 */
	async #setFill(on: boolean, id: string): Promise<void> {
		const relay = this.#relay;
		if (on) await this.#fill.turnOn(relay);
		else {
			await this.#fill.turnOff();
			this.#filler.withdrawAll();
			this.#releasePairing();
			await this.#giveBackAccess(relay);
		}
		this.#fillAnswered = id;
		this.syncFill();
		this.#changed();
	}

	/** Give back the host access asked for `relay`'s pairing page. */
	async #giveBackAccess(relay: string): Promise<void> {
		const access = fillAccess(relay);
		if (access === undefined || (await chrome.permissions.contains(ALL_SITES)))
			return;
		await chrome.permissions
			.remove(access)
			.catch((error: unknown) =>
				console.warn("tab-mcp: giving back the relay's site", error),
			);
	}

	/**
	 * Disconnect all AI apps (`disconnectAll()`). After a takeover the library
	 * first takes the page back, so the relay disconnects the AI apps that
	 * now talk to whoever took it (DEC-095), but only if the takeover happened
	 * in this worker's life: a new worker's library knows nothing of it. Then
	 * the extension connects with the old secret itself, and the new secret
	 * is made while connected, which revokes every grant of the old one.
	 */
	async #disconnectAll(): Promise<void> {
		const takeBack = this.#replaced !== undefined && !this.#replacedHere;
		this.#problem = undefined;
		this.#changed();
		// A new secret is a new browser to the relay: the relay ends the old
		// address's sign-in as the library takes it back, and the sign-in
		// kept here goes with it (DEC-233, review of PR 259).
		try {
			if (takeBack) await this.#mcp.connect({ resume: true });
			await this.#signIn.secretReplaced(() => this.#mcp.disconnectAll());
			await this.#setReplaced(undefined);
		} catch (error) {
			this.#problem = message(error);
		}
		this.#changed();
	}

	/**
	 * Pairing stops once no panel's pairing view is open and no code just
	 * filled in waits for the relay's check.
	 */
	#pairingOff(): void {
		if (
			![...this.#panels].some((p) => p.pairing) &&
			this.#fillHold === undefined
		)
			this.#mcp.stopPairing();
	}

	// --- The relay's pairing page in this browser (DEC-203) ---

	/**
	 * A port from a pairing page's content script; its sender is checked
	 * there. The filler never rejects: it closes the port and logs a failure.
	 */
	pairingPage(port: PagePort): void {
		void this.#filler.page(port);
	}

	/**
	 * Register the pairing page's content script for the relay in use, if
	 * the user gave access to its site: at each start, after a change of
	 * the relay or of the extension's permissions. On, but the site was
	 * taken away (in the browser's settings): filling in goes off, so it
	 * cannot come back by itself when the site does (with access to all
	 * sites, say); the panel says why, and its switch asks for the site.
	 */
	syncFill(): void {
		const relay = this.#relay;
		this.#scriptSync = this.#scriptSync
			.then(async () => {
				if (this.#relay === relay && (await this.#fill.check(relay))) {
					this.#filler.withdrawAll();
					this.#releasePairing();
					this.#changed();
				}
				await syncPairingScript(relay, this.#fillOn());
			})
			.catch((error: unknown) =>
				console.warn("tab-mcp: pairing page registration", error),
			);
	}

	/** Pairing held on for a code being filled in, for HOLD_MS from now. */
	#holdPairing(): void {
		clearTimeout(this.#fillHold);
		this.#fillHold = setTimeout(() => {
			this.#fillHold = undefined;
			this.#pairingOff();
		}, HOLD_MS);
	}

	#releasePairing(): void {
		if (this.#fillHold === undefined) return;
		clearTimeout(this.#fillHold);
		this.#fillHold = undefined;
		this.#pairingOff();
	}

	/** Filling in is on for the relay in use. */
	#fillOn(): boolean {
		return this.#fill.on(this.#relay);
	}

	/**
	 * The code to fill in, with pairing held on for it; the library releases
	 * the hold (`release`) once its code paired, or once no fill needs it.
	 */
	async #fillCode(
		signal: AbortSignal,
		context: FillContext,
	): Promise<string | undefined> {
		this.#holdPairing();
		const { tabId, client } = context;
		// A page let through without a question: Remove withdraws the wait.
		const withdraw = this.#unasked.signal(tabId, client.host);
		const code = await codeWithPairingOn(
			this.#mcp,
			withdraw === undefined ? signal : AbortSignal.any([signal, withdraw]),
		);
		const how = this.#unasked.finish(tabId, client.host, code !== undefined);
		if (how === "withdrawn") {
			// Removed meanwhile: nothing is filled in, and that is no problem.
			this.#quietFails.add(tabId);
			return undefined;
		}
		// Never silent (DEC-213). Said once the code is there: the library
		// sends it right after this, unless its last checks (the page went,
		// AI access or the setting off) stop it. So the notice errs on the
		// side of saying too much; it is no proof that the code was sent.
		if (how === "notice") this.#filledWithoutAsking(client);
		return code;
	}

	/**
	 * Ask about the pairing page in tab `tabId` (DEC-203), unless the user
	 * chose "Always allow" for the AI app's host and the brake lets it
	 * through (DEC-213). "Always allow" is offered only for a host that
	 * qualifies (`alwaysAllowable`).
	 */
	async #askPairing(
		tabId: number,
		client: { name: string; host: string },
		signal: AbortSignal,
	): Promise<FillAnswer> {
		const relay = this.#relay;
		// A mark of an earlier page in the tab whose code never came.
		this.#unasked.clear(tabId);
		// While "Never ask" is on, an AI app opens this page without the user:
		// who gets in with it stays the user's answer, each time.
		if (
			this.#control.neverAsk.since === undefined &&
			(await this.#fill.takeUnasked(relay, client.host, Date.now()))
		) {
			this.#unasked.start(tabId, client.host, signal);
			return "allow";
		}
		const offered = alwaysAllowable(client.host);
		const { answer, always } = pairingAnswer(
			await this.#questions.askPairing({ tabId }, client, signal, offered),
			offered,
		);
		// "Always allow": this page now, and the host from now on.
		if (
			always &&
			this.#relay === relay &&
			(await this.#fill.allowAlways(relay, client.host))
		)
			this.#changed();
		return answer;
	}

	/** The panel's line and a notification for a fill without a question. */
	#filledWithoutAsking(client: { name: string; host: string }): void {
		this.#fillNotice = { text: filledText(client), at: Date.now() };
		this.#changed();
		const text = filledNotification(client);
		notificationApi()
			.create(
				`${FILLED_PREFIX}${crypto.randomUUID()}`,
				notificationOptions({
					type: "basic",
					iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
					title: text.title,
					message: text.message,
					contextMessage: text.contextMessage,
					priority: 0,
				}),
			)
			.catch((error: unknown) =>
				// Not made (an error; notifications turned off in the system
				// are not one, and cannot be seen from here). The panel's line
				// is there for 10 minutes in any case.
				console.warn("tab-mcp: notification", error),
			);
	}

	/**
	 * The extension's sign-in page (`signin.html`) in tab `tabId`, its
	 * sender checked, with its address's query: what it shows.
	 */
	signInPage(tabId: number, search: string): Promise<SignInPageAnswer> {
		return this.#signIn.pageReturned(tabId, search);
	}

	/** The address the user chose on the sign-in page in tab `tabId` (DEC-239). */
	signInPicked(tabId: number, email: string): Promise<SignInPageAnswer> {
		return this.#signIn.pagePicked(tabId, email);
	}

	/** A tab closed: what was kept for its pairing page, and for its WebMCP, goes. */
	tabClosed(tabId: number): void {
		// The sign-in's tab, before it finished: the sign-in is cancelled.
		this.#signIn.tabClosed(tabId);
		this.#late.closed(tabId);
		this.#unasked.tabClosed(tabId);
		this.#quietFails.delete(tabId);
		// The pinned tab closed: its tools go, and the panels say so. The pin
		// stays, so calls fail instead of going elsewhere (DEC-230).
		this.pageChanged(tabId, false);
	}

	/** The extension's parts of the library's fill-in (DEC-206). */
	#fillHost(): FillHost {
		return {
			extensionId: chrome.runtime.id,
			app: APP_ID,
			relayOrigin: () => relayPageOrigin(this.#relay),
			aiOn: () => this.#status() !== "off",
			enabled: () => this.#fillOn(),
			ask: (tabId, client, signal) => this.#askPairing(tabId, client, signal),
			code: (signal, context) => this.#fillCode(signal, context),
			release: () => this.#releasePairing(),
			failed: (why, context) => {
				// A fill withdrawn by Remove ends with no code: not a problem.
				if (why === "no-code" && this.#quietFails.delete(context.tabId)) return;
				this.#problem = failureText(why);
				this.#changed();
			},
			now: () => Date.now(),
		};
	}

	/** A new name for an AI app of this browser's or of the group's. */
	#renameApp(grantId: string, label: string): void {
		if (!this.#renameApps) return;
		const clean = label.trim().slice(0, 64);
		if (!this.#grants.some((g) => g.grantId === grantId)) {
			this.#signIn.renameGrant(grantId, clean);
			return;
		}
		this.#problem = undefined;
		if (!this.#relaySend?.({ type: "grant.rename", grantId, label: clean }))
			this.#problem = RENAME_WHILE_DOWN;
		this.#changed();
	}

	/** The AI apps connected to the whole group (DEC-233), while signed in. */
	#groupGrants(): GrantView[] {
		return this.#signIn?.group?.grants ?? [];
	}

	/** How an answer to `client` names a tab: with this browser's id for an app of the group. */
	async #tabName(client: ToolCallClient | undefined): Promise<TabName> {
		// Paired with this browser alone: nothing to wait for.
		if (
			client?.kind !== "relay" ||
			this.#grants.some((grant) => grant.grantId === client.grantId)
		)
			return tabArgument;
		// A call can come before the first `group` of a new connection.
		return tabNameFor(client, await this.#signIn.groupNow());
	}

	/** The sign-in's parts of the browser and the connection (DEC-233). */
	#signInHost(): SignInHost {
		return {
			send: (message) => this.#relaySend?.(message) === true,
			tabs: {
				redirectUrl: () => chrome.runtime.getURL(SIGN_IN_PAGE),
				open: (url, windowId) => openSignInTab(url, windowId),
				close: (tab) => void closeSignInTab(tab).catch(() => {}),
			},
			label: async () => {
				const { os } = await chrome.runtime.getPlatformInfo();
				return `${browserName(FIREFOX, navigator.userAgent)} on ${osName(os)}`;
			},
			relayOrigin: () => relayPageOrigin(this.#relay),
			notify: (id, title, text) => {
				notificationApi()
					.create(
						id,
						notificationOptions({
							type: "basic",
							iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
							title,
							message: text,
							priority: 0,
						}),
					)
					.catch((error: unknown) =>
						// The panel's notice is there in any case.
						console.warn("tab-mcp: notification", error),
					);
			},
			changed: () => this.#changed(),
			targetsChanged: () => void this.#targets.reload().catch(() => {}),
			targetShown: () => void this.#readTab(),
			focusedHere: async () =>
				(await chrome.windows.getLastFocused()).focused === true,
		};
	}

	#questionsHost(): QuestionsHost {
		return {
			windowOf: async (tabId) => {
				try {
					return (await chrome.tabs.get(tabId)).windowId;
				} catch {
					return undefined;
				}
			},
			panelInFocus: async (windowId) => {
				// Open is not enough: it has to be on screen, not covered by
				// another extension's panel for the tab, and its own window in
				// front: the tab's window for the side panel or sidebar, the
				// panel window (Firefox, a tab there) for a panel in one.
				const own = new Set(
					[...this.#panels]
						.filter((p) => p.windowId === windowId && p.visible)
						.map((p) => p.port.sender?.tab?.windowId ?? windowId),
				);
				for (const id of own)
					if (
						await chrome.windows.get(id).then(
							(w) => w.focused,
							() => false,
						)
					)
						return true;
				return false;
			},
			notify: async (id, text) => {
				await notificationApi().create(
					id,
					questionNotification(
						text,
						chrome.runtime.getURL("icons/icon-128.png"),
					),
				);
			},
			clear: (id) =>
				void notificationApi()
					.clear(id)
					.catch(() => {}),
			showQuestion: ({ tabId, windowId }) =>
				this.#showQuestion(tabId, windowId),
			changed: () => this.#changed(),
			now: () => Date.now(),
		};
	}

	/**
	 * The tab AI apps work in as the panels show it (only while one is
	 * open, DEC-230): the pinned tab, else the tab in front; with a tab
	 * pinned, also the tab in front if it is another one. Signed in, with
	 * the group's pin in another browser (DEC-233), none of this browser's
	 * tabs: the card names that browser, and the tab in front can be pinned
	 * instead.
	 */
	async #readTab(): Promise<void> {
		if (this.#panels.size === 0) return;
		const read = ++this.#tabRead;
		const [allSites, pictures, { pin, elsewhere }, front] = await Promise.all([
			chrome.permissions.contains(ALL_SITES),
			chrome.permissions.contains(EVERYWHERE),
			this.#targets.setting(),
			tabInFront().catch(() => undefined),
		]);
		const frontOther = (pinned?: number) =>
			front !== undefined && front.id !== pinned
				? {
						front: {
							tabId: front.id,
							name: hostOf(front.url) || front.title,
							canPin: mayList(front.url),
						},
					}
				: {};
		const browser = this.#browserShown(pin, elsewhere === true);
		let view: TabView;
		let target: TargetView = {};
		if (elsewhere) {
			// The relay names the pinned tab by its id only (DEC-232: it
			// carries no titles): the card names the browser instead.
			target = { elsewhere: true, ...frontOther() };
			view = {
				title: `A tab in ${browser?.label ?? "another of your browsers"}`,
				host: "",
				access: "",
				tools: [],
				canAllow: false,
			};
		} else if (pin === undefined)
			view =
				front === undefined
					? {
							title: "No tab",
							host: "",
							access: "",
							tools: [],
							canAllow: false,
						}
					: await this.#tabView(front);
		else {
			const pinned = await tabInNormalWindow(pin);
			if (pinned !== undefined && pinned.title !== "")
				this.#pinnedTitle = { tabId: pin, title: pinned.title };
			target = {
				pinned: {
					tabId: pin,
					...(pinned === undefined ? { closed: true } : {}),
				},
				...frontOther(pin),
			};
			// Closed: its title as last shown, no tools; Pinned unpins.
			view =
				pinned === undefined
					? {
							tabId: pin,
							title:
								this.#pinnedTitle?.tabId === pin
									? this.#pinnedTitle.title
									: "The pinned tab",
							host: "",
							access: "",
							tools: [],
							canAllow: false,
							closed: true,
						}
					: await this.#tabView(pinned);
		}
		if (browser !== undefined) target.browser = browser;
		if (read !== this.#tabRead) return;
		this.#allSites = allSites;
		this.#pictures = pictures;
		this.#target = target;
		this.#tab = view;
		this.#changed();
	}

	/**
	 * Signed in (DEC-233): the browser of the group calls without `tab` go
	 * to, as the relay last said: the pin's member, else the one whose window
	 * had the focus last (this one until the relay names one).
	 */
	#browserShown(
		pin: number | undefined,
		elsewhere: boolean,
	): TargetView["browser"] {
		const group = this.#signIn.group;
		if (group === undefined) return undefined;
		const member = elsewhere
			? group.pin?.member
			: pin !== undefined
				? group.self
				: (group.focus ?? group.self);
		if (member === undefined) return undefined;
		return {
			label: this.#signIn.labelOf(member) ?? "Browser",
			self: member === group.self,
		};
	}

	/**
	 * Tab `tab` as the panels show it, with the tools the bridge read of it:
	 * the bridge offers the tools of the tab AI apps work in, the one shown.
	 */
	async #tabView(tab: TargetTab): Promise<TabView> {
		const control = await this.#control.view(tab).catch(() => undefined);
		const view = await this.#pageView(tab);
		return control === undefined ? view : { ...view, control };
	}

	async #pageView(tab: TargetTab): Promise<TabView> {
		let host = "";
		let tabOrigin: string | undefined;
		try {
			const url = new URL(tab.url);
			host = url.host || tab.url;
			tabOrigin = url.origin;
		} catch {
			host = tab.url;
		}
		try {
			const page = await askPage(tab);
			const state = this.#bridge.state;
			// The bridge's last read is of this tab and its site. Not the
			// address: a pushState or #part changes it without a new read
			// (EQ 12), and the tools stay the page's.
			const current =
				state.tabId === tab.id &&
				state.origin !== undefined &&
				state.origin === tabOrigin;
			const origin = state.origin;
			// WebMCP is on its way (DEC-223): the bridge has not read this tab
			// yet, or the extension's own is being given to the page it read.
			const pending =
				!page.webmcp.available &&
				(current
					? this.#late.pending(tab.id, state.documentId)
					: state.tabId !== tab.id && this.#late.pending(tab.id, undefined));
			return {
				tabId: tab.id,
				title: page.title || tab.title || host || "(no title)",
				host,
				// The tools the bridge lists for this page; the page's own count
				// until it has read them.
				webmcp: {
					available: page.webmcp.available,
					tools: current ? state.tools.length : page.webmcp.tools,
					...(page.webmcp.late ? { late: true as const } : {}),
					...(pending ? { pending: true as const } : {}),
				},
				// Readable, but reading its tools failed: why, instead of an
				// empty list.
				access:
					!current && state.tabId === tab.id && state.error !== undefined
						? state.error
						: "",
				...(current && origin ? { origin } : {}),
				canAllow: current && origin !== undefined && allowable(origin),
				...(current &&
				origin !== undefined &&
				isSiteAllowed(this.#allowedSites, origin)
					? { siteAllowed: true as const }
					: {}),
				// The client library, as the page announced it (DEC-207).
				...(current && state.library !== undefined
					? { library: { apps: state.library.apps } }
					: {}),
				tools: current
					? state.tools.map((t) => ({
							name: t.name,
							...(t.title ? { title: t.title } : {}),
							readOnly: t.readOnly,
							consequential: t.consequential,
							// Left out by the user: the switch says it, no problem.
							...(t.problem && !t.leftOut ? { problem: t.problem } : {}),
							offered: t.leftOut !== true,
						}))
					: [],
			};
		} catch (error) {
			return {
				tabId: tab.id,
				title: tab.title || host || "(no title)",
				host,
				// An access problem in the panel's own words (EQ 6).
				...(error instanceof NoAccessError ? { noAccess: error.reason } : {}),
				access: error instanceof NoAccessError ? "" : message(error),
				tools: [],
				canAllow: false,
			};
		}
	}

	// --- State ---

	/** Whether the user left AI access on. */
	get aiOn(): boolean {
		return this.#aiOn;
	}

	/** The dock's calls (iteration 61): only those that named an AI app, as the page's frame. */
	#working(): { working?: WorkingView[] } {
		const working = this.#control.control.working.flatMap((call) => {
			if (call.app === undefined) return [];
			let host = call.origin;
			try {
				host = new URL(call.origin).host;
			} catch {}
			return [{ tabId: call.tabId, app: call.app, origin: call.origin, host }];
		});
		return working.length === 0 ? {} : { working };
	}

	get state(): PanelState {
		const mcp = this.#mcp;
		const status = this.#status();
		const address = mcp.session?.address;
		const code = mcp.pairingCode?.code;
		const problem = this.#managedProblem() ?? this.#problem;
		const signIn = this.#signIn.view();
		const managed = this.#managed;
		return {
			relay: this.#relay,
			...(managed !== undefined ? { managedRelay: { ...managed } } : {}),
			status,
			...(address !== undefined ? { address } : {}),
			grants: this.#grants,
			...(this.#renameApps && mcp.state === "connected"
				? { renameApps: true as const }
				: {}),
			pairing: [...this.#panels].some((p) => p.pairing),
			calling: this.#calls.any,
			recentCalls: this.#recent.count,
			...(code !== undefined ? { code } : {}),
			...(problem !== undefined ? { problem } : {}),
			...(this.#replaced !== undefined
				? { replaced: { sibling: this.#replaced.sibling } }
				: {}),
			allSites: this.#allSites,
			...(this.#pictures ? { pictures: true } : {}),
			fillCode: this.#fillOn(),
			fillLost: this.#fill.lost(this.#relay),
			fillAlways: this.#fill.alwaysHosts(this.#relay),
			...(this.#fillNotice !== undefined &&
			Date.now() - this.#fillNotice.at < NOTICE_MS
				? { fillNotice: this.#fillNotice }
				: {}),
			...(this.#fillAnswered !== undefined
				? { fillAnswered: this.#fillAnswered }
				: {}),
			...(this.#tab !== undefined ? { tab: this.#tab } : {}),
			...(this.#target !== undefined ? { target: this.#target } : {}),
			...this.#working(),
			...(this.#control.policyOff
				? { controlOff: true as const }
				: { controlSites: this.#control.levels }),
			...(this.#control.neverAsk.since === undefined
				? {}
				: { neverAsk: true as const }),
			...(this.#control.lost.length > 0
				? { controlLost: this.#control.lost }
				: {}),
			...(signIn !== undefined ? { signIn } : {}),
			questions: this.#questions.list.map(({ args: _, ...q }) => q),
			expired: this.#questions.expired,
		};
	}

	/**
	 * What a page that announced the client library may be told (DEC-207):
	 * the extension's name, whether AI access is on and connected, and the
	 * AI apps connected now; the content script tells it only while on
	 * (DEC-221). Nothing else: not the version, the relay, the address or
	 * other tabs.
	 */
	handshakeState(): ExtensionState {
		const mcp = this.#mcp;
		const on = mcp.state === "connected";
		return {
			name: PRODUCT,
			on,
			// The group's AI apps reach its pages too (DEC-233).
			apps: on
				? [
						...mcp.grants.map((g) => ({
							name: g.client.name,
							host: g.client.host,
						})),
						...this.#groupGrants().map((g) => ({ name: g.name, host: g.host })),
					]
				: [],
			// An AI app reaches a tab that is not in front too (a pinned
			// one, a call's tab argument), in either mode: the page does not
			// say "while this tab is in front" (DEC-230).
			whileInFront: false,
		};
	}

	/**
	 * Tell the pages when the state above changes (or, `again`, when host
	 * access changed): every tab's content script of a site the extension
	 * may read hears it, and passes it on only to a page that announced the
	 * library. A tab the extension may not read (no address: host access
	 * withdrawn, say) hears only "off": a content script left there from
	 * before tells a page it told "on" that it is off, and nothing more
	 * (DEC-221).
	 */
	#tellPages(again = false): void {
		const state = this.handshakeState();
		const told = JSON.stringify(state);
		if (told === this.#told && !again) return;
		this.#told = told;
		const message: ContentRequest = { type: "extension-state", state };
		const off: ContentRequest = {
			type: "extension-state",
			state: { ...state, on: false, apps: [] },
		};
		chrome.tabs.query({}).then(
			(tabs) => {
				for (const tab of tabs) {
					const to =
						tab.url === undefined
							? off
							: isSitePage(tab.url)
								? message
								: undefined;
					if (tab.id !== undefined && to !== undefined)
						chrome.tabs.sendMessage(tab.id, to, { frameId: 0 }).catch(() => {
							// No content script there: nothing to tell.
						});
				}
			},
			() => {},
		);
	}

	/** Host access was granted or withdrawn: the pages hear the state again. */
	hostAccessChanged(): void {
		this.#tellPages(true);
	}

	/** A permission changed: browser control goes off where its access went (iteration 57). */
	controlAccessChanged(): void {
		// Off with the access to all sites, at once: not behind a command that waits.
		void this.#control.neverAsk.accessChanged();
		this.#queue(() => this.#control.accessChanged()).catch(() => {});
	}

	/**
	 * The user pressed Stop in browser control's frame in tab `tabId`, a page
	 * of `origin`: its calls end and browser control goes off for the site.
	 */
	controlStop(tabId: number, origin: string): void {
		this.#control.control.stop(tabId, origin).catch(() => {});
	}

	/**
	 * The `browser_*` tools on the connection now: registered while a site is
	 * on; taken back only when a connection is made anew (`anew`) with none
	 * on, or by policy, so that a site switched off and on again does not
	 * change the list twice, and a call meanwhile hears why.
	 */
	#syncControlTools(anew: boolean): void {
		const has = this.#controlTools?.mcp === this.#mcp;
		if (this.#control.announced) {
			if (!has) this.#registerControlTools(this.#mcp, this.#bridge);
		} else if (has && (anew || this.#control.policyOff)) {
			this.#controlTools?.abort.abort();
			this.#controlTools = undefined;
		}
	}

	/** What browser control's tools need, also for a navigation's outline. */
	#controlToolsDeps(bridge: PageToolBridge): ControlToolsDeps {
		const recent = this.#recent;
		return {
			control: this.#control.control,
			ownTools: async (tab) => ownToolsOf(bridge, tab),
			tabWindow: async (tabId) => {
				const tab = await chrome.tabs.get(tabId).catch(() => undefined);
				if (tab?.windowId === undefined) return undefined;
				const zoom = await chrome.tabs.getZoom(tabId).catch(() => undefined);
				return {
					windowId: tab.windowId,
					active: tab.active,
					url: tab.url ?? "",
					...(tab.width === undefined ? {} : { width: tab.width }),
					...(tab.height === undefined ? {} : { height: tab.height }),
					...(zoom === undefined ? {} : { zoom }),
				};
			},
			capture: (windowId, ready) => camera.take(windowId, ready),
			noteShown,
			firefox: FIREFOX,
			inGroup: () => this.#signIn.group?.self !== undefined,
			tabName: (client) => this.#tabName(client),
			neverAskLine: this.#neverAskLine,
			noteSite: (signal, origin) => {
				if (origin !== "null") recent.note(signal, { site: origin });
			},
			allSites: () => chrome.permissions.contains(EVERYWHERE),
			pictureNotes: this.#pictureNotes,
			// The panel asks the browser for the access from the answer's click.
			askScreenshots: async (question, signal) => {
				const answer = await this.#askSite(
					{ ...question, tool: "browser_screenshot" },
					{ need: "screenshots", grant: "all" },
					signal,
				);
				if (answer === "timeout") return "unanswered";
				if (answer === "deny" || answer === "busy") return false;
				return chrome.permissions.contains(EVERYWHERE).catch(() => false);
			},
		};
	}

	/**
	 * A navigation's outline on a site browser control is on (iteration 57,
	 * PR 5): with every site off nothing is read, and the navigation tools
	 * answer as in 0.5.1.
	 */
	#navigationOutline(bridge: PageToolBridge): NavigationOutline {
		return {
			on: async (origin) =>
				this.#control.announced &&
				(this.#control.levelAt(origin) >= 2 ||
					(await this.#control.neverAsk.active()) !== undefined),
			read: async (tabId, signal, client) => {
				if (!this.#control.announced) return undefined;
				const deps = this.#controlToolsDeps(bridge);
				const limit = resultLimit(undefined, deps.inGroup?.() ?? false);
				// Read only because "Never ask" is on, also within the site.
				const origin = httpOrigin((await getTab(tabId))?.url ?? "");
				if (origin === undefined || this.#control.levelAt(origin) < 2)
					await this.#withoutAsking(signal);
				return readPage(
					// Named for the caller, which is not asked about the site here.
					{
						...deps,
						tabName: () => this.#tabName(client),
						neverAskLine: () => this.#neverAskLine(client),
					},
					{ tab: tabArgument(tabId), quiet: true },
					limit,
					signal,
				).catch(() => undefined);
			},
		};
	}

	#registerControlTools(mcp: TabMcp, bridge: PageToolBridge): void {
		const abort = new AbortController();
		this.#controlTools = { mcp, abort };
		const recent = this.#recent;
		for (const tool of controlTools(this.#controlToolsDeps(bridge)))
			void mcp
				.registerTool(recent.wrap(tool), {
					signal: abort.signal,
				})
				.catch(() => {});
	}

	#status(): PanelState["status"] {
		return panelStatus({
			state: this.#mcp.state,
			// An AI app connected to the whole group counts (DEC-233).
			grants: this.#mcp.grants.length + this.#groupGrants().length,
			aiOn: this.#aiOn,
			replaced: this.#replaced !== undefined,
		});
	}

	/** Tell the panels and the pages, and set the badge. */
	#changed(): void {
		this.#showBadge();
		this.#tellPages();
		this.#tellPanels();
	}

	/**
	 * A call added to "Recent activity" or changed: to the panels that have it
	 * open; the others learn only the count, in the state, while it grows.
	 */
	#callChanged(call: CallView, added: boolean): void {
		for (const panel of this.#panels)
			if (panel.calls) this.#post(panel, { type: "call", call });
		if (added && this.#recent.count !== this.#recentSent) {
			this.#recentSent = this.#recent.count;
			this.#tellPanels();
		}
	}

	#post(panel: Panel, message: WorkerMessage): void {
		try {
			panel.port.postMessage(message);
		} catch {
			// Closed meanwhile: its onDisconnect removes it.
		}
	}

	/** Tell the panels, once per turn of the event loop. */
	#tellPanels(): void {
		if (this.#sending) return;
		this.#sending = true;
		queueMicrotask(() => {
			this.#sending = false;
			for (const panel of this.#panels) this.#send(panel);
		});
	}

	/**
	 * The state to a panel. A question's arguments (up to the relay's 1 MiB
	 * per request, more once escaped) go once per panel, each in a message
	 * of its own before the state that first lists the question: repeated
	 * in every state, a few large ones could pass Chrome's limit for one
	 * message, and the panel would get no state at all.
	 */
	#send(panel: Panel): void {
		try {
			for (const args of argsToSend(this.#questions.list, panel.argsSent))
				panel.port.postMessage(args);
			const message: WorkerMessage = { type: "state", state: this.state };
			panel.port.postMessage(message);
		} catch {
			// Closed meanwhile: its onDisconnect removes it.
		}
	}

	/**
	 * The icon says what is going on with no panel open: a question waits
	 * ("?"), "Never ask" is on ("YOLO"), AI access is on ("on"), or it is
	 * connecting or retrying ("…").
	 */
	#showBadge(): void {
		const questions = this.#questions.list.length;
		const status = this.#status();
		const [text, color, title] =
			questions > 0
				? [
						"?",
						BADGE_LOOK.question,
						`${PRODUCT}: ${questions === 1 ? "a question waits" : `${questions} questions wait`} for your answer. Open the ${PANEL} to answer.`,
					]
				: this.#control.neverAsk.since !== undefined
					? ["YOLO", BADGE_LOOK.neverAsk, `${PRODUCT}: ${NEVER_ASK_ON}`]
					: status === "on" || status === "waiting"
						? ["on", BADGE_LOOK.on, `${PRODUCT}: AI access is on`]
						: status === "connecting" || status === "retrying"
							? ["…", BADGE_LOOK.idle, `${PRODUCT}: connecting…`]
							: ["", BADGE_LOOK.idle, PRODUCT];
		void chrome.action.setBadgeText({ text }).catch(() => {});
		// Said, not left to Chrome's choice between black and white.
		void chrome.action
			.setBadgeTextColor({ color: BADGE_LOOK.text })
			.catch(() => {});
		void chrome.action.setBadgeBackgroundColor({ color }).catch(() => {});
		void chrome.action.setTitle({ title }).catch(() => {});
	}
}
