/**
 * The page's half of each step kind (finding 7 of iteration 59): its risk
 * check, how it runs, the wait after it, what the page must react to, its
 * verb in a question and where it leaves the focus. One row per kind; the
 * worker's half (schema, parser, name in the answer) is `worker/act.ts`,
 * and both share `Step` (`protocol.ts`). The engine runs the rows on the
 * page through `StepPage`, its own actions.
 */

import { isTextField } from "./fields.ts";
import type {
	Named,
	Step,
	StepKind,
	StepOf,
	StepResult,
	Target,
} from "./protocol.ts";
import {
	activated,
	clickRisk,
	type Key,
	keyRisk,
	type PageContext,
	parseKey,
	type Risk,
	scrollRisk,
	selectRisk,
	typeRisk,
} from "./risk.ts";

/** An error the AI app reads; the run stops at its step. */
export class StepError extends Error {}

/** How a step's wait goes: none, a frame, or a reaction and then quiet. */
export type WaitKind = "none" | "frame" | "reaction";

/** An element a step names, as the snapshot showed it. */
export interface Resolved {
	element: Element;
	role: string;
	name: string;
}

/** What the engine does for a step's row: its lookups and actions in the page. */
export interface StepPage {
	/**
	 * The element a step names: a reference's, still what the snapshot
	 * showed (else a stale reference throws); a role and name's, the one
	 * element that shows so now (else a step error lists what does).
	 */
	resolve(target: Target): Resolved;
	/** The element a step acts on: its ref's, for a key without one the focused element. */
	target(step: Step, focus?: Element): Element | undefined;
	/** The focused element, through shadow roots and same-origin frames. */
	focused(): Element | null;
	/** An element's role and name, as the outline reads them. */
	describe(element: Element): { role: string; name: string };
	/** A key as the step names it ("Shift+Tab"), or a step error. */
	key(text: string): Key;
	/** The options `values` name in `select`, or a step error. */
	chosen(select: HTMLSelectElement, values: string[]): HTMLOptionElement[];
	/** The element Tab (`back`: Shift+Tab) moves the focus to from `from`. */
	nextFocus(from: Element, back: boolean): HTMLElement | undefined;
	click(element: Element, double: boolean): StepResult;
	type(
		resolved: Resolved,
		text: string,
		clear: boolean,
		submit: boolean,
	): Promise<StepResult>;
	select(select: HTMLSelectElement, chosen: HTMLOptionElement[]): StepResult;
	press(
		key: Key,
		element: Element | undefined,
		href: string,
	): Promise<StepResult>;
	scroll(step: StepOf<"scroll">): StepResult;
	waitFor(
		what: string | Named,
		gone: boolean,
		started: number,
		until: number,
		timeout?: number,
	): Promise<StepResult>;
}

/** A step's run: the address the risk check saw, when the batch started, its end. */
export interface StepRun {
	href: string;
	started: number;
	until: number;
}

/** One kind of step, as the page runs it. */
export interface PageKind<K extends StepKind> {
	/**
	 * Its risk from the page as it is now (`focus`: where an earlier step
	 * of a batch will have put the focus, for a question asked before it
	 * runs). Throws a step error where its element is not what it was.
	 */
	risk(
		step: StepOf<K>,
		page: StepPage,
		context: PageContext,
		focus?: Element,
	): Risk;
	run(
		step: StepOf<K>,
		page: StepPage,
		run: StepRun,
	): StepResult | Promise<StepResult>;
	/** How the wait after it goes; `target`: the element it acted on. */
	wait(step: StepOf<K>, target: Element | undefined): WaitKind;
	/** What the page must react to, where no reaction ends the batch. */
	unanswered(step: StepOf<K>): string | undefined;
	/** Before it runs as a next step: its element there, or one that can be acted on (enabled, visible). */
	ready: "there" | "actionable";
	/** Its verb in a question ("click", "type into"). */
	verb(step: StepOf<K>): string;
	/** What a question names when it acts on no element (a text to wait for). */
	named?(step: StepOf<K>): string;
	/** The text it types, which a question shows. */
	text?(step: StepOf<K>): string;
	/** Where the focus is after it, for a later key without ref in a batch question. */
	focusAfter(
		step: StepOf<K>,
		page: StepPage,
		focus: Element | undefined,
	): Element | undefined;
	/** It fills its element: the element's new value is its doing, no reaction of the page. */
	fills: boolean;
	/** It does something in the page (a question counts it as an action; level 3 asks before it). */
	acts: boolean;
	/** Without a ref it acts where the focus is. */
	atFocus: boolean;
}

/** A link's address, where it opens in a new tab (`target="_blank"`), http(s) only. */
export function opensElsewhere(target: Element): string | undefined {
	if (target.localName !== "a" && target.localName !== "area") return undefined;
	// A named target may be a frame of the page; a download opens no tab.
	const opens = (target.getAttribute("target") ?? "").trim().toLowerCase();
	if (opens !== "_blank" || target.hasAttribute("download")) return undefined;
	const href = (target as HTMLAnchorElement).href;
	if (!href) return undefined;
	try {
		const url = new URL(href);
		return url.protocol === "https:" || url.protocol === "http:"
			? url.href
			: undefined;
	} catch {
		return undefined;
	}
}

const click: PageKind<"click"> = {
	risk(step, page, context) {
		const { element, name } = page.resolve(step.ref);
		return clickRisk(element, context, name);
	},
	run: (step, page) =>
		page.click(page.resolve(step.ref).element, step.double === true),
	wait(_, clicked) {
		const target = clicked ? activated(clicked) : undefined;
		if (!target) return "reaction";
		const type = (target as HTMLInputElement).type;
		// Its effect is its own state or the focus: a box, a field, a list.
		if (
			(target.localName === "input" &&
				(type === "checkbox" || type === "radio")) ||
			target.localName === "select" ||
			isTextField(target)
		)
			return "none";
		// A link to another tab or window: its effect is the new tab (the worker sees it).
		if (opensElsewhere(target)) return "none";
		return "reaction";
	},
	unanswered: () => "the click",
	ready: "actionable",
	verb: () => "click",
	focusAfter(step, page, focus) {
		const element = page.target(step);
		const target = element ? activated(element) : undefined;
		return target && (target as HTMLElement).tabIndex >= 0 ? target : focus;
	},
	fills: false,
	acts: true,
	atFocus: false,
};

const type: PageKind<"type"> = {
	risk(step, page, context) {
		const { element } = page.resolve(step.ref);
		return typeRisk(element, context, step.submit === true);
	},
	run: (step, page) =>
		page.type(
			page.resolve(step.ref),
			step.text,
			step.clear !== false,
			step.submit === true,
		),
	wait: (step) => (step.submit ? "reaction" : "none"),
	unanswered: (step) => (step.submit ? "the submit" : undefined),
	ready: "actionable",
	verb: (step) => (step.clear === false ? "add text to" : "type into"),
	text: (step) => step.text,
	focusAfter: (step, page, focus) => page.target(step) ?? focus,
	fills: true,
	acts: true,
	atFocus: false,
};

/** A select step's list, or a step error where the element is none. */
function listOf(element: Element): HTMLSelectElement {
	if (element.localName !== "select")
		throw new StepError(
			"A select step works on a list (select) only; click a custom list's options instead.",
		);
	return element as HTMLSelectElement;
}

const select: PageKind<"select"> = {
	risk(step, page, context) {
		const list = listOf(page.resolve(step.ref).element);
		return selectRisk(
			list,
			page.chosen(list, step.values).map((o) => (o.label || o.text).trim()),
			context,
		);
	},
	run(step, page) {
		const list = page.resolve(step.ref).element as HTMLSelectElement;
		return page.select(list, page.chosen(list, step.values));
	},
	wait: () => "none",
	unanswered: () => undefined,
	ready: "actionable",
	verb: () => "choose in",
	focusAfter: (step, page, focus) => page.target(step) ?? focus,
	fills: false,
	acts: true,
	atFocus: false,
};

const key: PageKind<"key"> = {
	risk(step, page, context, focus) {
		const key = page.key(step.key);
		const focused = step.ref
			? page.resolve(step.ref).element
			: (focus ?? page.focused());
		const name = focused ? page.describe(focused).name : "";
		return keyRisk(key, focused, context, name);
	},
	run: (step, page, run) =>
		page.press(
			page.key(step.key),
			step.ref ? page.resolve(step.ref).element : undefined,
			run.href,
		),
	// Enter submits or sends; other keys move or edit, which the next step's wait covers.
	wait: (step) => (step.key === "Enter" ? "reaction" : "none"),
	unanswered: (step) => (step.key === "Enter" ? "the key" : undefined),
	ready: "there",
	verb: (step) => `press ${step.key} in`,
	focusAfter(step, page, focus) {
		const at = step.ref
			? page.target(step)
			: (focus ?? page.focused() ?? undefined);
		const key = parseKey(step.key);
		if (at && key?.key === "Tab" && !key.control && !key.alt && !key.meta)
			return page.nextFocus(at, key.shift) ?? at;
		return at ?? focus;
	},
	fills: false,
	acts: true,
	atFocus: true,
};

const scroll: PageKind<"scroll"> = {
	risk(step, page) {
		if (step.ref) page.resolve(step.ref);
		return scrollRisk();
	},
	run: (step, page) => page.scroll(step),
	wait: () => "frame",
	unanswered: () => undefined,
	ready: "there",
	verb: () => "scroll",
	focusAfter: (_, __, focus) => focus,
	fills: false,
	acts: true,
	atFocus: false,
};

const waitFor: PageKind<"wait_for"> = {
	risk: () => ({ reasons: [] }),
	run: (step, page, run) =>
		page.waitFor(
			"named" in step ? step.named : step.text,
			step.gone === true,
			run.started,
			run.until,
			step.timeout,
		),
	wait: () => "none",
	unanswered: () => undefined,
	ready: "there",
	verb: (step) => (step.gone ? "wait until this is gone:" : "wait for"),
	named: (step) =>
		"named" in step
			? `${step.named.role} “${step.named.name}”`
			: `“${step.text}”`,
	focusAfter: (_, __, focus) => focus,
	fills: false,
	acts: false,
	atFocus: false,
};

/** Every kind of step, as the page runs it. */
export const PAGE_KINDS: { readonly [K in StepKind]: PageKind<K> } = {
	click,
	type,
	select,
	key,
	scroll,
	wait_for: waitFor,
};

/** The row of `step`'s kind. */
export const kindOf = (step: Step): PageKind<StepKind> =>
	PAGE_KINDS[step.op] as unknown as PageKind<StepKind>;
