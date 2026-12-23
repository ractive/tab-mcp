/**
 * What the last screenshot showed (`noteView`), kept in each document of
 * the tab: how far everything in it was scrolled then, and where what
 * showed was. A point is read off that picture, so once something around
 * it has scrolled, another thing may be there, and a click at the point
 * would hit it.
 *
 * Only scrolling is known: a page that moves its content otherwise (a map,
 * a canvas grid, a layout that changed) is not noticed, nor is a window of
 * another size. A picture for one AI app counts for all of them.
 */

import { VIEW_GLOBAL } from "./protocol.ts";

/** The view at a screenshot. */
export interface SeenView {
	/** The screenshot it was noted for. */
	run: string;
	/** When it was noted (`Date.now()`). */
	at: number;
	/**
	 * Whether something `element` is in, or its own content, has scrolled
	 * since, and the element is not where it was with what it showed (as what
	 * is fixed on the screen is, or a feed's entry the browser keeps in place
	 * when others come in above it).
	 */
	moved(element: Element): boolean;
}

/** What the extension keeps in a document, in its isolated world (`VIEW_GLOBAL`). */
export interface KeptView {
	/** Noted, its picture not sent yet. */
	pending?: SeenView | undefined;
	/** The last picture's. */
	seen?: SeenView | undefined;
}

/** What an element showed: its box in its page's viewport, and what one without children says. */
interface Place {
	box: number[];
	says: string;
}

/**
 * Runs in every frame right before the browser's capture: no closure, its
 * arguments only (`page` is the tests'). It reads every element, so it ends
 * after `budget` ms, and then nothing is noted.
 */
export function noteView(
	global: string,
	run: string,
	budget: number,
	page: Document = document,
): void {
	const all = globalThis as unknown as Record<string, KeptView | undefined>;
	const kept = all[global] ?? {};
	all[global] = kept;
	kept.pending = undefined;
	const deadline = performance.now() + budget;
	/** What was there; one that came later says nothing of scrolling. */
	const there = new WeakSet<Element>();
	/** How far each scrolled one was; another one that was there was at its start. */
	const offsets = new WeakMap<Element, { left: number; top: number }>();
	/** Where those in the viewport were. */
	const places = new WeakMap<Element, Place>();
	const boxOf = (element: Element): number[] => {
		const { left, top, width, height } = element.getBoundingClientRect();
		return [left, top, width, height];
	};
	const saysOf = (element: Element): string =>
		element.childElementCount > 0
			? ""
			: `${(element.textContent ?? "").slice(0, 100)} ${(element.getAttribute("src") ?? "").slice(-100)}`;
	/** False: out of time. */
	const visit = (root: Document | ShadowRoot): boolean => {
		const view = (root.ownerDocument ?? (root as Document)).defaultView;
		const [across, down] = [view?.innerWidth ?? 0, view?.innerHeight ?? 0];
		for (const element of root.querySelectorAll("*")) {
			if (performance.now() > deadline) return false;
			// What the browser has not laid out (content-visibility: auto) would
			// be laid out for the question, which takes seconds in a long list.
			if (
				element.checkVisibility?.({ contentVisibilityAuto: true }) !== false
			) {
				there.add(element);
				const { scrollLeft: left, scrollTop: top } = element;
				if (left !== 0 || top !== 0) offsets.set(element, { left, top });
				const box = boxOf(element);
				const [x = 0, y = 0, width = 0, height = 0] = box;
				if (x < across && y < down && x + width > 0 && y + height > 0)
					places.set(element, { box, says: saysOf(element) });
			}
			if (element.shadowRoot && !visit(element.shadowRoot)) return false;
			let inner: Document | null = null;
			try {
				inner = (element as HTMLIFrameElement).contentDocument ?? null;
			} catch {
				// Another site's: noted by itself.
			}
			if (inner && !visit(inner)) return false;
		}
		return true;
	};
	if (!visit(page)) return;
	// Two pixels: a zoomed page rounds.
	const near = (a: number, b: number) => Math.abs(a - b) <= 2;
	/** Where it was, and as large. */
	const placed = (element: Element): boolean => {
		const was = places.get(element)?.box;
		return boxOf(element).every((n, i) => near(n, was?.[i] ?? Number.NaN));
	};
	/** `placed`, with everything that shows in it: what it was, saying what it said. */
	const same = (element: Element): boolean =>
		placed(element) &&
		places.get(element)?.says === saysOf(element) &&
		[...element.children, ...(element.shadowRoot?.children ?? [])].every(
			(child) => {
				const [, , width, height] = boxOf(child);
				return (width === 0 && height === 0) || same(child);
			},
		);
	/** What `element` is in, within its page. */
	const around = (element: Element): Element | null => {
		const root = element.getRootNode();
		return (
			element.assignedSlot ??
			element.parentElement ??
			(root.nodeType === 11 ? ((root as ShadowRoot).host ?? null) : null)
		);
	};
	/**
	 * Whether `element` stayed where it was while `scroller` around it
	 * scrolled: with what it is in that stayed too, as a list may use the
	 * same row again, at the same place, for another entry.
	 */
	const stayed = (element: Element, scroller: Element): boolean => {
		let whole = element;
		for (
			let next = around(whole);
			next !== null && next !== scroller && placed(next);
			next = around(next)
		)
			whole = next;
		return same(whole);
	};
	const moved = (start: Element): boolean => {
		/** What the point is on in the page being looked at: `start`, then the frame it is in. */
		let on = start;
		let node: Element | null = start;
		while (node) {
			const at: Element = node;
			// A field scrolls its own text as it is typed into; it stays where it is.
			const field =
				at === start &&
				(at.localName === "input" || at.localName === "textarea");
			const was = offsets.get(at) ?? { left: 0, top: 0 };
			if (
				!field &&
				there.has(at) &&
				!(near(at.scrollLeft, was.left) && near(at.scrollTop, was.top)) &&
				(at === on || !stayed(on, at))
			)
				return true;
			node = around(at);
			// The pages around `page` have notes of their own.
			if (node === null && at.ownerDocument !== page) {
				node = at.ownerDocument.defaultView?.frameElement ?? null;
				if (node) on = node;
			}
		}
		return false;
	};
	kept.pending = { run, at: Date.now(), moved };
}

/**
 * Runs in every frame once `run`'s picture is made: its view counts from
 * now on. A frame without one, or that noted it after `until`, when the
 * picture was taken, keeps none, not an older picture's.
 */
export function keepView(global: string, run: string, until: number): void {
	const kept = (globalThis as unknown as Record<string, KeptView | undefined>)[
		global
	];
	if (!kept) return;
	const { pending } = kept;
	const noted = pending?.run === run;
	kept.seen = noted && pending.at <= until ? pending : undefined;
	if (noted) kept.pending = undefined;
}

/** Whether the last screenshot showed something else at `element` (`SeenView.moved`); false without one. */
export function scrolledSince(element: Element): boolean {
	const kept = (globalThis as unknown as Record<string, KeptView | undefined>)[
		VIEW_GLOBAL
	];
	return kept?.seen?.moved(element) === true;
}
