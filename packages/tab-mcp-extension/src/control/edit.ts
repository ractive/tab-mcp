/**
 * Edits as a person's typing makes them. The browser's editing commands
 * fire no `beforeinput` for a script, and an editor with a document of its
 * own (CKEditor 5, Slate, Lexical) takes its text from that event alone:
 * what a command puts into its page is thrown away with the next drawing,
 * or never reaches what it saves. So the page hears the event first, and
 * the command runs only if the page did not cancel it, as for a real key.
 */

import { secretKind } from "./fields.ts";
import { inFlat } from "./flat.ts";
import { deepActive, hasFocus } from "./focus.ts";

/** What an edit does, by its `inputType`, and the command that does it. */
const COMMANDS = {
	insertText: "insertText",
	insertParagraph: "insertParagraph",
	insertLineBreak: "insertLineBreak",
	deleteContentBackward: "delete",
	deleteContentForward: "forwardDelete",
} as const;

export type EditType = keyof typeof COMMANDS;

/**
 * Who made an edit: the page, which cancelled the event (or refused it so),
 * the browser, or nobody; nobody either where the field no longer has the
 * focus (`lost`: the command would edit elsewhere), or is one for a
 * password or card by now (`secret`).
 */
export type Edited = "page" | "browser" | "none" | "lost" | "secret";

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

/**
 * Whether an editing command would edit `field`: it has the focus, not a
 * field or an editor of its own inside it (a widget's in an editor, a
 * picture's caption), which count as in the editor themselves.
 */
function edits(field: Element): boolean {
	if (!field.isConnected || !hasFocus(field)) return false;
	const active = deepActive(field.ownerDocument);
	return (
		active === field ||
		(active !== null &&
			!active.matches("input, textarea, select") &&
			editorOf(active) === editorOf(field))
	);
}

/** Whether nothing may be typed into `field` (`fields.ts`), as it is now: a page may make it a password field when it gets the focus. */
export function barred(field: Element): boolean {
	const kind = secretKind(field);
	return kind === "password" || kind === "card";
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

/**
 * Edit `field` where its selection is; `text` with `insertText`. The
 * command edits whatever has the focus, and the page's handlers of the
 * event run before it: they may have moved it, to a password field too.
 */
export function edit(field: Element, type: EditType, text?: string): Edited {
	const document = field.ownerDocument;
	const view = document.defaultView;
	if (!view) return "none";
	if (!edits(field)) return "lost";
	if (barred(field)) return "secret";
	const kind = secretKind(field);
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
	if (!edits(field)) return "lost";
	if (secretKind(field) !== kind) return "secret";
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
