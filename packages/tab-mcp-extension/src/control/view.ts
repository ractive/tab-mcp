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
	 * since, and the browser did not keep the element where it was, in a part
	 * fixed on the screen that shows what it showed.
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

/** Where an element was in its page's viewport, and for one that showed what it said itself. */
interface Place {
	box: number[];
	says?: string;
}

/**
 * Runs in every frame right before the browser's capture: no closure, its
 * arguments only (`page` is the tests'). It reads every element, so it ends
 * after `budget` ms: without the places, every scroll counts; without the
 * offsets, nothing is noted.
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
	const there: Element[] = [];
	/** Those not laid out, not shown, or without a box of their own (a slot). */
	const bare: Element[] = [];
	/** How far each scrolled one was; another one that was there was at its start. */
	const offsets = new WeakMap<Element, { left: number; top: number }>();
	/** False: out of time. */
	const visit = (root: Document | ShadowRoot): boolean => {
		for (const element of root.querySelectorAll("*")) {
			if (performance.now() > deadline) return false;
			// What the browser has not laid out (content-visibility: auto) would
			// be laid out for the question, which takes seconds in a long list.
			if (element.checkVisibility?.({ contentVisibilityAuto: true }) === false)
				bare.push(element);
			else {
				there.push(element);
				const { scrollLeft: left, scrollTop: top } = element;
				if (left !== 0 || top !== 0) offsets.set(element, { left, top });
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

	const styleOf = (element: Element) =>
		element.ownerDocument.defaultView?.getComputedStyle(element);
	const boxOf = (element: Element): number[] => {
		const { left, top, width, height } = element.getBoundingClientRect();
		return [left, top, width, height];
	};
	/** Without a box of its own, its children drawn all the same: a slot, say. */
	const boxless = (element: Element) =>
		styleOf(element)?.display === "contents";
	const inView = (element: Element, box: number[]): boolean => {
		const [x = 0, y = 0, width = 0, height = 0] = box;
		const view = element.ownerDocument.defaultView;
		return (
			x < (view?.innerWidth ?? 0) &&
			y < (view?.innerHeight ?? 0) &&
			x + width > 0 &&
			y + height > 0
		);
	};
	/** What is drawn in it: a slot's are the page's own. */
	const nodesIn = (element: Element): Node[] => {
		const given =
			element.localName === "slot"
				? (element as HTMLSlotElement).assignedNodes()
				: [];
		return given.length > 0
			? given
			: [...element.childNodes, ...(element.shadowRoot?.childNodes ?? [])];
	};
	/** What it says itself: its own text, its value, its attributes but how it is drawn. */
	const saysOf = (element: Element): string => {
		const short = (text: string) =>
			text.length > 200 ? `${text.length} ${text.slice(-200)}` : text;
		const says = nodesIn(element)
			.filter((node) => node.nodeType === 3)
			.map((node) => short(node.nodeValue ?? ""));
		// Not `value` either: a password may be in it.
		for (const { name, value } of element.attributes)
			if (!["style", "class", "value"].includes(name))
				says.push(`${name}=${short(value)}`);
		const { type, value } = element as HTMLInputElement;
		if (typeof value === "string" && type !== "password")
			says.push(short(value));
		return says.join("\n");
	};

	/** What `element` is in, within its page. */
	const around = (element: Element): Element | null => {
		const root = element.getRootNode();
		return (
			element.assignedSlot ??
			element.parentElement ??
			(root.nodeType === 11 ? ((root as ShadowRoot).host ?? null) : null)
		);
	};
	const places = new WeakMap<Element, Place>();
	/** Whether `places` has them all. */
	let placed = true;
	for (const element of there) {
		if (performance.now() > deadline) {
			placed = false;
			break;
		}
		const box = boxOf(element);
		places.set(
			element,
			inView(element, box) ? { box, says: saysOf(element) } : { box },
		);
	}
	for (const element of bare) {
		if (performance.now() > deadline) placed = false;
		if (!placed) break;
		// Only in what showed: asking for the style of what is not laid out is slow.
		const outer = around(element);
		if (outer && places.get(outer)?.says !== undefined && boxless(element))
			places.set(element, { box: [], says: saysOf(element) });
	}
	const known = new WeakSet(there);

	// Two pixels: a zoomed page rounds.
	const near = (a: number, b: number) => Math.abs(a - b) <= 2;
	/** When a check gives up: then the point is refused. */
	let checkUntil = 0;
	/** Whether what shows of `element`, and of all in it, is what showed, at the same place. */
	const same = (element: Element): boolean => {
		if (performance.now() > checkUntil) return false;
		// Not laid out, as in `visit`: it does not show.
		const out =
			element.checkVisibility?.({ contentVisibilityAuto: true }) === false;
		if (out && !boxless(element)) return true;
		const box = boxOf(element);
		const was = places.get(element);
		const children = () =>
			nodesIn(element).every(
				(node) => node.nodeType !== 1 || same(node as Element),
			);
		if (box[2] === 0 && box[3] === 0 && boxless(element))
			return was?.says === saysOf(element) && children();
		// Out of sight, or without a size: only what is in it may show.
		if (!inView(element, box) && (was === undefined || was.says === undefined))
			return children();
		return (
			was !== undefined &&
			was.box.every((n, i) => near(n, box[i] as number)) &&
			was.says === saysOf(element) &&
			// What it draws is not known.
			!["canvas", "embed", "object"].includes(element.localName) &&
			children()
		);
	};
	/**
	 * Whether `element` surely stayed as it was while `scroller` around it
	 * scrolled from `was`. That it is where it was is not enough: a list may
	 * use the same row again, at the same place, for another entry. So only
	 * where the browser keeps it there: in a part that is fixed, or sticks in
	 * the direction it scrolled, with all of that part as it was. Not an entry
	 * kept in place while others come in above it (scroll anchoring): a log
	 * that follows its end and uses its rows again looks the same.
	 */
	const stayed = (
		element: Element,
		scroller: Element,
		was: { left: number; top: number } | undefined,
	): boolean => {
		if (!placed) return false;
		const across = !near(scroller.scrollLeft, was?.left ?? 0);
		const down = !near(scroller.scrollTop, was?.top ?? 0);
		/** The outermost part that is held. */
		let held: Element | undefined;
		for (
			let at: Element | null = element;
			at !== null && at !== scroller;
			at = around(at)
		) {
			const style = styleOf(at);
			const sticks = (one = "auto", other = "auto") =>
				one !== "auto" || other !== "auto";
			if (
				style?.position === "fixed" ||
				(style?.position === "sticky" &&
					(!down || sticks(style.top, style.bottom)) &&
					(!across || sticks(style.left, style.right)))
			)
				held = at;
		}
		checkUntil = performance.now() + budget;
		return held !== undefined && same(held);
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
			const was = offsets.get(at);
			if (
				!field &&
				known.has(at) &&
				!(
					near(at.scrollLeft, was?.left ?? 0) &&
					near(at.scrollTop, was?.top ?? 0)
				) &&
				(at === on || !stayed(on, at, was))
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
