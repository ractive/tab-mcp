/**
 * The Allow decision (finding 8 of iteration 59): whether a step runs,
 * runs and ends the batch, asks the user, finds the page changed since the
 * user was asked, or is refused. One pure function of the site's level,
 * the "Never ask" switch, the risk check's finding and what the user's
 * Allow says about the step; the engine reads the page and gives it these.
 *
 * The risk check (`risk.ts`) reports what a step weighs whatever the
 * site's setting; what asks is decided here. One step's question is a
 * batch of one (`Asked`): both are kept, looked up and compared the same
 * way, and the rule "no reason the question did not show" holds for both.
 */

import type { AskMode } from "./protocol.ts";
import type { Risk } from "./risk.ts";

/**
 * How much browser control a site has (owner, 2026-12-21): 1 its page's
 * own tools only, 2 also reading the page (no step runs), 3 clicking and
 * typing with a question before every step, 4 with a question only where
 * the risk check finds a reason. Only 3 ("Ask before every action") and 4
 * are reachable today; the worker refuses a call before it comes here
 * where browser control is off.
 */
export type Level = 1 | 2 | 3 | 4;

/** The site's setting as the worker sends it today, as a level. */
export const levelOf = (ask: AskMode): Level => (ask === "every" ? 3 : 4);

/** The only reason at level 3 for a step the risk check finds nothing in. */
export const EVERY = "the site is set to ask before every action";

/** A step at level 1 or 2 (not reachable yet: the worker refuses such a call first). */
export const READ_ONLY =
	"Browser control on this site does not click or type. The user can change that in the tab-mcp side panel.";

/**
 * Level 3 asks about all of a call's steps in one question before any of
 * them runs (decision 5 of iteration 57); the run that the Allow comes
 * with goes step by step through `decide`.
 */
export const asksFirst = (level: Level, yolo: boolean): boolean =>
	level === 3 && !yolo;

/**
 * What the user was asked about and allowed, under the question's token.
 * One step's question (`one`) is a batch of one: the step it was about,
 * whatever came after it in the call, is all it allows, and the run ends
 * after it. A batch's question has every step of the call.
 */
export interface Asked {
	one: boolean;
	/** The page's address when asked. */
	href: string;
	/** Per step: its JSON. */
	steps: string[];
	/** Per step: it looked risky when asked (not only for the level's own reason). */
	risky: boolean[];
	/** Per step: the reasons the question showed. */
	reasons: string[][];
	/** Per risky step: the page's state then (`Engine.#state`). */
	states: (string | undefined)[];
	/**
	 * A batch's: the page was found as it was when asked, before its first
	 * step (its first run after the Allow); after that the batch's own
	 * effects (an address move, fields it filled) are its doing. One step's
	 * is compared at its step instead.
	 */
	verified: boolean;
}

/** What the user's Allow says about one step of a run. */
export interface Cover {
	/** One step's Allow (the run ends after the step), or a batch's. */
	one: boolean;
	/**
	 * The step and the page are as asked: for one step's, the page's state
	 * now is the one asked about (the address, the step, its element, its
	 * form's values); a batch's covers a step only once it is verified and
	 * the step's JSON is the one at its place.
	 */
	same: boolean;
	/** The step looked risky when asked (one step's always did). */
	risky: boolean;
	/** The reasons the question showed for the step. */
	shown: readonly string[];
}

/**
 * What the run's Allow (`allowed`, its token found as `asked`, or not
 * found: undefined) says about step `index` of the run, whose JSON is
 * `json`; `state` reads the page's state for it now.
 *
 * One step's Allow covers the run's step `allowed.index`. A batch's covers
 * the step at its place in the batch (`offset`: how many of its steps ran
 * in earlier runs) when the batch was verified and the step is the one it
 * listed there; any other step is not covered. A token the page does not
 * know (another document's, used up, pushed out) is one step's Allow that
 * matches no page: a step with a reason finds the page changed.
 */
export function coverOf(
	asked: Asked | undefined,
	allowed: { index: number; offset?: number } | undefined,
	index: number,
	json: string,
	state: () => string,
): Cover | undefined {
	if (allowed === undefined) return undefined;
	if (asked === undefined || asked.one) {
		if (index !== allowed.index) return undefined;
		return {
			one: true,
			same: asked !== undefined && asked.states[0] === state(),
			risky: true,
			shown: asked?.reasons[0] ?? [],
		};
	}
	const place = (allowed.offset ?? 0) + index;
	if (!asked.verified || asked.steps[place] !== json) return undefined;
	return {
		one: false,
		same: true,
		risky: asked.risky[place] === true,
		shown: asked.reasons[place] ?? [],
	};
}

/** What decides a step. */
export interface Facts {
	/** The site's level. */
	level: Level;
	/**
	 * "Never ask (YOLO)" (owner, 2026-12-21; not built yet, always false):
	 * no question on any site that clicks and types (level 3 or 4); the
	 * hard rules (the risk check's `refuse`) still hold.
	 */
	yolo: boolean;
	/** The step does something in the page (a wait does not). */
	acts: boolean;
	/** The risk check's finding for the step in the page as it is now. */
	risk: Risk;
	/** What the user's Allow says about the step (`coverOf`); undefined: nothing. */
	cover: Cover | undefined;
}

export type Decision =
	/** The step runs, and the run goes on. */
	| { do: "run" }
	/** The step runs; the steps after it do not (`one`: one step's Allow; `batch`: the batch's first risky step). */
	| { do: "run-then-stop"; allowed: "one" | "batch" }
	/** Nothing runs; the user is asked about this step, for `reasons`. */
	| { do: "ask"; reasons: string[] }
	/** Nothing runs: the page is not the one the user allowed. */
	| { do: "changed" }
	/** Nothing runs, whatever the user says. */
	| { do: "refuse"; message: string };

/** Whether `step` runs: the table in `test/control-consent.test.ts`. */
export function decide(facts: Facts): Decision {
	const { risk, cover } = facts;
	// The hard rules hold at every level, "Never ask" too: a password or
	// card field, a secret into an address, a file chooser.
	if (risk.refuse) return { do: "refuse", message: risk.refuse };
	// A site the user keeps from clicking and typing stays so, "Never ask" or not.
	if (facts.level < 3) return { do: "refuse", message: READ_ONLY };
	if (facts.yolo) return { do: "run" };
	const reasons =
		facts.level === 3 && facts.acts && risk.reasons.length === 0
			? [EVERY]
			: risk.reasons;
	// Nothing to ask about. One step's Allow ends the run after its step
	// all the same: the steps after it were planned before its effect.
	if (reasons.length === 0)
		return cover?.one ? { do: "run-then-stop", allowed: "one" } : { do: "run" };
	if (cover === undefined) return { do: "ask", reasons };
	if (!cover.same)
		return cover.one ? { do: "changed" } : { do: "ask", reasons };
	// A batch's step with no reason now but the level's own: the user saw it listed.
	if (!cover.one && reasons.every((reason) => reason === EVERY))
		return { do: "run" };
	// Risky when asked, and for no reason the question did not show: one
	// step's Allow as a batch's (a step risky for more or for other reasons
	// now is asked about again).
	const shown = reasons.every(
		(reason) => reason === EVERY || cover.shown.includes(reason),
	);
	if (!(cover.risky && shown)) return { do: "ask", reasons };
	return { do: "run-then-stop", allowed: cover.one ? "one" : "batch" };
}
