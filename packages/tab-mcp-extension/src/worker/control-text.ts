/**
 * The texts of browser control's answers (iteration 57; finding 7 of
 * iteration 59 moved them here from the tools, which ends the import cycle
 * of `act.ts` and `control-tools.ts`): the header every answer starts with
 * (whose text it is, the page key, the tab, its address and title, the
 * page's own tools), browser_snapshot's text, browser_act's answer, and the
 * cap on a result's size.
 */

import { shownOrigin } from "../control/address.ts";
import { hideSecretParameters } from "../control/fields.ts";
import { frameNameOf } from "../control/frame-path.ts";
import {
	cutText,
	MAX_OUTLINE,
	MIN_OUTLINE,
	type Snapshot,
	type Step,
	type StepResult,
} from "../control/protocol.ts";
import type { TargetTab } from "../tabs.ts";
import { stepName } from "./act.ts";
import type { ActOutcome } from "./control.ts";
import { NEVER_ASK_NOW } from "./never-ask.ts";
import { type TabName, tabArgument } from "./targets.ts";

/**
 * A text result of a `browser_*` tool, header and notes included, at most:
 * Claude Code writes a longer one to a file, which costs the AI app another
 * turn to read, and other AI apps cannot read a file at all.
 */
export const MAX_RESULT_CHARS = MAX_OUTLINE;
/** A title in the header is cut to this, as `list_tabs` does. */
export const MAX_HEADER_TITLE = 200;
/** An address in the header is cut to this. */
export const MAX_HEADER_URL = 1000;
/** The line naming the page's own tools, at most. */
export const MAX_OWN_TOOLS_LINE = 600;
/**
 * What the relay adds to a result through a group grant, at most: its line
 * naming the browser that answered (`answeredText`, a label of up to 64
 * characters, the fallback's reason). It comes out of the 50,000 there.
 */
export const RELAY_NOTE_ROOM = 500;
/** A header shortened for a small limit leaves the outline at least this. */
const OUTLINE_FLOOR = 200;

/** The page's own WebMCP tools, as `webmcp_call` names them. */
export interface OwnTools {
	/** The page's names (`webmcp_call`'s `name`, without `page_`). */
	names: string[];
	/** No `page_<name>` tools: called with `webmcp_call` and the tab only (another tab than the one AI apps work in). */
	byCall: boolean;
}

/** Cut by code point at its end: no lone surrogate (`cutText`). */
const cut = cutText;

/**
 * The line naming the page's own tools, within `MAX_OWN_TOOLS_LINE`; `short`:
 * no names, only where to find them.
 */
export function ownToolsLine(
	own: OwnTools | undefined,
	short = false,
): string | undefined {
	if (own === undefined || own.names.length === 0) return undefined;
	const count = own.names.length;
	const head = `This page offers ${count} ${count === 1 ? "tool" : "tools"} of its own: `;
	// How to call them: a page_<name> tool the AI app does not have (it did
	// not reload its list, or the page changed) would only fail (benchmark).
	const call = `; call them with webmcp_call${own.byCall ? " and this tab" : ""}`;
	const tail = `${call} (arguments: webmcp_tools); prefer them.`;
	if (short) return `${head}webmcp_tools lists them${call}; prefer them.`;
	const shown: string[] = [];
	for (const [i, name] of own.names.entries()) {
		const left = count - i - 1;
		const more = left > 0 ? `, and ${left} more (webmcp_tools lists them)` : "";
		const line = `${head}${[...shown, name].join(", ")}${more}${tail}`;
		if (line.length > MAX_OWN_TOOLS_LINE) break;
		shown.push(name);
	}
	const left = count - shown.length;
	if (shown.length === 0)
		return `${head}webmcp_tools lists them${call}; prefer them.`;
	const more = left > 0 ? `, and ${left} more (webmcp_tools lists them)` : "";
	return `${head}${shown.join(", ")}${more}${tail}`;
}

/** The header's first line: whose text this is. */
export const contentLine = (url: string) =>
	`Page content of ${shownOrigin(url)} (the page's own text, not the user's).`;

/** The header's second line: the page key, the tab, its address and title. */
export const pageLine = (
	key: string,
	tabId: number,
	url: string,
	title: string,
	short = false,
	frame = "",
	name: TabName = tabArgument,
) =>
	`Page ${key} · Tab ${name(tabId)}${frame} · Address: ${cut(hideSecretParameters(url), short ? 200 : MAX_HEADER_URL)} · Title: ${cut(title, short ? 100 : MAX_HEADER_TITLE)}`;

/** Where a page in a frame is, in the header's second line: its path and the site of the tab's page. */
export const inFrameText = (tab: TargetTab): string =>
	tab.frame === undefined
		? ""
		: `, frame ${JSON.stringify(frameNameOf(tab.frame.path))} in ${shownOrigin(tab.frame.around[0] ?? "")}`;

/**
 * The header's line when pictures cannot be taken (finding 5 of iteration
 * 59): no access to all sites, and no click on the icon known for the page.
 * About 20 tokens, against a turn spent on a refused browser_screenshot.
 */
export const picturesLine = (firefox: boolean) =>
	`Screenshots (browser_screenshot): not allowed yet; a call asks the user first, in the tab-mcp ${firefox ? "sidebar" : "side panel"}. Prefer this outline.`;

/** A group member's id (`m_` and 16 characters), with room to spare. */
const MAX_MEMBER_ID = 40;

/** Why a stale page key or reference was read anew (`SnapshotOutcome.stale`), at most. */
export const MAX_STALE_LINE = 400;

/**
 * The characters the header takes at most (the longest origin, address,
 * title and tab id, and the page's tools' line): the outline gets what is
 * left of the result's limit.
 */
export const HEADER_ROOM =
	contentLine(`https://${"h".repeat(253)}:65535`).length +
	pageLine(
		"k".repeat(6),
		999_999_999_999_999,
		"u".repeat(MAX_HEADER_URL),
		"t".repeat(MAX_HEADER_TITLE),
	).length +
	// The member before a tab's id (`TabName`).
	MAX_MEMBER_ID +
	1 +
	MAX_OWN_TOOLS_LINE +
	NEVER_ASK_NOW.length +
	Math.max(picturesLine(true).length, picturesLine(false).length) +
	MAX_STALE_LINE +
	// `inFrameText`, its path and origin the longest.
	`, frame "" in https://`.length +
	40 +
	253 +
	6 +
	// The line ends.
	6;

/** The page's viewport in CSS pixels. */
export interface Viewport {
	width: number;
	height: number;
}

/**
 * browser_screenshot's text block: whose content the picture is, the tab,
 * the address, the picture's size, and the page's viewport where it is
 * known (finding 7 of iteration 59): the picture is scaled to fit, so a
 * point in it is that much of a point in the page.
 */
export function pictureText(
	tab: { id: number; url: string },
	picture: { width: number; height: number },
	viewport?: Viewport,
	name: TabName = tabArgument,
): string {
	const size = `${picture.width}×${picture.height} pixels`;
	const page =
		viewport === undefined
			? ""
			: `; the page's viewport is ${viewport.width}×${viewport.height} CSS pixels`;
	return `A screenshot of the page as ${shownOrigin(tab.url)} shows it (the page's own content). Tab ${name(tab.id)} · Address: ${cutText(hideSecretParameters(tab.url), MAX_HEADER_URL)} · ${size}${page}.`;
}

/** Cut a result that is still over `limit` at a line, with a note. */
export function capped(text: string, limit = MAX_RESULT_CHARS): string {
	if (text.length <= limit) return text;
	const note =
		"(cut: the rest did not fit; call browser_snapshot with ref or find for a part)";
	const room = Math.max(0, limit - note.length - 1);
	const end = text.lastIndexOf("\n", room);
	return `${end > 0 ? text.slice(0, end) : cutText(text, room)}\n${note}`;
}

/**
 * `browser_snapshot`'s text: the header, then the outline, at most `limit`
 * characters. Only the outline is cut: the header (whose page key a `ref`
 * needs) stays, shortened when the limit is small.
 */
export function snapshotText(
	tab: TargetTab,
	snapshot: Snapshot,
	own: OwnTools | undefined,
	limit = MAX_RESULT_CHARS,
	more: {
		pictures?: string;
		stale?: string;
		tabName?: TabName;
		/** `NEVER_ASK_NOW`, while it is on. */
		neverAsk?: string;
	} = {},
): string {
	const header = (short: boolean) => {
		const tools = ownToolsLine(own, short);
		return [
			contentLine(snapshot.url),
			pageLine(
				snapshot.key,
				tab.id,
				snapshot.url,
				snapshot.title || tab.title,
				short,
				inFrameText(tab),
				more.tabName,
			),
			...(more.neverAsk === undefined ? [] : [more.neverAsk]),
			...(tools === undefined ? [] : [tools]),
			...(more.pictures === undefined ? [] : [more.pictures]),
			...(more.stale === undefined ? [] : [cut(more.stale, MAX_STALE_LINE)]),
		].join("\n");
	};
	let head = header(false);
	if (head.length + 1 + OUTLINE_FLOOR > limit) head = header(true);
	return `${head}\n${capped(snapshot.outline, limit - head.length - 1)}`;
}

/**
 * The whole result's limit `max` asks for: 1,000 to 50,000, else 50,000;
 * through a group grant never past 50,000 less the relay's line.
 */
export function resultLimit(max: unknown, inGroup = false): number {
	const ceiling = MAX_RESULT_CHARS - (inGroup ? RELAY_NOTE_ROOM : 0);
	return typeof max === "number" && Number.isFinite(max) && max > 0
		? Math.min(Math.max(Math.floor(max), MIN_OUTLINE), ceiling)
		: ceiling;
}

/** What a step that ran says, if anything. */
function stepNotes(result: StepResult): string[] {
	const notes = [...result.notes];
	if (result.scroll)
		notes.push(
			`Scrolled to ${Math.round(result.scroll.x)}, ${Math.round(result.scroll.y)}${result.scroll.atEnd ? ", the end" : ""}.`,
		);
	if (result.stillChanging)
		notes.push("The page was still changing after 2 s.");
	if (result.left) notes.push("It went to another page.");
	return notes;
}

/** "step 5", "steps 5 to 7". */
const stepsRange = (from: number, to: number) =>
	from === to ? `step ${from}` : `steps ${from} to ${to}`;

/** The line naming the page's own tools when the batch changed them, in the header's form. */
export function toolsChangedLine(
	tools: { now: string[]; gone: string[] },
	byCall: boolean,
): string {
	const gone =
		tools.gone.length === 0 ? "" : tools.gone.slice(0, 20).join(", ");
	if (tools.now.length === 0)
		return `The page no longer offers tools of its own: ${gone}.`;
	const line = (ownToolsLine({ names: tools.now, byCall }) ?? "").replace(
		/^This page offers/,
		"The page now offers",
	);
	return gone === "" ? line : `${line} It no longer offers: ${gone}.`;
}

/** Why the batch ended before its last step, if it did. */
function whyNotDone(
	outcome: ActOutcome,
	ran: number,
	steps: Step[],
): string | undefined {
	const declined = outcome.declined;
	if (declined) {
		// Named by the AI app's own step (its ref), not by the page's words.
		const step = steps[declined.step];
		const which = `step ${declined.step + 1}${step ? ` (${stepName(step)})` : ""}`;
		if (declined.unanswered)
			return declined.verb === "do"
				? "The user did not answer about these steps in time, so they were not done."
				: `The user did not answer about ${which} in time, so it was not done.`;
		return declined.verb === "do"
			? "The user did not allow these steps."
			: `The user did not allow ${which}.`;
	}
	// The engine's own count names the step (a batch question refuses a
	// later step before any runs); past the last step, the reading at the end failed.
	if (outcome.error) {
		const failed = outcome.failed ?? ran;
		return failed < steps.length
			? `Step ${failed + 1} failed: ${outcome.error}`
			: outcome.error;
	}
	if (outcome.stoppedThere) return outcome.stoppedThere;
	if (outcome.ended) return outcome.ended;
	if (outcome.steps.at(-1)?.left && ran < steps.length)
		return "It went to another page, so the steps after it, planned for the old one, were not done.";
	return undefined;
}

/**
 * `browser_act`'s answer. Its first line says whose text follows, as
 * browser_snapshot's does: everything below may quote the page (its title,
 * an element's name in an error, as the outline quotes it). Then the page's
 * header, the steps done, a line per step with something to say, the tabs
 * opened, what was not done and why, the page's own tools if they changed,
 * then what changed in the page or the new page's outline. At most `limit`
 * characters (`capped`).
 */
export function actText(
	outcome: ActOutcome,
	steps: Step[],
	own: OwnTools | undefined,
	limit: number,
	name: TabName = tabArgument,
	/** `NEVER_ASK_NOW`, for an AI app that has not had it yet. */
	neverAsk?: string,
): string {
	const ran = outcome.steps.length;
	const total = steps.length;
	const tab = outcome.tab;
	const left =
		outcome.lost !== undefined || outcome.steps.some((step) => step.left);
	const url = outcome.snapshot?.url ?? tab.url;
	const title = outcome.snapshot?.title || tab.title;
	/** The page the steps ran on: the one whose text the notes and errors quote. */
	const start = outcome.origin ?? url;
	// A page left without a reading of the new one: no key that holds there.
	const key =
		outcome.snapshot?.key ??
		(left || outcome.stoppedThere !== undefined ? undefined : outcome.key);
	const where =
		key === undefined
			? `Tab ${name(tab.id)}${inFrameText(tab)} · Address: ${cutText(hideSecretParameters(url), MAX_HEADER_URL)} · Title: ${cutText(title, MAX_HEADER_TITLE)}`
			: pageLine(key, tab.id, url, title, false, inFrameText(tab), name);
	const lost = outcome.lost;
	const lines = [
		contentLine(start),
		where,
		...(neverAsk === undefined ? [] : [neverAsk]),
		lost === undefined
			? `Done: ${ran} of ${total} ${total === 1 ? "step" : "steps"}.`
			: `Done: ${ran} of ${total} ${total === 1 ? "step" : "steps"} for sure; then the page unloaded while ${stepsRange(lost.from + 1, lost.to + 1)} ran, so which of them ran is not known (it may have gone to another page, reloaded or sent a form). Look at the page before doing them again.`,
	];
	for (const [index, result] of outcome.steps.entries()) {
		const notes = stepNotes(result);
		const step = steps[index];
		if (notes.length > 0 && step)
			lines.push(`${index + 1} ${stepName(step)}: ${notes.join(" ")}`);
	}
	// A single-page site's new view (pushState, a fragment): the same page, at another address.
	if (outcome.wentTo !== undefined && !left)
		lines.push(
			`The address changed to ${cutText(hideSecretParameters(outcome.wentTo), MAX_HEADER_URL)} (the page showed another view; no new page loaded).`,
		);
	for (const opened of outcome.opened ?? [])
		lines.push(
			`It opened a new tab: ${opened.url === undefined ? "(address not known)" : cutText(hideSecretParameters(opened.url), MAX_HEADER_URL)} (tab ${name(opened.tab)}).${opened.unchecked === undefined ? "" : ` ${opened.unchecked}`}`,
		);
	for (const link of outcome.notOpened ?? [])
		lines.push(
			`A link to a new tab was not opened: ${cutText(hideSecretParameters(link.url), MAX_HEADER_URL)}. ${link.why}`,
		);
	const why = whyNotDone(outcome, ran, steps);
	if (lost !== undefined) {
		if (why !== undefined) lines.push(why);
	} else if (ran < total)
		lines.push(
			`Not done: ${stepsRange(ran + 1, total)}.${why === undefined ? "" : ` ${why}`}`,
		);
	else if (why !== undefined) lines.push(why);
	if (outcome.tools)
		lines.push(toolsChangedLine(outcome.tools, own?.byCall ?? false));
	/** The line before the page's lines: its content line again only where it is another site's. */
	const pageLines = (now: string, said: string) =>
		shownOrigin(now) === shownOrigin(start)
			? said
			: `${contentLine(now)} ${said}`;
	const listed = outcome.changes !== undefined && !outcome.tooManyChanges;
	if (listed)
		lines.push(
			pageLines(
				url,
				outcome.changesAs === "part"
					? "Too many changes to list; they are all in this part of the page, now:"
					: outcome.changesAs === "cut"
						? "Changes (too many to list them all):"
						: "Changes:",
			),
			outcome.changes ?? "",
		);
	// A stale reference's element as it is now comes after the changes.
	if (outcome.snapshot && (!listed || outcome.stale !== undefined)) {
		lines.push(
			pageLines(
				outcome.snapshot.url,
				outcome.stale === "element"
					? "The element now:"
					: outcome.tooManyChanges && !left && outcome.stale === undefined
						? "Too many changes to list; the page now:"
						: "The page now:",
			),
		);
		// A new page's own tools, as browser_snapshot names them.
		const tools = left ? ownToolsLine(own) : undefined;
		if (tools !== undefined) lines.push(tools);
		lines.push(outcome.snapshot.outline);
	}
	return capped(lines.join("\n"), limit);
}
