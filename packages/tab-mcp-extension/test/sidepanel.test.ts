/**
 * The side panel's page itself (`sidepanel/main.ts`, `index.html`) in
 * happy-dom, with a fake Chrome: what it draws from the worker's state,
 * what its clicks send, and the waits that keep a click from counting
 * (EQ 11). The end-to-end tests asked this of a real Chrome where only
 * this code decided (iteration 50). The dialog's being modal (`:modal`,
 * the rest inert) is Chrome's: extension.browser.test.ts "a question in the
 * panel of the tab's focused window sends no notification" checks it; here,
 * that the panel shows it with `showModal()` (happy-dom has no `:modal`).
 */

import {
	afterAll,
	afterEach,
	describe,
	expect,
	setSystemTime,
	test,
} from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import type {
	CallView,
	PanelCommand,
	PanelState,
	QuestionSummary,
	ToolView,
	WorkerMessage,
} from "../src/protocol.ts";
import {
	ARGS_LINE,
	CALLS_EMPTY,
	CALLS_NOTE,
	CallsView,
	displayWidth,
	MAX_SHOWN,
} from "../src/sidepanel/calls.ts";
import { ALLOW_DELAY_MS, NEVER_ASKS } from "../src/sidepanel/card.ts";
import { DOCK_NOTE, DOCK_NOTE_NEVER_ASK } from "../src/sidepanel/control.ts";
import { ANSWER_MS, Liveness, SYNC_MS } from "../src/sidepanel/liveness.ts";
import {
	NEEDS_AI_ACCESS,
	NEVER_ASK_LINE,
	NOT_BY_POLICY,
} from "../src/sidepanel/never-ask.ts";

const SITE = "https://shop.example";
/** The panel's longest wait (card.ts `MOVED_DELAY_MS`, the shipped value). */
const WAIT_MS = 750;

const GLOBALS = [
	"document",
	"Element",
	"HTMLElement",
	"HTMLInputElement",
	"HTMLDialogElement",
	"HTMLButtonElement",
	"HTMLLIElement",
	"CSS",
	"Event",
	"KeyboardEvent",
	"MouseEvent",
	"navigator",
	"localStorage",
	"setTimeout",
	"clearTimeout",
	"setInterval",
	"clearInterval",
	"requestAnimationFrame",
	"cancelAnimationFrame",
] as const;

const g = globalThis as Record<string, unknown>;
const saved = new Map<string, unknown>(
	[...GLOBALS, "window", "chrome"].map((k) => [k, g[k]]),
);
const windows: Window[] = [];
afterEach(async () => {
	setSystemTime();
	for (const win of windows.splice(0)) await win.happyDOM.close();
	for (const [key, value] of saved) g[key] = value;
});

/**
 * main.ts bundled once into a folder of its own, removed after the file's
 * tests: as the Firefox build has it (`TAB_MCP_FIREFOX` true: its words,
 * its sidebar, its server name), or as the Chrome build, evaluated anew in
 * each panel's window (browser.ts with it: it reads that window's
 * `navigator` for the browser's name).
 */
const bundles = new Map<boolean, Promise<string>>();
let bundleDir: string | undefined;
function bundle(firefox: boolean): Promise<string> {
	let built = bundles.get(firefox);
	if (built === undefined) {
		built = (async () => {
			const result = await Bun.build({
				entrypoints: [join(import.meta.dir, "../src/sidepanel/main.ts")],
				target: "browser",
				format: "esm",
				define: { TAB_MCP_TEST: "true", TAB_MCP_FIREFOX: String(firefox) },
			});
			const [output] = result.outputs;
			if (!result.success || output === undefined)
				throw new Error(`the panel did not build: ${result.logs}`);
			bundleDir ??= mkdtempSync(join(tmpdir(), "tab-mcp-panel-"));
			const file = join(bundleDir, firefox ? "firefox.js" : "chrome.js");
			await Bun.write(file, await output.text());
			return file;
		})();
		bundles.set(firefox, built);
	}
	return built;
}
afterAll(() => {
	if (bundleDir !== undefined)
		rmSync(bundleDir, { recursive: true, force: true });
});

/**
 * A panel of its own: index.html in a new window, main.ts loaded anew in
 * it, its timers the window's (closed with it). `show` gives it a state as
 * the worker's port would.
 */
async function openPanel(
	options: {
		firefox?: boolean;
		/** The Chromium browser's brands (`navigator.userAgentData`): the Chrome build, bundled. */
		brands?: string[];
		/** What the panel's `localStorage` holds as it opens. */
		stored?: Record<string, string>;
		/** What `localStorage` is: `null` (Firefox with `dom.storage.enabled` off), or it throws. */
		storage?: null | "throws";
	} = {},
) {
	const win = new Window({
		url: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/sidepanel/index.html",
	});
	windows.push(win);
	win.document.write(
		await Bun.file(join(import.meta.dir, "../src/sidepanel/index.html")).text(),
	);
	for (const [key, value] of Object.entries(options.stored ?? {}))
		win.localStorage.setItem(key, value);
	const sent: PanelCommand[] = [];
	let deliver: (message: unknown) => void = () => {};
	let dropped: () => void = () => {};
	let frontChanged: (id: number) => void = () => {};
	/** The ports the panel opened, and those it gave up on itself (`disconnect`). */
	let opened = 0;
	let disconnected = 0;
	// A port of its own each time: `deliver` and `dropped` are the newest's.
	const newPort = () => {
		opened++;
		return {
			postMessage: (m: PanelCommand) => void sent.push(m),
			onMessage: {
				addListener: (l: (m: unknown) => void) => {
					deliver = l;
				},
			},
			onDisconnect: {
				addListener: (l: () => void) => {
					dropped = l;
				},
			},
			disconnect: () => {
				disconnected++;
			},
		};
	};
	for (const key of GLOBALS) {
		const value = (win as unknown as Record<string, unknown>)[key];
		g[key] =
			typeof value === "function" && /^[a-z]/.test(key)
				? (value as (...a: unknown[]) => unknown).bind(win)
				: value;
	}
	if (options.storage === null) g["localStorage"] = null;
	if (options.storage === "throws")
		Object.defineProperty(globalThis, "localStorage", {
			get: () => {
				throw new Error("The operation is insecure.");
			},
			configurable: true,
		});
	g["window"] = win;
	g["chrome"] = {
		windows: {
			getCurrent: async () => ({ id: 1, focused: true }),
			onFocusChanged: {
				addListener: (l: (id: number) => void) => {
					frontChanged = l;
				},
			},
		},
		runtime: {
			connect: newPort,
			getURL: (path: string) =>
				`chrome-extension://abcdefghijklmnopabcdefghijklmnop/${path}`,
		},
		permissions: {
			contains: async () => true,
			request: async () => true,
			remove: async () => true,
			onAdded: { addListener: () => {} },
			onRemoved: { addListener: () => {} },
		},
	};
	if (options.brands !== undefined)
		Object.defineProperty(win.navigator, "userAgentData", {
			value: { brands: options.brands.map((brand) => ({ brand })) },
			configurable: true,
		});
	const main =
		options.firefox || options.brands !== undefined
			? await bundle(options.firefox === true)
			: "../src/sidepanel/main.ts";
	await import(`${main}?panel=${windows.length}-${Date.now()}`);
	const doc = win.document as unknown as Document;
	const panel = {
		doc,
		sent,
		show: (state: PanelState) => deliver({ type: "state", state }),
		/** Any other message of the worker's. */
		post: (message: WorkerMessage) => deliver(message),
		/** Chrome ends the port (the worker stopped, an update, a reload). */
		drop: () => dropped(),
		/** Another window came to the front, or the panel's own came back (`own`). */
		frontChanged: (which: "other" | "own") =>
			frontChanged(which === "own" ? 1 : 7),
		/**
		 * The pointer moves over the panel, or leaves it: in its middle, unless
		 * `x` or `y` says how far from the left or the top, on the element `on`.
		 */
		pointer: (
			type: "pointermove" | "pointerleave" | "pointerdown" | "pointerup",
			{
				x = win.innerWidth / 2,
				y = win.innerHeight / 2,
				on = "html",
				by = "mouse",
			} = {},
		) =>
			void win.document.querySelector(on)?.dispatchEvent(
				new win.PointerEvent(type, {
					bubbles: type !== "pointerleave",
					clientX: x,
					clientY: y,
					pointerType: by,
				}),
			),
		/** 0.5 s on, the mouse comes into the panel over its left edge (DEC-256). */
		comesIn: () => {
			panel.later(ALLOW_DELAY_MS);
			panel.pointer("pointerleave");
			panel.pointer("pointermove", { x: 3 });
		},
		/** The ports opened so far, and those the panel gave up on. */
		ports: () => ({ opened, disconnected }),
		/** The panel comes on screen again (or goes, `hidden`). */
		visibility: (state: "visible" | "hidden") => {
			Object.defineProperty(win.document, "visibilityState", {
				value: state,
				configurable: true,
			});
			win.document.dispatchEvent(new win.Event("visibilitychange"));
		},
		/** The clock `ms` on, and the panel's own check of its waits run. */
		later: (ms: number) => {
			setSystemTime(Date.now() + ms);
			win.dispatchEvent(new win.Event("focus"));
		},
		$: <T extends HTMLElement = HTMLElement>(selector: string) =>
			doc.querySelector(selector) as T | null,
		/** The commands sent since the last call. */
		take: () => sent.splice(0),
		/** The next animation frame drawn (the panel's own, asked for before, first). */
		frame: () =>
			new Promise<void>((resolve) =>
				win.requestAnimationFrame(() => resolve()),
			),
	};
	return panel;
}

/**
 * A consequential tool of the page (DEC-245); its Offer switch off unless
 * `offered`, so that a click on it offers the tool (the switches' tests).
 */
const tool = (name: string, offered = false): ToolView => ({
	name,
	readOnly: false,
	consequential: true,
	offered,
});

/** The worker's state with the tab of `SITE` and its tools. */
function stateWith(
	tools: ToolView[],
	questions: QuestionSummary[] = [],
): PanelState {
	return {
		relay: "https://relay.example",
		status: "on",
		grants: [{ grantId: "g1", name: "Claude", host: "claude.ai" }],
		pairing: false,
		calling: false,
		recentCalls: 0,
		allSites: true,
		questions,
		expired: [],
		tab: {
			title: "Shop",
			host: "shop.example",
			access: "",
			origin: SITE,
			webmcp: { available: true, tools: tools.length },
			tools,
			canAllow: true,
		},
	};
}

const question = (id: string): QuestionSummary => ({
	id,
	app: "Claude (claude.ai)",
	host: "claude.ai",
	tool: "page_place_order",
	title: "place_order",
	origin: SITE,
	site: true,
	expiresAt: Date.now() + 60_000,
});

const switchOf = (name: string) => `input.offer[data-tool="${name}"]`;
const allowOf = (id: string) =>
	`[data-question="${id}"] button[data-answer="allow"]`;
const disabled = (e: Element | null) => e?.getAttribute("aria-disabled");

describe("Recent activity (DEC-226)", () => {
	test("a fold, open at first; closed by the user it stays closed the next time, and its line says how many", async () => {
		const KEY = "recent-activity-closed";
		const panel = await openPanel();
		const fold = panel.$<HTMLDetailsElement>("#calls");
		const win = panel.doc.defaultView as unknown as typeof globalThis;
		const toggle = (open: boolean) => {
			if (fold) fold.open = open;
			fold?.dispatchEvent(new win.Event("toggle"));
		};
		expect(fold?.tagName).toBe("DETAILS");
		expect(fold?.open).toBe(true);
		expect(panel.$("#calls-value")?.textContent).toBe("None yet");
		toggle(false);
		expect(win.localStorage.getItem(KEY)).toBe("1");
		toggle(true);
		expect(win.localStorage.getItem(KEY)).toBeNull();
		const again = await openPanel({ stored: { [KEY]: "1" } });
		expect(again.$<HTMLDetailsElement>("#calls")?.open).toBe(false);
	});

	test.each([null, "throws"] as const)(
		"no localStorage (%p): the panel connects all the same, the fold open",
		async (storage) => {
			try {
				const panel = await openPanel({ storage });
				expect(panel.ports().opened).toBe(1);
				const fold = panel.$<HTMLDetailsElement>("#calls");
				const win = panel.doc.defaultView as unknown as typeof globalThis;
				expect(fold?.open).toBe(true);
				if (fold) fold.open = false;
				fold?.dispatchEvent(new win.Event("toggle"));
			} finally {
				// A plain value again, for the tests after it.
				Object.defineProperty(globalThis, "localStorage", {
					value: undefined,
					writable: true,
					configurable: true,
				});
			}
		},
	);

	const call = (id: number, more: Partial<CallView> = {}): CallView => ({
		id,
		at: Date.UTC(2026, 10, 24, 9, 30, id),
		app: "Claude",
		host: "claude.ai",
		tool: "page_get_greeting",
		args: '{"name":"Ada"}',
		state: "ok",
		...more,
	});

	async function opened() {
		const panel = await openPanel();
		panel.show({ ...stateWith([]), recentCalls: 2 });
		// The whole list ("All N"), or the last three again ("Fewer").
		const toggle = (open: boolean) => {
			const all = panel.$<HTMLButtonElement>("#calls-all");
			if ((all?.getAttribute("aria-expanded") === "true") !== open)
				all?.click();
		};
		/** Each row's lines; the outcome without the short list's " · <AI app>". */
		const rows = () =>
			[...panel.doc.querySelectorAll("#calls-list > li")].map((li) =>
				[...li.children].map((e) =>
					e.classList.contains("call-outcome")
						? e.firstChild?.textContent
						: e.textContent,
				),
			);
		const all = () => panel.$("#calls-all");
		return { panel, toggle, rows, all };
	}

	test("the list is asked for at once (iteration 61): the last three in sight, All N for the rest", async () => {
		const { panel, all, toggle } = await opened();
		expect(panel.sent.filter((c) => c.type === "calls")).toEqual([
			{ type: "calls", open: true },
		]);
		expect(panel.$("#calls-title")?.textContent).toBe("Recent activity");
		expect(panel.$("#calls-note")?.textContent).toBe(CALLS_NOTE);
		expect(panel.$("#calls-note")?.hidden).toBe(true);
		expect(panel.$("#calls-empty")?.textContent).toBe(CALLS_EMPTY);
		panel.post({ type: "calls", calls: [call(1), call(2), call(3)] });
		expect(all()?.hidden).toBe(true);
		expect(panel.$("#calls-list")?.hasAttribute("data-short")).toBe(true);
		panel.post({ type: "call", call: call(4) });
		await panel.frame();
		expect(all()?.hidden).toBe(false);
		expect(all()?.textContent).toBe("All 4");
		expect(all()?.getAttribute("aria-expanded")).toBe("false");
		expect(all()?.getAttribute("aria-controls")).toBe("calls-list");
		// The short line names the AI app after the outcome.
		expect(panel.$("#calls-list .call-outcome")?.textContent).toBe(
			"Ran · Claude",
		);
		toggle(true);
		expect(all()?.textContent).toBe("Fewer");
		expect(all()?.getAttribute("aria-expanded")).toBe("true");
		expect(panel.$("#calls-list")?.hasAttribute("data-short")).toBe(false);
		expect(panel.$("#calls-note")?.hidden).toBe(false);
		toggle(false);
		expect(all()?.textContent).toBe("All 4");
		expect(panel.$("#calls-note")?.hidden).toBe(true);
		// A list, no live region: the calls are not read out as they come.
		expect(panel.$("#calls-list")?.tagName).toBe("OL");
		expect(
			panel.doc.querySelectorAll(
				"#calls [aria-live], #calls [role=status], #calls [role=alert]",
			),
		).toHaveLength(0);
	});

	test("the list newest first, each change followed", async () => {
		const { panel, toggle, rows, all } = await opened();
		toggle(true);
		panel.post({
			type: "calls",
			calls: [
				call(1),
				call(2, {
					tool: "page_place_order",
					args: '{"item":"tea"}',
					site: "https://shop.example",
					state: "declined",
				}),
			],
		});
		const time = (id: number) =>
			new Date(Date.UTC(2026, 10, 24, 9, 30, id)).toLocaleTimeString(
				undefined,
				{ hour: "2-digit", minute: "2-digit", second: "2-digit" },
			);
		expect(rows()).toEqual([
			[
				`page_place_order${time(2)}`,
				"Not allowed by you",
				"Claude claude.ai · on shop.example",
				'{"item":"tea"}',
			],
			[
				`page_get_greeting${time(1)}`,
				"Ran",
				"Claude claude.ai",
				'{"name":"Ada"}',
			],
		]);
		// The AI app as the AI access card lists it: its name, then its host.
		expect(
			[...(panel.$("#calls-list li .call-who")?.children ?? [])].map((e) => [
				e.className,
				e.textContent,
			]),
		).toEqual([
			["call-app", "Claude"],
			["call-host", "claude.ai"],
		]);
		expect(panel.$("#calls-empty")?.hidden).toBe(true);
		// A new call, running, then waiting, then allowed and done.
		panel.post({ type: "call", call: call(3, { state: "running" }) });
		await panel.frame();
		expect(rows()[0]?.[1]).toBe("Running");
		expect(all()?.textContent).toBe("Fewer");
		panel.post({ type: "call", call: call(3, { state: "waiting" }) });
		await panel.frame();
		expect(rows()[0]?.[1]).toBe("Waiting for your answer");
		panel.post({ type: "call", call: call(3, { allowed: "once" }) });
		await panel.frame();
		expect(rows()[0]?.[1]).toBe("Allowed by you · Ran");
		expect(rows()).toHaveLength(3);
		// A state that comes meanwhile changes neither list nor count.
		panel.show({ ...stateWith([]), recentCalls: 3 });
		expect(rows()).toHaveLength(3);
	});

	test("each outcome in words", async () => {
		const { panel, toggle, rows } = await opened();
		toggle(true);
		const outcomes: [Partial<CallView>, string][] = [
			[
				{ state: "failed", error: "The page's tool threw." },
				"Failed: The page's tool threw.",
			],
			[
				{ state: "failed", allowed: "always", error: "x" },
				"Always allowed · Failed: x",
			],
			[{ state: "unanswered" }, "Not answered in time"],
			[{ state: "cancelled" }, "Cancelled by the AI app"],
			[{ state: "timeout" }, "The page did not answer in time"],
			[{ state: "ok", allowed: "always" }, "Always allowed · Ran"],
			[{ state: "ok", allowed: "unasked" }, "Never ask · Ran"],
			[{ state: "ok", app: "" }, "Ran"],
		];
		panel.post({
			type: "calls",
			calls: outcomes.map(([more], i) => call(i + 1, more)),
		});
		expect(rows().map((r) => r[1])).toEqual(
			outcomes.map(([, words]) => words).reverse(),
		);
		// No name of its own: the verified host alone.
		expect(rows()[0]?.[2]).toBe("claude.ai");
	});

	test("empty: the line says so; at most 100 shown; other people's text stays text", async () => {
		const { panel, toggle, rows } = await opened();
		toggle(true);
		panel.post({ type: "calls", calls: [] });
		expect(panel.$("#calls-empty")?.hidden).toBe(false);
		expect(panel.$("#calls-list")?.hidden).toBe(true);
		panel.post({
			type: "calls",
			calls: Array.from({ length: MAX_SHOWN + 3 }, (_, i) => call(i + 1)),
		});
		expect(rows()).toHaveLength(MAX_SHOWN);
		panel.post({
			type: "call",
			call: call(500, {
				tool: "<b>bold</b>",
				app: '<img src=x onerror="alert(1)">',
				args: '{"html":"<script>alert(1)</script>"}',
			}),
		});
		await panel.frame();
		expect(rows()).toHaveLength(MAX_SHOWN);
		// The newest at the top, the oldest gone.
		expect(panel.$("#calls-list > li")?.dataset["call"]).toBe("500");
		expect(panel.$("#calls-list > li:last-child")?.dataset["call"]).toBe("5");
		const first = panel.doc.querySelector("#calls-list > li");
		expect(first?.querySelectorAll("b, img, script")).toHaveLength(0);
		expect(rows()[0]?.[3]).toBe('{"html":"<script>alert(1)</script>"}');
		// Nothing in a `title`: a line longer than ARGS_LINE unfolds instead.
		expect(panel.doc.querySelectorAll("#calls [title]")).toHaveLength(0);
	});

	test("arguments wider than a line unfold, and stay unfolded, with the focus, as other calls change and come", async () => {
		const { panel, toggle } = await opened();
		toggle(true);
		const long = `{"item":"${"t".repeat(ARGS_LINE)}"}`;
		// The reviewer's: 30 code units, but its characters take two columns.
		const cjk = '{"q":"東京都千代田区丸の内一丁目九番一号東京駅"}';
		expect(cjk.length).toBeLessThanOrEqual(ARGS_LINE);
		expect(displayWidth(cjk)).toBeGreaterThan(ARGS_LINE);
		expect(displayWidth("🙂a")).toBe(3);
		panel.post({
			type: "calls",
			calls: [
				call(1),
				call(2, { args: long, state: "running" }),
				call(3, { args: cjk }),
			],
		});
		const args = (id: number) =>
			panel.$(`#calls-list li[data-call="${id}"] .call-args`);
		// Short: a line of code, nothing to unfold.
		expect(args(1)?.tagName).toBe("CODE");
		expect(args(2)?.tagName).toBe("DETAILS");
		expect(args(3)?.tagName).toBe("DETAILS");
		expect(args(2)?.querySelector("summary code")?.textContent).toBe(long);
		const row = panel.$('#calls-list li[data-call="2"]');
		const unfolded = args(2) as HTMLDetailsElement;
		unfolded.open = true;
		const summary = unfolded.querySelector<HTMLElement>("summary");
		summary?.focus();
		// Another call changes, a new one comes, then this one ends.
		panel.post({ type: "call", call: call(1, { state: "failed" }) });
		panel.post({ type: "call", call: call(4, { state: "running" }) });
		await panel.frame();
		panel.post({ type: "call", call: call(2, { args: long, state: "ok" }) });
		await panel.frame();
		expect(row?.getAttribute("data-state")).toBe("ok");
		// The same nodes, not new ones: open and focused as the user left them.
		expect(panel.$('#calls-list li[data-call="2"]')).toBe(row);
		expect(args(2)).toBe(unfolded);
		expect(unfolded.open).toBe(true);
		expect(panel.doc.activeElement).toBe(summary);
		expect(
			[...panel.doc.querySelectorAll("#calls-list > li")].map(
				(li) => (li as HTMLElement).dataset["call"],
			),
		).toEqual(["4", "3", "2", "1"]);
	});

	test("a burst of changes is drawn once, in the next frame", () => {
		const win = new Window();
		windows.push(win);
		const doc = win.document as unknown as Document;
		const list = doc.createElement("ol");
		const empty = doc.createElement("p");
		const frames: (() => void)[] = [];
		let drawn = 0;
		const view = new CallsView(list, empty, {
			schedule: (draw) => frames.push(draw),
			drawn: () => drawn++,
		});
		for (let id = 1; id <= 20; id++)
			for (const state of ["running", "waiting", "ok"] as const)
				view.put(call(id, { state }));
		expect([frames.length, view.draws, list.children.length]).toEqual([
			1, 0, 0,
		]);
		frames.shift()?.();
		expect([view.draws, drawn, view.count]).toEqual([1, 1, 20]);
		expect((list.firstElementChild as HTMLElement).dataset["call"]).toBe("20");
		expect(
			[...list.children].every(
				(li) => (li as HTMLElement).dataset["state"] === "ok",
			),
		).toBe(true);
		expect(frames).toEqual([]);
	});
});

describe("Liveness: when the panel asks for the state, and gives its port up", () => {
	test("asks after SYNC_MS without a word, or at once when back on screen; one question at a time", () => {
		const live = new Liveness(0);
		expect(live.check(SYNC_MS - 1)).toBe("wait");
		expect(live.check(SYNC_MS)).toBe("ask");
		// Waiting for the answer: no second question.
		expect(live.check(SYNC_MS + 1, true)).toBe("wait");
		live.heard(SYNC_MS + 100);
		expect(live.check(SYNC_MS + 200)).toBe("wait");
		expect(live.check(SYNC_MS + 200, true)).toBe("ask");
	});

	test("no answer in ANSWER_MS: reconnect, then counts from there", () => {
		const live = new Liveness(0);
		expect(live.check(0, true)).toBe("ask");
		expect(live.check(ANSWER_MS - 1)).toBe("wait");
		expect(live.check(ANSWER_MS)).toBe("reconnect");
		expect(live.check(ANSWER_MS + 1)).toBe("wait");
		expect(live.check(ANSWER_MS + SYNC_MS)).toBe("ask");
	});

	test("any message counts as an answer", () => {
		const live = new Liveness(0);
		expect(live.check(SYNC_MS)).toBe("ask");
		live.heard(SYNC_MS + 10);
		expect(live.check(SYNC_MS + ANSWER_MS + 10)).toBe("wait");
	});
});

describe("a port that died without a word (Firefox, after the computer slept)", () => {
	const retrying = (): PanelState => ({ ...stateWith([]), status: "retrying" });
	const stateText = (panel: Awaited<ReturnType<typeof openPanel>>) =>
		panel.$("#state-text")?.textContent;

	test("back on screen it asks for the state; the answer shows the worker's now", async () => {
		const panel = await openPanel();
		panel.show(retrying());
		expect(stateText(panel)).toBe("Connection lost · reconnecting…");
		panel.take();
		panel.visibility("hidden");
		expect(panel.take()).toEqual([{ type: "visible", visible: false }]);
		panel.visibility("visible");
		expect(panel.take()).toEqual(
			expect.arrayContaining([
				{ type: "visible", visible: true },
				{ type: "sync" },
			]),
		);
		panel.show(stateWith([]));
		expect(stateText(panel)).toBe("Connected · Claude");
		// Answered: on screen again soon after, it asks again (cheap), but
		// one question at a time.
		panel.visibility("visible");
		panel.visibility("visible");
		expect(panel.take().filter((c) => c.type === "sync")).toEqual([
			{ type: "sync" },
		]);
		expect(panel.ports()).toEqual({ opened: 1, disconnected: 0 });
	});

	test("no answer in time: it gives the port up and connects again, which wakes the worker", async () => {
		const panel = await openPanel();
		panel.show(retrying());
		panel.visibility("visible");
		expect(panel.take()).toContainEqual({ type: "sync" });
		// Not yet.
		setSystemTime(Date.now() + 4_000);
		panel.visibility("visible");
		expect(panel.ports()).toEqual({ opened: 1, disconnected: 0 });
		setSystemTime(Date.now() + 2_000);
		panel.visibility("visible");
		expect(panel.ports()).toEqual({ opened: 2, disconnected: 1 });
		// The new port says hello as the first did; the restarted worker's
		// state shows.
		expect(panel.take()).toContainEqual({ type: "hello", windowId: 1 });
		panel.show(stateWith([]));
		expect(stateText(panel)).toBe("Connected · Claude");
	});

	test("hidden, it asks nothing", async () => {
		const panel = await openPanel();
		panel.show(retrying());
		panel.visibility("hidden");
		panel.take();
		setSystemTime(Date.now() + 60_000);
		await Bun.sleep(1_100); // the panel's check runs every second
		expect(panel.take()).toEqual([]);
		expect(panel.ports()).toEqual({ opened: 1, disconnected: 0 });
	});
});

describe("the glow while an AI app calls (DEC-225)", () => {
	/** Every text and `aria-*` or `role` value of the panel. */
	const spoken = (doc: Document) => ({
		text: doc.body.textContent,
		aria: [...doc.querySelectorAll("*")].flatMap((e) =>
			[...e.attributes]
				.filter((a) => a.name.startsWith("aria-") || a.name === "role")
				.map((a) => `${e.id || e.tagName}:${a.name}=${a.value}`),
		),
	});

	test("on the AI access switch's label, a style alone; gone at once with the connection", async () => {
		const panel = await openPanel();
		const glows = () =>
			panel.$("#ai-switch")?.closest(".switch")?.hasAttribute("data-calling");
		panel.show(stateWith([]));
		expect(glows()).toBe(false);
		const before = spoken(panel.doc);
		panel.show({ ...stateWith([]), calling: true });
		expect(glows()).toBe(true);
		// Only the label's attribute: no text, name or aria-* value changed.
		expect(spoken(panel.doc)).toEqual(before);
		expect(panel.doc.querySelectorAll("[data-calling]")).toHaveLength(1);
		expect(panel.$(".bar-head .switch")?.hasAttribute("data-calling")).toBe(
			true,
		);
		// The relay's connection lost: no hold.
		panel.show({ ...stateWith([]), status: "retrying", calling: true });
		expect(glows()).toBe(false);
	});

	test("gone at once when the port to the worker goes (an update, a reload), back with a state that says a call runs", async () => {
		const panel = await openPanel();
		const glows = () =>
			panel.$("#ai-switch")?.closest(".switch")?.hasAttribute("data-calling");
		panel.show({ ...stateWith([]), calling: true });
		expect(glows()).toBe(true);
		panel.drop();
		expect(glows()).toBe(false);
		// The worker restarted and a call still runs.
		panel.show({ ...stateWith([]), calling: true });
		expect(glows()).toBe(true);
	});
});

describe("a tool's Offer switch (DEC-245)", () => {
	test("drawn from the worker's state: on where the site's tool is offered, off where the user left it out", async () => {
		const panel = await openPanel();
		panel.show(stateWith([tool("place_order", true), tool("pay")]));
		expect(panel.$<HTMLInputElement>(switchOf("place_order"))?.checked).toBe(
			true,
		);
		expect(panel.$<HTMLInputElement>(switchOf("pay"))?.checked).toBe(false);
	});

	test("a switch with a label that stays; a click sends it for the site, and the focus stays on it when the list is drawn anew (EQ 11)", async () => {
		const panel = await openPanel();
		panel.show(stateWith([tool("place_order")]));
		panel.later(WAIT_MS);
		const toggle = panel.$<HTMLInputElement>(switchOf("place_order"));
		expect([
			toggle?.type,
			toggle?.getAttribute("role"),
			toggle?.getAttribute("aria-label"),
			toggle?.checked,
		]).toEqual(["checkbox", "switch", "Offer: place_order", false]);
		panel.take();
		toggle?.focus();
		toggle?.click();
		expect(panel.take()).toEqual([
			{ type: "set-offered", origin: SITE, name: "place_order", on: true },
		]);
		// The worker's state draws the list anew: a new element, on, focused.
		panel.show(stateWith([tool("place_order", true)]));
		const drawn = panel.$<HTMLInputElement>(switchOf("place_order"));
		expect(drawn).not.toBe(toggle);
		expect(drawn?.checked).toBe(true);
		expect(drawn?.getAttribute("aria-label")).toBe("Offer: place_order");
		expect(panel.doc.activeElement).toBe(drawn);
		// Switched back: sent off.
		drawn?.click();
		expect(panel.take()).toEqual([
			{ type: "set-offered", origin: SITE, name: "place_order", on: false },
		]);
	});
});

describe("a tool's Details", () => {
	const infoOf = (name: string) => `button.info[data-details="${name}"]`;
	/** The tab of `SITE` with tab id 5, as the worker says it. */
	const shown = (tools: ToolView[], tabId = 5): PanelState => {
		const s = stateWith(tools);
		return { ...s, ...(s.tab ? { tab: { ...s.tab, tabId } } : {}) };
	};
	const DETAILS = {
		description: "Search the documentation.\nSecond line.",
		input: [
			{
				name: "query",
				type: "text",
				required: true,
				description: "What to search for.",
			},
			{ name: "limit", type: "whole number", required: false, description: "" },
		],
	};

	test("every row ends with a button with an icon alone, named Details with a tooltip; a click asks the worker and opens the block under the row", async () => {
		const panel = await openPanel();
		panel.show(
			shown([
				{
					name: "search_docs",
					title: "Search",
					readOnly: true,
					consequential: false,
					offered: true,
				},
				tool("place_order"),
			]),
		);
		panel.take();
		const info = () => panel.$<HTMLButtonElement>(infoOf("search_docs"));
		// After the badge and the switch, at the row's end.
		expect(info()?.parentElement?.className).toBe("tool-side");
		expect(info()?.previousElementSibling?.className).toBe("allow-switch");
		expect(
			info()?.previousElementSibling?.previousElementSibling?.textContent,
		).toBe("only reads");
		expect(
			panel.$(infoOf("place_order"))?.previousElementSibling
				?.previousElementSibling?.textContent,
		).toBe("always asks");
		expect(info()?.textContent).toBe("");
		expect(info()?.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
			"true",
		);
		expect(info()?.getAttribute("aria-label")).toBe("Details: Search");
		expect(info()?.title).toBe("Details");
		expect(info()?.getAttribute("aria-expanded")).toBe("false");
		expect(panel.$(".tool-details")).toBeNull();

		info()?.focus();
		info()?.click();
		expect(panel.take()).toEqual([
			{ type: "tool-details", tabId: 5, name: "search_docs" },
		]);
		// The button is open and keeps the focus.
		expect(info()?.getAttribute("aria-expanded")).toBe("true");
		expect(panel.doc.activeElement).toBe(info());
		const block = () => panel.$(".tool-details");
		expect(info()?.getAttribute("aria-controls")).toBe(block()?.id ?? "x");
		expect(block()?.parentElement).toBe(info()?.closest("li") ?? null);
		expect(block()?.textContent).toBe("Loading…");

		// The worker's answer: the description with its line breaks, then
		// each field with its type and whether the tool needs it.
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "search_docs",
			details: DETAILS,
		});
		expect(block()?.querySelector(".tool-description")?.textContent).toBe(
			DETAILS.description,
		);
		expect(block()?.querySelector(".tool-input")?.textContent).toBe("Input");
		expect(
			[...(block()?.querySelectorAll(".tool-fields li") ?? [])].map(
				(li) => li.textContent,
			),
		).toEqual([
			"query text · requiredWhat to search for.",
			"limit whole number · optional",
		]);
		// A state draws the list anew: open as before, nothing asked again.
		panel.show(
			shown([
				{
					name: "search_docs",
					title: "Search",
					readOnly: true,
					consequential: false,
					offered: true,
				},
				tool("place_order", true),
			]),
		);
		// Open as before; asked again, as the page may have given the tool
		// another description or input under the same name.
		expect(block()?.querySelector(".tool-description")).not.toBeNull();
		expect(panel.take()).toEqual([
			{ type: "tool-details", tabId: 5, name: "search_docs" },
		]);
		// The same answer: nothing is drawn anew, so nothing moves or waits.
		const same = block();
		panel.later(WAIT_MS);
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "search_docs",
			details: DETAILS,
		});
		expect(block()).toBe(same);
		expect(
			disabled(panel.$('input.offer[data-tool="place_order"]')),
		).toBeNull();
		// Another answer: the block says the new text, and the switches of
		// the rows under it, which moved, wait (DEC-228).
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "search_docs",
			details: { ...DETAILS, description: "Search everything." },
		});
		expect(block()?.querySelector(".tool-description")?.textContent).toBe(
			"Search everything.",
		);
		expect(disabled(panel.$('input.offer[data-tool="place_order"]'))).toBe(
			"true",
		);
		panel.take();
		panel.$<HTMLInputElement>('input.offer[data-tool="place_order"]')?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		expect(
			disabled(panel.$('input.offer[data-tool="place_order"]')),
		).toBeNull();

		// A second click closes it; opened again, it is asked again. The rows
		// under it moved again: their switches wait.
		info()?.click();
		expect(block()).toBeNull();
		expect(info()?.getAttribute("aria-expanded")).toBe("false");
		expect(info()?.hasAttribute("aria-controls")).toBe(false);
		info()?.click();
		expect(panel.take()).toEqual([
			{ type: "tool-details", tabId: 5, name: "search_docs" },
		]);
		expect(block()?.textContent).toBe("Loading…");
	});

	test("opening and closing one tool's Details leaves every other row and its switch as it is, and looks like no wait; a click on a switch waits all the same (owner, 2026-12-22)", async () => {
		const panel = await openPanel();
		panel.show(
			shown([tool("search", true), tool("add", true), tool("clear", true)]),
		);
		panel.later(WAIT_MS);
		const info = panel.$<HTMLButtonElement>(infoOf("add"));
		const offers = () => [
			...panel.doc.querySelectorAll<HTMLInputElement>("#tools input.offer"),
		];
		const rows = () => [...panel.doc.querySelectorAll("#tools > li")];
		const rowsBefore = rows();
		const offersBefore = offers();
		expect(offersBefore.length).toBe(3);
		const unchanged = () => {
			// The same elements, not equal ones: none was made anew.
			expect(rows().every((li, i) => li === rowsBefore[i])).toBe(true);
			expect(offers().every((o, i) => o === offersBefore[i])).toBe(true);
			expect(panel.$(infoOf("add")) === info).toBe(true);
			for (const offer of offers()) {
				expect(offer.checked).toBe(true);
				expect(disabled(offer)).toBeNull();
			}
			expect(disabled(panel.$("#allow-site"))).toBeNull();
		};
		/** A click on the row's switch under the block sends nothing yet. */
		const waits = () => {
			panel.take();
			offers()[2]?.click();
			expect(panel.take()).toEqual([]);
			expect(offers()[2]?.checked).toBe(true);
		};
		info?.click();
		unchanged();
		waits();
		// The answer comes late: the rows moved again, and wait from then.
		panel.later(WAIT_MS - 100);
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "add",
			details: DETAILS,
		});
		unchanged();
		panel.later(200);
		waits();
		panel.later(WAIT_MS);
		info?.click();
		expect(panel.$(".tool-details")).toBeNull();
		unchanged();
		waits();
		panel.later(WAIT_MS);
		panel.take();
		offers()[2]?.click();
		expect(panel.take()).toEqual([
			{ type: "set-offered", origin: SITE, name: "clear", on: false },
		]);
	});

	test("the fields of an object, or of a list's objects, are a list of their own under its field", async () => {
		const panel = await openPanel();
		panel.show(shown([tool("ask_business")]));
		panel.$<HTMLButtonElement>(infoOf("ask_business"))?.click();
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "ask_business",
			details: {
				description: "Ask the store a question.",
				input: [
					{
						name: "ask",
						type: "object",
						required: true,
						description: "The question and optional buyer context.",
						fields: [
							{
								name: "query",
								type: "text",
								required: true,
								description: "The shopper's question.",
							},
							{
								name: "context",
								type: "object",
								required: false,
								description: "",
								fields: [
									{
										name: "language",
										type: "text",
										required: false,
										description: "",
									},
								],
							},
						],
					},
				],
			},
		});
		const top = panel.$(".tool-details > .tool-fields");
		expect(top?.className).toBe("tool-fields");
		expect(top?.children.length).toBe(1);
		const ask = top?.children[0];
		// The field's own line first, then what is in it.
		expect(ask?.querySelector("code")?.textContent).toBe("ask");
		expect(ask?.querySelector(".field-text")?.textContent).toBe(
			"The question and optional buyer context.",
		);
		const under = ask?.lastElementChild;
		expect(under?.className).toBe("tool-fields tool-subfields");
		expect(
			[...(under?.children ?? [])].map(
				(li) => li.querySelector("code")?.textContent,
			),
		).toEqual(["query", "context"]);
		expect(under?.children[0]?.textContent).toBe(
			"query text · requiredThe shopper's question.",
		);
		const deeper = under?.children[1]?.lastElementChild;
		expect(deeper?.className).toBe("tool-fields tool-subfields");
		expect(deeper?.textContent).toBe("language text · optional");
	});

	test("what the block says without a description, without input, for a tool that is not offered, and when the worker has none", async () => {
		const panel = await openPanel();
		panel.show(shown([tool("a"), tool("b"), tool("c"), tool("d")]));
		for (const name of ["a", "b", "c", "d"])
			panel.$<HTMLButtonElement>(infoOf(name))?.click();
		const text = (name: string) =>
			panel.$(infoOf(name))?.closest("li")?.querySelector(".tool-details")
				?.textContent;
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "a",
			details: { description: "", input: [] },
		});
		expect(text("a")).toBe("The page gives no description.Takes no input.");
		// Input without named fields (anyOf, $ref, additionalProperties).
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "a",
			details: { description: "", input: [], unlisted: true },
		});
		expect(text("a")).toBe(
			"The page gives no description.Takes input that tab-mcp cannot list here.",
		);
		// Not offered: its description, nothing about its input.
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "b",
			details: { description: "Does b." },
		});
		expect(text("b")).toBe("Does b.");
		// More fields than listed.
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "c",
			details: {
				description: "Does c.",
				input: [{ name: "x", type: "text", required: false, description: "" }],
				more: 3,
			},
		});
		expect(text("c")).toBe("Does c.Inputx text · optionalAnd 3 more.");
		// The worker has none (the page dropped the tool meanwhile).
		panel.post({ type: "tool-details", tabId: 5, name: "d" });
		expect(text("d")).toBe("No details: the page no longer offers this tool.");
		// The page's text is text, never markup.
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "b",
			details: { description: "<img src=x onerror=alert(1)>" },
		});
		expect(text("b")).toBe("<img src=x onerror=alert(1)>");
		expect(panel.$(".tool-details img")).toBeNull();
	});

	test("another tab or site closes them; an answer for another tab, or for a tool that is closed or gone, changes nothing; a restarted worker is asked again", async () => {
		const panel = await openPanel();
		panel.show(shown([tool("a"), tool("b")]));
		panel.$<HTMLButtonElement>(infoOf("a"))?.click();
		panel.take();
		// An answer for another tab's tool of the same name.
		panel.post({
			type: "tool-details",
			tabId: 6,
			name: "a",
			details: { description: "Another tab's." },
		});
		expect(panel.$(".tool-details")?.textContent).toBe("Loading…");
		// An answer for a tool whose block is closed.
		panel.post({
			type: "tool-details",
			tabId: 5,
			name: "b",
			details: { description: "Does b." },
		});
		expect(panel.doc.querySelectorAll(".tool-details").length).toBe(1);
		// The worker stopped before it answered: the new one is asked.
		panel.drop();
		setSystemTime(Date.now() + 300);
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(panel.take()).toContainEqual({
			type: "tool-details",
			tabId: 5,
			name: "a",
		});
		// The page dropped the tool: its block goes with its row.
		panel.show(shown([tool("b")]));
		expect(panel.$(".tool-details")).toBeNull();
		panel.show(shown([tool("a"), tool("b")]));
		expect(panel.$(".tool-details")).toBeNull();
		// Another tab with a tool of the same name: closed there.
		panel.$<HTMLButtonElement>(infoOf("a"))?.click();
		expect(panel.$(".tool-details")).not.toBeNull();
		panel.show(shown([tool("a"), tool("b")], 6));
		expect(panel.$(".tool-details")).toBeNull();
		expect(panel.$(infoOf("a"))?.getAttribute("aria-expanded")).toBe("false");
	});
});

describe("Always allow all tools on the site, a switch over the list (DEC-237, DEC-245)", () => {
	const site = () => panel$<HTMLInputElement>("#allow-site");
	let panel$: <T extends HTMLElement>(selector: string) => T | null;
	const allowed = (tools: ToolView[]): PanelState => {
		const s = stateWith(tools);
		return { ...s, ...(s.tab ? { tab: { ...s.tab, siteAllowed: true } } : {}) };
	};

	test("on asks the worker for the site; then the consequential tools say they run without asking; the Offer switches stay the user's", async () => {
		const panel = await openPanel();
		panel$ = panel.$;
		const own = () =>
			panel.$<HTMLInputElement>('input.offer[data-tool="place_order"]');
		const badgeOf = (name: string) =>
			panel.$(`input.offer[data-tool="${name}"]`)?.closest(".tool-side")
				?.firstElementChild?.textContent;
		panel.show(stateWith([tool("place_order", true), tool("pay")]));
		panel.later(WAIT_MS);
		// In the tools' fold (iteration 61), its line saying how many and how
		// they run; with its host and the line that says what it adds.
		expect(panel.$("#tools-fold")?.hidden).toBe(false);
		expect(panel.$("#tools-title")?.textContent).toBe("This page's tools (2)");
		expect(panel.$("#tools-value")?.textContent).toBe(
			"1 asks first · 1 left out",
		);
		expect(panel.$("#allow-site-row")?.hidden).toBe(false);
		expect(panel.$("#allow-site-label")?.textContent).toBe(
			"Always allow all tools on shop.example",
		);
		expect(panel.$("#allow-site-note")?.textContent).toBe(
			"Also the tools this site marks to confirm, such as an order or a payment, and the tools it offers later.",
		);
		expect(panel.$("#tools-note")?.textContent).toBe(
			`Offer, off: tab-mcp leaves the tool out on ${SITE}, for every connected AI app. tab-mcp asks you before the tools marked “always asks”; about the others, the AI app decides.`,
		);
		expect(site()?.getAttribute("role")).toBe("switch");
		expect(site()?.checked).toBe(false);
		expect(badgeOf("place_order")).toBe("always asks");
		expect(panel.$("#allow-tools")).toBeNull();
		panel.take();
		site()?.click();
		expect(panel.take()).toEqual([
			{ type: "set-allowed-site", origin: SITE, on: true },
		]);
		// The worker's state: on. The consequential tools say they run
		// unasked; each Offer switch is as it was and takes clicks.
		panel.show(allowed([tool("place_order", true), tool("pay")]));
		panel.later(WAIT_MS);
		expect(site()?.checked).toBe(true);
		expect(site()?.getAttribute("aria-checked")).toBe("true");
		expect(disabled(site())).toBeNull();
		expect(badgeOf("place_order")).toBe("won't ask");
		expect(badgeOf("pay")).toBe("won't ask");
		expect(panel.$("#tools-value")?.textContent).toBe(
			"all run without asking · 1 left out",
		);
		expect(own()?.checked).toBe(true);
		expect(disabled(own())).toBeNull();
		expect(own()?.getAttribute("aria-describedby")).toBe("tools-note");
		own()?.click();
		expect(panel.take()).toEqual([
			{ type: "set-offered", origin: SITE, name: "place_order", on: false },
		]);
		// Off: the worker is asked, and they always ask again.
		site()?.click();
		expect(panel.take()).toEqual([
			{ type: "set-allowed-site", origin: SITE, on: false },
		]);
		panel.show(stateWith([tool("place_order", true), tool("pay")]));
		panel.later(WAIT_MS);
		expect(site()?.checked).toBe(false);
		expect(badgeOf("place_order")).toBe("always asks");
	});

	test("it waits when it came, and when the same tab moved to another site with tools of the same names", async () => {
		const panel = await openPanel();
		panel$ = panel.$;
		const onSite = (
			origin: string,
			host: string,
			tools = [tool("place_order")],
		): PanelState => {
			const s = stateWith(tools);
			return {
				...s,
				...(s.tab ? { tab: { ...s.tab, tabId: 5, origin, host } } : {}),
			};
		};
		// The page's tools read, none yet; then the page registers one.
		panel.show(onSite(SITE, "shop.example", []));
		panel.later(WAIT_MS);
		// It just came: a click meant for what was there allows nothing.
		panel.show(onSite(SITE, "shop.example"));
		panel.take();
		expect(disabled(site())).toBe("true");
		site()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		expect(disabled(site())).toBeNull();
		// The tab goes to another site whose tools have the same names: the
		// switch under the pointer is now that site's, and waits again.
		panel.show(onSite("https://other.example", "other.example"));
		expect(panel.$("#allow-site-label")?.textContent).toBe(
			"Always allow all tools on other.example",
		);
		expect(disabled(site())).toBe("true");
		site()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		site()?.click();
		expect(panel.take()).toEqual([
			{ type: "set-allowed-site", origin: "https://other.example", on: true },
		]);
	});

	test("where it shows: with tools that can be allowed, and on a page of an allowed site without tools; the heading wherever tools are listed", async () => {
		const panel = await openPanel();
		panel$ = panel.$;
		const readOnly = {
			name: "search",
			readOnly: true,
			consequential: false,
			offered: true,
		};
		// Tools that only read: the heading, the site's switch, the line.
		panel.show(stateWith([readOnly]));
		expect(panel.$("#tools-head")?.hidden).toBe(false);
		expect(panel.$("#allow-site-row")?.hidden).toBe(false);
		expect(panel.$("#tools-note")?.hidden).toBe(false);
		// No tools: nothing of it.
		panel.show(stateWith([]));
		expect(panel.$("#tools-head")?.hidden).toBe(true);
		// No tools on this page of a site that is allowed: it can be turned off.
		panel.show(allowed([]));
		expect(panel.$("#tools-head")?.hidden).toBe(false);
		expect(panel.$("#allow-site-row")?.hidden).toBe(false);
		expect(site()?.checked).toBe(true);
		// A page whose tools cannot be allowed (an opaque origin): the
		// heading over its list, no switch.
		const s = stateWith([tool("place_order")]);
		panel.show({
			...s,
			...(s.tab ? { tab: { ...s.tab, canAllow: false } } : {}),
		});
		expect(panel.$("#tools-head")?.hidden).toBe(false);
		expect(panel.$("#allow-site-row")?.hidden).toBe(true);
		expect(panel.$("#tools-note")?.hidden).toBe(true);
		// No switch in its row; it still always asks.
		expect(panel.$("input.offer")).toBeNull();
		expect(panel.$("#tools .badge")?.textContent).toBe("always asks");
	});
});

describe("a switch to another tab", () => {
	/** `state` as the worker sends it for the tab with Chrome's id `tabId`. */
	const onTab = (tabId: number, state: PanelState, read = true): PanelState => {
		const tab = { ...state.tab, tabId } as NonNullable<PanelState["tab"]>;
		if (!read) delete tab.origin;
		return { ...state, tab };
	};
	const quietNow = (panel: { doc: Document }) =>
		panel.doc.body.hasAttribute("data-quiet");

	test("its list shows at once whether a tool is offered and waits unseen; the page's own change waits in the disabled look", async () => {
		const panel = await openPanel();
		const head = () => panel.$<HTMLInputElement>("#allow-site");
		// The panel opens on a tab: the list waits, unseen.
		panel.show(onTab(1, stateWith([tool("place_order", true)])));
		expect(panel.$<HTMLInputElement>(switchOf("place_order"))?.checked).toBe(
			true,
		);
		expect(disabled(panel.$(switchOf("place_order")))).toBeNull();
		expect(disabled(head())).toBeNull();
		expect(quietNow(panel)).toBe(true);
		panel.take();
		panel.$<HTMLInputElement>(switchOf("place_order"))?.click();
		head()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		expect(quietNow(panel)).toBe(false);
		// Another tab comes to the front, read first without its tools, then
		// with them, however late (the page may hold its read back): unseen
		// again.
		panel.show(onTab(2, stateWith([]), false));
		panel.later(3000);
		panel.show(onTab(2, stateWith([tool("add_note", true), tool("clear")])));
		const allowed = panel.$<HTMLInputElement>(switchOf("add_note"));
		expect(allowed?.checked).toBe(true);
		expect(disabled(allowed)).toBeNull();
		expect(quietNow(panel)).toBe(true);
		panel.$<HTMLInputElement>(switchOf("clear"))?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		panel.$<HTMLInputElement>(switchOf("clear"))?.click();
		expect(panel.take()).toEqual([
			{ type: "set-offered", origin: SITE, name: "clear", on: true },
		]);
		// The same tab's page adds a tool: the wait in the disabled look.
		panel.show(
			onTab(2, stateWith([tool("add_note", true), tool("clear"), tool("x")])),
		);
		expect(disabled(head())).toBe("true");
		expect(disabled(panel.$(switchOf("clear")))).toBe("true");
		panel.later(WAIT_MS);
		// Back to the first tab: unseen again.
		panel.show(onTab(1, stateWith([tool("place_order", true)])));
		expect(disabled(panel.$(switchOf("place_order")))).toBeNull();
		expect(quietNow(panel)).toBe(true);
	});
});

describe("waits after something moved (DEC-256)", () => {
	test("a wait ends however late the browser runs the panel's timer", async () => {
		const panel = await openPanel();
		panel.show(stateWith([tool("place_order", true)]));
		panel.later(WAIT_MS);
		panel.show(stateWith([tool("add", true), tool("place_order", true)]));
		const offer = () => disabled(panel.$(switchOf("place_order")));
		expect(offer()).toBe("true");
		// Long over at the timer's next run; no focus, no pointer.
		setSystemTime(Date.now() + 10_000);
		await new Promise((resolve) => setTimeout(resolve, 250));
		expect(offer()).toBeNull();
	});

	test("a mouse that comes in over the panel's edge waits for nothing that moved before; one first seen on a control, or in the middle, does, and so does what moves with the mouse there", async () => {
		const panel = await openPanel();
		/** The controls that wait in sight, and whether some wait unseen. */
		const waiting = () => [
			disabled(panel.$(switchOf("place_order"))),
			disabled(panel.$("#allow-site")),
			panel.doc.body.hasAttribute("data-quiet"),
		];
		const list = (tabId: number, ...names: string[]) => {
			const state = stateWith(names.map((name) => tool(name, true)));
			const tab = { ...state.tab, tabId } as NonNullable<PanelState["tab"]>;
			panel.show({ ...state, tab });
		};
		const none = [null, null, false];
		// Another tab's list: it waits unseen.
		list(1, "place_order");
		expect(waiting()).toEqual([null, null, true]);
		panel.comesIn();
		expect(waiting()).toEqual(none);
		// The page's own change, with the mouse in the panel: it waits.
		list(1, "add", "place_order");
		const greyed = ["true", "true", false];
		expect(waiting()).toEqual(greyed);
		// Gone and back over the edge: no wait, once the change has been in
		// sight for as long as a question; sooner the user may have aimed at
		// what was there before.
		panel.later(ALLOW_DELAY_MS - 1);
		panel.pointer("pointerleave");
		panel.pointer("pointermove", { x: 3 });
		expect(waiting()).toEqual(greyed);
		panel.later(1);
		// It never left: another window's coming to the front is no leaving.
		panel.pointer("pointermove", { x: 3 });
		expect(waiting()).toEqual(greyed);
		panel.pointer("pointerleave");
		panel.pointer("pointermove", { x: 3 });
		expect(waiting()).toEqual(none);
		panel.later(10_000);
		panel.frontChanged("own");
		panel.later(1000);
		list(1, "place_order");
		panel.later(ALLOW_DELAY_MS);
		panel.pointer("pointermove", { x: 3 });
		expect(waiting()).toEqual(greyed);
		for (const at of [
			{},
			{ x: 3, on: "#allow-site" },
			{ x: 3, on: "#pin" },
			{ x: 3, on: switchOf("place_order") },
			{ x: 3, by: "touch" },
		]) {
			panel.pointer("pointerleave");
			panel.pointer("pointermove", at);
			expect([at, waiting()]).toEqual([at, greyed]);
		}
		// Another window was in front just now: the edge says nothing.
		panel.pointer("pointerleave");
		panel.frontChanged("other");
		panel.frontChanged("own");
		panel.pointer("pointermove", { x: 3 });
		expect(waiting()).toEqual(greyed);
		panel.later(WAIT_MS);
		expect(waiting()).toEqual(none);
	});
});

describe("questions in the panel", () => {
	test("Allow does not wait for a mouse that comes in over the panel's edge, only for the question to have shown 0.5 s (DEC-253)", async () => {
		const panel = await openPanel();
		panel.doc.hasFocus = () => false;
		const allow = () => disabled(panel.$(allowOf("q1")));
		panel.show(stateWith([tool("place_order")], [question("q1")]));
		// There before the question had shown long enough: it waits for that.
		panel.later(ALLOW_DELAY_MS - 100);
		panel.pointer("pointermove", { x: 3 });
		expect(allow()).toBe("true");
		panel.later(100);
		expect(allow()).toBeNull();
		panel.pointer("pointerleave");
		expect(allow()).toBe("true");
		// Back over the edge: at once.
		panel.pointer("pointermove", { x: 60 });
		expect(allow()).toBeNull();
		panel.pointer("pointerleave");
		// First seen on Allow itself, however near the edge: it was there
		// before, under something that covered the panel.
		panel.pointer("pointermove", { x: 60, on: allowOf("q1") });
		panel.later(ALLOW_DELAY_MS - 100);
		expect(allow()).toBe("true");
		panel.later(100);
		expect(allow()).toBeNull();
		// Every edge does, and no further in than 64 px.
		const { innerWidth: width, innerHeight: height } = window;
		for (const [at, ready] of [
			[{ x: 64 }, true],
			[{ x: 65 }, false],
			[{ x: width - 64 }, true],
			[{ x: width - 65 }, false],
			[{ y: 64 }, true],
			[{ y: 65 }, false],
			[{ y: height - 64 }, true],
			[{ y: height - 65 }, false],
		] as const) {
			panel.pointer("pointerleave");
			panel.pointer("pointermove", at);
			expect([at, allow()]).toEqual([at, ready ? null : "true"]);
		}
		// A page's window in front: it can move off the panel without a word
		// from the browser, so the edge says nothing.
		panel.frontChanged("other");
		panel.later(10_000);
		panel.pointer("pointermove", { x: 3 });
		expect(allow()).toBe("true");
		panel.later(ALLOW_DELAY_MS);
		expect(allow()).toBeNull();
		// Another window was in front just now: not yet, over the edge or not.
		panel.frontChanged("own");
		panel.later(100);
		panel.pointer("pointermove", { x: 3 });
		panel.later(ALLOW_DELAY_MS - 200);
		expect(allow()).toBe("true");
		panel.later(100);
		expect(allow()).toBeNull();
		// Shown while the panel was not on screen: seen only from now on.
		panel.visibility("hidden");
		panel.later(10_000);
		panel.visibility("visible");
		panel.pointer("pointermove", { x: 3 });
		expect(allow()).toBe("true");
		panel.later(ALLOW_DELAY_MS);
		expect(allow()).toBeNull();
		// A question that comes, or moves up, with the pointer there waits.
		panel.show(
			stateWith([tool("place_order")], [question("q1"), question("q2")]),
		);
		expect(disabled(panel.$(allowOf("q2")))).toBe("true");
		panel.show(stateWith([tool("place_order")], [question("q2")]));
		panel.later(WAIT_MS - 100);
		expect(disabled(panel.$(allowOf("q2")))).toBe("true");
		panel.later(100);
		expect(disabled(panel.$(allowOf("q2")))).toBeNull();
	});

	test("Allow needs no click for the focus: 0.5 s with a pointer over the panel that did not come over its edge do, from the question on; leaving it, or another window in front, starts again (DEC-253)", async () => {
		const panel = await openPanel();
		panel.doc.hasFocus = () => false;
		const allow = () => disabled(panel.$(allowOf("q1")));
		const hint = () => panel.$("#focus-hint")?.hidden;
		panel.show(stateWith([tool("place_order")], [question("q1")]));
		// Neither the focus nor the pointer: it waits, however long, and says why.
		panel.later(10_000);
		expect([allow(), hint()]).toEqual(["true", false]);
		panel.pointer("pointermove");
		expect([allow(), hint()]).toEqual(["true", true]);
		panel.later(ALLOW_DELAY_MS - 1);
		// More moves do not start it again.
		panel.pointer("pointermove");
		expect(allow()).toBe("true");
		panel.later(1);
		expect(allow()).toBeNull();
		panel.pointer("pointerleave");
		expect([allow(), hint()]).toEqual(["true", false]);
		panel.pointer("pointermove");
		panel.later(ALLOW_DELAY_MS);
		expect(allow()).toBeNull();
		// A page's window over the panel, under a pointer at rest: closed at
		// the first click of a double click, the second finds Allow waiting.
		panel.frontChanged("other");
		panel.later(10_000);
		expect(allow()).toBe("true");
		panel.take();
		panel.$<HTMLButtonElement>(allowOf("q1"))?.click();
		expect(panel.take()).toEqual([]);
		panel.pointer("pointermove");
		panel.later(ALLOW_DELAY_MS);
		// A question that comes with the pointer there already waits as well.
		panel.show(
			stateWith([tool("place_order")], [question("q1"), question("q2")]),
		);
		expect(disabled(panel.$(allowOf("q2")))).toBe("true");
		panel.later(ALLOW_DELAY_MS);
		panel.$<HTMLButtonElement>(allowOf("q2"))?.click();
		expect(panel.take()).toEqual([
			{ type: "answer", id: "q2", answer: "allow" },
		]);
		// Not on screen: no pointer counts.
		panel.visibility("hidden");
		panel.later(0);
		panel.visibility("visible");
		panel.later(10_000);
		expect(allow()).toBe("true");
	});

	test("the click that brings the panel's window to the front is not lost: Allow looked ready (DEC-253)", async () => {
		const panel = await openPanel();
		panel.doc.hasFocus = () => false;
		panel.show(stateWith([tool("place_order")], [question("q1")]));
		panel.pointer("pointermove");
		panel.later(ALLOW_DELAY_MS);
		panel.take();
		// The press activates the window, before the click it ends in.
		panel.pointer("pointerdown");
		panel.frontChanged("own");
		panel.doc.hasFocus = () => true;
		panel.later(80);
		panel.pointer("pointerup");
		panel.$<HTMLButtonElement>(allowOf("q1"))?.click();
		expect(panel.take()).toEqual([
			{ type: "answer", id: "q1", answer: "allow" },
		]);
	});

	test("a press on an Allow that is not ready makes it no readier: the page's window over the panel closed at the first click of a double click (DEC-253)", async () => {
		const panel = await openPanel();
		panel.doc.hasFocus = () => false;
		panel.show(stateWith([tool("place_order")], [question("q1")]));
		panel.pointer("pointermove");
		panel.later(ALLOW_DELAY_MS);
		// The page's window opens under the pointer at rest.
		panel.frontChanged("other");
		panel.later(5_000);
		// Its first click closed it; the second is in the panel, and the
		// browser says only then that the window is back in front.
		panel.pointer("pointermove");
		panel.pointer("pointerdown");
		panel.frontChanged("own");
		panel.later(80);
		panel.pointer("pointerup");
		panel.take();
		panel.$<HTMLButtonElement>(allowOf("q1"))?.click();
		expect(panel.take()).toEqual([]);
	});

	test("a modal dialog; the question left after an answer waits again; a click right after the dialog closed allows nothing; the switches under it keep their look", async () => {
		const modal: string[] = [];
		const panel = await openPanel();
		const dialog = panel.$<HTMLDialogElement>(
			"#questions",
		) as HTMLDialogElement;
		const showModal = dialog.showModal.bind(dialog);
		dialog.showModal = () => {
			modal.push("showModal");
			showModal();
		};
		panel.show(stateWith([tool("place_order")]));
		panel.later(WAIT_MS);
		panel.show(stateWith([tool("place_order")], [question("q1")]));
		// Modal (the rest of the panel inert is Chrome's), over the panel.
		expect([dialog.open, modal]).toEqual([true, ["showModal"]]);
		// Nothing moved under it: the switch does not wait, also once the
		// panel's own check of its waits ran.
		panel.later(0);
		expect(disabled(panel.$(switchOf("place_order")))).toBeNull();
		panel.show(
			stateWith([tool("place_order")], [question("q1"), question("q2")]),
		);
		expect(disabled(panel.$(allowOf("q1")))).toBe("true");
		panel.later(WAIT_MS);
		expect(disabled(panel.$(allowOf("q1")))).toBeNull();
		expect(disabled(panel.$(allowOf("q2")))).toBeNull();
		panel.take();
		panel.$<HTMLButtonElement>(allowOf("q1"))?.click();
		expect(panel.take()).toEqual([
			{ type: "answer", id: "q1", answer: "allow" },
		]);
		// The question left moved up in the dialog: its Allow waits again.
		panel.show(stateWith([tool("place_order")], [question("q2")]));
		expect(disabled(panel.$(allowOf("q2")))).toBe("true");
		// As long as whatever moved, longer than one that just came.
		panel.later(WAIT_MS - 1);
		expect(disabled(panel.$(allowOf("q2")))).toBe("true");
		panel.later(1);
		expect(disabled(panel.$(allowOf("q2")))).toBeNull();
		panel
			.$<HTMLButtonElement>(`[data-question="q2"] button[data-answer="deny"]`)
			?.click();
		expect(panel.take()).toEqual([
			{ type: "answer", id: "q2", answer: "deny" },
		]);
		// The last answer closes the dialog; a click on the switch right after
		// it (the second click of a double click) changes nothing.
		panel.show(stateWith([tool("place_order")]));
		expect(dialog.open).toBe(false);
		const toggle = panel.$<HTMLInputElement>(switchOf("place_order"));
		expect(disabled(toggle)).toBeNull();
		expect(panel.doc.body.hasAttribute("data-quiet")).toBe(true);
		toggle?.click();
		expect(panel.take()).toEqual([]);
		expect(toggle?.checked).toBe(false);
		// After the quiet time it counts again.
		panel.later(WAIT_MS);
		expect(panel.doc.body.hasAttribute("data-quiet")).toBe(false);
		toggle?.click();
		expect(panel.take()).toEqual([
			{ type: "set-offered", origin: SITE, name: "place_order", on: true },
		]);
		// Nor is it waited out by a mouse that comes in after the close.
		panel.show(stateWith([tool("place_order")], [question("q3")]));
		panel.show(stateWith([tool("place_order")]));
		expect(panel.doc.body.hasAttribute("data-quiet")).toBe(true);
		panel.comesIn();
		expect(panel.doc.body.hasAttribute("data-quiet")).toBe(false);
	});
});

describe("the sign-in hosts filled in for without a question (DEC-213)", () => {
	test("Remove sends that host for the worker to forget", async () => {
		const panel = await openPanel();
		panel.show({
			...stateWith([]),
			fillCode: true,
			fillAlways: ["claude.ai", "chatgpt.com"],
		});
		const remove = panel.$<HTMLButtonElement>(
			'#fill-always-list button[data-host="claude.ai"]',
		);
		expect(remove).not.toBeNull();
		panel.take();
		remove?.click();
		expect(panel.take()).toEqual([
			{ type: "forget-fill-host", host: "claude.ai" },
		]);
	});
});

describe("a tab the extension may not read (the owner's words, iteration 51)", () => {
	/** The state of a tab it may not read, without access to all sites. */
	const unreadable = (): PanelState => ({
		...stateWith([]),
		allSites: false,
		tab: {
			title: "Shop",
			host: "shop.example",
			access: "",
			noAccess: "no-grant",
			tools: [],
			canAllow: false,
		},
	});
	const seen = (panel: Awaited<ReturnType<typeof openPanel>>) => {
		const access = panel.$("#tab-access") as HTMLElement;
		const icon = access.querySelector("img");
		return {
			access: access.textContent,
			/** What comes before the icon in the line. */
			beforeIcon: icon?.previousSibling?.textContent,
			icon: icon && {
				src: icon.getAttribute("src"),
				alt: icon.getAttribute("alt"),
				hidden: icon.getAttribute("aria-hidden"),
			},
			button: panel.$("#allow-all")?.textContent,
			shown: !(panel.$("#host-access") as HTMLElement).hidden,
			note: panel.$("#host-access-note")?.textContent,
			/** No line of its own on pinning the icon (the owner's shorter words). */
			hint: panel.$("#toolbar-hint"),
		};
	};
	const icon = {
		src: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/icons/icon-16.png",
		alt: "",
		hidden: "true",
	};

	test("Chrome: the line with the extension's icon after its words, the button, what access to all sites does", async () => {
		const panel = await openPanel({
			brands: ["Not:A-Brand", "Chromium", "Google Chrome"],
		});
		panel.show(unreadable());
		expect(seen(panel)).toEqual({
			access:
				"Click the tab-mcp icon in Chrome's toolbar or puzzle-piece menu to let it read this tab.",
			beforeIcon: "Click the tab-mcp icon",
			icon,
			button: "Give access to all sites",
			shown: true,
			note: "This lets tab-mcp read every tab without a click. Chrome asks you first.",
			hint: null,
		});
		// The same state again leaves the line as it is (a live region).
		const line = panel.$("#tab-access")?.firstChild;
		panel.show(unreadable());
		expect(panel.$("#tab-access")?.firstChild).toBe(line as ChildNode);
		// With access to all sites the button and its lines go, as before.
		panel.show({ ...unreadable(), allSites: true });
		expect(seen(panel).shown).toBe(false);
	});

	test("Edge (the Chrome build): its name, never Chrome's", async () => {
		const panel = await openPanel({
			brands: ["Microsoft Edge", "Not:A-Brand", "Chromium"],
		});
		panel.show(unreadable());
		const shown = seen(panel);
		expect(shown.access).toBe(
			"Click the tab-mcp icon in Edge's toolbar or puzzle-piece menu to let it read this tab.",
		);
		expect(shown.note).toBe(
			"This lets tab-mcp read every tab without a click. Edge asks you first.",
		);
		expect(panel.doc.body.textContent).not.toContain("Chrome");
	});

	test("another Chromium browser: no name, never a wrong one", async () => {
		const panel = await openPanel({ brands: ["Brave", "Chromium"] });
		panel.show(unreadable());
		const shown = seen(panel);
		expect(shown.access).toBe(
			"Click the tab-mcp icon in your browser's toolbar or puzzle-piece menu to let it read this tab.",
		);
		expect(shown.note).toBe(
			"This lets tab-mcp read every tab without a click. Your browser asks you first.",
		);
	});

	test("Firefox: its words, its extensions panel, a click on every new page", async () => {
		const panel = await openPanel({ firefox: true });
		panel.show(unreadable());
		expect(seen(panel)).toEqual({
			access:
				"Click the tab-mcp icon in Firefox's toolbar or extensions panel to let it read this page. Firefox asks again on every new page.",
			beforeIcon: "Click the tab-mcp icon",
			icon,
			button: "Give access to all sites",
			shown: true,
			note: "This lets tab-mcp read every page without a click. Firefox asks you first.",
			hint: null,
		});
	});
});

describe("a question for a tab that is not in front (DEC-230)", () => {
	test("its card names that tab, pinned or not, as text; the short announcement says another tab; the tab in front gets no line", async () => {
		const panel = await openPanel();
		const other = {
			...question("q1"),
			inTab: { title: "Shop <b>2</b>", pinned: true },
		};
		panel.show(stateWith([], [other]));
		const line = panel.$('[data-question="q1"] .in-tab');
		expect(line?.textContent).toBe("In another tab Shop <b>2</b> (pinned)");
		expect(line?.querySelector("b")).toBeNull();
		await Bun.sleep(80);
		expect(panel.$("#question-status-modal")?.textContent).toBe(
			"Claude (claude.ai) asks to run page_place_order in another tab.",
		);
		panel.show(
			stateWith(
				[],
				[
					{
						...question("q2"),
						inTab: { title: "", pinned: false },
						navigation: { to: "https://other.example/" },
					},
				],
			),
		);
		expect(panel.$('[data-question="q2"] .in-tab')?.textContent).toBe(
			"In another tab (no title)",
		);
		panel.show(stateWith([], [question("q3")]));
		expect(panel.$('[data-question="q3"] .in-tab')).toBeNull();
	});
});

describe("where AI apps work (DEC-230)", () => {
	/** The state with the shop's tab (id 5) shown, and `target`. */
	const at = (target?: PanelState["target"], tabId = 5): PanelState => {
		const s = stateWith([]);
		return {
			...s,
			...(target === undefined ? {} : { target }),
			...(s.tab ? { tab: { ...s.tab, tabId } } : {}),
		};
	};
	/** The same with a tab the extension may not read. */
	const unreadable = (target?: PanelState["target"]): PanelState => {
		const s = at(target);
		return {
			...s,
			...(s.tab
				? {
						tab: {
							...s.tab,
							title: "(no title)",
							noAccess: "no-grant",
							webmcp: undefined,
						},
					}
				: {}),
		} as PanelState;
	};
	/** The pinned tab 9 shown, "Docs", and `front` in front. */
	const pinnedDocs = (
		front?: NonNullable<PanelState["target"]>["front"],
		more: Record<string, unknown> = {},
	): PanelState => {
		const s = stateWith([tool("lookup", true)]);
		return {
			...s,
			target: {
				pinned: { tabId: 9, ...(more["closed"] ? { closed: true } : {}) },
				...(front === undefined ? {} : { front }),
			},
			...(s.tab
				? {
						tab: {
							...s.tab,
							tabId: 9,
							title: "Docs",
							host: "docs.example",
							...more,
						},
					}
				: {}),
		} as PanelState;
	};
	const shop = { tabId: 5, name: "shop.example", canPin: true };

	test("where AI apps work is a sentence, then the tab's title in a box with its Pin; the card shows that tab", async () => {
		const panel = await openPanel();
		panel.show(at({}));
		// The sentence, then the box: the title, the heading, and the button.
		const box = panel.$(".tab-box");
		expect(box?.previousElementSibling?.id).toBe("pin-state-box");
		expect(box?.querySelector("#tab-title")).not.toBeNull();
		expect(box?.lastElementChild?.id).toBe("pin");
		expect(panel.$("#tab-card")?.getAttribute("aria-labelledby")).toBe(
			"tab-title",
		);
		expect(panel.$("#tab-title")?.tagName).toBe("H2");
		expect(panel.$("#tab-title")?.textContent).toBe("Shop");
		expect(panel.$("#go-pinned")?.hidden).toBe(true);
		// Pinned elsewhere: the pinned tab, its host and tools, not the tab in front.
		panel.show(pinnedDocs(shop));
		expect(panel.$("#tab-title")?.textContent).toBe("Docs");
		expect(panel.$("#tab-host")?.textContent).toBe("docs.example");
		expect(panel.$("#tools")?.textContent).toContain("lookup");
		expect(panel.$("#pin-state")?.textContent).toBe(
			"AI apps work in the pinned tab, not in the current one:",
		);
		// At the card's end only the button: the user sees which tab is in front.
		expect(panel.$("#front-other")?.hidden).toBe(false);
		expect(panel.$("#pin-instead")?.hidden).toBe(false);
		expect(panel.$("#front-line")?.hidden).toBe(true);
		panel.show(pinnedDocs({ tabId: 5, name: "", canPin: false }));
		// No button: why.
		expect(panel.$("#front-other")?.hidden).toBe(false);
		expect(panel.$("#pin-instead")?.hidden).toBe(true);
		expect(panel.$("#front-line")?.hidden).toBe(false);
		expect(panel.$("#front-line")?.textContent).toBe(
			"You cannot pin the current tab: tab-mcp may not read it.",
		);
		// The pinned tab in front: no such line.
		panel.show(pinnedDocs());
		expect(panel.$("#front-other")?.hidden).toBe(true);
		// The page's title is text, never markup.
		panel.show(pinnedDocs(undefined, { title: "<b>x</b>" }));
		expect(panel.$("#tab-title b")).toBeNull();
	});

	test("the pinned tab closed: (closed), no tools, no badge; Pinned unpins", async () => {
		const panel = await openPanel();
		panel.show(
			pinnedDocs(shop, {
				closed: true,
				webmcp: undefined,
				tools: [],
				origin: undefined,
				canAllow: false,
				host: "",
			}),
		);
		expect(panel.$("#tab-title")?.textContent).toBe("Docs (closed)");
		// Closed: nothing to go to.
		expect(panel.$("#go-pinned")?.hidden).toBe(true);
		expect(panel.$("#tab-badges")?.textContent).toBe("");
		expect(panel.$("#tools")?.children.length).toBe(0);
		expect(panel.$("#pin")?.getAttribute("aria-label")).toBe("Unpin");
		expect(panel.$("#pin-note")?.textContent).toContain("was closed");
		panel.later(WAIT_MS);
		panel.take();
		panel.$<HTMLButtonElement>("#pin")?.click();
		expect(panel.take()).toEqual([{ type: "unpin" }]);
	});

	test("the pin: an icon named for what a click does (Pin this tab, Unpin), in its tooltip too, no pressed toggle; the sentence over it says the state", async () => {
		const panel = await openPanel();
		const pin = () => panel.$<HTMLButtonElement>("#pin");
		panel.show(at());
		expect(pin()?.getAttribute("data-pinned")).toBe("false");
		// Named for the action, so no toggle: "Unpin, pressed" would say the
		// opposite of the state.
		expect(pin()?.hasAttribute("aria-pressed")).toBe(false);
		// An icon alone: its name in the tooltip (owner, 2026-12-25).
		expect(pin()?.textContent).toBe("");
		expect(pin()?.getAttribute("aria-label")).toBe("Pin this tab");
		expect(pin()?.title).toBe("Pin this tab");
		expect(pin()?.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
			"true",
		);
		expect(panel.$("#pin-state")?.textContent).toBe(
			"AI apps work in this tab, the one in front:",
		);
		expect(pin()?.getAttribute("aria-describedby")).toBe("pin-state");
		// No hint on how to pin: the button's name and tooltip say it, and
		// with nothing to say the card's end is not there (owner, 2026-12-06).
		expect(panel.$("#pin-note")?.textContent).toBe("");
		expect(panel.$("#target")?.hidden).toBe(true);
		// The note's live region is outside what is hidden with it: one that
		// came into being with its text would not be read out.
		expect(panel.$("#pin-note")?.hasAttribute("role")).toBe(false);
		const status = panel.$("#pin-status");
		expect(status?.getAttribute("role")).toBe("status");
		expect(status?.className).toBe("visually-hidden");
		expect(status?.closest("#target")).toBeNull();
		expect(status?.textContent).toBe("");
		panel.show(at({ pinned: { tabId: 5 } }));
		expect(pin()?.getAttribute("data-pinned")).toBe("true");
		expect(pin()?.hasAttribute("aria-pressed")).toBe(false);
		expect(pin()?.getAttribute("aria-label")).toBe("Unpin");
		expect(pin()?.title).toBe("Unpin");
		expect(panel.$("#pin-state")?.textContent).toBe(
			"AI apps work in this pinned tab, also when you switch to another:",
		);
		// The sentence says it: no note under it.
		expect(panel.$("#pin-note")?.textContent).toBe("");
		expect(panel.$("#target")?.hidden).toBe(true);
	});

	test("the tab in front on a connected AI app's own website: a notice says which tab to pin, in place of the note at the card's end", async () => {
		const panel = await openPanel();
		const own = () => panel.$("#own-site");
		/** The tab in front on `host`; Claude (claude.ai) is connected. */
		const on = (
			host: string,
			target?: PanelState["target"],
			more: Partial<PanelState> = {},
		): PanelState => {
			const s = at(target);
			return {
				...s,
				...(s.tab ? { tab: { ...s.tab, title: "Claude", host } } : {}),
				...more,
			};
		};
		// Another site: no notice.
		panel.show(on("shop.example"));
		expect(own()?.hidden).toBe(true);
		// The connected AI app's website: the notice, a framed note with its
		// first sentence in bold, right under the tab's host and badges (and
		// the pin's note, empty).
		panel.show(on("claude.ai"));
		expect(own()?.hidden).toBe(false);
		expect(own()?.className).toBe("tab-note");
		expect(own()?.previousElementSibling?.id).toBe("target");
		expect(own()?.querySelector("strong")?.textContent).toBe(
			"This is your AI app's own website.",
		);
		expect(own()?.textContent).toContain(
			"Here it sees only its own chat. Go to the tab it should work in and click the pin there.",
		);
		// "To keep AI apps in this tab, click the pin" would say the
		// opposite: the card's end has nothing to say and is not there.
		expect(panel.$("#pin-note")?.textContent).toBe("");
		expect(panel.$("#target")?.hidden).toBe(true);
		// Nothing about the tools of a tab that is not the one to work in.
		const noTools = (host: string): PanelState => {
			const s = on(host);
			return {
				...s,
				...(s.tab
					? {
							tab: {
								...s.tab,
								tools: [],
								webmcp: { available: true, tools: 0 },
							},
						}
					: {}),
			};
		};
		panel.show(noTools("shop.example"));
		expect(panel.$("#no-tools")?.hidden).toBe(false);
		panel.show(noTools("claude.ai"));
		expect(panel.$("#no-tools")?.hidden).toBe(true);
		expect(own()?.hidden).toBe(false);
		panel.show(on("claude.ai"));
		// The pin itself still works: the choice stays the user's.
		expect(panel.$("#pin")?.getAttribute("aria-label")).toBe("Pin this tab");
		// "www." in front is the same site; a site under it is not.
		panel.show(on("www.claude.ai"));
		expect(own()?.hidden).toBe(false);
		panel.show(on("docs.claude.ai"));
		expect(own()?.hidden).toBe(true);
		// A site of an AI app that is not connected: any page, no notice.
		panel.show(on("chatgpt.com"));
		expect(own()?.hidden).toBe(true);
		// Claude Code has claude.ai's host and is no website: it runs in a
		// terminal, and claude.ai is a page like any other to it.
		const code = { grantId: "g3", name: "Claude Code", host: "claude.ai" };
		panel.show(on("claude.ai", undefined, { grants: [code] }));
		expect(own()?.hidden).toBe(true);
		// With Claude connected too, it is Claude's.
		panel.show(
			on("claude.ai", undefined, {
				grants: [code, { grantId: "g1", name: "Claude", host: "claude.ai" }],
			}),
		);
		expect(own()?.hidden).toBe(false);
		// An app connected to all the browsers of the account counts too;
		// the card's end is not there either: a line about the shared pin
		// alone would stand under a rule.
		const account: Partial<PanelState> = {
			signIn: {
				connected: true,
				providers: [],
				account: {
					providerName: "Microsoft",
					displayName: "ada@example.ch",
					address: true,
				},
				grants: [{ grantId: "g2", name: "ChatGPT", host: "chatgpt.com" }],
			},
		};
		const self = { browser: { label: "Chrome on macOS", self: true } };
		panel.show(on("chatgpt.com", self, account));
		expect(own()?.hidden).toBe(false);
		expect(panel.$("#pin-note")?.textContent).toBe("");
		expect(panel.$("#target")?.hidden).toBe(true);
		// Another browser of the account has the tab AI apps work in: this
		// one's tab in front is not theirs.
		panel.show(
			on(
				"chatgpt.com",
				{ browser: { label: "Firefox on macOS", self: false } },
				account,
			),
		);
		expect(own()?.hidden).toBe(true);
		// A tab pinned: AI apps work there. The pinned tab itself on the
		// app's website was the user's own choice.
		panel.show(on("claude.ai", { pinned: { tabId: 5 } }));
		expect(own()?.hidden).toBe(true);
		panel.show(on("shop.example", { pinned: { tabId: 7 }, front: shop }));
		expect(own()?.hidden).toBe(true);
		// A tab the extension may not read has no host to compare.
		panel.show(on(""));
		expect(own()?.hidden).toBe(true);
	});

	test("the pinned tab's title, with another tab in front, goes to it; the notices then name the pinned tab, not this page", async () => {
		const panel = await openPanel();
		const go = () => panel.$<HTMLButtonElement>("#go-pinned");
		const strong = () => panel.$("#no-tools")?.textContent;
		// The tab in front: its notices say "This page".
		const none = at({});
		panel.show({
			...none,
			...(none.tab
				? { tab: { ...none.tab, webmcp: { available: true, tools: 0 } } }
				: {}),
		} as PanelState);
		expect(strong()).toBe("This page offers no tools of its own.");
		// The pinned tab, with another in front: "The pinned tab".
		panel.show(
			pinnedDocs(shop, { tools: [], webmcp: { available: true, tools: 0 } }),
		);
		expect(go()?.hidden).toBe(false);
		expect(go()?.textContent).toBe("Docs");
		// Its name is the title it shows (no label over it); what it does is
		// its description.
		expect(go()?.hasAttribute("aria-label")).toBe(false);
		expect(go()?.getAttribute("aria-describedby")).toBe("go-pinned-hint");
		expect(panel.$("#go-pinned-hint")?.textContent).toBe(
			"Go to the pinned tab",
		);
		expect(panel.$("#tab-title")?.textContent).toBe("Docs");
		expect(strong()).toBe("The pinned tab offers no tools of its own.");
		panel.show(
			pinnedDocs(shop, { tools: [], webmcp: { available: false, tools: 0 } }),
		);
		expect(panel.$("#no-webmcp > p")?.textContent).toBe(
			"The pinned tab cannot offer tools. AI apps can still see its address and title, and navigate the tab.",
		);
		panel.show(
			pinnedDocs(shop, {
				tools: [],
				webmcp: { available: true, tools: 0, late: true },
			}),
		);
		expect(panel.$("#late-webmcp > p")?.textContent).toStartWith(
			"The pinned tab offered no tools. If it should have some, give access to all sites, then reload the pinned tab.",
		);
		expect(panel.$("#late-webmcp")?.textContent).toContain(
			"then reload the pinned tab.",
		);
		// It may not read the pinned tab: the click is there.
		panel.show(
			pinnedDocs(shop, {
				tools: [],
				webmcp: undefined,
				noAccess: "no-grant",
			}),
		);
		expect(panel.$("#tab-access")?.textContent).toBe(
			"Go to the pinned tab and click the tab-mcp icon there, in your browser's toolbar or puzzle-piece menu, to let it read that tab.",
		);
		expect(panel.$("#tab-access img")).not.toBeNull();
		panel.take();
		go()?.click();
		expect(panel.take()).toEqual([{ type: "show-pinned" }]);
		// The pinned tab comes to the front and the link goes: the focus it
		// had goes to the pin, not to the document's start.
		go()?.focus();
		expect(panel.doc.activeElement?.id).toBe("go-pinned");
		panel.show(at({ pinned: { tabId: 5 } }));
		expect(go()?.hidden).toBe(true);
		expect(panel.doc.activeElement?.id).toBe("pin");
		// The pinned tab in front: "This page" again, and nothing to go to.
		panel.show(
			pinnedDocs(undefined, {
				tools: [],
				webmcp: { available: true, tools: 0 },
			}),
		);
		expect(go()?.hidden).toBe(true);
		expect(strong()).toBe("This page offers no tools of its own.");
	});

	test("Pin waits after it came or the tab changed, then pins the tab shown; Pinned unpins at once, on the same tab Pin does not wait again", async () => {
		const panel = await openPanel();
		const pin = () => panel.$<HTMLButtonElement>("#pin");
		panel.show(at({}));
		// It just came: a click meant for what was there pins nothing.
		expect(disabled(pin())).toBe("true");
		panel.take();
		pin()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		expect(disabled(pin())).toBeNull();
		pin()?.click();
		expect(panel.take()).toEqual([{ type: "pin", tabId: 5 }]);
		// Pinned by that click: it does not wait to unpin.
		panel.show(at({ pinned: { tabId: 5 } }));
		expect(disabled(pin())).toBeNull();
		pin()?.click();
		expect(panel.take()).toEqual([{ type: "unpin" }]);
		// Unpinned, the same tab: no wait either (it would flicker).
		panel.show(at({}));
		expect(disabled(pin())).toBeNull();
		// Another tab came to the front: it waits again.
		panel.show(at({}, 6));
		expect(disabled(pin())).toBe("true");
		pin()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		pin()?.click();
		expect(panel.take()).toEqual([{ type: "pin", tabId: 6 }]);
		// Not for a mouse that comes in after it.
		panel.show(at({}, 7));
		expect(disabled(pin())).toBe("true");
		panel.comesIn();
		expect(disabled(pin())).toBeNull();
	});

	test("nothing pinned and a tab it may not read: Pin is unavailable, and why stays said", async () => {
		const panel = await openPanel();
		const pin = () => panel.$<HTMLButtonElement>("#pin");
		panel.show(unreadable({}));
		panel.later(WAIT_MS);
		expect(disabled(pin())).toBe("true");
		expect(pin()?.getAttribute("aria-label")).toBe("Pin this tab");
		panel.take();
		pin()?.click();
		expect(panel.take()).toEqual([]);
		expect(panel.$("#tab-access")?.textContent).not.toBe("");
	});

	test("Pin the current tab instead: for the tab in front that may be pinned, with another tab pinned (or closed); it waits after it came, then pins the tab in front", async () => {
		const panel = await openPanel();
		const instead = () => panel.$<HTMLButtonElement>("#pin-instead");
		panel.show(at({}));
		expect(instead()?.hidden).toBe(true);
		panel.show(pinnedDocs());
		expect(instead()?.hidden).toBe(true);
		panel.show(pinnedDocs({ tabId: 5, name: "", canPin: false }));
		expect(instead()?.hidden).toBe(true);
		panel.show(pinnedDocs(shop));
		expect(instead()?.hidden).toBe(false);
		expect(instead()?.textContent).toBe("Pin the current tab instead");
		expect(disabled(instead())).toBe("true");
		panel.take();
		instead()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		instead()?.click();
		// The tab in front, not the pinned one the card shows.
		expect(panel.take()).toEqual([{ type: "pin", tabId: 5 }]);
		// Another tab in front: it waits again.
		panel.show(pinnedDocs({ tabId: 6, name: "other.example", canPin: true }));
		expect(disabled(instead())).toBe("true");
		// Not for a mouse that comes in after it.
		panel.comesIn();
		expect(disabled(instead())).toBeNull();
		// The pinned tab closed: there too, one click pins the tab in front.
		panel.show(
			pinnedDocs(
				{ tabId: 6, name: "other.example", canPin: true },
				{ closed: true },
			),
		);
		expect(instead()?.hidden).toBe(false);
		expect(panel.$("#pin")?.getAttribute("data-pinned")).toBe("true");
	});

	test("a tab pinned elsewhere: the tools' switches are the pinned tab's, and wait as after a tab switch when the shown tab changes", async () => {
		const panel = await openPanel();
		const s = stateWith([tool("buy", false)]);
		panel.show({
			...s,
			...(s.tab ? { tab: { ...s.tab, tabId: 5 } } : {}),
		} as PanelState);
		panel.later(WAIT_MS);
		// Pinned another tab: the card's tab changed, its switches wait.
		const docs = pinnedDocs(shop, {
			tools: [tool("order", false)],
			webmcp: { available: true, tools: 1 },
		});
		panel.show(docs);
		const order = () => panel.$<HTMLInputElement>(switchOf("order"));
		const quietNow = () => panel.doc.body.hasAttribute("data-quiet");
		expect(order()).not.toBeNull();
		expect(panel.$(switchOf("buy"))).toBeNull();
		// The wait after the shown tab changed (DEC-228): unseen.
		expect(quietNow()).toBe(true);
		panel.take();
		order()?.click();
		expect(panel.take()).toEqual([]);
		// Only the tools' switches wait so: Unpin, which looks ready, unpins
		// (the click once dropped while it looked ready).
		expect(disabled(panel.$("#pin"))).toBeNull();
		panel.$<HTMLButtonElement>("#pin")?.click();
		expect(panel.take()).toEqual([{ type: "unpin" }]);
		panel.later(WAIT_MS);
		// Another tab in front while pinned: the card's tab is the same, no wait.
		panel.show({
			...docs,
			target: {
				...docs.target,
				front: { tabId: 6, name: "other.example", canPin: true },
			},
		} as PanelState);
		expect(quietNow()).toBe(false);
		expect(disabled(order())).toBeNull();
		order()?.click();
		expect(panel.take()).toEqual([
			{ type: "set-offered", origin: SITE, name: "order", on: true },
		]);
	});

	test("Settings has no setting of where AI apps work any more", async () => {
		const panel = await openPanel();
		expect(panel.$("#target-mode")).toBeNull();
		expect(panel.$("#work-here")).toBeNull();
		expect(panel.$("#target-line")).toBeNull();
	});
});

describe("the Firefox build's panel", () => {
	test("the panel speaks of Firefox, not Chrome", async () => {
		const panel = await openPanel({ firefox: true });
		// With the address shown, so the setup commands are made.
		panel.show({
			...stateWith([]),
			status: "waiting",
			grants: [],
			pairing: true,
			address: "https://relay.example/s/abcdefghijklmnop/mcp",
			code: "BCDF-GHJK",
		});
		expect(panel.doc.title).toBe("tab-mcp browser extension");
		const html = panel.doc.body.innerHTML;
		expect(html).not.toContain("Chrome");
		expect(html).not.toContain("chrome://");
		// The same server name in every browser, as the address (DEC-249).
		expect(html).toContain(
			"claude mcp add --transport http tab-mcp-browser-extension https://",
		);
		expect(html).not.toContain("tab-mcp-browser-extension-firefox");
		expect(html).toContain(
			"Move the mouse into the sidebar, or click into it, to answer.",
		);
		expect(html.toLowerCase()).not.toContain("for-chrome");
	});
});

describe("the relay address the organization set (DEC-238)", () => {
	const COMPANY = "https://tab-mcp.company.example";
	const submit = (panel: Awaited<ReturnType<typeof openPanel>>) =>
		panel
			.$<HTMLFormElement>("#relay-form")
			?.dispatchEvent(
				new (g["Event"] as typeof Event)("submit", { cancelable: true }),
			);

	test("the user's own: editable, Save, no note; a change is sent", async () => {
		const panel = await openPanel();
		panel.show(stateWith([]));
		const input = panel.$<HTMLInputElement>("#relay");
		expect(input?.value).toBe("https://relay.example");
		expect(input?.readOnly).toBe(false);
		expect(panel.$("#relay-save")?.hidden).toBe(false);
		expect(panel.$("#relay-managed")?.hidden).toBe(true);
		if (input === null) throw new Error("no field");
		input.value = "https://mine.example";
		panel.take();
		submit(panel);
		expect(panel.take()).toEqual([
			{ type: "set-relay", relay: "https://mine.example" },
		]);
	});

	test("valid: shown fixed, with “Set by your organization.”; nothing is sent", async () => {
		const panel = await openPanel();
		panel.show({
			...stateWith([]),
			relay: COMPANY,
			managedRelay: { relay: COMPANY },
		});
		const input = panel.$<HTMLInputElement>("#relay");
		expect(input?.value).toBe(COMPANY);
		expect(input?.readOnly).toBe(true);
		expect(panel.$("#relay-save")?.hidden).toBe(true);
		expect(panel.$("#relay-managed")?.hidden).toBe(false);
		expect(panel.$("#relay-managed")?.textContent).toBe(
			"Set by your organization.",
		);
		// The note is the field's description (review of PR 276).
		expect(input?.getAttribute("aria-describedby")).toBe("relay-managed");
		expect(panel.$("#ai-switch")?.hasAttribute("aria-disabled")).toBe(false);
		if (input === null) throw new Error("no field");
		input.value = "https://mine.example";
		panel.take();
		submit(panel);
		expect(panel.take()).toEqual([]);
	});

	test("a policy equal to the address shown replaces the user's unsaved draft (review of PR 276)", async () => {
		const panel = await openPanel();
		panel.show(stateWith([]));
		const input = panel.$<HTMLInputElement>("#relay");
		if (input === null) throw new Error("no field");
		input.value = "https://draft.example";
		panel.show({
			...stateWith([]),
			managedRelay: { relay: "https://relay.example" },
		});
		expect(input.value).toBe("https://relay.example");
		expect(input.readOnly).toBe(true);
	});

	test("not valid: the organization's address as set, fixed; AI access cannot be turned on, and the problem line says why", async () => {
		const panel = await openPanel();
		const problem =
			"The server address set by your organization does not work: “http://tab-mcp.company.example”. Plain http: works only for localhost; use https: for other hosts. AI access stays off until your organization corrects it.";
		panel.show({
			...stateWith([]),
			status: "off",
			grants: [],
			managedRelay: {
				relay: "http://tab-mcp.company.example",
				problem:
					"Plain http: works only for localhost; use https: for other hosts.",
			},
			problem,
		});
		expect(panel.$<HTMLInputElement>("#relay")?.value).toBe(
			"http://tab-mcp.company.example",
		);
		expect(panel.$<HTMLInputElement>("#relay")?.readOnly).toBe(true);
		expect(panel.$("#relay-managed")?.hidden).toBe(false);
		// No click on what would connect; each points to the reason and stays
		// in the keyboard's order (review of PR 276).
		for (const id of ["#ai-switch", "#connect", "#disconnect-all"]) {
			expect(panel.$(id)?.getAttribute("aria-disabled")).toBe("true");
			expect(panel.$(id)?.getAttribute("aria-describedby")).toBe("problem");
		}
		panel.take();
		panel.$<HTMLInputElement>("#ai-switch")?.click();
		expect(panel.$<HTMLInputElement>("#ai-switch")?.checked).toBe(false);
		panel.$<HTMLButtonElement>("#connect")?.click();
		panel.$<HTMLButtonElement>("#disconnect-all")?.click();
		panel.$<HTMLButtonElement>("#disconnect-all")?.click();
		expect(panel.take()).toEqual([]);
		expect(panel.$("#problem")?.hidden).toBe(false);
		expect(panel.$("#problem")?.textContent).toBe(problem);
		// The intro names the organization's server, not the one before.
		expect(panel.$("#intro")?.textContent).toContain(
			"server at tab-mcp.company.example.",
		);
		// Taken away: the user's own address, to change again.
		panel.show(stateWith([]));
		expect(panel.$<HTMLInputElement>("#relay")?.value).toBe(
			"https://relay.example",
		);
		expect(panel.$<HTMLInputElement>("#relay")?.readOnly).toBe(false);
		expect(panel.$("#relay-managed")?.hidden).toBe(true);
		expect(panel.$("#relay")?.hasAttribute("aria-describedby")).toBe(false);
		for (const id of ["#ai-switch", "#connect", "#disconnect-all"]) {
			expect(panel.$(id)?.hasAttribute("aria-disabled")).toBe(false);
			expect(panel.$(id)?.hasAttribute("aria-describedby")).toBe(false);
		}
	});

	test("taken over while the organization's address is not valid: no takeover box, whose Disconnect would need the refused connection (review of PR 276)", async () => {
		const panel = await openPanel();
		const blocked = {
			...stateWith([]),
			status: "off" as const,
			replaced: { sibling: false },
			managedRelay: {
				relay: "ftp://x",
				problem: "Use an https: (or wss:) address.",
			},
			problem: "The server address set by your organization does not work.",
		};
		panel.show(blocked);
		expect(panel.$("#replaced")?.hidden).toBe(true);
		panel.show({
			...stateWith([]),
			status: "off",
			replaced: { sibling: false },
		});
		expect(panel.$("#replaced")?.hidden).toBe(false);
	});
});

describe("Disconnect all AI apps (DEC-233)", () => {
	test("asks first with only AI apps of the group, and says this browser leaves the group", async () => {
		const panel = await openPanel();
		panel.show({
			...stateWith([]),
			status: "on",
			grants: [],
			signIn: {
				providers: [],
				connected: true,
				account: { providerName: "Google", displayName: "ada@example.ch" },
				members: [
					{
						id: "m_self000000000000",
						label: "Chrome on macOS",
						online: true,
						self: true,
					},
				],
				grants: [{ grantId: "g_group", name: "ChatGPT", host: "chatgpt.com" }],
			},
		});
		// Connected through the group: "Connect your AI app" opens by its link.
		panel.$<HTMLButtonElement>("#add-app")?.click();
		panel.take();
		// Signed in, the button says what else it does (owner, 2026-11-29).
		expect(panel.$("#disconnect-all")?.textContent).toBe(
			"Disconnect all AI apps and sign out",
		);
		panel.$<HTMLButtonElement>("#disconnect-all")?.click();
		expect(panel.take()).toEqual([]);
		expect(panel.$("#disconnect-all-note")?.hidden).toBe(false);
		expect(panel.$("#disconnect-all-note")?.textContent).toBe(
			"This signs this browser out: the AI apps connected to all your browsers can no longer reach this one. Click again to confirm.",
		);
		panel.$<HTMLButtonElement>("#disconnect-all")?.click();
		expect(panel.take()).toEqual([{ type: "disconnect-all" }]);
	});

	test("says before the second click that Never ask goes off too, while it is on, also once it goes on or off meanwhile (DEC-254)", async () => {
		const panel = await openPanel();
		const state = (more: Partial<PanelState> = {}): PanelState => ({
			...stateWith([]),
			status: "on",
			grants: [{ grantId: "g", name: "Claude", host: "claude.ai" }],
			...more,
		});
		const said = "It also turns off Never ask (YOLO).";
		const note = () => {
			const element = panel.$("#disconnect-all-note");
			return element?.hidden === false ? element.textContent : undefined;
		};
		panel.show(state({ neverAsk: true }));
		panel.take();
		expect(note()).toBeUndefined();
		panel.$<HTMLButtonElement>("#disconnect-all")?.click();
		expect(note()).toContain(said);
		panel.show(state());
		expect(note()).not.toContain(said);
		panel.show(state({ neverAsk: true }));
		expect(note()).toContain(said);
		panel.$<HTMLButtonElement>("#disconnect-all")?.click();
		expect(panel.take()).toEqual([{ type: "disconnect-all" }]);
	});
});

describe("Copy in the pairing box", () => {
	test("Copied is said by the button, the status line unseen; a refused Copy shows its hint, then hides it again", async () => {
		const panel = await openPanel();
		panel.show({
			...stateWith([]),
			status: "waiting",
			grants: [],
			pairing: true,
			address: "https://relay.example/s/abc/mcp",
			code: "BCDF-GHJK",
		});
		let refuse = true;
		Object.defineProperty(panel.doc.defaultView?.navigator, "clipboard", {
			value: {
				writeText: async () => {
					if (refuse) throw new Error("Document is not focused.");
				},
			},
			configurable: true,
		});
		const status = () => panel.$("#copy-status");
		const settle = () => new Promise((r) => setTimeout(r, 0));
		panel.$<HTMLButtonElement>("#copy")?.click();
		await settle();
		expect(status()?.textContent).toBe("Selected: copy it with Ctrl+C or ⌘C");
		expect(status()?.className).toBe("muted small");
		expect(panel.doc.getSelection()?.toString()).toBe(
			"https://relay.example/s/abc/mcp",
		);
		refuse = false;
		panel.$<HTMLButtonElement>("#copy-code")?.click();
		await settle();
		expect(panel.$("#copy-code")?.hasAttribute("data-copied")).toBe(true);
		expect(panel.$("#copy-code")?.title).toBe("Copied code");
		expect(panel.$("#copy-code svg.copy-icon")).not.toBeNull();
		expect(status()?.textContent).toBe("Copied code");
		expect(status()?.className).toBe("visually-hidden");
	});
});

describe("your browsers: sign-in and the group (DEC-233)", () => {
	const SELF = "m_self000000000000";
	const OTHER = "m_other00000000000";
	const providers = [
		{ id: "google", name: "Google" },
		{ id: "microsoft", name: "Microsoft" },
		{ id: "github", name: "GitHub" },
	];
	const withSignIn = (signIn: PanelState["signIn"]): PanelState => ({
		...stateWith([]),
		...(signIn === undefined ? {} : { signIn }),
	});
	const signedIn = (
		more: Partial<NonNullable<PanelState["signIn"]>> = {},
	): PanelState =>
		withSignIn({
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
					self: true,
					provider: "microsoft",
					providerName: "Microsoft",
				},
				{
					id: OTHER,
					label: "work Chrome",
					online: false,
					self: false,
					provider: "github",
					providerName: "GitHub",
				},
			],
			ways: ["Google", "Microsoft", "GitHub"],
			grants: [{ grantId: "g_group", name: "Claude", host: "claude.ai" }],
			...more,
		});
	const texts = (
		panel: Awaited<ReturnType<typeof openPanel>>,
		selector: string,
	) => [...panel.doc.querySelectorAll(selector)].map((e) => e.textContent);

	test("a relay that offers no sign-in: nothing of it shows; Connect your AI app is as before, without the two headings", async () => {
		const panel = await openPanel();
		panel.show(stateWith([]));
		expect(panel.$("#account")?.hidden).toBe(true);
		expect(panel.$("#sign-in-box")?.hidden).toBe(true);
		expect(panel.$("#pairing-account")?.hidden).toBe(true);
		expect(panel.$("#pairing h3")?.textContent).toBe("Connect your AI app");
		expect(panel.$("#code-intro")?.textContent).toBe(
			"Your AI app then opens a sign-in page. Type this code there:",
		);
		expect(panel.$("#pin-state")?.textContent).toBe(
			"AI apps work in this tab, the one in front:",
		);
	});

	test("the buttons of the providers offered, in their order; they wait after they came, then send the sign-in", async () => {
		const panel = await openPanel();
		panel.show({
			...withSignIn({ providers, connected: true }),
			status: "waiting",
			grants: [],
			pairing: true,
		});
		// The ways in are kept apart (owner, 2026-11-29): signed out, the
		// sign-in is a box of its own before Connect your AI app, which
		// shows the code as without sign-in. No Your browsers card.
		expect(panel.$("#account")?.hidden).toBe(true);
		expect(panel.$("#sign-in-box")?.hidden).toBe(false);
		expect(panel.$("#sign-in-box")?.nextElementSibling?.id).toBe("pairing");
		expect(panel.$("#pairing #sign-in")).toBeNull();
		expect(panel.$("#sign-in-box h3")?.textContent).toBe(
			"Sign in for all your browsers",
		);
		expect(panel.$("#sign-in-intro")?.textContent).toBe(
			"Already use tab-mcp in another browser? Sign in with the same e-mail address and your AI apps work here too, with nothing to add or type. If not, sign in here first: your AI app then connects once for all your browsers.",
		);
		// The address below is for this browser alone, and says so.
		expect(panel.$("#pairing h3")?.textContent).toBe(
			"Or connect an AI app to only this browser",
		);
		expect(panel.$("#code-intro")?.textContent).toBe(
			"Your AI app then opens a sign-in page. Type this code there:",
		);
		// Nothing of the account's way, and no heading over the code.
		expect(
			["#pairing-account", "#way-this", "#pairing-code"].map(
				(id) => panel.$(id)?.hidden,
			),
		).toEqual([true, true, false]);
		// The providers' names; the box's heading says "Sign in".
		expect(texts(panel, "#sign-in button")).toEqual([
			"Google",
			"Microsoft",
			"GitHub",
		]);
		expect(
			[...panel.doc.querySelectorAll("#sign-in button")].map((b) =>
				b.getAttribute("aria-label"),
			),
		).toEqual([
			"Sign in with Google",
			"Sign in with Microsoft",
			"Sign in with GitHub",
		]);
		const microsoft = () =>
			panel.$<HTMLButtonElement>('#sign-in button[data-provider="microsoft"]');
		// Just came: a click meant for what was there signs nothing in.
		expect(disabled(microsoft())).toBe("true");
		panel.take();
		microsoft()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		expect(disabled(microsoft())).toBeNull();
		microsoft()?.click();
		expect(panel.take()).toEqual([{ type: "sign-in", provider: "microsoft" }]);
		// Under way: no buttons, a short line.
		panel.show(
			withSignIn({ providers, connected: true, pending: "Microsoft" }),
		);
		expect(panel.$("#sign-in")?.hidden).toBe(true);
		expect(panel.$("#sign-in-pending")?.textContent).toBe(
			"Signing in with Microsoft… Finish it in the tab that opened.",
		);
		expect(panel.$("#sign-in-pending")?.getAttribute("role")).toBe("status");
		// The buttons came back: they wait again.
		const admin =
			"Your organisation's administrator has to approve the app “tab-mcp relay” first.";
		const failed = withSignIn({ providers, connected: true, problem: admin });
		// With "Connect your AI app" open: by the buttons, not in Your browsers.
		panel.show({ ...failed, status: "waiting", grants: [], pairing: true });
		expect(disabled(microsoft())).toBe("true");
		// Not for a mouse that comes in after it.
		panel.comesIn();
		expect(disabled(microsoft())).toBeNull();
		expect(panel.$("#pairing")?.hidden).toBe(false);
		expect(panel.$("#account")?.hidden).toBe(true);
		expect(panel.$("#sign-in-problem")?.textContent).toBe(admin);
		expect(panel.$("#sign-in-problem")?.getAttribute("role")).toBe("alert");
		// Where the buttons cannot be seen ("Connect your AI app" closed, or
		// not connected): in Your browsers, which shows for it.
		panel.show(failed);
		expect(panel.$("#pairing")?.hidden).toBe(true);
		expect(panel.$("#sign-in-problem")?.hidden).toBe(true);
		expect(panel.$("#account")?.hidden).toBe(false);
		expect(panel.$("#account-problem")?.textContent).toBe(admin);
		expect(panel.$("#signed-in")?.hidden).toBe(true);
		expect(panel.$("#account-off")?.hidden).toBe(true);
		panel.show(
			withSignIn({
				providers: [],
				connected: false,
				problem: "The connection was lost during the sign-in. Sign in again.",
			}),
		);
		expect(panel.$("#account")?.hidden).toBe(false);
		expect(panel.$("#account-problem")?.textContent).toContain(
			"The connection was lost during the sign-in",
		);
	});

	test("an AI app connected by code: the sign-in is behind + Connect another AI app; Your browsers shows only signed in or with a notice", async () => {
		const panel = await openPanel();
		panel.show(withSignIn({ providers, connected: true }));
		expect(panel.$("#pairing")?.hidden).toBe(true);
		expect(panel.$("#sign-in-box")?.hidden).toBe(true);
		expect(panel.$("#account")?.hidden).toBe(true);
		expect(panel.$("#add-app")?.hidden).toBe(false);
		panel.$<HTMLButtonElement>("#add-app")?.click();
		expect(panel.$("#pairing")?.hidden).toBe(false);
		expect(panel.$("#sign-in-box")?.hidden).toBe(false);
		// The first box it opened has the focus: the link that had it is gone.
		expect(panel.$("#sign-in-box h3")?.matches(":focus")).toBe(true);
		expect(texts(panel, "#sign-in button").length).toBe(3);
		// Removed by another browser: the notice in Your browsers, the buttons by the code.
		panel.show(
			withSignIn({
				providers,
				connected: true,
				notice:
					"One of your other browsers removed this one. It is no longer signed in.",
			}),
		);
		expect(panel.$("#account")?.hidden).toBe(false);
		expect(panel.$("#account-notice-box")?.hidden).toBe(false);
		expect(panel.$("#signed-in")?.hidden).toBe(true);
		expect(panel.$("[data-sign-out]")).toBeNull();
	});

	test("signed in: the address with the provider, that the address connects the browsers; the browsers with this one marked and their provider", async () => {
		const panel = await openPanel();
		panel.show(signedIn());
		expect(panel.$("#signed-in")?.textContent).toBe(
			"Signed in as ada@example.ch with Microsoft",
		);
		expect(panel.$("#address-note")?.hidden).toBe(false);
		expect(panel.$("#address-note")?.textContent).toBe(
			"Your e-mail address connects your browsers. Sign in with the same address in your other browsers, with Google, Microsoft or GitHub.",
		);
		// A relay that offers fewer providers: those.
		panel.show(
			signedIn({
				account: {
					providerName: "GitHub",
					displayName: "ada@example.ch",
					address: true,
				},
				ways: ["Google", "GitHub"],
			}),
		);
		expect(panel.$("#signed-in")?.textContent).toBe(
			"Signed in as ada@example.ch with GitHub",
		);
		expect(panel.$("#address-note")?.textContent).toBe(
			"Your e-mail address connects your browsers. Sign in with the same address in your other browsers, with Google or GitHub.",
		);
		expect(panel.$("#members-note")?.hidden).toBe(true);
		expect(panel.$("#sign-in")?.hidden).toBe(true);
		expect(texts(panel, "#members .app")).toEqual([
			"Chrome on macOS This browser online · with Microsoft",
			"work Chrome not online · with GitHub",
		]);
		// A member without a provider (the relay did not say): no "with".
		panel.show(
			signedIn({
				members: [
					{ id: SELF, label: "Chrome on macOS", online: true, self: true },
				],
			}),
		);
		expect(texts(panel, "#members .app")).toEqual([
			"Chrome on macOS This browser online",
		]);
		panel.show(signedIn());
		// This browser's Remove is Sign out.
		expect(texts(panel, `#members li[data-member="${SELF}"] button`)).toEqual([
			"Rename",
			"Sign out",
		]);
		expect(texts(panel, `#members li[data-member="${OTHER}"] button`)).toEqual([
			"Rename",
			"Remove",
		]);
		// The labels are text, never markup.
		panel.show(
			signedIn({
				members: [{ id: SELF, label: "<b>x</b>", online: true, self: true }],
			}),
		);
		expect(panel.$("#members b")).toBeNull();
	});

	test("Sign out in this browser's row asks first, as Remove does: a second click, not a double click", async () => {
		const panel = await openPanel();
		panel.show(signedIn());
		const signOut = () =>
			panel.$<HTMLButtonElement>(
				`#members li[data-member="${SELF}"] button[data-sign-out]`,
			);
		panel.take();
		signOut()?.click();
		expect(signOut()?.textContent).toBe("Sure?");
		expect(signOut()?.hasAttribute("data-armed")).toBe(true);
		expect(signOut()?.getAttribute("aria-label")).toBe(
			"Sign out this browser? Click again",
		);
		expect(panel.$("#members-note")?.textContent).toBe(
			"Signing out: AI apps connected to all your browsers can no longer reach this browser.",
		);
		signOut()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		signOut()?.click();
		expect(panel.take()).toEqual([{ type: "sign-out" }]);
		expect(signOut()?.textContent).toBe("Sign out");
	});

	test("the dock (iteration 61): who works where, said once per run; Stop sends stop-tab, the focus stays in the panel, and the stop is said", async () => {
		const panel = await openPanel();
		const plain = stateWith([]);
		const tabId = 5;
		const base: PanelState = {
			...plain,
			...(plain.tab ? { tab: { ...plain.tab, tabId } } : {}),
		};
		const working = (id: number) => ({
			...base,
			working: [
				{
					tabId: id,
					app: "Claude",
					origin: "https://shop.example",
					host: "shop.example",
				},
			],
		});
		const dock = () => panel.$("#dock");
		const said = () => panel.$("#dock-status")?.textContent;
		panel.show(base);
		expect(dock()?.hidden).toBe(true);
		expect(panel.doc.body.hasAttribute("data-docked")).toBe(false);
		panel.show(working(tabId));
		expect(dock()?.hidden).toBe(false);
		expect(panel.doc.body.hasAttribute("data-docked")).toBe(true);
		expect(panel.$("#dock-title")?.textContent).toBe(
			"Claude is working in this tab",
		);
		expect(panel.$("#dock-note")?.textContent).toBe(DOCK_NOTE);
		expect(said()).toBe("Claude is working in this tab");
		// Another tab: where, by its host.
		panel.show(working(tabId + 1));
		expect(panel.$("#dock-title")?.textContent).toBe(
			"Claude is working on shop.example",
		);
		// The run ends by itself: nothing said, and the next run is said again.
		panel.show(base);
		expect(said()).toBe("");
		panel.show(working(tabId));
		expect(said()).toBe("Claude is working in this tab");
		// Stop from the keyboard.
		const stop = panel.$<HTMLButtonElement>("#dock-stop");
		stop?.focus();
		stop?.click();
		expect(panel.sent.at(-1)).toEqual({ type: "stop-tab", tabId });
		panel.show(base);
		expect(dock()?.hidden).toBe(true);
		expect(panel.doc.activeElement).not.toBe(stop);
		expect(panel.doc.activeElement).not.toBe(panel.doc.body);
		expect(said()).toBe("Stopped. Browser control is off for shop.example.");
	});

	test("the AI apps fold at the end, as Your browsers and Settings (iteration 61): its line names them without being opened", async () => {
		const panel = await openPanel();
		const fold = () => panel.$<HTMLDetailsElement>("#apps-fold");
		const value = () => panel.$("#apps-value")?.textContent;
		// This browser's AI app: listed in the fold, named in its line.
		panel.show(stateWith([]));
		expect(fold()?.tagName).toBe("DETAILS");
		expect(fold()?.open).toBe(false);
		expect(fold()?.querySelector("summary")?.textContent).toBe("AI appsClaude");
		expect(fold()?.nextElementSibling?.id).toBe("account");
		expect(panel.$("#account")?.nextElementSibling?.id).toBe("settings");
		expect(panel.$("#settings")?.nextElementSibling?.id).toBe("calls");
		expect(value()).toBe("Claude");
		expect(texts(panel, "#grants .app-name")).toEqual(["Claude"]);
		// The bar names them too, always.
		expect(panel.$("#state-text")?.textContent).toBe("Connected · Claude");
		expect(panel.$("#state")?.className).toBe("state");
		// "AI access" with its switch stays the bar's title.
		expect(panel.$("#ai-heading")?.textContent).toBe("AI access");
		// None: the line says so.
		panel.show({ ...stateWith([]), grants: [] });
		expect(value()).toBe("None yet");
		expect(panel.$("#grants li")).toBeNull();
		// Only the group's (signed in): named again.
		panel.show({ ...signedIn(), grants: [] });
		expect(value()).toBe("Claude");
		expect(texts(panel, "#grants .app-name")).toEqual(["Claude"]);
		// Off, the AI apps kept: still listed; the line under them is a hint,
		// no problem: the fold stays as the user left it.
		panel.show({ ...stateWith([]), status: "off" });
		expect(value()).toBe("Claude");
		expect(panel.$("#grants-note")?.hidden).toBe(false);
		expect(fold()?.open).toBe(false);
	});

	test("this browser comes first, the others in the relay's order, and is tagged in words", async () => {
		const panel = await openPanel();
		const THIRD = "m_third";
		panel.show(
			signedIn({
				members: [
					{ id: OTHER, label: "work Chrome", online: true, self: false },
					{ id: SELF, label: "Chrome on macOS", online: true, self: true },
					{ id: THIRD, label: "Firefox on Linux", online: false, self: false },
				],
			}),
		);
		expect(
			[...panel.doc.querySelectorAll<HTMLElement>("#members li")].map(
				(li) => li.dataset["member"],
			),
		).toEqual([SELF, OTHER, THIRD]);
		// The tag is text by the name, only in this browser's row; its state
		// line no longer says it.
		expect(texts(panel, "#members .badge")).toEqual(["This browser"]);
		expect(
			panel.$(`#members li[data-member="${SELF}"] .app-name .badge.self`)
				?.textContent,
		).toBe("This browser");
		expect(texts(panel, "#members .host")).toEqual([
			"online",
			"online",
			"not online",
		]);
		// Still no Remove for it, wherever the relay put it.
		expect(texts(panel, `#members li[data-member="${SELF}"] button`)).toEqual([
			"Rename",
			"Sign out",
		]);
		// Renaming it: the field, with its name alone (not the tag).
		panel.$<HTMLButtonElement>(`[data-rename="${SELF}"]`)?.click();
		expect(
			panel.$<HTMLInputElement>(`#members li[data-member="${SELF}"] input`)
				?.value,
		).toBe("Chrome on macOS");
		expect(panel.$("#members li")?.dataset["member"]).toBe(SELF);
	});

	test("a sign-in of before groups were e-mail addresses: the name it had, why to sign in again and its button; once moved, the provider alone (DEC-239)", async () => {
		const panel = await openPanel();
		const before = {
			account: { providerName: "GitHub", displayName: "ada" },
			legacy: { provider: "github" },
		};
		panel.show(signedIn(before));
		expect(panel.$("#signed-in")?.textContent).toBe(
			"Signed in as ada with GitHub",
		);
		expect(panel.$("#address-note")?.hidden).toBe(true);
		expect(panel.$("#legacy")?.hidden).toBe(false);
		expect(panel.$("#legacy-note")?.textContent).toBe(
			"This browser signed in before tab-mcp knew you by your e-mail address. Sign in again to join the group of your e-mail address: all your browsers signed in with that address, with Google, Microsoft or GitHub, then work together.",
		);
		const again = () => panel.$<HTMLButtonElement>("#sign-in-again");
		expect(again()?.hidden).toBe(false);
		expect(again()?.textContent).toBe("Sign in again with GitHub");
		expect(panel.$("#pairing-group")?.textContent).toBe(
			"On the sign-in page your AI app opens, choose GitHub and sign in as ada.",
		);
		// It signs in: it waits a moment after it came (ES 5).
		panel.take();
		expect(disabled(again())).toBe("true");
		again()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		expect(disabled(again())).toBeNull();
		again()?.click();
		expect(panel.take()).toEqual([{ type: "sign-in", provider: "github" }]);
		// Under way: said there, no button.
		panel.show(signedIn({ ...before, pending: "GitHub" }));
		expect(again()?.hidden).toBe(true);
		expect(panel.$("#legacy-pending")?.textContent).toBe(
			"Signing in with GitHub… Finish it in the tab that opened.",
		);
		// Moved into the address's group by another browser's sign-in: the
		// address was never sent here, so only the provider.
		panel.show(
			signedIn({ account: { providerName: "GitHub", displayName: "ada" } }),
		);
		expect(panel.$("#legacy")?.hidden).toBe(true);
		expect(panel.$("#signed-in")?.textContent).toBe("Signed in with GitHub");
		expect(panel.$("#address-note")?.hidden).toBe(false);
		expect(panel.$("#pairing-group")?.textContent).toBe(
			"On the sign-in page your AI app opens, choose Google, Microsoft or GitHub and sign in with your e-mail address.",
		);
	});

	test("Sign in again waits after the panel moved, also through a redraw of the card (ES 5, review of PR 280)", async () => {
		const panel = await openPanel();
		const legacy = (tools = [tool("search")]): PanelState => ({
			...stateWith(tools),
			signIn: {
				providers: [],
				connected: true,
				account: { providerName: "GitHub", displayName: "ada" },
				legacy: { provider: "github" },
				members: [
					{ id: SELF, label: "Chrome on macOS", online: true, self: true },
					{ id: OTHER, label: "work Chrome", online: true, self: false },
				],
				grants: [],
			},
		});
		const again = () => panel.$<HTMLButtonElement>("#sign-in-again");
		panel.show(legacy());
		expect(disabled(again())).toBe("true");
		panel.later(WAIT_MS);
		expect(disabled(again())).toBeNull();
		// A tool's Details opens: the rows moved, what is under them waits
		// unseen, as the user's own click moved it.
		panel.$<HTMLButtonElement>('button.info[data-details="search"]')?.click();
		expect(disabled(again())).toBeNull();
		panel.take();
		again()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		// The page changes its tools by itself: the wait shows.
		panel.show(legacy([tool("search"), tool("add")]));
		expect(disabled(again())).toBe("true");
		// Remove armed: the card is drawn again, and Sign in again still waits.
		panel.$<HTMLButtonElement>(`button[data-remove="${OTHER}"]`)?.click();
		expect(disabled(again())).toBe("true");
		panel.take();
		again()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		expect(disabled(again())).toBeNull();
		// Gone while its sign-in runs, then back: it waits again.
		panel.show({
			...legacy(),
			signIn: {
				...(legacy().signIn as NonNullable<PanelState["signIn"]>),
				pending: "GitHub",
			},
		});
		panel.later(WAIT_MS);
		panel.show(legacy());
		expect(disabled(again())).toBe("true");
	});

	test("a sign-in of before while AI access is off: the name it kept, as when connected (review of PR 280)", async () => {
		const panel = await openPanel();
		panel.show(
			withSignIn({
				providers: [],
				connected: false,
				account: { providerName: "GitHub", displayName: "ada" },
			}),
		);
		expect(panel.$("#signed-in")?.textContent).toBe(
			"Signed in as ada with GitHub",
		);
		expect(panel.$("#legacy")?.hidden).toBe(true);
	});

	test("Rename: a field in the row, Save sends the new name; Cancel sends nothing", async () => {
		const panel = await openPanel();
		panel.show(signedIn());
		panel.$<HTMLButtonElement>(`button[data-rename="${OTHER}"]`)?.click();
		const input = panel.$<HTMLInputElement>(
			`#members li[data-member="${OTHER}"] input`,
		);
		expect(input?.value).toBe("work Chrome");
		expect(input?.getAttribute("aria-label")).toBe("New name for work Chrome");
		if (input === null) throw new Error("no field");
		input.value = "  office Chrome ";
		panel.take();
		panel
			.$<HTMLFormElement>(`#members li[data-member="${OTHER}"] form`)
			?.dispatchEvent(
				new (g["Event"] as typeof Event)("submit", { cancelable: true }),
			);
		expect(panel.take()).toEqual([
			{ type: "rename-member", member: OTHER, label: "office Chrome" },
		]);
		expect(panel.$(`#members li[data-member="${OTHER}"] input`)).toBeNull();
		panel.$<HTMLButtonElement>(`button[data-rename="${SELF}"]`)?.click();
		const cancel = [
			...panel.doc.querySelectorAll<HTMLButtonElement>(
				`#members li[data-member="${SELF}"] button`,
			),
		].find((b) => b.textContent === "Cancel");
		cancel?.click();
		expect(panel.take()).toEqual([]);
		expect(panel.$(`#members li[data-member="${SELF}"] input`)).toBeNull();
	});

	test("Remove and the group's Disconnect ask first, in the panel: a second click, not a double click", async () => {
		const panel = await openPanel();
		panel.show(signedIn());
		const remove = () =>
			panel.$<HTMLButtonElement>(`button[data-remove="${OTHER}"]`);
		panel.take();
		remove()?.click();
		expect(remove()?.textContent).toBe("Sure?");
		expect(remove()?.hasAttribute("data-armed")).toBe(true);
		expect(panel.$("#members-note")?.textContent).toContain(
			"Removing signs it out",
		);
		// A double click's second click does nothing.
		remove()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		remove()?.click();
		expect(panel.take()).toEqual([{ type: "remove-member", member: OTHER }]);
		// The group's AI apps are in AI access's list, after this browser's,
		// marked; Your browsers lists none.
		expect(texts(panel, "#grants .app")).toEqual([
			"Claude claude.ai",
			"Claude claude.ai · all your browsers",
		]);
		expect(panel.$("#account")?.textContent).not.toContain("claude.ai");
		const disconnect = () =>
			panel.$<HTMLButtonElement>('#grants button[data-grant="group:g_group"]');
		disconnect()?.click();
		expect(disconnect()?.textContent).toBe("Sure?");
		panel.later(WAIT_MS);
		disconnect()?.click();
		expect(panel.take()).toEqual([
			{ type: "revoke-group-grant", grantId: "g_group" },
		]);
	});

	test("a browser that joined: a notice with OK; AI access off: the name, and how to change it", async () => {
		const panel = await openPanel();
		panel.show(
			signedIn({
				notice:
					"“Firefox on Linux” signed in with your e-mail address and is now one of your browsers. If this was not you, remove it below.",
			}),
		);
		expect(panel.$("#account-notice-box")?.hidden).toBe(false);
		expect(panel.$("#account-notice")?.getAttribute("role")).toBe("status");
		panel.take();
		panel.$<HTMLButtonElement>("#account-notice-ok")?.click();
		expect(panel.take()).toEqual([{ type: "dismiss-sign-in-notice" }]);
		panel.show(
			withSignIn({
				providers: [],
				connected: false,
				account: {
					providerName: "Google",
					displayName: "ada@example.com",
					address: true,
				},
			}),
		);
		expect(panel.$("#signed-in")?.textContent).toBe(
			"Signed in as ada@example.com with Google",
		);
		expect(panel.$("#account-off")?.hidden).toBe(false);
		expect(panel.$("[data-sign-out]")).toBeNull();
		expect(panel.doc.querySelectorAll("#members li").length).toBe(0);
	});

	test("signed in, Connect your AI app shows one way in: the code is put away behind a link, and comes back put away (owner, 2026-11-29)", async () => {
		const panel = await openPanel();
		// Signed in, one way in at a time (owner, 2026-11-29): the code and
		// both headings are put away, behind a link. With no AI app
		// connected yet, so Connect your AI app is open.
		const pairingState: PanelState = {
			...signedIn({ grants: [] }),
			status: "waiting",
			grants: [],
			pairing: true,
			address: "https://relay.example/s/tab-mcp-extension/mcp",
			code: "BCDF-GHJK",
		};
		panel.show(pairingState);
		expect(panel.$("#pairing")?.hidden).toBe(false);
		expect(panel.$("#sign-in-box")?.hidden).toBe(true);
		expect(panel.$("#pairing-account")?.hidden).toBe(false);
		expect(panel.$("#code-intro")?.textContent).toBe(
			"Your AI app then opens a sign-in page. Type this code there:",
		);
		const shown = () =>
			["#way-all", "#way-this", "#pairing-code", "#code-instead"].map(
				(id) => panel.$(id)?.hidden,
			);
		expect(shown()).toEqual([true, true, true, false]);
		expect(panel.$("#code-instead")?.textContent).toBe(
			"Connect an AI app to only this browser",
		);
		// The link brings them back, and the focus goes to the code's heading.
		panel.$<HTMLButtonElement>("#code-instead-button")?.click();
		expect(shown()).toEqual([false, false, false, true]);
		expect(panel.doc.activeElement?.id).toBe("way-this");
		expect(panel.$("#code-intro")?.textContent).toBe(
			"Type this code on the sign-in page your AI app opens:",
		);
		// A state that comes meanwhile leaves them; closing Connect your AI
		// app puts them away for the next time.
		panel.show(pairingState);
		expect(shown()).toEqual([false, false, false, true]);
		panel.show({ ...pairingState, status: "off" });
		expect(panel.$("#pairing")?.hidden).toBe(true);
		panel.show(pairingState);
		expect(shown()).toEqual([true, true, true, false]);
	});

	test("Connect your AI app says the AI app can sign in instead; the card names the browser, and with the pin in another one shows none of this one's tabs (owner, 2026-11-28)", async () => {
		const panel = await openPanel();
		panel.show({
			...signedIn(),
			status: "waiting",
			grants: [],
			pairing: true,
			address: "https://relay.example/s/tab-mcp-extension/mcp",
			code: "BCDF-GHJK",
			tab: {
				title: "A tab in Chrome · work",
				host: "",
				access: "",
				tools: [],
				canAllow: false,
			},
			target: {
				elsewhere: true,
				front: { tabId: 4, name: "shop.example", canPin: true },
				browser: { label: "Chrome · work", self: false },
			},
		});
		expect(panel.$("#pairing-account")?.hidden).toBe(false);
		expect(panel.$("#pairing-group")?.textContent).toBe(
			"On the sign-in page your AI app opens, choose Google, Microsoft or GitHub and sign in as ada@example.ch.",
		);
		// Signed in: no sign-in box.
		expect(panel.$("#sign-in-box")?.hidden).toBe(true);
		// Your browsers is the fold after AI apps; its line names how many and the address.
		expect(panel.$("#account")?.hidden).toBe(false);
		expect(panel.$("#account")?.previousElementSibling?.id).toBe("apps-fold");
		expect(panel.$("#account-value")?.textContent).toMatch(/^\d+ · /);
		expect(panel.$("#tab-title")?.textContent).toBe("A tab in Chrome · work");
		// The title names the browser; the sentence says where the pin is.
		expect(panel.$("#pin-state")?.textContent).toBe(
			"AI apps work in a tab pinned in another of your browsers:",
		);
		// The button beside it: Unpin unpins for the group.
		expect(panel.$(".tab-box")?.lastElementChild?.id).toBe("pin");
		expect(panel.$("#pin")?.getAttribute("data-pinned")).toBe("true");
		expect(panel.$("#pin")?.getAttribute("aria-label")).toBe("Unpin");
		// No link: the tab is in another browser.
		expect(panel.$("#go-pinned")?.hidden).toBe(true);
		expect(panel.$("#tab-title")?.textContent).toBe("A tab in Chrome · work");
		// No tools, switches, badges or access of this browser's tabs.
		expect(panel.$("#tab-badges")?.children.length).toBe(0);
		expect(panel.$("#tools-head")?.hidden).toBe(true);
		expect(panel.doc.querySelectorAll("#tools li").length).toBe(0);
		expect(panel.$("#host-access")?.hidden).toBe(true);
		expect(panel.$("#front-other")?.hidden).toBe(false);
		expect(panel.$("#front-line")?.hidden).toBe(true);
		expect(panel.$("#pin-instead")?.hidden).toBe(false);
		expect(panel.$("#pin-note")?.textContent).toContain(
			"Unpin applies to all your browsers.",
		);
		panel.show({
			...signedIn(),
			tab: {
				tabId: 1,
				title: "Shop",
				host: "shop.example",
				access: "",
				tools: [],
				canAllow: false,
				webmcp: { available: true, tools: 0 },
			},
			target: { browser: { label: "Chrome on macOS", self: true } },
		});
		expect(panel.$("#pin-state")?.textContent).toBe(
			"AI apps work in this tab, the one in front of this browser:",
		);
		expect(panel.$("#pin")?.getAttribute("aria-label")).toBe("Pin this tab");
		expect(panel.$("#pin-note")?.textContent).toBe("");
		// Nothing pinned and another browser used last: said so.
		panel.show({
			...signedIn(),
			target: { browser: { label: "Chrome · work", self: false } },
		});
		expect(panel.$("#pin-state")?.textContent).toBe(
			"AI apps work in the tab in front of Chrome · work.",
		);
	});

	test("the tools' switches wait when their list moved under the pointer with the same tab (a browser joined above them); a switch's own click does not move it", async () => {
		const panel = await openPanel();
		// happy-dom lays nothing out: the list's place is given.
		let top = 400;
		const list = panel.$("#tools");
		if (list === null) throw new Error("no tool list");
		Object.defineProperty(list, "offsetTop", { get: () => top });
		const fold = panel.$<HTMLDetailsElement>("#tools-fold");
		if (fold === null) throw new Error("no fold");
		fold.open = true;
		const tools = [tool("place_order")];
		const state = { ...signedIn(), tab: stateWith(tools).tab } as PanelState;
		panel.show(state);
		panel.later(WAIT_MS);
		const toggle = () => panel.$<HTMLInputElement>(switchOf("place_order"));
		expect(disabled(toggle())).toBeNull();
		// The same state again, nothing moved: no wait.
		panel.show(state);
		expect(disabled(toggle())).toBeNull();
		// A browser joined: the notice above pushes the list down.
		top = 470;
		panel.show({
			...state,
			signIn: { ...signedIn().signIn, notice: "“Firefox on Linux” joined." },
		} as PanelState);
		expect(disabled(toggle())).toBe("true");
		panel.take();
		toggle()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		expect(disabled(toggle())).toBeNull();
		toggle()?.click();
		expect(panel.take()).toEqual([
			{ type: "set-offered", origin: SITE, name: "place_order", on: true },
		]);
	});

	test("a fold the user opened is no move: neither the next state nor the next click greys the tools' switches (owner, 2026-12-22)", async () => {
		const panel = await openPanel();
		// happy-dom lays nothing out: no place while folded, as in Firefox.
		const fold = panel.$<HTMLDetailsElement>("#tools-fold");
		const list = panel.$("#tools");
		if (fold === null || list === null) throw new Error("no panel");
		Object.defineProperty(list, "offsetTop", {
			get: () => (fold.open ? 400 : 0),
		});
		const state = {
			...signedIn(),
			tab: { ...stateWith([tool("search"), tool("add")]).tab, tabId: 5 },
		} as PanelState;
		panel.show(state);
		panel.later(WAIT_MS);
		const greyed = () =>
			["search", "add"].filter((n) => disabled(panel.$(switchOf(n))) === "true")
				.length;
		expect(greyed()).toBe(0);
		for (const open of [true, false, true]) {
			fold.open = open;
			fold.dispatchEvent(new (g["Event"] as typeof Event)("toggle"));
			panel.show(state);
			expect(greyed()).toBe(0);
		}
		panel.$<HTMLButtonElement>('button.info[data-details="search"]')?.click();
		expect(greyed()).toBe(0);
	});

	test("the tools' switches wait unseen where the user's own click moved them, in the disabled look where they moved by themselves (owner, 2026-12-22)", async () => {
		const panel = await openPanel();
		const fold = panel.$<HTMLDetailsElement>("#tools-fold");
		const list = panel.$("#tools");
		if (fold === null || list === null) throw new Error("no panel");
		fold.open = true;
		let top = 400;
		Object.defineProperty(list, "offsetTop", { get: () => top });
		const state = {
			...signedIn(),
			tab: stateWith([tool("search")]).tab,
		} as PanelState;
		const offer = () => panel.$<HTMLInputElement>(switchOf("search"));
		panel.show(state);
		panel.later(WAIT_MS);
		// The user's click, answered with a state that moves everything.
		panel.$("#allow-site")?.click();
		top = 380;
		panel.show(state);
		expect(disabled(offer())).toBeNull();
		// The guard is there all the same.
		panel.take();
		offer()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		offer()?.click();
		expect(panel.take()).toHaveLength(1);
		// Long after the last click: not the user's doing, and it shows.
		panel.later(5000);
		top = 420;
		panel.show(state);
		expect(disabled(offer())).toBe("true");
	});

	test("an armed Remove stays with its browser when the list changes, and a new row is not armed", async () => {
		const panel = await openPanel();
		panel.show(signedIn());
		panel.later(WAIT_MS);
		const remove = (id: string) =>
			panel.$<HTMLButtonElement>(`button[data-remove="${id}"]`);
		remove(OTHER)?.click();
		expect(remove(OTHER)?.textContent).toBe("Sure?");
		const NEW = "m_new0000000000000";
		const base = signedIn();
		panel.show({
			...base,
			signIn: {
				...base.signIn,
				members: [
					{ id: NEW, label: "Edge on Windows", online: true, self: false },
					...(base.signIn?.members ?? []),
				],
			},
		} as PanelState);
		expect(remove(NEW)?.textContent).toBe("Remove");
		expect(remove(OTHER)?.textContent).toBe("Sure?");
		panel.take();
		// A click on the row that took the armed one's place arms it, no more.
		remove(NEW)?.click();
		expect(panel.take()).toEqual([]);
	});

	test("Firefox: the card speaks of no other browser than the ones it lists", async () => {
		const panel = await openPanel({ firefox: true });
		panel.show(withSignIn({ providers, connected: true }));
		expect(panel.$("#account")?.innerHTML).not.toContain("Chrome");
		expect(texts(panel, "#sign-in button").length).toBe(3);
	});
});

describe("renaming an AI app", () => {
	const GROUP = { grantId: "g2", name: "Claude", host: "claude.ai" };
	const state = (more: Partial<PanelState> = {}): PanelState => ({
		...stateWith([]),
		renameApps: true,
		signIn: { providers: [], connected: true, members: [], grants: [GROUP] },
		...more,
	});
	const open = async (s: PanelState) => {
		const panel = await openPanel();
		panel.show(s);
		const rename = (id: string) =>
			panel.$<HTMLButtonElement>(`#grants button[data-rename-app="${id}"]`);
		/** Rename `id` to `text`; what the panel then sends. */
		const name = (id: string, text: string) => {
			rename(id)?.click();
			const input = panel.$<HTMLInputElement>("#grants input");
			if (input === null) throw new Error("no field");
			const was = [input.value, input.placeholder];
			input.value = text;
			panel.take();
			panel
				.$<HTMLFormElement>("#grants form")
				?.dispatchEvent(
					new (g["Event"] as typeof Event)("submit", { cancelable: true }),
				);
			expect(panel.$("#grants input")).toBeNull();
			return { was, sent: panel.take() };
		};
		return { panel, rename, name };
	};

	test("this browser's and the group's; its own name, or none, takes the user's name away", async () => {
		const { panel, name } = await open(state());
		const renamed = (grantId: string, label: string) => ({
			type: "rename-app" as const,
			grantId,
			label,
		});
		expect(name("g1", " Laptop ")).toEqual({
			was: ["Claude", "Claude"],
			sent: [renamed("g1", "Laptop")],
		});
		expect(name("g2", "Desk").sent).toEqual([renamed("g2", "Desk")]);
		// Nothing changed: nothing sent.
		expect(name("g1", "Claude").sent).toEqual([]);
		expect(name("g1", "").sent).toEqual([]);
		panel.show(
			state({
				grants: [
					{ grantId: "g1", name: "Claude", host: "claude.ai", label: "Laptop" },
				],
			}),
		);
		const row = panel.$("#grants li");
		expect(row?.querySelector(".app-name")?.textContent).toBe("Laptop");
		expect(row?.querySelector(".host")?.textContent).toBe("Claude · claude.ai");
		expect(name("g1", "Laptop").sent).toEqual([]);
		expect(name("g1", "")).toEqual({
			was: ["Laptop", "Claude"],
			sent: [renamed("g1", "")],
		});
		expect(name("g1", "Claude").sent).toEqual([renamed("g1", "")]);
	});

	test("an armed Disconnect names the user's name first, then the app's own", async () => {
		const { panel } = await open(
			state({
				grants: [
					{ grantId: "g1", name: "Claude", host: "claude.ai", label: "Laptop" },
				],
			}),
		);
		const disconnect = (id: string) =>
			panel.$<HTMLButtonElement>(`#grants button[data-grant="${id}"]`);
		disconnect("g1")?.click();
		expect(disconnect("g1")?.getAttribute("aria-label")).toBe(
			"Disconnect: Laptop, Claude? Click again",
		);
		disconnect("group:g2")?.click();
		expect(disconnect("group:g2")?.getAttribute("aria-label")).toBe(
			"Disconnect from all your browsers: Claude? Click again",
		);
	});

	test("a state that comes while a row is renamed never takes that row out of the document: Save keeps the focus, an input method its text", async () => {
		const { panel, rename } = await open(state());
		rename("g2")?.click();
		const field = panel.$<HTMLInputElement>("#grants input");
		const row = field?.closest("li");
		const save = panel.$<HTMLButtonElement>('#grants button[type="submit"]');
		if (!field || !row || !save) throw new Error("no field");
		const removed: Node[] = [];
		const list = panel.$("#grants");
		if (list === null) throw new Error("no list");
		const win = panel.doc.defaultView as unknown as typeof globalThis;
		const observer = new win.MutationObserver((records) => {
			for (const r of records) removed.push(...r.removedNodes);
		});
		observer.observe(list, { childList: true });
		save.focus();
		const third = { grantId: "g3", name: "ChatGPT", host: "chatgpt.com" };
		panel.show(
			state({
				signIn: {
					providers: [],
					connected: true,
					members: [],
					grants: [GROUP, third],
				},
			}),
		);
		for (const r of observer.takeRecords()) removed.push(...r.removedNodes);
		observer.disconnect();
		expect(removed.length).toBeGreaterThan(0);
		expect(removed).not.toContain(row);
		expect(document.activeElement).toBe(save);
		expect(
			[...list.children].map(
				(li) => li.querySelector(".app-name")?.textContent ?? "field",
			),
		).toEqual(["Claude", "field", "ChatGPT"]);
	});

	test("the field stays while states come; not offered while off or by a relay that keeps no names", async () => {
		const { panel, rename } = await open(state());
		rename("g2")?.click();
		const field = panel.$<HTMLInputElement>("#grants input");
		if (field === null) throw new Error("no field");
		field.value = "De";
		panel.show(state({ calling: true }));
		expect(panel.$<HTMLInputElement>("#grants input")).toBe(field);
		expect(field.value).toBe("De");
		const { renameApps: _, ...older } = state();
		for (const s of [older, state({ status: "off" })]) {
			const other = await open(s);
			expect(other.panel.$("#grants li")).not.toBeNull();
			expect(other.rename("g1")).toBeNull();
		}
	});
});

describe("your browsers: a rename while states come (review 2, DEC-233)", () => {
	const SELF = "m_self000000000000";
	const OTHER = "m_other00000000000";
	const state = (online: boolean): PanelState => ({
		...stateWith([]),
		signIn: {
			providers: [],
			connected: true,
			account: {
				providerName: "Google",
				displayName: "ada@example.com",
				address: true,
			},
			members: [
				{ id: SELF, label: "Chrome on macOS", online: true, self: true },
				{ id: OTHER, label: "work Chrome", online, self: false },
			],
			grants: [],
		},
	});

	test("the field keeps what was typed, its selection and its focus; it takes the focus only when renaming starts", async () => {
		const panel = await openPanel();
		panel.show(state(false));
		panel.$<HTMLButtonElement>(`button[data-rename="${OTHER}"]`)?.click();
		await Promise.resolve();
		const field = panel.$<HTMLInputElement>(
			`#members li[data-member="${OTHER}"] input`,
		);
		if (field === null) throw new Error("no field");
		expect(panel.doc.activeElement).toBe(field);
		field.value = "office Chr";
		field.setSelectionRange(2, 6);
		// Another browser comes online meanwhile: the row is not made anew.
		panel.show(state(true));
		await Promise.resolve();
		const after = panel.$<HTMLInputElement>(
			`#members li[data-member="${OTHER}"] input`,
		);
		expect(after).toBe(field);
		expect(after?.value).toBe("office Chr");
		expect(panel.doc.activeElement).toBe(field);
		expect([after?.selectionStart, after?.selectionEnd]).toEqual([2, 6]);
		// Focus elsewhere: a later state does not take it back to the field.
		panel.$<HTMLButtonElement>("[data-sign-out]")?.focus();
		panel.show(state(false));
		await Promise.resolve();
		expect(panel.doc.activeElement).not.toBe(field);
		expect(field.value).toBe("office Chr");
	});
});

describe("Settings > Auto-connect (iteration 55)", () => {
	const SELF = "m_self000000000000";
	const OTHER = "m_other00000000000";
	const ACME = "https://identity.anthropic.com/issuers/acme";
	const OPERATOR = "https://login.example.com/acme";
	type Auto = NonNullable<NonNullable<PanelState["signIn"]>["autoConnect"]>;
	const auto = (more: Partial<Auto> = {}): Auto => ({
		kinds: [
			{ name: "Claude", example: "https://identity.anthropic.com/issuers/…" },
			{ name: "ChatGPT", example: "https://auth.openai.com/issuers/…" },
		],
		provider: "google",
		operator: [{ issuer: OPERATOR, name: "Acme's Claude" }],
		trusts: [
			{
				issuer: ACME,
				name: "Claude",
				addedAt: "2026-12-19T10:00:00.000Z",
				addedBy: OTHER,
				addedByLabel: "work Chrome",
				addedHere: false,
			},
		],
		maxTrusts: 8,
		...more,
	});
	const state = (
		autoConnect: Auto | undefined,
		more: Partial<NonNullable<PanelState["signIn"]>> = {},
	): PanelState => ({
		...stateWith([]),
		signIn: {
			providers: [],
			connected: true,
			account: {
				providerName: "Google",
				displayName: "ada@example.ch",
				address: true,
			},
			members: [
				{
					id: SELF,
					label: "Chrome on macOS",
					online: true,
					self: true,
					providerName: "Google",
				},
			],
			ways: ["Google"],
			grants: [],
			...(autoConnect === undefined ? {} : { autoConnect }),
			...more,
		},
	});
	const text = (panel: Awaited<ReturnType<typeof openPanel>>, id: string) =>
		panel.$(`#${id}`)?.textContent;

	test("what it is, whom it works for, the organisations allowed, the server's offers; nothing of it without the worker's view", async () => {
		const panel = await openPanel();
		panel.show(state(undefined));
		expect(panel.$("#auto-connect")?.hidden).toBe(true);
		panel.show(state(auto()));
		expect(panel.$("#auto-connect")?.hidden).toBe(false);
		// In Settings, after the server's address.
		expect(panel.$("details.settings #auto-connect")).not.toBeNull();
		expect(text(panel, "auto-connect-what")).toBe(
			"Your organisation's Claude or ChatGPT can reach your browsers without pairing.",
		);
		expect(text(panel, "auto-connect-who")).toBe(
			"Works for the Claude or ChatGPT account with the address ada@example.ch.",
		);
		expect(panel.$("#auto-connect-again")?.hidden).toBe(true);
		expect(
			[...panel.doc.querySelectorAll("#trusts li .app")].map(
				(e) => e.textContent,
			),
		).toEqual([`Claude ${ACME} · allowed in “work Chrome”`]);
		expect(text(panel, "trusts-note")).toBe(
			"Removing an organisation disconnects its AI apps from all your browsers.",
		);
		expect(
			[...panel.doc.querySelectorAll("#operator-issuers li .app")].map(
				(e) => e.textContent,
			),
		).toEqual([`Acme's Claude ${OPERATOR}`]);
		expect(panel.$("#trust-form")?.hidden).toBe(false);
		expect(text(panel, "trust-hint")).toBe(
			"Paste the Issuer URL your organisation's admin gave you, such as https://identity.anthropic.com/issuers/… or https://auth.openai.com/issuers/….",
		);
		expect(panel.$("#trust-confirm")?.hidden).toBe(true);
		// Not connected: the worker's view is not used.
		panel.show(state(auto(), { connected: false }));
		expect(panel.$("#auto-connect")?.hidden).toBe(true);
	});

	test("Add organisation: checked first, then named by its kind and shown whole; Allow waits after it came, then sends", async () => {
		const panel = await openPanel();
		panel.show(state(auto({ operator: [] })));
		const field = panel.$<HTMLInputElement>(
			"#trust-issuer",
		) as HTMLInputElement;
		const form = panel.$<HTMLFormElement>("#trust-form") as HTMLFormElement;
		const submit = () =>
			form.dispatchEvent(
				new (panel.doc.defaultView as typeof globalThis).Event("submit"),
			);
		field.value = "https://evil.example/issuers/x";
		submit();
		expect(text(panel, "trust-problem")).toStartWith(
			"This is not the address of an organisation this tab-mcp server accepts.",
		);
		expect(panel.$("#trust-confirm")?.hidden).toBe(true);
		field.value = ` ${ACME}/ `;
		submit();
		expect(text(panel, "trust-problem")).toBe(
			"Auto-connect from this organisation is allowed already.",
		);
		// Typing takes the problem away.
		field.value = "https://identity.anthropic.com/issuers/new-org/";
		field.dispatchEvent(
			new (panel.doc.defaultView as typeof globalThis).Event("input"),
		);
		expect(panel.$("#trust-problem")?.hidden).toBe(true);
		submit();
		expect(panel.$("#trust-confirm")?.hidden).toBe(false);
		expect(text(panel, "trust-confirm-text")).toBe(
			"Allow auto-connect from this Claude organisation?",
		);
		// The address without the / it was pasted with: as the relay takes it.
		expect(text(panel, "trust-confirm-url")).toBe(
			"https://identity.anthropic.com/issuers/new-org",
		);
		expect(text(panel, "trust-confirm-note")).toBe(
			"Your account with your e-mail address ada@example.ch in that organisation's Claude can then reach all your browsers without pairing. Allow only an organisation you belong to.",
		);
		const allow = panel.$<HTMLButtonElement>("#trust-allow");
		panel.take();
		allow?.click();
		expect(disabled(allow)).toBe("true");
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		expect(disabled(allow)).toBeNull();
		allow?.click();
		expect(panel.take()).toEqual([
			{
				type: "trust-add",
				issuer: "https://identity.anthropic.com/issuers/new-org",
			},
		]);
		expect(panel.$("#trust-confirm")?.hidden).toBe(true);
		expect(field.value).toBe("");
	});

	test("Cancel closes the confirmation without sending", async () => {
		const panel = await openPanel();
		panel.show(state(auto({ trusts: [] })));
		const field = panel.$<HTMLInputElement>(
			"#trust-issuer",
		) as HTMLInputElement;
		field.value = "https://auth.openai.com/issuers/ws_1";
		panel
			.$<HTMLFormElement>("#trust-form")
			?.dispatchEvent(
				new (panel.doc.defaultView as typeof globalThis).Event("submit"),
			);
		expect(text(panel, "trust-confirm-text")).toBe(
			"Allow auto-connect from this ChatGPT organisation?",
		);
		panel.take();
		panel.$<HTMLButtonElement>("#trust-cancel")?.click();
		expect(panel.$("#trust-confirm")?.hidden).toBe(true);
		expect(panel.take()).toEqual([]);
		// An operator's offer pasted: named by the operator.
		field.value = OPERATOR;
		panel
			.$<HTMLFormElement>("#trust-form")
			?.dispatchEvent(
				new (panel.doc.defaultView as typeof globalThis).Event("submit"),
			);
		expect(text(panel, "trust-confirm-text")).toBe(
			"Allow auto-connect from Acme's Claude?",
		);
		expect(text(panel, "trust-confirm-note")).toStartWith(
			"Your account with your e-mail address ada@example.ch in Acme's Claude can then reach",
		);
	});

	test("under way: what the relay checks, and how long it may take; each one under way; its answer's problem", async () => {
		const panel = await openPanel();
		panel.show(
			state(
				auto({ pending: [{ issuer: "https://x.example/i", adding: true }] }),
			),
		);
		expect(text(panel, "trust-pending")).toBe(
			"Checking https://x.example/i… This can take up to 15 seconds.",
		);
		panel.show(state(auto({ pending: [{ issuer: ACME, adding: false }] })));
		expect(text(panel, "trust-pending")).toBe(
			"Stopping auto-connect from Claude…",
		);
		panel.show(
			state(
				auto({
					pending: [
						{ issuer: OPERATOR, adding: true },
						{ issuer: ACME, adding: false },
					],
				}),
			),
		);
		expect(text(panel, "trust-pending")).toBe(
			`Checking ${OPERATOR}… This can take up to 15 seconds. Stopping auto-connect from Claude…`,
		);
		panel.show(state(auto({ problem: "No organisation answers." })));
		expect(panel.$("#trust-pending")?.hidden).toBe(true);
		expect(text(panel, "trust-problem")).toBe("No organisation answers.");
	});

	test("Remove asks with a second click, not a double click, and sends the organisation", async () => {
		const panel = await openPanel();
		panel.show(state(auto()));
		const remove = () =>
			panel.$<HTMLButtonElement>(`#trusts button[data-trust="${ACME}"]`);
		panel.take();
		remove()?.click();
		expect(remove()?.textContent).toBe("Sure?");
		remove()?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		remove()?.click();
		expect(panel.take()).toEqual([{ type: "trust-remove", issuer: ACME }]);
	});

	test("a removal and an allow under way: each button says so and takes no click; the others still do (review of PR 281)", async () => {
		const panel = await openPanel();
		const second = "https://identity.anthropic.com/issuers/second";
		const withTrusts = (pending: Auto["pending"]) =>
			state(
				auto({
					trusts: [
						...auto().trusts,
						{
							...auto().trusts[0],
							issuer: second,
							name: "Second",
						} as Auto["trusts"][number],
					],
					...(pending === undefined ? {} : { pending }),
				}),
			);
		const remove = (issuer: string) =>
			panel.$<HTMLButtonElement>(`#trusts button[data-trust="${issuer}"]`);
		const allow = () =>
			panel.$<HTMLButtonElement>(
				`#operator-issuers button[data-offer="${OPERATOR}"]`,
			);
		panel.show(withTrusts(undefined));
		panel.later(WAIT_MS);
		panel.take();
		// The allow under way: Remove still asks and sends.
		panel.show(withTrusts([{ issuer: OPERATOR, adding: true }]));
		expect(allow()?.textContent).toBe("Checking…");
		expect(disabled(allow())).toBe("true");
		panel.later(WAIT_MS);
		expect(disabled(allow())).toBe("true");
		allow()?.click();
		remove(ACME)?.click();
		panel.later(WAIT_MS);
		remove(ACME)?.click();
		expect(panel.take()).toEqual([{ type: "trust-remove", issuer: ACME }]);
		// Its removal under way: Removing…, no click; the other trust's Remove still asks.
		panel.show(
			withTrusts([
				{ issuer: OPERATOR, adding: true },
				{ issuer: ACME, adding: false },
			]),
		);
		expect(remove(ACME)?.textContent).toBe("Removing…");
		expect(disabled(remove(ACME))).toBe("true");
		remove(ACME)?.click();
		expect(remove(ACME)?.textContent).toBe("Removing…");
		remove(second)?.click();
		expect(remove(second)?.textContent).toBe("Sure?");
		expect(panel.take()).toEqual([]);
		// Both done: Allow again, after its wait.
		panel.show(withTrusts(undefined));
		expect(allow()?.textContent).toBe("Allow");
		panel.later(WAIT_MS);
		expect(disabled(allow())).toBeNull();
	});

	test("an operator's offer: Allow waits after it came, then sends", async () => {
		const panel = await openPanel();
		panel.show(state(auto()));
		const allow = panel.$<HTMLButtonElement>(
			`#operator-issuers button[data-offer="${OPERATOR}"]`,
		);
		expect(allow?.textContent).toBe("Allow");
		panel.take();
		allow?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		allow?.click();
		expect(panel.take()).toEqual([{ type: "trust-add", issuer: OPERATOR }]);
		// It went and came back: not for a mouse that comes in after it.
		const again = () =>
			disabled(panel.$(`#operator-issuers button[data-offer="${OPERATOR}"]`));
		panel.show(state(auto({ operator: [] })));
		panel.show(state(auto()));
		expect(again()).toBe("true");
		panel.comesIn();
		expect(again()).toBeNull();
	});

	test("full: no field and no offers, and why", async () => {
		const panel = await openPanel();
		panel.show(state(auto({ maxTrusts: 1 })));
		expect(panel.$("#trust-form")?.hidden).toBe(true);
		expect(panel.$("#operator-issuers")?.hidden).toBe(true);
		expect(text(panel, "trusts-note")).toBe(
			"Your browsers allow the most organisations there can be (1). Remove one to add another.",
		);
	});

	test("no browser signed in during 30 days, or a sign-in of before: sign in again, which waits after it came", async () => {
		const panel = await openPanel();
		panel.show(state(auto({ blocked: "stale" })));
		expect(text(panel, "auto-connect-who")).toBe(
			"Sign in again to use auto-connect: none of your browsers signed in during the last 30 days.",
		);
		const again = panel.$<HTMLButtonElement>("#auto-connect-sign-in");
		expect(panel.$("#auto-connect-again")?.hidden).toBe(false);
		expect(again?.textContent).toBe("Sign in again with Google");
		panel.take();
		again?.click();
		expect(panel.take()).toEqual([]);
		panel.later(WAIT_MS);
		again?.click();
		expect(panel.take()).toEqual([{ type: "sign-in", provider: "google" }]);
		panel.show(state(auto({ blocked: "stale" }), { pending: "Google" }));
		expect(panel.$("#auto-connect-again")?.hidden).toBe(true);
		expect(text(panel, "auto-connect-signing-in")).toBe(
			"Signing in with Google… Finish it in the tab that opened.",
		);
		panel.show(
			state(auto({ blocked: "legacy", trusts: [], operator: [] }), {
				legacy: { provider: "google" },
			}),
		);
		expect(text(panel, "auto-connect-who")).toBe(
			"Sign in again to use auto-connect: this browser signed in before tab-mcp knew you by your e-mail address.",
		);
		expect(panel.$("#trust-form")?.hidden).toBe(true);
		expect(panel.$("#trusts-note")?.hidden).toBe(true);
	});

	test("the AI apps' list: an auto-connect app names its organisation and has Stop auto-connect, which removes the organisation, whatever its grant's id is by then", async () => {
		const panel = await openPanel();
		const withGrant = (grantId: string) =>
			state(auto(), {
				grants: [
					{
						grantId,
						name: "Claude",
						host: "claude.ai",
						autoConnect: { issuer: ACME, name: "Acme" },
					},
				],
			});
		panel.show(withGrant("g_1"));
		expect(
			[...panel.doc.querySelectorAll("#grants .app")].map((e) => e.textContent),
		).toEqual([
			"Claude claude.ai",
			"Claude claude.ai · auto-connect from Acme · all your browsers",
		]);
		const stop = () =>
			panel.$<HTMLButtonElement>(`#grants button[data-grant^="auto:"]`);
		expect(stop()?.textContent).toBe("Stop auto-connect");
		panel.take();
		stop()?.click();
		expect(stop()?.textContent).toBe("Sure?");
		// The AI app revoked its own token meanwhile: a new grant id.
		panel.show(withGrant("g_2"));
		expect(stop()?.textContent).toBe("Sure?");
		panel.later(WAIT_MS);
		stop()?.click();
		// With the grant: removed by it where the trust cannot be named.
		expect(panel.take()).toEqual([
			{ type: "trust-remove", issuer: ACME, grantId: "g_2" },
		]);
	});

	test("Stop auto-connect under way: Stopping…, and no second one (review of PR 281)", async () => {
		const panel = await openPanel();
		const grant = {
			grantId: "g_1",
			name: "Claude",
			host: "claude.ai",
			autoConnect: { issuer: ACME, name: "Acme" },
		};
		const stop = () =>
			panel.$<HTMLButtonElement>(`#grants button[data-grant^="auto:"]`);
		panel.show(state(auto(), { grants: [grant], stopping: [ACME] }));
		expect(stop()?.textContent).toBe("Stopping…");
		expect(disabled(stop())).toBe("true");
		panel.take();
		stop()?.click();
		panel.later(WAIT_MS);
		stop()?.click();
		expect(panel.take()).toEqual([]);
		expect(stop()?.textContent).toBe("Stopping…");
		// Refused: it asks again.
		panel.show(state(auto(), { grants: [grant] }));
		expect(stop()?.textContent).toBe("Stop auto-connect");
		expect(disabled(stop())).toBeNull();
	});
});

describe("Never ask (YOLO): the switch, the warning, the strip (DEC-248)", () => {
	const on = (more: Partial<PanelState> = {}): PanelState => ({
		...stateWith([]),
		neverAsk: true,
		pictures: true,
		...more,
	});
	async function open(
		request: (p: unknown) => Promise<boolean> = async () => true,
		options: Parameters<typeof openPanel>[0] = {},
	) {
		const panel = await openPanel(options);
		const asked: unknown[] = [];
		const removed: unknown[] = [];
		const { permissions } = g["chrome"] as {
			permissions: Record<string, unknown>;
		};
		permissions["request"] = (p: unknown) => {
			asked.push(p);
			return request(p);
		};
		permissions["remove"] = async (p: unknown) => {
			removed.push(p);
			return true;
		};
		const $ = (id: string) => panel.$(`#${id}`) as HTMLElement;
		panel.show(stateWith([]));
		panel.later(WAIT_MS);
		panel.take();
		return {
			...panel,
			asked,
			removed,
			id: $,
			toggle: $("never-ask-switch") as HTMLInputElement,
			never: () => panel.take().filter((c) => c.type === "never-ask"),
			settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
		};
	}
	afterEach(() => setSystemTime());

	test("the words: the switch, its line, the comparison with Claude Code; the warning says what it opens, the danger and what stays refused", async () => {
		const p = await open();
		expect(p.id("never-ask-name").textContent).toBe("Never ask (YOLO)");
		expect(p.id("never-ask-line").textContent).toBe(NEVER_ASK_LINE);
		expect(p.id("never-ask-help").textContent).toContain(
			"--dangerously-skip-permissions",
		);
		const text = p.id("never-ask-warning").textContent ?? "";
		for (const words of [
			"your mail and your bank",
			"prompt injection",
			"act there as you",
			"password and payment card fields",
			"choosing files",
			"tools you left out",
			"password managers",
			"quit the browser",
		])
			expect(text).toContain(words);
	});

	test("a click on the switch opens the warning and turns nothing on; Turn on takes no click for 0.5 s, then asks the browser for all sites and sends it on", async () => {
		const p = await open();
		expect(p.id("never-ask-warning").hidden).toBe(true);
		p.toggle.click();
		expect(p.toggle.checked).toBe(false);
		expect(p.id("never-ask-warning").hidden).toBe(false);
		expect(p.doc.activeElement?.id).toBe("never-ask-warning");
		const turnOn = p.id("never-ask-turn-on");
		expect(disabled(turnOn)).toBe("true");
		turnOn.click();
		p.later(ALLOW_DELAY_MS - 1);
		turnOn.click();
		expect([p.asked, p.never()]).toEqual([[], []]);
		p.later(1);
		expect(disabled(turnOn)).toBeNull();
		turnOn.click();
		// From the click itself: the browser needs the user's gesture.
		expect(p.asked).toEqual([{ origins: ["<all_urls>"] }]);
		await p.settle();
		expect(p.never()).toEqual([{ type: "never-ask", on: true }]);
		// The panel shows it on only once the worker says so.
		expect(p.toggle.checked).toBe(false);
		expect(p.id("never-ask-warning").hidden).toBe(true);
		p.show(on());
		expect(p.toggle.checked).toBe(true);
	});

	test("Turn on needs the user at the panel, by the focus or the pointer, and does not wait for a mouse that comes in (DEC-256)", async () => {
		const p = await open();
		const turnOn = p.id("never-ask-turn-on");
		p.toggle.click();
		p.doc.hasFocus = () => false;
		p.later(10_000);
		expect(disabled(turnOn)).toBe("true");
		// In the middle: it may have been there before.
		p.pointer("pointermove");
		p.later(ALLOW_DELAY_MS - 1);
		expect(disabled(turnOn)).toBe("true");
		p.later(1);
		expect(disabled(turnOn)).toBeNull();
		p.pointer("pointerleave");
		expect(disabled(turnOn)).toBe("true");
		p.pointer("pointermove", { x: 3 });
		expect(disabled(turnOn)).toBeNull();
		// Moved while the mouse was away: at once too.
		p.pointer("pointerleave");
		turnOn.getBoundingClientRect = () => ({ x: 0, y: 80 }) as DOMRect;
		p.later(0);
		p.comesIn();
		expect(disabled(turnOn)).toBeNull();
		// First seen on it, however near the edge: it was there before, under
		// something that covered the panel (review).
		p.pointer("pointerleave");
		p.pointer("pointermove", { x: 3, on: "#never-ask-turn-on" });
		expect(disabled(turnOn)).toBe("true");
		turnOn.click();
		expect(p.asked).toEqual([]);
	});

	test("no click for a moment after “Turn on” moved in the panel, or a question covered it; the user's scrolling is no move", async () => {
		const p = await open();
		p.toggle.click();
		const turnOn = p.id("never-ask-turn-on");
		p.later(ALLOW_DELAY_MS);
		expect(disabled(turnOn)).toBeNull();
		// Something above it grew.
		turnOn.getBoundingClientRect = () => ({ x: 0, y: 80 }) as DOMRect;
		p.later(0);
		expect(disabled(turnOn)).toBe("true");
		turnOn.click();
		p.later(WAIT_MS - 1);
		expect(disabled(turnOn)).toBe("true");
		p.later(1);
		expect(disabled(turnOn)).toBeNull();
		// Scrolled by 50 px: at the same place in the panel.
		const view = p.doc.defaultView;
		if (view === null) throw new Error("no window");
		Object.defineProperty(view, "scrollY", { value: 50, configurable: true });
		turnOn.getBoundingClientRect = () => ({ x: 0, y: 30 }) as DOMRect;
		p.later(0);
		expect(disabled(turnOn)).toBeNull();
		// The panel got shorter at its end and the browser scrolled it back:
		// at the same place in the panel, but not under the mouse (review).
		const root = p.doc.documentElement;
		Object.defineProperty(root, "scrollHeight", { value: 900 });
		Object.defineProperty(view, "scrollY", { value: 20, configurable: true });
		turnOn.getBoundingClientRect = () => ({ x: 0, y: 60 }) as DOMRect;
		p.later(0);
		expect(disabled(turnOn)).toBe("true");
		p.later(WAIT_MS);
		expect(disabled(turnOn)).toBeNull();
		// A question over it, however the mouse came in.
		(p.id("questions") as HTMLDialogElement).open = true;
		p.later(1);
		expect(disabled(turnOn)).toBe("true");
		p.pointer("pointermove", { x: 3 });
		expect(disabled(turnOn)).toBe("true");
		(p.id("questions") as HTMLDialogElement).open = false;
		// As long as the panel ignores clicks after it: never ready and dead.
		p.later(WAIT_MS - 1);
		expect(disabled(turnOn)).toBe("true");
		p.later(1);
		expect(disabled(turnOn)).toBeNull();
		expect([p.asked, p.never()]).toEqual([[], []]);
	});

	test("Turn off is never lost: it takes a click right after a question's dialog, and is said again until the worker's state says off", async () => {
		const p = await open();
		p.show(on());
		p.id("never-ask-off").click();
		expect(p.never()).toEqual([{ type: "never-ask", on: false }]);
		// The port died with the message: the next worker's state says on.
		p.drop();
		await new Promise((resolve) => setTimeout(resolve, 300));
		p.never();
		p.show(on());
		expect(p.never()).toEqual([{ type: "never-ask", on: false }]);
		p.show(stateWith([]));
		p.show(on());
		expect(p.never()).toEqual([]);
	});

	test("the browser's no: it stays off and says so; the next opening takes the line away", async () => {
		const p = await open(async () => false, { brands: ["Google Chrome"] });
		p.toggle.click();
		p.later(WAIT_MS);
		p.id("never-ask-turn-on").click();
		await p.settle();
		expect(p.never()).toEqual([]);
		const declined = p.id("never-ask-declined");
		expect(declined.hidden).toBe(false);
		expect(declined.getAttribute("role")).toBe("status");
		expect(declined.textContent).toBe(
			"Chrome did not give tab-mcp access to all sites, so Never ask stays off.",
		);
		expect(p.doc.activeElement?.id).toBe("never-ask-switch");
		p.toggle.click();
		expect(declined.hidden).toBe(true);
	});

	test("Cancel, Escape and the switch again close the warning; cancelled while the browser asks, nothing goes on and the access goes back, unless it was there before", async () => {
		for (const held of [false, true]) {
			const answer = Promise.withResolvers<boolean>();
			const p = await open(() => answer.promise);
			p.show({ ...stateWith([]), ...(held ? { pictures: true } : {}) });
			p.toggle.click();
			p.later(WAIT_MS);
			p.id("never-ask-turn-on").click();
			p.id("never-ask-cancel").click();
			expect(p.id("never-ask-warning").hidden).toBe(true);
			expect(p.doc.activeElement?.id).toBe("never-ask-switch");
			answer.resolve(true);
			await p.settle();
			expect(p.never()).toEqual([]);
			expect(p.removed).toHaveLength(held ? 0 : 1);
		}
		const p = await open();
		const warning = p.id("never-ask-warning");
		p.toggle.click();
		const Key = p.doc.defaultView?.KeyboardEvent as typeof KeyboardEvent;
		warning.dispatchEvent(new Key("keydown", { key: "Escape", bubbles: true }));
		expect(warning.hidden).toBe(true);
		p.toggle.click();
		expect(warning.hidden).toBe(false);
		p.toggle.click();
		expect(warning.hidden).toBe(true);
		p.toggle.click();
		// Opened again, it waits again.
		expect(disabled(p.id("never-ask-turn-on"))).toBe("true");
	});

	test("the switch is right under the levels, in no fold, and there without them; why they are held comes after it, and goes with them", async () => {
		const p = await open();
		const never = p.id("never-ask");
		const held = p.id("control-held");
		expect(never.previousElementSibling?.id).toBe("control");
		expect(never.nextElementSibling).toBe(held);
		expect(never.closest("details")).toBeNull();
		const site = (tab: PanelState["tab"]) => on(tab ? { tab } : {});
		const tab = on().tab;
		if (tab === undefined) throw new Error("no tab");
		const control = {
			origin: "https://shop.example",
			host: "shop.example",
			level: 1 as const,
			granted: false,
		};
		p.show(site({ ...tab, control }));
		expect([p.id("control").hidden, held.hidden]).toEqual([false, false]);
		const { control: _, ...without } = { ...tab, control };
		p.show(site(without));
		expect([p.id("control").hidden, held.hidden]).toEqual([true, true]);
		expect(never.hidden).toBe(false);
	});

	test("not without AI access, nor against the organisation's policy: the switch says why, and a warning that is open closes", async () => {
		const p = await open();
		const why = p.id("never-ask-why");
		expect(why.hidden).toBe(true);
		for (const [state, text] of [
			[{ ...stateWith([]), status: "off" as const }, NEEDS_AI_ACCESS],
			[{ ...stateWith([]), controlOff: true as const }, NOT_BY_POLICY],
		] as const) {
			p.show(stateWith([]));
			p.toggle.click();
			expect(p.id("never-ask-warning").hidden).toBe(false);
			p.show(state);
			expect(p.id("never-ask-warning").hidden).toBe(true);
			expect(disabled(p.toggle)).toBe("true");
			expect([why.hidden, why.textContent]).toEqual([false, text]);
			p.toggle.click();
			expect(p.id("never-ask-warning").hidden).toBe(true);
		}
		expect(p.never()).toEqual([]);
	});

	test("on: the strip under the bar says so in a status, Turn off is one click; the switch turns it off in one click too", async () => {
		const p = await open();
		const strip = p.id("never-ask-strip");
		const status = p.id("never-ask-status");
		expect(p.id("bar").contains(strip)).toBe(true);
		// There before it says anything, so that it is read out.
		expect(status.getAttribute("role")).toBe("status");
		expect(status.textContent?.trim()).toBe("");
		expect(p.id("never-ask-off").hidden).toBe(true);
		p.show(on());
		expect(status.textContent).toBe(`Never ask (YOLO) is on ${NEVER_ASK_LINE}`);
		expect(strip.hasAttribute("data-on")).toBe(true);
		expect(p.id("allowed-all-never").hidden).toBe(false);
		p.id("never-ask-off").focus();
		p.id("never-ask-off").click();
		expect(p.never()).toEqual([{ type: "never-ask", on: false }]);
		p.show(stateWith([]));
		expect(status.textContent?.trim()).toBe("");
		expect(p.id("never-ask-off").hidden).toBe(true);
		// The button went: the focus is not lost with it.
		expect(p.doc.activeElement?.tagName).toBe("INPUT");
		p.show(on());
		p.toggle.click();
		expect(p.never()).toEqual([{ type: "never-ask", on: false }]);
	});

	test("while it is on, the tools' lines and the dock do not say that tab-mcp asks", async () => {
		const p = await open();
		const base = stateWith([tool("place_order", true)]);
		p.show({ ...base, neverAsk: true });
		expect(p.id("tools-value").textContent).toBe("none ask");
		expect(p.id("tools").textContent).toContain(NEVER_ASKS);
		expect(p.id("tools-note").textContent).not.toContain("tab-mcp asks you");
		const working = [
			{ tabId: 1, app: "Claude", origin: SITE, host: "shop.example" },
		];
		p.show({ ...base, neverAsk: true, working });
		expect(p.id("dock-note").textContent).toBe(DOCK_NOTE_NEVER_ASK);
		p.id("dock-stop").click();
		p.show(base);
		expect(p.id("dock-status").textContent).toBe(
			"Stopped. Never ask (YOLO) is off, and browser control is off for shop.example.",
		);
		p.show({ ...base, working });
		expect(p.id("dock-note").textContent).toBe(DOCK_NOTE);
	});
});
