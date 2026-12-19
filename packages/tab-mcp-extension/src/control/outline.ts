/**
 * Browser control's snapshot (iteration 57): the page as an outline by ARIA
 * role and accessible name, as Playwright MCP's `browser_snapshot` shows
 * it, computed in the content script with no `debugger`. Visible elements
 * only; open shadow roots and same-origin frames walked, closed roots not,
 * cross-origin frames as one line. Every element one can act on gets a
 * reference `<page key>.e<n>`, kept across snapshots while its role and
 * name stay the same.
 */

import { computeAccessibleName, getRole } from "dom-accessibility-api";
import { secretKind } from "./fields.ts";
import { REF_PATTERN } from "./protocol.ts";
import { normalize } from "./words.ts";

/** At most this many characters of outline (A13's cap for a page result). */
export const MAX_OUTLINE = 100_000;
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

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) =>
	text.length > max ? `${text.slice(0, max - 1)}…` : text;
const quote = (text: string) => JSON.stringify(text);

/** A new page key: 6 characters of `a-z0-9`. */
export function newPageKey(): string {
	const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
	const bytes = crypto.getRandomValues(new Uint8Array(6));
	return [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
}

interface RefEntry {
	ref: string;
	role: string;
	name: string;
	element: WeakRef<Element>;
}

/** What a reference resolves to. */
export type Resolved =
	| { element: Element; role: string; name: string }
	| { problem: "other-page" | "unknown" | "gone" };

/** The references of one document. */
export class Refs {
	readonly key: string;
	#counter = 0;
	#byElement = new WeakMap<Element, RefEntry>();
	#byRef = new Map<string, RefEntry>();

	constructor(key: string = newPageKey()) {
		this.key = key;
	}

	/** The reference of `element` with this role and name: the same as before, or a new one. */
	refFor(element: Element, role: string, name: string): string {
		const known = this.#byElement.get(element);
		if (known && known.role === role && known.name === name) return known.ref;
		if (known) this.#byRef.delete(known.ref);
		const ref = `${this.key}.e${++this.#counter}`;
		const entry = { ref, role, name, element: new WeakRef(element) };
		this.#byElement.set(element, entry);
		this.#byRef.set(ref, entry);
		return ref;
	}

	/** The element of `ref`, with the role and name it had in the snapshot. */
	resolve(ref: string): Resolved {
		const match = REF_PATTERN.exec(ref);
		if (!match) return { problem: "unknown" };
		if (match[1] !== this.key) return { problem: "other-page" };
		const entry = this.#byRef.get(ref);
		if (!entry) return { problem: "unknown" };
		const element = entry.element.deref();
		if (!element?.isConnected) return { problem: "gone" };
		return { element, role: entry.role, name: entry.name };
	}

	/** Forget references whose elements are gone. */
	prune(): void {
		for (const [ref, entry] of this.#byRef)
			if (!entry.element.deref()?.isConnected) this.#byRef.delete(ref);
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
}

const DEFAULTS: OutlineOptions = { layout: true, maxChars: MAX_OUTLINE };

type OutlineNode =
	| { line: string; children: OutlineNode[] }
	| { text: string }
	| { break: true };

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

/** The role of `element` as the outline names it. */
export function roleOf(element: Element, style?: CSSStyleDeclaration): string {
	const tag = element.localName;
	const type = (element.getAttribute("type") ?? "").toLowerCase();
	const explicit = element.getAttribute("role")?.trim().split(/\s+/)[0];
	if (explicit) return explicit === "img" ? "img" : explicit;
	if (tag === "input" && type === "password") return "textbox";
	if (tag === "summary") return "button";
	let role = getRole(element) ?? "";
	if (role === "presentation") role = "none";
	if (tag === "p" && GENERIC.has(role)) return "paragraph";
	if (
		GENERIC.has(role) &&
		(element as HTMLElement).isContentEditable &&
		(element.parentElement as HTMLElement | null)?.isContentEditable !== true
	)
		return "textbox";
	if (GENERIC.has(role) && style && clickable(element, style))
		return "clickable";
	return role;
}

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
		for (const field of [source, ...source.querySelectorAll("input, textarea")])
			if (secretKind(field)) {
				const value = collapse((field as HTMLInputElement).value ?? "");
				if (value) values.push(value);
			}
	return values;
}

/**
 * The accessible name, collapsed and not cut, with hidden fields' values
 * left out; a role-less clickable element, which the name algorithm gives
 * no name, by its text.
 */
function fullName(element: Element, role: string): string {
	let name = collapse(computeAccessibleName(element));
	if (name === "" && role === "clickable")
		name = collapse(element.textContent ?? "");
	if (name !== "")
		for (const value of secretValues(element))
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

/** Whether to show `element`, only walk its children, or leave it out with them. */
function seen(element: Element, options: OutlineOptions): Seen {
	const view = element.ownerDocument.defaultView;
	if (!view) return "skip";
	if (!options.layout) {
		if ((element as HTMLElement).hidden) return "skip";
		const style = view.getComputedStyle(element);
		if (style.display === "none" || style.opacity === "0") return "skip";
		if (style.visibility === "hidden" || style.visibility === "collapse")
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
		return "skip";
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

/** The text a user sees in `element`, for the `(label)` mark. */
function visibleWords(element: Element): string {
	const parts = [element.textContent ?? ""];
	const labels = (element as HTMLInputElement).labels;
	if (labels) for (const label of labels) parts.push(label.textContent ?? "");
	const placeholder = element.getAttribute("placeholder");
	if (placeholder) parts.push(placeholder);
	if (element.localName === "input")
		parts.push((element as HTMLInputElement).value);
	return normalize(parts.join(" "));
}

/** The value part of a line: a field's value, a select's choice. */
function fieldValue(element: Element, role: string): string | undefined {
	const tag = element.localName;
	if (tag === "select") {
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
		if (secretKind(element) !== undefined) return "(hidden)";
		let value: string | undefined;
		if (tag === "input" || tag === "textarea")
			value = (element as HTMLInputElement).value;
		else if ((element as HTMLElement).isContentEditable)
			value = collapse(element.textContent ?? "");
		else value = element.getAttribute("aria-valuenow") ?? undefined;
		return value ? cut(collapse(value), MAX_NAME * 5) : undefined;
	}
	if (role === "progressbar" || role === "meter")
		return element.getAttribute("aria-valuenow") ?? undefined;
	return undefined;
}

/** The marks after a line's name: states, level, the reference. */
function marks(element: Element, role: string): string[] {
	const out: string[] = [];
	const input = element as HTMLInputElement;
	if (role === "heading") {
		const level =
			element.getAttribute("aria-level") ??
			(/^h([1-6])$/.exec(element.localName)?.[1] || undefined);
		if (level) out.push(`level=${level}`);
	}
	const checked = element.getAttribute("aria-checked");
	if (
		(element.localName === "input" &&
			(input.type === "checkbox" || input.type === "radio") &&
			input.checked) ||
		checked === "true"
	)
		out.push("checked");
	else if (checked === "mixed" || input.indeterminate === true)
		out.push("checked=mixed");
	if (
		input.disabled === true ||
		element.getAttribute("aria-disabled") === "true"
	)
		out.push("disabled");
	const expanded = element.getAttribute("aria-expanded");
	if (expanded) out.push(`expanded=${expanded}`);
	if (element.getAttribute("aria-selected") === "true") out.push("selected");
	const pressed = element.getAttribute("aria-pressed");
	if (pressed === "true" || pressed === "mixed")
		out.push(pressed === "true" ? "pressed" : "pressed=mixed");
	return out;
}

class Walker {
	readonly #refs: Refs;
	readonly #options: OutlineOptions;
	interactive = 0;
	elements = 0;

	constructor(refs: Refs, options: OutlineOptions) {
		this.#refs = refs;
		this.#options = options;
	}

	/** The nodes of `parent`'s children; `textShows`: its own text is visible. */
	children(parent: Element, textShows: boolean): OutlineNode[] {
		const out: OutlineNode[] = [];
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
		if (SKIP.has(tag)) return [];
		this.elements++;
		const visibility = seen(element, this.#options);
		if (visibility === "skip") return [];
		if (visibility === "children") return this.children(element, false);
		if (tag === "iframe" || tag === "frame")
			return this.frame(element as HTMLIFrameElement);
		if (tag === "svg") return this.svg(element);
		const view = element.ownerDocument.defaultView;
		const style = view ? view.getComputedStyle(element) : undefined;
		const role = roleOf(element, style);
		if (
			GENERIC.has(role) ||
			(NAMED_ONLY.has(role) &&
				!element.hasAttribute("aria-label") &&
				!element.hasAttribute("aria-labelledby"))
		) {
			const children = this.children(element, true);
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

	node(element: Element, role: string): OutlineNode {
		const full = fullName(element, role);
		const name = cut(full, MAX_NAME);
		let line = role;
		if (name) {
			// The whole name: a cut one ends in part of a word.
			const label = !visibleWords(element).includes(normalize(full));
			line += `${label ? " (label)" : ""} ${quote(name)}`;
		}
		const states = marks(element, role);
		if (INTERACTIVE.has(role)) {
			this.interactive++;
			states.push(`ref=${this.#refs.refFor(element, role, name)}`);
		}
		for (const mark of states) line += ` [${mark}]`;
		const value = fieldValue(element, role);
		if (element.localName === "select") {
			const options = [...(element as HTMLSelectElement).options]
				.slice(0, MAX_OPTIONS)
				.map(
					(o): OutlineNode => ({
						line: `option ${quote(cut(collapse(o.label || o.text), MAX_NAME))}${o.selected ? " [selected]" : ""}`,
						children: [],
					}),
				);
			return { line, children: options };
		}
		if (value !== undefined)
			return {
				line: `${line}: ${value === "(hidden)" ? value : quote(value)}`,
				children: [],
			};
		if (LEAF.has(role)) return { line, children: [] };
		const children = this.children(element, true);
		// Children that are only the name's text add nothing.
		if (
			children.every((c) => !("line" in c)) &&
			normalize(name).includes(
				normalize(children.map((c) => ("text" in c ? c.text : " ")).join("")),
			)
		)
			return { line, children: [] };
		return { line, children };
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
			const children = this.children(document.body, true);
			return [{ line: `frame${name ? ` ${quote(name)}` : ""}`, children }];
		}
		let origin = "";
		try {
			origin = new URL(frame.src, frame.baseURI).origin;
		} catch {
			origin = "";
		}
		return [
			{
				line: `frame of ${origin && origin !== "null" ? origin : "another page"}: cannot be read`,
				children: [],
			},
		];
	}

	svg(svg: Element): OutlineNode[] {
		const name = collapse(
			svg.getAttribute("aria-label") ??
				svg.querySelector(":scope > title")?.textContent ??
				"",
		);
		return name
			? [{ line: `img ${quote(cut(name, MAX_NAME))}`, children: [] }]
			: [];
	}
}

/** Lines of `nodes`, indented; text pieces next to each other joined. */
function serialize(nodes: OutlineNode[], indent: string, out: string[]): void {
	let text = "";
	const flush = () => {
		const line = collapse(text);
		if (line) out.push(`${indent}- text: ${cut(line, MAX_TEXT)}`);
		text = "";
	};
	for (const node of nodes) {
		if ("text" in node) {
			text += node.text;
			continue;
		}
		flush();
		if ("break" in node) continue;
		const onlyText = node.children.every((c) => !("line" in c));
		const inline = onlyText
			? collapse(
					node.children.map((c) => ("text" in c ? c.text : " ")).join(""),
				)
			: "";
		if (node.children.length === 0 || (onlyText && inline === ""))
			out.push(`${indent}- ${node.line}`);
		else if (onlyText)
			out.push(`${indent}- ${node.line}: ${cut(inline, MAX_TEXT)}`);
		else {
			out.push(`${indent}- ${node.line}:`);
			serialize(node.children, `${indent}  `, out);
		}
	}
	flush();
}

export interface Outline {
	outline: string;
	/** Lines left out by the size cap. */
	cut: number;
	interactive: number;
	elements: number;
}

/** The outline of `root` (the document's body, or a reference's element). */
export function outline(
	root: Element,
	refs: Refs,
	options: Partial<OutlineOptions> = {},
): Outline {
	const all = { ...DEFAULTS, ...options };
	refs.prune();
	const walker = new Walker(refs, all);
	const nodes =
		root === root.ownerDocument.body ||
		root === root.ownerDocument.documentElement
			? walker.children(root, true)
			: walker.element(root);
	const lines: string[] = [];
	serialize(nodes, "", lines);
	let size = 0;
	let kept = 0;
	for (const line of lines) {
		if (size + line.length + 1 > all.maxChars) break;
		size += line.length + 1;
		kept++;
	}
	const left = lines.length - kept;
	const text = lines.slice(0, kept).join("\n");
	return {
		outline:
			left > 0
				? `${text}\n(cut: ${left} more elements; call browser_snapshot with ref for a part)`
				: text,
		cut: left,
		interactive: walker.interactive,
		elements: walker.elements,
	};
}
