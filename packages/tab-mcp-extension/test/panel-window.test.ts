/**
 * The panel in a window of its own (worker/panel-window.ts): what Firefox
 * shows for a click on a notification, which it gives no user gesture for
 * the sidebar.
 */

import { describe, expect, test } from "bun:test";
import {
	type Bounds,
	PANEL_WINDOW,
	type PanelWindowApi,
	PanelWindows,
	panelWindowPath,
	servedWindow,
} from "../src/worker/panel-window.ts";

function fakeApi(
	options: {
		bounds?: Bounds;
		lastNormal?: number;
		gone?: Set<number>;
		failCreate?: boolean;
		/** The windows whose sidebar shows the panel. */
		sidebars?: Set<number>;
	} = {},
) {
	const calls: string[] = [];
	const created: Parameters<PanelWindowApi["createWindow"]>[0][] = [];
	const gone = options.gone ?? new Set<number>();
	let next = 100;
	const api: PanelWindowApi = {
		getWindow: async (id) => {
			calls.push(`get ${id}`);
			if (gone.has(id)) throw new Error("no window");
			return options.bounds ?? { left: 0, top: 20, width: 1200, height: 900 };
		},
		createWindow: async (o) => {
			calls.push(`create ${o.url}`);
			created.push(o);
			if (options.failCreate) throw new Error("refused");
			return { id: next++ };
		},
		focusWindow: async (id) => {
			calls.push(`focus ${id}`);
			if (gone.has(id)) throw new Error("no window");
		},
		activateTab: async (id) => {
			calls.push(`tab ${id}`);
		},
		sidebarShows: async (id) => options.sidebars?.has(id) === true,
		lastNormalWindow: async () => options.lastNormal,
		url: (path) => `moz-extension://u/${path}`,
	};
	return { api, calls, created, gone };
}

describe("the panel in a window of its own (Firefox's notification click)", () => {
	test("the question's tab and window to the front, then the panel page for that window, at its right edge", async () => {
		const { api, calls, created } = fakeApi();
		const windows = new PanelWindows(api);
		expect(await windows.show(7, 42)).toBe(true);
		expect(calls).toEqual([
			"tab 42",
			"focus 7",
			"get 7",
			"create moz-extension://u/sidepanel/index.html?window=7",
		]);
		expect(created[0]).toEqual({
			type: "popup",
			url: "moz-extension://u/sidepanel/index.html?window=7",
			width: PANEL_WINDOW.width,
			height: PANEL_WINDOW.height,
			left: 1200 - PANEL_WINDOW.width,
			top: 20,
		});
		expect(windows.panelWindowOf(7)).toBe(100);
	});

	test("the sidebar open in that window: the window to the front, and no second window (owner, 2026-12-22)", async () => {
		const sidebars = new Set([7]);
		const { api, calls, created, gone } = fakeApi({ sidebars, lastNormal: 7 });
		const windows = new PanelWindows(api);
		expect(await windows.show(7, 42)).toBe(true);
		expect(calls).toEqual(["tab 42", "focus 7"]);
		expect(await windows.show()).toBe(true);
		expect(created).toEqual([]);
		// Another window's sidebar is no help, nor one of a window that is gone.
		expect(await windows.show(8, 43)).toBe(true);
		expect(created).toHaveLength(1);
		gone.add(7);
		expect(await windows.show(7, 42)).toBe(false);
	});

	test("a small window: the panel window no higher than it, not left of it; no bounds, no place", async () => {
		const small = fakeApi({
			bounds: { left: 50, top: 0, width: 300, height: 400 },
		});
		await new PanelWindows(small.api).show(1);
		expect(small.created[0]).toMatchObject({ left: 50, top: 0, height: 400 });
		const none = fakeApi({ bounds: {} });
		await new PanelWindows(none.api).show(1);
		expect(none.created[0]).not.toHaveProperty("left");
		expect(none.created[0]?.height).toBe(PANEL_WINDOW.height);
	});

	test("a second click: the panel window open for it to the front, no second one; closed meanwhile, a new one", async () => {
		const { api, calls, created, gone } = fakeApi();
		const windows = new PanelWindows(api);
		await windows.show(7, 42);
		calls.length = 0;
		expect(await windows.show(7, 42)).toBe(true);
		expect(calls).toEqual(["tab 42", "focus 7", "focus 100"]);
		expect(created).toHaveLength(1);
		gone.add(100);
		expect(await windows.show(7)).toBe(true);
		expect(created).toHaveLength(2);
		expect(windows.panelWindowOf(7)).toBe(101);
	});

	test("two clicks at once: one panel window", async () => {
		const { api, created } = fakeApi();
		const windows = new PanelWindows(api);
		expect(await Promise.all([windows.show(7), windows.show(7)])).toEqual([
			true,
			true,
		]);
		expect(created).toHaveLength(1);
	});

	test("no window given (a browser joined): the normal window used last; none, nothing", async () => {
		const last = fakeApi({ lastNormal: 3 });
		expect(await new PanelWindows(last.api).show()).toBe(true);
		expect(last.created[0]?.url).toContain("?window=3");
		const none = fakeApi();
		expect(await new PanelWindows(none.api).show()).toBe(false);
		expect(none.created).toEqual([]);
	});

	test("the window gone, or the panel window refused: false, so the notification asks again", async () => {
		const gone = fakeApi({ gone: new Set([7]) });
		expect(await new PanelWindows(gone.api).show(7, 42)).toBe(false);
		expect(gone.created).toEqual([]);
		const refused = fakeApi({ failCreate: true });
		const windows = new PanelWindows(refused.api);
		expect(await windows.show(7)).toBe(false);
		expect(windows.panelWindowOf(7)).toBeUndefined();
	});

	test("closed: a panel window is forgotten, and so is the one of a window that closed", async () => {
		const { api } = fakeApi();
		const windows = new PanelWindows(api);
		await windows.show(7);
		windows.removed(100);
		expect(windows.panelWindowOf(7)).toBeUndefined();
		await windows.show(7);
		windows.removed(7);
		expect(windows.panelWindowOf(7)).toBeUndefined();
	});

	test("the panel page reads the window it serves from its address; anything else is its own window", () => {
		expect(panelWindowPath(12)).toBe("sidepanel/index.html?window=12");
		expect(servedWindow("?window=12")).toBe(12);
		expect(servedWindow("")).toBeUndefined();
		expect(servedWindow("?window=")).toBeUndefined();
		expect(servedWindow("?window=-1")).toBeUndefined();
		expect(servedWindow("?window=1e3")).toBeUndefined();
		expect(servedWindow("?window=1234567890123456")).toBeUndefined();
	});
});
