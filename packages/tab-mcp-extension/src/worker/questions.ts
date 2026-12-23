/**
 * The questions of tools that ask first, now that the connection has no page
 * of its own to ask in (DEC-116). A question shows in every open side panel;
 * unless a side panel is open in the focused window of the tab the call acts
 * on, it also goes out as a Chrome notification, with Allow (allowing the
 * tool on its site needs the whole question, in the panel). A click on its
 * body opens the side panel of the tab's window, where the whole question
 * (the arguments in full) waits on; where Chrome refuses the panel, the
 * notification comes back and the icon's "?" opens the panel. Closing the
 * notification, nobody answering within the time limit or the AI app
 * cancelling is Don't allow. The first answer counts.
 * Each notification carries its call: a click answers only that call, and a
 * click on a call that is already settled is dropped.
 */

import type { ConfirmRequest, RelayClient } from "@ractive-ch/tab-mcp-client";
import { escapeInvisible } from "@ractive-ch/tab-mcp-client/visible";
import {
	accessAsk,
	accessWants,
	actionAsk,
	actionTitle,
	insideText,
	READS_NOTE,
	reasonsLine,
	stepPhrase,
} from "../action-text.ts";
import { PANEL, PRODUCT } from "../browser.ts";
import { cutText } from "../control/protocol.ts";
import {
	type AccessView,
	type ActionStepView,
	type ActionView,
	type Answer,
	QUESTION_TIMEOUT_MS,
	type QuestionView,
} from "../protocol.ts";
import { TEST_BUILD } from "../test-build.ts";
import { allowable } from "./allowed.ts";

export { QUESTION_TIMEOUT_MS };
/** How long the panels hear that a question ran out (its notice shows for less). */
export const EXPIRED_KEEP_MS = 10_000;
/**
 * At most this many questions of one AI app wait at once; a call beyond
 * them is declined without asking ("busy"), so an AI app cannot pile up
 * questions (each with up to 1 MiB of arguments) faster than they are read.
 */
export const MAX_QUESTIONS_PER_APP = 5;
/** An Allow this soon after a notification showed does not count. */
export const NOTIFICATION_GUARD_MS = 500;
/** The test build's guard (`TEST_BUILD`): its tests need not sit it out. */
export const TEST_NOTIFICATION_GUARD_MS = 50;
/** The guard of this build. */
export const notificationGuardMs = TEST_BUILD
	? TEST_NOTIFICATION_GUARD_MS
	: NOTIFICATION_GUARD_MS;
/**
 * The arguments in a notification are cut to this; the side panel shows
 * them in full (the relay caps a request at 1 MiB).
 */
export const MAX_ARGS_NOTIFICATION = 150;
/** The title of the tab a question is for, when it is not in front, is cut to this. */
export const MAX_TAB_TITLE = 200;
/** What a notification says when it cut the arguments. */
export const ARGS_CUT_NOTE = "Input cut short: click to see all of it.";

/**
 * The buttons of a notification. Don't allow is closing it. A click on its
 * body opens the panel, which shows the arguments in full where a
 * notification may cut them (DEC-139). Nothing allows a page tool for good
 * (DEC-245).
 */
export const NOTIFICATION_BUTTONS = ["Allow once"] as const;

/** A notification's context line says what closing it does. */
export const CLOSE_NOTE = "Closing this means Don't allow";

/**
 * The button of a pairing question's notification (DEC-203): Allow, not
 * "Allow once", where there is nothing to allow for longer. Where "Always
 * allow" is offered (DEC-213), "Allow once", as for a tool: "Always allow"
 * is in the panel, which a click on the notification's body opens.
 */
export const PAIRING_BUTTONS = ["Allow"] as const;
export const PAIRING_ALWAYS_BUTTONS = NOTIFICATION_BUTTONS;

/** All pairing questions share one cap, as one AI app's do. */
const PAIRING_KEY = "pairing";

/** What a question needs from Chrome and from the panels. */
export interface QuestionsHost {
	/** The window of tab `tabId`, `undefined` if it is gone. */
	windowOf(tabId: number): Promise<number | undefined>;
	/** A side panel is open in window `windowId`, and the window is focused. */
	panelInFocus(windowId: number): Promise<boolean>;
	/** Show notification `id`; rejects if it could not be shown. */
	notify(id: string, text: NotificationText): Promise<void>;
	clear(id: string): void;
	/**
	 * Open the side panel for tab `tabId` in window `windowId`, where the
	 * whole question is: called at once from a click on a notification's
	 * body (the user gesture `sidePanel.open` needs is only there before
	 * any `await`). Resolves `false` if the panel did not open.
	 */
	showQuestion(where: {
		tabId: number | undefined;
		windowId: number | undefined;
	}): Promise<boolean>;
	/** The list of questions changed: tell the panels, set the badge. */
	changed(): void;
	now(): number;
}

export interface NotificationText {
	title: string;
	message: string;
	contextMessage: string;
	buttons: string[];
}

/** The page's title of a tool in a notification's title is cut to this. */
export const MAX_NOTIFICATION_TITLE = 60;

/** Cut by code point at its end: no lone surrogate (`cutText`). */
const cut = cutText;

/**
 * Characters that are invisible, blank or turn the text's direction (U+202E,
 * say) written as `\uXXXX`, so the AI app cannot make the arguments look like
 * something else: the client library's set (`escapeInvisible`), which the
 * library's own confirmation uses too. The tool gets them unchanged.
 */
export const visible: (text: string) => string = escapeInvisible;

/** A confirmation request of an AI app through the relay (the extension's only caller). */
export type AppRequest = ConfirmRequest & { client: RelayClient };

/** The AI app as a question names it: its declared name beside its verified host. */
export function appName(client: RelayClient): string {
	return client.name ? `${visible(client.name)} (${client.host})` : client.host;
}

/** The host of `origin`, or the origin as it is. */
function hostOf(origin: string | undefined): string | undefined {
	if (origin === undefined) return undefined;
	try {
		return new URL(origin).host || origin;
	} catch {
		return origin;
	}
}

/**
 * A pairing question's notification (DEC-203): the AI app's verified host
 * whole in the context line, its own name for itself cut in the message.
 */
function pairingText(view: QuestionView): NotificationText {
	return {
		title: "Connect an AI app?",
		message: cut(
			`Connect ${view.app} to the ${PRODUCT}? ${view.site ? "Allow once" : "Allow"} fills in the code on the sign-in page.`,
			300,
		),
		contextMessage: `AI app at ${view.host} · ${CLOSE_NOTE}`,
		buttons: view.site ? [...PAIRING_ALWAYS_BUTTONS] : [...PAIRING_BUTTONS],
	};
}

/**
 * An action's notification (iteration 57): the step (or the batch's count)
 * and why, cut; the whole question, typed text and every step, is in the
 * panel. The site stays whole, in the context line.
 */
function actionText(view: QuestionView, action: ActionView): NotificationText {
	const host = hostOf(view.origin) ?? "";
	const other = view.inTab === undefined ? "" : " In another tab.";
	let message: string;
	if (action.steps) {
		// Which steps look risky, and why, first: a long list of steps is what is cut.
		const risky = action.steps.flatMap((s, i) =>
			s.reasons.length === 0
				? []
				: [
						`step ${i + 1}, ${s.verb} ${cutTarget(s.target, 40)}: ${s.reasons.join("; ")}`,
					],
		);
		const risk =
			risky.length === 0 ? "" : ` Some look risky: ${risky.join(". ")}.`;
		const head = `${actionAsk(view.app, action, host).replace(/:$/, ".")}${risk}${other}`;
		const room = MAX_NOTIFICATION_MESSAGE - head.length - " Steps: .".length;
		const list = action.steps
			.map((s) => stepPhrase({ verb: s.verb, target: cutTarget(s.target, 60) }))
			.join("; ");
		message =
			room >= 20 ? `${head} Steps: ${cut(list, room)}.` : cut(head, 300);
	} else {
		// The reasons and the site stay whole: the page's name for the element is cut to make room.
		const why =
			action.reasons.length > 0 ? ` ${reasonsLine(action.reasons)}` : "";
		const text =
			action.text === undefined ? "" : ` Text: “${cut(action.text, 60)}”`;
		const without = `${actionAsk(view.app, { ...action, target: "" }, host)}${why}${text}${other}`;
		const room = Math.max(24, MAX_NOTIFICATION_MESSAGE - without.length);
		message = cut(
			`${actionAsk(view.app, { ...action, target: cutTarget(action.target, room) }, host)}${why}${text}${other}`,
			MAX_NOTIFICATION_MESSAGE,
		);
	}
	return {
		title: cut(
			actionTitle({ ...action, target: cutTarget(action.target, 60) }, host),
			100,
		),
		message,
		contextMessage: `On ${insideText(host, view)} · ${CLOSE_NOTE}`,
		buttons: [...NOTIFICATION_BUTTONS],
	};
}

/**
 * A site's question (iteration 61) as a notification: what the AI app
 * wants and what it asks. Where the answer needs the browser's own prompt
 * (`grant`), only the panel can ask it: no button, a click opens the panel.
 * `steps`: the message of the steps the answer allows too.
 */
function accessText(
	view: QuestionView,
	access: AccessView,
	steps?: string,
): NotificationText {
	const host = hostOf(view.origin) ?? "";
	const other = view.inTab === undefined ? "" : " In another tab.";
	const where =
		access.grant === undefined
			? ""
			: ` Click here to answer in the tab-mcp ${PANEL}.`;
	// Answered from here, the panel's note is never seen.
	const reads =
		access.need === "screenshots" || access.grant !== undefined
			? ""
			: ` ${READS_NOTE}`;
	return {
		title: cut(accessAsk(access, host), 100),
		// The steps' own message says who asks, and that it is another tab.
		message:
			steps === undefined
				? cut(
						`${accessWants(view.app, view.tool)}${other}${reads}${where}`,
						300,
					)
				: `${cut(steps, 300 - where.length)}${where}`,
		contextMessage: `On ${insideText(host, view)} · ${CLOSE_NOTE}`,
		buttons: access.grant === undefined ? [...NOTIFICATION_BUTTONS] : [],
	};
}

/** A notification's message at most (Chrome shows about this much). */
const MAX_NOTIFICATION_MESSAGE = 300;

/**
 * A question's target (`link “<the page's name>”`, maybe `in “<row>”`)
 * within `max`: the page's words cut, the quotes kept closed.
 */
function cutTarget(target: string, max: number): string {
	if (target.length <= max) return target;
	const open = target.indexOf("“");
	if (open < 0 || !target.endsWith("”")) return cut(target, max);
	const role = target.slice(0, open + 1);
	const words = target.slice(open + 1, -1);
	return `${role}${cut(words, Math.max(4, max - role.length - 1))}”`;
}

/**
 * A notification's text for a question. The page's title is cut on its own,
 * so that however long it is, the site (the part that is verified) stays
 * whole, in the context line.
 */
export function notificationText(
	view: QuestionView,
	summary: string,
	argsCut = false,
): NotificationText {
	if (view.pairing) return pairingText(view);
	if (view.access)
		return accessText(
			view,
			view.access,
			view.action && actionText(view, view.action).message,
		);
	if (view.action) return actionText(view, view.action);
	const what = cut(view.title ?? view.tool, MAX_NOTIFICATION_TITLE);
	const site = hostOf(view.origin);
	// The note stays whole, however long the rest.
	const note = argsCut ? `\n${ARGS_CUT_NOTE}` : "";
	// A navigation (iteration 27): where the tab would go, from which site.
	const { navigation } = view;
	// Not the tab in front (DEC-230): said, the title is in the panel.
	const other = view.inTab !== undefined;
	return {
		title: `Allow ${what}?`,
		message: navigation
			? cut(
					`${view.app} wants to take ${other ? "another tab" : "the tab"} to ${navigation.to}`,
					300,
				)
			: cut(
					`${view.app} wants to run ${view.tool}${other ? " in another tab" : ""}${summary === "{}" ? "." : `: ${summary}`}`,
					300 - note.length,
				) + note,
		// Closing it answers too (EQ 13). Chrome names the extension above.
		contextMessage: site
			? `${navigation ? "From" : "On"} ${site} · ${CLOSE_NOTE}`
			: CLOSE_NOTE,
		buttons: [...NOTIFICATION_BUTTONS],
	};
}

/**
 * The `question-args` messages a panel still needs: the arguments of each
 * waiting question it has not had, once. `sent` is updated: ids of questions
 * that went are dropped, the ones returned are added.
 */
export function argsToSend(
	questions: QuestionView[],
	sent: Set<string>,
): { type: "question-args"; id: string; args: string }[] {
	const waiting = new Set(questions.map((q) => q.id));
	for (const id of sent) if (!waiting.has(id)) sent.delete(id);
	const messages = questions
		.filter((q) => !sent.has(q.id))
		.map((q) => ({ type: "question-args" as const, id: q.id, args: q.args }));
	for (const m of messages) sent.add(m.id);
	return messages;
}

interface Pending {
	view: QuestionView;
	/** Whose cap it counts against: the AI app's grant that asks, or pairing. */
	key: string;
	summary: string;
	/** The summary is cut: the notification says so. */
	argsCut: boolean;
	tabId: number | undefined;
	windowId: number | undefined;
	/** The notification showing it, if one does. */
	notification?: string;
	shownAt: number;
	settle(answer: Answer | "timeout"): void;
}

/** A question's step, the page's and the AI app's text through `visible()`. */
const cleanStep = (step: ActionStepView): ActionStepView => ({
	verb: visible(step.verb),
	target: visible(step.target),
	reasons: step.reasons.map(visible),
	...(step.said === undefined ? {} : { said: visible(step.said) }),
	...(step.text === undefined ? {} : { text: visible(step.text) }),
});

const cleanAction = (action: ActionView): ActionView => ({
	...cleanStep(action),
	...(action.steps ? { steps: action.steps.map(cleanStep) } : {}),
	...(action.stopsAfter === undefined ? {} : { stopsAfter: action.stopsAfter }),
	stopAsking: action.stopAsking,
});

export class Questions {
	readonly #host: QuestionsHost;
	readonly #timeoutMs: number;
	readonly #pending = new Map<string, Pending>();
	/** Questions that ran out unanswered, and when. */
	readonly #expired = new Map<string, number>();
	#shown = 0;
	/** Each notification's `create`, until it is cleared. */
	readonly #creating = new Map<string, Promise<void>>();

	constructor(host: QuestionsHost, timeoutMs = QUESTION_TIMEOUT_MS) {
		this.#host = host;
		this.#timeoutMs = timeoutMs;
	}

	/** The questions waiting, oldest first. */
	get list(): QuestionView[] {
		return [...this.#pending.values()].map((p) => p.view);
	}

	/**
	 * The questions that ran out unanswered within the last
	 * EXPIRED_KEEP_MS, so a panel says so where their card was (EQ 13).
	 */
	get expired(): string[] {
		const now = this.#host.now();
		for (const [id, at] of this.#expired)
			if (now - at > EXPIRED_KEEP_MS) this.#expired.delete(id);
		return [...this.#expired.keys()];
	}

	/**
	 * Ask whether `request` may run, for the page tool on `origin` in tab
	 * `tabId`. Resolves with the first answer, `"timeout"` when nobody
	 * answered in time, `"deny"` when the AI app cancelled, `"busy"` (without
	 * asking) when that AI app has MAX_QUESTIONS_PER_APP waiting already. A
	 * navigation to another site (`navigation`, iteration 27) says where to,
	 * and never offers "Always allow on <host>"; nor does a page tool (DEC-245).
	 */
	ask(
		request: AppRequest,
		where: {
			tabId?: number;
			origin?: string;
			navigation?: { to: string };
			inTab?: { title: string; pinned: boolean };
		},
	): Promise<Answer | "timeout" | "busy"> {
		const id = crypto.randomUUID();
		const json = visible(JSON.stringify(request.arguments, null, 2) ?? "{}");
		const view: QuestionView = {
			id,
			app: appName(request.client),
			host: request.client.host,
			tool: request.tool.name,
			...(request.tool.title ? { title: visible(request.tool.title) } : {}),
			...(where.origin ? { origin: where.origin } : {}),
			...(where.navigation
				? { navigation: { to: visible(where.navigation.to) } }
				: {}),
			...(where.inTab
				? {
						inTab: {
							title: cut(visible(where.inTab.title), MAX_TAB_TITLE),
							pinned: where.inTab.pinned,
						},
					}
				: {}),
			// In full: what the user approves must be there to read.
			args: json,
			site:
				where.navigation === undefined &&
				where.origin !== undefined &&
				allowable(where.origin),
			// The card counts down to it (EQ 13).
			expiresAt: this.#host.now() + this.#timeoutMs,
		};
		const compact = visible(JSON.stringify(request.arguments) ?? "{}");
		const summary = cut(compact, MAX_ARGS_NOTIFICATION);
		return this.#open(view, {
			key: request.client.grantId,
			summary,
			argsCut: summary !== compact,
			tabId: where.tabId,
			signal: request.signal,
		});
	}

	/**
	 * Ask whether to fill in the extension's code on the relay's pairing page
	 * in tab `tabId`, for the AI app `client` (DEC-203): its own name for
	 * itself, and the host the relay verified. Allow or Don't allow, and
	 * "Always allow" (answer `site`) where `always` (DEC-213); `signal`
	 * withdraws it (the page went, or the app connected).
	 */
	askPairing(
		where: { tabId: number },
		client: { name: string; host: string },
		signal: AbortSignal,
		always = false,
	): Promise<Answer | "timeout" | "busy"> {
		const name = visible(client.name);
		const host = visible(client.host);
		const view: QuestionView = {
			id: crypto.randomUUID(),
			app: name ? `${name} (${host})` : host,
			host,
			tool: "",
			pairing: { name },
			args: "",
			site: always,
			expiresAt: this.#host.now() + this.#timeoutMs,
		};
		return this.#open(view, {
			key: PAIRING_KEY,
			summary: "",
			argsCut: false,
			tabId: where.tabId,
			signal,
		});
	}

	/**
	 * Ask whether browser control may do `action` in tab `tabId` on `origin`
	 * for the AI app `client` (iteration 57, "The question"). Allow once or
	 * Don't allow, and "Stop asking on <host>" (answer `site`) where
	 * `action.stopAsking`; never "Always allow" (a risky action asks every
	 * time). The page's and the AI app's text through `visible()` here.
	 */
	askAction(
		client: RelayClient,
		where: {
			tabId: number;
			origin: string;
			inside?: string;
			frameOf?: string;
			inTab?: { title: string; pinned: boolean };
		},
		action: ActionView,
		signal: AbortSignal,
	): Promise<Answer | "timeout" | "busy"> {
		const view: QuestionView = {
			id: crypto.randomUUID(),
			app: appName(client),
			host: client.host,
			tool: "browser_act",
			origin: where.origin,
			...(where.inside === undefined ? {} : { inside: where.inside }),
			...(where.frameOf === undefined ? {} : { frameOf: where.frameOf }),
			action: cleanAction(action),
			...(where.inTab
				? {
						inTab: {
							title: cut(visible(where.inTab.title), MAX_TAB_TITLE),
							pinned: where.inTab.pinned,
						},
					}
				: {}),
			args: "",
			site: false,
			expiresAt: this.#host.now() + this.#timeoutMs,
		};
		return this.#open(view, {
			key: client.grantId,
			summary: "",
			argsCut: false,
			tabId: where.tabId,
			signal,
		});
	}

	/**
	 * Ask whether AI apps may do more on `origin` for the `browser_*` tool
	 * `tool` of `client` in tab `tabId` (iteration 61, "ask on a new site"):
	 * Don't allow, Allow once, "Allow on <host>" (answer `site`); for a
	 * screenshot's access to all sites alone, Don't allow or "Allow
	 * screenshots" (`site`). `action`: the call's steps, which either Allow
	 * is for too.
	 */
	askAccess(
		client: RelayClient,
		where: {
			tabId: number;
			origin: string;
			inside?: string;
			frameOf?: string;
			inTab?: { title: string; pinned: boolean };
		},
		tool: string,
		access: AccessView,
		signal: AbortSignal,
		action?: ActionView,
	): Promise<Answer | "timeout" | "busy"> {
		const view: QuestionView = {
			id: crypto.randomUUID(),
			app: appName(client),
			host: client.host,
			tool,
			origin: where.origin,
			...(where.inside === undefined ? {} : { inside: where.inside }),
			...(where.frameOf === undefined ? {} : { frameOf: where.frameOf }),
			access: { ...access },
			...(action === undefined ? {} : { action: cleanAction(action) }),
			...(where.inTab
				? {
						inTab: {
							title: cut(visible(where.inTab.title), MAX_TAB_TITLE),
							pinned: where.inTab.pinned,
						},
					}
				: {}),
			args: "",
			site: false,
			expiresAt: this.#host.now() + this.#timeoutMs,
		};
		return this.#open(view, {
			key: client.grantId,
			summary: "",
			argsCut: false,
			tabId: where.tabId,
			signal,
		});
	}

	/**
	 * Show `view` until its first answer, `"timeout"` when nobody answered in
	 * time, `"deny"` when `signal` aborts, `"busy"` (without asking) when
	 * MAX_QUESTIONS_PER_APP of `key` wait already.
	 */
	#open(
		view: QuestionView,
		options: {
			key: string;
			summary: string;
			argsCut: boolean;
			tabId: number | undefined;
			signal: AbortSignal;
		},
	): Promise<Answer | "timeout" | "busy"> {
		const { key, signal } = options;
		let open = 0;
		for (const p of this.#pending.values()) if (p.key === key) open++;
		if (open >= MAX_QUESTIONS_PER_APP) return Promise.resolve("busy");
		const { id } = view;
		return new Promise((resolve) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const cancelled = () => pending.settle("deny");
			const pending: Pending = {
				view,
				key,
				summary: options.summary,
				argsCut: options.argsCut,
				tabId: options.tabId,
				windowId: undefined,
				shownAt: 0,
				settle: (answer) => {
					if (this.#pending.get(id) !== pending) return;
					this.#pending.delete(id);
					if (answer === "timeout") this.#expired.set(id, this.#host.now());
					clearTimeout(timer);
					signal.removeEventListener("abort", cancelled);
					if (pending.notification !== undefined)
						this.#clear(pending.notification);
					this.#host.changed();
					resolve(answer);
				},
			};
			if (signal.aborted) {
				resolve("deny");
				return;
			}
			this.#pending.set(id, pending);
			timer = setTimeout(() => pending.settle("timeout"), this.#timeoutMs);
			signal.addEventListener("abort", cancelled, { once: true });
			this.#host.changed();
			void this.#route(pending);
		});
	}

	/** In the panel of the tab's focused window, or else in a notification too. */
	async #route(pending: Pending): Promise<void> {
		const { tabId } = pending;
		try {
			pending.windowId =
				tabId === undefined ? undefined : await this.#host.windowOf(tabId);
			if (
				pending.windowId !== undefined &&
				(await this.#host.panelInFocus(pending.windowId))
			)
				return;
		} catch {
			// Not known where: a notification.
		}
		this.#notify(pending);
	}

	#notify(pending: Pending): void {
		if (this.#pending.get(pending.view.id) !== pending) return;
		// One notification per question: a panel that went away may have sent
		// it out already while the question was still being routed.
		if (pending.notification !== undefined) return;
		const id = `${pending.view.id}:${++this.#shown}`;
		pending.notification = id;
		pending.shownAt = this.#host.now();
		this.#creating.set(
			id,
			this.#host
				.notify(
					id,
					notificationText(pending.view, pending.summary, pending.argsCut),
				)
				.catch((error: unknown) =>
					// Notifications off for Chrome: the badge and the panel remain.
					console.warn("tab-mcp: notification", error),
				),
		);
	}

	/**
	 * Clear notification `id` once Chrome has made it: cleared while
	 * `create` still runs, it would stay on screen with buttons that answer
	 * nothing (`requireInteraction`).
	 */
	#clear(id: string): void {
		const creating = this.#creating.get(id) ?? Promise.resolve();
		void creating.then(() => {
			this.#creating.delete(id);
			this.#host.clear(id);
		});
	}

	/** An answer from a side panel. */
	answer(id: string, answer: Answer): void {
		this.#pending.get(id)?.settle(answer);
	}

	#byNotification(id: string): Pending | undefined {
		for (const pending of this.#pending.values())
			if (pending.notification === id) return pending;
		return undefined;
	}

	/** A button of notification `id`: 0 is Allow; any other counts as nothing. */
	notificationButton(id: string, index: number): void {
		const pending = this.#byNotification(id);
		if (pending === undefined) return; // settled, or an older notification
		if (index !== 0) return;
		// The browser's prompt for an access comes only from the panel's click.
		if (pending.view.access?.grant !== undefined) return;
		const answer: Answer = "allow";
		if (this.#host.now() - pending.shownAt < notificationGuardMs) {
			// Too soon to be read: show it again rather than take it.
			delete pending.notification;
			this.#clear(id);
			this.#notify(pending);
			return;
		}
		pending.settle(answer);
	}

	/**
	 * A click on notification `id`'s body: the side panel of the tab's
	 * window, where the question waits whole, its time limit running on.
	 * The notification goes, and closing it after the click answers
	 * nothing. Where the panel does not open (Chrome refused it, or the tab
	 * is gone), a new notification asks again: with the panel's card it
	 * stays a way to answer (EQ 18).
	 */
	notificationClicked(id: string): void {
		const pending = this.#byNotification(id);
		if (pending === undefined) return; // settled, or an older notification
		delete pending.notification;
		this.#clear(id);
		void this.#host
			.showQuestion({ tabId: pending.tabId, windowId: pending.windowId })
			.then(
				(shown) => {
					if (!shown) this.#notify(pending);
				},
				() => this.#notify(pending),
			);
	}

	/** Notification `id` closed (by the user, or Chrome): Don't allow. */
	notificationDismissed(id: string): void {
		this.#byNotification(id)?.settle("deny");
	}

	/**
	 * The side panel of window `windowId` closed, or another extension's
	 * panel covered it: its questions that showed only there go out as
	 * notifications.
	 */
	panelClosed(windowId: number): void {
		for (const pending of this.#pending.values())
			if (pending.windowId === windowId && pending.notification === undefined)
				this.#notify(pending);
	}
}
