/**
 * The Claude in Chrome arm, run by the harness without a person: a fresh
 * `claude -p --chrome` a run, with the prompt, the checks and the counting
 * of the other arms, in the owner's own Chrome. No side effects: run.ts
 * uses it, tests check it.
 *
 * Claude in Chrome keeps each session's tabs in a tab group of its own, and
 * its tools reach only those tabs. So a run opens its own tab and works
 * there, and the page check runs in that tab by resuming the run's session
 * (`checkPrompt`), whose calls are not counted; it closes the group's tabs.
 * A task whose state stays in the browser (`Task.reset`) is reset first by
 * a session of its own (`preparePrompt`), not counted either.
 */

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

/**
 * What an action does: `setup` its own tab or browser (the harness does that
 * for the other arms), `read` the page, `act` on it, `wait`.
 */
export type Kind = "setup" | "read" | "act" | "wait";
export const KINDS: readonly Kind[] = ["setup", "read", "act", "wait"];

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

/** The kind of one action: Claude in Chrome's tool name and its input. */
export function kindOf(tool: string, input: unknown): Kind {
	if (SETUP.has(tool)) return "setup";
	if (READ.has(tool)) return "read";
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

export interface ChromeCount {
	/**
	 * The calls that did the task: every call but those that only set up
	 * (a batch of setup actions only counts as setup). Calls of other
	 * servers' tools count here; `offArm` names them.
	 */
	calls: number;
	/** Calls that only opened, listed or closed tabs or chose the browser. */
	setupCalls: number;
	/** Claude in Chrome's actions by kind, a batch's items each. */
	kinds: Record<Kind, number>;
}

export function countChrome(uses: readonly ToolUse[]): ChromeCount {
	const count: ChromeCount = {
		calls: 0,
		setupCalls: 0,
		kinds: { setup: 0, read: 0, act: 0, wait: 0 },
	};
	for (const use of uses) {
		const tool = chromeToolOf(use.name);
		if (tool === undefined) {
			count.calls++;
			continue;
		}
		const kinds = actionsOf(tool, use.input).map((a) =>
			kindOf(a.tool, a.input),
		);
		for (const kind of kinds) count.kinds[kind]++;
		if (kinds.length > 0 && kinds.every((k) => k === "setup"))
			count.setupCalls++;
		else count.calls++;
	}
	return count;
}

/** The tab the run worked in last: the last `tabId` an action named. */
export function lastTab(uses: readonly ToolUse[]): number | undefined {
	let tab: number | undefined;
	for (const use of uses) {
		const tool = chromeToolOf(use.name);
		if (tool === undefined) continue;
		for (const action of actionsOf(tool, use.input)) {
			const id = field(action.input, "tabId");
			if (typeof id === "number" && Number.isInteger(id)) tab = id;
		}
	}
	return tab;
}

/**
 * What a run's system prompt gets besides Claude Code's own (appended): the
 * browser to use when several are connected, its own tab, and the tab left
 * open for the check. The task's prompt is the other arms' as it is.
 */
export function runInstructions(browser?: string): string {
	return [
		...(browser
			? [
					`Several Chrome browsers may be connected. Before any other browser tool, call list_connected_browsers and then select_browser with the deviceId of the browser named "${browser}".`,
				]
			: []),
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

/** The `javascript_tool` call that ran exactly `code` (in `tab`, when known). */
export function scriptCall(
	uses: readonly ToolUse[],
	code: string,
	tab?: number,
): ToolUse | undefined {
	return uses.find(
		(use) =>
			chromeToolOf(use.name) === "javascript_tool" &&
			field(use.input, "text") === code &&
			(tab === undefined || field(use.input, "tabId") === tab),
	);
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

/** The check's result from the check session's calls, or why there is none. */
export function checkResult(
	uses: readonly ToolUse[],
	code: string,
	tab?: number,
): { page: PageCheck } | { missing: string } {
	const call = scriptCall(uses, code, tab);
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

/** Whether `tabs_close_mcp` closed a tab without an error. */
export const closedTabs = (uses: readonly ToolUse[]): boolean =>
	uses.some(
		(use) =>
			chromeToolOf(use.name) === "tabs_close_mcp" &&
			use.result !== undefined &&
			!use.isError,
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
	/** A session to resume (the check); otherwise a new one. */
	resume?: string;
	/** Keep the session on disk, so the check can resume it. */
	persist: boolean;
}

/**
 * The command line of a Claude in Chrome session: the other arms' flags,
 * with Claude in Chrome's tools instead of tab-mcp's. No other MCP server,
 * no built-in tool; permissions bypassed, because nothing could answer a
 * question (the extension's own site permissions still apply, and with
 * `--tools ""` only Claude in Chrome's tools are there to bypass for).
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
		CHROME_DISALLOWED.map(chromeName).join(","),
		"--permission-mode",
		"bypassPermissions",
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
