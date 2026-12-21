/**
 * Whether the panel's port to the worker still carries the worker's state.
 * The panel shows the last state it got: a port that died without
 * `onDisconnect` (Firefox can end its event page, say after the computer
 * slept, without telling the sidebar; the alarm then starts a new one that
 * connects to the relay) left it at "Connection lost · reconnecting…" while
 * calls worked. So while on screen the panel asks for the state again
 * (`sync`) when it has heard nothing for `SYNC_MS`, at once when it comes
 * back on screen, and connects again when no answer comes in `ANSWER_MS`.
 * In every browser, not only Firefox: Chrome's ports do tell of their
 * end, but a state the worker failed to send is caught all the same. Each
 * `sync` also resets the worker's idle timer (Firefox's event page,
 * Chrome's and Edge's service worker): a panel on screen keeps the worker
 * running, also with AI access off.
 */

/** Heard nothing from the worker this long while on screen: ask for the state. */
export const SYNC_MS = 15_000;

/** No answer this long after asking: the port is dead, connect again. */
export const ANSWER_MS = 5_000;

/** What to do now: ask for the state, connect again, or nothing. */
export type LivenessStep = "ask" | "reconnect" | "wait";

export class Liveness {
	#heard: number;
	#asked: number | undefined;

	constructor(now: number) {
		this.#heard = now;
	}

	/** A message came from the worker (or a new port was opened). */
	heard(now: number): void {
		this.#heard = now;
		this.#asked = undefined;
	}

	/**
	 * The step at `now`; `soon`: the panel just came on screen, ask at once
	 * unless an answer is awaited already.
	 */
	check(now: number, soon = false): LivenessStep {
		if (this.#asked !== undefined) {
			if (now - this.#asked < ANSWER_MS) return "wait";
			this.heard(now);
			return "reconnect";
		}
		if (!soon && now - this.#heard < SYNC_MS) return "wait";
		this.#asked = now;
		return "ask";
	}
}
