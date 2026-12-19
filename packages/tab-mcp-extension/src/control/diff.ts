/**
 * What changed in the page during an action (iteration 57, PR 2b): the
 * difference between the outline before the first step and after the
 * last, as the performance plan decided it. Lines are aligned by
 * reference, other lines by their text (a line with lines below it also
 * by the first reference or text in them, so a list's items are told
 * apart); added lines (with what is in them) are marked `+`, removed ones
 * `-` (only their first line), changed ones `~` with their new text, each
 * under the unchanged lines it is in. A line with no name among others of
 * its kind (`row`, `listitem`) is followed by its first named line
 * (`row — cell "Order 3"`). Nothing is remembered between calls: both
 * outlines are taken in one.
 */

import type { Rendered } from "./outline.ts";

/** Lines of one parent compared pair by pair up to this many pairs; beyond, by their unique lines. */
const MAX_PAIRS = 1_000_000;
/** Pairs compared in one difference at most (beyond: too different to say). */
const MAX_TOTAL = 4_000_000;

/** What a line is, for pairing a removed line with an added one in its place. */
const kindOf = (line: Rendered): string =>
	line.role ?? line.line.split(/[ :]/, 1)[0] ?? "";

/** A line with no name, value or text of its own (`row:`, `listitem:`). */
const nameless = (line: Rendered): boolean =>
	line.ref === undefined && line.words.trim() === "";

/** The first line below `line` with a reference or words of its own. */
function firstNamed(line: Rendered): Rendered | undefined {
	for (const child of line.children) {
		if (!nameless(child)) return child;
		const deeper = firstNamed(child);
		if (deeper) return deeper;
	}
	return undefined;
}

/**
 * A line's identity: its reference; else its text, and for a line with
 * lines below it (`listitem:`, `row:`), the first named line in them.
 */
function keyOf(line: Rendered): string {
	if (line.ref !== undefined) return `r${line.ref}`;
	if (line.children.length === 0) return `t${line.line}`;
	const first = firstNamed(line);
	const below =
		first === undefined
			? ""
			: first.ref !== undefined
				? `r${first.ref}`
				: `t${first.line}`;
	return `t${line.line}\u0000${below}`;
}

type Step =
	| { kind: "same"; before: Rendered; after: Rendered }
	| { kind: "added"; after: Rendered }
	| { kind: "removed"; before: Rendered };

class TooMuch extends Error {}

/**
 * Pairs `[i, j]` of lines whose identity is once in `a` and once in `b`,
 * the longest run of them in order in both (patience sorting).
 */
function uniqueRun(a: string[], b: string[]): [number, number][] {
	const count = new Map<string, number>();
	for (const key of a) count.set(key, (count.get(key) ?? 0) + 1);
	const inB = new Map<string, number>();
	for (const [j, key] of b.entries())
		inB.set(key, inB.has(key) || count.get(key) !== 1 ? -1 : j);
	const pairs: [number, number][] = [];
	for (const [i, key] of a.entries()) {
		const j = inB.get(key);
		if (j !== undefined && j >= 0) pairs.push([i, j]);
	}
	// The longest increasing run of j: tails[k] ends the best run of k + 1.
	const tails: number[] = [];
	const back: number[] = [];
	for (const [p, [, j]] of pairs.entries()) {
		let low = 0;
		let high = tails.length;
		while (low < high) {
			const mid = (low + high) >> 1;
			if ((pairs[tails[mid] as number] as [number, number])[1] < j)
				low = mid + 1;
			else high = mid;
		}
		back[p] = low > 0 ? (tails[low - 1] as number) : -1;
		tails[low] = p;
	}
	const run: [number, number][] = [];
	for (let p = tails.at(-1) ?? -1; p >= 0; p = back[p] as number)
		run.push(pairs[p] as [number, number]);
	return run.reverse();
}

/**
 * The lines of one parent before and after, in order: the longest run of
 * lines with the same identity kept (in a very long list, of the lines
 * there once), and in each gap between them a removed line paired with an
 * added one of the same kind (a changed line).
 */
function align(
	before: Rendered[],
	after: Rendered[],
	budget: { pairs: number },
): Step[] {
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
	/** Lines i of a and j of b (in the middle) are the same; the ones before them a gap. */
	let i = 0;
	let j = 0;
	const sameAt = (toI: number, toJ: number) => {
		for (; i < toI; i++) removed.push(before[start + i] as Rendered);
		for (; j < toJ; j++) added.push(after[start + j] as Rendered);
		gap();
		steps.push({
			kind: "same",
			before: before[start + i] as Rendered,
			after: after[start + j] as Rendered,
		});
		i++;
		j++;
	};
	if (n * m > MAX_PAIRS) {
		budget.pairs += n + m;
		for (const [toI, toJ] of uniqueRun(
			a.slice(start, endA),
			b.slice(start, endB),
		))
			sameAt(toI, toJ);
	} else {
		budget.pairs += n * m;
		if (budget.pairs > MAX_TOTAL) throw new TooMuch();
		// The longest common run of identities in the middle, from the end.
		const width = m + 1;
		const table = new Uint32Array((n + 1) * width);
		for (let x = n - 1; x >= 0; x--)
			for (let y = m - 1; y >= 0; y--)
				table[x * width + y] =
					a[start + x] === b[start + y]
						? (table[(x + 1) * width + y + 1] as number) + 1
						: Math.max(
								table[(x + 1) * width + y] as number,
								table[x * width + y + 1] as number,
							);
		let x = 0;
		let y = 0;
		while (x < n && y < m) {
			if (a[start + x] === b[start + y]) {
				sameAt(x, y);
				x++;
				y++;
			} else if (
				(table[(x + 1) * width + y] as number) >=
				(table[x * width + y + 1] as number)
			)
				x++;
			else y++;
		}
	}
	for (; i < n; i++) removed.push(before[start + i] as Rendered);
	for (; j < m; j++) added.push(after[start + j] as Rendered);
	gap();
	if (budget.pairs > MAX_TOTAL) throw new TooMuch();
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
	const budget = { pairs: 0 };
	let size = 0;
	const insert = (at: number, line: string) => {
		size += line.length + 1;
		if (size > max + 1) throw new TooMuch();
		out.splice(at, 0, line);
	};
	const push = (line: string) => insert(out.length, line);
	/** How many lines of each kind `lines` has, for the lines that need a hint. */
	const kinds = (lines: Rendered[]) => {
		const counts = new Map<string, number>();
		for (const line of lines)
			counts.set(kindOf(line), (counts.get(kindOf(line)) ?? 0) + 1);
		return counts;
	};
	/** A nameless line among others of its kind says which one it is. */
	const told = (line: Rendered, counts: Map<string, number>) => {
		if (!nameless(line) || (counts.get(kindOf(line)) ?? 0) < 2)
			return line.line;
		const first = firstNamed(line);
		return first ? `${line.line} — ${first.line}` : line.line;
	};
	const all = (line: Rendered, pad: string) => {
		push(`+ ${pad}${line.line}${line.children.length > 0 ? ":" : ""}`);
		for (const child of line.children) all(child, `${pad}  `);
	};
	const compare = (old: Rendered[], now: Rendered[], pad: string) => {
		const wasKinds = kinds(old);
		const isKinds = kinds(now);
		for (const step of align(old, now, budget)) {
			if (step.kind === "removed")
				push(`- ${pad}${told(step.before, wasKinds)}`);
			else if (step.kind === "added") all(step.after, pad);
			else {
				const { before: was, after: is } = step;
				const at = out.length;
				compare(was.children, is.children, `${pad}  `);
				const below = out.length > at ? ":" : "";
				if (was.line !== is.line) insert(at, `~ ${pad}${is.line}${below}`);
				else if (below) insert(at, `  ${pad}${told(is, isKinds)}:`);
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
