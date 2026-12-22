/**
 * A tool row's "Details" (owner, 2026-11-30): a button with an "i" alone at
 * the row's end, named "Details: <tool>" with a tooltip, as the Copy buttons
 * are (an icon alone needs the words somewhere, DEC-230), and the block it
 * opens under the row: the page's description of the tool and what the tool
 * takes, a field each with its type, whether it is needed and the page's
 * description of it; the fields of an object, or of a list's objects, indented
 * under it. The texts are the page's, made safe by the worker
 * (`worker/tool-details.ts`), and go in through `textContent` only.
 */

import type { ToolDetails, ToolField } from "../protocol.ts";

const SVG = "http://www.w3.org/2000/svg";

/** The button's tooltip; its name adds the tool. */
export const DETAILS = "Details";

/**
 * The "Details" button of tool `name` (`label`: its title, else its name),
 * closed; `setDetails` opens and closes its row.
 */
export function detailsButton(
	doc: Document,
	name: string,
	label: string,
): HTMLButtonElement {
	const button = doc.createElement("button");
	button.type = "button";
	button.className = "info";
	button.dataset["details"] = name;
	button.setAttribute("aria-label", `${DETAILS}: ${label}`);
	button.title = DETAILS;
	button.setAttribute("aria-expanded", "false");
	const svg = doc.createElementNS(SVG, "svg");
	svg.setAttribute("class", "info-icon");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("width", "16");
	svg.setAttribute("height", "16");
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("focusable", "false");
	for (const d of [
		"M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z",
		"M12 11v6",
		"M12 7.5v.01",
	]) {
		const path = doc.createElementNS(SVG, "path");
		path.setAttribute("d", d);
		svg.append(path);
	}
	button.append(svg);
	return button;
}

function line(doc: Document, className: string, text: string): HTMLElement {
	const p = doc.createElement("p");
	p.className = className;
	p.textContent = text;
	return p;
}

function fieldItem(doc: Document, field: ToolField): HTMLElement {
	const li = doc.createElement("li");
	const name = doc.createElement("code");
	name.textContent = field.name;
	const kind = doc.createElement("span");
	kind.className = "muted";
	kind.textContent = ` ${field.type} · ${field.required ? "required" : "optional"}`;
	li.append(name, kind);
	if (field.description !== "") {
		const text = doc.createElement("span");
		text.className = "field-text";
		text.textContent = field.description;
		li.append(text);
	}
	if (field.fields !== undefined) li.append(fieldList(doc, field.fields, true));
	return li;
}

/** A list of fields; `under`: those of an object, indented under its field. */
function fieldList(
	doc: Document,
	fields: readonly ToolField[],
	under: boolean,
): HTMLElement {
	const list = doc.createElement("ul");
	list.className = under ? "tool-fields tool-subfields" : "tool-fields";
	list.append(...fields.map((field) => fieldItem(doc, field)));
	return list;
}

/** The tool takes input that has no named fields to list. */
export const UNLISTED_INPUT = "Takes input that tab-mcp cannot list here.";
/** What the block says while the worker's answer is on its way. */
export const LOADING = "Loading…";
/** The worker has no details: the page dropped the tool, or the tab changed. */
export const NO_DETAILS = "No details: the page no longer offers this tool.";

/**
 * The block under the row: `details` as the worker sent them, `undefined`
 * while they are on their way, `null` when it has none.
 */
export function detailsBlock(
	doc: Document,
	id: string,
	details: ToolDetails | null | undefined,
): HTMLElement {
	const block = doc.createElement("div");
	block.className = "tool-details";
	block.id = id;
	if (details === undefined || details === null) {
		block.append(
			line(doc, "muted small", details === null ? NO_DETAILS : LOADING),
		);
		return block;
	}
	block.append(
		details.description === ""
			? line(doc, "muted small", "The page gives no description.")
			: line(doc, "tool-description", details.description),
	);
	const input = details.input;
	if (input === undefined) return block;
	if (input.length === 0) {
		block.append(
			line(
				doc,
				"muted small",
				details.unlisted ? UNLISTED_INPUT : "Takes no input.",
			),
		);
		return block;
	}
	block.append(line(doc, "tool-input", "Input"));
	block.append(fieldList(doc, input, false));
	if (details.more !== undefined)
		block.append(line(doc, "muted small", `And ${details.more} more.`));
	return block;
}

/**
 * Opens (`block` given) or closes the row `li` of `button`, in place: no
 * other row, and nothing else of this one, is made anew.
 */
export function setDetails(
	li: HTMLElement,
	button: HTMLElement,
	block: HTMLElement | undefined,
): void {
	li.querySelector(":scope > .tool-details")?.remove();
	button.setAttribute("aria-expanded", String(block !== undefined));
	if (block === undefined) {
		button.removeAttribute("aria-controls");
		return;
	}
	button.setAttribute("aria-controls", block.id);
	li.append(block);
}
