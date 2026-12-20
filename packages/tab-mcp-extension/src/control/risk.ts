/**
 * Browser control's risk check (iteration 57, "Risky actions: what asks"):
 * run in the content script at the moment of the action, from the page as
 * it is, never from the AI app's words. It returns the reasons a question
 * shows, or a refusal for what is never done.
 */

import { dateFormat, isTextField, secretKind } from "./fields.ts";
import { nameOf, roleOf } from "./outline.ts";
import type { AskMode } from "./protocol.ts";
import {
	addressMatches,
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
	ask: AskMode;
}

/**
 * The parent in the flat tree: the slot a slotted node shows in, else the
 * parent, a shadow root's host in place of the root.
 */
export function flatParent(node: globalThis.Node): globalThis.Node | null {
	const slot = (node as Element).assignedSlot;
	if (slot) return slot;
	const parent: globalThis.Node | null = node.parentNode;
	return parent?.nodeType === 11
		? ((parent as ShadowRoot).host ?? null)
		: parent;
}

/** `closest` in the flat tree (open shadow roots, slots). */
export function closestFlat(
	element: Element,
	selector: string,
): Element | null {
	for (
		let node: globalThis.Node | null = element;
		node;
		node = flatParent(node)
	)
		if (node.nodeType === 1 && (node as Element).matches(selector))
			return node as Element;
	return null;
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

const parse = (href: string, base: string): URL | undefined => {
	try {
		return new URL(href, base);
	} catch {
		return undefined;
	}
};

/**
 * Where an `a[href]` or `area[href]` goes, whatever its role: an http(s)
 * address that is not this document with another fragment.
 */
export function linkTarget(element: Element, page: string): URL | undefined {
	if (element.localName !== "a" && element.localName !== "area")
		return undefined;
	const href = element.getAttribute("href");
	if (href === null) return undefined;
	// Resolved first, as the browser does: under a `<base>`, "#top" is another page.
	const url = parse(href, element.baseURI || page);
	if (!url || (url.protocol !== "http:" && url.protocol !== "https:"))
		return undefined;
	const withoutHash = (u: URL) => u.href.split("#")[0];
	const here = parse(page, page);
	const sameDocument =
		here !== undefined && withoutHash(url) === withoutHash(here);
	if (sameDocument && (url.hash !== "" || href.trim().startsWith("#")))
		return undefined;
	return url;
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

/** The submit button's form, if `element` is a submit button. */
function submitted(
	element: Element,
): { form: HTMLFormElement; submitter: Element } | undefined {
	if (!isSubmitButton(element)) return undefined;
	const form = (element as HTMLButtonElement).form;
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
	for (const field of Array.from(form.elements)) {
		const type = (field.getAttribute("type") ?? "").toLowerCase();
		if (field.localName === "input" && type === "file") file = true;
		const secret = secretKind(field);
		if (secret === "password") password = true;
		if (secret === "card") card = true;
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
	const action = parse(actionAttribute || page, form.baseURI || page);
	const origin = parse(page, page)?.origin;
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

function inCookieBanner(element: Element): boolean {
	for (let node: Element | null = element; node; node = node.parentElement) {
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

/** The words that count for `target` (rule 3); `name` is its accessible name. */
function targetWords(target: Element, name: string, page: string): WordMatch[] {
	const texts: string[] = [];
	const seen = new Map<string, WordMatch>();
	// An address counts by its acting words only (PR 2: a slug's words are titles).
	const address = linkTarget(target, page);
	if (address)
		for (const match of addressMatches(address)) seen.set(match.kind, match);
	if (navigatingLink(target, page)) {
		if (wordCount(name) <= 3) texts.push(name);
	} else {
		texts.push(name);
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
	for (const text of texts)
		for (const match of wordMatches(text))
			if (!seen.has(match.kind)) seen.set(match.kind, match);
	return [...seen.values()];
}

const CHECKOUT_WORDS = new Set([
	"cart",
	"checkout",
	"payment",
	"pay",
	"billing",
	"order",
	"kasse",
	"warenkorb",
	"panier",
	"carrello",
]);

/** Rule 4: the page's address says checkout or account settings. */
export function checkoutPage(page: string): boolean {
	const url = parse(page, page);
	if (!url) return false;
	const path = url.pathname.toLowerCase();
	if (path.includes("account/delete") || path.includes("settings/security"))
		return true;
	return path
		.split(/[/\-_.]+/)
		.some(
			(segment) =>
				CHECKOUT_WORDS.has(segment) ||
				(segment.endsWith("s") && CHECKOUT_WORDS.has(segment.slice(0, -1))),
		);
}

const DOWNLOADS =
	/\.(exe|dmg|pkg|msi|zip|apk|deb|rpm|appimage|iso|bat|cmd|scr|jar|7z|rar|tar|gz|xz)$/i;

/** The only reason where the site asks before every action and nothing else does. */
export const EVERY = "the site is set to ask before every action";

function finish(reasons: string[], context: PageContext): Risk {
	if (context.ask === "every" && reasons.length === 0)
		return { reasons: [EVERY] };
	return { reasons };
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
	const origin = parse(page, page)?.origin;
	if (address && address.origin !== origin)
		reasons.push(`it goes to another site: ${address.origin}`);
	const nameOfElement = (named: Element) => {
		if (named === element && name !== "") return name;
		const view = named.ownerDocument.defaultView;
		return nameOf(
			named,
			roleOf(named, view ? view.getComputedStyle(named) : undefined),
		);
	};
	const words = targetWords(target, nameOfElement(target), page);
	if (own !== target)
		for (const match of targetWords(own, nameOfElement(own), page))
			if (!words.some((known) => known.kind === match.kind)) words.push(match);
	reasons.push(...wordReasons(words, target));
	// A plain link to this site, or within this page, is not a checkout action.
	const inPage =
		address === undefined &&
		(target.getAttribute("href") ?? "").trim().length > 1 &&
		(target.getAttribute("href") ?? "").trim().startsWith("#");
	if (checkoutPage(page) && !(link && link.origin === origin) && !inPage)
		reasons.push("the page is a checkout or an account's settings");
	if (
		(target.localName === "a" || target.localName === "area") &&
		(target.hasAttribute("download") ||
			(address !== undefined && DOWNLOADS.test(address.pathname)))
	)
		reasons.push("it downloads a file");
	return finish(reasons, context);
}

/** Scrolling: a question only where the site asks before every action. */
export function scrollRisk(context: PageContext): Risk {
	return finish([], context);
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
			refuse: "The user must type into this field themselves.",
			reasons: [],
		};
	const reasons: string[] = [];
	if (secret === "code") reasons.push("it types into a one-time code field");
	if (submit) {
		const submission = enterSubmission(field, context);
		if (submission.refuse) return submission;
		reasons.push(...submission.reasons);
	}
	return finish(reasons, context);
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
	const view = button.ownerDocument.defaultView;
	const name = nameOf(
		button,
		roleOf(button, view ? view.getComputedStyle(button) : undefined),
	);
	const words = wordReasons(targetWords(button, name, context.href), button);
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
	const onchange = select.getAttribute("onchange") ?? "";
	if (select.form && /submit/i.test(onchange)) {
		const submission = submissionRisk(
			select.form,
			undefined,
			context.href,
			true,
		);
		if (submission.refuse) return submission;
		reasons.push(...submission.reasons);
	}
	return finish([...new Set(reasons)], context);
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
		if (!option || next === select.selectedIndex) return finish([], context);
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

const printable = (key: string) => [...key].length === 1;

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
	// A key in a list chooses in it: the checks of choosing there.
	const list = focused ? listRisk(key, focused, context) : undefined;
	if (list && focused?.localName === "select") return list;
	const risk = fieldKeyRisk(key, focused, context, name);
	if (!list || risk.refuse || list.reasons.length === 0) return risk;
	const reasons = risk.reasons.filter((reason) => reason !== EVERY);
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
			refuse: "The user must type into this field themselves.",
			reasons: [],
		};
	if (MOVES.has(key.key) && !modified) return finish([], context);
	/** Enter or Space on a focused element: a button or link always asks (the page's keydown acts first), plus what a click on it weighs. */
	const press = (element: Element, label: string): Risk => {
		const click = clickRisk(element, { ...context, ask: "risky" }, name);
		if (click.refuse) return click;
		const reasons = activated(element).matches(BUTTON_OR_LINK)
			? [`it may send or act: ${label} on a button or link`, ...click.reasons]
			: click.reasons;
		return finish(reasons, context);
	};
	if (key.key === "Enter") {
		if (field) {
			if (
				field.localName === "textarea" ||
				(field as HTMLElement).isContentEditable
			)
				return finish(["it may send or act: Enter in a field"], context);
			// What the browser submits for Enter: the default button's click, or nothing.
			const submission = enterSubmission(field, context);
			if (submission.refuse) return submission;
			// A search to another site asks like any submission there (rule 2).
			if (searchField(field) && !modified)
				return finish(submission.reasons, context);
			return finish(
				["it may send or act: Enter in a field", ...submission.reasons],
				context,
			);
		}
		if (focused && focused !== focused.ownerDocument.body)
			return press(focused, "Enter");
		return finish(["it may be a keyboard shortcut"], context);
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
			return finish(["it types into a one-time code field"], context);
		return finish([], context);
	}
	if (field && modified) return finish([], context);
	if (
		printable(key.key) ||
		modified ||
		key.key === "Backspace" ||
		key.key === "Delete"
	)
		return finish(["it may be a keyboard shortcut"], context);
	return finish([], context);
}
