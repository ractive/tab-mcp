/**
 * Mirroring the tools into WebMCP (iteration 25): against a fake native
 * `ModelContext` behind `Document.prototype`'s getter, as Chrome 156 has it
 * (`test/webmcp.browser.test.ts` checks that contract in Chrome for Testing:
 * what Chrome lists and hands an agent, its duplicates, frames, exposedTo).
 */
import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	jest,
	spyOn,
	test,
} from "bun:test";
import { Window } from "happy-dom";
import { WEBMCP_EVENT } from "../src/extension.ts";
import type { TabMcp } from "../src/tab-mcp.ts";
import type {
	ConfirmRequest,
	TabMcpOptions,
	ToolCallEnd,
	ToolCallStart,
} from "../src/types.ts";
import { newTab } from "./helpers.ts";
import { StubRelay } from "./stub-relay.ts";

interface NativeTool {
	name: string;
	title?: string;
	description: string;
	inputSchema?: object;
	outputSchema?: object;
	annotations?: Record<string, boolean>;
	execute: (input: unknown, options: { signal: AbortSignal }) => unknown;
}

/** Chrome 156's `ModelContext`, as far as the library uses it. */
class FakeModelContext {
	readonly tools = new Map<string, NativeTool>();
	/** Set: `registerTool` rejects with it (a frame without `allow="tools"`). */
	refuse: Error | undefined;
	/** Unregister on abort a task later, not at once. */
	lateUnregister = false;
	registrations = 0;

	/** The options of each registration. */
	readonly options: { signal?: AbortSignal; exposedTo?: string[] }[] = [];

	registerTool(
		tool: NativeTool,
		options: { signal?: AbortSignal; exposedTo?: string[] } = {},
	) {
		this.registrations++;
		this.options.push(options);
		const { signal } = options;
		if (signal?.aborted)
			return Promise.reject(new DOMException("aborted", "AbortError"));
		if (this.refuse !== undefined) return Promise.reject(this.refuse);
		if (this.tools.has(tool.name))
			return Promise.reject(
				new DOMException("Duplicate tool name", "InvalidStateError"),
			);
		this.tools.set(tool.name, tool);
		signal?.addEventListener("abort", () => {
			const drop = () => {
				if (this.tools.get(tool.name) === tool) this.tools.delete(tool.name);
			};
			if (this.lateUnregister) setTimeout(drop);
			else drop();
		});
		return Promise.resolve();
	}

	/** An agent's call: what `executeTool` does with the page's `execute`. */
	call(name: string, input: unknown, signal = new AbortController().signal) {
		const tool = this.tools.get(name);
		if (tool === undefined) throw new Error(`no native tool ${name}`);
		return Promise.resolve().then(() => tool.execute(input, { signal }));
	}
}

let window: Window;
let native: FakeModelContext;
const g = globalThis as Record<string, unknown>;
const saved = {
	Document: g["Document"],
	document: g["document"],
};
const warn = spyOn(console, "warn").mockImplementation(() => {});
// One process runs every test file: the next file's console.warn is its own.
afterAll(() => warn.mockRestore());
const tabs: TabMcp[] = [];

/** A page whose document has the native object (read by each new `TabMcp`). */
beforeEach(() => {
	window = new Window({ url: "https://page.example/" });
	native = new FakeModelContext();
	const Doc = window.Document as unknown as { prototype: object };
	Object.defineProperty(Doc.prototype, "modelContext", {
		configurable: true,
		enumerable: true,
		get: () => native,
	});
	g["Document"] = Doc;
	g["document"] = window.document;
	warn.mockClear();
});

afterEach(async () => {
	scope.abort();
	scope = new AbortController();
	for (const tab of tabs.splice(0)) tab.disconnect();
	Object.assign(g, saved);
	await window.happyDOM.close();
});

/** Unregisters every tool of the test: the mirrors are the page's, across tests. */
let scope = new AbortController();

/** `t`, its tools unregistered after the test. */
function scoped(t: TabMcp): TabMcp {
	const register = t.registerTool.bind(t);
	t.registerTool = (tool, options = {}) =>
		register(tool, {
			...options,
			signal:
				options.signal === undefined
					? scope.signal
					: AbortSignal.any([options.signal, scope.signal]),
		});
	tabs.push(t);
	return t;
}

function tab(options: Partial<TabMcpOptions> = {}): TabMcp {
	return scoped(newTab("https://relay.example", options));
}

const attribute = () =>
	window.document.documentElement.getAttribute("data-tab-mcp-webmcp");
/** Registration happens a microtask later. */
const settle = () => Bun.sleep(5);

/** Waits for what a test expects to happen, not for a fixed time (a loaded machine is slower). */
async function until(done: () => boolean, what: string): Promise<void> {
	const end = Date.now() + 5_000;
	while (!done()) {
		if (Date.now() > end) throw new Error(`waited 5 s for ${what}`);
		await Bun.sleep(1);
	}
}

const add = {
	name: "add",
	title: "Add",
	description: "Adds two numbers",
	inputSchema: {
		type: "object",
		properties: { a: { type: "number" }, b: { type: "number" } },
		required: ["a", "b"],
	},
	annotations: {
		readOnlyHint: true,
		untrustedContentHint: false,
		debugging: false,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: false,
	},
	execute: ({ a, b }: Record<string, unknown>) => ({
		sum: Number(a) + Number(b),
	}),
};
const wipe = {
	name: "wipe",
	description: "Wipes the memory",
	annotations: { consequentialHint: true },
	execute: () => "wiped",
};

describe("on by default", () => {
	test("without the option every tool is mirrored, a consequential one too; webmcp: true does the same", async () => {
		const t = scoped(newTab("https://relay.example"));
		await t.registerTool(add);
		await t.registerTool(wipe);
		await until(() => native.tools.size === 2, "both tools to be mirrored");
		expect([...native.tools.keys()]).toEqual(["add", "wipe"]);
		expect(native.tools.get("wipe")?.annotations).toEqual({
			consequentialHint: true,
		});
		const explicit = tab({ webmcp: true });
		await explicit.registerTool({ ...add, name: "explicit" });
		await until(
			() => native.tools.size === 3,
			"the explicit tool to be mirrored",
		);
		expect([...native.tools.keys()]).toEqual(["add", "wipe", "explicit"]);
	});

	test("a tool's own _meta is not passed on to the native registerTool", async () => {
		const t = scoped(newTab("https://relay.example"));
		await t.registerTool({ ...add, _meta: { "anthropic/alwaysLoad": true } });
		await until(() => native.tools.size === 1, "the tool to be mirrored");
		expect(Object.hasOwn(native.tools.get("add") ?? {}, "_meta")).toBe(false);
	});

	test("with webmcp: false nothing is registered, not even a tool whose callers list webmcp", async () => {
		const t = tab({ webmcp: false });
		await t.registerTool(add);
		await t.registerTool(wipe, { callers: ["relay", "webmcp"] });
		await settle();
		expect(native.registrations).toBe(0);
		expect(attribute()).toBeNull();
		expect(t.tools).toEqual(["add", "wipe"]);
	});

	test("without native WebMCP nothing happens", async () => {
		delete (window.Document.prototype as { modelContext?: unknown })
			.modelContext;
		const t = tab();
		await t.registerTool(add);
		await settle();
		expect(native.registrations).toBe(0);
		expect(t.tools).toEqual(["add"]);
	});

	test("without a document nothing happens", async () => {
		delete g["document"];
		delete g["Document"];
		const t = tab();
		await t.registerTool(add);
		await settle();
		expect(native.registrations).toBe(0);
	});

	test("WebMCP that appears after the library loaded (an origin-trial token added by script) is used by a TabMcp made later (WM 10)", async () => {
		const proto = window.Document.prototype as { modelContext?: unknown };
		const getter = Object.getOwnPropertyDescriptor(proto, "modelContext");
		delete proto.modelContext;
		const before = tab();
		await before.registerTool({ ...add, name: "before" });
		Object.defineProperty(proto, "modelContext", getter as PropertyDescriptor);
		const after = tab();
		await after.registerTool(add);
		await settle();
		expect([...native.tools.keys()]).toEqual(["add"]);
	});
});

describe("mirroring", () => {
	test("every tool, a consequential one too (DEC-209), with the WebMCP fields and hints only", async () => {
		const t = tab();
		await t.registerTool(add);
		await t.registerTool(wipe);
		await settle();
		expect([...native.tools.keys()]).toEqual(["add", "wipe"]);
		expect(native.tools.get("wipe")?.annotations).toEqual({
			consequentialHint: true,
		});
		const mirrored = native.tools.get("add") as NativeTool;
		expect({ ...mirrored, execute: typeof mirrored.execute }).toEqual({
			name: "add",
			title: "Add",
			description: "Adds two numbers",
			inputSchema: add.inputSchema,
			annotations: {
				readOnlyHint: true,
				untrustedContentHint: false,
				debugging: false,
				// From destructiveHint: false (WM 5).
				consequentialHint: false,
			},
			execute: "function",
		});
		// The page is not marked: <html data-tab-mcp-webmcp> is gone.
		expect(attribute()).toBeNull();
		// Through the relay, both.
		expect(t.tools).toEqual(["add", "wipe"]);
	});

	test("a tool whose callers list webmcp; one whose callers do not, never, consequential or not", async () => {
		const t = tab();
		await t.registerTool(wipe, { callers: ["relay", "webmcp"] });
		await t.registerTool({ ...add, name: "hidden" }, { callers: ["relay"] });
		await t.registerTool(
			{ ...wipe, name: "kept" },
			{ callers: ["relay", "local"] },
		);
		await settle();
		expect([...native.tools.keys()]).toEqual(["wipe"]);
	});

	test("after connect() too", async () => {
		const relay = new StubRelay();
		const t = scoped(newTab(relay.url));
		try {
			await t.registerTool(add);
			await t.connect({ resume: true });
			await t.registerTool({ ...add, name: "later" });
			await settle();
			expect([...native.tools.keys()]).toEqual(["add", "later"]);
		} finally {
			t.disconnect();
			await relay.stop();
		}
	});

	test("aborting the tool's signal unmirrors it", async () => {
		const t = tab();
		const controller = new AbortController();
		await t.registerTool(add, { signal: controller.signal });
		await t.registerTool({ ...add, name: "other" });
		await settle();
		controller.abort();
		expect([...native.tools.keys()]).toEqual(["other"]);
	});

	test("a tool the validator refuses is unmirrored when the lazy chunk loads", async () => {
		const t = tab();
		const errors: string[] = [];
		t.addEventListener("error", (e) => errors.push(e.detail.error.message));
		// Passes the core's check; only the validator sees the nested $id.
		await t.registerTool({
			name: "early",
			description: "d",
			inputSchema: {
				type: "object",
				properties: { a: { $id: "https://y.example/t", $ref: "#/$defs/s" } },
				$defs: { s: { type: "string" } },
			},
			execute: () => "ran",
		});
		await t.registerTool(add);
		await settle();
		const early = native.tools.get("early") as NativeTool;
		// The first WebMCP call loads the chunk and compiles every schema.
		await expect(native.call("add", { a: 1, b: 2 })).resolves.toEqual({
			sum: 3,
		});
		expect(errors).toEqual([
			'registerTool: the inputSchema of early: $ref "#/$defs/s" does not resolve; the tool was unregistered',
		]);
		expect([...native.tools.keys()]).toEqual(["add"]);
		// A call that still holds the old function: the tool is gone.
		await expect(
			Promise.resolve().then(() =>
				early.execute({}, { signal: new AbortController().signal }),
			),
		).resolves.toEqual({ error: "The tool early is no longer available." });
	});

	test("abort and register again, as React's useTool does on a change", async () => {
		const t = tab();
		const first = new AbortController();
		await t.registerTool(add, { signal: first.signal });
		await settle();
		first.abort();
		await t.registerTool(add);
		await settle();
		expect([...native.tools.keys()]).toEqual(["add"]);
		expect(warn).not.toHaveBeenCalled();
		await expect(native.call("add", { a: 2, b: 2 })).resolves.toEqual({
			sum: 4,
		});
	});

	test("a browser that unregisters a task after the abort loses that mirror: not tried again (WM 9)", async () => {
		native.lateUnregister = true;
		const t = tab();
		const first = new AbortController();
		await t.registerTool(add, { signal: first.signal });
		await settle();
		first.abort();
		await t.registerTool(add);
		await settle();
		expect(native.registrations).toBe(2);
		expect(native.tools.size).toBe(0);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(t.tools).toEqual(["add"]);
	});

	test("outputSchema and exposedTo are passed on (WM 3, WM 11)", async () => {
		const t = tab();
		const outputSchema = {
			type: "object",
			properties: { sum: { type: "number" } },
		};
		await t.registerTool(
			{ ...add, outputSchema },
			{ exposedTo: ["https://embedder.example"] },
		);
		await t.registerTool({ ...add, name: "plain" });
		await settle();
		expect(native.tools.get("add")?.outputSchema).toEqual(outputSchema);
		expect(native.options[0]?.exposedTo).toEqual(["https://embedder.example"]);
		expect(native.tools.get("plain")?.outputSchema).toBeUndefined();
		expect(native.options[1]?.exposedTo).toBeUndefined();
	});

	describe("a tool that asks with exposedTo, without onConfirm, is warned about once (DEC-215)", () => {
		const exposedWarnings = () =>
			warn.mock.calls
				.map((args) => String(args[0]))
				.filter((text) => text.includes("(its exposedTo)"));

		test("warned once per tool, also when registered again; it is still mirrored", async () => {
			const t = tab();
			const first = new AbortController();
			await t.registerTool(wipe, {
				exposedTo: ["https://embedder.example", "https://page.example"],
				signal: first.signal,
			});
			await settle();
			first.abort();
			await t.registerTool(wipe, { exposedTo: ["https://embedder.example"] });
			await t.registerTool(
				{
					name: "remove",
					description: "d",
					annotations: { destructiveHint: true },
					execute: () => 1,
				},
				{ exposedTo: ["https://embedder.example"] },
			);
			await settle();
			expect(exposedWarnings()).toEqual([
				"tab-mcp: wipe asks before it runs, but documents of https://embedder.example (its exposedTo) can call it through WebMCP without a question: the library asks no WebMCP caller. Refuse such calls in onConfirm, or leave exposedTo off.",
				"tab-mcp: remove asks before it runs, but documents of https://embedder.example (its exposedTo) can call it through WebMCP without a question: the library asks no WebMCP caller. Refuse such calls in onConfirm, or leave exposedTo off.",
			]);
			expect(native.tools.has("wipe")).toBe(true);
		});

		test("not with onConfirm, not without exposedTo, not for the page's own origin, not for a tool that does not ask", async () => {
			const asking = tab({ onConfirm: () => false });
			await asking.registerTool(wipe, {
				exposedTo: ["https://embedder.example"],
			});
			await settle();
			scope.abort();
			scope = new AbortController();
			const t = tab();
			await t.registerTool(wipe);
			await t.registerTool(
				{ ...wipe, name: "own_origin" },
				{
					exposedTo: [
						"https://page.example",
						"HTTPS://Page.Example:443/",
						"https://page.example/path?q#h",
					],
				},
			);
			await t.registerTool(
				{
					...wipe,
					name: "not_asking",
					annotations: { consequentialHint: false, destructiveHint: true },
				},
				{ exposedTo: ["https://embedder.example"] },
			);
			await t.registerTool(add, { exposedTo: ["https://embedder.example"] });
			await settle();
			expect(exposedWarnings()).toEqual([]);
			expect(native.tools.has("own_origin")).toBe(true);
		});

		test("not when the native registration fails: only that warning", async () => {
			native.refuse = new DOMException("refused", "NotAllowedError");
			const t = tab();
			await t.registerTool(wipe, { exposedTo: ["https://embedder.example"] });
			await settle();
			expect(exposedWarnings()).toEqual([]);
			expect(warn.mock.calls.map((args) => String(args[0]))).toContain(
				"tab-mcp: wipe is not offered through WebMCP:",
			);
		});

		test("an exposedTo the registry refuses registers nothing and never breaks the mirror of later tools (DEC-227)", async () => {
			const t = tab();
			const bad: [unknown, string][] = [
				["https://embedder.example", "TypeError"],
				[5, "TypeError"],
				[null, "TypeError"],
				[[1, { origin: "x" }], "SecurityError"],
				[["not a url"], "SecurityError"],
				[["http://embedder.example"], "SecurityError"],
			];
			for (const [i, [exposedTo, error]] of bad.entries())
				await expect(
					t.registerTool(
						{ ...wipe, name: `bad_${i}` },
						{ exposedTo: exposedTo as string[] },
					),
				).rejects.toHaveProperty("name", error);
			await t.registerTool(add, {
				exposedTo: ["https://embedder.example/page"],
			});
			await settle();
			expect(t.tools).toEqual(["add"]);
			expect([...native.tools.keys()]).toEqual(["add"]);
			expect(native.options.map((o): unknown => o.exposedTo)).toEqual([
				["https://embedder.example"],
			]);
			expect(exposedWarnings()).toEqual([]);
		});
	});

	test("destructiveHint counts as consequentialHint: mirrored as consequential (WM 5)", async () => {
		const t = tab();
		const remove = {
			name: "remove",
			description: "Removes an element",
			annotations: { destructiveHint: true },
			execute: () => "removed",
		};
		await t.registerTool(remove);
		await t.registerTool(
			{ ...remove, name: "removeAnyway" },
			{ callers: ["relay", "webmcp"] },
		);
		await t.registerTool({
			...remove,
			name: "notConsequential",
			annotations: { destructiveHint: true, consequentialHint: false },
		});
		await settle();
		expect([...native.tools.keys()]).toEqual([
			"remove",
			"removeAnyway",
			"notConsequential",
		]);
		expect(native.tools.get("remove")?.annotations).toEqual({
			consequentialHint: true,
		});
		expect(native.tools.get("removeAnyway")?.annotations).toEqual({
			consequentialHint: true,
		});
		expect(native.tools.get("notConsequential")?.annotations).toEqual({
			consequentialHint: false,
		});
	});

	test("a tool without hints is mirrored with annotations all the same: Chrome then lists it as not consequential, not as unknown (DEC-214)", async () => {
		const t = tab();
		await t.registerTool({
			name: "note",
			description: "Adds a note",
			execute: () => "noted",
		});
		await settle();
		// Chrome lists every hint as false for annotations given, even with no
		// member (the spike's canary), and none for annotations left out; the
		// extension takes none for "may be destructive" (DEC-214).
		const annotations = native.tools.get("note")?.annotations;
		expect(annotations).toBeObject();
		expect(annotations?.["consequentialHint"]).toBeUndefined();
	});
});

describe("every failure stays with the mirror", () => {
	test("a name the page holds natively: warned once, offered through the relay only", async () => {
		await native.registerTool({
			name: "add",
			description: "The page's own",
			execute: () => "page",
		});
		const t = tab();
		const controller = new AbortController();
		await t.registerTool(add, { signal: controller.signal });
		await settle();
		expect(native.tools.get("add")?.description).toBe("The page's own");
		expect(t.tools).toEqual(["add"]);
		// Registered again (useTool): still the page's, no second warning.
		controller.abort();
		await t.registerTool(add);
		await settle();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0]?.[0])).toContain(
			"add is not offered through WebMCP",
		);
	});

	test("the page's own later registration of a mirrored name fails, the mirror stays", async () => {
		const t = tab();
		await t.registerTool(add);
		await settle();
		await expect(
			native.registerTool({ name: "add", description: "d", execute: () => 1 }),
		).rejects.toMatchObject({ name: "InvalidStateError" });
	});

	test('a frame without allow="tools" (NotAllowedError): warned, tools unchanged', async () => {
		native.refuse = new DOMException(
			'Access to the feature "tools" is disallowed by permissions policy.',
			"NotAllowedError",
		);
		const t = tab();
		await expect(t.registerTool(add)).resolves.toBeUndefined();
		await settle();
		expect(native.tools.size).toBe(0);
		expect(t.tools).toEqual(["add"]);
		expect(warn).toHaveBeenCalledTimes(1);
	});

	test("a tool unregistered before its registration ran is not registered, whatever the browser does with an aborted signal (review of PR 103)", async () => {
		const names: string[] = [];
		native.registerTool = (tool: NativeTool) => {
			// A browser that ignored an aborted signal would take it.
			names.push(tool.name);
			return Promise.resolve();
		};
		const t = tab();
		const controller = new AbortController();
		const registered = t.registerTool(add, { signal: controller.signal });
		controller.abort(); // before the microtask that registers
		await registered;
		await settle();
		expect(names).toEqual([]);
		expect(warn).not.toHaveBeenCalled();
	});

	test("a genuine duplicate is tried once and warned at once", async () => {
		await native.registerTool({
			name: "add",
			description: "The page's own",
			execute: () => "page",
		});
		const t = tab();
		await t.registerTool(add);
		await Bun.sleep(0);
		expect(native.registrations).toBe(2);
		expect(warn).toHaveBeenCalledTimes(1);
	});

	test("a registerTool that throws at once", async () => {
		native.registerTool = () => {
			throw new TypeError("nope");
		};
		const t = tab();
		await t.registerTool(add);
		await settle();
		expect(t.tools).toEqual(["add"]);
		expect(warn).toHaveBeenCalledTimes(1);
	});
});

describe("WebMCP installed after the TabMcp was made: tab-mcp-webmcp (DEC-223)", () => {
	const proto = () => window.Document.prototype as { modelContext?: unknown };
	let getter: PropertyDescriptor | undefined;
	/** The page without WebMCP, as when the `TabMcp`s are made. */
	const noWebmcp = () => {
		getter = Object.getOwnPropertyDescriptor(proto(), "modelContext");
		delete proto().modelContext;
	};
	/** The extension installs it late. */
	const install = () =>
		Object.defineProperty(
			proto(),
			"modelContext",
			getter as PropertyDescriptor,
		);
	const arrive = () =>
		window.document.dispatchEvent(new window.Event(WEBMCP_EVENT));
	/** What the page said to the extension (`tab-mcp-page`), parsed. */
	const said = () => {
		const heard: Record<string, unknown>[] = [];
		window.document.addEventListener("tab-mcp-page", (event) =>
			heard.push(
				JSON.parse(String((event as unknown as { detail: unknown }).detail)),
			),
		);
		return heard;
	};

	test("the event with the getter there: every tool is mirrored, and the page joins the handshake", async () => {
		noWebmcp();
		const heard = said();
		const t = tab();
		await t.registerTool(add);
		await t.registerTool(wipe);
		await settle();
		expect(native.registrations).toBe(0);
		expect(heard).toEqual([]);
		install();
		arrive();
		await settle();
		expect([...native.tools.keys()]).toEqual(["add", "wipe"]);
		expect(
			window.document.documentElement.hasAttribute("data-tab-mcp-handshake"),
		).toBe(true);
		expect(heard.map((m) => [m["type"], m["app"]])).toEqual([
			["hello", "test-page"],
		]);
	});

	test("an event before the getter is there changes nothing, and the next one still counts", async () => {
		noWebmcp();
		const t = tab();
		await t.registerTool(add);
		arrive();
		await settle();
		expect(native.registrations).toBe(0);
		install();
		arrive();
		await settle();
		expect([...native.tools.keys()]).toEqual(["add"]);
	});

	test("the event twice: one mirror, each tool registered once", async () => {
		noWebmcp();
		const t = tab();
		await t.registerTool(add);
		install();
		arrive();
		arrive();
		await settle();
		arrive();
		await settle();
		expect(native.registrations).toBe(1);
	});

	test("a TabMcp that found WebMCP when it was made mirrors once, whatever the event", async () => {
		const t = tab();
		await t.registerTool(add);
		await settle();
		arrive();
		await settle();
		expect(native.registrations).toBe(1);
	});

	test("webmcp: false: the event mirrors nothing", async () => {
		noWebmcp();
		const t = tab({ webmcp: false });
		await t.registerTool(add);
		install();
		arrive();
		await settle();
		expect(native.registrations).toBe(0);
	});

	test("two TabMcps: each mirrors its own tools, both join one handshake", async () => {
		noWebmcp();
		const heard = said();
		const first = tab();
		const second = tab({ server: { name: "Other app", version: "1.0.0" } });
		await first.registerTool(add);
		await second.registerTool(wipe);
		install();
		arrive();
		await settle();
		expect([...native.tools.keys()].sort()).toEqual(["add", "wipe"]);
		expect(heard.map((m) => m["app"]).sort()).toEqual([
			"other-app",
			"test-page",
		]);
	});

	test("only the prototype's getter counts: an own document.modelContext and the event mirror nothing", async () => {
		noWebmcp();
		const polyfill = { registerTool: jest.fn(() => Promise.resolve()) };
		Object.defineProperty(window.document, "modelContext", {
			value: polyfill,
			configurable: true,
		});
		const t = tab();
		await t.registerTool(add);
		arrive();
		await settle();
		expect(polyfill.registerTool).not.toHaveBeenCalled();
		expect(native.registrations).toBe(0);
	});
});

describe("only the native object", () => {
	test("a polyfill's own document.modelContext is not used: the tools go to the native one", async () => {
		const polyfill = { registerTool: jest.fn(() => Promise.resolve()) };
		Object.defineProperty(window.document, "modelContext", {
			value: polyfill,
			configurable: true,
		});
		const t = tab();
		await t.registerTool(add);
		await settle();
		expect(polyfill.registerTool).not.toHaveBeenCalled();
		expect([...native.tools.keys()]).toEqual(["add"]);
	});
});

describe("window.toolManager (webmcp#416, DEC-243)", () => {
	/** A tool as `toolManager.registerTool()` takes it. */
	interface ManagerTool {
		name: string;
		naturalLanguageProperties: Omit<NativeTool, "name" | "execute">;
		execute: NativeTool["execute"];
	}

	/** The draft's `ToolManager`, as far as the library uses it. */
	class FakeToolManager {
		readonly tools = new Map<string, ManagerTool>();
		readonly options: { signal?: AbortSignal; exposedTo?: string[] }[] = [];

		registerTool(
			tool: ManagerTool,
			options: { signal?: AbortSignal; exposedTo?: string[] } = {},
		) {
			this.options.push(options);
			if (this.tools.has(tool.name))
				return Promise.reject(new DOMException("taken", "InvalidStateError"));
			this.tools.set(tool.name, tool);
			options.signal?.addEventListener("abort", () =>
				this.tools.delete(tool.name),
			);
			return Promise.resolve();
		}

		/** An agent's call: what `Tool.execute()` does with the page's `execute`. */
		call(name: string, input: unknown) {
			const tool = this.tools.get(name);
			if (tool === undefined) throw new Error(`no tool ${name}`);
			const signal = new AbortController().signal;
			return Promise.resolve().then(() => tool.execute(input, { signal }));
		}
	}

	let manager: FakeToolManager;
	/**
	 * `window.toolManager` as WebIDL puts a `Window` attribute: an accessor on
	 * the window itself; `native`: its getter is the browser's (a bound
	 * function prints as native code), else a page's own.
	 */
	const give = (native: boolean) => {
		manager = new FakeToolManager();
		const get = native ? (() => manager).bind(null) : () => manager;
		Object.defineProperty(globalThis, "toolManager", {
			get,
			configurable: true,
		});
	};
	afterEach(() => {
		delete (globalThis as { toolManager?: unknown }).toolManager;
	});

	test("the browser's own toolManager is used before document.modelContext: each tool in the nested shape, unregistered by its signal", async () => {
		give(true);
		const t = tab();
		const outputSchema = {
			type: "object",
			properties: { sum: { type: "number" } },
		};
		const unmirror = new AbortController();
		await t.registerTool(
			{ ...add, outputSchema },
			{ exposedTo: ["https://embedder.example"] },
		);
		await t.registerTool(wipe, { signal: unmirror.signal });
		await until(() => manager.tools.size === 2, "both tools to be mirrored");
		expect(native.registrations).toBe(0);
		const mirrored = manager.tools.get("add") as ManagerTool;
		expect({ ...mirrored, execute: typeof mirrored.execute }).toEqual({
			name: "add",
			naturalLanguageProperties: {
				title: "Add",
				description: "Adds two numbers",
				inputSchema: add.inputSchema,
				outputSchema,
				annotations: {
					readOnlyHint: true,
					untrustedContentHint: false,
					debugging: false,
					consequentialHint: false,
				},
			},
			execute: "function",
		});
		expect(manager.options[0]?.exposedTo).toEqual(["https://embedder.example"]);
		// The draft needs an output schema: `{}` for a tool without one.
		expect(manager.tools.get("wipe")?.naturalLanguageProperties).toMatchObject({
			description: "Wipes the memory",
			inputSchema: { type: "object" },
			outputSchema: {},
			annotations: { consequentialHint: true },
		});
		unmirror.abort();
		await until(() => !manager.tools.has("wipe"), "wipe to be unmirrored");
		expect([...manager.tools.keys()]).toEqual(["add"]);
	});

	test("a call through the toolManager's execute runs the tool, as through document.modelContext", async () => {
		give(true);
		const t = tab();
		await t.registerTool(add);
		await until(() => manager.tools.size === 1, "the tool to be mirrored");
		await expect(manager.call("add", { a: 2, b: 3 })).resolves.toEqual({
			sum: 5,
		});
	});

	test("a toolManager the page made itself is passed by: the tools go to document.modelContext, flat", async () => {
		give(false);
		const t = tab();
		await t.registerTool(add);
		await until(() => native.tools.size === 1, "the tool to be mirrored");
		expect(manager.tools.size).toBe(0);
		expect(native.tools.get("add")?.description).toBe("Adds two numbers");
	});

	describe("navigator.modelContext, the earlier drafts'", () => {
		const before = { Navigator: g["Navigator"], navigator: g["navigator"] };
		let older: FakeModelContext;
		beforeEach(() => {
			delete (window.Document.prototype as { modelContext?: unknown })
				.modelContext;
			older = new FakeModelContext();
			g["Navigator"] = window.Navigator;
			g["navigator"] = window.navigator;
		});
		afterEach(() => {
			Object.assign(g, before);
		});

		test("without document.modelContext the browser's getter of navigator.modelContext counts: flat", async () => {
			Object.defineProperty(window.Navigator.prototype, "modelContext", {
				// A bound function prints as native code.
				get: (() => older).bind(null),
				configurable: true,
			});
			try {
				const t = tab();
				await t.registerTool(add);
				await until(() => older.tools.size === 1, "the tool to be mirrored");
				expect(older.tools.get("add")?.title).toBe("Add");
			} finally {
				delete (window.Navigator.prototype as { modelContext?: unknown })
					.modelContext;
			}
		});

		test("a polyfill's getter on Navigator.prototype is not used (review of PR 331)", async () => {
			Object.defineProperty(window.Navigator.prototype, "modelContext", {
				get: () => older,
				configurable: true,
			});
			try {
				const t = tab();
				await t.registerTool(add);
				await settle();
				expect(older.registrations).toBe(0);
			} finally {
				delete (window.Navigator.prototype as { modelContext?: unknown })
					.modelContext;
			}
		});

		test("an own navigator.modelContext (a polyfill's) is not used", async () => {
			Object.defineProperty(window.navigator, "modelContext", {
				value: older,
				configurable: true,
			});
			const t = tab();
			await t.registerTool(add);
			await settle();
			expect(older.registrations).toBe(0);
		});
	});
});

describe("calls", () => {
	function watched(t: TabMcp) {
		const events: { start: ToolCallStart[]; end: ToolCallEnd[] } = {
			start: [],
			end: [],
		};
		t.addEventListener("toolcall", (e) => events.start.push(e.detail));
		t.addEventListener("toolcallend", (e) => events.end.push(e.detail));
		return events;
	}

	test("a call runs and resolves with what execute returned; the events name the caller", async () => {
		const t = tab();
		let seen: { client: unknown; signal: AbortSignal } | undefined;
		await t.registerTool({
			...add,
			execute: (input, options) => {
				seen = options;
				return add.execute(input);
			},
		});
		const events = watched(t);
		await settle();
		const signal = new AbortController().signal;
		await expect(native.call("add", { a: 1, b: 2 }, signal)).resolves.toEqual({
			sum: 3,
		});
		expect(seen?.client).toEqual({ kind: "webmcp" });
		expect(seen?.signal).toBe(signal);
		expect(events.start).toEqual([
			{
				id: expect.any(Number),
				tool: "add",
				title: "Add",
				arguments: { a: 1, b: 2 },
				client: { kind: "webmcp" },
			},
		]);
		expect(events.end[0]).toMatchObject({
			tool: "add",
			client: { kind: "webmcp" },
			outcome: "ok",
			result: { structuredContent: { sum: 3 } },
		});
	});

	test('a tool that returns nothing resolves with "Done.", which a browser can serialize (WM 4)', async () => {
		const t = tab();
		await t.registerTool({ name: "noop", description: "d", execute: () => {} });
		const events = watched(t);
		await settle();
		const value = await native.call("noop", {});
		expect(value).toBe("Done.");
		expect(JSON.stringify(value)).toBe('"Done."');
		// Through the relay it stays an empty result.
		expect(events.end[0]?.result).toEqual({ content: [] });
	});

	test("an MCP result goes out as its structuredContent, else as its text with other blocks noted (WM 6)", async () => {
		const t = tab();
		const image = {
			type: "image",
			data: "iVBORw0KGgo=",
			mimeType: "image/png",
		};
		await t.registerTool({
			name: "structured",
			description: "d",
			execute: () => ({
				content: [{ type: "text", text: '{"n":1}' }],
				structuredContent: { n: 1 },
			}),
		});
		await t.registerTool({
			name: "picture",
			description: "d",
			execute: () => ({
				content: [{ type: "text", text: "The diagram:" }, image],
			}),
		});
		await t.registerTool({
			name: "empty",
			description: "d",
			execute: () => ({ content: [] }),
		});
		await t.registerTool({
			name: "data",
			description: "d",
			// Domain data with a content array is not an MCP result (CC 3).
			execute: () => ({ title: "Post", content: ["para"] }),
		});
		await settle();
		await expect(native.call("structured", {})).resolves.toEqual({ n: 1 });
		await expect(native.call("picture", {})).resolves.toBe(
			"The diagram:\n[image content left out: WebMCP results are text.]",
		);
		await expect(native.call("empty", {})).resolves.toBe("Done.");
		await expect(native.call("data", {})).resolves.toEqual({
			title: "Post",
			content: ["para"],
		});
	});

	test("bad arguments resolve with an error the agent can read and do not run (DEC-120)", async () => {
		const t = tab();
		const execute = jest.fn(() => 1);
		await t.registerTool({ ...add, execute });
		const events = watched(t);
		await settle();
		const result = (await native.call("add", { a: "x" })) as {
			error: string;
		};
		expect(Object.keys(result)).toEqual(["error"]);
		expect(result.error).toStartWith(
			"Input validation error: Invalid arguments for tool add: ",
		);
		expect(execute).not.toHaveBeenCalled();
		expect(events.end[0]?.outcome).toBe("error");
	});

	test("input that is not an object resolves with an error, without a call", async () => {
		const t = tab();
		await t.registerTool(add);
		const events = watched(t);
		await settle();
		await expect(native.call("add", "1, 2")).resolves.toEqual({
			error: "The input must be an object.",
		});
		expect(events.start).toEqual([]);
	});

	test("a tool that asks runs for an agent in the browser without onConfirm: no dialog, the events name the caller (DEC-215)", async () => {
		const t = tab({ alwaysAllow: true });
		await t.registerTool(wipe);
		await t.registerTool({
			name: "remove",
			description: "Removes an element",
			annotations: { destructiveHint: true },
			execute: () => "removed",
		});
		const events = watched(t);
		await settle();
		await expect(native.call("wipe", {})).resolves.toBe("wiped");
		await expect(native.call("remove", {})).resolves.toBe("removed");
		expect(window.document.querySelector("dialog")).toBeNull();
		expect(events.start.map((c) => [c.tool, c.client])).toEqual([
			["wipe", { kind: "webmcp" }],
			["remove", { kind: "webmcp" }],
		]);
		expect(events.end.map((c) => c.outcome)).toEqual(["ok", "ok"]);
		// Still marked for the agent, so that it asks its user (WebMCP's hint).
		expect(native.tools.get("wipe")?.annotations?.["consequentialHint"]).toBe(
			true,
		);
	});

	test("a consequential tool mirrored by default asks the page's onConfirm for a WebMCP call (DEC-209, DEC-215)", async () => {
		const asked: ConfirmRequest[] = [];
		const t = tab({
			onConfirm: (request) => {
				asked.push(request);
				return false;
			},
		});
		await t.registerTool(wipe);
		await settle();
		await expect(native.call("wipe", {})).resolves.toEqual({
			error: "The user did not allow wipe to run.",
		});
		expect(asked.map((r) => r.client)).toEqual([{ kind: "webmcp" }]);
	});

	test("a tool marked only destructiveHint asks onConfirm for a WebMCP call too, not for an AI app's (DEC-022, DEC-209)", async () => {
		const asked: ConfirmRequest[] = [];
		const t = tab({
			onConfirm: (request) => {
				asked.push(request);
				return false;
			},
		});
		await t.registerTool({
			name: "remove",
			description: "Removes an element",
			annotations: { destructiveHint: true },
			execute: () => "removed",
		});
		await t.registerTool({
			name: "notConsequential",
			description: "Removes, said not to ask",
			annotations: { destructiveHint: true, consequentialHint: false },
			execute: () => "removed",
		});
		await settle();
		await expect(native.call("remove", {})).resolves.toEqual({
			error: "The user did not allow remove to run.",
		});
		expect(asked.map((r) => r.client)).toEqual([{ kind: "webmcp" }]);
		await expect(native.call("notConsequential", {})).resolves.toBe("removed");
		expect(asked).toHaveLength(1);
	});

	test("a consequential tool asks onConfirm, which learns the caller; Don't allow resolves with an error", async () => {
		const asked: ConfirmRequest[] = [];
		let answer = false;
		const t = tab({
			alwaysAllow: true,
			onConfirm: (request) => {
				asked.push(request);
				return answer;
			},
		});
		await t.registerTool(wipe, { callers: ["relay", "webmcp"] });
		const events = watched(t);
		await settle();
		await expect(native.call("wipe", {})).resolves.toEqual({
			error: "The user did not allow wipe to run.",
		});
		expect(asked[0]?.client).toEqual({ kind: "webmcp" });
		expect(events.end[0]?.outcome).toBe("declined");
		answer = true;
		await expect(native.call("wipe", {})).resolves.toBe("wiped");
		expect(events.end[1]?.outcome).toBe("ok");
	});

	test('onConfirm\'s "unanswered" resolves with its own error and outcome; another value or a throw is a refusal', async () => {
		let answer: unknown = "unanswered";
		const t = tab({
			onConfirm: () => {
				if (answer === "throw") throw new Error("no");
				return answer as boolean;
			},
		});
		await t.registerTool(wipe, { callers: ["relay", "webmcp"] });
		const events = watched(t);
		await settle();
		await expect(native.call("wipe", {})).resolves.toEqual({
			error: "The user did not answer whether wipe may run.",
		});
		expect(events.end[0]?.outcome).toBe("unanswered");
		expect(events.end[0]?.result.content).toEqual([
			{ type: "text", text: "The user was asked and did not answer." },
		]);
		// From plain JavaScript: only true runs, only "unanswered" is unanswered.
		answer = "yes";
		await expect(native.call("wipe", {})).resolves.toEqual({
			error: "The user did not allow wipe to run.",
		});
		expect(events.end[1]?.outcome).toBe("declined");
		answer = "throw";
		await expect(native.call("wipe", {})).resolves.toEqual({
			error: "The user did not allow wipe to run.",
		});
		expect(events.end[2]?.outcome).toBe("declined");
	});

	test('a call cancelled while asked stays cancelled, even if onConfirm then says "unanswered" (review of PR 112)', async () => {
		const controller = new AbortController();
		const t = tab({
			onConfirm: () => {
				controller.abort();
				return "unanswered";
			},
		});
		await t.registerTool(wipe, { callers: ["relay", "webmcp"] });
		const events = watched(t);
		await settle();
		await expect(
			native.call("wipe", {}, controller.signal),
		).rejects.toMatchObject({ name: "AbortError" });
		expect(events.end[0]?.outcome).toBe("cancelled");
	});

	test("an isError result and a throw resolve with their message", async () => {
		const t = tab();
		const thrown = new RangeError("too big");
		await t.registerTool({
			name: "fails",
			description: "d",
			execute: () => ({
				content: [{ type: "text", text: "No such item" }],
				isError: true,
			}),
		});
		await t.registerTool({
			name: "throws",
			description: "d",
			execute: () => {
				throw thrown;
			},
		});
		const events = watched(t);
		await settle();
		await expect(native.call("fails", {})).resolves.toEqual({
			error: "No such item",
		});
		await expect(native.call("throws", {})).resolves.toEqual({
			error: "too big",
		});
		expect(events.end.map((e) => e.outcome)).toEqual(["error", "error"]);
	});

	test("a call the browser cancels still rejects with an AbortError: nobody reads it", async () => {
		const t = tab();
		const controller = new AbortController();
		await t.registerTool({
			name: "slow",
			description: "d",
			execute: (_input, { signal }) =>
				new Promise((resolve) =>
					signal.addEventListener("abort", () => resolve("late")),
				),
		});
		const events = watched(t);
		await settle();
		const call = native.call("slow", {}, controller.signal);
		await settle();
		controller.abort();
		await expect(call).rejects.toMatchObject({ name: "AbortError" });
		expect(events.end[0]?.outcome).toBe("cancelled");
	});

	test("a tool unregistered while the user is asked resolves with an error", async () => {
		let allow: (yes: boolean) => void = () => {};
		const t = tab({
			onConfirm: () =>
				new Promise<boolean>((resolve) => {
					allow = resolve;
				}),
		});
		const controller = new AbortController();
		await t.registerTool(wipe, {
			callers: ["relay", "webmcp"],
			signal: controller.signal,
		});
		await settle();
		const call = native.call("wipe", {});
		await settle();
		controller.abort();
		allow(true);
		await expect(call).resolves.toEqual({
			error: "The tool wipe is no longer available.",
		});
	});
});
