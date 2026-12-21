/**
 * `browser_act`'s steps and its answer (iteration 57, "browser_act"): the
 * AI app's steps, each naming its kind by its key (`{ "click": "e10" }`),
 * read into the engine's `Step`s, and the outcome of a batch as one text:
 * what ran, each step's notes, the tabs it opened, what was not done and
 * why, the page's own tools when they changed, and what changed in the
 * page (or a new page's outline).
 */

import { hideSecretParameters } from "../control/fields.ts";
import {
	cutText,
	MAX_STEPS,
	MAX_WAIT_SECONDS,
	MAX_WAIT_TEXT,
	type Step,
	type StepResult,
} from "../control/protocol.ts";
import type { ActOutcome } from "./control.ts";
import {
	capped,
	contentLine,
	MAX_HEADER_TITLE,
	MAX_HEADER_URL,
	type OwnTools,
	ownToolsLine,
	pageLine,
} from "./control-tools.ts";
import { tabArgument } from "./targets.ts";

/** A `type` step's text at most. */
export const MAX_TYPE_TEXT = 10_000;
/** A step's `element` (the AI app's words for it) at most. */
export const MAX_ELEMENT = 200;
/** A `select` step's values at most. */
export const MAX_VALUES = 50;
/** A `key` step's key at most ("Control+Shift+ArrowDown"). */
const MAX_KEY = 40;
/** A reference as the schema takes it (the engine checks its form). */
const MAX_REF = 16;

/** The kinds of step, by the key that names each. */
export const KINDS = [
	"click",
	"type",
	"select",
	"key",
	"scroll",
	"wait_for",
] as const;
type Kind = (typeof KINDS)[number];

/** The other keys each kind takes. */
const OPTIONS: Record<Kind, readonly string[]> = {
	click: ["double"],
	type: ["text", "clear", "submit"],
	select: ["values"],
	key: ["in"],
	scroll: ["ref", "pages"],
	wait_for: ["gone", "timeout"],
};

const DIRECTIONS = ["up", "down", "left", "right"] as const;

/** The AI app's steps, read: the engine's, and its words for each one's element. */
export interface ParsedSteps {
	steps: Step[];
	element: WeakMap<Step, string>;
}

class StepError extends Error {}

/** A text's length as the schema counts it: in code points. */
const chars = (text: string) => Array.from(text).length;

const quote = (value: unknown) => JSON.stringify(value)?.slice(0, 60) ?? "";

function refOf(value: unknown, what: string): string {
	if (typeof value !== "string" || value === "" || value.length > MAX_REF)
		throw new StepError(
			`${what} takes a reference from browser_snapshot, such as "e10".`,
		);
	return value;
}

function flag(value: unknown, what: string): boolean | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "boolean")
		throw new StepError(`${what} is true or false.`);
	return value;
}

function oneStep(raw: unknown): { step: Step; element?: string } {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw))
		throw new StepError(
			`it is not an object such as {"click": "e10"}; give one of ${KINDS.join(", ")}.`,
		);
	const fields = raw as Record<string, unknown>;
	const kinds = KINDS.filter((kind) => kind in fields);
	const kind = kinds[0];
	if (kind === undefined || kinds.length > 1)
		throw new StepError(
			kinds.length > 1
				? `it names ${kinds.join(" and ")}; one kind per step.`
				: `it names no kind; give one of ${KINDS.join(", ")}.`,
		);
	for (const key of Object.keys(fields))
		if (key !== kind && key !== "element" && !OPTIONS[kind].includes(key))
			throw new StepError(
				`${kind} does not take ${quote(key)}${OPTIONS[kind].length > 0 ? `; it takes ${OPTIONS[kind].join(", ")} and element` : "; it takes element"}.`,
			);
	const words = fields["element"];
	if (
		words !== undefined &&
		(typeof words !== "string" || chars(words) > MAX_ELEMENT)
	)
		throw new StepError(
			`element is a text of at most ${MAX_ELEMENT} characters.`,
		);
	const element = typeof words === "string" && words !== "" ? words : undefined;
	const step = ((): Step => {
		switch (kind) {
			case "click": {
				const double = flag(fields["double"], "double");
				return {
					op: "click",
					ref: refOf(fields["click"], "click"),
					...(double ? { double } : {}),
				};
			}
			case "type": {
				const text = fields["text"];
				if (typeof text !== "string" || chars(text) > MAX_TYPE_TEXT)
					throw new StepError(
						`type takes text, at most ${MAX_TYPE_TEXT.toLocaleString("en")} characters.`,
					);
				const clear = flag(fields["clear"], "clear");
				const submit = flag(fields["submit"], "submit");
				return {
					op: "type",
					ref: refOf(fields["type"], "type"),
					text,
					...(clear === undefined ? {} : { clear }),
					...(submit ? { submit } : {}),
				};
			}
			case "select": {
				const values = fields["values"];
				if (
					!Array.isArray(values) ||
					values.length === 0 ||
					values.length > MAX_VALUES ||
					!values.every((v) => typeof v === "string")
				)
					throw new StepError(
						`select takes values: 1 to ${MAX_VALUES} options' labels or values.`,
					);
				return {
					op: "select",
					ref: refOf(fields["select"], "select"),
					values: values as string[],
				};
			}
			case "key": {
				const key = fields["key"];
				if (typeof key !== "string" || key === "" || chars(key) > MAX_KEY)
					throw new StepError(
						`key takes a key name such as "Enter", "Tab" or "Shift+Tab".`,
					);
				const into = fields["in"];
				return {
					op: "key",
					key,
					...(into === undefined ? {} : { ref: refOf(into, "in") }),
				};
			}
			case "scroll": {
				const where = fields["scroll"];
				const ref =
					fields["ref"] === undefined ? undefined : refOf(fields["ref"], "ref");
				const pages = fields["pages"];
				if (
					pages !== undefined &&
					(typeof pages !== "number" ||
						!Number.isFinite(pages) ||
						pages < 0.1 ||
						pages > 10)
				)
					throw new StepError("pages is a number from 0.1 to 10.");
				if (where === "to") {
					if (ref === undefined)
						throw new StepError(
							`scroll "to" takes ref: the element to bring into view.`,
						);
					return { op: "scroll", ref };
				}
				if (!DIRECTIONS.includes(where as (typeof DIRECTIONS)[number]))
					throw new StepError(
						`scroll takes "up", "down", "left", "right" or "to" (with ref).`,
					);
				return {
					op: "scroll",
					direction: where as (typeof DIRECTIONS)[number],
					...(ref === undefined ? {} : { ref }),
					...(pages === undefined ? {} : { pages: pages as number }),
				};
			}
			case "wait_for": {
				const text = fields["wait_for"];
				if (
					typeof text !== "string" ||
					text.trim() === "" ||
					chars(text) > MAX_WAIT_TEXT
				)
					throw new StepError(
						`wait_for takes a text the page shows, at most ${MAX_WAIT_TEXT} characters.`,
					);
				const gone = flag(fields["gone"], "gone");
				const timeout = fields["timeout"];
				if (
					timeout !== undefined &&
					(typeof timeout !== "number" ||
						!Number.isFinite(timeout) ||
						timeout < 0.1 ||
						timeout > MAX_WAIT_SECONDS)
				)
					throw new StepError(
						`timeout is a number of seconds from 0.1 to ${MAX_WAIT_SECONDS}.`,
					);
				return {
					op: "wait_for",
					text,
					...(gone ? { gone } : {}),
					...(timeout === undefined
						? {}
						: { timeout: Math.round((timeout as number) * 1000) }),
				};
			}
		}
	})();
	return element === undefined ? { step } : { step, element };
}

/** The AI app's `steps`, read; a step that is not one throws, and nothing runs. */
export function parseSteps(raw: unknown): ParsedSteps {
	if (!Array.isArray(raw) || raw.length === 0)
		throw new Error(
			`steps is a list of 1 to ${MAX_STEPS} steps, such as [{"click": "e10"}]. Nothing was done.`,
		);
	if (raw.length > MAX_STEPS)
		throw new Error(
			`At most ${MAX_STEPS} steps in one call; nothing was done. Split them into several calls.`,
		);
	const steps: Step[] = [];
	const element = new WeakMap<Step, string>();
	for (const [index, item] of raw.entries()) {
		try {
			const read = oneStep(item);
			steps.push(read.step);
			if (read.element !== undefined) element.set(read.step, read.element);
		} catch (error) {
			if (!(error instanceof StepError)) throw error;
			throw new Error(`Step ${index + 1}: ${error.message} Nothing was done.`);
		}
	}
	return { steps, element };
}

/** A step as its line in the answer names it: "click e10", "key Enter in e8". */
export function stepName(step: Step): string {
	switch (step.op) {
		case "click":
			return `${step.double ? "double-click" : "click"} ${step.ref}`;
		case "type":
			return `type into ${step.ref}`;
		case "select":
			return `select in ${step.ref}`;
		case "key":
			return step.ref === undefined
				? `key ${step.key}`
				: `key ${step.key} in ${step.ref}`;
		case "scroll":
			return step.direction === undefined
				? `scroll to ${step.ref}`
				: `scroll ${step.direction}${step.ref === undefined ? "" : ` in ${step.ref}`}`;
		case "wait_for":
			return `wait_for ${JSON.stringify(step.text.slice(0, 60))}`;
	}
}

/** What a step that ran says, if anything. */
function stepNotes(result: StepResult): string[] {
	const notes = [...result.notes];
	if (result.scroll)
		notes.push(
			`Scrolled to ${Math.round(result.scroll.x)}, ${Math.round(result.scroll.y)}${result.scroll.atEnd ? ", the end" : ""}.`,
		);
	if (result.stillChanging)
		notes.push("The page was still changing after 2 s.");
	if (result.left) notes.push("It went to another page.");
	return notes;
}

/** "step 5", "steps 5 to 7". */
const stepsRange = (from: number, to: number) =>
	from === to ? `step ${from}` : `steps ${from} to ${to}`;

/** The line naming the page's own tools when the batch changed them, in the header's form. */
export function toolsChangedLine(
	tools: { now: string[]; gone: string[] },
	byCall: boolean,
): string {
	const gone =
		tools.gone.length === 0 ? "" : tools.gone.slice(0, 20).join(", ");
	if (tools.now.length === 0)
		return `The page no longer offers tools of its own: ${gone}.`;
	const line = (ownToolsLine({ names: tools.now, byCall }) ?? "").replace(
		/^This page offers/,
		"The page now offers",
	);
	return gone === "" ? line : `${line} It no longer offers: ${gone}.`;
}

/** Why the batch ended before its last step, if it did. */
function whyNotDone(
	outcome: ActOutcome,
	ran: number,
	steps: Step[],
): string | undefined {
	const declined = outcome.declined;
	if (declined) {
		// Named by the AI app's own step (its ref), not by the page's words.
		const step = steps[declined.step];
		const which = `step ${declined.step + 1}${step ? ` (${stepName(step)})` : ""}`;
		if (declined.unanswered)
			return declined.verb === "do"
				? "The user did not answer about these steps in time, so they were not done."
				: `The user did not answer about ${which} in time, so it was not done.`;
		return declined.verb === "do"
			? "The user did not allow these steps."
			: `The user did not allow ${which}.`;
	}
	// The engine's own count names the step (a batch question refuses a
	// later step before any runs); past the last step, the reading at the end failed.
	if (outcome.error) {
		const failed = outcome.failed ?? ran;
		return failed < steps.length
			? `Step ${failed + 1} failed: ${outcome.error}`
			: outcome.error;
	}
	if (outcome.stoppedThere) return outcome.stoppedThere;
	if (outcome.ended) return outcome.ended;
	if (outcome.steps.at(-1)?.left && ran < steps.length)
		return "It went to another page, so the steps after it, planned for the old one, were not done.";
	return undefined;
}

/**
 * `browser_act`'s answer. Its first line says whose text follows, as
 * browser_snapshot's does: everything below may quote the page (its title,
 * an element's name in an error, as the outline quotes it). Then the page's
 * header, the steps done, a line per step with something to say, the tabs
 * opened, what was not done and why, the page's own tools if they changed,
 * then what changed in the page or the new page's outline. At most `limit`
 * characters (`capped`).
 */
export function actText(
	outcome: ActOutcome,
	steps: Step[],
	own: OwnTools | undefined,
	limit: number,
): string {
	const ran = outcome.steps.length;
	const total = steps.length;
	const tab = outcome.tab;
	const left =
		outcome.lost !== undefined || outcome.steps.some((step) => step.left);
	const url = outcome.snapshot?.url ?? tab.url;
	const title = outcome.snapshot?.title || tab.title;
	/** The page the steps ran on: the one whose text the notes and errors quote. */
	const start = outcome.origin ?? url;
	// A page left without a reading of the new one: no key that holds there.
	const key =
		outcome.snapshot?.key ??
		(left || outcome.stoppedThere !== undefined ? undefined : outcome.key);
	const where =
		key === undefined
			? `Tab ${tabArgument(tab.id)} · Address: ${cutText(hideSecretParameters(url), MAX_HEADER_URL)} · Title: ${cutText(title, MAX_HEADER_TITLE)}`
			: pageLine(key, tab.id, url, title);
	const lost = outcome.lost;
	const lines = [
		contentLine(start),
		where,
		lost === undefined
			? `Done: ${ran} of ${total} ${total === 1 ? "step" : "steps"}.`
			: `Done: ${ran} of ${total} ${total === 1 ? "step" : "steps"} for sure; then the page unloaded while ${stepsRange(lost.from + 1, lost.to + 1)} ran, so which of them ran is not known (it may have gone to another page, reloaded or sent a form). Look at the page before doing them again.`,
	];
	for (const [index, result] of outcome.steps.entries()) {
		const notes = stepNotes(result);
		const step = steps[index];
		if (notes.length > 0 && step)
			lines.push(`${index + 1} ${stepName(step)}: ${notes.join(" ")}`);
	}
	// A single-page site's new view (pushState, a fragment): the same page, at another address.
	if (outcome.wentTo !== undefined && !left)
		lines.push(
			`The address changed to ${cutText(hideSecretParameters(outcome.wentTo), MAX_HEADER_URL)} (the page showed another view; no new page loaded).`,
		);
	for (const opened of outcome.opened ?? [])
		lines.push(
			`It opened a new tab: ${opened.url === undefined ? "(address not known)" : cutText(hideSecretParameters(opened.url), MAX_HEADER_URL)} (tab ${tabArgument(opened.tab)}).${opened.unchecked === undefined ? "" : ` ${opened.unchecked}`}`,
		);
	for (const link of outcome.notOpened ?? [])
		lines.push(
			`A link to a new tab was not opened: ${cutText(hideSecretParameters(link.url), MAX_HEADER_URL)}. ${link.why}`,
		);
	const why = whyNotDone(outcome, ran, steps);
	if (lost !== undefined) {
		if (why !== undefined) lines.push(why);
	} else if (ran < total)
		lines.push(
			`Not done: ${stepsRange(ran + 1, total)}.${why === undefined ? "" : ` ${why}`}`,
		);
	else if (why !== undefined) lines.push(why);
	if (outcome.tools)
		lines.push(toolsChangedLine(outcome.tools, own?.byCall ?? false));
	/** The line before the page's lines: its content line again only where it is another site's. */
	const pageLines = (now: string, said: string) =>
		originOf(now) === originOf(start) ? said : `${contentLine(now)} ${said}`;
	const listed = outcome.changes !== undefined && !outcome.tooManyChanges;
	if (listed)
		lines.push(
			pageLines(
				url,
				outcome.changesAs === "part"
					? "Too many changes to list; they are all in this part of the page, now:"
					: outcome.changesAs === "cut"
						? "Changes (too many to list them all):"
						: "Changes:",
			),
			outcome.changes ?? "",
		);
	// A stale reference's element as it is now comes after the changes.
	if (outcome.snapshot && (!listed || outcome.stale !== undefined)) {
		lines.push(
			pageLines(
				outcome.snapshot.url,
				outcome.stale === "element"
					? "The element now:"
					: outcome.tooManyChanges && !left && outcome.stale === undefined
						? "Too many changes to list; the page now:"
						: "The page now:",
			),
		);
		// A new page's own tools, as browser_snapshot names them.
		const tools = left ? ownToolsLine(own) : undefined;
		if (tools !== undefined) lines.push(tools);
		lines.push(outcome.snapshot.outline);
	}
	return capped(lines.join("\n"), limit);
}

const originOf = (url: string) => {
	try {
		return new URL(url).origin;
	} catch {
		return url;
	}
};
