/**
 * The page's half of each step kind (finding 7 of iteration 59): its risk
 * check, how it runs, the wait after it, what the page must react to, its
 * verb in a question and where it leaves the focus. One row per kind; the
 * worker's half (schema, parser, name in the answer) is `worker/act.ts`,
 * and both share `Step` (`protocol.ts`). The engine runs the rows on the
 * page through `StepPage`, its own actions.
 */

import { isTextField } from "./fields.ts";
import { inFlat } from "./flat.ts";
import { takesText } from "./outline.ts";
import {
	elementAt,
	focusOfPress,
	type Point,
	type Pointer,
	unfocused,
} from "./pointer.ts";
import {
	isPoint,
	type Named,
	type Spot,
	type Step,
	type StepKind,
	type StepOf,
	type StepResult,
	type Target,
} from "./protocol.ts";
import {
	activated,
	clickRisk,
	dragRisk,
	ENTER_IN_FIELD,
	type Key,
	keyRisk,
	keysThere,
	movesOn,
	type PageContext,
	parseKeys,
	type Risk,
	SHORTCUT,
	scrollRisk,
	selectRisk,
	typeRisk,
} from "./risk.ts";
import { sliderOf } from "./slider.ts";

import { nextFocus } from "./tab-order.ts";

/** An error the AI app reads; the run stops at its step. */
export class StepError extends Error {}

/** How a step's wait goes: none, a frame, or a reaction and then quiet. */
export type WaitKind = "none" | "frame" | "reaction";

/** An element a step names, as the snapshot showed it. */
export interface Resolved {
	element: Element;
	role: string;
	name: string;
	/** For a point (`Spot`): the point, in the viewport of the element's own document (a same-origin frame's). */
	point?: Point;
	/** For a point: what is there as an answer names it (`button "Save" [e12]`). */
	shown?: string;
	/** For a point: the element the answer names (the control or the element with a role the hit is in), weighed too. */
	around?: Element;
}

/**
 * How a pointer step looks for its element: `act`, an element a step acts
 * on (a control with a reference, as for any step); `place`, any element
 * that shows (a heading, a column), as a drop target is.
 */
export type Use = "act" | "place";

/** What the engine does for a step's row: its lookups and actions in the page. */
export interface StepPage {
	/**
	 * The element a step names: a reference's, still what the snapshot
	 * showed (else a stale reference throws); a role and name's, the one
	 * element that shows so now (else a step error lists what does); a
	 * point's, the element there now (a step error where it is a frame of
	 * another site, out of the viewport or nothing).
	 */
	resolve(target: Spot, use?: Use): Resolved;
	/**
	 * Where the pointer presses on `resolved`, checked as a click checks
	 * it (enabled, visible, not covered; `hover.ts`'s row for one the page
	 * shows on hover), scrolled as `scroll` says; a point's, the point.
	 */
	reach(
		resolved: Resolved,
		scroll?: "center" | "nearest" | "none",
	): { over: Element; point: Point };
	/** The pointer of the page (`pointer.ts`): its presses, moves and releases. */
	pointer: Pointer;
	/** The element a step acts on: its ref's, for a key without one the focused element. */
	target(step: Step, focus?: Element): Element | undefined;
	/** The focused element, through shadow roots and same-origin frames. */
	focused(): Element | null;
	/** An element's role and name, as the outline reads them. */
	describe(element: Element): { role: string; name: string };
	/** The keys a step names ("Shift+Tab", "Tab 0 8"), or a step error. */
	keys(text: string): Key[];
	/** The options `values` name in `select`, or a step error. */
	chosen(select: HTMLSelectElement, values: string[]): HTMLOptionElement[];
	/** A click on `element`, at `point` where the step gave one (else where `reach` puts it). */
	click(element: Element, double: boolean, point?: Point): Promise<StepResult>;
	type(
		resolved: Resolved,
		text: string,
		clear: boolean,
		submit: boolean,
		run: StepRun,
	): Promise<StepResult>;
	/** Whether typing at a point may send keys to the page itself: it found no field after such a click here before. */
	keysToPage(): boolean;
	/** A click at `resolved`'s point, then `text` key by key where the focus is. */
	typeKeys(resolved: Resolved, text: string, run: StepRun): Promise<StepResult>;
	select(select: HTMLSelectElement, chosen: HTMLOptionElement[]): StepResult;
	/** `keys`, the first on `element` (none: where the focus is), each other where the focus is by then. */
	press(
		keys: Key[],
		element: Element | undefined,
		run: StepRun,
	): Promise<StepResult>;
	scroll(step: StepOf<"scroll">): StepResult;
	waitFor(
		what: string | Named,
		gone: boolean,
		started: number,
		until: number,
		timeout?: number,
		within?: Target,
	): Promise<StepResult>;
}

/** A step's run: the address the risk check saw, when the batch started, its end. */
export interface StepRun {
	href: string;
	started: number;
	until: number;
	/** Characters may go to the page itself, where each may be a shortcut: the user was asked so, or never wants to be asked (YOLO). */
	shortcuts: boolean;
	/** The reasons to ask that the risk check found and the user allowed; "all": never asked (YOLO). */
	allowed: readonly string[] | "all";
	/** Every action asks here (level 3): what the question did not name is not acted on. */
	listed: boolean;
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
	/**
	 * A second element it acts on (a drag's drop target), found as a
	 * place (`Use`): an Allow is for it too, as for the first (the state a
	 * question binds), and a question names it after `word`.
	 */
	also?: { spot(step: StepOf<K>): Spot; word: string };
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

/** A note for a step at a point: what was there (PR 7: its role and name in the answer). */
const atPoint = (resolved: Resolved, what = "The point was on") =>
	resolved.point === undefined || resolved.shown === undefined
		? []
		: [`${what} ${resolved.shown}.`];

/**
 * The elements a step at `resolved` is weighed on: its element, and for a
 * point also the one the answer names (review of PR 347: a text in a
 * `div` with a click handler is that `div`'s click, whose words count).
 */
const weighed = (resolved: Resolved): Element[] =>
	resolved.around !== undefined && resolved.around !== resolved.element
		? [resolved.element, resolved.around]
		: [resolved.element];

/** Risks put together: the first refusal, else every reason once. */
function joined(risks: Risk[]): Risk {
	const refused = risks.find((risk) => risk.refuse !== undefined);
	if (refused) return refused;
	return { reasons: [...new Set(risks.flatMap((risk) => risk.reasons))] };
}

/** What a click on `resolved` weighs. */
const pressRisk = (resolved: Resolved, context: PageContext): Risk =>
	joined(
		weighed(resolved).map((element) =>
			clickRisk(
				element,
				context,
				element === resolved.element ? resolved.name : "",
			),
		),
	);

/** Where a click on `element` puts the focus; none (undefined): it stays at `focus`. */
function focusOfClick(
	element: Element | undefined,
	focus: Element | undefined,
): Element | undefined {
	if (!element) return focus;
	// A label's control gets the focus with the click; else as the press moves it.
	const target = activated(element);
	if (target !== element && !inFlat(element, target)) return target;
	return focusOfPress(element) ?? unfocused(element);
}

const click: PageKind<"click"> = {
	risk: (step, page, context) => pressRisk(page.resolve(step.ref), context),
	async run(step, page) {
		const resolved = page.resolve(step.ref);
		const done = await page.click(
			resolved.element,
			step.double === true,
			resolved.point,
		);
		return { ...done, notes: [...atPoint(resolved), ...done.notes] };
	},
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
	focusAfter: (step, page, focus) => focusOfClick(page.target(step), focus),
	fills: false,
	acts: true,
	atFocus: false,
};

/** The element a type step on `resolved` types into, which is weighed too: a slider's range input, an editor's host, else itself. */
export function typedInto({ element, role }: Resolved): Element {
	if (isTextField(element)) return element;
	const slider = sliderOf(element, role);
	if (slider !== undefined) return slider;
	const host = element.querySelector(
		"[contenteditable]:not([contenteditable=false])",
	);
	return host && isTextField(host) ? host : element;
}

const type: PageKind<"type"> = {
	risk(step, page, context) {
		const resolved = page.resolve(step.ref);
		if (resolved.point === undefined)
			return typeRisk(typedInto(resolved), context, step.submit === true);
		// A click there, then keys: each of them is checked as it is pressed
		// too, where the focus is by then.
		return joined([
			pressRisk(resolved, context),
			typeRisk(resolved.element, context),
			{ reasons: /[\r\n]/.test(step.text) ? [ENTER_IN_FIELD] : [] },
			{
				reasons:
					page.keysToPage() &&
					!takesText(resolved.element) &&
					// Those need their own step where there is no field.
					!/^[\r\n\t ]/.test(step.text)
						? [SHORTCUT]
						: [],
			},
		]);
	},
	async run(step, page, run) {
		const resolved = page.resolve(step.ref);
		if (resolved.point === undefined)
			return page.type(
				resolved,
				step.text,
				step.clear !== false,
				step.submit === true,
				run,
			);
		const done = await page.typeKeys(resolved, step.text, run);
		return { ...done, notes: [...atPoint(resolved), ...done.notes] };
	},
	wait: (step) => (step.submit ? "reaction" : "none"),
	unanswered: (step) => (step.submit ? "the submit" : undefined),
	ready: "actionable",
	verb: (step) => (step.clear === false ? "add text to" : "type into"),
	text: (step) => step.text,
	focusAfter: (step, page, focus) =>
		isPoint(step.ref)
			? focusOfClick(page.target(step), focus)
			: (page.target(step) ?? focus),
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

const endsInEnter = (step: StepOf<"key">) => /(?:^|\s)Enter$/.test(step.key);

const key: PageKind<"key"> = {
	risk(step, page, context, focus) {
		const keys = page.keys(step.key);
		const focused = step.ref
			? page.resolve(step.ref).element
			: (focus ?? page.focused());
		const name = focused ? page.describe(focused).name : "";
		// Those after a Tab go elsewhere: weighed there, as they are pressed.
		return joined(
			keysThere(keys).map((key) => keyRisk(key, focused, context, name)),
		);
	},
	run: (step, page, run) =>
		page.press(
			page.keys(step.key),
			step.ref ? page.resolve(step.ref).element : undefined,
			run,
		),
	// Enter submits or sends; other keys move or edit, which the next step's wait covers.
	wait: (step) =>
		/(?:^|\s)Enter(?:\s|$)/.test(step.key) ? "reaction" : "none",
	unanswered: (step) => (endsInEnter(step) ? "the key" : undefined),
	ready: "there",
	verb: (step) => `press ${step.key} in`,
	focusAfter(step, page, focus) {
		const at = step.ref
			? page.target(step)
			: (focus ?? page.focused() ?? undefined);
		const keys = parseKeys(step.key);
		if (!at || typeof keys === "string") return at ?? focus;
		return keys
			.filter(movesOn)
			.reduce((now, key) => nextFocus(now, key.shift) ?? now, at);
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
			step.within,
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

const hover: PageKind<"hover"> = {
	risk(step, page) {
		page.resolve(step.ref);
		return scrollRisk();
	},
	run(step, page) {
		const resolved = page.resolve(step.ref);
		// One the page shows only on hover: over its row, which shows it.
		const { over, point } = page.reach(resolved);
		page.pointer.hover(resolved.point ? resolved.element : over, point);
		return { notes: atPoint(resolved) };
	},
	// A menu or a tooltip may come; a hover only CSS answers changes nothing in the page.
	wait: () => "reaction",
	unanswered: () => undefined,
	ready: "actionable",
	verb: () => "move the pointer over",
	focusAfter: (_, __, focus) => focus,
	fills: false,
	acts: true,
	atFocus: false,
};

const drag: PageKind<"drag"> = {
	risk(step, page, context) {
		const from = page.resolve(step.ref);
		const to = page.resolve(step.to, "place");
		const names = { source: from.name, target: to.name };
		return joined(
			weighed(from).flatMap((source) =>
				weighed(to).map((target) => dragRisk(source, target, context, names)),
			),
		);
	},
	async run(step, page, run) {
		const from = page.resolve(step.ref);
		const to = page.resolve(step.to, "place");
		if (from.element.ownerDocument !== to.element.ownerDocument)
			throw new StepError(
				"The element and the drop target are in different documents (a frame and the page): a drag goes within one.",
			);
		// Both ends must show at once: with a point nothing is scrolled;
		// else the drop target into view, then the element (only as far as
		// it takes), and the drop target looked at again.
		const fixed = from.point !== undefined || to.point !== undefined;
		const end = page.reach(to, fixed ? "none" : "center");
		const start = page.reach(from, fixed ? "none" : "nearest");
		const drop = fixed ? end : page.reach(to, "none");
		// The element at the drop point takes the drop: a part of the drop
		// target (a "Trash" in a list of folders) that weighs more than the
		// drop target was not asked about (review of PR 347).
		if (to.point === undefined) {
			const landed = elementAt(to.element.ownerDocument, drop.point);
			if (landed && landed !== to.element) {
				const context = { href: run.href };
				const names = { source: from.name, target: to.name };
				const asked = dragRisk(from.element, to.element, context, names);
				const there = dragRisk(from.element, landed, context);
				const more =
					there.refuse ??
					there.reasons.find((reason) => !asked.reasons.includes(reason));
				if (more !== undefined) {
					const { role, name } = page.describe(landed);
					throw new StepError(
						`The drop would land on ${name ? `${role} ${JSON.stringify(name)}` : role}, inside the drop target, which weighs more (${more}): give it as the drop target, by its reference or a point, so that it is weighed. Nothing was done.`,
					);
				}
			}
		}
		const dragged = await page.pointer.drag(
			{ element: from.element, point: start.point },
			{ element: to.element, point: drop.point },
		);
		const notes = [
			...atPoint(from, "It began on"),
			...atPoint(to, "It ended on"),
		];
		const refused = dragged.native && !dragged.dropped;
		if (refused)
			notes.push(
				"The page did not take the drop there (no dragover handler accepted it).",
			);
		return { notes, ...(refused ? { explained: true } : {}) };
	},
	wait: () => "reaction",
	unanswered: () => "the drag",
	ready: "actionable",
	verb: () => "drag",
	also: { spot: (step) => step.to, word: "onto" },
	focusAfter(step, page, focus) {
		const element = page.target(step);
		return element ? (focusOfPress(element) ?? unfocused(element)) : focus;
	},
	fills: false,
	acts: true,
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
	hover,
	drag,
};

/** The row of `step`'s kind. */
export const kindOf = (step: Step): PageKind<StepKind> =>
	PAGE_KINDS[step.op] as unknown as PageKind<StepKind>;
