import { describe, expect, test } from "bun:test";
import {
	actionsOf,
	CHROME_DISALLOWED,
	checkCode,
	checkPrompt,
	checkResult,
	chromeArgv,
	chromeName,
	chromeToolOf,
	closedTabs,
	compiles,
	countChrome,
	kindOf,
	lastTab,
	parseCheck,
	preparePrompt,
	projectDirName,
	runInstructions,
	scriptCall,
} from "./chrome.ts";
import type { ToolUse } from "./stream.ts";
import { taskById } from "./tasks.ts";

const use = (
	tool: string,
	input: unknown,
	result?: string,
	isError = false,
): ToolUse => ({
	name: chromeName(tool),
	input,
	...(result === undefined ? {} : { result, isError }),
});

describe("Claude in Chrome's tool names", () => {
	test("its server's prefix, nothing else", () => {
		expect(chromeName("navigate")).toBe("mcp__claude-in-chrome__navigate");
		expect(chromeToolOf("mcp__claude-in-chrome__read_page")).toBe("read_page");
		expect(chromeToolOf("mcp__tab-mcp__page_info")).toBeUndefined();
		expect(chromeToolOf("Bash")).toBeUndefined();
	});
});

describe("counting a run's calls", () => {
	test("each action's kind: its tab and browser, reading, acting, waiting", () => {
		for (const tool of [
			"tabs_context_mcp",
			"tabs_create_mcp",
			"tabs_close_mcp",
			"list_connected_browsers",
			"select_browser",
		])
			expect(kindOf(tool, {})).toBe("setup");
		for (const tool of ["read_page", "get_page_text", "find"])
			expect(kindOf(tool, { tabId: 1 })).toBe("read");
		expect(kindOf("computer", { action: "screenshot" })).toBe("read");
		expect(kindOf("computer", { action: "zoom" })).toBe("read");
		expect(kindOf("computer", { action: "wait", duration: 2 })).toBe("wait");
		expect(kindOf("computer", { action: "left_click" })).toBe("act");
		for (const tool of ["navigate", "form_input", "javascript_tool"])
			expect(kindOf(tool, {})).toBe("act");
		expect(kindOf("computer", null)).toBe("act");
	});

	test("a batch's items are its actions, by short or full name", () => {
		expect(
			actionsOf("browser_batch", {
				actions: [
					{ name: "computer", input: { action: "left_click", tabId: 3 } },
					{ name: "mcp__claude-in-chrome__navigate", input: { url: "x" } },
				],
			}),
		).toEqual([
			{ tool: "computer", input: { action: "left_click", tabId: 3 } },
			{ tool: "navigate", input: { url: "x" } },
		]);
		expect(actionsOf("browser_batch", { actions: "no" })).toEqual([]);
		expect(actionsOf("read_page", { tabId: 1 })).toEqual([
			{ tool: "read_page", input: { tabId: 1 } },
		]);
	});

	test("setup-only calls apart; other servers' calls count as calls", () => {
		const count = countChrome([
			use("list_connected_browsers", {}),
			use("select_browser", { deviceId: "d" }),
			use("tabs_context_mcp", { createIfEmpty: true }),
			use("tabs_create_mcp", {}),
			use("navigate", { url: "https://x.test", tabId: 7 }),
			use("read_page", { tabId: 7 }),
			use("browser_batch", {
				actions: [
					{ name: "computer", input: { action: "left_click", tabId: 7 } },
					{ name: "computer", input: { action: "type", tabId: 7 } },
					{ name: "computer", input: { action: "screenshot", tabId: 7 } },
				],
			}),
			use("browser_batch", {
				actions: [{ name: "tabs_context_mcp", input: {} }],
			}),
			use("computer", { action: "wait", duration: 1, tabId: 7 }),
			{ name: "Bash", input: { command: "ls" } },
		]);
		expect(count).toEqual({
			calls: 5,
			setupCalls: 5,
			kinds: { setup: 5, read: 2, act: 3, wait: 1 },
		});
	});

	test("the tab worked in last, batch items included", () => {
		expect(lastTab([])).toBeUndefined();
		expect(
			lastTab([
				use("tabs_create_mcp", {}),
				use("navigate", { url: "x", tabId: 5 }),
				use("browser_batch", {
					actions: [{ name: "computer", input: { tabId: 9 } }],
				}),
				use("tabs_context_mcp", {}),
				{ name: "mcp__other__thing", input: { tabId: 1 } },
			]),
		).toBe(9);
		expect(lastTab([use("navigate", { url: "x", tabId: "5" })])).toBe(
			undefined,
		);
	});
});

describe("the prompts around a run", () => {
	test("the run's instructions: its own tab, left open; the browser when named", () => {
		const plain = runInstructions();
		expect(plain).toContain("tabs_create_mcp");
		expect(plain).toContain("Leave the task's tab open");
		expect(plain).not.toContain("select_browser");
		const named = runInstructions("Browser 1");
		expect(named).toContain('named "Browser 1"');
		expect(named.indexOf("select_browser")).toBeLessThan(
			named.indexOf("tabs_create_mcp"),
		);
	});

	test("the check: the code verbatim, the tab, then the tabs closed", () => {
		const code = checkCode(taskById("local-todo")) as string;
		expect(code.startsWith("JSON.stringify(await (async () =>")).toBe(true);
		const prompt = checkPrompt(code, 42);
		expect(prompt).toContain(`\n${code}\n`);
		expect(prompt).toContain("in tab 42");
		expect(prompt).toContain("tabs_close_mcp");
		expect(checkPrompt(code, undefined)).toContain(
			"in the tab you did the task in",
		);
		// An answer-only task: the tabs closed, nothing run.
		expect(checkCode(taskById("books"))).toBeUndefined();
		const close = checkPrompt(undefined, 3);
		expect(close).not.toContain("javascript_tool");
		expect(close).toStartWith("Close every tab");
	});

	test("a reset: its own tab, the code verbatim, the tab closed", () => {
		const task = taskById("kanban");
		const prompt = preparePrompt(task.start, task.reset as string);
		expect(prompt).toContain(task.start);
		expect(prompt).toContain(`\n${task.reset}\n`);
		expect(prompt).toContain("tabs_close_mcp");
	});

	test("every check and reset compiles; a broken one is named", () => {
		for (const task of ["local-todo", "kanban", "allbirds", "angular"].map(
			taskById,
		)) {
			const code = checkCode(task);
			if (code) expect(compiles(code)).toBeUndefined();
			if (task.reset) expect(compiles(task.reset)).toBeUndefined();
		}
		expect(compiles("JSON.stringify(await (")).toBeString();
	});
});

describe("the check's result", () => {
	const code = "JSON.stringify(await check())";

	test("parsed however javascript_tool wraps it", () => {
		const want = { ok: true, detail: '{"texts":[]}' };
		const json = JSON.stringify(want);
		expect(parseCheck(json)).toEqual(want);
		expect(parseCheck(JSON.stringify(json))).toEqual(want);
		expect(parseCheck(`Result: ${json}\n`)).toEqual(want);
		expect(parseCheck('{"ok":false,"detail":{"a":1}}')).toEqual({
			ok: false,
			detail: '{"a":1}',
		});
		expect(parseCheck("undefined")).toBeUndefined();
		expect(parseCheck('{"ok":"yes"}')).toBeUndefined();
	});

	test("only from the call that ran exactly the code, in the run's tab", () => {
		const right = use(
			"javascript_tool",
			{ action: "javascript_exec", text: code, tabId: 4 },
			'"{\\"ok\\":true,\\"detail\\":\\"fine\\"}"',
		);
		const altered = use(
			"javascript_tool",
			{ action: "javascript_exec", text: `${code};`, tabId: 4 },
			'{"ok":true,"detail":"forged"}',
		);
		const otherTab = use(
			"javascript_tool",
			{ action: "javascript_exec", text: code, tabId: 5 },
			'{"ok":true,"detail":"other tab"}',
		);
		expect(checkResult([altered, otherTab, right], code, 4)).toEqual({
			page: { ok: true, detail: "fine" },
		});
		expect(scriptCall([altered, otherTab], code, 4)).toBeUndefined();
		expect(checkResult([altered], code, 4)).toEqual({
			missing: "no javascript_tool call ran the check in tab 4",
		});
		// The tab unknown: any tab's call of the code.
		expect(checkResult([otherTab], code)).toEqual({
			page: { ok: true, detail: "other tab" },
		});
	});

	test("an error, no result, a result that is no check", () => {
		const call = (result?: string, isError = false) =>
			use("javascript_tool", { text: code, tabId: 1 }, result, isError);
		expect(checkResult([call("ReferenceError: x", true)], code, 1)).toEqual({
			page: { ok: false, detail: "the check failed: ReferenceError: x" },
		});
		expect(checkResult([call()], code, 1)).toEqual({
			missing: "the check gave no result",
		});
		expect(checkResult([call("42")], code, 1)).toEqual({
			missing: "the check's result is no { ok, detail }: 42",
		});
	});

	test("whether the tabs were closed", () => {
		expect(closedTabs([use("tabs_close_mcp", { tabId: 1 }, "Closed")])).toBe(
			true,
		);
		expect(
			closedTabs([use("tabs_close_mcp", { tabId: 1 }, "No such tab", true)]),
		).toBe(false);
		expect(closedTabs([use("tabs_close_mcp", { tabId: 1 })])).toBe(false);
	});
});

describe("the command line", () => {
	const base = {
		claude: "claude",
		prompt: "Do it",
		model: "sonnet",
		mcpConfig: "/tmp/c/mcp.json",
		maxTurns: "80",
	};

	test("Claude in Chrome only, no question it could not answer", () => {
		const argv = chromeArgv({ ...base, append: "Own tab.", persist: true });
		const after = (flag: string) => argv[argv.indexOf(flag) + 1];
		expect(argv.slice(0, 3)).toEqual(["claude", "-p", "Do it"]);
		expect(argv).toContain("--chrome");
		expect(argv).toContain("--strict-mcp-config");
		expect(after("--tools")).toBe("");
		expect(after("--allowedTools")).toBe("mcp__claude-in-chrome");
		expect(after("--disallowedTools")?.split(",")).toEqual(
			CHROME_DISALLOWED.map(chromeName),
		);
		expect(after("--permission-mode")).toBe("bypassPermissions");
		expect(after("--append-system-prompt")).toBe("Own tab.");
		expect(after("--model")).toBe("sonnet");
		expect(argv).not.toContain("--effort");
		expect(argv).not.toContain("--resume");
		// Kept on disk: the check resumes it.
		expect(argv).not.toContain("--no-session-persistence");
		expect(argv.some((a) => a.includes("tab-mcp"))).toBe(false);
	});

	test("the check resumes; a reset keeps nothing", () => {
		const check = chromeArgv({
			...base,
			effort: "high",
			resume: "s-1",
			persist: true,
		});
		expect(check[check.indexOf("--resume") + 1]).toBe("s-1");
		expect(check[check.indexOf("--effort") + 1]).toBe("high");
		expect(check).not.toContain("--append-system-prompt");
		expect(chromeArgv({ ...base, persist: false })).toContain(
			"--no-session-persistence",
		);
	});

	test("the transcript folder's name for a working folder", () => {
		expect(projectDirName("/var/folders/x/T/tab-mcp-bench-run-Ab1.c")).toBe(
			"-var-folders-x-T-tab-mcp-bench-run-Ab1-c",
		);
	});
});
