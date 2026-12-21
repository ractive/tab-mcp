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

/** One line of the change list, and where it is in the page after. */
interface Entry {
	text: string;
	/**
	 * The lines of the page after that the change is in, from the top, the
	 * changed line itself last where it is in the page after (an added or a
	 * changed one): undefined for an unchanged line above changes.
	 */
	at?: Rendered[];
}

/** The deepest line all `entries`' changes are in or are (undefined: the top level). */
function holding(entries: Entry[]): Rendered | undefined {
	let common: Rendered[] | undefined;
	for (const { at } of entries) {
		if (at === undefined) continue;
		if (common === undefined) {
			common = at;
			continue;
		}
		let same = 0;
		while (
			same < common.length &&
			same < at.length &&
			common[same] === at[same]
		)
			same++;
		common = common.slice(0, same);
		if (common.length === 0) return undefined;
	}
	return common?.at(-1);
}

/** Whether `lines`, written as the outline writes them, fit in `max` characters. */
function fits(lines: Rendered[], max: number): boolean {
	let left = max + 1;
	const walk = (line: Rendered, depth: number): boolean => {
		left -= 2 * depth + 3 + line.line.length + 1;
		return left >= 0 && line.children.every((child) => walk(child, depth + 1));
	};
	return lines.every((line) => walk(line, 0));
}

/** What `changes` answers. */
export type Changes =
	/** Every change ("Nothing changed." when there are none). */
	| { kind: "list"; text: string }
	/** Too many to list: the smallest part of the page they are all in, as it is now. */
	| { kind: "part"; text: string }
	/** Too many to list, the part they are in too long: the first ones, and where the rest are. */
	| { kind: "cut"; text: string };

export interface ChangesOptions {
	/** The list at most this long (characters). */
	max: number;
	/** The part's outline at most this long (at least `max`); past it, the cut list. */
	part: number;
	/**
	 * A reference for a line (its own, or one for reading it with
	 * browser_snapshot's ref): the cut list's pointer to the rest, and the
	 * part's first line.
	 */
	refOf?: (line: Rendered) => string | undefined;
}

/**
 * The changes from `before` to `after`: all of them in at most `max`
 * characters; else the smallest part of the page that holds them all, as
 * it is now, in at most `part`; else the first changes in at most `max`,
 * with how many more there are and the reference of the part they are in.
 * Undefined when nothing at the top level stayed (another page, as good as
 * new: its outline says more), when the rest are all over a page that
 * fits in `part` (the page in one answer), or when the lines are too
 * different to compare.
 */
export function changes(
	before: Rendered[],
	after: Rendered[],
	options: ChangesOptions,
): Changes | undefined {
	const { max, part, refOf } = options;
	const out: Entry[] = [];
	const budget = { pairs: 0 };
	/** The lines of the page after that the lines compared now are in. */
	const path: Rendered[] = [];
	const insert = (at: number, entry: Entry) => out.splice(at, 0, entry);
	const push = (entry: Entry) => out.push(entry);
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
	const all = (line: Rendered, pad: string, above: Rendered[]) => {
		const at = [...above, line];
		push({
			text: `+ ${pad}${line.line}${line.children.length > 0 ? ":" : ""}`,
			at,
		});
		for (const child of line.children) all(child, `${pad}  `, at);
	};
	/** Whether a line at the top level stayed as it was. */
	let kept = false;
	const compare = (old: Rendered[], now: Rendered[], pad: string) => {
		const wasKinds = kinds(old);
		const isKinds = kinds(now);
		for (const step of align(old, now, budget)) {
			if (step.kind === "removed")
				push({ text: `- ${pad}${told(step.before, wasKinds)}`, at: [...path] });
			else if (step.kind === "added") all(step.after, pad, path);
			else {
				const { before: was, after: is } = step;
				if (path.length === 0 && was.line === is.line) kept = true;
				const at = out.length;
				path.push(is);
				compare(was.children, is.children, `${pad}  `);
				path.pop();
				const below = out.length > at ? ":" : "";
				if (was.line !== is.line)
					insert(at, { text: `~ ${pad}${is.line}${below}`, at: [...path, is] });
				else if (below) insert(at, { text: `  ${pad}${told(is, isKinds)}:` });
			}
		}
	};
	try {
		compare(before, after, "");
	} catch (error) {
		if (error instanceof TooMuch) return undefined;
		throw error;
	}
	if (out.length === 0) return { kind: "list", text: "Nothing changed." };
	const size = (entries: Entry[]) =>
		entries.reduce((sum, entry) => sum + entry.text.length + 1, 0) - 1;
	if (size(out) <= max)
		return { kind: "list", text: out.map((entry) => entry.text).join("\n") };
	if (!kept) return undefined;
	const inside = holding(out);
	if (inside !== undefined) {
		const lines: string[] = [];
		// Its first line with a reference to read it again, if it has none.
		let room = part - " [e9999999]".length + 1;
		/** Its lines while they fit; false once they do not. */
		const write = (line: Rendered, pad: string): boolean => {
			const text = `${pad}- ${line.line}${line.children.length > 0 ? ":" : ""}`;
			room -= text.length + 1;
			if (room < 0) return false;
			lines.push(text);
			return line.children.every((child) => write(child, `${pad}  `));
		};
		if (write(inside, "")) {
			const ref = inside.ref === undefined ? refOf?.(inside) : undefined;
			if (ref !== undefined)
				lines[0] = `- ${inside.line} [${ref}]${inside.children.length > 0 ? ":" : ""}`;
			return { kind: "part", text: lines.join("\n") };
		}
	}
	// The first changes, and the reference of the part the rest are in.
	const note = (left: number, ref: string | undefined) =>
		`(cut: ${left} more changed ${left === 1 ? "line" : "lines"}; call browser_snapshot ${ref === undefined ? "for the rest of the page (with find for a part of it)" : `with ref=${ref} for the part they are in`})`;
	const changed = (entries: Entry[]) =>
		entries.filter((entry) => entry.at !== undefined).length;
	// Room for the note as it will read (the count has at most as many digits).
	const room =
		max -
		Math.max(
			note(changed(out), "e9999999").length,
			note(changed(out), undefined).length,
		) -
		1;
	let taken = 0;
	let used = 0;
	for (const entry of out) {
		if (used + entry.text.length + 1 > room) break;
		used += entry.text.length + 1;
		taken++;
	}
	// An unchanged line with none of its changes after it says nothing.
	while (taken > 0 && (out[taken - 1] as Entry).at === undefined) taken--;
	const rest = out.slice(taken);
	const where = holding(rest);
	// The rest all over a small page: the page itself, in one answer, rather
	// than the first changes and a second call for all of it.
	if (where === undefined && fits(after, part)) return undefined;
	return {
		kind: "cut",
		text: [
			...out.slice(0, taken).map((entry) => entry.text),
			note(changed(rest), where && (where.ref ?? refOf?.(where))),
		].join("\n"),
	};
}
