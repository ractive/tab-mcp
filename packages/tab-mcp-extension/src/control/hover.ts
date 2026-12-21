/**
 * Controls the page shows only while the pointer is over their row
 * (iteration 57, after the benchmark: TodoMVC's delete button is
 * `display: none` until `li:hover`, so the outline had no ref for it and
 * no run could delete a todo). Mail lists, tables and kanban cards do the
 * same. The extension has no `debugger`, so it cannot hover; it reads the
 * page's style rules instead: an element hidden by `display`,
 * `visibility` or `opacity` that a rule with `:hover` or `:focus-within`
 * shows (the rule's selector, with those taken out, matches it) is shown
 * while its row is. Its controls get `[hover]` in the outline, and a click
 * reaches them while hidden (the click's events go to the element, as for
 * any click; React and the like listen at the root).
 *
 * Rules of a stylesheet from another site cannot be read. Where a page has
 * one and no rule that can be read says, a hidden button or link (up to 5 of
 * them, nothing else) in a list item, row or article counts as shown on
 * hover. Never what the page hid itself: the `hidden` attribute,
 * `aria-hidden`, an inline style.
 */

import { closestFlat, flatParentElement } from "./flat.ts";

/** A property that hides an element and a rule can show it by. */
export type Reveal = "display" | "visibility" | "opacity";

interface RevealRule {
	/** The selector with `:hover` and `:focus-within` taken out. */
	selector: string;
	reveals: Reveal[];
}

interface RootRules {
	/** By the key of the selector's last part: `.class`, `#id`, a tag, or "*". */
	byKey: Map<string, RevealRule[]>;
	/** A stylesheet whose rules cannot be read (another site's). */
	unreadable: boolean;
	count: number;
}

/** At most this many rules are kept per document or shadow root. */
const MAX_RULES = 2_000;
/** `@import` is followed this deep. */
const MAX_IMPORT_DEPTH = 4;

const DYNAMIC = /:(?:hover|focus-within)(?![\w-])/g;
const HAS_DYNAMIC = /:(?:hover|focus-within)(?![\w-])/;

/** An element a hidden part must hold to matter: something one acts on. */
const CONTROL =
	"a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=option], [onclick], [tabindex]:not([tabindex='-1'])";
/** What the guess takes (styles not readable): buttons and links only. */
const GUESSED = "button, a[href], [role=button], [role=link], [role=menuitem]";
/** The guess's rows. */
const ITEM =
	"li, tr, article, [role=listitem], [role=row], [role=article], [role=gridcell], [role=option], [role=treeitem]";
/** The guess takes a part with at most this many buttons and links. */
const MAX_GUESSED = 5;
/** Classes that hide for good, not until hover: never guessed. */
const HIDER =
	/^(?:d-none|hidden|invisible|sr-only|visually-hidden|is-hidden|hide)$/;

/** The selectors of a list, split at its top-level commas. */
export function splitSelectors(text: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let quote = "";
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quote) {
			if (c === "\\") i++;
			else if (c === quote) quote = "";
			continue;
		}
		if (c === '"' || c === "'") quote = c;
		else if (c === "\\") i++;
		else if (c === "(" || c === "[") depth++;
		else if (c === ")" || c === "]") depth--;
		else if (c === "," && depth === 0) {
			out.push(text.slice(start, i));
			start = i + 1;
		}
	}
	out.push(text.slice(start));
	return out.map((s) => s.trim()).filter((s) => s !== "");
}

/**
 * The key of a selector's last compound part, which an element must have
 * to match: its first id, class or tag; "*" when it has none of these.
 */
function keyOf(selector: string): string {
	let depth = 0;
	let start = 0;
	for (let i = 0; i < selector.length; i++) {
		const c = selector[i];
		if (c === "\\") i++;
		else if (c === "(" || c === "[") depth++;
		else if (c === ")" || c === "]") depth--;
		else if (depth === 0 && /[\s>+~]/.test(c ?? "")) start = i + 1;
	}
	// Only what is outside brackets and parentheses (`:not(.x)` names no
	// key), escapes kept with the character they escape.
	let plain = "";
	depth = 0;
	for (let i = start; i < selector.length; i++) {
		const c = selector[i] as string;
		if (c === "\\") {
			if (depth === 0) plain += selector.slice(i, i + 2);
			i++;
		} else if (c === "(" || c === "[") depth++;
		else if (c === ")" || c === "]") depth--;
		else if (depth === 0) plain += c;
	}
	// An identifier with CSS escapes, as Tailwind writes `.group-hover\:block`.
	const IDENT = String.raw`((?:[\w-]|\\[0-9a-fA-F]{1,6} ?|\\[^0-9a-fA-F])+)`;
	const id = new RegExp(`#${IDENT}`).exec(plain)?.[1];
	if (id) return `#${unescapeIdent(id)}`;
	const cls = new RegExp(`\\.${IDENT}`).exec(plain)?.[1];
	if (cls) return `.${unescapeIdent(cls)}`;
	const tag = /^([a-zA-Z][\w-]*)/.exec(plain)?.[1];
	return tag ? tag.toLowerCase() : "*";
}

/** A CSS identifier with its escapes resolved: `group-hover\:block` → `group-hover:block`. */
export function unescapeIdent(text: string): string {
	return text.replace(/\\([0-9a-fA-F]{1,6}) ?|\\(.)/g, (_, hex, char) =>
		hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : char,
	);
}

/** The properties a rule's declarations show an element by. */
function revealsOf(style: CSSStyleDeclaration): Reveal[] {
	const out: Reveal[] = [];
	const display = style.getPropertyValue("display").trim();
	if (display !== "" && display !== "none") out.push("display");
	if (style.getPropertyValue("visibility").trim() === "visible")
		out.push("visibility");
	const opacity = Number.parseFloat(style.getPropertyValue("opacity"));
	if (opacity > 0) out.push("opacity");
	return out;
}

function mediaMatches(view: Window, media: string | undefined): boolean {
	if (!media || media.trim() === "" || media.trim() === "all") return true;
	try {
		return view.matchMedia(media).matches;
	} catch {
		return true;
	}
}

type Rule = CSSRule & {
	selectorText?: string;
	style?: CSSStyleDeclaration;
	styleSheet?: CSSStyleSheet | null;
	media?: MediaList;
	cssRules?: CSSRuleList;
};

function collectSheets(
	sheets: Iterable<CSSStyleSheet>,
	view: Window,
	out: RootRules,
	depth: number,
): void {
	for (const sheet of sheets) {
		if (out.count >= MAX_RULES) return;
		if (sheet.disabled || !mediaMatches(view, sheet.media?.mediaText)) continue;
		let rules: CSSRuleList;
		try {
			rules = sheet.cssRules;
		} catch {
			out.unreadable = true;
			continue;
		}
		collectRules(rules, view, out, depth);
	}
}

function collectRules(
	rules: CSSRuleList,
	view: Window,
	out: RootRules,
	depth: number,
): void {
	for (const rule of Array.from(rules) as Rule[]) {
		if (out.count >= MAX_RULES) return;
		if (typeof rule.selectorText === "string" && rule.style) {
			// A style rule (nested rules in it are not read).
			const text = rule.selectorText;
			if (!HAS_DYNAMIC.test(text)) continue;
			const reveals = revealsOf(rule.style);
			if (reveals.length === 0) continue;
			for (const one of splitSelectors(text)) {
				if (!HAS_DYNAMIC.test(one)) continue;
				const selector = one.replace(DYNAMIC, ":is(*)");
				const key = keyOf(selector);
				const list = out.byKey.get(key) ?? [];
				list.push({ selector, reveals });
				out.byKey.set(key, list);
				out.count++;
			}
			continue;
		}
		if ("styleSheet" in rule) {
			// @import: its sheet, as deep as `MAX_IMPORT_DEPTH`.
			const sheet = rule.styleSheet;
			if (
				sheet &&
				depth < MAX_IMPORT_DEPTH &&
				mediaMatches(view, rule.media?.mediaText)
			)
				collectSheets([sheet], view, out, depth + 1);
			else if (!sheet) out.unreadable = true;
			continue;
		}
		if (rule.media && !mediaMatches(view, rule.media.mediaText)) continue;
		if (rule.cssRules) collectRules(rule.cssRules, view, out, depth);
	}
}

/** Whether a computed `visibility` hides. */
export const hidesVisibility = (value: string) =>
	value === "hidden" || value === "collapse";

/**
 * What hides `element` itself: `display: none`, `opacity: 0`, and
 * `visibility: hidden` where its parent's is not (else it inherits it).
 */
export function hiddenBy(
	element: Element,
	style: CSSStyleDeclaration,
): Reveal[] {
	const out: Reveal[] = [];
	if (style.display === "none") out.push("display");
	if (hidesVisibility(style.visibility)) {
		const parent = flatParentElement(element);
		const view = element.ownerDocument.defaultView;
		if (
			!parent ||
			!view ||
			!hidesVisibility(view.getComputedStyle(parent).visibility)
		)
			out.push("visibility");
	}
	if (style.opacity !== "" && Number.parseFloat(style.opacity) === 0)
		out.push("opacity");
	return out;
}

const INLINE: Record<Reveal, (style: CSSStyleDeclaration) => boolean> = {
	display: (s) => s.getPropertyValue("display").trim() === "none",
	visibility: (s) => hidesVisibility(s.getPropertyValue("visibility").trim()),
	opacity: (s) => {
		const value = s.getPropertyValue("opacity").trim();
		return value !== "" && Number.parseFloat(value) === 0;
	},
};

/** The rules of a page that show hidden elements on hover, read once per walk or step. */
export class HoverRules {
	readonly #roots = new Map<Node, RootRules>();

	#rulesOf(root: Document | ShadowRoot): RootRules | undefined {
		const known = this.#roots.get(root);
		if (known) return known;
		const document =
			root.nodeType === 9 ? (root as Document) : root.ownerDocument;
		const view = document?.defaultView;
		if (!view) return undefined;
		const rules: RootRules = { byKey: new Map(), unreadable: false, count: 0 };
		const adopted =
			(root as Document & { adoptedStyleSheets?: CSSStyleSheet[] })
				.adoptedStyleSheets ?? [];
		try {
			collectSheets(
				[...Array.from(root.styleSheets), ...adopted],
				view,
				rules,
				0,
			);
		} catch {
			rules.unreadable = true;
		}
		this.#roots.set(root, rules);
		return rules;
	}

	/**
	 * Whether `element`, hidden by `reasons` (`hiddenBy`), is shown while the
	 * pointer is over it or its row: a rule shows it by each of them, or, where
	 * no rule can be read, the guess. Only a part with a control in it counts.
	 */
	reveals(element: Element, reasons: Reveal[]): boolean {
		if (reasons.length === 0) return false;
		const html = element as HTMLElement;
		if (html.hidden === true || element.getAttribute("aria-hidden") === "true")
			return false;
		// What the page hid in the element's own style attribute stays hidden.
		const inline = html.style as CSSStyleDeclaration | undefined;
		if (inline && reasons.some((reason) => INLINE[reason](inline)))
			return false;
		if (!element.matches(CONTROL) && !element.querySelector(CONTROL))
			return false;
		const rules = this.#rulesOf(element.getRootNode() as Document | ShadowRoot);
		if (!rules) return false;
		const shown = new Set<Reveal>();
		const keys = ["*", element.localName];
		if (element.id) keys.push(`#${element.id}`);
		for (const name of Array.from(element.classList)) keys.push(`.${name}`);
		for (const key of keys)
			for (const rule of rules.byKey.get(key) ?? []) {
				if (rule.reveals.every((r) => shown.has(r) || !reasons.includes(r)))
					continue;
				let matches = false;
				try {
					matches = element.matches(rule.selector);
				} catch {
					matches = false;
				}
				if (matches) for (const r of rule.reveals) shown.add(r);
			}
		if (reasons.every((reason) => shown.has(reason))) return true;
		return shown.size === 0 && rules.unreadable && guessed(element);
	}
}

/**
 * Where the page's styles cannot be read: a hidden button or link, or a
 * part with up to 5 of them and no other control, in a list item, row or
 * article whose neighbouring item holds the same part (same tag and
 * classes), hidden too. Not one with a class that hides for good.
 */
function guessed(element: Element): boolean {
	const controls = element.matches(CONTROL)
		? [element]
		: Array.from(element.querySelectorAll(CONTROL));
	if (
		controls.length === 0 ||
		controls.length > MAX_GUESSED ||
		controls.some((c) => !c.matches(GUESSED))
	)
		return false;
	const classes = Array.from(element.classList);
	if (classes.length === 0 || classes.some((name) => HIDER.test(name)))
		return false;
	const parent = flatParentElement(element);
	const item = parent ? closestFlat(parent, ITEM) : null;
	const view = element.ownerDocument.defaultView;
	if (!item || !view) return false;
	const signature = classes.sort().join(" ");
	const same = (other: Element) =>
		other !== element &&
		Array.from(other.classList).sort().join(" ") === signature &&
		hiddenBy(other, view.getComputedStyle(other)).length > 0;
	for (const sibling of [
		item.previousElementSibling,
		item.nextElementSibling,
	]) {
		if (sibling?.localName !== item.localName) continue;
		for (const other of Array.from(sibling.querySelectorAll(element.localName)))
			if (same(other)) return true;
	}
	return false;
}

/**
 * The row of an element shown only on hover: the nearest element around it
 * that shows, above every hidden one between, each of which a hover rule
 * shows (`HoverRules.reveals`). `undefined` where something hides it for
 * good, or nothing does.
 */
export function hoverRow(
	element: Element,
	rules: HoverRules = new HoverRules(),
): Element | undefined {
	const document = element.ownerDocument;
	const view = document.defaultView;
	if (!view) return undefined;
	let row: Element | undefined;
	let hidden = false;
	for (
		let node: Element | null = element;
		node && node !== document.documentElement;
		node = flatParentElement(node)
	) {
		const style = view.getComputedStyle(node);
		const reasons = hiddenBy(node, style);
		if (reasons.length > 0) {
			if (!rules.reveals(node, reasons)) return undefined;
			hidden = true;
			row = undefined;
			// A slot, or another element with no box of its own, is no row to point at.
		} else if (row === undefined && style.display !== "contents") row = node;
		if (node === document.body) break;
	}
	return hidden ? row : undefined;
}
