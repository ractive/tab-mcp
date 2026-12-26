/**
 * Pages on happy-dom for browser control's unit tests (no layout:
 * visibility by style only, no hit test; the middle tier, engine-cases.ts,
 * runs the engine in a real page).
 */

import { afterEach } from "bun:test";
import { Window } from "happy-dom";

/** The pages' address. */
export const PAGE = "https://shop.example/products/1";

/** The element `selector` names, which must be there. */
export const $ = (document: Document, selector: string): Element => {
	const found = document.querySelector(selector);
	if (!found) throw new Error(`no ${selector}`);
	return found;
};

/** Called once by a test file: its pages, closed after each test (`windows` too: a page made another way). */
export function testPages() {
	const windows: Window[] = [];
	afterEach(() => {
		for (const w of windows.splice(0)) w.close();
	});
	/** A page at `url` with `html` in its body. */
	const page = (html: string, url = PAGE): Document => {
		const window = new Window({
			url,
			settings: { disableIframePageLoading: true },
		});
		windows.push(window);
		window.document.body.innerHTML = html;
		return window.document as unknown as Document;
	};
	return { page, windows };
}

/** `inner` as the document of the same-origin frame `selector` names in `outer`, both ways (happy-dom loads none here). */
export function putInFrame(
	outer: Document,
	selector: string,
	inner: Document,
): void {
	const frame = $(outer, selector);
	Object.defineProperty(frame, "contentDocument", { get: () => inner });
	Object.defineProperty(inner.defaultView, "frameElement", {
		configurable: true,
		get: () => frame,
	});
}
