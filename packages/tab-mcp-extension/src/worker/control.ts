/**
 * Browser control's gate in the worker (iteration 57, "What every call
 * checks, in order"): which tab and document a call acts on, whether
 * browser control may work there, the question for a risky step, and the
 * run in the page (`control.js`, `control/engine.ts`). No tools yet: the
 * `browser_*` tools (PR 3 and 4) call `snapshot` and `act`.
 *
 * One `act` runs any number of steps and may end with a snapshot, so an AI
 * app's several actions cost one call; a step that asks stops the run
 * there, and after an Allow the rest runs on in the same document.
 */

import { PANEL } from "../browser.ts";
import {
	type AskAnswer,
	REF_PATTERN,
	type RunRequest,
	type RunResult,
	type Snapshot,
	type Step,
	type StepResult,
} from "../control/protocol.ts";
import type { TargetTab } from "../tabs.ts";
import { type BlockedContext, blockedReason } from "./blocked.ts";
import { type ControlSites, controlOn } from "./control-sites.ts";

/** An answer for the AI app: the call did nothing (more). */
export class ControlError extends Error {}

export const OTHER_MEMBER =
	"This tab is in another of the user's browsers, and this relay cannot send the call there. Call use_tab with this tab, then call again without tab.";
export const OTHER_PAGE =
	"This element is from a page of another tab or browser. Call browser_snapshot there, or use_tab first.";
export const PAGE_CHANGED =
	"The page changed since the snapshot. Call browser_snapshot again.";
export const BEING_ASKED =
	"The user is being asked about an action in this tab; wait for the answer.";
export const POLICY_OFF =
	"Browser control is turned off in this browser by its administrator.";

/** What the gate needs from the browser and the rest of the worker. */
export interface ControlDeps {
	/** The tab a call without a reference goes to (`Targets.forCall`). */
	forCall(tab?: string): Promise<TargetTab>;
	getTab(tabId: number): Promise<TargetTab | undefined>;
	/** This browser's member id in a sign-in group, if any. */
	ownMember(): string | undefined;
	blocked(): BlockedContext;
	sites(): Promise<ControlSites>;
	/** Whether the browser still grants `origin` (`permissions.contains`). */
	granted(origin: string): Promise<boolean>;
	/** Managed policy `browserControl: "off"`. */
	policyOff(): boolean;
	/** Call the engine in the tab's top document (put in first if missing). */
	run(target: PageTarget, request: RunRequest): Promise<Ran<RunResult>>;
	snapshot(target: PageTarget, ref: string | undefined): Promise<Ran<Snapshot>>;
	/** Ask the user about a risky step; true: allowed once. */
	ask(question: ControlQuestion, signal: AbortSignal): Promise<boolean>;
	/** Wait until the page in the tab has loaded after a navigation. */
	waitForLoad(tabId: number, signal: AbortSignal): Promise<void>;
}

/** The document a call goes to: the tab, and in Chrome the document's id. */
export interface PageTarget {
	tabId: number;
	documentId?: string;
}

/** An engine's answer and the document it came from (Chrome). */
export interface Ran<T> {
	result: T;
	documentId?: string;
}

/** A question for the user about one step. */
export interface ControlQuestion extends Omit<AskAnswer, "token" | "index"> {
	tab: TargetTab;
	origin: string;
	step: Step;
}

export interface SnapshotOutcome {
	tab: TargetTab;
	snapshot: Snapshot;
}

export interface ActOutcome {
	tab: TargetTab;
	/** What each step that ran did. */
	steps: StepResult[];
	/** The user said no to the step after the last one that ran. */
	declined?: { verb: string; target: string };
	/** A step failed: the steps after it did not run. */
	error?: string;
	/** The page went to another address; where. */
	wentTo?: string;
	/** Browser control is off where it went: why (no snapshot then). */
	stoppedThere?: string;
	snapshot?: Snapshot;
}

/** `<member>:<id>` as this browser's own `<id>`; another member's refused. */
export function localTab(
	tab: string | undefined,
	ownMember: string | undefined,
): string | undefined {
	if (tab === undefined) return undefined;
	const colon = tab.indexOf(":");
	if (colon < 0) return tab;
	if (ownMember !== undefined && tab.slice(0, colon) === ownMember)
		return tab.slice(colon + 1);
	throw new ControlError(OTHER_MEMBER);
}

const hostOf = (url: string) => {
	try {
		return new URL(url).host;
	} catch {
		return url;
	}
};

const originOf = (url: string) => {
	try {
		return new URL(url).origin;
	} catch {
		return "null";
	}
};

const pageOf = (tabId: number, documentId: string | undefined): PageTarget =>
	documentId === undefined ? { tabId } : { tabId, documentId };

/** Page keys remembered at most (the oldest go first). */
const MAX_PAGES = 500;

export class BrowserControl {
	readonly #deps: ControlDeps;
	/** Page key → its tab and document. */
	readonly #pages = new Map<string, PageTarget>();
	/** Tabs with a question open. */
	readonly #asking = new Set<number>();

	constructor(deps: ControlDeps) {
		this.#deps = deps;
	}

	/** Steps 2-4: may browser control work on the page in `tab`; how does it ask there. */
	async check(
		tab: TargetTab,
	): Promise<{ origin: string; ask: "risky" | "every" }> {
		const deps = this.#deps;
		if (deps.policyOff()) throw new ControlError(POLICY_OFF);
		const blocked = blockedReason(tab.url, deps.blocked());
		if (blocked) throw new ControlError(blocked);
		const origin = originOf(tab.url);
		const sites = await deps.sites();
		if (!controlOn(sites, origin))
			throw new ControlError(
				`Browser control is off on ${hostOf(tab.url)}. Ask the user to turn it on for this site in the tab-mcp ${PANEL}.`,
			);
		if (!(await deps.granted(origin)))
			throw new ControlError(
				`tab-mcp no longer has access to ${hostOf(tab.url)}, so browser control is off there. Ask the user to turn it on again in the tab-mcp ${PANEL}.`,
			);
		return { origin, ask: sites[origin]?.ask ?? "risky" };
	}

	#remember(key: string, target: PageTarget): void {
		this.#pages.delete(key);
		this.#pages.set(key, target);
		while (this.#pages.size > MAX_PAGES) {
			const oldest = this.#pages.keys().next().value;
			if (oldest === undefined) break;
			this.#pages.delete(oldest);
		}
	}

	/** Step 1: the tab and document of a call, from its references or `tab`. */
	async #target(
		refs: string[],
		tab: string | undefined,
	): Promise<{ tab: TargetTab; page?: PageTarget; key?: string }> {
		const deps = this.#deps;
		const keys = new Set<string>();
		for (const ref of refs) {
			const match = REF_PATTERN.exec(ref);
			if (!match)
				throw new ControlError(
					`Not a ref from browser_snapshot: ${JSON.stringify(ref.slice(0, 40))}.`,
				);
			keys.add(match[1] as string);
		}
		if (keys.size > 1)
			throw new ControlError(
				"The refs are from different pages. One call acts on one page; call again for the other.",
			);
		const named = localTab(tab, deps.ownMember());
		const [key] = keys;
		if (key === undefined) return { tab: await deps.forCall(named) };
		const page = this.#pages.get(key);
		if (!page) throw new ControlError(OTHER_PAGE);
		if (named !== undefined) {
			const asked = await deps.forCall(named);
			if (asked.id !== page.tabId)
				throw new ControlError(
					"The ref is from another tab than the one tab names. Leave tab out, or call browser_snapshot in that tab.",
				);
		}
		const found = await deps.getTab(page.tabId);
		if (!found) throw new ControlError(PAGE_CHANGED);
		return { tab: found, page, key };
	}

	/** The outline of the page in the tab (or of one element). */
	async snapshot(options: {
		tab?: string;
		ref?: string;
	}): Promise<SnapshotOutcome> {
		const refs = options.ref === undefined ? [] : [options.ref];
		const { tab, page } = await this.#target(refs, options.tab);
		if (this.#asking.has(tab.id)) throw new ControlError(BEING_ASKED);
		await this.check(tab);
		const ran = await this.#deps.snapshot(
			page ?? { tabId: tab.id },
			options.ref,
		);
		this.#remember(ran.result.key, pageOf(tab.id, ran.documentId));
		return { tab, snapshot: ran.result };
	}

	/**
	 * Run `steps` in one page, in order, asking where a step is risky;
	 * `snapshot`: end with the page's outline.
	 */
	async act(
		options: { tab?: string; steps: Step[]; snapshot?: boolean },
		signal: AbortSignal,
	): Promise<ActOutcome> {
		const deps = this.#deps;
		if (options.steps.length === 0) throw new ControlError("No steps to do.");
		const refs = options.steps.flatMap((step) =>
			"ref" in step && step.ref !== undefined ? [step.ref] : [],
		);
		let { tab, page, key } = await this.#target(refs, options.tab);
		if (this.#asking.has(tab.id)) throw new ControlError(BEING_ASKED);
		const outcome: ActOutcome = { tab, steps: [] };
		let pending = options.steps;
		let allowed: RunRequest["allowed"];
		for (;;) {
			signal.throwIfAborted();
			const { origin, ask } = await this.check(tab);
			const request: RunRequest = {
				...(key === undefined ? {} : { key }),
				origin,
				href: tab.url,
				ask,
				steps: pending,
				...(allowed ? { allowed } : {}),
				...(options.snapshot ? { snapshot: {} } : {}),
			};
			let ran: Ran<RunResult>;
			try {
				ran = await deps.run(page ?? { tabId: tab.id }, request);
			} catch (error) {
				// The document went away under the run: a navigation.
				const now = await deps.getTab(tab.id);
				if (now && now.url !== tab.url) {
					outcome.steps.push({ notes: [], left: true });
					return this.#after(outcome, tab.id, signal, options.snapshot);
				}
				throw error;
			}
			const result = ran.result;
			key = result.key;
			page = pageOf(tab.id, ran.documentId ?? page?.documentId);
			this.#remember(result.key, page);
			outcome.steps.push(...result.steps);
			if (result.error) {
				outcome.error = result.error.message;
				return outcome;
			}
			if (result.ask) {
				const index = result.ask.index;
				const step = pending[index] as Step;
				const { token: _, index: __, ...question } = result.ask;
				this.#asking.add(tab.id);
				let yes: boolean;
				try {
					yes = await deps.ask({ ...question, tab, origin, step }, signal);
				} finally {
					this.#asking.delete(tab.id);
				}
				if (!yes) {
					outcome.declined = {
						verb: result.ask.verb,
						target: result.ask.target,
					};
					return outcome;
				}
				// The same document, the same element, or nothing: steps 2-5
				// and the risk check run again in the next round.
				const now = await deps.getTab(tab.id);
				if (!now) throw new ControlError(PAGE_CHANGED);
				tab = now;
				outcome.tab = now;
				pending = pending.slice(index);
				allowed = { index: 0, token: result.ask.token };
				continue;
			}
			if (result.steps.at(-1)?.left)
				return this.#after(outcome, tab.id, signal, options.snapshot);
			if (result.moved !== undefined) {
				const now = await deps.getTab(tab.id);
				if (!now) throw new ControlError(PAGE_CHANGED);
				return this.#snapshotThere(outcome, now, options.snapshot);
			}
			if (result.snapshot) outcome.snapshot = result.snapshot;
			return outcome;
		}
	}

	/** After a navigation: wait for the page, then its snapshot if browser control is on there. */
	async #after(
		outcome: ActOutcome,
		tabId: number,
		signal: AbortSignal,
		snapshot: boolean | undefined,
	): Promise<ActOutcome> {
		await this.#deps.waitForLoad(tabId, signal);
		const now = await this.#deps.getTab(tabId);
		if (!now) throw new ControlError("The tab was closed.");
		return this.#snapshotThere(outcome, now, snapshot);
	}

	async #snapshotThere(
		outcome: ActOutcome,
		tab: TargetTab,
		snapshot: boolean | undefined,
	): Promise<ActOutcome> {
		outcome.tab = tab;
		outcome.wentTo = tab.url;
		try {
			await this.check(tab);
		} catch (error) {
			if (!(error instanceof ControlError)) throw error;
			outcome.stoppedThere = error.message;
			return outcome;
		}
		if (snapshot) {
			const ran = await this.#deps.snapshot({ tabId: tab.id }, undefined);
			this.#remember(ran.result.key, pageOf(tab.id, ran.documentId));
			outcome.snapshot = ran.result;
		}
		return outcome;
	}
}
