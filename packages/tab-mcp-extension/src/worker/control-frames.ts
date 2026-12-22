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
 * around it, and one in a shadow root, which has no index, says so to the
 * page around it (`foundByWord`).
 */

import { CONTROL_GLOBAL } from "../control/protocol.ts";
import type { FrameBox, FrameView, TargetTab } from "../tabs.ts";

/** A frame's own frame, as its page draws it: the content box's corner in the page's viewport, and the scale. */
export interface FrameChild extends FrameBox {
	/** Its part of the path (`control/frame-path.ts`). */
	part: string;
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

/** What a page keeps for one look, in the extension's isolated world (`HEARD`): its frames, and what they said. */
interface Heard {
	frames: [part: string, frame: HTMLIFrameElement][];
	said: Map<string, { source: unknown; origin: string }>;
}

/** The global with the `Heard` of each look, by the look's name. */
const HEARD = "__tabMcpHeard";
/** The property of a frame's message to the page around it that carries its word. */
const WORD = "tabMcpFrame";
/** How long a page listens and keeps it. */
const HEARD_MS = 5_000;

/** Runs in every frame, in the extension's isolated world: no closure, its arguments only. */
function look(
	engine: string,
	run: string,
	heard: string,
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
	const frames: Heard["frames"] = [];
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
	// Chrome: the frames that cannot tell their path say which they are, next.
	const listens =
		ids.getFrameId === undefined &&
		frames.length > 0 &&
		(inShadow > 0 || !counted);
	if (listens) {
		const all = globalThis as unknown as Record<
			string,
			Map<string, Heard> | undefined
		>;
		const runs = all[heard] ?? new Map<string, Heard>();
		all[heard] = runs;
		const said: Heard["said"] = new Map();
		runs.set(run, { frames, said });
		const hear = (event: MessageEvent) => {
			const { data, source, origin } = event;
			const token: unknown =
				typeof data === "object" && data !== null ? data[word] : undefined;
			// Of this look: an earlier one may still listen.
			if (typeof token !== "string" || !token.startsWith(`${run}:`)) return;
			if (token.length > 100) return;
			// Not for the page, which may take every message for its own: only
			// its listeners in the capture phase, added before, get it.
			event.stopImmediatePropagation();
			// The first to say it: only after that can another page know it.
			if (said.size < 1_000 && !said.has(token))
				said.set(token, { source, origin });
		};
		window.addEventListener("message", hear, true);
		setTimeout(() => {
			window.removeEventListener("message", hear, true);
			runs.delete(run);
		}, keepMs);
	}
	for (const [part, frame] of frames) {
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
		listens,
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

/** Runs in a frame: says a new word, for the look `run`, to the page around it, and to the worker. */
function say(run: string, word: string): string | null {
	if (window.parent === window) return null;
	const random = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
		n.toString(16).padStart(2, "0"),
	).join("");
	const token = `${run}:${random}`;
	window.parent.postMessage({ [word]: token }, "*");
	return token;
}

/** Runs in a page that listens: which of its frames said what. */
function hearFrames(run: string, heard: string) {
	const all = globalThis as unknown as Record<
		string,
		Map<string, Heard> | undefined
	>;
	const one = all[heard]?.get(run);
	const found: { part: string; token: string; origin: string }[] = [];
	for (const [token, { source, origin }] of one?.said ?? []) {
		const shown = one?.frames.find(
			([, frame]) => source !== null && frame.contentWindow === source,
		);
		if (shown) found.push({ part: shown[0], token, origin });
	}
	return found;
}

/** What a page heard: its frame `part` said `token`, from a page of `origin`. */
export interface Word {
	/** The page's frame id. */
	page: number;
	part: string;
	token: string;
	origin: string;
}

/**
 * Which frame each of `words` is, `said` being what the extension's script
 * said in each frame and the origin there: `page/part` to frame id. The
 * browser says which window and origin a message is from, so a page can only
 * repeat a word it was told; one heard at two places, or from another origin
 * than its frame's, counts nowhere, as does a place where two frames spoke.
 */
export function placesOf(
	words: readonly Word[],
	said: ReadonlyMap<string, { frameId: number; origin: string }>,
): Map<string, number> {
	const known = words.filter(({ token }) => said.has(token));
	const times = (key: (word: Word) => string, of: Word) =>
		known.filter((word) => key(word) === key(of)).length;
	const place = (word: Word) => `${word.page}/${word.part}`;
	const found = new Map<string, number>();
	for (const word of known) {
		const by = said.get(word.token);
		if (
			by !== undefined &&
			by.origin === word.origin &&
			times((one) => one.token, word) === 1 &&
			times(place, word) === 1
		)
			found.set(place(word), by.frameId);
	}
	return found;
}

/** At most this many frames are asked which they are, for at most this long. */
const MAX_LOST = 64;
const WORD_MS = 300;

type Listening = FrameFound & { origin: string; listens: boolean };

const inDocument = (tabId: number, { frameId, documentId }: FrameFound) =>
	documentId === undefined
		? { tabId, frameIds: [frameId] }
		: { tabId, documentIds: [documentId] };

/**
 * Chrome: `frames` with the ids of those that have no path of their own (in
 * a shadow root, or in a frame that is), where their pages show them. The
 * extension's script in each says a random word to the page around it, whose
 * script hears from which of its frames it came; the worker knows in which
 * frame it was said. The pages themselves can hear it too (`placesOf`).
 */
async function foundByWord(
	tabId: number,
	run: string,
	frames: readonly Listening[],
): Promise<readonly FrameFound[]> {
	const lost = frames.filter((frame) => frame.path === null).slice(0, MAX_LOST);
	const pages = frames.filter((frame) => frame.listens);
	if (lost.length === 0 || pages.length === 0) return frames;
	const said = new Map<string, { frameId: number; origin: string }>();
	await Promise.all(
		lost.map(async (frame) => {
			const [result] = await chrome.scripting
				.executeScript({
					target: inDocument(tabId, frame),
					func: say,
					args: [run, WORD],
					injectImmediately: true,
				})
				.catch(() => []);
			if (result?.result) said.set(result.result, frame);
		}),
	);
	let places = new Map<string, number>();
	const until = Date.now() + WORD_MS;
	while (places.size < said.size) {
		const words = await Promise.all(
			pages.map(async (page) => {
				const [result] = await chrome.scripting
					.executeScript({
						target: inDocument(tabId, page),
						func: hearFrames,
						args: [run, HEARD],
						injectImmediately: true,
					})
					.catch(() => []);
				return (result?.result ?? []).map((one) => ({
					...one,
					page: page.frameId,
				}));
			}),
		);
		places = placesOf(words.flat(), said);
		if (Date.now() >= until) break;
		if (places.size < said.size)
			await new Promise((resolve) => setTimeout(resolve, 20));
	}
	return frames.map((frame) => ({
		...frame,
		children: frame.children.map((child) => {
			const frameId = places.get(`${frame.frameId}/${child.part}`);
			return frameId === undefined ? child : { ...child, frameId };
		}),
	}));
}

/** Every document in the tab the extension may read, the top page's too: as it is now, one still loading does not hold it up. */
export async function framesIn(tabId: number): Promise<FrameSeen[]> {
	const run = crypto.randomUUID();
	const results = await chrome.scripting.executeScript({
		target: { tabId, allFrames: true },
		func: look,
		args: [CONTROL_GLOBAL, run, HEARD, WORD, HEARD_MS],
		injectImmediately: true,
	});
	const frames: Listening[] = [];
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

/** Runs in a page: whether what it shows at each of `points` is its frame `part`, not something over it. */
function shows(
	engine: string,
	part: string,
	points: { x: number; y: number }[],
): boolean {
	const installed = (globalThis as unknown as Record<string, unknown>)[
		engine
	] as { isOwn?: (node: Node) => boolean } | undefined;
	// The frame's window: as `partOf` counts them.
	let frame: unknown;
	if (part.startsWith("s")) {
		const inShadow: HTMLIFrameElement[] = [];
		const visit = (scope: Document | ShadowRoot) => {
			for (const element of scope.querySelectorAll("*")) {
				if (scope !== document && element.matches("iframe, frame"))
					inShadow.push(element as HTMLIFrameElement);
				if (element.shadowRoot) visit(element.shadowRoot);
			}
		};
		visit(document);
		frame = inShadow[Number(part.slice(1))]?.contentWindow;
	} else frame = (window as unknown as Record<string, unknown>)[part];
	return points.every(({ x, y }) => {
		let at =
			document
				.elementsFromPoint(x, y)
				.find((element) => installed?.isOwn?.(element) !== true) ?? null;
		while (at?.shadowRoot) {
			const inner: Element | null = at.shadowRoot.elementFromPoint(x, y);
			if (!inner || inner === at) break;
			at = inner;
		}
		return (
			at !== null &&
			"contentWindow" in at &&
			frame !== undefined &&
			frame !== null &&
			at.contentWindow === frame
		);
	});
}

/**
 * Whether the frame `tab` names is what the tab shows at each of `points`
 * (in the tab's viewport): no page around it draws something over it, and
 * it is not scrolled out of sight there. As a click by reference is not
 * made on a covered element.
 */
export async function frameShownAt(
	tab: TargetTab,
	points: readonly { x: number; y: number }[],
): Promise<boolean> {
	for (const { id, documentId, part, box } of tab.frame?.through ?? []) {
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
			args: [CONTROL_GLOBAL, part, own],
			injectImmediately: true,
		});
		if (result?.result !== true) return false;
	}
	return true;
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
			part,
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
