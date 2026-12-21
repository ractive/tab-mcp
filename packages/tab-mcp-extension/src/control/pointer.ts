/**
 * The pointer in the page (finding 7 of iteration 59): press, move and
 * release as a mouse does, with synthetic events (`isTrusted: false`), on
 * the engine's clock. A click is a press and a release at the element's
 * centre (its row's, for one the page shows only on hover); `reach` is the
 * guard before it: the element shows, and nothing covers that point. The
 * base for a hover step, a click at a point and a drag (decision A).
 */

import { closestFlat, inFlat } from "./flat.ts";
import { hoverRow } from "./hover.ts";
import { isOwn } from "./own.ts";
import type { Tick } from "./wait.ts";

/** A point in the viewport of an element's document, in CSS pixels. */
export interface Point {
	x: number;
	y: number;
}

/** The centre of `element`'s box. */
export function centre(element: Element): Point {
	const rect = element.getBoundingClientRect();
	return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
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

/**
 * Where a press on `element` lands, checked: `over`, the element the
 * pointer is over (`element`, or its row for one the page shows only on
 * hover, `hover.ts`), scrolled into view, and its centre. `hidden`: no box
 * to press on; `covered`: another element is at that point (`hit`). With
 * `layout` false (a page without layout, the tests') nothing is measured.
 */
export type Reach =
	| { over: Element; point: Point }
	| { hidden: true }
	| { covered: Element; over: Element };

export function reach(element: Element, layout: boolean): Reach {
	let over = element;
	if (layout) {
		const rect = element.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) {
			const row = hoverRow(element);
			if (!row) return { hidden: true };
			over = row;
		}
	}
	over.scrollIntoView({
		block: "center",
		inline: "center",
		behavior: "instant",
	});
	if (!layout) return { over, point: centre(over) };
	const rect = over.getBoundingClientRect();
	if (rect.width === 0 && rect.height === 0) return { hidden: true };
	const point = centre(over);
	const hit = elementAt(element.ownerDocument, point);
	if (
		hit &&
		!inFlat(hit, over) &&
		!inFlat(over, hit) &&
		// A box under its own label (Fluent UI's): a press there toggles it.
		(closestFlat(hit, "label") as HTMLLabelElement | null)?.control !== over
	)
		return { covered: hit, over };
	return { over, point };
}

/** The pointer of one document's engine. */
export class Pointer {
	readonly #tick: Tick;
	/** Where it is pressed: the element its events go to, and the point. */
	#down: { element: Element; point: Point; detail: number } | undefined;

	constructor(tick: Tick) {
		this.#tick = tick;
	}

	#init(element: Element, point: Point, buttons: number) {
		return {
			bubbles: true,
			composed: true,
			cancelable: true,
			clientX: point.x,
			clientY: point.y,
			button: 0,
			buttons,
			view: element.ownerDocument.defaultView,
		};
	}

	#pointer(element: Element, type: string, point: Point, buttons: number) {
		const view = element.ownerDocument.defaultView;
		if (!view) return false;
		return element.dispatchEvent(
			new view.PointerEvent(type, {
				...this.#init(element, point, buttons),
				pointerId: 1,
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
	) {
		const view = element.ownerDocument.defaultView;
		if (!view) return false;
		return element.dispatchEvent(
			new view.MouseEvent(type, {
				...this.#init(element, point, buttons),
				detail,
			}),
		);
	}

	/**
	 * Press on `element` at `point` (its centre by default): pointerdown,
	 * mousedown, and the focus moves to it. `detail`: the click count (2
	 * for a double click's second press).
	 */
	press(element: Element, point: Point = centre(element), detail = 1): void {
		this.#down = { element, point, detail };
		this.#pointer(element, "pointerdown", point, 1);
		this.#mouse(element, "mousedown", point, detail, 1);
		(element as HTMLElement).focus?.({ preventScroll: true });
	}

	/**
	 * Move the pointer along `path` (points in the viewport), one tick
	 * between points: pointermove and mousemove to the element at each,
	 * with the button held while pressed.
	 */
	async move(document: Document, path: readonly Point[]): Promise<void> {
		const buttons = this.#down === undefined ? 0 : 1;
		for (const [index, point] of path.entries()) {
			if (index > 0) await this.#tick(0);
			const element = elementAt(document, point);
			if (!element) continue;
			this.#pointer(element, "pointermove", point, buttons);
			this.#mouse(element, "mousemove", point, 0, buttons);
			if (this.#down) this.#down.point = point;
		}
	}

	/**
	 * Release where it was pressed: pointerup, mouseup and click. Returns
	 * whether the page let the click's default happen (not cancelled);
	 * false when it was not pressed.
	 */
	release(): boolean {
		const down = this.#down;
		this.#down = undefined;
		if (!down) return false;
		this.#pointer(down.element, "pointerup", down.point, 0);
		this.#mouse(down.element, "mouseup", down.point, down.detail, 0);
		return this.#mouse(down.element, "click", down.point, down.detail, 0);
	}

	/**
	 * A click on `element` at `point`: a press and a release, twice and a
	 * `dblclick` for `double`. Returns whether the page let the last
	 * click's default happen.
	 */
	click(element: Element, point: Point, double = false): boolean {
		this.press(element, point, 1);
		let followed = this.release();
		if (double) {
			this.press(element, point, 2);
			followed = this.release();
			this.#mouse(element, "dblclick", point, 2, 0);
		}
		return followed;
	}
}
