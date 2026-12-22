/**
 * Browser control's place in the worker (iteration 57): the sites the user
 * switched on (`control-sites.ts`), the organization's policy, the gate
 * (`control.ts`) with the real browser under it, and what the panel shows
 * for the tab. The connection asks it whether to announce the `browser_*`
 * tools and hands it the panel's commands.
 *
 * Browser control on a site holds only while the browser grants its origin:
 * checked at every call (the gate) and when a permission is removed, which
 * switches the site off here and tells the panel why.
 */

import { checkoutPage } from "../control/address.ts";
import type { AskMode } from "../control/protocol.ts";
import type {
	ActionStepView,
	ActionView,
	Answer,
	TabView,
} from "../protocol.ts";
import { getTab, type TargetTab } from "../tabs.ts";
import { allowable } from "./allowed.ts";
import { type BlockedContext, blockedKind } from "./blocked.ts";
import {
	BrowserControl,
	type ControlDeps,
	ControlError,
	type ControlQuestion,
	POLICY_OFF,
} from "./control.ts";
import {
	type ControlSites,
	controlOn,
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
import type { Kv } from "./kv.ts";
import { readableAfter, tabEvents, waitForLoad } from "./navigation.ts";

/** The browser's permissions, as browser control uses them (the tests give their own). */
export type ControlPermissions = Pick<
	typeof chrome.permissions,
	"contains" | "remove"
>;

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
	question: ControlQuestion,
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

/** An address or page that looks like a shop's checkout or a bank (decision 1). */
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
	readonly control: BrowserControl;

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
		this.control = new BrowserControl({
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
			...(deps.pageTools ? { pageTools: deps.pageTools } : {}),
			// Stop in a page's frame: off for the site, and the panel told (the
			// gate ended the site's runs itself).
			switchOff: (origin) => this.#serial(() => this.#switchOff(origin)),
			working: () => deps.working?.(),
		});
	}

	/**
	 * The user's answer to a step's question; true: it may run. "Stop asking
	 * on <host>" is offered only in "Ask before every action" for steps none
	 * of which looks risky: it allows them and turns that mode off for the site.
	 */
	async #ask(
		question: ControlQuestion,
		signal: AbortSignal,
	): Promise<boolean | "unanswered"> {
		// Nobody to name in the question: no answer to get (not the user's no).
		if (question.client === undefined) throw new ControlError(NEEDS_APP);
		const stopAsking =
			this.#sites[question.origin]?.ask === "every" && !risky(question);
		const answer = await this.#deps.askAction(
			question,
			actionView(question, stopAsking),
			signal,
		);
		if (answer === "busy") throw new ControlError(TOO_MANY_QUESTIONS);
		if (answer === "site" && stopAsking) {
			await this.setAsk(question.origin, "risky");
			return true;
		}
		// Not answered in time: not the user's no, and the AI app is told so.
		if (answer === "timeout") return "unanswered";
		return answer === "allow";
	}

	/** The origins browser control is on for. */
	get sites(): string[] {
		return Object.keys(this.#sites);
	}

	get policyOff(): boolean {
		return this.#policyOff;
	}

	/** The hosts switched off because their access was taken away, for the panel. */
	get lost(): string[] {
		return this.#lost;
	}

	/** Whether the `browser_*` tools are to be announced: some site on, not off by policy. */
	get announced(): boolean {
		return !this.#policyOff && this.sites.length > 0;
	}

	/** The organization's policy, read again (`UNREADABLE` keeps the last one). */
	setPolicy(off: boolean): void {
		if (off === this.#policyOff) return;
		this.#policyOff = off;
		if (off) this.control.allOff(POLICY_OFF);
		this.#deps.changed();
	}

	/**
	 * Switch browser control on for `origin`; `requested`: the panel asked the
	 * browser for the origin's access for it.
	 */
	switchOn(origin: string, requested: boolean): Promise<void> {
		return this.#serial(() => this.#switchOn(origin, requested));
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

	async #switchOn(origin: string, requested: boolean): Promise<void> {
		if (this.#policyOff || !allowable(origin)) return;
		this.#sites = await setControlSite(this.#kv, origin, { requested });
		this.#lost = this.#lost.filter((host) => host !== hostOf(origin));
		this.#deps.changed();
	}

	setAsk(origin: string, ask: AskMode): Promise<void> {
		return this.#serial(() => this.#setAsk(origin, ask));
	}

	async #setAsk(origin: string, ask: AskMode): Promise<void> {
		if (!controlOn(this.#sites, origin)) return;
		this.#sites = await setControlSite(this.#kv, origin, { ask });
		this.#deps.changed();
	}

	/**
	 * Switch browser control off for `origin`. The origin's access goes back
	 * only if the extension asked for it and nothing else uses it.
	 */
	switchOff(origin: string): Promise<void> {
		// A run already in a page of the site ends within a step (M10).
		this.control.siteOff(origin);
		return this.#serial(() => this.#switchOff(origin));
	}

	async #switchOff(origin: string): Promise<void> {
		const { sites, removed } = await removeControlSite(this.#kv, origin);
		this.#sites = sites;
		if (removed?.requested && !this.#deps.usesPattern(patternOf(origin)))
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
			on: site !== undefined,
			ask: site?.ask ?? "risky",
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
