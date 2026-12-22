/**
 * The frames in a tab's page, for browser control in one of another site
 * (iteration 62): one `scripting.executeScript` in every frame the
 * extension has access to says what is in it and where its own frames are
 * drawn. The worker puts these together: a frame by its path (`0.1`, as the
 * outline names it, `control/frame-path.ts`) or its id, the pages it is in,
 * and its place in the tab's viewport, so that a point of a screenshot is a
 * point in the frame. A frame on a site without access does not answer.
 */

import { CONTROL_GLOBAL } from "../control/protocol.ts";
import type { FrameBox, FrameView, TargetTab } from "../tabs.ts";

/** A frame's own frame, as its page draws it: the content box's corner in the page's viewport, and the scale. */
export interface FrameChild extends FrameBox {
	index: number;
	/** The browser's number for it, where a page can ask (Firefox's `runtime.getFrameId`). */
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

/** Runs in every frame, in the extension's isolated world: no closure, its argument only. */
function look(engine: string) {
	const ids = chrome.runtime as unknown as FrameIds;
	const path: number[] = [];
	try {
		let inner: Window = window;
		for (let depth = 0; inner.parent !== inner; depth++) {
			const outer = inner.parent as Window & Record<number, unknown>;
			let index = 0;
			while (index < outer.length && outer[index] !== inner) index++;
			if (index >= outer.length || depth >= 20) return null;
			path.unshift(index);
			inner = outer;
		}
	} catch {
		return null;
	}
	const children = [];
	const own = window as unknown as Record<number, unknown>;
	for (const frame of document.querySelectorAll<HTMLIFrameElement>(
		"iframe, frame",
	)) {
		let index = 0;
		while (index < window.length && own[index] !== frame.contentWindow) index++;
		if (index >= window.length) continue;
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
			index,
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
		path: path.join("."),
		url: location.href,
		title: document.title,
		state: document.readyState,
		key: installed?.key ?? null,
		children,
		ids: ids.getFrameId !== undefined,
	};
}

/**
 * `frames` with each one's path as the page around it says it, from the top
 * page down: a frame's own word can name another one in Firefox, which
 * counts a page's frames in shadow roots for a frame of another site and
 * not for the page. A frame no page here shows has none and is left out.
 */
export function fromThePage(frames: readonly FrameSeen[]): FrameSeen[] {
	const placed: FrameSeen[] = [];
	const place = (frame: FrameSeen, path: string) => {
		placed.push({ ...frame, path });
		for (const child of frame.children) {
			const inner = frames.find((one) => one.frameId === child.frameId);
			if (inner && inner.frameId !== 0 && placed.length < frames.length)
				place(inner, path === "" ? `${child.index}` : `${path}.${child.index}`);
		}
	};
	const top = frames.find((frame) => frame.frameId === 0);
	if (top) place(top, "");
	return placed;
}

/** Every document in the tab the extension may read, the top page's too: as it is now, one still loading does not hold it up. */
export async function framesIn(tabId: number): Promise<FrameSeen[]> {
	const results = await chrome.scripting.executeScript({
		target: { tabId, allFrames: true },
		func: look,
		args: [CONTROL_GLOBAL],
		injectImmediately: true,
	});
	const frames: FrameSeen[] = [];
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
	return fromPage ? fromThePage(frames) : frames;
}

/** Runs in a page: whether what it shows at each of `points` is its frame `index`, not something over it. */
function shows(
	engine: string,
	index: number,
	points: { x: number; y: number }[],
): boolean {
	const frame = (window as unknown as Record<number, unknown>)[index];
	const installed = (globalThis as unknown as Record<string, unknown>)[
		engine
	] as { isOwn?: (node: Node) => boolean } | undefined;
	return points.every(({ x, y }) => {
		const at = document
			.elementsFromPoint(x, y)
			.find((element) => installed?.isOwn?.(element) !== true);
		return (
			at !== undefined &&
			"contentWindow" in at &&
			frame !== undefined &&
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
	for (const { id, documentId, index, box } of tab.frame?.through ?? []) {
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
			args: [CONTROL_GLOBAL, index, own],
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
			?.children.find((one) => one.index === Number(part));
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
	for (let depth = 0; depth < parts.length; depth++) {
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
			index: Number(parts[depth]),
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
