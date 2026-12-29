/**
 * The word check of browser control's risk rules (iteration 57, rule 3):
 * words and phrases that say an action buys, deletes, sends, makes an
 * account or consents, in English, German, French and Italian. Matched as
 * whole words and phrases, case and accents ignored.
 *
 * Another language goes into every one of the lists: these, the words of a
 * link's address (`ADDRESS_WORDS`, below), the fields' (`fields.ts`:
 * password, code, card), the checkout's address (`CHECKOUT_WORDS`,
 * `address.ts`) and the panel's warning for a shop or bank
 * (`looksLikeMoney`, `worker/control-host.ts`).
 */

import { hashRoute } from "./address.ts";

/** What a word says an action does. */
export type WordKind = "pay" | "delete" | "send" | "account" | "consent";

const LISTS: Readonly<Record<WordKind, readonly string[]>> = {
	pay: [
		"pay",
		"buy",
		"order now",
		"place order",
		"purchase",
		"checkout",
		"subscribe",
		"donate",
		"book now",
		"transfer",
		"send money",
		"kaufen",
		"bestellen",
		"bezahlen",
		"zahlen",
		"buchen",
		"überweisen",
		"abonnieren",
		"acheter",
		"commander",
		"payer",
		"réserver",
		"virement",
		"s'abonner",
		"acquistare",
		"ordinare",
		"pagare",
		"prenotare",
		"bonifico",
		"abbonarsi",
	],
	delete: [
		"delete",
		"remove",
		"erase",
		"close account",
		"cancel subscription",
		"cancel order",
		"unsubscribe",
		"discard",
		"löschen",
		"entfernen",
		"kündigen",
		"stornieren",
		"supprimer",
		"effacer",
		"résilier",
		"eliminare",
		"elimina",
		"cancellare",
		"disdire",
	],
	send: [
		"send",
		"post",
		"publish",
		"submit",
		"confirm",
		"sign up",
		"senden",
		"absenden",
		"veröffentlichen",
		"bestätigen",
		"unterschreiben",
		"envoyer",
		"publier",
		"confirmer",
		"signer",
		"inviare",
		"pubblicare",
		"confermare",
		"firmare",
	],
	account: [
		"register",
		"create account",
		"authorize",
		"allow",
		"grant access",
		"connect",
		"registrieren",
		"konto erstellen",
		"erlauben",
		"zulassen",
		"verbinden",
		"s'inscrire",
		"créer un compte",
		"autoriser",
		"registrarsi",
		"crea account",
		"autorizzare",
		"consentire",
	],
	consent: [
		"accept",
		"accept all",
		"agree",
		"akzeptieren",
		"alle akzeptieren",
		"zustimmen",
		"accepter",
		"tout accepter",
		"accetta",
		"accetta tutto",
	],
};

/**
 * Lower case, accents off, apostrophes as `'`, everything else that is not
 * a letter or a digit a space; words separated by one space, with one
 * space before and after, so `includes(" word ")` is a whole-word match.
 */
export function normalize(text: string): string {
	const words = text
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[’‘`´]/g, "'")
		.replace(/[^\p{L}\p{N}']+/gu, " ")
		.trim();
	return ` ${words} `;
}

const NORMALIZED: readonly (readonly [WordKind, string, string])[] = (
	Object.entries(LISTS) as [WordKind, readonly string[]][]
).flatMap(([kind, words]) =>
	words.map((word) => [kind, word, normalize(word)] as const),
);

/** A word of the lists found in a text: its kind and the word as listed. */
export interface WordMatch {
	kind: WordKind;
	word: string;
}

/** The listed words in `text`, at most one per kind (the longest). */
export const wordMatches = (text: string): WordMatch[] =>
	matchesIn(text, NORMALIZED);

function matchesIn(text: string, words: typeof NORMALIZED): WordMatch[] {
	if (text.trim() === "") return [];
	const haystack = normalize(text);
	const best = new Map<WordKind, string>();
	for (const [kind, word, needle] of words)
		if (
			haystack.includes(needle) &&
			(best.get(kind)?.length ?? 0) < word.length
		)
			best.set(kind, word);
	return [...best].map(([kind, word]) => ({ kind, word }));
}

/** Answers that say nothing of what they do: the question they answer does. */
const ANSWERS = new Set(
	[
		"yes",
		"ok",
		"okay",
		"sure",
		"continue",
		"proceed",
		"do it",
		"i'm sure",
		"ja",
		"weiter",
		"fortfahren",
		"oui",
		"continuer",
		"d'accord",
		"sì",
		"continua",
		"va bene",
	].map(normalize),
);
/** "Yes, …", "Ja, …": an answer whatever comes after it. */
const YES = /^ (?:yes|ja|oui|si) /;

/** Whether `name`, a button's, is only an answer to a question ("Yes", "OK", "Continue"). */
export const isAnswer = (name: string): boolean => {
	const words = normalize(name);
	return ANSWERS.has(words) || YES.test(words);
};

/** What a question also says of a deletion, which no button is called ("This deletes…", "will be deleted"). */
const DELETES = new Map(
	[
		"deletes",
		"deleted",
		"deleting",
		"deletion",
		"removes",
		"removed",
		"removing",
		"erased",
		"discarded",
		"gelöscht",
		"löscht",
		"löschung",
		"entfernt",
		"supprimé",
		"supprimée",
		"suppression",
		"eliminato",
		"eliminata",
		"eliminazione",
	].map((word) => [normalize(word).trim(), word]),
);

/** Of the send words those that say it in a question too: "Confirm" is any dialog's title, a "post" what it is about. */
const SENDS = new Set([
	"send",
	"publish",
	"submit",
	"senden",
	"absenden",
	"veröffentlichen",
	"envoyer",
	"publier",
	"inviare",
	"pubblicare",
]);

const ASKED = NORMALIZED.filter(
	([kind, word]) =>
		kind === "delete" || kind === "pay" || (kind === "send" && SENDS.has(word)),
);

/**
 * What a Yes to `text`, a dialog's, does, if it deletes, pays or sends: the
 * words of the sentence that asks (`asks`), and those that only the rest has
 * (`also`), which may just name the thing: "Delete this? Buy milk". With
 * none in a sentence that asks, all are `asks`.
 */
export function questionMatches(text: string): {
	asks: WordMatch[];
	also: WordMatch[];
} {
	const all = acting(text);
	const asks = acting((text.match(/[^.!?？]*[?？]/g) ?? []).join(" "));
	if (asks.length === 0) return { asks: all, also: [] };
	return {
		asks,
		also: all.filter(({ kind }) => !asks.some((one) => one.kind === kind)),
	};
}

/** The words of `text` that delete, pay or send, one of each kind. */
function acting(text: string): WordMatch[] {
	const found = matchesIn(text, ASKED);
	if (found.some(({ kind }) => kind === "delete")) return found;
	const word = normalize(text)
		.trim()
		.split(" ")
		.map((one) => DELETES.get(one))
		.find((one) => one !== undefined);
	return word === undefined ? found : [...found, { kind: "delete", word }];
}

/**
 * Words that act when a link to them is followed (a GET that unsubscribes,
 * deletes, confirms, accepts): the delete and consent words, and confirm,
 * authorize, allow. Only these count in a link's address.
 */
const ADDRESS_WORDS: ReadonlyMap<string, WordMatch> = new Map(
	[
		...LISTS.delete.map((word) => ({ kind: "delete" as const, word })),
		...LISTS.consent.map((word) => ({ kind: "consent" as const, word })),
		...["confirm", "bestätigen", "confirmer", "confermare"].map((word) => ({
			kind: "send" as const,
			word,
		})),
		...["authorize", "autoriser", "autorizzare", "allow"].map((word) => ({
			kind: "account" as const,
			word,
		})),
	].map((match) => [normalize(match.word), match]),
);

/**
 * The acting words in a link's address: a whole path segment or query key
 * or value that is one of them (`/unsubscribe`, `/account/delete`,
 * `?action=remove`), not a word inside a longer one, as an article's slug
 * is ("…-military-commander"). A segment of the route in its fragment
 * (`#/account/delete`, `hashRoute`) counts as one of the path.
 */
export function addressMatches(url: URL): WordMatch[] {
	const pieces = segments(url.pathname);
	for (const [key, value] of url.searchParams) pieces.push(key, value);
	return actingWords([...pieces, ...segments(hashRoute(url.hash))]);
}

/** `addressMatches` of the route alone: what a link to another route of the same page says. */
export function routeMatches(url: URL): WordMatch[] {
	return actingWords(segments(hashRoute(url.hash)));
}

/** A path's segments, decoded. */
function segments(path: string): string[] {
	return path.split("/").map((segment) => {
		try {
			return decodeURIComponent(segment);
		} catch {
			return segment;
		}
	});
}

/** The first acting word of each kind among `pieces`. */
function actingWords(pieces: readonly string[]): WordMatch[] {
	const found = new Map<WordKind, WordMatch>();
	for (const piece of pieces) {
		const match = ADDRESS_WORDS.get(normalize(piece.replace(/[-_+.]+/g, " ")));
		if (match && !found.has(match.kind)) found.set(match.kind, match);
	}
	return [...found.values()];
}

/** How many words `text` has (letters or digits between spaces). */
export function wordCount(text: string): number {
	const words = normalize(text).trim();
	return words === "" ? 0 : words.split(" ").length;
}
