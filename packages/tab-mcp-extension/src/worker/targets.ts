/**
 * Where an AI app's call goes (iteration 53, DEC-230): a pinned tab, or,
 * with nothing pinned, the tab in front (as before). A pinned tab stays
 * where calls go wherever the user is: switching tabs moves nothing. The
 * user pins and unpins in the panel ("Pin", "Pinned", "Pin this tab
 * instead"); an AI app pins with `use_tab`. A pinned tab that was closed
 * fails the call, with the hint to call list_tabs: a call never lands in
 * another tab by itself. A call's `tab` argument (an id from list_tabs)
 * always wins and leaves the pin as it is.
 *
 * The pin lives behind `TargetStore`: in the browser session's storage
 * (`sessionTargetStore`), or, while the browser is signed in at the relay,
 * the group's pin there (`signin.ts`, DEC-233), which can be in another
 * member. Tab ids are the browser's, as decimal strings; a group's carry a
 * member before them (`<member>:<tab>`), which the relay takes off before
 * the call reaches the extension.
 */

import type { ToolCallClient } from "@ractive-ch/tab-mcp-client";
import { mayList, type TargetTab } from "../tabs.ts";

/** The setting: the pinned tab, if one is; nothing pinned, calls go to the tab in front. */
export interface TargetSetting {
	/** The pinned tab's id. */
	pin?: number;
	/**
	 * The group's pin is in another browser of the signed-in group (DEC-233):
	 * calls without `tab` are that browser's, none runs here. No `pin` then.
	 */
	elsewhere?: true;
}

/** Where the setting is kept. */
export interface TargetStore {
	load(): Promise<TargetSetting>;
	save(setting: TargetSetting): Promise<void>;
}

/** A stored setting, checked: a pin only as a tab id, anything else is nothing pinned. */
export function parseTargetSetting(stored: unknown): TargetSetting {
	if (typeof stored !== "object" || stored === null) return {};
	const { pin } = stored as Record<string, unknown>;
	return typeof pin === "number" && Number.isSafeInteger(pin) && pin >= 0
		? { pin }
		: {};
}

/** A store of the browser session: what `chrome.storage.session` gives. */
export interface SessionArea {
	get(key: string): Promise<Record<string, unknown>>;
	set(items: Record<string, unknown>): Promise<void>;
	remove(key: string): Promise<void>;
}

const PIN = "pinnedTab";

/**
 * The pin in `session`, `chrome.storage.session`, which the browser empties
 * with every browser session (tab ids start anew then, and an old pin could
 * name another tab) and which content scripts cannot reach. A pin of the
 * session before is so never read, whatever the extension was told of the
 * start (nothing, when it was off then): after a browser start nothing is
 * pinned.
 */
export function sessionTargetStore(session: SessionArea): TargetStore {
	return {
		async load() {
			return parseTargetSetting({ pin: (await session.get(PIN))[PIN] });
		},
		async save({ pin }) {
			if (pin === undefined) await session.remove(PIN);
			else await session.set({ [PIN]: pin });
		},
	};
}

/** `chrome.storage.session` as a `SessionArea`. */
export function chromeSession(): SessionArea {
	return {
		get: (key) => chrome.storage.session.get(key),
		set: (items) => chrome.storage.session.set(items),
		remove: (key) => chrome.storage.session.remove(key),
	};
}

/** A `SessionArea` in memory, for tests (no product code uses it). */
export function memorySession(): SessionArea & {
	data: Map<string, unknown>;
} {
	const data = new Map<string, unknown>();
	return {
		data,
		get: async (key) => (data.has(key) ? { [key]: data.get(key) } : {}),
		async set(items) {
			for (const [key, value] of Object.entries(items)) data.set(key, value);
		},
		async remove(key) {
			data.delete(key);
		},
	};
}

/** What the targets need from the browser. */
export interface TargetChrome {
	/** The tab in front (`tabInFront`); throws when there is none. */
	front(): Promise<TargetTab>;
	/** Tab `id` if it is open in a normal window, `undefined` otherwise. */
	tab(id: number): Promise<TargetTab | undefined>;
}

/** What a call that cannot find its tab tells the AI app to do. */
export const LIST_TABS_HINT =
	"Call list_tabs for the tabs you may use, then pass tab with the call, or use_tab to pin one.";

/** What a call without `tab` says here while the pin is in another browser of the group. */
export const PINNED_ELSEWHERE = `The pinned tab is in another of the user's browsers; nothing was done in a tab of this one. ${LIST_TABS_HINT}`;

/** The id of tab `id` as list_tabs gives it, and as the `tab` argument takes it. */
export const tabArgument = (id: number): string => String(id);

/** How an answer names a tab. */
export type TabName = (id: number) => string;

/**
 * How an answer names a tab for an AI app: for one connected to the group's
 * browsers `<member>:<id>`, as the relay's joined list_tabs has it (it takes
 * no other form), for one connected to this browser alone the id as it is.
 * list_tabs itself always answers with the plain id: the relay adds the
 * member there.
 */
export const tabNameFor = (
	client: ToolCallClient | undefined,
	group: { self?: string; grants: readonly { grantId: string }[] } | undefined,
): TabName => {
	const member = group?.self;
	if (
		member === undefined ||
		client?.kind !== "relay" ||
		!group?.grants.some((grant) => grant.grantId === client.grantId)
	)
		return tabArgument;
	return (id) => `${member}:${tabArgument(id)}`;
};

/** The browser's id of the tab a `tab` argument names; throws if it names none. */
export function tabIdOf(tab: string): number {
	const id = /^\d{1,15}$/.test(tab) ? Number(tab) : Number.NaN;
	if (!Number.isSafeInteger(id))
		throw new TypeError(
			`Not a tab id from list_tabs: ${JSON.stringify(tab.slice(0, 40))}. ${LIST_TABS_HINT}`,
		);
	return id;
}

export class Targets {
	readonly #store: TargetStore;
	readonly #chrome: TargetChrome;
	readonly #changed: () => void;
	/** The setting as last loaded or saved. */
	#setting: Promise<TargetSetting> | undefined;
	/** Pinning and unpinning, one after the other. */
	#queue: Promise<unknown> = Promise.resolve();

	constructor(
		store: TargetStore,
		chrome: TargetChrome,
		changed: () => void = () => {},
	) {
		this.#store = store;
		this.#chrome = chrome;
		this.#changed = changed;
	}

	/** The setting now. One that cannot be loaded is nothing pinned, and is loaded again next time. */
	setting(): Promise<TargetSetting> {
		if (this.#setting === undefined) {
			const loading: Promise<TargetSetting> = this.#store.load().catch(() => {
				if (this.#setting === loading) this.#setting = undefined;
				return {};
			});
			this.#setting = loading;
		}
		return this.#setting;
	}

	/**
	 * The tab a call goes to: the one `tab` names, else the pinned tab, else
	 * the tab in front. Also the tab whose tools the bridge offers, and the
	 * check after a question that the call's tab is still that one.
	 */
	async forCall(tab?: string): Promise<TargetTab> {
		if (tab !== undefined) return this.#named(tab);
		const { pin, elsewhere } = await this.setting();
		if (elsewhere) throw new Error(PINNED_ELSEWHERE);
		if (pin !== undefined) return this.#pinned(pin);
		return this.#chrome.front();
	}

	/**
	 * Before the call of a `page_<name>` tool offered from tab `id`: whether
	 * it may run there. With nothing pinned always, as before (the tools
	 * follow the tab in front); with a tab pinned only in that tab.
	 */
	async callIn(id: number): Promise<boolean> {
		const { pin, elsewhere } = await this.setting();
		if (elsewhere) return false;
		return pin === undefined || pin === id;
	}

	/** `use_tab`, and the panel's "Pin" and "Pin the current tab instead": pin tab `id`. */
	use(id: number): Promise<void> {
		return this.#serial(() => this.#save({ pin: id }));
	}

	/**
	 * The panel's "Unpin", clicked: nothing pinned, calls go to the tab in
	 * front; signed in, also a pin in another browser of the group.
	 */
	unpin(): Promise<void> {
		return this.#serial(async () => {
			const { pin, elsewhere } = await this.setting();
			if (pin === undefined && !elsewhere) return;
			await this.#save({});
		});
	}

	/**
	 * The store's setting changed without this class (the group's pin at the
	 * relay, or the store itself, at a sign-in or out): loaded again at the
	 * next use, after what runs now.
	 */
	reload(): Promise<void> {
		return this.#serial(async () => {
			this.#setting = undefined;
			this.#changed();
		});
	}

	/**
	 * The tab a `tab` argument names. One that `list_tabs` would not list (a
	 * tab the extension may not read, a browser page) is answered as an id
	 * that names no tab: a guessed id says nothing of a tab the AI app may
	 * not see, the promise of `list_tabs`.
	 */
	async #named(tab: string): Promise<TargetTab> {
		const found = await this.#chrome.tab(tabIdOf(tab));
		if (found === undefined || !mayList(found.url))
			throw new Error(
				`No tab ${tab} is open: it was closed, or the id is not one list_tabs gave. ${LIST_TABS_HINT}`,
			);
		return found;
	}

	async #pinned(id: number): Promise<TargetTab> {
		const found = await this.#chrome.tab(id);
		if (found === undefined)
			throw new Error(
				`The pinned tab was closed; nothing was done in another tab. ${LIST_TABS_HINT}`,
			);
		return found;
	}

	async #save(setting: TargetSetting): Promise<void> {
		await this.#store.save(setting);
		this.#setting = Promise.resolve(setting);
		this.#changed();
	}

	#serial<T>(task: () => Promise<T>): Promise<T> {
		const run = this.#queue.then(task);
		this.#queue = run.catch(() => {});
		return run;
	}
}
