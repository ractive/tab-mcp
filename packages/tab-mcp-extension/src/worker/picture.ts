/**
 * `browser_screenshot`'s picture (iteration 57): the visible part of the tab
 * in front of its window (`tabs.captureVisibleTab`, which needs
 * `<all_urls>`, "Allow pictures" in the panel, DEC-244; or a click on the
 * icon on the page, `activeTab`, decision 3), scaled so its
 * long side is at most 1568 pixels, then JPEG with the quality lowered step
 * by step until the base64 fits 640 KiB, the cap A13 sets for a page
 * result's pictures. Both browsers: `OffscreenCanvas` and `convertToBlob`,
 * which a Chrome service worker and a Firefox event page both have.
 */

/** The long side of a picture, at most. */
export const MAX_SIDE = 1568;
/** A picture's base64, at most (A13). */
export const MAX_PICTURE_BASE64 = 640 * 1024;
/** The JPEG qualities tried, best first. */
export const QUALITIES = [0.85, 0.7, 0.55, 0.4, 0.25] as const;
/**
 * Captures under two a second: Chrome refuses more
 * (`MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND`, counted per extension, its
 * window's edge not exact); Firefox is spaced the same.
 */
export const CAPTURE_SPACING_MS = 600;

/** After Chrome's refusal for the quota all the same: one more try, this much later. */
export const CAPTURE_RETRY_MS = 1000;

const QUOTA = "MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND";

/** The size `width` × `height` scaled down to fit `max` on its long side. */
export function scaledSize(
	width: number,
	height: number,
	max = MAX_SIDE,
): { width: number; height: number } {
	const long = Math.max(width, height);
	if (long <= max) return { width, height };
	const factor = max / long;
	return {
		width: Math.max(1, Math.round(width * factor)),
		height: Math.max(1, Math.round(height * factor)),
	};
}

/** Characters of the base64 of `bytes` bytes. */
export const base64Length = (bytes: number) => 4 * Math.ceil(bytes / 3);

/** Encodes the picture at a size and quality: the JPEG's bytes. */
export type Encode = (
	width: number,
	height: number,
	quality: number,
) => Promise<Uint8Array>;

export interface Fitted {
	bytes: Uint8Array;
	width: number;
	height: number;
	quality: number;
}

/**
 * The picture scaled to `MAX_SIDE`, at the best quality of `QUALITIES` whose
 * base64 fits `limit`; `undefined` when none does.
 */
export async function fitPicture(
	width: number,
	height: number,
	encode: Encode,
	limit = MAX_PICTURE_BASE64,
): Promise<Fitted | undefined> {
	const size = scaledSize(width, height);
	for (const quality of QUALITIES) {
		const bytes = await encode(size.width, size.height, quality);
		if (base64Length(bytes.length) <= limit) return { bytes, ...size, quality };
	}
	return undefined;
}

/** `bytes` as base64, in chunks (a service worker has `btoa`, not `Buffer`). */
export function toBase64(bytes: Uint8Array): string {
	let text = "";
	for (let i = 0; i < bytes.length; i += 0x8000)
		text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(text);
}

/**
 * A captured picture (a data URL) decoded, with an encoder for `fitPicture`;
 * `close` frees the decoded bitmap.
 */
export async function decoded(dataUrl: string): Promise<{
	width: number;
	height: number;
	encode: Encode;
	close?(): void;
}> {
	const blob = await (await fetch(dataUrl)).blob();
	const bitmap = await createImageBitmap(blob);
	return {
		width: bitmap.width,
		height: bitmap.height,
		encode: async (width, height, quality) => {
			const canvas = new OffscreenCanvas(width, height);
			const context = canvas.getContext("2d");
			if (!context) throw new Error("The picture could not be drawn.");
			context.drawImage(bitmap, 0, 0, width, height);
			const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality });
			return new Uint8Array(await jpeg.arrayBuffer());
		},
		close: () => bitmap.close(),
	};
}

/**
 * `tabs.captureVisibleTab`, at most one every `CAPTURE_SPACING_MS`: a
 * capture waits until that much time passed since the one before; refused
 * for the quota, it tries once more after `CAPTURE_RETRY_MS`. One for the
 * whole worker (`camera`): the quota is the extension's, not a connection's.
 */
export class Camera {
	#last = Number.NEGATIVE_INFINITY;
	#queue: Promise<unknown> = Promise.resolve();
	readonly #capture: (windowId: number) => Promise<string>;
	readonly #now: () => number;
	readonly #sleep: (ms: number) => Promise<void>;

	constructor(
		capture: (windowId: number) => Promise<string> = (windowId) =>
			// A JPEG of high quality: it is encoded again to fit anyway, and a
			// PNG of a large screen is megabytes.
			chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 92 }),
		now: () => number = () => performance.now(),
		sleep: (ms: number) => Promise<void> = (ms) =>
			new Promise((resolve) => setTimeout(resolve, ms)),
	) {
		this.#capture = capture;
		this.#now = now;
		this.#sleep = sleep;
	}

	/**
	 * The visible part of window `windowId`'s tab in front, as a data URL.
	 * `ready` runs after the waits, right before each capture (the retry's
	 * too), and throws if the window no longer shows the tab wanted: with
	 * `<all_urls>` the browser captures whatever tab is in front (DEC-244),
	 * so the check before the waits alone would leave a tab switched to
	 * during them open to the picture.
	 */
	take(windowId: number, ready?: () => Promise<void>): Promise<string> {
		const mine = this.#queue.then(async () => {
			const wait = this.#last + CAPTURE_SPACING_MS - this.#now();
			if (wait > 0) await this.#sleep(wait);
			await ready?.();
			this.#last = this.#now();
			try {
				return await this.#capture(windowId);
			} catch (error) {
				if (!String(error).includes(QUOTA)) throw error;
				await this.#sleep(CAPTURE_RETRY_MS);
				await ready?.();
				this.#last = this.#now();
				return this.#capture(windowId);
			}
		});
		this.#queue = mine.catch(() => undefined);
		return mine;
	}
}

/** The worker's one camera (`Camera`). */
export const camera = new Camera();
