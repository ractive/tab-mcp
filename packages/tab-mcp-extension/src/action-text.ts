/**
 * The words of browser control's questions (iteration 57, "The question"),
 * the same in the side panel's card and in a notification. The page's text
 * (the target, the reasons quoting its words) and the AI app's (`said`, the
 * text to type) come already through `visible()`.
 */

import type { ActionStepView, ActionView } from "./protocol.ts";

/** "click" as "clicking", "type into" as "typing into", "add text to" as "adding text to". */
export function gerund(verb: string): string {
	const [first = "", ...rest] = verb.split(" ");
	// One syllable ending in one vowel and one consonant doubles it: "drag", "dragging".
	const ing =
		first.endsWith("e") && !first.endsWith("ee")
			? `${first.slice(0, -1)}ing`
			: /^[^aeiou]*[aeiou][bcdfgklmnprstvz]$/.test(first)
				? `${first}${first.at(-1)}ing`
				: `${first}ing`;
	return [ing, ...rest].join(" ");
}

/** One step as the user reads it: "click button “Place order”". */
export const stepPhrase = (step: Pick<ActionStepView, "verb" | "target">) =>
	`${step.verb} ${step.target}`;

/** The question's title: "Allow clicking button “Place order”?", "Allow these 6 actions on shop.example?". */
export function actionTitle(action: ActionView, host: string): string {
	if (action.steps !== undefined)
		return action.target === "1 action"
			? `Allow this action on ${host}?`
			: `Allow these ${action.target} on ${host}?`;
	return `Allow ${gerund(action.verb)} ${action.target}?`;
}

/** "Claude (claude.ai) wants to click button “Place order” on shop.example." */
export function actionAsk(
	app: string,
	action: ActionView,
	host: string,
): string {
	if (action.steps !== undefined)
		return `${app} wants to do ${action.target} on ${host}:`;
	return `${app} wants to ${stepPhrase(action)} on ${host}.`;
}

/** "Why you are asked: it submits a form sent with POST; its words say “order”." */
export const reasonsLine = (reasons: string[]) =>
	`Why you are asked: ${reasons.join("; ")}.`;

/** The AI app's own words for the element: a mismatch is the user's hint. */
export const saidLine = (said: string) => `The AI app calls it: “${said}”`;

/** For a batch that stops after a risky step. */
export const stopsAfterLine = (stopsAfter: number) =>
	`It stops after step ${stopsAfter + 1} to show your AI app the page.`;

/** What "Stop asking on <host>" does. */
export const stopAskingNote = (host: string) =>
	`Stop asking on ${host}: turns “Ask before every action” off there. tab-mcp still asks before actions that look risky.`;

/**
 * A step of a batch question, its line in the list: "type into textbox
 * “E-mail”: “joe@example.com” (looks risky: …)".
 */
export function batchLine(step: ActionStepView): string {
	const text = step.text === undefined ? "" : `: “${step.text}”`;
	const said =
		step.said === undefined ? "" : ` (the AI app calls it “${step.said}”)`;
	const risky =
		step.reasons.length === 0
			? ""
			: ` (looks risky: ${step.reasons.join("; ")})`;
	return `${stepPhrase(step)}${text}${said}${risky}`;
}
