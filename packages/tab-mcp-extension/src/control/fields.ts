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

/**
 * The labels of `field`: its own (`labels`, `for` in its tree), and in the
 * flat tree the one it is in (a text field component inside the page's
 * `label`, whose input the label does not reach).
 */
function labelsOf(field: Element): Element[] {
	const labels = new Set<Element>(
		Array.from((field as HTMLInputElement).labels ?? []),
	);
	const id = field.getAttribute("id");
	const root = field.getRootNode() as Document | ShadowRoot;
	if (id && root.nodeType === 11)
		for (const label of root.querySelectorAll("label[for]"))
			if (label.getAttribute("for") === id) labels.add(label);
	const around = closestFlat(field, "label");
	if (around) labels.add(around);
	return [...labels];
}

/** The words a field is known by: its name, id, placeholder, labels, aria-label. */
function fieldWords(field: Element): string {
	const parts = [
		field.getAttribute("name"),
		field.getAttribute("id"),
		field.getAttribute("placeholder"),
		field.getAttribute("aria-label"),
		field.getAttribute("title"),
	];
	for (const label of labelsOf(field)) parts.push(label.textContent);
	const labelledBy = field.getAttribute("aria-labelledby");
	// In the field's own tree: a component labels its input in its shadow root.
	if (labelledBy)
		for (const id of labelledBy.split(/\s+/))
			if (id) parts.push(byId(field, id)?.textContent ?? null);
	return asWords(parts);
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
	const type = (field.getAttribute("type") ?? "").toLowerCase();
	if (tag === "input" && type === "password") {
		WAS_PASSWORD.add(field);
		return "password";
	}
	if (WAS_PASSWORD.has(field)) return "password";
	const autocomplete = (field.getAttribute("autocomplete") ?? "")
		.toLowerCase()
		.split(/\s+/);
	if (autocomplete.some((token) => CARD_AUTOCOMPLETE.has(token))) return "card";
	if (autocomplete.includes("one-time-code")) return "code";
	if (
		autocomplete.includes("current-password") ||
		autocomplete.includes("new-password")
	)
		return "password";
	const words = fieldWords(field);
	if (has(words, CARD_WORDS)) return "card";
	if (has(words, CODE_WORDS)) return "code";
	if (
		saysPassword(words) ||
		passName(field.getAttribute("name")) ||
		passName(field.getAttribute("id"))
	)
		return "password";
	return undefined;
}
