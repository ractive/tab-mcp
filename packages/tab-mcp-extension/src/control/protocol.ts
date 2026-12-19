/**
 * What the worker and browser control's content script (`control.js`,
 * iteration 57) say to each other. The worker calls `run` in the page's
 * isolated world through `scripting.executeScript` (Chrome names the
 * document, Firefox the top frame); the result comes back as the call's
 * result. One request runs any number of steps in order and may end with
 * a snapshot of the page, so an AI app's several actions cost one round
 * trip.
 */

/** The content script's file in the build. */
export const CONTROL_SCRIPT = "control.js";

/** The global the content script installs in its isolated world. */
export const CONTROL_GLOBAL = "__tabMcpControl";

/** A reference from a snapshot: `<page key>.e<n>`. */
export const REF_PATTERN = /^([a-z0-9]{4})\.e([0-9]{1,6})$/;

/** One thing to do in the page. */
export type Step =
	| { op: "click"; ref: string; double?: boolean }
	| {
			op: "type";
			ref: string;
			text: string;
			/** Replace what is there (the default) or add to it. */
			clear?: boolean;
			/** Submit the field's form afterwards. */
			submit?: boolean;
	  }
	| { op: "select"; ref: string; values: string[] }
	| { op: "key"; key: string; ref?: string }
	| {
			op: "scroll";
			ref?: string;
			direction?: "up" | "down" | "left" | "right";
			pages?: number;
	  };

/** How a site asks: before risky actions, or before every one. */
export type AskMode = "risky" | "every";

export interface RunRequest {
	/** The page key the worker expects; another document refuses. */
	key?: string;
	/** The origin the worker checked; another origin refuses. */
	origin: string;
	/** The address the worker checked (a snapshot after the steps needs it unchanged). */
	href: string;
	ask: AskMode;
	steps: Step[];
	/**
	 * The user allowed step `index` in a question: its token from the
	 * `ask` answer. The step runs if the page is as it was when asked.
	 */
	allowed?: { index: number; token: string };
	/** A snapshot at the end (of `ref` alone if given); none if absent. */
	snapshot?: { ref?: string };
	/** Wait for the page to settle after each step (default true). */
	settle?: boolean;
}

/** What one step did. */
export interface StepResult {
	/** Facts for the AI app ("The page did not react to the click."). */
	notes: string[];
	/** For scroll: where the page or container is now. */
	scroll?: { x: number; y: number; atEnd: boolean };
	/** The page started to leave (a navigation); nothing after this ran. */
	left?: boolean;
	/** Whether the settle wait ended at its cap. */
	stillChanging?: boolean;
}

/** A question the worker must put to the user before step `index`. */
export interface AskAnswer {
	index: number;
	/** "click", "type into", "choose in", "press … in". */
	verb: string;
	/** The element's role and name, as the snapshot shows it. */
	target: string;
	/** Why: "it submits a form sent with POST", "its words say “order”". */
	reasons: string[];
	/** For typing: the text. */
	text?: string;
	/** For `allowed`: names this question in the page's memory. */
	token: string;
}

export interface Snapshot {
	key: string;
	url: string;
	title: string;
	/** The outline, one element per line. */
	outline: string;
	/** Elements left out by the size cap. */
	cut: number;
}

export interface RunResult {
	key: string;
	url: string;
	steps: StepResult[];
	/** The run stopped before step `index`: a question to ask. */
	ask?: AskAnswer;
	/** The run stopped at step `index` with an error for the AI app. */
	error?: { index: number; message: string };
	snapshot?: Snapshot;
	/** No snapshot: the address changed during the steps (the worker checks the new one). */
	moved?: string;
}

/** The control script's answer when it is not in the page yet. */
export const NOT_INSTALLED = "tab-mcp-control-missing";
