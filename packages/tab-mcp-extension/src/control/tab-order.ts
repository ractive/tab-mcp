/**
 * Where Tab moves the focus (L11 of the code review of 0.6.0): the
 * browser's order as the HTML standard's sequential focus navigation has
 * it. Each scope (the document, an open shadow root, a slot) is ordered on
 * its own: first its elements with a positive `tabindex`, lowest first,
 * then the others as the page has them. A shadow root's content comes
 * where its host is, a slot's where the slot is; a host with a negative
 * `tabindex` leaves its content out.
 *
 * One function for the question at level 3, the risk check and the key
 * press. The page can still move the focus elsewhere: the question's step
 * is bound to the element it named (`Engine.#bound`), so a key that would
 * act on another one is asked about again. What
 * it cannot see: a closed shadow root (its host is a plain element here,
 * the focus passes over what is in it), and a frame's content (Tab stops
 * at the frame; from inside a frame it goes round there). Not followed
 * either: a group of radio buttons is one stop in a browser, and an area
 * that scrolls is one too.
 */

import { closestFlat } from "./flat.ts";
import { takesNoInput } from "./outline.ts";

/** What takes the focus: controls, links, editors, and what has a `tabindex`. */
const FOCUSABLE =
	"a[href], area[href], button, input:not([type=hidden]), select, textarea, summary, iframe, audio[controls], video[controls], [tabindex]";
const EDITOR = "[contenteditable]:not([contenteditable=false])";

/** An editor's outermost element: Chrome gives it no `tabIndex`, though Tab stops there. */
const isEditor = (element: Element): boolean =>
	element.matches(EDITOR) &&
	(element.parentElement as HTMLElement | null)?.isContentEditable !== true;

/** Whether `element` can have the focus at all (a `tabindex="-1"` too, which only a press or the page gives it). */
export const canFocus = (element: Element): boolean =>
	((element.matches(FOCUSABLE) &&
		((element as HTMLElement).tabIndex >= 0 ||
			element.hasAttribute("tabindex"))) ||
		isEditor(element)) &&
	!takesNoInput(element);

/** Whether Tab stops at `element` as it shows now. */
function takesFocus(element: Element): boolean {
	return (
		canFocus(element) &&
		((element as HTMLElement).tabIndex >= 0 ||
			(isEditor(element) && !element.hasAttribute("tabindex"))) &&
		element.getClientRects().length > 0 &&
		(typeof element.checkVisibility !== "function" ||
			element.checkVisibility({ visibilityProperty: true }))
	);
}

/** The `tabindex` the page wrote on `element`; 0 where there is none. */
function written(element: Element): number {
	const value = Number.parseInt(element.getAttribute("tabindex") ?? "", 10);
	return Number.isNaN(value) ? 0 : value;
}

/** The stops among `roots` and what is in them, one scope, in Tab's order. `from` counts as one, wherever the focus is. */
function stopsOf(
	roots: Iterable<Element>,
	from: Element | undefined,
): Element[] {
	const found: { index: number; stops: Element[] }[] = [];
	const visit = (element: Element): void => {
		if ((element as HTMLElement).inert) return;
		const own = element === from || takesFocus(element) ? [element] : [];
		const shadow = element.shadowRoot;
		if (shadow) {
			// Its light children show in its slots, so they come up there.
			const index = written(element);
			const inside = index < 0 ? [] : stopsOf(shadow.children, from);
			const host = shadow.delegatesFocus && element !== from ? [] : own;
			found.push({ index: Math.max(0, index), stops: [...host, ...inside] });
			return;
		}
		if (element.localName === "slot" && element.getRootNode().nodeType === 11) {
			const assigned = (element as HTMLSlotElement).assignedElements();
			found.push({
				index: 0,
				stops: stopsOf(assigned.length > 0 ? assigned : element.children, from),
			});
			return;
		}
		if (own.length > 0)
			found.push({
				index: Math.max(0, (element as HTMLElement).tabIndex),
				stops: own,
			});
		for (const child of element.children) visit(child);
	};
	for (const root of roots) visit(root);
	// `sort` keeps the page's order among equals.
	const first = found
		.filter(({ index }) => index > 0)
		.sort((a, b) => a.index - b.index);
	return [...first, ...found.filter(({ index }) => index === 0)].flatMap(
		({ stops }) => stops,
	);
}

/** The first element in `root` that Tab stops at. */
export const firstStop = (root: ShadowRoot): Element | undefined =>
	stopsOf(root.children, undefined)[0];

/**
 * The open modal dialog, outside which nothing takes the focus: the one
 * `from` is in, else of several the one on top (the others are inert).
 */
function modalOf(from: Element): Element | undefined {
	const document = from.ownerDocument;
	try {
		const around = closestFlat(from, "dialog:modal");
		if (around) return around;
		const open = [...document.querySelectorAll("dialog:modal")];
		return (
			open.find((dialog) => {
				const box = dialog.getBoundingClientRect();
				const at = document.elementFromPoint(
					box.left + box.width / 2,
					box.top + box.height / 2,
				);
				return at !== null && dialog.contains(at);
			}) ?? open.at(-1)
		);
	} catch {
		return undefined; // Not in this browser (happy-dom).
	}
}

/**
 * The element Tab (`back`: Shift+Tab) moves the focus to from `from`, in
 * its document; past the last one the first, as there is no browser window
 * to go on to. Undefined: nothing takes the focus.
 */
export function nextFocus(
	from: Element,
	back: boolean,
): HTMLElement | undefined {
	const { body, documentElement } = from.ownerDocument;
	// Nothing focused: from the start (or the end) of the page.
	const stops = stopsOf(
		[modalOf(from) ?? documentElement],
		from === body ? undefined : from,
	);
	const at = stops.indexOf(from);
	const count = stops.length;
	const next =
		at < 0
			? stops[back ? count - 1 : 0]
			: stops[(at + (back ? -1 : 1) + count) % count];
	return next === from && !takesFocus(from)
		? undefined
		: (next as HTMLElement | undefined);
}
