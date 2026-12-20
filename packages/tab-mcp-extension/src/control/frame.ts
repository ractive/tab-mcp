/**
 * The frame around a page while an AI app uses it through browser control
 * (iteration 57, "The visible stop"): a coloured edge and a small label,
 * "tab-mcp: <AI app> is using this page", with Stop. Drawn in a closed
 * shadow root (the page cannot reach into it, and snapshots do not walk
 * it), with `pointer-events: none` but on Stop, and marked as the
 * extension's own (`own.ts`). Stop counts only a click with `isTrusted`:
 * neither the page nor a `click` step can press it. A page can hide the
 * frame; it is a courtesy, the panel is the authority.
 */

import { markOwn } from "./own.ts";

/** The frame's element in the page (a custom element's name: it can have a shadow root). */
export const FRAME_TAG = "tab-mcp-frame";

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
	position: fixed;
	right: 12px;
	bottom: 12px;
	max-width: calc(100vw - 24px);
	box-sizing: border-box;
	display: flex;
	align-items: center;
	gap: 10px;
	padding: 6px 6px 6px 12px;
	border-radius: 8px;
	background: #1d1d22;
	color: #ffffff;
	font: 13px/1.3 system-ui, sans-serif;
	box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
	pointer-events: none;
}
.text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button {
	pointer-events: auto;
	flex: none;
	font: inherit;
	font-weight: 600;
	color: #1d1d22;
	background: #ffb000;
	border: 0;
	border-radius: 6px;
	padding: 4px 12px;
	cursor: pointer;
}
button:hover { background: #ffc640; }
button:focus-visible { outline: 2px solid #ffffff; outline-offset: 2px; }
`;

/** The frame of one document. */
export class Frame {
	readonly #document: Document;
	readonly #onStop: () => void;
	#host: HTMLElement | undefined;
	#text: HTMLElement | undefined;

	/** `onStop`: the user pressed Stop (a trusted click). */
	constructor(document: Document, onStop: () => void) {
		this.#document = document;
		this.#onStop = onStop;
	}

	/** Whether the frame is in the page now. */
	get shown(): boolean {
		return this.#host?.isConnected === true;
	}

	/** Show the frame with `app`'s name (again, if the page removed it). */
	show(app: string): void {
		const host = this.#host ?? this.#build();
		(this.#text as HTMLElement).textContent =
			`tab-mcp: ${app} is using this page`;
		if (!host.isConnected) this.#document.documentElement.append(host);
	}

	hide(): void {
		this.#host?.remove();
	}

	#build(): HTMLElement {
		const document = this.#document;
		const host = document.createElement(FRAME_TAG);
		markOwn(host);
		for (const [name, value] of [
			["all", "initial"],
			["position", "fixed"],
			["inset", "0"],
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
		const text = document.createElement("span");
		text.className = "text";
		const stop = document.createElement("button");
		stop.type = "button";
		stop.textContent = "Stop";
		stop.addEventListener("click", (event) => {
			if (!event.isTrusted) return;
			event.stopPropagation();
			this.hide();
			this.#onStop();
		});
		label.append(text, stop);
		root.append(style, edge, label);
		this.#host = host;
		this.#text = text;
		return host;
	}
}
