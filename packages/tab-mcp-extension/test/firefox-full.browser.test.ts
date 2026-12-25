/**
 * The rest of Firefox (iteration 50, task 7): only in the full browser run
 * (browser-full.yml: nightly, on demand, on changes to main, and on pull
 * requests that change the workflows) and locally with
 * `bun run test:browser firefox`. The event page outlasting Firefox's idle
 * timeout: two waits of 10 s, a Firefox lifetime that only changes with the
 * extension. No pull request runs it, on purpose (review of PR 220): the
 * full run starts on every push to main that touches the extension and opens
 * an issue within minutes when it fails; 20 s on every pull request is not
 * worth that earlier warning. And the sidebar after a crash of Firefox's
 * process for extensions, which needs a Firefox of its own too.
 *
 * Needs Firefox 140 or newer, as firefox-smoke.browser.test.ts.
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
import { FIREFOX_ID } from "../scripts/build.ts";
import { EMPTY_AFTER_MS } from "../src/worker/sidebar.ts";
import { findFirefox } from "./firefox.ts";
import {
	answerInPanel,
	call,
	closeRealSidebar,
	inBackground,
	notificationFor,
	openRealSidebar,
	type Stack,
	sidebarFilled,
	sidebarLook,
	sidebarTexts,
	start,
	useFirefox,
	waitForTools,
} from "./firefox-e2e.ts";

setDefaultTimeout(30_000);

const firefoxOk = useFirefox(browserTests ? findFirefox() : undefined);

describe.skipIf(!firefoxOk)(
	"the event page (Firefox has no extension service workers)",
	() => {
		let stack: Stack;

		beforeAll(async () => {
			// Firefox stops an idle event page after 30 s; here after 3 s.
			stack = await start("webmcp.html", {
				"extensions.background.idle.timeout": 3_000,
			});
		}, 90_000);

		afterAll(async () => {
			await stack?.client.close();
			await stack?.stop();
		});

		test("with the panel open, the connection outlasts the idle timeout", async () => {
			await Bun.sleep(10_000);
			const result = await call(stack, "page_info");
			expect(result.structuredContent?.["webmcp"]).toMatchObject({ tools: 5 });
		}, 30_000);

		test("with the panel closed too", async () => {
			await stack.panel.eval("window.close()").catch(() => {});
			await Bun.sleep(10_000);
			const result = await call(stack, "page_info");
			expect(result.structuredContent?.["webmcp"]).toMatchObject({ tools: 5 });
		}, 30_000);
	},
);

describe.skipIf(!firefoxOk)("Firefox's process for extensions ended", () => {
	let stack: Stack;

	beforeAll(async () => {
		stack = await start("webmcp.html");
	}, 90_000);

	afterAll(async () => {
		await stack?.client.close();
		await stack?.stop();
	});

	test("the event page ended without a word to the sidebar's panel: the panel is not loaded again, and a click on a notification has it show the question", async () => {
		await openRealSidebar(stack);
		try {
			// A panel whose ports never tell of their end, as Firefox leaves
			// them at times: the panel connects anew through this.
			const views = (body: string) =>
				inBackground<unknown[]>(
					stack,
					`bg.browser.extension.getViews({ type: "sidebar" }).map((w) => ${body})`,
				);
			// The panel has the worker's state: one that starts slowly would
			// connect only after the event page ended, to the new one.
			for (
				const end = Date.now() + 10_000;
				!(await sidebarTexts(stack)).join().includes("localhost");
				await Bun.sleep(100)
			)
				if (Date.now() > end) throw new Error("the panel did not connect");
			expect(
				await views(`(() => {
					const connect = w.chrome.runtime.connect;
					w.chrome.runtime.connect = (...args) => {
						const port = connect(...args);
						return {
							onMessage: port.onMessage,
							onDisconnect: { addListener() {} },
							postMessage: (m) => port.postMessage(m),
							disconnect: () => port.disconnect(),
						};
					};
					w.dispatchEvent(new w.Event("tab-mcp-connect"));
					w.tabMcpSame = true;
					return w.chrome.runtime.connect !== connect;
				})()`),
			).toEqual([true]);
			// Firefox leaves it running without a word where one of its listeners
			// has not answered yet (hence the second flag), or an event comes
			// while it ends: again, until it has ended.
			// One answer per window.
			const ended = await stack.firefox.evalChrome<boolean>(
				`(async () => {
						const { extension } = WebExtensionPolicy.getByID(${JSON.stringify(FIREFOX_ID)});
						for (let tries = 0; tries < 20; tries++) {
							await extension.terminateBackground({ ignoreDevToolsAttached: true, disableResetIdleForTest: true });
							if (extension.backgroundState !== "running") return true;
						}
						return false;
					})()`,
			);
			expect(ended).not.toContain(false);
			// The next event starts it again: a page loads.
			await stack.tab.reload();
			await waitForTools(stack, (names) => names.includes("page_place_order"));
			await stack.panel.eval(
				"chrome.windows.getCurrent().then((w) => chrome.windows.update(w.id, { focused: true })).then(() => true)",
			);
			// The check for an empty sidebar is over.
			await Bun.sleep(EMPTY_AFTER_MS + 1_000);
			expect(await views("w.tabMcpSame === true")).toEqual([true]);
			const asked = call(stack, "page_place_order", { item: "lost" });
			const [id] = await notificationFor(stack, "lost");
			expect((await sidebarTexts(stack)).join()).not.toContain("lost");
			await inBackground(
				stack,
				`bg.tabMcpNotificationClicked(${JSON.stringify(id)})`,
			);
			const end = Date.now() + 3_000;
			while (!(await sidebarTexts(stack)).join().includes("lost")) {
				if (Date.now() > end) throw new Error("the question did not come");
				await Bun.sleep(100);
			}
			expect(await views("w.tabMcpSame === true")).toEqual([true]);
			await answerInPanel(stack, "deny");
			expect((await asked).isError).toBe(true);
		} finally {
			await closeRealSidebar(stack);
		}
	}, 60_000);

	test("the sidebar, which Firefox leaves open and empty, shows the panel again; the tools work on", async () => {
		await openRealSidebar(stack);
		const [pids] = await stack.firefox.evalChrome<number[]>(
			`ChromeUtils.requestProcInfo().then((p) => p.children.filter((c) => c.type === "extension").map((c) => c.pid))`,
		);
		expect(pids).toHaveLength(1);
		// The test Firefox's own.
		for (const pid of pids ?? []) process.kill(pid, "SIGKILL");
		const end = Date.now() + 5_000;
		while ((await sidebarLook(stack)).document !== null) {
			if (Date.now() > end) throw new Error("the process did not end");
			await Bun.sleep(50);
		}
		expect(await sidebarLook(stack)).toEqual({ open: true, document: null });
		// The next event starts the event page: a page loads.
		await stack.tab.reload();
		expect((await sidebarFilled(stack)).open).toBe(true);
		const result = await call(stack, "page_info");
		expect(result.structuredContent?.["webmcp"]).toMatchObject({ tools: 5 });
	}, 60_000);
});
