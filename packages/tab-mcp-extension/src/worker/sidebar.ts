/**
 * Firefox's sidebar, as the worker sees it: whether it shows the panel in a
 * window, and bringing it back when it is empty. When Firefox's process for
 * extensions ends (a crash; every extension runs in that one process),
 * Firefox starts the event page again, and it works on, but leaves the
 * sidebar open with nothing in it: its title and an empty page, for good
 * (Firefox 160: `webext-panels.js` keeps a panel whose address did not
 * change). Another address for the panel makes Firefox load it again. It is
 * set window by window: set for all at once, only the first window's
 * sidebar is loaded (`updateButton` in `ext-sidebarAction.js`).
 */

/** `browser.sidebarAction` and the connected panels, the parts used here. */
export interface SidebarApi {
	/** The extension's sidebar is open in window `windowId`; rejects if that window is gone. */
	isOpen(windowId: number): Promise<boolean>;
	/** The browser's normal windows. */
	windows(): Promise<number[]>;
	/** The sidebar's panel in window `windowId` is connected to the worker (or one that has yet to say its window). */
	connected(windowId: number): boolean;
	/** Give the sidebar of window `windowId` another address of the panel, so that Firefox loads it. */
	load(windowId: number): Promise<void>;
}

/**
 * An open sidebar whose panel has not connected in this long is empty: a
 * panel connects again 250 ms after the worker started, a new one as fast
 * as its page loads.
 */
export const EMPTY_AFTER_MS = 3_000;
/** The same for a click that waits for it. */
export const CLICK_EMPTY_AFTER_MS = 1_000;
/** How long a click waits for the panel to come back. */
export const LOAD_WAIT_MS = 3_000;
const POLL_MS = 50;

export class Sidebars {
	readonly #api: SidebarApi;
	readonly #sleep: (ms: number) => Promise<unknown>;
	#checking: Promise<void> | undefined;
	/** Windows loaded again since a panel last came: one that cannot start is not loaded over and over. */
	readonly #tried = new Set<number>();

	constructor(
		api: SidebarApi,
		sleep: (ms: number) => Promise<unknown> = (ms) =>
			new Promise((resolve) => setTimeout(resolve, ms)),
	) {
		this.#api = api;
		this.#sleep = sleep;
	}

	/** A sidebar's panel connected. */
	panelConnected(): void {
		this.#tried.clear();
	}

	/** Load the panel again where a sidebar is open and stays empty; checks at once share one. */
	check(): Promise<void> {
		this.#checking ??= this.#check().finally(() => {
			this.#checking = undefined;
		});
		return this.#checking;
	}

	async #check(): Promise<void> {
		if ((await this.#empty()).length === 0) return;
		await this.#sleep(EMPTY_AFTER_MS);
		for (const id of await this.#empty()) await this.#load(id);
	}

	/** The windows whose sidebar is open without its panel, not yet loaded again. */
	async #empty(): Promise<number[]> {
		const windows = await this.#api.windows().catch(() => []);
		const open = await Promise.all(windows.map((id) => this.#isOpen(id)));
		return windows.filter(
			(id, i) => open[i] && !this.#api.connected(id) && !this.#tried.has(id),
		);
	}

	/**
	 * Whether the sidebar shows the panel in window `windowId`: open there,
	 * with its panel connected. An empty one is loaded again first.
	 */
	async shows(windowId: number): Promise<boolean> {
		if (!(await this.#isOpen(windowId))) return false;
		if (await this.#comes(windowId, CLICK_EMPTY_AFTER_MS)) return true;
		await this.#load(windowId);
		return this.#comes(windowId, LOAD_WAIT_MS);
	}

	async #load(windowId: number): Promise<void> {
		if (this.#tried.has(windowId)) return;
		this.#tried.add(windowId);
		await this.#api.load(windowId).catch((error: unknown) => {
			console.warn("tab-mcp: the sidebar's panel", error);
		});
	}

	#isOpen(windowId: number): Promise<boolean> {
		return this.#api.isOpen(windowId).catch(() => false);
	}

	/** Wait for the panel of window `windowId`, at most `ms`. */
	async #comes(windowId: number, ms: number): Promise<boolean> {
		for (let waited = 0; ; waited += POLL_MS) {
			if (this.#api.connected(windowId)) return true;
			if (waited >= ms) return false;
			await this.#sleep(POLL_MS);
		}
	}
}
