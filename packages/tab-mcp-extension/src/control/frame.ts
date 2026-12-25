/**
 * The frame around a page while an AI app uses it through browser control
 * (iteration 57, "The visible stop"): a coloured edge and a small label,
 * the logo and "tab-mcp: <AI app> is using this page" (and "Never ask (YOLO) is on" while it
 * is, iteration 61), with Stop. Drawn in a closed
 * shadow root (the page cannot reach into it, and snapshots do not walk
 * it), with `pointer-events: none` but on Stop, and marked as the
 * extension's own (`own.ts`). The AI app's name is generated content: a
 * page may see that an AI app is there, not which one. Stop counts only a click with `isTrusted`:
 * neither the page nor a `click` step can press it. A page can hide the
 * frame; it is a courtesy, the panel is the authority.
 */

import { markOwn } from "./own.ts";
import { MAX_FRAME_APP } from "./protocol.ts";

/** The attribute that marks the frame's element (a plain `div`: no page's custom element can take it over). */
export const FRAME_ATTRIBUTE = "data-tab-mcp-frame";

/** The frame takes itself away this long after it was last shown: a worker that restarted no longer will. */
export const FRAME_MAX_MS = 120_000;

/** `app` as the label shows it: no control or bidi characters, cut. */
export function appLabel(app: string): string {
	const clean = app
		.replace(/[\p{Cc}\p{Cf}]/gu, "")
		.replace(/\s+/g, " ")
		.trim();
	const chars = Array.from(clean);
	const name =
		chars.length > MAX_FRAME_APP
			? `${chars.slice(0, MAX_FRAME_APP - 1).join("")}…`
			: clean;
	return name || "An AI app";
}

/**
 * The logo (`packages/tab-mcp/scripts/favicon.svg`), made of elements: as an
 * image, a page's Content-Security-Policy could keep it out.
 */
const LOGO: readonly (readonly [string, Record<string, string>])[] = [
	["rect", { width: "64", height: "64", rx: "14", fill: "#1d4ed8" }],
	[
		"path",
		{
			d: "M32 22l3.4-7A3.5 3.5 0 0 1 38.6 13h9.8a3.5 3.5 0 0 1 3.2 2l3.4 7z",
			fill: "#fff",
			"fill-opacity": ".45",
		},
	],
	[
		"path",
		{
			d: "M9 49V26a5 5 0 0 1 5-5h.5l3.7-7.4A3.5 3.5 0 0 1 21.3 12h9.4a3.5 3.5 0 0 1 3.1 1.6L37.5 21H50a5 5 0 0 1 5 5v23a5 5 0 0 1-5 5H14a5 5 0 0 1-5-5z",
			fill: "#fff",
		},
	],
	["rect", { x: "22", y: "35.5", width: "20", height: "5", fill: "#1d4ed8" }],
	["circle", { cx: "21", cy: "38", r: "6", fill: "#1d4ed8" }],
	["circle", { cx: "43", cy: "38", r: "6", fill: "#1d4ed8" }],
];

function logo(document: Document): Element {
	const SVG = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(SVG, "svg");
	svg.setAttribute("class", "logo");
	svg.setAttribute("viewBox", "0 0 64 64");
	svg.setAttribute("aria-hidden", "true");
	for (const [name, attributes] of LOGO) {
		const part = document.createElementNS(SVG, name);
		for (const [key, value] of Object.entries(attributes))
			part.setAttribute(key, value);
		svg.append(part);
	}
	return svg;
}

/** The side panel's colours (`sidepanel/style.css`), light and dark: a test compares them. */
const STYLE = `
:host { all: initial; }
.edge {
	position: fixed;
	inset: 0;
	box-sizing: border-box;
	border: 3px solid transparent;
	border-image: linear-gradient(90deg, #2fd4c0, #4c7dff, #a14dff, #ff4da0, #ff9838) 1;
	pointer-events: none;
}
.label {
	--sheet: #ffffff;
	--ink: #1b2130;
	--edge: #7b8291;
	--strong: #1b2130;
	--on-strong: #ffffff;
	--focus: #1a55c2;
	--danger: #b3261e;
	position: fixed;
	right: 12px;
	bottom: 12px;
	max-width: calc(100vw - 24px);
	box-sizing: border-box;
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 8px;
	border: 1px solid var(--edge);
	border-radius: 10px;
	background: var(--sheet);
	color: var(--ink);
	font: 13px/19px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
	box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25);
	pointer-events: none;
}
@media (prefers-color-scheme: dark) {
	.label {
		--sheet: #1a1e27;
		--ink: #eceef3;
		--edge: #737c8e;
		--strong: #eceef3;
		--on-strong: #11141a;
		--focus: #8fb8ff;
		--danger: #ff8f85;
	}
}
.logo { flex: none; width: 20px; height: 20px; }
.text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.app { unicode-bidi: isolate; font-weight: 600; }
.app::before { content: attr(data-app); }
.never { flex: none; font-weight: 600; color: var(--danger); }
.never[hidden] { display: none; }
button {
	pointer-events: auto;
	flex: none;
	font: inherit;
	font-weight: 600;
	margin-left: 4px;
	color: var(--on-strong);
	background: var(--strong);
	border: 1px solid var(--strong);
	border-radius: 6px;
	padding: 4px 12px;
	cursor: pointer;
}
button:hover { background: color-mix(in srgb, var(--strong) 84%, var(--sheet)); }
button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
`;

const matches = (element: Element, selector: string): boolean => {
	try {
		return element.matches(selector);
	} catch {
		return false; // A browser without the selector.
	}
};

/**
 * Whether the page's `element` may be in the top layer: an open dialog
 * (modal or not: a non-modal one under the frame is never what a press
 * on the frame's place hits), an open popover, the fullscreen element.
 */
const layer = (element: Element): boolean =>
	(element.localName === "dialog" && element.hasAttribute("open")) ||
	matches(element, ":popover-open") ||
	element.ownerDocument.fullscreenElement === element;

/** The page's top-layer elements now (in the document's light tree), the frame's `own` host left out. */
function layers(document: Document, own: Element): Set<Element> {
	const found = new Set<Element>();
	for (const element of document.querySelectorAll("dialog[open], [popover]"))
		if (element !== own && layer(element)) found.add(element);
	if (document.fullscreenElement) found.add(document.fullscreenElement);
	return found;
}

/** The frame of one document. */
export class Frame {
	readonly #document: Document;
	readonly #onStop: () => void;
	#host: HTMLElement | undefined;
	#app: HTMLElement | undefined;
	#never: HTMLElement | undefined;
	#stop: HTMLElement | undefined;
	#expiry: ReturnType<typeof setTimeout> | undefined;

	/** Until when the click that follows a Stop pressed by `pointerdown` is swallowed. */
	#swallowUntil = 0;

	/** The page's top-layer elements at the frame's last show: the frame is drawn above them. */
	#below = new Set<Element>();

	/** `onStop`: the user pressed Stop (a trusted click). */
	constructor(document: Document, onStop: () => void) {
		this.#document = document;
		this.#onStop = onStop;
		const view = document.defaultView;
		if (!view) return;
		/**
		 * Stop also by a trusted press at its place, heard on the window in
		 * the capture phase: while the page shows a modal dialog everything
		 * outside it, the frame included, is inert and takes no click, and a
		 * page's capture-phase click stopper (a focus trap's) keeps the click
		 * from the button. The press is the extension's, so the page gets
		 * neither it nor the click after it.
		 */
		view.addEventListener("pointerdown", (event) => this.#pressed(event), {
			capture: true,
		});
		for (const type of ["mousedown", "pointerup", "mouseup", "click"])
			view.addEventListener(
				type,
				(event) => {
					if (!event.isTrusted || Date.now() > this.#swallowUntil) return;
					event.stopImmediatePropagation();
					event.preventDefault();
					if (type === "click") this.#swallowUntil = 0;
				},
				{ capture: true },
			);
	}

	/** A trusted press of the main button inside Stop's box while the frame shows: Stop. */
	#pressed(event: Event): void {
		const press = event as PointerEvent;
		if (!press.isTrusted || press.button !== 0 || !this.shown || !this.#stop)
			return;
		const box = this.#stop.getBoundingClientRect();
		if (
			box.width <= 0 ||
			box.height <= 0 ||
			press.clientX < box.left ||
			press.clientX > box.right ||
			press.clientY < box.top ||
			press.clientY > box.bottom
		)
			return;
		// Not on the frame (it is inert, or covered): a dialog, popover or
		// fullscreen element the page opened since the frame's last show is
		// drawn above it, and a press on what it holds is the page's. A press
		// on a modal dialog itself (its backdrop, which lets Stop show
		// through) is still Stop.
		const path = press.composedPath();
		if (
			!path.includes(this.#host as HTMLElement) &&
			path.some(
				(node) =>
					(node as Node).nodeType === 1 &&
					layer(node as Element) &&
					!this.#below.has(node as Element) &&
					!(node === path[0] && (node as Element).localName === "dialog"),
			)
		)
			return;
		event.stopImmediatePropagation();
		event.preventDefault();
		this.#swallowUntil = Date.now() + 1_000;
		this.hide();
		this.#onStop();
	}

	/** Whether the frame is in the page now. */
	get shown(): boolean {
		return this.#host?.isConnected === true;
	}

	/**
	 * Show the frame with `app`'s name, and that "Never ask" is on
	 * (`neverAsk`) (again, if the page removed it), in
	 * the top layer where the browser has one: above the page's dialogs.
	 * Never throws: the frame is a courtesy, a run must not fail for it.
	 */
	show(app: string, neverAsk = false): void {
		try {
			const host = this.#host ?? this.#build();
			const name = appLabel(app);
			// Drawn by the style sheet, not text: a page's `window.find` finds
			// text in a closed shadow root too, and could try the names of AI apps.
			(this.#app as HTMLElement).dataset["app"] = name;
			(this.#never as HTMLElement).hidden = !neverAsk;
			this.#stop?.setAttribute("aria-label", `Stop ${name} using this page`);
			if (!host.isConnected) this.#document.documentElement.append(host);
			// Again on every show: above a dialog the page opened since.
			const popover = host as HTMLElement & {
				showPopover?: () => void;
				hidePopover?: () => void;
			};
			if (typeof popover.showPopover === "function") {
				if (host.matches(":popover-open")) popover.hidePopover?.();
				popover.showPopover();
			}
			this.#below = layers(this.#document, host);
		} catch {
			// The page or the document does not allow it (an XML document).
		}
		clearTimeout(this.#expiry);
		this.#expiry = setTimeout(() => this.hide(), FRAME_MAX_MS);
	}

	hide(): void {
		clearTimeout(this.#expiry);
		this.#expiry = undefined;
		this.#host?.remove();
	}

	#build(): HTMLElement {
		const document = this.#document;
		const host = document.createElementNS(
			"http://www.w3.org/1999/xhtml",
			"div",
		) as HTMLElement;
		markOwn(host);
		host.setAttribute(FRAME_ATTRIBUTE, "");
		host.setAttribute("popover", "manual");
		for (const [name, value] of [
			["all", "initial"],
			["position", "fixed"],
			["inset", "0"],
			["width", "auto"],
			["height", "auto"],
			["margin", "0"],
			["padding", "0"],
			["border", "0"],
			["background", "transparent"],
			["overflow", "visible"],
			["display", "block"],
			["pointer-events", "none"],
			["z-index", "2147483647"],
		])
			host.style.setProperty(name as string, value as string, "important");
		const root = host.attachShadow({ mode: "closed" });
		const style = document.createElement("style");
		style.textContent = STYLE;
		const edge = document.createElement("div");
		edge.className = "edge";
		const label = document.createElement("div");
		label.className = "label";
		label.setAttribute("role", "status");
		const text = document.createElement("span");
		text.className = "text";
		const app = document.createElement("bdi");
		app.className = "app";
		text.append("tab-mcp: ", app, " is using this page");
		// Beside the text, not in it: a long name is cut, this never.
		const never = document.createElement("span");
		never.className = "never";
		never.textContent = "· Never ask (YOLO) is on ·";
		never.hidden = true;
		const stop = document.createElement("button");
		stop.type = "button";
		stop.textContent = "Stop";
		// A click without a press before it (the keyboard: Enter or Space on Stop).
		stop.addEventListener("click", (event) => {
			if (!event.isTrusted || !this.shown) return;
			event.stopPropagation();
			this.hide();
			this.#onStop();
		});
		label.append(logo(document), text, never, stop);
		root.append(style, edge, label);
		this.#host = host;
		this.#app = app;
		this.#never = never;
		this.#stop = stop;
		return host;
	}
}
