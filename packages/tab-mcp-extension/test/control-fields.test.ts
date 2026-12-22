/**
 * Browser control's hidden fields (`control/fields.ts`): passwords, cards,
 * PIN, IBAN and one-time codes.
 */

import { describe, expect, test } from "bun:test";
import { secretKind } from "../src/control/fields.ts";
import { $, testPages } from "./control-dom.ts";

const { page } = testPages();

describe("hidden fields", () => {
	test("passwords, cards, PIN, IBAN and one-time codes, by type, autocomplete and label", () => {
		const document = page(`
			<input id="a" type="password">
			<input id="b" autocomplete="cc-number">
			<input id="c" autocomplete="one-time-code">
			<label for="d">Kartennummer</label><input id="d">
			<input id="e" name="cardNumber">
			<input id="f" placeholder="IBAN">
			<label>Prüfnummer <input id="g"></label>
			<input id="h" aria-label="Code de vérification">
			<input id="i" aria-label="Your PIN">
			<input id="j" name="email">
			<input id="k" aria-label="Pinterest profile">
			<input id="l" autocomplete="current-password">`);
		const kind = (id: string) => secretKind($(document, `#${id}`));
		expect(
			["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"].map(kind),
		).toEqual([
			"password",
			"card",
			"code",
			"card",
			"card",
			"card",
			"card",
			"code",
			"card",
			undefined,
			undefined,
			"password",
		]);
	});
});
