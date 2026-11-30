/**
 * The pairing box's "How do I add it?": the client library's steps per AI app
 * (`@ractive-ch/tab-mcp-client/setup`, the same as its connect dialog), each
 * command in a block with its own Copy. Text only through `textContent`.
 */

import { setupInstructions } from "@ractive-ch/tab-mcp-client/setup";
import { SERVER_NAME } from "../protocol.ts";

/** How long a Copy button shows its check and says "Copied". */
export const COPIED_MS = 1500;

const SVG = "http://www.w3.org/2000/svg";

/** A Copy button's name and tooltip: "Copy address", "Copied address". */
function nameCopy(
	button: HTMLElement,
	what: "Copy" | "Copied",
	noun: string | undefined,
): void {
	const name = noun === undefined ? what : `${what} ${noun}`;
	button.setAttribute("aria-label", name);
	button.title = name;
	button.toggleAttribute("data-copied", what === "Copied");
}

/**
 * Makes `button` a Copy button (owner, 2026-11-29): a button with the copy
 * icon alone, two sheets, and a check in its place while it says "Copied"
 * (`data-copied`, style.css). Its name and its tooltip say what it copies
 * ("Copy address"): an icon alone needs the words somewhere, as the pin
 * does (DEC-230).
 */
export function copyButton(button: HTMLElement, noun?: string): void {
	const doc = button.ownerDocument;
	const svg = doc.createElementNS(SVG, "svg");
	svg.setAttribute("class", "copy-icon");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("width", "16");
	svg.setAttribute("height", "16");
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("focusable", "false");
	const path = (className: string, d: string) => {
		const p = doc.createElementNS(SVG, "path");
		p.setAttribute("class", className);
		p.setAttribute("d", d);
		return p;
	};
	svg.append(
		path(
			"copy-shape",
			"M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM5 16H4.5A1.5 1.5 0 0 1 3 14.5v-10A1.5 1.5 0 0 1 4.5 3h10A1.5 1.5 0 0 1 16 4.5V5",
		),
		path("copy-done", "M5 12.5l4.5 4.5L19 7.5"),
	);
	button.classList.add("copy");
	button.replaceChildren(svg);
	nameCopy(button, "Copy", noun);
}

/**
 * Copy `text` with `button`, which shows a check and says "Copied" for a
 * moment; with `noun` its name says what ("Copied Codex command"), and
 * `announce` tells a screen reader, whose focus stays on the button.
 * `failed` gets the text when the clipboard refuses (the panel not focused,
 * say), to show it whole.
 */
export function copyText(
	button: HTMLElement,
	text: string,
	failed: (text: string) => void,
	noun?: string,
	announce?: (message: string) => void,
): void {
	const say = (what: "Copy" | "Copied") => nameCopy(button, what, noun);
	const clipboard = button.ownerDocument.defaultView?.navigator.clipboard;
	if (clipboard === undefined) {
		failed(text);
		return;
	}
	clipboard.writeText(text).then(
		() => {
			say("Copied");
			announce?.(noun === undefined ? "Copied" : `Copied ${noun}`);
			setTimeout(() => say("Copy"), COPIED_MS);
		},
		() => failed(text),
	);
}

/** What a refused Copy of a command says: the command is selected instead. */
export const SELECTED = "Selected: copy it with Ctrl+C or ⌘C";

/**
 * The list items for `address`: per AI app its name, what to do, a command
 * with Copy, a note. `announce` says what a Copy did (a polite status).
 */
export function setupSteps(
	doc: Document,
	address: string,
	announce: (message: string) => void,
): HTMLLIElement[] {
	const el = <K extends keyof HTMLElementTagNameMap>(
		tag: K,
		className?: string,
		text?: string,
	): HTMLElementTagNameMap[K] => {
		const node = doc.createElement(tag);
		if (className !== undefined) node.className = className;
		if (text !== undefined) node.textContent = text;
		return node;
	};
	return setupInstructions(SERVER_NAME, address).map(
		({ app, text, command, note }) => {
			const li = el("li");
			li.append(el("strong", undefined, app), el("span", undefined, text));
			if (command !== undefined) {
				const pre = el("pre", undefined, command);
				pre.dir = "ltr";
				const noun = `${app} command`;
				const copy = el("button");
				copy.type = "button";
				copyButton(copy, noun);
				// A refused clipboard: the command selected in place, its lines
				// as they are (a one-line copy of Codex's two would run wrong).
				const selected = () => {
					doc.getSelection()?.selectAllChildren(pre);
					announce(SELECTED);
				};
				copy.addEventListener("click", () =>
					copyText(copy, command, selected, noun, announce),
				);
				const block = el("div", "command");
				block.append(pre, copy);
				li.append(block);
			}
			if (note !== undefined) {
				const small = el("p", "note muted small");
				small.append(
					...note.map((part) =>
						"code" in part ? el("code", undefined, part.code) : part.text,
					),
				);
				li.append(small);
			}
			return li;
		},
	);
}
