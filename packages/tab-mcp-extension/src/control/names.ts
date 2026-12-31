/**
 * The accessible name of the elements most pages are made of, without
 * `dom-accessibility-api`: half the time of a read in Firefox went into it
 * (99 of 199 ms on a table of 100 rows, 8 of 46 in Chrome), as it asks each
 * node anew for its role, its kind and its labels, also where an element's
 * role takes no name from what is in it (a paragraph, a list, a `div`).
 *
 * The same answer as the library's `computeAccessibleName`, or none
 * (`undefined`: ask the library): it follows the library's steps for what
 * is here and gives up on anything else (a field, `aria-labelledby`,
 * `aria-owns`, a label, a table in a cell, a slot, an SVG with words).
 * `test/control-names.test.ts` and the engine's browser suite compare the two.
 */

import { getRole } from "dom-accessibility-api";
import { hidesVisibility } from "./hover.ts";

/** Elements whose name has rules of their own. */
const OTHER = new Set([
	"area",
	"caption",
	"fieldset",
	"iframe",
	"input",
	"label",
	"legend",
	"meter",
	"object",
	"optgroup",
	"output",
	"progress",
	"select",
	"slot",
	"svg",
	"table",
	"textarea",
]);

/** Roles that take their value for a name inside another element. */
const VALUED = new Set([
	"combobox",
	"listbox",
	"meter",
	"progressbar",
	"scrollbar",
	"slider",
	"spinbutton",
	"textbox",
]);

/** Roles named by what is in them (the library's list). */
const FROM_CONTENT = new Set([
	"button",
	"cell",
	"checkbox",
	"columnheader",
	"gridcell",
	"heading",
	"label",
	"legend",
	"link",
	"menuitem",
	"menuitemcheckbox",
	"menuitemradio",
	"option",
	"radio",
	"row",
	"rowheader",
	"switch",
	"tab",
	"tooltip",
	"treeitem",
]);

/** Roles that have no name, whatever their label says (the library's `prohibitsNaming`). */
const NAMELESS = new Set([
	"caption",
	"code",
	"deletion",
	"emphasis",
	"generic",
	"insertion",
	"none",
	"paragraph",
	"presentation",
	"strong",
	"subscript",
	"superscript",
]);

/** Thrown where the library has to answer; never leaves this file. */
const GIVE_UP = Symbol("give up");

const flat = (text: string) => text.trim().replace(/\s\s+/g, " ");

const referring = (element: Element) =>
	element.hasAttribute("aria-labelledby") || element.hasAttribute("aria-owns");

/** The name of `element`, as the library has it; undefined: not known here. */
export function quickName(element: Element): string | undefined {
	const view = element.ownerDocument.defaultView;
	if (!view) return undefined;
	const role = getRole(element);
	if (role !== null && NAMELESS.has(role)) return "";
	const tag = element.localName;
	if (OTHER.has(tag) || tag === "img" || referring(element)) return undefined;
	const style = view.getComputedStyle(element);
	// Hidden itself: `nameOptions` in outline.ts reads it as shown.
	if (
		style.getPropertyValue("display") === "none" ||
		hidesVisibility(style.getPropertyValue("visibility")) ||
		element.hasAttribute("hidden") ||
		element.getAttribute("aria-hidden") === "true"
	)
		return undefined;
	const label = (element.getAttribute("aria-label") ?? "").trim();
	if (label !== "") return flat(label);
	if (((element as HTMLButtonElement).labels?.length ?? 0) > 0)
		return undefined;
	if (role === "menu") return "";
	if (role !== null && FROM_CONTENT.has(role)) {
		try {
			const words = inside(element, view);
			if (words !== "") return flat(words);
		} catch (error) {
			if (error === GIVE_UP) return undefined;
			throw error;
		}
	}
	return flat(element.getAttribute("title") ?? "");
}

/** The words in `element`, its parts that are no `inline` boxes set apart. */
function inside(element: Element, view: Window): string {
	let words = "";
	for (let node = element.firstChild; node; node = node.nextSibling) {
		if (node.nodeType === 3) words += node.textContent ?? "";
		else if (node.nodeType === 1) {
			const style = view.getComputedStyle(node as Element);
			const display = style.getPropertyValue("display");
			const hidden =
				display === "none" || style.getPropertyValue("visibility") === "hidden";
			const part = hidden ? "" : partOf(node as Element, view);
			words += display === "inline" ? part : ` ${part} `;
		}
	}
	return words.trim();
}

/** What `element`, which its style shows, adds to the name of what it is in. */
function partOf(element: Element, view: Window): string {
	if (
		element.hasAttribute("hidden") ||
		element.getAttribute("aria-hidden") === "true"
	)
		return "";
	if (referring(element)) throw GIVE_UP;
	const tag = element.localName;
	const label = (element.getAttribute("aria-label") ?? "").trim();
	if (tag === "svg" || tag === "img") {
		if (element.hasAttribute("role")) throw GIVE_UP;
		if (label !== "") return label;
		if (tag === "img") {
			const alt = element.getAttribute("alt") ?? "";
			return alt.trim() === "" ? "" : alt;
		}
		if (
			(element.textContent ?? "").trim() !== "" ||
			element.querySelector(
				"foreignObject, [aria-label], [aria-labelledby], [aria-owns], [title]",
			)
		)
			throw GIVE_UP;
		return "";
	}
	if (OTHER.has(tag)) throw GIVE_UP;
	if (((element as HTMLButtonElement).labels?.length ?? 0) > 0) throw GIVE_UP;
	const role = getRole(element);
	if (role !== null && VALUED.has(role)) throw GIVE_UP;
	// A button's own label does not count inside another element.
	if (role !== "button" && label !== "") return label;
	if (role === "menu") return "";
	return inside(element, view);
}
