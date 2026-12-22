/**
 * The Firefox smoke (iteration 50, task 7), on every pull request: what is
 * Firefox's own and not proven by the Chrome tests or the unit tests. The
 * WebMCP the extension gives the page (`exportFunction`, Xrays, a page-realm
 * signal and `toolchange`), the relay admitting `moz-extension://`, the
 * panel's focus rules, notifications as Firefox has them (the recorder and
 * its real API), the page's own object, dead objects after a reload, and
 * the client library across Firefox's worlds. The rest of Firefox runs in
 * firefox-full.browser.test.ts (browser-full.yml); `bun run test:browser
 * firefox` runs both.
 *
 * Needs Firefox 140 or newer (`FIREFOX_PATH`, or the pinned test Firefox,
 * test/browsers.ts): required in CI, skipped elsewhere without it.
 */

import {
	afterAll,
	beforeAll,
	describe,
	expect,
	setDefaultTimeout,
	test,
} from "bun:test";
import { browserTests } from "../../../test/browser-gate.ts";
import { step } from "../../../test/step.ts";
import { FIREFOX_ID } from "../scripts/build.ts";
import { TEST_NOTIFICATION_GUARD_MS } from "../src/worker/questions.ts";
import { NO_SIGN_IN_HERE } from "../src/worker/signin.ts";
import { findFirefox, Tab } from "./firefox.ts";
import {
	answerInPanel,
	type CallResult,
	call,
	clickIcon,
	closeRealSidebar,
	findPanel,
	inBackground,
	notificationFor,
	OWN_TOOLS,
	openRealSidebar,
	PAGE_TOOLS,
	PANEL,
	recorded,
	SharedFirefox,
	type Stack,
	sidebarTexts,
	start,
	UUID,
	useFirefox,
	waitForTools,
} from "./firefox-e2e.ts";
import { glowsWhileCalling } from "./glow.ts";
import { NOTHING_GREYED, OWN_CLICKS } from "./own-clicks.ts";
import { picturesThroughTheExtension } from "./pictures.ts";
import { listsTheCalls } from "./recent-calls.ts";
import { toolManagerPage } from "./tool-manager.ts";

setDefaultTimeout(30_000);

const firefoxOk = useFirefox(browserTests ? findFirefox() : undefined);

/** One Firefox for the file; each block installs the add-on anew in it. */
const firefox = new SharedFirefox();
afterAll(() => firefox.close());

describe.skipIf(!firefoxOk)("the Firefox build (the test build)", () => {
	let stack: Stack;

	beforeAll(async () => {
		stack = await start("webmcp.html", {}, firefox);
	}, 90_000);

	afterAll(async () => {
		await stack?.client.close();
		await stack?.stop();
	});

	test("the page finds document.modelContext as it loads, and registers", async () => {
		expect(
			await stack.tab.eval(
				`typeof document.modelContext?.registerTool + " " + ("modelContext" in navigator)`,
			),
		).toBe("function true");
		const tools = await stack.tab.eval<{ name: string }[]>(
			"document.modelContext.getTools()",
		);
		expect(tools.map((t) => t.name).sort()).toEqual([
			"get_greeting",
			"mcp_result",
			"mirrored_tool",
			"place_order",
			"slow_tool",
		]);
	});

	test("the AI app gets page_info, webmcp_tools and the page's tools", async () => {
		await step(
			"the AI app gets page_info, webmcp_tools and the page's tools",
			async () => {
				const names = await waitForTools(
					stack,
					(n) => n.length >= OWN_TOOLS.length + PAGE_TOOLS.length,
				);
				expect(names).toEqual([...OWN_TOOLS, ...PAGE_TOOLS].sort());
				const { tools } = await stack.client.listTools();
				const greeting = tools.find((t) => t.name === "page_get_greeting");
				expect(greeting?.description).toBe(
					`From ${stack.site}: Greets a name.`,
				);
				expect(greeting?.annotations?.readOnlyHint).toBe(true);
			},
		);
		await step(
			"page_info tells the page in front and its WebMCP tools",
			async () => {
				const result = await call(stack, "page_info");
				expect(result.structuredContent).toEqual({
					url: `${stack.site}/webmcp.html`,
					title: "Page with WebMCP tools",
					language: "de-CH",
					webmcp: { available: true, tools: 5 },
				});
			},
		);
		await step(
			"list_tabs names the page's tab, in front, not the panel's; page_info and webmcp_tools reach it by its id (DEC-230)",
			async () => {
				const listed = (await call(stack, "list_tabs")).structuredContent as {
					tabs: { tab: string; url: string; inFront?: true }[];
					note: string;
				};
				expect(listed.note).toStartWith("Nothing is pinned");
				const page = listed.tabs.find(
					(t) => t.url === `${stack.site}/webmcp.html`,
				);
				expect(page?.inFront).toBe(true);
				expect(
					listed.tabs.some((t) => t.url.startsWith("moz-extension:")),
				).toBe(false);
				const result = await call(stack, "page_info", { tab: page?.tab });
				expect(result.structuredContent).toMatchObject({
					url: `${stack.site}/webmcp.html`,
				});
				// webmcp_tools names the tab as list_tabs does: a string.
				const tools = await call(stack, "webmcp_tools", { tab: page?.tab });
				expect(tools.structuredContent).toMatchObject({ tab: page?.tab });
			},
		);
		await step(
			"a read-only tool runs at once, with the page's answer",
			async () => {
				const result = await call(stack, "page_get_greeting", { name: "Ada" });
				expect(result.isError).toBeFalsy();
				expect(result.content).toEqual([{ type: "text", text: "Hello, Ada!" }]);
				expect(await stack.tab.eval("window.calls.at(-1)")).toEqual([
					"get_greeting",
					"Ada",
				]);
			},
		);
		await step(
			"an MCP result from the page passes as its content",
			async () => {
				expect((await call(stack, "page_mcp_result")).content).toEqual([
					{ type: "text", text: "from an MCP result" },
				]);
			},
		);
		// The page's inputSchema reached the worker through the polyfill: the
		// tool's schema refuses a wrong argument (the checks themselves:
		// bridge.test.ts).
		await step(
			"a wrong argument is refused with the schema's message, and the page's tool does not run",
			async () => {
				const before = await stack.tab.eval<number>("window.calls.length");
				const result = await call(stack, "page_get_greeting", { name: 42 });
				expect(result.isError).toBe(true);
				expect(result.content[0]?.text).toContain(
					'Invalid arguments for tool page_get_greeting: #/name Instance type "number" is invalid. Expected "string".',
				);
				expect(await stack.tab.eval("window.calls.length")).toBe(before);
			},
		);
		await step("cancelling a call aborts the page's signal", async () => {
			const controller = new AbortController();
			const pending = call(
				stack,
				"page_slow_tool",
				{},
				{ signal: controller.signal },
			);
			await stack.tab.waitFor("window.slowStarted === true");
			controller.abort();
			await pending.catch(() => {});
			await stack.tab.waitFor("window.aborted === true");
		});
		await step(
			"the list follows toolchange: a tool registered later, and one whose signal aborts",
			async () => {
				await stack.tab.eval(`(() => {
				window.later = new AbortController();
				return document.modelContext.registerTool({
					name: "registered_later",
					description: "Registered after the load.",
					annotations: { readOnlyHint: true },
					execute: () => "later",
				}, { signal: window.later.signal });
			})()`);
				await waitForTools(stack, (n) => n.includes("page_registered_later"));
				expect((await call(stack, "page_registered_later")).content).toEqual([
					{ type: "text", text: "later" },
				]);
				await stack.tab.eval("window.later.abort()");
				await waitForTools(stack, (n) => !n.includes("page_registered_later"));
			},
		);
	}, 220_000);

	test("what the user's own clicks move greys no switch: the first Details after unfolding, Always allow all", async () => {
		expect(await stack.panel.eval<unknown>(OWN_CLICKS)).toEqual(NOTHING_GREYED);
	});

	test("a tool not marked read-only asks in the panel first; the AI access switch glows while it runs and for the hold after (DEC-225)", async () => {
		let allowed: Promise<CallResult> | undefined;
		const result = await glowsWhileCalling(
			(expression) => stack.panel.eval(expression),
			() => {
				allowed = call(stack, "page_place_order", { item: "tea" });
				return allowed;
			},
			() =>
				answerInPanel(stack, "allow").catch(async (error: unknown) => {
					// How the call ended, if it did: why no question showed.
					const ended = await Promise.race([
						allowed,
						Bun.sleep(1000).then(() => "pending"),
					]);
					throw new Error(
						`${String(error)}\nThe call: ${JSON.stringify(ended)}`,
					);
				}),
		);
		expect(result.content[0]?.text).toContain("tea");
		const declined = call(stack, "page_place_order", { item: "coffee" });
		await answerInPanel(stack, "deny");
		expect((await declined).isError).toBe(true);
		expect(await stack.tab.eval("window.calls.map((c) => c[1])")).not.toContain(
			"coffee",
		);
	});

	test("Recent activity lists a read-only call and a declined one, newest first, at once (DEC-226, iteration 61)", async () => {
		await listsTheCalls(
			(expression) => stack.panel.eval(expression),
			() => call(stack, "page_get_greeting", { name: "Ada" }),
			async () => {
				const declined = call(stack, "page_place_order", { item: "tea" });
				await answerInPanel(stack, "deny");
				expect((await declined).isError).toBe(true);
			},
			new URL(stack.site).host,
		);
	});

	test("a question is a notification too: recorded with its text, and answered through it", async () => {
		// The panel is in another window than the page: the question also goes
		// out as a notification, which the Firefox test build records
		// (src/worker/notifications.ts, DEC-220) instead of showing.
		const asked = call(stack, "page_place_order", { item: "recorded" });
		const [id, shown] = await notificationFor(stack, "recorded");
		expect(shown.title).toMatch(/^Allow .+\?$/);
		expect(shown.message).toContain("wants to run");
		expect(shown.contextMessage).toContain("localhost");
		expect(shown.iconUrl).toBe(`moz-extension://${UUID}/icons/icon-128.png`);
		// Firefox's notifications have neither (notificationOptions).
		expect(shown.buttons).toBeUndefined();
		expect(shown.requireInteraction).toBeUndefined();
		// Past the guard against an Allow that comes too soon.
		await Bun.sleep(TEST_NOTIFICATION_GUARD_MS * 2);
		await inBackground(
			stack,
			`bg.tabMcpNotificationButton(${JSON.stringify(id)}, 0)`,
		);
		const result = await asked;
		expect(result.isError).toBeFalsy();
		expect(result.content[0]?.text).toContain("recorded");
		// Answered: the notification is cleared.
		expect(Object.keys(await recorded(stack))).not.toContain(id);
	});

	test("a click on a question's notification: the panel in a window of its own beside the page's (Firefox gives the click no gesture for the sidebar); Allow there answers", async () => {
		const asked = call(stack, "page_place_order", { item: "clicked" });
		const [id] = await notificationFor(stack, "clicked");
		const pageWindow = await stack.panel.eval<number>(
			`browser.tabs.query({}).then((t) => t.find((x) => (x.url ?? "").startsWith(${JSON.stringify(stack.site)})).windowId)`,
		);
		// As Firefox calls it: no user gesture.
		await inBackground(
			stack,
			`bg.tabMcpNotificationClicked(${JSON.stringify(id)})`,
		);
		const url = `${PANEL}?window=${pageWindow}`;
		let found: { context: string } | undefined;
		for (
			const end = Date.now() + 10_000;
			found === undefined && Date.now() < end;
			await Bun.sleep(100)
		)
			found = (await stack.firefox.tabs()).find((t) =>
				t.url.startsWith(`${PANEL}?`),
			);
		if (found === undefined)
			throw new Error(
				`no panel window; the tabs: ${JSON.stringify(await stack.firefox.tabs())}`,
			);
		const panelWindow = new Tab(stack.firefox, found.context);
		try {
			// For the page's window, as a popup window.
			expect((await stack.firefox.tabs()).map((t) => t.url)).toContain(url);
			expect(
				await stack.panel.eval<string[]>(
					`browser.windows.getAll({ windowTypes: ["popup"] }).then((w) => w.map((x) => x.type))`,
				),
			).toEqual(["popup"]);
			// Its question, answered there once its wait is over.
			const allow = `[...document.querySelectorAll('[data-question] button[data-answer="allow"]')].at(-1)`;
			await panelWindow.waitFor(
				`${allow} && ${allow}.getAttribute("aria-disabled") !== "true"`,
				10_000,
			);
			await panelWindow.eval(`${allow}.click()`);
			const result = await asked;
			expect(result.isError).toBeFalsy();
			expect(result.content[0]?.text).toContain("clicked");
			// The panel opened: the notification did not come back.
			expect(
				Object.values(await recorded(stack)).some((n) =>
					n.message.includes("clicked"),
				),
			).toBe(false);
		} finally {
			await panelWindow.close();
		}
	});

	test("the same click with the sidebar open beside the page: the page's window comes to the front, no second window; the question is in the sidebar", async () => {
		const front = `chrome.windows.getLastFocused().then((w) => w.id)`;
		await openRealSidebar(stack);
		try {
			// The browser window is not in front (the user is in the AI app, say;
			// here the panel's window is): the question is a notification too.
			await stack.panel.eval(
				"chrome.windows.getCurrent().then((w) => chrome.windows.update(w.id, { focused: true })).then(() => true)",
			);
			const asked = call(stack, "page_place_order", { item: "beside" });
			const [id] = await notificationFor(stack, "beside");
			expect((await sidebarTexts(stack)).join()).toContain("page_place_order");
			await inBackground(
				stack,
				`bg.tabMcpNotificationClicked(${JSON.stringify(id)})`,
			);
			const pageWindow = await stack.panel.eval<number>(
				`browser.tabs.query({}).then((t) => t.find((x) => (x.url ?? "").startsWith(${JSON.stringify(stack.site)})).windowId)`,
			);
			await stack.panel.waitFor(`${front}.then((id) => id === ${pageWindow})`);
			// Long enough for the window of before to have come.
			await Bun.sleep(1_000);
			expect(
				(await stack.firefox.tabs()).filter((t) =>
					t.url.startsWith(`${PANEL}?`),
				),
			).toEqual([]);
			expect((await sidebarTexts(stack)).join()).toContain("page_place_order");
			await answerInPanel(stack, "deny");
			expect((await asked).isError).toBe(true);
		} finally {
			await closeRealSidebar(stack);
		}
	});

	test("Firefox's real notifications API takes what the product passes (one, cleared at once)", async () => {
		// The one test of the real API in Firefox. On a desktop it shows for a
		// moment: Firefox has no switch that keeps it off without changing the
		// panel's focus (kb/research/test-browser-notifications.md).
		// The options of a real question, as the worker passed them.
		const allowed = call(stack, "page_place_order", { item: "real" });
		const [id, shown] = await notificationFor(stack, "real");
		await Bun.sleep(TEST_NOTIFICATION_GUARD_MS * 2);
		// Button 0 is Allow; Firefox's notifications have no other.
		await inBackground(
			stack,
			`bg.tabMcpNotificationButton(${JSON.stringify(id)}, 0)`,
		);
		expect((await allowed).isError).toBeFalsy();
		// Bounded: a call that never answers fails here, not the tests after.
		const real = await stack.panel.eval<{
			created: string;
			/** What getAll had for it: its options, or none. */
			listed: Record<string, unknown> | null;
			cleared: unknown;
			after: boolean;
		}>(`Promise.race([
			(async () => {
				const created = await browser.notifications.create("real-api-check", ${JSON.stringify(shown)});
				const listed = (await browser.notifications.getAll())[created] ?? null;
				const cleared = await browser.notifications.clear(created);
				const after = Object.keys(await browser.notifications.getAll()).includes(created);
				return { created, listed, cleared, after };
			})(),
			new Promise((_, reject) => setTimeout(() => reject(new Error("the real notifications API did not answer in 10 s")), 10_000)),
		])`);
		// What this test is for: the real API takes what the product passes
		// (the permission in the manifest, every option, the icon) and answers.
		// A rejection of any of it fails the eval above.
		expect(real.created).toBe("real-api-check");
		// Not what it is for: whether the system keeps the notification.
		// Without a notification service (a CI runner) it can be gone as soon
		// as it is made: CI run 45002871065, attempts 2 and 3, had it listed
		// and then `clear` false, gone already. So both are accepted; when it
		// is still listed, it is listed as made.
		// Which way it went, both halves: listed or not, and what clear said.
		console.log(
			`notifications: Firefox: listed after create ${real.listed !== null}, clear returned ${real.cleared}`,
		);
		// One assertion either way, so the count of a run does not depend on
		// what the system did: listed, it is listed as made.
		const made = { type: "basic", title: shown.title, message: shown.message };
		expect(real.listed ?? made).toMatchObject(made);
		expect(typeof real.cleared).toBe("boolean");
		expect(real.after).toBe(false);
	});

	test("a web page's redirect reaches the sign-in page, not the panel's; the page takes the code out of its address and, without a sign-in of its tab, finishes nothing (DEC-233)", async () => {
		const origin = `moz-extension://${UUID}`;
		const redirect = (to: string) =>
			`${stack.site}/redirect?to=${encodeURIComponent(to)}`;
		const tab = await stack.firefox.newTab(
			redirect(`${origin}/signin.html?signin=forged`),
		);
		try {
			expect(
				await tab
					.waitFor<string>(
						`!document.getElementById("signin-problem")?.hidden && document.getElementById("signin-problem").textContent`,
					)
					.catch(async (error: unknown) => {
						const now = await tab.eval<string>(
							"location.href + ' ' + document.body?.innerText",
						);
						throw new Error(`${String(error)}; the tab: ${now}`);
					}),
			).toBe(NO_SIGN_IN_HERE);
			expect(await tab.eval<string>("location.href")).toBe(
				`${origin}/signin.html`,
			);
			// Not web accessible: Firefox refuses the redirect.
			await tab
				.navigate(redirect(`${origin}/sidepanel/index.html`))
				.catch(() => {});
			expect(await tab.eval<string>("location.href").catch(() => "")).not.toBe(
				`${origin}/sidepanel/index.html`,
			);
		} finally {
			await tab.close();
		}
	});

	test("the page can break only its own object: a replaced getter leaves the extension's tools", async () => {
		await stack.tab.eval(`(() => {
			Object.defineProperty(Document.prototype, "modelContext", { get: () => ({ getTools: async () => [] }), configurable: true });
		})()`);
		const result = await call(stack, "page_info");
		expect(result.structuredContent?.["webmcp"]).toMatchObject({
			available: true,
			tools: 5,
		});
	});

	// navigator.modelContext from here: the test before replaced the document's getter.
	test("registerTool then unregisterTool in one tick: the page's order holds", async () => {
		const names = await stack.tab.eval<string[]>(`(async () => {
			const context = navigator.modelContext;
			const done = context.registerTool({ name: "short_lived", description: "d", execute: () => "x" });
			context.unregisterTool("short_lived");
			await done;
			return (await context.getTools()).map((t) => t.name);
		})()`);
		expect(names).not.toContain("short_lived");
	});

	test("registerTool's promise has unregister() (the MCP-B handle): it removes that registration only", async () => {
		const seen = await stack.tab.eval<Record<string, unknown>>(`(async () => {
			const context = navigator.modelContext;
			const names = async () => (await context.getTools()).map((t) => t.name).filter((n) => n.startsWith("handle_"));
			const tool = (name) => ({ name, description: "d", execute: () => name });
			const first = context.registerTool(tool("handle_one"));
			const second = context.registerTool(tool("handle_one"));
			const duplicate = await second.then(() => "none", (e) => e.name);
			second.unregister();
			const afterDuplicate = await names();
			first.unregister();
			const afterFirst = await names();
			// A handle ends its own registration, not a later one of the same tool.
			const same = tool("handle_same");
			const stale = context.registerTool(same);
			await stale;
			context.unregisterTool("handle_same");
			await context.registerTool(same);
			stale.unregister();
			const afterStale = await names();
			context.unregisterTool("handle_same");
			// A signal that is no AbortSignal; the page's own signal; both ends of one registration.
			const badSignal = await context.registerTool(tool("handle_bad"), { signal: {} }).then(() => "none", (e) => (e instanceof TypeError ? "TypeError" : "other " + e));
			const page = new AbortController();
			const signalled = context.registerTool(tool("handle_signal"), { signal: page.signal });
			await signalled;
			page.abort();
			const afterPageAbort = await names();
			signalled.unregister();
			await context.registerTool(tool("handle_signal"));
			signalled.unregister();
			const afterBoth = await names();
			context.unregisterTool("handle_signal");
			const reverse = new AbortController();
			const handle = context.registerTool(tool("handle_reverse"), { signal: reverse.signal });
			await handle;
			handle.unregister();
			await context.registerTool(tool("handle_reverse"));
			reverse.abort();
			const afterReverse = await names();
			context.unregisterTool("handle_reverse");
			return { duplicate, afterDuplicate, afterFirst, afterStale, badSignal, afterPageAbort, afterBoth, afterReverse, resolved: String(await first) };
		})()`);
		expect(seen).toEqual({
			duplicate: "InvalidStateError",
			afterDuplicate: ["handle_one"],
			afterFirst: [],
			afterStale: ["handle_same"],
			badSignal: "TypeError",
			afterPageAbort: [],
			afterBoth: ["handle_signal"],
			afterReverse: ["handle_reverse"],
			resolved: "undefined",
		});
	});

	// Last in this block: it leaves the page with 1024 tools. The registry's
	// rules are unit tests (unit.test.ts); here, that provideContext works
	// across Firefox's worlds and its errors reach the page as the page's
	// own (made in its realm, not "An exception was thrown").
	test("provideContext gives the page's tools; an invalid tool and too many reach the page as its TypeError and QuotaExceededError, with their messages", async () => {
		await stack.tab.eval(
			`navigator.modelContext.provideContext({ tools: [{ name: "provided_one", description: "d", execute: () => "x" }] }).then(() => true)`,
		);
		await waitForTools(stack, (n) => n.includes("page_provided_one"));
		const seen = await stack.tab.eval<Record<string, unknown>>(`(async () => {
			const context = navigator.modelContext;
			const tool = (name) => ({ name, description: "d", execute: () => "x" });
			const names = async () => (await context.getTools()).map((t) => t.name);
			const failure = async (work) => {
				try { await work(); return { name: "none" }; }
				catch (e) {
					return { name: e.name, message: e.message, type: e instanceof TypeError, dom: e instanceof DOMException };
				}
			};
			const provided = (await names()).includes("provided_one");
			const before = (await names()).length;
			const invalid = await failure(() => context.provideContext({ tools: [tool("ok_one"), { name: "broken" }] }));
			const afterInvalid = (await names()).length - before;
			const room = 1024 - (await names()).length;
			for (let i = 0; i < room; i++) await context.registerTool(tool("r" + i));
			const quota = await failure(() => context.registerTool(tool("one_more")));
			const many = await failure(() => context.provideContext({ tools: Array.from({ length: 30 }, (_, i) => tool("p" + i)) }));
			return { provided, invalid, afterInvalid, quota, many, total: (await names()).length };
		})()`);
		expect(seen["provided"]).toBe(true);
		expect(seen["invalid"]).toEqual({
			name: "TypeError",
			message: "the tool broken has no execute",
			type: true,
			dom: false,
		});
		expect(seen["afterInvalid"]).toBe(0);
		for (const key of ["quota", "many"])
			expect({ key, error: seen[key] }).toEqual({
				key,
				error: {
					name: "QuotaExceededError",
					message: "too many tools",
					type: false,
					dom: true,
				},
			});
		expect(seen["total"]).toBe(1024);
	});

	// Last: another page, the earlier tests' tools and getters gone with it.
	test("a page written to the draft's toolManager registers through the extension's (iteration 58)", async () => {
		await stack.tab.navigate(`${stack.site}/toolmanager.html`);
		await toolManagerPage(
			() => waitForTools(stack, (n) => n.includes("page_new_greeting")),
			() => call(stack, "page_new_greeting", { name: "Ada" }),
			(expression) => stack.tab.eval(expression),
		);
	});
});

describe.skipIf(!firefoxOk)("an extension reload or update", () => {
	let stack: Stack;

	beforeAll(async () => {
		// The shared Firefox keeps the UUID across the test's uninstall.
		stack = await start("webmcp.html", {}, firefox);
	}, 90_000);

	afterAll(async () => {
		await stack?.client.close().catch(() => {});
		await stack?.stop();
	});

	test("the page's tools outlive the content script: a new one takes them over at once", async () => {
		// A registration's handle (MCP-B's unregister()), kept across the update.
		await stack.tab.eval(
			`(window.handle = document.modelContext.registerTool({ name: "handled", description: "d", execute: () => "x" })).then(() => window.toolManager.registerTool({ name: "nested_kept", naturalLanguageProperties: { description: "d", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: () => "kept" })).then(() => true)`,
		);
		const before = await stack.tab.eval<string[]>(
			`document.modelContext.getTools().then((t) => t.map((x) => x.name))`,
		);
		expect(before).toHaveLength(7);
		// What the page holds: its object, and handlers on it. A handler
		// runs for an event the page dispatches itself too.
		expect(
			await stack.tab.eval(`(() => {
				window.held = document.modelContext;
				window.heldManager = window.toolManager;
				window.changes = 0;
				window.activated = 0;
				document.modelContext.ontoolchange = () => { window.changes++; };
				document.modelContext.ontoolactivated = () => { window.activated++; };
				document.modelContext.dispatchEvent(new Event("toolactivated"));
				return window.activated;
			})()`),
		).toBe(1);
		await stack.firefox.send("webExtension.uninstall", {
			extension: FIREFOX_ID,
		});
		// The getter is the page's own (bound), the methods were the script's.
		expect(
			await stack.tab.eval(`(async () => {
				if (document.modelContext !== window.held) return "another object";
				try { await document.modelContext.getTools(); return "worked"; }
				catch (e) { return String(e); }
			})()`),
		).toBe("TypeError: can't access dead object");
		// Installed again (an update): the extension puts the content script
		// into the open page itself, and it takes the page's tools over.
		await stack.firefox.installExtension(stack.outdir);
		const panel = await findPanel(stack.firefox);
		expect(
			await stack.tab.waitFor<string[]>(
				`document.modelContext.getTools().then((t) => t.map((x) => x.name))`,
			),
		).toEqual(before);
		const info = await panel.eval<{ webmcp: unknown }>(`(async () => {
			const [tab] = await chrome.tabs.query({ url: "http://localhost/*" });
			return chrome.tabs.sendMessage(tab.id, { type: "page-info" });
		})()`);
		expect(info.webmcp).toEqual({ available: true, tools: 7 });
		expect(
			await stack.tab.eval(`(async () => {
				const context = document.modelContext;
				const greeting = await context.executeTool({ name: "get_greeting" }, { name: "Ada" });
				// The handle is the page's own function: it works on, the new
				// script hears its signal.
				let handle;
				try { window.handle.unregister(); handle = "worked"; } catch (e) { handle = String(e); }
				const handled = (await context.getTools()).some((t) => t.name === "handled");
				await context.registerTool({ name: "after_reload", description: "d", execute: () => "x" });
				context.dispatchEvent(new Event("toolactivated"));
				// The page's toolManager: the same object, its tool kept, its methods the new script's.
				const nestedRuns = await context.executeTool({ name: "nested_kept" }, {});
				const nestedAfter = await window.toolManager.registerTool({ name: "nested_after", naturalLanguageProperties: { description: "d", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: () => "x" }).then(() => "registered", (e) => String(e));
				return {
					activated: window.activated,
					same: context === window.held && navigator.modelContext === context && window.toolManager === window.heldManager,
					nestedRuns,
					nestedAfter,
					greeting,
					handle,
					handled,
					changes: window.changes,
					handler: typeof context.ontoolchange,
					tools: (await context.getTools()).length,
				};
			})()`),
		).toEqual({
			activated: 2,
			same: true,
			nestedRuns: "kept",
			nestedAfter: "registered",
			greeting: "Hello, Ada!",
			handle: "worked",
			handled: false,
			changes: 3,
			handler: "function",
			tools: 8,
		});
	}, 60_000);
});

describe.skipIf(!firefoxOk)(
	"a page with the client library, the Firefox build's WebMCP (DEC-207)",
	() => {
		let stack: Stack;

		beforeAll(async () => {
			stack = await start("library.html", {}, firefox);
			// Off and on again: the relay lists the test's AI app (a token
			// written into its store is not announced to a running session).
			await stack.panel.eval(`(async () => {
				const port = chrome.runtime.connect({ name: "panel" });
				port.postMessage({ type: "stop" });
				port.postMessage({ type: "connect" });
				await new Promise((resolve) => setTimeout(resolve, 500));
				port.disconnect();
			})()`);
			await waitForTools(
				stack,
				(n) => n.includes("page_complete_todo") && n.includes("page_snapshot"),
			);
		}, 90_000);

		afterAll(async () => {
			await stack?.client.close();
			await stack?.stop();
		});

		test("the page knows the extension and its AI app; a call allowed there is not asked again; a read-only tool's picture reaches the AI app (DEC-224)", async () => {
			await stack.tab.waitFor(
				"window.tabMcpPage?.mcp.extension?.apps.length === 1",
				15_000,
			);
			expect(
				await stack.tab.eval("window.tabMcpPage.mcp.extension.apps"),
			).toEqual([{ name: "Test client", host: "client.example" }]);
			const pending = call(stack, "page_complete_todo", { id: 5 });
			await answerInPanel(stack, "allow");
			expect((await pending).isError).toBeFalsy();
			// Not asked in the page: neither its onConfirm nor a dialog.
			expect(
				await stack.tab.eval(
					`window.tabMcpPage.asked.length === 0 && document.querySelector("dialog.tab-mcp-confirm") === null`,
				),
			).toBe(true);
			expect(
				await stack.tab.eval("window.tabMcpPage.calls.at(-1).client"),
			).toEqual({
				kind: "webmcp",
				via: "tab-mcp-extension",
				name: "Test client",
				host: "client.example",
				allowed: true,
			});
			await step(
				"a picture of 300 KiB across Firefox's worlds, whole; a script in the page gets the text",
				() =>
					picturesThroughTheExtension(
						() => call(stack, "page_snapshot"),
						(expression) => stack.tab.eval(expression),
						{ name: "Test client", host: "client.example" },
					),
			);
		});

		test("without a click, with access to all sites: the library found WebMCP as the page loaded, also while AI access is off (DEC-191, not DEC-223's late install)", async () => {
			await step(
				"page_info: WebMCP with the library's tool, not given late",
				async () => {
					const info = await call(stack, "page_info");
					expect(info.structuredContent?.["webmcp"]).toEqual({
						available: true,
						tools: 2,
					});
				},
			);
			await step(
				"AI access off, a reload: the page has WebMCP at load and the library mirrors into it",
				async () => {
					await stack.panel.eval(`(async () => {
						const port = chrome.runtime.connect({ name: "panel" });
						port.postMessage({ type: "stop" });
						await new Promise((resolve) => setTimeout(resolve, 300));
						port.disconnect();
					})()`);
					await stack.panel.waitFor(
						`document.getElementById("state").dataset.state === "off"`,
						15_000,
					);
					await stack.tab.reload();
					await stack.tab.waitFor(
						`"modelContext" in document && document.documentElement.hasAttribute("data-tab-mcp-handshake")`,
						15_000,
					);
					expect(
						await stack.tab.eval(
							"document.modelContext.getTools().then((t) => t.map((x) => x.name).sort())",
						),
					).toEqual(["complete_todo", "snapshot"]);
				},
			);
			await step(
				"a page that loaded before the content script came (as after an install, or Give access to all sites, with pages open), AI access still off: it gets WebMCP as the script comes, and the library mirrors (review of PR 234)",
				async () => {
					// No registered script: the page loads without it, and the
					// worker's read of the tab in front (the panel is open) puts
					// it in afterwards, with host access.
					await stack.panel.eval(
						`browser.scripting.unregisterContentScripts().then(() => true)`,
					);
					await stack.tab.reload();
					await stack.tab.waitFor(
						`"modelContext" in document && document.documentElement.hasAttribute("data-tab-mcp-handshake")`,
						15_000,
					);
					expect(
						await stack.tab.eval(
							"document.modelContext.getTools().then((t) => t.map((x) => x.name).sort())",
						),
					).toEqual(["complete_todo", "snapshot"]);
					expect(
						await stack.panel.eval(
							`document.getElementById("state").dataset.state`,
						),
					).toBe("off");
				},
			);
		});
	},
);

describe.skipIf(!firefoxOk)(
	"a page with the client library, no access to all sites: WebMCP on a click (DEC-223)",
	() => {
		let stack: Stack;

		beforeAll(async () => {
			stack = await start("plain.html", {}, firefox);
		}, 90_000);

		afterAll(async () => {
			await stack?.client.close();
			await stack?.stop();
		});

		/** AI access off or on, as the panel's switch does it. */
		const aiAccess = async (on: boolean) => {
			await stack.panel.eval(`(async () => {
				const port = chrome.runtime.connect({ name: "panel" });
				port.postMessage({ type: ${JSON.stringify(on ? "connect" : "stop")} });
				await new Promise((resolve) => setTimeout(resolve, 300));
				port.disconnect();
			})()`);
			await stack.panel.waitFor(
				`document.getElementById("state").dataset.state === ${JSON.stringify(on ? "on" : "off")}`,
				15_000,
			);
		};
		const mirrors = `"modelContext" in document && document.documentElement.hasAttribute("data-tab-mcp-handshake")`;

		test("a click gives the page WebMCP while AI access is on; Firefox wants a click on every new page", async () => {
			await step(
				"the test build's access to all sites taken away: no content script at load any more",
				async () => {
					await stack.panel.eval(
						`browser.permissions.remove({ origins: ["http://*/*", "https://*/*"] })`,
					);
					await stack.panel.waitFor(
						`browser.scripting.getRegisteredContentScripts().then((s) => s.length === 0)`,
					);
					await stack.tab.navigate(`${stack.site}/library.html`);
					expect(await stack.tab.eval(`"modelContext" in document`)).toBe(
						false,
					);
				},
			);
			await step(
				"while AI access is off a click gives the page nothing, and takes over no state the page faked",
				async () => {
					await aiAccess(false);
					// What an earlier content script would have left in the page
					// (`keptState` in firefox/webmcp.ts), faked by the page: taken
					// over, its object would get the extension's methods at the
					// click (review of PR 234).
					await stack.tab.eval(`(() => {
						const context = { mine: true };
						const state = new Map();
						state.set("tab-mcp:webmcp", state);
						state.set(undefined, context);
						window.e2eFake = context;
						Object.defineProperty(Document.prototype, "modelContext", {
							get: function (key) {
								return key === "tab-mcp:webmcp" ? state : context;
							},
							configurable: true,
						});
						return true;
					})()`);
					await clickIcon(stack);
					await stack.panel.waitFor(
						`!document.getElementById("no-webmcp").hidden`,
						15_000,
					);
					expect(
						await stack.panel.eval(
							`document.getElementById("no-webmcp").textContent`,
						),
					).toContain("While AI access is on");
					await Bun.sleep(300);
					expect(
						await stack.tab.eval(
							`[Object.getOwnPropertyNames(window.e2eFake), typeof window.e2eFake.registerTool]`,
						),
					).toEqual([["mine"], "undefined"]);
					// The page's fake goes; nothing else is in the page.
					await stack.tab.eval(
						`(delete Document.prototype.modelContext, "modelContext" in document)`,
					);
					expect(await stack.tab.eval(`"modelContext" in document`)).toBe(
						false,
					);
				},
			);
			await step(
				"AI access on: the page gets WebMCP and the library's tool is offered, without another click",
				async () => {
					await aiAccess(true);
					await stack.tab.waitFor(mirrors, 15_000);
					await waitForTools(stack, (n) => n.includes("page_complete_todo"));
				},
			);
			await step(
				"a page of the same origin needs a click again in Firefox; the click gives it WebMCP",
				async () => {
					await stack.tab.navigate(`${stack.site}/library.html?again`);
					const refused = await call(stack, "page_info");
					expect(refused.isError).toBe(true);
					expect(refused.content[0]?.text).toContain(
						"In Firefox a click counts for that one page",
					);
					await stack.panel.waitFor(
						`document.getElementById("tab-access").textContent.includes("on every new page")`,
						15_000,
					);
					await clickIcon(stack);
					await stack.tab.waitFor(mirrors, 15_000);
					await waitForTools(stack, (n) => n.includes("page_complete_todo"));
				},
			);
			await step(
				"a page that looks for WebMCP only as it loads gets it and registers nothing: page_info says why",
				async () => {
					await stack.tab.navigate(`${stack.site}/webmcp.html`);
					await clickIcon(stack);
					await stack.tab.waitFor(`"modelContext" in document`, 15_000);
					await stack.panel.waitFor(
						`!document.getElementById("late-webmcp").hidden`,
						15_000,
					);
					const info = await call(stack, "page_info");
					expect(info.structuredContent?.["webmcp"]).toMatchObject({
						available: true,
						tools: 0,
						late: true,
					});
				},
			);
		}, 90_000);
	},
);
