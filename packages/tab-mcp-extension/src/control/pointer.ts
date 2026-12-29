/**
 * The pointer in the page (finding 7 of iteration 59): press, move and
 * release as a mouse does, with synthetic events (`isTrusted: false`), on
 * the engine's clock. A click is a press and a release at the element's
 * centre (its row's, for one the page shows only on hover); `reach` is the
 * guard before it: the element shows, and nothing covers that point.
 *
 * PR 7 (decision A) builds the hover step, the click at a point and the
 * drag on it: `hover` moves the pointer over an element with the events a
 * mouse sends on its way (over, enter, move; out and leave where it was);
 * `hitAt` finds what is at a point of the viewport, through open shadow
 * roots and same-origin frames, and says where a frame of another site is;
 * `drag` presses, moves along a path one tick a point and releases, or,
 * where the element pressed is draggable and the page lets it, runs HTML
 * drag and drop with a `DataTransfer` (dragstart to dragend). These are
 * not the user's input: a page that checks `isTrusted`, and some canvas
 * libraries, ignore them; CSS `:hover` does not apply (the outline's
 * `[hover]` marks stand for that).
 */

import { type Capture, POINTER_ID, watchCapture } from "./capture.ts";
import { closestFlat, documentsUp, flatParentElement, inFlat } from "./flat.ts";
import type { PageFocus } from "./focus.ts";
import { frameSite } from "./frame-path.ts";
import { hoverRow } from "./hover.ts";
import { isOwn } from "./own.ts";
import type { Point } from "./protocol.ts";
import { canFocus, firstStop } from "./tab-order.ts";
import type { Tick } from "./wait.ts";

export type { Point };

/** Between two points of a drag, this long: about a frame, as a mouse moves. */
export const MOVE_MS = 16;

/** The centre of `element`'s box. */
export function centre(element: Element): Point {
	const rect = element.getBoundingClientRect();
	return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/** Whether `point` is in the viewport of `document`. */
export function inViewport(document: Document, point: Point): boolean {
	const view = document.defaultView;
	if (!view) return false;
	return (
		point.x >= 0 &&
		point.y >= 0 &&
		point.x < view.innerWidth &&
		point.y < view.innerHeight
	);
}

/** The element at `point` through open shadow roots; the extension's frame is not one. */
export function elementAt(document: Document, point: Point): Element | null {
	let element =
		document.elementsFromPoint(point.x, point.y).find((e) => !isOwn(e)) ?? null;
	while (element?.shadowRoot) {
		const inner = element.shadowRoot.elementFromPoint(point.x, point.y);
		if (!inner || inner === element) break;
		element = inner;
	}
	return element;
}

/** Elements whose content is another document (a frame), or a plugin's. */
const FRAMES = new Set(["iframe", "frame", "object", "embed"]);

/**
 * Where a frame's own viewport is in its page's: its content box's top
 * left corner, and how much the page scales the frame.
 */
function viewportOf(
	frame: Element,
): Point & { scaleX: number; scaleY: number } {
	const rect = frame.getBoundingClientRect();
	const style = frame.ownerDocument.defaultView?.getComputedStyle(frame);
	const { offsetWidth, offsetHeight } = frame as HTMLElement;
	const scaleX = (offsetWidth > 0 && rect.width / offsetWidth) || 1;
	const scaleY = (offsetHeight > 0 && rect.height / offsetHeight) || 1;
	const left =
		(frame.clientLeft || 0) +
		(Number.parseFloat(style?.paddingLeft ?? "") || 0);
	const top =
		(frame.clientTop || 0) + (Number.parseFloat(style?.paddingTop ?? "") || 0);
	return {
		x: rect.left + left * scaleX,
		y: rect.top + top * scaleY,
		scaleX,
		scaleY,
	};
}

/** Whether `element` is drawn turned or skewed, by itself or what it is in. */
function turned(element: Element): boolean {
	const view = element.ownerDocument.defaultView;
	return chain(element).some((node) => {
		const style = view?.getComputedStyle(node);
		const [, b, c] = /^matrix\([^,]+, ([^,]+), ([^,]+),/.exec(
			style?.transform ?? "",
		) ?? ["", "0", "0"];
		return (
			style?.transform?.startsWith("matrix3d") === true ||
			Number(b) !== 0 ||
			Number(c) !== 0 ||
			!["", "none", undefined].includes(style?.rotate)
		);
	});
}

/**
 * What is at a point of `document`'s viewport: the element, with the
 * point in its own document's viewport (a same-origin frame's content is
 * looked into); `frame`: a frame whose document the extension cannot
 * reach (another site's, or a plugin), with its address where it has
 * one; `none`: nothing there.
 */
export type Hit =
	| { element: Element; point: Point }
	| { frame: Element; address: string | undefined }
	| { none: true };

export function hitAt(document: Document, point: Point): Hit {
	let doc = document;
	let at = point;
	for (let depth = 0; depth < 10; depth++) {
		const element = elementAt(doc, at);
		if (!element) return { none: true };
		if (!FRAMES.has(element.localName)) return { element, point: at };
		const frame = element as HTMLIFrameElement;
		let inner: Document | null = null;
		try {
			inner = frame.contentDocument;
		} catch {
			inner = null;
		}
		if (!inner) {
			// An object or embed of an image is no frame: the element itself.
			if (element.localName === "object" || element.localName === "embed") {
				const type = element.getAttribute("type") ?? "";
				if (type.startsWith("image/")) return { element, point: at };
			}
			return { frame: element, address: frameSite(element) };
		}
		const box = viewportOf(element);
		at = { x: (at.x - box.x) / box.scaleX, y: (at.y - box.y) / box.scaleY };
		doc = inner;
	}
	return { none: true };
}

/** Into the middle of the view, at once whatever the page's `scroll-behavior`. */
const CENTRED: ScrollIntoViewOptions = {
	block: "center",
	inline: "center",
	behavior: "instant",
};

/**
 * Where a press on `element` lands, checked: `over`, the element the
 * pointer is over (`element`, or its row for one the page shows only on
 * hover, `hover.ts`), scrolled into view, and its centre. `hidden`: no box
 * to press on; `covered`: another element is at that point, in
 * its page or, for one in a frame, in a page around it;
 * `outside`: out of the viewport where it may not be scrolled. With
 * `layout` false (a page without layout, the tests') nothing is measured.
 *
 * `scroll`: into the middle of the view (a click's), only as far as it
 * takes to show (`nearest`), or not at all (`none`: a drag's second look,
 * where both ends must show at once).
 *
 * A part that sticks (`position: sticky`) under a fixed header or footer
 * is covered where it sticks, and centring it moves the page by half a
 * screen at most, as it sticks along: then the page is scrolled to where it
 * is without sticking, the start or the end of what it is in, and it is
 * looked at again (Partner Center's "Save & Continue"). Still covered (an
 * overlay, which no scrolling uncovers): everything goes back to where the
 * first look had it, before the page has drawn or heard of any of it.
 */
export type Reach =
	| { over: Element; point: Point }
	| { hidden: true }
	| { covered: Element; over: Element }
	| { outside: Element };

export function reach(
	element: Element,
	layout: boolean,
	scroll: "center" | "nearest" | "none" = "center",
): Reach {
	let over = element;
	if (layout) {
		const rect = element.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) {
			const row = hoverRow(element);
			if (!row) return { hidden: true };
			over = row;
		} else over = labelOver(element) ?? element;
	}
	if (scroll !== "none")
		over.scrollIntoView(
			scroll === "center"
				? CENTRED
				: { block: "nearest", inline: "nearest", behavior: "instant" },
		);
	if (!layout) return { over, point: centre(over) };
	const found = look(over, scroll === "center");
	if (!("covered" in found) || scroll !== "center") return found;
	const stuck = stickyPart(over);
	const around = stuck && flatParentElement(stuck);
	if (!around) return found;
	const back = scrollsAround(over);
	for (const block of ["start", "end"] as const) {
		around.scrollIntoView({ block, behavior: "instant" });
		over.scrollIntoView(CENTRED);
		const again = look(over, true);
		if (!("covered" in again)) return again;
	}
	back();
	return found;
}

/**
 * The label a user presses for a check box or radio button that takes no
 * press where it is: clipped away, or with `pointer-events: none`
 * (Bootstrap's toggle buttons, whose boxes are all under the first one).
 */
function labelOver(element: Element): Element | undefined {
	const { type, labels } = element as HTMLInputElement;
	if (
		element.localName !== "input" ||
		(type !== "checkbox" && type !== "radio")
	)
		return undefined;
	const style = element.ownerDocument.defaultView?.getComputedStyle(element);
	if (!style || !labels) return undefined;
	if (
		style.pointerEvents !== "none" &&
		!/^rect/.test(style.clip) &&
		!/^inset/.test(style.clipPath)
	)
		return undefined;
	return [...labels].find((label) => {
		const { width, height } = label.getBoundingClientRect();
		return width > 1 && height > 1;
	});
}

/** Puts everything `element` is in, in its page and the pages around its frame, back to where it is scrolled now. */
function scrollsAround(element: Element): () => void {
	const parts: Element[] = [];
	for (const document of documentsUp(element.ownerDocument)) {
		const inner =
			document === element.ownerDocument
				? element
				: parts.at(-1)?.ownerDocument.defaultView?.frameElement;
		if (inner) parts.push(...chain(inner));
		if (document.scrollingElement) parts.push(document.scrollingElement);
	}
	const was = parts.map((part) => ({
		part,
		left: part.scrollLeft,
		top: part.scrollTop,
	}));
	return () => {
		for (const { part, left, top } of was)
			if (part.scrollLeft !== left || part.scrollTop !== top)
				part.scrollTo({ left, top, behavior: "instant" });
	};
}

/** `element` or the nearest part of its page it is in that sticks while the page scrolls. */
function stickyPart(element: Element): Element | undefined {
	const view = element.ownerDocument.defaultView;
	return chain(element).find(
		(node) =>
			node.ownerDocument === element.ownerDocument &&
			view?.getComputedStyle(node).position === "sticky",
	);
}

/** Whether a press on `over`, where it is now, lands on it; `anywhere`: out of the viewport too. */
function look(over: Element, anywhere: boolean): Reach {
	const rect = over.getBoundingClientRect();
	if (rect.width === 0 && rect.height === 0) return { hidden: true };
	const point = centre(over);
	if (!anywhere && !inViewport(over.ownerDocument, point))
		return { outside: over };
	const hit = elementAt(over.ownerDocument, point);
	if (
		hit &&
		!inFlat(hit, over) &&
		!inFlat(over, hit) &&
		// A box under its own label (Fluent UI's): a press there toggles it.
		(closestFlat(hit, "label") as HTMLLabelElement | null)?.control !== over
	)
		return { covered: hit, over };
	// In a frame: nothing of the pages around it may be over it there either.
	let at = point;
	for (const inner of documentsUp(over.ownerDocument)) {
		const frame = inner.defaultView?.frameElement;
		// Where a turned frame's points are in its page is not known here.
		if (!frame || turned(frame)) break;
		const box = viewportOf(frame);
		at = { x: box.x + at.x * box.scaleX, y: box.y + at.y * box.scaleY };
		const above = elementAt(frame.ownerDocument, at);
		if (above && above !== frame) return { covered: above, over };
	}
	return { over, point };
}

/**
 * What a press on `element` focuses: it, or the nearest element it is in
 * that takes the focus (a button around the icon pressed, an editor); a
 * component that hands its focus on (`delegatesFocus`): what has it in
 * there, or its first field. None: the press takes the focus away.
 */
export function focusOfPress(element: Element): HTMLElement | undefined {
	for (const node of chain(element)) {
		const root = node.shadowRoot;
		if (root?.delegatesFocus) {
			let inside = root.activeElement ?? firstStop(root);
			while (inside?.shadowRoot?.activeElement)
				inside = inside.shadowRoot.activeElement;
			if (inside) return inside as HTMLElement;
		}
		// A `tabindex="-1"` takes a mouse's focus too, though Tab passes it.
		if (canFocus(node)) return node as HTMLElement;
	}
	return undefined;
}

/** What has the focus once nothing in the tab has it: the top page's body. */
export const unfocused = (element: Element): HTMLElement | undefined =>
	documentsUp(element.ownerDocument).at(-1)?.body;

/** The focus is taken from where it is (through open shadow roots), in `document` and the pages around its frame. */
function blurAll(document: Document): void {
	for (const page of documentsUp(document)) {
		let active = page.activeElement;
		while (active?.shadowRoot?.activeElement)
			active = active.shadowRoot.activeElement;
		if (active && active !== page.body) (active as HTMLElement).blur?.();
	}
}

/** Where a press or a drop is: the element its events go to, and the point. */
export interface Grip {
	element: Element;
	point: Point;
}

/**
 * How a drag went: with HTML drag and drop (`native`; `dropped`: the drop
 * target took it, by cancelling dragover), or as a press, moves and a
 * release (the page's own drag code, if any, did the rest).
 */
export type Dragged = { native: false } | { native: true; dropped: boolean };

/** `count` points from `from` (left out) to `to` (the last), evenly apart. */
function path(from: Point, to: Point): Point[] {
	const distance = Math.hypot(to.x - from.x, to.y - from.y);
	const count = Math.min(20, Math.max(5, Math.ceil(distance / 20)));
	return Array.from({ length: count }, (_, index) => {
		const share = (index + 1) / count;
		return {
			x: from.x + (to.x - from.x) * share,
			y: from.y + (to.y - from.y) * share,
		};
	});
}

/** The element a drag of `element` would drag in HTML drag and drop: it, or the nearest one it is in that is draggable. */
function draggableOf(element: Element): Element | undefined {
	for (let node: Element | null = element; node; node = flatParentElement(node))
		if (
			(node as HTMLElement).draggable === true ||
			// Where the property is not there (happy-dom), the page's own word for it.
			((node as HTMLElement).draggable === undefined &&
				node.getAttribute("draggable") === "true")
		)
			return node;
	return undefined;
}

/** The drop effect a browser gives dragover before the page's handler (HTML's rules). */
function defaultEffect(allowed: string): DataTransfer["dropEffect"] {
	switch (allowed) {
		case "none":
			return "none";
		case "link":
		case "linkMove":
			return "link";
		case "move":
			return "move";
		default:
			return "copy";
	}
}

/** `element` and every element it is in (the flat tree), innermost first. */
function chain(element: Element): Element[] {
	const out: Element[] = [];
	for (let node: Element | null = element; node; node = flatParentElement(node))
		out.push(node);
	return out;
}

/**
 * The page's microtasks, a few deep: between a real mouse's events a
 * browser runs them, so an app that draws its state in one (React, Vue)
 * has seen the press before the release. No timer: no other event, the
 * user's own neither, comes between.
 */
async function pageTurn(): Promise<void> {
	for (let i = 0; i < 4; i++) await null;
}

/** The pointer of one document's engine. */
export class Pointer {
	readonly #tick: Tick;
	/** Where it is pressed: the element its events go to, the point, and whether the page cancelled the mousedown. */
	#down:
		| { element: Element; point: Point; detail: number; cancelled: boolean }
		| undefined;
	/** Where the last press put the focus (the body: nowhere): the step's doing, not the page's. */
	focused: Element | undefined;
	/** The element it is over (its last hover or move), for the out and leave events when it moves on. */
	#over: Element | undefined;
	/** Who captured the pointer since the last press, while it is held down. */
	#capture: Capture | undefined;
	/** The element told that it has it (`gotpointercapture`). */
	#captured: Element | undefined;

	/** Tells the page of the focus its window does not (`focus.ts`). */
	readonly #focus: () => Pick<PageFocus, "tell" | "follow"> | undefined;

	constructor(
		tick: Tick,
		focus: () => Pick<PageFocus, "tell" | "follow"> | undefined = () =>
			undefined,
	) {
		this.#tick = tick;
		this.#focus = focus;
	}

	#init(
		element: Element,
		point: Point,
		buttons: number,
		related: Element | undefined,
		bubbles: boolean,
	) {
		return {
			bubbles,
			composed: bubbles,
			cancelable: bubbles,
			clientX: point.x,
			clientY: point.y,
			button: 0,
			buttons,
			relatedTarget: related ?? null,
			view: element.ownerDocument.defaultView,
		};
	}

	#pointer(
		element: Element,
		type: string,
		point: Point,
		buttons: number,
		related?: Element,
		bubbles = true,
	) {
		const view = element.ownerDocument.defaultView;
		if (!view) return false;
		return element.dispatchEvent(
			new view.PointerEvent(type, {
				...this.#init(element, point, buttons, related, bubbles),
				pointerId: POINTER_ID,
				pointerType: "mouse",
				isPrimary: true,
			}),
		);
	}

	#mouse(
		element: Element,
		type: string,
		point: Point,
		detail: number,
		buttons: number,
		related?: Element,
		bubbles = true,
	) {
		const view = element.ownerDocument.defaultView;
		if (!view) return false;
		return element.dispatchEvent(
			new view.MouseEvent(type, {
				...this.#init(element, point, buttons, related, bubbles),
				detail,
			}),
		);
	}

	#drag(
		element: Element,
		type: string,
		point: Point,
		data: DataTransfer,
		related?: Element,
	) {
		const view = element.ownerDocument.defaultView;
		if (!view) return false;
		return element.dispatchEvent(
			new view.DragEvent(type, {
				...this.#init(element, point, type === "drag" ? 1 : 0, related, true),
				// dragleave and dragend cannot be cancelled.
				cancelable: type !== "dragleave" && type !== "dragend",
				dataTransfer: data,
			}),
		);
	}

	/**
	 * The pointer comes over `element` from where it was: out and leave
	 * there (each element it leaves), over and enter here (each element it
	 * enters, outermost first), pointer events before mouse events.
	 */
	#cross(element: Element, point: Point, buttons: number): void {
		const from = this.#over;
		if (from === element) return;
		const left =
			from?.isConnected && from.ownerDocument === element.ownerDocument
				? from
				: undefined;
		const into = chain(element);
		const out = left ? chain(left) : [];
		const leaving = out.filter((node) => !into.includes(node));
		const entering = into.filter((node) => !out.includes(node)).reverse();
		if (left) {
			this.#pointer(left, "pointerout", point, buttons, element);
			for (const node of leaving)
				this.#pointer(node, "pointerleave", point, buttons, element, false);
			this.#mouse(left, "mouseout", point, 0, buttons, element);
			for (const node of leaving)
				this.#mouse(node, "mouseleave", point, 0, buttons, element, false);
		}
		this.#pointer(element, "pointerover", point, buttons, left);
		for (const node of entering)
			this.#pointer(node, "pointerenter", point, buttons, left, false);
		this.#mouse(element, "mouseover", point, 0, buttons, left);
		for (const node of entering)
			this.#mouse(node, "mouseenter", point, 0, buttons, left, false);
		this.#over = element;
	}

	/** The pointer moves to `point`, over `element`: crossing into it, then a move. */
	#moveTo(element: Element, point: Point, buttons: number): void {
		const held = this.#held(point);
		if (held) {
			this.#pointer(held, "pointermove", point, buttons);
			this.#mouse(held, "mousemove", point, 0, buttons);
			return;
		}
		this.#cross(element, point, buttons);
		this.#pointer(element, "pointermove", point, buttons);
		this.#mouse(element, "mousemove", point, 0, buttons);
	}

	/** The element that captured the pointer since the press; it hears of it first, as from a browser. */
	#held(point: Point): Element | undefined {
		const held = this.#capture?.held();
		if (held === this.#captured) return held;
		if (this.#captured)
			this.#pointer(this.#captured, "lostpointercapture", point, 1);
		if (held) this.#pointer(held, "gotpointercapture", point, 1);
		this.#captured = held;
		return held;
	}

	/** The button goes up over `element`, or at the element that captured the pointer. */
	#up(element: Element, point: Point, detail: number): void {
		const at = this.#held(point) ?? element;
		this.#pointer(at, "pointerup", point, 0);
		this.#mouse(at, "mouseup", point, detail, 0);
		this.#letGo(point);
	}

	/** The press is over: a capture ends with it. */
	#letGo(point: Point): void {
		const capture = this.#capture;
		const held = this.#captured;
		this.#capture = undefined;
		this.#captured = undefined;
		capture?.end();
		if (held) this.#pointer(held, "lostpointercapture", point, 0);
	}

	/**
	 * The pointer over `element` at `point`, no button held: what a mouse
	 * sends on its way there (a menu that opens on `mouseenter` opens).
	 */
	hover(element: Element, point: Point): void {
		this.#moveTo(element, point, 0);
	}

	/**
	 * Press on `element` at `point` (its centre by default): pointerdown,
	 * mousedown, and unless the page cancels that the focus moves as a
	 * mouse's press moves it (`focusOfPress`). `detail`: the click count (2
	 * for a double click's second press).
	 */
	press(element: Element, point: Point = centre(element), detail = 1): void {
		this.#capture?.end();
		this.#capture = watchCapture(element);
		this.#captured = undefined;
		this.#pointer(element, "pointerdown", point, 1);
		const cancelled = !this.#mouse(element, "mousedown", point, detail, 1);
		this.#down = { element, point, detail, cancelled };
		this.focused = undefined;
		if (cancelled) {
			this.#focus()?.follow();
			return;
		}
		const focus = focusOfPress(element);
		this.focused = focus ?? unfocused(element);
		if (focus) focus.focus({ preventScroll: true });
		else blurAll(element.ownerDocument);
		this.#focus()?.tell();
	}

	/**
	 * Move the pointer along `path` (points in the viewport), one tick
	 * between points: over and out where the element under it changes,
	 * pointermove and mousemove to the element at each, with the button
	 * held while pressed.
	 */
	async move(
		document: Document,
		path: readonly Point[],
		ms = 0,
	): Promise<void> {
		const buttons = this.#down === undefined ? 0 : 1;
		for (const [index, point] of path.entries()) {
			if (index > 0) await this.#tick(ms);
			const element = elementAt(document, point);
			if (!element) continue;
			this.#moveTo(element, point, buttons);
			if (this.#down) this.#down.point = point;
		}
	}

	/**
	 * Release where it was pressed: pointerup, mouseup and click, the page's
	 * own microtasks before the first and the last (`pageTurn`). Returns
	 * whether the page let the click's default happen (not cancelled);
	 * false when it was not pressed.
	 */
	async release(): Promise<boolean> {
		const down = this.#down;
		this.#down = undefined;
		if (!down) return false;
		await pageTurn();
		this.#up(down.element, down.point, down.detail);
		await pageTurn();
		return this.#mouse(down.element, "click", down.point, down.detail, 0);
	}

	/**
	 * A click on `element` at `point`: a press and a release, twice and a
	 * `dblclick` for `double`. Returns whether the page let the last
	 * click's default happen.
	 */
	async click(
		element: Element,
		point: Point,
		double = false,
	): Promise<boolean> {
		this.press(element, point, 1);
		let followed = await this.release();
		if (double) {
			this.press(element, point, 2);
			followed = await this.release();
			this.#mouse(element, "dblclick", point, 2, 0);
		}
		return followed;
	}

	/**
	 * A drag from `from` to `to` (both in one document): the pointer comes
	 * over `from` and presses, then moves along a path of 5 to 20 points,
	 * one `ms` tick apart. Where the element pressed (or one it is in) is
	 * draggable and the page let the press be (mousedown not cancelled),
	 * HTML drag and drop: after the first move dragstart with a new
	 * `DataTransfer`; if the page lets the drag start, pointercancel, then
	 * at each point drag, dragenter and dragleave where the element under
	 * it changes and dragover, and at the end drop where the last dragover
	 * was cancelled with an effect other than none (else dragleave), and
	 * dragend. Else, the page's own pointer code: moves with the button
	 * held, and the release (pointerup, mouseup; no click) on the element
	 * at the end.
	 */
	async drag(from: Grip, to: Grip, ms = MOVE_MS): Promise<Dragged> {
		try {
			return await this.#dragged(from, to, ms);
		} finally {
			// Ended by an error: the page has its own functions again all the same.
			this.#capture?.end();
			this.#capture = undefined;
			this.#captured = undefined;
		}
	}

	async #dragged(from: Grip, to: Grip, ms: number): Promise<Dragged> {
		const document = from.element.ownerDocument;
		const points = path(from.point, to.point);
		this.#cross(from.element, from.point, 0);
		this.press(from.element, from.point);
		const source = this.#down?.cancelled
			? undefined
			: draggableOf(from.element);
		const [first, ...rest] = points;
		if (first === undefined) return { native: false };
		await this.#tick(ms);
		await this.move(document, [first]);
		const view = document.defaultView;
		if (source && view) {
			const data = new view.DataTransfer();
			// A browser's drag starts with no effect chosen; a new DataTransfer's is "none".
			data.effectAllowed = "uninitialized";
			// Chrome keeps no effects in a DataTransfer of no real drag: the
			// drop is then taken where dragover was cancelled, effects aside.
			const effects = data.effectAllowed === "uninitialized";
			if (this.#drag(source, "dragstart", first, data)) {
				this.#pointer(from.element, "pointercancel", first, 0);
				this.#letGo(first);
				this.#down = undefined;
				let over: Element | undefined;
				let accepted = false;
				for (const [index, point] of points.entries()) {
					if (index > 0) await this.#tick(ms);
					this.#drag(source, "drag", point, data);
					const at = elementAt(document, point) ?? undefined;
					if (at !== over) {
						if (at) this.#drag(at, "dragenter", point, data, over);
						if (over) this.#drag(over, "dragleave", point, data, at);
						over = at;
					}
					accepted = false;
					if (over) {
						if (effects) data.dropEffect = defaultEffect(data.effectAllowed);
						accepted =
							!this.#drag(over, "dragover", point, data) &&
							(!effects || data.dropEffect !== "none");
					}
				}
				const end = points.at(-1) ?? first;
				if (over && accepted) this.#drag(over, "drop", end, data);
				else {
					if (over) this.#drag(over, "dragleave", end, data);
					data.dropEffect = "none";
				}
				this.#drag(source, "dragend", end, data);
				this.#over = over;
				return { native: true, dropped: over !== undefined && accepted };
			}
		}
		for (const point of rest) {
			await this.#tick(ms);
			await this.move(document, [point]);
		}
		const end = points.at(-1) ?? first;
		const at = elementAt(document, end) ?? to.element;
		const down = this.#down;
		this.#down = undefined;
		this.#up(at, end, down?.detail ?? 1);
		return { native: false };
	}
}
