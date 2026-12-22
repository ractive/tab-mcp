/**
 * The parts that need no browser: the manifest of each build, the key's id,
 * reading a page, the tool and the refusals.
 */

import { afterEach, describe, expect, jest, test } from "bun:test";
import { createHash, generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import {
	createFirefoxManifest,
	createManifest,
	extensionId,
	mitText,
	readKey,
	STORE_ID,
} from "../scripts/build.ts";
import {
	askBeforeSignIn,
	browserAtStart,
	browserNamed,
	browserWithin,
	openSidebar,
	type RequestDataCollection,
	SIGN_IN_DATA,
	type SidebarAction,
} from "../src/browser.ts";
import { connectPolyfill } from "../src/chrome/webmcp-port.ts";
import {
	callTool,
	definitionOf,
	FIREFOX_NO_WEBMCP_NOTE,
	forAgent,
	MAX_LANGUAGE,
	MAX_PAGE_TITLE,
	MAX_SEND_RESULT,
	pageInfo,
	pageTools,
	SHARE_READ_MS,
	ToolReads,
} from "../src/content.ts";
import {
	type PanelCommand,
	parseCommand,
	SERVER_NAME,
} from "../src/protocol.ts";
import { relayProblem } from "../src/relay.ts";
import {
	ALL_SITES_ORIGINS,
	allSitesToRemove,
	ask,
	callFailed,
	EVERYWHERE,
	noAccess,
} from "../src/tabs.ts";
import {
	MAX_TOOLS,
	PageError,
	readTool,
	resultText,
	ToolRegistry,
} from "../src/webmcp/registry.ts";
import { createTools } from "../src/worker/tools.ts";

const transpiler = new Bun.Transpiler({ loader: "ts" });

/**
 * Whether TypeScript `source` uses `chrome.storage` or `browser.storage` in
 * its code other than its `session` area, the `managed` one (read only,
 * DEC-238) and the change event (for `managed`): comments left out by the
 * transpiler, strings kept whole.
 */
function usesStorage(source: string): boolean {
	return /\b(chrome|browser)\.storage\b(?!\.(session|managed|onChanged)\b)/.test(
		transpiler.transformSync(source),
	);
}

describe("manifest", () => {
	test("the development build has the key and no host access", () => {
		const manifest = createManifest("1.2.3", { key: "KEY" });
		expect(manifest["key"]).toBe("KEY");
		expect(manifest["host_permissions"]).toBeUndefined();
		// Asked for from the panel, none at install: per site, and all
		// sites as `<all_urls>`, which pictures need (DEC-244); the old grant
		// of all sites stays removable. No Incognito tabs (ES 9).
		expect(manifest["optional_host_permissions"]).toEqual([
			"http://*/*",
			"https://*/*",
			"<all_urls>",
		]);
		expect(manifest["incognito"]).toBe("not_allowed");
		expect(manifest["permissions"]).toEqual([
			"activeTab",
			"alarms",
			"notifications",
			"scripting",
			"sidePanel",
			"storage",
		]);
		// The sign-in page alone, for the relay's redirect from any site, at
		// its static address (DEC-233).
		expect(manifest["web_accessible_resources"]).toEqual([
			{
				resources: ["signin.html"],
				matches: [
					"https://*/*",
					"http://localhost/*",
					"http://127.0.0.1/*",
					"http://[::1]/*",
				],
			},
		]);
	});

	test("access to all sites (DEC-244): asked for as <all_urls>, which pictures need; Remove access takes away every grant of it held", () => {
		expect(EVERYWHERE).toEqual({ origins: ["<all_urls>"] });
		expect(ALL_SITES_ORIGINS).toEqual([
			"http://*/*",
			"https://*/*",
			"<all_urls>",
		]);
		// Given now.
		expect(allSitesToRemove(["<all_urls>"])).toEqual({
			origins: ["<all_urls>"],
		});
		// Given before iteration 60, and both: `<all_urls>` alone would keep
		// http and https held.
		expect(
			allSitesToRemove(["http://*/*", "https://*/*", "https://shop.example/*"]),
		).toEqual({ origins: ["http://*/*", "https://*/*"] });
		expect(
			allSitesToRemove(["https://*/*", "<all_urls>", "http://*/*"]),
		).toEqual({ origins: ["http://*/*", "https://*/*", "<all_urls>"] });
		// A site browser control is on for stays.
		expect(allSitesToRemove(["https://shop.example/*"])).toEqual({
			origins: [],
		});
	});

	test("the test build has host access and no key; the store build neither", () => {
		// `<all_urls>` too: pictures without a click, as after Allow screenshots
		// (headless Chrome cannot answer the prompt).
		expect(createManifest("1.0.0", { test: true })).toMatchObject({
			host_permissions: ["http://*/*", "https://*/*", "<all_urls>"],
		});
		// Firefox's test build has the old grant, and asks for `<all_urls>`
		// through the panel in its tests; `--all-sites` has what the button gives.
		expect(createFirefoxManifest("1.0.0", { test: true })).toMatchObject({
			host_permissions: ["http://*/*", "https://*/*"],
			optional_host_permissions: ["http://*/*", "https://*/*", "<all_urls>"],
		});
		expect(
			createFirefoxManifest("1.0.0", { allSites: true })["host_permissions"],
		).toEqual(["http://*/*", "https://*/*", "<all_urls>"]);
		expect(
			createFirefoxManifest("1.0.0", {})["host_permissions"],
		).toBeUndefined();
		const store = createManifest("1.0.0", {});
		expect(store["key"]).toBeUndefined();
		expect(store["host_permissions"]).toBeUndefined();
	});

	test("no code uses chrome.storage but its session area, and reads its managed one, in the worker alone: the settings are in IndexedDB, where a content script cannot reach", async () => {
		// The `storage` permission is for `storage.session`, the pinned tab of
		// one browser session (DEC-230), which content scripts cannot reach
		// (its access level stays the default, trusted contexts), and for
		// reading `storage.managed`, the relay address an organization set
		// (DEC-238), which the browser fills from policy, not the page. The
		// areas a content script's world could read (where a page's
		// compromised renderer would run its code with the extension's APIs),
		// `local` and `sync`, hold nothing.
		for (const manifest of [
			createManifest("1.0.0", {}),
			createManifest("1.0.0", { test: true }),
			createManifest("1.0.0", { key: "KEY" }),
			createFirefoxManifest("1.0.0", {}),
			createFirefoxManifest("1.0.0", { test: true }),
			createFirefoxManifest("1.0.0", { allSites: true }),
		]) {
			expect(manifest["permissions"]).toContain("storage");
			expect(manifest["permissions"]).not.toContain("unlimitedStorage");
		}
		expect(usesStorage("chrome.storage.session.get('k');")).toBe(false);
		const sessionUsers: string[] = [];
		for await (const file of new Bun.Glob("**/*.ts").scan(
			join(import.meta.dir, "../src"),
		)) {
			const text = await Bun.file(join(import.meta.dir, "../src", file)).text();
			if (/\bchrome\.storage\.session\b/.test(transpiler.transformSync(text)))
				sessionUsers.push(file);
		}
		expect(sessionUsers).toEqual(["worker/targets.ts"]);
		// The organization's relay address (DEC-238): `managed`, which the
		// extension only reads, in the worker; the change event in the
		// background script, for the area `managed` alone.
		const managedUsers: string[] = [];
		const changeUsers: string[] = [];
		for await (const file of new Bun.Glob("**/*.ts").scan(
			join(import.meta.dir, "../src"),
		)) {
			const code = transpiler.transformSync(
				await Bun.file(join(import.meta.dir, "../src", file)).text(),
			);
			if (/\bstorage\??\.managed\b/.test(code)) managedUsers.push(file);
			if (/\bstorage\??\.onChanged\b/.test(code)) changeUsers.push(file);
		}
		expect(managedUsers).toEqual(["worker/managed.ts"]);
		expect(changeUsers).toEqual(["background.ts"]);
		expect(
			await Bun.file(join(import.meta.dir, "../src/background.ts")).text(),
		).toContain('if (area === "managed")');
		expect(
			await Bun.file(join(import.meta.dir, "../src/worker/targets.ts")).text(),
		).not.toContain("setAccessLevel");
		// The settings go through kv.ts (IndexedDB in the extension's origin).
		// The check itself: a use is seen also on a line with a URL in a
		// string, and a comment that names the API is not one.
		expect(
			usesStorage(
				'const u = "https://shop.example/x"; chrome.storage.local.get("a");',
			),
		).toBe(true);
		expect(usesStorage("const s = browser.storage;")).toBe(true);
		expect(
			usesStorage(
				"// there is no chrome.storage\n/* nor browser.storage */\nconst n = 1;",
			),
		).toBe(false);
		const users: string[] = [];
		for await (const file of new Bun.Glob("**/*.ts").scan(
			join(import.meta.dir, "../src"),
		)) {
			const text = await Bun.file(join(import.meta.dir, "../src", file)).text();
			if (usesStorage(text)) users.push(file);
		}
		expect(users).toEqual([]);
	});

	test("data collection, Firefox only: what the page gives the AI app required, a sign-in's data optional", () => {
		for (const options of [{}, { test: true }, { allSites: true }]) {
			const gecko = (
				createFirefoxManifest("1.0.0", options)[
					"browser_specific_settings"
				] as {
					gecko: Record<string, unknown>;
				}
			).gecko;
			expect(gecko["data_collection_permissions"]).toEqual({
				required: ["websiteContent", "websiteActivity"],
				optional: ["personallyIdentifyingInfo", "authenticationInfo"],
			});
			// Firefox 140 has the data collection permissions and asks for the optional ones.
			expect(gecko["strict_min_version"]).toBe("140.0");
		}
		expect(SIGN_IN_DATA).toEqual([
			"personallyIdentifyingInfo",
			"authenticationInfo",
		]);
		// Chrome and Edge have no such key.
		for (const options of [{}, { test: true }, { key: "KEY" }])
			expect(JSON.stringify(createManifest("1.0.0", options))).not.toMatch(
				/data_collection|browser_specific_settings/,
			);
	});

	test("the description is the store summary: at most 132 characters", () => {
		const description = String(createManifest("1.0.0", {})["description"]);
		expect(description.length).toBeLessThanOrEqual(132);
		// It names what the extension does: the tools, navigation and browser
		// control.
		expect(description).toContain("WebMCP tools");
		expect(description).toContain("open pages");
		expect(description).toContain("read, click and type where you allow it");
	});

	test("the development build's key gives the Chrome Web Store id", async () => {
		expect(extensionId(await readKey())).toBe(STORE_ID);
	});

	test("the id is Chrome's: the SHA-256 of the key, written with a to p", () => {
		const der = generateKeyPairSync("rsa", {
			modulusLength: 2048,
		}).publicKey.export({ type: "spki", format: "der" });
		const hex = createHash("sha256").update(der).digest("hex").slice(0, 32);
		const expected = [...hex]
			.map((c) => String.fromCharCode(97 + Number.parseInt(c, 16)))
			.join("");
		expect(extensionId(der.toString("base64"))).toBe(expected);
		expect(expected).toMatch(/^[a-p]{32}$/);
	});

	test("a notice without an MIT text stops the build", () => {
		expect(() => mitText("x", "no licence here")).toThrow("no MIT licence");
		expect(mitText("x", "header\nMIT License\ntext")).toBe("MIT License\ntext");
	});
});

/** A document as far as `pageInfo` reads it. */
function fakeDocument(options: {
	href?: string;
	lang?: string;
	title?: string;
	tools?: number | Error;
}): Document {
	const context =
		options.tools === undefined
			? undefined
			: {
					getTools: async () => {
						if (options.tools instanceof Error) throw options.tools;
						return new Array(options.tools).fill({});
					},
				};
	return {
		location: { href: options.href ?? "https://example.com/a" },
		title: options.title ?? "Example",
		documentElement: { lang: options.lang ?? "" },
		...(context ? { modelContext: context } : {}),
	} as unknown as Document;
}

describe("pageInfo", () => {
	test("a page without WebMCP", async () => {
		expect(await pageInfo(fakeDocument({}))).toEqual({
			url: "https://example.com/a",
			title: "Example",
			webmcp: { available: false, tools: 0 },
		});
	});

	test("an address with a password in its query is reported without it", async () => {
		const info = await pageInfo(
			fakeDocument({ href: "https://example.com/login?pass=hunter2&next=%2F" }),
		);
		expect(info.url).toBe("https://example.com/login?pass=hidden&next=%2F");
	});

	test("Firefox: a page without WebMCP says to reload it (it loaded before tab-mcp had access)", async () => {
		const global = globalThis as { TAB_MCP_FIREFOX?: boolean };
		global.TAB_MCP_FIREFOX = true;
		try {
			expect((await pageInfo(fakeDocument({}))).webmcp).toEqual({
				available: false,
				tools: 0,
				note: FIREFOX_NO_WEBMCP_NOTE,
			});
			expect((await pageInfo(fakeDocument({ tools: 1 }))).webmcp).toEqual({
				available: true,
				tools: 1,
			});
		} finally {
			delete global.TAB_MCP_FIREFOX;
		}
	});

	test("a page with WebMCP and its tools, and its language", async () => {
		expect(await pageInfo(fakeDocument({ lang: " fr ", tools: 3 }))).toEqual({
			url: "https://example.com/a",
			title: "Example",
			language: "fr",
			webmcp: { available: true, tools: 3 },
		});
	});

	test("tools that cannot be counted say why", async () => {
		const info = await pageInfo(
			fakeDocument({ tools: new Error("disallowed by permissions policy") }),
		);
		expect(info.webmcp).toEqual({
			available: true,
			tools: 0,
			error: "disallowed by permissions policy",
		});
	});

	test("the page's title and language are cut: a 2 MB title cannot fill every answer (ES 6)", async () => {
		const info = await pageInfo(
			fakeDocument({ title: "t".repeat(2_000_000), lang: "x".repeat(1000) }),
		);
		expect(info.title.length).toBe(MAX_PAGE_TITLE);
		expect(info.language?.length).toBe(MAX_LANGUAGE);
	});
});

describe("page_info", () => {
	test("read-only, untrusted, and answers for the tab in front", async () => {
		const [tool] = createTools(
			{
				current: async () => ({
					id: 7,
					url: "https://example.com/",
					title: "",
				}),
				page: async (tab) => ({
					url: tab.url,
					title: "From the page",
					webmcp: { available: false, tools: 0 },
				}),
			},
			() => ({
				state: { available: false, tools: [] },
				refresh: async () => {},
				callByName: async () => undefined,
				stateOf: async () => ({ available: false, tools: [] }),
			}),
		);
		expect(tool?.name).toBe("page_info");
		expect(tool?.annotations).toEqual({
			readOnlyHint: true,
			untrustedContentHint: true,
		});
		const options = {} as Parameters<NonNullable<typeof tool>["execute"]>[1];
		expect(await tool?.execute({}, options)).toEqual({
			url: "https://example.com/",
			title: "From the page",
			webmcp: { available: false, tools: 0 },
		});
	});
});

describe("the browser's name (the Chrome build runs in Edge too)", () => {
	const brands = (...names: string[]) => ({
		userAgentData: { brands: names.map((brand) => ({ brand })) },
	});
	const EDGE_UA =
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";
	const CHROME_UA =
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

	test("by the brands: Edge, Chrome; the rest of Chromium has none", () => {
		expect(
			browserNamed(false, {
				...brands("Microsoft Edge", "Not_A Brand", "Chromium"),
				userAgent: EDGE_UA,
			}),
		).toBe("Edge");
		expect(
			browserNamed(false, {
				...brands("Google Chrome", "Not_A Brand", "Chromium"),
				userAgent: CHROME_UA,
			}),
		).toBe("Chrome");
		// Brave, Opera, plain Chromium, Chrome for Testing: no name, also
		// with Chrome's user agent (theirs say "Chrome/" too).
		for (const others of [
			brands("Brave", "Chromium", "Not_A Brand"),
			brands("Opera", "Chromium"),
			brands("Not:A-Brand", "Chromium"),
		])
			expect(
				browserNamed(false, { ...others, userAgent: CHROME_UA }),
			).toBeUndefined();
	});

	test("without brands: Edge by its user agent, else no name", () => {
		expect(browserNamed(false, { userAgent: EDGE_UA })).toBe("Edge");
		expect(browserNamed(false, { userAgent: CHROME_UA })).toBeUndefined();
		expect(browserNamed(false, { userAgent: "Bun/1.4.5" })).toBeUndefined();
		expect(browserNamed(false, undefined)).toBeUndefined();
		// Brands that say nothing (an empty list) leave the user agent.
		expect(browserNamed(false, { ...brands(), userAgent: EDGE_UA })).toBe(
			"Edge",
		);
	});

	test("Firefox is the build's, whatever the user agent says", () => {
		expect(browserNamed(true, { userAgent: EDGE_UA })).toBe("Firefox");
	});

	test("no name: 'Your browser' to start a sentence, 'your browser' within one", () => {
		expect(browserAtStart(undefined)).toBe("Your browser");
		expect(browserWithin(undefined)).toBe("your browser");
		expect(browserAtStart("Edge")).toBe("Edge");
		expect(browserWithin("Edge")).toBe("Edge");
	});
});

describe("refusals", () => {
	test("a hidden address (no grant) is any page", () => {
		expect(noAccess("").message).toContain("may not read this tab yet");
		expect(noAccess("").reason).toBe("hidden");
		expect(noAccess("https://shop.example/").reason).toBe("no-grant");
		// The icon is in the toolbar, not on the tab; the host access button
		// by its label (EQ 6, EQ 9).
		expect(noAccess("").message).toContain("icon in your browser's toolbar");
		expect(noAccess("").message).toContain("Give access to all sites");
	});

	test("browser pages and the Web Store cannot be read at all", () => {
		expect(noAccess("chrome://settings/").message).toContain("browser page");
		expect(noAccess("chrome://settings/").reason).toBe("browser-page");
		const store = noAccess("https://chromewebstore.google.com/detail/x");
		expect(store.message).toContain("Chrome Web Store");
		expect(store.reason).toBe("web-store");
		expect(noAccess("file:///tmp/a.html").reason).toBe("not-site");
	});

	test("the MCP server name is the product's (DEC-193)", () => {
		expect(SERVER_NAME).toBe("tab-mcp-browser-extension");
	});

	test("a web page needs a click or host access", () => {
		expect(noAccess("https://example.com/").message).toContain(
			"The tab-mcp browser extension may not read this tab yet. The user can click its icon in your browser's toolbar",
		);
	});
});

describe("relay address", () => {
	test("https, and plain http only for localhost", () => {
		expect(relayProblem("https://tab-mcp.ractive.ch")).toBeUndefined();
		expect(relayProblem("http://127.0.0.1:8080")).toBeUndefined();
		expect(relayProblem("http://relay.example")).toContain("localhost");
		expect(relayProblem("ftp://relay.example")).toContain("https:");
		expect(relayProblem("nonsense")).toBe("Not an address.");
	});
});

/** A document with WebMCP tools, as the content script reads it. */
function toolDocument(
	tools: { name: string; readOnly: boolean }[],
	mirrored = "",
	result = "ran",
) {
	const executed: string[] = [];
	const registered: Record<string, unknown>[] = tools.map((t) => ({
		name: t.name,
		description: `${t.name}.`,
		inputSchema: { type: "object" },
		annotations: { readOnlyHint: t.readOnly },
	}));
	const doc = {
		location: { href: "https://shop.example/", origin: "https://shop.example" },
		title: "Shop",
		documentElement: {
			lang: "",
			getAttribute: (name: string) =>
				name === "data-tab-mcp-webmcp" ? mirrored : null,
		},
		modelContext: {
			getTools: async () => registered,
			executeTool: async (tool: { name: string }) => {
				executed.push(tool.name);
				return result;
			},
		},
	} as unknown as Document;
	return { doc, executed, registered };
}

/**
 * The call target of `name` as the bridge sends it for `doc`'s tool as
 * listed now, with the read-only claim `readOnly`.
 */
async function target(doc: Document, name: string, readOnly: boolean) {
	const tool = (await pageTools(doc, "doc-A")).tools.find(
		(t) => t.name === name,
	);
	if (tool === undefined) throw new Error(`no tool ${name}`);
	return {
		documentId: "doc-A",
		name,
		readOnly,
		definition: definitionOf(tool),
	};
}

describe("calls in the content script", () => {
	const signal = new AbortController().signal;

	test("a tool registered again with another definition since it was offered never runs (DEC-217)", async () => {
		const changes: Record<string, unknown>[] = [
			{ description: "Publish the draft publicly." },
			{ title: "Publish" },
			{ inputSchema: { type: "object", properties: { to: {} } } },
			{ outputSchema: { type: "object" } },
			{ annotations: { readOnlyHint: false, consequentialHint: true } },
		];
		for (const change of changes) {
			const { doc, executed, registered } = toolDocument([
				{ name: "save", readOnly: false },
			]);
			const offered = await target(doc, "save", false);
			registered[0] = { ...registered[0], ...change };
			expect(await callTool(offered, {}, signal, doc, "doc-A")).toEqual({
				ok: false,
				error:
					"The page's tool save changed since it was offered; it did not run.",
				gone: true,
			});
			expect(executed).toEqual([]);
		}
	});

	test("the same tool registered again with its fields in another order runs (DEC-217)", async () => {
		const { doc, executed, registered } = toolDocument([
			{ name: "save", readOnly: false },
		]);
		const offered = await target(doc, "save", false);
		registered[0] = {
			annotations: { readOnlyHint: false },
			inputSchema: { type: "object" },
			description: "save.",
			name: "save",
		};
		expect(await callTool(offered, {}, signal, doc, "doc-A")).toEqual({
			ok: true,
			value: "ran",
		});
		expect(executed).toEqual(["save"]);
	});

	test("a tool with the draft's execute() (webmcp#420) runs through it, not executeTool; its value as executeTool gives it", async () => {
		const { doc, executed, registered } = toolDocument([
			{ name: "sum", readOnly: true },
			{ name: "nothing", readOnly: true },
			{ name: "words", readOnly: true },
		]);
		const ran: { input: unknown; signal: unknown }[] = [];
		// What `execute()` resolves to: the string of the older drafts, or the
		// value itself (webmcp#426, open).
		const values: Record<string, unknown> = {
			sum: { sum: 3 },
			nothing: undefined,
			words: "three",
		};
		for (const tool of registered)
			tool["execute"] = async (
				input: unknown,
				options: { signal: unknown },
			) => {
				ran.push({ input, signal: options.signal });
				return values[String(tool["name"])];
			};
		const results = [];
		for (const name of ["sum", "nothing", "words"])
			results.push(
				await callTool(
					await target(doc, name, true),
					{ a: 1 },
					signal,
					doc,
					"doc-A",
				),
			);
		expect(results).toEqual([
			{ ok: true, value: '{"sum":3}' },
			{ ok: true, value: null },
			{ ok: true, value: "three" },
		]);
		expect(executed).toEqual([]);
		expect(ran[0]).toEqual({ input: { a: 1 }, signal });
	});

	test("a page whose WebMCP has neither execute() nor executeTool(): the call fails with a reason", async () => {
		const { doc } = toolDocument([{ name: "buy", readOnly: false }]);
		delete (doc as unknown as { modelContext: Record<string, unknown> })
			.modelContext["executeTool"];
		expect(
			await callTool(await target(doc, "buy", false), {}, signal, doc, "doc-A"),
		).toEqual({
			ok: false,
			error: "This page's WebMCP has no way to run a tool.",
		});
	});

	test("a document.modelContext without getTools() is no place to read tools from", async () => {
		const { doc } = toolDocument([{ name: "buy", readOnly: false }]);
		delete (doc as unknown as { modelContext: Record<string, unknown> })
			.modelContext["getTools"];
		expect((await pageInfo(doc)).webmcp).toMatchObject({ available: false });
	});

	test("a call listed from this page, with the same claim, runs", async () => {
		const { doc, executed } = toolDocument([{ name: "buy", readOnly: false }]);
		const listed = await pageTools(doc, "doc-A");
		expect(listed.documentId).toBe("doc-A");
		expect(
			await callTool(await target(doc, "buy", false), {}, signal, doc, "doc-A"),
		).toEqual({ ok: true, value: "ran" });
		expect(executed).toEqual(["buy"]);
	});

	test("a call listed from another page (the tab navigated) never runs", async () => {
		const { doc, executed } = toolDocument([{ name: "buy", readOnly: false }]);
		const result = await callTool(
			await target(doc, "buy", false),
			{},
			signal,
			doc,
			"doc-B",
		);
		expect(result).toMatchObject({ ok: false, gone: true });
		expect(executed).toEqual([]);
	});

	test("a tool whose read-only claim changed since it was listed never runs", async () => {
		// Offered as read-only (no confirmation), now consequential: refused.
		const { doc, executed } = toolDocument([{ name: "buy", readOnly: false }]);
		const result = await callTool(
			await target(doc, "buy", true),
			{},
			signal,
			doc,
			"doc-A",
		);
		expect(result).toMatchObject({ ok: false, gone: true });
		expect(executed).toEqual([]);
	});

	test("tools a tab-mcp page mirrors are offered and called like its own (WM 1)", async () => {
		// `data-tab-mcp-webmcp` says nothing about whether the AI app is paired
		// with the page itself.
		const { doc, executed } = toolDocument(
			[
				{ name: "own", readOnly: true },
				{ name: "mirror", readOnly: true },
			],
			"mirror",
		);
		const listed = await pageTools(doc, "doc-A");
		expect(listed.tools.map((t) => t.name)).toEqual(["own", "mirror"]);
		expect(listed).not.toHaveProperty("mirrored");
		expect(
			await callTool(
				await target(doc, "mirror", true),
				{},
				signal,
				doc,
				"doc-A",
			),
		).toEqual({ ok: true, value: "ran" });
		expect(executed).toEqual(["mirror"]);
	});

	test("a result over the size passed on is refused with its own error (ES 6)", async () => {
		const { doc } = toolDocument(
			[{ name: "big", readOnly: true }],
			"",
			"r".repeat(MAX_SEND_RESULT + 1),
		);
		const result = await callTool(
			await target(doc, "big", true),
			{},
			signal,
			doc,
			"doc-A",
		);
		expect(result).toEqual({
			ok: false,
			error: `It returned ${MAX_SEND_RESULT + 1} characters; the tab-mcp browser extension passes on at most ${MAX_SEND_RESULT}.`,
		});
	});

	test("a tool is sent with what the bridge uses: readOnlyHint, debugging, consequentialHint, outputSchema (WM 3, WM 8)", async () => {
		const outputSchema = { type: "object", properties: { n: {} } };
		const doc = {
			location: {
				href: "https://shop.example/",
				origin: "https://shop.example",
			},
			title: "Shop",
			documentElement: { lang: "" },
			modelContext: {
				getTools: async () => [
					{
						name: "typed",
						description: "d",
						outputSchema,
						annotations: {
							readOnlyHint: true,
							consequentialHint: true,
							untrustedContentHint: true,
							debugging: true,
						},
					},
					{
						name: "huge",
						description: "d",
						outputSchema: { type: "object", description: "z".repeat(17000) },
					},
					{
						name: "add",
						description: "d",
						annotations: {
							consequentialHint: false,
							debugging: false,
							readOnlyHint: false,
							untrustedContentHint: false,
						},
					},
					{
						name: "odd",
						description: "d",
						annotations: { consequentialHint: "yes" },
					},
					// Registered without naturalLanguageProperties: for other
					// documents, not for an agent (the draft, §3, §5.2).
					{
						name: "hidden",
						title: "",
						description: "",
						inputSchema: null,
						outputSchema: null,
						annotations: null,
					},
				],
				executeTool: async () => "ran",
			},
		} as unknown as Document;
		const listed = await pageTools(doc, "doc-A");
		expect(listed.tools).toEqual([
			{
				name: "typed",
				description: "d",
				outputSchema,
				annotations: {
					readOnlyHint: true,
					debugging: true,
					consequentialHint: true,
				},
			},
			// An output schema over 16 KB is left out; the tool is not. No
			// annotations: every hint false, the draft's default (DEC-245).
			{
				name: "huge",
				description: "d",
				annotations: {
					readOnlyHint: false,
					debugging: false,
					consequentialHint: false,
				},
			},
			{
				name: "add",
				description: "d",
				annotations: {
					readOnlyHint: false,
					debugging: false,
					consequentialHint: false,
				},
			},
			// A hint that is no boolean (not from Chrome) is as none.
			{
				name: "odd",
				description: "d",
				annotations: {
					readOnlyHint: false,
					debugging: false,
					consequentialHint: false,
				},
			},
		]);
	});

	test("what a page sends is capped", async () => {
		const { doc } = toolDocument(
			Array.from({ length: 300 }, (_, i) => ({
				name: `t${i}`,
				readOnly: true,
			})),
		);
		const listed = await pageTools(doc, "doc-A");
		expect(listed.tools.length).toBe(256);
		expect(listed.more).toBe(44);
	});
});

/** A `document.modelContext` that counts its `getTools()` calls. */
class CountingContext extends EventTarget {
	calls = 0;
	/** Resolves the calls still waiting, if `hold` kept them waiting. */
	readonly waiting: (() => void)[] = [];
	hold = false;
	tools = [
		{ name: "a", description: "A.", annotations: { readOnlyHint: true } },
	];

	getTools(): Promise<typeof this.tools> {
		this.calls++;
		const tools = [...this.tools];
		if (!this.hold) return Promise.resolve(tools);
		return new Promise((resolve) => this.waiting.push(() => resolve(tools)));
	}

	executeTool(): Promise<string> {
		return Promise.resolve("ran");
	}

	release(): void {
		for (const resolve of this.waiting.splice(0)) resolve();
	}
}

describe("reading the page's tools rarely (DEC-177)", () => {
	const setup = () => {
		const context = new CountingContext();
		let now = 1_000;
		const reads = new ToolReads(context, () => now);
		return {
			context,
			reads,
			advance: (ms: number) => {
				now += ms;
			},
		};
	};

	test("the reads after a load (list, page info, again) are one getTools()", async () => {
		const context = new CountingContext();
		const doc = {
			location: {
				href: "https://shop.example/",
				origin: "https://shop.example",
			},
			title: "Shop",
			documentElement: { lang: "" },
			modelContext: context,
		} as unknown as Document;
		context.hold = true;
		const first = Promise.all([pageTools(doc, "doc-A"), pageInfo(doc)]);
		context.release();
		const [listed, info] = await first;
		expect(listed.tools.map((t) => t.name)).toEqual(["a"]);
		expect(info.webmcp).toEqual({ available: true, tools: 1 });
		await pageTools(doc, "doc-A");
		await pageInfo(doc);
		expect(context.calls).toBe(1);
	});

	test("a read is shared for SHARE_READ_MS after it started, then read again", async () => {
		const { context, reads, advance } = setup();
		await reads.get();
		advance(SHARE_READ_MS - 1);
		await reads.get();
		expect(context.calls).toBe(1);
		advance(1);
		await reads.get();
		expect(context.calls).toBe(2);
	});

	test("toolchange: the next read is a new one, also over a read still in flight", async () => {
		const { context, reads } = setup();
		await reads.get();
		context.tools.push({
			name: "b",
			description: "B.",
			annotations: { readOnlyHint: true },
		});
		context.dispatchEvent(new Event("toolchange"));
		expect((await reads.get()).map((t) => t.name)).toEqual(["a", "b"]);
		expect(context.calls).toBe(2);
		// In flight when the page's tools change: not shared after.
		context.hold = true;
		const old = reads.get();
		context.tools.pop();
		context.dispatchEvent(new Event("toolchange"));
		const now = reads.get();
		expect(context.calls).toBe(3);
		context.release();
		expect((await old).map((t) => t.name)).toEqual(["a", "b"]);
		expect((await now).map((t) => t.name)).toEqual(["a"]);
		expect((await reads.get()).map((t) => t.name)).toEqual(["a"]);
		expect(context.calls).toBe(3);
	});

	test("a call shares only a read in flight, never one that is done", async () => {
		const { context, reads, advance } = setup();
		await reads.get();
		await reads.get({ fresh: true });
		expect(context.calls).toBe(2);
		advance(SHARE_READ_MS);
		context.hold = true;
		const listing = reads.get();
		const calling = reads.get({ fresh: true });
		expect(context.calls).toBe(3);
		context.release();
		await Promise.all([listing, calling]);
		await reads.get();
		expect(context.calls).toBe(3);
	});

	test("a failed read is shared like an answer", async () => {
		const failing = {
			calls: 0,
			getTools() {
				this.calls++;
				return Promise.reject(new Error("disallowed"));
			},
		};
		const reads = new ToolReads(failing as unknown as CountingContext, () => 0);
		await expect(reads.get()).rejects.toThrow("disallowed");
		await expect(reads.get()).rejects.toThrow("disallowed");
		expect(failing.calls).toBe(1);
	});
});

describe("asking a tab's content script", () => {
	/** Chrome's tabs and scripting, as `ask` uses them, set by each test. */
	function stubChrome(stub: {
		sendMessage: () => Promise<unknown>;
		status?: string;
		inject?: () => Promise<unknown>;
		/** Host access for the page (`permissions.contains`); none by default. */
		hostAccess?: boolean;
	}) {
		const injected: number[] = [];
		/** Each injection, in order: the content script's file, or a function. */
		const injections: string[] = [];
		const before = (globalThis as { chrome?: unknown }).chrome;
		(globalThis as { chrome?: unknown }).chrome = {
			tabs: {
				sendMessage: stub.sendMessage,
				get: async () => ({ status: stub.status ?? "complete" }),
			},
			permissions: { contains: async () => stub.hostAccess === true },
			scripting: {
				executeScript: async ({
					target,
					files,
					func,
				}: {
					target: { tabId: number };
					files?: string[];
					func?: () => void;
				}) => {
					if (func !== undefined) {
						// Run here, on this test's global: what it leaves is the
						// content script's world as it starts.
						func();
						injections.push("func");
						return [];
					}
					injections.push(String(files));
					injected.push(target.tabId);
					return stub.inject?.();
				},
			},
		};
		return {
			injected,
			injections,
			restore: () => {
				(globalThis as { chrome?: unknown }).chrome = before;
			},
		};
	}
	const tab = { id: 4, url: "https://shop.example/", title: "Shop" };

	test("a page that does not answer is given up, so it cannot hold every tab (ES 1)", async () => {
		const chrome = stubChrome({ sendMessage: () => new Promise(() => {}) });
		try {
			await expect(ask(tab, { type: "webmcp-list" }, 50)).rejects.toThrow(
				"did not answer within",
			);
		} finally {
			chrome.restore();
		}
	});

	test("only pages of http(s) sites, also where a click granted a file: page (DEC-142)", async () => {
		let sent = 0;
		const chrome = stubChrome({
			sendMessage: async () => {
				sent++;
				return { ok: true };
			},
		});
		try {
			await expect(
				ask(
					{ ...tab, url: "file:///home/me/report.html" },
					{ type: "page-info" },
				),
			).rejects.toThrow("works only on pages of http(s) sites");
			expect(sent).toBe(0);
			expect(chrome.injected).toEqual([]);
		} finally {
			chrome.restore();
		}
	});

	test("a page still loading gets the content script all the same (EQ 15)", async () => {
		let sent = 0;
		const chrome = stubChrome({
			status: "loading",
			sendMessage: async () => {
				if (sent++ === 0) throw new Error("Receiving end does not exist.");
				return { ok: true, value: null };
			},
		});
		try {
			expect(await ask(tab, { type: "page-info" })).toEqual({
				ok: true,
				value: null,
			});
			expect(chrome.injected).toEqual([4]);
		} finally {
			chrome.restore();
		}
	});

	test("without host access for the page the content script is told it came by a click, first; with host access not (review of PR 234)", async () => {
		for (const hostAccess of [false, true]) {
			let sent = 0;
			const chrome = stubChrome({
				hostAccess,
				sendMessage: async () => {
					if (sent++ === 0) throw new Error("Receiving end does not exist.");
					return { ok: true, value: null };
				},
			});
			const world = globalThis as { tabMcpByClick?: true };
			try {
				await ask(tab, { type: "page-info" });
				// The flag first, at once (a click's gesture reaches the page with
				// the first injection); with host access taken away again; then
				// the script.
				expect(chrome.injections).toEqual(
					hostAccess ? ["func", "func", "content.js"] : ["func", "content.js"],
				);
				expect(world.tabMcpByClick).toBe(hostAccess ? undefined : true);
			} finally {
				delete world.tabMcpByClick;
				chrome.restore();
			}
		}
	});

	test("putting it in fails: still loading, or not allowed, says which", async () => {
		const refused = async () => {
			throw new Error("Cannot access contents of the page.");
		};
		const missing = async () => {
			throw new Error("Receiving end does not exist.");
		};
		let chrome = stubChrome({
			status: "loading",
			sendMessage: missing,
			inject: refused,
		});
		try {
			await expect(ask(tab, { type: "page-info" })).rejects.toThrow(
				"still loading",
			);
		} finally {
			chrome.restore();
		}
		chrome = stubChrome({ sendMessage: missing, inject: refused });
		try {
			await expect(ask(tab, { type: "page-info" })).rejects.toThrow(
				"may not read this tab",
			);
		} finally {
			chrome.restore();
		}
	});

	test("a call whose page went away: before it ran (gone) or while it ran (navigated, WM 2)", () => {
		expect(
			callFailed(
				new Error(
					"Could not establish connection. Receiving end does not exist.",
				),
			),
		).toMatchObject({ ok: false, gone: true });
		expect(callFailed(new Error("No tab with id: 4."))).toMatchObject({
			gone: true,
		});
		expect(
			callFailed(
				new Error(
					"A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received",
				),
			),
		).toMatchObject({ ok: false, navigated: true });
		expect(
			callFailed(
				new Error("The message port closed before a response was received."),
			),
		).toMatchObject({ navigated: true });
		expect(
			callFailed(
				new Error(
					"The page keeping the extension port is moved into back/forward cache, so the message channel is closed.",
				),
			),
		).toMatchObject({ navigated: true });
		// Anything else: a plain failure, nothing says the tool ran.
		const other = callFailed(new Error("An unexpected error occurred"));
		expect(other).toEqual({
			ok: false,
			error: "The call did not reach the page: An unexpected error occurred",
		});
	});
});

describe("Firefox's sidebar for a question", () => {
	const action = (open: boolean[]) => {
		const calls: string[] = [];
		const fake: SidebarAction = {
			open: () => {
				calls.push("open");
				return Promise.resolve();
			},
			isOpen: ({ windowId }) => {
				calls.push(`isOpen ${windowId}`);
				return Promise.resolve(open.shift() ?? false);
			},
			setPanel: async () => {},
		};
		return { fake, calls };
	};

	test("opened at once (in the gesture), and open in the question's window", async () => {
		const { fake, calls } = action([true]);
		const opened = openSidebar(fake, 7);
		expect(calls).toEqual(["open"]);
		await opened;
		expect(calls).toEqual(["open", "isOpen 7"]);
	});

	test("opened in another window (the one in front): refused, so a notification follows", async () => {
		const { fake } = action([false]);
		await expect(openSidebar(fake, 7)).rejects.toThrow("another window");
	});

	test("no sidebarAction: refused", async () => {
		await expect(openSidebar(undefined, 7)).rejects.toThrow("no sidebarAction");
	});
});

describe("Firefox: a sign-in asks for the data it sends first", () => {
	function gate(answer: () => Promise<boolean>) {
		const sent: PanelCommand[] = [];
		const asked: unknown[] = [];
		const request: RequestDataCollection = (permissions) => {
			asked.push(permissions);
			return answer();
		};
		const send = askBeforeSignIn((command) => sent.push(command), request);
		return { send, sent, asked };
	}
	const SIGN_IN: PanelCommand = { type: "sign-in", provider: "google" };
	const settle = () => Bun.sleep(0);

	test("asked at once in the click; allowed (or allowed before: Firefox does not ask again), the sign-in starts", async () => {
		const { send, sent, asked } = gate(() => Promise.resolve(true));
		send(SIGN_IN);
		// In the click's gesture: before any await.
		expect(asked).toEqual([
			{ data_collection: ["personallyIdentifyingInfo", "authenticationInfo"] },
		]);
		expect(sent).toEqual([]);
		await settle();
		expect(sent).toEqual([SIGN_IN]);
	});

	test("declined: no sign-in, the worker says why", async () => {
		const { send, sent } = gate(() => Promise.resolve(false));
		send(SIGN_IN);
		await settle();
		expect(sent).toEqual([{ type: "sign-in-declined" }]);
	});

	test("not asked (Firefox refused the request, or it threw): no sign-in either", async () => {
		const refused = gate(() =>
			Promise.reject(new Error("only from a user input handler")),
		);
		refused.send(SIGN_IN);
		await settle();
		expect(refused.sent).toEqual([{ type: "sign-in-declined" }]);
		const threw = gate(() => {
			throw new Error("no data_collection");
		});
		threw.send(SIGN_IN);
		await settle();
		expect(threw.sent).toEqual([{ type: "sign-in-declined" }]);
	});

	test("every other command goes as it is, without asking", () => {
		const { send, sent, asked } = gate(() => Promise.resolve(false));
		send({ type: "sign-out" });
		send({ type: "connect" });
		expect(sent).toEqual([{ type: "sign-out" }, { type: "connect" }]);
		expect(asked).toEqual([]);
	});

	test("the worker takes sign-in-declined from the panel", () => {
		expect(parseCommand({ type: "sign-in-declined" })).toEqual({
			type: "sign-in-declined",
		});
	});
});

describe("Chrome's page-world polyfill: the content script's port", () => {
	afterEach(() => jest.useRealTimers());

	test("a hello that comes late (a page busy after its load) still counts", async () => {
		const win = {
			postMessage: (
				_message: unknown,
				_origin: string,
				ports: MessagePort[],
			) => {
				const port = ports[0] as MessagePort;
				port.onmessage = (event) => {
					const request = event.data as { type: string; id: number };
					if (request.type === "list")
						port.postMessage({ type: "tools", id: request.id, tools: [] });
				};
				setTimeout(() => port.postMessage({ type: "hello" }), 60_000);
			},
		} as unknown as Window;
		// A minute on a fake clock: the code has no time limit on the hello.
		jest.useFakeTimers();
		const connecting = connectPolyfill(win);
		jest.advanceTimersByTime(60_000);
		const context = await connecting;
		expect(await context.getTools()).toEqual([]);
	});
});

describe("the polyfill's registry: taken over by the next content script (Firefox)", () => {
	const tool = (name: string) => ({
		name,
		description: name,
		execute: () => name,
	});

	test("records and restore keep the order, signals and provideContext's tools, without a change event", () => {
		const first = new ToolRegistry(() => {});
		const controller = new AbortController();
		first.provide([tool("c"), tool("e")]);
		first.register(tool("a"));
		first.register(tool("b"), controller.signal);
		let changes = 0;
		const next = new ToolRegistry(() => changes++);
		next.restore(first.records());
		expect(changes).toBe(0);
		expect(next.list().map((t) => t.name)).toEqual(["c", "e", "a", "b"]);
		// The signal still ends its tool; provideContext still replaces its own.
		controller.abort();
		expect(next.list().map((t) => t.name)).toEqual(["c", "e", "a"]);
		next.provide([tool("d")]);
		expect(next.list().map((t) => t.name)).toEqual(["a", "d"]);
		expect(changes).toBe(2);
	});

	describe("code review 2026-11-22, CR-04: provideContext owns its registrations, not their names", () => {
		/** "save" given by provideContext, unregistered, then registered on its own. */
		const independent = () => {
			const registry = new ToolRegistry(() => {});
			registry.provide([{ ...tool("save"), description: "old context" }]);
			registry.unregister("save");
			registry.register({ ...tool("save"), description: "independent tool" });
			return registry;
		};
		const description = (registry: ToolRegistry) =>
			registry.get("save")?.info.description;

		test("the next provideContext() leaves the tool registered on its own", () => {
			const registry = independent();
			registry.provide([]);
			expect(description(registry)).toBe("independent tool");
		});

		test("a new context with a tool of that name does not replace it", () => {
			const registry = independent();
			registry.provide([{ ...tool("save"), description: "new context" }]);
			expect(description(registry)).toBe("independent tool");
			registry.provide([]);
			expect(description(registry)).toBe("independent tool");
		});

		test("records() and restore() keep it the page's own", () => {
			const registry = independent();
			registry.provide([tool("other")]);
			const records = registry.records();
			expect(records.map((r) => [r.tool.name, r.provided])).toEqual([
				["save", false],
				["other", true],
			]);
			const next = new ToolRegistry(() => {});
			next.restore(records);
			next.provide([]);
			expect(next.list().map((t) => t.name)).toEqual(["save"]);
		});
	});

	test("a record that no longer reads as a tool is left out", () => {
		const next = new ToolRegistry(() => {});
		next.restore([
			{ tool: { name: "" }, provided: false },
			{ tool: tool("ok"), provided: false },
			{ tool: { name: "" }, provided: true },
			{ tool: tool("given"), provided: true },
		]);
		expect(next.list().map((t) => t.name)).toEqual(["ok", "given"]);
		next.provide([]);
		expect(next.list().map((t) => t.name)).toEqual(["ok"]);
	});

	describe("toolManager's shape (webmcp#416, iteration 58)", () => {
		const nested = (name: string, about: Record<string, unknown> = {}) => ({
			name,
			naturalLanguageProperties: {
				title: "Sum",
				description: `${name}.`,
				inputSchema: { type: "object" },
				outputSchema: { type: "object" },
				annotations: { readOnlyHint: true },
				...about,
			},
			execute: () => name,
		});

		test("both shapes go into one registry and are listed alike", () => {
			const registry = new ToolRegistry(() => {});
			registry.register(tool("flat"));
			registry.register(nested("deep"), undefined, true);
			expect(registry.list()).toEqual([
				{ name: "flat", description: "flat" },
				{
					name: "deep",
					title: "Sum",
					description: "deep.",
					inputSchema: { type: "object" },
					outputSchema: { type: "object" },
					annotations: {
						consequentialHint: false,
						debugging: false,
						readOnlyHint: true,
						untrustedContentHint: false,
					},
				},
			]);
			// One name, whichever shape took it first.
			expect(
				kindOf(() => registry.register(nested("flat"), undefined, true)),
			).toBe("InvalidStateError");
			expect(kindOf(() => registry.register(tool("deep")))).toBe(
				"InvalidStateError",
			);
			expect(registry.get("deep")?.execute()).toBe("deep");
		});

		test("checked as the draft checks it: required members and object schemas (TypeError), the name and an empty description (InvalidStateError)", () => {
			const read = (raw: unknown) => kindOf(() => readTool(raw, true));
			const { naturalLanguageProperties: _, ...bare } = nested("bare");
			// Without them: registered, listed as getTools() lists such a tool,
			// which the content script leaves out (DEC-245).
			expect(read(bare)).toBe("none");
			expect(readTool(bare, true).info).toEqual({
				name: "bare",
				description: "",
				inputSchema: null,
				outputSchema: null,
			});
			expect(forAgent(readTool(bare, true).info)).toBe(false);
			expect(forAgent(readTool(nested("t"), true).info)).toBe(true);
			expect(read({ ...bare, name: "a b" })).toBe("InvalidStateError");
			expect(read({ ...bare, naturalLanguageProperties: null })).toBe(
				"TypeError",
			);
			expect(read({ ...bare, naturalLanguageProperties: "words" })).toBe(
				"TypeError",
			);
			for (const member of ["description", "inputSchema", "outputSchema"])
				expect(read(nested("t", { [member]: undefined }))).toBe("TypeError");
			expect(read(nested("t", { inputSchema: "object" }))).toBe("TypeError");
			expect(read(nested("t", { outputSchema: { toJSON: () => 1 } }))).toBe(
				"TypeError",
			);
			expect(read(nested("a b"))).toBe("InvalidStateError");
			expect(read(nested("t", { description: "" }))).toBe("InvalidStateError");
			expect(read(nested("t", { annotations: "consequential" }))).toBe(
				"TypeError",
			);
			expect(
				read(nested("t", { title: undefined, annotations: undefined })),
			).toBe("none");
			// The flat shape is read as before: its members, not the nested ones.
			expect(readTool(nested("t")).info).toEqual({
				name: "t",
				description: "",
			});
		});

		test("records and restore keep a tool's shape", () => {
			const first = new ToolRegistry(() => {});
			first.register(nested("deep"), undefined, true);
			first.register(tool("flat"));
			const records = first.records();
			expect(records.map((r) => r.nested === true)).toEqual([true, false]);
			const next = new ToolRegistry(() => {});
			next.restore(records);
			expect(next.list()).toEqual(first.list());
		});
	});

	test("annotations are listed as Chrome lists them (DEC-214)", () => {
		const annotations = (value?: unknown) =>
			readTool({
				...tool("t"),
				...(value === undefined ? {} : { annotations: value }),
			}).info.annotations;
		const none = {
			consequentialHint: false,
			debugging: false,
			readOnlyHint: false,
			untrustedContentHint: false,
		};
		expect(annotations()).toBeUndefined();
		expect(annotations({})).toEqual(none);
		expect(annotations(null)).toEqual(none);
		expect(annotations({ readOnlyHint: false })).toEqual(none);
		expect(annotations({ consequentialHint: "yes", other: true })).toEqual({
			...none,
			consequentialHint: true,
		});
		expect(() => annotations("consequential")).toThrow(PageError);
	});

	/** The kind of `PageError` `run` throws, or "none". */
	const kindOf = (run: () => void) => {
		try {
			run();
			return "none";
		} catch (error) {
			return error instanceof PageError ? error.kind : String(error);
		}
	};

	test("provideContext with an invalid tool changes nothing; at most MAX_TOOLS tools over registerTool and provideContext (QuotaExceededError)", () => {
		const registry = new ToolRegistry(() => {});
		registry.register(tool("kept"));
		registry.provide([tool("given")]);
		// All read and checked first: one invalid tool, and nothing changes.
		expect(
			kindOf(() => registry.provide([tool("ok_one"), { name: "broken" }])),
		).toBe("TypeError");
		expect(registry.list().map((t) => t.name)).toEqual(["kept", "given"]);
		// The limit holds over all the page's tools, both ways of giving them.
		for (let i = 0; registry.list().length < MAX_TOOLS - 1; i++)
			registry.register(tool(`r${i}`));
		expect(
			kindOf(() =>
				registry.provide(Array.from({ length: 3 }, (_, i) => tool(`p${i}`))),
			),
		).toBe("QuotaExceededError");
		expect(registry.list()).toHaveLength(MAX_TOOLS - 1);
		registry.register(tool("last"));
		expect(registry.list()).toHaveLength(MAX_TOOLS);
		expect(kindOf(() => registry.register(tool("one_more")))).toBe(
			"QuotaExceededError",
		);
		expect(registry.list()).toHaveLength(MAX_TOOLS);
	});

	test("a tool's result as Chrome's executeTool gives it: a string as it is, nothing as null, anything else as its JSON, a page's object read through its wrapper (Firefox)", () => {
		expect(resultText("Hello")).toBe("Hello");
		expect(resultText(undefined)).toBeNull();
		expect(resultText(null)).toBeNull();
		const mcp = { content: [{ type: "text", text: "from an MCP result" }] };
		expect(resultText(mcp)).toBe(JSON.stringify(mcp));
		// A page-realm object in Firefox: its JSON is the page's own object's.
		expect(resultText({ wrappedJSObject: mcp })).toBe(JSON.stringify(mcp));
		expect(resultText(() => {})).toBeNull();
	});
});
