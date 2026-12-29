/**
 * Browser control's place in the worker (iteration 57): the sites' levels
 * (`control-sites.ts`, iteration 61), the organization's policy, the gate
 * (`control.ts`) with the real browser under it, the question that lets AI
 * apps do more on a site, and what the panel shows for the tab. The
 * connection asks it whether to announce the `browser_*` tools and hands it
 * the panel's commands.
 *
 * A site above level 1 holds only while the browser grants its origin:
 * checked at every call (the gate) and when a permission is removed, which
 * puts the site back to level 1 here and tells the panel why.
 */

import { checkoutPage, originOf } from "../control/address.ts";
import { type BlockedContext, blockedKind } from "../control/blocked.ts";
import { askOf, type Level, levelOf } from "../control/consent.ts";
import type {
	AccessView,
	ActionStepView,
	ActionView,
	Answer,
	TabView,
} from "../protocol.ts";
import { EVERYWHERE, getTab, type TargetTab } from "../tabs.ts";
import { allowable } from "./allowed.ts";
import type { PageToolBridge } from "./bridge.ts";
import {
	type AskedSteps,
	BrowserControl,
	type ControlDeps,
	ControlError,
	type ControlQuestion,
	POLICY_OFF,
	type SiteAnswer,
	type SiteQuestion,
} from "./control.ts";
import { frameShownAt, framesIn } from "./control-frames.ts";
import {
	type ControlSites,
	removeControlSite,
	setControlSite,
} from "./control-sites.ts";
import {
	cancelRun,
	documentGone,
	hideFrame,
	openTab,
	runInTab,
	watchOpened,
} from "./control-tab.ts";
import type { OwnTools } from "./control-text.ts";
import type { Kv } from "./kv.ts";
import { readableAfter, tabEvents, waitForLoad } from "./navigation.ts";
import { NeverAsk } from "./never-ask.ts";
import type { CallFact } from "./recent.ts";
import { chromeSession, type SessionArea } from "./targets.ts";

/** The browser's permissions, as browser control uses them (the tests give their own). */
export type ControlPermissions = Pick<
	typeof chrome.permissions,
	"contains" | "remove"
>;

/** The levels above 1 that a site can be put at. */
type Above = 2 | 3 | 4;

export interface ControlHostDeps {
	/** The tab a call without a page key goes to (`Targets.forCall`). */
	forCall(tab?: string): Promise<TargetTab>;
	/** This browser's member id in a sign-in group, if any. */
	ownMember(): string | undefined;
	blocked(): BlockedContext;
	/** The AI app's name for a host of `BlockedContext.appHosts`. */
	appName(host: string): string | undefined;
	/** Another setting of the extension's needs this host pattern ("Fill in the code for me"). */
	usesPattern(pattern: string): boolean;
	/** The sites or the policy changed: the tools and the panels follow. */
	changed(): void;
	/** A call began or ended in a tab: the panels' dock follows. */
	working?(): void;
	/** Put an action's question to the user (`Questions.askAction`). */
	askAction(
		question: ControlQuestion,
		action: ActionView,
		signal: AbortSignal,
	): Promise<Answer | "timeout" | "busy">;
	/**
	 * Put a site's question to the user (`Questions.askAccess`, iteration
	 * 61); `action`: the steps the answer allows with it. Without it, a call below its site's level is refused.
	 */
	askSite?(
		question: SiteQuestion,
		access: AccessView,
		signal: AbortSignal,
		action?: ActionView,
	): Promise<Answer | "timeout" | "busy">;
	/** A call got something without the question it would have asked (`ControlDeps.unasked`). */
	unasked?(call: AbortSignal): void;
	/** AI access is on (`never-ask.ts`); without it, "Never ask" cannot be turned on. */
	aiOn?(): boolean;
	/** Where "Never ask" is kept: the browser session's storage (the tests give their own). */
	session?: SessionArea;
	/** The names of the WebMCP tools the page in `tab` offers, if known. */
	pageTools?(tab: TargetTab): Promise<string[] | undefined>;
	permissions?: ControlPermissions;
	getTab?: (tabId: number) => Promise<TargetTab | undefined>;
	/** The browser under the gate (the tests give their own). */
	browser?: Partial<
		Pick<
			ControlDeps,
			| "run"
			| "waitForLoad"
			| "watchOpened"
			| "openTab"
			| "hideFrame"
			| "cancelRun"
			| "documentGone"
			| "frames"
			| "frameShownAt"
		>
	>;
}

/** Whether a question's step, or any of its batch's steps, looks risky. */
const risky = (question: ControlQuestion) =>
	question.reasons.length > 0 ||
	(question.steps ?? []).some((step) => step.reasons.length > 0);

/**
 * A question of the gate as the side panel and a notification show it:
 * one step, or the batch's steps each with the AI app's words for its
 * element; `stopAsking`: offer "Stop asking on <host>".
 */
export function actionView(
	question: AskedSteps,
	stopAsking: boolean,
): ActionView {
	const said = (index: number) => {
		const words = question.said[index];
		return words === undefined || words === "" ? {} : { said: words };
	};
	const base: ActionStepView = {
		verb: question.verb,
		target: question.target,
		reasons: question.reasons,
		...(question.text === undefined ? {} : { text: question.text }),
	};
	if (question.steps === undefined) return { ...base, ...said(0), stopAsking };
	return {
		...base,
		steps: question.steps.map((step, index) => ({
			verb: step.verb,
			target: step.target,
			reasons: step.reasons,
			...(step.text === undefined ? {} : { text: step.text }),
			...said(index),
		})),
		...(question.stopsAfter === undefined
			? {}
			: { stopsAfter: question.stopsAfter }),
		stopAsking,
	};
}

/** A step asks, but the call came from no AI app the user can be asked for. */
export const NEEDS_APP =
	"This step needs the user's answer, which only an AI app connected through the relay can ask for; nothing more was done.";
/** The cap of waiting questions was reached: the user was not asked. */
export const TOO_MANY_QUESTIONS =
	"Too many questions are waiting for the user, so this one was not asked and nothing more was done. Try again once they are answered.";

/** The host pattern of `origin`'s access. */
export const patternOf = (origin: string) => `${origin}/*`;

const hostOf = (origin: string) => {
	try {
		return new URL(origin).host;
	} catch {
		return origin;
	}
};

/**
 * For a question about `origin` whose call works in a frame of `tab`: the
 * host of the page the frame is in, or, where the question is about that
 * page's site, the frame's host. Neither where both are one site.
 */
export function insidePage(
	tab: TargetTab,
	origin: string,
): { inside?: string; frameOf?: string } {
	const around = tab.frame?.around[0];
	if (around === undefined || originOf(around) === originOf(tab.url)) return {};
	return originOf(around) === origin
		? { frameOf: hostOf(tab.url) }
		: { inside: hostOf(around) };
}

/** An address or page that looks like a shop's checkout or a bank (decision 1); a new language: see words.ts. */
export function looksLikeMoney(url: string): boolean {
	try {
		const address = new URL(url);
		const parts = [
			...address.hostname.toLowerCase().split(/[.-]/),
			...address.pathname.toLowerCase().split(/[/\-_.]+/),
		];
		return checkoutPage(url) || parts.some((part) => part.includes("bank"));
	} catch {
		return false;
	}
}

/**
 * Waits until the tab's page can be read after a step went to another page
 * (or may have: `beforeunload`), on the tab's events as the navigation
 * tools wait (`waitForLoad`), in its readable mode: `from` is the page key
 * of the document the step ran in, and another document past `loading`
 * ends the wait, its images and trackers not awaited (finding 3 of
 * iteration 59). A load not done in `LOAD_TIMEOUT_MS` ends it too, as
 * does the call's end; a page that stayed (a download) ends it once the
 * tab is quiet and complete.
 */
export async function controlLoad(
	tabId: number,
	signal: AbortSignal,
	from?: string,
): Promise<void> {
	await waitForLoad(tabEvents, tabId, async () => {}, {
		signal,
		...(from === undefined ? {} : { ready: readableAfter(tabId, from) }),
	}).catch((error: unknown) => {
		// The call's end: the gate hears it from its own signal.
		if (!signal.aborted) throw error;
	});
}

/**
 * The page's own WebMCP tools in `tab` for `browser_snapshot`'s header: the
 * bridge's last read, when it is of that tab and site; never a read of its
 * own (each read is a moment for Chromium issue 585631961, DEC-177). Only
 * the tools offered to AI apps.
 */
export function ownToolsOf(
	bridge: Pick<PageToolBridge, "state">,
	tab: TargetTab,
): OwnTools | undefined {
	// Its page's tools are not a frame's.
	if (tab.frame !== undefined) return undefined;
	let origin: string;
	try {
		origin = new URL(tab.url).origin;
	} catch {
		return undefined;
	}
	const state = bridge.state;
	if (state.tabId !== tab.id || state.origin !== origin) return undefined;
	const offered = state.tools.filter((t) => t.inputSchema !== undefined);
	if (offered.length === 0) return undefined;
	return {
		// The page's names, as webmcp_call takes them: the line says to call it.
		names: offered.map((t) => t.name),
		byCall: offered.every((t) => t.tool === undefined),
	};
}

/**
 * The names of the page's own WebMCP tools in `tab`, as `webmcp_call` takes
 * them, for browser control's "The page now offers": known only while the
 * bridge holds that tab's page (its tab and origin); none: `[]`.
 */
export function pageToolNames(
	bridge: Pick<PageToolBridge, "state">,
	tab: TargetTab,
): string[] | undefined {
	let origin: string;
	try {
		origin = new URL(tab.url).origin;
	} catch {
		return undefined;
	}
	const { state } = bridge;
	if (state.tabId !== tab.id || state.origin !== origin) return undefined;
	return ownToolsOf(bridge, tab)?.names ?? [];
}

/**
 * What "Recent activity" notes of an action's question: nothing when the
 * call ended meanwhile (Stop, AI access off: the call's end says why), and
 * "Stop asking on <host>" as an Allow (an action is never always allowed).
 */
export function actionAnswerFact(
	answer: Answer | "timeout" | "busy",
	aborted: boolean,
): CallFact | undefined {
	if (aborted) return undefined;
	return { answer: answer === "site" ? "allow" : answer };
}

export class ControlHost {
	readonly #kv: Kv;
	readonly #deps: ControlHostDeps;
	readonly #permissions: ControlPermissions;
	#sites: ControlSites;
	#policyOff: boolean;
	/** Hosts switched off because the browser took their access away. */
	#lost: string[] = [];
	/** The end of the last change to the sites (`#serial`). */
	#writes: Promise<void> = Promise.resolve();
	/**
	 * Calls allowed once on a site whose access an answer asked the browser
	 * for, per origin: the access goes back when the last of them ends.
	 */
	readonly #once = new Map<string, number>();
	readonly control: BrowserControl;
	/** "Never ask (YOLO)" (iteration 61): for every site, and the page's tools too. */
	readonly neverAsk: NeverAsk;

	constructor(
		kv: Kv,
		sites: ControlSites,
		policyOff: boolean,
		deps: ControlHostDeps,
	) {
		this.#kv = kv;
		this.#sites = sites;
		this.#policyOff = policyOff;
		this.#deps = deps;
		this.#permissions = deps.permissions ?? chrome.permissions;
		const permissions = this.#permissions;
		const browser = deps.browser ?? {};
		this.neverAsk = new NeverAsk({
			session: deps.session ?? chromeSession(),
			may: () => !this.#policyOff && deps.aiOn?.() === true,
			held: () => permissions.contains(EVERYWHERE),
			wentOff: () => this.control.neverAskOff(),
			changed: () => deps.changed(),
		});
		this.control = new BrowserControl({
			neverAsk: this.neverAsk,
			forCall: (tab) => deps.forCall(tab),
			getTab: deps.getTab ?? getTab,
			ownMember: () => deps.ownMember(),
			blocked: () => deps.blocked(),
			// After the changes to the sites already begun: the panel shows a
			// switch on at once, and a call that comes after the click must
			// not find the site off while it is still being stored.
			sites: async () => {
				await this.#writes;
				return structuredClone(this.#sites);
			},
			granted: (origin) =>
				permissions.contains({ origins: [patternOf(origin)] }),
			policyOff: () => this.#policyOff,
			run: browser.run ?? runInTab,
			ask: (question, signal) => this.#ask(question, signal),
			waitForLoad: browser.waitForLoad ?? controlLoad,
			watchOpened: browser.watchOpened ?? watchOpened,
			openTab: browser.openTab ?? openTab,
			hideFrame: browser.hideFrame ?? hideFrame,
			cancelRun: browser.cancelRun ?? cancelRun,
			documentGone: browser.documentGone ?? documentGone,
			frames: browser.frames ?? framesIn,
			frameShownAt: browser.frameShownAt ?? frameShownAt,
			...(deps.pageTools ? { pageTools: deps.pageTools } : {}),
			// Stop, in a page's frame or the panel's dock: "Never ask" goes off
			// at once, the site to level 1, and the panel told (the gate ended
			// the site's runs itself).
			switchOff: (origin) => {
				this.neverAsk.off();
				return this.#serial(() => this.#switchOff(origin));
			},
			...(deps.askSite
				? { askSite: (question, signal) => this.#askSite(question, signal) }
				: {}),
			working: () => deps.working?.(),
			unasked: (call) => deps.unasked?.(call),
		});
	}

	/**
	 * A call on a site below the level it needs (iteration 61): the user's
	 * answer. Where the extension lacks the site's access (or, for a
	 * screenshot, the access to all sites), the panel asks the browser for
	 * it from the answer's click; an access asked for a call allowed once
	 * goes back when the call ends. "Allow on <host>" puts the site at the
	 * level the call needs. With `question.steps` either Allow is also the
	 * one for those steps (the gate sends their token with the run).
	 */
	async #askSite(
		question: SiteQuestion,
		signal: AbortSignal,
	): Promise<SiteAnswer> {
		const { origin, need } = question;
		// Nobody to name in the question: today's refusal.
		if (question.client === undefined || this.#deps.askSite === undefined)
			return { answer: "deny" };
		const has = (what: chrome.permissions.Permissions) =>
			this.#permissions.contains(what).catch(() => false);
		const granted = await has({ origins: [patternOf(origin)] });
		const all =
			question.tool === "browser_screenshot" && !(await has(EVERYWHERE));
		const grant = all ? "all" : granted ? undefined : "site";
		const answer = await this.#deps.askSite(
			question,
			{ need, ...(grant === undefined ? {} : { grant }) },
			signal,
			question.steps && actionView(question.steps, false),
		);
		if (answer === "busy") throw new ControlError(TOO_MANY_QUESTIONS);
		if (answer === "timeout") return { answer: "unanswered" };
		if (answer === "deny") return { answer: "deny" };
		// The panel sends an Allow only once the browser gave the access.
		if (!(await has({ origins: [patternOf(origin)] })))
			return { answer: "deny" };
		// The call ended as the answer came (Stop, the site put lower): it
		// raises nothing, and an access asked for it goes back.
		if (signal.aborted) {
			if (grant === "site") {
				this.#once.set(origin, (this.#once.get(origin) ?? 0) + 1);
				await this.#releaseOnce(origin);
			}
			return { answer: "deny" };
		}
		if (answer === "site") {
			// Only up: another answer or the panel may have put the site higher
			// while this one was open, and lowering it would end its calls.
			if (this.levelAt(origin) < need)
				await this.setLevel(origin, need, grant === "site");
			return { answer: "site" };
		}
		// Allowed once: an access asked for it, or one another such call holds, goes back with the last.
		const holds = this.#once.get(origin) ?? 0;
		if (grant !== "site" && holds === 0) return { answer: "once" };
		this.#once.set(origin, holds + 1);
		return { answer: "once", release: () => this.#releaseOnce(origin) };
	}

	/** A call allowed once ended: the access asked for such calls goes back after the last one. */
	async #releaseOnce(origin: string): Promise<void> {
		const holds = (this.#once.get(origin) ?? 1) - 1;
		if (holds > 0) {
			this.#once.set(origin, holds);
			return;
		}
		this.#once.delete(origin);
		await this.#serial(async () => {
			// Put above level 1 meanwhile: the access is the site's now, and goes with it.
			if (this.#sites[origin] !== undefined) {
				this.#sites = await setControlSite(this.#kv, origin, {
					requested: true,
				});
				return;
			}
			if (this.#deps.usesPattern(patternOf(origin))) return;
			await this.#permissions
				.remove({ origins: [patternOf(origin)] })
				.catch(() => false);
		});
	}

	/**
	 * The user's answer to a step's question; true: it may run. "Stop asking
	 * on <host>" is offered only at level 3 for steps none of which looks
	 * risky: it allows them and puts the site at level 4.
	 */
	async #ask(
		question: ControlQuestion,
		signal: AbortSignal,
	): Promise<boolean | "unanswered"> {
		// Nobody to name in the question: no answer to get (not the user's no).
		if (question.client === undefined) throw new ControlError(NEEDS_APP);
		// In a frame the lower of the two sites' levels holds: only where this
		// one going up ends the questions.
		const around = question.tab.frame?.around[0];
		const alone =
			around === undefined ||
			originOf(around) === question.origin ||
			this.levelAt(originOf(around)) === 4;
		const stopAsking =
			alone &&
			this.#sites[question.origin]?.ask === "every" &&
			!risky(question);
		const answer = await this.#deps.askAction(
			question,
			actionView(question, stopAsking),
			signal,
		);
		if (answer === "busy") throw new ControlError(TOO_MANY_QUESTIONS);
		if (answer === "site" && stopAsking) {
			// Only while the site is still up: Stop meanwhile wins.
			await this.#serial(() => this.#setLevel(question.origin, 4, false, true));
			return true;
		}
		// Not answered in time: not the user's no, and the AI app is told so.
		if (answer === "timeout") return "unanswered";
		return answer === "allow";
	}

	/** The origins above level 1. */
	get sites(): string[] {
		return Object.keys(this.#sites);
	}

	/** The sites above level 1 with their level, for Settings. */
	get levels(): { origin: string; level: Level }[] {
		return Object.entries(this.#sites).map(([origin, site]) => ({
			origin,
			level: levelOf(site.ask),
		}));
	}

	/** What AI apps may do on `origin`. */
	levelAt(origin: string): Level {
		return levelOf(this.#sites[origin]?.ask);
	}

	get policyOff(): boolean {
		return this.#policyOff;
	}

	/** The hosts switched off because their access was taken away, for the panel. */
	get lost(): string[] {
		return this.#lost;
	}

	/**
	 * Whether the `browser_*` tools are to be announced: unless the policy
	 * turned browser control off. A call on a site below the level it needs
	 * asks the user (iteration 61), so they are not kept back until a site
	 * is up.
	 */
	get announced(): boolean {
		return !this.#policyOff;
	}

	/** The organization's policy, read again (`UNREADABLE` keeps the last one). */
	setPolicy(off: boolean): void {
		if (off === this.#policyOff) return;
		this.#policyOff = off;
		if (off) {
			this.control.allOff(POLICY_OFF);
			this.neverAsk.off();
		}
		this.#deps.changed();
	}

	/**
	 * Put `origin` at `level` (the panel's levels, Remove in Settings, an
	 * answer); `requested`: the browser was asked for the origin's access
	 * for it. Level 1 is `switchOff`. A level lower than before ends the
	 * calls running on the site, as the switch did: what they may do changed.
	 */
	setLevel(origin: string, level: Level, requested = false): Promise<void> {
		if (level === 1) return this.switchOff(origin);
		if (level < this.levelAt(origin)) this.control.siteOff(origin);
		return this.#serial(() => this.#setLevel(origin, level, requested));
	}

	/**
	 * The sites are read and written one change after the other: Stop in a
	 * page and an answer's "Stop asking" at once cannot write a stale copy
	 * back (Stop must win).
	 */
	#serial<T>(change: () => Promise<T>): Promise<T> {
		const next = this.#writes.then(change);
		this.#writes = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	}

	/** `kept`: only for a site still above level 1. */
	async #setLevel(
		origin: string,
		level: Above,
		requested: boolean,
		kept = false,
	): Promise<void> {
		if (this.#policyOff || !allowable(origin)) return;
		const before = this.#sites[origin];
		if (kept && before === undefined) return;
		this.#sites = await setControlSite(this.#kv, origin, {
			ask: askOf(level),
			// Asked for it now, or before: the access goes back with the site.
			requested: requested || before?.requested === true,
		});
		this.#lost = this.#lost.filter((host) => host !== hostOf(origin));
		this.#deps.changed();
	}

	/**
	 * Put `origin` back to level 1. The origin's access goes back only if the
	 * extension asked for it and nothing else uses it (nor a call allowed once).
	 */
	switchOff(origin: string): Promise<void> {
		// A run already in a page of the site ends within a step (M10).
		this.control.siteOff(origin);
		return this.#serial(() => this.#switchOff(origin));
	}

	async #switchOff(origin: string): Promise<void> {
		const { sites, removed } = await removeControlSite(this.#kv, origin);
		this.#sites = sites;
		if (
			removed?.requested &&
			!this.#deps.usesPattern(patternOf(origin)) &&
			!this.#once.has(origin)
		)
			await this.#permissions
				.remove({ origins: [patternOf(origin)] })
				.catch(() => false);
		this.#deps.changed();
	}

	/**
	 * A permission was removed (or added): a site whose origin the browser no
	 * longer grants is switched off, and the panel says why.
	 */
	accessChanged(): Promise<void> {
		return this.#serial(() => this.#accessChanged());
	}

	async #accessChanged(): Promise<void> {
		let changed = false;
		for (const origin of this.sites) {
			const granted = await this.#permissions
				.contains({ origins: [patternOf(origin)] })
				.catch(() => true);
			if (granted) continue;
			this.control.siteOff(origin);
			const { sites } = await removeControlSite(this.#kv, origin);
			this.#sites = sites;
			const host = hostOf(origin);
			if (!this.#lost.includes(host)) this.#lost = [...this.#lost, host];
			changed = true;
		}
		if (changed) this.#deps.changed();
	}

	/** What the panel shows for `tab`: `undefined` for a page that is no http(s) site, or by policy. */
	async view(tab: TargetTab): Promise<TabView["control"]> {
		if (this.#policyOff) return undefined;
		let origin: string;
		try {
			origin = new URL(tab.url).origin;
		} catch {
			return undefined;
		}
		if (!allowable(origin)) return undefined;
		const blocked = blockedKind(tab.url, this.#deps.blocked());
		if (blocked?.kind === "page") return undefined;
		const site = this.#sites[origin];
		const granted = await this.#permissions
			.contains({ origins: [patternOf(origin)] })
			.catch(() => false);
		return {
			origin,
			host: hostOf(origin),
			level: levelOf(site?.ask),
			granted,
			...(blocked === undefined
				? {}
				: {
						blocked:
							blocked.kind === "app"
								? {
										kind: "app",
										name: this.#deps.appName(blocked.host) ?? blocked.host,
									}
								: { kind: blocked.kind },
					}),
			...(looksLikeMoney(tab.url) ? { money: true as const } : {}),
		};
	}
}
