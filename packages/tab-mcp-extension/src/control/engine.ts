/**
 * Browser control's engine in the page (iteration 57): runs the worker's
 * steps on the elements its references name, with the risk check before
 * each, and answers with what happened and, if asked, a snapshot.
 *
 * Events are synthetic (`isTrusted: false`, no user activation): the
 * spike (`kb/research/browser-control-spike-2026-12.md`) found that plain
 * pages, React, Vue, Svelte, ProseMirror and Lexical take them.
 */

import { withoutHash } from "./address.ts";
import { type Asked, asksFirst, coverOf, decide, levelOf } from "./consent.ts";
import { type Changes, changes } from "./diff.ts";
import { barred, type Edited, type EditType, edit, editorOf } from "./edit.ts";
import { dateFormat, isTextField, refusedField, secretKind } from "./fields.ts";
import {
	closestFlat,
	fieldsIn,
	flatParentElement,
	formFields,
	inFlat,
	rootsUp,
} from "./flat.ts";
import { deepActive, hasFocus, holdsFocus, PageFocus } from "./focus.ts";
import { frameNameOf, framePath, setOwnPath } from "./frame-path.ts";
import { HoverRules, hoverRow } from "./hover.ts";
import { keyEvents } from "./keys.ts";
import {
	codeName,
	contextOf,
	drawnBox,
	entryRest,
	isDisabled,
	linesNamed,
	nameOf,
	type Outline,
	type OutlineOptions,
	outline,
	outlineTree,
	pageWords,
	partTree,
	type RefKind,
	Refs,
	type Rendered,
	roleOf,
	SHOWN_ROLES,
	sameEntry,
	sameName,
	showsNow,
	takesText,
	wholeText,
} from "./outline.ts";
import { isOwn } from "./own.ts";
import { hitAt, inViewport, type Point, Pointer, reach } from "./pointer.ts";
import {
	type AskAnswer,
	type AskStep,
	CANCELLED,
	cutText,
	DEFAULT_OUTLINE,
	isNamed,
	isPoint,
	MAX_CHANGES,
	MAX_KEYED_TEXT,
	MAX_KEYS,
	MAX_OUTLINE,
	MAX_PART,
	MAX_WAIT_TEXT,
	MIN_OUTLINE,
	type Named,
	pointName,
	type RunRequest,
	type RunResult,
	type Snapshot,
	type SnapshotOptions,
	type Spot,
	STOPPED,
	type Step,
	type StepOf,
	type StepResult,
	type Target,
	TIME_UP,
} from "./protocol.ts";
import {
	activated,
	ENTER_IN_FIELD,
	frameRefusal,
	implicitSubmission,
	type Key,
	keyRisk,
	keysThere,
	LEAKS_SECRET,
	LIST_STEPS,
	leaksSecret,
	listIndex,
	movesOn,
	type PageContext,
	parseKey,
	parseKeys,
	printable,
	type Risk,
	SHORTCUT,
	typeRisk,
} from "./risk.ts";
import {
	isRange,
	pageNumber,
	plainNumber,
	rangeAfterKey,
	sameValue,
	shownNumber,
	sliderEnds,
	sliderOf,
} from "./slider.ts";
import {
	kindOf,
	opensElsewhere,
	type Resolved,
	StepError,
	type StepPage,
	type StepRun,
	typedInto,
	type Use,
} from "./steps.ts";
import { nextFocus } from "./tab-order.ts";
import { scrolledSince } from "./view.ts";
import { Mutations, type Tick, timerTick, WAITS, type Waits } from "./wait.ts";

/** After the page was told late of where the focus went: for what it shows then. */
const FOCUS_TOLD_MS = 100;
const FOCUS_MOVED =
	"The page moved the focus as the key was about to be pressed, so it was not: name the element it is for with in.";
/** How long typing into an editor waits for its `selectionchange`. */
const SELECTION_WAIT_MS = 100;
/** Typing key by key: after the click, between two keys, after Enter or Tab (an app moves to another cell). */
const KEYS_AFTER_CLICK_MS = 100;
const BETWEEN_KEYS_MS = 10;
/** Moving a slider by its keys: at most this many, and this long for the page to move it after one. */
const MAX_SLIDER_KEYS = 400;
const SLIDER_MOVES_MS = 300;
/** It is where the key put it once this many reads in a row say the same; not waited for longer than this. */
const SLIDER_STEADY_READS = 3;
const SLIDER_STEADY_MS = 2_000;
/** At the value asked for, this many. */
const SLIDER_STAYS_READS = 15;
/** From this many arrow keys on, Page Up or Page Down is tried first. */
const SLIDER_PAGES_FROM = 15;
const AFTER_MOVE_KEY_MS = 60;
/** Between two looks for a field the page opens for a click or a character (`Waits.field`). */
const FIELD_POLL_MS = 25;

/** The user's own click or key in the page during a run ends it (decision 10). */
export const USER_ACTED = "The user is using the page; nothing more was done.";
/** An Allow is for one step (decision 5). */
export const ALLOWED_ONE =
	"The user allowed one step; the steps after it, other than the waits right after it, were planned before it ran, so they were not done. Call again for them.";
/** A step the page did not react to ends the batch. */
export const NO_REACTION =
	"The page did not react, so the steps after it were not done.";
/** A batch the user allowed as a whole stops after its first risky step (decision 5). */
export const ALLOWED_BATCH =
	"The user allowed these steps; the run stops after the first one that looked risky and the waits right after it, so the steps after them were not done. Call again for them.";
/**
 * The same step again, the page unchanged since it did not react to it,
 * and again no reaction: it is done every time (a change the engine cannot
 * see, a canvas say, must not block a valid retry), and said so.
 */
export const DID_NOTHING_AGAIN =
	"It did nothing the last time either. Take a snapshot and choose another way.";
/** A step that did not react is remembered this long, for `DID_NOTHING_AGAIN`. */
const DEAD_MS = 60_000;
const CHANGED_WHILE_ASKED =
	"The page changed while the user was asked; nothing was done.";

/** Events of the user's own in the page (the engine's own events are not trusted). */
const USER_EVENTS = ["pointerdown", "mousedown", "touchstart", "keydown"];

const PAGE_CHANGED =
	"The page changed since the snapshot. Call browser_snapshot again.";

/**
 * Why a run with a stale page key or reference failed, where the answer
 * carries the page (or the element) as it is now (finding 2 of iteration
 * 59): the AI app goes on with its new references, no snapshot in between.
 */
export const STALE_PAGE =
	"The page changed since the snapshot, so nothing more was done; the page as it is now is below, with its new page key and references.";
export const staleElement = (ref: string) =>
	`${ref} changed since the snapshot (its name is another now), so nothing more was done; it is below as it is now, with its reference.`;

/**
 * A reference that no longer names what the snapshot showed. `element`:
 * it is still there, in the same row and with the same role, and only its
 * name changed ("Follow" now "Unfollow"): its own outline is enough.
 */
class StaleRef extends StepError {
	readonly ref: string;
	readonly element: Element | undefined;
	constructor(ref: string, element?: Element) {
		super(PAGE_CHANGED);
		this.ref = ref;
		this.element = element;
	}
}

/**
 * An element as the AI app reads it in an answer: its role, and the page's
 * name for it quoted as the outline quotes it (`link "Open"`), so that a
 * name cannot end its quote and go on in the extension's voice.
 */
const describe = (role: string, name: string) =>
	name ? `${role} ${JSON.stringify(name)}` : role;

/** Candidates an error about a role and name lists at most (each kind). */
const MAX_CANDIDATES = 10;
/** A candidate's name in such an error at most this long. */
const MAX_CANDIDATE_NAME = 60;

/**
 * A role and name that more than one element shows as (finding 1 of
 * iteration 59): the step fails, the first is never taken. A batch's
 * question fails on it at once, where one that shows as none may still
 * come up through an earlier step.
 */
class Several extends StepError {}

/** Whether a line of the outline shows as `named`. */
const showsAs = (line: Rendered, named: Named) =>
	line.role === named.role && sameName(line.name ?? "", named.name);

/** Every line of `lines` and under them. */
const linesUnder = (lines: readonly Rendered[]): Rendered[] =>
	lines.flatMap((line) => [line, ...linesUnder(line.children)]);

/** Lines of the outline as an error lists them: `menuitem "Delete" [e14] in "Beta"`, the first few. */
function candidates(lines: readonly Rendered[]): string {
	const one = (line: Rendered) => {
		const context = line.element ? contextOf(line.element) : undefined;
		const rest = line.element && entryRest(line.element, line.role ?? "");
		return `${describe(line.role ?? "", cutText(line.name ?? "", MAX_CANDIDATE_NAME))}${rest ? ` (${rest})` : ""}${line.ref ? ` [${line.ref}]` : ""}${context === undefined ? "" : ` in ${JSON.stringify(cutText(context, MAX_CANDIDATE_NAME))}`}`;
	};
	const shown = lines.slice(0, MAX_CANDIDATES).map(one).join(", ");
	return lines.length > MAX_CANDIDATES
		? `${shown} and ${lines.length - MAX_CANDIDATES} more`
		: shown;
}

/**
 * Whether `step`, acting on an element that does not show yet, may move
 * the focus there: a click, typing, a choice, a key in it; a scroll and a
 * wait do not.
 */
const movesFocus = (step: Step) =>
	step.op !== "scroll" && step.op !== "wait_for";

/** Whether a key does something to the element it goes to, not only leaves it (Tab, Escape). */
const actsThere = ({ key }: Key) => key !== "Tab" && key !== "Escape";

/** The elements that get a key of `keys` after a Tab from `start`, as the page is now. */
function foreseen(keys: readonly Key[], start: Element): Element[] {
	const found = new Set<Element>();
	let at = start;
	for (const key of keys) {
		if (movesOn(key)) at = nextFocus(at, key.shift) ?? at;
		else if (at !== start && actsThere(key)) found.add(at);
	}
	return [...found];
}

/** Whether a key step has a key for an element after a Tab. */
function actsElsewhere(text: string): boolean {
	const keys = parseKeys(text);
	return (
		typeof keys !== "string" &&
		keys.slice(keysThere(keys).length).some(actsThere)
	);
}

/** A key as a step names it: "Shift+Tab", "a", "Space". */
const keyName = (key: Key) =>
	`${key.control ? "Control+" : ""}${key.alt ? "Alt+" : ""}${key.meta ? "Meta+" : ""}${key.shift ? "Shift+" : ""}${key.key === " " ? "Space" : key.key}`;

const notAKey = (text: string, more = "") =>
	new StepError(
		`Not a key: ${JSON.stringify(text)}. Use a key name such as Enter, Tab, ArrowDown or a, with modifiers as Shift+Tab or Control+a.${more}`,
	);

/** A step that presses or points at its element, which takes any that shows. */
const points = (step: Step) =>
	step.op === "click" || step.op === "hover" || step.op === "drag";

/** Whether a line below `line` is one a step acts on. */
const holdsControl = (line: Rendered): boolean =>
	line.children.some((child) => child.ref !== undefined || holdsControl(child));

/** A key without `in` after such a step, in a batch's question. */
const FOCUS_UNKNOWN = "the element the focus is in by then";

/** A role and name as a question names them to the user: `menuitem “Delete”`. */
const askedNamed = (named: Named) => `${named.role} “${named.name}”`;

/** A dialog, a native one or ARIA's, or a modal of the page's. */
const DIALOGS =
	'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
/** Where a question's values come from when the element is in no form. */
const ASKED_AREA = `${DIALOGS}, main, [role="main"]`;
/** A covering element's name or text in a refusal, at most this long. */
const MAX_COVER_NAME = 80;
/** Roles that say nothing of an element hit at a point: the answer names one it is in. */
const PLAIN = new Set(["generic", "none", "presentation", "paragraph"]);

/**
 * An element as a question names it to the user: `button “Delete”`, and
 * the row it is in where it is in one (`button “Delete” in “Beta”`).
 */
const asked = (role: string, name: string, context: string | undefined) =>
	`${name ? `${role} “${name}”` : role}${context === undefined ? "" : ` in “${context}”`}`;

/**
 * What a click can change that no DOM mutation shows: a box's or radio's
 * checkedness, a field's value, a list's choice, a `details`' state.
 */
function quietState(element: Element): string {
	const target = activated(element) as HTMLInputElement & HTMLSelectElement;
	return JSON.stringify([
		target.checked,
		target.indeterminate,
		target.value,
		target.selectedIndex,
		(closestFlat(element, "details") as HTMLDetailsElement | null)?.open,
	]);
}

/**
 * Whether `step` acts on a canvas (the target, one in it, or one under the
 * point): what it draws shows in no mutation, so no reaction says nothing.
 */
function onCanvas(step: Step, target: Element | undefined): boolean {
	if (!target) return false;
	if (target.localName === "canvas" || target.querySelector("canvas"))
		return true;
	const at = "ref" in step ? step.ref : undefined;
	if (at === undefined || !isPoint(at)) return false;
	return target.ownerDocument
		.elementsFromPoint(at.x, at.y)
		.some((element) => element.localName === "canvas");
}

/**
 * Run a step (`act`), which may submit a form in `near`'s document,
 * however the page reacts to its events (a click, a key, typing, a
 * choice), and stop any submission during it that the page lets the
 * browser send and that would put a secret field's value into the address
 * (`leaksSecret`: a form sent with GET). Heard after the page's own
 * handlers (on the window, and on the shadow root `near` is in, as a
 * submit event is not composed): a form the page sends by script goes on.
 * A page handler that stops the event's propagation without cancelling it
 * hides the submission. Throws when it stopped one.
 */
async function guardSubmit<T>(
	near: Element,
	act: () => T | Promise<T>,
): Promise<T> {
	const view = near.ownerDocument.defaultView;
	const root = near.getRootNode();
	const targets: EventTarget[] = view ? [view] : [];
	if (root !== near.ownerDocument) targets.push(root);
	let stopped = false;
	const listener = (event: Event) => {
		const form = event.target as HTMLFormElement | null;
		if (event.defaultPrevented || form?.localName !== "form") return;
		const submitter = (event as SubmitEvent).submitter ?? undefined;
		if (!leaksSecret(form, submitter)) return;
		event.preventDefault();
		stopped = true;
	};
	for (const target of targets) target.addEventListener("submit", listener);
	let result: T;
	try {
		result = await act();
	} finally {
		for (const target of targets)
			target.removeEventListener("submit", listener);
	}
	if (stopped) throw new StepError(`${LEAKS_SECRET} It was not sent.`);
	return result;
}

/** An editor whose text is as before is looked at again so often, this far apart: some draw it a moment later. */
const EDIT_LOOKS = 5;
const EDIT_LOOK_MS = 30;

/** `text` without its spaces and line breaks, which an editor draws its own way. */
const letters = (text: string) => text.replace(/[\s\u200b\u2060\ufeff]+/g, "");

/** The error where an edit was not made (`Edited`), and what was typed before. */
const stoppedTyping = (why: "lost" | "secret", field: Element, typed: string) =>
	new StepError(
		`${
			why === "secret"
				? "The page made it a field the user must type into themselves"
				: field.isConnected
					? "The page moved the focus out of the field while it was typed into, so this stopped"
					: "The page replaced the field while it was typed into, so this stopped"
		}. ${typed}.`,
	);

/** A step as an Allow is compared with it: a point as the AI app gave it, also where its frame moved in the page meanwhile (what is there is compared too). */
const stepJson = (step: Step): string =>
	JSON.stringify(step, (_key, value: unknown) =>
		typeof value === "object" && value !== null && "inTab" in value
			? value.inTab
			: value,
	);

/**
 * The caret at the end of the editor `field`, where the selection is not in
 * it: Firefox does not move it with a focus a script gives in a page that
 * is not in front, and a character then goes nowhere.
 */
function caretIn(field: Element): void {
	if ((field as HTMLElement).isContentEditable !== true) return;
	const document = field.ownerDocument;
	// In a shadow root the document's selection names only its host in Chrome.
	const root = field.getRootNode() as Document | ShadowRoot;
	const selection =
		(root as Document).getSelection?.() ?? document.getSelection();
	if (
		!selection ||
		(selection.anchorNode && inFlat(selection.anchorNode, field))
	)
		return;
	const range = document.createRange();
	range.selectNodeContents(field);
	range.collapse(false);
	selection.removeAllRanges();
	selection.addRange(range);
}

/** The texts in the editor `field` the user can edit: not a placeholder's, nor a widget's. */
function editableTexts(field: Element): Text[] {
	const texts: Text[] = [];
	const walker = field.ownerDocument.createTreeWalker(field, 4 /* SHOW_TEXT */);
	for (let node = walker.nextNode(); node; node = walker.nextNode())
		if (
			/[^\s\u200b\ufeff]/.test(node.nodeValue ?? "") &&
			(node.parentElement as HTMLElement | null)?.isContentEditable === true
		)
			texts.push(node as Text);
	return texts;
}

/**
 * Whether the selection of the editor `field` is where typing needs it:
 * around all its text (`all`), or behind it. Also true where that cannot
 * be told (no selection in it, as Chrome says for one in a shadow root).
 */
function selectsText(field: Element, selection: Selection, all: boolean) {
	if (selection.rangeCount === 0) return true;
	const range = selection.getRangeAt(0);
	if (!inFlat(range.startContainer, field)) return true;
	const texts = editableTexts(field);
	const first = texts[0];
	const last = texts.at(-1);
	if (!first || !last) return true;
	const start = first.data.search(/[^\s\u200b\ufeff]/);
	const end = last.data.replace(/[\s\u200b\ufeff]+$/, "").length;
	return all
		? range.comparePoint(first, start) === 0 &&
				range.comparePoint(last, end) === 0
		: range.collapsed && range.comparePoint(last, end) <= 0;
}

/** The last paragraph of the editor `field`, where text is added: behind it, Firefox begins a new one. Not in a `div`: Draft.js loses track of text put into its own. */
function lastBlock(field: Element): Element {
	let block = field;
	for (;;) {
		const last = block.lastChild;
		if (
			last?.nodeType !== 1 ||
			!/^(?:p|h[1-6]|li|ul|ol|blockquote)$/.test((last as Element).localName) ||
			(last as HTMLElement).isContentEditable !== true
		)
			return block;
		block = last as Element;
	}
}

/** CodeMirror's Vim mode, where keys are commands (Ctrl+A counts a number up). */
const inVimMode = (field: Element): boolean =>
	field
		.closest(".cm-editor")
		?.matches(":has(.cm-vimMode, .cm-vim-panel, .cm-fat-cursor)") === true;

/** The native value setter, which frameworks' trackers see. */
function setValue(
	field: HTMLInputElement | HTMLTextAreaElement,
	value: string,
): void {
	const proto = Object.getPrototypeOf(field) as object;
	const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
	if (setter) setter.call(field, value);
	else field.value = value;
}

export interface EngineOptions extends Partial<OutlineOptions> {
	/** The waits' times (tests shorten them). */
	waits?: Partial<Waits>;
	/** The clock of the waits: the worker's in a hidden tab (`control.ts`). */
	tick?: Tick;
	/** A request whose origin is checked is about to run (`control.ts` shows the frame). */
	onRun?: (request: RunRequest) => void;
}

type PageState = (string | number | boolean | undefined)[];

/**
 * What a click can change that no mutation shows: the fields' values and
 * states, the page's scroll position, open popovers, in the document and
 * in `roots` (open shadow roots, same-origin frames). `own` is the field a
 * typing step fills: its new value is the engine's doing. A list compared
 * item by item (`sameState`): a wait reads it every `POLL_MS`, and a
 * page's long texts are not copied into one string each time.
 */
function pageState(
	document: Document,
	own?: Element,
	roots: readonly (Document | ShadowRoot)[] = [],
): PageState {
	const state: PageState = [];
	let popovers = 0;
	for (const root of [document, ...roots]) {
		try {
			for (const field of root.querySelectorAll("input, select, textarea")) {
				if (field === own) continue;
				const f = field as HTMLInputElement & HTMLSelectElement;
				state.push(f.value, f.checked, f.selectedIndex);
			}
			if (root.nodeType !== 9) continue;
			popovers += Array.from(root.querySelectorAll(":popover-open")).filter(
				(popover) => !isOwn(popover),
			).length;
		} catch {
			// No `:popover-open` in this browser, or a frame gone meanwhile.
		}
		const view = (root as Document).defaultView;
		if (root.nodeType === 9) state.push(view?.scrollX, view?.scrollY);
	}
	state.push(popovers);
	return state;
}

/** Whether `text` has the words of `other` in their order, with others between them or none. */
function hasWordsOf(text: string, other: string): boolean {
	const words = other.split(" ");
	let next = 0;
	for (const word of text.split(" ")) if (word === words[next]) next++;
	return next === words.length;
}

const sameState = (a: PageState, b: PageState): boolean =>
	a.length === b.length && a.every((value, index) => value === b[index]);

/** A link's address as the browser resolves it (`<base>` included); undefined: not a link. */
function addressOf(target: Element): string | undefined {
	if (target.localName !== "a" && target.localName !== "area") return undefined;
	return (target as HTMLAnchorElement).href || undefined;
}

/** What shows the page is busy: a spinner or a bar with no value, a region marked busy. */
const BUSY =
	'[role="progressbar"]:not([aria-valuenow]), progress:not([value]), [aria-busy="true"]';

/**
 * The busy indicators shown in the page and its open shadow roots: one
 * more after a step than before it is work the step started (a dialog's
 * content loading, a route's data), and the answer waits for it.
 */
function busyCount(
	document: Document,
	roots: readonly (Document | ShadowRoot)[] = [],
): number {
	let count = 0;
	for (const root of [document, ...roots]) {
		try {
			for (const element of root.querySelectorAll(BUSY)) {
				if (isOwn(element)) continue;
				const shown =
					typeof element.checkVisibility === "function"
						? element.checkVisibility({ visibilityProperty: true })
						: element.getClientRects().length > 0;
				if (shown) count++;
			}
		} catch {
			// A frame gone meanwhile.
		}
	}
	return count;
}

/** The document timeline's time now; undefined where there is none. */
function timelineNow(document: Document): number | undefined {
	const now = document.timeline?.currentTime;
	return typeof now === "number" ? now : undefined;
}

/**
 * The text `element` shows, spaced and cut to `MAX_COVER_NAME`: the
 * rendered text where there is layout (no script, style or hidden text),
 * else its text nodes outside script and style.
 */
function visibleText(element: Element): string {
	const rendered = (element as HTMLElement).innerText;
	const text =
		typeof rendered === "string"
			? rendered
			: [...element.querySelectorAll("*")].some((one) =>
						["script", "style"].includes(one.localName),
					)
				? ""
				: (element.textContent ?? "");
	return text.replace(/\s+/g, " ").trim();
}

/**
 * Whether a CSS transition or animation that started since `since` (the
 * document timeline's time) still runs and ends within `within` ms: a
 * dialog fading in, a panel sliding open. Endless ones (a spinner) do not
 * count.
 */
function animating(document: Document, since: number, within: number): boolean {
	const now = document.timeline?.currentTime;
	if (typeof now !== "number" || typeof document.getAnimations !== "function")
		return false;
	try {
		for (const animation of document.getAnimations()) {
			if (animation.playState !== "running") continue;
			const start = animation.startTime;
			if (typeof start === "number" && start < since) continue;
			const end = animation.effect?.getComputedTiming().endTime;
			if (typeof end !== "number" || !Number.isFinite(end)) continue;
			if (typeof start === "number" && start + end - now > within) continue;
			return true;
		}
	} catch {
		// An animation's effect gone meanwhile.
	}
	return false;
}

/** At most this long a step waits for what its element is in to finish opening (in a tab in the background it never does). */
const OPENING_MS = 600;
/** What a dialog or a panel opens with; not a colour, which changes under the pointer. */
const OPENS_BY =
	/^(?:opacity|transform|translate|scale|visibility|display|top|right|bottom|left|inset|width|height|max-height|grid-template-rows|clip-path)/;

/**
 * Whether something `element` is in still fades or slides: a dialog that
 * opens ignores its own Close until it is there (Bootstrap's). Endless
 * animations do not count, nor does the element's own.
 */
function opening(element: Element): Animation[] {
	const document = element.ownerDocument;
	if (typeof document.getAnimations !== "function") return [];
	return document.getAnimations().filter((animation) => {
		if (animation.playState !== "running") return false;
		const effect = animation.effect as KeyframeEffect | null;
		const target = effect?.target;
		if (!effect || !target || target === element || !inFlat(element, target))
			return false;
		const property = (animation as CSSTransition).transitionProperty;
		if (property !== undefined && !OPENS_BY.test(property)) return false;
		const end = effect.getComputedTiming().endTime;
		return typeof end === "number" && Number.isFinite(end) && end <= 2_000;
	});
}

/** Whether the element can be acted on now: there, enabled, and (with layout) visible. */
function actionable(
	element: Element,
	layout: boolean,
	rules: () => HoverRules,
): boolean {
	if (!element.isConnected) return false;
	if (isDisabled(element)) return false;
	if (!layout) return true;
	const rect = element.getBoundingClientRect();
	// One the page shows only on hover is there while its row is.
	return (
		rect.width > 0 ||
		rect.height > 0 ||
		hoverRow(element, rules()) !== undefined
	);
}

const newToken = () =>
	Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");

/** Text as `wait_for` compares it: spaces collapsed, case ignored. */
const plainText = (text: string) =>
	text.replace(/\s+/g, " ").trim().toLocaleLowerCase();

/** A page's lines (for the changes after an action), and whether the walk ran out of time. */
interface Lines {
	tree: Rendered[];
	stopped: boolean;
}

/** The engine of one document. */
export class Engine {
	readonly refs: Refs;
	readonly #document: Document;
	readonly #options: EngineOptions;
	/**
	 * Questions asked: token → what the user was asked about (`consent.ts`;
	 * one step's question is a batch of one).
	 */
	readonly #asked = new Map<string, Asked>();
	/**
	 * The last step the page did not react to, when, its controls' state
	 * then, and a watch on its mutations since: the same step again, with
	 * the page unchanged, is not done.
	 */
	#dead:
		| {
				step: string;
				at: number;
				state: PageState;
				roots: (Document | ShadowRoot)[];
				watch: Mutations;
		  }
		| undefined;
	/**
	 * Batches that asked for their changes: id → the page's lines before
	 * their first step, kept while a question or an address move splits
	 * the batch into runs. Read again at the end even when no mutation was
	 * seen: a typed value, a ticked box or a shadow root's change shows
	 * none to the document.
	 */
	readonly #batches = new Map<string, Lines>();
	/** One walk for a question's or a check's lookups by role and name (`#oneWalk`). */
	#walkMemo: { walk?: { lines: Rendered[]; stopped: boolean } } | undefined;
	/** Element numbers for questions' states (`#idOf`). */
	readonly #ids = new WeakMap<Element, number>();
	#lastId = 0;
	/** The page went away (`pagehide`): nothing more runs in it. */
	#left = false;
	/**
	 * `beforeunload` came: the page may be leaving, or not (a download, a
	 * navigation the page or the browser cancelled). The batch ends at
	 * the step, and the worker sees whether another page came (finding 3
	 * of iteration 59): no "It went to another page" for a page that stayed.
	 */
	#leaving = false;
	readonly #waits: Waits;
	readonly #tick: Tick;
	/** Animations waited out once (`OPENING_MS`): in a tab in the background they stand still. */
	readonly #stuck = new WeakSet<Animation>();
	/** The pointer's presses, moves and releases (`pointer.ts`). */
	readonly #pointer: Pointer = new Pointer(
		(ms) => this.#tick(ms),
		() => this.#focus,
	);
	/** Tells the page of the focus while its window is not in front (`focus.ts`). */
	readonly #focus = new PageFocus(() => this.#document);
	/** The page went away or may be going: no more waiting on it. */
	#going(): boolean {
		return this.#left || this.#leaving;
	}

	/** When the user last clicked or pressed a key in the page. */
	#userInput = 0;
	/** The page is a frame in a checkout page (`RunRequest.inCheckout`). */
	#inCheckout = false;
	/** When the user last pressed Stop in the frame. */
	#stoppedAt = 0;
	/**
	 * The open shadow roots and same-origin frames' documents the last walk
	 * went into (`Walker.roots`): the waits, the page's state and the
	 * user-input watch cover them as well as the document.
	 */
	#roots: (Document | ShadowRoot)[] = [];
	/** The windows whose user input is heard (the top one and same-origin frames'). */
	readonly #heard = new WeakSet<object>();
	/** The newest run's id: an older run still in the page ends at its next step. */
	#active: string | undefined;
	/** The run going on in the page now (the next one waits for it to end). */
	#activeRun: Promise<unknown> | undefined;
	/** The id of the run whose steps are going on. */
	#executing: string | undefined;
	/** Runs the worker cancelled (`cancel`), the last few. */
	readonly #cancelled = new Set<string>();
	/** A click for typing at a point put the focus in no field here before: such typing is weighed as shortcuts from then on. */
	#noField = false;
	/** The step sent a key that only it found out would ask: a character to the page itself, no field having the focus, or a risky one after others. */
	#unaskedKey = false;
	/** What the step kinds' rows (`steps.ts`) do in the page: the engine's own lookups and actions. */
	readonly #page: StepPage = {
		resolve: (spot, use) => this.#resolve(spot, use),
		reach: (resolved, scroll) => this.#reach(resolved, scroll),
		pointer: this.#pointer,
		target: (step, focus) => this.#target(step, focus),
		focused: () => deepActive(this.#document),
		describe: (element) => this.#describe(element),
		keys: (text) => this.#keys(text),
		chosen: (select, values) => this.#chosen(select, values),
		click: (element, double, point) => this.#click(element, double, point),
		type: (resolved, text, clear, submit, run) =>
			this.#type(resolved, text, clear, submit, run),
		keysToPage: () => this.#noField,
		typeKeys: (resolved, text, run) => this.#typeKeys(resolved, text, run),
		select: (select, chosen) => this.#select(select, chosen),
		press: (keys, element, run) => this.#pressAll(keys, element, run),
		scroll: (step) => this.#scroll(step),
		waitFor: (text, gone, started, until, timeout, within) =>
			this.#waitFor(text, gone, started, until, timeout, within),
	};

	constructor(
		document: Document,
		options: EngineOptions = {},
		refs = new Refs(),
	) {
		this.#document = document;
		this.#options = options;
		this.#waits = { ...WAITS, ...options.waits };
		this.#tick = options.tick ?? timerTick;
		this.refs = refs;
		this.#hear(document.defaultView);
		document.defaultView?.addEventListener("pagehide", () => {
			this.#left = true;
		});
		document.defaultView?.addEventListener("beforeunload", () => {
			this.#leaving = true;
		});
	}

	/** Hear the user's own input in `view` (the top window, a same-origin frame's). */
	#hear(view: Window | null | undefined): void {
		// Per document: a frame's window object stays when it loads another page.
		if (!view || this.#heard.has(view.document)) return;
		this.#heard.add(view.document);
		this.#focus.watch(view);
		for (const type of USER_EVENTS)
			view.addEventListener(
				type,
				(event) => {
					// A press on the extension's own frame (its Stop) is not the user using the page.
					if (event.isTrusted && !isOwn(event.target as Node | null))
						this.#userInput = Date.now();
				},
				{ capture: true, passive: true },
			);
	}

	/** The roots a walk went into: kept for the waits, frames' windows heard, those of frames not read too. */
	#walked({ roots, unread }: Pick<Outline, "roots" | "unread">): void {
		this.#roots = roots;
		for (const root of [...roots, ...unread])
			if (root.nodeType === 9) {
				try {
					this.#hear((root as Document).defaultView);
				} catch {
					// A frame gone meanwhile.
				}
			}
	}

	/** The roots of the last walk still in the page. */
	#scope(): (Document | ShadowRoot)[] {
		return this.#roots.filter((root) =>
			root.nodeType === 9
				? (root as Document).defaultView !== null
				: (root as ShadowRoot).host.isConnected,
		);
	}

	/**
	 * The page's whole text without a walk (the page's, the roots' the last
	 * walks went into): what `wait_for` reads where a walk ran out of time.
	 * It may hold text the outline would leave out (a shadow root's hidden
	 * parts), never less, so a text still on the page is not reported gone.
	 */
	#allText(): string {
		const parts = [this.#document.body?.innerText ?? ""];
		for (const root of this.#scope())
			if (root !== this.#document)
				parts.push(
					root.nodeType === 9
						? ((root as Document).body?.innerText ?? "")
						: (root.textContent ?? ""),
				);
		return parts.join("\n");
	}

	/**
	 * The run going on is to end: the worker cancelled it (`run`: its id;
	 * none: whichever is going on), as when the AI app cancelled its call or
	 * the page did not answer in time. Unlike `stop`, later runs go on.
	 */
	cancel(run?: string): void {
		const id = run ?? this.#executing;
		if (id === undefined) return;
		this.#cancelled.add(id);
		while (this.#cancelled.size > 16) {
			const oldest = this.#cancelled.values().next().value;
			if (oldest === undefined) break;
			this.#cancelled.delete(oldest);
		}
	}

	/** The run going on was cancelled, or a newer one came: it ends at its next step. */
	#over(): boolean {
		const id = this.#executing;
		return id !== undefined && (this.#active !== id || this.#cancelled.has(id));
	}

	get key(): string {
		return this.refs.key;
	}

	/** Whether `node` is the extension's own, not the page's (`control-frames.ts` asks). */
	isOwn(node: Node): boolean {
		return isOwn(node);
	}

	/** The user pressed Stop in the frame: a running batch ends as for their own input, saying so. */
	stop(): void {
		this.#stoppedAt = Date.now();
		this.#userInput = Math.max(this.#userInput, this.#stoppedAt);
	}

	/** The outline of the page, or of `ref`'s element; `max`, `find`, `only` as the request asks. */
	snapshot(
		options: SnapshotOptions = {},
	): Snapshot & Pick<Outline, "interactive" | "elements"> {
		return this.#snapshotOf(
			options.ref === undefined
				? undefined
				: this.#resolve(options.ref, "view").element,
			options,
		);
	}

	/**
	 * The page as it is now after a stale page key or reference (`stale`):
	 * the element, where only its name changed, else the whole page with
	 * `options` but no `ref`.
	 */
	#staleSnapshot(
		stale: StaleRef | undefined,
		options: SnapshotOptions = {},
	): Snapshot {
		const { ref: _, find, ...rest } = options;
		const {
			interactive: __,
			elements: ___,
			...snapshot
		} = stale?.element?.isConnected
			? this.#snapshotOf(stale.element, rest)
			: this.#snapshotOf(undefined, {
					...rest,
					...(find === undefined ? {} : { find }),
				});
		return snapshot;
	}

	/** The outline of `element`, else of the whole page. */
	#snapshotOf(
		element: Element | undefined,
		options: SnapshotOptions,
	): Snapshot & Pick<Outline, "interactive" | "elements"> {
		const document = this.#document;
		// Its frame went to such an address since (the same document, `pushState`).
		const refused = element && frameRefusal(element);
		if (refused) throw new StepError(refused);
		const root: Element = element ?? document.body ?? document.documentElement;
		// A max that is not a positive number is no max: the default.
		const asked = options.max;
		const max =
			typeof asked === "number" && Number.isFinite(asked) && asked > 0
				? Math.min(Math.max(Math.floor(asked), MIN_OUTLINE), MAX_OUTLINE)
				: (this.#options.maxChars ?? DEFAULT_OUTLINE);
		const result = outline(root, this.refs, {
			...this.#options,
			maxChars: max,
			...(options.find === undefined ? {} : { find: options.find }),
			...(options.only === undefined ? {} : { only: options.only }),
		});
		// A snapshot of one element went into its part only.
		if (element === undefined) this.#walked(result);
		return {
			key: this.key,
			url: document.location.href,
			title: document.title,
			outline: result.outline,
			cut: result.cut,
			folded: result.folded,
			stopped: result.stopped,
			...(result.matches === undefined ? {} : { matches: result.matches }),
			interactive: result.interactive,
			elements: result.elements,
		};
	}

	/**
	 * Run a request's steps; the answer says how far it got. One run at a
	 * time: a newer run ends an older one still going (the worker stopped
	 * waiting for it) at its next step, and waits for it to end.
	 */
	async run(request: RunRequest): Promise<RunResult> {
		const id = request.run ?? newToken();
		if (this.#cancelled.has(id))
			return {
				key: this.key,
				url: this.#document.location.href,
				steps: [],
				error: { index: 0, message: CANCELLED },
				lastRef: this.refs.last,
			};
		const before = this.#activeRun;
		this.#active = id;
		const mine = (async () => {
			await before?.catch(() => undefined);
			this.#executing = id;
			try {
				if (request.refsFrom !== undefined) this.refs.startAt(request.refsFrom);
				const result = await this.#run(request);
				result.lastRef = this.refs.last;
				return result;
			} finally {
				if (this.#executing === id) this.#executing = undefined;
			}
		})();
		this.#activeRun = mine;
		return mine;
	}

	async #run(request: RunRequest): Promise<RunResult> {
		const document = this.#document;
		const location = document.location;
		const result: RunResult = { key: this.key, url: location.href, steps: [] };
		/** The worker's page key is another document's: this page is read instead, once checked. */
		const staleKey = request.key !== undefined && request.key !== this.key;
		// A reference is valid only with its page key: without one, none is looked up.
		const usesRefs =
			request.snapshot?.ref !== undefined ||
			request.steps.some((step) =>
				step.op === "wait_for"
					? typeof step.within === "string"
					: step.ref !== undefined,
			);
		if (usesRefs && request.key === undefined)
			return {
				...result,
				error: {
					index: 0,
					message:
						"A ref needs its page key: give page from the snapshot's first line.",
				},
			};
		if (location.origin !== request.origin)
			return {
				...result,
				error: {
					index: 0,
					message:
						"The page in the tab is now of another site. Call browser_snapshot again.",
				},
			};
		this.#inCheckout = request.inCheckout === true;
		setOwnPath(this.#document.defaultView, request.path);
		// Stop holds in this document until the site is switched on again after it.
		if (
			this.#stoppedAt > 0 &&
			!(request.since !== undefined && request.since > this.#stoppedAt)
		)
			return { ...result, error: { index: 0, message: STOPPED } };
		if (request.describe) {
			if (staleKey)
				return { ...result, error: { index: 0, message: STALE_PAGE } };
			if (withoutHash(location.href) !== withoutHash(request.href))
				return { ...result, moved: location.href };
			// Whatever the other steps find: "refused" must not say more of the
			// page than that one step's own element (review of PR 348).
			const never = this.#refusedStep(request.steps);
			if (never !== undefined) return { ...result, error: never };
			const asked = this.#batchQuestion(request.steps);
			if (asked === undefined) return result;
			return "ask" in asked
				? { ...result, ask: asked.ask }
				: { ...result, error: asked.error };
		}
		if (staleKey) {
			// Read only at the address the worker checked; another one it checks first.
			if (withoutHash(location.href) !== withoutHash(request.href))
				return { ...result, moved: location.href };
			this.#options.onRun?.(request);
			try {
				return {
					...result,
					error: { index: 0, message: STALE_PAGE, stale: "page" },
					snapshot: this.#staleSnapshot(undefined, request.snapshot),
				};
			} catch {
				return { ...result, error: { index: 0, message: PAGE_CHANGED } };
			}
		}
		this.#options.onRun?.(request);
		// A download or a cancelled navigation fires `beforeunload` and stays.
		this.#left = false;
		this.#leaving = false;
		// A page just loaded may still be drawing: its read waits until it is quiet.
		if (request.quiet && request.steps.length === 0) await this.#quietPage();
		const context = this.#context();
		/**
		 * The address moved from the one the worker checked (a script's
		 * `pushState` on a single-page site): stop, so the worker checks the
		 * new one (blocked, on, granted) before anything else is read or done.
		 */
		const moved = () => {
			if (withoutHash(location.href) === withoutHash(request.href))
				return false;
			result.url = location.href;
			result.moved = location.href;
			return true;
		};
		const wanted = request.changes;
		let batch: Lines | undefined;
		/** No lines from before the batch (lost, or they could not be read). */
		let lost = false;
		/** The batch's lines before its first step, read once its address is checked. */
		const baseline = () => {
			if (wanted === undefined || batch !== undefined || lost) return;
			batch = this.#batches.get(wanted.batch);
			if (batch !== undefined) return;
			// A later run whose first one the page no longer has: no false "Nothing changed."
			if (!wanted.first) {
				lost = true;
				return;
			}
			try {
				batch = this.#tree();
			} catch {
				lost = true;
				return;
			}
			this.#batches.set(wanted.batch, batch);
			while (this.#batches.size > 4) {
				const oldest = this.#batches.keys().next().value;
				if (oldest === undefined) break;
				this.#batches.delete(oldest);
			}
		};
		const started = Date.now();
		/** The reference a step found stale: the answer carries the page (or the element) as it is now. */
		let stale: StaleRef | undefined;
		const level = levelOf(request.ask);
		// "Never ask (YOLO)": the worker says so per run, and ends the run when it goes off.
		const yolo = request.neverAsk === true;
		/** What the user allowed (undefined: a token this page does not know). */
		const allowed =
			request.allowed === undefined
				? undefined
				: this.#asked.get(request.allowed.token);
		// Level 3: one question for the call (decision 5).
		// After an allowed step only waits still run (`waitsOnly`): nothing to ask.
		if (
			asksFirst(level, yolo) &&
			request.allowed === undefined &&
			request.waitsOnly === undefined &&
			!moved()
		) {
			baseline();
			const asked = this.#batchQuestion(request.steps);
			if (asked && "ask" in asked) {
				result.ask = asked.ask;
				return result;
			}
			if (asked) {
				result.error = asked.error;
				stale = asked.stale;
			}
		}
		// A batch's Allow this page does not know (a reload while the user was
		// asked): not the page it was for.
		if (
			request.allowed?.offset !== undefined &&
			allowed === undefined &&
			request.steps.length > 0 &&
			!moved()
		)
			result.error = {
				index: 0,
				message: CHANGED_WHILE_ASKED,
				...(request.allowed.offset === 0 ? { changed: true as const } : {}),
			};
		// The page as it was when the batch was asked about, before any of its steps.
		if (allowed && !allowed.one && !allowed.verified && !moved()) {
			if (
				(request.allowed?.offset ?? 0) === 0 &&
				this.#sameAsAsked(allowed, request.steps)
			)
				allowed.verified = true;
			else
				result.error = {
					index: 0,
					message: CHANGED_WHILE_ASKED,
					changed: true,
				};
		}
		/**
		 * A step the user allowed ran, in this run or an earlier one: why the
		 * steps after it are not done. The waits right after it are: they do
		 * nothing in the page, and the AI app hears what the step led to.
		 */
		let waitsOnly = request.waitsOnly;
		this.#focus.begin();
		for (const [index, step] of request.steps.entries()) {
			if (result.error) break;
			// Before the look at the address: at another one the batch is over too.
			if (waitsOnly !== undefined && step.op !== "wait_for") {
				result.ended = { index, message: waitsOnly };
				break;
			}
			if (this.#over()) {
				result.ended = { index, message: CANCELLED };
				break;
			}
			if (moved()) {
				if (waitsOnly !== undefined) result.waitsOnly = waitsOnly;
				break;
			}
			baseline();
			if (index > 0 && this.#userInput >= started) {
				result.ended = {
					index,
					message: this.#stoppedAt >= started ? STOPPED : USER_ACTED,
				};
				break;
			}
			if (
				index > 0 &&
				request.budget !== undefined &&
				Date.now() - started >= request.budget
			) {
				result.ended = { index, message: TIME_UP };
				break;
			}
			/** The user allowed the step, and of the steps after it only waits are done (`consent.ts`). */
			let stop: "one" | "batch" | undefined;
			try {
				/** The step with its role and name found, now: the reference of its element (finding 1). */
				const real = this.#concrete(step);
				const risk = this.#risk(real);
				const cover = coverOf(
					allowed,
					request.allowed,
					index,
					this.#coverJson(
						step,
						real,
						allowed,
						(request.allowed?.offset ?? 0) + index,
					),
					() => this.#state(real),
				);
				// One step's Allow is used once it covered its step.
				if (cover?.one && request.allowed)
					this.#asked.delete(request.allowed.token);
				const facts = { level, acts: kindOf(step).acts, risk, cover };
				const decision = decide({ ...facts, yolo });
				if (
					yolo &&
					decision.do === "run" &&
					decide({ ...facts, yolo: false }).do !== "run"
				)
					result.unasked = true;
				if (decision.do === "refuse") {
					result.error = { index, message: decision.message };
					break;
				}
				if (decision.do === "changed") {
					result.error = { index, message: CHANGED_WHILE_ASKED };
					break;
				}
				if (decision.do === "ask") {
					result.ask = this.#question(
						index,
						step,
						real,
						decision.reasons,
						this.#state(real),
					);
					break;
				}
				if (decision.do === "run-then-stop") stop = decision.allowed;
				// The element the step acts on: focus moving to it is the engine's doing.
				const target =
					"ref" in real && real.ref !== undefined
						? this.#resolve(real.ref).element
						: (deepActive(document) ?? undefined);
				const kind = kindOf(real);
				const own = kind.fills ? target : undefined;
				const roots = this.#scope();
				/** The same step as the one the page did not react to a moment ago, nothing changed since. */
				const again = this.#isDead(real);
				const at = {
					target,
					own,
					before: target && !kind.fills ? quietState(target) : undefined,
					focused: deepActive(document),
					href: location.href,
					state: pageState(document, own, roots),
					roots,
					started,
					busy: busyCount(document, roots),
					timeline: timelineNow(document),
				};
				// Watched from before the step: a handler may change the page at once.
				const mutations = new Mutations(document, target, roots);
				this.#pointer.focused = undefined;
				this.#unaskedKey = false;
				let done: StepResult;
				let reacted: boolean | undefined;
				try {
					done = await this.#do(
						real,
						context.href,
						started,
						request.budget === undefined
							? Number.POSITIVE_INFINITY
							: started + request.budget,
						yolo ? "all" : risk.reasons,
						asksFirst(level, yolo),
					);
					result.steps.push(done);
					if (!done.left && !this.#going()) {
						const waited = await this.#wait(
							real,
							request.steps[index + 1],
							mutations,
							at,
							request.changes !== undefined || request.snapshot !== undefined,
						);
						if (waited.stillChanging) done.stillChanging = true;
						// The page moved the focus a moment later (a dialog that opened):
						// what it shows for that is in the answer too.
						if (
							!this.#left &&
							!this.#going() &&
							withoutHash(location.href) === withoutHash(request.href) &&
							this.#focus.follow()
						)
							await this.#tick(FOCUS_TOLD_MS);
						reacted =
							waited.reacted === undefined
								? undefined
								: waited.reacted || done.explained === true;
					}
				} finally {
					// A key that only the step found out would ask: asked about otherwise.
					if (yolo && this.#unaskedKey) result.unasked = true;
					mutations.stop();
				}
				if (done.left || this.#left) {
					done.left = true;
					break;
				}
				if (done.leaving || this.#leaving) {
					done.leaving = true;
					break;
				}
				const what = kind.unanswered(real);
				if (reacted === false && what !== undefined) {
					done.notes.push(
						`The page did not react to ${what} (no change seen).${again ? ` ${DID_NOTHING_AGAIN}` : ""}`,
					);
					this.#dead?.watch.stop();
					const scope = this.#scope();
					this.#dead = {
						step: this.#stepKey(real),
						at: Date.now(),
						state: pageState(document, undefined, scope),
						roots: scope,
						watch: new Mutations(document, undefined, scope),
					};
					if (index + 1 < request.steps.length)
						result.ended = { index: index + 1, message: NO_REACTION };
					break;
				}
				// One Allow, one step: the steps after it were planned before its
				// effect. A batch's Allow: up to its first risky step.
				if (stop !== undefined)
					waitsOnly = stop === "one" ? ALLOWED_ONE : ALLOWED_BATCH;
			} catch (error) {
				result.error = {
					index,
					message: error instanceof Error ? error.message : String(error),
				};
				if (error instanceof StaleRef) stale = error;
				break;
			}
		}
		// Stop during the last step's wait: the batch ended by it, though no step was left.
		if (
			this.#stoppedAt >= started &&
			!result.error &&
			!result.ended &&
			!result.ask
		)
			result.ended = { index: result.steps.length, message: STOPPED };
		// The batch goes on in another run (a question, an address move) or
		// in another document: its changes come at its end, or not at all.
		const last = result.steps.at(-1);
		if (result.moved !== undefined || result.ask || last?.left || last?.leaving)
			return result;
		// The batch is over here: its Allow is used up.
		if (allowed && !allowed.one && request.allowed)
			this.#asked.delete(request.allowed.token);
		// Nothing is read at an address the worker has not checked.
		if (withoutHash(location.href) !== withoutHash(request.href)) {
			if (!result.error) moved();
			return result;
		}
		result.url = location.href;
		/**
		 * A stale reference's answer: the page as it is now (or the element,
		 * where only its name changed), so the AI app needs no snapshot first.
		 */
		const staleAnswer = (found: StaleRef, index: number) => {
			try {
				result.snapshot = this.#staleSnapshot(found, request.snapshot);
			} catch {
				return;
			}
			const element = found.element?.isConnected === true;
			result.error = {
				index,
				message: element ? staleElement(found.ref) : STALE_PAGE,
				stale: element ? "element" : "page",
			};
		};
		/** The whole page goes in the answer: no list of changes beside it. */
		const wholePage =
			stale !== undefined && stale.element?.isConnected !== true;
		if (wanted !== undefined) {
			baseline();
			this.#batches.delete(wanted.batch);
			let found: Changes | undefined;
			try {
				const now =
					batch && !batch.stopped && !wholePage ? this.#tree() : undefined;
				if (batch && now && !now.stopped)
					found = changes(batch.tree, now.tree, {
						max: MAX_CHANGES,
						part: MAX_PART,
						// A part without a reference gets one for browser_snapshot, as a folded list does.
						refOf: (line) =>
							line.ref ??
							(line.element && line.role
								? this.refs.refFor(
										line.element,
										line.role,
										line.name ?? "",
										"view",
									)
								: undefined),
					});
			} catch {
				// The steps ran: their results stay, with the outline.
				found = undefined;
			}
			if (wholePage) {
				// The page's outline follows: it says what changed too.
			} else if (found === undefined) result.tooManyChanges = true;
			else {
				result.changes = found.text;
				if (found.kind !== "list") result.changesAs = found.kind;
			}
		}
		if (stale !== undefined && result.error !== undefined) {
			staleAnswer(stale, result.error.index);
			return result;
		}
		this.#tellFocus(request.steps, result);
		const outline =
			result.tooManyChanges ||
			(request.snapshot !== undefined &&
				result.changes === undefined &&
				!result.error);
		if (outline) {
			try {
				const {
					interactive: _,
					elements: __,
					...snapshot
				} = this.snapshot(request.snapshot ?? {});
				result.snapshot = snapshot;
			} catch (error) {
				// A snapshot of a reference that is stale: the page (or the element) now.
				if (error instanceof StaleRef && result.error === undefined) {
					result.error = {
						index: request.steps.length,
						message: PAGE_CHANGED,
					};
					staleAnswer(error, request.steps.length);
					return result;
				}
				result.error ??= {
					index: request.steps.length,
					message: error instanceof Error ? error.message : String(error),
				};
			}
		}
		return result;
	}

	/**
	 * The wait after `step`, by its kind (the performance plan): none for
	 * typing, a choice, a box, a field or a key other than Enter; a frame
	 * for a scroll; for a click, Enter or a submit, a reaction within
	 * `reaction` + `late` (a mutation, also in the shadow roots the target
	 * is in; the address; focus elsewhere than the target; the target's or
	 * the fields' state, the scroll position, a popover; navigating), then,
	 * after the last step, until `quiet` without a mutation (at most `cap`).
	 * A last step of another kind whose result is read (`read`) gets a
	 * short look for a reaction too, and its quiet. With a step after it,
	 * until that step's element can be acted on (at most `ready`). The
	 * user's own input ends any wait.
	 */
	async #wait(
		step: Step,
		next: Step | undefined,
		mutations: Mutations,
		at: {
			target: Element | undefined;
			own: Element | undefined;
			before: string | undefined;
			focused: Element | null;
			href: string;
			state: PageState;
			roots: (Document | ShadowRoot)[];
			started: number;
			/** The busy indicators shown before the step (`busyCount`). */
			busy: number;
			/** The document timeline's time before the step (`timelineNow`). */
			timeline: number | undefined;
		},
		read: boolean,
	): Promise<{ stillChanging: boolean; reacted: boolean | undefined }> {
		const waits = this.#waits;
		const document = this.#document;
		const start = Date.now();
		const elapsed = () => Date.now() - start;
		const user = () => this.#userInput >= at.started || this.#over();
		const kind = kindOf(step).wait(step, at.target);
		let stillChanging = false;
		let reacted: boolean | undefined;
		/** The step's time on the document timeline (animations started since count). */
		const since = at.timeline ?? 0;
		/**
		 * Still on its way (dogfood b): a busy indicator the step brought
		 * (more than before it), or a transition it started (a fade-in).
		 */
		const underway = () =>
			busyCount(document, at.roots) > at.busy ||
			animating(document, since, waits.cap);
		const reaction = () => {
			mutations.flush();
			const focused = deepActive(document);
			return (
				mutations.count > 0 ||
				this.#going() ||
				document.location.href !== at.href ||
				(focused !== at.focused &&
					focused !== null &&
					// Where the step's own press put it is no reaction.
					focused !== this.#pointer.focused &&
					(at.target === undefined || !inFlat(focused, at.target))) ||
				(at.target !== undefined &&
					at.before !== undefined &&
					quietState(at.target) !== at.before) ||
				!sameState(pageState(document, at.own, at.roots), at.state)
			);
		};
		const quiet = async () => {
			for (;;) {
				if (this.#going() || user()) return;
				mutations.flush();
				const still = Date.now() - Math.max(mutations.last, start);
				if (still >= waits.quiet && !underway()) return;
				if (elapsed() >= waits.cap) {
					stillChanging = true;
					return;
				}
				await this.#tick(
					Math.max(1, Math.min(waits.poll, waits.quiet - still)),
				);
			}
		};
		if (kind === "frame") await this.#tick(waits.scroll);
		if (kind === "reaction") {
			reacted = reaction();
			while (!reacted && !user() && elapsed() < waits.reaction + waits.late) {
				await this.#tick(waits.poll);
				reacted = reaction();
			}
			// The user's input came first, or a canvas may have drawn: no verdict on the page.
			if (!reacted && (user() || onCanvas(step, at.target)))
				reacted = undefined;
			if (reacted && next === undefined) {
				await quiet();
				// The answer reads the last step's result: a dialog a click
				// mounts late (a portal after a request) still counts, if it
				// comes within the reaction's time (dogfood b). Not where the
				// step brought something already: that is its result, and
				// waiting on took 0.4 s of most calls.
				const brought = mutations.brought((element) =>
					showsNow(element, this.#options),
				);
				const seen = mutations.count;
				while (
					!brought &&
					!stillChanging &&
					!this.#going() &&
					!user() &&
					elapsed() < waits.reaction + waits.late
				) {
					await this.#tick(waits.poll);
					mutations.flush();
					if (mutations.count !== seen) {
						await quiet();
						break;
					}
				}
			}
		} else if (next === undefined && read) {
			// The last step's result is read: a short look, as a search field's list may follow.
			let seen = mutations.count > 0;
			while (!seen && !user() && elapsed() < waits.reaction) {
				await this.#tick(waits.poll);
				mutations.flush();
				seen = mutations.count > 0;
			}
			if (seen) await quiet();
		}
		if (next !== undefined && reacted !== false)
			await this.#ready(next, at.started);
		return { stillChanging, reacted };
	}

	/**
	 * Until `step`'s element can be acted on, at most `ready`: for a click,
	 * typing or a choice there, enabled and visible; for a key or a scroll,
	 * there. At once if its reference is gone, or the user is using the
	 * page. An element by role and name: until exactly one shows (finding
	 * 1), as what the step before brought up may still be coming; the walk
	 * is made again only after a pause three times as long as it took.
	 */
	async #ready(step: Step, started: number): Promise<void> {
		if (!("ref" in step) || step.ref === undefined) return;
		const target = step.ref;
		// A drop target by role and name: until it shows too (review of PR 347).
		const spot = kindOf(step).also?.spot(step);
		const second = spot !== undefined && isNamed(spot) ? spot : undefined;
		// A point is where it is: nothing to wait for.
		if (isPoint(target) && second === undefined) return;
		const start = Date.now();
		/** When the page may be walked again for a role and name. */
		let next = 0;
		/** At the last look, what the element is in was still opening. */
		let opened = false;
		let moving: Animation[] | undefined;
		const layout = this.#options.layout !== false;
		const there = kindOf(step).ready === "there";
		// The style sheets read once per wait, not on every poll.
		let hover: HoverRules | undefined;
		const rules = () => {
			hover ??= new HoverRules();
			return hover;
		};
		for (;;) {
			let element: Element | undefined;
			let ready = false;
			let opens = false;
			if (isPoint(target)) ready = true;
			else if (isNamed(target)) {
				if (Date.now() >= next) {
					const began = performance.now();
					const quick = this.#quick(target);
					const [line, more] = quick ?? [];
					if (line?.ref !== undefined && more === undefined)
						element = line.element;
					else if (quick?.length !== 0) {
						const { found, stopped } = this.#lookup(
							target,
							points(step) ? "press" : true,
						);
						if (found.length === 1 && !stopped) element = found[0]?.element;
					}
					next =
						Date.now() +
						Math.max(this.#waits.poll, 3 * (performance.now() - began));
				}
			} else {
				const resolved = this.refs.resolve(target);
				if ("problem" in resolved) return;
				element = resolved.element;
			}
			if (
				element !== undefined &&
				(there ? element.isConnected : actionable(element, layout, rules))
			) {
				// Those of the first look: a part that keeps moving starts new ones.
				moving ??= opening(element).filter((one) => !this.#stuck.has(one));
				opens = moving.some((one) => one.playState === "running");
				if (opens && Date.now() - start >= OPENING_MS) {
					for (const one of moving) this.#stuck.add(one);
					opens = opened = false;
				}
				// Just open: the page hears of it with the next drawing.
				ready = !opens && !opened;
			}
			opened = opens;
			if (
				ready &&
				(second === undefined ||
					this.#spotElement(second, "place") !== undefined)
			)
				return;
			if (
				Date.now() - start >= this.#waits.ready ||
				this.#going() ||
				this.#userInput >= started ||
				this.#over()
			)
				return;
			await this.#tick(this.#waits.poll);
		}
	}

	/**
	 * Until the page has had no mutation for `quiet`, at most `readable`:
	 * the read after a navigation, whose page may still draw its content.
	 */
	async #quietPage(): Promise<void> {
		const start = Date.now();
		const watch = new Mutations(this.#document, undefined, this.#scope());
		try {
			for (;;) {
				watch.flush();
				const still = Date.now() - Math.max(watch.last, start);
				if (
					still >= this.#waits.quiet ||
					Date.now() - start >= this.#waits.readable ||
					this.#going() ||
					this.#over()
				)
					return;
				await this.#tick(Math.min(this.#waits.poll, this.#waits.quiet - still));
			}
		} finally {
			watch.stop();
		}
	}

	/**
	 * Where the focus is after a run whose last act was a key: the next key
	 * goes there, and a page moves it as it likes (a time field to its next
	 * part, a dialog to its first button). Read after the changes, whose
	 * walk gives the element its reference. In the error's text where that
	 * step failed.
	 */
	#tellFocus(steps: Step[], result: RunResult): void {
		const failed = result.error?.index;
		const last = steps
			.slice(0, failed === undefined ? result.steps.length : failed + 1)
			.findLastIndex(({ op }) => op !== "wait_for" && op !== "scroll");
		if (steps[last]?.op !== "key") return;
		const active = deepActive(this.#document);
		let where: string;
		if (
			active?.localName === "iframe" ||
			active?.localName === "frame" ||
			(active && frameRefusal(active) !== undefined)
		)
			where = "The focus is now in a frame of the page.";
		else if (!active || !holdsFocus(active) || isOwn(active))
			where = "Nothing in the page has the focus now.";
		else {
			const row = contextOf(active);
			where = `The focus is now on ${this.#shown(active)}${row === undefined ? "" : ` in ${JSON.stringify(cutText(row, MAX_COVER_NAME))}`}.`;
		}
		if (result.error && last === failed) result.error.message += ` ${where}`;
		else result.steps[last]?.notes.push(where);
	}

	/** The whole page's lines, for the changes after an action. */
	#tree(): Lines {
		const document = this.#document;
		const { tree, stopped, ...parts } = outlineTree(
			document.body ?? document.documentElement,
			this.refs,
			this.#options,
		);
		this.#walked(parts);
		return { tree, stopped };
	}

	/**
	 * The elements that show as `named` (finding 1 of iteration 59), on the
	 * walk the outline makes (what shows, in open shadow roots and
	 * same-origin frames too, long lists not folded): the lines of its role
	 * whose name is the one asked for (`sameName`), with a reference when
	 * `act` (an element a step can act on), and every line of the walk, for
	 * the candidates an error lists. A walk cut short proves no match unique.
	 * `press`: where no such element has a reference, one a page shows
	 * without a sign that it takes clicks (a calendar's cell whose clicks an
	 * element above it hears), with no control in it (a click might hit that).
	 */
	#lookup(
		named: Named,
		act: boolean | "press",
	): { found: Rendered[]; lines: Rendered[]; stopped: boolean } {
		const { lines, stopped } = this.#walkMemo?.walk ?? this.#namedWalk();
		const all = lines.filter((line) => showsAs(line, named));
		if (act === false) return { found: all, lines, stopped };
		const controls = all.filter((line) => line.ref !== undefined);
		const found =
			controls.length > 0 || act !== "press" || !SHOWN_ROLES.has(named.role)
				? controls
				: all.filter((line) => line.element && !holdsControl(line));
		return { found, lines, stopped };
	}

	/**
	 * The lines that show as `named`, found without a walk of the page
	 * (`linesNamed`); undefined: only a walk tells. The shadow roots and
	 * frames that came since are watched from then on, as after a walk.
	 */
	#quick(named: Named): Rendered[] | undefined {
		if (this.#walkMemo?.walk !== undefined) return undefined;
		const quick = linesNamed(
			this.#document,
			named.role,
			named.name,
			this.refs,
			this.#options,
		);
		if (quick) this.#walked(quick);
		return quick?.found;
	}

	/** The page's lines in walk order, for `#lookup`; kept in `#walkMemo` while one is open. */
	#namedWalk(): { lines: Rendered[]; stopped: boolean } {
		const document = this.#document;
		const { tree, stopped, ...parts } = outlineTree(
			document.body ?? document.documentElement,
			this.refs,
			this.#options,
		);
		this.#walked(parts);
		const lines: Rendered[] = [];
		const walk = (nodes: Rendered[]) => {
			for (const line of nodes) {
				lines.push(line);
				walk(line.children);
			}
		};
		walk(tree);
		const walked = { lines, stopped };
		if (this.#walkMemo) this.#walkMemo.walk = walked;
		return walked;
	}

	/**
	 * `work` with one walk for every role and name it looks up: a batch's
	 * question and its check after the Allow run without a pause, so the
	 * page cannot change between their lookups (review of PR 345).
	 */
	#oneWalk<T>(work: () => T): T {
		this.#walkMemo = {};
		try {
			return work();
		} finally {
			this.#walkMemo = undefined;
		}
	}

	/**
	 * The reference of the one element that shows as `named` now. None, or
	 * several (`Several`): a step error that lists them, or what shows of
	 * the role and what shows with the name, with their references, so the
	 * retry is one call. A walk cut short: only a reference will do.
	 */
	#refOfNamed(named: Named, press = false): string {
		const quick = this.#quick(named);
		if (quick?.length === 1 && quick[0]?.ref !== undefined) return quick[0].ref;
		const { found, lines, stopped } = this.#lookup(
			named,
			press ? "press" : true,
		);
		const [one] = found;
		const what = describe(named.role, named.name);
		if (found.length === 1 && one && !stopped) {
			const ref =
				one.ref ??
				(one.element &&
					this.refs.refFor(one.element, named.role, one.name ?? ""));
			if (ref !== undefined) return ref;
		}
		if (found.length > 1)
			throw new Several(
				`${found.length} elements show as ${what}, so none was chosen: ${candidates(
					// One without a sign that it takes clicks gets its reference here.
					found.map((line, at) =>
						line.ref === undefined && line.element && at < MAX_CANDIDATES
							? {
									...line,
									ref: this.refs.refFor(
										line.element,
										named.role,
										line.name ?? "",
									),
								}
							: line,
					),
				)}. Give the reference of the one you mean.`,
			);
		if (stopped)
			throw new StepError(
				`The page took too long to read to find ${what} only once${one ? ` (it has ${candidates([one])})` : ""}; give its reference from browser_snapshot (with find for a part).`,
			);
		const sameRole = lines.filter(
			(line) => line.role === named.role && line.ref !== undefined,
		);
		const sameNamed = lines.filter(
			(line) =>
				line.role !== named.role &&
				line.ref !== undefined &&
				sameName(line.name ?? "", named.name),
		);
		// The role and name show, but on no control (a row, a heading, a dialog).
		const shown = lines.find(
			(line) =>
				line.role === named.role &&
				line.ref === undefined &&
				sameName(line.name ?? "", named.name),
		);
		if (shown) {
			const controls: Rendered[] = [];
			const collect = (nodes: Rendered[]) => {
				for (const line of nodes) {
					if (line.ref !== undefined) controls.push(line);
					collect(line.children);
				}
			};
			collect(shown.children);
			throw new StepError(
				`${what} shows, but a step does not act on a ${named.role}: act on a control in it${controls.length > 0 ? `: ${candidates(controls)}` : ""}.`,
			);
		}
		const parts = [`No ${what} shows in the page now.`];
		if (sameNamed.length > 0)
			parts.push(`With that name: ${candidates(sameNamed)}.`);
		parts.push(
			sameRole.length > 0
				? `The ${named.role} elements that show: ${candidates(sameRole)}.`
				: `No ${named.role} element shows.`,
		);
		throw new StepError(parts.join(" "));
	}

	/** `step` with its element by role and name as the reference of the one element that shows so now. */
	#concrete(step: Step): Step {
		if (!("ref" in step) || !isNamed(step.ref)) return step;
		return { ...step, ref: this.#refOfNamed(step.ref, points(step)) } as Step;
	}

	/**
	 * `step` as a batch's question keeps it (`Asked.steps`) and as the run
	 * compares it (`coverOf`): its JSON, and for an element by role and name
	 * the element it named then (` @<id>`), or ` @?` where none showed so
	 * yet (an earlier step of the batch brings it up). A step that names
	 * another element now is not the one the user was asked about, so it is
	 * not covered (it asks again where it weighs anything). One asked about
	 * as ` @?` is covered as listed: the user saw its role and name, and it
	 * was risky for no reason then, so any reason now asks again.
	 */
	#coverJson(
		step: Step,
		real: Step,
		asked: Asked | undefined,
		place: number,
	): string {
		const json = stepJson(step);
		const unseen = `${json} @?`;
		if (asked !== undefined && !asked.one && asked.steps[place] === unseen)
			return unseen;
		return `${json}${this.#bound(step, real)}`;
	}

	/**
	 * The elements a step's JSON leaves open, as it names them now: for an
	 * element by role and name or a point (PR 7), ` @<id>` of the element
	 * (` @?` where none), and so for a drop target (`also`; review of PR
	 * 347), and for a key without one of the element with the focus
	 * (`focus`: where the batch's steps before it put it, as the question
	 * foresees it; now, when the step runs). So a key whose focus the page
	 * put elsewhere is asked about again, with the element it would act on.
	 * Tab and Escape act on none. The keys after a Tab in the same step: the
	 * elements they go to. Empty where the JSON names its elements by
	 * reference.
	 */
	#bound(step: Step, real: Step, focus?: Element): string {
		const open = (spot: Spot | undefined) =>
			spot !== undefined && (isNamed(spot) || isPoint(spot));
		const at = (element: Element | undefined) =>
			` @${element ? this.#idOf(element) : "?"}`;
		let bound = "";
		if (open("ref" in step ? step.ref : undefined))
			bound += at(this.#target(real));
		if (step.op === "key") {
			const keys = parseKeys(step.key);
			const start =
				step.ref === undefined
					? (focus ?? deepActive(this.#document) ?? this.#document.body)
					: this.#target(real);
			if (typeof keys !== "string" && start) {
				if (step.ref === undefined && keys.some(actsThere)) bound += at(start);
				for (const element of foreseen(keys, start)) bound += at(element);
			}
		}
		const also = kindOf(step).also;
		if (also && open(also.spot(step))) bound += at(this.#second(real));
		return bound;
	}

	/** A drop target by role and name (`also`) that does not show now. */
	#unseenSecond(step: Step): boolean {
		const spot = kindOf(step).also?.spot(step);
		return (
			spot !== undefined &&
			isNamed(spot) &&
			this.#spotElement(spot, "place") === undefined
		);
	}

	/**
	 * `step` as a batch's question sees it: with its element by role and
	 * name found (`real`; undefined where none shows yet), and its JSON as
	 * `#coverJson` makes it. Several that show so fail the question.
	 * `lost`: an earlier step of the batch acts on an element that does not
	 * show yet, so where the focus will be is not known; a step that acts
	 * where the focus is (a key without `in`) is then unseen too (review of
	 * PR 345: else it would be judged, and its Allow kept, for the field
	 * focused before). `focus`: where the steps before it put it.
	 */
	#asAsked(
		step: Step,
		lost = false,
		focus?: Element,
	): { real: Step | undefined; json: string } {
		const json = stepJson(step);
		const ref = "ref" in step ? step.ref : undefined;
		if (lost && ref === undefined && kindOf(step).atFocus)
			return { real: undefined, json: `${json} @?` };
		// A drop target an earlier step brings up: weighed when it runs.
		if (this.#unseenSecond(step))
			return { real: undefined, json: `${json} @?` };
		// A reference or a point (bound to the element there now, which the run's step must still hit).
		if (!isNamed(ref))
			return { real: step, json: json + this.#bound(step, step, focus) };
		try {
			const real = this.#concrete(step);
			return { real, json: json + this.#bound(step, real) };
		} catch (error) {
			if (error instanceof Several || !(error instanceof StepError))
				throw error;
			return { real: undefined, json: `${json} @?` };
		}
	}

	/**
	 * The element `target` names (`StepPage.resolve`). `use`: `act`, a
	 * control; `view`, a reference for reading too (a folded list's); `place`,
	 * any element that shows (a drop target: by role and name a heading or
	 * a row too).
	 */
	#resolve(target: Spot, use: RefKind | Use = "act"): Resolved {
		if (isPoint(target)) return this.#hit(target);
		if (isNamed(target))
			return use === "place"
				? this.#placeOfNamed(target)
				: this.#resolve(this.#refOfNamed(target), use);
		const ref = target;
		const resolved = this.refs.resolve(ref);
		if ("problem" in resolved) {
			if (resolved.problem === "unknown")
				throw new StepError(
					`No element ${ref} in this page. Use a ref from the last browser_snapshot.`,
				);
			throw new StaleRef(ref, resolved.renamed);
		}
		// A folded list's or a changed part's ref is for reading it, not for acting on.
		if (use === "act" && resolved.kind === "view")
			throw new StepError(
				`${ref} is a folded list or a part of the page, for browser_snapshot's ref; act on an element in it.`,
			);
		// The element must still be what the snapshot showed.
		const view = resolved.element.ownerDocument.defaultView;
		const role = roleOf(
			resolved.element,
			view ? view.getComputedStyle(resolved.element) : undefined,
		);
		// The row it is in too: a list drawn again on the same nodes moves a "Delete" to another row.
		const sameRow = contextOf(resolved.element) === resolved.context;
		if (role !== resolved.role || !sameRow) throw new StaleRef(ref);
		const name = nameOf(resolved.element, role);
		const text = wholeText(resolved.element, role);
		// An entry's name is only its first text: the rest tells its record.
		if (
			role !== "clickable" &&
			text !== undefined &&
			!sameEntry(resolved.text ?? "", text)
		)
			throw new StaleRef(ref, resolved.element);
		if (
			name !== resolved.name &&
			// A part of a clickable shown only while the pointer is over it.
			!(
				text !== undefined &&
				text === resolved.text &&
				(hasWordsOf(name, resolved.name) || hasWordsOf(resolved.name, name))
			)
		)
			throw new StaleRef(ref, resolved.element);
		return resolved;
	}

	/**
	 * The element at a point of the viewport (iteration 59, PR 7): what a
	 * click there would hit, through open shadow roots and same-origin
	 * frames. A frame of another site is refused (the extension does not
	 * act in it), as is a point out of the viewport or on nothing, and one
	 * where something else has scrolled since the last screenshot (`view.ts`).
	 */
	#hit(point: Point): Resolved {
		const document = this.#document;
		const view = document.defaultView;
		const where = pointName(point);
		if (!inViewport(document, point))
			throw new StepError(
				`The point ${where} is outside the page's viewport${view ? ` (${view.innerWidth}×${view.innerHeight} CSS pixels)` : ""}: give a point in the viewport, in CSS pixels (browser_screenshot's text states its size).`,
			);
		const hit = hitAt(document, point);
		// Before the frame's own refusal, which tells the AI app to use the same point.
		if (
			!("none" in hit) &&
			scrolledSince("frame" in hit ? hit.frame : hit.element)
		)
			throw new StepError(
				`The page has scrolled since the last screenshot, so something else may be at the point ${where} now: this step did nothing. Call browser_screenshot and take the point from the new picture, or use a reference from browser_snapshot.`,
			);
		if ("frame" in hit) {
			const path = framePath(hit.frame);
			throw new StepError(
				`The point ${where} is in a frame of another site${hit.address ? ` (${hit.address})` : ""}: ${path === undefined ? "browser control does not act in it, so nothing was done." : `nothing was done. To act there, call browser_snapshot with frame "${frameNameOf(path)}" and give its page key with the same point.`}`,
			);
		}
		if ("none" in hit)
			throw new StepError(`Nothing in the page is at the point ${where}.`);
		const { role, name } = this.#describe(hit.element);
		const around = this.#namedAround(hit.element);
		return {
			element: hit.element,
			role,
			name,
			point: hit.point,
			around,
			shown: this.#shown(around),
		};
	}

	/** An element as an answer names it (`#namedAround`'s), with its reference where the last snapshot gave it one. */
	#shown(at: Element): string {
		const { role, name } = this.#describe(at);
		const ref = this.refs.known(at);
		return `${describe(role, cutText(name, MAX_COVER_NAME))}${ref ? ` [${ref}]` : ""}`;
	}

	/** The element an answer names for one hit at a point: the control it is in, else the nearest with a reference or a role, else itself. */
	#namedAround(element: Element): Element {
		const control = activated(element);
		if (control !== element) return control;
		for (
			let node: Element | null = element;
			node;
			node = flatParentElement(node)
		) {
			if (this.refs.known(node) !== undefined) return node;
			// Its own role, not `#describe`'s tag-name fallback (review of PR 347:
			// a `button`'s role is its tag name too).
			const view = node.ownerDocument.defaultView;
			const role = roleOf(node, view ? view.getComputedStyle(node) : undefined);
			if (role !== "" && !PLAIN.has(role)) return node;
		}
		return element;
	}

	/**
	 * The one element that shows as `named` now, any element (a heading, a
	 * row): a drop target's. None or several: a step error that lists them.
	 */
	#placeOfNamed(named: Named): Resolved {
		const { found, lines, stopped } = this.#lookup(named, false);
		const what = describe(named.role, named.name);
		const [one] = found;
		if (found.length === 1 && one?.element && !stopped)
			return {
				element: one.element,
				role: named.role,
				name: one.name ?? "",
			};
		if (found.length > 1)
			throw new Several(
				`${found.length} elements show as ${what}, so none was chosen: ${candidates(found)}. Give the reference of the one you mean.`,
			);
		if (stopped)
			throw new StepError(
				`The page took too long to read to find ${what} only once; give its reference from browser_snapshot (with find for a part).`,
			);
		const sameRole = lines.filter((line) => line.role === named.role);
		throw new StepError(
			`No ${what} shows in the page now. ${sameRole.length > 0 ? `The ${named.role} elements that show: ${candidates(sameRole)}.` : `No ${named.role} element shows.`}`,
		);
	}

	/**
	 * Where the pointer presses on `resolved` (`StepPage.reach`): a point's
	 * own point, its element enabled; else as a click is checked.
	 */
	#reach(
		resolved: Resolved,
		scroll: "center" | "nearest" | "none" = "center",
	): { over: Element; point: Point } {
		if (resolved.point === undefined)
			return this.#clickable(resolved.element, scroll);
		const { role, name } = this.#describe(resolved.element);
		if (isDisabled(activated(resolved.element)))
			throw new StepError(`It is disabled: ${describe(role, name)}.`);
		return { over: resolved.element, point: resolved.point };
	}

	/** What the risk check knows of the page. */
	#context(): PageContext {
		return {
			href: this.#document.location.href,
			...(this.#inCheckout ? { inCheckout: true as const } : {}),
		};
	}

	/** The risk check's finding for `step`, whatever the site's level (`consent.ts` decides what asks). */
	#risk(step: Step, focus?: Element): Risk {
		// A hard rule for every kind of step, a hover and a scroll too.
		for (const element of [this.#target(step, focus), this.#second(step)]) {
			const refuse = element && frameRefusal(element);
			if (refuse) return { refuse, reasons: [] };
		}
		const context = this.#context();
		return kindOf(step).risk(step, this.#page, context, focus);
	}

	/**
	 * The element a step acts on: its ref's, or for a key without one the
	 * focused element (`focus`: the one an earlier step of a batch will
	 * have focused, for a question asked before it runs).
	 */
	#target(step: Step, focus?: Element): Element | undefined {
		const ref = "ref" in step ? step.ref : undefined;
		if (ref !== undefined)
			return this.#spotElement(ref, points(step) ? "press" : "act");
		if (!kindOf(step).atFocus) return undefined;
		const focused = focus ?? deepActive(this.#document);
		return focused && focused !== this.#document.body ? focused : undefined;
	}

	/** The element `spot` names now, if it names one (no step error): `#target`'s, and a row's second element's (`also`). */
	#spotElement(spot: Spot, use: Use | "press"): Element | undefined {
		if (isPoint(spot)) {
			try {
				return this.#hit(spot).element;
			} catch {
				return undefined;
			}
		}
		if (isNamed(spot)) {
			const { found, stopped } = this.#lookup(
				spot,
				use === "press" ? use : use === "act",
			);
			return found.length === 1 && !stopped ? found[0]?.element : undefined;
		}
		const resolved = this.refs.resolve(spot);
		return "problem" in resolved ? undefined : resolved.element;
	}

	/** The second element `step` acts on (a drag's drop target, `PageKind.also`), if it has one and it shows. */
	#second(step: Step): Element | undefined {
		const also = kindOf(step).also;
		return also ? this.#spotElement(also.spot(step), "place") : undefined;
	}

	/**
	 * Whether `step` is the one the page did not react to a moment ago,
	 * with nothing changed since: no mutation, the controls as they were.
	 */
	#isDead(step: Step): boolean {
		const dead = this.#dead;
		if (dead === undefined) return false;
		dead.watch.flush();
		if (
			Date.now() - dead.at >= DEAD_MS ||
			dead.watch.count > 0 ||
			!sameState(pageState(this.#document, undefined, dead.roots), dead.state)
		) {
			dead.watch.stop();
			this.#dead = undefined;
			return false;
		}
		return dead.step === this.#stepKey(step);
	}

	/** A step and the element it acts on, for "did nothing a moment ago". */
	#stepKey(step: Step): string {
		const element = this.#target(step);
		return `${stepJson(step)} ${element ? this.#idOf(element) : ""}`;
	}

	/** A number per element, so a question's state names the very element. */
	#idOf(element: Element): number {
		let id = this.#ids.get(element);
		if (id === undefined) {
			id = ++this.#lastId;
			this.#ids.set(element, id);
		}
		return id;
	}

	/**
	 * What must not change while the user is asked: the address, the step,
	 * the element it acts on (for a key without ref, the focused one), its
	 * form's values.
	 */
	#state(step: Step, focus?: Element): string {
		const parts: unknown[] = [this.#document.location.href, stepJson(step)];
		const element = this.#target(step, focus);
		parts.push(element ? this.#idOf(element) : null);
		// A drag's drop target too: an Allow is for the one the user was asked about.
		if (kindOf(step).also) {
			const second = this.#second(step);
			parts.push(second ? this.#idOf(second) : null);
		}
		if (element) {
			const target = activated(element);
			// Where it goes: an Allow is for the address the user was asked about.
			parts.push(
				addressOf(target) ?? null,
				["target", "formaction", "formmethod", "formtarget"].map((name) =>
					target.getAttribute(name),
				),
				// Where a key in a list lands: from the choice the user was asked about.
				(target as HTMLSelectElement).selectedIndex ?? null,
				target.getAttribute("aria-activedescendant"),
			);
			// The values the user was asked about: the form's in the flat tree
			// (fields in a component's shadow root too), without a form those
			// of the dialog or the main part it is in.
			const form =
				(target as HTMLButtonElement).form ??
				(closestFlat(target, "form") as HTMLFormElement | null);
			const area = form
				? undefined
				: (closestFlat(target, ASKED_AREA) ?? undefined);
			if (form)
				parts.push(
					["action", "method", "target"].map((name) => form.getAttribute(name)),
				);
			const fields = form ? formFields(form) : area ? fieldsIn(area) : [];
			if (form || area)
				parts.push(
					fields.map((field) => [
						field.getAttribute("name"),
						(field as HTMLInputElement).type,
						(field as HTMLInputElement).value,
						(field as HTMLInputElement).checked,
					]),
				);
		}
		return JSON.stringify(parts);
	}

	/**
	 * Where the focus will be after `step` runs, as the batch question
	 * judges a key without ref: a field typed into or chosen in, a
	 * focusable element clicked, a key's element, the next one after Tab.
	 */
	#focusAfter(step: Step, focus: Element | undefined): Element | undefined {
		return kindOf(step).focusAfter(step, this.#page, focus);
	}

	/** Whether the page is as it was when `batch` was asked about: its address, and every risky step's state. */
	#sameAsAsked(batch: Asked, steps: Step[]): boolean {
		return this.#oneWalk(() => this.#sameAsAskedNow(batch, steps));
	}

	#sameAsAskedNow(batch: Asked, steps: Step[]): boolean {
		if (withoutHash(this.#document.location.href) !== withoutHash(batch.href))
			return false;
		let focus: Element | undefined;
		let lost = false;
		try {
			for (const [index, step] of steps.entries()) {
				const { real, json } = this.#asAsked(step, lost, focus);
				if (batch.steps[index] !== json) return false;
				if (real === undefined) {
					if (movesFocus(step)) lost = true;
					continue;
				}
				if (
					batch.risky[index] &&
					batch.states[index] !== this.#state(real, focus)
				)
					return false;
				focus = this.#focusAfter(real, focus);
			}
		} catch {
			return false;
		}
		return true;
	}

	/**
	 * One step's question: a batch of one, for `reasons`, the page's state
	 * `state`; `real`: the step with its element by role and name found.
	 */
	#question(
		index: number,
		step: Step,
		real: Step,
		reasons: string[],
		state: string,
	): AskAnswer {
		const token = this.#keep({
			one: true,
			href: this.#document.location.href,
			steps: [stepJson(step)],
			risky: [true],
			reasons: [reasons],
			states: [state],
			verified: true,
		});
		return { index, ...this.#asking(real, reasons), token };
	}

	/** Keeps what the user is asked about under a new token. */
	#keep(asked: Asked): string {
		const token = newToken();
		this.#asked.set(token, asked);
		// A page could make questions forever: keep the last few.
		while (this.#asked.size > 8) {
			const oldest = this.#asked.keys().next().value;
			if (oldest === undefined) break;
			this.#asked.delete(oldest);
		}
		return token;
	}

	/** A step as a question names it: verb, target, reasons, the text typed. */
	/** An element as a question names it; one hit at a point, by the control or the element with a role it is in (`#shown`). */
	#askedElement(element: Element, atPoint: boolean): string {
		const named = atPoint ? this.#namedAround(element) : element;
		const { role, name } = this.#describe(named);
		// Without a name, what the page's code calls it: the user is to know which.
		const code = name === "" ? codeName(named) : undefined;
		return asked(
			code === undefined ? role : `${role} (unnamed: ${code})`,
			name,
			contextOf(named),
		);
	}

	/** Where the keys after a Tab go, as a question names it. */
	#askedAfterTab(step: StepOf<"key">, start: Element | undefined): string {
		const keys = parseKeys(step.key);
		const found =
			typeof keys === "string"
				? []
				: foreseen(keys, start ?? this.#document.body);
		if ((start === undefined && isNamed(step.ref)) || found.length === 0)
			return FOCUS_UNKNOWN;
		return found
			.map((element) => this.#askedElement(element, false))
			.join(", ");
	}

	/** The element a wait looks in, as a question names it. */
	#askedWithin(within: Target): string {
		if (isNamed(within)) return askedNamed(within);
		const element = this.refs.given(within)?.element;
		return element === undefined || !this.#inPage(element)
			? "a part of the page"
			: this.#askedElement(element, false);
	}

	#asking(step: Step, reasons: string[], focus?: Element): AskStep {
		const kind = kindOf(step);
		let target = kind.named?.(step) ?? "the page";
		const ref = "ref" in step ? step.ref : undefined;
		// By role and name, none showing yet: what the step names.
		if (isNamed(ref)) target = askedNamed(ref);
		if (step.op === "wait_for" && step.within !== undefined)
			target = `${target} in ${this.#askedWithin(step.within)}`;
		const element =
			kind.named || isNamed(ref) ? undefined : this.#target(step, focus);
		if (element) target = this.#askedElement(element, isPoint(ref));
		// A point: where it is, after what is there (PR 7).
		if (isPoint(ref)) target = `${target} at ${pointName(ref)}`;
		if (kind.also) {
			const spot = kind.also.spot(step);
			const second = isNamed(spot) ? undefined : this.#second(step);
			const named = isNamed(spot)
				? askedNamed(spot)
				: second
					? this.#askedElement(second, isPoint(spot))
					: "the page";
			target = `${target} ${kind.also.word} ${named}${isPoint(spot) ? ` at ${pointName(spot)}` : ""}`;
		}
		if (step.op === "key" && actsElsewhere(step.key))
			target = `${target}, then ${this.#askedAfterTab(step, element)}`;
		const text = kind.text?.(step);
		return {
			verb: kind.verb(step),
			target,
			reasons,
			...(text === undefined ? {} : { text }),
		};
	}

	/**
	 * level 3 ("Also click and type, with your OK"): one question for the batch, each step with
	 * its reasons from the page as it is now (decision 5). A step that would
	 * be refused, or whose reference no longer holds, ends the batch before
	 * anything is asked. A key without ref is judged where an earlier step
	 * puts the focus. Nothing to ask (only waits): undefined.
	 */
	#batchQuestion(steps: Step[]):
		| { ask: AskAnswer }
		| {
				error: { index: number; message: string; refused?: true | "focus" };
				stale?: StaleRef;
		  }
		| undefined {
		return this.#oneWalk(() => this.#batchQuestionNow(steps));
	}

	/** The first step a hard rule refuses for the element it names itself, each step on its own. */
	#refusedStep(
		steps: Step[],
	): { index: number; message: string; refused: true } | undefined {
		return this.#oneWalk(() => {
			for (const [index, step] of steps.entries()) {
				if (!("ref" in step) || step.ref === undefined) continue;
				try {
					const { real } = this.#asAsked(step, false);
					const message = real && this.#risk(real).refuse;
					if (message) return { index, message, refused: true };
				} catch {
					// Not there: nothing to refuse it for.
				}
			}
			return undefined;
		});
	}

	#batchQuestionNow(steps: Step[]):
		| { ask: AskAnswer }
		| {
				error: { index: number; message: string; refused?: true | "focus" };
				stale?: StaleRef;
		  }
		| undefined {
		const items: AskStep[] = [];
		const batch: Asked = {
			one: false,
			href: this.#document.location.href,
			steps: [],
			risky: [],
			reasons: [],
			states: [],
			verified: false,
		};
		/** A step does something in the page (not only waits). */
		let acts = false;
		let stopsAfter: number | undefined;
		let focus: Element | undefined;
		/** An earlier step acts on an element not shown yet: where the focus will be is not known. */
		let lost = false;
		for (const [index, step] of steps.entries()) {
			let risk: Risk;
			let found: { real: Step | undefined; json: string };
			try {
				found = this.#asAsked(step, lost, focus);
				// None shows so yet: listed by its role and name, weighed when it runs.
				risk = found.real ? this.#risk(found.real, focus) : { reasons: [] };
			} catch (error) {
				return {
					error: {
						index,
						message: error instanceof Error ? error.message : String(error),
					},
					...(error instanceof StaleRef ? { stale: error } : {}),
				};
			}
			if (risk.refuse)
				return {
					error: {
						index,
						message: risk.refuse,
						refused: "ref" in step && step.ref !== undefined ? true : "focus",
					},
				};
			const { real, json } = found;
			const risky = risk.reasons.length > 0;
			const item = this.#asking(real ?? step, risk.reasons, focus);
			const named = "ref" in step && isNamed(step.ref);
			items.push(
				real === undefined && !named
					? { ...item, target: FOCUS_UNKNOWN }
					: item,
			);
			if (real === undefined && named && movesFocus(step)) lost = true;
			batch.steps.push(json);
			batch.risky.push(risky);
			batch.reasons.push(risk.reasons);
			batch.states.push(risky && real ? this.#state(real, focus) : undefined);
			if (kindOf(step).acts) acts = true;
			if (risky && stopsAfter === undefined) stopsAfter = index;
			// The waits right after it still run.
			else if (stopsAfter === index - 1 && step.op === "wait_for")
				stopsAfter = index;
			if (real) focus = this.#focusAfter(real, focus);
		}
		if (!acts) return undefined;
		const token = this.#keep(batch);
		return {
			ask: {
				index: 0,
				verb: "do",
				target: steps.length === 1 ? "1 step" : `${steps.length} steps`,
				reasons: [],
				steps: items,
				...(stopsAfter !== undefined && stopsAfter < steps.length - 1
					? { stopsAfter }
					: {}),
				token,
			},
		};
	}

	#key(text: string): Key {
		const key = parseKey(text);
		if (!key) throw notAKey(text);
		return key;
	}

	/** The keys of a step, one or several. */
	#keys(text: string): Key[] {
		const keys = parseKeys(text);
		if (typeof keys === "string")
			throw notAKey(
				keys,
				keys === text
					? ""
					: " Several keys have spaces between them (Tab 0 8 3 0); a text goes in a type step.",
			);
		if (keys.length > MAX_KEYS)
			throw new StepError(
				`At most ${MAX_KEYS} keys go in one step; none was pressed.`,
			);
		return keys;
	}

	#chosen(select: HTMLSelectElement, values: string[]): HTMLOptionElement[] {
		const options = Array.from(select.options);
		const chosen: HTMLOptionElement[] = [];
		for (const value of values) {
			const wanted = value.trim();
			const option =
				options.find((o) => (o.label || o.text).trim() === wanted) ??
				options.find((o) => o.value === value);
			if (!option) {
				const known = options
					.slice(0, 20)
					.map((o) =>
						JSON.stringify(
							cutText((o.label || o.text).replace(/\s+/g, " ").trim(), 60),
						),
					)
					.join(", ");
				throw new StepError(
					`No option ${JSON.stringify(value)} in this list. Its options: ${known}${options.length > 20 ? ", …" : ""}.`,
				);
			}
			if (option.disabled)
				throw new StepError(`The option ${JSON.stringify(value)} is disabled.`);
			chosen.push(option);
		}
		if (chosen.length > 1 && !select.multiple)
			throw new StepError("This list takes one choice only.");
		return chosen;
	}

	/** Run `step`, with every submission during it guarded (`guardSubmit`). */
	#do(
		step: Step,
		href: string,
		started: number,
		until: number,
		allowed: StepRun["allowed"],
		listed: boolean,
	): Promise<StepResult> {
		const near = this.#target(step) ?? this.#document.documentElement;
		return guardSubmit(near, async () => {
			if (kindOf(step).atFocus && !("ref" in step && step.ref !== undefined)) {
				// The key goes where the focus is: the page hears that it is there,
				// and may move it on, to an element that was not weighed.
				const weighed = deepActive(this.#document);
				this.#focus.tell();
				if (deepActive(this.#document) !== weighed)
					throw new StepError(FOCUS_MOVED);
			}
			const result = await kindOf(step).run(step, this.#page, {
				href,
				started,
				until,
				shortcuts: allowed === "all" || allowed.includes(SHORTCUT),
				allowed,
				listed,
			});
			if (!this.#left) this.#focus.follow();
			return result;
		});
	}

	/**
	 * Until `text` shows in the page (`gone`: no longer does), at most
	 * `timeout` (the step's) or `waitFor`, and never past the call's budget
	 * (`until`); the page's text as the outline shows it (visible text,
	 * open shadow roots and same-origin frames included, a field's typed
	 * value not: what the AI app typed is no sign of the page), spaces
	 * collapsed and case ignored. An element by role and name (`Named`,
	 * finding 1): until one shows as it (`gone`: none does), any number of
	 * them, on the same walk. The user's own input ends the wait (the batch
	 * ends before its next step).
	 *
	 * `within`: only what shows in that element counts. By role and name it
	 * is looked up on every read: the one element that shows so then (none
	 * yet: nothing shows in it; several: neither shown nor gone, the error
	 * lists them). By reference it is the element itself, whatever its words
	 * are by now (they are what is waited for); once the page took it away
	 * the wait fails, as an element drawn again elsewhere is not known to be
	 * the same one, so nothing is said to be gone from it.
	 */
	async #waitFor(
		what: string | Named,
		gone: boolean,
		started: number,
		until: number,
		timeout?: number,
		within?: Target,
	): Promise<StepResult> {
		const named = isNamed(what) ? what : undefined;
		const text = named === undefined ? (what as string) : named.name;
		const wanted = plainText(text);
		if (named !== undefined && (named.role.trim() === "" || wanted === ""))
			throw new StepError("wait_for needs a role and a name.");
		if (wanted === "") throw new StepError("wait_for needs a text.");
		if (text.length > MAX_WAIT_TEXT)
			throw new StepError(
				`A wait_for text is at most ${MAX_WAIT_TEXT} characters.`,
			);
		/** What the answer calls it: “Order received”, or dialog "Confirm". */
		const shown =
			named === undefined ? `“${text}”` : describe(named.role, named.name);
		const part = within === undefined ? undefined : this.#waitPart(within);
		const document = this.#document;
		const watch = new Mutations(document, undefined, this.#scope());
		/** When the page may be read again: a slow walk is not redone on every change. */
		let next = 0;
		/**
		 * Shown in the page; the walk's roots watched from then on (a
		 * component drawn meanwhile). A walk its time budget cut short is no
		 * proof the text is gone: the page's whole text decides then.
		 */
		const shows = () => {
			const began = performance.now();
			if (part !== undefined) {
				const { lines, stopped, roots } = part.read();
				for (const root of [...this.#scope(), ...roots]) watch.observe(root);
				next =
					Date.now() +
					Math.max(this.#waits.poll, 3 * (performance.now() - began));
				// Not known which element is meant: neither shown nor gone.
				if (lines === undefined) return gone;
				const found =
					named === undefined
						? plainText(pageWords(lines)).includes(wanted)
						: linesUnder(lines).some(
								(line) => !part.isIt(line) && showsAs(line, named),
							);
				return found || (stopped && gone);
			}
			if (named !== undefined) {
				// Found without a walk: it shows. None found: a walk proves that it is gone.
				const quick = this.#quick(named);
				let shown = (quick?.length ?? 0) > 0;
				if (!shown && (quick === undefined || gone)) {
					// A walk cut short is no proof it is gone: it counts as still there.
					const { found, stopped } = this.#lookup(named, false);
					shown = found.length > 0 || (stopped && gone);
				}
				for (const root of this.#scope()) watch.observe(root);
				next =
					Date.now() +
					Math.max(this.#waits.poll, 3 * (performance.now() - began));
				return shown;
			}
			const { tree, stopped } = this.#tree();
			for (const root of this.#scope()) watch.observe(root);
			const found =
				plainText(pageWords(tree)).includes(wanted) ||
				(stopped && plainText(this.#allText()).includes(wanted));
			const took = performance.now() - began;
			next = Date.now() + Math.max(this.#waits.poll, 3 * took);
			return found;
		};
		const limit = Math.max(
			0,
			Math.min(
				timeout !== undefined && Number.isFinite(timeout) && timeout > 0
					? timeout
					: this.#waits.waitFor,
				until - Date.now(),
			),
		);
		const seconds = Math.round(limit / 100) / 10;
		/** The call's budget, not the step's own limit, ended the wait. */
		const budgetLeft = limit < (timeout ?? this.#waits.waitFor);
		const href = withoutHash(document.location.href);
		/** The page's words are told only at the address the worker checked (`moved` in `#run`). */
		const here = () => withoutHash(document.location.href) === href;
		const notes = () => (part !== undefined && here() ? part.notes() : []);
		// The text is read again only when the page changed: the walk lays the page out.
		try {
			let seen = -1;
			const start = Date.now();
			for (;;) {
				watch.flush();
				if (watch.count !== seen && Date.now() >= next) {
					seen = watch.count;
					if (shows() !== gone) return { notes: notes() };
				}
				if (this.#left) return { notes: [], left: true };
				if (this.#leaving) return { notes: [], leaving: true };
				if (this.#over()) return { notes: [] };
				if (this.#userInput >= started)
					return {
						notes: [
							gone
								? "The user is using the page, so this stopped before the text went away."
								: "The user is using the page, so this stopped before the text showed.",
						],
					};
				if (Date.now() - start >= limit) {
					if (shows() !== gone) return { notes: notes() };
					const place = part === undefined ? "" : ` in ${part.name}`;
					const missing = part?.missing(here());
					const why = budgetLeft
						? " (the rest of the call's 30 s; call again to wait longer)"
						: "";
					throw new StepError(
						gone
							? `${shown} still showed${place} after ${seconds} s${why}.${missing ?? ""}`
							: `${shown} did not show${place} within ${seconds} s${why}.${missing ?? ""}`,
					);
				}
				await this.#tick(this.#waits.poll);
			}
		} finally {
			watch.stop();
		}
	}

	/** Whether `element` is in the page: in its document, and so is each frame it is in. */
	#inPage(element: Element): boolean {
		for (
			let at: Element | null | undefined = element;
			at?.isConnected;
			at = at.ownerDocument.defaultView?.frameElement
		)
			if (at.ownerDocument === this.#document) return true;
		return false;
	}

	/**
	 * The element a wait looks in (`within`), read anew each time: its lines
	 * in the page's outline (none while it does not show; undefined: not
	 * known which it is), and what the answer says of it.
	 */
	#waitPart(within: Target): {
		name: string;
		/** `roots`: what else to watch for a change in it. */
		read(): {
			lines: Rendered[] | undefined;
			stopped: boolean;
			roots: (Document | ShadowRoot)[];
		};
		/** Whether `line` is the element's own: it is not in itself. */
		isIt(line: Rendered): boolean;
		/** After the wait: what the AI app may not expect of the element. */
		notes(): string[];
		/** After a wait that failed: why nothing could show in it; `tell`: with the page's words. */
		missing(tell: boolean): string | undefined;
	} {
		if (isNamed(within)) {
			if (within.role.trim() === "" || plainText(within.name) === "")
				throw new StepError("in takes a role and a name.");
			const name = describe(within.role, within.name);
			let found: Rendered[] = [];
			let short = false;
			const none = `No ${name} shows in the page now.`;
			return {
				name,
				read: () => {
					const walked = this.#lookup(within, false);
					found = walked.found;
					short = walked.stopped;
					const [one] = found;
					// A walk cut short proves neither that it is the only one nor that it is gone.
					if (short || found.length > 1)
						return { lines: undefined, stopped: short, roots: [] };
					return { lines: one ? [one] : [], stopped: false, roots: [] };
				},
				isIt: (line) => line === found[0],
				notes: () => (found.length === 0 ? [none] : []),
				missing: (tell) =>
					short
						? ` The page took too long to read to find ${name} only once; give its reference from browser_snapshot.`
						: found.length > 1
							? ` ${found.length} elements show as ${name}, so none was looked in${tell ? `: ${candidates(found)}` : ""}. Give the reference of the one you mean.`
							: found.length === 0
								? ` ${none}`
								: undefined,
			};
		}
		const given = this.refs.given(within);
		// Not one of this page, or gone: as for any other step.
		if (given === undefined || !this.#inPage(given.element)) {
			this.#resolve(within, "view");
			throw new StaleRef(within);
		}
		const { element } = given;
		return {
			name: within,
			read: () => {
				if (!this.#inPage(element))
					throw new StepError(
						`${within} is no longer in the page: the page took it away or drew it again, so what shows in it is not known. Name it by its role and name, or take its new reference.`,
					);
				// Its frame may go to such an address during the wait (`pushState`).
				const refused = frameRefusal(element);
				if (refused) throw new StepError(refused);
				const { tree, stopped, roots } = partTree(
					element,
					this.refs,
					this.#options,
				);
				return {
					lines: tree,
					stopped,
					roots: [...rootsUp(element), ...roots],
				};
			},
			isIt: (line) => line.element === element,
			// The same element, which the page may use for another entry by now.
			notes: () => {
				const { role, name } = this.#describe(element);
				const row = contextOf(element);
				return name === given.name && row === given.context
					? []
					: [
							`${within} is now ${describe(role, name)}${row === undefined ? "" : ` in ${JSON.stringify(cutText(row, MAX_CANDIDATE_NAME))}`}.`,
						];
			},
			missing: () => undefined,
		};
	}

	/**
	 * Checks a click needs: enabled, visible, not covered. The element the
	 * pointer is over: `element`, or for one the page shows only on hover
	 * (`hover.ts`) its row, which must show and not be covered.
	 */
	#clickable(
		element: Element,
		scroll: "center" | "nearest" | "none" = "center",
	): { over: Element; point: Point } {
		const { role, name } = this.#describe(element);
		// A box the page draws: its hidden input's state too, as the outline shows it.
		const box = drawnBox(element, role);
		if (isDisabled(element) || (box !== undefined && isDisabled(box)))
			throw new StepError(`It is disabled: ${describe(role, name)}.`);
		const reached = reach(element, this.#options.layout !== false, scroll);
		if ("hidden" in reached)
			throw new StepError(`It is not visible: ${describe(role, name)}.`);
		if ("outside" in reached)
			throw new StepError(
				`It is out of view while the other end shows: ${describe(role, name)}. Scroll so that both show, or give points.`,
			);
		if ("covered" in reached)
			throw new StepError(this.#covered(reached.covered, reached.over));
		return reached;
	}

	/**
	 * Why a click cannot reach `target`, `hit` being over it (dogfood b):
	 * the dialog `hit` is in or that is open (one `target` is not in: in
	 * its own dialog a sticky header is no dialog over the page), a modal
	 * one first; else its role and name or visible text, else that an
	 * invisible layer lies over the page.
	 */
	#covered(hit: Element, target: Element): string {
		const dialog = (element: Element) => {
			const { name } = this.#describe(element);
			return `dialog${name ? ` ${JSON.stringify(cutText(name, MAX_COVER_NAME))}` : ""}`;
		};
		const over = (element: Element) =>
			!isOwn(element) && !inFlat(target, element);
		const own = closestFlat(hit, DIALOGS);
		if (own && over(own))
			return `It is behind ${dialog(own)}, which is open over the page: act in the dialog, or close it first.`;
		const shown = [...hit.ownerDocument.querySelectorAll(DIALOGS)].filter(
			(element) =>
				over(element) &&
				(typeof element.checkVisibility === "function"
					? element.checkVisibility({ visibilityProperty: true })
					: element.getClientRects().length > 0),
		);
		const modal = (element: Element) =>
			element.getAttribute("aria-modal") === "true" ||
			(() => {
				try {
					return element.matches("dialog:modal");
				} catch {
					return false;
				}
			})();
		const open = shown.find(modal) ?? shown[0];
		if (open)
			return `Another element covers it while ${dialog(open)} is open over the page: act in the dialog, or close it first.`;
		const { role, name } = this.#describe(hit);
		if (name)
			return `Another element covers it: ${describe(role, cutText(name, MAX_COVER_NAME))}.`;
		// The text it shows (no script, style or hidden text), as the outline would.
		const text = visibleText(hit);
		if (text)
			return `Another element covers it: ${role} with the text ${JSON.stringify(cutText(text, MAX_COVER_NAME))}.`;
		return `Another element covers it: an invisible layer over the page (${hit.localName}); it may go once the page is done (wait_for, or a snapshot), or a key such as Escape closes it.`;
	}

	#describe(element: Element): { role: string; name: string } {
		const view = element.ownerDocument.defaultView;
		const role =
			roleOf(element, view ? view.getComputedStyle(element) : undefined) ||
			element.localName;
		return { role, name: nameOf(element, role) };
	}

	async #click(
		element: Element,
		double: boolean,
		at?: Point,
	): Promise<StepResult> {
		// The events go to the element; their point is where the pointer is
		// (its row's, while hidden), or the step's point, where it hit `element`.
		const { point } =
			at === undefined
				? this.#clickable(element)
				: this.#reach({ ...this.#describe(element), element, point: at });
		const view = element.ownerDocument.defaultView;
		if (!view) throw new StepError(PAGE_CHANGED);
		// The address the risk check saw: a handler may rewrite it during the click.
		const checked = addressOf(activated(element));
		/** The page let the click's default happen. */
		const followed = await this.#pointer.click(element, point, double);
		const opens = followed ? opensElsewhere(activated(element)) : undefined;
		if (opens === undefined) return { notes: [] };
		return opens === checked
			? { notes: [], opens }
			: { notes: [], opens, opensChanged: true };
	}

	async #type(
		resolved: Resolved,
		text: string,
		clear: boolean,
		submit: boolean,
		run: StepRun,
	): Promise<StepResult> {
		const field = typedInto(resolved);
		const slider = isTextField(field)
			? undefined
			: sliderOf(field, resolved.role);
		if (slider === undefined && !isTextField(field))
			throw new StepError(
				`It does not take text: ${describe(resolved.role, resolved.name)}. Use a textbox's or a slider's ref.`,
			);
		if ((field as HTMLInputElement).readOnly === true || isDisabled(field))
			throw new StepError(
				`It does not take text now (read-only or disabled): ${describe(resolved.role, resolved.name)}.`,
			);
		/** What the step weighed when it was asked about: the page may change the form from here on (its handlers of the focus, of the text). */
		const weighed = submit
			? typeRisk(field, this.#context(), true).reasons
			: [];
		const document = field.ownerDocument;
		const html = field as HTMLElement;
		html.focus({ preventScroll: true });
		this.#focus.tell();
		if (!hasFocus(field)) {
			// A field shown only on hover has no box and takes no focus: typed
			// into, it would change behind the page's back.
			const rect = field.getBoundingClientRect();
			if (
				this.#options.layout !== false &&
				rect.width === 0 &&
				rect.height === 0
			)
				throw new StepError(
					`It is not visible, so nothing was typed: ${describe(resolved.role, resolved.name)}.`,
				);
			// The text would go where the focus is: a modal dialog's field, a focus trap's.
			throw new StepError(
				`It does not take the focus (something else in the page holds it, such as a dialog), so nothing was typed: ${describe(resolved.role, resolved.name)}.`,
			);
		}
		if (barred(field))
			throw new StepError(`${refusedField(field)} Nothing was typed.`);
		const notes: string[] = [];
		const input = field.localName === "input" || field.localName === "textarea";
		const format = dateFormat(field);
		if (slider !== undefined) {
			notes.push(...(await this.#slide(slider, resolved, text, run)));
			if (this.#left) return { notes, left: true };
			if (this.#leaving) return { notes, leaving: true };
		} else if (format !== undefined) {
			// No insertText in a date field: its value, which the browser empties unless well formed.
			const control = field as HTMLInputElement;
			const before = control.value;
			setValue(control, text);
			if (control.value !== text) {
				setValue(control, before);
				throw new StepError(
					`It takes ${format}: ${describe(resolved.role, resolved.name)}. Nothing was typed.`,
				);
			}
			const view = document.defaultView;
			if (view) {
				control.dispatchEvent(
					new view.Event("input", { bubbles: true, composed: true }),
				);
				control.dispatchEvent(new view.Event("change", { bubbles: true }));
			}
		} else if (input) {
			const control = field as HTMLInputElement;
			if (clear) control.select();
			const before = control.value;
			/** The caret is where the text goes. */
			let placed = clear || before === "";
			if (!placed)
				try {
					control.setSelectionRange(before.length, before.length);
					placed = true;
				} catch {
					// An email or number field has no selection, and the caret of a
					// filled one is at its start: its value is set.
				}
			const made: Edited =
				text === ""
					? clear && before !== ""
						? await this.#edit(control, "deleteContentBackward")
						: "browser"
					: placed
						? await this.#edit(control, "insertText", text)
						: "none";
			if (made === "lost" || made === "secret")
				throw stoppedTyping(made, control, "Nothing was typed");
			const inserted = made !== "none";
			// Inserted, the value is the page's: its handler may have formatted it
			// (a card number's spaces) or the field cut it (`maxlength`).
			if (!inserted) {
				setValue(control, clear ? text : before + text);
				const view = document.defaultView;
				if (view)
					control.dispatchEvent(
						new view.InputEvent("input", {
							bubbles: true,
							composed: true,
							inputType: "insertText",
							data: text,
						}),
					);
			}
			if (
				text !== "" &&
				control.value === before &&
				!(clear && before === text)
			)
				notes.push(
					// Not tried again here: the page may have taken it for its own.
					made === "page"
						? "The field's value is as before: the page took the text itself, or refused it. One that checks each key may take it as a key step, its characters with spaces between them."
						: "The field's value is as before: it did not take the text.",
				);
			const view = document.defaultView;
			if (view)
				control.dispatchEvent(new view.Event("change", { bubbles: true }));
		} else {
			const pasted =
				field.classList.contains("cm-content") &&
				!inVimMode(field) &&
				(await this.#pasteInto(field, text, clear));
			if (typeof pasted === "string") notes.push(pasted);
			if (!pasted) {
				const selection = document.getSelection();
				if (selection) {
					const range = document.createRange();
					range.selectNodeContents(clear ? field : lastBlock(field));
					if (!clear) range.collapse(false);
					await this.#selects(document, () => {
						selection.removeAllRanges();
						selection.addRange(range);
					});
					// An editor that puts a selection of its own back: the text would go there.
					if (!selectsText(field, selection, clear))
						throw new StepError(
							`The editor keeps its own selection, so the text would have gone elsewhere in it; nothing was typed (it may take it while its tab is in front): ${describe(resolved.role, resolved.name)}.`,
						);
				}
				if (!(await this.#write(field, resolved, text, run)))
					notes.push("The editor did not take the text.");
			}
		}
		const said = notes.length;
		if (submit) {
			const form = (field as HTMLInputElement).form;
			if (form) {
				const risk = typeRisk(field, this.#context(), true);
				if (
					!field.isConnected ||
					risk.refuse !== undefined ||
					risk.reasons.some((reason) => !weighed.includes(reason))
				)
					throw new StepError(
						`${slider === undefined ? "The text was typed" : "The slider was moved"}, but the page changed the form meanwhile, so it was not submitted: submit it in a step of its own.`,
					);
				const none = this.#submitImplicitly(form);
				if (none) notes.push(`Nothing was submitted: ${none}.`);
			} else notes.push("The field is in no form, so nothing was submitted.");
		}
		return { notes, ...(notes.length > said ? { explained: true } : {}) };
	}

	/** An edit as typing makes it (`edit.ts`), and the turn an editor that makes it itself may need to draw it. */
	async #edit(field: Element, type: EditType, text?: string): Promise<Edited> {
		const made = edit(field, type, text);
		if (made === "page") await this.#tick(0);
		return made;
	}

	/** The edit a key makes (`#defaultAction`). */
	async #keyed(
		field: Element,
		type: EditType,
		text?: string,
	): Promise<boolean | string> {
		const made = await this.#edit(field, type, text);
		if (made === "lost" || made === "secret")
			return made === "lost"
				? "The page moved the focus out of the field, so the key did nothing more."
				: "The page made it a field the user must type into themselves, so the key did nothing more.";
		return made !== "none";
	}

	/** Whether what `read` gives of a field or editor is no longer `before`, now or a moment later: some draw an edit late. */
	async #changes(read: () => string, before: string): Promise<boolean> {
		for (let waited = 0; read() === before; waited++) {
			if (waited === EDIT_LOOKS) return false;
			await this.#tick(EDIT_LOOK_MS);
		}
		return true;
	}

	/** Why typing stops midway: the user's own input, a cancelled call, its time. */
	#stops(run: StepRun): string | undefined {
		if (this.#over()) return CANCELLED;
		if (this.#userInput >= run.started)
			return this.#stoppedAt >= run.started ? STOPPED : USER_ACTED;
		return Date.now() >= run.until ? TIME_UP : undefined;
	}

	/**
	 * Type `text` where the selection of the editor `field` is, a line break
	 * as the paragraph Enter makes there (without the key, which sends a
	 * chat's message); an empty one deletes what is selected. False where
	 * the editor shows the same text afterwards: it took nothing. Throws
	 * where the focus left it midway, with what was typed.
	 */
	async #write(
		field: Element,
		{ role, name }: Resolved,
		text: string,
		run: StepRun,
	): Promise<boolean> {
		const read = () => field.textContent ?? "";
		const before = read();
		const selected = field.ownerDocument.getSelection()?.isCollapsed === false;
		if (text === "") {
			const made = await this.#edit(field, "deleteContentBackward");
			if (made === "lost" || made === "secret")
				throw stoppedTyping(made, field, "Nothing was deleted");
			return letters(before) === "" || (await this.#changes(read, before));
		}
		const lines = text.split(/\r\n?|\n/);
		let made = true;
		for (const [index, line] of lines.entries()) {
			const typed =
				index === 0
					? "Nothing was typed"
					: `Typed so far: ${index} of ${lines.length} lines`;
			const stops = index > 0 ? this.#stops(run) : undefined;
			if (stops) throw new StepError(`${stops} ${typed}.`);
			const edits: [EditType, string?][] = [];
			if (index > 0) edits.push(["insertParagraph"]);
			if (line !== "") edits.push(["insertText", line]);
			for (const [type, words] of edits) {
				// Drawn again by the page, with its text and the focus: the new one
				// goes on. One with another text is another editor of that name.
				if (!field.isConnected) {
					const active = deepActive(field.ownerDocument);
					const now = active ? this.#describe(active) : undefined;
					if (
						active &&
						isTextField(active) &&
						now?.role === role &&
						now.name === name &&
						letters(read()) !== "" &&
						letters(active.textContent ?? "") === letters(read())
					)
						field = active;
				}
				const by = await this.#edit(field, type, words);
				if (by === "lost" || by === "secret")
					throw stoppedTyping(by, field, typed);
				if (by === "none") made = false;
			}
		}
		if (!made) return false;
		// Nothing to see: only spaces, or the text it had.
		if (letters(text) === "" || (selected && letters(before) === letters(text)))
			return true;
		return this.#changes(read, before);
	}

	/** Do `select`, and wait until the page's editor has read the selection (its `selectionchange`), at most `SELECTION_WAIT_MS`. */
	async #selects(document: Document, select: () => void): Promise<void> {
		// On the waits' clock: a hidden tab's timers would make it a second.
		const changed = new Promise<void>((resolve) => {
			document.addEventListener(
				"selectionchange",
				// Editors read the selection in their own handler of this event.
				() => void this.#tick(0).then(resolve),
				{ once: true },
			);
		});
		select();
		await Promise.race([changed, this.#tick(SELECTION_WAIT_MS)]);
	}

	/**
	 * Type into a CodeMirror editor as its own keys and a paste do. It keeps
	 * its text and selection itself: it ignores another's selection while its
	 * window is not in front, and of a long text the page has only the lines
	 * in view. False where it did not take them (at most it was emptied);
	 * a note where it did, and has not the text (read-only, one line only).
	 */
	async #pasteInto(
		field: Element,
		text: string,
		all: boolean,
	): Promise<boolean | string> {
		const document = field.ownerDocument;
		const view = document.defaultView;
		if (!view) throw new StepError(PAGE_CHANGED);
		const mac = /Mac|iP/.test(view.navigator.platform);
		/** Whether the editor took the key for its own. */
		const key = (name: string, command: boolean) => {
			const { down } = keyEvents({
				key: name,
				shift: false,
				alt: false,
				control: command && !mac,
				meta: command && mac,
			});
			const init = { ...down, view };
			const free = field.dispatchEvent(new view.KeyboardEvent("keydown", init));
			field.dispatchEvent(new view.KeyboardEvent("keyup", init));
			return !free;
		};
		if (!key(all ? "a" : "End", true)) return false;
		await this.#tick(0);
		const selection = document.getSelection();
		if (selection && !selectsText(field, selection, all)) return false;
		const words = () =>
			editableTexts(field)
				.map((node) => node.data)
				.join("");
		const old = words();
		const refused = "The editor did not take the text.";
		if (all) {
			// Emptied first: an editor may wrap what is selected in what is pasted
			// (an address over a word is a link in Markdown).
			key("Backspace", false);
			await this.#tick(0);
			if (words() !== "") return refused;
		}
		if (text === "") return true;
		const clipboardData = new view.DataTransfer();
		clipboardData.setData("text/plain", text);
		const paste = new view.ClipboardEvent("paste", {
			clipboardData,
			// Firefox's own fields for it: it leaves `clipboardData` empty.
			...{ dataType: "text/plain", data: text },
			bubbles: true,
			cancelable: true,
			composed: true,
		});
		// Without the text, a paste would only empty the selection.
		if (paste.clipboardData?.getData("text/plain") !== text) return false;
		const before = words();
		if (field.dispatchEvent(paste)) return false;
		await this.#tick(0);
		if (text.trim() === "" || words() !== before) return true;
		if (before === old) return refused;
		// Emptied for nothing: the editor's own undo.
		key("z", true);
		await this.#tick(0);
		return words() === old ? refused : `${refused} It is empty now.`;
	}

	/**
	 * Put a slider at the number `text`: a range input by its value, with the
	 * events a drag ends in; an element with the slider role by its keys, as
	 * only its page can move it, until it says the value (`aria-valuenow`) or
	 * the nearest its steps allow.
	 */
	async #slide(
		slider: Element,
		resolved: Resolved,
		text: string,
		run: StepRun,
	): Promise<string[]> {
		const what = describe(resolved.role, resolved.name);
		const wanted = plainNumber(text);
		const { min, max } = sliderEnds(slider);
		if (
			wanted === undefined ||
			(min !== undefined && wanted < min) ||
			(max !== undefined && wanted > max)
		)
			throw new StepError(
				`It takes a number${min === undefined || max === undefined ? "" : ` from ${min} to ${max}`}, such as "${min ?? max ?? 5}": ${what}. It was not moved.`,
			);
		const nearest = (at: number) =>
			`It is at ${shownNumber(at)}, the nearest it goes to ${wanted}.`;
		if (isRange(slider)) {
			const at = this.#setRange(slider, wanted);
			const now = Number(slider.value);
			if (!sameValue(now, at))
				return [`The page put it at ${shownNumber(now)} instead.`];
			return sameValue(now, wanted) ? [] : [nearest(now)];
		}
		const value = () => pageNumber(slider.getAttribute("aria-valuenow"));
		const start = value();
		if (start === undefined)
			throw new StepError(
				`It does not say its value as a number, so it cannot be set: ${what}. Press its arrow keys or drag it.`,
			);
		let now = start;
		const ended = (why: string) =>
			new StepError(
				`${why} The slider is at ${shownNumber(now)} now: ${what}.`,
			);
		/** Whether the page is being left; throws where the step may not go on. */
		const over = (): boolean => {
			if (this.#left || this.#leaving) return true;
			if (this.#over()) throw ended(CANCELLED);
			if (this.#userInput >= run.started)
				throw ended(this.#stoppedAt >= run.started ? STOPPED : USER_ACTED);
			if (Date.now() >= run.until) throw ended(TIME_UP);
			if (!slider.isConnected)
				throw new StepError(
					`The page replaced the slider as it moved, so where it is now is not known: ${what}. Call browser_snapshot.`,
				);
			return false;
		};
		/** What an arrow key and a page key move it by, once seen; 0: a page key is of no use here. */
		let arrow: number | undefined;
		let page: number | undefined;
		/** This many reads in a row have to say the same; more once the page proved slow. */
		let reads = SLIDER_STEADY_READS;
		/** Press `key`; how far it moved once it stays there (a page may ease it to its place), 0 if it did not. */
		const press = async (key: string): Promise<number> => {
			const before = now;
			this.#keyOnly(key, slider);
			let steady = 0;
			for (let waited = 0; waited <= SLIDER_STEADY_MS; ) {
				const next = value() ?? now;
				steady = next === now ? steady + 1 : 0;
				now = next;
				if (now === before ? waited >= SLIDER_MOVES_MS : steady >= reads) break;
				if (over()) break;
				await this.#tick(BETWEEN_KEYS_MS);
				waited += BETWEEN_KEYS_MS;
			}
			return now - before;
		};
		/** Whether it stays at the value: one that eases there slowly may only pass it, and is then waited for, now and after each key. */
		const stays = async (): Promise<boolean> => {
			let same = 0;
			for (let waited = 0; waited < SLIDER_STEADY_MS; ) {
				await this.#tick(BETWEEN_KEYS_MS);
				waited += BETWEEN_KEYS_MS;
				if (over()) return true;
				const next = value() ?? now;
				same = next === now ? same + 1 : 0;
				if (same === 0) reads = SLIDER_STAYS_READS;
				now = next;
				if (same >= SLIDER_STAYS_READS) break;
			}
			return sameValue(now, wanted);
		};
		for (let keys = 0; !sameValue(now, wanted) || !(await stays()); keys++) {
			if (over()) return [];
			if (keys >= MAX_SLIDER_KEYS)
				throw ended(
					`It was not at ${wanted} after ${MAX_SLIDER_KEYS} keys; drag it instead.`,
				);
			const gap = wanted - now;
			const up = gap > 0;
			const paging =
				arrow !== undefined &&
				(page === undefined
					? Math.abs(gap) >= arrow * SLIDER_PAGES_FROM
					: page > 0 && Math.abs(gap) >= page);
			const moved = await press(
				paging ? (up ? "PageUp" : "PageDown") : up ? "ArrowUp" : "ArrowDown",
			);
			if (over()) return [];
			if (paging) {
				const right = moved !== 0 && moved > 0 === up;
				page = right && Math.abs(moved) > (arrow ?? 0) ? Math.abs(moved) : 0;
				continue;
			}
			if (moved === 0)
				throw ended("It did not move for an arrow key; drag it instead.");
			if (moved > 0 !== up)
				throw ended("An arrow key moved it the other way; drag it instead.");
			arrow = Math.abs(moved);
			const past = wanted - now;
			if (sameValue(now, wanted) || past > 0 === up) continue;
			// Past it: its steps do not meet the value. The nearer of the two.
			if (Math.abs(past) > Math.abs(gap)) {
				await press(up ? "ArrowDown" : "ArrowUp");
				if (over()) return [];
			}
			return [nearest(now)];
		}
		return [];
	}

	/** Set a range input, which keeps to its ends and steps, with the events of a user's change; the value it took. */
	#setRange(range: HTMLInputElement, to: number): number {
		const before = range.value;
		setValue(range, String(to));
		const at = range.value;
		const view = range.ownerDocument.defaultView;
		if (view && at !== before) {
			range.dispatchEvent(
				new view.Event("input", { bubbles: true, composed: true }),
			);
			range.dispatchEvent(new view.Event("change", { bubbles: true }));
		}
		return Number(at);
	}

	/** A key's events on `target` alone: the page's handlers act, nothing scrolls where none does. */
	#keyOnly(name: string, target: Element): void {
		const view = target.ownerDocument.defaultView;
		if (!view) throw new StepError(PAGE_CHANGED);
		const { down } = keyEvents(this.#key(name));
		target.dispatchEvent(new view.KeyboardEvent("keydown", { ...down, view }));
		target.dispatchEvent(new view.KeyboardEvent("keyup", { ...down, view }));
	}

	/**
	 * Type at a point (`Step` "type"): a click there, then `text` key by key
	 * where the page put the focus, for an app that draws its page itself and
	 * takes keys only (a spreadsheet's grid): a line break is Enter, a tab
	 * Tab. Each key is checked where it goes: only into a field, never one
	 * for a password, a card or a code, and an Enter that weighs more than
	 * the question said ends the typing.
	 *
	 * Some grids have no field until a character comes: the page takes the
	 * first key itself and opens the cell's editor with it (Glide Data
	 * Grid, x-spreadsheet). There a character may be a shortcut instead, so
	 * it is sent only where the user allowed that (`run.shortcuts`), and
	 * each one has to bring up a field; Enter, Tab and Space there need a
	 * step of their own. So at most one key goes astray.
	 */
	async #typeKeys(
		resolved: Resolved,
		text: string,
		run: StepRun,
	): Promise<StepResult> {
		const chars = [...text.replace(/\r\n?/g, "\n")];
		if (chars.length > MAX_KEYED_TEXT)
			throw new StepError(
				`At a point at most ${MAX_KEYED_TEXT.toLocaleString("en")} characters are typed in one step, key by key; nothing was typed.`,
			);
		await this.#click(resolved.element, false, resolved.point);
		await this.#tick(KEYS_AFTER_CLICK_MS);
		// A whiteboard's text tool opens its field a moment after the click.
		await this.#fieldOpens();
		/** Where the click was: a same-origin frame's document has its own keys. */
		const where = resolved.element.ownerDocument;
		let typed = 0;
		const ended = (why: string) =>
			new StepError(
				`${why} ${typed === 0 ? "Nothing was typed" : `Typed so far: ${typed} of ${chars.length} characters`}.`,
			);
		for (const char of chars) {
			if (this.#left) return { notes: [], left: true };
			if (this.#leaving) return { notes: [], leaving: true };
			if (this.#over()) throw ended(CANCELLED);
			if (this.#userInput >= run.started)
				throw ended(this.#stoppedAt >= run.started ? STOPPED : USER_ACTED);
			if (Date.now() >= run.until) throw ended(TIME_UP);
			// The page may have moved it since the last key (a cell's editor).
			this.#focus.follow();
			const active = deepActive(this.#document);
			const open = takesText(active);
			const field =
				open || (active && holdsFocus(active))
					? active
					: (where.activeElement ?? where.body);
			if (!open) {
				this.#noField = true;
				if (char === "\n" || char === "\t" || char === " ")
					throw ended(
						`No field has the focus, so ${char === "\n" ? "Enter" : char === "\t" ? "Tab" : "Space"} needs its own step, a key step.`,
					);
				if (!run.shortcuts)
					throw ended(
						`${typed === 0 ? "The click there put the focus in no field that takes text" : "The focus is no longer in a field that takes text"}. A page may take the keys itself: ${typed === 0 ? "the same step again" : "a step with the rest of the text, at its place,"} sends them, once the user allows it.`,
					);
			}
			const key: Key = {
				key: char === "\n" ? "Enter" : char === "\t" ? "Tab" : char,
				shift: false,
				control: false,
				alt: false,
				meta: false,
			};
			const name = field ? this.#describe(field).name : "";
			const context = this.#context();
			// A field for a secret takes nothing here, Tab neither: what comes next is not for it.
			const risk =
				!field || secretKind(field) === undefined
					? keyRisk(key, field, context, name)
					: {
							refuse: "The focus is in a field for a password, card or code.",
							reasons: [],
						};
			if (risk.refuse !== undefined) throw ended(risk.refuse);
			const more = risk.reasons.find(
				(reason) => reason !== ENTER_IN_FIELD && (open || reason !== SHORTCUT),
			);
			if (more !== undefined)
				throw ended(
					`${key.key} there needs its own step, a key step, so that it is weighed (${more}).`,
				);
			if (!open) this.#unaskedKey = true;
			const pressed = await this.#press(
				key,
				undefined,
				context.href,
				open ? undefined : (field ?? undefined),
			);
			// Neither the page nor the field did anything with a character.
			if (
				open &&
				pressed.explained &&
				risk.reasons.length === 0 &&
				char.trim() !== ""
			)
				throw ended(`The field that has the focus did not take “${char}”.`);
			typed++;
			if (!open && !(await this.#fieldOpens()))
				throw ended(
					`The page itself got “${char}”, a shortcut if it has one, and opened no field for it.`,
				);
			await this.#tick(
				key.key === "Enter" || key.key === "Tab"
					? AFTER_MOVE_KEY_MS
					: BETWEEN_KEYS_MS,
			);
		}
		return { notes: [] };
	}

	/** Whether the page puts the focus in a field, now or a moment later (an editor it draws for a click, or for a key it took itself). */
	async #fieldOpens(): Promise<boolean> {
		for (let waited = 0; ; waited += FIELD_POLL_MS) {
			if (takesText(deepActive(this.#document))) return true;
			if (waited >= this.#waits.field || this.#left || this.#leaving)
				return false;
			await this.#tick(FIELD_POLL_MS);
		}
	}

	/**
	 * Submit `form` as Enter in one of its fields does
	 * (`implicitSubmission`): a click on its default button, whose click
	 * handlers, name and `formaction` count; without one, the form itself.
	 * Returns why nothing was submitted, if nothing was.
	 */
	#submitImplicitly(form: HTMLFormElement): string | undefined {
		const how = implicitSubmission(form);
		if (how.none !== undefined) return how.none;
		// The browser's own click, not a pointer's: the default button may be hidden.
		// The step's guard (`guardSubmit`) hears the submission.
		if (how.submitter) (how.submitter as HTMLElement).click();
		else form.requestSubmit();
		return undefined;
	}

	#select(select: HTMLSelectElement, chosen: HTMLOptionElement[]): StepResult {
		if (select.disabled) throw new StepError("The list is disabled.");
		for (const option of Array.from(select.options))
			option.selected = chosen.includes(option);
		const view = select.ownerDocument.defaultView;
		if (view) {
			select.dispatchEvent(
				new view.Event("input", { bubbles: true, composed: true }),
			);
			select.dispatchEvent(new view.Event("change", { bubbles: true }));
		}
		return { notes: [] };
	}

	/**
	 * The keys of one step, the first on `element` or where the focus is,
	 * each other where the focus is by then, as a user types them: the page
	 * moves it (a time field goes on to its minutes by itself). The step was
	 * weighed, and the user asked, for where it starts: elsewhere a key that
	 * weighs anything ends the step, to be a step of its own. So does a
	 * character that would go to nothing.
	 */
	async #pressAll(
		keys: Key[],
		element: Element | undefined,
		run: StepRun,
	): Promise<StepResult> {
		const [first, ...rest] = keys;
		if (!first) return { notes: [] };
		const start = element ?? deepActive(this.#document) ?? this.#document.body;
		/** Where the question said the keys after a Tab go. */
		const named = foreseen(keys, start);
		/** Enter, or Space on a control, that the user was asked about: one Allow, one of them. */
		const presses = (key: Key, at: Element, reasons: string[]) =>
			reasons.length > 0 &&
			(key.key === "Enter" || (key.key === " " && !isTextField(at)));
		let acted = presses(
			first,
			start,
			keyRisk(first, start, this.#context(), this.#describe(start).name)
				.reasons,
		);
		/** One that never takes the focus gets every key itself, while nothing else has it. */
		const deaf =
			element &&
			(element as HTMLElement).tabIndex < 0 &&
			!element.hasAttribute("tabindex")
				? element
				: undefined;
		let last = await this.#press(first, element, run.href);
		if (rest.length === 0) return last;
		/** The notes of all keys, each once, with the keys they are about. */
		const notes = new Map<string, string[]>();
		const note = (key: Key) => {
			for (const text of last.notes)
				notes.set(text, [...(notes.get(text) ?? []), keyName(key)]);
		};
		note(first);
		let pressed = 1;
		const ended = (why: string) =>
			new StepError(
				`${why} Pressed so far: ${pressed} of ${keys.length} keys.`,
			);
		let before = first;
		for (const key of rest) {
			// A link that opens a tab: the worker opens it for this answer.
			if (last.opens !== undefined || last.opensChanged)
				return {
					...last,
					notes: [
						...notes.keys(),
						`${keyName(before)} was for a link to a new tab, so the keys after it were not pressed (${pressed} of ${keys.length} were).`,
					],
				};
			await this.#tick(
				printable(before.key) && before.key !== " "
					? BETWEEN_KEYS_MS
					: AFTER_MOVE_KEY_MS,
			);
			if (this.#left) return { notes: [], left: true };
			if (this.#leaving) return { notes: [], leaving: true };
			if (this.#over()) throw ended(CANCELLED);
			if (this.#userInput >= run.started)
				throw ended(this.#stoppedAt >= run.started ? STOPPED : USER_ACTED);
			if (Date.now() >= run.until) throw ended(TIME_UP);
			// The worker has not checked another address yet.
			if (withoutHash(this.#document.location.href) !== withoutHash(run.href))
				throw ended("The page's address changed.");
			this.#focus.follow();
			const active = deepActive(this.#document);
			const held = active && (holdsFocus(active) || takesText(active));
			const same = !held && deaf?.isConnected ? deaf : undefined;
			const at = same ?? active ?? this.#document.body;
			if (at !== start && printable(key.key) && !held)
				throw ended(`Nothing has the focus to take ${keyName(key)}.`);
			const risk = keyRisk(key, at, this.#context(), this.#describe(at).name);
			if (risk.refuse !== undefined) throw ended(risk.refuse);
			if (run.listed && at !== start && actsThere(key) && !named.includes(at))
				throw ended(
					`${keyName(key)} would go to ${this.#shown(at)}, which the user was not asked about: it needs its own step.`,
				);
			const more =
				run.allowed === "all"
					? undefined
					: risk.reasons.find(
							(reason) =>
								acted || at !== start || !run.allowed.includes(reason),
						);
			if (more !== undefined)
				throw ended(
					`${keyName(key)} where the focus is now needs its own step, so that it is weighed (${more}).`,
				);
			if (run.allowed === "all" && risk.reasons.length > 0)
				this.#unaskedKey = true;
			acted ||= presses(key, at, risk.reasons);
			// Its own guard: the step's hears the forms where the step started.
			last = await guardSubmit(at, () => this.#press(key, same, run.href));
			note(key);
			pressed++;
			before = key;
		}
		return {
			...last,
			notes: [...notes].map(([text, by]) =>
				by.length === keys.length ? text : `${by.join(" ")}: ${text}`,
			),
		};
	}

	async #press(
		key: Key,
		element: Element | undefined,
		href: string,
		/** Without `element`: where the key goes though the focus is elsewhere (a frame clicked where nothing takes it). */
		unfocusedTarget?: Element,
	): Promise<StepResult> {
		const document = this.#document;
		if (element) {
			(element as HTMLElement).focus?.({ preventScroll: true });
			this.#focus.tell();
			// A key in a field or list acts where the focus is: it must be there.
			if (
				(isTextField(element) || element.localName === "select") &&
				!hasFocus(element)
			) {
				const { role, name } = this.#describe(element);
				throw new StepError(
					`It does not take the focus (something else in the page holds it, such as a dialog), so the key was not pressed: ${describe(role, name)}.`,
				);
			}
		}
		const target =
			element ?? unfocusedTarget ?? deepActive(document) ?? document.body;
		const before = deepActive(target.ownerDocument);
		const view = target.ownerDocument.defaultView;
		if (!view) throw new StepError(PAGE_CHANGED);
		const { down, press } = keyEvents(key);
		const notCancelled = target.dispatchEvent(
			new view.KeyboardEvent("keydown", { ...down, view }),
		);
		this.#focus.follow();
		const character = printable(key.key);
		const to = character ? this.#movedTo(target, before) : target;
		// Cancelled, it does nothing more, as a real one.
		const pressed =
			notCancelled && (character || key.key === "Enter")
				? to.dispatchEvent(
						new view.KeyboardEvent("keypress", { ...press, view }),
					)
				: notCancelled;
		const notes: string[] = [];
		let explained = false;
		let clicked: StepResult | undefined;
		if (pressed) {
			const did = await this.#defaultAction(key, to, href);
			explained = typeof did === "string" || did === false;
			if (typeof did === "string") notes.push(did);
			else if (did === false)
				notes.push(
					"The browser did nothing else (only the key's events were sent).",
				);
			else if (did !== true) clicked = did;
		}
		to.dispatchEvent(new view.KeyboardEvent("keyup", { ...down, view }));
		// A link the key clicked that opens a new tab: the worker opens it, as for a click.
		return clicked
			? { ...clicked, notes: [...notes, ...clicked.notes] }
			: { notes, ...(explained ? { explained: true } : {}) };
	}

	/**
	 * Where a character goes after its keydown on `target`: the field the
	 * page moved the focus to meanwhile (`before`: where it was; a grid
	 * opens a cell's editor for it), never one for a password, a card or a
	 * code. A field that had the focus all along is not what the key was for.
	 */
	#movedTo(target: Element, before: Element | null): Element {
		const now = deepActive(target.ownerDocument);
		return now &&
			now !== before &&
			isTextField(now) &&
			secretKind(now) === undefined
			? now
			: target;
	}

	/**
	 * What the browser does for a real key, done here: synthetic keys do
	 * nothing. True: done; false: nothing; a text: why nothing; a click's
	 * result: a link or button the key clicked.
	 */
	async #defaultAction(
		key: Key,
		target: Element,
		href: string,
	): Promise<boolean | string | StepResult> {
		const document = target.ownerDocument;
		const modified = key.control || key.alt || key.meta;
		const field = isTextField(target)
			? (target as HTMLInputElement)
			: undefined;
		// Editing commands act on the focused element: only there.
		const editable = field !== undefined && hasFocus(target);
		if (editable) caretIn(target);
		const tag = target.localName;
		const type = (target.getAttribute("type") ?? "").trim().toLowerCase();
		if (key.key === "Enter") {
			if (
				field &&
				(tag === "textarea" || (target as HTMLElement).isContentEditable) &&
				!modified
			)
				return (
					editable &&
					this.#keyed(
						target,
						tag === "textarea" || key.shift
							? "insertLineBreak"
							: "insertParagraph",
					)
				);
			if (field) {
				const form = field.form;
				if (!form) return false;
				const none = this.#submitImplicitly(form);
				return none === undefined ? true : `Nothing was submitted: ${none}.`;
			}
			if (
				tag === "button" ||
				tag === "a" ||
				tag === "summary" ||
				(tag === "input" &&
					["submit", "image", "button", "reset"].includes(type)) ||
				target.getAttribute("role") === "button" ||
				target.getAttribute("role") === "link"
			)
				return this.#click(target, false);
			return false;
		}
		if (key.key === " " && !field && !modified) {
			if (
				tag === "button" ||
				tag === "summary" ||
				(tag === "input" &&
					["checkbox", "radio", "button", "submit"].includes(type)) ||
				["button", "checkbox", "radio", "switch"].includes(
					target.getAttribute("role") ?? "",
				)
			) {
				await this.#click(target, false);
				return true;
			}
		}
		if (key.key === "Tab" && !modified) {
			nextFocus(target, key.shift)?.focus();
			this.#focus.tell();
			return true;
		}
		if (
			editable &&
			key.key.toLowerCase() === "a" &&
			key.control !== key.meta &&
			!key.alt &&
			!key.shift
		) {
			// Select all: an editor with keys of its own has taken it by now.
			if ((target as HTMLElement).isContentEditable !== true) field?.select();
			else
				await this.#selects(document, () =>
					document.getSelection()?.selectAllChildren(editorOf(target)),
				);
			return true;
		}
		if (field && !modified && (key.key === "Backspace" || key.key === "Delete"))
			return (
				editable &&
				this.#keyed(
					target,
					key.key === "Backspace"
						? "deleteContentBackward"
						: "deleteContentForward",
				)
			);
		if (field && !modified && [...key.key].length === 1)
			return editable && this.#keyed(target, "insertText", key.key);
		if (tag === "select" && !modified) {
			const select = target as HTMLSelectElement;
			// The same steps the risk check judged (`keyRisk`).
			const step = LIST_STEPS[key.key];
			if (step === undefined) return false;
			const next = listIndex(select.selectedIndex, step, select.options.length);
			if (next !== select.selectedIndex) {
				select.selectedIndex = next;
				const view = document.defaultView;
				if (view) {
					select.dispatchEvent(new view.Event("input", { bubbles: true }));
					select.dispatchEvent(new view.Event("change", { bubbles: true }));
				}
			}
			return true;
		}
		if (isRange(target) && !modified && !isDisabled(target)) {
			const rtl =
				document.defaultView?.getComputedStyle(target).direction === "rtl";
			const to = rangeAfterKey(target, key.key, rtl);
			if (to !== undefined) {
				this.#setRange(target, to);
				return true;
			}
		}
		const scrolls: Record<string, [number, number]> = {
			ArrowDown: [0, 40],
			ArrowUp: [0, -40],
			ArrowRight: [40, 0],
			ArrowLeft: [-40, 0],
			PageDown: [0, 0.9],
			PageUp: [0, -0.9],
			Home: [0, -Infinity],
			End: [0, Infinity],
			" ": [0, 0.9],
		};
		const move = scrolls[key.key];
		if (move && !field && !modified) {
			const scroller = scrollContainer(target);
			const page =
				Math.abs(move[1]) < 1 ? scroller.clientHeight * move[1] : move[1];
			const y = Number.isFinite(page)
				? page
				: page > 0
					? scroller.scrollHeight
					: -scroller.scrollHeight;
			scroller.scrollBy({ left: move[0], top: y, behavior: "instant" });
			return true;
		}
		void href;
		return false;
	}

	#scroll(step: Extract<Step, { op: "scroll" }>): StepResult {
		const element = step.ref ? this.#resolve(step.ref).element : undefined;
		if (element && !step.direction) {
			element.scrollIntoView({
				block: "center",
				inline: "center",
				behavior: "instant",
			});
			const scroller = scrollContainer(element);
			return { notes: [], scroll: position(scroller) };
		}
		const scroller = element
			? scrollContainer(element)
			: scrollingElement(this.#document);
		const pages = Math.min(10, Math.max(0.1, step.pages ?? 1));
		const direction = step.direction ?? "down";
		const horizontal = direction === "left" || direction === "right";
		const sign = direction === "up" || direction === "left" ? -1 : 1;
		const amount =
			(horizontal ? scroller.clientWidth : scroller.clientHeight) *
			pages *
			sign;
		scroller.scrollBy({
			left: horizontal ? amount : 0,
			top: horizontal ? 0 : amount,
			behavior: "instant",
		});
		return { notes: [], scroll: position(scroller, direction) };
	}
}

function scrollingElement(document: Document): Element {
	return document.scrollingElement ?? document.documentElement;
}

/** The nearest ancestor that scrolls, else the page. */
function scrollContainer(element: Element): Element {
	const view = element.ownerDocument.defaultView;
	for (let node = element.parentElement; node; node = node.parentElement) {
		if (!view) break;
		const style = view.getComputedStyle(node);
		const scrolls = (overflow: string) =>
			overflow === "auto" || overflow === "scroll";
		if (
			(scrolls(style.overflowY) && node.scrollHeight > node.clientHeight) ||
			(scrolls(style.overflowX) && node.scrollWidth > node.clientWidth)
		)
			return node;
	}
	return scrollingElement(element.ownerDocument);
}

function position(
	scroller: Element,
	direction: "up" | "down" | "left" | "right" = "down",
): { x: number; y: number; atEnd: boolean } {
	const x = Math.round(scroller.scrollLeft);
	const y = Math.round(scroller.scrollTop);
	const atEnd =
		direction === "down"
			? y + scroller.clientHeight >= scroller.scrollHeight - 1
			: direction === "up"
				? y <= 0
				: direction === "right"
					? x + scroller.clientWidth >= scroller.scrollWidth - 1
					: x <= 0;
	return { x, y, atEnd };
}
