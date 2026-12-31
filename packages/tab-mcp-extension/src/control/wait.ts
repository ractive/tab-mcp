import { closestFlat, flatParent, inFlat, queryFlat } from "./flat.ts";
import { isOwn } from "./own.ts";

/**
 * The waits after a step (iteration 57, PR 2c), by kind of step, as the
 * performance plan decided them, on a clock that does not slow down in a
 * hidden tab. A hidden page's timers run once a second, so a wait made of
 * the page's own timers takes a second or more; the engine instead asks
 * the extension's worker for each tick (`runtime.sendMessage`), whose
 * timers run on time, and reads the time itself (`Date.now`, not slowed).
 * Mutation observers are not slowed either. Measured in Chrome and Firefox,
 * hidden for seconds and for over five minutes: research note, "PR 2c".
 */

/** Wait about `ms` milliseconds. */
export type Tick = (ms: number) => Promise<void>;

/** The page's own timers (tests, and when the worker does not answer). */
export const timerTick: Tick = (ms) =>
	new Promise((resolve) => setTimeout(resolve, ms));

/** The message the worker answers after `ms` (at most `MAX_TICK_MS`) on its own timer. */
export interface TickMessage {
	tabMcpTick: number;
}

export const MAX_TICK_MS = 100;

export function isTickMessage(message: unknown): message is TickMessage {
	return (
		typeof message === "object" &&
		message !== null &&
		typeof (message as TickMessage).tabMcpTick === "number"
	);
}

/**
 * Ticks from the worker; the page's timers when it does not answer (a
 * worker that is starting again, an extension being updated).
 */
export function workerTick(
	send: (message: TickMessage) => Promise<unknown>,
): Tick {
	return async (ms) => {
		try {
			await send({ tabMcpTick: ms });
		} catch {
			await timerTick(ms);
		}
	};
}

/** How often a wait looks again. */
export const POLL_MS = 25;
/** A click, Enter or a submit: a reaction (a mutation, the address, focus, navigating) within this. */
export const REACTION_MS = 100;
/** None by then: this much longer before "the page did not react". */
export const LATE_MS = 600;
/**
 * After a reaction: until this long without a mutation. The plan's 100 ms
 * ends before a request's answer comes back (150 ms in the measurement), so
 * the answer was not in the page yet; 300 ms, as before, on the worker's clock.
 */
export const QUIET_MS = 300;
/** A wait ends here at the latest, said as "still changing". */
export const CAP_MS = 2_000;
/** A scroll: the next frame. */
export const SCROLL_MS = 50;
/** A step followed by another: until the next one's element can be acted on, at most this. */
export const READY_MS = 2_000;

/** A `wait_for` step: until its text shows (or no longer does), at most this. */
export const WAIT_FOR_MS = 5_000;
/** A read right after a navigation: until the page is quiet, at most this (finding 3 of iteration 59). */
export const READABLE_MS = 2_000;

/** The waits' times (tests shorten them). */
export interface Waits {
	reaction: number;
	late: number;
	quiet: number;
	cap: number;
	scroll: number;
	ready: number;
	poll: number;
	waitFor: number;
	/** How long a page may take to open a field for a click or a character. */
	field: number;
	readable: number;
}

const FIELD_OPENS_MS = 500;

export const WAITS: Waits = {
	reaction: REACTION_MS,
	late: LATE_MS,
	quiet: QUIET_MS,
	cap: CAP_MS,
	scroll: SCROLL_MS,
	ready: READY_MS,
	poll: POLL_MS,
	waitFor: WAIT_FOR_MS,
	field: FIELD_OPENS_MS,
	readable: READABLE_MS,
};

/** What a watch observes: everything. */
const OPTIONS: MutationObserverInit = {
	subtree: true,
	childList: true,
	attributes: true,
	characterData: true,
};

/** What pages draw while the content is on its way, by its attributes and by a component's name (`sl-spinner`). */
const STAND_IN =
	'[aria-busy="true"], [role="progressbar"], [class*="skeleton" i], [class*="spinner" i], [class*="loading" i], [class*="loader" i], [class*="placeholder" i], [class*="shimmer" i], [class~="animate-pulse"], [class~="animate-spin"]';
const STAND_IN_TAG = /spinner|skeleton|progress|loader|loading/;
/** Words that say so ("Loading", "Wird gespeichert"). */
const ON_ITS_WAY =
	/^(loading|saving|sending|processing|searching|uploading|working|fetching|please wait|lädt|laden|wird |bitte warten|chargement|envoi|veuillez patienter|caricamento|attendere)/i;
/** Words that go on ("Saving orders…"): not a control's, which opens something ("Rename…"). */
const GOES_ON = /^.{1,60}(…|\.\.\.)$/;
const CONTROL =
	'a, button, summary, option, [role="button"], [role="link"], [role="option"], [role="tab"], [role^="menuitem"]';
const FIELD = "button, input:not([type=hidden]), select, textarea";
/** More added or removed elements than this are not looked through. */
const MAX_BROUGHT = 500;

/** The words directly in `element`, not those of the elements in it. */
function ownWords(element: Element): string {
	let words = "";
	for (let node = element.firstChild; node; node = node.nextSibling)
		if (node.nodeType === 3) words += node.nodeValue ?? "";
	return words.trim();
}

/** Mutations in the document while a step and its wait run: how many, the last one's time. */
export class Mutations {
	count = 0;
	last = 0;
	/** Elements added outside the step's own, and what was taken away. */
	readonly #added = new Set<Element>();
	readonly #removed = new Set<Element>();
	readonly #target: Element | undefined;
	readonly #observer: MutationObserver | undefined;
	/** What is observed (once each). */
	readonly #observed = new Set<Node>();

	/**
	 * Of the document, of `roots` (the open shadow roots and same-origin
	 * frames' documents the last walk went into: a change in another
	 * component or in a frame is the page's reaction too), and of the roots
	 * `target` is in (a component that draws again inside its own root): a
	 * document's observer does not see into them.
	 */
	constructor(
		document: Document,
		target?: Element,
		roots: Iterable<Document | ShadowRoot> = [],
	) {
		this.#target = target;
		const Observer = document.defaultView?.MutationObserver;
		this.#observer = Observer
			? new Observer((records) => this.#count(records))
			: undefined;
		const observe = (root: Node) => this.observe(root);
		observe(document);
		for (const root of roots) observe(root);
		for (let node: Node | undefined | null = target; node; ) {
			const root = node.getRootNode();
			if (root === node || root === document) break;
			observe(root);
			// Up through a shadow root's host, or a same-origin frame's element.
			node =
				"host" in root
					? (root as ShadowRoot).host
					: (root as Document).defaultView?.frameElement;
		}
	}

	/** Watch `root` too (a shadow root or a frame's document found since). */
	observe(root: Node): void {
		if (this.#observed.has(root)) return;
		this.#observed.add(root);
		try {
			this.#observer?.observe(root, OPTIONS);
		} catch {
			// A frame's document gone meanwhile.
		}
	}

	/** Count the page's records; the extension's own frame coming and going is not the page's. */
	#count(records: MutationRecord[]): void {
		const own = (node: Node) => isOwn(node);
		const pages = records.filter(
			(record) =>
				!isOwn(record.target) &&
				!(
					record.type === "childList" &&
					record.addedNodes.length + record.removedNodes.length > 0 &&
					Array.from(record.addedNodes).every(own) &&
					Array.from(record.removedNodes).every(own)
				),
		);
		if (pages.length === 0) return;
		this.count += pages.length;
		this.last = Date.now();
		for (const { type, target, addedNodes, removedNodes } of pages) {
			if (type !== "childList") continue;
			if (this.#added.size > MAX_BROUGHT || this.#removed.size > MAX_BROUGHT)
				break;
			for (const node of removedNodes)
				if (node.nodeType === 1) this.#removed.add(node as Element);
			const at = target.nodeType === 11 ? (target as ShadowRoot).host : target;
			if (this.#target !== undefined && inFlat(at, this.#target)) continue;
			for (const node of addedNodes)
				if (node.nodeType === 1) this.#added.add(node as Element);
		}
	}

	/**
	 * Whether the page now shows something new outside the step's own
	 * element (a menu, a dialog, a message, a view), with words or controls
	 * the user sees, and no stand-in for what is still loading: the step's
	 * result is there. Not what only took the place of the same words (a list
	 * or the pressed button drawn again), nor an empty box (a backdrop, a
	 * container the page fills later).
	 */
	brought(shows: (element: Element) => boolean): boolean {
		if (this.#added.size > MAX_BROUGHT || this.#removed.size > MAX_BROUGHT)
			return false;
		try {
			const before = new Set(
				[...this.#removed].map((one) => (one.textContent ?? "").trim()),
			);
			let found = false;
			for (const one of this.#added) {
				// One in another that was added is read with that one.
				if (!one.isConnected || this.#inAdded(one)) continue;
				const again = before.has((one.textContent ?? "").trim());
				for (const part of [one, ...queryFlat(one, "*")]) {
					const words = ownWords(part);
					const standIn =
						part.matches(STAND_IN) ||
						STAND_IN_TAG.test(part.localName) ||
						ON_ITS_WAY.test(words) ||
						(GOES_ON.test(words) && closestFlat(part, CONTROL) === null);
					if (standIn && shows(part)) return false;
					if (!found && !again && (words !== "" || part.matches(FIELD)))
						found = shows(part);
				}
			}
			return found;
		} catch {
			// A form whose field is named as what is asked of it here ("matches").
			return false;
		}
	}

	#inAdded(element: Element): boolean {
		for (let up = flatParent(element); up; up = flatParent(up))
			if (this.#added.has(up as Element)) return true;
		return false;
	}

	/** Take records not yet delivered (a handler that ran just now). */
	flush(): void {
		const pending = this.#observer?.takeRecords();
		if (pending && pending.length > 0) this.#count(pending);
	}

	stop(): void {
		this.flush();
		this.#observer?.disconnect();
	}
}
