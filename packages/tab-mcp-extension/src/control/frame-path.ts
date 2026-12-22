/**
 * Where a frame is in the tab's page (iteration 62): its path, a part for
 * each frame from the top page down (`0`, `0.1`, `s0.2`). A part is the
 * frame's index as its page's `window[i]` counts it, or, for one in an
 * open shadow root (a web component's), which `window[i]` leaves out, an
 * "s" and its place among those, in the page's order. The page that shows a
 * frame says its part; the frame's own count can be another one (Firefox
 * counts the frames in shadow roots too for a page of another site, and not
 * for the page; Firefox 160) or none (Chrome, in a shadow root). So the
 * worker finds the path (`worker/control-frames.ts`, whose `look` counts as
 * here) and tells the engine in a frame which one it is in (`setOwnPath`).
 * A frame in a closed shadow root has no path.
 */

import { queryFlat } from "./flat.ts";

/** The page this engine runs in, where it is a frame: its window and its path. */
let own: { view: Window; path: string } | undefined;

/** The worker's word for where `view` is in the tab; undefined: the top page. */
export function setOwnPath(view: Window | null, path?: string): void {
	own = view && path !== undefined ? { view, path } : undefined;
}

/** The frame's part of a path, in the page that shows it; undefined: not in the page any more. */
function partOf(frame: Element): string | undefined {
	const document = frame.ownerDocument;
	const inShadow = (one: Element) => one.getRootNode().nodeType === 11;
	if (inShadow(frame)) {
		const place = queryFlat(document, "iframe, frame")
			.filter(inShadow)
			.indexOf(frame);
		return place < 0 ? undefined : `s${place}`;
	}
	const view = document.defaultView as
		| (Window & Record<number, unknown>)
		| null;
	const inner = (frame as HTMLIFrameElement).contentWindow;
	if (!view || !inner) return undefined;
	for (let i = 0; i < view.length; i++) if (view[i] === inner) return `${i}`;
	return undefined;
}

/**
 * A frame's name for AI apps, the `frame` argument of `browser_snapshot`:
 * its path after an "f" (`f0`, `f0.1`, `fs0`). Never the bare path: an MCP client
 * that does not know the argument yet sends `0` as a number, and 0.10 as 0.1.
 */
export const frameNameOf = (path: string) => `f${path}`;

/** The path a frame's name stands for; undefined: not a name. */
export const pathOfName = (name: string): string | undefined =>
	/^f(s?\d+(?:\.s?\d+)*)$/.exec(name)?.[1];

/** The path of the frame element `frame`, from the tab's top page. */
export function framePath(frame: Element): string | undefined {
	try {
		const path: string[] = [];
		let at: Element | null = frame;
		for (let depth = 0; at && depth < 20; depth++) {
			const view = at.ownerDocument.defaultView as Window | null;
			const part = partOf(at);
			if (!view || part === undefined) return undefined;
			path.unshift(part);
			if (view === own?.view) return [own.path, ...path].join(".");
			if (view.parent === view) return path.join(".");
			at = view.frameElement;
		}
	} catch {
		// A frame gone meanwhile.
	}
	return undefined;
}

/**
 * The site of a frame whose document cannot be read here, where its page
 * says it: another http(s) site in `src`. Undefined where it does not: a
 * frame a form was sent into has no `src`, and one with this site's own is
 * at another address by now, or kept apart (`sandbox`).
 */
export function frameSite(frame: Element): string | undefined {
	const raw = (
		frame.getAttribute("src") ??
		frame.getAttribute("data") ??
		""
	).trim();
	if (raw === "") return undefined;
	try {
		const own = frame.ownerDocument.defaultView?.location.origin;
		const url = new URL(raw, frame.baseURI);
		return /^https?:$/.test(url.protocol) && url.origin !== own
			? url.origin
			: undefined;
	} catch {
		return undefined;
	}
}

/** A frame whose site its page does not say, in an outline. */
export const UNNAMED_SITE = "another page";

/** The outline's line for a frame of another site; without a path it cannot be asked for. */
export const frameLine = (site: string | undefined, path: string | undefined) =>
	`frame of ${site ?? UNNAMED_SITE}: ${path === undefined ? "cannot be read" : `browser_snapshot with frame "${frameNameOf(path)}" reads it`}`;

/**
 * `outline` with the sites the page did not say (`UNNAMED_SITE`) filled in:
 * `site` gives a path's, where the worker can read it.
 */
export const nameFrames = (
	outline: string,
	site: (path: string) => string | undefined,
): string =>
	outline.replace(
		/^(\s*- frame of )another page(: browser_snapshot with frame "f([s\d.]+)" reads it)$/gm,
		(line, before: string, after: string, path: string) => {
			const origin = site(path);
			return origin === undefined ? line : `${before}${origin}${after}`;
		},
	);

/** Whether `outline` has a frame to name (`nameFrames`). */
export const hasUnnamedFrames = (outline: string): boolean =>
	/^\s*- frame of another page: browser_snapshot/m.test(outline);
