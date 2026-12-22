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
import type { FrameBox, TargetTab } from "../tabs.ts";

/** A frame's own frame, as its page draws it: the content box's corner in the page's viewport, and the scale. */
export interface FrameChild extends FrameBox {
	index: number;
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

/** Runs in every frame, in the extension's isolated world: no closure, its argument only. */
function look(engine: string) {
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
		for (let node: Element | null = frame; node; node = node.parentElement) {
			const { transform, rotate } = getComputedStyle(node);
			const matrix = /^matrix\([^,]+, ([^,]+), ([^,]+),/.exec(transform);
			if (
				transform.startsWith("matrix3d") ||
				(matrix && (Number(matrix[1]) !== 0 || Number(matrix[2]) !== 0)) ||
				(rotate !== undefined && rotate !== "" && rotate !== "none")
			)
				turned = true;
		}
		children.push({
			index,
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
	};
}

/** Every document in the tab the extension may read, the top page's too. */
export async function framesIn(tabId: number): Promise<FrameSeen[]> {
	const results = await chrome.scripting.executeScript({
		target: { tabId, allFrames: true },
		func: look,
		args: [CONTROL_GLOBAL],
	});
	const frames: FrameSeen[] = [];
	for (const { frameId, documentId, result } of results) {
		if (!result) continue;
		const { key, ...seen } = result;
		frames.push({
			...seen,
			frameId,
			...(documentId === undefined ? {} : { documentId }),
			...(key === null ? {} : { key }),
		});
	}
	return frames;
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
	const around = [top.url];
	const parts = frame.path.split(".");
	for (let depth = 1; depth < parts.length; depth++) {
		const outer = frames.find(
			(one) => one.path === parts.slice(0, depth).join("."),
		);
		if (outer === undefined) return undefined;
		around.push(outer.url);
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
			...(box === undefined ? {} : { box }),
		},
	};
}
