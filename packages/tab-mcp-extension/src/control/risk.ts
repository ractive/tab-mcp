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

/**
 * What a click on `element` activates: a `label` its control, an element
 * inside a button or link that button or link, else the element itself.
 */
export function activated(element: Element): Element {
	const label = closestFlat(element, "label") as HTMLLabelElement | null;
	if (label?.control && !closestFlat(element, ACTIVATES)) return label.control;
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

/** The submit button's form, if `element` is a submit button. */
function submitted(
	element: Element,
): { form: HTMLFormElement; submitter: Element } | undefined {
	const tag = element.localName;
	const type = (element.getAttribute("type") ?? "").toLowerCase();
	const isSubmit =
		(tag === "button" && type !== "reset" && type !== "button") ||
		(tag === "input" && (type === "submit" || type === "image"));
	if (!isSubmit) return undefined;
	const form = (element as HTMLButtonElement).form;
	return form ? { form, submitter: element } : undefined;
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
	const target = activated(element);
	const page = context.href;
	const reasons: string[] = [];
	const type = (target.getAttribute("type") ?? "").toLowerCase();
	if (target.localName === "input" && type === "file")
		return { refuse: "Choosing a file is for the user to do.", reasons: [] };
	const submit = submitted(target);
	if (submit)
		reasons.push(...submissionReasons(submit.form, submit.submitter, page));
	// Any a[href] counts for where it goes, whatever its role (a sanitizer keeps roles).
	const address = linkTarget(target, page);
	const link = navigatingLink(target, page);
	const origin = parse(page, page)?.origin;
	if (address && address.origin !== origin)
		reasons.push(`it goes to another site: ${address.origin}`);
	const view = target.ownerDocument.defaultView;
	const targetName =
		target === element && name !== ""
			? name
			: nameOf(
					target,
					roleOf(target, view ? view.getComputedStyle(target) : undefined),
				);
	reasons.push(...wordReasons(targetWords(target, targetName, page), target));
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
		const form = (field as HTMLInputElement).form;
		if (form) reasons.push(...submissionReasons(form, undefined, context.href));
	}
	return finish(reasons, context);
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
	if (select.form && /submit/i.test(onchange))
		reasons.push(...submissionReasons(select.form, undefined, context.href));
	return finish([...new Set(reasons)], context);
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
			if (searchField(field) && !modified) {
				// A search to another site asks like any submission there (rule 2).
				const form = (field as HTMLInputElement).form;
				return finish(
					form ? submissionReasons(form, undefined, context.href) : [],
					context,
				);
			}
			if (
				field.localName === "textarea" ||
				(field as HTMLElement).isContentEditable
			)
				return finish(["it may send or act: Enter in a field"], context);
			const form = (field as HTMLInputElement).form;
			const reasons = ["it may send or act: Enter in a field"];
			if (form)
				for (const reason of submissionReasons(form, undefined, context.href))
					reasons.push(reason);
			return finish(reasons, context);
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
