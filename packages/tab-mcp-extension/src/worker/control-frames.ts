/**
 * The frames in a tab's page, for browser control in one of another site
 * (iteration 62): one `scripting.executeScript` in every frame the
 * extension has access to says what is in it and where its own frames are
 * drawn. The worker puts these together: a frame by its path (`0.1`, as the
 * outline names it, `control/frame-path.ts`) or its id, the pages it is in,
 * and its place in the tab's viewport, so that a point of a screenshot is a
 * point in the frame. A frame on a site without access does not answer.
 *
 * Which frame an element is: Firefox says it (`runtime.getFrameId`). Chrome
 * does not; there a frame finds its own path by its index in the pages
 * around it, and one in a shadow root, which has no index, is told by the
 * page around it (`foundByWord`).
 */

import { CONTROL_GLOBAL, VIEW_GLOBAL } from "../control/protocol.ts";
import type { KeptView } from "../control/view.ts";
import type { FrameBox, FrameView, TargetTab } from "../tabs.ts";

/** A frame's own frame, as its page draws it: the content box's corner in the page's viewport, and the scale. */
export interface FrameChild extends FrameBox {
	/** Its part of the path (`control/frame-path.ts`). */
	part: string;
	/** The page's own mark for the element and what it shows now, the same at every look. */
	mark: string;
	/** The browser's number for it, where that is known (`runtime.getFrameId`, `foundByWord`). */
	frameId?: number;
	/** Turned or skewed: where its points are is not known. */
	turned: boolean;
}

/** One document in the tab, as it says itself. */
export interface FrameSeen {
	frameId: number;
	/** Chrome's name for the document. */
	documentId?: string;
	/** Its path from the top page (""). */
	path: string;
	url: string;
	title: string;
	/** `document.readyState`. */
	state: string;
	/** The page key, where browser control's engine is in it. */
	key?: string;
	children: FrameChild[];
}

/** Firefox's own, not in Chrome's types (nor in Chrome 156). */
type FrameIds = { getFrameId?: (frame: Element) => number };

/** What the extension keeps in a page, in its isolated world (`KEPT`). */
interface Kept {
	/** A mark for each frame element, and the window it was given for. */
	marks: WeakMap<Element, { window: unknown; mark: string }>;
	/** Per look, by its name: the page's frames, and the words it heard, with the origin they came from. */
	looks: Map<
		string,
		{ frames: [part: string, frame: HTMLIFrameElement][]; lost: boolean } & {
			heard: Map<string, string>;
		}
	>;
}

/** The global with the page's `Kept`. */
const KEPT = "__tabMcpFrames";
/** The property of a page's message to its frame that carries the word. */
const WORD = "tabMcpFrame";
/** How long a look is kept, and a frame listens. */
const KEPT_MS = 5_000;

/** Runs in every frame, in the extension's isolated world: no closure, its arguments only. */
function look(
	engine: string,
	run: string,
	kept: string,
	word: string,
	keepMs: number,
) {
	const ids = chrome.runtime as unknown as FrameIds;
	const path: number[] = [];
	let counted = true;
	try {
		let inner: Window = window;
		for (let depth = 0; counted && inner.parent !== inner; depth++) {
			const outer = inner.parent as Window & Record<number, unknown>;
			let index = 0;
			while (index < outer.length && outer[index] !== inner) index++;
			if (index >= outer.length || depth >= 20) counted = false;
			path.unshift(index);
			inner = outer;
		}
	} catch {
		counted = false;
	}
	const children = [];
	const own = window as unknown as Record<number, unknown>;
	// As `partOf` counts them.
	const frames: [part: string, frame: HTMLIFrameElement][] = [];
	let inShadow = 0;
	const visit = (scope: Document | ShadowRoot) => {
		for (const element of scope.querySelectorAll("*")) {
			if (element.matches("iframe, frame")) {
				const frame = element as HTMLIFrameElement;
				if (scope !== document) frames.push([`s${inShadow++}`, frame]);
				else {
					let index = 0;
					while (index < window.length && own[index] !== frame.contentWindow)
						index++;
					if (index < window.length) frames.push([`${index}`, frame]);
				}
			}
			if (element.shadowRoot) visit(element.shadowRoot);
		}
	};
	visit(document);
	const all = globalThis as unknown as Record<string, Kept | undefined>;
	const page = all[kept] ?? { marks: new WeakMap(), looks: new Map() };
	all[kept] = page;
	const { marks, looks } = page;
	// Chrome: a frame that cannot tell its path is told next, by its page.
	if (ids.getFrameId === undefined && (inShadow > 0 || !counted)) {
		const heard = new Map<string, string>();
		looks.set(run, { frames, lost: !counted, heard });
		const hear = ({ data, source, origin }: MessageEvent) => {
			const token: unknown =
				typeof data === "object" && data !== null ? data[word] : undefined;
			// From the page around it alone, whatever another one repeats.
			if (source !== window.parent || typeof token !== "string") return;
			if (token.startsWith(`${run}:`) && token.length <= 100 && heard.size < 9)
				heard.set(token, origin);
		};
		if (!counted) window.addEventListener("message", hear);
		setTimeout(() => {
			window.removeEventListener("message", hear);
			looks.delete(run);
		}, keepMs);
	}
	for (const [part, frame] of frames) {
		let marked = marks.get(frame);
		if (marked === undefined || marked.window !== frame.contentWindow) {
			marked = {
				window: frame.contentWindow,
				mark: `${crypto.getRandomValues(new Uint32Array(4)).join("-")}`,
			};
			marks.set(frame, marked);
		}
		const rect = frame.getBoundingClientRect();
		const style = getComputedStyle(frame);
		const scaleX =
			(frame.offsetWidth > 0 && rect.width / frame.offsetWidth) || 1;
		const scaleY =
			(frame.offsetHeight > 0 && rect.height / frame.offsetHeight) || 1;
		const left = Number.parseFloat(style.paddingLeft) || 0;
		const top = Number.parseFloat(style.paddingTop) || 0;
		const right = Number.parseFloat(style.paddingRight) || 0;
		const bottom = Number.parseFloat(style.paddingBottom) || 0;
		let turned = false;
		// Through the slots and hosts around it too.
		let node: Element | null = frame;
		while (node) {
			const { transform, rotate, scale } = getComputedStyle(node);
			const [a = 1, b = 0, c = 0, d = 1] = (
				/^matrix\((.+)\)$/.exec(transform)?.[1] ?? ""
			)
				.split(",")
				.filter((part) => part !== "")
				.map(Number);
			if (
				transform.startsWith("matrix3d") ||
				b !== 0 ||
				c !== 0 ||
				// Mirrored.
				a < 0 ||
				d < 0 ||
				(rotate !== undefined && rotate !== "" && rotate !== "none") ||
				scale?.includes("-")
			)
				turned = true;
			const root: Node = node.getRootNode();
			node =
				node.assignedSlot ??
				node.parentElement ??
				(root instanceof ShadowRoot ? root.host : null);
		}
		children.push({
			part,
			mark: marked.mark,
			frameId: ids.getFrameId?.(frame) ?? null,
			x: rect.left + (frame.clientLeft + left) * scaleX,
			y: rect.top + (frame.clientTop + top) * scaleY,
			scaleX,
			scaleY,
			width: Math.max(0, frame.clientWidth - left - right) * scaleX,
			height: Math.max(0, frame.clientHeight - top - bottom) * scaleY,
			turned,
		});
	}
	const installed = (globalThis as unknown as Record<string, unknown>)[
		engine
	] as { key?: string } | undefined;
	return {
		path: counted ? path.join(".") : null,
		origin: self.origin,
		url: location.href,
		title: document.title,
		state: document.readyState,
		key: installed?.key ?? null,
		children,
		ids: ids.getFrameId !== undefined,
	};
}

/** A document as `look` found it: `path` is its own word, null where it has none. */
export type FrameFound = Omit<FrameSeen, "path"> & { path: string | null };

/**
 * `frames` with each one's path as the page around it says it, from the top
 * page down: a frame's own word can name another one in Firefox, which
 * counts a page's frames in shadow roots for a frame of another site and
 * not for the page. In Chrome (`ownWord`) it holds where there is one, and
 * the pages say the rest. A frame no page here shows has none and is left
 * out.
 */
export function fromThePage(
	frames: readonly FrameFound[],
	ownWord = false,
): FrameSeen[] {
	const placed = new Map<number, FrameSeen>();
	const place = (frame: FrameFound, path: string) => {
		if (placed.has(frame.frameId)) return;
		placed.set(frame.frameId, { ...frame, path });
		for (const child of frame.children) {
			const inner = frames.find((one) => one.frameId === child.frameId);
			if (inner && inner.frameId !== 0)
				place(inner, path === "" ? child.part : `${path}.${child.part}`);
		}
	};
	for (const frame of frames)
		if (ownWord ? frame.path !== null : frame.frameId === 0)
			place(frame, ownWord ? (frame.path ?? "") : "");
	return [...placed.values()];
}

/** Runs in a page: says a new word, for the look `run`, to each of its frames that cannot tell its path; not to those with a mark in `known`. */
function say(run: string, kept: string, word: string, known: string) {
	const told = new Set(known.split(" "));
	const page = (globalThis as unknown as Record<string, Kept | undefined>)[
		kept
	];
	const look = page?.looks.get(run);
	const said: { part: string; token: string }[] = [];
	for (const [part, frame] of look?.frames ?? []) {
		if (look?.lost !== true && !part.startsWith("s")) continue;
		if (told.has(page?.marks.get(frame)?.mark ?? "")) continue;
		const random = crypto.getRandomValues(new Uint32Array(4)).join("-");
		const token = `${run}:${random}`;
		frame.contentWindow?.postMessage({ [word]: token }, "*");
		said.push({ part, token });
	}
	return said;
}

/** Runs in a frame: the words it heard from the page around it, with that page's origin. */
function heardIn(run: string, kept: string): [token: string, origin: string][] {
	const page = (globalThis as unknown as Record<string, Kept | undefined>)[
		kept
	];
	return [...(page?.looks.get(run)?.heard ?? [])];
}

/** A word a page said to its frame `part`. */
export interface Said {
	/** The page's frame id, and its origin. */
	page: number;
	origin: string;
	part: string;
}

/** A word a frame heard from the page around it, of `origin`. */
export interface Heard {
	frameId: number;
	token: string;
	origin: string;
}

/**
 * Which frame each place is, `page/part` to frame id, from the words said
 * and heard. The browser says which window and origin a message is from, so
 * only a frame that was told a word can pass it on, and only through the
 * page around another frame: a word heard in two frames, or from another
 * origin than the page's that said it, counts nowhere, nor does a frame
 * that heard two, or that has a place already (`placed`): it was not told
 * its own word this time.
 */
export function placesOf(
	said: ReadonlyMap<string, Said>,
	heard: readonly Heard[],
	placed: ReadonlySet<number>,
): Map<string, number> {
	const known = heard.filter(({ token }) => said.has(token));
	const found = new Map<string, number>();
	for (const { frameId, token, origin } of known) {
		const by = said.get(token);
		if (
			by?.origin === origin &&
			!placed.has(frameId) &&
			known.filter((one) => one.token === token).length === 1 &&
			known.filter((one) => one.frameId === frameId).length === 1
		)
			found.set(`${by.page}/${by.part}`, frameId);
	}
	return found;
}

/** The frames wait for their words this long at least, and this many looks. */
const WORD_MS = 300;
const WORD_POLLS = 5;
/**
 * A document whose page could not be found this often is not looked for
 * again for a while, or until other documents in the tab answer (the user
 * gave access to a site).
 */
const MAX_TRIES = 3;
const TRY_AGAIN_MS = 30_000;
/** At most this many are kept of each below; the oldest goes. */
const MAX_KEPT = 1_000;

/** Chrome: the frame behind a page's mark (`document/mark`). Its id stays as it goes from page to page. */
const knownFrames = new Map<string, number>();
/** Chrome: how often a document's place was looked for in vain (no access to the page around it, a closed shadow root). */
const triesOf = new Map<string, { times: number; among: string; at: number }>();

function keep<T>(map: Map<string, T>, key: string, value: T): void {
	map.delete(key);
	map.set(key, value);
	const [oldest] = map.keys();
	if (map.size > MAX_KEPT && oldest !== undefined) map.delete(oldest);
}

type Found = FrameFound & { origin: string };

const markKey = (page: FrameFound, { mark }: FrameChild) =>
	`${page.documentId}/${mark}`;

/** `frames` with the ids of the frames behind the marks known so far. */
const withKnown = (frames: readonly Found[]): Found[] =>
	frames.map((frame) => ({
		...frame,
		children: frame.children.map((child) => {
			const frameId = knownFrames.get(markKey(frame, child));
			return frameId === undefined ? child : { ...child, frameId };
		}),
	}));

/**
 * Chrome: `frames` with the ids of those that have no path of their own (in
 * a shadow root, or in a frame that is), where their pages show them. The
 * extension's script in each page says a random word to each such frame,
 * whose script hears it; the worker knows where it was said and where it
 * was heard. A frame found once is not told again: its page's mark for it
 * is known. The frame's own page gets the message too, the page around it
 * does not.
 */
async function foundByWord(
	tabId: number,
	run: string,
	frames: readonly Found[],
): Promise<Found[]> {
	const known = withKnown(frames);
	const placed = new Set(fromThePage(known, true).map((one) => one.frameId));
	const among = frames.map((frame) => frame.documentId).join(" ");
	const tries = (documentId: string) => {
		const last = triesOf.get(documentId);
		return last?.among === among && Date.now() - last.at < TRY_AGAIN_MS
			? last.times
			: 0;
	};
	const lost = new Map<number, string>();
	for (const { frameId, documentId = "" } of frames)
		if (!placed.has(frameId) && tries(documentId) < MAX_TRIES)
			lost.set(frameId, documentId);
	if (lost.size === 0) return known;
	/** `func` in every frame, its results where the document is the one looked at. */
	const everywhere = async <A extends string[], R>(
		func: (...args: A) => R,
		args: A,
	) => {
		const results = await chrome.scripting.executeScript({
			target: { tabId, allFrames: true },
			func,
			args,
			injectImmediately: true,
		});
		return results.flatMap(({ frameId, documentId, result }) => {
			const frame = frames.find((one) => one.frameId === frameId);
			return result && frame && frame.documentId === documentId
				? [{ frame, result: result as Awaited<R> }]
				: [];
		});
	};
	const said = new Map<string, Said>();
	const told = known.flatMap(({ children }) =>
		children.filter((one) => one.frameId !== undefined).map((one) => one.mark),
	);
	for (const { frame, result } of await everywhere(say, [
		run,
		KEPT,
		WORD,
		told.join(" "),
	]))
		for (const { part, token } of result)
			said.set(token, { page: frame.frameId, origin: frame.origin, part });
	if (said.size === 0) return known;
	const until = Date.now() + WORD_MS;
	let places = new Map<string, number>();
	for (let poll = 1; ; poll++) {
		const heard = (await everywhere(heardIn, [run, KEPT])).flatMap(
			({ frame, result }) =>
				result.map(([token, origin]) => ({
					frameId: frame.frameId,
					token,
					origin,
				})),
		);
		places = placesOf(said, heard, placed);
		const there = new Set(places.values());
		if ([...lost.keys()].every((frameId) => there.has(frameId))) break;
		if (poll >= WORD_POLLS && Date.now() >= until) break;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	const there = new Set(places.values());
	for (const [frameId, documentId] of lost)
		if (!there.has(frameId))
			keep(triesOf, documentId, {
				times: tries(documentId) + 1,
				among,
				at: Date.now(),
			});
	for (const frame of frames)
		for (const child of frame.children) {
			const frameId = places.get(`${frame.frameId}/${child.part}`);
			if (frameId !== undefined)
				keep(knownFrames, markKey(frame, child), frameId);
		}
	return withKnown(frames);
}

/** Every document in the tab the extension may read, the top page's too: as it is now, one still loading does not hold it up. */
export async function framesIn(tabId: number): Promise<FrameSeen[]> {
	const run = crypto.randomUUID();
	const results = await chrome.scripting.executeScript({
		target: { tabId, allFrames: true },
		func: look,
		args: [CONTROL_GLOBAL, run, KEPT, WORD, KEPT_MS],
		injectImmediately: true,
	});
	const frames: Found[] = [];
	let fromPage = false;
	for (const { frameId, documentId, result } of results) {
		if (!result) continue;
		const { key, ids, children, ...seen } = result;
		fromPage ||= ids;
		frames.push({
			...seen,
			children: children.map(({ frameId: inner, ...child }) => ({
				...child,
				...(inner === null ? {} : { frameId: inner }),
			})),
			frameId,
			...(documentId === undefined ? {} : { documentId }),
			...(key === null ? {} : { key }),
		});
	}
	return fromPage
		? fromThePage(frames)
		: fromThePage(await foundByWord(tabId, run, frames), true);
}

/**
 * What the tab shows at a frame's points: the frame (`shown`), something
 * else (`covered`), or the page around it has scrolled since the last
 * screenshot (`scrolled`).
 */
export type FrameAt = "shown" | "covered" | "scrolled";

/** Runs in a page: what it shows at `points`, for its frame with `mark` (`FrameAt`). */
function shows(
	engine: string,
	kept: string,
	view: string,
	mark: string,
	points: { x: number; y: number }[],
): FrameAt {
	const all = globalThis as unknown as Record<string, unknown>;
	const installed = all[engine] as
		| { isOwn?: (node: Node) => boolean }
		| undefined;
	const { marks } = (all[kept] ?? {}) as Partial<Kept>;
	const { seen } = (all[view] ?? {}) as KeptView;
	let covered = false;
	for (const { x, y } of points) {
		let at =
			document
				.elementsFromPoint(x, y)
				.find((element) => installed?.isOwn?.(element) !== true) ?? null;
		while (at?.shadowRoot) {
			const inner: Element | null = at.shadowRoot.elementFromPoint(x, y);
			if (!inner || inner === at) break;
			at = inner;
		}
		// The element itself, not its place: the page may have changed since.
		const marked = at === null ? undefined : marks?.get(at);
		if (at !== null && seen?.moved(at) === true) return "scrolled";
		if (
			marked?.mark !== mark ||
			marked.window !== (at as HTMLIFrameElement).contentWindow
		)
			covered = true;
	}
	return covered ? "covered" : "shown";
}

/**
 * Whether the frame `tab` names is what the tab shows at each of `points`
 * (in the tab's viewport): no page around it draws something over it, it
 * is not scrolled out of sight there, and no page around it has scrolled
 * since the last screenshot (the frame's own engine checks the frame). As a
 * click by reference is not made on a covered element.
 */
export async function frameShownAt(
	tab: TargetTab,
	points: readonly { x: number; y: number }[],
): Promise<FrameAt> {
	for (const { id, documentId, mark, box } of tab.frame?.through ?? []) {
		const own = points.map(({ x, y }) =>
			box === undefined
				? { x, y }
				: { x: (x - box.x) / box.scaleX, y: (y - box.y) / box.scaleY },
		);
		const [result] = await chrome.scripting.executeScript({
			target:
				documentId === undefined
					? { tabId: tab.id, frameIds: [id] }
					: { tabId: tab.id, documentIds: [documentId] },
			func: shows,
			args: [CONTROL_GLOBAL, KEPT, VIEW_GLOBAL, mark, own],
			injectImmediately: true,
		});
		const at = result?.result ?? "covered";
		if (at !== "shown") return at;
	}
	return "shown";
}

/** Where the frame at `path` is drawn in the tab's viewport; undefined: not known (a turned one, a page between without access). */
function boxOf(
	frames: readonly FrameSeen[],
	path: string,
): FrameBox | undefined {
	let box: FrameBox | undefined;
	let around = "";
	for (const part of path.split(".")) {
		const child = frames
			.find((frame) => frame.path === around)
			?.children.find((one) => one.part === part);
		if (child === undefined || child.turned) return undefined;
		const { x, y, scaleX, scaleY, width, height } = child;
		box =
			box === undefined
				? { x, y, scaleX, scaleY, width, height }
				: {
						x: box.x + x * box.scaleX,
						y: box.y + y * box.scaleY,
						scaleX: box.scaleX * scaleX,
						scaleY: box.scaleY * scaleY,
						width: width * box.scaleX,
						height: height * box.scaleY,
					};
		around = around === "" ? part : `${around}.${part}`;
	}
	return box;
}

/**
 * The frame `wanted` finds, as the tab a call works in: its address and
 * title, and in `frame` what it is in. Undefined: no such frame, or a page
 * around it cannot be read, so whether browser control may work there is
 * not known.
 */
export function frameTab(
	top: TargetTab,
	frames: readonly FrameSeen[],
	wanted: (frame: FrameSeen) => boolean,
): TargetTab | undefined {
	const frame = frames.find((one) => one.path !== "" && wanted(one));
	if (frame === undefined) return undefined;
	const around: string[] = [];
	const through: FrameView["through"] = [];
	const parts = frame.path.split(".");
	for (const [depth, part] of parts.entries()) {
		const path = parts.slice(0, depth).join(".");
		const outer = frames.find((one) => one.path === path);
		if (outer === undefined) return undefined;
		around.push(depth === 0 ? top.url : outer.url);
		const place = depth === 0 ? undefined : boxOf(frames, path);
		through.push({
			id: outer.frameId,
			...(outer.documentId === undefined
				? {}
				: { documentId: outer.documentId }),
			mark: outer.children.find((one) => one.part === part)?.mark ?? "",
			...(place === undefined ? {} : { box: place }),
		});
	}
	const box = boxOf(frames, frame.path);
	return {
		id: top.id,
		url: frame.url,
		title: frame.title,
		frame: {
			id: frame.frameId,
			...(frame.documentId === undefined
				? {}
				: { documentId: frame.documentId }),
			path: frame.path,
			around,
			through,
			...(box === undefined ? {} : { box }),
		},
	};
}
