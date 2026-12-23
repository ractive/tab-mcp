/**
 * The focus events a page misses while its window is not in front.
 *
 * The browsers send focus, blur, focusin and focusout only in the window
 * and tab the user is in. Elsewhere `element.focus()` moves the focus
 * (`document.activeElement`), and the page hears nothing: a field whose
 * suggestions open on focus stays shut (found on sbb.ch). An AI app mostly
 * works while the user is in another window, so the engine tells the page
 * itself, for the moves its own steps make and those the page makes in
 * answer to them.
 */

import { isOwn } from "./own.ts";

/** The focused element, through open shadow roots and same-origin frames. */
export function deepActive(document: Document): Element | null {
	let element = document.activeElement;
	for (;;) {
		if (element?.shadowRoot?.activeElement) {
			element = element.shadowRoot.activeElement;
			continue;
		}
		if (element?.localName !== "iframe" && element?.localName !== "frame")
			return element;
		let inner: Element | null = null;
		try {
			const framed = (element as HTMLIFrameElement).contentDocument;
			inner = framed?.activeElement ?? null;
			if (inner === framed?.body) inner = null;
		} catch {
			inner = null;
		}
		if (!inner) return element;
		element = inner;
	}
}

/** Whether `active` is an element with the focus, not a document or a frame that stands for "nothing". */
export const holdsFocus = (active: Element): boolean =>
	active !== active.ownerDocument.body &&
	active !== active.ownerDocument.documentElement &&
	active.localName !== "iframe" &&
	active.localName !== "frame";

/** A page whose handlers move the focus back and forth for ever is left at this. */
const MOST_MOVES = 5;

export class PageFocus {
	readonly #document: () => Document;
	readonly #watched = new WeakSet<object>();
	/** The element the page was last told has the focus, by the browser or by `tell`. */
	#heard: Element | undefined;
	/** Where the focus was at the last look. */
	#seen: Element | undefined;

	constructor(document: () => Document) {
		this.#document = document;
	}

	/** Hear the focus events in `view` (the top window, a same-origin frame's): the browser's too. */
	watch(view: Window): void {
		if (this.#watched.has(view)) return;
		this.#watched.add(view);
		const on = (type: string, hear: (target: Element) => void) =>
			view.addEventListener(
				type,
				(event) => {
					const [target] = event.composedPath();
					// The window's own have the window or the document for a target.
					if ((target as Node | undefined)?.nodeType === 1)
						hear(target as Element);
				},
				{ capture: true, passive: true },
			);
		on("focus", (target) => {
			this.#heard = target;
		});
		on("blur", (target) => {
			if (this.#heard === target) this.#heard = undefined;
		});
	}

	#now(): Element | undefined {
		const active = deepActive(this.#document());
		return active && holdsFocus(active) && !isOwn(active) ? active : undefined;
	}

	/**
	 * A run begins: where the focus is by then is no doing of a step, unless
	 * the page moved it from where it was last told.
	 */
	begin(): void {
		if (this.#heard === undefined) this.#seen = this.#now();
		else this.follow();
	}

	/** The page may have moved the focus: tell it if so. */
	follow(): void {
		if (this.#now() !== this.#seen) this.tell();
	}

	/** A step put the focus where it is now: tell the page, unless the browser did. */
	tell(): void {
		for (let moves = 0; moves < MOST_MOVES; moves++) {
			const now = this.#now();
			this.#seen = now;
			const was = this.#heard?.isConnected ? this.#heard : undefined;
			if (now === was) return;
			// The user is in this page: the browser tells it.
			if ((now?.ownerDocument ?? this.#document()).hasFocus()) {
				this.#heard = now;
				return;
			}
			this.#heard = now;
			if (was) this.#send(was, ["blur", "focusout"], now);
			// The page may have moved the focus in answer: the next round tells of that.
			if (now && now === this.#now())
				this.#send(now, ["focus", "focusin"], was);
		}
	}

	#send(target: Element, types: string[], related: Element | undefined): void {
		const view = target.ownerDocument.defaultView;
		if (!view) return;
		for (const type of types)
			target.dispatchEvent(
				new view.FocusEvent(type, {
					bubbles: type.startsWith("focus") && type !== "focus",
					composed: true,
					relatedTarget:
						related?.ownerDocument === target.ownerDocument ? related : null,
					view,
				}),
			);
	}
}
