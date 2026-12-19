/**
 * The extension's sign-in page (`signin.html`, `signin-page.ts`, DEC-233) in
 * happy-dom: the query out of its address before anything else, handed to
 * the worker as it came, and the worker's answer shown; the choice of an
 * address (DEC-239). Which page the worker takes is `SignIn.pageReturned`'s
 * and `SignIn.pagePicked`'s (signin.test.ts).
 */

import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { SignInPageMessage } from "../src/protocol.ts";
import {
	choiceText,
	choiceTimeText,
	FINISHING,
	finishSignIn,
	NO_ANSWER,
} from "../src/signin-page.ts";
import { CHOICE_EXPIRED } from "../src/worker/signin.ts";

const ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const html = await Bun.file(
	new URL("../src/signin.html", import.meta.url),
).text();

const windows: Window[] = [];
afterEach(async () => {
	for (const win of windows.splice(0)) await win.happyDOM.close();
});

/** The page at `search`, and what it sent; `answer` is the worker's. */
async function page(
	search: string,
	answer: (message: SignInPageMessage) => Promise<unknown>,
) {
	const win = new Window({ url: `${ORIGIN}/signin.html${search}` });
	windows.push(win);
	// The page's markup without its script: `finishSignIn` is run here.
	win.document.write(html.replace(/<script[^>]*><\/script>/, ""));
	const sent: { message: SignInPageMessage; address: string }[] = [];
	const document = win.document as unknown as Document;
	const timers: { run: () => void; ms: number }[] = [];
	await finishSignIn({
		document,
		location: win.location as unknown as Location,
		history: win.history as unknown as History,
		send: (message) => {
			sent.push({ message, address: win.location.href });
			return answer(message);
		},
		now: () => NOW,
		setTimeout: (run, ms) => void timers.push({ run, ms }),
	});
	const shown = (id: string) => {
		const e = document.getElementById(id);
		return e?.hidden ? undefined : e?.textContent;
	};
	return {
		sent,
		document,
		timers,
		address: win.location.href,
		get status() {
			return shown("signin-status");
		},
		get problem() {
			return shown("signin-problem");
		},
		get choice() {
			const form = document.getElementById("signin-choice");
			if (form === null || form.hidden) return undefined;
			return {
				text: document.getElementById("choice-text")?.textContent,
				time: document.getElementById("choice-time")?.textContent,
				emails: [
					...document.querySelectorAll<HTMLInputElement>("#choice-list input"),
				].map((i) => [i.value, i.checked]),
				use: (document.getElementById("choice-use") as HTMLButtonElement)
					.disabled
					? "disabled"
					: "enabled",
			};
		},
		/** Take address `n` and click "Use this address". */
		async pick(n: number) {
			const input =
				document.querySelectorAll<HTMLInputElement>("#choice-list input")[n];
			input?.click();
			(document.getElementById("choice-use") as HTMLButtonElement).click();
			await Bun.sleep(1);
		},
	};
}

const NOW = 1_800_000_000_000;

test("the code leaves the address before it goes to the worker; signed in, the page says so", async () => {
	const shown = await page("?signin=code-1", async () => ({
		ok: true,
		text: "Signed in. You can close this tab.",
	}));
	expect(shown.sent).toEqual([
		{
			message: { type: "signin-return", search: "?signin=code-1" },
			address: `${ORIGIN}/signin.html`,
		},
	]);
	expect(shown.address).toBe(`${ORIGIN}/signin.html`);
	expect(shown.status).toBe("Signed in. You can close this tab.");
	expect(shown.problem).toBeUndefined();
});

test("why not, as the worker says it; no answer at all, the page says so", async () => {
	const refused = await page("?signin_error=cancelled", async () => ({
		ok: false,
		text: "The sign-in was cancelled.",
	}));
	expect(refused.sent[0]?.message).toEqual({
		type: "signin-return",
		search: "?signin_error=cancelled",
	});
	expect(refused.problem).toBe("The sign-in was cancelled.");
	expect(refused.status).toBeUndefined();
	const none = await page("?signin=x", async () => undefined);
	expect(none.problem).toBe(NO_ANSWER);
	const failed = await page("", async () => {
		throw new Error("Could not establish connection.");
	});
	expect(failed.sent[0]?.message).toEqual({
		type: "signin-return",
		search: "",
	});
	expect(failed.problem).toBe(NO_ANSWER);
});

test("before the worker answers: a line that it is finishing", () => {
	expect(html).toContain(
		'<p id="signin-status" role="status">Finishing the sign-in…</p>',
	);
	expect(html).toContain('<script type="module" src="./signin-main.ts">');
});

const CHOICE = {
	ok: true,
	text: "",
	choose: {
		provider: "GitHub",
		emails: ["ada@users.example", "ada@example.ch"],
		expiresAt: NOW + 120_000,
	},
};

test("several addresses: the page asks which one, none chosen; the one taken goes to the worker, and its answer shows", async () => {
	const shown = await page("?signin=code-1", async (m) =>
		m.type === "signin-return"
			? CHOICE
			: { ok: true, text: "Signed in. You can close this tab." },
	);
	expect(shown.status).toBeUndefined();
	expect(shown.problem).toBeUndefined();
	expect(shown.choice).toEqual({
		text: choiceText("GitHub"),
		time: "Choose within 2 minutes.",
		emails: [
			["ada@users.example", false],
			["ada@example.ch", false],
		],
		use: "disabled",
	});
	expect(shown.document.getElementById("choice-heading")?.textContent).toBe(
		"Which e-mail address is yours here?",
	);
	expect(shown.choice?.text).toBe(
		"Your GitHub account has more than one verified e-mail address. tab-mcp knows you by one e-mail address: all your browsers signed in with the same address work together, whether you signed in with Google, Microsoft or GitHub. Choose the address you use in your other browsers.",
	);
	// The addresses are text, never markup; each its own label.
	expect(shown.document.querySelectorAll("#choice-list label").length).toBe(2);
	await shown.pick(1);
	expect(shown.sent.map((s) => s.message)).toEqual([
		{ type: "signin-return", search: "?signin=code-1" },
		{ type: "signin-pick", email: "ada@example.ch" },
	]);
	expect(shown.choice).toBeUndefined();
	expect(shown.status).toBe("Signed in. You can close this tab.");
	// Once: the form is gone, and its time running out changes nothing.
	for (const t of shown.timers) t.run();
	expect(shown.status).toBe("Signed in. You can close this tab.");
	expect(shown.problem).toBeUndefined();
});

test("the choice: the worker refuses, or its time runs out first: the page says why", async () => {
	let answer: (v: unknown) => void = () => {};
	const shown = await page("?signin=code-1", (m) =>
		m.type === "signin-return"
			? Promise.resolve(CHOICE)
			: new Promise((resolve) => {
					answer = resolve;
				}),
	);
	await shown.pick(0);
	// While the worker waits for the relay: finishing.
	expect(shown.status).toBe(FINISHING);
	answer({ ok: false, text: "The sign-in took too long. Sign in again." });
	await Bun.sleep(1);
	expect(shown.problem).toBe("The sign-in took too long. Sign in again.");
	expect(shown.status).toBeUndefined();
	const late = await page("?signin=code-2", async () => CHOICE);
	expect(late.timers.map((t) => t.ms)).toEqual([120_000]);
	late.timers[0]?.run();
	expect(late.choice).toBeUndefined();
	expect(late.problem).toBe(CHOICE_EXPIRED);
	// Nothing sent after it.
	await late.pick(0);
	expect(late.sent.length).toBe(1);
	// "Use this address" with nothing chosen sends nothing.
	const none = await page("?signin=code-3", async () => CHOICE);
	(none.document.getElementById("choice-use") as HTMLButtonElement).click();
	await Bun.sleep(1);
	expect(none.sent.length).toBe(1);
	expect(none.choice).not.toBeUndefined();
});

test("the time to choose in whole minutes, at least one", () => {
	expect(choiceTimeText(120_000)).toBe("Choose within 2 minutes.");
	expect(choiceTimeText(61_000)).toBe("Choose within 2 minutes.");
	expect(choiceTimeText(60_000)).toBe("Choose within a minute.");
	expect(choiceTimeText(-5)).toBe("Choose within a minute.");
});
