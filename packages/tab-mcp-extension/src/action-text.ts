/**
 * The words of browser control's questions (iteration 57, "The question"),
 * the same in the side panel's card and in a notification. The page's text
 * (the target, the reasons quoting its words) and the AI app's (`said`, the
 * text to type) come already through `visible()`.
 */

import { BROWSER } from "./browser.ts";
import type { AccessView, ActionStepView, ActionView } from "./protocol.ts";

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

/** The question's title: "Allow clicking button “Place order”?", "Allow these 6 steps on shop.example?". */
export function actionTitle(action: ActionView, host: string): string {
	if (action.steps !== undefined)
		return action.target === "1 step"
			? `Allow this step on ${host}?`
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
	`Stop asking on ${host}: AI apps may then click and type there on their own. tab-mcp still asks before steps that look risky.`;

/** The levels' words in the panel (iteration 61, model 1), from 1 to 4. */
export const LEVEL_NAMES = [
	"Use this page's tools",
	"Also read the page",
	"Also click and type, with your OK",
	"Also click and type on their own",
] as const;

/**
 * A site as a question names it: for a call in a frame also the other site,
 * "a.example, inside b.example" for the frame's, "b.example, for its frame
 * of a.example" for the page's.
 */
export const insideText = (
	host: string,
	{ inside, frameOf }: { inside?: string; frameOf?: string },
): string => {
	if (inside !== undefined) return `${host}, inside ${inside}`;
	return frameOf === undefined ? host : `${host}, for its frame of ${frameOf}`;
};

/**
 * A question to let AI apps do more on a site (iteration 61, "ask on a new
 * site"): what it asks.
 */
export function accessAsk(access: AccessView, host: string): string {
	if (access.need === "screenshots") return "Let tab-mcp take screenshots?";
	return access.need === 2
		? `Let AI apps read ${host}?`
		: `Let AI apps click and type on ${host}?`;
}

/** Who wants what, for such a question: the tool that asks. */
export function accessWants(app: string, tool: string): string {
	if (tool === "browser_screenshot")
		return `${app} wants a screenshot of the tab.`;
	if (tool === "browser_act")
		return `${app} wants to click and type in the page.`;
	return `${app} wants to read the page in the tab.`;
}

/**
 * In the question that lets an AI app read a site: where the page's text
 * goes. The panel's explanation is behind a button (owner, 2026-12-23).
 */
export const READS_NOTE =
	"What it reads goes through the relay to your AI app.";

/** Where what is read goes, what the answer that keeps does (`Allow on <host>`; `steps`: the question shows the call's steps), and what the browser asks next. */
export function accessNote(
	access: AccessView,
	host: string,
	steps = false,
): string {
	const browser =
		access.grant === "all"
			? `${BROWSER} then asks you to give tab-mcp access to all sites, which screenshots need.`
			: access.grant === "site"
				? `${BROWSER} then asks you to give tab-mcp access to ${host}.`
				: "";
	if (access.need === "screenshots")
		return `${BROWSER} asks you next to give tab-mcp access to all sites, which screenshots need. You can remove it in Settings.`;
	const keeps = `${READS_NOTE} ${
		access.need === 2
			? `Allow on ${host}: from now on AI apps may also read its pages there (“${LEVEL_NAMES[1]}”).`
			: `Allow on ${host}: ${steps ? "allows this too, and from" : "from"} now on AI apps may also click and type there, and tab-mcp asks you before every step (“${LEVEL_NAMES[2]}”).`
	}`;
	return browser === "" ? keeps : `${keeps} ${browser}`;
}

/** The answer that keeps: `Allow on <host>`, or for screenshots "Allow screenshots". */
export const accessKeeps = (access: AccessView, host: string): string =>
	access.need === "screenshots" ? "Allow screenshots" : `Allow on ${host}`;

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
