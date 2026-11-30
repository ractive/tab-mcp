/**
 * The extension's sign-in page (`signin.html`, `signin-page.ts`, DEC-233) in
 * happy-dom: the query out of its address before anything else, handed to
 * the worker as it came, and the worker's answer shown. Which page the
 * worker takes is `SignIn.pageReturned`'s (signin.test.ts).
 */

import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { SignInReturn } from "../src/protocol.ts";
import { finishSignIn, NO_ANSWER } from "../src/signin-page.ts";

const ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const html = await Bun.file(
	new URL("../src/signin.html", import.meta.url),
).text();

const windows: Window[] = [];
afterEach(async () => {
	for (const win of windows.splice(0)) await win.happyDOM.close();
});

/** The page at `search`, and what it sent; `answer` is the worker's. */
async function page(search: string, answer: () => Promise<unknown>) {
	const win = new Window({ url: `${ORIGIN}/signin.html${search}` });
	windows.push(win);
	// The page's markup without its script: `finishSignIn` is run here.
	win.document.write(html.replace(/<script[^>]*><\/script>/, ""));
	const sent: { message: SignInReturn; address: string }[] = [];
	const document = win.document as unknown as Document;
	await finishSignIn({
		document,
		location: win.location as unknown as Location,
		history: win.history as unknown as History,
		send: (message) => {
			sent.push({ message, address: win.location.href });
			return answer();
		},
	});
	const status = document.getElementById("signin-status");
	const problem = document.getElementById("signin-problem");
	return {
		sent,
		address: win.location.href,
		status: status?.hidden ? undefined : status?.textContent,
		problem: problem?.hidden ? undefined : problem?.textContent,
	};
}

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
	expect(refused.sent[0]?.message.search).toBe("?signin_error=cancelled");
	expect(refused.problem).toBe("The sign-in was cancelled.");
	expect(refused.status).toBeUndefined();
	const none = await page("?signin=x", async () => undefined);
	expect(none.problem).toBe(NO_ANSWER);
	const failed = await page("", async () => {
		throw new Error("Could not establish connection.");
	});
	expect(failed.sent[0]?.message.search).toBe("");
	expect(failed.problem).toBe(NO_ANSWER);
});

test("before the worker answers: a line that it is finishing", () => {
	expect(html).toContain(
		'<p id="signin-status" role="status">Finishing the sign-in…</p>',
	);
	expect(html).toContain('<script type="module" src="./signin-main.ts">');
});
