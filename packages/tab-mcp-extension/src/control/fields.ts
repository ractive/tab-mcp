/**
 * Fields whose values browser control never shows and, but for a one-time
 * code, never types into (iteration 57): passwords, payment cards (with
 * PIN and IBAN), one-time codes. Recognised by type, `autocomplete`, and
 * by the words of the field's name, id, placeholder and label.
 */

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
 * "show password" toggle makes it text). After the code words: "one time
 * password" is a code.
 */
const PASSWORD_WORDS = [
	"password",
	"passwd",
	"pwd",
	"passcode",
	"passwort",
	"kennwort",
	"mot de passe",
].map(normalize);

/** The words a field is known by: its name, id, placeholder, labels, aria-label. */
function fieldWords(field: Element): string {
	const parts = [
		field.getAttribute("name"),
		field.getAttribute("id"),
		field.getAttribute("placeholder"),
		field.getAttribute("aria-label"),
		field.getAttribute("title"),
	];
	const labels = (field as HTMLInputElement).labels;
	if (labels) for (const label of labels) parts.push(label.textContent);
	const labelledBy = field.getAttribute("aria-labelledby");
	if (labelledBy)
		for (const id of labelledBy.split(/\s+/))
			parts.push(field.ownerDocument.getElementById(id)?.textContent ?? null);
	// Names like "cardNumber" and "card_number" as words.
	return normalize(
		parts
			.filter((p): p is string => typeof p === "string")
			.join(" ")
			.replace(/([a-z])([A-Z])/g, "$1 $2")
			.replace(/[_-]+/g, " "),
	);
}

const has = (words: string, list: readonly string[]) =>
	list.some((needle) => words.includes(needle));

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
	if (tag === "input" && type === "password") return "password";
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
	if (has(words, PASSWORD_WORDS)) return "password";
	return undefined;
}
