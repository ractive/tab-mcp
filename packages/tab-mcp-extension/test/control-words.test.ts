/**
 * The word check (`control/words.ts`): whole words and phrases, and an
 * address's acting segments.
 */

import { describe, expect, test } from "bun:test";
import {
	addressMatches,
	normalize,
	wordCount,
	wordMatches,
} from "../src/control/words.ts";

describe("the word check", () => {
	test("whole words and phrases, case and accents ignored", () => {
		expect(wordMatches("Place order")).toEqual([
			{ kind: "pay", word: "place order" },
		]);
		expect(wordMatches("ÜBERWEISEN")).toEqual([
			{ kind: "pay", word: "überweisen" },
		]);
		expect(wordMatches("S’abonner")).toEqual([
			{ kind: "pay", word: "s'abonner" },
		]);
		expect(wordMatches("Supprimer le compte")).toEqual([
			{ kind: "delete", word: "supprimer" },
		]);
		// Not inside another word.
		expect(wordMatches("Repayment schedule")).toEqual([]);
		expect(wordMatches("Postal code")).toEqual([]);
		// Left out on purpose.
		expect(wordMatches("Cancel")).toEqual([]);
		expect(wordMatches("Sign in")).toEqual([]);
	});

	test("one match per kind, the longest", () => {
		expect(wordMatches("Accept all")).toEqual([
			{ kind: "consent", word: "accept all" },
		]);
	});

	test("words are counted between spaces and punctuation", () => {
		expect(wordCount("Jetzt kaufen")).toBe(2);
		expect(wordCount("Wir kaufen einen Bauernhof")).toBe(4);
		expect(wordCount("  ")).toBe(0);
		expect(normalize("Hello, World!")).toBe(" hello world ");
	});

	test("an address counts by whole segments or query values that act, not by a slug's words", () => {
		const words = (url: string) =>
			addressMatches(new URL(url)).map((m) => m.word);
		expect(words("https://a.example/newsletter/unsubscribe?token=x")).toEqual([
			"unsubscribe",
		]);
		expect(words("https://a.example/account/delete")).toEqual(["delete"]);
		expect(words("https://a.example/x?action=remove")).toEqual(["remove"]);
		expect(words("https://a.example/invitations/accept")).toEqual(["accept"]);
		expect(
			words("https://a.example/world/2025/ukraine-military-commander"),
		).toEqual([]);
		expect(
			words("https://a.example/wiki/Patrician_(post-Roman_Europe)"),
		).toEqual([]);
		expect(words("https://a.example/buy")).toEqual([]);
		// A route in the fragment as a path (DEC-254), an anchor not.
		expect(words("https://a.example/#/account/delete")).toEqual(["delete"]);
		expect(words("https://a.example/app#!/newsletter/unsubscribe")).toEqual([
			"unsubscribe",
		]);
		expect(words("https://a.example/remove#/delete")).toEqual(["remove"]);
		expect(words("https://a.example/#delete")).toEqual([]);
		expect(words("https://a.example/#/docs/how-to-delete-a-file")).toEqual([]);
	});
});
