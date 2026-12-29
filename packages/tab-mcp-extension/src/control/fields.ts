/**
 * Fields whose values browser control never shows and, but for a one-time
 * code, never types into (iteration 57): passwords, payment cards (with
 * PIN and IBAN), one-time codes. Recognised by type, `autocomplete`, and
 * by the words of the field's name, id, placeholder and label.
 */

import { byId, closestFlat } from "./flat.ts";
import { normalize } from "./words.ts";

/** Why a field's value is hidden. */
export type SecretKind = "password" | "card" | "code";

const CARD_AUTOCOMPLETE = new Set([
	"cc-number",
	"cc-csc",
	"cc-exp",
	"cc-exp-month",
	"cc-exp-year",
]);

/** Words of a field's label that say card number, security code, PIN, IBAN. */
const CARD_WORDS = [
	"card number",
	"credit card",
	"security code",
	"cvc",
	"cvv",
	"cvc2",
	"cvv2",
	"csc",
	"pin",
	"iban",
	"kartennummer",
	"kreditkarte",
	"kreditkartennummer",
	"prufnummer",
	"sicherheitscode",
	"numero de carte",
	"cryptogramme",
	"numero della carta",
	"codice di sicurezza",
	"cardnumber",
	"card no",
	"ccnumber",
	"cc number",
].map(normalize);

/** Words that say one-time code. */
const CODE_WORDS = [
	"one time code",
	"one time password",
	"otp",
	"verification code",
	"2fa",
	"two factor",
	"authentication code",
	"bestatigungscode",
	"verifizierungscode",
	"einmalcode",
	"code de verification",
	"codice di verifica",
	"codice otp",
].map(normalize);

/**
 * Words that say password, for a field that is not `type="password"` (a
 * "show password" toggle makes it text), found inside a longer word too
 * ("newpassword", "Passwortbestätigung"). After the code words: "one time
 * password" is a code.
 */
const PASSWORD_PARTS = [
	"password",
	"passwd",
	"passwort",
	"passcode",
	"passphrase",
	"motdepasse",
	"kennwort",
	"wachtwoord",
	"wachtwort",
	"passord",
	"losenord",
	"adgangskode",
	"salasana",
	"haslo",
	"hasło",
	"heslo",
	"jelszo",
	"lozinka",
	"contrasena",
	"senha",
	"sifre",
	"пароль",
	"密码",
	"密碼",
	"パスワード",
	"비밀번호",
	"pwd",
].map((word) => normalize(word).trim());

/** Words with a password word inside that are not one. */
const NOT_PASSWORD = ["passwordless"];

/**
 * A whole name or id, lower case and without separators, that is "pass"
 * or "pw" with a usual prefix or suffix ("user_pass", "newPass", "pass2",
 * "pwConfirm"), but not a longer word or another kind of pass
 * ("passport", "bypass", "boardingPass", "pass_id", "passType"). Names
 * only: a label's "Boarding pass" is not a password.
 */
const PASS_NAME =
	/^(new|old|cur|current|confirm|conf|re|repeat|retype|verify|user|usr|my|login|admin|db|account|acct|txt|input)?(pass|pw)(w|\d+|new|old|confirm|conf|again|repeat|retype|verify|check)?$/;

/** Whether a field's name or id (`PASS_NAME`) says password. */
function passName(name: string | null): boolean {
	return (
		name !== null &&
		PASS_NAME.test(name.toLowerCase().replace(/[\s_.[\]-]+/g, ""))
	);
}

/** Whether `words` (normalized) hold a password word (`PASSWORD_PARTS`). */
function saysPassword(words: string): boolean {
	if (words.includes(" mot de passe ")) return true;
	return words
		.trim()
		.split(" ")
		.some(
			(token) =>
				!NOT_PASSWORD.some((word) => token.includes(word)) &&
				PASSWORD_PARTS.some((part) => token.includes(part)),
		);
}

/** Names like "cardNumber" and "card_number" as words, normalized. */
const asWords = (parts: (string | null | undefined)[]) =>
	normalize(
		parts
			.filter((p): p is string => typeof p === "string")
			.join(" ")
			.replace(/([a-z])([A-Z])/g, "$1 $2")
			.replace(/[_-]+/g, " "),
	);

/** Of a label of a field of several lines, the words that say what the field is; what follows explains it. */
const NAMING_WORDS = 12;

/**
 * The first words of `label`, without what a field in it holds: a
 * `textarea`'s text and a list's options are part of the label's text.
 */
function naming(label: Element | string | null): string {
	const textOf = (node: Node): string =>
		/^(?:textarea|select)$/i.test(node.nodeName)
			? " "
			: node.nodeType === 3
				? (node.nodeValue ?? "")
				: Array.from(node.childNodes, textOf).join("");
	const text = typeof label === "string" ? label : label ? textOf(label) : "";
	return text
		.replace(/mot\s+de\s+passe/gi, "motdepasse")
		.trim()
		.split(/\s+/)
		.slice(0, NAMING_WORDS)
		.join(" ");
}

/**
 * The words a field is known by: its name, id, placeholder, labels,
 * aria-label. `own`: as the field's document reads them (its `labels`,
 * `aria-labelledby` in the document); `all`: with what the page shows
 * around it in the flat tree too (finding 12 of iteration 59): a label by
 * `for` or `aria-labelledby` in its own shadow root, the page's `label`
 * around its component. `password`: the ones that may say password. In a
 * field of several lines, which shows what is typed, that is its name, id
 * and placeholder and of each label, `aria-label` and `title` the start
 * (`naming`): a help text in the label that gets to "the provided username
 * and password" says nothing about the field (a store's "Additional
 * instructions"). Not where the page has it drawn as dots.
 */
function fieldWords(field: Element): {
	own: string;
	all: string;
	password: string;
} {
	const around = closestFlat(field, "label");
	const parts = [
		field.getAttribute("name"),
		field.getAttribute("id"),
		field.getAttribute("placeholder"),
		field.getAttribute("aria-label"),
		field.getAttribute("title"),
	];
	const labels = new Set<Element>(
		Array.from((field as HTMLInputElement).labels ?? []),
	);
	for (const label of labels) parts.push(label.textContent);
	const ids = (field.getAttribute("aria-labelledby") ?? "")
		.split(/\s+/)
		.filter(Boolean);
	for (const id of ids)
		parts.push(field.ownerDocument.getElementById(id)?.textContent ?? null);
	const own = asWords(parts);
	const more: (string | null)[] = [];
	const root = field.getRootNode() as Document | ShadowRoot;
	const id = field.getAttribute("id");
	if (root.nodeType === 11) {
		if (id)
			for (const label of root.querySelectorAll("label[for]"))
				if (label.getAttribute("for") === id && !labels.has(label))
					more.push(label.textContent);
		for (const one of ids) more.push(byId(field, one)?.textContent ?? null);
	}
	if (around && !labels.has(around)) more.push(around.textContent);
	const all = more.length === 0 ? own : asWords([...parts, ...more]);
	if (field.localName !== "textarea" || drawsDots(field))
		return { own, all, password: all };
	const named = new Set<Element | null>(labels);
	if (id && root.nodeType === 11)
		for (const label of root.querySelectorAll("label[for]"))
			if (label.getAttribute("for") === id) named.add(label);
	for (const one of ids)
		named
			.add(field.ownerDocument.getElementById(one))
			.add(byId(field, one) ?? null);
	named.add(around);
	const password = asWords([
		...["name", "id", "placeholder"].map((name) => field.getAttribute(name)),
		...["aria-label", "title"].map((name) => naming(field.getAttribute(name))),
		...Array.from(named, (label) => naming(label)),
	]);
	return { own, all, password };
}

const has = (words: string, list: readonly string[]) =>
	list.some((needle) => words.includes(needle));

/**
 * Fields seen with `type="password"`: they stay password fields for the
 * document's life, whatever a "show password" toggle makes them.
 */
const WAS_PASSWORD = new WeakSet<Element>();

/**
 * Whether a query parameter named `name` holds a secret (a password, a
 * card's number or code): its value is not shown in an address.
 */
export function secretParameter(name: string): boolean {
	const words = asWords([name]);
	return saysPassword(words) || passName(name) || has(words, CARD_WORDS);
}

/**
 * `url` with the values of its secret query parameters (`secretParameter`)
 * replaced by "hidden": a form sent with GET puts its fields into the
 * address, a password included.
 */
export function hideSecretParameters(url: string): string {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return url;
	}
	if (parsed.search === "") return url;
	// In place, in the address as written: the rest keeps its order and escapes.
	let hidden = false;
	const pairs = parsed.search
		.slice(1)
		.split("&")
		.map((pair) => {
			const equals = pair.indexOf("=");
			const raw = equals < 0 ? pair : pair.slice(0, equals);
			let name = raw;
			try {
				name = decodeURIComponent(raw.replace(/\+/g, " "));
			} catch {
				// A malformed escape: the name as written.
			}
			if (!secretParameter(name)) return pair;
			hidden = true;
			return `${raw}=hidden`;
		});
	if (!hidden) return url;
	parsed.search = `?${pairs.join("&")}`;
	return parsed.href;
}

/** Whether `element` takes text: an input of a text kind, a textarea, an editing host. */
export function isTextField(element: Element): boolean {
	if (element.localName === "textarea") return true;
	if (element.localName === "input")
		return TEXT_TYPES.has((element.getAttribute("type") ?? "").toLowerCase());
	return (element as HTMLElement).isContentEditable === true;
}

const TEXT_TYPES = new Set([
	"text",
	"search",
	"email",
	"url",
	"tel",
	"password",
	"number",
	"",
	// Typed as text ("2026-12-20"): the browser's picker has no role of its own.
	"date",
	"time",
	"datetime-local",
	"month",
	"week",
]);

/** The value format of a date or time field; the browser empties any other. */
const DATE_FORMATS: Readonly<Record<string, string>> = {
	date: "YYYY-MM-DD",
	time: "HH:MM",
	"datetime-local": "YYYY-MM-DDTHH:MM",
	month: "YYYY-MM",
	week: "YYYY-Www",
};

/** The format a date or time `input` takes its value in; undefined for any other element. */
export function dateFormat(element: Element): string | undefined {
	if (element.localName !== "input") return undefined;
	return DATE_FORMATS[(element.getAttribute("type") ?? "").toLowerCase()];
}

/** Why the value of `field` is hidden, or `undefined` if it is not. */
export function secretKind(field: Element): SecretKind | undefined {
	const tag = field.localName;
	if (tag !== "input" && tag !== "textarea" && tag !== "select") {
		if ((field as HTMLElement).isContentEditable !== true) return undefined;
	}
	return secretOf(field);
}

/** Whether the page has the browser draw dots for the text of `field`, as for a password. */
function drawsDots(field: Element): boolean {
	const style = field.ownerDocument.defaultView?.getComputedStyle(field);
	const dots = style?.getPropertyValue("-webkit-text-security") ?? "";
	return dots !== "" && dots !== "none";
}

const autocompleteOf = (field: Element): string[] =>
	(field.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);

/**
 * Whether `autocomplete` makes `field` one for a password. "new-password"
 * is also how a page keeps the browser from filling in anything (Ant
 * Design's list boxes): in a field with suggestions, or of several lines,
 * which show what is typed, it says nothing, and the field's words and names
 * decide; not where the page has it drawn as dots all the same.
 */
function passwordByAutocomplete(
	field: Element,
	autocomplete: readonly string[],
): boolean {
	if (autocomplete.includes("current-password")) return true;
	if (!autocomplete.includes("new-password")) return false;
	const plain =
		field.localName === "textarea" ||
		field.getAttribute("role") === "combobox" ||
		/^(?:list|both)$/.test(field.getAttribute("aria-autocomplete") ?? "");
	return !plain || drawsDots(field);
}

/** `secretKind` for an element that is no field but shows a value (a custom list box's button): by the same words. */
export function secretOf(field: Element): SecretKind | undefined {
	const tag = field.localName;
	const type = (field.getAttribute("type") ?? "").toLowerCase();
	if (tag === "input" && type === "password") {
		WAS_PASSWORD.add(field);
		return "password";
	}
	if (WAS_PASSWORD.has(field)) return "password";
	const autocomplete = autocompleteOf(field);
	if (autocomplete.some((token) => CARD_AUTOCOMPLETE.has(token))) return "card";
	if (autocomplete.includes("one-time-code")) return "code";
	if (passwordByAutocomplete(field, autocomplete)) return "password";
	// Words from around the field in the flat tree may make it a card or
	// password field, never only a code field (which asks, not refuses).
	const { own, all: words, password } = fieldWords(field);
	if (has(words, CARD_WORDS)) return "card";
	if (has(own, CODE_WORDS) && !(own !== words && saysPassword(password)))
		return "code";
	if (
		saysPassword(password) ||
		passName(field.getAttribute("name")) ||
		passName(field.getAttribute("id"))
	)
		return "password";
	return undefined;
}

/**
 * Why typing into `field`, a password or card field, is refused, as the
 * step's error says it: which of the field's own marks made it one, so a
 * wrong one can be told (dogfooding: a store's "Additional instructions").
 * Never the page's words: a refusal may come before the user let the AI app
 * read the site.
 */
export function refusedField(field: Element): string {
	const refused = "The user must type into this field themselves";
	const type = (field.getAttribute("type") ?? "").toLowerCase();
	if (type === "password") return `${refused}.`;
	const says = (words: string, password = words) =>
		has(words, CARD_WORDS) || saysPassword(password);
	const { all, password } = fieldWords(field);
	const kind = secretOf(field) === "card" ? "payment card" : "password";
	const names = [field.getAttribute("name"), field.getAttribute("id")];
	const autocomplete = autocompleteOf(field);
	const by =
		autocomplete.some((token) => CARD_AUTOCOMPLETE.has(token)) ||
		passwordByAutocomplete(field, autocomplete)
			? "its autocomplete attribute"
			: names.some(passName) || says(asWords(names))
				? "its name or id in the page's code"
				: says(all, password)
					? "its label"
					: undefined;
	// Shown with "show password" on: it was `type="password"` before.
	if (by === undefined) return `${refused}.`;
	return `${refused}: ${by} says it is a ${kind} field.`;
}
