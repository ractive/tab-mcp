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

/** The global of the page's frame (`frame.ts`), beside the engine. */
export const FRAME_GLOBAL = "__tabMcpControlFrame";

/** The global of what the last screenshot showed (`view.ts`). */
export const VIEW_GLOBAL = "__tabMcpView";

/** Why a batch ended, or a call failed, when the user pressed Stop in the page's frame. */
export const STOPPED =
	"The user pressed Stop in the page: browser control is now off on this site, and nothing more was done.";

/**
 * Why a run ended without the user's Stop: the AI app cancelled its call,
 * the call ran out of time, or the site was switched off in the panel (the
 * worker no longer waits for the run, so it may not act under the next call).
 */
export const CANCELLED =
	"The call was cancelled or ran out of time, so nothing more was done.";

/**
 * `text` cut to `max` UTF-16 units at most, ending in "…": never between
 * the two halves of a surrogate pair (a lone half is not well-formed text,
 * and strict clients fail on it).
 */
export function cutText(text: string, max: number): string {
	if (text.length <= max) return text;
	let end = Math.max(0, max - 1);
	const last = text.charCodeAt(end - 1);
	if (last >= 0xd800 && last <= 0xdbff) end--;
	return `${text.slice(0, end)}…`;
}

/** The content script's message to the worker when the user pressed Stop (the sender names the tab). */
export interface ControlStopMessage {
	tabMcpControlStop: true;
}

export function isControlStopMessage(
	message: unknown,
): message is ControlStopMessage {
	return (
		typeof message === "object" &&
		message !== null &&
		(message as ControlStopMessage).tabMcpControlStop === true
	);
}

/**
 * A page key: one per document, made by the content script when it
 * starts. A snapshot names it once; a call that uses references carries
 * it once, and a document with another key refuses.
 */
export const PAGE_KEY_PATTERN = /^[a-z0-9]{6}$/;

/** A reference from a snapshot: `e<n>`, valid with its page key. */
export const REF_PATTERN = /^e([0-9]{1,6})$/;

/**
 * The outline's size: this many characters by default and at most. The
 * plan's 30,000 cut five of PR 0's seven pages (iteration 57, PR 2a), and
 * a cut page costs the AI app a turn; `max` asks for less.
 */
export const DEFAULT_OUTLINE = 50_000;
export const MAX_OUTLINE = 50_000;
/** A smaller max is raised to this: the notes alone need room. */
export const MIN_OUTLINE = 1_000;

/**
 * The changes after an action: at most this many characters; past it the
 * part of the page they are all in (at most `MAX_PART`), else the first
 * of them and where the rest are (iteration 59, PR 2: no more the whole
 * page after a dialog or another view of a single-page app).
 */
export const MAX_CHANGES = 4_000;
/** The part of the page that holds the changes, at most this many characters. */
export const MAX_PART = 7_000;

/** An AI app's name at most this long in the page's frame (code points). */
export const MAX_FRAME_APP = 40;

/** Steps in one call at most (decision 4); more and nothing runs. */
export const MAX_STEPS = 16;
/** A `wait_for` text at most. */
export const MAX_WAIT_TEXT = 200;
/** A `wait_for` step's `timeout` at most, in seconds: the call's whole budget. */
export const MAX_WAIT_SECONDS = 30;
/** A call's steps may take this long in all, questions not counted. */
export const ACT_BUDGET_MS = 30_000;
/** The batch ended because its time ran out. */
export const TIME_UP =
	"The steps took 30 s in all, so the rest were not done. Call again for them.";

/** What a snapshot shows. */
export interface SnapshotOptions {
	/** Only this element and what is in it. */
	ref?: string;
	/** At most this many characters (`MIN_OUTLINE` to `MAX_OUTLINE`; the default `DEFAULT_OUTLINE`). */
	max?: number;
	/** Only the lines with this word or phrase, with their parents. */
	find?: string;
	/** Only controls and headings, with their parents. */
	only?: "controls";
}

/**
 * An element named by its role and its name as the outline shows them
 * (`menuitem "Delete"`; finding 1 of iteration 59): found when the step
 * runs, on the outline's walk (what shows), so a step can act on what an
 * earlier step of the batch brought up. The role is exact; the name is
 * compared as the outline compares names (case, accents, spaces and
 * punctuation aside). None or several such elements: the step fails and
 * lists them with their references; the first is never taken.
 */
export interface Named {
	role: string;
	name: string;
}

/** What a step acts on: a reference from a snapshot (`e10`), or a role and name. */
export type Target = string | Named;

/**
 * A point in the page's viewport (iteration 59, PR 7), in CSS pixels from
 * its top left corner: the viewport browser_screenshot's text states the
 * size of. What is at the point when the step runs is what it acts on.
 */
export interface Point {
	x: number;
	y: number;
	/** In a frame of another site: the point as the AI app gave it, in the tab's viewport, which answers and questions name. */
	inTab?: { x: number; y: number };
}

/**
 * What a pointer step (click, hover, drag) acts on: an element, as any
 * step names one, or a point in the viewport. The element at a point is
 * found when the step runs; the risk check, the question and the Allow
 * are on that element, as on one by reference.
 */
export type Spot = Target | Point;

/** A text typed at a point, key by key, at most (characters). */
export const MAX_KEYED_TEXT = 1_000;

/** Keys in one `key` step at most. */
export const MAX_KEYS = 50;

/** A coordinate of a point at most (CSS pixels; a viewport is smaller). */
export const MAX_POINT = 100_000;

/** A role at most this long in a step (the outline's roles are shorter). */
export const MAX_TARGET_ROLE = 40;
/** A name at most this long in a step: the outline cuts names at 200. */
export const MAX_TARGET_NAME = 200;

/** One thing to do in the page. */
export type Step =
	| { op: "click"; ref: Spot; double?: boolean }
	/** The pointer over the element (or point): what a page shows on hover by script. */
	| { op: "hover"; ref: Spot }
	/** Press on `ref`, move to `to`, release: a pointer drag, or HTML drag and drop. */
	| { op: "drag"; ref: Spot; to: Spot }
	| {
			op: "type";
			/**
			 * A field; or a point: a click there, then the text key by key where
			 * the focus is (an app that draws its page itself, such as a
			 * spreadsheet's grid), a line break as Enter and a tab as Tab.
			 */
			ref: Spot;
			text: string;
			/** Replace what is there (the default) or add to it. */
			clear?: boolean;
			/** Submit the field's form afterwards. */
			submit?: boolean;
	  }
	| { op: "select"; ref: Target; values: string[] }
	/** One key, or several in a row with spaces between them ("Tab 0 8 3 0"): the first in `ref` or where the focus is, each other where the focus is by then. */
	| { op: "key"; key: string; ref?: Target }
	| {
			op: "scroll";
			ref?: Target;
			direction?: "up" | "down" | "left" | "right";
			pages?: number;
	  }
	| {
			op: "wait_for";
			/** A text that shows in the page (`MAX_WAIT_TEXT` at most). */
			text: string;
			/** Wait until it no longer shows. */
			gone?: boolean;
			/** Only what shows in this element counts, not the same elsewhere in the page. */
			within?: Target;
			/** At most this many milliseconds (default `WAIT_FOR_MS`), within the call's budget. */
			timeout?: number;
	  }
	| {
			op: "wait_for";
			/** An element that shows in the page, by its role and name (any number of them). */
			named: Named;
			/** Wait until none shows. */
			gone?: boolean;
			/** Only what shows in this element counts, not the same elsewhere in the page. */
			within?: Target;
			/** At most this many milliseconds (default `WAIT_FOR_MS`), within the call's budget. */
			timeout?: number;
	  };

/** Whether `target` is a role and name, not a reference or a point. */
export const isNamed = (target: Spot | undefined): target is Named =>
	typeof target === "object" && target !== null && "role" in target;

/** Whether `spot` is a point in the viewport. */
export const isPoint = (spot: Spot | undefined): spot is Point =>
	typeof spot === "object" && spot !== null && "x" in spot;

/** A point as an answer names it: `(412, 230)`. */
export const pointName = ({ inTab, ...own }: Point): string => {
	const { x, y } = inTab ?? own;
	return `(${Math.round(x)}, ${Math.round(y)})`;
};

/** A target as an answer names it: `e10`, `menuitem "Delete"`, or a point's `at (412, 230)`. */
export const targetName = (target: Spot): string =>
	isPoint(target)
		? `at ${pointName(target)}`
		: isNamed(target)
			? `${target.role} ${JSON.stringify(cutText(target.name, 60))}`
			: target;

/**
 * A step's kind: the key that names it in `browser_act` and its `op`. Each
 * kind is one row in two tables sharing this type (finding 7 of iteration
 * 59): the worker's (`worker/act.ts`: its schema, how it is read, its name
 * in the answer) and the page's (`control/steps.ts`: its risk, how it runs
 * and is waited for, its verb in a question).
 */
export type StepKind = Step["op"];

/** The step of one kind. */
export type StepOf<K extends StepKind> = Extract<Step, { op: K }>;

/**
 * What AI apps may do on a site (iteration 61), as stored and sent to the
 * page: `read` level 2 (no step runs), `every` level 3 (a question before
 * every step), `risky` level 4 (a question before risky steps only). A
 * site at level 1 has no entry, and the page is not run there.
 */
export type AskMode = "read" | "every" | "risky";

export interface RunRequest {
	/** The page key the worker expects; another document refuses. Needed for any reference. */
	key?: string;
	/** The origin the worker checked; another origin refuses. */
	origin: string;
	/** The address the worker checked (a snapshot after the steps needs it unchanged). */
	href: string;
	ask: AskMode;
	/**
	 * "Never ask (YOLO)" is on (iteration 61, PR 3): no step asks, whatever
	 * `ask` says; the hard rules hold, and the page's frame says that it is
	 * on. The worker ends the run when it goes off.
	 */
	neverAsk?: true;
	steps: Step[];
	/**
	 * Only say what level 3's question would show for the steps (`ask`), or
	 * that one of them is refused whatever the user says (`error.refused`):
	 * for the question that also moves the site up (iteration 61). Nothing
	 * runs, the frame stays away, and nothing of the page is in the answer
	 * but what the question shows the user.
	 */
	describe?: true;
	/**
	 * The user allowed step `index` in a question: its token from the
	 * `ask` answer. The step runs if the page is as it was when asked.
	 * For a question about the whole batch (`AskAnswer.steps`) the token
	 * allows its steps; `offset`: how many of them ran in earlier runs
	 * (an address move splits a batch into runs).
	 */
	allowed?: { index: number; token: string; offset?: number };
	/**
	 * A step the user allowed ran in an earlier run of the batch
	 * (`RunResult.waitsOnly`, passed on): only the waits right after it still
	 * run; the batch ends before any other step, with this message.
	 */
	waitsOnly?: string;
	/** The steps may take this many milliseconds in all; then the batch ends (`TIME_UP`). */
	budget?: number;
	/** A snapshot at the end; none if absent. */
	snapshot?: SnapshotOptions;
	/**
	 * Before a read after a navigation: until the page has had no mutation
	 * for `QUIET_MS` (at most `READABLE_MS`), as a page just loaded may still
	 * be drawing its content.
	 */
	quiet?: true;
	/**
	 * The first number of new refs in a new document (the worker counts per
	 * tab): a ref from an earlier page of the tab never names an element here.
	 */
	refsFrom?: number;
	/**
	 * Answer with what changed in the page since the first run of this
	 * batch (an id the worker makes per call; a question or an address move
	 * splits a batch into runs, and `first` says which is the first) instead
	 * of the outline: `changes`. Over `MAX_CHANGES`, the part they are in
	 * or the first of them (`changesAs`); nothing kept at the top level, the
	 * page too long to compare, or a later run whose batch the page no
	 * longer has: the outline.
	 */
	changes?: { batch: string; first: boolean };
	/**
	 * The AI app's name: the page shows the frame with it (`frame.ts`)
	 * once the request's origin is checked. The worker takes it away.
	 */
	frame?: string;
	/** The document is a frame in a page that is a checkout or an account's settings: its clicks weigh as that page's do. */
	inCheckout?: true;
	/** Where the document is in the tab (`control/frame-path.ts`), if it is a frame. */
	path?: string;
	/**
	 * When the user switched browser control on for the site (ms since the
	 * epoch): a document where the user pressed Stop after that refuses
	 * every run (`STOPPED`), also one the worker sent before it heard Stop.
	 */
	since?: number;
	/**
	 * The run's id (the worker makes one per run): the worker cancels it by
	 * this id when the call is cancelled or the page does not answer in
	 * time, and a newer run ends an older one still in the page.
	 */
	run?: string;
}

/** What one step did. */
export interface StepResult {
	/** Facts for the AI app ("The page did not react to the click."). */
	notes: string[];
	/** A note says why nothing followed ("Nothing was submitted: …"): "did not react" would only repeat it. */
	explained?: true;
	/** For scroll: where the page or container is now. */
	scroll?: { x: number; y: number; atEnd: boolean };
	/** The page went away (`pagehide`: a navigation); nothing after this ran. */
	left?: boolean;
	/**
	 * The page may be leaving (`beforeunload`, no `pagehide` yet); nothing
	 * after this ran. The worker sees whether another page came: then it
	 * counts as `left`; else (a download, a cancelled navigation) the page stayed.
	 */
	leaving?: true;
	/** Whether the settle wait ended at its cap. */
	stillChanging?: boolean;
	/**
	 * A click on a link to another tab (`target="_blank"`): its address.
	 * Chrome opens it from the engine's click, Firefox's pop-up blocker does
	 * not, so the worker opens it where no tab came.
	 */
	opens?: string;
	/**
	 * The link's address changed during the click (a page's handler
	 * rewrote it): the step's risk check saw another one, so the worker
	 * does not open it.
	 */
	opensChanged?: true;
}

/** One step in a question about a whole batch. */
export interface AskStep {
	verb: string;
	target: string;
	/** Why it looks risky; empty: it does not. */
	reasons: string[];
	/** For typing: the text. */
	text?: string;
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
	/**
	 * level 3 ("Also click and type, with your OK"): one question for the whole batch from
	 * `index` (decision 5), each step with its verb, target and reasons.
	 * `verb` and `target` then say "do" and how many steps.
	 */
	steps?: AskStep[];
	/**
	 * With `steps`: the run stops after this step (the first risky one,
	 * counted in `steps`) to show the AI app the page; absent when that is
	 * the last step or none is risky.
	 */
	stopsAfter?: number;
	/** For `allowed`: names this question in the page's memory. */
	token: string;
}

export interface Snapshot {
	key: string;
	url: string;
	title: string;
	/** The outline, one element per line. */
	outline: string;
	/** Lines left out by the size cap. */
	cut: number;
	/** Long lists and tables shortened (each says how to see the rest). */
	folded: number;
	/** The walk ran out of time: the end of the page is missing. */
	stopped: boolean;
	/** With `find`: the matching lines (all, also those not shown). */
	matches?: number;
}

export interface RunResult {
	key: string;
	url: string;
	steps: StepResult[];
	/** A step ran that would have asked: "Never ask" is on (`RunRequest.neverAsk`). */
	unasked?: true;
	/** The run stopped before step `index`: a question to ask. */
	ask?: AskAnswer;
	/**
	 * The run stopped at step `index` with an error for the AI app.
	 * `stale`: the page key or a step's reference no longer names what the
	 * snapshot showed; `snapshot` then has the page as it is now (`page`),
	 * or the element as it is now (`element`: its name changed, nothing
	 * else), so the AI app can go on without another call.
	 */
	error?: {
		index: number;
		message: string;
		stale?: "page" | "element";
		/**
		 * A hard rule refuses the step, whatever the user says (with
		 * `describe`); `focus`: a key without an element, refused for where
		 * the focus is.
		 */
		refused?: true | "focus";
		/** The page is not the one a batch was allowed on; none of its steps ran. */
		changed?: true;
	};
	/**
	 * The batch ended before step `index` (it and those after it not done)
	 * though nothing failed: the page did not react, the user allowed one
	 * step, or the user is using the page.
	 */
	ended?: { index: number; message: string };
	/**
	 * With `moved`, after a step the user allowed: of the steps left only the
	 * waits right after it may still run. The worker gives it back with the
	 * batch's next run (`RunRequest.waitsOnly`).
	 */
	waitsOnly?: string;
	snapshot?: Snapshot;
	/** No snapshot: the address changed during the steps (the worker checks the new one). */
	moved?: string;
	/** The highest ref number given out in this document so far. */
	lastRef?: number;
	/** With `changes` in the request: what changed ("Nothing changed." when nothing did). */
	changes?: string;
	/**
	 * Too many changes to list: `changes` is the part of the page they are
	 * all in, as it is now (`part`), or the first of them with where the
	 * rest are (`cut`).
	 */
	changesAs?: "part" | "cut";
	/** With `changes` in the request: too many to list (or not known), so `snapshot` instead. */
	tooManyChanges?: boolean;
}

/** The control script's answer when it is not in the page yet. */
export const NOT_INSTALLED = "tab-mcp-control-missing";
