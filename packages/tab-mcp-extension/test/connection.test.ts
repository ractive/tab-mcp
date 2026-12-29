/**
 * The worker's `Connection` itself, with a fake Chrome and settings in
 * memory: the panel's commands as the worker runs them, the relay's
 * pairing page with AI access off and on, and the notifications' answers.
 * What the end-to-end tests asked of it through a real browser, where only
 * this code decided (iteration 50).
 */

import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test";
import {
	type ModelContextTool,
	TabMcp,
	type ToolExecuteCallbackOptions,
} from "@ractive-ch/tab-mcp-client";
import type { PagePort } from "@ractive-ch/tab-mcp-client/extension";
import { SIGN_IN_DECLINED } from "../src/browser.ts";
import type { ExtensionState, PageTool, PageTools } from "../src/messages.ts";
import type { PanelState } from "../src/protocol.ts";
import { APP_ID } from "../src/protocol.ts";
import { type LeftOutTools, loadLeftOut } from "../src/worker/allowed.ts";
import {
	Connection,
	clearNotifications,
	NEVER_ASK_NOT_ON,
	NEVER_ASK_ON,
} from "../src/worker/connection.ts";
import { SECRET_IN_ADDRESS } from "../src/worker/decide.ts";
import { FillSetting } from "../src/worker/fill.ts";
import { memoryKv } from "../src/worker/kv.ts";
import type { ManagedRelay } from "../src/worker/managed.ts";
import { NEVER_ASK_NOW, NEVER_ASK_OFF } from "../src/worker/never-ask.ts";
import { ARGS_CUT_NOTE } from "../src/worker/questions.ts";
import { RecentCalls } from "../src/worker/recent.ts";
import { CachedSecretStorage } from "../src/worker/secret.ts";
import {
	NO_LONGER_SIGNED_IN,
	NO_SIGN_IN_HERE,
	SignIn,
} from "../src/worker/signin.ts";
import { PINNED_ELSEWHERE } from "../src/worker/targets.ts";
import { INSTRUCTIONS } from "../src/worker/tools.ts";

const ID = "abcdefghijklmnopabcdefghijklmnop";
const SITE = "https://shop.example";
const OTHER = "https://other.example";
const RELAY = "https://relay.example";

/** What the fake Chrome answers, and what it was asked. */
interface Fake {
	tools: PageTool[];
	/** Whether the window (id 1) has the focus; it has by default. */
	focused: boolean;
	/** Windows that are not in front even while `focused` (a panel window behind its tab's). */
	unfocused?: Set<number>;
	/** Every call of a function the fake does not answer itself. */
	calls: string[];
	/** The ids of the notifications made, in order. */
	notifications: string[];
	/** The options each was made with, as the worker passed them. */
	notificationOptions: Record<string, unknown>[];
	/** The page tools the content script was asked to run, by name. */
	pageCalls: string[];
	/** `chrome.storage.session`: the pinned tab (DEC-230). */
	session: Map<string, unknown>;
	/**
	 * `chrome.storage.managed`: the organization's policy (DEC-238), none
	 * by default; an error is what its `get` rejects with.
	 */
	managed?: Record<string, unknown> | Error;
	/** Tabs closed: `tabs.get` finds no tab of these ids. */
	closed?: Set<number>;
	/** Host patterns the browser does not grant (`permissions.contains`). */
	ungranted?: Set<string>;
	/** The tab in front, if not the one of `SITE` (one of `moreTabs`). */
	front?: number;
	/** How often the page's tools were read (`webmcp-list`). */
	lists?: number;
	/** More tabs than the one of `SITE` (`tabs.query` lists them after it). */
	moreTabs?: {
		id: number;
		url?: string;
		title?: string;
		active: boolean;
		windowId: number;
	}[];
	/** The `extension-state` messages sent, by tab id. */
	states?: [number, unknown][];
	/** Each page call's vouch and the state that came with it. */
	vouches?: { vouch: unknown; state: unknown }[];
	/** The page has no WebMCP (it has by default). */
	noWebmcp?: boolean;
	/** The content script id the tab shows when probed ("doc-1", the page read, by default). */
	shownDocument?: string;
	/** The tabs `tabs.create` opened (a sign-in's, DEC-233): their URLs and ids. */
	created?: { url: string; id: number; active?: boolean; windowId?: number }[];
	/** A tab `tabs.create` opened: what its page does (the relay sending it back). */
	onCreated?: (tabId: number, url: string) => void;
	/** What `sidePanel.open` was asked to open. */
	panelOpens?: unknown[];
	/** The notifications cleared, by id. */
	cleared?: string[];
	/** The notifications there at the start (`getAll`). */
	shown?: string[];
}

/**
 * A Chrome with one normal window and one tab of `SITE`, whose content
 * script lists `fake.tools` and answers a call with "done". The side panel
 * never opens (as without a user's gesture). Any other function: recorded,
 * resolves to nothing.
 */
function fakeChrome(fake: Fake) {
	const tab = {
		id: 1,
		url: `${SITE}/`,
		title: "Shop",
		active: true,
		windowId: 1,
	};
	const record =
		(name: string, value: unknown = undefined) =>
		async (...args: unknown[]) => {
			fake.calls.push(`${name} ${JSON.stringify(args)}`);
			return value;
		};
	const loose = <T extends object>(namespace: string, given: T): T =>
		new Proxy(given, {
			get: (target, key) =>
				key in target
					? target[key as keyof T]
					: record(`${namespace}.${String(key)}`),
		});
	const api = {
		runtime: {
			id: ID,
			getURL: (path: string) => `chrome-extension://${ID}/${path}`,
			getManifest: () => ({ version: "1.0.0" }),
			getPlatformInfo: async () => ({ os: "mac" }),
		},
		windows: {
			WINDOW_ID_NONE: -1,
			getLastFocused: async () => ({ id: 1, focused: fake.focused }),
			get: async (id: number) => ({
				id,
				focused: fake.focused && !fake.unfocused?.has(id),
				type: "normal",
			}),
		},
		tabs: {
			// A navigation's wait listens; the tab is complete when read.
			onUpdated: { addListener: () => {}, removeListener: () => {} },
			onRemoved: { addListener: () => {}, removeListener: () => {} },
			query: async (query?: { active?: boolean }) => {
				const all = [tab, ...(fake.moreTabs ?? [])];
				const front = all.find((t) => t.id === fake.front);
				return query?.active && front !== undefined ? [front] : all;
			},
			create: async (options: {
				url: string;
				active?: boolean;
				windowId?: number;
			}) => {
				fake.created ??= [];
				const id = 200 + fake.created.length;
				fake.created.push({ ...options, id });
				// Its page later: the relay and the provider first.
				setTimeout(() => fake.onCreated?.(id, options.url), 1);
				return { id, windowId: options.windowId ?? 1 };
			},
			get: async (id: number) => {
				if (fake.closed?.has(id)) throw new Error(`No tab with id: ${id}.`);
				const more = fake.moreTabs?.find((t) => t.id === id);
				return { ...(more ?? tab), status: "complete" };
			},
			sendMessage: async (
				tabId: number,
				request: {
					type: string;
					name?: string;
					state?: unknown;
					vouch?: unknown;
				},
				options?: unknown,
			) => {
				if (request.type === "extension-state")
					fake.states?.push([tabId, request.state]);
				if (request.type === "webmcp-install")
					fake.calls.push(
						`tabs.sendMessage ${JSON.stringify([tabId, request, options])}`,
					);
				if (request.type === "webmcp-call") {
					fake.pageCalls.push(request.name ?? "");
					fake.vouches?.push({ vouch: request.vouch, state: request.state });
					return { ok: true, value: "done" };
				}
				if (request.type === "webmcp-list") fake.lists = (fake.lists ?? 0) + 1;
				if (request.type === "webmcp-list")
					return {
						ok: true,
						url: tab.url,
						origin: SITE,
						documentId: "doc-1",
						more: 0,
						available: fake.noWebmcp !== true,
						tools: fake.tools,
					} satisfies { ok: true } & PageTools;
				if (request.type === "page-info")
					return {
						ok: true,
						url: tab.url,
						title: tab.title,
						webmcp: {
							available: fake.noWebmcp !== true,
							tools: fake.tools.length,
						},
					};
				return { ok: true, value: null };
			},
		},
		permissions: {
			contains: async (p?: { origins?: string[] }) =>
				!(p?.origins ?? []).some((o) => fake.ungranted?.has(o)),
		},
		storage: {
			session: {
				get: async (key: string) =>
					fake.session.has(key) ? { [key]: fake.session.get(key) } : {},
				set: async (items: Record<string, unknown>) => {
					for (const [key, value] of Object.entries(items))
						fake.session.set(key, value);
				},
				remove: async (key: string) => void fake.session.delete(key),
			},
			managed: {
				get: async () => {
					if (fake.managed instanceof Error) throw fake.managed;
					return { ...fake.managed };
				},
			},
		},
		// A function's injection (the probe for Chrome's id of the page that
		// was read) finds the content script of "doc-1" in "chrome-doc-1".
		scripting: {
			// None registered (the relay's pairing page, DEC-203).
			getRegisteredContentScripts: async () => [],
			executeScript: async (details: { func?: unknown }) => {
				fake.calls.push(`scripting.executeScript ${JSON.stringify([details])}`);
				return details.func === undefined
					? []
					: [
							{
								frameId: 0,
								documentId: "chrome-doc-1",
								result: fake.shownDocument ?? "doc-1",
							},
						];
			},
		},
		sidePanel: {
			open: async (options: unknown) => {
				fake.panelOpens = [...(fake.panelOpens ?? []), options];
				throw new Error(
					"sidePanel.open() may only be called in response to a user gesture.",
				);
			},
		},
		notifications: {
			create: async (id: string, options: Record<string, unknown>) => {
				fake.notifications.push(id);
				fake.notificationOptions.push(options);
				return id;
			},
			clear: async (id: string) => {
				fake.cleared = [...(fake.cleared ?? []), id];
				return true;
			},
			getAll: async () =>
				Object.fromEntries((fake.shown ?? []).map((id) => [id, true])),
		},
	};
	const namespaces = new Map<string, object>(
		Object.entries(api).map(([name, given]) => [name, loose(name, given)]),
	);
	// Any other namespace (action, alarms, scripting): loose, empty.
	return new Proxy(
		{},
		{
			get: (_target, key) => {
				const name = String(key);
				if (!namespaces.has(name)) namespaces.set(name, loose(name, {}));
				return namespaces.get(name);
			},
		},
	);
}

/** A read-only tool, or one that asks first (consequential, DEC-245). */
const pageTool = (name: string, readOnly: boolean): PageTool =>
	({
		name,
		description: name,
		inputSchema: { type: "object" },
		annotations: readOnly
			? { readOnlyHint: true }
			: { consequentialHint: true },
	}) as unknown as PageTool;

/** A side panel's port: what the worker sends it, and its last state. */
function fakePanel() {
	const posted: unknown[] = [];
	return {
		posted,
		state: () =>
			(
				posted.filter((m) => (m as { type?: string }).type === "state") as {
					state: PanelState;
				}[]
			).at(-1)?.state,
		port: {
			postMessage: (m: unknown) => void posted.push(m),
			onDisconnect: { addListener: () => {} },
		} as unknown as chrome.runtime.Port,
	};
}

/** The relay's pairing page in tab 1, as the content script's port gives it. */
function pairingPage(): PagePort & { closed: boolean; sent: unknown[] } {
	const gone = new AbortController();
	const port = {
		sender: {
			id: ID,
			url: `${RELAY}/authorize?response_type=code&client_id=x`,
			origin: RELAY,
			tab: { id: 1 },
			frameId: 0,
		},
		hello: Promise.resolve({
			type: "pairing-page",
			nonce: "0123456789abcdef0123",
			app: APP_ID,
			clientName: "Claude",
			clientHost: "claude.ai",
			requestId: "Zm9vYmFyYmF6cXV4cXV1eHh5enp6",
		}),
		signal: gone.signal,
		sent: [] as unknown[],
		closed: false,
		send: (message: unknown) => void port.sent.push(message),
		close: () => {
			port.closed = true;
			gone.abort();
		},
	};
	return port;
}

/** Until `check` holds, at most 5 s (it returns as soon as it does). */
async function until(
	check: () => boolean | Promise<boolean>,
	what: string,
): Promise<void> {
	const end = Date.now() + 5_000;
	while (!(await check())) {
		if (Date.now() > end) throw new Error(`never: ${what}`);
		await Bun.sleep(5);
	}
}

/**
 * A WebSocket that never reaches a relay (no network from unit tests): the
 * library's connect makes one, its disconnect closes it. With `relay` set
 * it opens and is the relay itself: it answers `hello` with a session (its
 * `signIn`, if given), records what the tab sends, and delivers what a test
 * gives it (DEC-233).
 */
class FakeSocket extends EventTarget {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSING = 2;
	static readonly CLOSED = 3;
	static made: string[] = [];
	/** Answer as a relay; these go into the session. */
	static relay:
		| { signIn?: unknown; grants?: unknown[]; grantNames?: true }
		| undefined;
	static last: FakeSocket | undefined;
	readyState = FakeSocket.CONNECTING;
	protocol = "";
	readonly sent: Record<string, unknown>[] = [];
	constructor(readonly url: string) {
		super();
		FakeSocket.made.push(url);
		FakeSocket.last = this;
		if (FakeSocket.relay !== undefined)
			queueMicrotask(() => {
				this.readyState = FakeSocket.OPEN;
				this.protocol = "tab-mcp.v1";
				this.dispatchEvent(new Event("open"));
			});
	}
	send(data: string): void {
		const relay = FakeSocket.relay;
		if (relay === undefined) return;
		const message = JSON.parse(data) as Record<string, unknown>;
		this.sent.push(message);
		if (message["type"] === "hello")
			this.deliver({
				type: "session",
				sessionId: "s_1",
				address: `${RELAY}/s/tab-mcp-extension/mcp`,
				origin: `chrome-extension://${ID}`,
				pairing: "code",
				expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
				limits: {
					maxMessageBytes: 1_048_576,
					maxBodyBytes: 1_048_576,
					requestTimeoutMs: 300_000,
					idleTimeoutMs: 3_600_000,
					heartbeatMs: 60_000,
					keepAliveMs: 20_000,
					maxConcurrentRequests: 8,
				},
				grants: relay.grants ?? [],
				...(relay.grantNames ? { grantNames: true } : {}),
				...(relay.signIn === undefined ? {} : { signIn: relay.signIn }),
			});
	}
	/** A message of the relay's. */
	deliver(message: Record<string, unknown>): void {
		queueMicrotask(() =>
			this.dispatchEvent(
				new MessageEvent("message", { data: JSON.stringify(message) }),
			),
		);
	}
	/** What the tab sent of `type`. */
	of(type: string): Record<string, unknown>[] {
		return this.sent.filter((m) => m["type"] === type);
	}
	close(code = 1000, reason = ""): void {
		if (this.readyState === FakeSocket.CLOSED) return;
		this.readyState = FakeSocket.CLOSED;
		this.dispatchEvent(
			Object.assign(new Event("close"), { code, reason, wasClean: true }),
		);
	}
}

/** Every tool a connection's library was given, the newest last. */
const registered = spyOn(TabMcp.prototype, "registerTool");
/** Every connect of a connection's library (to the fake socket). */
const connected = spyOn(TabMcp.prototype, "connect");

/**
 * Call the page tool `name` as an AI app through the relay would, through
 * the tool the worker registered with its library.
 */
function callTool(name: string, args: Record<string, unknown> = {}) {
	const tool = registered.mock.calls
		.map(([t]) => t as ModelContextTool)
		.findLast((t) => t.name === name);
	if (tool === undefined) throw new Error(`no tool ${name} registered`);
	return Promise.resolve(
		tool.execute(args, {
			signal: new AbortController().signal,
			client: {
				kind: "relay",
				grantId: "g1",
				name: "Claude",
				host: "claude.ai",
			},
		} as ToolExecuteCallbackOptions),
	);
}

// Each test's own Chrome; the one before (none, in Bun) is back after the
// file, as are the WebSocket and the library's registerTool. Every test
// ends with nothing of its connection still waiting.
const g = globalThis as { chrome?: unknown; WebSocket: unknown };
const before = { chrome: g.chrome, WebSocket: g.WebSocket };
g.WebSocket = FakeSocket;
afterAll(() => {
	g.chrome = before.chrome;
	g.WebSocket = before.WebSocket;
	registered.mockRestore();
	connected.mockRestore();
});

/** A connection as `Connection.start()` makes one, from these settings. */
async function connection(
	options: {
		tools?: PageTool[];
		leftOut?: LeftOutTools;
		aiOn?: boolean;
		fill?: boolean;
		/** The AI apps' hosts filled in for without a question (DEC-213). */
		alwaysHosts?: string[];
		/** More entries of the worker's IndexedDB (the sign-in's, DEC-233). */
		stored?: Record<string, unknown>;
		/** Notifications there when the worker starts. */
		shown?: string[];
		/**
		 * The organization's relay address as the worker last saw it
		 * (DEC-238); valid, it is the relay the connection starts with.
		 */
		seen?: ManagedRelay;
		/** Browser control's sites as stored (iteration 57). */
		controlSites?: Record<string, unknown>;
		/** The organization turned browser control off. */
		controlOff?: boolean;
	} = {},
) {
	const fake: Fake = {
		tools: options.tools ?? [],
		focused: true,
		calls: [],
		notifications: [],
		notificationOptions: [],
		pageCalls: [],
		session: new Map(),
		...(options.shown ? { shown: options.shown } : {}),
	};
	g.chrome = fakeChrome(fake);
	// Stored, as start() loads them.
	const kv = memoryKv({
		...options.stored,
		relay: RELAY,
		...(options.leftOut ? { leftOutTools: options.leftOut } : {}),
		...(options.fill ? { fillCodeFor: RELAY } : {}),
		...(options.alwaysHosts
			? {
					fillCodeAlways: {
						relay: RELAY,
						hosts: options.alwaysHosts,
						unasked: {},
					},
				}
			: {}),
	});
	// The constructor `start()` uses, without IndexedDB.
	const make = Connection as unknown as new (...args: unknown[]) => Connection;
	const c = new make(
		await CachedSecretStorage.load(kv),
		[],
		options.leftOut ?? {},
		options.seen?.problem === undefined && options.seen !== undefined
			? options.seen.relay
			: RELAY,
		undefined,
		kv,
		options.aiOn ?? false,
		[],
		await FillSetting.load(kv, async () => true),
		await SignIn.stored(kv),
		options.seen,
		options.controlSites ?? {},
		options.controlOff ?? false,
	);
	return { c, kv, fake };
}

const leftOutOn = async (
	kv: ReturnType<typeof memoryKv>,
	origin: string,
): Promise<string[]> =>
	((await kv.get("leftOutTools")) as LeftOutTools | undefined)?.[origin] ?? [];

describe("the panel's check of its port (sync)", () => {
	test("answered at once with the state now, to that panel only, also with a command waiting", async () => {
		const { c } = await connection({ tools: [] });
		const panel = fakePanel();
		const other = fakePanel();
		const receive = c.addPanel(panel.port);
		c.addPanel(other.port);
		await Bun.sleep(20);
		const states = (p: ReturnType<typeof fakePanel>) =>
			p.posted.filter((m) => (m as { type?: string }).type === "state").length;
		const [before, otherBefore] = [states(panel), states(other)];
		// A connect waits on the relay in the commands' queue.
		receive({ type: "connect" });
		receive({ type: "sync" });
		expect(states(panel)).toBe(before + 1);
		expect(states(other)).toBe(otherBefore);
		expect(panel.state()?.status).toBe(c.state.status);
		// The attempt ends here, not after its 15 s in another file's test.
		await until(() => panel.state()?.status === "connecting", "connecting");
		receive({ type: "stop" });
		await until(() => panel.state()?.status === "off", "off");
	});
});

describe("a tool's Offer switch, from the panel (set-offered, DEC-245)", () => {
	test("off leaves the tool out on that site: no page_<name> tool, webmcp_call refuses it, the panel shows it off; on offers it again", async () => {
		const { c, kv } = await connection({
			tools: [pageTool("place_order", false), pageTool("get_greeting", true)],
		});
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		await until(
			() => panel.state()?.tab?.tools.length === 2,
			"the tab's tools in the panel",
		);
		expect(
			panel
				.state()
				?.tab?.tools.map((t) => [t.name, t.offered, t.consequential]),
		).toEqual([
			["place_order", true, true],
			["get_greeting", true, false],
		]);
		receive({
			type: "set-offered",
			origin: SITE,
			name: "place_order",
			on: false,
		});
		receive({
			type: "set-offered",
			origin: OTHER,
			name: "get_greeting",
			on: false,
		});
		await until(
			() =>
				panel.state()?.tab?.tools.find((t) => t.name === "place_order")
					?.offered === false,
			"left out in the panel's state",
		);
		expect(await leftOutOn(kv, SITE)).toEqual(["place_order"]);
		expect(await leftOutOn(kv, OTHER)).toEqual(["get_greeting"]);
		// Not a problem of the page's: the switch says it.
		expect(
			panel.state()?.tab?.tools.find((t) => t.name === "place_order")?.problem,
		).toBeUndefined();
		// Its page_<name> tool is withdrawn; offered again once it is on.
		const offered = () =>
			registered.mock.calls.some(
				([t, o]) =>
					(t as ModelContextTool).name === "page_place_order" &&
					!(o as { signal: AbortSignal }).signal.aborted,
			);
		await until(() => !offered(), "page_place_order withdrawn");
		receive({
			type: "set-offered",
			origin: SITE,
			name: "place_order",
			on: true,
		});
		await until(
			async () => (await leftOutOn(kv, SITE)).length === 0,
			"offered again",
		);
		await until(offered, "page_place_order offered again");
	});

	test("the old Always allow list (allowedTools) is dropped, not taken over", async () => {
		const kv = memoryKv({ allowedTools: { [SITE]: ["place_order"] } });
		expect(await loadLeftOut(kv)).toEqual({});
		expect(kv.data.has("allowedTools")).toBe(false);
	});
});

describe("Always allow all tools on a site, from the panel (set-allowed-site, DEC-237)", () => {
	test("on: every tool of the site runs without asking, the panel is told; off: they ask as before", async () => {
		const { c, kv } = await connection({
			tools: [pageTool("place_order", false), pageTool("pay", false)],
		});
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		await until(
			() => panel.state()?.tab?.tools.length === 2,
			"the tab's tools in the panel",
		);
		expect(panel.state()?.tab?.siteAllowed).toBeUndefined();
		// Not for a site whose tools the panel does not list now.
		receive({ type: "set-allowed-site", origin: OTHER, on: true });
		receive({ type: "set-allowed-site", origin: SITE, on: true });
		await until(
			() => panel.state()?.tab?.siteAllowed === true,
			"the site allowed in the panel's state",
		);
		expect(kv.data.get("allowedSites")).toEqual([SITE]);
		// Consequential tools run, and nothing asks (DEC-245).
		await callTool("page_place_order");
		await callTool("page_pay");
		expect(panel.state()?.questions.length).toBe(0);
		// Off: they ask again.
		receive({ type: "set-allowed-site", origin: SITE, on: false });
		await until(
			() => panel.state()?.tab?.siteAllowed === undefined,
			"the site no longer allowed",
		);
		expect(kv.data.get("allowedSites")).toEqual([]);
		const ordered = callTool("page_place_order");
		await until(() => panel.state()?.questions.length === 1, "it asks");
		receive({
			type: "answer",
			id: panel.state()?.questions[0]?.id ?? "",
			answer: "deny",
		});
		await expect(ordered).rejects.toThrow("did not allow");
	});

	test("it is for the page's tools alone: going to another site still asks", async () => {
		const { c } = await connection({
			tools: [pageTool("place_order", false)],
		});
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		await until(
			() => panel.state()?.tab?.tools.length === 1,
			"the tab's tools in the panel",
		);
		receive({ type: "set-allowed-site", origin: SITE, on: true });
		await until(
			() => panel.state()?.tab?.siteAllowed === true,
			"the site allowed",
		);
		const gone = callTool("navigate", { url: `${OTHER}/sale` });
		await until(() => panel.state()?.questions.length === 1, "it asks");
		receive({
			type: "answer",
			id: panel.state()?.questions[0]?.id ?? "",
			answer: "deny",
		});
		await expect(gone).rejects.toThrow();
	});
});

describe("Recent activity in the worker (DEC-226)", () => {
	let lastId = 1000;
	/**
	 * A call as the library makes it for an AI app: `toolcall`, the tool the
	 * worker registered (wrapped), `toolcallend` with how it went.
	 */
	async function libraryCall(
		mcp: TabMcp,
		name: string,
		args: Record<string, unknown>,
	): Promise<void> {
		const id = ++lastId;
		const client = {
			kind: "relay",
			grantId: "g1",
			id: "https://claude.ai/client",
			name: "Claude",
			host: "claude.ai",
		};
		mcp.dispatchEvent(
			new CustomEvent("toolcall", {
				detail: { id, tool: name, arguments: args, client },
			}),
		);
		let outcome = "ok";
		let text = "done";
		try {
			await callTool(name, args);
		} catch (error) {
			outcome = "error";
			text = (error as Error).message;
		}
		mcp.dispatchEvent(
			new CustomEvent("toolcallend", {
				detail: {
					id,
					tool: name,
					client,
					outcome,
					result: {
						content: [{ type: "text", text }],
						...(outcome === "ok" ? {} : { isError: true }),
					},
					durationMs: 1,
				},
			}),
		);
	}

	const messages = (posted: unknown[], type: string) =>
		posted.filter((m) => (m as { type?: string }).type === type) as {
			calls?: { tool: string; state: string; site?: string }[];
			call?: { tool: string; state: string; site?: string };
		}[];

	test("the state carries the count; a panel that opens the section gets the list, then each change; nothing of it is stored", async () => {
		const { c, kv, fake } = await connection({
			tools: [pageTool("get_greeting", true), pageTool("place_order", false)],
		});
		const mcp = registered.mock.contexts.at(-1) as TabMcp;
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		await until(
			() => panel.state()?.tab?.tools.length === 2,
			"the tab's tools in the panel",
		);
		const storedBefore = JSON.stringify([...kv.data]);
		expect(panel.state()?.recentCalls).toBe(0);

		// A read-only call with the section closed: only the count.
		await libraryCall(mcp, "page_get_greeting", { name: "Ada" });
		await until(() => panel.state()?.recentCalls === 1, "the count");
		expect(messages(panel.posted, "calls")).toEqual([]);
		expect(messages(panel.posted, "call")).toEqual([]);

		// Opened: the list, with the site the page tool ran on.
		receive({ type: "calls", open: true });
		await until(() => messages(panel.posted, "calls").length === 1, "the list");
		expect(messages(panel.posted, "calls")[0]?.calls).toMatchObject([
			{ tool: "page_get_greeting", state: "ok", site: SITE },
		]);

		// A call the user declines: running, waiting, declined, as it goes.
		const declined = libraryCall(mcp, "page_place_order", { item: "tea" });
		await until(() => panel.state()?.questions.length === 1, "a question");
		receive({
			type: "answer",
			id: panel.state()?.questions[0]?.id ?? "",
			answer: "deny",
		});
		await declined;
		expect(
			messages(panel.posted, "call").map((m) => [m.call?.tool, m.call?.state]),
		).toEqual([
			["page_place_order", "running"],
			["page_place_order", "running"], // its site
			["page_place_order", "waiting"],
			["page_place_order", "running"], // the answer
			["page_place_order", "declined"],
		]);
		await until(() => panel.state()?.recentCalls === 2, "the count");

		// Closed: no more changes to it.
		receive({ type: "calls", open: false });
		await until(
			() => (panel.posted.at(-1) as { type?: string }).type !== "calls",
			"the close handled",
		);
		const before = messages(panel.posted, "call").length;
		await libraryCall(mcp, "page_get_greeting", { name: "Bo" });
		await until(() => panel.state()?.recentCalls === 3, "the count");
		expect(messages(panel.posted, "call")).toHaveLength(before);

		// Memory only: the settings as they were, no storage API asked.
		expect(JSON.stringify([...kv.data])).toBe(storedBefore);
		expect(fake.calls.filter((name) => /storage/i.test(name))).toEqual([]);
	});
});

describe("the panel's commands", () => {
	test("run one after another: a connect then a stop ends off, two writes of left-out tools both hold", async () => {
		const { c, kv } = await connection();
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		const connects = connected.mock.calls.length;
		receive({ type: "connect" });
		receive({ type: "stop" });
		for (const name of ["a", "b"])
			receive({ type: "set-offered", origin: SITE, name, on: false });
		await until(
			() => (kv.data.get("leftOutTools") as LeftOutTools)?.[SITE]?.length === 2,
			"both writes",
		);
		await Bun.sleep(20);
		expect(kv.data.get("aiOn")).toBe(false);
		expect(panel.state()?.status).toBe("off");
		expect(await leftOutOn(kv, SITE)).toEqual(["a", "b"]);
		// The connect did set out for the relay (any socket a fake: no network).
		expect(connected.mock.calls.length - connects).toBe(1);
	});
});

describe("a tool's details for a panel", () => {
	test("the panel that asks gets the page's description and the input's fields of a tool of the tab shown; none for another tab or name", async () => {
		const { c } = await connection({
			tools: [
				{
					name: "search_docs",
					description: "Search the documentation.",
					inputSchema: {
						type: "object",
						properties: {
							limit: { type: "integer" },
							query: { type: "string", description: "What to search for." },
						},
						required: ["query"],
					},
					annotations: { readOnlyHint: true },
				} as unknown as PageTool,
			],
		});
		const panel = fakePanel();
		const other = fakePanel();
		const receive = c.addPanel(panel.port);
		c.addPanel(other.port);
		await until(
			() => panel.state()?.tab?.tools.length === 1,
			"the tab's tool in the panel",
		);
		const tabId = panel.state()?.tab?.tabId ?? -1;
		const details = (posted: unknown[]) =>
			posted.filter((m) => (m as { type?: string }).type === "tool-details");
		receive({ type: "tool-details", tabId, name: "search_docs" });
		await until(() => details(panel.posted).length === 1, "the details");
		expect(details(panel.posted)[0]).toEqual({
			type: "tool-details",
			tabId,
			name: "search_docs",
			details: {
				// Without "From <origin>: ", which the AI app's listing has.
				description: "Search the documentation.",
				input: [
					{
						name: "query",
						type: "text",
						required: true,
						description: "What to search for.",
					},
					{
						name: "limit",
						type: "whole number",
						required: false,
						description: "",
					},
				],
			},
		});
		// A tool the page does not have, and a tab the worker did not read:
		// an answer without details, so the panel stops waiting.
		receive({ type: "tool-details", tabId, name: "gone" });
		receive({ type: "tool-details", tabId: tabId + 100, name: "search_docs" });
		await until(() => details(panel.posted).length === 3, "the answers");
		expect(details(panel.posted).slice(1)).toEqual([
			{ type: "tool-details", tabId, name: "gone" },
			{ type: "tool-details", tabId: tabId + 100, name: "search_docs" },
		]);
		// Only the panel that asked.
		expect(details(other.posted)).toEqual([]);
	});
});

describe("where AI apps work, in the worker (DEC-230)", () => {
	test("show-pinned brings the tab pinned now to the front and focuses its window; with nothing pinned, or the pinned tab closed, nothing", async () => {
		const { c, fake } = await connection({ tools: [pageTool("look", true)] });
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		await until(() => panel.state()?.tab?.tabId === 1, "the tab shown");
		const moves = () =>
			fake.calls.filter(
				(x) => x.startsWith("tabs.update") || x.startsWith("windows.update"),
			);
		receive({ type: "show-pinned" });
		await Bun.sleep(20);
		expect(moves()).toEqual([]);
		receive({ type: "pin", tabId: 1 });
		await until(() => panel.state()?.target?.pinned !== undefined, "pinned");
		receive({ type: "show-pinned" });
		await until(() => moves().length === 2, "moved");
		expect(moves()).toEqual([
			`tabs.update ${JSON.stringify([1, { active: true }])}`,
			`windows.update ${JSON.stringify([1, { focused: true }])}`,
		]);
		fake.closed = new Set([1]);
		receive({ type: "show-pinned" });
		await Bun.sleep(20);
		expect(moves()).toHaveLength(2);
	});

	test("the panel's state says it; Pin pins the tab the panel shows, only that one; Pinned unpins; a closed pinned tab keeps its title", async () => {
		const { c, fake } = await connection({
			tools: [pageTool("look", true)],
		});
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		await until(() => panel.state()?.tab?.tabId === 1, "the tab shown");
		expect(panel.state()?.target).toEqual({});
		// A tab the panel no longer shows: nothing is pinned.
		receive({ type: "pin", tabId: 7 });
		await Bun.sleep(20);
		expect(fake.session.has("pinnedTab")).toBe(false);
		receive({ type: "pin", tabId: 1 });
		await until(
			() => panel.state()?.target?.pinned !== undefined,
			"the pin shown",
		);
		expect(fake.session.get("pinnedTab")).toBe(1);
		expect(panel.state()?.target).toEqual({ pinned: { tabId: 1 } });
		receive({ type: "unpin" });
		await until(
			() => panel.state()?.target?.pinned === undefined,
			"nothing pinned shown",
		);
		expect(fake.session.has("pinnedTab")).toBe(false);
		// Pinned again, then closed: its title stays, with closed.
		receive({ type: "pin", tabId: 1 });
		await until(() => panel.state()?.target?.pinned !== undefined, "pinned");
		fake.closed = new Set([1]);
		c.tabClosed(1);
		await until(
			() => panel.state()?.target?.pinned?.closed === true,
			"closed shown",
		);
		expect(panel.state()?.target).toEqual({
			pinned: { tabId: 1, closed: true },
		});
		expect(panel.state()?.tab).toMatchObject({
			tabId: 1,
			title: "Shop",
			closed: true,
			tools: [],
		});
	});

	test("with a tab pinned the card is the pinned tab's, its tools too; the tab in front is named, and Pin the current tab instead pins it, only that one", async () => {
		const { c, fake } = await connection({ tools: [pageTool("look", true)] });
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		await until(() => panel.state()?.tab?.tabId === 1, "the tab shown");
		await callTool("use_tab", { tab: "1" });
		// The user switches to another tab (of the same site: the fake's
		// content script answers as the page of SITE in every tab).
		fake.moreTabs = [
			{
				id: 2,
				url: `${SITE}/other`,
				title: "Other",
				active: true,
				windowId: 1,
			},
		];
		fake.front = 2;
		c.frontChanged();
		await until(
			() => panel.state()?.target?.front !== undefined,
			"the tab in front named",
		);
		expect(panel.state()?.target).toEqual({
			pinned: { tabId: 1 },
			front: { tabId: 2, name: new URL(SITE).host, canPin: true },
		});
		// The card: the pinned tab, with its tools and their switches.
		expect(panel.state()?.tab).toMatchObject({
			tabId: 1,
			title: "Shop",
			origin: SITE,
			tools: [{ name: "look" }],
		});
		// Only the tab in front is offered to pin: not the pinned one again.
		receive({ type: "pin", tabId: 1 });
		receive({ type: "pin", tabId: 7 });
		await Bun.sleep(20);
		expect(fake.session.get("pinnedTab")).toBe(1);
		receive({ type: "pin", tabId: 2 });
		await until(() => fake.session.get("pinnedTab") === 2, "pinned instead");
		await until(
			() => panel.state()?.target?.front === undefined,
			"in front is pinned",
		);
		// A tab in front the extension may not see: named so, not offered.
		fake.moreTabs.push({ id: 3, active: true, windowId: 1 });
		fake.front = 3;
		c.frontChanged();
		await until(
			() => panel.state()?.target?.front?.tabId === 3,
			"the hidden tab named",
		);
		expect(panel.state()?.target?.front).toEqual({
			tabId: 3,
			name: "",
			canPin: false,
		});
		receive({ type: "pin", tabId: 3 });
		await Bun.sleep(20);
		expect(fake.session.get("pinnedTab")).toBe(2);
	});

	test("with a tab pinned, a tab switch or a window's focus does not read the pinned tab's tools again; its own load does (DEC-177)", async () => {
		const { c, fake } = await connection({ tools: [pageTool("look", true)] });
		const panel = fakePanel();
		c.addPanel(panel.port);
		await until(() => panel.state()?.tab?.tabId === 1, "the tab shown");
		// The tab in front: a switch reads the tools of the new one.
		await Bun.sleep(20);
		let before = fake.lists ?? 0;
		c.frontChanged();
		await until(() => (fake.lists ?? 0) > before, "read after a switch");
		await callTool("use_tab", { tab: "1" });
		await Bun.sleep(20);
		before = fake.lists ?? 0;
		c.frontChanged();
		c.pageChanged(5, true);
		await Bun.sleep(30);
		expect(fake.lists ?? 0).toBe(before);
		// The pinned tab's own load or toolchange reads it again.
		c.pageChanged(1, false);
		await until(() => (fake.lists ?? 0) > before, "read after its load");
	});

	test("a question for a tab that is not in front says which one, pinned or not", async () => {
		const { c, fake } = await connection({
			tools: [pageTool("place_order", false)],
		});
		fake.moreTabs = [
			{ id: 2, url: `${SITE}/`, title: "Shop", active: false, windowId: 1 },
		];
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		const running = callTool("webmcp_call", {
			name: "place_order",
			tab: "2",
		});
		await until(() => panel.state()?.questions.length === 1, "the question");
		const [question] = panel.state()?.questions ?? [];
		expect(question?.inTab).toEqual({ title: "Shop", pinned: false });
		receive({ type: "answer", id: question?.id ?? "", answer: "deny" });
		await expect(running).rejects.toThrow("did not allow");
		// The tab in front: no such line.
		const front = callTool("webmcp_call", { name: "place_order" });
		await until(() => panel.state()?.questions.length === 1, "the question");
		const [again] = panel.state()?.questions ?? [];
		expect(again?.inTab).toBeUndefined();
		receive({ type: "answer", id: again?.id ?? "", answer: "deny" });
		await expect(front).rejects.toThrow("did not allow");
		expect(fake.pageCalls).toEqual([]);
	});

	test("list_tabs: the tab it may read, the others counted; use_tab pins it", async () => {
		const { fake, kv } = await connection({ tools: [pageTool("look", true)] });
		// A tab whose address Chrome hides (no access), and the panel's own page.
		fake.moreTabs = [
			{ id: 2, active: false, windowId: 1 },
			{
				id: 3,
				url: `chrome-extension://${ID}/sidepanel/index.html`,
				active: true,
				windowId: 1,
			},
		];
		const listed = await callTool("list_tabs");
		expect(listed).not.toHaveProperty("mode");
		expect(listed).toMatchObject({
			tabs: [{ tab: "1", title: "Shop", url: `${SITE}/`, inFront: true }],
			notReadable: 1,
		});
		expect(await callTool("use_tab", { tab: "1" })).toMatchObject({
			tab: "1",
			pinned: true,
			title: "Shop",
		});
		expect(fake.session.get("pinnedTab")).toBe(1);
		// The tab it may not read, by a guessed id: as an id of no tab, its
		// browser's reason not said (DEC-230).
		await expect(callTool("page_info", { tab: "2" })).rejects.toThrow(
			"No tab 2 is open: it was closed, or the id is not one list_tabs gave.",
		);
		await expect(callTool("use_tab", { tab: "2" })).rejects.toThrow(
			"No tab 2 is open",
		);
		expect(fake.session.get("pinnedTab")).toBe(1);
		// Nothing was kept in IndexedDB of it.
		expect(JSON.stringify([...kv.data])).not.toContain("pinned");
	});
});

test("the extension's own library mirrors nothing into WebMCP, even with a document that has it (webmcp: false, DEC-222)", async () => {
	const w = globalThis as { Document?: unknown; document?: unknown };
	const saved = { Document: w.Document, document: w.document };
	const native: string[] = [];
	class FakeDocument extends EventTarget {}
	Object.defineProperty(FakeDocument.prototype, "modelContext", {
		configurable: true,
		get: () => ({
			registerTool: (tool: { name: string }) => {
				native.push(tool.name);
			},
		}),
	});
	w.Document = FakeDocument;
	w.document = new FakeDocument();
	try {
		await connection({ aiOn: true });
		await Bun.sleep(20); // the mirror's chunk would have loaded by now
		expect(registered.mock.calls.length).toBeGreaterThan(0);
		expect(native).toEqual([]);
	} finally {
		Object.assign(w, saved);
	}
});

describe("signed in at the relay, and the group (DEC-233)", () => {
	const SELF = "m_self000000000000";
	const OTHER_MEMBER = "m_other00000000000";
	const PROVIDERS = [
		{ id: "google", name: "Google" },
		{ id: "microsoft", name: "Microsoft" },
	];
	const ACCOUNT = {
		provider: "google",
		providerName: "Google",
		displayName: "ada@example.com",
	};
	afterEach(() => {
		FakeSocket.relay = undefined;
	});

	/** The group message as the relay sends it. */
	const group = (more: Record<string, unknown> = {}) => ({
		type: "group",
		provider: "microsoft",
		self: SELF,
		expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
		maxMembers: 16,
		members: [{ id: SELF, label: "Chrome on macOS", online: true }],
		grants: [],
		...more,
	});

	/** A connection, connected to the fake relay with `signIn` in its session. */
	async function signedIn(
		signIn: unknown,
		options: Parameters<typeof connection>[0] = {},
		session: Omit<NonNullable<typeof FakeSocket.relay>, "signIn"> = {},
	) {
		FakeSocket.relay = { signIn, ...session };
		const made = await connection(options);
		const panel = fakePanel();
		const receive = made.c.addPanel(panel.port);
		receive({ type: "connect" });
		await until(
			() =>
				panel.state()?.status === "waiting" || panel.state()?.status === "on",
			"connected",
		);
		const socket = FakeSocket.last;
		if (socket === undefined) throw new Error("no socket");
		const stop = async () => {
			receive({ type: "stop" });
			await until(() => panel.state()?.status === "off", "off");
		};
		return { ...made, panel, receive, socket, stop };
	}

	test("hello names signin.v2, not signin.v1; a relay that offers no sign-in shows nothing new, and the pin stays the browser's own", async () => {
		const { c, panel, receive, socket, fake, stop } = await signedIn(
			undefined,
			{
				tools: [pageTool("look", true)],
			},
		);
		// Not signin.v1: a relay that knows only it keys groups by account (DEC-239).
		expect(socket.of("hello")[0]?.["capabilities"]).toEqual([
			"signin.v2",
			"grant.names",
		]);
		expect(panel.state()?.signIn).toBeUndefined();
		await until(() => panel.state()?.tab?.tabId === 1, "the tab shown");
		receive({ type: "pin", tabId: 1 });
		await until(() => panel.state()?.target?.pinned?.tabId === 1, "pinned");
		expect(fake.session.get("pinnedTab")).toBe(1);
		expect(panel.state()?.target?.browser).toBeUndefined();
		expect(socket.of("group.pin")).toEqual([]);
		receive({ type: "unpin" });
		await until(() => panel.state()?.target?.pinned === undefined, "unpinned");
		expect(socket.of("group.unpin")).toEqual([]);
		c.windowFocused(1);
		await Bun.sleep(10);
		expect(socket.of("focus")).toEqual([]);
		await stop();
	});

	test("Sign in: the relay's URL in a tab, the code from the extension's page back over the socket; signed in as the address, kept only in the extension; the tab closes", async () => {
		const { c, panel, receive, socket, kv, fake, stop } = await signedIn({
			providers: PROVIDERS,
		});
		expect(panel.state()?.signIn).toMatchObject({
			providers: PROVIDERS,
			connected: true,
		});
		// The relay sends the tab back to the extension's page.
		const pages: Promise<unknown>[] = [];
		fake.onCreated = (id) =>
			void pages.push(c.signInPage(id, "?signin=completion-code"));
		receive({ type: "sign-in", provider: "microsoft" });
		await until(() => socket.of("signin.start").length === 1, "the start");
		expect(socket.of("signin.start")[0]).toEqual({
			type: "signin.start",
			provider: "microsoft",
			redirectUrl: `chrome-extension://${ID}/signin.html`,
			label: "Chrome on macOS",
		});
		expect(panel.state()?.signIn?.pending).toBe("Microsoft");
		// Not the relay's own address: never opened.
		socket.deliver({
			type: "signin.url",
			provider: "microsoft",
			url: "https://evil.example/signin?flow=x",
			expiresAt: "",
		});
		await until(
			() => panel.state()?.signIn?.problem !== undefined,
			"the refusal",
		);
		expect(fake.created ?? []).toEqual([]);
		receive({ type: "sign-in", provider: "microsoft" });
		await until(() => socket.of("signin.start").length === 2, "again");
		socket.deliver({
			type: "signin.url",
			provider: "microsoft",
			url: `${RELAY}/signin?flow=abc`,
			expiresAt: "",
		});
		await until(() => socket.of("signin.complete").length === 1, "complete");
		// A normal tab in front, in the window the user is in.
		expect(fake.created).toEqual([
			{ url: `${RELAY}/signin?flow=abc`, active: true, windowId: 1, id: 200 },
		]);
		expect(socket.of("signin.complete")[0]).toEqual({
			type: "signin.complete",
			code: "completion-code",
		});
		socket.deliver({
			type: "signin.done",
			provider: "microsoft",
			displayName: "ada@example.ch",
			kind: "work",
			member: SELF,
		});
		socket.deliver(
			group({
				members: [
					{
						id: SELF,
						label: "Chrome on macOS",
						online: true,
						provider: "microsoft",
					},
					{
						id: OTHER_MEMBER,
						label: "Firefox",
						online: false,
						provider: "github",
					},
				],
			}),
		);
		await until(
			() => panel.state()?.signIn?.members !== undefined,
			"the group",
		);
		expect(panel.state()?.signIn).toEqual({
			providers: [],
			connected: true,
			account: {
				providerName: "Microsoft",
				displayName: "ada@example.ch",
				address: true,
			},
			members: [
				{
					id: SELF,
					label: "Chrome on macOS",
					online: true,
					provider: "microsoft",
					providerName: "Microsoft",
					self: true,
				},
				{
					id: OTHER_MEMBER,
					label: "Firefox",
					online: false,
					provider: "github",
					providerName: "GitHub",
					self: false,
				},
			],
			grants: [],
			// The providers this relay offers: any signs in with the same address.
			ways: ["Google", "Microsoft"],
		});
		expect(panel.state()?.signIn?.pending).toBeUndefined();
		// The page said so, its tab closed, and the tab the user was in is in front.
		expect(await pages[0]).toEqual({
			ok: true,
			text: "Signed in. You can close this tab.",
		});
		await until(
			() => fake.calls.some((x) => x.startsWith("windows.update")),
			"back",
		);
		expect(
			fake.calls.filter((x) => /^(tabs|windows)\.(remove|update)/.test(x)),
		).toEqual([
			"tabs.remove [200]",
			'tabs.update [1,{"active":true}]',
			'windows.update [1,{"focused":true}]',
		]);
		// The kind of a Microsoft account is not kept: one address, one group.
		expect(kv.data.get("signInAccount")).toEqual({
			provider: "microsoft",
			providerName: "Microsoft",
			displayName: "ada@example.ch",
			address: true,
		});
		// The name goes nowhere but the panel: not to the relay, not to pages.
		expect(JSON.stringify(socket.sent)).not.toContain("ada@example.ch");
		await stop();
	});

	test("Firefox, the sign-in's data not allowed (sign-in-declined): nothing starts, the panel says why; the next sign-in clears it; one under way goes on", async () => {
		const { panel, receive, socket, stop } = await signedIn({
			providers: PROVIDERS,
		});
		receive({ type: "sign-in-declined" });
		await until(
			() => panel.state()?.signIn?.problem === SIGN_IN_DECLINED,
			"why",
		);
		expect(socket.of("signin.start")).toEqual([]);
		expect(panel.state()?.signIn?.pending).toBeUndefined();
		receive({ type: "sign-in", provider: "google" });
		await until(() => socket.of("signin.start").length === 1, "the start");
		expect(panel.state()?.signIn?.problem).toBeUndefined();
		// A second click declined while the first one's sign-in is under way.
		receive({ type: "sign-in-declined" });
		await Bun.sleep(10);
		expect(panel.state()?.signIn).toMatchObject({ pending: "Google" });
		expect(panel.state()?.signIn?.problem).toBeUndefined();
		await stop();
	});

	test("Firefox, signed in, a sign-in again (a sign-in of before) declined: still signed in, the same sentence, no start", async () => {
		const { panel, receive, socket, stop } = await signedIn(
			{ providers: PROVIDERS, member: SELF, legacy: true },
			{ stored: { signInAccount: ACCOUNT } },
		);
		socket.deliver(group());
		await until(() => panel.state()?.signIn?.members !== undefined, "group");
		receive({ type: "sign-in-declined" });
		await until(
			() => panel.state()?.signIn?.problem === SIGN_IN_DECLINED,
			"why",
		);
		expect(panel.state()?.signIn?.account?.displayName).toBe("ada@example.com");
		expect(socket.of("signin.start")).toEqual([]);
		expect(socket.of("signin.out")).toEqual([]);
		await stop();
	});

	test("GitHub with several verified addresses: the extension's page offers them; the one taken goes back as signin.pick, only from that tab and only one of them; signed in as it", async () => {
		const { c, panel, receive, socket, fake, stop } = await signedIn({
			providers: [...PROVIDERS, { id: "github", name: "GitHub" }],
		});
		const emails = ["ada@users.example", "ada@example.ch"];
		const expiresAt = new Date(Date.now() + 120_000).toISOString();
		let tab = 0;
		const pages: Promise<unknown>[] = [];
		fake.onCreated = (id) => {
			tab = id;
			pages.push(c.signInPage(id, "?signin=completion-code"));
		};
		receive({ type: "sign-in", provider: "github" });
		await until(() => socket.of("signin.start").length === 1, "the start");
		socket.deliver({
			type: "signin.url",
			provider: "github",
			url: `${RELAY}/signin?flow=abc`,
			expiresAt: "",
		});
		await until(() => socket.of("signin.complete").length === 1, "complete");
		socket.deliver({
			type: "signin.choose",
			provider: "github",
			emails,
			expiresAt,
		});
		// The relay's 2 minutes on this browser's clock, not its expiresAt.
		expect(await pages[0]).toEqual({
			ok: true,
			text: "",
			choose: { provider: "GitHub", emails, expiresAt: expect.any(Number) },
		});
		// Still under way in the panel: the choice is in the tab.
		expect(panel.state()?.signIn?.pending).toBe("GitHub");
		const nothing = { ok: false, text: NO_SIGN_IN_HERE };
		// Another tab, or an address that was not offered: nothing sent.
		expect(await c.signInPicked(tab + 1, emails[1] as string)).toEqual(nothing);
		expect(await c.signInPicked(tab, "eve@example.com")).toEqual(nothing);
		expect(socket.of("signin.pick")).toEqual([]);
		const picked = c.signInPicked(tab, emails[1] as string);
		expect(socket.of("signin.pick")).toEqual([
			{ type: "signin.pick", email: "ada@example.ch" },
		]);
		// Once.
		expect(await c.signInPicked(tab, emails[0] as string)).toEqual(nothing);
		socket.deliver({
			type: "signin.done",
			provider: "github",
			displayName: "ada@example.ch",
			member: SELF,
		});
		socket.deliver(group());
		expect(await picked).toEqual({
			ok: true,
			text: "Signed in. You can close this tab.",
		});
		await until(
			() => panel.state()?.signIn?.members !== undefined,
			"the group",
		);
		expect(panel.state()?.signIn?.account).toEqual({
			providerName: "GitHub",
			displayName: "ada@example.ch",
			address: true,
		});
		await stop();
	});

	test("a sign-in that comes back without a code: the reason in the panel's words; a Microsoft admin approval as such; its tab closed", async () => {
		const { c, panel, receive, socket, fake, stop } = await signedIn({
			providers: PROVIDERS,
		});
		const back = async (search: string, provider = "microsoft") => {
			fake.onCreated = (id) => void c.signInPage(id, search);
			const starts = socket.of("signin.start").length;
			receive({ type: "sign-in", provider });
			await until(() => socket.of("signin.start").length > starts, "start");
			socket.deliver({
				type: "signin.url",
				provider,
				url: `${RELAY}/signin?flow=f`,
				expiresAt: "",
			});
			await until(
				() =>
					panel.state()?.signIn?.pending === undefined &&
					panel.state()?.signIn?.problem !== undefined,
				"the problem",
			);
			return panel.state()?.signIn?.problem;
		};
		expect(await back("?signin_error=provider_error")).toBe(
			"Microsoft did not sign you in: the sign-in was cancelled or refused. With a work or school account, your organisation's administrator may have to approve the app “tab-mcp relay” first.",
		);
		expect(
			await back(
				"?signin_error=provider_error&error_description=AADSTS90094%3A+Admin+consent+is+required",
			),
		).toBe(
			"Your organisation's administrator has to approve the app “tab-mcp relay” first.",
		);
		expect(await back("?signin_error=admin_approval")).toBe(
			"Your organisation's administrator has to approve the app “tab-mcp relay” first.",
		);
		expect(await back("?signin_error=provider_error", "google")).toBe(
			"Google did not sign you in: the sign-in was cancelled or refused.",
		);
		expect(await back("?signin_error=cancelled")).toBe(
			"The sign-in was cancelled.",
		);
		expect(await back("?signin_error=no_verified_email")).toBe(
			"This account has no verified e-mail address, so tab-mcp cannot tell who you are. Verify one at Microsoft, or sign in with another provider.",
		);
		// The user closes the tab before the relay sent it back.
		fake.onCreated = (id) => c.tabClosed(id);
		receive({ type: "sign-in", provider: "google" });
		await until(() => socket.of("signin.start").length === 7, "start");
		socket.deliver({
			type: "signin.url",
			provider: "google",
			url: `${RELAY}/signin?flow=g`,
			expiresAt: "",
		});
		await until(
			() =>
				panel.state()?.signIn?.problem ===
				"The sign-in tab was closed before the sign-in finished.",
			"closed",
		);
		// The relay's own refusal, in the panel's words.
		receive({ type: "sign-in", provider: "google" });
		await until(() => socket.of("signin.start").length === 8, "start");
		socket.deliver({
			type: "signin.failed",
			provider: "google",
			reason: "group_full",
			message: "This e-mail address already has 16 browsers…",
		});
		await until(
			() =>
				panel
					.state()
					?.signIn?.problem?.startsWith(
						"Your e-mail address has reached its limit",
					) === true,
			"group full",
		);
		expect(socket.of("signin.complete")).toEqual([]);
		await stop();
	});

	test("signed in, the pin is the group's: Pin sends group.pin, Pinned group.unpin; a pin in another browser runs nothing here, shows no tab of this one, and Pin the current tab instead takes it back", async () => {
		const { c, panel, receive, socket, fake, stop } = await signedIn(
			{ providers: PROVIDERS, member: SELF },
			{ tools: [pageTool("look", true)] },
		);
		const members = [
			{ id: SELF, label: "Chrome on macOS", online: true },
			{ id: OTHER_MEMBER, label: "work Chrome", online: true },
		];
		socket.deliver(group({ members, focus: OTHER_MEMBER }));
		await until(
			() => panel.state()?.target?.browser?.label === "work Chrome",
			"the focus shown",
		);
		expect(panel.state()?.target).toEqual({
			browser: { label: "work Chrome", self: false },
		});
		await until(() => panel.state()?.tab?.tabId === 1, "the tab shown");
		receive({ type: "pin", tabId: 1 });
		await until(() => socket.of("group.pin").length === 1, "group.pin");
		expect(socket.of("group.pin")[0]).toEqual({ type: "group.pin", tab: "1" });
		// The browser's own pin is left as it was.
		expect(fake.session.get("pinnedTab")).toBeUndefined();
		// No call pins by itself any more.
		socket.deliver(group({ members, pin: { member: SELF, tab: "1" } }));
		await until(
			() => panel.state()?.target?.pinned?.tabId === 1,
			"pinned here",
		);
		expect(panel.state()?.target?.browser).toEqual({
			label: "Chrome on macOS",
			self: true,
		});
		// Another browser pins one of its tabs.
		socket.deliver(
			group({ members, pin: { member: OTHER_MEMBER, tab: "77" } }),
		);
		await until(() => panel.state()?.target?.elsewhere === true, "elsewhere");
		expect(panel.state()?.target).toEqual({
			elsewhere: true,
			front: { tabId: 1, name: new URL(SITE).host, canPin: true },
			browser: { label: "work Chrome", self: false },
		});
		// No tab of this browser: no tools, no switches.
		expect(panel.state()?.tab).toEqual({
			title: "A tab in work Chrome",
			host: "",
			access: "",
			tools: [],
			canAllow: false,
		});
		await expect(callTool("page_info")).rejects.toThrow(
			"The pinned tab is in another of the user's browsers",
		);
		// A call that names its tab still runs here.
		expect(await callTool("page_info", { tab: "1" })).toMatchObject({
			title: "Shop",
		});
		// "Unpin" there unpins for the whole group.
		receive({ type: "unpin" });
		await until(() => socket.of("group.unpin").length === 1, "group.unpin");
		expect(socket.of("group.unpin")[0]).toEqual({ type: "group.unpin" });
		// "Pin the current tab instead" moves the group's pin here.
		socket.deliver(
			group({ members, pin: { member: OTHER_MEMBER, tab: "77" } }),
		);
		await until(() => panel.state()?.target?.elsewhere === true, "elsewhere");
		receive({ type: "pin", tabId: 1 });
		await until(() => socket.of("group.pin").length === 2, "instead");
		expect(socket.of("group.pin")[1]).toEqual({ type: "group.pin", tab: "1" });
		void c;
		await stop();
	});

	test("an answer names the tab with this browser's id for an AI app of the group, also when the call comes before the relay's first group", async () => {
		const { socket, stop } = await signedIn({
			providers: PROVIDERS,
			member: SELF,
		});
		const early = callTool("webmcp_tools", { tab: "1" });
		await Bun.sleep(20);
		socket.deliver(
			group({
				grants: [
					{
						grantId: "g1",
						client: {
							id: "https://claude.ai/x",
							name: "Claude",
							host: "claude.ai",
						},
						createdAt: "2026-11-26T10:00:00.000Z",
					},
				],
			}),
		);
		expect(await early).toMatchObject({ tab: `${SELF}:1` });
		expect(await callTool("use_tab", { tab: "1" })).toMatchObject({
			tab: `${SELF}:1`,
		});
		// The relay adds the member to list_tabs itself.
		expect(await callTool("list_tabs")).toMatchObject({ tabs: [{ tab: "1" }] });
		// An AI app that is not the group's: the browser's own id.
		socket.deliver(group());
		await Bun.sleep(20);
		expect(await callTool("webmcp_tools", { tab: "1" })).toMatchObject({
			tab: "1",
		});
		await stop();
	});

	test("focus: only while nothing is pinned, once after connecting if a window has it, as one gains it and as the pin goes; never while a tab is pinned", async () => {
		const { c, socket, stop } = await signedIn({
			providers: PROVIDERS,
			member: SELF,
		});
		socket.deliver(group());
		await until(() => socket.of("focus").length === 1, "the first focus");
		expect(socket.of("focus")[0]).toEqual({ type: "focus" });
		c.windowFocused(1);
		expect(socket.of("focus").length).toBe(2);
		// The browser lost the focus: nothing to say.
		c.windowFocused(-1);
		expect(socket.of("focus").length).toBe(2);
		socket.deliver(group({ pin: { member: OTHER_MEMBER, tab: "77" } }));
		await Bun.sleep(20);
		c.windowFocused(1);
		expect(socket.of("focus").length).toBe(2);
		// The pin goes (another browser unpinned): this window has the focus.
		socket.deliver(group());
		await until(() => socket.of("focus").length === 3, "focus after unpin");
		await stop();
	});

	test("the group's AI apps: listed, connected (the status, the pages), each with Disconnect; a browser that joined is announced, the ones there at the sign-in are not", async () => {
		const { c, panel, receive, socket, fake, stop } = await signedIn({
			providers: PROVIDERS,
			member: SELF,
		});
		const grant = {
			grantId: "g_group",
			client: { id: "https://claude.ai/x", name: "Claude", host: "claude.ai" },
			createdAt: "2026-11-26T10:00:00.000Z",
		};
		socket.deliver(
			group({
				grants: [grant],
				members: [
					{ id: SELF, label: "Chrome on macOS", online: true },
					{ id: OTHER_MEMBER, label: "work Chrome", online: false },
				],
			}),
		);
		await until(
			() => panel.state()?.status === "on",
			"on with the group's AI app",
		);
		expect(panel.state()?.signIn?.grants).toEqual([
			{ grantId: "g_group", name: "Claude", host: "claude.ai" },
		]);
		expect(c.handshakeState().apps).toEqual([
			{ name: "Claude", host: "claude.ai" },
		]);
		// The members of the first group are not news.
		expect(panel.state()?.signIn?.notice).toBeUndefined();
		expect(fake.notifications.some((id) => id.startsWith("joined:"))).toBe(
			false,
		);
		receive({ type: "revoke-group-grant", grantId: "g_group" });
		receive({ type: "revoke-group-grant", grantId: "g_unknown" });
		await until(() => socket.of("group.grant.revoke").length === 1, "revoke");
		await Bun.sleep(10);
		expect(socket.of("group.grant.revoke")).toEqual([
			{ type: "group.grant.revoke", grantId: "g_group" },
		]);
		socket.deliver(
			group({
				members: [
					{ id: SELF, label: "Chrome on macOS", online: true },
					{ id: OTHER_MEMBER, label: "work Chrome", online: false },
					{ id: "m_new0000000000000", label: "Firefox on Linux", online: true },
				],
			}),
		);
		await until(
			() => panel.state()?.signIn?.notice !== undefined,
			"the join notice",
		);
		expect(panel.state()?.signIn?.notice).toBe(
			"“Firefox on Linux” signed in with your e-mail address and is now one of your browsers. If this was not you, remove it below.",
		);
		expect(
			fake.notifications.filter((id) => id.startsWith("joined:")).length,
		).toBe(1);
		const shown = fake.notificationOptions.at(-1);
		expect(shown?.["message"]).toContain(
			"“Firefox on Linux” is now one of your browsers.",
		);
		receive({ type: "dismiss-sign-in-notice" });
		await until(() => panel.state()?.signIn?.notice === undefined, "dismissed");
		// Rename and remove go to the relay; removing itself is signing out.
		receive({ type: "rename-member", member: OTHER_MEMBER, label: "  work  " });
		receive({ type: "remove-member", member: "m_new0000000000000" });
		receive({ type: "remove-member", member: SELF });
		await until(() => socket.of("signin.out").length === 1, "sign-out");
		expect(socket.of("member.rename")).toEqual([
			{ type: "member.rename", member: OTHER_MEMBER, label: "work" },
		]);
		expect(socket.of("member.remove")).toEqual([
			{ type: "member.remove", member: "m_new0000000000000" },
		]);
		await stop();
	});

	const OWN = {
		grantId: "g_own",
		client: { id: "https://claude.ai/c", name: "Claude", host: "claude.ai" },
		createdAt: "2026-12-26T10:00:00.000Z",
		browser: "Firefox on macOS",
	};

	test("renaming an AI app: this browser's with grant.rename, the group's with group.grant.rename; the name shows once the relay says it, and is kept while off", async () => {
		const { c, panel, receive, socket, kv, stop } = await signedIn(
			{ providers: PROVIDERS, member: SELF },
			{ stored: { signInAccount: ACCOUNT } },
			{ grants: [OWN], grantNames: true },
		);
		const shown = { grantId: "g_own", name: "Claude", host: "claude.ai" };
		socket.deliver(
			group({ grants: [{ ...OWN, grantId: "g_group", label: "Desk" }] }),
		);
		await until(
			() => panel.state()?.signIn?.grants?.[0]?.label === "Desk",
			"the group's name",
		);
		expect(panel.state()?.renameApps).toBe(true);
		expect(panel.state()?.grants).toEqual([
			{ ...shown, browser: "Firefox on macOS" },
		]);
		receive({ type: "rename-app", grantId: "g_own", label: " Laptop " });
		receive({ type: "rename-app", grantId: "g_group", label: "" });
		receive({ type: "rename-app", grantId: "g_unknown", label: "x" });
		await until(() => socket.of("group.grant.rename").length === 1, "both");
		await Bun.sleep(10);
		expect(socket.of("grant.rename")).toEqual([
			{ type: "grant.rename", grantId: "g_own", label: "Laptop" },
		]);
		expect(socket.of("group.grant.rename")).toEqual([
			{ type: "group.grant.rename", grantId: "g_group", label: "" },
		]);
		const named = { ...shown, label: "Laptop", browser: "Firefox on macOS" };
		socket.deliver({
			type: "grant.added",
			grant: { ...OWN, label: "Lap\u200btop" },
		});
		await until(
			() => panel.state()?.grants[0]?.label !== undefined,
			"the new name",
		);
		expect(panel.state()?.grants).toEqual([named]);
		await until(
			() => JSON.stringify(kv.data.get("grants")) === JSON.stringify([named]),
			"kept",
		);
		// The pages are never told the user's name for it.
		expect(JSON.stringify(c.handshakeState())).not.toContain("Laptop");
		socket.deliver({
			type: "error",
			code: "store_unavailable",
			message: "no",
			for: "grant.rename",
			grantId: "g_own",
		});
		await until(() => panel.state()?.problem !== undefined, "the refusal");
		expect(panel.state()?.problem).toBe(
			"The change could not be saved. Try again in a moment.",
		);
		await stop();
		expect(panel.state()?.renameApps).toBeUndefined();
		expect(panel.state()?.grants).toEqual([named]);
	});

	test("a relay that keeps no names (an older one): no Rename, and nothing is sent", async () => {
		const { browser: _, ...plain } = OWN;
		const { panel, receive, socket, stop } = await signedIn(
			undefined,
			{},
			{ grants: [plain] },
		);
		expect(panel.state()?.renameApps).toBeUndefined();
		receive({ type: "rename-app", grantId: "g_own", label: "x" });
		await Bun.sleep(10);
		expect(socket.of("grant.rename")).toEqual([]);
		await stop();
	});

	test("Sign out: the relay ends it; what was kept goes, the buttons are back, and the pin is the browser's own again", async () => {
		const { panel, receive, socket, kv, stop } = await signedIn(
			{ providers: PROVIDERS, member: SELF },
			{ stored: { signInAccount: ACCOUNT } },
		);
		socket.deliver(group({ pin: { member: OTHER_MEMBER, tab: "77" } }));
		await until(() => panel.state()?.target?.elsewhere === true, "the group's");
		receive({ type: "sign-out" });
		await until(() => socket.of("signin.out").length === 1, "signin.out");
		socket.deliver({ type: "signin.ended", reason: "signed_out" });
		await until(
			() => (panel.state()?.signIn?.providers.length ?? 0) === 2,
			"the buttons",
		);
		expect(kv.data.get("signInAccount")).toBeUndefined();
		expect(kv.data.get("signInKnown")).toBeUndefined();
		expect(panel.state()?.signIn?.members).toBeUndefined();
		await until(
			() =>
				panel.state()?.target !== undefined &&
				panel.state()?.target?.elsewhere === undefined,
			"its own",
		);
		// Removed by another browser: said so.
		socket.deliver({ type: "signin.ended", reason: "removed" });
		await until(
			() =>
				panel.state()?.signIn?.notice?.includes("removed this one") === true,
			"removed",
		);
		await stop();
	});

	test("auto-connect (iteration 55): the panel's allow and removal go to the relay as trust.add and trust.remove; trust.failed and the relay's error for them are Settings' lines, not the connection's", async () => {
		const ACME = "https://identity.anthropic.com/issuers/acme";
		const offer = {
			operator: [],
			user: [
				{
					name: "Claude",
					example: "https://identity.anthropic.com/issuers/…",
				},
			],
		};
		const { panel, receive, socket, stop } = await signedIn(
			{ providers: PROVIDERS, member: SELF, autoConnect: offer },
			{ stored: { signInAccount: { ...ACCOUNT, address: true } } },
		);
		const auto = (trusts: unknown[]) => ({
			autoConnect: { fresh: true, trusts, maxTrusts: 8 },
		});
		socket.deliver(group(auto([])));
		await until(
			() => panel.state()?.signIn?.autoConnect !== undefined,
			"Settings > Auto-connect",
		);
		receive({ type: "trust-add", issuer: ACME });
		await until(() => socket.of("trust.add").length === 1, "trust.add");
		expect(socket.of("trust.add")).toEqual([
			{ type: "trust.add", issuer: ACME },
		]);
		expect(panel.state()?.signIn?.autoConnect?.pending).toEqual([
			{ issuer: ACME, adding: true },
		]);
		socket.deliver({
			type: "trust.failed",
			issuer: ACME,
			reason: "unavailable",
			message: "That issuer cannot be reached right now.",
		});
		await until(
			() => panel.state()?.signIn?.autoConnect?.problem !== undefined,
			"why not",
		);
		expect(panel.state()?.signIn?.autoConnect?.problem).toBe(
			"That organisation cannot be reached right now. Try again in a few minutes.",
		);
		receive({ type: "trust-add", issuer: ACME });
		await until(() => socket.of("trust.add").length === 2, "trust.add again");
		const trust = {
			issuer: ACME,
			name: "Claude",
			addedAt: "2026-12-19T10:00:00.000Z",
			addedBy: SELF,
		};
		socket.deliver(group(auto([trust])));
		await until(
			() => panel.state()?.signIn?.autoConnect?.pending === undefined,
			"allowed",
		);
		expect(panel.state()?.signIn?.autoConnect?.trusts).toMatchObject([
			{ issuer: ACME, addedHere: true },
		]);
		receive({ type: "trust-remove", issuer: ACME });
		await until(() => socket.of("trust.remove").length === 1, "trust.remove");
		socket.deliver({
			type: "error",
			code: "store_unavailable",
			message: "store",
			for: "trust.remove",
			issuer: ACME,
		});
		await until(
			() => panel.state()?.signIn?.autoConnect?.problem !== undefined,
			"the store's problem",
		);
		expect(panel.state()?.signIn?.autoConnect?.problem).toBe(
			"The change could not be saved. Try again in a moment.",
		);
		expect(panel.state()?.problem).toBeUndefined();
		expect(panel.state()?.signIn?.problem).toBeUndefined();
		// A trust the group does not list: by the AI app's grant the panel names.
		socket.deliver(
			group({
				...auto([]),
				grants: [
					{
						grantId: "g_9",
						client: {
							id: "https://claude.ai/x",
							name: "Claude",
							host: "claude.ai",
						},
					},
				],
			}),
		);
		await until(
			() => panel.state()?.signIn?.autoConnect?.trusts.length === 0,
			"no trust",
		);
		receive({ type: "trust-remove", issuer: ACME, grantId: "g_9" });
		await until(
			() => socket.of("group.grant.revoke").length === 1,
			"group.grant.revoke",
		);
		expect(socket.of("group.grant.revoke")).toEqual([
			{ type: "group.grant.revoke", grantId: "g_9" },
		]);
		await stop();
	});

	test("review 4: a session that could not read this browser's sign-in (unknown) keeps it, unused and not shown; one without a member forgets it and says so; a relay without sign-in forgets it; a refusal of a group message is the sign-in's line", async () => {
		const first = await signedIn(
			{ providers: PROVIDERS, unknown: true },
			{ stored: { signInAccount: ACCOUNT } },
		);
		await until(
			() => first.panel.state()?.signIn?.providers.length === 2,
			"the buttons",
		);
		expect(first.kv.data.get("signInAccount")).toEqual(ACCOUNT);
		expect(first.panel.state()?.signIn?.account).toBeUndefined();
		expect(first.panel.state()?.signIn?.members).toBeUndefined();
		first.socket.deliver({
			type: "error",
			code: "unknown_id",
			message: "not signed in",
			for: "group.unpin",
		});
		await until(
			() => first.panel.state()?.signIn?.problem !== undefined,
			"the sign-in's problem",
		);
		expect(first.panel.state()?.problem).toBeUndefined();
		await first.stop();
		// Removed by another browser while this one was off (or 90 days
		// passed): no signin.ended comes, the session names no member.
		const gone = await signedIn(
			{ providers: PROVIDERS },
			{
				stored: {
					signInAccount: ACCOUNT,
					signInKnown: { self: SELF, members: [SELF] },
				},
			},
		);
		await until(() => !gone.kv.data.has("signInAccount"), "forgotten");
		expect(gone.kv.data.has("signInKnown")).toBe(false);
		await until(
			() => gone.panel.state()?.signIn?.notice === NO_LONGER_SIGNED_IN,
			"said so",
		);
		expect(gone.panel.state()?.signIn?.account).toBeUndefined();
		await gone.stop();
		// The same browser at a relay that offers no sign-in.
		const second = await signedIn(undefined, {
			stored: { signInAccount: ACCOUNT },
		});
		await until(() => !second.kv.data.has("signInAccount"), "forgotten");
		expect(second.panel.state()?.signIn).toBeUndefined();
		await second.stop();
	});

	test("review 1: after a worker restart, a call that comes before the session's group waits for it and goes where it says, never to the tab in front", async () => {
		FakeSocket.relay = { signIn: { providers: PROVIDERS, member: SELF } };
		const { c } = await connection({
			tools: [pageTool("look", true)],
			stored: { signInAccount: ACCOUNT },
		});
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		// Read before the session: what a new worker knows, the default.
		await until(() => panel.state()?.target !== undefined, "the setting read");
		expect(panel.state()?.target?.pinned).toBeUndefined();
		receive({ type: "connect" });
		await until(
			() => panel.state()?.status === "waiting",
			"connected, no group yet",
		);
		const socket = FakeSocket.last;
		if (socket === undefined) throw new Error("no socket");
		let settled = false;
		const call = callTool("page_info").finally(() => {
			settled = true;
		});
		await Bun.sleep(50);
		expect(settled).toBe(false);
		socket.deliver(
			group({
				members: [
					{ id: SELF, label: "Chrome on macOS", online: true },
					{ id: OTHER_MEMBER, label: "work Chrome", online: true },
				],
				pin: { member: OTHER_MEMBER, tab: "77" },
			}),
		);
		await expect(call).rejects.toThrow(PINNED_ELSEWHERE);
		receive({ type: "stop" });
		await until(() => panel.state()?.status === "off", "off");
	});

	test("review 3: one signin.url per start; a malformed one or another provider's ends the sign-in with a reason", async () => {
		const { c, panel, receive, socket, fake, stop } = await signedIn({
			providers: PROVIDERS,
		});
		fake.onCreated = (id) => void c.signInPage(id, "?signin=code-1");
		const start = async (n: number) => {
			receive({ type: "sign-in", provider: "google" });
			await until(() => socket.of("signin.start").length === n, "start");
		};
		const unusable = "The sign-in could not be started. Try again.";
		await start(1);
		socket.deliver({
			type: "signin.url",
			provider: "github",
			url: `${RELAY}/signin?flow=a`,
		});
		await until(() => panel.state()?.signIn?.problem === unusable, "mismatch");
		expect(panel.state()?.signIn?.pending).toBeUndefined();
		await start(2);
		socket.deliver({ type: "signin.url", provider: "google", url: "::nope" });
		await until(() => panel.state()?.signIn?.problem === unusable, "malformed");
		await start(3);
		for (const flow of ["b", "c"])
			socket.deliver({
				type: "signin.url",
				provider: "google",
				url: `${RELAY}/signin?flow=${flow}`,
			});
		await until(() => socket.of("signin.complete").length === 1, "complete");
		await Bun.sleep(20);
		expect(fake.created?.map((t) => t.url)).toEqual([`${RELAY}/signin?flow=b`]);
		expect(socket.of("signin.complete").length).toBe(1);
		await stop();
	});

	test("review 5: with the pin in another browser, the panel lists no tools of this one and offers its tab in front instead", async () => {
		const { panel, socket, stop } = await signedIn(
			{ providers: PROVIDERS, member: SELF },
			{ tools: [pageTool("look", true), pageTool("buy", false)] },
		);
		socket.deliver(
			group({
				members: [
					{ id: SELF, label: "Chrome on macOS", online: true },
					{ id: OTHER_MEMBER, label: "work Chrome", online: true },
				],
				pin: { member: OTHER_MEMBER, tab: "77" },
			}),
		);
		await until(() => panel.state()?.target?.elsewhere === true, "elsewhere");
		await Bun.sleep(50);
		// Owner, 2026-11-28: only the browser that holds the tab shows its
		// tools and switches; this one offers its tab in front to pin instead.
		expect(panel.state()?.tab?.tools).toEqual([]);
		expect(panel.state()?.tab?.canAllow).toBe(false);
		expect(panel.state()?.target?.front?.canPin).toBe(true);
		await stop();
	});

	test("review 2 of PR 259: Disconnect all AI apps forgets the sign-in here, quietly, and sends no signin.out (the relay ends it as the address is taken back)", async () => {
		const { panel, receive, socket, kv, stop } = await signedIn(
			{ providers: PROVIDERS, member: SELF },
			{ stored: { signInAccount: ACCOUNT } },
		);
		socket.deliver(group());
		await until(() => panel.state()?.signIn?.members !== undefined, "group");
		// The relay ends the old address's sign-in; the new secret has none.
		FakeSocket.relay = { signIn: { providers: PROVIDERS } };
		receive({ type: "disconnect-all" });
		await until(() => !kv.data.has("signInAccount"), "forgotten");
		await until(
			() => (panel.state()?.signIn?.providers.length ?? 0) === 2,
			"the buttons",
		);
		expect(panel.state()?.signIn?.account).toBeUndefined();
		expect(panel.state()?.signIn?.notice).toBeUndefined();
		expect(socket.of("signin.out")).toEqual([]);
		await stop();
	});

	test("review 2 of PR 259: a joined browser's notice outlives the worker until dismissed; its notification stays at a start, and a click opens the panel", async () => {
		const first = await signedIn(
			{ providers: PROVIDERS, member: SELF },
			{
				stored: {
					signInAccount: ACCOUNT,
					signInKnown: { self: SELF, members: [SELF] },
				},
			},
		);
		first.socket.deliver(
			group({
				members: [
					{ id: SELF, label: "Chrome on macOS", online: true },
					{ id: OTHER_MEMBER, label: "work Chrome", online: true },
				],
			}),
		);
		await until(
			() => first.panel.state()?.signIn?.notice !== undefined,
			"notice",
		);
		const notice = first.panel.state()?.signIn?.notice;
		expect(first.kv.data.get("signInNotice")).toEqual([
			{ text: notice, warning: true },
		]);
		const joined = first.fake.notifications.find((id) =>
			id.startsWith("joined:"),
		);
		expect(joined).toBeDefined();
		// A click on it: the panel of the window used last.
		first.c.windowFocused(3);
		first.c.notificationClicked(joined ?? "");
		expect(first.fake.panelOpens).toEqual([{ windowId: 3 }]);
		expect(first.fake.cleared).toContain(joined);
		await first.stop();
		// A new worker: the notice is still there, the notification too.
		const second = await signedIn(
			{ providers: PROVIDERS, member: SELF },
			{
				stored: {
					signInAccount: ACCOUNT,
					signInKnown: { self: SELF, members: [SELF, OTHER_MEMBER] },
					signInNotice: notice,
				},
				shown: ["joined:x", "q:old"],
			},
		);
		// What a start does first.
		await clearNotifications();
		expect(second.fake.cleared).toEqual(["q:old"]);
		await until(
			() => second.panel.state()?.signIn?.notice === notice,
			"the notice kept",
		);
		second.receive({ type: "dismiss-sign-in-notice" });
		await until(() => !second.kv.data.has("signInNotice"), "dismissed");
		await second.stop();
	});

	test("review 6: no focus when calls go to this browser already", async () => {
		const { c, socket, stop } = await signedIn({
			providers: PROVIDERS,
			member: SELF,
		});
		socket.deliver(group({ focus: SELF }));
		await Bun.sleep(30);
		c.windowFocused(1);
		expect(socket.of("focus")).toEqual([]);
		socket.deliver(group({ focus: OTHER_MEMBER }));
		await Bun.sleep(20);
		c.windowFocused(1);
		expect(socket.of("focus")).toEqual([{ type: "focus" }]);
		await stop();
	});
});

describe("the state for pages with the client library (DEC-207, DEC-221)", () => {
	test("its name, on and the AI apps: no version, nothing of the relay", async () => {
		const { c } = await connection();
		expect(c.handshakeState()).toEqual({
			name: "tab-mcp browser extension",
			on: false,
			apps: [],
			whileInFront: false,
		});
	});

	test("host access changed: told again, also to a tab it may no longer read (only off), never to a page that is not a site", async () => {
		const { c, fake } = await connection();
		fake.states = [];
		fake.moreTabs = [
			// Host access withdrawn: Chrome gives no address.
			{ id: 2, active: false, windowId: 1 },
			{ id: 3, url: "chrome://settings/", active: false, windowId: 1 },
		];
		c.hostAccessChanged();
		await until(() => fake.states?.length === 2, "both tabs told");
		await Bun.sleep(10);
		const off: ExtensionState = {
			name: "tab-mcp browser extension",
			on: false,
			apps: [],
			whileInFront: false,
		};
		expect(fake.states).toEqual([
			[1, off],
			[2, off],
		]);
		// On: the tab it may read hears it, the other one still only off.
		const on = {
			...off,
			on: true,
			apps: [{ name: "Claude", host: "claude.ai" }],
		};
		spyOn(c, "handshakeState").mockReturnValue(on);
		fake.states = [];
		c.hostAccessChanged();
		await until(() => fake.states?.length === 2, "both tabs told again");
		expect(fake.states).toEqual([
			[1, on],
			[2, off],
		]);
	});
});

describe("WebMCP given late to a page without it (DEC-223)", () => {
	const on: ExtensionState = {
		name: "tab-mcp browser extension",
		on: true,
		apps: [],
		whileInFront: true,
	};
	/** The polyfill's injections into a main world. */
	const gives = (fake: Fake) =>
		fake.calls.filter(
			(call) =>
				call.startsWith("scripting.executeScript") &&
				call.includes('"world":"MAIN"'),
		);
	const installs = (fake: Fake) =>
		fake.calls.filter((call) => call.includes('"webmcp-install"'));

	test("while on: the page-world polyfill into the main world of the very document that was read, once per document; the panel waits for it", async () => {
		const { c, fake } = await connection();
		fake.noWebmcp = true;
		spyOn(c, "handshakeState").mockReturnValue(on);
		const panel = fakePanel();
		c.addPanel(panel.port);
		await until(() => installs(fake).length === 1, "the polyfill given");
		// Pinned to Chrome's id of the page that was read (review of PR 234):
		// the polyfill and the message go to that document only, and the
		// message names the content script's page too.
		expect(installs(fake)).toEqual([
			`tabs.sendMessage ${JSON.stringify([
				1,
				{ type: "webmcp-install", documentId: "doc-1" },
				{ documentId: "chrome-doc-1" },
			])}`,
		]);
		expect(
			JSON.parse(
				gives(fake)[0]?.slice("scripting.executeScript ".length) ?? "",
			),
		).toEqual([
			{
				target: { tabId: 1, documentIds: ["chrome-doc-1"] },
				world: "MAIN",
				files: ["webmcp-main.js"],
			},
		]);
		// While it is on its way, the panel does not say there is none.
		await until(
			() => panel.state()?.tab?.webmcp?.pending === true,
			"pending shown",
		);
		// Read after it was given (the content script's change): what the
		// page has now is what it gets, and the same document is not given
		// again.
		c.tabChanged();
		await until(
			() =>
				panel.state()?.tab?.webmcp !== undefined &&
				panel.state()?.tab?.webmcp?.pending === undefined,
			"settled",
		);
		c.tabChanged();
		await Bun.sleep(50);
		expect(gives(fake)).toHaveLength(1);
		expect(panel.state()?.tab?.webmcp).toEqual({ available: false, tools: 0 });
	});

	test("the tab shows another page by the time of the give: nothing goes into it (review of PR 234)", async () => {
		const { c, fake } = await connection();
		fake.noWebmcp = true;
		fake.shownDocument = "doc-2";
		spyOn(c, "handshakeState").mockReturnValue(on);
		const panel = fakePanel();
		c.addPanel(panel.port);
		await until(
			() =>
				fake.calls.some((call) => call.startsWith("scripting.executeScript")),
			"the probe",
		);
		await Bun.sleep(50);
		expect(gives(fake)).toEqual([]);
		expect(installs(fake)).toEqual([]);
	});

	test("while off: nothing given, and the panel says the page has none at once", async () => {
		const { c, fake } = await connection();
		fake.noWebmcp = true;
		const panel = fakePanel();
		c.addPanel(panel.port);
		await until(() => panel.state()?.tab !== undefined, "the tab read");
		c.tabChanged();
		await Bun.sleep(50);
		expect(gives(fake)).toEqual([]);
		expect(panel.state()?.tab?.webmcp).toEqual({ available: false, tools: 0 });
	});

	test("a page with WebMCP: nothing given", async () => {
		const { c, fake } = await connection();
		spyOn(c, "handshakeState").mockReturnValue(on);
		const panel = fakePanel();
		c.addPanel(panel.port);
		await until(() => panel.state()?.tab !== undefined, "the tab read");
		await Bun.sleep(50);
		expect(gives(fake)).toEqual([]);
	});
});

describe("a page tool's question", () => {
	test("a consequential tool asks every time, also after Allow once; an ordinary one never (DEC-245)", async () => {
		const { c, kv, fake } = await connection({
			tools: [
				pageTool("place_order", false),
				{
					name: "add_to_cart",
					description: "add_to_cart",
					inputSchema: { type: "object" },
				} as unknown as PageTool,
			],
		});
		fake.vouches = [];
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		await until(
			() => panel.state()?.tab?.tools.length === 2,
			"the tab's tools in the panel",
		);
		for (let i = 0; i < 2; i++) {
			const call = callTool("page_place_order");
			await until(() => panel.state()?.questions.length === 1, "a question");
			// An http(s) site: the card names the site's switch.
			expect(panel.state()?.questions[0]?.site).toBe(true);
			receive({
				type: "answer",
				id: panel.state()?.questions[0]?.id ?? "",
				// An answer the card no longer offers counts as once.
				answer: i === 0 ? "allow" : "site",
			});
			expect(await call).toBe("done");
		}
		// Nothing was kept for the site.
		expect(kv.data.has("allowedTools")).toBe(false);
		expect(kv.data.has("allowedSites")).toBe(false);
		// The ordinary tool runs without a question: the AI app decides.
		expect(await callTool("page_add_to_cart")).toBe("done");
		expect(panel.state()?.questions).toEqual([]);
		expect(fake.pageCalls).toEqual([
			"place_order",
			"place_order",
			"add_to_cart",
		]);
		// The allowed calls with a vouch, the ordinary one with a claim, each
		// with the state for a page not told on yet (DEC-221).
		expect(
			fake.vouches?.map((v) => (v.vouch as { allowed: boolean }).allowed),
		).toEqual([true, true, false]);
		for (const v of fake.vouches ?? []) {
			expect(v.vouch).toMatchObject({ app: { host: expect.any(String) } });
			expect(v.state).toEqual(c.handshakeState());
		}
	});

	test("in the panel of the tab's focused window, no notification; with the window not focused, a notification too", async () => {
		const { c, fake } = await connection({
			tools: [pageTool("place_order", false)],
		});
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		await until(
			() => panel.state()?.tab?.tools.length === 1,
			"the tab's tools in the panel",
		);
		const answer = async (call: Promise<unknown>) => {
			await until(() => panel.state()?.questions.length === 1, "a question");
			receive({
				type: "answer",
				id: panel.state()?.questions[0]?.id ?? "",
				answer: "deny",
			});
			await call.catch(() => {});
		};
		await answer(callTool("page_place_order"));
		expect(fake.notifications).toEqual([]);
		fake.focused = false;
		const second = callTool("page_place_order");
		await until(() => fake.notifications.length === 1, "a notification");
		await answer(second);
	});

	test("a panel in a window of its own (Firefox): counts only while that window is in front, not its tab's", async () => {
		const { c, fake } = await connection({
			tools: [pageTool("place_order", false)],
		});
		const panel = fakePanel();
		// Its page in a tab of panel window 9, serving window 1 (`?window=1`).
		(panel.port as { sender?: unknown }).sender = { tab: { windowId: 9 } };
		const receive = c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		await until(
			() => panel.state()?.tab?.tools.length === 1,
			"the tab's tools in the panel",
		);
		const answer = async (call: Promise<unknown>) => {
			await until(() => panel.state()?.questions.length === 1, "a question");
			receive({
				type: "answer",
				id: panel.state()?.questions[0]?.id ?? "",
				answer: "deny",
			});
			await call.catch(() => {});
		};
		// The panel window in front: no notification.
		fake.unfocused = new Set([1]);
		await answer(callTool("page_place_order"));
		expect(fake.notifications).toEqual([]);
		// The tab's window in front, the panel window behind it: a notification.
		fake.unfocused = new Set([9]);
		const second = callTool("page_place_order");
		await until(() => fake.notifications.length === 1, "a notification");
		await answer(second);
	});

	test("without a panel, a notification: Allow once its only button, the tool, the site and the AI app in it; arguments cut say so", async () => {
		const { c, fake } = await connection({
			tools: [pageTool("place_order", false)],
		});
		// The bridge reads the page once a panel or a connection needs it.
		const panel = fakePanel();
		c.addPanel(panel.port);
		await until(
			() => panel.state()?.tab?.tools.length === 1,
			"the tab's tools",
		);
		const short = callTool("page_place_order", { item: "tea" });
		await until(() => fake.notifications.length === 1, "a notification");
		expect(fake.notificationOptions[0]).toEqual({
			type: "basic",
			iconUrl: `chrome-extension://${ID}/icons/icon-128.png`,
			title: "Allow place_order?",
			message:
				'Claude (claude.ai) wants to run page_place_order: {"item":"tea"}',
			contextMessage: "On shop.example · Closing this means Don't allow",
			buttons: [{ title: "Allow once" }],
			requireInteraction: true,
			priority: 2,
		});
		c.notificationDismissed(fake.notifications[0] as string);
		await expect(short).rejects.toThrow("did not allow");
		const long = callTool("page_place_order", { item: "x".repeat(5_000) });
		await until(() => fake.notifications.length === 2, "a notification");
		expect(String(fake.notificationOptions[1]?.["message"])).toEndWith(
			`\n${ARGS_CUT_NOTE}`,
		);
		expect(fake.notificationOptions[1]?.["buttons"]).toEqual([
			{ title: "Allow once" },
		]);
		c.notificationDismissed(fake.notifications[1] as string);
		await expect(long).rejects.toThrow("did not allow");
		expect(fake.pageCalls).toEqual([]);
	});
});

describe("the relay's pairing page (DEC-203)", () => {
	test("with AI access off, the page gets no question", async () => {
		const { c, fake } = await connection({ aiOn: false, fill: true });
		const panel = fakePanel();
		c.addPanel(panel.port);
		const page = pairingPage();
		c.pairingPage(page);
		await until(() => page.closed, "the page's port closed");
		expect(panel.state()?.questions).toEqual([]);
		expect(fake.notifications).toEqual([]);
	});

	test("turning AI access off withdraws a question that waits", async () => {
		const { c } = await connection({ aiOn: true, fill: true });
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		const page = pairingPage();
		c.pairingPage(page);
		await until(() => panel.state()?.questions.length === 1, "the question");
		receive({ type: "stop" });
		await until(() => panel.state()?.questions.length === 0, "withdrawn");
		await until(() => page.closed, "the page's port closed");
		expect(page.sent).toEqual([]);
	});

	test("a host removed under the switch (Remove in the panel): its next page asks again (DEC-213)", async () => {
		const { c } = await connection({
			aiOn: true,
			fill: true,
			alwaysHosts: ["claude.ai"],
		});
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		await until(
			() => panel.state()?.fillAlways?.includes("claude.ai") === true,
			"the host listed",
		);
		receive({ type: "forget-fill-host", host: "claude.ai" });
		await until(
			() => panel.state()?.fillAlways?.length === 0,
			"the host removed",
		);
		const page = pairingPage();
		c.pairingPage(page);
		await until(() => panel.state()?.questions.length === 1, "the question");
		receive({ type: "stop" });
		await until(() => page.closed, "the page's port closed");
	});
});

describe("a question's notification (no panel)", () => {
	test("closing it is Don't allow: nothing is filled in", async () => {
		const { c, fake } = await connection({ aiOn: true, fill: true });
		const page = pairingPage();
		c.pairingPage(page);
		await until(() => fake.notifications.length === 1, "a notification");
		c.notificationDismissed(fake.notifications[0] as string);
		await until(() => page.closed, "the page's port closed");
		expect(page.sent).toEqual([]);
	});

	test("a click on its body where Chrome refuses the side panel: a new notification asks again (EQ 18)", async () => {
		const { c, fake } = await connection({ aiOn: true, fill: true });
		const page = pairingPage();
		c.pairingPage(page);
		await until(() => fake.notifications.length === 1, "a notification");
		// What the worker logs where Chrome refuses the panel.
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			c.notificationClicked(fake.notifications[0] as string);
			await until(() => fake.notifications.length === 2, "a new notification");
			expect(String(warn.mock.calls[0]?.[0])).toContain("side panel");
		} finally {
			warn.mockRestore();
		}
		expect(fake.notifications[1]).not.toBe(fake.notifications[0]);
		// The question still waits: the old one's closing answers nothing.
		c.notificationDismissed(fake.notifications[0] as string);
		await Bun.sleep(20);
		expect(page.closed).toBe(false);
		c.notificationDismissed(fake.notifications[1] as string);
		await until(() => page.closed, "the page's port closed");
		expect(page.sent).toEqual([]);
	});
});

describe("the relay address the organization sets (DEC-238)", () => {
	const COMPANY = "https://tab-mcp.company.example";

	afterEach(() => {
		FakeSocket.relay = undefined;
	});

	/** A connection with AI access on, connected to `RELAY`, and its panel. */
	async function connectedToRelay() {
		FakeSocket.relay = {};
		const made = await connection({ aiOn: true });
		const panel = fakePanel();
		const receive = made.c.addPanel(panel.port);
		receive({ type: "connect" });
		await until(
			() => ["waiting", "on"].includes(panel.state()?.status ?? ""),
			"connected",
		);
		return { ...made, panel, receive };
	}

	test("a valid one replaces the user's: AI access goes off for the relay before, the panel shows it fixed, and the user turns AI access on for it", async () => {
		const { c, kv, fake, panel, receive } = await connectedToRelay();
		fake.managed = { relay: `  ${COMPANY}  ` };
		c.managedChanged();
		await until(() => panel.state()?.relay === COMPANY, "the new relay");
		expect(panel.state()?.managedRelay).toEqual({ relay: COMPANY });
		expect(panel.state()?.status).toBe("off");
		expect(panel.state()?.problem).toBeUndefined();
		expect(kv.data.get("aiOn")).toBe(false);
		// The user's own address stays stored, for when the policy goes.
		expect(kv.data.get("relay")).toBe(RELAY);
		expect(kv.data.get("managedRelay")).toEqual({ relay: COMPANY });
		expect(kv.data.get("relayInUse")).toBe(COMPANY);
		// The user's change of the address is refused by the worker.
		receive({ type: "set-relay", relay: "https://mine.example" });
		await Bun.sleep(20);
		expect(panel.state()?.relay).toBe(COMPANY);
		expect(kv.data.get("relay")).toBe(RELAY);
		// A click on the switch connects to the organization's relay.
		receive({ type: "connect" });
		await until(
			() => ["waiting", "on"].includes(panel.state()?.status ?? ""),
			"connected to the organization's relay",
		);
		expect(
			FakeSocket.last?.url.startsWith("wss://tab-mcp.company.example/"),
		).toBe(true);
		receive({ type: "stop" });
		await until(() => panel.state()?.status === "off", "off");
	});

	test("one that is not valid ends the connection, keeps AI access off with the reason in the panel, and is no fallback to the user's", async () => {
		const { c, kv, fake, panel, receive } = await connectedToRelay();
		fake.managed = { relay: "http://tab-mcp.company.example" };
		c.managedChanged();
		await until(
			() => panel.state()?.managedRelay !== undefined,
			"the organization's address",
		);
		await until(() => panel.state()?.status === "off", "disconnected");
		const state = panel.state();
		expect(state?.managedRelay).toEqual({
			relay: "http://tab-mcp.company.example",
			problem:
				"Plain http: works only for localhost; use https: for other hosts.",
		});
		expect(state?.problem).toBe(
			"The server address set by your organization does not work: “http://tab-mcp.company.example”. Plain http: works only for localhost; use https: for other hosts. AI access stays off until your organization corrects it.",
		);
		expect(kv.data.get("aiOn")).toBe(false);
		// Neither the panel's switch, the alarm nor Disconnect all AI apps
		// connects, to any relay; nor may the user set another address.
		const connects = connected.mock.calls.length;
		const sockets = FakeSocket.made.length;
		receive({ type: "connect" });
		receive({ type: "disconnect-all" });
		receive({ type: "set-relay", relay: "https://mine.example" });
		c.keepUp();
		await Bun.sleep(30);
		expect(connected.mock.calls.length).toBe(connects);
		expect(FakeSocket.made.length).toBe(sockets);
		expect(panel.state()?.status).toBe("off");
		expect(panel.state()?.problem).toContain("does not work");
		expect(kv.data.get("relay")).toBe(RELAY);
		// Corrected: the organization's relay, AI access for the user to turn on.
		fake.managed = { relay: COMPANY };
		c.managedChanged();
		await until(() => panel.state()?.relay === COMPANY, "the corrected relay");
		expect(panel.state()?.problem).toBeUndefined();
		expect(panel.state()?.managedRelay).toEqual({ relay: COMPANY });
	});

	test("taken away: the user's own address again, AI access off", async () => {
		const { c, kv, fake } = await connection({
			aiOn: true,
			seen: { relay: COMPANY },
		});
		const panel = fakePanel();
		c.addPanel(panel.port);
		expect(panel.state()?.relay).toBe(COMPANY);
		expect(panel.state()?.managedRelay).toEqual({ relay: COMPANY });
		fake.managed = {};
		c.managedChanged();
		await until(() => panel.state()?.relay === RELAY, "the user's relay");
		expect(panel.state()?.managedRelay).toBeUndefined();
		expect(kv.data.has("managedRelay")).toBe(false);
		expect(kv.data.get("aiOn")).toBe(false);
	});

	test("the same address again, or managed storage that cannot be read with none set before, changes nothing", async () => {
		const { c, kv, fake } = await connection({
			aiOn: true,
			seen: { relay: COMPANY },
		});
		const panel = fakePanel();
		c.addPanel(panel.port);
		fake.managed = { relay: COMPANY };
		c.managedChanged();
		await Bun.sleep(20);
		expect(panel.state()?.relay).toBe(COMPANY);
		expect(kv.data.has("aiOn")).toBe(false);

		const other = await connection({ aiOn: true });
		const otherPanel = fakePanel();
		other.c.addPanel(otherPanel.port);
		other.fake.managed = new Error("Managed storage manifest not found");
		other.c.managedChanged();
		await Bun.sleep(20);
		expect(otherPanel.state()?.relay).toBe(RELAY);
		expect(otherPanel.state()?.managedRelay).toBeUndefined();
		expect(other.kv.data.has("aiOn")).toBe(false);
	});

	/** A fake Chrome of its own, whose managed storage holds `managed`. */
	function chromeWith(managed: Fake["managed"]): Fake {
		const fake: Fake = {
			tools: [],
			focused: true,
			calls: [],
			notifications: [],
			notificationOptions: [],
			pageCalls: [],
			session: new Map(),
			...(managed !== undefined ? { managed } : {}),
		};
		g.chrome = fakeChrome(fake);
		return fake;
	}

	/** A worker start on `kv`, as the browser makes one, and its panel. */
	async function start(kv: ReturnType<typeof memoryKv>) {
		const c = await Connection.start(kv);
		const panel = fakePanel();
		c.addPanel(panel.port);
		return { c, panel };
	}

	const CLAUDE = { grantId: "g1", name: "Claude", host: "claude.ai" };
	const BAD = "http://tab-mcp.company.example";

	test("valid, then not valid, a restart, then taken away: the organization's relay's apps are dropped for the user's relay (review of PR 276)", async () => {
		const fake = chromeWith({ relay: COMPANY });
		const kv = memoryKv({ relay: RELAY });
		const first = await start(kv);
		expect(first.panel.state()?.relay).toBe(COMPANY);
		expect(kv.data.get("relayInUse")).toBe(COMPANY);
		// An AI app paired through the organization's relay.
		await kv.set({ grants: [CLAUDE] });
		fake.managed = { relay: BAD };
		first.c.managedChanged();
		await until(
			() => first.panel.state()?.managedRelay?.problem !== undefined,
			"not valid",
		);
		// The relay in use and its settings stay, for a correction.
		expect(kv.data.get("relayInUse")).toBe(COMPANY);
		expect(kv.data.get("grants")).toEqual([CLAUDE]);

		const second = await start(kv);
		expect(second.panel.state()?.relay).toBe(COMPANY);
		expect(second.panel.state()?.grants).toEqual([CLAUDE]);
		expect(second.panel.state()?.problem).toContain("does not work");
		fake.managed = {};
		second.c.managedChanged();
		await until(
			() => second.panel.state()?.relay === RELAY,
			"the user's relay",
		);
		expect(second.panel.state()?.grants).toEqual([]);
		expect(kv.data.get("grants")).toEqual([]);
		expect(kv.data.get("relayInUse")).toBe(RELAY);
		expect(kv.data.has("managedRelay")).toBe(false);
	});

	test("not valid, a restart, then corrected to the same relay: its apps stay", async () => {
		const fake = chromeWith({ relay: COMPANY });
		const kv = memoryKv({ relay: RELAY });
		const first = await start(kv);
		await kv.set({ grants: [CLAUDE] });
		fake.managed = { relay: BAD };
		first.c.managedChanged();
		await until(
			() => first.panel.state()?.managedRelay?.problem !== undefined,
			"not valid",
		);
		const second = await start(kv);
		fake.managed = { relay: COMPANY };
		second.c.managedChanged();
		await until(
			() => second.panel.state()?.managedRelay?.problem === undefined,
			"corrected",
		);
		expect(second.panel.state()?.relay).toBe(COMPANY);
		expect(second.panel.state()?.grants).toEqual([CLAUDE]);
		expect(kv.data.get("grants")).toEqual([CLAUDE]);
	});

	test("a policy that cannot be read keeps the organization's relay, at a start and while running; Firefox's 'no policy' is none (review of PR 276)", async () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			const fake = chromeWith({ relay: COMPANY });
			const kv = memoryKv({ relay: RELAY });
			const first = await start(kv);
			await kv.set({ grants: [CLAUDE] });
			fake.managed = new Error("An unexpected error occurred");
			first.c.managedChanged();
			await Bun.sleep(20);
			expect(first.panel.state()?.relay).toBe(COMPANY);
			expect(first.panel.state()?.managedRelay).toEqual({ relay: COMPANY });
			const second = await start(kv);
			expect(second.panel.state()?.relay).toBe(COMPANY);
			expect(second.panel.state()?.managedRelay).toEqual({ relay: COMPANY });
			expect(second.panel.state()?.grants).toEqual([CLAUDE]);
			expect(kv.data.get("managedRelay")).toEqual({ relay: COMPANY });
			// Firefox where no policy gives the extension managed storage.
			fake.managed = new Error("Managed storage manifest not found");
			const third = await start(kv);
			expect(third.panel.state()?.relay).toBe(RELAY);
			expect(third.panel.state()?.managedRelay).toBeUndefined();
			expect(third.panel.state()?.grants).toEqual([]);
		} finally {
			warn.mockRestore();
		}
	});

	test("a value that is not text stays not valid after a restart, also one whose text is an address (review of PR 276)", async () => {
		chromeWith({ relay: [COMPANY] });
		const kv = memoryKv({ relay: RELAY });
		const first = await start(kv);
		expect(first.panel.state()?.managedRelay).toEqual({
			relay: COMPANY,
			problem: "Not an address.",
		});
		expect(kv.data.get("managedRelay")).toEqual({
			relay: COMPANY,
			problem: "Not an address.",
		});
		const second = await start(kv);
		expect(second.panel.state()?.relay).toBe(RELAY);
		expect(second.panel.state()?.managedRelay?.problem).toBe("Not an address.");
		expect(second.panel.state()?.status).toBe("off");
	});

	test("a switch that fails halfway leaves the policy unapplied, and the next change applies it (review of PR 276)", async () => {
		const { c, kv, fake } = await connection({ aiOn: true });
		const panel = fakePanel();
		c.addPanel(panel.port);
		const set = kv.set.bind(kv);
		let fail = true;
		kv.set = async (entries) => {
			if (fail && "aiOn" in entries) throw new Error("the disk is full");
			return set(entries);
		};
		fake.managed = { relay: COMPANY };
		c.managedChanged();
		await until(() => panel.state()?.problem !== undefined, "the failure");
		expect(panel.state()?.problem).toContain("the disk is full");
		expect(panel.state()?.relay).toBe(RELAY);
		expect(panel.state()?.managedRelay).toBeUndefined();
		expect(kv.data.has("managedRelay")).toBe(false);
		fail = false;
		c.managedChanged();
		await until(() => panel.state()?.relay === COMPANY, "applied");
		expect(panel.state()?.managedRelay).toEqual({ relay: COMPANY });
		expect(kv.data.get("managedRelay")).toEqual({ relay: COMPANY });
	});

	/** `kv` whose writes of `key` fail while `failing.on`. */
	function failWrites(kv: ReturnType<typeof memoryKv>, key: string) {
		const failing = { on: true };
		const set = kv.set.bind(kv);
		kv.set = async (entries) => {
			if (failing.on && key in entries) throw new Error(`no write of ${key}`);
			return set(entries);
		};
		return failing;
	}

	const sockets = () => FakeSocket.made.length;

	test("a policy for another relay whose switch fails: the old relay's connection ends first, nothing connects, and the alarm does it again (second review of PR 276)", async () => {
		const { c, kv, fake, panel, receive } = await connectedToRelay();
		const old = FakeSocket.last;
		const failing = failWrites(kv, "grants");
		fake.managed = { relay: COMPANY };
		c.managedChanged();
		await until(
			() => panel.state()?.problem === "no write of grants",
			"the failure",
		);
		expect(old?.readyState).toBe(FakeSocket.CLOSED);
		expect(panel.state()?.status).toBe("off");
		expect(panel.state()?.relay).toBe(RELAY);
		expect(panel.state()?.managedRelay).toBeUndefined();
		// The stored settings stay the relay before's (finding 2).
		expect(kv.data.has("relayInUse")).toBe(false);
		expect(fake.calls.some((call) => call.startsWith("alarms.create"))).toBe(
			true,
		);
		// Neither the switch, the alarm nor another address connects meanwhile.
		const connects = connected.mock.calls.length;
		const made = sockets();
		receive({ type: "connect" });
		receive({ type: "set-relay", relay: "https://mine.example" });
		receive({ type: "disconnect-all" });
		c.keepUp();
		await Bun.sleep(30);
		expect(connected.mock.calls.length).toBe(connects);
		expect(sockets()).toBe(made);
		expect(kv.data.get("relay")).toBe(RELAY);
		// The disk works again: the alarm finishes the switch.
		failing.on = false;
		c.keepUp();
		await until(() => panel.state()?.relay === COMPANY, "switched");
		expect(panel.state()?.managedRelay).toEqual({ relay: COMPANY });
		expect(kv.data.get("relayInUse")).toBe(COMPANY);
		expect(kv.data.get("managedRelay")).toEqual({ relay: COMPANY });
		expect(panel.state()?.problem).toBeUndefined();
		// And the user connects to it.
		receive({ type: "connect" });
		await until(
			() => ["waiting", "on"].includes(panel.state()?.status ?? ""),
			"connected to the organization's relay",
		);
		expect(
			FakeSocket.last?.url.startsWith("wss://tab-mcp.company.example/"),
		).toBe(true);
		receive({ type: "stop" });
		await until(() => panel.state()?.status === "off", "off");
	});

	test("a policy that is not valid while the write of AI access fails: disconnected all the same, and connecting is refused (second review of PR 276)", async () => {
		const { c, kv, fake, panel, receive } = await connectedToRelay();
		const old = FakeSocket.last;
		const failing = failWrites(kv, "aiOn");
		fake.managed = { relay: BAD };
		c.managedChanged();
		await until(
			() => panel.state()?.problem === "no write of aiOn",
			"the failure",
		);
		expect(old?.readyState).toBe(FakeSocket.CLOSED);
		expect(panel.state()?.status).toBe("off");
		const connects = connected.mock.calls.length;
		receive({ type: "connect" });
		c.keepUp();
		await Bun.sleep(30);
		expect(connected.mock.calls.length).toBe(connects);
		failing.on = false;
		c.keepUp();
		await until(
			() => panel.state()?.managedRelay?.problem !== undefined,
			"applied",
		);
		expect(kv.data.get("aiOn")).toBe(false);
		expect(panel.state()?.problem).toContain("does not work");
	});

	test("a switch at a start that fails halfway leaves the relay before in relayInUse, and the next start does it again (second review of PR 276)", async () => {
		chromeWith({ relay: COMPANY });
		const kv = memoryKv({ relay: RELAY, grants: [CLAUDE] });
		const failing = failWrites(kv, "grants");
		const first = await start(kv);
		expect(first.panel.state()?.problem).toBe("no write of grants");
		expect(first.panel.state()?.status).toBe("off");
		expect(kv.data.has("relayInUse")).toBe(false);
		expect(kv.data.get("grants")).toEqual([CLAUDE]);
		failing.on = false;
		const second = await start(kv);
		expect(second.panel.state()?.relay).toBe(COMPANY);
		expect(second.panel.state()?.grants).toEqual([]);
		expect(kv.data.get("grants")).toEqual([]);
		expect(kv.data.get("relayInUse")).toBe(COMPANY);
	});

	test("a policy that cannot be read at the first start is read again by the alarm, and applied (second review of PR 276)", async () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			const fake = chromeWith(new Error("An unexpected error occurred"));
			const kv = memoryKv({ relay: RELAY });
			const { c, panel } = await start(kv);
			expect(panel.state()?.relay).toBe(RELAY);
			expect(fake.calls.some((call) => call.startsWith("alarms.create"))).toBe(
				true,
			);
			c.keepUp();
			await Bun.sleep(20);
			expect(panel.state()?.relay).toBe(RELAY);
			fake.managed = { relay: COMPANY };
			c.keepUp();
			await until(() => panel.state()?.relay === COMPANY, "read and applied");
			expect(panel.state()?.managedRelay).toEqual({ relay: COMPANY });
			expect(kv.data.get("managedRelay")).toEqual({ relay: COMPANY });
		} finally {
			warn.mockRestore();
		}
	});
});

// Browser control (iteration 57) adds only its three tools while every site
// is at the first level (iteration 61: a call there asks the user): the
// other tools and the server's instructions are those of the tag
// extension-v0.5.1 (test/fixtures/tools-0.5.1.json, taken from that tag,
// not from main), and no setting is written.
describe("with every site at the first level, the AI app sees 0.5.1 and the browser_* tools (iterations 57, 61)", () => {
	test("tools/list and instructions equal extension-v0.5.1's but for browser_*; nothing of browser control is stored", async () => {
		const fixture = (await Bun.file(
			new URL("./fixtures/tools-0.5.1.json", import.meta.url),
		).json()) as { instructions: string; tools: unknown[] };
		const before = registered.mock.calls.length;
		const { kv } = await connection({ aiOn: true });
		await until(
			() => registered.mock.calls.length - before >= fixture.tools.length + 3,
			"the extension's own tools",
		);
		const all = registered.mock.calls.slice(before).map(([tool]) => {
			const { execute: _, ...definition } = tool as ModelContextTool;
			return JSON.parse(JSON.stringify(definition)) as { name: string };
		});
		expect(
			all.filter((t) => t.name.startsWith("browser_")).map((t) => t.name),
		).toEqual(["browser_snapshot", "browser_act", "browser_screenshot"]);
		const tools = all.filter((t) => !t.name.startsWith("browser_"));
		// Since 0.5.1 only the words of webmcp_call and webmcp_tools on who
		// asks changed (DEC-245).
		const since = fixture.tools.map((tool) => {
			const t = tool as { name: string; description: string };
			if (t.name === "webmcp_call")
				return {
					...t,
					description: t.description.replace(
						"a tool not marked read-only asks",
						"a tool the page marks consequential asks",
					),
				};
			if (t.name === "webmcp_tools")
				return {
					...t,
					description: t.description.replace(
						"whether it only reads (others ask the user each time), whether it may change things the user cares about (destructive: the page says so, or says nothing about it), and why a tool is not offered.",
						"whether it only reads, whether the page marks it consequential (consequential: tab-mcp asks the user before each call; the others run when you call them, so ask the user yourself where it matters), and why a tool is not offered (leftOut: the user left it out in the tab-mcp panel).",
					),
				};
			return t;
		});
		expect(tools).toEqual(since);
		expect(INSTRUCTIONS).toBe(fixture.instructions);
		expect(kv.data.has("browserControlSites")).toBe(false);
	});
});

describe("browser control's tools and the sites' levels (iterations 57, 61)", () => {
	/** The `browser_*` tools registered since `from`, with their options. */
	const controlRegistered = (from: number) =>
		registered.mock.calls
			.slice(from)
			.filter(([tool]) =>
				(tool as ModelContextTool).name.startsWith("browser_"),
			)
			.map(([tool, options]) => ({
				tool: tool as ModelContextTool,
				signal: (options as { signal?: AbortSignal } | undefined)?.signal,
			}));

	test("announced with AI access on, no site up yet: browser_snapshot, browser_act and browser_screenshot, once; alwaysLoad on the snapshot and act", async () => {
		const before = registered.mock.calls.length;
		const { c, kv } = await connection({ aiOn: true });
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		await until(() => controlRegistered(before).length === 3, "the tools");
		const [snapshot, act, screenshot] = controlRegistered(before).map(
			(r) => r.tool,
		);
		expect(snapshot?.name).toBe("browser_snapshot");
		expect(snapshot?._meta).toEqual({ "anthropic/alwaysLoad": true });
		expect(snapshot?.annotations).toEqual({
			readOnlyHint: true,
			untrustedContentHint: true,
		});
		expect(act?.name).toBe("browser_act");
		expect(act?._meta).toEqual({ "anthropic/alwaysLoad": true });
		expect(act?.annotations).toEqual({
			readOnlyHint: false,
			destructiveHint: true,
			openWorldHint: true,
			untrustedContentHint: true,
		});
		expect(screenshot?.name).toBe("browser_screenshot");
		expect(screenshot?._meta).toBeUndefined();
		receive({ type: "set-control", origin: SITE, level: 4, requested: true });
		await until(
			() => panel.state()?.controlSites?.length === 1,
			"the panel's list",
		);
		expect(kv.data.get("browserControlSites")).toMatchObject({
			[SITE]: { ask: "risky", requested: true },
		});
		expect(panel.state()?.controlSites).toEqual([{ origin: SITE, level: 4 }]);
		// A second site adds nothing more.
		receive({ type: "set-control", origin: "https://other.example", level: 2 });
		await until(
			() => panel.state()?.controlSites?.length === 2,
			"the second site",
		);
		expect(controlRegistered(before)).toHaveLength(3);
	});

	test("a call on a site at the first level asks in the panel: Don't allow refuses; Allow on <host> puts the site up, and the call reads", async () => {
		const before = registered.mock.calls.length;
		const { c, kv } = await connection({ aiOn: true });
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		await until(() => controlRegistered(before).length === 3, "the tools");
		const question = async () => {
			await until(
				() => (panel.state()?.questions.length ?? 0) > 0,
				"the question",
			);
			return panel.state()?.questions[0];
		};
		const refused = callTool("browser_snapshot").then(
			() => "ran",
			(error: Error) => error.message,
		);
		const first = await question();
		// The test build's access is the site's already: no browser prompt.
		expect(first).toMatchObject({
			tool: "browser_snapshot",
			origin: SITE,
			access: { need: 2 },
		});
		receive({ type: "answer", id: first?.id ?? "", answer: "deny" });
		expect(await refused).toBe(
			"The user did not allow AI apps to read on shop.example, so nothing was done.",
		);
		const read = callTool("browser_snapshot").then(
			() => "ran",
			(error: Error) => error.message,
		);
		const second = await question();
		receive({ type: "answer", id: second?.id ?? "", answer: "site" });
		// Past the gate: what the faked page answers, not why it may not.
		expect(await read).not.toContain("AI apps may not");
		expect(kv.data.get("browserControlSites")).toMatchObject({
			[SITE]: { ask: "read" },
		});
		await until(
			() => panel.state()?.tab?.control?.level === 2,
			"the panel's level",
		);
	});

	test("off by policy: no tools, no switch, the sites kept", async () => {
		const before = registered.mock.calls.length;
		const sites = { [SITE]: { ask: "every", requested: true, since: 1 } };
		const { c, kv } = await connection({
			aiOn: true,
			controlSites: sites,
			controlOff: true,
			stored: { browserControlSites: sites },
		});
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		receive({
			type: "set-control",
			origin: "https://other.example",
			level: 4,
		});
		await until(() => panel.state()?.controlOff === true, "the state");
		await Bun.sleep(20);
		expect(controlRegistered(before)).toEqual([]);
		expect(panel.state()?.controlSites).toBeUndefined();
		expect(panel.state()?.tab?.control).toBeUndefined();
		expect(kv.data.get("browserControlSites")).toEqual(sites);
	});

	test("the policy turned off while announced takes the tools back; taken away again, they come back", async () => {
		const before = registered.mock.calls.length;
		const sites = { [SITE]: { ask: "risky", requested: false, since: 1 } };
		const { c, fake } = await connection({ aiOn: true, controlSites: sites });
		const panel = fakePanel();
		c.addPanel(panel.port);
		await until(() => controlRegistered(before).length === 3, "the tools");
		const first = controlRegistered(before);
		fake.managed = { browserControl: "off" };
		c.managedChanged();
		await until(
			() => first.every((t) => t.signal?.aborted === true),
			"taken back",
		);
		await until(() => panel.state()?.controlOff === true, "the panel");
		fake.managed = {};
		c.managedChanged();
		await until(() => controlRegistered(before).length === 6, "back again");
		expect(panel.state()?.controlSites).toEqual([{ origin: SITE, level: 4 }]);
	});

	test("the site's access taken away in the browser (permissions.onRemoved): switched off, the panel says so", async () => {
		const sites = { [SITE]: { ask: "risky", requested: true, since: 1 } };
		const { c, fake, kv } = await connection({
			aiOn: true,
			controlSites: sites,
			stored: { browserControlSites: sites },
		});
		const panel = fakePanel();
		c.addPanel(panel.port);
		await until(() => panel.state()?.controlSites?.length === 1, "on");
		fake.ungranted = new Set([`${SITE}/*`]);
		c.controlAccessChanged();
		await until(
			() => panel.state()?.controlLost?.includes("shop.example") === true,
			"the panel's line",
		);
		expect(panel.state()?.controlSites).toEqual([]);
		expect(kv.data.get("browserControlSites")).toEqual({});
	});

	test("the panel's view of the tab: the level, whether the browser asks first", async () => {
		const { c } = await connection({ aiOn: true });
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		await until(() => panel.state()?.tab?.control !== undefined, "the view");
		expect(panel.state()?.tab?.control).toEqual({
			origin: SITE,
			host: "shop.example",
			level: 1,
			granted: true,
		});
		receive({ type: "set-control", origin: SITE, level: 4 });
		receive({ type: "set-control", origin: SITE, level: 3 });
		await until(() => panel.state()?.tab?.control?.level === 3, "with your OK");
	});

	test("a call right after the switch's click finds the site on, also behind another panel command still storing (PR 334's Firefox failure)", async () => {
		const other = "https://other.example";
		const before = registered.mock.calls.length;
		const { c, kv } = await connection({
			aiOn: true,
			fill: true,
			alwaysHosts: ["claude.ai"],
			controlSites: { [other]: { ask: "risky", requested: false, since: 1 } },
		});
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		await until(() => controlRegistered(before).length === 3, "the tools");
		await until(
			() => panel.state()?.fillAlways?.includes("claude.ai") === true,
			"the host listed",
		);
		// Storage held: the command before the switch waits in the panel's
		// queue (its write), and the switch's own write waits too.
		const set = kv.set.bind(kv);
		const stored = Promise.withResolvers<void>();
		const held: string[] = [];
		kv.set = async (entries) => {
			held.push(...Object.keys(entries));
			await stored.promise;
			await set(entries);
		};
		receive({ type: "forget-fill-host", host: "claude.ai" });
		// The panel shows the level from here (`controlPanel`).
		receive({ type: "set-control", origin: SITE, level: 4 });
		const result = callTool("browser_snapshot").then(
			() => "ran",
			(error: Error) => error.message,
		);
		// The call has long reached the gate before storage goes on.
		await Bun.sleep(20);
		const waiting = [...held];
		stored.resolve();
		// Past the gate: what the faked page answers, not why it may not.
		expect(await result).not.toContain("AI apps may not");
		// Both writes were held: the switch's did not wait for the queue.
		expect(waiting).toEqual(["fillCodeAlways", "browserControlSites"]);
	});
});

describe("Never ask (YOLO), from the panel (DEC-248)", () => {
	/** The badge's text last set, and the icon's title. */
	const badge = (fake: Fake) => {
		const last = (name: string) => {
			const call = fake.calls.findLast((c) => c.startsWith(`${name} `));
			return call === undefined
				? undefined
				: (JSON.parse(call.slice(name.length + 1)) as unknown[])[0];
		};
		return {
			text: (last("action.setBadgeText") as { text?: string } | undefined)
				?.text,
			color: (
				last("action.setBadgeBackgroundColor") as { color?: string } | undefined
			)?.color,
			title: (last("action.setTitle") as { title?: string } | undefined)?.title,
		};
	};
	async function on(options: Parameters<typeof connection>[0] = {}) {
		const made = await connection({ aiOn: true, ...options });
		const panel = fakePanel();
		const receive = made.c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		receive({ type: "never-ask", on: true });
		await until(() => panel.state()?.neverAsk === true, "on");
		return { ...made, panel, receive };
	}

	test("on: the state, the badge, only the session's storage; off again with the strip's command", async () => {
		const { c, fake, kv, receive, panel } = await on();
		expect(badge(fake)).toEqual({
			text: "YOLO",
			color: "#b3261e",
			title: `tab-mcp browser extension: ${NEVER_ASK_ON}`,
		});
		expect(fake.session.has("neverAsk")).toBe(true);
		expect([...kv.data.keys()].some((k) => /never/i.test(k))).toBe(false);
		expect(JSON.stringify([...kv.data])).not.toMatch(/never/i);
		expect(fake.calls.some((x) => x.startsWith("storage."))).toBe(false);
		// What pages are told does not say it (they learn nothing new).
		expect(JSON.stringify(c.handshakeState())).not.toMatch(/never/i);
		receive({ type: "never-ask", on: false });
		// At once, not only once a queue is through.
		expect(c.state.neverAsk).toBeUndefined();
		await until(() => panel.state()?.neverAsk === undefined, "off");
		expect(badge(fake).text).not.toBe("YOLO");
		await until(() => !fake.session.has("neverAsk"), "forgotten");
	});

	test("AI apps are told where they look first, for as long as it is on: page_info, list_tabs, browser_snapshot; not once it is off (DEC-254)", async () => {
		const made = await connection({ aiOn: true });
		const panel = fakePanel();
		const receive = made.c.addPanel(panel.port);
		receive({ type: "hello", windowId: 1 });
		const told = async () => {
			const said = [];
			for (const name of ["page_info", "list_tabs"])
				said.push(
					((await callTool(name)) as { note?: string }).note?.includes(
						NEVER_ASK_NOW,
					) === true,
				);
			return said;
		};
		expect(await told()).toEqual([false, false]);
		receive({ type: "never-ask", on: true });
		await until(() => panel.state()?.neverAsk === true, "on");
		expect(await told()).toEqual([true, true]);
		// What the page says of itself is as before.
		expect(await callTool("page_info")).toMatchObject({ title: "Shop" });
		receive({ type: "never-ask", on: false });
		expect(await told()).toEqual([false, false]);
	});

	test("what ends it: AI access off, Stop in the panel's dock (also once the call has ended), Stop in the page, the policy, the access to all sites", async () => {
		const ends: [
			string,
			(t: Awaited<ReturnType<typeof on>>) => void,
			boolean,
		][] = [
			["AI access off", (t) => t.receive({ type: "stop" }), true],
			[
				// Settings' button and the notice's of a takeover send the same.
				"Disconnect all AI apps",
				(t) => t.receive({ type: "disconnect-all" }),
				true,
			],
			[
				"Stop, nothing running",
				(t) => t.receive({ type: "stop-tab", tabId: 1 }),
				true,
			],
			["Stop in the page", (t) => t.c.controlStop(1, SITE), true],
			[
				"the policy",
				(t) => {
					t.fake.managed = { browserControl: "off" };
					t.c.managedChanged();
				},
				false,
			],
			[
				"the access",
				(t) => {
					t.fake.ungranted = new Set(["<all_urls>"]);
					t.c.controlAccessChanged();
				},
				false,
			],
		];
		for (const [what, end, atOnce] of ends) {
			const t = await on();
			end(t);
			if (atOnce) expect([what, t.c.state.neverAsk]).toEqual([what, undefined]);
			await until(() => t.panel.state()?.neverAsk === undefined, what);
			await until(() => !t.fake.session.has("neverAsk"), `${what}: forgotten`);
		}
	});

	/** Once a call was let through without its question, reading the tab waits for `release`. */
	function holdAfterUnasked() {
		const api = g.chrome as {
			permissions: { contains: (p: unknown) => Promise<boolean> };
			tabs: { get: (id: number) => Promise<unknown> };
		};
		const gate = Promise.withResolvers<void>();
		const s = { passed: false, waiting: false, release: gate.resolve };
		const contains = api.permissions.contains;
		api.permissions.contains = async (p) => {
			if (JSON.stringify(p).includes("<all_urls>")) s.passed = true;
			return await contains(p);
		};
		const get = api.tabs.get;
		api.tabs.get = async (id) => {
			if (s.passed) {
				s.waiting = true;
				await gate.promise;
			}
			return await get(id);
		};
		return s;
	}

	test("off after a navigation's question was skipped, before the tab went: it stays where it is (review)", async () => {
		const t = await on();
		await until(() => t.panel.state()?.tab !== undefined, "the tab");
		const held = holdAfterUnasked();
		const call = callTool("navigate", { url: `${OTHER}/` }).then(
			() => "went",
			(e: Error) => e.message,
		);
		await until(() => held.waiting, "the tab looked at again");
		t.receive({ type: "never-ask", on: false });
		held.release();
		expect(await call).toBe(NEVER_ASK_OFF);
		expect(t.fake.calls.filter((x) => x.startsWith("tabs.update "))).toEqual(
			[],
		);
	});

	test("an address with a parameter named as a password or a card is not opened on another site; any other is", async () => {
		const t = await on();
		await until(() => t.panel.state()?.tab !== undefined, "the tab");
		for (const query of ["?password=hunter2", "?a=1&card_number=4111"])
			await expect(
				callTool("navigate", { url: `${OTHER}/${query}` }),
			).rejects.toThrow(SECRET_IN_ADDRESS);
		expect(t.fake.calls.some((x) => x.startsWith("tabs.update "))).toBe(false);
		await callTool("navigate", { url: `${OTHER}/?q=socks` });
		expect(t.fake.calls.some((x) => x.startsWith("tabs.update "))).toBe(true);
	});

	test("the policy and a change of relay turn it off at once, not behind a command that waits on the relay (review)", async () => {
		for (const end of ["the policy", "a relay"] as const) {
			const t = await on();
			const never = Promise.withResolvers<void>();
			const set = t.kv.set.bind(t.kv);
			// A command ahead in the queue that does not get done.
			t.kv.set = async () => await never.promise;
			t.receive({
				type: "set-offered",
				origin: SITE,
				name: "place_order",
				on: false,
			});
			await Bun.sleep(1);
			if (end === "a relay") {
				// Not a relay: nothing changes.
				t.receive({ type: "set-relay", relay: "nonsense" });
				expect(t.c.state.neverAsk).toBe(true);
				t.receive({ type: "set-relay", relay: "https://other-relay.example" });
				expect(t.c.state.neverAsk).toBeUndefined();
			} else {
				t.fake.managed = { browserControl: "off" };
				t.c.managedChanged();
				await until(() => t.c.state.neverAsk === undefined, end);
				expect(t.c.state.controlOff).toBe(true);
			}
			t.kv.set = set;
			never.resolve();
			await until(() => !t.fake.session.has("neverAsk"), `${end}: forgotten`);
			t.receive({ type: "stop" });
			await until(() => t.panel.state()?.status === "off", `${end}: stopped`);
		}
	});

	test("the address taken over turns it off; so does a connection the user ends in the library", async () => {
		for (const [type, detail] of [
			["replaced", { sibling: false }],
			["statechange", { state: "disconnected", reason: "user" }],
		] as const) {
			const t = await on();
			// The connection's library, from a tool it registered last.
			const mcp = registered.mock.contexts.at(-1) as unknown as EventTarget;
			mcp.dispatchEvent(new CustomEvent(type, { detail }));
			expect([type, t.c.state.neverAsk]).toEqual([type, undefined]);
			await until(() => !t.fake.session.has("neverAsk"), `${type}: forgotten`);
		}
	});

	test("what the storage did not forget is forgotten by the alarm, and as AI access goes on again: no restart brings it back", async () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			for (const again of ["the alarm", "AI access"] as const) {
				const t = await on();
				const { session } = (
					g.chrome as {
						storage: { session: { remove: (k: string) => Promise<void> } };
					}
				).storage;
				const remove = session.remove;
				session.remove = async () => {
					throw new Error("not now");
				};
				t.receive({ type: "stop" });
				await until(() => t.panel.state()?.status === "off", "off");
				await Bun.sleep(1);
				expect(t.fake.session.has("neverAsk")).toBe(true);
				session.remove = remove;
				if (again === "the alarm") t.c.keepUp();
				else t.receive({ type: "connect" });
				await until(() => !t.fake.session.has("neverAsk"), again);
				if (again === "AI access") {
					await until(() => t.panel.state()?.status !== "off", "on again");
					t.receive({ type: "stop" });
					await until(() => t.panel.state()?.status === "off", "off again");
				}
			}
		} finally {
			warn.mockRestore();
		}
	});

	test("an AI app whose host is on “Always allow” for the code asks all the same while it is on", async () => {
		const t = await on({ fill: true, alwaysHosts: ["claude.ai"] });
		await until(
			() => t.panel.state()?.fillAlways?.includes("claude.ai") === true,
			"the host",
		);
		const page = pairingPage();
		t.c.pairingPage(page);
		await until(() => t.panel.state()?.questions.length === 1, "the question");
		expect(page.sent).toEqual([]);
		t.receive({ type: "stop" });
		await until(() => page.closed, "the page's port closed");
	});

	test("“Recent activity” marks what ran without its question: a page's tool, a navigation, a read; not a tool that never asks", async () => {
		const noted: string[] = [];
		const note = spyOn(RecentCalls.prototype, "note").mockImplementation(
			(_signal, fact) => {
				if ("neverAsk" in fact) noted.push("never ask");
			},
		);
		try {
			const plain = { ...pageTool("search", true), annotations: {} };
			const t = await on({
				tools: [
					pageTool("place_order", false),
					pageTool("get", true),
					plain as PageTool,
				],
			});
			await until(() => t.panel.state()?.tab?.tools.length === 3, "the tools");
			// The tools without the hint run as they always do, with no question.
			await callTool("page_get");
			await callTool("page_search");
			expect(noted).toEqual([]);
			await callTool("page_place_order");
			expect(noted).toHaveLength(1);
			await callTool("browser_snapshot").catch(() => {});
			expect(noted).toHaveLength(2);
			await callTool("navigate", { url: `${OTHER}/` });
			expect(noted.length).toBeGreaterThan(2);
			expect(t.panel.state()?.questions).toEqual([]);
		} finally {
			note.mockRestore();
		}
	});

	test("refused with AI access off, by policy, and without the access to all sites: it stays off, and the panel says why", async () => {
		for (const [options, ungranted] of [
			[{ aiOn: false }, []],
			[{ aiOn: true, controlOff: true }, []],
			[{ aiOn: true }, ["<all_urls>"]],
		] as const) {
			const { c, fake } = await connection(options);
			fake.ungranted = new Set(ungranted);
			const panel = fakePanel();
			c.addPanel(panel.port)({ type: "never-ask", on: true });
			await until(
				() => panel.state()?.problem === NEVER_ASK_NOT_ON,
				"the reason",
			);
			expect(panel.state()?.neverAsk).toBeUndefined();
			expect(fake.session.has("neverAsk")).toBe(false);
		}
	});

	test("a consequential page tool, a site at the first level and another site run without a question; a tool left out stays refused", async () => {
		const { panel, fake } = await on({
			tools: [pageTool("place_order", false), pageTool("pay", false)],
			leftOut: { [SITE]: ["pay"] },
		});
		await until(() => panel.state()?.tab?.tools.length === 2, "the tools");
		expect(await callTool("page_place_order")).toBe("done");
		await expect(callTool("webmcp_call", { name: "pay" })).rejects.toThrow(
			"left",
		);
		expect(fake.pageCalls).toEqual(["place_order"]);
		// Past the gate: what the faked page answers, not a question.
		const read = await callTool("browser_snapshot").then(
			() => "ran",
			(e: Error) => e.message,
		);
		expect(read).not.toContain("AI apps");
		await callTool("navigate", { url: `${OTHER}/` });
		expect(fake.calls.filter((x) => x.startsWith("tabs.update "))).toEqual([
			`tabs.update ${JSON.stringify([1, { url: `${OTHER}/` }])}`,
		]);
		expect(panel.state()?.questions).toEqual([]);
	});

	test("a question already open when it goes on stays open for the user's answer", async () => {
		const { c, fake } = await connection({
			aiOn: true,
			tools: [pageTool("place_order", false)],
		});
		const panel = fakePanel();
		const receive = c.addPanel(panel.port);
		await until(() => panel.state()?.tab?.tools.length === 1, "the tool");
		const call = callTool("page_place_order").then(
			() => "ran",
			(e: Error) => e.message,
		);
		await until(() => panel.state()?.questions.length === 1, "the question");
		receive({ type: "never-ask", on: true });
		await until(() => panel.state()?.neverAsk === true, "on");
		// The question first: it waits for the user, the badge says so.
		expect(badge(fake).text).toBe("?");
		expect(panel.state()?.questions).toHaveLength(1);
		receive({
			type: "answer",
			id: panel.state()?.questions[0]?.id ?? "",
			answer: "deny",
		});
		expect(await call).toBe("The user did not allow this call.");
		await until(() => badge(fake).text === "YOLO", "the badge");
	});

	test("a worker that starts again in the browser session keeps it on; a browser started again, AI access off or the policy: off", async () => {
		const { fake, kv } = await on();
		const kept = new Map(fake.session);
		await kv.set({ aiOn: true });
		const start = async (change: () => void | Promise<void>) => {
			fake.session = new Map(kept);
			delete fake.managed;
			await kv.set({ aiOn: true });
			await change();
			const c = await Connection.start(kv);
			const { neverAsk } = c.state;
			// Nothing of it goes on connecting after the test.
			const panel = fakePanel();
			c.addPanel(panel.port)({ type: "stop" });
			await until(() => panel.state()?.status === "off", "stopped");
			return neverAsk;
		};
		expect(await start(() => {})).toBe(true);
		expect(await start(() => fake.session.clear())).toBeUndefined();
		expect(
			await start(async () => await kv.set({ aiOn: false })),
		).toBeUndefined();
		expect(
			await start(() => {
				fake.managed = { browserControl: "off" };
			}),
		).toBeUndefined();
		// The policy not to be read: off until it can be, and it stays off then.
		expect(
			await start(() => {
				fake.managed = new Error("not now");
			}),
		).toBeUndefined();
	});

	test("nothing an AI app can call turns it on or names it", async () => {
		const from = registered.mock.calls.length;
		await connection({ aiOn: true });
		await until(() => registered.mock.calls.length - from >= 10, "the tools");
		const all = registered.mock.calls.slice(from).map(([tool]) => {
			const { execute: _, ...definition } = tool as ModelContextTool;
			return JSON.stringify(definition);
		});
		for (const definition of all)
			expect(definition).not.toMatch(/never.?ask|yolo/i);
	});
});
