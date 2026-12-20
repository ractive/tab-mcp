/**
 * The panel in a small window of its own, for a click on a notification in
 * Firefox: Firefox does not count that click as the user's action (only the
 * toolbar button, menus, shortcuts, the omnibox and clicks in the
 * extension's own pages count), so `sidebarAction.open()` is refused there
 * ("may only be called from a user input handler"); a window needs no
 * gesture. The window shows the panel page for the question's window
 * (`sidepanel/index.html?window=<id>`), at that window's right edge, where
 * the sidebar would be; a second click for the same window brings the one
 * open to the front. Chrome opens its side panel, as before.
 */

import { PANEL_PATH } from "../protocol.ts";

/** The window bounds `windows.get` gives, as far as used here. */
export interface Bounds {
	left?: number;
	top?: number;
	width?: number;
	height?: number;
}

/** `chrome.windows` and `chrome.tabs`, the parts used here. */
export interface PanelWindowApi {
	getWindow(windowId: number): Promise<Bounds>;
	createWindow(options: {
		type: "popup";
		url: string;
		left?: number;
		top?: number;
		width: number;
		height: number;
	}): Promise<{ id?: number } | undefined>;
	focusWindow(windowId: number): Promise<unknown>;
	closeWindow(windowId: number): Promise<unknown>;
	activateTab(tabId: number): Promise<unknown>;
	/** The normal window that had the focus last (not a panel window). */
	lastNormalWindow(): Promise<number | undefined>;
	/** The extension's URL of `path` (`runtime.getURL`). */
	url(path: string): string;
}

/** The panel window's size; its height at most the question's window's. */
export const PANEL_WINDOW = { width: 420, height: 720 } as const;

/** The panel page's address for window `windowId`: the page reads `window`. */
export function panelWindowPath(windowId: number): string {
	return `${PANEL_PATH.slice(1)}?window=${windowId}`;
}

/**
 * The window a panel page serves: `?window=<id>` in its address (a panel
 * window), else `undefined` (the sidebar or side panel: its own window).
 */
export function servedWindow(search: string): number | undefined {
	const value = new URLSearchParams(search).get("window");
	if (value === null || !/^\d{1,15}$/.test(value)) return undefined;
	return Number(value);
}

export class PanelWindows {
	readonly #api: PanelWindowApi;
	/** The question's window to its panel window. */
	readonly #open = new Map<number, number>();
	/** The shows under way, by window: a second click waits for the first. */
	readonly #showing = new Map<number, Promise<boolean>>();

	constructor(api: PanelWindowApi) {
		this.#api = api;
	}

	/**
	 * Show the panel for window `windowId` (and its tab `tabId` in front
	 * there), or for the normal window used last: the panel window open for
	 * it brought to the front, or a new one. Resolves `false` if neither
	 * worked.
	 */
	async show(windowId?: number, tabId?: number): Promise<boolean> {
		const target = windowId ?? (await this.#api.lastNormalWindow());
		if (target === undefined) return false;
		const before = this.#showing.get(target);
		const shown = (before ?? Promise.resolve(true))
			.catch(() => false)
			.then(() => this.#show(target, tabId));
		this.#showing.set(target, shown);
		try {
			return await shown;
		} finally {
			if (this.#showing.get(target) === shown) this.#showing.delete(target);
		}
	}

	async #show(windowId: number, tabId?: number): Promise<boolean> {
		if (tabId !== undefined) await this.#api.activateTab(tabId).catch(() => {});
		await this.#api.focusWindow(windowId).catch(() => {});
		const open = this.#open.get(windowId);
		if (open !== undefined) {
			try {
				await this.#api.focusWindow(open);
				return true;
			} catch {
				// Closed while the worker did not hear it: a new one.
				this.#open.delete(windowId);
			}
		}
		let bounds: Bounds = {};
		try {
			bounds = await this.#api.getWindow(windowId);
		} catch {
			return false;
		}
		const height = Math.min(PANEL_WINDOW.height, bounds.height ?? Infinity);
		const place =
			bounds.left !== undefined &&
			bounds.top !== undefined &&
			bounds.width !== undefined
				? {
						left: Math.max(
							bounds.left,
							bounds.left + bounds.width - PANEL_WINDOW.width,
						),
						top: bounds.top,
					}
				: {};
		try {
			const created = await this.#api.createWindow({
				type: "popup",
				url: this.#api.url(panelWindowPath(windowId)),
				width: PANEL_WINDOW.width,
				height,
				...place,
			});
			if (created?.id === undefined) return false;
			this.#open.set(windowId, created.id);
			return true;
		} catch {
			return false;
		}
	}

	/** The panel window open for window `windowId`, if one is. */
	panelWindowOf(windowId: number): number | undefined {
		return this.#open.get(windowId);
	}

	/** A window closed: a panel window, or the window one served (which then closes too). */
	removed(windowId: number): void {
		const served = this.#open.get(windowId);
		this.#open.delete(windowId);
		for (const [question, panel] of this.#open)
			if (panel === windowId) this.#open.delete(question);
		if (served !== undefined)
			void this.#api.closeWindow(served).catch(() => {});
	}
}
