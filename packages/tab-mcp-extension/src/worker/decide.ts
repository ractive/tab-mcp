/**
 * Whether a call of a consequential page tool (`consequentialHint`, DEC-245)
 * may run: all tools of its site are allowed ("Always allow all tools on
 * <host>", DEC-237), "Never ask (YOLO)" is on (DEC-248), or the user's
 * answer to a question. Nothing else allows such
 * a tool on its own: the draft's place for "mandatory user confirmation
 * prompts before executing high-stakes tools" (WebMCP §6.4.5), so the
 * question has no "Always allow on <host>".
 */

import type { ConfirmRequest } from "@ractive-ch/tab-mcp-client";
import type { LookedUp } from "./bridge.ts";
import type { AskNavigation } from "./navigation.ts";
import {
	MAX_QUESTIONS_PER_APP,
	QUESTION_TIMEOUT_MS,
	type Questions,
} from "./questions.ts";

/** What `decide` needs: the allowed sites, "Never ask", a question. */
export interface Decider {
	/** "Always allow all tools on <host>" is on for `origin`. */
	siteAllowed(origin: string): boolean;
	/** "Never ask (YOLO)" is on, for the call of `signal`. */
	neverAsk(signal: AbortSignal): Promise<boolean>;
	ask: Questions["ask"];
}

/**
 * The question of a navigation to another site (the navigation tools ask
 * it, DEC-121), which "Never ask" answers with Allow. The tools have by
 * then refused any caller but an AI app through the relay.
 */
export function navigationAsk(
	d: Pick<Decider, "neverAsk"> & { ask: AskNavigation },
): AskNavigation {
	return async (request, where) =>
		(await d.neverAsk(request.signal)) ? "allow" : d.ask(request, where);
}

/**
 * Resolves if page tool `tool` may run for `request`; rejects with what the
 * AI app is told if not: not allowed, not answered in time, or not asked at
 * all because too many of its calls wait already.
 */
export async function decide(
	d: Decider,
	request: ConfirmRequest,
	tool: LookedUp,
): Promise<void> {
	// Only AI apps through the relay call here: the extension does not mirror
	// its tools into WebMCP (`webmcp` is off), so any other caller is declined.
	const { client } = request;
	if (client.kind !== "relay")
		throw new Error("The user did not allow this call.");
	if (d.siteAllowed(tool.origin) || (await d.neverAsk(request.signal))) return;
	const answer = await d.ask(
		{ ...request, client },
		{ tabId: tool.tabId, origin: tool.origin },
	);
	if (answer === "busy")
		throw new Error(
			`${MAX_QUESTIONS_PER_APP} calls of this AI app already wait for the user's answer; this one was not asked. Wait for those answers.`,
		);
	if (answer === "timeout")
		throw new Error(
			`The user was asked and did not answer within ${QUESTION_TIMEOUT_MS / 1000} s.`,
		);
	if (answer === "deny") throw new Error("The user did not allow this call.");
	// "allow" (a "site" the question no longer offers counts as once).
}
