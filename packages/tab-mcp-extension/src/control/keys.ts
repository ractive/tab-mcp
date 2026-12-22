/**
 * What a key's events say beside its name: the physical key (`code`), the
 * old number (`keyCode`) and Shift, as a US keyboard has them. An app that
 * draws its page itself reads the numbers (Excel for the web, a canvas):
 * with none, or a wrong one, it drops the key (a `(` sent as 40 is Arrow
 * Down there).
 */

import { FIREFOX } from "../browser.ts";
import type { Key } from "./risk.ts";

/** A key as its events carry it. */
export interface KeyCode {
	code: string;
	/** `keyCode` of keydown and keyup; 0: no key of the US keyboard. */
	keyCode: number;
	/** The character needs Shift there. */
	shift: boolean;
}

/** Named keys: `code` is the name but where it differs. */
const NAMED: Readonly<Record<string, number>> = {
	Backspace: 8,
	Tab: 9,
	Enter: 13,
	Escape: 27,
	PageUp: 33,
	PageDown: 34,
	End: 35,
	Home: 36,
	ArrowLeft: 37,
	ArrowUp: 38,
	ArrowRight: 39,
	ArrowDown: 40,
	Insert: 45,
	Delete: 46,
};

/** Keys with two characters: without and with Shift, `code`, Chrome's number, Firefox's where it is another. */
const SIGNS: readonly (readonly [string, string, string, number, number?])[] = [
	[";", ":", "Semicolon", 186, 59],
	["=", "+", "Equal", 187, 61],
	[",", "<", "Comma", 188],
	["-", "_", "Minus", 189, 173],
	[".", ">", "Period", 190],
	["/", "?", "Slash", 191],
	["`", "~", "Backquote", 192],
	["[", "{", "BracketLeft", 219],
	["\\", "|", "Backslash", 220],
	["]", "}", "BracketRight", 221],
	["'", '"', "Quote", 222],
];

/** What Shift makes of 0 to 9. */
const SHIFTED_DIGITS = ")!@#$%^&*(";

/** The physical key of `key` ("a", "(", "Enter", "F2"). */
export function keyCode(key: string, firefox = FIREFOX): KeyCode {
	const named = NAMED[key];
	if (named !== undefined) return { code: key, keyCode: named, shift: false };
	const f = /^F([1-9]|1[0-9]|2[0-4])$/.exec(key);
	if (f) return { code: key, keyCode: 111 + Number(f[1]), shift: false };
	if (key === " ") return { code: "Space", keyCode: 32, shift: false };
	if (/^[a-z]$/i.test(key)) {
		const upper = key.toUpperCase();
		return {
			code: `Key${upper}`,
			keyCode: upper.charCodeAt(0),
			shift: key === upper,
		};
	}
	const digit = /^[0-9]$/.test(key) ? Number(key) : SHIFTED_DIGITS.indexOf(key);
	if (key.length === 1 && digit >= 0)
		return {
			code: `Digit${digit}`,
			keyCode: 48 + digit,
			shift: !/^[0-9]$/.test(key),
		};
	for (const [plain, shifted, code, chrome, gecko] of SIGNS)
		if (key === plain || key === shifted)
			return {
				code,
				keyCode: firefox ? (gecko ?? chrome) : chrome,
				shift: key === shifted,
			};
	return { code: "", keyCode: 0, shift: false };
}

/** The events' fields for `key`: of keydown and keyup, and of the keypress between them (its character's number). */
export function keyEvents(key: Key): {
	down: KeyboardEventInit;
	press: KeyboardEventInit;
} {
	const { code, keyCode: number, shift } = keyCode(key.key);
	// In a shortcut Shift is the step's own: "Control+Z" is undo, not
	// Control+Shift+Z, and its key is "z" as a keyboard sends it.
	const shortcut = key.control || key.alt || key.meta;
	const letter = shortcut && !key.shift && /^[A-Z]$/.test(key.key);
	const down: KeyboardEventInit = {
		key: letter ? key.key.toLowerCase() : key.key,
		code,
		keyCode: number,
		which: number,
		bubbles: true,
		composed: true,
		cancelable: true,
		shiftKey: key.shift || (shift && !letter),
		ctrlKey: key.control,
		altKey: key.alt,
		metaKey: key.meta,
	};
	const sent = down.key ?? "";
	const char = sent === "Enter" ? 13 : (sent.codePointAt(0) ?? 0);
	return {
		down,
		press: { ...down, keyCode: char, charCode: char, which: char },
	};
}
