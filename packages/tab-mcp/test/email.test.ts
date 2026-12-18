/**
 * The key of a sign-in group (DEC-239): the HMAC of a verified e-mail
 * address with the relay's hash key, and what counts as the same address.
 */
import { describe, expect, test } from "bun:test";
import {
	decodeHashKey,
	emailGroupKey,
	hashKeyCheck,
	isEmailAddress,
	normaliseEmail,
} from "../src/signin/email.ts";
import { TEST_HASH_KEY } from "./signin-fixture.ts";

const key = decodeHashKey(TEST_HASH_KEY) as Uint8Array;

describe("the group key of an address", () => {
	test("HMAC-SHA256 over a fixed prefix and the address, base64url (computed with openssl)", () => {
		// printf 'tab-mcp e-mail\nalice@example.com' | openssl dgst -sha256
		//   -mac HMAC -macopt hexkey:<the test key> -binary | base64url
		expect(emailGroupKey(key, "alice@example.com")).toBe(
			"NKOHCtwDAhB7Q21o0U-L_ltYK_wON3Lp_H9v1AN5qp8",
		);
		expect(hashKeyCheck(key)).toBe("tnsDRulxeg620GNU");
	});

	test("trimmed and lower-case, nothing else: dots and plus tags are other addresses", () => {
		const alice = emailGroupKey(key, "alice@example.com");
		expect(emailGroupKey(key, "  Alice@EXAMPLE.com\t")).toBe(alice);
		expect(normaliseEmail(" Alice.Smith+tab@Gmail.com ")).toBe(
			"alice.smith+tab@gmail.com",
		);
		expect(emailGroupKey(key, "a.lice@example.com")).not.toBe(alice);
		expect(emailGroupKey(key, "alice+tab@example.com")).not.toBe(alice);
		expect(emailGroupKey(key, "alice@example.co")).not.toBe(alice);
	});

	test("another key gives other groups and another check value", () => {
		const other = new Uint8Array(32).fill(7);
		expect(emailGroupKey(other, "alice@example.com")).not.toBe(
			emailGroupKey(key, "alice@example.com"),
		);
		expect(hashKeyCheck(other)).not.toBe(hashKeyCheck(key));
		expect(hashKeyCheck(other)).toHaveLength(16);
	});

	test("the hash key: base64 or base64url, padded or not, at least 32 bytes", () => {
		const bytes = new Uint8Array(32).map((_, i) => i * 7 + 250);
		for (const text of [
			bytes.toBase64(),
			bytes.toBase64({ omitPadding: true }),
			bytes.toBase64({ alphabet: "base64url" }),
			` ${bytes.toBase64({ alphabet: "base64url", omitPadding: true })}\n`,
		]) {
			expect(decodeHashKey(text)).toEqual(bytes);
		}
		expect(decodeHashKey(new Uint8Array(31).toBase64())).toBe(undefined);
		expect(decodeHashKey("not base64 at all!")).toBe(undefined);
		expect(decodeHashKey("")).toBe(undefined);
	});

	test("what counts as an address", () => {
		for (const ok of ["a@b", "alice@example.com", " alice@example.com "]) {
			expect(isEmailAddress(ok)).toBe(true);
		}
		for (const bad of [
			"",
			"alice",
			"@example.com",
			"alice@",
			"a@b@c",
			"al ice@example.com",
			"alice@exa\u0000mple.com",
			`${"a".repeat(250)}@b.ch`,
			42,
			undefined,
		]) {
			expect(isEmailAddress(bad)).toBe(false);
		}
	});
});
