/**
 * "Never ask (YOLO)" (iteration 61, PR 3; the owner's decisions 8, 9 and
 * 11): one switch for this browser that lets every AI app do anything on
 * every site without a question, but for the hard rules (`control/risk.ts`'s
 * `refuse`, the tools the user left out, the sites tab-mcp never controls).
 *
 * It is on only while all of this holds: the user turned it on in the
 * panel, AI access is on, the organization has not turned browser control
 * off, and the browser gives the extension access to all sites. Whatever
 * ends one of them calls `off()`; a call checks the access again (`active`).
 *
 * Kept in `chrome.storage.session` alone, which the browser empties when it
 * quits and which content scripts cannot reach: a worker that starts again
 * in the same session reads it back, a browser start finds nothing. What
 * cannot be read is off.
 */

import type { ToolCallClient } from "@ractive-ch/tab-mcp-client";
import type { SessionArea } from "./targets.ts";

/** "Never ask (YOLO)" went off (Turn off, Stop, AI access, the access to all sites) while a call ran under it (iteration 61). */
export const NEVER_ASK_OFF =
	"“Never ask” was turned off in tab-mcp while the call ran, so it was ended; steps before that may have run. Call browser_snapshot to see the page; from now on what the user set for the site decides.";

/**
 * What AI apps are told while it is on (DEC-254), where they look before
 * they act: `page_info`, `list_tabs`, `browser_snapshot`'s header. It says
 * itself how long it holds, as an answer read earlier stays in the AI
 * app's conversation after it went off.
 */
export const NEVER_ASK_NOW =
	"The user turned tab-mcp's questions off: while browser_snapshot says so, actions run at once and nobody is asked first.";

/** Its key in the session's storage: `{ since }`, when it was turned on. */
export const NEVER_ASK_KEY = "neverAsk";

export interface NeverAskDeps {
	session: SessionArea;
	/** AI access is on, and no policy turned browser control off. */
	may(): boolean;
	/** The browser gives the extension access to all sites (`<all_urls>`). */
	held(): Promise<boolean>;
	/** It went off after it was on: browser control's calls that run under it end. */
	wentOff(): void;
	/** It went on or off: the panels, the badge. */
	changed(): void;
}

/** What browser control needs of it. */
export type NeverAskNow = Pick<NeverAsk, "since" | "active">;

export class NeverAsk {
	readonly #deps: NeverAskDeps;
	/** When the user turned it on (ms since the epoch); undefined: it is off. */
	#since: number | undefined;
	/** Aborts as it goes off (`ended`); one per time it is on. */
	#period: AbortController | undefined;
	/** Counts every "off", so one that comes while it is being turned on wins. */
	#offs = 0;
	/** The storage's writes, one after the other. */
	#writes: Promise<unknown> = Promise.resolve();
	/** The stored value may still say on though it is off: removed again later. */
	#left = false;

	constructor(deps: NeverAskDeps) {
		this.#deps = deps;
	}

	/** When it was turned on; undefined while it is off. */
	get since(): number | undefined {
		return this.#since;
	}

	/**
	 * While it is on: aborts, with what the AI app is told, the moment it
	 * goes off. What runs because of it runs until then.
	 */
	get ended(): AbortSignal | undefined {
		return this.#period?.signal;
	}

	/** The worker started: on again if this browser session left it on, and everything it needs still holds. */
	async load(): Promise<void> {
		const offs = this.#offs;
		let since: unknown;
		try {
			const stored = (await this.#deps.session.get(NEVER_ASK_KEY))[
				NEVER_ASK_KEY
			];
			if (stored === undefined) return;
			since = (stored as { since?: unknown } | null)?.since;
		} catch {
			// Not known: off, and what is stored goes, so that no later start
			// finds it on after the user saw it off.
			this.off();
			return;
		}
		const holds =
			typeof since === "number" &&
			Number.isFinite(since) &&
			since <= Date.now() &&
			(await this.#holds());
		if (!holds || offs !== this.#offs) {
			this.off();
			return;
		}
		this.#begin(since as number);
	}

	/**
	 * The user turned it on in the panel. True once it is on; false if what
	 * it needs does not hold, it could not be stored, or an "off" came
	 * meanwhile (it stays off).
	 */
	async turnOn(): Promise<boolean> {
		if (this.#since !== undefined) return true;
		const offs = this.#offs;
		if (!(await this.#holds()) || offs !== this.#offs) return false;
		const since = Date.now();
		try {
			await this.#write(() =>
				this.#deps.session.set({ [NEVER_ASK_KEY]: { since } }),
			);
		} catch {
			// Perhaps stored all the same: taken away.
			this.off();
			return false;
		}
		// An "off" during the write queued its removal behind it.
		if (offs !== this.#offs) return false;
		this.#left = false;
		this.#begin(since);
		return true;
	}

	#begin(since: number): void {
		this.#since = since;
		this.#period = new AbortController();
		this.#deps.changed();
	}

	/**
	 * Off, now: before this returns no new call finds it on, and the calls
	 * that run under it are ended. The stored value goes after it.
	 */
	off(): void {
		this.#offs++;
		const was = this.#since !== undefined;
		this.#since = undefined;
		this.#period?.abort(new Error(NEVER_ASK_OFF));
		this.#period = undefined;
		if (was) this.#deps.wentOff();
		this.#remove();
		if (was) this.#deps.changed();
	}

	/** The stored value could not be removed: once more (the alarm, AI access on again, a later "off"). */
	retry(): void {
		if (this.#left && this.#since === undefined) this.#remove();
	}

	/**
	 * For a call: when it was turned on, if it is on and the browser still
	 * gives the access to all sites. Without the access it goes off here,
	 * whatever the browser said of it (or did not).
	 */
	async active(): Promise<number | undefined> {
		if (this.#since === undefined) return undefined;
		if (!(await this.#held())) this.off();
		return this.#since;
	}

	/** A permission went: off without the access to all sites, also while it is being turned on. */
	async accessChanged(): Promise<void> {
		if (!(await this.#held())) this.off();
	}

	async #holds(): Promise<boolean> {
		return this.#deps.may() && (await this.#held()) && this.#deps.may();
	}

	#held(): Promise<boolean> {
		return this.#deps.held().catch(() => false);
	}

	#remove(): void {
		this.#left = true;
		const offs = this.#offs;
		void this.#write(() => this.#deps.session.remove(NEVER_ASK_KEY)).then(
			() => {
				if (offs === this.#offs) this.#left = false;
			},
			(error: unknown) =>
				console.warn("tab-mcp: Never ask could not be forgotten", error),
		);
	}

	#write(write: () => Promise<void>): Promise<void> {
		const done = this.#writes.then(write);
		this.#writes = done.catch(() => {});
		return done;
	}
}

/**
 * `NEVER_ASK_NOW` for an answer to `client`, or undefined. `once`: only
 * where that AI app has not had it since the switch went on. `may-be-lost`:
 * said, but not counted as told, as the answer may not reach the AI app
 * whole (the relay joins a group's `list_tabs` without their notes).
 */
export type NeverAskLine = (
	client: ToolCallClient | undefined,
	how?: "once" | "may-be-lost",
) => Promise<string | undefined>;

/** Says it, and remembers which AI apps (by their grant) had it since it went on. */
export function neverAskLine(neverAsk: Pick<NeverAsk, "active">): NeverAskLine {
	let told = { since: 0, grants: new Set<string>() };
	return async (client, how) => {
		const since = await neverAsk.active();
		if (since === undefined) return undefined;
		if (told.since !== since) told = { since, grants: new Set() };
		const grant = client?.kind === "relay" ? client.grantId : "";
		if (how === "once" && told.grants.has(grant)) return undefined;
		if (how !== "may-be-lost") told.grants.add(grant);
		return NEVER_ASK_NOW;
	};
}
