/**
 * Where a call goes (iteration 53, DEC-230) without a browser: the tab in
 * front with nothing pinned (as before), a pinned tab, the `tab` argument,
 * `list_tabs` and `use_tab`, and the page's tools following the target,
 * through the extension's own tools, the bridge and the navigation tools
 * as the worker wires them.
 */

import { describe, expect, test } from "bun:test";
import type {
	ModelContextTool,
	RelayClient,
	ToolCallClient,
	ToolExecuteCallbackOptions,
} from "@ractive-ch/tab-mcp-client";
import type { PageInfo, PageTool } from "../src/messages.ts";
import { noAccess, type TargetTab } from "../src/tabs.ts";
import { PageToolBridge } from "../src/worker/bridge.ts";
import { navigationTools, type Step } from "../src/worker/navigation.ts";
import {
	NEVER_ASK_NOW,
	type NeverAskLine,
	neverAskLine,
} from "../src/worker/never-ask.ts";
import { type TabList, tabTools } from "../src/worker/tab-tools.ts";
import {
	LIST_TABS_HINT,
	memorySession,
	parseTargetSetting,
	sessionTargetStore,
	type TabName,
	type TargetSetting,
	Targets,
	tabIdOf,
	tabNameFor,
} from "../src/worker/targets.ts";
import { createTools } from "../src/worker/tools.ts";

interface FakeTab {
	id: number;
	url: string;
	title: string;
	/** The extension may read it: the browser shows it the address and title. */
	readable: boolean;
	tools: PageTool[];
	window?: "normal" | "popup";
	closed?: boolean;
}

const readOnly = (name: string): PageTool => ({
	name,
	description: `The ${name} tool.`,
	inputSchema: { type: "object" },
	annotations: { readOnlyHint: true },
});

const options = (): ToolExecuteCallbackOptions => ({
	signal: new AbortController().signal,
	client: {
		kind: "relay",
		grantId: "g",
		id: "https://client.example",
		host: "client.example",
	},
});

/**
 * Three tabs: a shop (1, in front), a docs page (2) and a bank's page the
 * extension may not read (3, its title not shown to it), each with tools of
 * its own; the targets, the bridge and the tools wired as the worker does.
 */
function world(
	setting?: TargetSetting,
	more: {
		/** The shop's tools (its `search` by default). */
		shopTools?: PageTool[];
		/** The user's answer to a question, after anything the test does then. */
		confirm?: () => Promise<void>;
		/** After a navigation step, before the tab is read again. */
		afterGo?: (tabId: number) => void;
		/** How an answer names a tab, for the AI app. */
		tabName?: (client: ToolCallClient | undefined) => Promise<TabName>;
		neverAsk?: NeverAskLine;
		/** The docs tab's address. */
		docsUrl?: string;
	} = {},
) {
	const tabs: FakeTab[] = [
		{
			id: 1,
			url: "https://shop.example/",
			title: "Shop",
			readable: true,
			tools: more.shopTools ?? [readOnly("search")],
		},
		{
			id: 2,
			url: more.docsUrl ?? "https://docs.example/a",
			title: "Docs",
			readable: true,
			tools: [readOnly("lookup")],
		},
		{
			id: 3,
			url: "https://bank.example/statement",
			title: "Secret bank statement",
			readable: false,
			tools: [readOnly("balance")],
		},
	];
	let front = 1;
	const open = (id: number) => tabs.find((t) => t.id === id && !t.closed);
	// The browser hides the address and title of a tab the extension may not read.
	const view = (t: FakeTab): TargetTab => ({
		id: t.id,
		url: t.readable ? t.url : "",
		title: t.readable ? t.title : "",
	});
	// The pin in the session's storage.
	const session = memorySession();
	if (setting?.pin !== undefined) session.data.set("pinnedTab", setting.pin);
	const frontTab = async () => {
		const t = open(front);
		if (t === undefined) throw new Error("No tab is in front.");
		return view(t);
	};
	let changes = 0;
	const targets = new Targets(
		sessionTargetStore(session),
		{
			front: frontTab,
			tab: async (id) => {
				const t = open(id);
				return t !== undefined && (t.window ?? "normal") === "normal"
					? view(t)
					: undefined;
			},
		},
		() => changes++,
	);
	const page = async (tab: TargetTab): Promise<PageInfo> => {
		const t = open(tab.id);
		if (t === undefined || !t.readable) throw noAccess(tab.url);
		return {
			url: t.url,
			title: t.title,
			webmcp: { available: true, tools: t.tools.length },
		};
	};
	const calls: { tabId: number; name: string }[] = [];
	/** The tabs whose tools were read, in order. */
	const reads: number[] = [];
	const registered = new Map<string, ModelContextTool>();
	const bridge = new PageToolBridge(
		{
			async registerTool(tool, { signal }) {
				registered.set(tool.name, tool);
				signal.addEventListener("abort", () => registered.delete(tool.name));
			},
		},
		{
			current: () => targets.forCall(),
			list: async (tab) => {
				reads.push(tab.id);
				const t = open(tab.id);
				if (t === undefined || !t.readable) throw noAccess(tab.url);
				return {
					url: t.url,
					origin: new URL(t.url).origin,
					documentId: `doc-${t.id}`,
					more: 0,
					available: true,
					tools: t.tools,
				};
			},
			call: async (tabId, target) => {
				calls.push({ tabId, name: target.name });
				return { ok: true, value: `done in ${tabId}` };
			},
			settled: async () => ({}),
		},
		{
			callIn: (id) => targets.callIn(id),
			confirm: async () => {
				if (more.confirm === undefined)
					throw new Error("The user did not allow this call.");
				await more.confirm();
			},
		},
	);
	const steps: { tabId: number; step: Step }[] = [];
	const own = [
		...createTools(
			{ current: (tab) => targets.forCall(tab), page },
			() => bridge,
			more.tabName,
		),
		...tabTools(
			targets,
			{
				tabs: async () => tabs.filter((t) => !t.closed).map(view),
				front: frontTab,
				page,
			},
			() => bridge.refresh(),
			more.tabName,
			more.neverAsk,
		),
		...navigationTools(
			{
				target: (tab) => targets.forCall(tab),
				current: (tab) => targets.forCall(tab),
				tab: async (id) => {
					const t = open(id);
					return t === undefined ? undefined : view(t);
				},
				page,
				history: async () => ({ length: 1 }),
				go: async (tabId, step) => {
					steps.push({ tabId, step });
					more.afterGo?.(tabId);
					return "complete";
				},
			},
			async () => "allow",
			() => bridge.refresh(),
		),
	];
	const call = async (name: string, args: Record<string, unknown> = {}) => {
		const tool =
			own.find((t) => t.name === name) ?? registered.get(name) ?? undefined;
		if (tool === undefined) throw new Error(`no tool ${name}`);
		return tool.execute(args, options());
	};
	return {
		tabs,
		targets,
		bridge,
		registered,
		calls,
		reads,
		steps,
		call,
		changes: () => changes,
		front: (id: number) => {
			front = id;
		},
		close: (id: number) => {
			const t = tabs.find((x) => x.id === id);
			if (t) t.closed = true;
		},
		session,
		/** The setting as the session's storage holds it. */
		stored: async () =>
			parseTargetSetting({ pin: session.data.get("pinnedTab") }),
	};
}

const pageInfo = async (w: ReturnType<typeof world>, args = {}) =>
	(await w.call("page_info", args)) as PageInfo;

/** What a tab argument that names no tab list_tabs gives answers, for tab `id`. */
const unknownTab = (id: string) =>
	`No tab ${id} is open: it was closed, or the id is not one list_tabs gave. ${LIST_TABS_HINT}`;

describe("the setting", () => {
	test("a pin only as a tab id; anything else is nothing pinned", () => {
		expect(parseTargetSetting(undefined)).toEqual({});
		expect(parseTargetSetting({ pin: 3 })).toEqual({ pin: 3 });
		expect(parseTargetSetting({ pin: "3" })).toEqual({});
		expect(parseTargetSetting({ pin: -1 })).toEqual({});
		expect(parseTargetSetting("pinned")).toEqual({});
	});

	test("a tab argument is a decimal tab id; anything else says to call list_tabs", () => {
		expect(tabIdOf("12")).toBe(12);
		for (const bad of ["", "1.5", "-1", "a:1", " 1", "1e3"])
			expect(() => tabIdOf(bad)).toThrow(LIST_TABS_HINT);
	});
});

describe("how an answer names a tab", () => {
	const group = { self: "m_one", grants: [{ grantId: "of-the-group" }] };
	const app = (grantId: string): RelayClient => ({
		kind: "relay",
		grantId,
		id: "https://client.example/app.json",
		host: "client.example",
	});

	test("with this browser's id for an app of the signed-in group, whose tab argument needs it; as it is for any other", () => {
		expect(tabNameFor(app("of-the-group"), group)(89)).toBe("m_one:89");
		// Paired with this browser alone, while it is signed in.
		expect(tabNameFor(app("paired-here"), group)(89)).toBe("89");
		expect(tabNameFor(app("of-the-group"), undefined)(89)).toBe("89");
		// Signed in, before the relay said which member this is.
		expect(tabNameFor(app("of-the-group"), { grants: group.grants })(89)).toBe(
			"89",
		);
		expect(tabNameFor(undefined, group)(89)).toBe("89");
	});

	test("webmcp_tools and use_tab answer with it; list_tabs with the browser's own id, to which the relay adds the member", async () => {
		const w = world(undefined, { tabName: async () => (id) => `m_one:${id}` });
		expect(await w.call("webmcp_tools")).toMatchObject({ tab: "m_one:1" });
		expect(await w.call("webmcp_tools", { tab: "2" })).toMatchObject({
			tab: "m_one:2",
		});
		expect(await w.call("use_tab", { tab: "2" })).toMatchObject({
			tab: "m_one:2",
		});
		expect(await w.call("list_tabs")).toMatchObject({
			tabs: [{ tab: "1" }, { tab: "2" }],
		});
	});

	test("list_tabs says that Never ask is on, but does not count as told: a group's joined list has no note, so browser_act says it still (DEC-254)", async () => {
		const line = neverAskLine({ active: async () => 1 });
		const w = world(undefined, { neverAsk: line });
		expect(((await w.call("list_tabs")) as { note: string }).note).toContain(
			NEVER_ASK_NOW,
		);
		const client = { kind: "relay", grantId: "g" } as ToolCallClient;
		expect(await line(client, "once")).toBe(NEVER_ASK_NOW);
		expect(await line(client, "once")).toBeUndefined();
	});
});

describe("nothing pinned (the default)", () => {
	test("as before: calls follow the tab in front, nothing is stored", async () => {
		const w = world();
		expect((await pageInfo(w)).title).toBe("Shop");
		w.front(2);
		expect((await pageInfo(w)).title).toBe("Docs");
		expect(w.session.data.size).toBe(0);
		// The page tools are those of the tab in front, and follow it.
		await w.bridge.refresh();
		expect([...w.registered.keys()]).toEqual(["page_lookup"]);
		w.front(1);
		await w.bridge.refresh();
		expect([...w.registered.keys()]).toEqual(["page_search"]);
		// A page tool's call runs in the tab in front and pins nothing.
		expect(await w.call("page_search")).toBe("done in 1");
		expect(await w.stored()).toEqual({});
		expect(w.changes()).toBe(0);
	});

	test("use_tab pins the tab", async () => {
		const w = world();
		const used = (await w.call("use_tab", { tab: "2" })) as Record<
			string,
			unknown
		>;
		expect(used).toMatchObject({ tab: "2", pinned: true, title: "Docs" });
		expect(await w.stored()).toEqual({ pin: 2 });
		expect(w.changes()).toBe(1);
		// Its page tools are offered by the answer.
		expect([...w.registered.keys()]).toEqual(["page_lookup"]);
		expect((await pageInfo(w)).title).toBe("Docs");
	});
});

describe("a pinned tab", () => {
	test("calls go to it; a tab switch moves nothing", async () => {
		const w = world({ pin: 1 });
		expect((await pageInfo(w)).title).toBe("Shop");
		w.front(2);
		expect((await pageInfo(w)).title).toBe("Shop");
		await w.bridge.refresh();
		expect([...w.registered.keys()]).toEqual(["page_search"]);
		expect(await w.call("page_search")).toBe("done in 1");
		expect(w.calls).toEqual([{ tabId: 1, name: "search" }]);
	});

	test("the pinned tab closed: every call fails and says to call list_tabs; nothing goes to another tab", async () => {
		const w = world({ pin: 2 });
		w.close(2);
		await expect(pageInfo(w)).rejects.toThrow(
			`The pinned tab was closed; nothing was done in another tab. ${LIST_TABS_HINT}`,
		);
		await expect(
			w.call("webmcp_call", { name: "search" }) as Promise<unknown>,
		).rejects.toThrow("The pinned tab was closed");
		await expect(
			w.call("navigate", { url: "/x" }) as Promise<unknown>,
		).rejects.toThrow("The pinned tab was closed");
		// webmcp_tools lists no tools, with the reason.
		expect(await w.call("webmcp_tools")).toMatchObject({
			tools: [],
			error: expect.stringContaining("The pinned tab was closed"),
		});
		expect(w.calls).toEqual([]);
		expect(w.steps).toEqual([]);
		// The pin stays: the next call fails the same way.
		expect(await w.stored()).toEqual({ pin: 2 });
		// A tab in another window than a normal one counts as gone too.
		const v = world({ pin: 2 });
		(v.tabs[1] as FakeTab).window = "popup";
		await expect(pageInfo(v)).rejects.toThrow("The pinned tab was closed");
	});

	test("unpinned, calls go to the tab in front again; unpinning nothing changes nothing", async () => {
		const w = world({ pin: 2 });
		await w.targets.unpin();
		expect(await w.stored()).toEqual({});
		expect(w.changes()).toBe(1);
		expect((await pageInfo(w)).title).toBe("Shop");
		await w.targets.unpin();
		expect(w.changes()).toBe(1);
	});

	test("the pin lives in the session's storage: a new browser session has nothing pinned", async () => {
		const w = world();
		await w.targets.use(1);
		expect(w.session.data.get("pinnedTab")).toBe(1);
		// The next browser session: the browser emptied the session's storage
		// (also when the extension was off at its start). A new store reads
		// it afresh.
		expect(await sessionTargetStore(memorySession()).load()).toEqual({});
		await w.targets.unpin();
		expect(w.session.data.has("pinnedTab")).toBe(false);
	});

	test("a page tool offered from a tab that is no longer the pinned one does not run", async () => {
		const w = world({ pin: 1 });
		await w.bridge.refresh();
		const search = w.registered.get("page_search");
		await w.targets.use(2);
		await expect(
			Promise.resolve(search?.execute({}, options())),
		).rejects.toThrow("AI apps work in another tab now");
		expect(w.calls).toEqual([]);
	});
});

describe("the tab argument", () => {
	test("wins over the pin and leaves it as it is", async () => {
		const w = world({ pin: 1 });
		expect((await pageInfo(w, { tab: "2" })).title).toBe("Docs");
		expect(await w.stored()).toEqual({ pin: 1 });
		const f = world();
		expect((await pageInfo(f, { tab: "2" })).title).toBe("Docs");
		expect(await f.stored()).toEqual({});
	});

	test("a tab named that is the offered one stays the call's tab: another tab in front during the question does not stop it", async () => {
		const buy: PageTool = {
			name: "buy",
			description: "Buys.",
			inputSchema: { type: "object" },
			annotations: { consequentialHint: true },
		};
		let w: ReturnType<typeof world>;
		w = world(undefined, {
			shopTools: [buy],
			// The user switches to the docs tab while asked; its tools are read.
			confirm: async () => {
				w.front(2);
				await w.bridge.refresh();
			},
		});
		await w.bridge.refresh();
		expect([...w.registered.keys()]).toEqual(["page_buy"]);
		expect(await w.call("webmcp_call", { name: "buy", tab: "1" })).toBe(
			"done in 1",
		);
		expect(w.calls).toEqual([{ tabId: 1, name: "buy" }]);
		// Without tab the call is for the tab in front, which changed: it
		// does not run, as before.
		w.front(1);
		await w.bridge.refresh();
		await expect(
			w.call("webmcp_call", { name: "buy" }) as Promise<unknown>,
		).rejects.toThrow("changed while the user was asked");
		expect(w.calls).toHaveLength(1);
	});

	test("webmcp_tools and webmcp_call reach another tab's tools, without its page_<name> tool and without reading the target's tools again; the page tools offered stay the target's", async () => {
		const w = world({ pin: 1 });
		await w.bridge.refresh();
		expect([...w.registered.keys()]).toEqual(["page_search"]);
		w.reads.length = 0;
		const listed = (await w.call("webmcp_tools", { tab: "2" })) as {
			tab: string;
			tools: { name: string; tool?: string }[];
		};
		// The tab as list_tabs names it and tab takes it: a string.
		expect(listed.tab).toBe("2");
		expect(listed).not.toHaveProperty("tabId");
		// page_lookup would be the target's tool (it is not even offered):
		// another tab's tools are named for webmcp_call alone.
		expect(listed.tools.map((t) => [t.name, t.tool])).toEqual([
			["lookup", undefined],
		]);
		expect(await w.call("webmcp_call", { name: "lookup", tab: "2" })).toBe(
			"done in 2",
		);
		// Only tab 2 was read: the target's tools not again (DEC-177).
		expect(w.reads).toEqual([2, 2]);
		expect(await w.call("webmcp_tools")).toMatchObject({ tab: "1" });
		expect(w.reads).toEqual([2, 2, 1]);
		// The target named by its id: its tools as offered, read again.
		const own = (await w.call("webmcp_tools", { tab: "1" })) as {
			tools: { tool?: string }[];
		};
		expect(own.tools.map((t) => t.tool)).toEqual(["page_search"]);
		expect(w.reads).toEqual([2, 2, 1, 1]);
		expect(w.calls).toEqual([{ tabId: 2, name: "lookup" }]);
		// Not offered, and the target's own still are.
		expect([...w.registered.keys()]).toEqual(["page_search"]);
		// The other tab's tool is not the target's.
		await expect(
			w.call("webmcp_call", { name: "lookup" }) as Promise<unknown>,
		).rejects.toThrow("offers no tool lookup");
		await expect(
			w.call("webmcp_call", { name: "search", tab: "2" }) as Promise<unknown>,
		).rejects.toThrow("offers no tool search");
	});

	test("a tab list_tabs does not list (one the extension may not read, a browser page) answers as an id that names no tab; without tab, the tab in front says why", async () => {
		const w = world();
		// A browser page whose address the browser shows: still not listed.
		w.tabs.push({
			id: 4,
			url: "about:preferences",
			title: "Settings",
			readable: true,
			tools: [],
		});
		for (const id of ["3", "4"]) {
			await expect(pageInfo(w, { tab: id })).rejects.toThrow(unknownTab(id));
			for (const [name, args] of [
				["webmcp_tools", {}],
				["webmcp_call", { name: "balance" }],
				["navigate", { url: "/x" }],
				["reload", {}],
				["use_tab", {}],
			] as const)
				await expect(
					w.call(name, { ...args, tab: id }) as Promise<unknown>,
				).rejects.toThrow(unknownTab(id));
		}
		// Word for word what an id of no tab at all gets.
		await expect(pageInfo(w, { tab: "9" })).rejects.toThrow(unknownTab("9"));
		expect(w.calls).toEqual([]);
		expect(w.steps).toEqual([]);
		expect(await w.stored()).toEqual({});
		// The user's own tab in front: the specific message, as before.
		w.front(3);
		await expect(pageInfo(w)).rejects.toThrow("may not read this tab yet");
		expect(await w.call("webmcp_tools")).toMatchObject({
			tools: [],
			error: expect.stringContaining("may not read this tab yet"),
		});
	});

	test("a closed tab or no id from list_tabs: the call fails and says to call list_tabs", async () => {
		const w = world();
		w.close(2);
		await expect(pageInfo(w, { tab: "2" })).rejects.toThrow(unknownTab("2"));
		await expect(pageInfo(w, { tab: "two" })).rejects.toThrow(
			"Not a tab id from list_tabs",
		);
	});

	test("navigate goes to the tab named, and the pin stays", async () => {
		const w = world({ pin: 1 });
		const result = (await w.call("navigate", {
			url: "/b",
			tab: "2",
		})) as PageInfo;
		expect(w.steps).toEqual([
			{ tabId: 2, step: { url: "https://docs.example/b" } },
		]);
		expect(result.title).toBe("Docs");
		expect(await w.stored()).toEqual({ pin: 1 });
	});

	test("a navigation of the tab named that costs the extension its access says why, not that AI apps work elsewhere", async () => {
		let w: ReturnType<typeof world>;
		w = world(
			{ pin: 1 },
			{
				// Firefox: a click counts for one page; the new one is not readable.
				afterGo: (id) => {
					const t = w.tabs.find((x) => x.id === id);
					if (t) t.readable = false;
				},
			},
		);
		const result = (await w.call("reload", { tab: "2" })) as {
			readable: boolean;
			reason?: string;
		};
		expect(w.steps).toEqual([{ tabId: 2, step: "reload" }]);
		expect(result.readable).toBe(false);
		expect(result.reason).not.toContain("another tab");
		expect(result.reason).toBe(noAccess("").message);
	});
});

describe("list_tabs and use_tab", () => {
	test("only tabs the extension may read, with ids, in front and pinned; the others only counted, nothing of them said", async () => {
		const w = world({ pin: 2 });
		const list = (await w.call("list_tabs")) as TabList;
		expect(list).not.toHaveProperty("mode");
		expect(list.tabs).toEqual([
			{ tab: "1", title: "Shop", url: "https://shop.example/", inFront: true },
			{ tab: "2", title: "Docs", url: "https://docs.example/a", pinned: true },
		]);
		expect(list.notReadable).toBe(1);
		expect(list.note).toContain("1 more tab is open that the");
		// Not even what the fake would give: no title, no address, no id of it.
		const text = JSON.stringify(list);
		expect(text).not.toContain("bank");
		expect(text).not.toContain("Secret");
		expect(text).not.toContain('"3"');
	});

	test("an address with a password in its query is listed without it", async () => {
		const list = (await world(undefined, {
			docsUrl: "https://docs.example/login?user=ada&password=hunter2",
		}).call("list_tabs")) as TabList;
		expect(list.tabs[1]?.url).toBe(
			"https://docs.example/login?user=ada&password=hidden",
		);
	});

	test("says where calls go: nothing pinned, the pinned tab, a pinned tab that was closed", async () => {
		const none = (await world().call("list_tabs")) as TabList;
		expect(none.note).toStartWith(
			"Nothing is pinned: calls without a tab argument go to the tab in front (inFront).",
		);
		expect(none.tabs.some((t) => t.pinned)).toBe(false);
		const pinned = (await world({ pin: 2 }).call("list_tabs")) as TabList;
		expect(pinned.note).toStartWith(
			"Calls without a tab argument go to the pinned tab (pinned), wherever the user is.",
		);
		const gone = world({ pin: 2 });
		gone.close(2);
		const closed = (await gone.call("list_tabs")) as TabList;
		expect(closed.note).toContain("which was closed");
		// Listing pins nothing.
		const w = world();
		await w.call("list_tabs");
		expect(await w.stored()).toEqual({});
	});

	test("use_tab on a tab list_tabs does not list fails as an unknown id, and pins nothing", async () => {
		const w = world({ pin: 1 });
		await expect(
			w.call("use_tab", { tab: "3" }) as Promise<unknown>,
		).rejects.toThrow(unknownTab("3"));
		await expect(
			w.call("use_tab", { tab: "9" }) as Promise<unknown>,
		).rejects.toThrow(unknownTab("9"));
		expect(await w.stored()).toEqual({ pin: 1 });
		expect(w.changes()).toBe(0);
	});

	test("use_tab moves the page tools to the tab it pins", async () => {
		const w = world({ pin: 1 });
		await w.bridge.refresh();
		expect([...w.registered.keys()]).toEqual(["page_search"]);
		await w.call("use_tab", { tab: "2" });
		expect([...w.registered.keys()]).toEqual(["page_lookup"]);
		expect(await w.call("page_lookup")).toBe("done in 2");
	});
});
