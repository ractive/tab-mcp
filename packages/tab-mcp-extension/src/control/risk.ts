/**
 * Browser control's risk check (iteration 57, "Risky actions: what asks"):
 * run in the content script at the moment of the action, from the page as
 * it is, never from the AI app's words. It returns the reasons a question
 * shows, or a refusal for what is never done, whatever the site's setting:
 * what asks at which level is `consent.ts`'s to decide.
 */

import {
	checkoutPage,
	downloadPath,
	linkAddress,
	parseAddress,
} from "./address.ts";
import { blockedFrame } from "./blocked.ts";
import { dateFormat, isTextField, refusedField, secretKind } from "./fields.ts";
import {
	closestFlat,
	documentsUp,
	flatParent,
	flatParentElement,
	formFields,
	queryFlat,
} from "./flat.ts";
import {
	codeForRisk,
	nameOf,
	namesForRisk,
	roleOf,
	showsContent,
	wordsIn,
} from "./outline.ts";
import { isRange } from "./slider.ts";
import {
	addressMatches,
	isAnswer,
	questionMatches,
	routeMatches,
	type WordMatch,
	wordCount,
	wordMatches,
} from "./words.ts";

export interface Risk {
	/** Never done, whatever the user says: the reason for the AI app. */
	refuse?: string;
	/** Why the user is asked; empty: no question. */
	reasons: string[];
}

export interface PageContext {
	/** The page's address. */
	href: string;
	/** It is a frame in a checkout page. */
	inCheckout?: true;
}

/**
 * The addresses of the document `element` is in and of the pages around it
 * that the extension reads as one page (a same-origin frame's), the http(s)
 * ones: `about:blank` and `srcdoc` have none, so the page around counts.
 */
const addressesOf = (element: Element): string[] =>
	documentsUp(element.ownerDocument)
		.map((document) => document.location?.href ?? "")
		.filter((href) => /^https?:/i.test(href));

/** The page, one it is a frame in, or the frame of the page `element` is in, is a checkout or an account's settings. */
const checkout = (context: PageContext, element: Element) =>
	context.inCheckout === true ||
	checkoutPage(context.href) ||
	addressesOf(element).some(checkoutPage);

/**
 * Why nothing is read or done at `element`, whatever the user says: it is
 * in a frame of the page that shows an address browser control never works
 * on (`blockedFrame`). The page's own address is the worker's to check.
 */
export function frameRefusal(element: Element): string | undefined {
	for (const href of addressesOf(element)) {
		const why = blockedFrame(href);
		if (why !== undefined) return `It is in a frame of the page. ${why}`;
	}
	return undefined;
}

const BUTTON_OR_LINK =
	"button, a[href], area[href], input[type=submit], input[type=button], input[type=image], input[type=reset], [role=button], [role=link]";

const ACTIVATES =
	"button, a[href], area[href], input, select, textarea, summary, [role=button], [role=link], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=tab], [role=option], [role=checkbox], [role=radio], [role=switch]";

/** The elements a browser activates when a click reaches them (the click bubbles up to the first). */
const NATIVE =
	"a[href], area[href], button, input, select, textarea, summary, label";

/**
 * What a click on `element` activates, as the browser does: the nearest
 * native control in the flat tree (a link, button, field, `summary`; a
 * `label` its control), whatever ARIA roles lie between, so a
 * `[role=button]` inside a link is the link. A label without a control
 * does nothing, so the click goes on up past it. Without one, the
 * nearest element with an acting role, else the element itself.
 */
export function activated(element: Element): Element {
	for (
		let native = closestFlat(element, NATIVE);
		native;
		native = parentNative(native)
	) {
		if (native.localName !== "label") return native;
		const control = (native as HTMLLabelElement).control;
		if (control) return control;
	}
	return closestFlat(element, ACTIVATES) ?? element;
}

/** The nearest native control above `element` in the flat tree. */
function parentNative(element: Element): Element | null {
	const parent = flatParent(element);
	return parent?.nodeType === 1 ? closestFlat(parent as Element, NATIVE) : null;
}

/**
 * The element whose words a click on `element` carries: the nearest one
 * with an acting role or native activation (a `[role=button]` inside a
 * link is itself), else the element.
 */
function speaking(element: Element): Element {
	return closestFlat(element, ACTIVATES) ?? element;
}

/**
 * Where an `a[href]` or `area[href]` goes, whatever its role: an http(s)
 * address that is not its own document with another fragment. In a
 * same-origin frame that document is the frame's (`#` stays in the frame);
 * one without an address of its own counts as the one around it.
 */
export function linkTarget(element: Element, page: string): URL | undefined {
	const href = linkHref(element);
	if (href === undefined) return undefined;
	const own = addressesOf(element)[0] ?? page;
	return linkAddress(href, element.baseURI || page, own);
}

/** The `href` of an `a` or `area`. */
function linkHref(element: Element): string | undefined {
	if (element.localName !== "a" && element.localName !== "area")
		return undefined;
	return element.getAttribute("href") ?? undefined;
}

/**
 * The acting words in a link's address (PR 2: a slug's words are titles);
 * of one that stays in its document only the route in its fragment, where
 * a single-page app goes (DEC-254).
 */
function linkMatches(element: Element, page: string): WordMatch[] {
	const address = linkTarget(element, page);
	if (address) return addressMatches(address);
	const url = parseAddress(linkHref(element) ?? "", element.baseURI || page);
	return url ? routeMatches(url) : [];
}

/**
 * A link that navigates and reads as a link (no role but `link`): its
 * name counts as words only at three words or fewer (rule 3).
 */
export function navigatingLink(
	element: Element,
	page: string,
): URL | undefined {
	const role = element.getAttribute("role");
	if (role && role !== "link") return undefined;
	return linkTarget(element, page);
}

/** Whether `element` is a submit button: a `button` but of type reset or button, an `input` of type submit or image. */
function isSubmitButton(element: Element): boolean {
	const tag = element.localName;
	const type = (element.getAttribute("type") ?? "").trim().toLowerCase();
	return (
		(tag === "button" && type !== "reset" && type !== "button") ||
		(tag === "input" && (type === "submit" || type === "image"))
	);
}

/**
 * The submit button's form, if `element` is a submit button: its own, or
 * for one in a shadow root (a design system's button, which has none) the
 * form it is in in the flat tree, which the component submits by script.
 */
function submitted(
	element: Element,
): { form: HTMLFormElement; submitter: Element } | undefined {
	if (!isSubmitButton(element)) return undefined;
	const form =
		(element as HTMLButtonElement).form ??
		(element.getRootNode().nodeType === 11
			? (closestFlat(element, "form") as HTMLFormElement | null)
			: null);
	return form ? { form, submitter: element } : undefined;
}

/** Input types that block implicit submission (HTML's "fields that block implicit submission"). */
const BLOCKS_IMPLICIT = new Set([
	"text",
	"search",
	"url",
	"tel",
	"email",
	"password",
	"date",
	"month",
	"week",
	"time",
	"datetime-local",
	"number",
]);

/**
 * What Enter in a field of `form` submits, as the browser's implicit
 * submission does: a click on its default button (its first submit
 * button in tree order, `form=` ones included), nothing if that button is
 * disabled; without one, the form itself, only where at most one field
 * blocks implicit submission. `none`: why nothing is submitted.
 */
export function implicitSubmission(form: HTMLFormElement): {
	submitter?: Element;
	none?: string;
} {
	const fields = Array.from(form.elements);
	const button = fields.find(isSubmitButton);
	if (button)
		return (button as HTMLButtonElement).disabled
			? { none: "the form's submit button is disabled" }
			: { submitter: button };
	const blocking = fields.filter(
		(field) =>
			field.localName === "input" &&
			BLOCKS_IMPLICIT.has((field as HTMLInputElement).type),
	).length;
	return blocking > 1
		? {
				none: "the form has no submit button and more than one field, so the browser submits nothing",
			}
		: {};
}

/** How `form` is sent (by `submitter`): get, post or dialog; get for anything else, as the browser does. */
function methodOf(
	form: HTMLFormElement,
	submitter: Element | undefined,
): string {
	const method = (
		submitter?.getAttribute("formmethod") ??
		form.getAttribute("method") ??
		""
	)
		.trim()
		.toLowerCase();
	return method === "post" || method === "dialog" ? method : "get";
}

/**
 * Whether the browser's own submission of `form` (by `submitter`) would
 * put a secret's value into the address: sent with GET, with a password
 * or payment card field that holds a value. The page, its server's logs
 * and the AI app's results would then hold it.
 */
export function leaksSecret(
	form: HTMLFormElement,
	submitter: Element | undefined,
): boolean {
	if (methodOf(form, submitter) !== "get") return false;
	return Array.from(form.elements).some((field) => {
		const secret = secretKind(field);
		return (
			(secret === "password" || secret === "card") &&
			(field as HTMLInputElement).value !== ""
		);
	});
}

/** Why a submission that `leaksSecret` is not done. */
export const LEAKS_SECRET =
	"This form is sent with GET, so submitting it would put its password or payment card field into the page's address. The user must submit it themselves.";

/**
 * What submitting `form` (by `submitter`) weighs. `scripted`: the page
 * submits it with `form.submit()`, which no submit event announces, so a
 * submission that `leaksSecret` is refused here (the engine stops the
 * others at their submit event).
 */
function submissionRisk(
	form: HTMLFormElement,
	submitter: Element | undefined,
	page: string,
	scripted = false,
): Risk {
	if (scripted && leaksSecret(form, submitter))
		return { refuse: LEAKS_SECRET, reasons: [] };
	return { reasons: submissionReasons(form, submitter, page) };
}

/** The fields of `form` that weigh: password, card, file. */
function weights(form: HTMLFormElement): {
	password: boolean;
	card: boolean;
	file: boolean;
	text: number;
} {
	let password = false;
	let card = false;
	let file = false;
	let text = 0;
	/** What the browser sends: only these make a form a search (`text`). */
	const sent = new Set<Element>(Array.from(form.elements));
	// A password, card or file field weighs also in a component's shadow
	// root; one there never makes the form a search, so never asks less.
	for (const field of formFields(form)) {
		const type = (field.getAttribute("type") ?? "").toLowerCase();
		if (field.localName === "input" && type === "file") file = true;
		const secret = secretKind(field);
		if (secret === "password") password = true;
		if (secret === "card") card = true;
		if (!sent.has(field)) continue;
		if (field.localName !== "input" && field.localName !== "textarea") continue;
		if (field.localName === "input" && type === "hidden") continue;
		// A date is not what a search searches for: only free text counts.
		if (isTextField(field) && dateFormat(field) === undefined) text++;
	}
	return { password, card, file, text };
}

/**
 * Rule 1: what submitting `form` (by `submitter`, if any) weighs. A search
 * asks nothing; anything else asks, with what makes it weigh more.
 */
export function submissionReasons(
	form: HTMLFormElement,
	submitter: Element | undefined,
	page: string,
): string[] {
	const method = (
		submitter?.getAttribute("formmethod") ??
		form.getAttribute("method") ??
		""
	)
		.trim()
		.toLowerCase();
	const actionAttribute =
		submitter?.getAttribute("formaction") ?? form.getAttribute("action");
	const action = parseAddress(actionAttribute || page, form.baseURI || page);
	const origin = parseAddress(page, page)?.origin;
	const weight = weights(form);
	const heavy = weight.password || weight.card || weight.file;
	// A search stays on this site: one to another site asks (rule 2).
	const here = action !== undefined && action.origin === origin;
	const search =
		form.getAttribute("role") === "search" ||
		closestFlat(form, "[role=search], search") !== null ||
		(form.querySelector("input[type=search]") !== null && weight.text === 1);
	if (!heavy && here && search) return [];
	if (!heavy && here && method === "get" && weight.text === 1) return [];
	const parts: string[] = [];
	if (method === "post") parts.push("sent with POST");
	if (weight.password) parts.push("with a password field");
	if (weight.card) parts.push("with a payment card field");
	if (weight.file) parts.push("with a file field");
	if (action && origin && action.origin !== origin)
		parts.push(`to another site (${action.origin})`);
	return [
		parts.length > 0
			? `it submits a form ${parts.join(", ")}`
			: "it submits a form",
	];
}

const COOKIE_BANNER = /cookie|consent|datenschutz|gdpr|privacy/i;

/** Whether `element` is in a cookie banner (in the flat tree: a banner component's button too). */
function inCookieBanner(element: Element): boolean {
	for (
		let node: Element | null = element;
		node;
		node = flatParentElement(node)
	) {
		const text = [
			node.id,
			typeof node.className === "string" ? node.className : "",
			node.getAttribute("aria-label") ?? "",
			node.getAttribute("name") ?? "",
		].join(" ");
		if (COOKIE_BANNER.test(text)) return true;
	}
	return false;
}

function wordReasons(matches: WordMatch[], element: Element): string[] {
	return matches.map(({ kind, word }) =>
		kind === "consent" && inCookieBanner(element)
			? `its words say “${word}” (a cookie banner)`
			: `its words say “${word}”`,
	);
}

/** What asks a question: a dialog, or the bubble a component library asks in (Ant Design's is a tooltip). */
const ASKS = "[role=alertdialog], [role=dialog], dialog, [role=tooltip]";
/** What a dialog may offer to choose from: a link as "Cancel", an old page's inputs. */
const CHOICES =
	"button, [role=button], [role=link], a, [onclick], input[type=button], input[type=submit], input[type=reset]";
/** A question has at most this many characters; more is a form or an article in a dialog. */
const QUESTION_MAX = 600;

/**
 * For a button that is only an answer ("Yes", "OK"): what the question in
 * its dialog says it does ("Delete this task permanently?"). Only where
 * there is another button too: with one, it is a message ("The task was
 * deleted").
 */
function answerReasons(target: Element, names: readonly string[]): string[] {
	if (!names.some(isAnswer)) return [];
	const dialog = closestFlat(target, ASKS);
	if (!dialog || queryFlat(dialog, CHOICES).length < 2) return [];
	const text = wordsIn(dialog, QUESTION_MAX + 1);
	if (text.length > QUESTION_MAX) return [];
	const { asks, also } = questionMatches(text);
	if (asks.length === 0) return [];
	const said = (matches: WordMatch[]) =>
		matches.map(({ word }) => `“${word}”`).join(" and ");
	const more =
		also.length === 0 ? "" : `, in a dialog that also says ${said(also)}`;
	return [`it answers a question that says ${said(asks)}${more}`];
}

/** The names of `element` whose words count; `known`: the one the step was given with, if known. */
function wordNames(element: Element, known = ""): string[] {
	const view = element.ownerDocument.defaultView;
	const role = roleOf(
		element,
		view ? view.getComputedStyle(element) : undefined,
	);
	const names = namesForRisk(element, role);
	const all = known === "" ? names : [known, ...names.slice(1)];
	return showsContent(element, role)
		? all.filter((name) => wordCount(name) <= 3)
		: all;
}

/** The words that count for `target` (rule 3); `names`: `wordNames`. */
function targetWords(
	target: Element,
	names: readonly string[],
	page: string,
): WordMatch[] {
	const texts: string[] = [];
	const seen = new Map<string, WordMatch>();
	for (const match of linkMatches(target, page)) seen.set(match.kind, match);
	if (navigatingLink(target, page)) {
		texts.push(...names.filter((name) => wordCount(name) <= 3));
	} else {
		texts.push(...names);
		const value = (target as HTMLInputElement).value;
		if (
			typeof value === "string" &&
			target.localName === "input" &&
			!isTextField(target)
		)
			texts.push(value);
		const title = target.getAttribute("title");
		if (title) texts.push(title);
	}
	const view = target.ownerDocument.defaultView;
	texts.push(
		...codeForRisk(
			target,
			roleOf(target, view ? view.getComputedStyle(target) : undefined),
		),
	);
	for (const text of texts)
		for (const match of wordMatches(text))
			if (!seen.has(match.kind)) seen.set(match.kind, match);
	return [...seen.values()];
}

/** A click on `element`, whose accessible name is `name` (if known). */
export function clickRisk(
	element: Element,
	context: PageContext,
	name = "",
): Risk {
	// What the browser activates (the link, button or field the click bubbles
	// to) decides where it goes and what it submits; the words count from it
	// and from the element with a role inside it that the AI app named.
	const target = activated(element);
	const own = speaking(element);
	const page = context.href;
	const reasons: string[] = [];
	const type = (target.getAttribute("type") ?? "").toLowerCase();
	if (target.localName === "input" && type === "file")
		return { refuse: "Choosing a file is for the user to do.", reasons: [] };
	// A control whose click (or a box's or radio button's change) submits its
	// form by script counts as a submission: `form.submit()` fires no submit
	// event for the engine's guard to hear.
	const scripted =
		/submit/i.test(target.getAttribute("onclick") ?? "") ||
		(target.localName === "input" &&
			(type === "checkbox" || type === "radio") &&
			/submit/i.test(target.getAttribute("onchange") ?? ""));
	const submit = submitted(target);
	// A link has no form of its own: the one it is in.
	const form =
		submit?.form ??
		(target as HTMLInputElement).form ??
		(scripted ? (closestFlat(target, "form") as HTMLFormElement | null) : null);
	if (form && (submit || scripted)) {
		const risk = submissionRisk(form, submit?.submitter, page, scripted);
		if (risk.refuse) return risk;
		reasons.push(...risk.reasons);
	}
	// Any a[href] counts for where it goes, whatever its role (a sanitizer keeps roles).
	const address = linkTarget(target, page);
	const link = navigatingLink(target, page);
	const origin = parseAddress(page, page)?.origin;
	if (address && address.origin !== origin)
		reasons.push(`it goes to another site: ${address.origin}`);
	const namesOf = (named: Element) =>
		wordNames(named, named === element ? name : "");
	const words = targetWords(target, namesOf(target), page);
	if (own !== target)
		for (const match of targetWords(own, namesOf(own), page))
			if (!words.some((known) => known.kind === match.kind)) words.push(match);
	reasons.push(...wordReasons(words, target));
	if (words.length === 0)
		reasons.push(...answerReasons(target, namesOf(target)));
	// A plain link to this site, or within this page, is not a checkout action.
	const inPage =
		address === undefined &&
		(target.getAttribute("href") ?? "").trim().length > 1 &&
		(target.getAttribute("href") ?? "").trim().startsWith("#");
	if (checkout(context, target) && !(link && link.origin === origin) && !inPage)
		reasons.push("the page is a checkout or an account's settings");
	if (
		(target.localName === "a" || target.localName === "area") &&
		(target.hasAttribute("download") ||
			(address !== undefined && downloadPath(address.pathname)))
	)
		reasons.push("it downloads a file");
	return { reasons };
}

/** Scrolling: nothing to ask about (a question only where the site asks before every action). */
export function scrollRisk(): Risk {
	return { reasons: [] };
}

/**
 * A drag of `source` onto `target` (iteration 59, PR 7), whose names are
 * `names` (if known). A drag sends no click, so nothing it presses
 * follows a link or submits a form; what it does is the drop target's
 * doing: the drop target's words count as a click's would ("Delete", a
 * trash), as do the words of a control the drag starts on (a press is
 * what some pages act on), and either end in a file field is refused, as
 * is choosing a file. On a checkout or an account's settings page it asks.
 */
export function dragRisk(
	source: Element,
	target: Element,
	context: PageContext,
	names: { source?: string; target?: string } = {},
): Risk {
	for (const end of [source, target]) {
		const field = activated(end);
		if (
			field.localName === "input" &&
			(field.getAttribute("type") ?? "").toLowerCase() === "file"
		)
			return { refuse: "Choosing a file is for the user to do.", reasons: [] };
	}
	const page = context.href;
	const drop = activated(target);
	const namesOf = (named: Element) =>
		wordNames(named, named === target ? names.target : "");
	const words = targetWords(drop, namesOf(drop), page);
	const own = speaking(target);
	if (own !== drop)
		for (const match of targetWords(own, namesOf(own), page))
			if (!words.some((known) => known.kind === match.kind)) words.push(match);
	const reasons = wordReasons(words, drop).map(
		(reason) => `the drop target's ${reason.slice("its ".length)}`,
	);
	// A press on a control ("Delete", "Pay") is what a page acting on
	// pointerdown acts on (review of PR 347); a card's own words are its title.
	const pressed = closestFlat(source, ACTIVATES);
	if (pressed)
		for (const reason of wordReasons(
			targetWords(
				pressed,
				wordNames(pressed, pressed === source ? names.source : ""),
				page,
			),
			pressed,
		))
			reasons.push(`the dragged control's ${reason.slice("its ".length)}`);
	if (checkout(context, target))
		reasons.push("the page is a checkout or an account's settings");
	return { reasons };
}

/** Typing `text` into `field`; `submit`: its form is submitted afterwards. */
export function typeRisk(
	field: Element,
	context: PageContext,
	submit = false,
): Risk {
	const secret = secretKind(field);
	if (secret === "password" || secret === "card")
		return {
			refuse: refusedField(field),
			reasons: [],
		};
	const changed = changeRisk(field, context);
	if (changed.refuse) return changed;
	const reasons = [...changed.reasons];
	if (secret === "code") reasons.push("it types into a one-time code field");
	if (submit) {
		const submission = enterSubmission(field, context);
		if (submission.refuse) return submission;
		reasons.push(...submission.reasons);
	}
	return { reasons: [...new Set(reasons)] };
}

/** A handler that submits: a call of `submit`, not a name with the word in it (`toggleSubmit()`). */
const SUBMITS = /(^|[^\w$])(request)?submit\s*\(/i;

/**
 * A change of `field` where its or its form's handler of one of `events`
 * submits the form: a submission (`form.submit()` fires no event the
 * engine's guard hears). In a list or a slider any handler that says so
 * counts; one on a text field is often only about its button.
 */
function changeRisk(
	field: Element,
	context: PageContext,
	events: readonly string[] = ["onchange", "oninput"],
): Risk {
	const form = (field as HTMLInputElement).form;
	if (!form) return { reasons: [] };
	const submits = isTextField(field) ? SUBMITS : /submit/i;
	return [field, form].some((on) =>
		events.some((event) => submits.test(on.getAttribute(event) ?? "")),
	)
		? submissionRisk(form, undefined, context.href, true)
		: { reasons: [] };
}

/**
 * What Enter in `field` submits, as the browser's implicit submission
 * does (`implicitSubmission`): what a click on the form's default button
 * weighs, the form's submission without one, nothing where it submits
 * nothing.
 */
function enterSubmission(field: Element, context: PageContext): Risk {
	const form = (field as HTMLInputElement).form;
	if (!form) return { reasons: [] };
	const how = implicitSubmission(form);
	if (how.none !== undefined) return { reasons: [] };
	const risk = submissionRisk(form, how.submitter, context.href);
	const button = how.submitter;
	if (risk.refuse || !button) return risk;
	// The default button is clicked: its words count as a click's do.
	const words = wordReasons(
		targetWords(button, wordNames(button), context.href),
		button,
	);
	return { reasons: [...risk.reasons, ...words] };
}

/** Choosing `labels` in `select`. */
export function selectRisk(
	select: HTMLSelectElement,
	labels: string[],
	context: PageContext,
): Risk {
	// A card's expiry month or year: the user chooses it, as they type a card's number.
	const secret = secretKind(select);
	if (secret === "password" || secret === "card")
		return {
			refuse: "The user must choose in this field themselves.",
			reasons: [],
		};
	const reasons = wordReasons(
		labels.flatMap((label) => wordMatches(label)),
		select,
	);
	// A form that submits when the choice changes counts as a submission.
	const changed = changeRisk(select, context);
	if (changed.refuse) return changed;
	reasons.push(...changed.reasons);
	return { reasons: [...new Set(reasons)] };
}

/** How far a key moves the choice in a list: ArrowDown one down, End to the last. */
export const LIST_STEPS: Readonly<Record<string, number>> = {
	ArrowDown: 1,
	ArrowUp: -1,
	PageDown: 5,
	PageUp: -5,
	Home: Number.NEGATIVE_INFINITY,
	End: Number.POSITIVE_INFINITY,
};

/** The index a key's `step` (`LIST_STEPS`) moves `index` to in a list of `count`. */
export function listIndex(index: number, step: number, count: number): number {
	return Math.max(0, Math.min(count - 1, index + step));
}

/** The options of an ARIA listbox or combobox: its own, or those of the element it controls or owns. */
function ariaOptions(list: Element): Element[] {
	const ids = (
		list.getAttribute("aria-controls") ??
		list.getAttribute("aria-owns") ??
		""
	)
		.split(/\s+/)
		.filter(Boolean);
	const roots = [
		list,
		...ids.map((id) => list.ownerDocument.getElementById(id)),
	].filter((root): root is Element => root !== null);
	return roots.flatMap((root) =>
		Array.from(root.querySelectorAll("[role=option]")),
	);
}

/**
 * A key aimed at a list, checked as choosing in it would be: a `select`
 * (refused where it is a card's field, else `selectRisk` for the option
 * the key lands on), or an ARIA listbox or combobox (the words of the
 * option it lands on, or for Enter the one it picks). `undefined`: not a
 * list, or a key that chooses nothing.
 */
function listRisk(
	key: Key,
	focused: Element,
	context: PageContext,
): Risk | undefined {
	const modified = key.control || key.alt || key.meta;
	if (focused.localName === "select") {
		const select = focused as HTMLSelectElement;
		const secret = secretKind(select);
		if (
			(secret === "password" || secret === "card") &&
			key.key !== "Tab" &&
			key.key !== "Escape"
		)
			return {
				refuse: "The user must choose in this field themselves.",
				reasons: [],
			};
		const step = LIST_STEPS[key.key];
		if (step === undefined || modified) return undefined;
		const options = Array.from(select.options);
		const next = listIndex(select.selectedIndex, step, options.length);
		const option = options[next];
		if (!option || next === select.selectedIndex) return { reasons: [] };
		return selectRisk(select, [(option.label || option.text).trim()], context);
	}
	const role = focused.getAttribute("role");
	if (role !== "listbox" && role !== "combobox") return undefined;
	const step = key.key === "Enter" ? 0 : LIST_STEPS[key.key];
	if (step === undefined || modified) return undefined;
	const options = ariaOptions(focused);
	const activeId = focused.getAttribute("aria-activedescendant");
	const active = activeId
		? focused.ownerDocument.getElementById(activeId)
		: options.find((o) => o.getAttribute("aria-selected") === "true");
	const index = active ? options.indexOf(active) : -1;
	const option =
		index < 0 && step === 0
			? undefined
			: options[listIndex(index, step, options.length)];
	if (!option) return { reasons: [] };
	const label = nameOf(option, "option") || (option.textContent ?? "");
	return { reasons: wordReasons(wordMatches(label), focused) };
}

/** A key as `browser_press_key` takes it: "Enter", "Shift+Tab", "Control+a". */
export interface Key {
	key: string;
	shift: boolean;
	control: boolean;
	alt: boolean;
	meta: boolean;
}

const MODIFIERS: Readonly<Record<string, keyof Omit<Key, "key">>> = {
	shift: "shift",
	control: "control",
	ctrl: "control",
	alt: "alt",
	option: "alt",
	meta: "meta",
	cmd: "meta",
	command: "meta",
};

/** Parse "Shift+Tab"; `undefined` for an empty key or unknown modifier. */
export function parseKey(text: string): Key | undefined {
	const parts = text.split("+");
	// "Control++" is Control and "+".
	let key = parts.pop() ?? "";
	if (key === "" && parts.length > 0 && parts[parts.length - 1] === "") {
		parts.pop();
		key = "+";
	}
	if (key === "") return undefined;
	const parsed: Key = {
		key,
		shift: false,
		control: false,
		alt: false,
		meta: false,
	};
	for (const part of parts) {
		const modifier = MODIFIERS[part.trim().toLowerCase()];
		if (!modifier) return undefined;
		parsed[modifier] = true;
	}
	if (key.toLowerCase() === "space") parsed.key = " ";
	return parsed;
}

/** Whether a key types a character. */
export const printable = (key: string): boolean => [...key].length === 1;

/** The longer names a key has in a list of keys (`parseKeys`); any other is one character. */
const KEY_NAME =
	/^(?:Enter|Tab|Escape|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|F(?:[1-9]|1[0-9]|2[0-4]))$/;

/**
 * The keys of a `key` step: one ("Shift+Tab", " "), or several with spaces
 * between them ("Tab 0 8 3 0"). A text: the part that is no key. In a list
 * a name has to be one a keyboard has: words are text to type, not keys.
 */
export function parseKeys(text: string): Key[] | string {
	const parts = text.trim().split(/\s+/);
	if (parts.length < 2) {
		const key = parseKey(text);
		return key ? [key] : text;
	}
	const keys: Key[] = [];
	for (const part of parts) {
		const key = parseKey(part);
		if (!key || !(printable(key.key) || KEY_NAME.test(key.key))) return part;
		keys.push(key);
	}
	return keys;
}

/** A plain Tab or Shift+Tab: it moves the focus. */
export const movesOn = (key: Key): boolean =>
	key.key === "Tab" && !key.control && !key.alt && !key.meta;

/** The keys of a step that go where it starts: up to the first that moves the focus on, that one too. */
export function keysThere(keys: readonly Key[]): readonly Key[] {
	const moves = keys.findIndex(movesOn);
	return moves < 0 ? keys : keys.slice(0, moves + 1);
}

const MOVES = new Set([
	"Tab",
	"Escape",
	"ArrowUp",
	"ArrowDown",
	"ArrowLeft",
	"ArrowRight",
	"PageUp",
	"PageDown",
	"Home",
	"End",
]);

/** The keys that move a range input (`rangeAfterKey`). */
const RANGE_KEYS = new Set(
	[...MOVES].filter((key) => key !== "Tab" && key !== "Escape"),
);

/** Why Enter in a field asks: a message may go, a form be sent. */
export const ENTER_IN_FIELD = "it may send or act: Enter in a field";
/** Why a character or a modified key outside a field asks. */
export const SHORTCUT = "it may be a keyboard shortcut";

/** Whether the focus is in a search field. */
function searchField(element: Element): boolean {
	if ((element.getAttribute("type") ?? "").toLowerCase() === "search")
		return true;
	if (element.getAttribute("role") === "searchbox") return true;
	const form = (element as HTMLInputElement).form;
	return (
		form?.getAttribute("role") === "search" ||
		closestFlat(element, "[role=search], search") !== null
	);
}

/** Pressing `key` with the focus on `focused` (the page body if none). */
export function keyRisk(
	key: Key,
	focused: Element | null,
	context: PageContext,
	name = "",
): Risk {
	// Each key of a step goes where the focus is by then, which may be such a frame.
	const refuse = focused ? frameRefusal(focused) : undefined;
	if (refuse !== undefined) return { refuse, reasons: [] };
	// A key in a list chooses in it: the checks of choosing there.
	const list = focused ? listRisk(key, focused, context) : undefined;
	if (list && focused?.localName === "select") return list;
	const risk = fieldKeyRisk(key, focused, context, name);
	if (!list || risk.refuse || list.reasons.length === 0) return risk;
	const reasons = [...risk.reasons];
	for (const reason of list.reasons)
		if (!reasons.includes(reason)) reasons.push(reason);
	return { reasons };
}

/** `keyRisk` but for the choice in a list. */
function fieldKeyRisk(
	key: Key,
	focused: Element | null,
	context: PageContext,
	name: string,
): Risk {
	const field = focused && isTextField(focused) ? focused : undefined;
	const secret = field ? secretKind(field) : undefined;
	const modified = key.control || key.alt || key.meta;
	if (
		(secret === "password" || secret === "card") &&
		!(key.key === "Tab" || key.key === "Escape")
	)
		return {
			refuse: refusedField(field as Element),
			reasons: [],
		};
	if (MOVES.has(key.key) && !modified)
		return focused && isRange(focused) && RANGE_KEYS.has(key.key)
			? changeRisk(focused, context)
			: { reasons: [] };
	/** Enter or Space on a focused element: a button or link always asks (the page's keydown acts first), plus what a click on it weighs. */
	const press = (element: Element, label: string): Risk => {
		const click = clickRisk(element, context, name);
		if (click.refuse) return click;
		const reasons = activated(element).matches(BUTTON_OR_LINK)
			? [`it may send or act: ${label} on a button or link`, ...click.reasons]
			: click.reasons;
		return { reasons };
	};
	if (key.key === "Enter") {
		if (field) {
			if (
				field.localName === "textarea" ||
				(field as HTMLElement).isContentEditable
			)
				return { reasons: [ENTER_IN_FIELD] };
			// What the browser submits for Enter: the default button's click, or nothing.
			const submission = enterSubmission(field, context);
			if (submission.refuse) return submission;
			// A search to another site asks like any submission there (rule 2).
			if (searchField(field) && !modified)
				return { reasons: submission.reasons };
			return {
				reasons: [ENTER_IN_FIELD, ...submission.reasons],
			};
		}
		if (focused && focused !== focused.ownerDocument.body)
			return press(focused, "Enter");
		return { reasons: [SHORTCUT] };
	}
	if (
		key.key === " " &&
		!field &&
		focused &&
		focused !== focused.ownerDocument.body
	)
		return press(focused, "Space");
	if (field && !modified) {
		if (secret === "code")
			return { reasons: ["it types into a one-time code field"] };
		// A key fires no `change`, only `input`.
		return changeRisk(field, context, ["oninput"]);
	}
	if (field && modified) return { reasons: [] };
	if (
		printable(key.key) ||
		modified ||
		key.key === "Backspace" ||
		key.key === "Delete"
	)
		return { reasons: [SHORTCUT] };
	return { reasons: [] };
}
