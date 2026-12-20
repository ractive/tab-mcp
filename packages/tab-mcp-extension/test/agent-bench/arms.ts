/**
 * What keeps the arms apart and judges a `claude -p` run: which tools an arm
 * may call, the child's environment, the error of a run. No side effects:
 * run.ts uses it, tests check it.
 */

import {
	CHROME_DISALLOWED,
	CHROME_NEEDS,
	CHROME_SERVER,
	chromeName,
	chromeToolOf,
} from "./chrome.ts";
import type { StreamMetrics } from "./stream.ts";
import type { Arm } from "./tasks.ts";

/** The MCP server's name in Claude Code's config (`mcp__tab-mcp__<tool>`). */
export const SERVER = "tab-mcp";

/** Browser control's tools: only the control arm's. */
export const BROWSER_CONTROL = [
	"browser_snapshot",
	"browser_screenshot",
	"browser_act",
];
/** The control arm cannot do a task without these. */
export const CONTROL_NEEDS = ["browser_snapshot", "browser_act"];
/** The tools that reach a page's own tools by name: only the WebMCP arm's. */
export const PAGE_TOOL_ACCESS = ["webmcp_tools", "webmcp_call"];
/** The extension's own tools whose names start like a page tool's. */
export const EXTENSION_TOOLS = ["page_info"];

export const mcpName = (tool: string): string => `mcp__${SERVER}__${tool}`;
const PREFIX = mcpName("");
/** The relay's name of a Claude Code tool name, or `undefined` for another server's or a built-in. */
export const toolOf = (name: string): string | undefined =>
	name.startsWith(PREFIX) ? name.slice(PREFIX.length) : undefined;

/** A page's own tool (`page_<name>`), not the extension's `page_info`. */
export const isPageTool = (tool: string): boolean =>
	tool.startsWith("page_") && !EXTENSION_TOOLS.includes(tool);

/**
 * Whether a call of `name` (Claude Code's name) is outside `arm`: another
 * arm's tool, or not the arm's server's at all (tab-mcp's; Claude in
 * Chrome's for the chrome arm, its disallowed tools left out).
 */
export function offArm(arm: Arm, name: string): boolean {
	if (arm === "chrome") {
		const tool = chromeToolOf(name);
		return tool === undefined || CHROME_DISALLOWED.includes(tool);
	}
	const tool = toolOf(name);
	if (tool === undefined) return true;
	if (arm === "control")
		return isPageTool(tool) || PAGE_TOOL_ACCESS.includes(tool);
	return BROWSER_CONTROL.includes(tool);
}

/**
 * `--disallowedTools` for `arm`, from the tools the relay lists at the start.
 * Page tools of a page the agent goes to later are not in it (a pattern would
 * take `page_info` too): a call of one counts in `offArm`, and the run is wrong.
 */
export function disallowedFor(arm: Arm, tools: string[]): string[] {
	const names = new Set(
		arm === "control"
			? [...tools.filter(isPageTool), ...PAGE_TOOL_ACCESS]
			: BROWSER_CONTROL,
	);
	return [...names].sort().map(mcpName);
}

/** Why the arm cannot run with `tools` (the relay's list after access was given), or `undefined`. */
export function missingFor(arm: Arm, tools: string[]): string | undefined {
	if (arm === "control") {
		const missing = CONTROL_NEEDS.filter((t) => !tools.includes(t));
		return missing.length === 0
			? undefined
			: `the extension offers no ${missing.join(" or ")}: the control arm needs browser control's reading and acting tools (iteration 57, PRs 3 and 4)`;
	}
	if (arm === "webmcp")
		return tools.some(isPageTool)
			? undefined
			: "the extension sees no page tools there";
	return undefined;
}

/** Whether the model had the arm's tools (init's `tools`). */
export function hadTools(arm: Arm, initTools: string[]): boolean {
	if (arm === "chrome")
		return CHROME_NEEDS.every((t) => initTools.includes(chromeName(t)));
	const tools = initTools.flatMap((name) => toolOf(name) ?? []);
	return missingFor(arm, tools) === undefined;
}

/**
 * Variables that would change the model, the effort, the tool loading or the
 * endpoint without showing in the command line: not passed to the child.
 * Kept: the login (CLAUDE_CODE_OAUTH_TOKEN, ANTHROPIC_API_KEY) and the
 * provider switches; the chrome arm leaves out the login too (`LOGIN`).
 */
const DROPPED =
	/^(ANTHROPIC_(MODEL|SMALL_FAST_MODEL|DEFAULT_[A-Z_]+|BASE_URL|CUSTOM_HEADERS|BETAS)|CLAUDE_CODE_[A-Z0-9_]+|MAX_THINKING_TOKENS|MAX_MCP_OUTPUT_TOKENS|MCP_[A-Z_]+|ENABLE_TOOL_SEARCH|CLAUDECODE|DISABLE_[A-Z_]+)$/;
const KEPT = new Set([
	"CLAUDE_CODE_OAUTH_TOKEN",
	"CLAUDE_CODE_USE_BEDROCK",
	"CLAUDE_CODE_USE_VERTEX",
]);
/**
 * An API key or a long-lived token: with either, Claude Code keeps Claude in
 * Chrome off even with `--chrome` (it needs the `/login` session), so the
 * chrome arm's child goes without them (the tab-mcp arms keep them: run.ts
 * warns when they differ so).
 */
export const LOGIN = new Set([
	"ANTHROPIC_API_KEY",
	"ANTHROPIC_AUTH_TOKEN",
	"CLAUDE_CODE_OAUTH_TOKEN",
]);
/**
 * Set for every run, the same in every arm: every MCP tool's schema loaded
 * up front, none deferred behind a tool search (which `--tools ""` takes
 * away anyway).
 */
export const PINNED_ENV = { ENABLE_TOOL_SEARCH: "false" };

/**
 * The child's environment and the names of the variables left out (no
 * values): with the relay's `token` for the tab-mcp arms; without a token,
 * for the chrome arm, also without `LOGIN`.
 */
export function childEnv(
	env: Record<string, string | undefined>,
	token?: string,
): { env: Record<string, string>; dropped: string[] } {
	const out: Record<string, string> = {};
	const dropped: string[] = [];
	for (const [name, value] of Object.entries(env)) {
		if (value === undefined) continue;
		if (
			(DROPPED.test(name) && !KEPT.has(name)) ||
			(token === undefined && LOGIN.has(name))
		)
			dropped.push(name);
		else out[name] = value;
	}
	return {
		env: {
			...out,
			...PINNED_ENV,
			...(token === undefined ? {} : { TABMCP_TOKEN: token }),
		},
		dropped: dropped.sort(),
	};
}

/** `text` with every copy of `secret` replaced. */
export const redact = (text: string, secret: string): string =>
	secret === "" ? text : text.replaceAll(secret, "<token>");

/** Why a run failed apart from its checks, or `undefined`. */
export function runError(run: {
	arm: Arm;
	timedOut: boolean;
	timeoutMs: number;
	exitCode: number;
	metrics: StreamMetrics;
	stderr: string;
}): string | undefined {
	const { metrics } = run;
	if (run.timedOut) return `no end after ${run.timeoutMs / 60_000} minutes`;
	const server = run.arm === "chrome" ? CHROME_SERVER : SERVER;
	if (metrics.initTools !== undefined && !hadTools(run.arm, metrics.initTools))
		return `the model had not the arm's tools (the MCP server ${server} ${metrics.mcpServers[server] ?? "not listed"})`;
	if (run.exitCode !== 0 || metrics.isError || metrics.turns === undefined)
		return `claude ended with ${run.exitCode} (${metrics.subtype || "no result"}): ${run.stderr.trim().slice(0, 300)}`;
	return undefined;
}
