import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	actionsOf,
	browserInstruction,
	CHECK_TOOLS,
	CHROME_DISALLOWED,
	CHROME_TOOLS,
	checkCode,
	checkPrompt,
	checkResult,
	chromeArgv,
	chromeName,
	chromeToolOf,
	closedTabs,
	compiles,
	countChrome,
	disallowedBut,
	kindOf,
	parseCheck,
	preparePrompt,
	projectDirName,
	RESET_TOOLS,
	removeSessions,
	resetFailure,
	runInstructions,
	runTab,
	scriptCall,
} from "./chrome.ts";
import type { ToolUse } from "./stream.ts";
import { TASKS, taskById } from "./tasks.ts";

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

	test("the sessions around a run: only the tools they need", () => {
		expect(disallowedBut(CHECK_TOOLS)).toContain("computer");
		expect(disallowedBut(CHECK_TOOLS)).toContain("navigate");
		expect(disallowedBut(CHECK_TOOLS)).not.toContain("javascript_tool");
		expect(disallowedBut(RESET_TOOLS)).not.toContain("navigate");
		expect(disallowedBut(RESET_TOOLS)).toContain("browser_batch");
		for (const tool of [...CHROME_DISALLOWED, ...RESET_TOOLS])
			expect(CHROME_TOOLS).toContain(tool);
		for (const tool of CHROME_DISALLOWED)
			expect(disallowedBut(RESET_TOOLS)).toContain(tool);
	});
});

describe("counting a run's calls", () => {
	test("each action's kind: its tab and browser, reading, acting, scripts, navigating, waiting", () => {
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
		expect(kindOf("form_input", {})).toBe("act");
		expect(kindOf("javascript_tool", {})).toBe("script");
		expect(kindOf("navigate", { url: "x" })).toBe("navigate");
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

	test("setup apart, the first load of the start page included; other servers' calls count", () => {
		const count = countChrome(
			[
				use("list_connected_browsers", {}),
				use("select_browser", { deviceId: "d" }),
				use("tabs_context_mcp", { createIfEmpty: true }),
				use("tabs_create_mcp", {}),
				// The start page, without its scheme and slash: setup.
				use("navigate", { url: "x.test", tabId: 7 }),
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
				// The start page again, and elsewhere: navigation.
				use("navigate", { url: "https://x.test/", tabId: 7 }),
				use("navigate", { url: "https://x.test/done", tabId: 7 }),
				use("javascript_tool", { text: "1", tabId: 7 }),
				{ name: "Bash", input: { command: "ls" } },
			],
			"https://x.test/",
		);
		expect(count).toEqual({
			calls: 7,
			setupCalls: 6,
			kinds: { setup: 6, read: 2, act: 2, script: 1, navigate: 2, wait: 1 },
		});
		// No start page known: every navigation counts.
		expect(
			countChrome([use("navigate", { url: "https://x.test/", tabId: 1 })]),
		).toMatchObject({ calls: 1, setupCalls: 0 });
	});

	test("the run's tab: the last one acted in, closing and setup aside", () => {
		expect(runTab([])).toEqual({ closed: false });
		expect(
			runTab([
				use("tabs_create_mcp", {}),
				use("navigate", { url: "x", tabId: 5 }),
				use("browser_batch", {
					actions: [{ name: "computer", input: { tabId: 9 } }],
				}),
				use("tabs_context_mcp", {}),
				{ name: "mcp__other__thing", input: { tabId: 1 } },
			]),
		).toEqual({ tab: 9, closed: false });
		expect(runTab([use("navigate", { url: "x", tabId: "5" })])).toEqual({
			closed: false,
		});
		// The empty tab the group came with, closed at the end.
		expect(
			runTab([
				use("navigate", { url: "x", tabId: 8 }),
				use("read_page", { tabId: 8 }),
				use("tabs_close_mcp", { tabId: 3 }, "Closed"),
			]),
		).toEqual({ tab: 8, closed: false });
		// The run closed its own tab, as the tool's description asks.
		expect(
			runTab([
				use("read_page", { tabId: 8 }),
				use("tabs_close_mcp", { tabId: 8 }, "Closed"),
			]),
		).toEqual({ tab: 8, closed: true });
		expect(
			runTab([
				use("read_page", { tabId: 8 }),
				use("tabs_close_mcp", { tabId: 8 }, "No such tab", true),
			]),
		).toEqual({ tab: 8, closed: false });
	});
});

describe("the prompts around a run", () => {
	test("the run's instructions: its own tab, left open; the browser when named", () => {
		const plain = runInstructions();
		expect(plain).toContain("tabs_create_mcp");
		expect(plain).toContain("Leave the task's tab open");
		expect(plain).not.toContain("select_browser");
		expect(browserInstruction()).toBeUndefined();
		const named = runInstructions("Browser 1");
		expect(named).toContain('named "Browser 1"');
		expect(named).toContain(browserInstruction("Browser 1") as string);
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
		for (const task of TASKS) {
			const code = checkCode(task);
			if (code) expect(compiles(code)).toBeUndefined();
			if (task.reset) expect(compiles(task.reset)).toBeUndefined();
		}
		expect(compiles("JSON.stringify(await (")).toBeString();
	});

	test("the tasks whose state stays in the profile have a reset", () => {
		for (const id of ["ours-todo", "ours-diagram", "kanban", "allbirds"])
			expect(taskById(id).reset).toBeString();
	});
});

describe("the reset's result", () => {
	const code = "(() => location.origin)()";
	const start = "https://shop.test/en/";

	test("done only on the start page's site", () => {
		const ran = (result?: string, isError = false) =>
			use("javascript_tool", { text: code, tabId: 1 }, result, isError);
		expect(
			resetFailure([ran('"https://shop.test"')], code, start),
		).toBeUndefined();
		expect(resetFailure([ran('"https://other.test"')], code, start)).toBe(
			'the reset did not run on https://shop.test: "https://other.test"',
		);
		expect(resetFailure([ran("TypeError", true)], code, start)).toBe(
			"the reset failed: TypeError",
		);
		expect(resetFailure([ran()], code, start)).toBe("the reset gave no result");
		expect(resetFailure([], code, start)).toBe(
			"no javascript_tool call ran the reset",
		);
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

	test("only from the call that ran the code, in the run's tab", () => {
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
		expect(scriptCall([altered, otherTab, right], code, 4)).toBe(right);
		expect(scriptCall([altered, otherTab], code, 4)).toBeUndefined();
		expect(checkResult([right], code, 4)).toEqual({
			page: { ok: true, detail: "fine" },
		});
		// The tab unknown: any tab's call of the code.
		expect(checkResult([otherTab], code)).toEqual({
			page: { ok: true, detail: "other tab" },
		});
	});

	test("the code re-indented by the model still counts", () => {
		const multi =
			"JSON.stringify(await (async () => {\n\t\tconst a = 1;\n\t\treturn { ok: a === 1, detail: '' };\n\t})())";
		const copied = use(
			"javascript_tool",
			{
				text: "JSON.stringify(await (async () => {\n    const a = 1;\n    return { ok: a === 1, detail: '' };\n  })())\n",
				tabId: 2,
			},
			'{"ok":true,"detail":""}',
		);
		expect(checkResult([copied], multi, 2)).toEqual({
			page: { ok: true, detail: "" },
		});
	});

	test("anything but setup before the check fails it", () => {
		const check = use(
			"javascript_tool",
			{ text: code, tabId: 4 },
			'{"ok":true,"detail":"d"}',
		);
		const setup = [
			use("select_browser", { deviceId: "d" }),
			use("tabs_context_mcp", {}),
		];
		expect(checkResult([...setup, check], code, 4)).toEqual({
			page: { ok: true, detail: "d" },
		});
		expect(
			checkResult(
				[use("computer", { action: "left_click", tabId: 4 }), check],
				code,
				4,
			),
		).toEqual({
			missing: "the check session called computer before the check",
		});
		expect(
			checkResult(
				[use("javascript_tool", { text: "fix()", tabId: 4 }, "done"), check],
				code,
				4,
			),
		).toEqual({
			missing: "the check session called javascript_tool before the check",
		});
		expect(
			checkResult(
				[
					use("browser_batch", {
						actions: [{ name: "form_input", input: { tabId: 4 } }],
					}),
					check,
				],
				code,
				4,
			),
		).toEqual({
			missing: "the check session called form_input before the check",
		});
		// Closing the tabs after the check is what it was asked.
		expect(
			checkResult(
				[check, use("tabs_close_mcp", { tabId: 4 }, "Closed")],
				code,
				4,
			),
		).toHaveProperty("page");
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
		expect(checkResult([], code, 1)).toEqual({
			missing: "no javascript_tool call ran the check in tab 1",
		});
	});

	test("whether the run's tab was closed", () => {
		const closed = use("tabs_close_mcp", { tabId: 1 }, "Closed");
		expect(closedTabs([closed])).toBe(true);
		expect(closedTabs([closed], 1)).toBe(true);
		expect(closedTabs([closed], 2)).toBe(false);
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

	test("Claude in Chrome only; what would ask is refused", () => {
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
		expect(after("--permission-prompts")).toBe("none");
		expect(argv).not.toContain("--permission-mode");
		expect(after("--append-system-prompt")).toBe("Own tab.");
		expect(after("--model")).toBe("sonnet");
		expect(argv).not.toContain("--effort");
		expect(argv).not.toContain("--resume");
		// Kept on disk: the check resumes it.
		expect(argv).not.toContain("--no-session-persistence");
		expect(argv.some((a) => a.includes("tab-mcp"))).toBe(false);
	});

	test("--bypass: the permission mode instead", () => {
		const argv = chromeArgv({ ...base, bypass: true, persist: true });
		expect(argv[argv.indexOf("--permission-mode") + 1]).toBe(
			"bypassPermissions",
		);
		expect(argv).not.toContain("--permission-prompts");
	});

	test("the check resumes with its own tools and the browser; a reset keeps nothing", () => {
		const check = chromeArgv({
			...base,
			effort: "high",
			append: browserInstruction("Browser 1") as string,
			disallowed: disallowedBut(CHECK_TOOLS),
			resume: "s-1",
			persist: true,
		});
		expect(check[check.indexOf("--resume") + 1]).toBe("s-1");
		expect(check[check.indexOf("--effort") + 1]).toBe("high");
		expect(check[check.indexOf("--append-system-prompt") + 1]).toContain(
			"select_browser",
		);
		const disallowed = check[check.indexOf("--disallowedTools") + 1];
		expect(disallowed).toContain(chromeName("computer"));
		expect(disallowed).not.toContain(chromeName("javascript_tool"));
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

describe("removing the run's transcript", () => {
	test("exactly the folder named after the working folder", () => {
		const root = mkdtempSync(join(tmpdir(), "bench-sessions-"));
		try {
			const projects = join(root, "projects");
			const cwd = join(root, "run-Ab1");
			mkdirSync(cwd);
			mkdirSync(projects);
			const own = projectDirName(cwd);
			mkdirSync(join(projects, own));
			// Another project whose name ends the same: kept.
			mkdirSync(
				join(projects, `-elsewhere${own.slice(own.lastIndexOf("-run"))}`),
			);
			const removed = removeSessions(projects, cwd);
			expect(removed.length).toBeGreaterThan(0);
			expect(readdirSync(projects)).toEqual([
				`-elsewhere${own.slice(own.lastIndexOf("-run"))}`,
			]);
			expect(removeSessions(projects, cwd)).toEqual([]);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});
