/**
 * Edits as a person's typing makes them. The browser's editing commands
 * fire no `beforeinput` for a script, and an editor with a document of its
 * own (CKEditor 5, Slate, Lexical) takes its text from that event alone:
 * what a command puts into its page is thrown away with the next drawing,
 * or never reaches what it saves. So the page hears the event first, and
 * the command runs only if the page did not cancel it, as for a real key.
 */

import { inFlat } from "./flat.ts";

/** What an edit does, by its `inputType`, and the command that does it. */
const COMMANDS = {
	insertText: "insertText",
	insertParagraph: "insertParagraph",
	insertLineBreak: "insertLineBreak",
	deleteContentBackward: "delete",
	deleteContentForward: "forwardDelete",
} as const;

export type EditType = keyof typeof COMMANDS;

/** Who made an edit: the page, which cancelled the event (or refused it so), the browser, or nobody. */
export type Edited = "page" | "browser" | "none";

/** The editor `field` is in: the outermost editable element, which hears the event. */
export function editorOf(field: Element): Element {
	let host = field;
	for (
		let node = field.parentElement;
		node && (node as HTMLElement).isContentEditable === true;
		node = node.parentElement
	)
		host = node;
	return host;
}

/** The selection as the event has it: editors read what to replace from there. */
function targetRanges(host: Element, type: EditType): StaticRange[] {
	const document = host.ownerDocument;
	const view = document.defaultView;
	const selection = document.getSelection();
	if (!view || !selection || selection.rangeCount === 0) return [];
	if (typeof view.StaticRange !== "function") return [];
	const { startContainer, startOffset, endContainer, endOffset, collapsed } =
		selection.getRangeAt(0);
	// Behind a caret the browser would name the character: which one that is
	// (an emoji, a list's start) is for the editor to say.
	if (collapsed && type.startsWith("delete")) return [];
	if (!inFlat(startContainer, host) || !inFlat(endContainer, host)) return [];
	return [
		new view.StaticRange({
			startContainer,
			startOffset,
			endContainer,
			endOffset,
		}),
	];
}

/** Edit `field`, which has the focus, where its selection is; `text` with `insertText`. */
export function edit(field: Element, type: EditType, text?: string): Edited {
	const document = field.ownerDocument;
	const view = document.defaultView;
	if (!view) return "none";
	const editable = (field as HTMLElement).isContentEditable === true;
	const target = editable ? editorOf(field) : field;
	const ranges = editable ? targetRanges(target, type) : [];
	const free = target.dispatchEvent(
		new view.InputEvent("beforeinput", {
			bubbles: true,
			cancelable: true,
			composed: true,
			inputType: type,
			data: text ?? null,
			...(ranges.length > 0 ? { targetRanges: ranges } : {}),
		}),
	);
	if (!free) return "page";
	if (typeof document.execCommand !== "function") return "none";
	// Firefox fires the event itself for an extension's command: once is enough.
	const again = (event: Event) => {
		if (event.isTrusted) event.stopImmediatePropagation();
	};
	view.addEventListener("beforeinput", again, true);
	try {
		return document.execCommand(COMMANDS[type], false, text)
			? "browser"
			: "none";
	} finally {
		view.removeEventListener("beforeinput", again, true);
	}
}
