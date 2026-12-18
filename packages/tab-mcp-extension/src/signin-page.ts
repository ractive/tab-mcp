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
 *
 * An account with several verified e-mail addresses (GitHub, DEC-239): the
 * worker's answer is the relay's question, which one is the user's. The
 * page lists them, none chosen, and sends the one the user takes
 * ("Use this address") to the worker, which takes it only from this tab and
 * only one of the addresses offered (`SignIn.pagePicked`); then it shows the
 * answer as above. The choice ends when the relay's time for it is over.
 */

import type { SignInPageMessage } from "./protocol.ts";
import {
	CHOICE_EXPIRED,
	type SignInChoice,
	type SignInPageAnswer,
} from "./worker/signin.ts";

/** What the page shows when the worker gives no answer. */
export const NO_ANSWER =
	"The tab-mcp browser extension did not answer. Start the sign-in again in its panel.";

/** What the page shows while the worker finishes the sign-in. */
export const FINISHING = "Finishing the sign-in…";

/** Why the address matters, above the choice (owner, 2026-12-18: the address is the user). */
export function choiceText(provider: string): string {
	return `Your ${provider} account has more than one verified e-mail address. tab-mcp knows you by one e-mail address: all your browsers signed in with the same address work together, whether you signed in with Google, Microsoft or GitHub. Choose the address you use in your other browsers.`;
}

/** How long is left to choose, in whole minutes, at least one. */
export function choiceTimeText(msLeft: number): string {
	const minutes = Math.max(1, Math.ceil(msLeft / 60_000));
	return minutes === 1
		? "Choose within a minute."
		: `Choose within ${minutes} minutes.`;
}

/** The page's parts, given (the tests run it in happy-dom). */
export interface SignInPageParts {
	document: Document;
	location: Pick<Location, "search" | "pathname">;
	history: Pick<History, "replaceState">;
	send(message: SignInPageMessage): Promise<unknown>;
	/** `Date.now`, and a timer: given in the tests. */
	now?: () => number;
	setTimeout?: (run: () => void, ms: number) => unknown;
}

function isAnswer(v: unknown): v is SignInPageAnswer {
	return (
		typeof v === "object" &&
		v !== null &&
		typeof (v as { ok?: unknown }).ok === "boolean" &&
		typeof (v as { text?: unknown }).text === "string"
	);
}

function isChoice(v: unknown): v is SignInChoice {
	if (typeof v !== "object" || v === null) return false;
	const c = v as { provider?: unknown; emails?: unknown; expiresAt?: unknown };
	return (
		typeof c.provider === "string" &&
		Array.isArray(c.emails) &&
		c.emails.length > 0 &&
		c.emails.every((e) => typeof e === "string") &&
		typeof c.expiresAt === "number"
	);
}

async function ask(
	parts: SignInPageParts,
	message: SignInPageMessage,
): Promise<SignInPageAnswer> {
	try {
		const got = await parts.send(message);
		return isAnswer(got) ? got : { ok: false, text: NO_ANSWER };
	} catch {
		return { ok: false, text: NO_ANSWER };
	}
}

/** Hand the query to the worker and show its answer. */
export async function finishSignIn(parts: SignInPageParts): Promise<void> {
	const { search } = parts.location;
	parts.history.replaceState(null, "", parts.location.pathname);
	show(parts, await ask(parts, { type: "signin-return", search }));
}

function show(parts: SignInPageParts, answer: SignInPageAnswer): void {
	const doc = parts.document;
	const status = doc.getElementById("signin-status");
	const problem = doc.getElementById("signin-problem");
	const form = doc.getElementById("signin-choice");
	if (status === null || problem === null) return;
	if (answer.choose !== undefined && isChoice(answer.choose) && form !== null) {
		status.hidden = true;
		status.textContent = "";
		problem.hidden = true;
		problem.textContent = "";
		choose(parts, form as HTMLFormElement, answer.choose);
		return;
	}
	if (form !== null) form.hidden = true;
	status.hidden = !answer.ok;
	status.textContent = answer.ok ? answer.text : "";
	problem.hidden = answer.ok;
	problem.textContent = answer.ok ? "" : answer.text;
}

/** The addresses to choose from, none chosen; "Use this address" sends the one taken. */
function choose(
	parts: SignInPageParts,
	form: HTMLFormElement,
	choice: SignInChoice,
): void {
	const doc = parts.document;
	const now = parts.now ?? Date.now;
	const later = parts.setTimeout ?? ((run, ms) => setTimeout(run, ms));
	const list = doc.getElementById("choice-list");
	const use = doc.getElementById("choice-use") as HTMLButtonElement | null;
	const text = doc.getElementById("choice-text");
	const time = doc.getElementById("choice-time");
	if (list === null || use === null) return;
	if (text !== null) text.textContent = choiceText(choice.provider);
	if (time !== null)
		time.textContent = choiceTimeText(choice.expiresAt - now());
	list.replaceChildren(
		...choice.emails.map((email, i) => {
			const label = doc.createElement("label");
			label.className = "choice";
			const input = doc.createElement("input");
			input.type = "radio";
			input.name = "email";
			input.value = email;
			input.id = `choice-${i}`;
			input.addEventListener("change", () => {
				use.disabled = false;
			});
			const span = doc.createElement("span");
			span.textContent = email;
			label.append(input, span);
			return label;
		}),
	);
	use.disabled = true;
	form.hidden = false;
	let over = false;
	const end = (answer: SignInPageAnswer) => {
		if (over) return;
		over = true;
		show(parts, answer);
	};
	// The relay takes no answer after its time: the page says so, as the panel does.
	later(
		() => end({ ok: false, text: CHOICE_EXPIRED }),
		Math.max(0, choice.expiresAt - now()),
	);
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const picked = list.querySelector<HTMLInputElement>(
			"input[name=email]:checked",
		);
		if (over || picked === null) return;
		over = true;
		form.hidden = true;
		const status = doc.getElementById("signin-status");
		if (status !== null) {
			status.textContent = FINISHING;
			status.hidden = false;
		}
		void ask(parts, { type: "signin-pick", email: picked.value }).then(
			(answer) => show(parts, answer),
		);
	});
}
