/**
 * The navigation tools (iteration 27, DEC-121): `navigate`, `go_back`,
 * `go_forward` and `reload`, for the tab AI apps work in (the tab in front,
 * or the pinned tab, `targets.ts`) or the tab a `tab` argument names, and
 * only while the extension may read it. Within the page's origin they run at once (a link
 * on the page could do the same, and Chrome keeps the extension's access
 * there); to another origin they ask the user first, with Allow and Don't
 * allow only, since a page's result could tell the AI app to go anywhere.
 * A back or forward whose target the content script cannot see (the
 * Navigation API lists only the page's own origin) counts as another origin.
 * Each tool waits for the page to load and answers with its `page_info`, or
 * with why the extension may not read it.
 */

import type {
	ModelContextTool,
	ToolExecuteCallbackOptions,
} from "@ractive-ch/tab-mcp-client";
import { FIREFOX, PANEL } from "../browser.ts";
import { CONTROL_GLOBAL } from "../control/protocol.ts";
import type { PageHistory, PageInfo } from "../messages.ts";
import type { Answer } from "../protocol.ts";
import type { TargetTab } from "../tabs.ts";
import {
	type AppRequest,
	MAX_QUESTIONS_PER_APP,
	QUESTION_TIMEOUT_MS,
} from "./questions.ts";
import { TAB_ARGUMENT, tabOf } from "./tools.ts";

/** A navigation that has not loaded in this time answers that it is still loading. */
export const LOAD_TIMEOUT_MS = 30_000;
/**
 * A navigation that does not start loading within this time counts as done:
 * one within the document (`#section`) never does.
 */
export const QUIET_MS = 1_000;
/** An address longer than this is not opened. */
export const MAX_URL = 8192;
/** The readable mode asks whether the new document can be read this often. */
export const READY_POLL_MS = 100;

export const NAVIGATION_TOOL_NAMES = [
	"navigate",
	"go_back",
	"go_forward",
	"reload",
] as const;

/** What a navigation does to the tab. */
export type Step = { url: string } | "back" | "forward" | "reload";

/** How a navigation ended: loaded, still loading at the time limit, the tab closed. */
export type Loaded = "complete" | "timeout" | "closed";

/** The tab events `waitForLoad` follows. */
export interface TabEvents {
	/** Follow tab `tabId`'s loading status and its closing; returns the end of it. */
	watch(
		tabId: number,
		on: { status(status: string): void; removed(): void },
	): () => void;
	/** Tab `tabId`'s status now, `undefined` if it is gone. */
	status(tabId: number): Promise<string | undefined>;
}

const message = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

/**
 * Run `start` (a navigation of tab `tabId`) and wait until the tab has
 * loaded: status `complete` after `loading`. A navigation that has not
 * started loading `quietMs` after `start` resolved, the tab being complete,
 * counts as done. Rejects with `start`'s error, or when `signal` aborts.
 *
 * Two sources say what the tab is: its status events, which come in order,
 * and status reads, each of which answers what the tab was at some moment
 * between its ask and its answer. So a read counts only if no status event
 * came while it was out: then nothing changed after the moment it saw, and
 * what it says is the tab now. If an event came, the event is the fresher
 * source and the read is dropped. One read is out at a time, and none after
 * the wait has ended.
 *
 * Who decides what:
 * - The read right after `start` resolved only notes a load under way
 *   (`loading`), or a tab gone. Its `complete` never ends the wait: a
 *   navigation may not have begun loading yet.
 * - From the events: `loading` notes a load under way; `complete` once one
 *   has been noted ends the wait. A `complete` before any is ignored: it
 *   may be the end of the load before this navigation.
 * - Every `quietMs` after the first read, a read is made until one counts.
 *   `complete` ends the wait (also a navigation that never started loading,
 *   within the document); `loading` notes a load, whose `complete` comes as
 *   an event after it; a tab gone ends the wait at once, from any read.
 *
 * Why no finished load is lost: an ignored or missed `complete` is
 * followed, `quietMs` later, by a read asked after it. If no event comes
 * while that read is out, it answers `complete` and ends the wait; if one
 * comes, the events go on and a read follows again.
 *
 * Why the wait never ends on a page about to be left: the next page's
 * `loading` is an event. A read out while it comes is dropped, whatever it
 * answers. A read asked after it answers `loading`, or the next page's
 * `complete`.
 *
 * The readable mode (`ready`, browser control's sites only) ends the wait
 * sooner: once the tab shows another document than the one before the
 * navigation (`documentNow`) and it is past `loading`, though images and
 * trackers may still load. The old document never answers yes (it is the
 * one before), so this mode cannot end on a page about to be left either.
 */
export function waitForLoad(
	events: TabEvents,
	tabId: number,
	start: () => Promise<unknown>,
	options: {
		signal: AbortSignal;
		timeoutMs?: number;
		quietMs?: number;
		/**
		 * The readable mode (iteration 59, finding 3): whether the tab shows a
		 * new document that can be read now (past `loading`, its images and
		 * trackers maybe not), asked every `READY_POLL_MS` from `start`'s end;
		 * true ends the wait as `complete` does; undefined: it cannot tell
		 * (no access), so only the status decides.
		 */
		ready?: () => Promise<boolean | undefined>;
	},
): Promise<Loaded> {
	const {
		signal,
		timeoutMs = LOAD_TIMEOUT_MS,
		quietMs = QUIET_MS,
		ready,
	} = options;
	return new Promise<Loaded>((resolve, reject) => {
		let started = false;
		let done = false;
		/** Status events so far: a read that saw one come while it was out is dropped. */
		let seen = 0;
		const timers: ReturnType<typeof setTimeout>[] = [];
		/**
		 * The readable mode's question, one at a time: a new document that
		 * can be read ends the wait. One that does not answer within
		 * `READY_POLL_MS * 10` (a document still loading its scripts) lets
		 * the next be asked; the status still decides meanwhile.
		 */
		const probe = () => {
			if (done || ready === undefined) return;
			let answered = false;
			const next = () => {
				if (answered || done) return;
				answered = true;
				timers.push(setTimeout(probe, READY_POLL_MS));
			};
			const late = setTimeout(next, READY_POLL_MS * 10);
			timers.push(late);
			ready().then(
				(yes) => {
					clearTimeout(late);
					if (done || answered) return;
					if (yes === true) finish("complete");
					else if (yes === false) next();
					// undefined: it cannot tell, so no more questions.
					else answered = true;
				},
				() => {
					clearTimeout(late);
					next();
				},
			);
		};
		const finish = (result: Loaded | Error) => {
			if (done) return;
			done = true;
			unwatch();
			for (const timer of timers) clearTimeout(timer);
			signal.removeEventListener("abort", aborted);
			if (result instanceof Error) reject(result);
			else resolve(result);
		};
		const aborted = () =>
			finish(
				new Error(
					"The call was cancelled; the tab may have started to go to the page.",
				),
			);
		// Before `start`: its first events may come before it resolves.
		const unwatch = events.watch(tabId, {
			status: (status) => {
				seen++;
				if (status === "loading") started = true;
				else if (status === "complete" && started) finish("complete");
			},
			removed: () => finish("closed"),
		});
		/**
		 * The tab's status from a read that counts; `undefined` for a tab that
		 * is gone, `"dropped"` for one that does not count (an event came while
		 * it was out, or the wait ended meanwhile).
		 */
		const read = async (): Promise<string | undefined> => {
			const before = seen;
			const status = await events.status(tabId);
			if (status === undefined) return undefined;
			return done || seen !== before ? "dropped" : status;
		};
		/** The read `quietMs` from now, and again after one that is dropped. */
		const quietRead = () =>
			timers.push(
				setTimeout(async () => {
					if (done) return;
					const now = await read();
					if (done) return;
					if (now === undefined) finish("closed");
					else if (now === "dropped") quietRead();
					else if (now === "complete") finish("complete");
					else if (now === "loading") started = true;
				}, quietMs),
			);
		if (signal.aborted) {
			aborted();
			return;
		}
		signal.addEventListener("abort", aborted, { once: true });
		timers.push(setTimeout(() => finish("timeout"), timeoutMs));
		start().then(
			async () => {
				const status = await read();
				if (done) return;
				if (status === undefined) return finish("closed");
				if (status === "loading") started = true;
				quietRead();
				probe();
			},
			(error: unknown) =>
				finish(error instanceof Error ? error : new Error(message(error))),
		);
	});
}

/** The origin of an http(s) address; `undefined` for any other. */
export function httpOrigin(url: string): string | undefined {
	try {
		const parsed = new URL(url);
		return parsed.protocol === "http:" || parsed.protocol === "https:"
			? parsed.origin
			: undefined;
	} catch {
		return undefined;
	}
}

const cut = (text: string, max: number) =>
	text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * The address `navigate` opens: `raw` resolved against the page in front
 * (`base`), http(s) only, without a user name or password (in
 * `https://shop.example@evil.example` the site is evil.example, which a
 * reader can miss), at most MAX_URL characters. Throws why not.
 */
export function addressFor(raw: string, base: string): URL {
	if (raw.length > MAX_URL)
		throw new TypeError(`The address is longer than ${MAX_URL} characters.`);
	let url: URL;
	try {
		url = new URL(
			raw.trim(),
			httpOrigin(base) === undefined ? undefined : base,
		);
	} catch {
		throw new TypeError(`Not an address: ${JSON.stringify(cut(raw, 200))}.`);
	}
	if (url.protocol !== "http:" && url.protocol !== "https:")
		throw new TypeError(
			`Only http and https addresses can be opened, not ${cut(url.protocol, 40)} ones.`,
		);
	if (url.username !== "" || url.password !== "")
		throw new TypeError(
			"An address with a user name or password is not opened.",
		);
	if (url.href.length > MAX_URL)
		throw new TypeError(`The address is longer than ${MAX_URL} characters.`);
	return url;
}

/** A host in a question's title is cut to this, from its start. */
export const MAX_TITLE_HOST = 48;

/**
 * `host`, cut from its start if long: the end names the site
 * (`…aaaa.evil.example`), which a cut at the end would hide
 * (`shop.example.aaaa…`).
 */
export function hostEnd(host: string): string {
	return host.length > MAX_TITLE_HOST
		? `…${host.slice(host.length - MAX_TITLE_HOST + 1)}`
		: host;
}

/** What the navigation tools need from Chrome. */
export interface NavigationChrome {
	/**
	 * The tab a call goes to: the one `tab` names, else the tab AI apps work
	 * in, the pinned tab or the tab in front (`Targets.forCall`).
	 */
	target(tab?: string): Promise<TargetTab>;
	/** The same, asked again after a question: is it still that tab? */
	current(tab?: string): Promise<TargetTab>;
	/** Tab `tabId` now (its address empty where Chrome hides it), `undefined` if closed. */
	tab(tabId: number): Promise<TargetTab | undefined>;
	/** The page in `tab`; throws `page_info`'s access message if it may not be read. */
	page(tab: TargetTab): Promise<PageInfo>;
	history(tab: TargetTab): Promise<PageHistory>;
	/**
	 * Take tab `tabId` a step and wait for it to load (`waitForLoad`);
	 * `readable`: only until the new page can be read.
	 */
	go(
		tabId: number,
		step: Step,
		signal: AbortSignal,
		readable?: boolean,
	): Promise<Loaded>;
}

/**
 * Browser control's part in a navigation's answer (iteration 57, decision
 * 7 and PR 5; iteration 59, finding 3): where the page a navigation goes
 * to is on a site the user switched browser control on for, the tool waits
 * only until it can be read and answers with its outline too, so the AI app
 * needs no browser_snapshot after it. Elsewhere it answers as before.
 */
export interface NavigationOutline {
	/** Whether browser control is on for `origin`: the wait is the readable one. */
	on(origin: string): Promise<boolean>;
	/** browser_snapshot's text for the page in tab `tabId`, if browser control is on there; else undefined. */
	read(tabId: number, signal: AbortSignal): Promise<string | undefined>;
}

/** A navigation's answer with the new page's outline as a second text block. */
export interface NavigationWithOutline {
	content: { type: "text"; text: string }[];
	structuredContent: Record<string, unknown>;
}

/** A navigation question: the tab, the origin it is on, where it would go. */
export interface NavigationWhere {
	tabId: number;
	origin?: string;
	navigation: { to: string };
}

/**
 * Ask the user (the connection's questions). A signal: allowed without a
 * question, only until that aborts ("Never ask" goes off), whose reason the
 * AI app is told.
 */
export type AskNavigation = (
	request: AppRequest,
	where: NavigationWhere,
) => Promise<Answer | "timeout" | "busy" | AbortSignal>;

/** A navigation tool's result: the new page's `page_info`, or why it cannot be read. */
export type NavigationResult = (
	| PageInfo
	| { readable: false; reason: string }
) & { loading?: true };

type Kind = "navigate" | "back" | "forward" | "reload";

/** Where a navigation goes, as far as it is known before. */
interface Target {
	step: Step;
	/** The origin it goes to; `undefined`: not known (back or forward elsewhere). */
	origin: string | undefined;
	/** For the question: the address, or what is known of it. */
	to: string;
	/** For the question's title ("Allow opening evil.example?"). */
	title: string;
}

async function targetOf(
	kind: Kind,
	args: Record<string, unknown>,
	tab: TargetTab,
	from: string | undefined,
	chrome: NavigationChrome,
): Promise<Target> {
	if (kind === "navigate") {
		const url = addressFor(
			typeof args["url"] === "string" ? args["url"] : "",
			tab.url,
		);
		return {
			step: { url: url.href },
			origin: url.origin,
			to: url.href,
			title: `opening ${hostEnd(url.host)}`,
		};
	}
	if (kind === "reload")
		return { step: "reload", origin: from, to: tab.url, title: "reloading" };
	const history = await chrome.history(tab);
	if (history.length <= 1)
		throw new Error(`There is no page to go ${kind} to in this tab.`);
	const entry = kind === "back" ? history.back : history.forward;
	// Listed by the Navigation API: on the page's origin (its address may be
	// hidden; one that is given must say the same).
	const known =
		entry !== undefined &&
		(entry.url === null || httpOrigin(entry.url) === from)
			? from
			: undefined;
	return {
		step: kind,
		origin: known,
		to:
			known !== undefined && entry?.url
				? entry.url
				: `The ${kind === "back" ? "previous" : "next"} page in the tab's history, on another site (its address is not known to the extension), if there is one.`,
		title: `going ${kind} to another site`,
	};
}

/**
 * Ask the user about a navigation to another origin; throws unless they
 * allow it. The signal it may go on until, if `ask` gave one.
 */
async function askFirst(
	ask: AskNavigation,
	name: string,
	args: Record<string, unknown>,
	options: ToolExecuteCallbackOptions,
	tab: TargetTab,
	from: string | undefined,
	target: Target,
): Promise<AbortSignal | undefined> {
	const { client } = options;
	// Only AI apps through the relay call the extension's tools.
	if (client.kind !== "relay")
		throw new Error("The user did not allow this navigation.");
	const answer = await ask(
		{
			tool: {
				name,
				title: target.title,
				description: "Opens a page of another site in the tab.",
			},
			arguments: args,
			client,
			signal: options.signal,
		},
		{
			tabId: tab.id,
			...(from !== undefined ? { origin: from } : {}),
			navigation: { to: target.to },
		},
	);
	if (answer === "busy")
		throw new Error(
			`${MAX_QUESTIONS_PER_APP} calls of this AI app already wait for the user's answer; this one was not asked. Wait for those answers.`,
		);
	if (answer === "timeout")
		throw new Error(
			`The user was asked and did not answer within ${QUESTION_TIMEOUT_MS / 1000} s; the tab stays where it is.`,
		);
	if (answer === "deny")
		throw new Error(
			"The user did not allow this navigation; the tab stays where it is.",
		);
	return answer instanceof AbortSignal ? answer : undefined;
}

/** The page in tab `tabId` after a navigation, or why it cannot be read. */
async function readAfter(
	chrome: Pick<NavigationChrome, "tab" | "page">,
	tabId: number,
	loaded: Loaded,
): Promise<NavigationResult> {
	const loading = loaded === "timeout" ? { loading: true as const } : {};
	const tab = await chrome.tab(tabId);
	if (tab === undefined) throw new Error("The tab was closed.");
	try {
		return { ...(await chrome.page(tab)), ...loading };
	} catch (error) {
		return { readable: false, reason: message(error), ...loading };
	}
}

async function navigation(
	kind: Kind,
	name: string,
	args: Record<string, unknown>,
	options: ToolExecuteCallbackOptions,
	chrome: NavigationChrome,
	ask: AskNavigation,
	refresh: () => Promise<void>,
	outline?: NavigationOutline,
): Promise<NavigationResult | NavigationWithOutline> {
	const named = tabOf(args);
	const tab = await chrome.target(named);
	// Only a tab the extension may read now: this throws page_info's message.
	await chrome.page(tab);
	const from = httpOrigin(tab.url);
	const target = await targetOf(kind, args, tab, from, chrome);
	// A reload stays where the page is: it never asks.
	const until =
		kind !== "reload" && (from === undefined || target.origin !== from)
			? await askFirst(ask, name, args, options, tab, from, target)
			: undefined;
	// Still on that origin (a question takes a while; a page can move on).
	const now = await chrome.tab(tab.id);
	if (now === undefined) throw new Error("The tab was closed.");
	if (
		httpOrigin(now.url) !== from ||
		(from === undefined && now.url !== tab.url)
	)
		throw new Error(
			"The tab went to another page meanwhile; it was not navigated. page_info says which page it is now.",
		);
	// Still the tab the call is for: the user may have switched tabs while
	// asked, or another tab was pinned, and the tools act on the tab AI apps
	// work in only (DEC-121). A tab argument names the same tab throughout.
	if (!(await stillTarget(chrome, named, tab.id)))
		throw new Error(
			"The tab AI apps work in changed meanwhile (another tab came to the front, or was pinned); it was not navigated. page_info says which page that is now.",
		);
	// A page on a site browser control is on: until it can be read.
	const readable =
		outline !== undefined &&
		target.origin !== undefined &&
		(await outline.on(target.origin).catch(() => false));
	until?.throwIfAborted();
	const signal = until
		? AbortSignal.any([options.signal, until])
		: options.signal;
	const loaded = await (readable
		? chrome.go(tab.id, target.step, signal, true)
		: chrome.go(tab.id, target.step, signal)
	).catch((error: unknown) => {
		until?.throwIfAborted();
		throw error;
	});
	// What follows reads the new page for the AI app: not after it went off.
	until?.throwIfAborted();
	if (loaded === "closed") throw new Error("The tab was closed.");
	// The new page's page_<name> tools are offered before the answer.
	await refresh().catch(() => {});
	// The answer and those tools describe the same tab: the one AI apps
	// work in. A tab argument's tab is the call's whatever the navigation
	// did: it need only be open (readAfter), and if the new page cost the
	// extension its access (Firefox: a click counts for one page), the
	// answer says that, not that AI apps work elsewhere.
	if (named === undefined && !(await stillTarget(chrome, named, tab.id)))
		return {
			readable: false,
			reason:
				"The tab was navigated, but AI apps work in another tab now; page_info says which page that is.",
			...(loaded === "timeout" ? { loading: true as const } : {}),
		};
	const result = await readAfter(chrome, tab.id, loaded);
	if (outline === undefined || "readable" in result) return result;
	// On a site browser control is on (where the tab is now: a redirect may
	// have moved it): its outline too, as browser_snapshot gives it.
	const landed = originOf(result.url);
	if (landed === undefined || !(await outline.on(landed).catch(() => false)))
		return result;
	const text = await outline
		.read(tab.id, options.signal)
		.catch(() => undefined);
	// The readable wait can end before the page's deferred and module
	// scripts ran (a page registering its WebMCP tools there): once the
	// outline's read waited for the page to be quiet, its tools and
	// page_info are read again, so the count is the page's.
	let info: NavigationResult = result;
	if (readable) {
		await refresh().catch(() => {});
		info = await readAfter(chrome, tab.id, loaded);
	}
	if (text === undefined || "readable" in info) return info;
	return {
		content: [
			{ type: "text", text: JSON.stringify(info) },
			{ type: "text", text },
		],
		structuredContent: JSON.parse(JSON.stringify(info)) as Record<
			string,
			unknown
		>,
	};
}

/** The origin of `url`; undefined for none (not an address). */
function originOf(url: string): string | undefined {
	try {
		return new URL(url).origin;
	} catch {
		return undefined;
	}
}

/** Tab `tabId` is still the tab the call goes to (none: it is not). */
async function stillTarget(
	chrome: NavigationChrome,
	tab: string | undefined,
	tabId: number,
): Promise<boolean> {
	try {
		return (await chrome.current(tab)).id === tabId;
	} catch {
		return false;
	}
}

const SAME_ORIGIN = FIREFOX
	? `On the page's own origin it runs at once; to another origin it asks the user first. Unless the user clicked "Give access to all sites" in the ${PANEL}, the extension may then not read the new page, of the same origin too, until the user clicks its icon there: in Firefox a click counts for one page.`
	: `On the page's own origin it runs at once; to another origin it asks the user first, and the extension may then not read the new page until the user clicks its icon there (or clicked "Give access to all sites" in the ${PANEL}).`;

/** The four navigation tools, for the connection's `TabMcp`. */
export function navigationTools(
	chrome: NavigationChrome,
	ask: AskNavigation,
	refresh: () => Promise<void>,
	outline?: NavigationOutline,
): ModelContextTool[] {
	// They change what the tab shows (and a GET can change things on a
	// site): not read-only. Not consequential either: the extension asks
	// itself, for another origin only. The result carries the page's title.
	const annotations = { readOnlyHint: false, untrustedContentHint: true };
	const noInput = {
		type: "object",
		properties: { tab: TAB_ARGUMENT },
		additionalProperties: false,
	} as const;
	const run =
		(kind: Kind, name: string) =>
		(args: Record<string, unknown>, options: ToolExecuteCallbackOptions) =>
			navigation(
				kind,
				name,
				args ?? {},
				options,
				chrome,
				ask,
				refresh,
				outline,
			);
	return [
		{
			name: "navigate",
			title: "Open an address in the tab",
			description: `Opens an http(s) address in the tab AI apps work in (the page page_info reads) or in the tab the tab argument names, for example a page a tool's result points to. Waits until it has loaded and returns its page_info. ${SAME_ORIGIN}`,
			inputSchema: {
				type: "object",
				properties: {
					url: {
						type: "string",
						maxLength: MAX_URL,
						description:
							'An http or https address, or one relative to the page in the tab ("/sale").',
					},
					tab: TAB_ARGUMENT,
				},
				required: ["url"],
				additionalProperties: false,
			},
			annotations,
			execute: run("navigate", "navigate"),
		},
		{
			name: "go_back",
			title: "Back",
			description:
				"Goes back one page in the tab AI apps work in (or the tab the tab argument names), as the browser's Back button does, and returns the page's page_info once it has loaded. Back to another origin asks the user first.",
			inputSchema: noInput,
			annotations,
			execute: run("back", "go_back"),
		},
		{
			name: "go_forward",
			title: "Forward",
			description:
				"Goes forward one page in the tab AI apps work in (or the tab the tab argument names), as the browser's Forward button does, and returns the page's page_info once it has loaded. Forward to another origin asks the user first.",
			inputSchema: noInput,
			annotations,
			execute: run("forward", "go_forward"),
		},
		{
			name: "reload",
			title: "Reload the page",
			description:
				"Reloads the page in the tab AI apps work in (or the tab the tab argument names) and returns its page_info once it has loaded: for a page that shows old content or whose tools did not show up. What the user typed into the page and did not save is lost.",
			inputSchema: noInput,
			annotations,
			execute: run("reload", "reload"),
		},
	];
}

/**
 * Runs in the page's isolated world: which document this is (browser
 * control's page key where its engine is in, else a mark of its own, made
 * once) and its `readyState`.
 */
function documentMark(engineGlobal: string): [string, string] {
	const scope = globalThis as Record<string, unknown>;
	const engine = scope[engineGlobal] as { key?: unknown } | undefined;
	if (typeof engine?.key === "string") return [engine.key, document.readyState];
	if (typeof scope["__tabMcpDocument"] !== "string")
		// Not `crypto.randomUUID`: a plain http page is no secure context.
		scope["__tabMcpDocument"] =
			`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
	return [scope["__tabMcpDocument"] as string, document.readyState];
}

/**
 * The document in tab `tabId`'s top frame: its mark (`documentMark`) and
 * `readyState`; undefined where the extension may not run there.
 */
export async function documentNow(
	tabId: number,
): Promise<{ id: string; state: string } | undefined> {
	const [first] = await chrome.scripting.executeScript({
		target: { tabId, frameIds: [0] },
		func: documentMark,
		args: [CONTROL_GLOBAL],
	});
	const value = first?.result as [string, string] | undefined;
	return Array.isArray(value) ? { id: value[0], state: value[1] } : undefined;
}

/**
 * `waitForLoad`'s readable mode after leaving document `before` (its mark,
 * or browser control's page key): yes once another document is there and
 * past `loading`. No access to the tab: undefined, so only the status decides.
 */
export function readableAfter(
	tabId: number,
	before: string,
	now: typeof documentNow = documentNow,
): () => Promise<boolean | undefined> {
	return async () => {
		let found: { id: string; state: string } | undefined;
		try {
			found = await now(tabId);
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			// No access to the page (another site, a browser page): ask no more.
			if (/permission|cannot access|missing host/i.test(text)) return undefined;
			// The document is being replaced: ask again.
			return false;
		}
		return (
			found !== undefined && found.id !== before && found.state !== "loading"
		);
	};
}

/** Chrome's tab events for `waitForLoad`. */
export const tabEvents: TabEvents = {
	watch(tabId, on) {
		const updated = (id: number, change: { status?: string }) => {
			if (id === tabId && change.status !== undefined) on.status(change.status);
		};
		const removed = (id: number) => {
			if (id === tabId) on.removed();
		};
		chrome.tabs.onUpdated.addListener(updated);
		chrome.tabs.onRemoved.addListener(removed);
		return () => {
			chrome.tabs.onUpdated.removeListener(updated);
			chrome.tabs.onRemoved.removeListener(removed);
		};
	},
	async status(tabId) {
		try {
			return (await chrome.tabs.get(tabId)).status ?? "complete";
		} catch {
			return undefined;
		}
	},
};

/**
 * Tab `tabId` after its page went away during a page tool's call (WM 2):
 * wait until it has loaded, then its `page_info` (or why it cannot be read).
 */
export async function settledPage(
	chrome: Pick<NavigationChrome, "tab" | "page">,
	tabId: number,
	signal: AbortSignal,
): Promise<NavigationResult> {
	const loaded = await waitForLoad(tabEvents, tabId, async () => {}, {
		signal,
	});
	if (loaded === "closed")
		return { readable: false, reason: "The tab was closed." };
	return readAfter(chrome, tabId, loaded);
}

/**
 * Take tab `tabId` a step (none needs a permission: `tabs.update`,
 * `goBack`, `goForward`, `reload`) and wait until it has loaded; with
 * `readable` (the page it goes to is on a site browser control is on)
 * only until the new page can be read (`waitForLoad`'s readable mode).
 */
export async function goInTab(
	tabId: number,
	step: Step,
	signal: AbortSignal,
	readable = false,
): Promise<Loaded> {
	const before = readable
		? await documentNow(tabId).catch(() => undefined)
		: undefined;
	const start = async () => {
		try {
			if (step === "back") await chrome.tabs.goBack(tabId);
			else if (step === "forward") await chrome.tabs.goForward(tabId);
			else if (step === "reload") await chrome.tabs.reload(tabId);
			else await chrome.tabs.update(tabId, { url: step.url });
		} catch (error) {
			const what =
				step === "back"
					? "go back"
					: step === "forward"
						? "go forward"
						: step === "reload"
							? "reload"
							: "open the address";
			throw new Error(
				`The tab could not ${what}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	};
	return waitForLoad(tabEvents, tabId, start, {
		signal,
		...(before === undefined ? {} : { ready: readableAfter(tabId, before.id) }),
	});
}
