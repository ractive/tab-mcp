/**
 * What changed in the page during an action (iteration 57, PR 2b): the
 * difference between the outline before the first step and after the
 * last, as the performance plan decided it. Lines are aligned by
 * reference, other lines by their text; added lines (with what is in
 * them) are marked `+`, removed ones `-` (only their first line), changed
 * ones `~` with their new text, each under the unchanged lines it is in.
 * Nothing is remembered between calls: both outlines are taken in one.
 */

import type { Rendered } from "./outline.ts";

/** Lines of one parent compared at most this many pairs at once (beyond: too different). */
const MAX_PAIRS = 1_000_000;

/** What a line is, for pairing a removed line with an added one in its place. */
const kindOf = (line: Rendered): string =>
	line.role ?? line.line.split(/[ :]/, 1)[0] ?? "";

/** A line's identity: its reference, else its text. */
const keyOf = (line: Rendered): string =>
	line.ref === undefined ? `t${line.line}` : `r${line.ref}`;

type Step =
	| { kind: "same"; before: Rendered; after: Rendered }
	| { kind: "added"; after: Rendered }
	| { kind: "removed"; before: Rendered };

class TooMuch extends Error {}

/**
 * The lines of one parent before and after, in order: the longest run of
 * lines with the same identity kept, and in each gap between them a
 * removed line paired with an added one of the same kind (a changed line).
 */
function align(before: Rendered[], after: Rendered[]): Step[] {
	const a = before.map(keyOf);
	const b = after.map(keyOf);
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let endA = a.length;
	let endB = b.length;
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
		endA--;
		endB--;
	}
	const n = endA - start;
	const m = endB - start;
	if (n * m > MAX_PAIRS) throw new TooMuch();
	// The longest common run of identities in the middle, from the end.
	const width = m + 1;
	const table = new Uint32Array((n + 1) * width);
	for (let i = n - 1; i >= 0; i--)
		for (let j = m - 1; j >= 0; j--)
			table[i * width + j] =
				a[start + i] === b[start + j]
					? (table[(i + 1) * width + j + 1] as number) + 1
					: Math.max(
							table[(i + 1) * width + j] as number,
							table[i * width + j + 1] as number,
						);
	const steps: Step[] = [];
	for (let k = 0; k < start; k++)
		steps.push({
			kind: "same",
			before: before[k] as Rendered,
			after: after[k] as Rendered,
		});
	let removed: Rendered[] = [];
	let added: Rendered[] = [];
	const gap = () => {
		// A removed line and an added one of the same kind: one changed line.
		const left = [...removed];
		const paired: Step[] = added.map((line) => {
			const index = left.findIndex((old) => kindOf(old) === kindOf(line));
			if (index < 0) return { kind: "added", after: line };
			const [old] = left.splice(index, 1);
			return { kind: "same", before: old as Rendered, after: line };
		});
		for (const old of left) steps.push({ kind: "removed", before: old });
		steps.push(...paired);
		removed = [];
		added = [];
	};
	let i = 0;
	let j = 0;
	while (i < n || j < m) {
		if (i < n && j < m && a[start + i] === b[start + j]) {
			gap();
			steps.push({
				kind: "same",
				before: before[start + i] as Rendered,
				after: after[start + j] as Rendered,
			});
			i++;
			j++;
		} else if (
			j >= m ||
			(i < n &&
				(table[(i + 1) * width + j] as number) >=
					(table[i * width + j + 1] as number))
		) {
			removed.push(before[start + i] as Rendered);
			i++;
		} else {
			added.push(after[start + j] as Rendered);
			j++;
		}
	}
	gap();
	for (let k = 0; k < a.length - endA; k++)
		steps.push({
			kind: "same",
			before: before[endA + k] as Rendered,
			after: after[endB + k] as Rendered,
		});
	return steps;
}

/**
 * The changes from `before` to `after` in at most `max` characters:
 * "Nothing changed." when there are none, undefined when they do not fit
 * (or the lines are too different to compare).
 */
export function changes(
	before: Rendered[],
	after: Rendered[],
	max: number,
): string | undefined {
	const out: string[] = [];
	let size = 0;
	const push = (line: string) => {
		size += line.length + 1;
		if (size > max + 1) throw new TooMuch();
		out.push(line);
	};
	const colon = (line: Rendered) => (line.children.length > 0 ? ":" : "");
	const all = (line: Rendered, pad: string) => {
		push(`+ ${pad}${line.line}${colon(line)}`);
		for (const child of line.children) all(child, `${pad}  `);
	};
	const compare = (old: Rendered[], now: Rendered[], pad: string) => {
		for (const step of align(old, now)) {
			if (step.kind === "removed") push(`- ${pad}${step.before.line}`);
			else if (step.kind === "added") all(step.after, pad);
			else {
				const { before: was, after: is } = step;
				const at = out.length;
				compare(was.children, is.children, `${pad}  `);
				if (was.line !== is.line)
					out.splice(at, 0, `~ ${pad}${is.line}${colon(is)}`);
				else if (out.length > at) out.splice(at, 0, `  ${pad}${is.line}:`);
				else continue;
				size += (out[at] as string).length + 1;
				if (size > max + 1) throw new TooMuch();
			}
		}
	};
	try {
		compare(before, after, "");
	} catch (error) {
		if (error instanceof TooMuch) return undefined;
		throw error;
	}
	return out.length === 0 ? "Nothing changed." : out.join("\n");
}
