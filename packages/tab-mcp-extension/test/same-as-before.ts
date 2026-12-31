/**
 * What the faster ways of DEC-260 must agree with, run where the
 * page is (happy-dom, and both browsers through engine-cases.ts): the names
 * of names.ts with the library's, and the lines `linesNamed` finds with
 * those of the page's whole outline.
 */

import { computeAccessibleName } from "dom-accessibility-api";
import { quickName } from "../src/control/names.ts";
import {
	linesNamed,
	type OutlineOptions,
	outlineTree,
	Refs,
	type Rendered,
	sameName,
} from "../src/control/outline.ts";

const flat = (lines: readonly Rendered[]): Rendered[] =>
	lines.flatMap((line) => [line, ...flat(line.children)]);

export interface Compared {
	/** Elements whose name the quick way knew, and all it was asked for. */
	quick: number;
	all: number;
	/** Roles and names looked up, and how many without the whole outline. */
	looked: number;
	found: number;
	/** Where the two differ. */
	different: string[];
}

export function compare(
	document: Document,
	options: Partial<OutlineOptions> = {},
): Compared {
	const out: Compared = {
		quick: 0,
		all: 0,
		looked: 0,
		found: 0,
		different: [],
	};
	const each = (root: Document | ShadowRoot) => {
		for (const element of root.querySelectorAll("*")) {
			out.all++;
			const quick = quickName(element);
			if (quick !== undefined) {
				out.quick++;
				const name = computeAccessibleName(element);
				if (name !== quick)
					out.different.push(
						`<${element.localName}>: ${JSON.stringify(quick)}, the library ${JSON.stringify(name)}`,
					);
			}
			if (element.shadowRoot) each(element.shadowRoot);
		}
	};
	each(document);
	const refs = new Refs();
	const lines = flat(outlineTree(document.body, refs, options).tree);
	const seen = new Set<string>();
	for (const { role, name } of lines) {
		if (!role || !name || seen.has(`${role} ${name}`)) continue;
		seen.add(`${role} ${name}`);
		const quick = linesNamed(document, role, name, refs, options);
		if (quick === undefined) continue;
		out.looked++;
		if (quick.found.length > 0) out.found++;
		const whole = lines.filter(
			(line) => line.role === role && sameName(line.name ?? "", name),
		);
		const which = (all: Rendered[]) =>
			all.map((line) => `${line.ref} ${line.line}`).sort();
		if (which(quick.found).join("\n") !== which(whole).join("\n"))
			out.different.push(
				`${role} ${JSON.stringify(name)}: ${which(quick.found)}, the outline: ${which(whole)}`,
			);
	}
	return out;
}

(globalThis as unknown as { compareNames?: typeof compare }).compareNames =
	compare;
