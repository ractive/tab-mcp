/**
 * The Claude in Chrome arm, run by the harness without a person: a fresh
 * `claude -p --chrome` a run, with the prompt, the checks and the counting
 * of the other arms, in the owner's own Chrome. run.ts uses it, tests check
 * it; the only side effect is `removeSessions`.
 *
 * Claude in Chrome keeps each session's tabs in a tab group of its own, and
 * its tools reach only those tabs. So a run opens its own tab and works
 * there, and the page check runs in that tab by resuming the run's session
 * (`checkPrompt`), whose calls are not counted; it closes the group's tabs.
 * A task whose state stays in the browser (`Task.reset`) is reset first by
 * a session of its own (`preparePrompt`), not counted either. Both get only
 * the tools they need (`CHECK_TOOLS`, `RESET_TOOLS`).
 */

import { existsSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { PageCheck } from "./results.ts";
import type { ToolUse } from "./stream.ts";
import type { Task } from "./tasks.ts";

/** Claude Code's MCP server of Claude in Chrome (`mcp__claude-in-chrome__<tool>`). */
export const CHROME_SERVER = "claude-in-chrome";
const PREFIX = `mcp__${CHROME_SERVER}__`;

export const chromeName = (tool: string): string => `${PREFIX}${tool}`;
/** Claude in Chrome's name of a Claude Code tool name, or `undefined` for another's. */
export const chromeToolOf = (name: string): string | undefined =>
	name.startsWith(PREFIX) ? name.slice(PREFIX.length) : undefined;

/** Claude in Chrome's tools (Claude Code 2.1). */
export const CHROME_TOOLS = [
	"browser_batch",
	"computer",
	"file_upload",
	"find",
	"form_input",
	"get_page_text",
	"gif_creator",
	"javascript_tool",
	"list_connected_browsers",
	"navigate",
	"read_console_messages",
	"read_network_requests",
	"read_page",
	"request_user_tab",
	"resize_window",
	"select_browser",
	"switch_browser",
	"tabs_close_mcp",
	"tabs_context_mcp",
	"tabs_create_mcp",
	"upload_image",
];
/**
 * Claude in Chrome's tools a run may not call: they wait for a person
 * (`switch_browser`, `request_user_tab`) or send the computer's files.
 */
export const CHROME_DISALLOWED = [
	"file_upload",
	"request_user_tab",
	"switch_browser",
	"upload_image",
];
/** The arm cannot do a task without these. */
export const CHROME_NEEDS = [
	"computer",
	"navigate",
	"read_page",
	"tabs_context_mcp",
];
/** All the check session may call: choose the browser, run the check, close the tabs. */
export const CHECK_TOOLS = [
	"javascript_tool",
	"list_connected_browsers",
	"select_browser",
	"tabs_close_mcp",
	"tabs_context_mcp",
];
/** All the reset session may call: the check session's tools, and open and load its tab. */
export const RESET_TOOLS = [...CHECK_TOOLS, "navigate", "tabs_create_mcp"];
/** The tools a session with only `allowed` may not call. */
export const disallowedBut = (allowed: readonly string[]): string[] =>
	CHROME_TOOLS.filter((tool) => !allowed.includes(tool));

/**
 * What an action does: `setup` its own tab or browser, or load the start
 * page (the harness does that for the other arms), `read` the page, `act`
 * on it, run a `script` in it (`javascript_tool`), `navigate` elsewhere,
 * `wait`. Scripts and navigation are kinds of their own because the other
 * arms have neither: a run that took such a way is seen in its record.
 */
export type Kind = "setup" | "read" | "act" | "script" | "navigate" | "wait";
export const KINDS: readonly Kind[] = [
	"setup",
	"read",
	"act",
	"script",
	"navigate",
	"wait",
];

const SETUP = new Set([
	"list_connected_browsers",
	"request_user_tab",
	"select_browser",
	"switch_browser",
	"tabs_close_mcp",
	"tabs_context_mcp",
	"tabs_create_mcp",
]);
const READ = new Set([
	"find",
	"get_page_text",
	"read_console_messages",
	"read_network_requests",
	"read_page",
]);

type Json = Record<string, unknown>;
const field = (value: unknown, key: string): unknown =>
	typeof value === "object" && value !== null
		? (value as Json)[key]
		: undefined;
const tabIdOf = (input: unknown): number | undefined => {
	const id = field(input, "tabId");
	return typeof id === "number" && Number.isInteger(id) ? id : undefined;
};

/** The kind of one action: Claude in Chrome's tool name and its input. */
export function kindOf(tool: string, input: unknown): Kind {
	if (SETUP.has(tool)) return "setup";
	if (READ.has(tool)) return "read";
	if (tool === "javascript_tool") return "script";
	if (tool === "navigate") return "navigate";
	if (tool === "computer") {
		const action = field(input, "action");
		if (action === "screenshot" || action === "zoom") return "read";
		if (action === "wait") return "wait";
	}
	return "act";
}

/** A call's actions: a `browser_batch`'s items, any other call itself. */
export function actionsOf(
	tool: string,
	input: unknown,
): { tool: string; input: unknown }[] {
	if (tool !== "browser_batch") return [{ tool, input }];
	const items = field(input, "actions");
	if (!Array.isArray(items)) return [];
	return items.map((item) => {
		const name = String(field(item, "name") ?? "");
		return { tool: chromeToolOf(name) ?? name, input: field(item, "input") };
	});
}

/** An address without its scheme and a trailing slash (`navigate` takes either). */
const bare = (url: string): string =>
	url
		.trim()
		.replace(/^https?:\/\//, "")
		.replace(/\/$/, "");

export interface ChromeCount {
	/**
	 * The calls that did the task: every call but those that only set up
	 * (a batch of setup actions only counts as setup). Calls of other
	 * servers' tools count here; `offArm` names them.
	 */
	calls: number;
	/**
	 * Calls that only opened, listed or closed tabs, chose the browser, or
	 * loaded the start page the first time.
	 */
	setupCalls: number;
	/** Claude in Chrome's actions by kind, a batch's items each. */
	kinds: Record<Kind, number>;
}

/** The run's calls counted; `start` is the task's start page. */
export function countChrome(
	uses: readonly ToolUse[],
	start?: string,
): ChromeCount {
	const count: ChromeCount = {
		calls: 0,
		setupCalls: 0,
		kinds: { setup: 0, read: 0, act: 0, script: 0, navigate: 0, wait: 0 },
	};
	let loaded = false;
	for (const use of uses) {
		const tool = chromeToolOf(use.name);
		if (tool === undefined) {
			count.calls++;
			continue;
		}
		const kinds = actionsOf(tool, use.input).map((a) => {
			const kind = kindOf(a.tool, a.input);
			const url = field(a.input, "url");
			if (
				kind === "navigate" &&
				!loaded &&
				start !== undefined &&
				typeof url === "string" &&
				bare(url) === bare(start)
			) {
				loaded = true;
				return "setup";
			}
			return kind;
		});
		for (const kind of kinds) count.kinds[kind]++;
		if (kinds.length > 0 && kinds.every((k) => k === "setup"))
			count.setupCalls++;
		else count.calls++;
	}
	return count;
}

/**
 * The tab the run did the task in: the last `tabId` an action other than
 * setup named; `closed` if the run closed it afterwards.
 */
export function runTab(uses: readonly ToolUse[]): {
	tab?: number;
	closed: boolean;
} {
	let tab: number | undefined;
	const closed = new Set<number>();
	for (const use of uses) {
		const tool = chromeToolOf(use.name);
		if (tool === undefined) continue;
		for (const action of actionsOf(tool, use.input)) {
			const id = tabIdOf(action.input);
			if (id === undefined) continue;
			if (action.tool === "tabs_close_mcp") {
				if (!use.isError) closed.add(id);
			} else if (kindOf(action.tool, action.input) !== "setup") tab = id;
		}
	}
	return tab === undefined
		? { closed: false }
		: { tab, closed: closed.has(tab) };
}

/** What every session gets appended to its system prompt to use the browser named `browser`. */
export function browserInstruction(browser?: string): string | undefined {
	return browser
		? `Several Chrome browsers may be connected. Before any other browser tool, call list_connected_browsers and then select_browser with the deviceId of the browser named "${browser}".`
		: undefined;
}

/**
 * What a run's system prompt gets besides Claude Code's own (appended): the
 * browser to use when several are connected, its own tab, and the tab left
 * open for the check. The task's prompt is the other arms' as it is.
 */
export function runInstructions(browser?: string): string {
	return [
		...[browserInstruction(browser) ?? []].flat(),
		"The browser tab named in the task is not open yet: open a new tab for it in your tab group (tabs_context_mcp, then tabs_create_mcp) and load the address there. Work only in tabs you opened.",
		"Leave the task's tab open when you are done: it is checked afterwards and closed then.",
	].join("\n");
}

/** The page check as it runs in `javascript_tool` (top-level `await`): a JSON string. */
export const checkCode = (task: Task): string | undefined =>
	task.check.page === undefined
		? undefined
		: `JSON.stringify(await ${task.check.page})`;

/** The prompt of the resumed session: the check in the run's tab, then its tabs closed. */
export function checkPrompt(
	code: string | undefined,
	tab: number | undefined,
): string {
	const where =
		tab === undefined ? "the tab you did the task in" : `tab ${tab}`;
	return [
		...(code === undefined
			? []
			: [
					`Call javascript_tool once, on its own (not in browser_batch), in ${where}, with this code exactly as it is:`,
					"",
					code,
					"",
				]),
		`${code === undefined ? "Close" : "Then close"} every tab in your tab group with tabs_close_mcp (tabs_context_mcp lists them). Do nothing else, and answer with ${code === undefined ? '"Done"' : "the code's result as it came"}.`,
	].join("\n");
}

/** The prompt of a session that resets a task's state before a run. */
export function preparePrompt(url: string, code: string): string {
	return [
		`Open a new tab in your tab group (tabs_context_mcp, then tabs_create_mcp) and load ${url} in it. Then call javascript_tool once, on its own (not in browser_batch), in that tab, with this code exactly as it is:`,
		"",
		code,
		"",
		'Then close that tab with tabs_close_mcp. Do nothing else, and answer with "Done".',
	].join("\n");
}

/** Code with its whitespace runs made one space: a model may re-indent what it copies. */
const squash = (code: string): string => code.replace(/\s+/g, " ").trim();
const runs = (use: ToolUse, code: string, tab?: number): boolean => {
	const text = field(use.input, "text");
	return (
		chromeToolOf(use.name) === "javascript_tool" &&
		typeof text === "string" &&
		squash(text) === squash(code) &&
		(tab === undefined || tabIdOf(use.input) === tab)
	);
};

/** The `javascript_tool` call that ran `code` (in `tab`, when known), whitespace aside. */
export function scriptCall(
	uses: readonly ToolUse[],
	code: string,
	tab?: number,
): ToolUse | undefined {
	return uses.find((use) => runs(use, code, tab));
}

/**
 * Why the reset session did not reset, or `undefined` if it did: its
 * script ran without an error and answered with the start page's origin
 * (`Task.reset` returns `location.origin`), so it ran on the right site.
 */
export function resetFailure(
	uses: readonly ToolUse[],
	code: string,
	start: string,
): string | undefined {
	const call = scriptCall(uses, code);
	if (call === undefined) return "no javascript_tool call ran the reset";
	if (call.result === undefined) return "the reset gave no result";
	if (call.isError) return `the reset failed: ${call.result.slice(0, 200)}`;
	const origin = new URL(start).origin;
	return call.result.includes(origin)
		? undefined
		: `the reset did not run on ${origin}: ${call.result.slice(0, 200)}`;
}

/** `{ ok, detail }` out of a check's result text, however wrapped; `undefined` if none. */
export function parseCheck(text: string): PageCheck | undefined {
	const candidates = [text.trim()];
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start !== -1 && end > start) candidates.push(text.slice(start, end + 1));
	for (const candidate of candidates) {
		let value: unknown = candidate;
		try {
			// A JSON string of a JSON object, or the object itself.
			for (let i = 0; i < 3 && typeof value === "string"; i++)
				value = JSON.parse(value);
		} catch {
			continue;
		}
		const ok = field(value, "ok");
		const detail = field(value, "detail");
		if (typeof ok === "boolean")
			return {
				ok,
				detail: typeof detail === "string" ? detail : JSON.stringify(detail),
			};
	}
	return undefined;
}

/**
 * The check's result from the check session's calls, or why there is none.
 * Before the check, the session may only set up (choose the browser, list
 * its tabs): anything else could have changed the page the check reads.
 */
export function checkResult(
	uses: readonly ToolUse[],
	code: string,
	tab?: number,
): { page: PageCheck } | { missing: string } {
	let call: ToolUse | undefined;
	for (const use of uses) {
		if (runs(use, code, tab)) {
			call = use;
			break;
		}
		const tool = chromeToolOf(use.name);
		const acted =
			tool === undefined
				? use.name
				: actionsOf(tool, use.input).find(
						(a) => kindOf(a.tool, a.input) !== "setup",
					)?.tool;
		if (acted !== undefined)
			return { missing: `the check session called ${acted} before the check` };
	}
	if (call === undefined)
		return {
			missing: `no javascript_tool call ran the check${tab === undefined ? "" : ` in tab ${tab}`}`,
		};
	if (call.result === undefined) return { missing: "the check gave no result" };
	if (call.isError)
		return {
			page: {
				ok: false,
				detail: `the check failed: ${call.result.slice(0, 300)}`,
			},
		};
	const page = parseCheck(call.result);
	return page
		? { page }
		: {
				missing: `the check's result is no { ok, detail }: ${call.result.slice(0, 300)}`,
			};
}

/** Whether `tabs_close_mcp` closed `tab` (any tab, when it is not known) without an error. */
export const closedTabs = (uses: readonly ToolUse[], tab?: number): boolean =>
	uses.some(
		(use) =>
			chromeToolOf(use.name) === "tabs_close_mcp" &&
			use.result !== undefined &&
			!use.isError &&
			(tab === undefined || tabIdOf(use.input) === tab),
	);

/** Whether `code` is a valid script for `javascript_tool` (top-level `await` allowed). */
export function compiles(code: string): string | undefined {
	try {
		new Function(`return (async () => (${code}))`);
		return undefined;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

export interface ChromeArgs {
	claude: string;
	prompt: string;
	model: string;
	effort?: string;
	/** The empty MCP config (`--strict-mcp-config`: none of the user's servers). */
	mcpConfig: string;
	maxTurns: string;
	/** Appended to the system prompt. */
	append?: string;
	/** Claude in Chrome's tools the session may not call (default `CHROME_DISALLOWED`). */
	disallowed?: readonly string[];
	/** `--permission-mode bypassPermissions` instead of denying what would prompt. */
	bypass?: boolean;
	/** A session to resume (the check); otherwise a new one. */
	resume?: string;
	/** Keep the session on disk, so the check can resume it. */
	persist: boolean;
}

/**
 * The command line of a Claude in Chrome session: the other arms' flags,
 * with Claude in Chrome's tools instead of tab-mcp's. No other MCP server,
 * no built-in tool. Nothing can answer a question, so what would prompt is
 * denied (and counted as refused), unless `bypass`.
 */
export function chromeArgv(a: ChromeArgs): string[] {
	return [
		a.claude,
		"-p",
		a.prompt,
		"--model",
		a.model,
		...(a.effort ? ["--effort", a.effort] : []),
		"--output-format",
		"stream-json",
		"--verbose",
		"--chrome",
		"--mcp-config",
		a.mcpConfig,
		"--strict-mcp-config",
		"--tools",
		"",
		"--allowedTools",
		`mcp__${CHROME_SERVER}`,
		"--disallowedTools",
		(a.disallowed ?? CHROME_DISALLOWED).map(chromeName).join(","),
		...(a.bypass
			? ["--permission-mode", "bypassPermissions"]
			: ["--permission-prompts", "none"]),
		...(a.append ? ["--append-system-prompt", a.append] : []),
		"--setting-sources",
		"project",
		...(a.resume ? ["--resume", a.resume] : []),
		...(a.persist ? [] : ["--no-session-persistence"]),
		"--max-turns",
		a.maxTurns,
	];
}

/**
 * The folder name Claude Code keeps a session's transcript under for the
 * working folder `cwd` (its path with every other character a dash), to
 * remove the check's resumable session afterwards.
 */
export const projectDirName = (cwd: string): string =>
	cwd.replace(/[^A-Za-z0-9]/g, "-");

/**
 * Remove the transcripts Claude Code kept under `projects` for the working
 * folder `cwd` (the run's session, kept so that the check could resume it):
 * exactly the folders named after `cwd` and its real path (macOS: `/var` is
 * `/private/var`). Returns the names removed.
 */
export function removeSessions(projects: string, cwd: string): string[] {
	let real = cwd;
	try {
		real = realpathSync(cwd);
	} catch {
		// Gone already: its name as given.
	}
	const removed: string[] = [];
	for (const name of new Set([projectDirName(cwd), projectDirName(real)])) {
		const dir = join(projects, name);
		if (!existsSync(dir)) continue;
		rmSync(dir, { recursive: true, force: true });
		removed.push(name);
	}
	return removed;
}
