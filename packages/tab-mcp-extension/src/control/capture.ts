/**
 * Pointer capture while the engine's pointer is pressed (iteration 62), for
 * a page that drags with `setPointerCapture` (whiteboards, sliders).
 *
 * In Firefox the call throws while the user's own mouse is not over the
 * page, and the page's handler ends there: nothing is drawn. So from the
 * press to the release the page's three functions are stood in for, for
 * this pointer only, and the moves and the release go to the element that
 * captured the pointer, wherever the pointer is, as a browser sends them.
 *
 * In Chrome the mouse is always there and the call does nothing without the
 * user's own button held, so the page's handler goes on; the element under
 * the pointer gets the moves, and a page that asks `hasPointerCapture`
 * before it moves something does not. An isolated world cannot change that.
 */

import { FIREFOX } from "../browser.ts";

/** The mouse's `pointerId`, as each browser numbers it. */
export const POINTER_ID = FIREFOX ? 0 : 1;

export interface Capture {
	/** The element that has the pointer now, if one captured it. */
	held(): Element | undefined;
	/** The press is over: nothing has it any more. */
	end(): void;
}

type Method =
	"setPointerCapture" | "releasePointerCapture" | "hasPointerCapture";
/** The page's own functions, past the Xray. */
type PageWindow = {
	Element: { prototype: Record<Method, unknown> };
};

declare function exportFunction<F extends (...args: never[]) => unknown>(
	fn: F,
	target: object,
): unknown;

/** Stand in for the capture of the pointer now pressed on `element`; undefined where that is not needed or cannot be done. */
export function watchCapture(element: Element): Capture | undefined {
	const view = element.ownerDocument.defaultView as
		| (Window & { wrappedJSObject?: PageWindow })
		| null;
	const page = view?.wrappedJSObject;
	return FIREFOX && view && page && typeof exportFunction === "function"
		? standIn(view as Window & typeof globalThis, page)
		: undefined;
}

/** Undefined where the page's functions cannot be replaced (a frozen prototype): it is as without. */
export function standIn(
	view: Window & typeof globalThis,
	page: PageWindow,
): Capture | undefined {
	let held: Element | undefined;
	/** Until the release: a function the page kept is the browser's again after it. */
	let pressed = true;
	const mine = (element: unknown, id: number) =>
		pressed && id === POINTER_ID && element instanceof view.Element;
	// `this` is the page's element through an Xray: its own functions are the browser's.
	const ours: Record<Method, (this: Element, id: number) => unknown> = {
		setPointerCapture(id) {
			if (mine(this, id)) held = this;
			else this.setPointerCapture(id);
		},
		releasePointerCapture(id) {
			if (!mine(this, id)) this.releasePointerCapture(id);
			else if (held === this) held = undefined;
		},
		hasPointerCapture(id) {
			return mine(this, id) ? held === this : this.hasPointerCapture(id);
		},
	};
	/** The page's own of each one replaced, and ours as the page has it. */
	const replaced = new Map<Method, { own: unknown; ours: unknown }>();
	const end = () => {
		held = undefined;
		pressed = false;
		try {
			const { prototype } = page.Element;
			// One the page put there meanwhile stays.
			for (const [method, { own, ours }] of replaced)
				if (prototype[method] === ours) prototype[method] = own;
		} catch {
			// The document is gone, and its functions with it.
		}
	};
	try {
		const { prototype } = page.Element;
		for (const method of Object.keys(ours) as Method[]) {
			const own = prototype[method];
			prototype[method] = exportFunction(ours[method], view);
			replaced.set(method, { own, ours: prototype[method] });
		}
	} catch {
		end();
		return undefined;
	}
	return { held: () => (held?.isConnected ? held : undefined), end };
}
