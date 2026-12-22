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
 * What AI apps may do on a site (owner, 2026-12-21; iteration 61, model 1):
 * 1 use its page's own tools only, 2 also read the page (snapshots and
 * screenshots, no step runs), 3 also click and type with a question before
 * every step, 4 with a question only where the risk check finds a reason.
 */
export type Level = 1 | 2 | 3 | 4;

/** What a browser-control call needs of its site: 2 to read, 3 to click and type. */
export type Need = 2 | 3;

/** The site's stored setting (`ask`; none: level 1) as a level. */
export const levelOf = (ask: AskMode | undefined): Level =>
	ask === undefined ? 1 : ask === "read" ? 2 : ask === "every" ? 3 : 4;

/** A level above 1 as the site's stored setting. */
export const askOf = (level: 2 | 3 | 4): AskMode =>
	level === 2 ? "read" : level === 3 ? "every" : "risky";

/**
 * Whether a browser-control call that needs `need` goes on at the site's
 * `level` ("go"), or asks the user to let AI apps do more there first
 * ("ask": Don't allow, Allow once, or the site moves up to `need`). "Never
 * ask (YOLO)" lifts every site (owner, 2026-12-21; built in PR 3).
 */
export const gate = (level: Level, need: Need, yolo: boolean): "go" | "ask" =>
	yolo || level >= need ? "go" : "ask";

/** The only reason at level 3 for a step the risk check finds nothing in. */
export const EVERY = "the site is set to ask before every step";

/**
 * A step at level 1 or 2: the worker asks to move the site up before the
 * call comes here, so only a run whose site moved down meanwhile finds it.
 */
export const READ_ONLY =
	"On this site AI apps may not click or type. The user can change that in the tab-mcp side panel.";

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
	 * "Never ask (YOLO)" (owner, 2026-12-21; built in PR 3 of iteration 61,
	 * always false until then): no question on any site, at any level; the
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
	// "Never ask" lifts every site (owner, 2026-12-21), levels 1 and 2 too.
	if (facts.yolo) return { do: "run" };
	// A site the user keeps from clicking and typing stays so.
	if (facts.level < 3) return { do: "refuse", message: READ_ONLY };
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
