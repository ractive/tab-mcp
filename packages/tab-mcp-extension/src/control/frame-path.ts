/**
 * Where a frame is in the tab's page (iteration 62): its path, the index
 * of each frame from the top page down (`0`, `0.1`), as `window[i]` counts
 * them. The page that shows a frame and the frame itself find the same one,
 * whatever sites they are of (`parent` and `length` can be read across
 * sites), so the outline can name a frame that only the worker may read.
 * But Firefox counts the frames in shadow roots too for a page of another
 * site (Firefox 160), and not for the page itself: there the worker goes
 * from the page down (`worker/control-frames.ts`) and tells the engine in a
 * frame which one it is in (`setOwnPath`). A frame in a shadow root has no
 * path.
 */

/** The page this engine runs in, where it is a frame: its window and its path. */
let own: { view: Window; path: string } | undefined;

/** The worker's word for where `view` is in the tab; undefined: the top page. */
export function setOwnPath(view: Window | null, path?: string): void {
	own = view && path !== undefined ? { view, path } : undefined;
}

/** The index of `inner` among `outer`'s frames; undefined: not one (a frame in a shadow root is not counted). */
function indexIn(outer: Window, inner: unknown): number | undefined {
	for (let i = 0; i < outer.length; i++)
		if ((outer as unknown as Record<number, unknown>)[i] === inner) return i;
	return undefined;
}

/**
 * A frame's name for AI apps, the `frame` argument of `browser_snapshot`:
 * its path after an "f" (`f0`, `f0.1`). Never the bare path: an MCP client
 * that does not know the argument yet sends `0` as a number, and 0.10 as 0.1.
 */
export const frameNameOf = (path: string) => `f${path}`;

/** The path a frame's name stands for; undefined: not a name. */
export const pathOfName = (name: string): string | undefined =>
	/^f(\d+(?:\.\d+)*)$/.exec(name)?.[1];

/** The path of the frame element `frame`, from the tab's top page. */
export function framePath(frame: Element): string | undefined {
	try {
		const path: number[] = [];
		let inner: Window | null | undefined = (frame as HTMLIFrameElement)
			.contentWindow;
		let outer = frame.ownerDocument.defaultView as Window | null;
		if (!inner) return undefined;
		for (let depth = 0; outer && depth < 20; depth++) {
			const index = indexIn(outer, inner);
			if (index === undefined) return undefined;
			path.unshift(index);
			if (outer === own?.view) return [own.path, ...path].join(".");
			if (outer.parent === outer) return path.join(".");
			inner = outer;
			outer = outer.parent;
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
		/^(\s*- frame of )another page(: browser_snapshot with frame "f([\d.]+)" reads it)$/gm,
		(line, before: string, after: string, path: string) => {
			const origin = site(path);
			return origin === undefined ? line : `${before}${origin}${after}`;
		},
	);

/** Whether `outline` has a frame to name (`nameFrames`). */
export const hasUnnamedFrames = (outline: string): boolean =>
	/^\s*- frame of another page: browser_snapshot/m.test(outline);
