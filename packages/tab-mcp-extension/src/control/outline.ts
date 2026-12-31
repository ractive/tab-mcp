/**
 * Browser control's snapshot (iteration 57): the page as an outline by ARIA
 * role and accessible name, as Playwright MCP's `browser_snapshot` shows
 * it, computed in the content script with no `debugger`. Visible elements
 * only; open shadow roots and same-origin frames walked, closed roots not,
 * cross-origin frames as one line. Every element one can act on gets a
 * reference `e<n>` (valid with the document's page key), kept across
 * snapshots while its role and name stay the same.
 *
 * Sized for an AI app's turn (iteration 57, PR 2a): 50,000 characters by
 * default and at most; where the page is longer, a long list or table
 * folded to its first 30 items; a name left out where it only repeats the content below;
 * `find` for the lines with a word, `only: "controls"` for the controls
 * and headings; the walk stops after a second. The tree is kept as well as
 * the text, for the difference after an action (PR 2b).
 */

import { computeAccessibleName, getRole } from "dom-accessibility-api";
import { blockedFrame } from "./blocked.ts";
import { dateFormat, isTextField, secretKind, secretOf } from "./fields.ts";
import { closestFlat, flatParentElement, inFlat } from "./flat.ts";
import { frameLine, framePath, frameSite } from "./frame-path.ts";
import { HoverRules, hiddenBy, hidesVisibility } from "./hover.ts";
import { quickName } from "./names.ts";
import { isOwn } from "./own.ts";
import { cutText, DEFAULT_OUTLINE, REF_PATTERN } from "./protocol.ts";
import { normalize } from "./words.ts";

/** A list or table shows this many children of one role; the rest are folded. */
export const FOLD_AT = 30;
/** `find` shows at most this many matching lines. */
export const MAX_MATCHES = 50;
/** The walk stops after this long, so no page makes a call hang. */
export const WALK_BUDGET_MS = 1_000;
/** The visible text the `(label)` check reads, at most (a big container's is long). */
const VISIBLE_TEXT_MAX = 4_000;
/** Names and values are cut here. */
const MAX_NAME = 200;
/** A text line is cut here. */
const MAX_TEXT = 2_000;
/** A `select` lists at most this many options. */
const MAX_OPTIONS = 50;

/** Roles that get a reference. */
export const INTERACTIVE = new Set([
	"button",
	"link",
	"textbox",
	"searchbox",
	"checkbox",
	"radio",
	"combobox",
	"listbox",
	"option",
	"menuitem",
	"menuitemcheckbox",
	"menuitemradio",
	"tab",
	"switch",
	"slider",
	"spinbutton",
	"treeitem",
	"clickable",
]);

/**
 * Roles of what a page shows but often makes a control of: an entry that
 * opens, a sortable column's head, a calendar's day, a picture. Each keeps
 * its role and gets a reference where it takes clicks (`acts`).
 */
const CELL_ROLES = new Set(["cell", "gridcell", "columnheader", "rowheader"]);
/** Those that hold much else: named by their first own text (`entryName`). */
const ENTRY_ROLES = new Set(["row", "listitem", "article", "figure"]);
export const SHOWN_ROLES: ReadonlySet<string> = new Set([
	...CELL_ROLES,
	...ENTRY_ROLES,
	"heading",
	"paragraph",
	"img",
	"image",
]);

/** Roles whose content is their name or value: not walked further. */
const LEAF = new Set([
	"textbox",
	"searchbox",
	"checkbox",
	"radio",
	"switch",
	"slider",
	"spinbutton",
	"img",
	"image",
	"progressbar",
	"meter",
	"separator",
	"combobox",
	"listbox",
]);

/** Roles that only group: their children move up a level. */
const GENERIC = new Set(["generic", "none", "presentation", ""]);

/** Roles shown only with a name (else flattened). */
const NAMED_ONLY = new Set(["region", "form", "group", "section"]);

/** Never walked. */
const SKIP = new Set([
	"script",
	"style",
	"noscript",
	"template",
	"head",
	"meta",
	"link",
	"title",
]);

/** Characters without a width count as spaces: they part words ("Delete\u200baccount"), and alone they are nothing (MUI's empty list box shows one). */
const collapse = (text: string) =>
	text.replace(/[\s\u200b\u2060]+/g, " ").trim();
/**
 * Words without the spaces between them, for equality only: a name joins
 * inline elements' text with none ("Hacker Newsnew"). Never for "contains",
 * which would match letters across words.
 */
const squash = (text: string) => normalize(text).replace(/\s+/g, "");
const cut = cutText;

/** The numbers in a text, in order ("1 00" for "$1.00", "100" for "$100"). */
const numbers = (text: string) =>
	normalize(text)
		.match(/\p{N}+/gu)
		?.join(" ") ?? "";

/**
 * Whether an element's `name` is the one a step gives (`Named`, finding 1
 * of iteration 59), compared as the outline compares names: equal words,
 * case, accents, spaces and punctuation aside (a cut name's "…" too), and
 * the same numbers in the same order, so spaces and signs between digits
 * still count. A name of signs only ("×", "+") is compared as it is,
 * spaces collapsed and case aside: without words it would equal every
 * element with no name.
 */
export function sameName(name: string, wanted: string): boolean {
	const words = squash(wanted);
	// Numbers as the names write them: "$1.00" is not "$100" (review of PR 345).
	if (words !== "")
		return squash(name) === words && numbers(name) === numbers(wanted);
	return (
		collapse(name).toLocaleLowerCase() === collapse(wanted).toLocaleLowerCase()
	);
}
const quote = (text: string) => JSON.stringify(text);

/**
 * The roles of ARIA 1.2 and the graphics module: a `role` token outside
 * them is not a role (the browser ignores it too), so the outline never
 * writes a page's word where a role stands.
 */
const ARIA_ROLES = new Set([
	"alert",
	"alertdialog",
	"application",
	"article",
	"banner",
	"blockquote",
	"button",
	"caption",
	"cell",
	"checkbox",
	"code",
	"columnheader",
	"combobox",
	"comment",
	"complementary",
	"contentinfo",
	"definition",
	"deletion",
	"dialog",
	"directory",
	"document",
	"emphasis",
	"feed",
	"figure",
	"form",
	"generic",
	"graphics-document",
	"graphics-object",
	"graphics-symbol",
	"grid",
	"gridcell",
	"group",
	"heading",
	"image",
	"img",
	"insertion",
	"link",
	"list",
	"listbox",
	"listitem",
	"log",
	"main",
	"mark",
	"marquee",
	"math",
	"menu",
	"menubar",
	"menuitem",
	"menuitemcheckbox",
	"menuitemradio",
	"meter",
	"navigation",
	"none",
	"note",
	"option",
	"paragraph",
	"presentation",
	"progressbar",
	"radio",
	"radiogroup",
	"region",
	"row",
	"rowgroup",
	"rowheader",
	"scrollbar",
	"search",
	"searchbox",
	"section",
	"separator",
	"slider",
	"spinbutton",
	"status",
	"strong",
	"subscript",
	"suggestion",
	"superscript",
	"switch",
	"tab",
	"table",
	"tablist",
	"tabpanel",
	"term",
	"textbox",
	"time",
	"timer",
	"toolbar",
	"tooltip",
	"tree",
	"treegrid",
	"treeitem",
]);

/** The first token of `role` that is an ARIA role (the fallback list ARIA allows), lower case. */
export function explicitRole(element: Element): string | undefined {
	const tokens = (element.getAttribute("role") ?? "")
		.toLowerCase()
		.split(/\s+/);
	return tokens.find((token) => ARIA_ROLES.has(token));
}

/** A new page key: 6 characters of `a-z0-9`. */
export function newPageKey(): string {
	const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
	const bytes = crypto.getRandomValues(new Uint8Array(6));
	return [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
}

/**
 * What a reference is for: `act`, a control a step may act on; `view`, a
 * folded list or table, only for a snapshot of the rest.
 */
export type RefKind = "act" | "view";

interface RefEntry {
	ref: string;
	role: string;
	name: string;
	/** The row it is in (`contextOf`), when it was given. */
	context: string | undefined;
	kind: RefKind;
	/** A clickable's or an entry's text beyond its name (`wholeText`). */
	text: string | undefined;
	element: WeakRef<Element>;
}

/**
 * All the text in a clickable, whose shown text is its name: a part that
 * shows only while the pointer is over it changes the name, not this. Of
 * an entry, whose name is only its first text, its texts, a line each
 * (its links' too): they tell its record from another drawn on the same
 * nodes.
 */
export const wholeText = (element: Element, role: string) =>
	role === "clickable"
		? (element.textContent ?? "").slice(0, 2_000)
		: ENTRY_ROLES.has(role)
			? ownTexts(element, { links: true }).join("\n")
			: undefined;

/** Whether an entry with the texts `now` is the one that had `before` (`wholeText`): the same, or one with more (a part shown on hover). */
export function sameEntry(before: string, now: string): boolean {
	if (before === now) return true;
	const [few = [], many = []] = [before, now]
		.map((text) => text.split("\n").filter((line) => line !== ""))
		.sort((a, b) => a.length - b.length);
	if (few.length === 0 || few.length === many.length) return false;
	let at = 0;
	for (const line of many) if (line === few[at]) at++;
	return at === few.length;
}

/** What a reference resolves to. */
export type Resolved =
	| {
			element: Element;
			role: string;
			name: string;
			context: string | undefined;
			kind: RefKind;
			text: string | undefined;
	  }
	| {
			problem: "unknown" | "gone";
			/** Where only the element's name changed since: the element. */
			renamed?: Element;
	  };

/**
 * The references of one document: `e<n>`, valid with the document's page
 * key, which a run checks before any reference is looked up.
 */
export class Refs {
	readonly key: string;
	#counter = 0;
	#byElement = new WeakMap<Element, RefEntry>();
	#byRef = new Map<string, RefEntry>();
	/** References given out once and no longer valid: the page changed under them (`renamed`: only the element's name). */
	#retired = new Map<
		string,
		Pick<RefEntry, "element" | "name" | "context"> & { renamed: boolean }
	>();

	constructor(key: string = newPageKey()) {
		this.key = key;
	}

	/**
	 * Number the references from `first` on, if none was given out yet: the
	 * worker passes the number after its tab's last document's, so a
	 * reference of an earlier page in the tab never names an element here,
	 * even with this page's key.
	 */
	startAt(first: number): void {
		if (this.#counter === 0 && Number.isSafeInteger(first) && first > 1)
			this.#counter = first <= 900_000 ? first - 1 : 0;
	}

	/** The last reference's number (0: none yet). */
	get last(): number {
		return this.#counter;
	}

	/** The reference `element` has for acting on, if a snapshot gave it one (none is made). */
	known(element: Element): string | undefined {
		const entry = this.#byElement.get(element);
		return entry && entry.kind === "act" && this.#byRef.get(entry.ref) === entry
			? entry.ref
			: undefined;
	}

	/**
	 * The reference of `element` with this role and name in this row
	 * (`contextOf`): the same as before, or a new one.
	 */
	refFor(
		element: Element,
		role: string,
		name: string,
		kind: RefKind = "act",
	): string {
		const known = this.#byElement.get(element);
		const context = contextOf(element);
		if (
			known &&
			known.role === role &&
			known.name === name &&
			known.context === context &&
			(!ENTRY_ROLES.has(role) ||
				sameEntry(known.text ?? "", wholeText(element, role) ?? ""))
		) {
			// A control that was also a folded list's stays a control.
			if (kind === "act") known.kind = "act";
			return known.ref;
		}
		if (known)
			this.#retire(known, known.role === role && known.context === context);
		const ref = `e${++this.#counter}`;
		const entry = {
			ref,
			role,
			name,
			context,
			kind,
			text: wholeText(element, role),
			element: new WeakRef(element),
		};
		this.#byElement.set(element, entry);
		this.#byRef.set(ref, entry);
		return ref;
	}

	/** The element of `ref`, with the role and name it had in the snapshot. */
	resolve(ref: string): Resolved {
		if (!REF_PATTERN.test(ref)) return { problem: "unknown" };
		const entry = this.#byRef.get(ref);
		if (!entry) {
			if (!this.#retired.has(ref)) return { problem: "unknown" };
			// Given a new reference when its name changed: the element as it is now.
			const old = this.#retired.get(ref);
			const renamed = old?.renamed ? old.element.deref() : undefined;
			return renamed?.isConnected
				? { problem: "gone", renamed }
				: { problem: "gone" };
		}
		const element = entry.element.deref();
		if (!element?.isConnected) return { problem: "gone" };
		return {
			element,
			role: entry.role,
			name: entry.name,
			context: entry.context,
			kind: entry.kind,
			text: entry.text,
		};
	}

	/**
	 * The element `ref` was given for, the name and the row it had then,
	 * whatever the page made of it since (its name, its role, the row's words): only for
	 * looking at it. A step that acts on it uses `resolve`, as the page may
	 * use the element for another entry by now.
	 */
	given(
		ref: string,
	):
		| { element: Element; name: string; context: string | undefined }
		| undefined {
		const entry = this.#byRef.get(ref) ?? this.#retired.get(ref);
		const element = entry?.element.deref();
		return entry && element
			? { element, name: entry.name, context: entry.context }
			: undefined;
	}

	/** Forget references whose elements are gone. */
	prune(): void {
		for (const entry of this.#byRef.values())
			if (!entry.element.deref()?.isConnected) this.#retire(entry, false);
	}

	/** `renamed`: only the element's name changed (it has a new reference). */
	#retire({ ref, element, name, context }: RefEntry, renamed: boolean): void {
		this.#byRef.delete(ref);
		this.#retired.set(ref, { element, name, context, renamed });
		if (this.#retired.size > 2_000) {
			const oldest = this.#retired.keys().next().value;
			if (oldest !== undefined) this.#retired.delete(oldest);
		}
	}
}

export interface OutlineOptions {
	/**
	 * Whether layout can be read (`checkVisibility`, sizes): true in a
	 * browser; false in happy-dom, which has no layout, so only `display`,
	 * `visibility` and `opacity` count.
	 */
	layout: boolean;
	maxChars: number;
	/** How long the walk may take (`WALK_BUDGET_MS`). */
	budgetMs: number;
	/** Only the lines with this word or phrase, with their parents. */
	find?: string;
	/** Only controls and headings, with their parents. */
	only?: "controls";
	/** Leave out names that only repeat the content below (the plain outline). */
	distill: boolean;
	/**
	 * Inside a part the page shows only on hover (`hover.ts`; set by the
	 * walk, not by a caller): visibility by style only (the part has no
	 * layout while hidden), `visibility` not hiding where the part is shown
	 * by it, and its controls marked `[hover]`.
	 */
	onHover?: { visibility: boolean };
}

const DEFAULTS: OutlineOptions = {
	layout: true,
	maxChars: DEFAULT_OUTLINE,
	budgetMs: WALK_BUDGET_MS,
	distill: true,
};

/** An element's line in the tree, with what the diff and folding need. */
export interface OutlineLine {
	line: string;
	children: OutlineNode[];
	role?: string;
	name?: string;
	/** A field's value as shown (never a hidden one). */
	value?: string;
	ref?: string;
	element?: Element;
	/** A frame of another site, or one that is not read: a way into content, so with `only: "controls"` too. */
	frame?: true;
}

export type OutlineNode = OutlineLine | { text: string } | { break: true };

const BREAK: OutlineNode = { break: true };

/** Elements whose text starts a new line: blocks, whatever their style says in happy-dom. */
const BLOCK = new Set([
	"address",
	"article",
	"aside",
	"blockquote",
	"dd",
	"details",
	"dialog",
	"div",
	"dl",
	"dt",
	"fieldset",
	"figcaption",
	"figure",
	"footer",
	"form",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"header",
	"hr",
	"label",
	"li",
	"main",
	"nav",
	"ol",
	"p",
	"pre",
	"section",
	"table",
	"td",
	"th",
	"tr",
	"ul",
	"br",
]);

type Seen = "skip" | "children" | "show";

/** Per document, one without a browsing context: a copy there loads nothing and runs no page code. */
const inertDocuments = new WeakMap<Document, Document>();

/**
 * The role `element` has without its `role` attribute. `getRole` takes the
 * attribute's first word as it is, so an element whose attribute names no
 * ARIA role is read from a copy without it, made in an inert document.
 */
function implicitRole(element: Element): string {
	if (!element.hasAttribute("role")) return getRole(element) ?? "";
	const owner = element.ownerDocument;
	let inert = inertDocuments.get(owner);
	if (!inert) {
		inert = owner.implementation.createHTMLDocument("");
		inertDocuments.set(owner, inert);
	}
	const copy = inert.importNode(element, false) as Element;
	copy.removeAttribute("role");
	const role = getRole(copy) ?? "";
	return ARIA_ROLES.has(role) ? role : "";
}

/** The controls a disabled `fieldset` disables (HTML's form-associated ones). */
const FIELDSET_DISABLES = new Set([
	"button",
	"input",
	"select",
	"textarea",
	"fieldset",
]);

/** A text field that takes text now. */
export const takesText = (element: Element | null): boolean =>
	element !== null &&
	isTextField(element) &&
	(element as HTMLInputElement).readOnly !== true &&
	!isDisabled(element);

/**
 * Whether `element` is disabled as the browser takes it (dogfood c of
 * iteration 59): its own `disabled` (a native control's, or a custom
 * element's property), `aria-disabled="true"` on it, or a disabled
 * `fieldset` around a native control (outside the fieldset's first
 * `legend`), which `disabled` does not show. One rule for the outline's
 * mark and the action's check.
 */
export const isDisabled = (element: Element): boolean =>
	element.getAttribute("aria-disabled") === "true" || takesNoInput(element);

/** Disabled for the browser itself: it takes no focus and no click (`aria-disabled` is the page's word only). */
export function takesNoInput(element: Element): boolean {
	if ((element as HTMLButtonElement).disabled === true) return true;
	if (!FIELDSET_DISABLES.has(element.localName)) return false;
	for (
		let fieldset = element.parentElement?.closest("fieldset[disabled]");
		fieldset;
		fieldset = fieldset.parentElement?.closest("fieldset[disabled]")
	) {
		const legend = [...fieldset.children].find(
			(child) => child.localName === "legend",
		);
		if (!legend?.contains(element)) return true;
	}
	return false;
}

/** The role of `element` as the outline names it. */
export function roleOf(element: Element, style?: CSSStyleDeclaration): string {
	const tag = element.localName;
	const type = (element.getAttribute("type") ?? "").toLowerCase();
	const explicit = explicitRole(element);
	if (explicit) return explicit;
	if (tag === "input" && type === "password") return "textbox";
	// No role in ARIA: a date or time field takes its value as text.
	if (dateFormat(element) !== undefined) return "textbox";
	if (tag === "summary") return "button";
	let role = implicitRole(element);
	if (role === "presentation") role = "none";
	if (tag === "p" && GENERIC.has(role)) return "paragraph";
	if (
		GENERIC.has(role) &&
		(element as HTMLElement).isContentEditable &&
		(element.parentElement as HTMLElement | null)?.isContentEditable !== true
	)
		return "textbox";
	if (!GENERIC.has(role)) return role;
	// One the page made draggable (a card on a board) is there to be dragged: a reference for a drag step.
	const takesClicks =
		style !== undefined &&
		(clickable(element, style) || element.getAttribute("draggable") === "true");
	// A label or a clickable wrapper that is only a styled box's parts: the box.
	if (tag === "label" || takesClicks) {
		const box = boxOf(element);
		if (box) return toggleRole(box) ?? role;
	}
	return takesClicks ? "clickable" : role;
}

/** The roles of a check box or radio button a page may draw itself (`boxOf`). */
const BOX_ROLES = new Set(["checkbox", "radio", "switch"]);
/** A box's wrapper is looked through up to this many elements. */
const BOX_MAX = 64;

/** The role of a native check box or radio button, or of an element with a box's role; else undefined. */
function toggleRole(element: Element): string | undefined {
	const explicit = explicitRole(element);
	if (explicit !== undefined)
		return BOX_ROLES.has(explicit) ? explicit : undefined;
	if (element.localName !== "input") return undefined;
	const type = (element.getAttribute("type") ?? "").toLowerCase();
	return type === "checkbox" || type === "radio" ? type : undefined;
}

/** A control other than a box: a link, a button, a field, an element with a control's role. */
function isControl(element: Element): boolean {
	const role = explicitRole(element);
	return role !== undefined ? INTERACTIVE.has(role) : isNative(element);
}

/** A link: the one other control a drawn box's words may hold (`drawnParts`). */
const isLink = (element: Element): boolean => {
	const role = explicitRole(element);
	return role === undefined
		? element.localName === "a" && isNative(element)
		: role === "link";
};

/** A control by its element, whatever its role: a link, a button, a field. */
function isNative(element: Element): boolean {
	switch (element.localName) {
		case "a":
			return element.hasAttribute("href");
		case "input":
			return (element.getAttribute("type") ?? "").toLowerCase() !== "hidden";
		case "button":
		case "select":
		case "textarea":
		case "summary":
			return true;
		default: {
			const editable = element.getAttribute("contenteditable");
			return editable !== null && editable !== "false";
		}
	}
}

/**
 * Whether `element` is hidden by its own style or attribute: what a page
 * does to the native box it draws itself (`display: none`, `opacity: 0`,
 * clipped to a pixel). Style only, so the walk and a step read it alike.
 */
function concealed(element: Element): boolean {
	if ((element as HTMLElement).hidden) return true;
	const style = element.ownerDocument.defaultView?.getComputedStyle(element);
	if (!style) return false;
	if (
		style.display === "none" ||
		hidesVisibility(style.visibility) ||
		(style.opacity !== "" && Number.parseFloat(style.opacity) === 0)
	)
		return true;
	if (
		(style.clip !== "" && style.clip !== "auto") ||
		(style.clipPath !== "" && style.clipPath !== "none")
	)
		return true;
	return (
		Number.parseFloat(style.width) <= 1 && Number.parseFloat(style.height) <= 1
	);
}

/** Fields whose value is text in the page. */
const HOLDS_TEXT = "select, textarea, [contenteditable], [role=textbox]";

/** `spacedText` reads the style of this many elements at most. */
const SPACED_MAX = 500;

/** A box's own name (from its labels, `aria-label`…), collapsed. */
const boxName = (box: Element) => collapse(accessibleName(box));

/**
 * The text in `element`, with a space where a block starts or ends
 * ("Title" and "For example" in two `div`s read "Title For example", where
 * `textContent` runs them together); scripts and styles left out. What is
 * hidden: left out with `shown` (a name the outline shows), and with
 * `parts` what is `aria-hidden` too (a box's check mark, an icon font's
 * glyph); `all` has it (the risk check's words). Text only a screen reader
 * gets (clipped to a pixel) stays.
 */
function spacedText(
	element: Element,
	what: "all" | "shown" | "parts" = "all",
): string {
	const view = element.ownerDocument.defaultView;
	const pieces: string[] = [];
	let elements = 0;
	// One shown only while the pointer is over it is hidden itself: its text counts.
	const onHover =
		what === "shown" &&
		hidesVisibility(view?.getComputedStyle(element).visibility ?? "");
	const walk = (node: Element, shown: boolean) => {
		for (const child of childrenOf(node)) {
			if (child.nodeType === 3) {
				if (shown) pieces.push(child.textContent ?? "");
				continue;
			}
			if (child.nodeType !== 1) continue;
			const inner = child as Element;
			if (SKIP.has(inner.localName)) continue;
			// A list's options too: the one left out would be the one chosen.
			if (inner.matches(HOLDS_TEXT) && secretKind(inner) !== undefined) {
				pieces.push(" (hidden) ");
				continue;
			}
			// A big clickable (a panel, a backdrop): the rest without a style read each.
			if (++elements > SPACED_MAX) {
				// What of it is hidden is not known then.
				if (what !== "shown" && inner.querySelector(HOLDS_TEXT) === null)
					pieces.push(" ", inner.textContent ?? "", " ");
				continue;
			}
			const style = view?.getComputedStyle(inner);
			const display = style?.display ?? "";
			if (
				what !== "all" &&
				((what === "parts" && inner.getAttribute("aria-hidden") === "true") ||
					(inner as HTMLElement).hidden ||
					display === "none")
			)
				continue;
			if (what === "shown" && style?.opacity === "0") continue;
			// Its own text only: a part in it may be visible again.
			const visible =
				what !== "shown" ||
				onHover ||
				!hidesVisibility(style?.visibility ?? "");
			const block =
				BLOCK.has(inner.localName) ||
				(display !== "" &&
					!display.startsWith("inline") &&
					display !== "contents");
			if (block) pieces.push(" ");
			walk(inner, visible);
			if (block) pieces.push(" ");
		}
	};
	walk(element, true);
	return collapse(pieces.join(""));
}

/**
 * The check box or radio button `host` is only the drawn parts of, as
 * component libraries build one (Fluent UI, MUI, a `sr-only` input): a
 * label of the box, or an element that takes clicks with the box in it,
 * holding no other control, and no text beyond the box's name. A box
 * without a name counts only where it is hidden itself (the host's text is
 * its name then): a shown one in a clickable card is the card's. A hidden
 * box's name may have links in them ("I accept the terms", Partner
 * Center's certifications): `links`, which stay controls of their own.
 */
function drawnParts(
	host: Element,
): { box: Element; links: Element[] } | undefined {
	if (toggleRole(host) !== undefined) return undefined;
	let box: Element | undefined;
	if (host.localName === "label") {
		const control = (host as HTMLLabelElement).control;
		if (control) {
			if (toggleRole(control) === undefined) return undefined;
			box = control;
		}
	}
	let count = 0;
	const links: Element[] = [];
	const onlyParts = (node: Element): boolean => {
		for (const child of childrenOf(node)) {
			if (child.nodeType !== 1) continue;
			const inner = child as Element;
			if (SKIP.has(inner.localName)) continue;
			if (++count > BOX_MAX) return false;
			if (isLink(inner)) {
				links.push(inner);
				continue;
			}
			let target: Element | null = null;
			if (toggleRole(inner) !== undefined) target = inner;
			else if (inner.localName === "label") {
				target = (inner as HTMLLabelElement).control;
				if (target && toggleRole(target) === undefined) return false;
			} else if (isControl(inner)) return false;
			if (target) {
				if (box && box !== target) return false;
				box = target;
				// A box's own parts are not looked into.
				if (target === inner) continue;
			}
			if (!onlyParts(inner)) return false;
		}
		return true;
	};
	if (!onlyParts(host) || !box) return undefined;
	const name = boxName(box);
	if ((name === "" || links.length > 0) && !concealed(box)) return undefined;
	// A card or a row with a link beside its box is more than the box: a click
	// on it is the card's. In a label of the box, the link is in its words.
	const inLabel = (link: Element) =>
		(closestFlat(link, "label") as HTMLLabelElement | null)?.control === box;
	if (!links.every(inLabel)) return undefined;
	const text = name === "" ? "" : spacedText(host, "parts");
	return text === "" ||
		normalize(name).includes(normalize(text)) ||
		squash(name) === squash(text)
		? { box, links }
		: undefined;
}

/** The box `host` is only the drawn parts of (`drawnParts`). */
const boxOf = (host: Element): Element | undefined => drawnParts(host)?.box;

/**
 * The elements a drawn box's state may be on: the box and the host up to
 * the element they are both in (a Fluent UI root with `is-checked`).
 */
function boxParts(box: Element, host: Element): Element[] {
	const parts = new Set<Element>();
	let top: Element | undefined;
	for (
		let node: Element | null = box, n = 0;
		node && n < 8;
		node = flatParentElement(node), n++
	) {
		parts.add(node);
		if (inFlat(host, node)) {
			top = node;
			break;
		}
	}
	for (
		let node: Element | null = host, n = 0;
		node && n < 8 && top !== undefined;
		node = flatParentElement(node), n++
	) {
		parts.add(node);
		if (node === top) break;
	}
	parts.add(host);
	return [...parts];
}

/**
 * A drawn box's state: a native box's own (`checked`, `indeterminate`,
 * what the page's script keeps; a class such as `is-checked` only follows
 * it); else `aria-checked` on the box, or on its host or a wrapper between
 * them where the box has none.
 */
function boxState(box: Element, host: Element): string | undefined {
	const input = box as HTMLInputElement;
	const own = box.getAttribute("aria-checked");
	if (box.localName === "input") {
		if (input.checked || own === "true") return "checked";
		return input.indeterminate || own === "mixed" ? "checked=mixed" : undefined;
	}
	const aria =
		own ??
		boxParts(box, host)
			.map((part) => part.getAttribute("aria-checked"))
			.find((value) => value !== null);
	if (aria === "true") return "checked";
	return aria === "mixed" ? "checked=mixed" : undefined;
}

/** The box `element` is the drawn parts of (`boxOf`), where its role is the box's. */
export const drawnBox = (element: Element, role: string) =>
	BOX_ROLES.has(role) && toggleRole(element) === undefined
		? boxOf(element)
		: undefined;

/**
 * The values of the hidden fields (password, card, code) a name can take
 * in: the element itself, what `aria-labelledby` names, its labels, and
 * the fields inside any of them (the name algorithm reads an embedded
 * field's value).
 */
function secretValues(element: Element): string[] {
	const root = element.getRootNode() as Document | ShadowRoot;
	const sources: Element[] = [element];
	for (const id of (element.getAttribute("aria-labelledby") ?? "").split(
		/\s+/,
	)) {
		const named = id ? root.getElementById?.(id) : null;
		if (named) sources.push(named);
	}
	const labels = (element as HTMLInputElement).labels;
	if (labels) sources.push(...labels);
	const values: string[] = [];
	for (const source of sources)
		for (const field of [
			source,
			...source.querySelectorAll(`input, ${HOLDS_TEXT}`),
		])
			if (secretKind(field)) {
				// A select's name holds its chosen options' labels.
				const shown =
					field.localName === "select"
						? [...(field as HTMLSelectElement).selectedOptions].map((o) =>
								collapse(o.label || o.text),
							)
						: (field as HTMLElement).isContentEditable === true
							? [collapse(field.textContent ?? ""), spacedText(field)]
							: [collapse((field as HTMLInputElement).value ?? "")];
				for (const value of shown) if (value) values.push(value);
			}
	return values;
}

/**
 * The accessible name, collapsed and not cut, with hidden fields' values
 * left out; a role-less clickable element, which the name algorithm gives
 * no name, by its text.
 */
/**
 * For an element hidden itself (shown on hover): the name it shows with.
 * Its own display, and the visibility it hands down, count as shown; what
 * inside it is hidden on its own stays out of the name.
 */
function nameOptions(
	element: Element,
): Parameters<typeof computeAccessibleName>[1] {
	const view = element.ownerDocument.defaultView;
	if (!view) return {};
	const own = view.getComputedStyle(element);
	const display = own.display === "none";
	const visibility = hidesVisibility(own.visibility);
	if (!display && !visibility) return {};
	const real = (node: Element) => view.getComputedStyle(node);
	return {
		computedStyleSupportsPseudoElements: false,
		getComputedStyle: (node: Element) => {
			const style = real(node);
			if (!element.contains(node)) return style;
			const shown = (property: string): boolean => {
				if (property === "display") return display && node === element;
				if (property !== "visibility" || !visibility) return false;
				if (!hidesVisibility(style.visibility)) return false;
				if (node === element) return true;
				// Inherited from a hidden parent, not set on the node itself.
				const parent = node.parentElement;
				return parent !== null && hidesVisibility(real(parent).visibility);
			};
			return {
				getPropertyValue: (property: string) =>
					shown(property)
						? property === "display"
							? "inline"
							: "visible"
						: style.getPropertyValue(property),
			} as CSSStyleDeclaration;
		},
	};
}

/** The words of the label around, or for, the component a box is drawn in (Material Web's check box in a `label`), which the box inside it does not know. */
function componentLabel(element: Element): string {
	const host = (element.getRootNode() as ShadowRoot).host;
	if (!host) return "";
	const root = host.getRootNode() as Document | ShadowRoot;
	const label =
		host.closest("label") ??
		[...root.querySelectorAll("label[for]")].find(
			(one) => host.id !== "" && one.getAttribute("for") === host.id,
		);
	return label ? spacedText(label, "shown") : "";
}

/**
 * The accessible name, also of an element that is `aria-hidden` itself,
 * which the algorithm gives none: a page hides what is behind its open menu
 * or dialog so (Radix), and the element has its name again when that
 * closes, while its reference would be for another one. The attribute is
 * covered on this script's own view of the element: the page's stays.
 */
function accessibleName(element: Element): string {
	if (element.getAttribute("aria-hidden") !== "true")
		return (
			quickName(element) ?? computeAccessibleName(element, nameOptions(element))
		);
	const read = element.getAttribute;
	Object.defineProperty(element, "getAttribute", {
		configurable: true,
		value: (name: string) =>
			name === "aria-hidden" ? null : read.call(element, name),
	});
	try {
		return computeAccessibleName(element, nameOptions(element));
	} finally {
		delete (element as { getAttribute?: unknown }).getAttribute;
	}
}

function fullName(element: Element, role: string, hidden = false): string {
	if (byOwnText(element, role) && acts(element, role))
		return ownText(element) ?? "";
	// A drawn box's parts are named as the box, or by their text.
	const box = drawnBox(element, role);
	let name = box ? boxName(box) : collapse(accessibleName(element));
	// `aria-labelledby` an empty label (cmdk's search field): what the user reads in it.
	if (name === "" && isTextField(element))
		name = collapse(element.getAttribute("placeholder") ?? "");
	if (name === "" && (box || toggleRole(element) !== undefined))
		name = componentLabel(box ?? element);
	if (
		name === "" &&
		(role === "clickable" ||
			box ||
			(SHOWN_ROLES.has(role) && acts(element, role)))
	)
		name = spacedText(element, box ? "parts" : hidden ? "all" : "shown");
	if (name !== "")
		for (const value of secretValues(box ?? element))
			name = name.replaceAll(value, "(hidden)");
	return name;
}

/**
 * The accessible name as the outline shows it and a reference keeps it:
 * `fullName` cut at 200 characters.
 */
export function nameOf(element: Element, role: string): string {
	return cut(fullName(element, role), MAX_NAME);
}

/**
 * The names whose words the risk check reads: the one shown, and
 * for a clickable without a control's role, whose text is its name, its
 * text with what is hidden in it, which the outline leaves out; for an
 * entry (`ENTRY_ROLES`) all its own text, not that of the controls in it.
 */
export function namesForRisk(element: Element, role: string): string[] {
	const shown = nameOf(element, role);
	const names = [shown];
	const all = ENTRY_ROLES.has(role)
		? cut(ownTexts(element).join(" "), MAX_NAME)
		: role === "clickable" || (SHOWN_ROLES.has(role) && acts(element, role))
			? cut(fullName(element, role, true), MAX_NAME)
			: shown;
	if (all !== shown) names.push(all);
	// A drawn box: its host's words too, which its name may leave out.
	const box = drawnBox(element, role);
	if (box) {
		let words = spacedText(element);
		for (const value of secretValues(box))
			words = words.replaceAll(value, "(hidden)");
		if (words !== "") names.push(cut(words, MAX_NAME));
	}
	return names;
}

/** The words `element` (a dialog) shows, its own label's first, at most `most` characters; no field's value. */
export const wordsIn = (element: Element, most: number): string =>
	`${accessibleName(element)} ${ownTexts(element, { live: true }).join(" ")}`.slice(
		0,
		most,
	);

/** For a control without a name that is no field: what the page's code calls it, as words ("deleteRow", "close-btn"), each hint for itself. */
export function codeForRisk(element: Element, role: string): string[] {
	if (
		isTextField(element) ||
		!acts(element, role) ||
		nameOf(element, role) !== ""
	)
		return [];
	const hints: string[] = [];
	for (const code of codeWords(element, ICON_MAX)) {
		const words = code
			.replace(/([a-z])([A-Z])/g, "$1 $2")
			.replace(/[\W_]+/g, " ");
		hints.push(words);
		if (TRASH.test(words)) hints.push("delete");
	}
	return hints;
}

/** Whether an entry is named by its own text. */
const byOwnText = (element: Element, role: string): boolean =>
	ENTRY_ROLES.has(role) &&
	!element.hasAttribute("aria-label") &&
	!element.hasAttribute("aria-labelledby");

/**
 * Whether the words of `element`, whose role is `role`, are what an entry
 * shows (a mail's subject), as a link's are: they say what a click does
 * only where they are few. A label the page gave it says so at any length.
 */
export const showsContent = (element: Element, role: string): boolean =>
	byOwnText(element, role) && !isNative(element);

/** A row's context is cut here. */
const MAX_CONTEXT = 80;

/** The roles of the items a control's row is (`contextOf`), and their elements without a role. */
const ROW_ROLES = new Set(["listitem", "row", "article"]);
const ROW_TAGS = new Set(["li", "tr", "article"]);

/**
 * Parts of a row whose text changes by itself or by a step (a status, a
 * timer, a progress, a cell being typed in): not what tells the rows apart.
 */
const LIVE_ROLES = new Set([
	"alert",
	"log",
	"marquee",
	"meter",
	"progressbar",
	"status",
	"timer",
]);
const LIVE_TAGS = new Set(["meter", "output", "progress", "time"]);

/** An editor: its text is the user's. */
function edited(element: Element): boolean {
	const editable = element.getAttribute("contenteditable");
	return editable !== null && editable !== "false";
}

function changing(element: Element): boolean {
	const role = explicitRole(element);
	if (
		role !== undefined ? LIVE_ROLES.has(role) : LIVE_TAGS.has(element.localName)
	)
		return true;
	const live = element.getAttribute("aria-live");
	if (live !== null && live !== "off") return true;
	return edited(element);
}

/** Elements whose text is a control's own (a row's other buttons): not its row's words. */
const CONTROL_TAGS = new Set([
	"a",
	"button",
	"input",
	"select",
	"textarea",
	"summary",
	"option",
]);

/**
 * The row `element` is in, as the page shows it: the first text of its
 * nearest list item, table row or article that is not in a control (the
 * item's name, "Beta" beside its "Delete"), collapsed and cut; undefined
 * outside such an item, or where it has no such text. A reference keeps
 * it: a list drawn again with the same nodes (a framework's index keys)
 * gives a row's "Delete" another row's words, and the step is refused.
 * A status, timer, progress, live region or editable cell is passed over:
 * its text changes without the row being another. Style only (no
 * layout), so the walk and a step read it alike.
 */
export function contextOf(element: Element): string | undefined {
	let item: Element | undefined;
	for (
		let node = flatParentElement(element);
		node;
		node = flatParentElement(node)
	) {
		const role = explicitRole(node);
		if (role ? ROW_ROLES.has(role) : ROW_TAGS.has(node.localName)) {
			item = node;
			break;
		}
		if (node === node.ownerDocument.body) break;
	}
	return item && ownText(item, element);
}

/** The first of `ownTexts`, cut. */
function ownText(item: Element, except?: Element): string | undefined {
	const [text] = ownTexts(item, { except, most: 1 });
	return text === undefined ? undefined : cut(text, MAX_CONTEXT);
}

/** What tells an entry from another of its name: its next texts. Undefined for anything else. */
export const entryRest = (element: Element, role: string) =>
	ENTRY_ROLES.has(role)
		? ownTexts(element, { links: true, most: 4 })
				.slice(1)
				.map((text) => cut(text, MAX_CONTEXT / 2))
				.join(", ") || undefined
		: undefined;

/** The texts of `item` that show and are its own: not those of a control in it (`links`: but of a link), nor of a part that changes by itself (`changing`; `live`: only of an editor), nor of `except`; at most `most`. */
function ownTexts(
	item: Element,
	{
		except,
		links = false,
		live = false,
		most = 50,
	}: {
		except?: Element | undefined;
		links?: boolean;
		live?: boolean;
		most?: number;
	} = {},
): string[] {
	const options: OutlineOptions = { ...DEFAULTS, layout: false };
	const texts: string[] = [];
	const walk = (node: Element) => {
		for (const child of childrenOf(node)) {
			if (texts.length >= most) return;
			if (child === except) continue;
			if (child.nodeType === 3) {
				const text = collapse(child.textContent ?? "");
				if (text) texts.push(text);
				continue;
			}
			if (child.nodeType !== 1) continue;
			const inner = child as Element;
			const role = explicitRole(inner);
			const link =
				links && (role ?? (inner.localName === "a" ? "link" : "")) === "link";
			if (
				SKIP.has(inner.localName) ||
				isOwn(inner) ||
				(!link &&
					(CONTROL_TAGS.has(inner.localName) ||
						(role !== undefined && INTERACTIVE.has(role)))) ||
				(live ? edited(inner) : changing(inner)) ||
				seen(inner, options) === "skip"
			)
				continue;
			walk(inner);
		}
	};
	walk(item);
	return texts;
}

/**
 * A role-less element that takes clicks: an `onclick` attribute, a
 * `tabindex`, or the pointer cursor where its parent has none (the
 * parent's cursor is inherited by every child).
 */
function clickable(element: Element, style: CSSStyleDeclaration): boolean {
	if (element.hasAttribute("onclick")) return true;
	const tabindex = element.getAttribute("tabindex");
	if (tabindex !== null && Number(tabindex) >= 0) return true;
	if (style.cursor !== "pointer") return false;
	const parent = element.parentElement;
	if (!parent) return true;
	const view = element.ownerDocument.defaultView;
	return view?.getComputedStyle(parent).cursor !== "pointer";
}

/**
 * Whether a step acts on `element`, whose role is `role`: a control's
 * role, or one of `SHOWN_ROLES` on an element that is a control (a
 * calendar's `<button role="gridcell">`), takes clicks (`clickable`) or
 * can be dragged. A cell also with `tabindex="-1"`: a grid moves the focus
 * among its cells, and only one of them is a Tab stop.
 */
function acts(element: Element, role: string): boolean {
	if (INTERACTIVE.has(role)) return true;
	if (!SHOWN_ROLES.has(role)) return false;
	if (isNative(element) || element.getAttribute("draggable") === "true")
		return true;
	if (CELL_ROLES.has(role) && element.hasAttribute("tabindex")) return true;
	const view = element.ownerDocument.defaultView;
	return view ? clickable(element, view.getComputedStyle(element)) : false;
}

/** Attributes in which a page's own tests name an element. */
const TEST_NAMES = [
	"data-testid",
	"data-test-id",
	"data-test",
	"data-cy",
	"data-qa",
];
/** A word of the page's code: no sentence fits in one. */
const CODE_WORD = /^[A-Za-z][\w.-]{1,39}$/;
/** An icon font's class for one icon ("fa-trash"), and its classes for a style or a size. */
const ICON_CLASS =
	/^(?:fa|icon|bi|bx|bxs|lucide|mdi|ti|tabler-icon|anticon|ri|ph|pi|glyphicon|codicon|octicon)-([a-z][a-z0-9-]+)$/;
const ICON_STYLE =
	/^(?:solid|regular|light|thin|duotone|brands|sharp|fw|lg|sm|xs|xl|spin|pulse|stack|inverse|border|icon|button|btn|wrapper|container)$/;
/** Elements looked through for an icon. */
const ICON_MAX = 20;

/** What the page's code calls the icon `element` draws, if it says. */
function iconWord(element: Element): string | undefined {
	const icon = element.getAttribute("data-icon");
	if (icon) return icon;
	const tag = element.localName;
	if (tag === "use") {
		const href =
			element.getAttribute("href") ?? element.getAttribute("xlink:href") ?? "";
		return href.split("#")[1];
	}
	if (tag === "img")
		return /([^/]+)\.(?:svg|png|gif|webp)(?:[?#].*)?$/i.exec(
			element.getAttribute("src") ?? "",
		)?.[1];
	for (const name of element.classList) {
		if (/^material-(?:icons|symbols)/.test(name))
			return (element.textContent ?? "").trim();
		const word = ICON_CLASS.exec(name)?.[1];
		if (word !== undefined && !ICON_STYLE.test(word)) return word;
	}
	return undefined;
}

/** Icons that delete, by the names icon sets give them. */
const TRASH = /\b(?:trash|trashcan|bin|dustbin|garbage)\d*\b/i;

/** What the page's code calls a control: its icon first, then its test names; single words, at most `most`. */
function codeWords(element: Element, most: number): string[] {
	const icons = new Set<string>();
	const tests = new Set<string>();
	const add = (to: Set<string>, word: string | null | undefined) => {
		if (word && CODE_WORD.test(word)) to.add(word);
	};
	let left = ICON_MAX;
	const walk = (node: Element) => {
		add(icons, iconWord(node));
		for (const name of TEST_NAMES) add(tests, node.getAttribute(name));
		for (const child of childrenOf(node))
			if (child.nodeType === 1 && --left >= 0) walk(child as Element);
	};
	walk(element);
	return [...new Set([...icons, ...tests])].slice(0, most);
}

/**
 * What the page's code calls a control without a name, such as a button
 * that is only an icon ("trash, close-btn"), or a field ("email"): at most
 * two single words, or undefined. No name, but better than a bare
 * reference: in the outline and in a question about it.
 */
export function codeName(element: Element): string | undefined {
	if (isTextField(element) || element.localName === "select") {
		const name = element.getAttribute("name");
		return name && CODE_WORD.test(name) ? name : undefined;
	}
	const words = codeWords(element, 2);
	return words.length > 0 ? words.join(", ") : undefined;
}

/**
 * Whether `element` is shown, and nothing it is in is left out with what is
 * in it. One without a box of its own (`display: contents`, which SvelteKit's
 * template has around the whole app; no size) hides nothing.
 */
function shows(element: Element, options: OutlineOptions): boolean {
	for (
		let node: Element | null = element;
		node;
		node = node.parentElement ?? (node.getRootNode() as ShadowRoot).host ?? null
	) {
		const visibility = seen(node, options);
		if (visibility === "skip") return false;
		if (node === element && visibility !== "show") return false;
		if (node === node.ownerDocument.body) break;
	}
	return true;
}

/** Whether the user sees `element` now: `shows`, and so does each frame it is in. */
export function showsNow(
	element: Element,
	options: Partial<OutlineOptions> = {},
): boolean {
	const all: OutlineOptions = { ...DEFAULTS, ...options };
	for (let node: Element | null | undefined = element; node; )
		if (!node.isConnected || !shows(node, all)) return false;
		else node = node.ownerDocument.defaultView?.frameElement;
	return true;
}

/** Whether to show `element`, only walk its children, or leave it out with them. */
function seen(element: Element, options: OutlineOptions): Seen {
	const view = element.ownerDocument.defaultView;
	if (!view) return "skip";
	if (!options.layout) {
		if ((element as HTMLElement).hidden) return "skip";
		const style = view.getComputedStyle(element);
		if (style.display === "none" || style.opacity === "0") return "skip";
		if (
			(style.visibility === "hidden" || style.visibility === "collapse") &&
			options.onHover?.visibility !== true
		)
			return "children";
		return "show";
	}
	const visible = (
		element as Element & {
			checkVisibility?: (o: object) => boolean;
		}
	).checkVisibility?.({ opacityProperty: true, visibilityProperty: true });
	if (visible === false) {
		const style = view.getComputedStyle(element);
		if (style.display === "contents") return "children";
		if (style.display !== "none" && style.visibility !== "visible")
			return "children";
		return transparentControl(element, style) ?? inTransparent(element, view);
	}
	const rect = element.getBoundingClientRect();
	if (rect.width <= 1 && rect.height <= 1) {
		const style = view.getComputedStyle(element);
		// A box with nothing in it that shows: screen-reader text, a pixel.
		if (
			style.overflow !== "visible" ||
			(style.clip !== "" && style.clip !== "auto") ||
			(style.clipPath !== "" && style.clipPath !== "none")
		)
			return "skip";
		return "children";
	}
	return "show";
}

/** At least this wide and high, a transparent box is one a user clicks. */
const MIN_TRANSPARENT = 8;

/** Text fields, lists and sliders the page may make transparent over what it draws for them, by their role. */
const TRANSPARENT_ROLES = new Set([
	"combobox",
	"searchbox",
	"slider",
	"spinbutton",
	"textbox",
]);

/** A date or time field made of parts (MUI's), each a spin button. */
const DATE_PARTS = "[role=spinbutton]";

/**
 * A control at `opacity: 0` itself over the picture the page draws for it:
 * a check box, radio button or switch (TodoMVC's), a slider (Fluent UI's),
 * a native list, a search field in a list box behind its choice
 * (react-select's), a date field's parts under its label (MUI's). The user
 * clicks it there, so it is shown, as the accessibility tree has it. Not
 * one with `pointer-events: none`, a tiny one (a label takes the clicks
 * then), or one whose parent is transparent too (a faded-out panel); nor a
 * field the page keeps from the keyboard or from screen readers: the copy a
 * component keeps for its form, or a trap for robots. A date field itself is
 * no control: its parts are.
 */
function transparentControl(
	element: Element,
	style: CSSStyleDeclaration,
): "show" | "children" | undefined {
	if (
		style.opacity === "" ||
		Number.parseFloat(style.opacity) !== 0 ||
		style.pointerEvents === "none"
	)
		return undefined;
	const type = (element.getAttribute("type") ?? "").toLowerCase();
	const role = element.getAttribute("role")?.trim().split(/\s+/)[0];
	const native =
		element.localName === "input" && (type === "checkbox" || type === "radio");
	const box =
		native || role === "checkbox" || role === "radio" || role === "switch";
	let as: "show" | "children" = "show";
	if (!box) {
		const takes =
			role !== undefined
				? TRANSPARENT_ROLES.has(role)
				: isTextField(element) ||
					element.localName === "select" ||
					type === "range";
		if (!takes) {
			if (
				element.getAttribute("tabindex") !== "0" ||
				element.querySelector(DATE_PARTS) === null
			)
				return undefined;
			as = "children";
		}
		if (
			element.getAttribute("tabindex") === "-1" ||
			closestFlat(element, "[aria-hidden=true]") !== null
		)
			return undefined;
	}
	const rect = element.getBoundingClientRect();
	// A list box's search field is as wide as what is typed: nothing yet.
	const narrow = role === "combobox" && rect.width >= 2;
	if (
		(rect.width < MIN_TRANSPARENT && !narrow) ||
		rect.height < MIN_TRANSPARENT
	)
		return undefined;
	const parent = element.parentElement;
	const visible = (
		parent as (Element & { checkVisibility?: (o: object) => boolean }) | null
	)?.checkVisibility?.({ opacityProperty: true, visibilityProperty: true });
	return visible === false ? undefined : as;
}

/**
 * Whether `element`, which has a line, is transparent (`transparentControl`,
 * `inTransparent`): what it holds is not seen by the user, so its line has
 * none of it but what is drawn beside it too (`drawnToo`), and its name
 * counts as a label.
 */
const veiled = (element: Element, options: OutlineOptions): boolean =>
	options.layout &&
	(
		element as Element & { checkVisibility?: (o: object) => boolean }
	).checkVisibility?.({ opacityProperty: true }) === false &&
	element.ownerDocument.defaultView?.getComputedStyle(element).display !==
		"contents";

/** Whether `text`, a transparent control's, is a number (a slider's), or is drawn in the box it is in, as a list's choice is. */
function drawnToo(
	element: Element,
	text: string,
	options: OutlineOptions,
): boolean {
	if (/^-?\d{1,15}(?:[.,]\d{1,6})?$/.test(text)) return true;
	let box = flatParentElement(element);
	for (let up = 0; box && up < 2; up++) {
		// One that does not show itself (transparent too, or hidden around a part that is not) shows nothing of its own.
		if (
			seen(box, options) === "show" &&
			!veiled(box, options) &&
			normalize(shownWords(box, options)).includes(normalize(text))
		)
			return true;
		box = flatParentElement(box);
	}
	return false;
}

/** So far up is looked for the transparent element an invisible one is in. */
const TRANSPARENT_UP = 6;

/**
 * How to show `element`, not visible, where it is in a transparent control
 * that is shown (a date field's parts, `transparentControl`), or where a
 * component's own field is in the transparent box of another component
 * inside it, under the label drawn over it (Material Web's text field while
 * it is empty): the field and the parts; of the rest no text, as a user
 * sees none there.
 */
function inTransparent(element: Element, view: Window): Seen {
	const own = view.getComputedStyle(element);
	if (own.display === "none" || own.visibility !== "visible") return "skip";
	let node: Element | null = element;
	for (let up = 0; node && up < TRANSPARENT_UP; up++) {
		const style = view.getComputedStyle(node);
		if (style.opacity !== "" && Number.parseFloat(style.opacity) === 0) {
			if (transparentControl(node, style) !== undefined)
				return element.closest(DATE_PARTS) !== null ? "show" : "children";
			if (!holdsField(node, style)) return "skip";
			return isTextField(element) ? "show" : "children";
		}
		node = flatParentElement(node);
	}
	return "skip";
}

/** Whether `box`, transparent, is a component's part around the field of the component that component is itself a part of. */
function holdsField(box: Element, style: CSSStyleDeclaration): boolean {
	const part = (box.getRootNode() as ShadowRoot).host;
	if (!part || style.pointerEvents === "none") return false;
	const outer = part.getRootNode();
	return (
		(outer as ShadowRoot).host !== undefined &&
		[...part.children].some(
			(child) =>
				isTextField(child) || child.querySelector("input, textarea") !== null,
		) &&
		shows(part, DEFAULTS)
	);
}

/** The children of `element` in the flat tree (open shadow roots, slots). */
function childrenOf(element: Element): ChildNode[] {
	if (element.localName === "slot") {
		const assigned = (element as HTMLSlotElement).assignedNodes({
			flatten: true,
		});
		if (assigned.length > 0) return assigned as ChildNode[];
	}
	const root = (element as HTMLElement).shadowRoot;
	return [...(root ?? element).childNodes];
}

/**
 * The text in `element` that shows (slotted content and a shadow root's own
 * text count), without what `seen`
 * leaves out (`display: none`, `opacity: 0`, screen-reader-only text) and
 * without the own text of what it hides (`visibility: hidden`), nor what `leave` names.
 */
function shownWords(
	element: Element,
	options: OutlineOptions,
	leave?: (inside: Element) => boolean,
	max = VISIBLE_TEXT_MAX,
): string {
	const parts: string[] = [];
	let size = 0;
	const walk = (node: Element, textShows: boolean) => {
		for (const child of childrenOf(node)) {
			if (size > max) return;
			if (child.nodeType === 3) {
				if (!textShows) continue;
				const piece = child.textContent ?? "";
				parts.push(piece);
				size += piece.length;
			} else if (
				child.nodeType === 1 &&
				!SKIP.has((child as Element).localName) &&
				leave?.(child as Element) !== true
			) {
				const visibility = seen(child as Element, options);
				if (visibility === "skip" || veiled(child as Element, options))
					continue;
				parts.push(" ");
				walk(child as Element, visibility === "show");
				parts.push(" ");
			}
		}
	};
	walk(element, true);
	return parts.join("");
}

/** The text a user sees in `element`, for the `(label)` mark. */
function visibleWords(element: Element, options: OutlineOptions): string {
	const unseen = veiled(element, options);
	const parts = unseen ? [] : [shownWords(element, options)];
	const labels = (element as HTMLInputElement).labels;
	if (labels)
		for (const label of labels)
			if (shows(label, options)) parts.push(shownWords(label, options));
	// Text that `aria-labelledby` names, where it shows (a hidden one stays a label).
	const root = element.getRootNode() as Document | ShadowRoot;
	for (const id of (element.getAttribute("aria-labelledby") ?? "").split(
		/\s+/,
	)) {
		const named = id ? root.getElementById?.(id) : null;
		if (named && named !== element && shows(named, options))
			parts.push(shownWords(named, options));
	}
	const placeholder = element.getAttribute("placeholder");
	if (placeholder && !unseen) parts.push(placeholder);
	if (element.localName === "input" && !unseen)
		parts.push((element as HTMLInputElement).value);
	return normalize(parts.join(" "));
}

/** A value that is not shown: no text, so a page's own "(hidden)" is quoted as any text of its. */
const HIDDEN = Symbol("hidden");

/** The value part of a line: a field's value, a select's choice. */
function fieldValue(
	element: Element,
	role: string,
): string | typeof HIDDEN | undefined {
	const tag = element.localName;
	if (tag === "select") {
		// A card's expiry month or year: hidden, as a card field's text is.
		if (secretKind(element) !== undefined) return HIDDEN;
		const chosen = [...(element as HTMLSelectElement).selectedOptions].map(
			(o) => collapse(o.label || o.text),
		);
		return chosen.length > 0 ? cut(chosen.join(", "), MAX_NAME) : undefined;
	}
	if (
		role === "textbox" ||
		role === "searchbox" ||
		role === "combobox" ||
		role === "spinbutton" ||
		role === "slider"
	) {
		if (secretKind(element) !== undefined) return HIDDEN;
		let value: string | undefined;
		if (tag === "input" || tag === "textarea")
			value = (element as HTMLInputElement).value;
		else if ((element as HTMLElement).isContentEditable)
			// Its lines apart: they are blocks, with nothing between them.
			value = spacedText(element);
		else value = element.getAttribute("aria-valuenow") ?? undefined;
		return value ? cut(collapse(value), MAX_NAME * 5) : undefined;
	}
	if (role === "progressbar" || role === "meter") {
		// A number, as ARIA has it: no page's words in the line.
		const now = (element.getAttribute("aria-valuenow") ?? "").trim();
		return /^-?\d{1,15}(\.\d{1,6})?$/.test(now) ? now : undefined;
	}
	return undefined;
}

/** A heading's level from `aria-level`: an integer from 1 to 99, else none. */
const ariaLevel = (element: Element) => {
	const level = (element.getAttribute("aria-level") ?? "").trim();
	return /^[1-9]\d?$/.test(level) ? level : undefined;
};

/** The marks after a line's name: states, level, the reference. */
function marks(element: Element, role: string): string[] {
	const out: string[] = [];
	const input = element as HTMLInputElement;
	const format = dateFormat(element);
	if (format !== undefined) out.push(format);
	if (role === "heading") {
		const level =
			ariaLevel(element) ??
			(/^h([1-6])$/.exec(element.localName)?.[1] || undefined);
		if (level) out.push(`level=${level}`);
	}
	const box = drawnBox(element, role);
	const checked = element.getAttribute("aria-checked");
	if (box) {
		const state = boxState(box, element);
		if (state) out.push(state);
	} else if (
		(element.localName === "input" &&
			(input.type === "checkbox" || input.type === "radio") &&
			input.checked) ||
		checked === "true"
	)
		out.push("checked");
	else if (checked === "mixed" || input.indeterminate === true)
		out.push("checked=mixed");
	if (isDisabled(element) || (box !== undefined && isDisabled(box)))
		out.push("disabled");
	// Only ARIA's tokens: a page's other words never go into a mark.
	const expanded = (element.getAttribute("aria-expanded") ?? "").trim();
	if (expanded === "true" || expanded === "false")
		out.push(`expanded=${expanded}`);
	if (element.getAttribute("aria-selected") === "true") out.push("selected");
	// The entry a menu, a navigation or a wizard shows as the current one
	// (`page`, `step`, `location`, `date`, `time`, `true`; ARIA reads an
	// unknown token as `true`), so the change list says where a click went.
	const current = (element.getAttribute("aria-current") ?? "").trim();
	if (current !== "" && current !== "false") out.push("current");
	const pressed = element.getAttribute("aria-pressed");
	if (pressed === "true" || pressed === "mixed")
		out.push(pressed === "true" ? "pressed" : "pressed=mixed");
	// The page made it draggable (HTML drag and drop): a drag step's element.
	if (element.getAttribute("draggable") === "true") out.push("draggable");
	return out;
}

/** The text a node shows: its text, and its children's names where they have no content of their own. */
function shownText(nodes: OutlineNode[]): string {
	let text = "";
	for (const node of nodes) {
		if ("text" in node) text += node.text;
		else if ("line" in node)
			text += ` ${node.children.length > 0 ? shownText(node.children) : (node.name ?? "")} `;
	}
	return text;
}

class Walker {
	readonly #refs: Refs;
	/** The walk's options; inside a part shown on hover, that part's (`#onHover`). */
	#options: OutlineOptions;
	readonly #deadline: number;
	/** The page's rules that show elements on hover, read as the walk needs them. */
	readonly #hover = new HoverRules();
	interactive = 0;
	elements = 0;
	/** The time budget ran out: the rest of the page was not walked. */
	stopped = false;
	/**
	 * The open shadow roots and same-origin frames' documents the walk went
	 * into: with the top document, the parts the page is made of, which the
	 * engine's waits and its user-input watch cover.
	 */
	readonly roots = new Set<Document | ShadowRoot>();
	/** The frames' documents not read (`blockedFrame`): the engine only hears the user's own input there. */
	readonly unread: Document[] = [];

	/** The element the outline is of: a label's field outside it is not in the answer. */
	readonly #root: Element;
	/** The drawn boxes given a line (`#drawn`): a box's other labels add none. */
	readonly #boxes = new Set<Element>();

	constructor(refs: Refs, options: OutlineOptions, root: Element) {
		this.#refs = refs;
		this.#options = options;
		this.#root = root;
		this.#deadline = performance.now() + options.budgetMs;
	}

	#outOfTime(): boolean {
		// The clock is read every 32 elements: cheap, and fine enough.
		if (!this.stopped && this.elements % 32 === 0)
			this.stopped = performance.now() > this.#deadline;
		return this.stopped;
	}

	/** The nodes of `parent`'s children; `textShows`: its own text is visible. */
	children(parent: Element, textShows: boolean): OutlineNode[] {
		const out: OutlineNode[] = [];
		const shadow = (parent as HTMLElement).shadowRoot;
		if (shadow) this.roots.add(shadow);
		for (const child of childrenOf(parent)) {
			if (child.nodeType === 3) {
				if (!textShows) continue;
				// Spaces kept at the ends: "Some <b>bold</b>." joins as it reads.
				const text = (child.textContent ?? "").replace(/\s+/g, " ");
				if (text.trim()) out.push({ text });
			} else if (child.nodeType === 1)
				out.push(...this.element(child as Element));
		}
		return out;
	}

	element(element: Element): OutlineNode[] {
		const tag = element.localName;
		if (SKIP.has(tag) || isOwn(element) || this.#outOfTime()) return [];
		this.elements++;
		const visibility = seen(element, this.#options);
		if (visibility !== "show") {
			const onHover = this.#onHover(element);
			if (onHover) return onHover;
		}
		if (visibility === "skip") return [];
		if (visibility === "children") return this.children(element, false);
		return this.#shown(element, tag);
	}

	/**
	 * Where the page shows `element` only while the pointer is over it or
	 * its row (`hover.ts`), its controls, marked `[hover]`, without its text
	 * (text a user does not see is where an injected instruction hides);
	 * else `undefined`.
	 */
	#onHover(element: Element): OutlineNode[] | undefined {
		const view = element.ownerDocument.defaultView;
		if (!view) return undefined;
		const reasons = hiddenBy(element, view.getComputedStyle(element));
		if (!this.#hover.reveals(element, reasons)) return undefined;
		const outer = this.#options;
		this.#options = {
			...outer,
			layout: false,
			distill: false,
			onHover: {
				visibility:
					outer.onHover?.visibility === true || reasons.includes("visibility"),
			},
		};
		try {
			return controlsIn(this.#shown(element, element.localName));
		} finally {
			this.#options = outer;
		}
	}

	/** The nodes of `element`, which shows. */
	#shown(element: Element, tag: string): OutlineNode[] {
		if (tag === "iframe" || tag === "frame")
			return this.frame(element as HTMLIFrameElement);
		if (tag === "svg") return this.svg(element);
		const view = element.ownerDocument.defaultView;
		const style = view ? view.getComputedStyle(element) : undefined;
		const role = roleOf(element, style);
		if (BOX_ROLES.has(role) && toggleRole(element) === undefined) {
			const drawn = this.#drawn(element, role);
			if (drawn) return drawn;
		}
		if (
			GENERIC.has(role) ||
			(NAMED_ONLY.has(role) &&
				!element.hasAttribute("aria-label") &&
				!element.hasAttribute("aria-labelledby"))
		) {
			let children = this.children(element, true);
			if (tag === "label" && this.#options.distill)
				children = this.#labelled(element as HTMLLabelElement, children);
			const block =
				BLOCK.has(tag) ||
				(this.#options.layout &&
					style !== undefined &&
					!style.display.startsWith("inline") &&
					style.display !== "contents");
			return block ? [BREAK, ...children, BREAK] : children;
		}
		return [this.node(element, role)];
	}

	/**
	 * The line of a box the page draws itself, for `host`, a label or
	 * wrapper that is only its parts (`boxOf`): the box's own where it shows
	 * (here if it is inside, else where it is); else one line for the box,
	 * on a label of it inside the host where one shows (a click there
	 * toggles it), else on the host. Once per box: its other labels add
	 * nothing. The links in the host's words come after it, as they do for a
	 * box that shows.
	 */
	#drawn(host: Element, role: string): OutlineNode[] | undefined {
		const parts = drawnParts(host);
		if (!parts) return undefined;
		const { box } = parts;
		return [
			...this.#boxLine(host, role, box),
			...this.#linksIn(host, parts.links),
		];
	}

	/**
	 * The lines of the `links` in `host`'s words, as the walk has them: one in a
	 * part left out is out with it, or what that part shows on hover.
	 */
	#linksIn(host: Element, links: Element[]): OutlineNode[] {
		const parts = new Set<Element>();
		for (const link of links) {
			let part = link;
			for (
				let node = flatParentElement(link);
				node && node !== host;
				node = flatParentElement(node)
			)
				if (seen(node, this.#options) === "skip") part = node;
			parts.add(part);
		}
		return [...parts].flatMap((part) => this.element(part));
	}

	#boxLine(host: Element, role: string, box: Element): OutlineNode[] {
		if (this.#boxes.has(box)) return [];
		// A box without a name has its host's words as its name: the host's line.
		if (
			boxName(box) !== "" &&
			inFlat(box, this.#root) &&
			shows(box, this.#options)
		)
			return inFlat(box, host) ? this.element(box) : [];
		const labels = [...((box as HTMLInputElement).labels ?? [])];
		/** A label of the box that shows and is a line of it too. */
		const line = (one: Element) => {
			if (!shows(one, this.#options)) return false;
			const view = one.ownerDocument.defaultView;
			return (
				roleOf(one, view ? view.getComputedStyle(one) : undefined) === role
			);
		};
		// A host with no words (a switch's track): its label with words has the line.
		if (
			spacedText(host, "parts") === "" &&
			labels.some(
				(one) =>
					!inFlat(one, host) &&
					inFlat(one, this.#root) &&
					spacedText(one, "parts") !== "" &&
					line(one),
			)
		)
			return [];
		this.#boxes.add(box);
		const label = labels.find(
			(one) => one !== host && inFlat(one, host) && line(one),
		);
		return [this.node(label ?? host, role)];
	}

	/**
	 * A label's nodes without the text that only repeats its field's name:
	 * the field's line has it. A label for a field elsewhere that is shown
	 * goes whole; one whose field is not shown stays, as the user clicks it
	 * (a label of a check box drawn by the page is the box's line: `#drawn`).
	 */
	#labelled(label: HTMLLabelElement, children: OutlineNode[]): OutlineNode[] {
		const control = label.control;
		if (!control) return children;
		const lines = children.filter((c) => "line" in c);
		const text = normalize(
			children.map((c) => ("text" in c ? c.text : " ")).join(""),
		);
		if (text.trim() === "") return children;
		const inside = lines.find((c) => "line" in c && c.element === control);
		if (inside && "line" in inside) {
			const name = normalize(inside.name ?? "");
			return name.includes(text)
				? children.filter((c) => !("text" in c))
				: children;
		}
		// The field elsewhere: only one with a line of its own (not a file or
		// colour field, which have none), shown, and in the part walked.
		const role = roleOf(control);
		if (
			lines.length > 0 ||
			!(INTERACTIVE.has(role) || LEAF.has(role)) ||
			!shows(control, this.#options) ||
			!inFlat(control, this.#root)
		)
			return children;
		const name = normalize(nameOf(control, role));
		return name.includes(text) ? [] : children;
	}

	node(element: Element, role: string): OutlineLine {
		const full = fullName(element, role);
		const name = cut(full, MAX_NAME);
		const states = marks(element, role);
		let ref: string | undefined;
		if (acts(element, role)) {
			this.interactive++;
			ref = this.#refs.refFor(element, role, name);
			if (this.#options.onHover) states.push("hover");
			states.push(ref);
		}
		const own: OutlineLine = {
			line: "",
			role,
			name,
			element,
			children: [],
			...(ref ? { ref } : {}),
		};
		const code = ref && name === "" ? codeName(element) : undefined;
		/** The line, with the name or (when it only repeats the content below) without. */
		const lineOf = (showName: boolean) => {
			let line = role;
			if (name && showName) {
				// The whole name: a cut one ends in part of a word.
				const visible = visibleWords(element, this.#options);
				const label =
					!visible.includes(normalize(full)) &&
					squash(visible) !== squash(full);
				line += `${label ? " (label)" : ""} ${quote(name)}`;
			}
			if (code !== undefined) line += ` (unnamed: ${code})`;
			for (const mark of states) line += ` [${mark}]`;
			return line;
		};
		let value =
			fieldValue(element, role) ??
			(role === "combobox" && !isTextField(element)
				? this.#choice(element, full)
				: undefined);
		if (
			!BOX_ROLES.has(role) &&
			value !== HIDDEN &&
			veiled(element, this.#options)
		) {
			if (value === undefined || !drawnToo(element, value, this.#options))
				return { ...own, line: lineOf(true), children: [] };
		}
		// A page or a frame that is one editor: its text, links and buttons keep their lines.
		const page =
			role === "textbox" &&
			value !== HIDDEN &&
			element === element.ownerDocument.body;
		if (page) value = undefined;
		if (element.localName === "select") {
			// A secret select lists no options: they would say which is chosen,
			// and a `select` step refuses it anyway.
			if (value === HIDDEN)
				return { ...own, line: `${lineOf(true)}: (hidden)`, children: [] };
			const options = [...(element as HTMLSelectElement).options]
				.slice(0, MAX_OPTIONS)
				.map((o): OutlineNode => {
					const label = cut(collapse(o.label || o.text), MAX_NAME);
					return {
						line: `option ${quote(label)}${o.selected ? " [selected]" : ""}`,
						name: label,
						children: [],
					};
				});
			return { ...own, line: lineOf(true), children: options };
		}
		if (value !== undefined)
			return {
				...own,
				...(value === HIDDEN ? {} : { value }),
				line: `${lineOf(true)}: ${value === HIDDEN ? "(hidden)" : quote(value)}`,
				children: [],
			};
		// A custom list box (not a `select`, listed above) shows its options.
		if (LEAF.has(role) && role !== "listbox" && !page)
			return { ...own, line: lineOf(true), children: [] };
		let children = this.children(element, true);
		// A control's own parts that take clicks (an icon's wrapper, a
		// "Step Completed" badge in a wizard's step button) are its, not
		// controls of their own: their lines go, what is in them stays.
		if (OWN_PARTS.has(role))
			children = this.#lifted(children, role, full, element);
		// A wrapper that takes clicks around one control, with no text and
		// no state of its own: the control's line only (dogfood d).
		// An entry or a cell stays, without a reference of its own.
		if (
			ref !== undefined &&
			(SHOWN_ROLES.has(role) ||
				(role === "clickable" &&
					states.every((mark) => mark === ref || mark === "hover")))
		) {
			const lines = children.filter((child) => !("break" in child));
			const [only] = lines;
			if (
				lines.length === 1 &&
				only !== undefined &&
				"line" in only &&
				only.ref !== undefined &&
				(name === "" || normalize(only.name ?? "").includes(normalize(name)))
			) {
				this.interactive--;
				if (role === "clickable") return only;
				states.splice(states.indexOf(ref), 1);
				delete own.ref;
			}
		}
		const shown = shownText(children);
		const same = squash(full) === squash(shown);
		// Children that are only the name's text add nothing.
		if (
			children.every((c) => !("line" in c)) &&
			(normalize(full).includes(normalize(shown)) || same)
		)
			return { ...own, line: lineOf(true), children: [] };
		// A name that only repeats the content below adds nothing (distilling),
		// in the plain outline: `find` and `only` read the names.
		const repeats =
			this.#options.distill && name !== "" && squash(shown) !== "" && same;
		return { ...own, line: lineOf(!repeats), children };
	}

	/**
	 * `nodes` without the lines of clickable parts in a control of `role`
	 * named `name`, what is in them kept: in one whose children are
	 * presentational (`PRESENTATIONAL`) every such part (its name as text
	 * where the control's name and its content do not have it); in a link
	 * or an item, a part with no name or one in `name`. A part with an
	 * action of its own (`ownAction`: a tab's close button, a chip's "×")
	 * is a control of its own and keeps its line, unless it is all the
	 * control shows (`shown`, the control's words: an icon-only button).
	 */
	#lifted(
		nodes: OutlineNode[],
		role: string,
		name: string,
		control: Element,
		shown?: string,
	): OutlineNode[] {
		const whole = normalize(name);
		const every = PRESENTATIONAL.has(role);
		// What the control shows: a part that is all of it (an icon-only
		// button's glyph) is the control's, whatever its own action.
		const all = shown ?? squash(shownText(nodes));
		return nodes.flatMap((node) => {
			if (!("line" in node) || node.role !== "clickable") return [node];
			if (
				node.element &&
				squash(shownText([node])) !== all &&
				ownAction(node.element, control)
			)
				return [node];
			const own = node.name ?? "";
			const named = own === "" || whole.includes(normalize(own));
			if (!named && !every) return [node];
			this.interactive--;
			const inner = this.#lifted(node.children, role, name, control, all);
			return named || normalize(shownText(inner)).includes(normalize(own))
				? inner
				: [{ text: ` ${own} ` }, ...inner];
		});
	}

	/**
	 * What a custom list box's button shows, its choice and perhaps its label
	 * (a `combobox` that is no field; Radix, MUI): its value, unless its name
	 * says it already. The options and fields inside it are not it; one for a
	 * password, a card or a code is hidden, as a field for it is.
	 */
	#choice(element: Element, name: string): string | typeof HIDDEN | undefined {
		const shown = collapse(
			shownWords(
				element,
				this.#options,
				(inside) =>
					isTextField(inside) ||
					inside.localName === "input" ||
					inside.localName === "select" ||
					/^(listbox|option|tree|grid|dialog)$/.test(
						explicitRole(inside) ?? "",
					),
			),
		);
		if (shown === "") return undefined;
		if (secretOf(element) !== undefined) return HIDDEN;
		return normalize(name).includes(normalize(shown))
			? undefined
			: cut(shown, MAX_NAME);
	}

	frame(frame: HTMLIFrameElement): OutlineNode[] {
		let document: Document | null = null;
		try {
			document = frame.contentDocument;
		} catch {
			document = null;
		}
		const name = collapse(frame.title || frame.name || "");
		if (document?.body) {
			// Its own address counts too, not only the page's the worker checked.
			const blocked = blockedFrame(document.location?.href ?? "");
			if (blocked !== undefined) {
				this.unread.push(document);
				return [
					{
						line: `frame${name ? ` ${quote(name)}` : ""}: not read. ${blocked}`,
						name,
						children: [],
						frame: true,
					},
				];
			}
			this.roots.add(document);
			const children = this.body(document.body);
			return [
				{ line: `frame${name ? ` ${quote(name)}` : ""}`, name, children },
			];
		}
		return [
			{
				line: frameLine(frameSite(frame), framePath(frame)),
				children: [],
				frame: true,
			},
		];
	}

	/** What is in a page's `body`; one that is an editor itself (TinyMCE's, in its frame) is a text field with all that in it. */
	body(body: Element): OutlineNode[] {
		return (body as HTMLElement).isContentEditable === true
			? this.element(body)
			: this.children(body, true);
	}

	svg(svg: Element): OutlineNode[] {
		const name = collapse(
			svg.getAttribute("aria-label") ??
				svg.querySelector(":scope > title")?.textContent ??
				"",
		);
		return name
			? [{ line: `img ${quote(cut(name, MAX_NAME))}`, name, children: [] }]
			: [];
	}
}

/** A label that names a part's own action: a chip's remove, a tab's close. */
const OWN_ACTION =
	/^(remove|delete|close|dismiss|clear|cancel|entfernen|löschen|schliessen|schließen|supprimer|fermer)\b/i;
/** A part that is only a cross: a remove or close button drawn as one. */
const CROSS = /^[×✕✖✗⨯╳xX]$/;

/**
 * Whether a clickable part inside `control` does something of its own, so
 * it keeps its line and reference (a chip's "×" in a chip that opens it):
 * the keyboard reaches it (`tabindex` 0 or more), it has a click handler
 * of its own (an `onclick` other than the control's), or its label or its
 * text names an action of its own (`OWN_ACTION`, a cross).
 */
function ownAction(part: Element, control: Element): boolean {
	const tabindex = part.getAttribute("tabindex");
	if (tabindex !== null && Number(tabindex) >= 0) return true;
	const handler = part.getAttribute("onclick")?.trim() ?? "";
	if (handler !== "" && handler !== control.getAttribute("onclick")?.trim())
		return true;
	const label = collapse(
		part.getAttribute("aria-label") ?? part.getAttribute("title") ?? "",
	);
	if (OWN_ACTION.test(label) || CROSS.test(label)) return true;
	return CROSS.test(collapse(part.textContent ?? ""));
}

/**
 * Controls whose children are presentational in ARIA: what is in one is
 * its, as a screen reader hears it (`Walker.#lifted`).
 */
const PRESENTATIONAL = new Set([
	"button",
	"tab",
	"option",
	"menuitemcheckbox",
	"menuitemradio",
	"checkbox",
	"radio",
	"switch",
]);

/**
 * Controls whose parts are theirs: those of `PRESENTATIONAL`, a link and
 * the items of a menu or a tree; a clickable part inside one names no
 * control of its own (`Walker.#lifted`).
 */
const OWN_PARTS = new Set([...PRESENTATIONAL, "link", "menuitem", "treeitem"]);

/** Roles whose long runs of children of one role are folded. */
const FOLDS = new Set([
	"list",
	"listbox",
	"table",
	"grid",
	"treegrid",
	"rowgroup",
	"tree",
	"menu",
	"menubar",
	"tablist",
	"group",
	"feed",
	"directory",
	"radiogroup",
]);

const PLURALS: Readonly<Record<string, string>> = {
	listitem: "list items",
	treeitem: "tree items",
	menuitem: "menu items",
	radio: "radio buttons",
};

const plural = (role: string, count: number) =>
	count === 1 ? role : (PLURALS[role] ?? `${role}s`);

interface Serializing {
	refs: Refs;
	fold: boolean;
	folded: number;
	/** The node a snapshot of one element is of: shown whole. */
	root?: OutlineNode;
}

/** The lines and, beside each, the page's own words on it (for `find`). */
interface Lines {
	lines: string[];
	/** A line's name, value and text: not its role, marks or reference. */
	words: string[];
	/** A line's role ("text" for text). */
	roles: string[];
}

/** A line of these, found by `find`, comes with what is in it: a product's price beside its link. */
const ITEMS = new Set(["listitem", "row", "article"]);
/** Lines of one such item at most. */
const MAX_ITEM_LINES = 20;

/**
 * `node`'s children, with each role that has over `FOLD_AT` of them cut
 * to the first `FOLD_AT` and a line that says how many more and which
 * reference shows them (the container gets a view-only one if it had none).
 */
function foldedChildren(node: OutlineLine, ctx: Serializing): OutlineNode[] {
	const { role, element } = node;
	if (!ctx.fold || node === ctx.root || !role || !element || !FOLDS.has(role))
		return node.children;
	const counts = new Map<string, number>();
	for (const child of node.children)
		if ("line" in child && child.role)
			counts.set(child.role, (counts.get(child.role) ?? 0) + 1);
	const over = new Set(
		[...counts].filter(([, count]) => count > FOLD_AT).map(([r]) => r),
	);
	if (over.size === 0) return node.children;
	const shown = new Map<string, number>();
	const kept = node.children.filter((child) => {
		if (!("line" in child) || !child.role || !over.has(child.role)) return true;
		const count = (shown.get(child.role) ?? 0) + 1;
		shown.set(child.role, count);
		return count <= FOLD_AT;
	});
	if (node.ref === undefined) {
		node.ref = ctx.refs.refFor(element, role, node.name ?? "", "view");
		node.line += ` [${node.ref}]`;
	}
	for (const folded of over) {
		const more = (counts.get(folded) ?? 0) - FOLD_AT;
		kept.push({
			line: `… ${more} more ${plural(folded, more)}; call browser_snapshot with ref=${node.ref}`,
			children: [],
		});
	}
	ctx.folded++;
	return kept;
}

/**
 * One line of the outline as it is written, with the lines below it: what
 * the text and the difference after an action (PR 2b) are made of.
 */
export interface Rendered {
	/** Without indent and dash: `button "Save" [e3]`, `listitem: Item 1`, `text: …`. */
	line: string;
	/** The page's own words on the line: its name, value and text. */
	words: string;
	/** A field's line: its words without the value (what `wait_for` reads; a typed value is no page text). */
	shown?: string;
	/** The element's role (`text` for a line of text). */
	role?: string;
	ref?: string;
	/** The element and its name, for a reference to read it (the changes' part). */
	element?: Element;
	name?: string;
	children: Rendered[];
}

/**
 * The text of the lines as `wait_for` reads it: every line's words, a
 * field's without its value, through shadow roots and same-origin frames
 * as the outline shows them.
 */
export function pageWords(tree: Rendered[]): string {
	const parts: string[] = [];
	const walk = (lines: Rendered[]) => {
		for (const line of lines) {
			parts.push(line.shown ?? line.words);
			walk(line.children);
		}
	};
	walk(tree);
	return parts.join(" ");
}

/** The lines of `nodes`; text pieces next to each other joined. */
function render(nodes: OutlineNode[], ctx: Serializing): Rendered[] {
	const out: Rendered[] = [];
	let text = "";
	const flush = () => {
		const line = collapse(text);
		if (line)
			out.push({
				line: `text: ${cut(line, MAX_TEXT)}`,
				words: line,
				role: "text",
				children: [],
			});
		text = "";
	};
	for (const node of nodes) {
		if ("text" in node) {
			text += node.text;
			continue;
		}
		flush();
		if ("break" in node) continue;
		const children = foldedChildren(node, ctx);
		const onlyText = children.every((c) => !("line" in c));
		const inline = onlyText
			? collapse(children.map((c) => ("text" in c ? c.text : " ")).join(""))
			: "";
		const own = {
			words: `${node.name ?? ""} ${node.value ?? ""} ${inline}`,
			...(node.value === undefined
				? {}
				: { shown: `${node.name ?? ""} ${inline}` }),
			...(node.role === undefined ? {} : { role: node.role }),
			...(node.ref === undefined ? {} : { ref: node.ref }),
			...(node.element === undefined ? {} : { element: node.element }),
			...(node.name === undefined ? {} : { name: node.name }),
		};
		if (children.length === 0 || (onlyText && inline === ""))
			out.push({ ...own, line: node.line, children: [] });
		else if (onlyText)
			out.push({
				...own,
				line: `${node.line}: ${cut(inline, MAX_TEXT)}`,
				children: [],
			});
		else out.push({ ...own, line: node.line, children: render(children, ctx) });
	}
	flush();
	return out;
}

/** Lines of `rendered`, indented. */
function serialize(rendered: Rendered[], indent: string, out: Lines): void {
	for (const one of rendered) {
		out.lines.push(
			`${indent}- ${one.line}${one.children.length > 0 ? ":" : ""}`,
		);
		out.words.push(one.words);
		out.roles.push(one.role ?? "");
		serialize(one.children, `${indent}  `, out);
	}
}

/**
 * Only the controls (lines with a reference) of a part shown on hover,
 * each with its own lines (a list's options) but no text, lifted out of
 * the lines they are in.
 */
function controlsIn(nodes: OutlineNode[]): OutlineNode[] {
	const out: OutlineNode[] = [];
	for (const node of nodes) {
		if (!("line" in node)) continue;
		if (node.ref !== undefined)
			out.push({ ...node, children: node.children.filter((c) => "line" in c) });
		else out.push(...controlsIn(node.children));
	}
	return out;
}

/** Only controls (lines with a reference), headings and frames of other sites, with the lines they are in. */
function controlsOnly(nodes: OutlineNode[]): OutlineNode[] {
	const out: OutlineNode[] = [];
	for (const node of nodes) {
		if (!("line" in node)) continue;
		if (node.frame) {
			out.push(node);
			continue;
		}
		if (node.ref !== undefined) {
			// A control's own lines (a list's options) stay; its text goes, and
			// of an entry or a row all but the controls in it.
			out.push({
				...node,
				children: SHOWN_ROLES.has(node.role ?? "")
					? controlsOnly(node.children)
					: node.children.filter((c) => "line" in c),
			});
			continue;
		}
		const children = controlsOnly(node.children);
		if (node.role === "heading" || children.length > 0)
			out.push({ ...node, children });
	}
	return out;
}

/**
 * The lines whose page words have `query` (whole words, case and accents
 * ignored; the outline's own words, roles and references, do not count),
 * each with the lines it is in; `inWords`: also inside a word ("ancel"
 * in "Cancel"), when no line has it as one; `role`: the lines of the
 * elements with that role ("textbox").
 */
function findLines(
	{ lines, words, roles }: Lines,
	query: string,
	max: number,
	by: "words" | "inWords" | "role" = "words",
): { lines: string[]; matches: number } {
	const wanted = by === "inWords" ? normalize(query).trim() : normalize(query);
	const role = query.trim().toLowerCase();
	const has = (index: number) =>
		by === "role"
			? role !== "text" && roles[index] === role
			: wanted.trim() !== "" && normalize(words[index] ?? "").includes(wanted);
	const depth = (line: string) => line.length - line.trimStart().length;
	const keep = new Set<number>();
	/** The items the matches are in, as [first, last] lines: added as room allows. */
	const items: [number, number][] = [];
	let matches = 0;
	for (const [index, line] of lines.entries()) {
		if (!has(index)) continue;
		matches++;
		if (matches > MAX_MATCHES) continue;
		keep.add(index);
		let level = depth(line);
		/** The nearest list item, row or article the line is (in). */
		let item = ITEMS.has(roles[index] ?? "") ? index : -1;
		for (let above = index - 1; above >= 0 && level > 0; above--) {
			const at = depth(lines[above] as string);
			if (at < level) {
				keep.add(above);
				level = at;
				if (item < 0 && ITEMS.has(roles[above] ?? "")) item = above;
			}
		}
		if (item >= 0) {
			const top = depth(lines[item] as string);
			let last = item;
			while (last + 1 < lines.length && depth(lines[last + 1] as string) > top)
				last++;
			// A short item only, whole: a page-wide article is not one.
			if (last - item <= MAX_ITEM_LINES) items.push([item, last]);
		}
	}
	let size = 0;
	for (const index of keep) size += (lines[index] as string).length + 1;
	for (const [first, last] of items) {
		let more = 0;
		for (let i = first; i <= last; i++)
			if (!keep.has(i)) more += (lines[i] as string).length + 1;
		if (size + more > max) continue;
		size += more;
		for (let i = first; i <= last; i++) keep.add(i);
	}
	return {
		lines: [...keep].sort((a, b) => a - b).map((i) => lines[i] as string),
		matches,
	};
}

/** The lines that fit in `max` characters with the notes after them (the notes count). */
function fit(
	lines: string[],
	max: number,
	notesFor: (left: number) => string[],
): { text: string; left: number } {
	const all = [...lines, ...notesFor(0)].join("\n");
	if (all.length <= max) return { text: all, left: 0 };
	// Room for the notes as they will read (the count has at most as many digits).
	const room = max - notesFor(lines.length).join("\n").length - 1;
	let size = 0;
	let kept = 0;
	for (const line of lines) {
		if (size + line.length + 1 > room) break;
		size += line.length + 1;
		kept++;
	}
	const left = lines.length - kept;
	return {
		text: [...lines.slice(0, kept), ...notesFor(left)].join("\n"),
		left,
	};
}

export interface Outline {
	outline: string;
	/** Lines left out by the size cap. */
	cut: number;
	/** Lists and tables folded. */
	folded: number;
	/** The walk ran out of time. */
	stopped: boolean;
	/** With `find`: how many lines matched. */
	matches?: number;
	interactive: number;
	elements: number;
	/** The open shadow roots and same-origin frames walked (`Walker.roots`). */
	roots: (Document | ShadowRoot)[];
	/** The frames' documents not read (`Walker.unread`). */
	unread: Document[];
}

/** The outline of `root` (the document's body, or a reference's element). */
export function outline(
	root: Element,
	refs: Refs,
	options: Partial<OutlineOptions> = {},
): Outline {
	const find = options.find?.trim() ?? "";
	const all: OutlineOptions = {
		...DEFAULTS,
		// `find` and `only` read every name.
		distill: find === "" && options.only === undefined,
		...options,
	};
	refs.prune();
	const walker = new Walker(refs, all, root);
	const whole =
		root === root.ownerDocument.body ||
		root === root.ownerDocument.documentElement;
	let nodes = !whole
		? walker.element(root)
		: root === root.ownerDocument.body
			? walker.body(root)
			: walker.children(root, true);
	if (all.only === "controls") nodes = controlsOnly(nodes);
	const ctx: Serializing = {
		refs,
		fold: false,
		folded: 0,
		...(whole ? {} : { root: nodes[0] }),
	};
	let written: Lines = { lines: [], words: [], roles: [] };
	serialize(render(nodes, ctx), "", written);
	const length = (lines: string[]) =>
		lines.reduce((sum, line) => sum + line.length + 1, 0);
	// Folding only where the page does not fit as it is; a search looks through everything.
	if (find === "" && length(written.lines) > all.maxChars) {
		ctx.fold = true;
		written = { lines: [], words: [], roles: [] };
		serialize(render(nodes, ctx), "", written);
	}
	let lines = written.lines;
	let matches: number | undefined;
	/** No line has `find` as a word: the elements of that role, else the lines with it inside a word. */
	let foundBy: "words" | "inWords" | "role" = "words";
	if (find !== "") {
		let found = findLines(written, find, all.maxChars);
		for (const by of ["role", "inWords"] as const) {
			if (found.matches > 0) break;
			const other = findLines(written, find, all.maxChars, by);
			if (other.matches === 0) continue;
			found = other;
			foundBy = by;
		}
		lines = found.lines;
		matches = found.matches;
	}
	const notesFor = (left: number) => {
		const notes: string[] = [];
		if (matches === 0) notes.push(`No line has “${find}”.`);
		if (foundBy === "inWords")
			notes.push(`(no line has “${find}” as a word: these have it inside one)`);
		if (foundBy === "role")
			notes.push(
				`(no line's text has the word “${find}”: these are the elements with that role)`,
			);
		if (matches !== undefined && matches > MAX_MATCHES)
			notes.push(
				foundBy === "role"
					? `(${matches - MAX_MATCHES} more elements have the role “${find}”; use ref for a part)`
					: `(${matches - MAX_MATCHES} more lines have “${find}”; use a longer phrase, or ref for a part)`,
			);
		if (left > 0)
			notes.push(
				`(cut: ${left} more lines; call browser_snapshot with ref or find for a part)`,
			);
		if (walker.stopped)
			notes.push(
				find === ""
					? `(the page took over ${all.budgetMs} ms to read, so the rest of it is missing; call browser_snapshot with find or ref for a part)`
					: `(the page took over ${all.budgetMs} ms to read, so its end was not searched)`,
			);
		return notes;
	};
	const { text, left } = fit(lines, all.maxChars, notesFor);
	return {
		outline: text,
		cut: left,
		folded: ctx.folded,
		stopped: walker.stopped,
		...(matches === undefined ? {} : { matches }),
		interactive: walker.interactive,
		elements: walker.elements,
		roots: [...walker.roots],
		unread: walker.unread,
	};
}

/**
 * The whole page's lines as the plain outline has them, nothing folded or
 * cut: what the difference after an action compares (PR 2b).
 */
export function outlineTree(
	root: Element,
	refs: Refs,
	options: Partial<OutlineOptions> = {},
): {
	tree: Rendered[];
	stopped: boolean;
	roots: (Document | ShadowRoot)[];
	/** The frames' documents not read (`Walker.unread`). */
	unread: Document[];
} {
	const all: OutlineOptions = { ...DEFAULTS, ...options, distill: true };
	refs.prune();
	const walker = new Walker(refs, all, root);
	const nodes = walker.children(root, true);
	return {
		tree: render(nodes, { refs, fold: false, folded: 0 }),
		stopped: walker.stopped,
		roots: [...walker.roots],
		unread: walker.unread,
	};
}

/**
 * The lines of `element` itself with what is in it, as the whole page's
 * outline has them, without a walk of the rest of the page: a wait reads it
 * again and again. None where it does not show. In a part that does not
 * show, that part is read: a page may show it while the pointer is over its
 * row (`hover.ts`), and only its outermost element tells.
 */
export function partTree(
	element: Element,
	refs: Refs,
	options: Partial<OutlineOptions> = {},
): {
	tree: Rendered[];
	stopped: boolean;
	roots: (Document | ShadowRoot)[];
} {
	const all: OutlineOptions = { ...DEFAULTS, ...options, distill: true };
	refs.prune();
	const part = hiddenPart(element, all) ?? element;
	const walker = new Walker(refs, all, part);
	const nodes = walker.element(part);
	const tree = render(nodes, { refs, fold: false, folded: 0 });
	return {
		tree: part === element ? tree : linesOf(tree, element),
		stopped: walker.stopped,
		roots: [...walker.roots],
	};
}

/** The lines of `element` in `tree`. */
const linesOf = (tree: readonly Rendered[], element: Element): Rendered[] =>
	tree.flatMap((line) =>
		line.element === element ? [line] : linesOf(line.children, element),
	);

/** The outermost element that hides `element` with it: left out with what is in it, or `visibility: hidden` down to `element`. */
function hiddenPart(
	element: Element,
	options: OutlineOptions,
): Element | undefined {
	let found: Element | undefined;
	const invisible = (node: Element) =>
		hidesVisibility(
			node.ownerDocument.defaultView?.getComputedStyle(node).visibility ?? "",
		);
	let inherited = invisible(element);
	for (let node: Element = element; ; ) {
		const parent = flatParentElement(node);
		if (parent && parent !== node.ownerDocument.body) {
			node = parent;
			inherited &&= invisible(node);
			if (inherited || seen(node, options) === "skip") found = node;
			continue;
		}
		// The frame that shows the document: read only where it shows itself.
		const frame = node.ownerDocument.defaultView?.frameElement;
		if (!frame) return found;
		node = frame;
		inherited = false;
		if (seen(node, options) !== "show") found = node;
	}
}

/**
 * The elements that can show with a role, where the role alone says which
 * they are: `[role~=…]` and the HTML elements that have it. Not a box
 * (another element may be drawn for it), a field, or a plain element that
 * takes clicks (its style tells).
 */
const WITH_ROLE: Readonly<Record<string, string>> = {
	alertdialog: "",
	button: "button, summary, input",
	dialog: "dialog",
	heading: "h1, h2, h3, h4, h5, h6",
	link: "a[href], area[href]",
	menuitem: "",
	menuitemcheckbox: "",
	menuitemradio: "",
	option: "option",
	tab: "",
	treeitem: "",
};

/** More elements of one name than this: the page's outline lists them. */
const MAX_NAMED = 8;
/** More elements of the role than this: their names take as long as the outline, which skips hidden ones. */
const MAX_OF_ROLE = 1_000;

/**
 * The lines of the page's outline of this role and name, found without
 * reading the page: the browser gives the elements of the role, and only
 * those of the name are read (`partTree`). A click on a menu's "Download"
 * else reads the whole page two or three times, up to a second each on a
 * large one in Firefox.
 *
 * Undefined where only the whole outline can tell: another role, many of
 * that name or that role, one in another control, in a picture, outside
 * the page's body or in a part the page makes transparent (its line may be
 * left out), a read cut short. None found: none shows.
 */
export function linesNamed(
	document: Document,
	role: string,
	name: string,
	refs: Refs,
	options: Partial<OutlineOptions> = {},
): ({ found: Rendered[] } & Pick<Outline, "roots" | "unread">) | undefined {
	const native = Object.hasOwn(WITH_ROLE, role) ? WITH_ROLE[role] : undefined;
	if (native === undefined) return undefined;
	const all: OutlineOptions = { ...DEFAULTS, ...options, distill: true };
	const selector = `[role~="${role}" i]${native === "" ? "" : `, ${native}`}`;
	const { roots, unread } = rootsIn(document);
	const named: Element[] = [];
	let ofRole = 0;
	for (const root of roots)
		for (const element of root.querySelectorAll(selector)) {
			if (++ofRole > MAX_OF_ROLE) return undefined;
			if (isOwn(element) || roleOf(element) !== role) continue;
			if (!sameName(nameOf(element, role), name)) continue;
			if (named.length === MAX_NAMED) return undefined;
			named.push(element);
		}
	const found: Rendered[] = [];
	for (const element of named) {
		const { tree, stopped } = partTree(element, refs, options);
		if (stopped) return undefined;
		const lines = tree.filter(
			(line) =>
				line.element === element &&
				line.role === role &&
				sameName(line.name ?? "", name),
		);
		if (lines.length === 0) {
			// Shown, but as something else (its only part's line): the outline tells.
			if (tree.length > 0) return undefined;
			continue;
		}
		if (insideOther(element, all)) return undefined;
		found.push(...lines);
	}
	return { found, roots: shownRoots(roots, all), unread };
}

/**
 * Whether the outline may leave out `element` for what it is in: another
 * control (a list box's options have their lines), a box drawn by the page,
 * a picture, something transparent, or not the body of its document.
 */
function insideOther(element: Element, options: OutlineOptions): boolean {
	const above = (node: Element) =>
		flatParentElement(node) ?? node.ownerDocument.defaultView?.frameElement;
	/** Below the body of the document it is in. */
	let below = false;
	for (let node = element, up = above(node); up; node = up, up = above(node)) {
		if (up.ownerDocument !== node.ownerDocument) {
			if (!below) return true;
			below = false;
		}
		below ||= up === up.ownerDocument.body;
		const tag = up.localName;
		if (tag === "svg" || SKIP.has(tag)) return true;
		// With its style: a card that is a drawn box has the box's role.
		const role = roleOf(up, up.ownerDocument.defaultView?.getComputedStyle(up));
		if (OWN_PARTS.has(role)) return true;
		if (LEAF.has(role) && (role !== "listbox" || tag === "select")) return true;
		if (veiled(up, options)) return true;
	}
	return !below;
}

/**
 * Those of `roots` (from `rootsIn`: each after the one it is in) the walk
 * would go into, without the page's own document: what changes in a hidden
 * frame (a sign-in's heartbeat) is no reaction of the page.
 */
function shownRoots(
	roots: (Document | ShadowRoot)[],
	options: OutlineOptions,
): (Document | ShadowRoot)[] {
	/** Whether an element is left out, with what is in it. */
	const out = new Map<Element, boolean>();
	const isOut = (element: Element): boolean => {
		const known = out.get(element);
		if (known !== undefined) return known;
		const up =
			flatParentElement(element) ??
			element.ownerDocument.defaultView?.frameElement;
		const is = (up ? isOut(up) : false) || seen(element, options) === "skip";
		out.set(element, is);
		return is;
	};
	return roots.slice(1).filter((root) => {
		const holder =
			root.nodeType === 9
				? (root as Document).defaultView?.frameElement
				: (root as ShadowRoot).host;
		return holder ? !isOut(holder) : false;
	});
}

/** `document`, the open shadow roots in it and the same-origin frames' documents, as the walk goes into them; `unread`: the frames it does not read. */
function rootsIn(document: Document): Pick<Outline, "roots" | "unread"> {
	const all: (Document | ShadowRoot)[] = [document];
	const unread: Document[] = [];
	for (const root of all)
		for (const element of root.querySelectorAll("*")) {
			if (isOwn(element)) continue;
			const shadow = (element as HTMLElement).shadowRoot;
			if (shadow) all.push(shadow);
			const tag = element.localName;
			if (tag !== "iframe" && tag !== "frame") continue;
			let inner: Document | null = null;
			try {
				inner = (element as HTMLIFrameElement).contentDocument;
			} catch {
				inner = null;
			}
			if (!inner?.body) continue;
			if (blockedFrame(inner.location?.href ?? "") === undefined)
				all.push(inner);
			else unread.push(inner);
		}
	return { roots: all, unread };
}
