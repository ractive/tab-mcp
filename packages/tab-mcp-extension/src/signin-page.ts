/**
 * The extension's sign-in page, `signin.html` (DEC-233): the relay sends the
 * sign-in's tab here at its end, with the completion code (`?signin=`) or
 * why not (`?signin_error=`). The page takes the query out of its address at
 * once (out of the address bar and the tab's back and forward entry; the
 * browser's own history may still have it: the code works once, for this
 * extension's connection alone, is used within seconds and expires after 2
 * minutes), hands it to the
 * worker, and shows what the worker answers: signed in (the worker then
 * closes the tab), or why not in the panel's words. The worker takes it only
 * from the tab of a sign-in it started (`SignIn.pageReturned`); opened any
 * other way, the page says there is no sign-in to finish.
 */

import type { SignInReturn } from "./protocol.ts";
import type { SignInPageAnswer } from "./worker/signin.ts";

/** What the page shows when the worker gives no answer. */
export const NO_ANSWER =
	"The tab-mcp browser extension did not answer. Start the sign-in again in its panel.";

/** The page's parts, given (the tests run it in happy-dom). */
export interface SignInPageParts {
	document: Document;
	location: Pick<Location, "search" | "pathname">;
	history: Pick<History, "replaceState">;
	send(message: SignInReturn): Promise<unknown>;
}

function isAnswer(v: unknown): v is SignInPageAnswer {
	return (
		typeof v === "object" &&
		v !== null &&
		typeof (v as { ok?: unknown }).ok === "boolean" &&
		typeof (v as { text?: unknown }).text === "string"
	);
}

/** Hand the query to the worker and show its answer. */
export async function finishSignIn(parts: SignInPageParts): Promise<void> {
	const { search } = parts.location;
	parts.history.replaceState(null, "", parts.location.pathname);
	let answer: SignInPageAnswer;
	try {
		const got = await parts.send({ type: "signin-return", search });
		answer = isAnswer(got) ? got : { ok: false, text: NO_ANSWER };
	} catch {
		answer = { ok: false, text: NO_ANSWER };
	}
	const status = parts.document.getElementById("signin-status");
	const problem = parts.document.getElementById("signin-problem");
	if (status === null || problem === null) return;
	status.hidden = !answer.ok;
	status.textContent = answer.ok ? answer.text : "";
	problem.hidden = answer.ok;
	problem.textContent = answer.ok ? "" : answer.text;
}
