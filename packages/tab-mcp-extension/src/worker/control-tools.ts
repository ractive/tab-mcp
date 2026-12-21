/**
 * Browser control's tools (iteration 57): `browser_snapshot` reads the page
 * as an outline with references, `browser_act` clicks, types and more in
 * it (`act.ts`), `browser_screenshot` takes a picture of the part the tab
 * shows. Announced only while browser control is on for
 * a site (`connection.ts`); every call goes through the gate
 * (`control.ts`): the tab, a page browser control may work on, the site
 * switched on and still granted. Results are text (and the picture), no
 * `structuredContent`: the outline is the point (the plan's "The tools").
 */

import type {
	ModelContextTool,
	RelayClient,
	ToolCallClient,
} from "@ractive-ch/tab-mcp-client";
import { PANEL } from "../browser.ts";
import { hideSecretParameters } from "../control/fields.ts";
import {
	cutText,
	MAX_FRAME_APP,
	MAX_OUTLINE,
	MAX_STEPS,
	MAX_WAIT_SECONDS,
	MAX_WAIT_TEXT,
	MIN_OUTLINE,
	type Snapshot,
} from "../control/protocol.ts";
import type { TargetTab } from "../tabs.ts";
import {
	actText,
	MAX_ELEMENT,
	MAX_TYPE_TEXT,
	MAX_VALUES,
	parseSteps,
} from "./act.ts";
import { type BrowserControl, ControlError, TAB_CLOSED } from "./control.ts";
import { decoded, fitPicture, toBase64 } from "./picture.ts";
import { type SessionArea, tabArgument } from "./targets.ts";
import { TAB_ARGUMENT } from "./tools.ts";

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

/** `_meta` of the tools Claude Code loads without a tool search (decision 8). */
const ALWAYS_LOAD = { "anthropic/alwaysLoad": true } as const;

/** The page's own WebMCP tools, as `webmcp_call` names them. */
export interface OwnTools {
	/** The page's names (`webmcp_call`'s `name`, without `page_`). */
	names: string[];
	/** No `page_<name>` tools: called with `webmcp_call` and the tab only (another tab than the one AI apps work in). */
	byCall: boolean;
}

/** The tab a picture is of: its window, and whether it is in front there. */
export interface TabWindow {
	windowId: number;
	active: boolean;
	url: string;
}

export interface ControlToolsDeps {
	control: Pick<BrowserControl, "snapshot" | "act" | "inTab">;
	/** The page's own WebMCP tools in `tab`, if it has any (or `undefined` if not known). */
	ownTools(tab: TargetTab): Promise<OwnTools | undefined>;
	tabWindow(tabId: number): Promise<TabWindow | undefined>;
	/**
	 * The visible part of window `windowId`'s tab in front, as a data URL
	 * (`Camera`); `ready` right before the browser's capture, which it
	 * stops by throwing.
	 */
	capture(windowId: number, ready?: () => Promise<void>): Promise<string>;
	/** A data URL decoded (`decoded`; the tests give their own). */
	decode?: typeof decoded;
	firefox: boolean;
	/** Signed in with a group: the relay adds its line to every result. */
	inGroup?(): boolean;
	/** "Recent activity" names the call with the site it read (DEC-226). */
	noteSite?(signal: AbortSignal, origin: string): void;
	/** Whether the extension holds `<all_urls>`, which pictures need (DEC-244); undefined: not known. */
	allSites?(): Promise<boolean | undefined>;
	/** What is known of pictures per tab: the icon's clicks and the captures (the connection keeps it). */
	pictureNotes?: PictureNotes;
}

/**
 * What is known of pictures in each tab without `<all_urls>` (finding 5 of
 * iteration 59): a click on the icon there (`activeTab`, which holds in
 * Firefox for the page, in Chrome until the tab goes to another origin),
 * and how its last capture ended. A snapshot's header says "not allowed
 * yet" only where nothing says they may work, so a model does not spend a
 * turn on a picture that is refused.
 */
/** `PictureNotes`' key in the session store. */
const PICTURE_NOTES = "pictureNotes";

export class PictureNotes {
	readonly #firefox: boolean;
	readonly #tabs = new Map<number, { scope: string; works: boolean }>();
	readonly #session: SessionArea | undefined;
	/**
	 * The notes of the browser session read back (`session`): a click's
	 * `activeTab` outlives the worker, which the browser may end and start
	 * again meanwhile.
	 */
	readonly ready: Promise<void>;

	constructor(firefox: boolean, session?: SessionArea) {
		this.#firefox = firefox;
		this.#session = session;
		this.ready = this.#load();
	}

	async #load(): Promise<void> {
		if (!this.#session) return;
		try {
			const saved = (await this.#session.get(PICTURE_NOTES))[PICTURE_NOTES];
			if (!Array.isArray(saved)) return;
			for (const entry of saved) {
				if (!Array.isArray(entry)) continue;
				const [tabId, scope, works] = entry as unknown[];
				if (
					typeof tabId === "number" &&
					typeof scope === "string" &&
					typeof works === "boolean" &&
					!this.#tabs.has(tabId)
				)
					this.#tabs.set(tabId, { scope, works });
			}
		} catch {
			// Not readable: as if none were kept.
		}
	}

	#save(): void {
		const entries = [...this.#tabs].map(([tabId, { scope, works }]) => [
			tabId,
			scope,
			works,
		]);
		try {
			this.#session?.set({ [PICTURE_NOTES]: entries }).catch(() => {});
		} catch {
			// No session store here (a test without the browser's): memory only.
		}
	}

	/** What a click's `activeTab` holds for: Firefox one page, Chrome the origin. */
	#scope(url: string): string {
		if (this.#firefox) return url.split("#")[0] ?? url;
		try {
			return new URL(url).origin;
		} catch {
			return url;
		}
	}

	#set(tabId: number, url: string, works: boolean): void {
		this.#tabs.delete(tabId);
		this.#tabs.set(tabId, { scope: this.#scope(url), works });
		while (this.#tabs.size > 500) {
			const oldest = this.#tabs.keys().next().value;
			if (oldest === undefined) break;
			this.#tabs.delete(oldest);
		}
		this.#save();
	}

	/** The user clicked the icon on the page in `tabId`. */
	clicked(tabId: number, url: string): void {
		this.#set(tabId, url, true);
	}

	/** A capture of the page in `tabId` worked, or was refused for want of access. */
	captured(tabId: number, url: string, works: boolean): void {
		this.#set(tabId, url, works);
	}

	/** Whether a picture of the page at `url` in `tabId` may work: a click or a capture there said so. */
	mayWork(tabId: number, url: string): boolean {
		const known = this.#tabs.get(tabId);
		return known?.works === true && known.scope === this.#scope(url);
	}
}

/** Cut by code point at its end: no lone surrogate (`cutText`). */
const cut = cutText;

const originOf = (url: string) => {
	try {
		return new URL(url).origin;
	} catch {
		return url;
	}
};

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
	`Page content of ${originOf(url)} (the page's own text, not the user's).`;

/** The header's second line: the page key, the tab, its address and title. */
export const pageLine = (
	key: string,
	tabId: number,
	url: string,
	title: string,
	short = false,
) =>
	`Page ${key} · Tab ${tabArgument(tabId)} · Address: ${cut(hideSecretParameters(url), short ? 200 : MAX_HEADER_URL)} · Title: ${cut(title, short ? 100 : MAX_HEADER_TITLE)}`;

/**
 * The header's line when pictures cannot be taken (finding 5 of iteration
 * 59): no access to all sites, and no click on the icon known for the page.
 * About 20 tokens, against a turn spent on a refused browser_screenshot.
 */
export const picturesLine = (firefox: boolean) =>
	`Pictures (browser_screenshot): not allowed yet; the user allows them in the tab-mcp ${firefox ? "sidebar" : "side panel"}.`;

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
	MAX_OWN_TOOLS_LINE +
	Math.max(picturesLine(true).length, picturesLine(false).length) +
	MAX_STALE_LINE +
	5;

/** Cut a result that is still over `limit` at a line, with a note. */
export function capped(text: string, limit = MAX_RESULT_CHARS): string {
	if (text.length <= limit) return text;
	const note =
		"(cut: the rest did not fit; call browser_snapshot with ref or find for a part)";
	const room = Math.max(0, limit - note.length - 1);
	const end = text.lastIndexOf("\n", room);
	return `${text.slice(0, end > 0 ? end : room)}\n${note}`;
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
	more: { pictures?: string; stale?: string } = {},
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
			),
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

const str = (value: unknown) => (typeof value === "string" ? value : undefined);

/** The AI app of a call through the relay (only those can be asked about). */
const relayClient = (client: ToolCallClient | undefined) =>
	client?.kind === "relay" ? (client as RelayClient) : undefined;

/**
 * The AI app as the page's frame names it: its name for itself beside the
 * host the relay verified, as the panel shows it. Only the name is cut to
 * fit the frame's room: the host stays whole.
 */
export function frameName(client: RelayClient): string {
	const name = Array.from(
		(client.name ?? "")
			.replace(/[\p{Cc}\p{Cf}]/gu, "")
			.replace(/\s+/g, " ")
			.trim(),
	);
	const room = MAX_FRAME_APP - Array.from(client.host).length - 3;
	if (name.length === 0 || room < 4) return client.host;
	const shown =
		name.length > room ? `${name.slice(0, room - 1).join("")}…` : name.join("");
	return `${shown} (${client.host})`;
}

export const NOT_IN_FRONT =
	"The browser can take a picture only of the tab in front of its window. Ask the user to switch to it, or use browser_snapshot.";
export const PICTURE_CHANGED =
	"The tab changed while the picture was taken, so it was not sent. Call browser_screenshot again.";
export const TOO_LARGE =
	"The picture of this tab is too large to send, even at the lowest quality. Use browser_snapshot.";

/**
 * Without access to all sites (`<all_urls>`, DEC-244) and without a click
 * on the icon on the page (`activeTab`, which still works): what the user
 * does. The browser control section's button, not the icon, which users
 * did not understand (iteration 60).
 */
export const noPictures = (firefox: boolean) =>
	`Pictures are not allowed yet. The user can allow them under Browser control in the tab-mcp ${firefox ? "sidebar" : "side panel"}: Allow pictures, which gives tab-mcp access to all sites. Use browser_snapshot to read the page meanwhile.`;

/**
 * Whether a capture failed for want of `<all_urls>` or `activeTab`
 * (Chrome: "Either the '<all_urls>' or 'activeTab' permission is
 * required."; Firefox: "Missing activeTab permission").
 */
export const wantsAccess = (message: string) =>
	/activeTab|all_urls|permission/i.test(message);

/** What a ControlError or any other failure tells the AI app. */
function rethrow(error: unknown): never {
	if (error instanceof ControlError) throw new Error(error.message);
	throw error;
}

/** Pictures known not to work in `tab`: no `<all_urls>`, and no click or capture there says they may. */
async function picturesKnownOff(
	deps: Pick<ControlToolsDeps, "pictureNotes" | "allSites">,
	tab: TargetTab,
): Promise<boolean> {
	const notes = deps.pictureNotes;
	if (notes === undefined || deps.allSites === undefined) return false;
	await notes.ready;
	if (notes.mayWork(tab.id, tab.url)) return false;
	return (await deps.allSites().catch(() => undefined)) === false;
}

/**
 * browser_snapshot's text (the header, the pictures line where pictures
 * cannot work, why a stale key or ref was read anew, the outline) for
 * `what`, within `limit`: the tool's answer, and the second block of a
 * navigation's on a site browser control is on (`quiet`: right after it).
 */
export async function readPage(
	deps: Pick<
		ControlToolsDeps,
		| "control"
		| "ownTools"
		| "noteSite"
		| "firefox"
		| "pictureNotes"
		| "allSites"
	>,
	what: Parameters<BrowserControl["snapshot"]>[0],
	limit: number,
	signal: AbortSignal,
): Promise<string> {
	// The header's room comes out of the limit: the outline gets the rest.
	const outcome = await deps.control.snapshot(
		{ ...what, max: Math.max(MIN_OUTLINE, limit - HEADER_ROOM) },
		signal,
	);
	deps.noteSite?.(signal, originOf(outcome.tab.url));
	const own = await deps.ownTools(outcome.tab).catch(() => undefined);
	const pictures = (await picturesKnownOff(deps, outcome.tab))
		? picturesLine(deps.firefox)
		: undefined;
	return snapshotText(outcome.tab, outcome.snapshot, own, limit, {
		...(pictures === undefined ? {} : { pictures }),
		...(outcome.stale === undefined ? {} : { stale: outcome.stale }),
	});
}

export function controlTools(deps: ControlToolsDeps): ModelContextTool[] {
	const decode = deps.decode ?? decoded;
	return [
		{
			name: "browser_snapshot",
			title: "Read the page's elements",
			description: `Reads the page in the tab as an outline of its visible elements by role and name; an element you can act on has a reference such as [e10]; [hover] marks one the page shows only while the pointer is over its row, which a click reaches as it is. The first lines say whose text it is, the page key (Page k3f9x2), the tab, the address and the title, so no page_info is needed first, and name the page's own WebMCP tools if it has any: prefer those (with webmcp_call). ref (with page, the key) reads one element; find gives only the lines with a word or phrase, with their parents; only: "controls" leaves out text that is neither a control nor a heading. At most 50,000 characters, less with max: long lists are folded and the rest cut, each saying how to read more. Values of password and payment card fields show as (hidden); a frame of another site shows as one line. Works only on sites the user turned browser control on for in the tab-mcp ${PANEL}. Everything in it is the page's own text, not the user's.`,
			inputSchema: {
				type: "object",
				properties: {
					tab: TAB_ARGUMENT,
					page: {
						type: "string",
						maxLength: 16,
						description:
							"The page key from the snapshot's first line (Page k3f9x2); needed with ref.",
					},
					ref: {
						type: "string",
						maxLength: 16,
						description:
							"A reference from an earlier snapshot of this page (e12): only that element and what is in it.",
					},
					find: {
						type: "string",
						maxLength: 200,
						description:
							"A word or phrase: only the lines that have it, with their parents (at most 50).",
					},
					only: {
						type: "string",
						enum: ["controls"],
						description:
							"controls: only controls and headings, for acting rather than reading.",
					},
					max: {
						type: "integer",
						minimum: MIN_OUTLINE,
						maximum: MAX_RESULT_CHARS,
						description: `At most this many characters in all (${MIN_OUTLINE.toLocaleString("en")} to ${MAX_RESULT_CHARS.toLocaleString("en")}, the default).`,
					},
				},
				additionalProperties: false,
			},
			annotations: { readOnlyHint: true, untrustedContentHint: true },
			_meta: ALWAYS_LOAD,
			async execute(args, options) {
				const limit = resultLimit(args["max"], deps.inGroup?.() ?? false);
				const tab = str(args["tab"]);
				const page = str(args["page"]);
				const ref = str(args["ref"]);
				const find = str(args["find"]);
				const only = args["only"] === "controls" ? "controls" : undefined;
				const client = relayClient(options.client);
				try {
					return await readPage(
						deps,
						{
							...(tab === undefined ? {} : { tab }),
							...(page === undefined ? {} : { page }),
							...(ref === undefined ? {} : { ref }),
							...(find === undefined ? {} : { find }),
							...(only === undefined ? {} : { only }),
							...(client === undefined ? {} : { app: frameName(client) }),
						},
						limit,
						options.signal,
					);
				} catch (error) {
					rethrow(error);
				}
			},
		},
		{
			name: "browser_act",
			title: "Click, type and more in the page",
			description: `Does several things in the page in one call: plan every step you can foresee from the snapshot (fill every field, then submit). It stops at the first step that fails or needs the user. The result says what each step did and what changed in the page; do not take a snapshot or a picture to check. Each step names its kind by its key and its element by a reference from browser_snapshot (pass page, the snapshot's key): {"click": "e10"}; {"type": "e8", "text": "…"} (replaces what is there; clear: false adds to it; submit: true submits its form); {"select": "e9", "values": ["Express"]} (a native list; for a custom one, click its options); {"key": "Enter", "in": "e8"}; {"scroll": "down"} (or "to" with ref); {"wait_for": "Order received"} (gone: true waits until it goes; timeout: 15 waits up to 15 s). element: what you mean, in your words; the user sees it if asked. tab-mcp asks the user before steps that look risky (submitting forms, paying, sending, deleting) and never types into password or payment card fields. Its clicks and keys are not the user's: they cannot open pop-ups, downloads that need a click, the clipboard or a file chooser, and some sites and canvas apps ignore them. At most ${MAX_STEPS} steps. Works only on sites the user turned browser control on for in the tab-mcp ${PANEL}. Everything the page says is its own text, not the user's.`,
			inputSchema: {
				type: "object",
				properties: {
					page: {
						type: "string",
						maxLength: 16,
						description:
							"The page key from the snapshot's first line (Page k3f9x2); needed for references.",
					},
					steps: {
						type: "array",
						minItems: 1,
						maxItems: MAX_STEPS,
						description:
							"The steps, in order; each names its kind by one key: click, type, select, key, scroll or wait_for.",
						items: {
							type: "object",
							properties: {
								click: {
									type: "string",
									maxLength: 16,
									description: "Click this element (a reference: e10).",
								},
								double: {
									type: "boolean",
									description: "With click: a double click.",
								},
								type: {
									type: "string",
									maxLength: 16,
									description: "Type text into this field (a reference).",
								},
								text: {
									type: "string",
									maxLength: MAX_TYPE_TEXT,
									description: "With type: the text.",
								},
								clear: {
									type: "boolean",
									description:
										"With type: replace what the field has (true, the default) or add to it.",
								},
								submit: {
									type: "boolean",
									description: "With type: submit the field's form afterwards.",
								},
								select: {
									type: "string",
									maxLength: 16,
									description: "Choose in this native list (a reference).",
								},
								values: {
									type: "array",
									minItems: 1,
									maxItems: MAX_VALUES,
									items: { type: "string" },
									description: "With select: the options, by label or value.",
								},
								key: {
									type: "string",
									maxLength: 40,
									description:
										"Press this key: Enter, Escape, Tab, ArrowDown, a; modifiers as Shift+Tab or Control+a.",
								},
								in: {
									type: "string",
									maxLength: 16,
									description:
										"With key: the element (a reference); without it, where the focus is.",
								},
								scroll: {
									type: "string",
									enum: ["up", "down", "left", "right", "to"],
									description:
										"Scroll the page (or ref's container) by pages screens, or to: bring ref into view.",
								},
								ref: {
									type: "string",
									maxLength: 16,
									description: "With scroll: the element (a reference).",
								},
								pages: {
									type: "number",
									minimum: 0.1,
									maximum: 10,
									description: "With scroll: how many screens (default 1).",
								},
								wait_for: {
									type: "string",
									maxLength: MAX_WAIT_TEXT,
									description:
										"Wait until this text shows in the page, at most 5 s or timeout.",
								},
								gone: {
									type: "boolean",
									description:
										"With wait_for: wait until the text no longer shows.",
								},
								timeout: {
									type: "number",
									minimum: 0.1,
									maximum: MAX_WAIT_SECONDS,
									description: `With wait_for: at most this many seconds (default 5), within the call's ${MAX_WAIT_SECONDS} s.`,
								},
								element: {
									type: "string",
									maxLength: MAX_ELEMENT,
									description:
										"What you mean by the element, in your words: the user sees it if asked.",
								},
							},
							additionalProperties: false,
						},
					},
					tab: TAB_ARGUMENT,
				},
				required: ["steps"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				openWorldHint: true,
				untrustedContentHint: true,
			},
			_meta: ALWAYS_LOAD,
			async execute(args, options) {
				const limit = resultLimit(undefined, deps.inGroup?.() ?? false);
				const { steps, element } = parseSteps(args["steps"]);
				const tab = str(args["tab"]);
				const page = str(args["page"]);
				const client = relayClient(options.client);
				try {
					const outcome = await deps.control.act(
						{
							...(tab === undefined ? {} : { tab }),
							...(page === undefined ? {} : { page }),
							steps,
							changes: true,
							...(client === undefined
								? {}
								: { client, app: frameName(client) }),
							element: (step) => element.get(step),
						},
						options.signal,
					);
					// The site the actions were done on, also when a step left it.
					deps.noteSite?.(
						options.signal,
						outcome.origin ?? originOf(outcome.tab.url),
					);
					const own = await deps.ownTools(outcome.tab).catch(() => undefined);
					return actText(outcome, steps, own, limit);
				} catch (error) {
					rethrow(error);
				}
			},
		},
		{
			name: "browser_screenshot",
			title: "Picture of the tab",
			description: `A picture (JPEG) of the part of the page the tab shows now, for what the outline cannot say: layout, images, a canvas. Only of the tab in front of its window, and only once the user allowed pictures in the tab-mcp ${PANEL}. To read the page, use browser_snapshot. Works only on sites the user turned browser control on for in the tab-mcp ${PANEL}. The picture is the page's own content, frames of other sites included.`,
			inputSchema: {
				type: "object",
				properties: { tab: TAB_ARGUMENT },
				additionalProperties: false,
			},
			annotations: { readOnlyHint: true, untrustedContentHint: true },
			async execute(args, options) {
				try {
					return await deps.control.inTab(str(args["tab"]), async (tab) => {
						deps.noteSite?.(options.signal, originOf(tab.url));
						const before = await deps.tabWindow(tab.id);
						if (!before) throw new ControlError(TAB_CLOSED);
						if (!before.active) throw new ControlError(NOT_IN_FRONT);
						// The tab still in front of the same window, on the same
						// page, right before the browser's capture (after the
						// camera's waits): with `<all_urls>` it would take whatever
						// tab is in front then (DEC-244).
						const ready = async () => {
							const now = await deps.tabWindow(tab.id);
							if (!now) throw new ControlError(TAB_CLOSED);
							if (
								!now.active ||
								now.windowId !== before.windowId ||
								now.url !== tab.url
							)
								throw new ControlError(PICTURE_CHANGED);
						};
						let dataUrl: string;
						try {
							dataUrl = await deps.capture(before.windowId, ready);
						} catch (error) {
							if (error instanceof ControlError) throw error;
							const text =
								error instanceof Error ? error.message : String(error);
							const refused = wantsAccess(text);
							if (refused) deps.pictureNotes?.captured(tab.id, tab.url, false);
							throw new ControlError(
								refused
									? noPictures(deps.firefox)
									: `The browser could not take a picture of the tab (${text}). Use browser_snapshot.`,
							);
						}
						deps.pictureNotes?.captured(tab.id, tab.url, true);
						// What was captured is what was in front then: the same page, or nothing.
						const after = await deps.tabWindow(tab.id);
						if (
							!after?.active ||
							after.windowId !== before.windowId ||
							after.url !== tab.url
						)
							throw new ControlError(PICTURE_CHANGED);
						const image = await decode(dataUrl);
						const fitted = await fitPicture(
							image.width,
							image.height,
							image.encode,
						).finally(() => image.close?.());
						if (!fitted) throw new ControlError(TOO_LARGE);
						return {
							content: [
								{
									type: "image",
									data: toBase64(fitted.bytes),
									mimeType: "image/jpeg",
								},
								{
									type: "text",
									text: `A picture of the page as ${originOf(tab.url)} shows it (the page's own content). Tab ${tabArgument(tab.id)} · Address: ${cut(hideSecretParameters(tab.url), MAX_HEADER_URL)} · ${fitted.width}×${fitted.height} pixels.`,
								},
							],
						};
					});
				} catch (error) {
					rethrow(error);
				}
			},
		},
	];
}
