/**
 * Browser control's gate in the worker (iteration 57, "What every call
 * checks, in order"): which tab and document a call acts on, whether
 * browser control may work there and at which level (iteration 61: a call
 * on a site below the level it needs asks the user first, once per call),
 * the question for a risky step, and the run in the page (`control.js`,
 * `control/engine.ts`). The `browser_*` tools (`control-tools.ts`) call
 * `snapshot`, `act` and `inTab`.
 *
 * One `act` runs up to 16 steps and may end with a snapshot, so an AI
 * app's several actions cost one call; a step that asks stops the run
 * there, and after an Allow it runs and the batch ends (decision 5); at
 * level 3 ("with your OK") one question covers the batch. The
 * calls on one tab run one after the other, and a call that comes while
 * the user is asked about one, or waits then, is refused. Snapshots go through the same
 * run: the page refuses when its address is not the one checked here, and
 * the address it moved to is checked before anything more is read or done.
 */

import type { RelayClient } from "@ractive-ch/tab-mcp-client";
import { PANEL } from "../browser.ts";
import { checkoutPage, originOf } from "../control/address.ts";
import { type BlockedContext, blockedReason } from "../control/blocked.ts";
import {
	askOf,
	gate,
	type Level,
	levelOf,
	type Need,
} from "../control/consent.ts";
import {
	frameNameOf,
	hasUnnamedFrames,
	nameFrames,
} from "../control/frame-path.ts";
import {
	ACT_BUDGET_MS,
	type AskAnswer,
	type AskMode,
	cutText,
	isNamed,
	isPoint,
	MAX_STEPS,
	PAGE_KEY_PATTERN,
	type Point,
	pointName,
	REF_PATTERN,
	type RunRequest,
	type RunResult,
	type Snapshot,
	type SnapshotOptions,
	STOPPED,
	type Step,
	type StepResult,
	TIME_UP,
} from "../control/protocol.ts";
import { glowAfterMs } from "../sidepanel/glow.ts";
import type { FrameView, TargetTab } from "../tabs.ts";
import { documentIsGone } from "./browser-errors.ts";
import { type FrameAt, type FrameSeen, frameTab } from "./control-frames.ts";
import type { ControlSites } from "./control-sites.ts";
import { NEVER_ASK_OFF, type NeverAskNow } from "./never-ask.ts";

/** An answer for the AI app: the call did nothing (more). */
export class ControlError extends Error {}

export const OTHER_MEMBER =
	"This tab is in another of the user's browsers, and this relay cannot send the call there. Call use_tab with this tab, then call again without tab.";
export const OTHER_PAGE =
	"This page key is not a page of this browser (another browser's, a closed tab's, or from before a restart). Call browser_snapshot there, or use_tab first.";
export const NEEDS_PAGE =
	"A ref needs its page key: give page from the snapshot's first line.";
/** An element by role and name is looked for in the page the snapshot was of (phase 1 of finding 1, iteration 59). */
export const NAMED_NEEDS_PAGE =
	"A role and name needs the page key too: give page from the snapshot's first line.";
/** A point is in the viewport of the page the AI app saw (iteration 59, PR 7). */
export const POINT_NEEDS_PAGE =
	"A point needs the page key too: give page from browser_snapshot's first line, so the point is in the page you saw.";
export const PAGE_CHANGED =
	"The page changed since the snapshot. Call browser_snapshot again.";
/** A page key this browser does not know, with the outline of the tab the call went to instead (iteration 59, finding 2). */
export const UNKNOWN_PAGE =
	"This page key is not a page of this browser now (another browser's, a closed tab's, or from before a restart), so nothing was done; the page in the tab is below as it is now, with its page key and references.";
/** The document the page key names is gone from its tab (Chrome), with the outline of the one there now. */
export const DOCUMENT_GONE =
	"The page changed since the snapshot (it reloaded or went to another page), so nothing more was done; the page as it is now is below, with its new page key and references.";
export const BEING_ASKED =
	"The user is being asked about a step in this tab; wait for the answer.";
export const POLICY_OFF =
	"Browser control is turned off in this browser by its administrator.";
export const KEEPS_MOVING =
	"The page keeps changing its address, so nothing more was done. Call browser_snapshot again.";
export const KEY_CLASH =
	"This page's references clash with another page's. Reload the page, then call browser_snapshot again.";
export const TAB_CLOSED = "The tab was closed.";
/** The frame a page key is of is no longer in its tab's page. */
export const FRAME_GONE =
	"The frame this page key is of is no longer in the page, or tab-mcp has no access to its site any more. Call browser_snapshot of the tab again.";
/** After a step in a frame: the frame went, or the page around it. */
export const FRAME_LEFT =
	"The frame the steps ran in is gone from the page. Call browser_snapshot of the tab to see it.";
/** `ref` is of a frame's own snapshot, which its page key names. */
export const FRAME_WITH_REF =
	"Give frame without ref: a reference in a frame goes with that frame's own page key.";
/** A point for a frame whose place in the tab is not known (turned, or in a page without access). */
export const FRAME_PLACE_UNKNOWN =
	"Where this frame is in the tab's viewport is not known (it is drawn turned, say), so it takes no points; use references. Nothing was done.";
/** Something of the page around the frame is over it at a point, or it is scrolled out of sight there. */
export const FRAME_COVERED =
	"The page does not show this frame at that point: something is over it, or it is scrolled out of sight. Nothing was done. Call browser_screenshot to see the page.";
/** A page around the frame has scrolled since the last screenshot (`control/view.ts`). */
export const FRAME_SCROLLED =
	"The page around this frame has scrolled since the last screenshot, so something else may be at that point now. Nothing was done. Call browser_screenshot and take the point from the new picture.";
/** A tab's frames did not answer in time (`FRAMES_DEADLINE_MS`). */
export const FRAMES_SILENT =
	"The page's frames did not answer in time, so the call ended there. One may show a dialog (alert, confirm) that the user has to close, or the tab is frozen in the background. Call browser_snapshot to see the page.";
/** The page around the frame went to another address since it was checked. */
export const AROUND_MOVED =
	"The page around this frame went to another address meanwhile, so nothing was done. Call browser_snapshot of the tab again.";
/** `frame` names no frame the extension can read. */
export const noFrame = (path: string) =>
	`No frame ${JSON.stringify(frameNameOf(path))} that tab-mcp can read is in the page now. Give a name as the outline of the tab has it; if it does, tab-mcp has no access to that frame's site: the user can give it access to all sites in the tab-mcp ${PANEL}, Settings.`;
/** A run the page did not answer within its deadline (`RUN_MARGIN_MS`). */
export const NO_ANSWER =
	"The page did not answer in time, so the worker stopped waiting; steps may have run. It may show a dialog (alert, confirm) that the user has to close, or the tab is frozen in the background. Call browser_snapshot to see the page.";
/** Browser control switched off for the site (the panel, the policy, its access gone) while a call ran there. */
export const SWITCHED_OFF =
	"Browser control was switched off on this site while the call ran, so nothing more was done.";

export { NEVER_ASK_OFF };

/** What a level lets AI apps do, as the answers say it. */
const doing = (need: Need) => (need === 2 ? "read" : "click and type");

/**
 * A call on a site below the level it needs, where nobody can be asked
 * (no AI app through the relay, or a read after a navigation): what the
 * user can do (iteration 61).
 */
export const belowLevel = (host: string, need: Need) =>
	`AI apps may not ${doing(need)} on ${host}. Ask the user to allow it in the tab-mcp ${PANEL} (“${need === 2 ? "Also read the page" : "Also click and type"}”).`;

/**
 * The user said no to the site's question, or did not answer it in time
 * (`unanswered`); at level 2 a call that wanted to click and type is told
 * what still works.
 */
export function declinedLevel(
	host: string,
	need: Need,
	level: Level,
	unanswered: boolean,
): string {
	const asked = unanswered
		? `The user was asked whether AI apps may ${doing(need)} on ${host} and did not answer in time`
		: `The user did not allow AI apps to ${doing(need)} on ${host}`;
	const still =
		need === 3 && level >= 2
			? " AI apps may still read its pages (browser_snapshot, browser_screenshot)."
			: "";
	return `${asked}, so nothing was done.${still}`;
}

/**
 * A step that a hard rule refuses whatever the user says, on a site whose
 * pages the AI app may not read: refused before the user is asked, so
 * nobody raises a site for it. It names every such rule and neither the
 * step nor the one that held, which would say what is on the page.
 */
export const NEVER_DONE =
	"tab-mcp does not do this, whatever the user allows: it never types or chooses in password and card fields, chooses files, puts what is in such a field into an address, or works in a frame that shows a sign-in, account settings or password manager page. The user has to do that themselves. The user was not asked, and nothing was done.";

/** A step whose page fired `beforeunload` and stayed (a download, a cancelled navigation). */
export const STAYED =
	"It started to go to another page, but the page stayed (a download, or a navigation that was cancelled).";
/** The batch after such a step. */
export const STAYED_END =
	"The steps after it were not done: they were planned for a page that might have gone. Call again for them.";

/** A run with steps may take its budget and this much more before the worker stops waiting. */
export const RUN_MARGIN_MS = 10_000;
/** A run without steps (a snapshot) may take this long. */
export const READ_DEADLINE_MS = 10_000;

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
	/** "Never ask (YOLO)" (`never-ask.ts`); without it, it is off. */
	neverAsk?: NeverAskNow;
	/** The AI app's call `call` got something without the question it would have asked: "Never ask" is on. */
	unasked?(call: AbortSignal): void;
	/**
	 * Call the engine in the tab's top document (put in first if missing);
	 * `signal`: the worker no longer waits for it, so nothing more is sent.
	 */
	run(
		target: PageTarget,
		request: RunRequest,
		signal?: AbortSignal,
	): Promise<Ran<RunResult>>;
	/**
	 * Ask the user about a risky step; true: allowed once; `"unanswered"`:
	 * not answered in time (not the user's no).
	 */
	ask(
		question: ControlQuestion,
		signal: AbortSignal,
	): Promise<boolean | "unanswered">;
	/**
	 * Wait until the page in the tab can be read after a navigation (or a
	 * step whose page may be leaving); `from`: the page key of the document
	 * the step ran in, which does not count as the new one.
	 */
	waitForLoad(tabId: number, signal: AbortSignal, from?: string): Promise<void>;
	/**
	 * Watch for tabs that `openerTabId` opens (a link with
	 * `target="_blank"`); the function returned stops and says which.
	 */
	watchOpened?(openerTabId: number): () => Promise<WatchedTab[]>;
	/**
	 * Open `url` in a new tab next to `openerTabId`, not in front: a link
	 * to another tab whose click the browser did not follow (Firefox's
	 * pop-up blocker).
	 */
	openTab?(url: string, openerTabId: number): Promise<OpenedTab | undefined>;
	/** The names of the WebMCP tools the page in the tab offers; undefined: not known. */
	pageTools?(tab: TargetTab): Promise<string[] | undefined>;
	/**
	 * Take the page's frame away in the tab (`frame.ts`): the hold after
	 * the last call ended; `stop`: Stop in another tab of its site, so the
	 * page's batch ends too.
	 */
	hideFrame?(tabId: number, stop?: boolean): Promise<void>;
	/**
	 * End the run `run` in the tab's page, if it is still going (the AI app
	 * cancelled its call, or the page did not answer in time); later runs go on.
	 */
	cancelRun?(tabId: number, run: string, frameId?: number): Promise<void>;
	/** The documents in the tab the extension may read (`control-frames.ts`); without it, no call works in a frame. */
	frames?(tabId: number): Promise<FrameSeen[]>;
	/** Whether the tab shows the frame `tab` names at each of `points`, in the tab's viewport; without it, a frame takes no points. */
	frameShownAt?(tab: TargetTab, points: readonly Point[]): Promise<FrameAt>;
	/**
	 * Whether the document `page` names is gone from its tab (Chrome, which
	 * names documents); undefined: not known (Firefox).
	 */
	documentGone?(page: PageTarget): Promise<boolean | undefined>;
	/** The user pressed Stop in a page of `origin`: browser control goes off there. */
	switchOff?(origin: string): Promise<void>;
	/**
	 * Ask the user to let AI apps do more on a site (iteration 61, "ask on
	 * a new site"): once, for the site from now on, or not. Without it,
	 * a call below its site's level is refused.
	 */
	askSite?(question: SiteQuestion, signal: AbortSignal): Promise<SiteAnswer>;
	/** A call began or ended its turn in a tab, or its frame went (`working` changed): the panel's dock follows. */
	working?(): void;
}

/** A call running in a tab, as the panel's dock shows it (iteration 61). */
export interface Working {
	tabId: number;
	/** Its AI app's name, if the call named one. */
	app?: string;
	origin: string;
}

/** The question of a call on a site below the level it needs (iteration 61). */
export interface SiteQuestion {
	tab: TargetTab;
	origin: string;
	/** The level the call needs. */
	need: Need;
	/** The site's level now. */
	level: Level;
	/** The tool that asks. */
	tool: SiteTool;
	/** The AI app that called. */
	client?: RelayClient;
	/** The signal the tool was called with: the AI app's call ("Recent activity" knows it by it). */
	call: AbortSignal;
	/**
	 * For `browser_act`, where the page could be read: its steps as level
	 * 3's question shows them. The answer allows them too.
	 */
	steps?: AskedSteps;
}

/** What a question shows of a step, or of a batch's steps. */
export type AskedSteps = Omit<AskAnswer, "token" | "index"> &
	Pick<ControlQuestion, "said">;

/** What the page says of a call's steps before the user is asked about its site. */
type Described =
	/** The question's steps, and the token that allows them in the page. */
	| { steps: AskedSteps; token: string }
	/** A hard rule refuses one of them, whatever the user says: why; `focus`: for where the focus is. */
	| { refused: string; focus: boolean }
	/** Not known (a stale reference, only waits, no answer): the site's question alone. */
	| undefined;

export type SiteTool =
	"browser_snapshot" | "browser_act" | "browser_screenshot";

/**
 * The user's answer to a `SiteQuestion`: this call only (`release`, run
 * at the call's end: the site's access the answer asked the browser for
 * goes back), the site moved up to the level asked for, or no.
 */
export type SiteAnswer =
	| { answer: "once"; release?: () => Promise<void> }
	| { answer: "site" }
	| { answer: "deny" | "unanswered" };

/** Who may be asked to let a call do more on its site: the call's first check only. */
export interface Asker {
	tool: SiteTool;
	client?: RelayClient;
	call: AbortSignal;
}

/** A call in its turn in a tab: what it may ask, what the user allowed for it alone. */
interface Turn {
	/** Until the call's first check. */
	asker?: Asker;
	/** The AI app's call: its cancel ends what the turn waits for. */
	call?: AbortSignal;
	/** The level it needs at every check. */
	need: Need;
	/** Allowed for this call only: origin → the level and when. */
	once: Map<string, { level: Level; since: number }>;
	/** Run when the call ends (`SiteAnswer.release`). */
	releases: (() => Promise<void>)[];
}

/** A tab a call's step opened. */
export interface OpenedTab {
	tab: number;
	/** Its address, where the browser tells it. */
	url?: string;
	/**
	 * The browser opened it (Chrome) where the worker would not have:
	 * `OPENS_CHANGED`, or why browser control does not work there.
	 */
	unchecked?: string;
}

/** A tab opened from the call's tab, with the address it was opened with (Chrome's `pendingUrl`). */
export interface WatchedTab extends OpenedTab {
	created?: string;
}

/** The document a call goes to: the tab, its frame if not the top one, and in Chrome the document's id. */
export interface PageTarget {
	tabId: number;
	frameId?: number;
	documentId?: string;
}

/** An engine's answer and the document it came from (Chrome). */
export interface Ran<T> {
	result: T;
	documentId?: string;
}

/** A question for the user about one step (or, with `steps`, the batch from it). */
export interface ControlQuestion extends Omit<AskAnswer, "token" | "index"> {
	tab: TargetTab;
	origin: string;
	step: Step;
	/** The AI app that called (`act`'s `client`). */
	client?: RelayClient;
	/**
	 * The AI app's own words for each step's element from the asked one on
	 * (`act`'s `element`): the first is the asked step's.
	 */
	said: (string | undefined)[];
	/** The signal `act` was called with: the AI app's call ("Recent activity" knows it by it). */
	call: AbortSignal;
}

export interface SnapshotOutcome {
	tab: TargetTab;
	snapshot: Snapshot;
	/**
	 * The page key or reference asked for no longer names what it did:
	 * why, and `snapshot` is the page (or the element) as it is now.
	 */
	stale?: string;
}

export interface ActOutcome {
	tab: TargetTab;
	/** The origin of the page the call started on (what "Recent activity" names). */
	origin?: string;
	/** With `error`: the step that failed, counted in the call's steps from 0. */
	failed?: number;
	/** The page key of the document the last run answered from (a new page's: `snapshot`'s). */
	key?: string;
	/** What each step that ran did. */
	steps: StepResult[];
	/**
	 * The user said no to the step after the last one that ran (`unanswered`:
	 * did not answer in time); `step`: its index in the call's steps.
	 */
	declined?: { verb: string; step: number; unanswered?: true };
	/**
	 * The page unloaded (or reloaded) while these steps of the call ran, so
	 * the run's answer was lost: which of them ran is not known (indices in
	 * the call's steps, from and to).
	 */
	lost?: { from: number; to: number };
	/** A step failed: the steps after it did not run. */
	error?: string;
	/**
	 * With `error`: the page key or a reference was stale, and `snapshot` is
	 * the page as it is now (`page`) or the element (`element`).
	 */
	stale?: "page" | "element";
	/** The batch ended early though nothing failed: why (the steps after it did not run). */
	ended?: string;
	/** The page went to another address; where. */
	wentTo?: string;
	/** Browser control is off where it went: why (nothing more ran, no snapshot). */
	stoppedThere?: string;
	snapshot?: Snapshot;
	/** With `changes`: what changed in the page ("Nothing changed." when nothing did). */
	changes?: string;
	/** Too many to list: `changes` is the part they are in, or the first of them (`RunResult`). */
	changesAs?: "part" | "cut";
	/** With `changes`: too many to list, so `snapshot` instead. */
	tooManyChanges?: boolean;
	/** Tabs the steps opened. */
	opened?: OpenedTab[];
	/**
	 * Links to another tab that the browser did not open and the worker
	 * would not (Firefox): the address, and why.
	 */
	notOpened?: { url: string; why: string }[];
	/**
	 * The page's own WebMCP tools changed during the batch (a sign-in that
	 * adds some): the tools it offers now, and those it no longer offers.
	 */
	tools?: { now: string[]; gone: string[] };
}

/** What `act` is asked to do. */
export interface ActOptions {
	tab?: string;
	page?: string;
	steps: Step[];
	/** The answer says what changed, or has the outline of a new page. */
	changes?: boolean;
	/** The AI app's name, for the page's frame. */
	app?: string;
	/** The AI app that called, for its questions. */
	client?: RelayClient;
	/** The AI app's own words for a step's element (its `element`), for its questions. */
	element?: (step: Step) => string | undefined;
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

/** The document in `tab` (its frame, where a call works in one) as a run's target. */
const pageOf = (
	tab: TargetTab,
	documentId = tab.frame?.documentId,
): PageTarget => ({
	tabId: tab.id,
	...(tab.frame === undefined ? {} : { frameId: tab.frame.id }),
	...(documentId === undefined ? {} : { documentId }),
});

/** The address of the page the tab shows: the top one, where a call works in a frame. */
const topUrl = (tab: TargetTab): string => tab.frame?.around[0] ?? tab.url;

/** The sites a call in `tab` works on: the page's, and before it the page's a frame is in. */
const sitesOf = (tab: TargetTab): string[] => [
	...new Set([originOf(topUrl(tab)), originOf(tab.url)]),
];

/** The points in `steps`, in the tab's viewport as the AI app gives them (a screenshot's). */
const pointsOf = (steps: readonly Step[]): Point[] =>
	steps.flatMap((step) => [
		...("ref" in step && isPoint(step.ref) ? [step.ref] : []),
		...("to" in step && isPoint(step.to) ? [step.to] : []),
	]);

/** `steps` with their points in the viewport of the frame the call works in. */
function inFrame(steps: readonly Step[], { box }: FrameView): Step[] {
	const point = ({ x, y }: Point): Point => {
		if (box === undefined) throw new ControlError(FRAME_PLACE_UNKNOWN);
		if (
			x < box.x ||
			y < box.y ||
			x >= box.x + box.width ||
			y >= box.y + box.height
		)
			throw new ControlError(
				`The point ${pointName({ x, y })} is outside the frame this page key is of, which is at ${pointName({ x: box.x, y: box.y })} to ${pointName({ x: box.x + box.width, y: box.y + box.height })} in the tab's viewport; nothing was done. For what is around it, give the page key of browser_snapshot without frame.`,
			);
		return {
			x: (x - box.x) / box.scaleX,
			y: (y - box.y) / box.scaleY,
			inTab: { x, y },
		};
	};
	return steps.map((step) => {
		let now = step;
		if ("ref" in now && isPoint(now.ref))
			now = { ...now, ref: point(now.ref) } as Step;
		if ("to" in now && isPoint(now.to)) now = { ...now, to: point(now.to) };
		return now;
	});
}

/** `work`'s value, or its end with `ends` or after `ms` (`late`). */
async function withDeadline<T>(
	work: Promise<T>,
	ms: number,
	ends: AbortSignal,
	late = NO_ANSWER,
): Promise<T> {
	const { promise, reject } = Promise.withResolvers<never>();
	const onEnd = () => reject(ends.reason);
	ends.addEventListener("abort", onEnd, { once: true });
	const timer = setTimeout(() => reject(new ControlError(late)), ms);
	try {
		return await Promise.race([work, promise]);
	} finally {
		clearTimeout(timer);
		ends.removeEventListener("abort", onEnd);
	}
}

/** What a call goes to: the tab, and with a page key its document. */
interface CallTarget {
	tab: TargetTab;
	page?: PageTarget;
	key?: string;
}

/** Page keys remembered at most (the oldest go first). */
const MAX_PAGES = 500;
/** Address moves in a row with no step done before a call gives up. */
const MAX_MOVES = 3;
/** After a click on a link to another tab: how long the browser has to open it. */
const OPEN_WAIT_MS = 300;
/** A tab's frames, or what is over one, are looked up for this long: a page behind a dialog does not answer. */
const FRAMES_DEADLINE_MS = 5_000;
/** For the sites of an outline's frames, which it can do without, this long. */
const NAMES_DEADLINE_MS = 1_000;
/** After a step in a frame that went to another page: looked at this often, */
const FRAME_POLL_MS = 100;
/** at most this long, */
const FRAME_LOAD_MS = 10_000;
/** and a frame that is not there, or stayed, is waited for this long. */
const FRAME_STAYS_MS = 1_500;
/** The page's frame stays this long after the last call in its tab, as the switch's glow does. */
export const FRAME_HOLD_MS = glowAfterMs;
/** Why the worker did not open a link whose address the page changed during the click. */
export const OPENS_CHANGED =
	"The page changed the link's address when it was clicked, after the check; browser control did not open its tab.";
/** The worker could not open it (its tab is closed meanwhile, say). */
export const OPENS_FAILED = "The browser did not open it.";

export class BrowserControl {
	readonly #deps: ControlDeps;
	/** Page key → its tab and document. */
	readonly #pages = new Map<string, PageTarget>();
	/** Tabs with a question open. */
	readonly #asking = new Set<number>();
	/** By tab: refuses the calls queued there, whose turn has not come. */
	readonly #queued = new Map<number, Set<() => void>>();
	/** Per tab, the end of the calls queued there. */
	readonly #queues = new Map<number, Promise<unknown>>();
	/**
	 * Per tab, the next ref number a new document starts at: a ref from an
	 * earlier page of the tab, given with the new page's key, names nothing.
	 * Starts again at 1 when the worker restarts.
	 */
	readonly #nextRef = new Map<number, number>();
	/** Per tab, the call running there: its AI app (the page's frame names it), its Stop, its site. */
	readonly #running = new Map<
		number,
		{
			app: string | undefined;
			stop: AbortController;
			origin: string;
			/** The site of the frame it works in, where it does. */
			inner: string | undefined;
			/** It passed a check under "Never ask": it ends when that goes off. */
			neverAsk?: true;
		}
	>();
	/** Per tab, the timer that takes the frame away after the last call. */
	readonly #hides = new Map<number, ReturnType<typeof setTimeout>>();
	/** Tabs whose page may show the frame, its site and AI app: a call named its AI app there, and it has not been taken away. */
	readonly #framed = new Map<
		number,
		{ origin: string; inner: string | undefined; app: string; neverAsk?: true }
	>();
	/** Per tab, the call in its turn there: its asker and what was allowed for it alone. */
	readonly #turns = new Map<number, Turn>();

	constructor(deps: ControlDeps) {
		this.#deps = deps;
	}

	/**
	 * Steps 2-4: may browser control work on the page in `tab`, and at
	 * which level. The call in the tab's turn needs its level (reading 2,
	 * clicking and typing 3; without a call, 2); below it, its first check
	 * asks the user (`askSite`), and later ones are refused: a call that
	 * moved to another site does not ask there. `only` overrides the turn's
	 * need for a check that only reads (a snapshot after or instead of the
	 * steps: review of PR 348). `describe`: what the page says of the call's
	 * steps, for the question to show them; then the answer allows them too
	 * (`allowed`: the page's token). What it finds goes to the user only,
	 * never to the AI app before the answer.
	 */
	async check(
		tab: TargetTab,
		only?: Need,
		describe?: (origin: string) => Promise<Described>,
	): Promise<{
		origin: string;
		ask: AskMode;
		since: number;
		neverAsk?: true;
		inCheckout?: true;
		path?: string;
		allowed?: string;
	}> {
		const deps = this.#deps;
		const turn = this.#turns.get(tab.id);
		const asker = turn?.asker;
		if (turn) delete turn.asker;
		if (deps.policyOff()) throw new ControlError(POLICY_OFF);
		// In a frame: the rules of every page it is in hold too.
		const around = tab.frame?.around ?? [];
		for (const url of [...around, tab.url]) {
			const blocked = blockedReason(url, deps.blocked());
			if (blocked) throw new ControlError(blocked);
		}
		const need = only ?? turn?.need ?? 2;
		const stores = await deps.sites();
		/**
		 * The page's site, and for a frame the tab's: what is allowed is the
		 * lower of the two, as the frame is shown and used as part of the page.
		 */
		const sites = sitesOf(tab).map((origin) => {
			const site = stores[origin];
			const once = turn?.once.get(origin);
			const stored = levelOf(site?.ask);
			const allowedOnce = once !== undefined && once.level > stored;
			return {
				origin,
				level: Math.max(stored, once?.level ?? 1) as Level,
				since: allowedOnce ? once.since : (site?.since ?? 0),
			};
		});
		// "Never ask": no question whatever the site's level, which stays as it is.
		const neverAsk = await deps.neverAsk?.active();
		const running = this.#running.get(tab.id);
		if (neverAsk !== undefined && running) running.neverAsk = true;
		const below = sites.filter(
			({ level }) => gate(level, need, neverAsk !== undefined) === "ask",
		);
		const [first] = below;
		if (first !== undefined) {
			const { origin, level } = first;
			const host = hostOf(origin);
			if (asker === undefined || deps.askSite === undefined || !turn)
				throw new ControlError(belowLevel(host, need));
			// Without the browser's access to the site the page cannot be read yet.
			// The steps go with the last site asked about: one Allow for them.
			const found =
				describe !== undefined &&
				below.length === 1 &&
				(await deps.granted(originOf(tab.url)))
					? await describe(originOf(tab.url))
					: undefined;
			// Only where AI apps may read the page: which rule, so what is on it;
			// and that the focus is in such a field, which any AI app could
			// otherwise ask about without the user seeing it (review of PR 348).
			if (found !== undefined && "refused" in found) {
				if (level >= 2) throw new ControlError(found.refused);
				if (!found.focus) throw new ControlError(NEVER_DONE);
			}
			const described =
				found !== undefined && "steps" in found ? found : undefined;
			// The question closes with the AI app's call, and with Stop or the
			// site put lower: an Allow after that is for nothing.
			const stop = this.#running.get(tab.id)?.stop.signal;
			const ends = stop ? AbortSignal.any([asker.call, stop]) : asker.call;
			ends.throwIfAborted();
			this.#asks(tab.id);
			let answer: SiteAnswer;
			try {
				answer = await deps.askSite(
					{
						tab,
						origin,
						need,
						level,
						tool: asker.tool,
						...(asker.client === undefined ? {} : { client: asker.client }),
						call: asker.call,
						...(described === undefined ? {} : { steps: described.steps }),
					},
					ends,
				);
			} finally {
				this.#asking.delete(tab.id);
			}
			if (stop?.aborted) {
				if (answer.answer === "once") void answer.release?.().catch(() => {});
				throw stop.reason;
			}
			if (answer.answer === "deny" || answer.answer === "unanswered")
				throw new ControlError(
					declinedLevel(host, need, level, answer.answer === "unanswered"),
				);
			if (answer.answer === "once") {
				turn.once.set(origin, { level: need, since: Date.now() });
				if (answer.release) turn.releases.push(answer.release);
			}
			// The site (or the call) at its new level: checked again; a frame's
			// other site is asked about next.
			if (below.length > 1) {
				turn.asker = asker;
				return this.check(tab, only, describe);
			}
			return {
				...(await this.check(tab, only)),
				...(described === undefined ? {} : { allowed: described.token }),
			};
		}
		const level = Math.min(...sites.map((site) => site.level)) as Level;
		if (asker !== undefined && gate(level, need, false) === "ask")
			deps.unasked?.(asker.call);
		for (const { origin } of sites)
			if (!(await deps.granted(origin)))
				throw new ControlError(
					`tab-mcp no longer has access to ${hostOf(origin)}, so browser control is off there. Ask the user to turn it on again in the tab-mcp ${PANEL}.`,
				);
		const since = Math.max(...sites.map((site) => site.since));
		return {
			origin: originOf(tab.url),
			...(around.some((url) => checkoutPage(url))
				? { inCheckout: true as const }
				: {}),
			...(tab.frame === undefined ? {} : { path: tab.frame.path }),
			// Level 1 under "Never ask" has none: the least there is.
			ask: level === 1 ? "read" : askOf(level),
			// Turned on after Stop in the page: the user wants it to work again.
			since: Math.max(since, neverAsk ?? 0),
			...(neverAsk === undefined ? {} : { neverAsk: true as const }),
		};
	}

	/** Remember which tab and document `key` is; a key known for another page is refused. */
	#remember(key: string, target: PageTarget): void {
		const known = this.#pages.get(key);
		if (
			known &&
			(known.tabId !== target.tabId ||
				known.frameId !== target.frameId ||
				(known.documentId !== undefined &&
					target.documentId !== undefined &&
					known.documentId !== target.documentId))
		)
			throw new ControlError(KEY_CLASH);
		this.#pages.delete(key);
		this.#pages.set(key, target);
		while (this.#pages.size > MAX_PAGES) {
			const oldest = this.#pages.keys().next().value;
			if (oldest === undefined) break;
			this.#pages.delete(oldest);
		}
	}

	/** Step 1: the tab and document of a call, from its page key or `tab`. */
	async #target(
		key: string | undefined,
		refs: string[],
		tab: string | undefined,
	): Promise<CallTarget> {
		const deps = this.#deps;
		for (const ref of refs)
			if (!REF_PATTERN.test(ref))
				throw new ControlError(
					`Not a ref from browser_snapshot: ${JSON.stringify(cutText(ref, 40))}.`,
				);
		if (refs.length > 0 && key === undefined)
			throw new ControlError(NEEDS_PAGE);
		const named = localTab(tab, deps.ownMember());
		if (key === undefined) return { tab: await deps.forCall(named) };
		if (!PAGE_KEY_PATTERN.test(key))
			throw new ControlError(
				`Not a page key from browser_snapshot: ${JSON.stringify(cutText(key, 40))}.`,
			);
		const page = this.#pages.get(key);
		if (!page) throw new ControlError(OTHER_PAGE);
		if (named !== undefined) {
			const asked = await deps.forCall(named);
			if (asked.id !== page.tabId)
				throw new ControlError(
					"The page is in another tab than the one tab names. Leave tab out, or call browser_snapshot in that tab.",
				);
		}
		const found = await deps.getTab(page.tabId);
		if (!found) throw new ControlError(PAGE_CHANGED);
		return { tab: found, page, key };
	}

	/** The user is asked in the tab from now on: the calls queued there are refused at once, as a new one is. */
	#asks(tabId: number): void {
		this.#asking.add(tabId);
		for (const refuse of this.#queued.get(tabId) ?? []) refuse();
	}

	/**
	 * Run `work` after the calls queued on the tab before it; refused while
	 * the user is asked there (plan step 6: nothing may change a form under
	 * its question), also when the question opens while it is queued: an
	 * answer can take minutes, and the AI app would wait without a word. A
	 * refused call never runs. The tab is read again once it is this call's
	 * turn.
	 */
	async #inTurn<T>(
		tabId: number,
		app: string | undefined,
		work: (tab: TargetTab, stopped: AbortSignal) => Promise<T>,
		need: Need = 2,
		asker?: Asker,
		page?: PageTarget,
	): Promise<T> {
		if (this.#asking.has(tabId)) throw new ControlError(BEING_ASKED);
		const before = this.#queues.get(tabId) ?? Promise.resolve();
		const refused = Promise.withResolvers<never>();
		let over = false;
		const refuse = () => {
			over = true;
			refused.reject(new ControlError(BEING_ASKED));
		};
		const queued = this.#queued.get(tabId) ?? new Set();
		this.#queued.set(tabId, queued.add(refuse));
		const mine = before.then(async () => {
			queued.delete(refuse);
			if (queued.size === 0 && this.#queued.get(tabId) === queued)
				this.#queued.delete(tabId);
			// Also where the question was answered before its turn came.
			if (over) return refused.promise;
			const stop = new AbortController();
			const call = { app, stop, origin: "", inner: undefined };
			const turn: Turn = {
				need,
				once: new Map(),
				releases: [],
				...(asker === undefined ? {} : { asker, call: asker.call }),
			};
			this.#turns.set(tabId, turn);
			this.#running.set(tabId, call);
			clearTimeout(this.#hides.get(tabId));
			this.#hides.delete(tabId);
			try {
				const top = await this.#deps.getTab(tabId);
				if (!top) throw new ControlError(TAB_CLOSED);
				call.origin = originOf(top.url);
				this.#deps.working?.();
				const frameId = page?.frameId;
				const tab =
					frameId === undefined
						? top
						: await this.#frame(top, (frame) => frame.frameId === frameId);
				if (!tab) throw new ControlError(FRAME_GONE);
				this.#worksIn(tab);
				const value = await work(tab, stop.signal);
				stop.signal.throwIfAborted();
				return value;
			} finally {
				if (this.#turns.get(tabId) === turn) this.#turns.delete(tabId);
				for (const release of turn.releases) void release().catch(() => {});
				if (this.#running.get(tabId)?.stop === stop) {
					this.#running.delete(tabId);
					if (call.origin !== "") this.#deps.working?.();
				}
				// Any call's end starts the hold again, one without an AI app too.
				if (this.#framed.has(tabId) && !stop.signal.aborted)
					this.#holdFrame(tabId);
			}
		});
		const end = mine.then(
			() => undefined,
			() => undefined,
		);
		this.#queues.set(tabId, end);
		// Not when this returns: a refused call returns while the one asking runs on.
		void end.then(() => {
			if (this.#queues.get(tabId) === end) this.#queues.delete(tabId);
		});
		return Promise.race([mine, refused.promise]);
	}

	/** The call going on in the tab works in the frame `tab` names: Stop, and a site put lower, reach it from here on, a question of its too. */
	#worksIn(tab: TargetTab): void {
		const call = this.#running.get(tab.id);
		if (call && tab.frame !== undefined) call.inner = originOf(tab.url);
	}

	/** `work` on the pages of a tab, ended with the call there, Stop, or after `ms` (`FRAMES_SILENT`). */
	#look<T>(
		tabId: number,
		work: Promise<T>,
		signal?: AbortSignal,
		ms = FRAMES_DEADLINE_MS,
	): Promise<T> {
		const running = this.#running.get(tabId)?.stop.signal;
		const turn = this.#turns.get(tabId)?.call;
		const ends = [running, turn, signal].filter((one) => one !== undefined);
		return withDeadline(work, ms, AbortSignal.any(ends), FRAMES_SILENT);
	}

	/** The documents in the tab; undefined: they cannot be read. Rejects at the deadline and with the call. */
	async #frames(
		tabId: number,
		signal?: AbortSignal,
		ms?: number,
	): Promise<FrameSeen[] | undefined> {
		const read = this.#deps.frames?.(tabId).catch(() => undefined);
		return read && this.#look(tabId, read, signal, ms);
	}

	/** The frame of `top`'s page that `wanted` finds, as the tab a call works in. */
	async #frame(
		top: TargetTab,
		wanted: (frame: FrameSeen) => boolean,
	): Promise<TargetTab | undefined> {
		const frames = await this.#frames(top.id);
		return frames && frameTab(top, frames, wanted);
	}

	/** `steps` for a run in `tab`: in a frame with its own points, where the tab shows it at them. */
	async #stepsIn(tab: TargetTab, steps: readonly Step[]): Promise<Step[]> {
		if (tab.frame === undefined) return [...steps];
		const points = pointsOf(steps);
		if (points.length === 0) return [...steps];
		// Where the frame is by now: the user may have been asked meanwhile.
		const now = await this.#now(tab);
		if (!now?.frame) throw new ControlError(FRAME_GONE);
		const own = inFrame(steps, now.frame);
		const shown = this.#deps
			.frameShownAt?.(now, points)
			.catch((): FrameAt => "covered");
		if (shown === undefined) throw new ControlError(FRAME_PLACE_UNKNOWN);
		const at = await this.#look(tab.id, shown);
		if (at !== "shown")
			throw new ControlError(
				at === "scrolled" ? FRAME_SCROLLED : FRAME_COVERED,
			);
		return own;
	}

	/** `tab` as it is now, for a call in a frame the frame; undefined: gone. */
	async #now(tab: TargetTab): Promise<TargetTab | undefined> {
		const top = await this.#deps.getTab(tab.id);
		const id = tab.frame?.id;
		return top === undefined || id === undefined
			? top
			: this.#frame(top, (frame) => frame.frameId === id);
	}

	/** The frame goes `FRAME_HOLD_MS` after the last call in the tab, unless another call comes. */
	#holdFrame(tabId: number): void {
		const hide = this.#deps.hideFrame;
		if (hide === undefined) return;
		clearTimeout(this.#hides.get(tabId));
		this.#hides.set(
			tabId,
			setTimeout(() => {
				this.#hides.delete(tabId);
				if (this.#running.has(tabId)) return;
				this.#framed.delete(tabId);
				this.#deps.working?.();
				void hide(tabId).catch(() => {});
			}, FRAME_HOLD_MS),
		);
	}

	/**
	 * For the panel's dock, one per tab: the calls running now, and the runs
	 * whose frame still shows between their calls (`FRAME_HOLD_MS`), so the
	 * dock and its Stop stay as long as the frame and its Stop do.
	 */
	get working(): Working[] {
		const working = new Map<number, Working>();
		for (const [tabId, { origin, app }] of this.#framed)
			working.set(tabId, { tabId, app, origin });
		for (const [tabId, call] of this.#running)
			if (call.origin !== "" && !working.has(tabId))
				working.set(tabId, {
					tabId,
					...(call.app === undefined ? {} : { app: call.app }),
					origin: call.origin,
				});
		return [...working.values()];
	}

	/**
	 * The user pressed Stop in the frame of the page in `tabId` (a page of
	 * `origin`), or in the panel's dock (`fromPanel`): the call running there
	 * ends (`STOPPED`), and browser control goes off for the site. The calls
	 * queued after it find it off. From the panel, the page is told too: its
	 * frame goes and its run stops, as when it pressed Stop itself.
	 */
	async stop(tabId: number, origin: string, fromPanel = false): Promise<void> {
		// A call in a frame: its site too, as the user stopped what went on there.
		const inner =
			this.#running.get(tabId)?.inner ?? this.#framed.get(tabId)?.inner;
		const pressed = fromPanel ? undefined : tabId;
		this.siteOff(origin, STOPPED, pressed);
		await this.#deps.switchOff?.(origin);
		if (inner === undefined || inner === origin) return;
		this.siteOff(inner, STOPPED, pressed);
		await this.#deps.switchOff?.(inner);
	}

	/**
	 * Browser control went off for `origin` (Stop in a page, the panel's
	 * switch, its access gone): the calls running there end (`why`), and the
	 * pages of its tabs end their runs within a step and take their frames
	 * away. `pressed`: the tab whose page pressed Stop, which did both itself.
	 */
	siteOff(origin: string, why = SWITCHED_OFF, pressed?: number): void {
		const site = new Set<number>(pressed === undefined ? [] : [pressed]);
		for (const [id, call] of this.#running)
			if (call.origin === origin || call.inner === origin) site.add(id);
		for (const [id, framed] of this.#framed)
			if (framed.origin === origin || framed.inner === origin) site.add(id);
		this.#end(site, why, pressed);
	}

	/**
	 * "Never ask" went off: the calls that passed a check under it end, and
	 * their pages' runs within a step; what the AI app calls next is decided
	 * by the site's level. The frames that say it is on go too.
	 */
	neverAskOff(): void {
		const under = new Set<number>();
		for (const [id, call] of this.#running) if (call.neverAsk) under.add(id);
		for (const [id, framed] of this.#framed) if (framed.neverAsk) under.add(id);
		this.#end(under, NEVER_ASK_OFF);
	}

	/** Browser control went off everywhere (the policy): every call ends, every page's run too. */
	allOff(why: string): void {
		this.#end(new Set([...this.#running.keys(), ...this.#framed.keys()]), why);
	}

	/**
	 * The running calls end, and with them their pages' runs (`#run` tells
	 * the page to end its run). Only Stop also stops the other pages of the
	 * site (the engine refuses until the site is switched on again, a new
	 * `since`): the panel's switch, lost access and the policy only end the
	 * runs, so a page works again when control comes back on.
	 */
	#end(tabs: Set<number>, why: string, pressed?: number): void {
		const framed = [...tabs].some((id) => this.#framed.has(id));
		for (const id of tabs) {
			this.#running.get(id)?.stop.abort(new ControlError(why));
			clearTimeout(this.#hides.get(id));
			this.#hides.delete(id);
			this.#framed.delete(id);
			if (id !== pressed)
				void this.#deps.hideFrame?.(id, why === STOPPED).catch(() => {});
		}
		// A run between its calls left the dock: no call's end says so.
		if (framed) this.#deps.working?.();
	}

	/**
	 * Call the engine; the document it answered from is remembered under its
	 * key. The run ends with `signal` (the AI app's cancel, Stop, the site
	 * switched off) or at its deadline (a page held by a dialog, a frozen
	 * tab): the worker stops waiting, the page is told to end it, and a late
	 * engine cannot act under the next call (the run's id).
	 */
	async #run(
		tab: TargetTab,
		page: PageTarget | undefined,
		request: RunRequest,
		signal?: AbortSignal,
	): Promise<{ result: RunResult; page: PageTarget }> {
		const call = this.#running.get(tab.id);
		const ends = AbortSignal.any(
			[call?.stop.signal, signal].filter(
				(s): s is AbortSignal => s !== undefined,
			),
		);
		// Stop came while the call was checking: nothing more reaches the page.
		ends.throwIfAborted();
		// "Never ask" went off since the check, before it was this call's.
		if (request.neverAsk && this.#deps.neverAsk?.since === undefined)
			throw new ControlError(NEVER_ASK_OFF);
		// The page's steps only described for a question: no frame yet.
		const app = request.describe ? undefined : call?.app;
		const origin = originOf(topUrl(tab));
		const inner = tab.frame === undefined ? undefined : request.origin;
		if (call) {
			call.origin = origin;
			call.inner = inner;
		}
		// The page's overlay and its Stop are the tab's own page's, not the frame's.
		if (app !== undefined && tab.frame !== undefined)
			await this.#overlay(tab, request, app, ends);
		if (app !== undefined)
			this.#framed.set(tab.id, {
				origin,
				inner,
				app,
				...(request.neverAsk ? { neverAsk: true as const } : {}),
			});
		const run = crypto.randomUUID();
		const deadline =
			request.steps.length === 0 || request.describe
				? READ_DEADLINE_MS
				: (request.budget ?? ACT_BUDGET_MS) + RUN_MARGIN_MS;
		const gaveUp = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		let onEnd: (() => void) | undefined;
		let ran: Ran<RunResult>;
		try {
			ran = await new Promise<Ran<RunResult>>((resolve, reject) => {
				onEnd = () => reject(ends.reason);
				ends.addEventListener("abort", onEnd, { once: true });
				timer = setTimeout(() => reject(new ControlError(NO_ANSWER)), deadline);
				this.#deps
					.run(
						page ?? pageOf(tab),
						{
							...request,
							run,
							refsFrom: this.#nextRef.get(tab.id) ?? 1,
							...(app === undefined || tab.frame !== undefined
								? {}
								: { frame: app }),
						},
						gaveUp.signal,
					)
					.then(resolve, reject);
			});
		} catch (error) {
			if (ends.aborted || error instanceof ControlError) {
				gaveUp.abort();
				void this.#deps.cancelRun?.(tab.id, run, tab.frame?.id).catch(() => {});
			}
			throw error;
		} finally {
			clearTimeout(timer);
			if (onEnd) ends.removeEventListener("abort", onEnd);
		}
		const last = ran.result.lastRef;
		if (last !== undefined && last + 1 > (this.#nextRef.get(tab.id) ?? 1))
			this.#nextRef.set(tab.id, last + 1);
		const target = pageOf(tab, ran.documentId ?? page?.documentId);
		this.#remember(ran.result.key, target);
		return { result: ran.result, page: target };
	}

	/**
	 * Before a run in a frame: the overlay in the tab's own page, whose
	 * engine also knows whether the user pressed Stop there since the sites
	 * were allowed. The page has to be the one that was checked.
	 */
	async #overlay(
		tab: TargetTab,
		{ ask, since, neverAsk }: RunRequest,
		app: string,
		ends: AbortSignal,
	): Promise<void> {
		const url = topUrl(tab);
		const { result } = await withDeadline(
			this.#deps.run(
				{ tabId: tab.id },
				{
					origin: originOf(url),
					href: url,
					ask,
					...(since === undefined ? {} : { since }),
					...(neverAsk === undefined ? {} : { neverAsk }),
					steps: [],
					frame: app,
				},
				ends,
			),
			READ_DEADLINE_MS,
			ends,
		);
		if (result.error) throw new ControlError(result.error.message);
		if (result.moved !== undefined) throw new ControlError(AROUND_MOVED);
	}

	/**
	 * A call that reads the tab without the engine (a screenshot): steps 1-4
	 * for the tab `tab` names (the member form included) or the tab calls go
	 * to, refused while the user is asked there, `work` in the tab's turn.
	 * `asker`: the AI app's call, which may ask to read the site.
	 */
	async inTab<T>(
		tab: string | undefined,
		work: (tab: TargetTab, origin: string) => Promise<T>,
		asker?: Asker,
	): Promise<T> {
		const target = await this.#target(undefined, [], tab);
		return this.#inTurn(
			target.tab.id,
			undefined,
			async (now) => {
				const { origin } = await this.check(now);
				return work(now, origin);
			},
			2,
			asker,
		);
	}

	/**
	 * The outline of the page in the tab: of one element with `ref` (and
	 * its `page`), at most `max` characters, only `find`'s lines, or
	 * `only` the controls.
	 */
	async snapshot(
		options: {
			tab?: string;
			page?: string;
			/** A frame of the page by its path ("0", "0.1"), as the outline names it. */
			frame?: string;
			app?: string;
			/** The AI app that called: it may be asked to read the site (`browser_snapshot`). */
			client?: RelayClient;
			/** Right after a navigation: the page may still be drawing, so the read waits until it is quiet. */
			quiet?: boolean;
		} & SnapshotOptions,
		signal?: AbortSignal,
	): Promise<SnapshotOutcome> {
		const {
			tab: tabArgument,
			page: key,
			frame,
			app,
			client,
			quiet,
			...what
		} = options;
		const asker: Asker | undefined =
			signal === undefined || client === undefined
				? undefined
				: { tool: "browser_snapshot", client, call: signal };
		const refs = what.ref === undefined ? [] : [what.ref];
		if (frame !== undefined && refs.length > 0)
			throw new ControlError(FRAME_WITH_REF);
		const target = await this.#known(key, refs, tabArgument);
		if (frame !== undefined) {
			const { id } =
				target?.tab ??
				(await this.#deps.forCall(
					localTab(tabArgument, this.#deps.ownMember()),
				));
			return this.#inTurn(
				id,
				app,
				async (top) => {
					// The page around it first: which frames it has is its content.
					await this.check(top, 2);
					// The frame's site may be asked about too.
					const turn = this.#turns.get(top.id);
					if (turn && asker) turn.asker = asker;
					const tab = await this.#frame(top, (one) => one.path === frame);
					if (tab === undefined) throw new ControlError(noFrame(frame));
					this.#worksIn(tab);
					return this.#read(tab, undefined, undefined, what, signal);
				},
				2,
				asker,
			);
		}
		if (target === undefined) {
			// A page key not known here: the tab's page as it is now (finding 2).
			const { ref: _, ...whole } = what;
			const tab = await this.#deps.forCall(
				localTab(tabArgument, this.#deps.ownMember()),
			);
			return this.#inTurn(
				tab.id,
				app,
				async (now) => {
					const read = await this.#unknownRead(now, whole, signal);
					return { ...read, stale: UNKNOWN_PAGE };
				},
				2,
				asker,
			);
		}
		return this.#inTurn(
			target.tab.id,
			app,
			async (tab) =>
				this.#read(tab, target.page, target.key, what, signal, quiet === true),
			2,
			asker,
			target.page,
		);
	}

	/** Step 1 (`#target`), but a page key this browser does not know: undefined. */
	async #known(
		key: string | undefined,
		refs: string[],
		tab: string | undefined,
	): Promise<CallTarget | undefined> {
		try {
			return await this.#target(key, refs, tab);
		} catch (error) {
			if (error instanceof ControlError && error.message === OTHER_PAGE)
				return undefined;
			throw error;
		}
	}

	/** The page in `tab` for a page key not known here; where it cannot be read, why, after `OTHER_PAGE`. */
	async #unknownRead(
		tab: TargetTab,
		what: SnapshotOptions,
		signal?: AbortSignal,
	): Promise<{ tab: TargetTab; snapshot: Snapshot }> {
		try {
			return await this.#read(tab, undefined, undefined, what, signal);
		} catch (error) {
			if (!(error instanceof ControlError)) throw error;
			throw new ControlError(`${OTHER_PAGE} (${error.message})`);
		}
	}

	/**
	 * Read the page through the engine: steps 2-4 on the address, then the
	 * snapshot; where the page has moved on, its new address is checked
	 * and the read made again. A stale page key or reference reads the page
	 * (or the element) as it is now, and says why (`stale`).
	 */
	async #read(
		tab: TargetTab,
		page: PageTarget | undefined,
		key: string | undefined,
		what: SnapshotOptions,
		signal?: AbortSignal,
		quiet = false,
	): Promise<SnapshotOutcome> {
		for (let moves = 0; ; moves++) {
			const { allowed: _, ...may } = await this.check(tab, 2);
			let ran: { result: RunResult };
			try {
				ran = await this.#run(
					tab,
					page,
					{
						...(key === undefined ? {} : { key }),
						...may,
						href: tab.url,
						steps: [],
						snapshot: what,
						// Once a read: a page that moved on is read at once.
						...(quiet && moves === 0 ? { quiet: true as const } : {}),
					},
					signal,
				);
			} catch (error) {
				// Chrome: the document the page key names is gone; the one there now.
				if (!this.#documentGone(page, error)) throw error;
				const now = await this.#now(tab);
				if (!now) throw new ControlError(tab.frame ? FRAME_GONE : TAB_CLOSED);
				const { ref: _, ...whole } = what;
				const read = await this.#read(now, undefined, undefined, whole, signal);
				return { ...read, stale: DOCUMENT_GONE };
			}
			const { result } = ran;
			if (result.error) {
				if (result.error.stale && result.snapshot)
					return {
						tab,
						snapshot: await this.#named(tab, result.snapshot, signal),
						stale: result.error.message,
					};
				throw new ControlError(result.error.message);
			}
			if (result.snapshot)
				return {
					tab,
					snapshot: await this.#named(tab, result.snapshot, signal),
				};
			if (result.moved === undefined || moves >= MAX_MOVES)
				throw new ControlError(KEEPS_MOVING);
			tab = { ...tab, url: result.moved };
		}
	}

	/** `snapshot` with the sites of frames whose page does not say them (a form was sent into one). */
	async #named(
		tab: TargetTab,
		snapshot: Snapshot,
		signal?: AbortSignal,
	): Promise<Snapshot> {
		if (!hasUnnamedFrames(snapshot.outline)) return snapshot;
		const frames =
			(await this.#frames(tab.id, signal, NAMES_DEADLINE_MS).catch((error) => {
				// Not in time: the outline as it is.
				if (error instanceof ControlError && error.message === FRAMES_SILENT)
					return undefined;
				throw error;
			})) ?? [];
		const site = (path: string) => {
			const url = frames.find((frame) => frame.path === path)?.url;
			return url !== undefined && /^https?:/.test(url)
				? originOf(url)
				: undefined;
		};
		return { ...snapshot, outline: nameFrames(snapshot.outline, site) };
	}

	/** Chrome's error for a run in a document that is gone from its tab (a reload, another page). */
	#documentGone(page: PageTarget | undefined, error: unknown): boolean {
		if (page?.documentId === undefined || error instanceof ControlError)
			return false;
		return documentIsGone(error);
	}

	/**
	 * Run `steps` in one page, in order, asking where a step is risky;
	 * `snapshot`: end with the page's outline; `changes`: end with what
	 * changed in it since the first step (the outline if too many changed,
	 * or for a new page).
	 */
	async act(options: ActOptions, signal: AbortSignal): Promise<ActOutcome> {
		if (options.steps.length === 0) throw new ControlError("No steps to do.");
		if (options.steps.length > MAX_STEPS)
			throw new ControlError(
				`At most ${MAX_STEPS} steps in one call; nothing was done. Split them into several calls.`,
			);
		const refs = options.steps.flatMap((step) => {
			const ref = step.op === "wait_for" ? step.within : step.ref;
			return typeof ref === "string" ? [ref] : [];
		});
		if (
			options.page === undefined &&
			options.steps.some((step) => "ref" in step && isNamed(step.ref))
		)
			throw new ControlError(NAMED_NEEDS_PAGE);
		// A point is in the viewport of the page the AI app saw (PR 7).
		if (
			options.page === undefined &&
			options.steps.some(
				(step) =>
					("ref" in step && isPoint(step.ref)) ||
					("to" in step && isPoint(step.to)),
			)
		)
			throw new ControlError(POINT_NEEDS_PAGE);
		const asker: Asker | undefined =
			options.client === undefined
				? undefined
				: { tool: "browser_act", client: options.client, call: signal };
		const target = await this.#known(options.page, refs, options.tab);
		if (target === undefined) {
			// A page key not known here: nothing runs, the tab's page as it is now (finding 2).
			const tab = await this.#deps.forCall(
				localTab(options.tab, this.#deps.ownMember()),
			);
			return this.#inTurn(
				tab.id,
				options.app,
				async (now, stopped) => {
					const read = await this.#unknownRead(
						now,
						{},
						AbortSignal.any([signal, stopped]),
					);
					return {
						tab: read.tab,
						origin: originOf(now.url),
						steps: [],
						error: UNKNOWN_PAGE,
						failed: 0,
						stale: "page",
						snapshot: read.snapshot,
						key: read.snapshot.key,
					};
				},
				3,
				asker,
			);
		}
		return this.#inTurn(
			target.tab.id,
			options.app,
			async (tab, stopped) => {
				const deps = this.#deps;
				const origin = originOf(tab.url);
				const before = await this.#pageTools(tab);
				const stop = deps.watchOpened?.(tab.id);
				let outcome: ActOutcome;
				try {
					outcome = await this.#act(
						tab,
						target.page,
						target.key,
						options,
						AbortSignal.any([signal, stopped]),
						signal,
					);
				} catch (error) {
					await stop?.();
					throw error;
				}
				const links = outcome.steps.flatMap((step) =>
					step.opens === undefined ? [] : [step.opens],
				);
				const checkedLinks = new Set(
					outcome.steps.flatMap((step) =>
						step.opens !== undefined && !step.opensChanged ? [step.opens] : [],
					),
				);
				/** Why the worker would not open `url`: not the address checked, or a blocked site. */
				const refused = (url: string) =>
					checkedLinks.has(url)
						? blockedReason(url, deps.blocked())
						: OPENS_CHANGED;
				// A tab the browser opens comes a moment after the click.
				if (links.length > 0)
					await new Promise((r) => setTimeout(r, OPEN_WAIT_MS));
				const watched = (await stop?.()) ?? [];
				// Stop, or "Never ask" off, meanwhile: no tab is opened for the call.
				stopped.throwIfAborted();
				// Only the links' tabs are this call's (not one the user opened meanwhile);
				// a link whose tab the browser did not open (Firefox) is opened here,
				// only where a click on it would have been: the address the step's risk
				// check saw, and not a blocked site.
				const opened: OpenedTab[] = [];
				const notOpened: { url: string; why: string }[] = [];
				for (const url of new Set(links)) {
					const tab = watched.find((t) => t.created === url || t.url === url);
					if (tab) {
						if (!opened.some((o) => o.tab === tab.tab)) {
							const unchecked = refused(url);
							opened.push({
								tab: tab.tab,
								...(tab.url === undefined ? {} : { url: tab.url }),
								...(unchecked === undefined ? {} : { unchecked }),
							});
						}
						continue;
					}
					if (deps.openTab === undefined) continue;
					const why = refused(url);
					if (why !== undefined) {
						notOpened.push({ url, why });
						continue;
					}
					const made = await deps
						.openTab(url, outcome.tab.id)
						.catch(() => undefined);
					if (made) opened.push(made);
					else notOpened.push({ url, why: OPENS_FAILED });
				}
				outcome.origin = origin;
				if (opened.length > 0) outcome.opened = opened;
				if (notOpened.length > 0) outcome.notOpened = notOpened;
				// A new document's tools are its own, not a change of the page's.
				const left =
					outcome.lost !== undefined || outcome.steps.some((step) => step.left);
				if (before !== undefined && !left) {
					const after = await this.#pageTools(outcome.tab);
					if (after !== undefined) {
						const gone = before.filter((name) => !after.includes(name));
						const added = after.some((name) => !before.includes(name));
						if (added || gone.length > 0) outcome.tools = { now: after, gone };
					}
				}
				return outcome;
			},
			3,
			asker,
			target.page,
		);
	}

	/** The page's WebMCP tool names, sorted; undefined when not known or the read fails. */
	async #pageTools(tab: TargetTab): Promise<string[] | undefined> {
		// The page's tools are its own, not a frame's.
		if (tab.frame !== undefined) return undefined;
		try {
			const names = await this.#deps.pageTools?.(tab);
			return names === undefined ? undefined : [...names].sort();
		} catch {
			return undefined;
		}
	}

	async #act(
		tab: TargetTab,
		page: PageTarget | undefined,
		key: string | undefined,
		options: ActOptions,
		signal: AbortSignal,
		call: AbortSignal,
	): Promise<ActOutcome> {
		const deps = this.#deps;
		const outcome: ActOutcome = { tab, steps: [] };
		/** The batch's id in the page: its changes count from its first run there. */
		const batch = options.changes ? crypto.randomUUID() : undefined;
		/** The first run of the batch in the page (a question or an address move makes more). */
		let first = true;
		/** What the end of the batch reads: the outline of a new page, also for its changes. */
		const read = options.changes;
		let pending = options.steps;
		let allowed: RunRequest["allowed"];
		/** `allowed` is the user's Allow for the whole batch (level 3 ("Also click and type, with your OK")). */
		let allowedBatch = false;
		/** After a step the user allowed: only the waits after it still run (`RunResult.waitsOnly`). */
		let waitsOnly: string | undefined;
		/** `allowed` came with the site's question, whose steps no run has begun yet. */
		let withSite = false;
		/** Address moves in a row with no step done. */
		let moves = 0;
		/** The time the steps took so far, the user's answers not counted. */
		let spent = 0;
		for (;;) {
			signal.throwIfAborted();
			if (spent >= ACT_BUDGET_MS && outcome.steps.length > 0) {
				outcome.ended = TIME_UP;
				return outcome;
			}
			let checked: Awaited<ReturnType<BrowserControl["check"]>>;
			try {
				checked = await this.check(tab, undefined, (origin) =>
					this.#describe(tab, page, key, origin, options, signal),
				);
			} catch (error) {
				// Where the page moved to, browser control may be off: stop there.
				if (outcome.wentTo === undefined || !(error instanceof ControlError))
					throw error;
				outcome.stoppedThere = error.message;
				return outcome;
			}
			const { allowed: withQuestion, ...may } = checked;
			const { origin } = may;
			if (withQuestion !== undefined) {
				allowed = { index: 0, token: withQuestion, offset: 0 };
				allowedBatch = true;
				withSite = true;
			}
			let steps: Step[];
			try {
				steps = await this.#stepsIn(tab, pending);
			} catch (error) {
				// Steps ran before: the answer says which.
				if (outcome.steps.length === 0 || !(error instanceof ControlError))
					throw error;
				outcome.error = error.message;
				outcome.failed = options.steps.length - pending.length;
				return outcome;
			}
			const request: RunRequest = {
				...(key === undefined ? {} : { key }),
				...may,
				href: tab.url,
				steps,
				...(allowed ? { allowed } : {}),
				...(waitsOnly === undefined ? {} : { waitsOnly }),
				budget: Math.max(0, ACT_BUDGET_MS - spent),
				...(batch === undefined ? {} : { changes: { batch, first } }),
			};
			let ran: { result: RunResult; page: PageTarget };
			const runStart = Date.now();
			try {
				ran = await this.#run(tab, page, request, signal);
				spent += Date.now() - runStart;
			} catch (error) {
				if (signal.aborted) throw signal.reason;
				if (error instanceof ControlError) throw error;
				const now = await this.#now(tab);
				if (!now) throw new ControlError(tab.frame ? FRAME_LEFT : TAB_CLOSED);
				const message = error instanceof Error ? error.message : String(error);
				// Chrome: the document the refs name is gone before the run, so
				// nothing ran in it; the page there now, with its references.
				if (this.#documentGone(page, error)) {
					const read = await this.#read(
						now,
						undefined,
						undefined,
						{},
						signal,
					).catch((failed: unknown) => {
						if (failed instanceof ControlError)
							throw new ControlError(PAGE_CHANGED);
						throw failed;
					});
					outcome.tab = read.tab;
					outcome.error = DOCUMENT_GONE;
					outcome.failed = options.steps.length - pending.length;
					outcome.stale = "page";
					outcome.snapshot = read.snapshot;
					outcome.key = read.snapshot.key;
					delete outcome.changes;
					delete outcome.changesAs;
					return outcome;
				}
				// The document went away under the run (a navigation, a reload,
				// a form posted to its own address): its answer is lost, so which
				// of the run's steps ran is not known.
				const gone =
					now.url !== tab.url ||
					(page !== undefined &&
						(await deps.documentGone?.(page).catch(() => undefined)) === true);
				const from = options.steps.length - pending.length;
				const to = options.steps.length - 1;
				if (gone && pending.length > 0) {
					outcome.lost = { from, to };
					return this.#after(outcome, tab, signal, read, key);
				}
				throw new ControlError(
					`The page stopped answering while ${pending.length === 0 ? "it was read" : `steps ${from + 1} to ${to + 1} ran`} (it may have reloaded or gone to another page), so what ran is not known. Call browser_snapshot to see the page. (${cutText(message, 200)})`,
				);
			}
			const result = ran.result;
			// The page changed while the user was asked about the site and the
			// steps: asked again about the steps, as they are now.
			if (withSite && result.error?.changed) {
				withSite = false;
				allowed = undefined;
				allowedBatch = false;
				continue;
			}
			withSite = false;
			// Only the fragment moved (a hash router's `#/listings`): the same
			// checks hold, and the answer names the new address.
			if (
				result.url !== tab.url &&
				result.url.split("#")[0] === tab.url.split("#")[0] &&
				result.moved === undefined &&
				!result.steps.some((step) => step.left)
			) {
				tab = { ...tab, url: result.url };
				outcome.tab = tab;
				outcome.wentTo = result.url;
			}
			first = false;
			key = result.key;
			outcome.key = result.key;
			page = ran.page;
			outcome.steps.push(...result.steps);
			if (result.unasked) deps.unasked?.(call);
			if (result.changes !== undefined) {
				outcome.changes = result.changes;
				if (result.changesAs === undefined) delete outcome.changesAs;
				else outcome.changesAs = result.changesAs;
			}
			if (result.tooManyChanges) outcome.tooManyChanges = true;
			if (result.snapshot) outcome.snapshot = result.snapshot;
			if (result.error) {
				outcome.error = result.error.message;
				outcome.failed =
					options.steps.length - pending.length + result.error.index;
				if (result.error.stale && result.snapshot) {
					outcome.stale = result.error.stale;
					// The whole page now says what changed; an element's outline does not.
					if (result.error.stale === "page") {
						delete outcome.changes;
						delete outcome.changesAs;
					}
				}
				return outcome;
			}
			// Kept for the rest of the call: a run that found another document or
			// address and did nothing does not say it again.
			waitsOnly = result.waitsOnly ?? waitsOnly;
			// No more steps; an address move still gets its check and its reading below.
			if (result.ended) outcome.ended = result.ended.message;
			if (result.ask) {
				const index = result.ask.index;
				const step = pending[index] as Step;
				const { token: _, index: __, ...question } = result.ask;
				const asked = pending.slice(
					index,
					index + (result.ask.steps?.length ?? 1),
				);
				const said = asked.map((s) => options.element?.(s));
				this.#asks(tab.id);
				let yes: boolean | "unanswered";
				try {
					yes = await deps.ask(
						{
							...question,
							tab,
							origin,
							step,
							said,
							call,
							...(options.client === undefined
								? {}
								: { client: options.client }),
						},
						signal,
					);
				} finally {
					this.#asking.delete(tab.id);
				}
				if (yes !== true) {
					outcome.declined = {
						verb: result.ask.verb,
						step: options.steps.length - pending.length + index,
						...(yes === "unanswered" ? { unanswered: true as const } : {}),
					};
					return outcome;
				}
				// The same document, the same element, or nothing: steps 2-5
				// and the risk check run again in the next round.
				const now = await this.#now(tab);
				if (!now) throw new ControlError(PAGE_CHANGED);
				tab = now;
				outcome.tab = now;
				pending = pending.slice(index);
				allowedBatch = result.ask.steps !== undefined;
				allowed = allowedBatch
					? { index: 0, token: result.ask.token, offset: 0 }
					: { index: 0, token: result.ask.token };
				moves = 0;
				continue;
			}
			const last = result.steps.at(-1);
			if (last?.left || last?.leaving)
				return this.#after(
					outcome,
					tab,
					signal,
					read,
					result.key,
					result.steps.length < pending.length,
				);
			if (result.moved !== undefined) {
				// The same document at another address: check it, then go on.
				moves = result.steps.length > 0 ? 0 : moves + 1;
				if (moves > MAX_MOVES) throw new ControlError(KEEPS_MOVING);
				const now = await this.#now(tab);
				if (!now) throw new ControlError(tab.frame ? FRAME_GONE : TAB_CLOSED);
				tab = { ...now, url: result.moved };
				outcome.tab = tab;
				outcome.wentTo = result.moved;
				pending = result.ended ? [] : pending.slice(result.steps.length);
				// An allowed step that ran is used up; one that did not finds
				// the address changed and refuses. An Allow for the whole batch
				// goes on, from the step the move came after, when its own step
				// moved the page; a move before any of its steps (while the user
				// was asked) drops it, and the batch is asked about again.
				if (allowed && allowedBatch && result.steps.length > 0)
					allowed = {
						...allowed,
						offset: (allowed.offset ?? 0) + result.steps.length,
					};
				else if (allowedBatch) {
					allowed = undefined;
					allowedBatch = false;
				} else if (result.steps.length > 0) allowed = undefined;
				if (pending.length === 0 && !read) {
					try {
						await this.check(tab);
					} catch (error) {
						if (!(error instanceof ControlError)) throw error;
						outcome.stoppedThere = error.message;
					}
					return outcome;
				}
				continue;
			}
			return outcome;
		}
	}

	/**
	 * What the page says of the call's steps, for the question that also
	 * moves the site up: nothing runs there. Whatever goes wrong (a stale
	 * page or reference, an element not found, no answer) is not known here,
	 * so that the AI app hears it only after the user's Allow.
	 */
	async #describe(
		tab: TargetTab,
		page: PageTarget | undefined,
		key: string | undefined,
		origin: string,
		options: ActOptions,
		signal: AbortSignal,
	): Promise<Described> {
		let result: RunResult;
		try {
			({ result } = await this.#run(
				tab,
				page,
				{
					...(key === undefined ? {} : { key }),
					origin,
					href: tab.url,
					ask: "every",
					since: Date.now(),
					steps: await this.#stepsIn(tab, options.steps),
					describe: true,
				},
				signal,
			));
		} catch {
			signal.throwIfAborted();
			return undefined;
		}
		if (result.error?.refused)
			return {
				refused: result.error.message,
				focus: result.error.refused === "focus",
			};
		if (result.ask === undefined) return undefined;
		const { token, index: _, ...steps } = result.ask;
		return {
			steps: { ...steps, said: options.steps.map((s) => options.element?.(s)) },
			token,
		};
	}

	/** Until the frame shows another document than `from`'s that can be read, it stayed as it is, or it is gone. */
	async #frameLoaded(
		{ id, frame }: TargetTab,
		signal: AbortSignal,
		from?: string,
	): Promise<void> {
		const began = Date.now();
		for (;;) {
			signal.throwIfAborted();
			const frames = await this.#frames(id, signal).catch(() => undefined);
			signal.throwIfAborted();
			const now = frames?.find((one) => one.frameId === frame?.id);
			const took = Date.now() - began;
			if (now && now.state !== "loading" && now.key !== from) return;
			if (took >= FRAME_LOAD_MS) return;
			if (took >= FRAME_STAYS_MS && (!now || now.state === "complete")) return;
			await new Promise((r) => setTimeout(r, FRAME_POLL_MS));
		}
	}

	/**
	 * After a navigation, or a step whose page may be leaving
	 * (`beforeunload`): wait until the page can be read (`from`: the page
	 * key of the document the step ran in, which the wait does not take for
	 * the new one), then its snapshot if browser control is on there. The
	 * same document read again did not leave (a download, a cancelled
	 * navigation): the step says so, and no "It went to another page".
	 */
	async #after(
		outcome: ActOutcome,
		before: TargetTab,
		signal: AbortSignal,
		snapshot: boolean | undefined,
		from?: string,
		more = false,
	): Promise<ActOutcome> {
		if (before.frame === undefined)
			await this.#deps.waitForLoad(before.id, signal, from);
		else await this.#frameLoaded(before, signal, from);
		const tab = await this.#now(before);
		const last = outcome.steps.at(-1);
		if (!tab) {
			const top = await this.#deps.getTab(before.id);
			if (!top) throw new ControlError(TAB_CLOSED);
			// The frame went, or the page around it: that page is not read here.
			if (last) {
				delete last.leaving;
				last.left = true;
			}
			outcome.tab = top;
			outcome.wentTo = top.url;
			outcome.stoppedThere = FRAME_LEFT;
			return outcome;
		}
		/** The step's page is gone: its result says so. */
		const left = () => {
			if (last?.leaving) {
				delete last.leaving;
				last.left = true;
			}
		};
		outcome.tab = tab;
		try {
			if (snapshot) {
				const read = await this.#read(
					tab,
					undefined,
					undefined,
					{},
					signal,
					true,
				);
				outcome.tab = read.tab;
				outcome.snapshot = read.snapshot;
				outcome.key = read.snapshot.key;
				if (
					last?.leaving &&
					from !== undefined &&
					read.snapshot.key === from &&
					outcome.lost === undefined
				) {
					delete last.leaving;
					last.notes.push(STAYED);
					if (more) outcome.ended = STAYED_END;
					return outcome;
				}
				left();
				outcome.wentTo = read.tab.url;
			} else {
				const { allowed: _, ...may } = await this.check(tab);
				// Whether the page stayed: the key of the document there now.
				if (last?.leaving && from !== undefined && outcome.lost === undefined) {
					const key = await this.#run(
						tab,
						undefined,
						{ ...may, href: tab.url, steps: [] },
						signal,
					).then(
						({ result }) =>
							result.moved === undefined ? result.key : undefined,
						// Not readable now (the document being replaced): it left.
						(error) => {
							if (error instanceof ControlError) throw error;
							return undefined;
						},
					);
					if (key === from) {
						delete last.leaving;
						last.notes.push(STAYED);
						if (more) outcome.ended = STAYED_END;
						return outcome;
					}
				}
				left();
				outcome.wentTo = tab.url;
			}
		} catch (error) {
			if (!(error instanceof ControlError)) throw error;
			left();
			outcome.wentTo = tab.url;
			outcome.stoppedThere = error.message;
		}
		return outcome;
	}
}
