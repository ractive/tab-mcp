/**
 * A question's card in the side panel: who asks (the AI app's declared name
 * beside its verified host), the tool, the site it acts on on a line of its
 * own (what Chrome reports, the part that is verified), the page's title for
 * the tool apart and labelled as the page's, the arguments in full, and the
 * time left to answer. The answers are buttons of one kind: nothing in their
 * look leans towards allowing (DEC-180). "Allow once" and the other answers
 * that allow start unavailable (`aria-disabled`, so a focused button keeps
 * its focus): the panel makes them available once the user is at it
 * and has seen the question long enough (`setReady`, DEC-253).
 */

import {
	accessAsk,
	accessKeeps,
	accessNote,
	accessWants,
	actionTitle,
	batchLine,
	gerund,
	insideText,
	reasonsLine,
	saidLine,
	stepPhrase,
	stopAskingNote,
	stopsAfterLine,
} from "../action-text.ts";
import { BROWSER, PRODUCT } from "../browser.ts";
import {
	type ActionView,
	type Answer,
	QUESTION_TIMEOUT_MS,
	type QuestionView,
} from "../protocol.ts";

/** The host of `origin` for a button's label, or the origin as it is. */
function hostOf(origin: string): string {
	try {
		return new URL(origin).host || origin;
	} catch {
		return origin;
	}
}

function line(label: string, value: string, className: string): HTMLElement {
	const p = document.createElement("p");
	p.className = `line ${className}`;
	const name = document.createElement("span");
	name.className = "line-label";
	name.textContent = label;
	// Isolated: a page's right-to-left text cannot reorder the label.
	const text = document.createElement("bdi");
	text.textContent = value;
	p.append(name, " ", text);
	return p;
}

/** What the card says of the time left (EQ 13). */
export function countdownText(expiresAt: number, now: number): string {
	const left = Math.max(0, Math.ceil((expiresAt - now) / 1000));
	return `${left} s left to answer. No answer means Don't allow.`;
}

/** The share of the time to answer that is left, 1 to 0: the bar's width. */
export function timeLeftShare(expiresAt: number, now: number): number {
	return Math.min(1, Math.max(0, (expiresAt - now) / QUESTION_TIMEOUT_MS));
}

/** Bring every countdown under `root` to `now`: its line and its bar. */
export function updateCountdowns(root: ParentNode, now: number): void {
	for (const p of root.querySelectorAll<HTMLElement>("[data-expires]")) {
		const text = countdownText(Number(p.dataset["expires"]), now);
		if (p.textContent !== text) p.textContent = text;
	}
	for (const fill of root.querySelectorAll<HTMLElement>("[data-drains]"))
		fill.style.width = `${timeLeftShare(Number(fill.dataset["drains"]), now) * 100}%`;
}

/** A button that is shown but takes no click yet (EQ 11: keeps its focus). */
export const isUnavailable = (button: HTMLElement): boolean =>
	button.getAttribute("aria-disabled") === "true";

/** Make `button` take clicks (`ready`) or not, without taking its focus. */
export function setAvailable(button: HTMLElement, ready: boolean): void {
	if (ready) button.removeAttribute("aria-disabled");
	else button.setAttribute("aria-disabled", "true");
}

/** The buttons that allow. */
export const ALLOWS = 'button[data-answer]:not([data-answer="deny"])';

/** The answers that allow, of the cards under `root`: ready or not. */
export function setReady(root: ParentNode, ready: boolean): void {
	for (const b of root.querySelectorAll<HTMLButtonElement>(ALLOWS))
		setAvailable(b, ready);
}

/** What a screen reader is told when a question comes (EQ 11). */
export function questionAnnouncement(
	q: Pick<
		QuestionView,
		| "app"
		| "tool"
		| "navigation"
		| "pairing"
		| "inTab"
		| "action"
		| "origin"
		| "access"
	>,
): string {
	if (q.pairing) return `${q.app} asks to connect.`;
	const where = q.inTab === undefined ? "" : " in another tab";
	if (q.access)
		return `${accessAsk(q.access, hostOf(q.origin ?? ""))}${where === "" ? "" : ` (${where.trim()})`}${q.action ? ` ${q.app} asks to do ${q.action.target}.` : ""}`;
	if (q.action) {
		const what =
			q.action.steps === undefined
				? stepPhrase(q.action)
				: `do ${q.action.target}`;
		return `${q.app} asks to ${what} on ${hostOf(q.origin ?? "")}${where}.`;
	}
	return q.navigation
		? `${q.app} asks to take ${q.inTab === undefined ? "the tab" : "another tab"} to another site.`
		: `${q.app} asks to run ${q.tool}${where}.`;
}

/** The tab of a question that is not the tab in front: its title, "(pinned)" if it is. */
export function inTabText(inTab: { title: string; pinned: boolean }): string {
	const title = inTab.title === "" ? "(no title)" : inTab.title;
	return inTab.pinned ? `${title} (pinned)` : title;
}

/** What a question nobody answered in time leaves behind (EQ 13). */
export function expiredText(
	q: Pick<QuestionView, "tool" | "pairing" | "action" | "access">,
): string {
	if (q.pairing) return "Not answered in time: the code was not filled in.";
	if (q.action || q.access) return "Not answered in time: nothing was done.";
	return `Not answered in time: ${q.tool} did not run.`;
}

/** A sentence of the card's own with parts in `<bdi>` (another's text). */
function isolated(
	parts: (string | { bdi: string })[],
	className: string,
): HTMLElement {
	const p = document.createElement("p");
	p.className = className;
	for (const part of parts) {
		if (typeof part === "string") {
			p.append(part);
			continue;
		}
		const bdi = document.createElement("bdi");
		bdi.textContent = part.bdi;
		p.append(bdi);
	}
	return p;
}

/**
 * A question of browser control (iteration 57, "The question"): what the
 * AI app wants to do and where, the site on a line of its own, why it
 * asks, the AI app's own words for the element (a mismatch is the user's
 * hint), the text to type in full, and for a batch every step in order.
 * `title`: a batch's, where the question asks more than its steps.
 */
function actionLines(
	q: QuestionView,
	action: ActionView,
	title = actionTitle(action, hostOf(q.origin ?? "")),
): HTMLElement[] {
	const host = hostOf(q.origin ?? "");
	// The page's text and the AI app's name each isolated: right-to-left
	// letters in them cannot reorder the sentence, the host included.
	const lines =
		action.steps === undefined
			? [
					isolated(
						["Allow ", `${gerund(action.verb)} `, { bdi: action.target }, "?"],
						"ask",
					),
					isolated(
						[
							{ bdi: q.app },
							` wants to ${action.verb} `,
							{ bdi: action.target },
							` on ${host}.`,
						],
						"action-ask",
					),
				]
			: [
					paragraph(title, "ask"),
					isolated(
						[{ bdi: q.app }, ` wants to do ${action.target} on ${host}:`],
						"action-ask",
					),
				];
	if (action.steps !== undefined) {
		const list = document.createElement("ol");
		list.className = "action-steps small";
		for (const step of action.steps) {
			const item = document.createElement("li");
			// Isolated: a page's right-to-left text cannot reorder the line.
			const text = document.createElement("bdi");
			text.textContent = batchLine(step);
			item.append(text);
			list.append(item);
		}
		lines.push(list);
		if (action.stopsAfter !== undefined)
			lines.push(paragraph(stopsAfterLine(action.stopsAfter), "muted small"));
	} else {
		if (action.reasons.length > 0)
			lines.push(paragraph(reasonsLine(action.reasons), "reasons small"));
		if (action.said !== undefined)
			lines.push(paragraph(saidLine(action.said), "said muted small"));
	}
	if (q.origin) lines.push(siteLine(q.origin, q));
	if (action.steps === undefined && action.text !== undefined) {
		lines.push(paragraph("The text to type (from the AI app):", "muted small"));
		const text = document.createElement("pre");
		text.textContent = action.text;
		text.tabIndex = 0;
		text.setAttribute("aria-label", "The text to type");
		lines.push(text);
	}
	return lines;
}

/** The verified site; for a frame, with the page's around it. */
const siteLine = (origin: string, q: QuestionView) =>
	line("Site (verified)", insideText(origin, q), "site muted small");

/** A sentence of the card's own, in a paragraph. */
function paragraph(text: string, className: string): HTMLElement {
	const p = document.createElement("p");
	p.className = className;
	p.textContent = text;
	return p;
}

/**
 * A pairing question's text (DEC-203): which AI app, by the host the relay
 * verified on a line of its own above its own name for itself, and what
 * Allow does. Its name is the AI app's word: any site can call itself
 * "Claude".
 */
function pairingLines(q: QuestionView): HTMLElement[] {
	const lines = [
		paragraph(`Connect ${q.app} to the ${PRODUCT}?`, "ask"),
		line("AI app's site (verified)", q.host, "app-host"),
	];
	if (q.pairing?.name)
		lines.push(
			line("Its name (from the AI app)", q.pairing.name, "muted small"),
		);
	lines.push(
		paragraph(
			`${q.site ? "Allow once" : "Allow"} fills in the code on the sign-in page in this browser, which connects the AI app. It can then work with pages in this browser. Only allow an AI app you are connecting right now.`,
			"muted small",
		),
	);
	return lines;
}

/** What "Always allow" on a pairing question does (DEC-213): one sentence. */
export function pairingAlwaysNote(host: string): string {
	return `Always allow: from now on tab-mcp fills in the code for ${host} without asking, until you remove it under “Fill in the code for me”.`;
}

export function questionCard(
	q: QuestionView,
	answer: (answer: Answer) => void,
	now: number = Date.now(),
): HTMLElement {
	const card = document.createElement("section");
	card.className = "card question";
	card.dataset["question"] = q.id;
	const ask = document.createElement("p");
	ask.className = "ask";
	if (q.pairing) {
		card.append(...pairingLines(q));
	} else if (q.access && q.action) {
		// A site's question with the call's steps: one answer for both.
		card.append(
			...actionLines(q, q.action, accessAsk(q.access, hostOf(q.origin ?? ""))),
		);
	} else if (q.access) {
		// A site's question (iteration 61): what it asks, who wants what, where.
		card.append(
			paragraph(accessAsk(q.access, hostOf(q.origin ?? "")), "ask"),
			isolated([{ bdi: q.app }, accessWants("", q.tool)], "action-ask"),
		);
		if (q.origin) card.append(siteLine(q.origin, q));
	} else if (q.action) {
		card.append(...actionLines(q, q.action));
	} else if (q.navigation) {
		// A navigation to another site (iteration 27): from where, to where.
		// The title is the extension's, not the page's: not shown.
		ask.textContent = `${q.app} wants to take the tab to another site (${q.tool}).`;
		card.append(ask);
		if (q.origin)
			card.append(line("From (verified)", q.origin, "site muted small"));
		card.append(line("To", q.navigation.to, "to small"));
	} else {
		ask.textContent = `${q.app} wants to run ${q.tool}.`;
		card.append(ask);
		if (q.origin) card.append(siteLine(q.origin, q));
		if (q.title)
			card.append(line("Title (from the page)", q.title, "title muted small"));
	}
	// Not the tab in front (DEC-230): which one, so that two tabs of one
	// site are not taken for each other. The tab's title is the page's text.
	if (q.inTab !== undefined && !q.pairing)
		card.append(line("In another tab", inTabText(q.inTab), "in-tab small"));
	// A pairing question has no arguments to show; an action's are its lines.
	const details: HTMLElement[] = [];
	if (!q.pairing && !q.action) {
		const tool = document.createElement("p");
		tool.className = "muted small";
		tool.textContent = "With this input from the AI app:";
		const args = document.createElement("pre");
		args.textContent = q.args;
		// Scrollable, and reachable by keyboard to scroll it.
		args.tabIndex = 0;
		args.setAttribute("aria-label", "Input");
		details.push(tool, args);
	}
	const left = document.createElement("p");
	// The time left stands out: a line of normal size, in bold, and a bar at
	// the card's top that drains (only seen: the line says it).
	left.className = "countdown";
	left.dataset["expires"] = String(q.expiresAt);
	left.textContent = countdownText(q.expiresAt, now);
	const bar = document.createElement("div");
	bar.className = "countdown-bar";
	bar.setAttribute("aria-hidden", "true");
	const fill = document.createElement("span");
	fill.dataset["drains"] = String(q.expiresAt);
	fill.style.width = `${timeLeftShare(q.expiresAt, now) * 100}%`;
	bar.append(fill);
	card.prepend(bar);
	const buttons = document.createElement("div");
	buttons.className = "buttons";
	const button = (text: string, value: Answer) => {
		const b = document.createElement("button");
		b.type = "button";
		b.textContent = text;
		b.dataset["answer"] = value;
		// The answers that allow only once the user has been at the panel a
		// while: a click already under way cannot approve.
		if (value !== "deny") setAvailable(b, false);
		b.addEventListener("click", () => {
			if (!isUnavailable(b)) answer(value);
		});
		return b;
	};
	// "Allow once": this call only, beside the one that keeps (EQ 9). The
	// same default kind as "Don't allow": neither answer is pushed (DEC-180).
	// A pairing question's Allow: nothing to allow for longer, unless its
	// host may get "Always allow" (DEC-213).
	if (q.access) {
		const host = hostOf(q.origin ?? "");
		buttons.append(button("Don't allow", "deny"));
		// The access to all sites (a screenshot's) is the browser's for good:
		// no "once" where the answer would ask for it (review of PR 348).
		if (q.access.need !== "screenshots" && q.access.grant !== "all")
			buttons.append(button("Allow once", "allow"));
		buttons.append(button(accessKeeps(q.access, host), "site"));
		const declined = paragraph(
			`${BROWSER} did not give tab-mcp the access. Allow again, or Don't allow.`,
			"access-declined problem",
		);
		declined.setAttribute("role", "alert");
		declined.hidden = true;
		card.append(
			left,
			buttons,
			paragraph(
				accessNote(q.access, host, q.action !== undefined),
				"muted small",
			),
			declined,
		);
		return card;
	}
	buttons.append(
		button("Don't allow", "deny"),
		button(q.pairing && !q.site ? "Allow" : "Allow once", "allow"),
	);
	card.append(...details, left, buttons);
	// level 3 ("Also click and type, with your OK") on a step that does not look risky: one way
	// of not being asked again there. Never "Always allow" for an action.
	if (q.action) {
		if (q.action.stopAsking && q.origin) {
			const host = hostOf(q.origin);
			buttons.append(button(`Stop asking on ${host}`, "site"));
			card.append(paragraph(stopAskingNote(host), "muted small"));
		}
		return card;
	}
	if (q.pairing && q.site) {
		buttons.append(button("Always allow", "site"));
		const note = document.createElement("p");
		note.className = "muted small";
		note.textContent = pairingAlwaysNote(q.host);
		card.append(note);
		return card;
	}
	// A page tool asks only when the site marks it to confirm, and nothing
	// allows it on its own (DEC-245): the line names the one switch that
	// does. Not for a page without a site of its own (an opaque origin), nor
	// for a navigation: each one to another site asks (DEC-121).
	if (q.site && q.origin && !q.navigation)
		card.append(paragraph(confirmNote(hostOf(q.origin)), "muted small"));
	return card;
}

/** Under a page tool's question (DEC-245): why it asks, and what stops it. */
export const confirmNote = (host: string): string =>
	`${host} marks this tool as one to confirm. Only “Always allow all tools on ${host}” lets such tools run without asking.`;
