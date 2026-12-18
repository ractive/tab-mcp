/**
 * The key of a sign-in group (DEC-239): a verified e-mail address, hashed
 * with the relay's secret `TAB_MCP_HASH_KEY` (HMAC-SHA256). Every browser
 * signed in with the same verified address, with any provider, is one
 * group, and an AI app's sign-in on the pairing page finds it by the same
 * key. The relay keeps only the hash; a copy of the store without the key
 * tells nothing about the address.
 */

import { createHmac } from "node:crypto";

/** The fewest bytes a hash key may have (`openssl rand -base64 32`). */
export const MIN_HASH_KEY_BYTES = 32;

/**
 * The longest address accepted (RFC 5321's path limit), also in
 * `signin.choose` and `signin.pick` (`protocol.ts` re-exports it; this
 * module imports nothing of the relay's, so the config can use it).
 */
export const MAX_EMAIL = 254;

/** Something before and after one `@`, no white space, no control characters. */
const EMAIL = /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+$/u;

/**
 * `TAB_MCP_HASH_KEY` as bytes: base64 or base64url, padded or not, at least
 * `MIN_HASH_KEY_BYTES` long; `undefined` when it is neither or too short.
 */
export function decodeHashKey(text: string): Uint8Array | undefined {
	const t = text.trim();
	for (const alphabet of ["base64", "base64url"] as const) {
		try {
			const bytes = Uint8Array.fromBase64(t, { alphabet });
			if (bytes.length >= MIN_HASH_KEY_BYTES) return bytes;
			return undefined;
		} catch {
			// The other alphabet.
		}
	}
	return undefined;
}

/** Whether a provider's value can be an e-mail address the relay keys a group by. */
export function isEmailAddress(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length <= MAX_EMAIL &&
		EMAIL.test(value.trim())
	);
}

/** An address as it is hashed: trimmed and lower-case, nothing else (no Gmail dots or `+` tags). */
export function normaliseEmail(address: string): string {
	return address.trim().toLowerCase();
}

function hmac(key: Uint8Array, text: string): string {
	return createHmac("sha256", key)
		.update(text)
		.digest()
		.toBase64({ alphabet: "base64url", omitPadding: true });
}

/**
 * The group's key of a verified address: `base64url(HMAC-SHA256(key,
 * "tab-mcp e-mail\n" + normalised address))`. The prefix keeps it apart
 * from any other value hashed with the same key.
 */
export function emailGroupKey(key: Uint8Array, address: string): string {
	return hmac(key, `tab-mcp e-mail\n${normaliseEmail(address)}`);
}

/**
 * A short value that tells one hash key from another (16 characters of an
 * HMAC of a fixed text), kept in the store: a relay that starts with another
 * key than the store's ends every binding (`rekeyed`, DEC-239). It reveals
 * nothing about the key.
 */
export function hashKeyCheck(key: Uint8Array): string {
	return hmac(key, "tab-mcp hash key check").slice(0, 16);
}
