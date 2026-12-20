import { describe, expect, test } from "bun:test";
import {
	childEnv,
	disallowedFor,
	hadTools,
	missingFor,
	offArm,
	PINNED_ENV,
	redact,
	runError,
} from "./arms.ts";
import { parseStream } from "./stream.ts";

const RELAY = [
	"page_info",
	"webmcp_tools",
	"webmcp_call",
	"list_tabs",
	"navigate",
	"page_add_todo",
	"page_list_todos",
	"browser_snapshot",
	"browser_screenshot",
	"browser_act",
];

describe("the arms' tools", () => {
	test("the control arm: no page tools, page_info kept", () => {
		expect(disallowedFor("control", RELAY)).toEqual([
			"mcp__tab-mcp__page_add_todo",
			"mcp__tab-mcp__page_list_todos",
			"mcp__tab-mcp__webmcp_call",
			"mcp__tab-mcp__webmcp_tools",
		]);
		expect(offArm("control", "mcp__tab-mcp__page_add_todo")).toBe(true);
		expect(offArm("control", "mcp__tab-mcp__page_later_page_tool")).toBe(true);
		expect(offArm("control", "mcp__tab-mcp__webmcp_call")).toBe(true);
		expect(offArm("control", "mcp__tab-mcp__page_info")).toBe(false);
		expect(offArm("control", "mcp__tab-mcp__browser_act")).toBe(false);
	});

	test("the WebMCP arm: no browser control", () => {
		expect(disallowedFor("webmcp", RELAY)).toEqual([
			"mcp__tab-mcp__browser_act",
			"mcp__tab-mcp__browser_screenshot",
			"mcp__tab-mcp__browser_snapshot",
		]);
		expect(offArm("webmcp", "mcp__tab-mcp__browser_snapshot")).toBe(true);
		expect(offArm("webmcp", "mcp__tab-mcp__webmcp_call")).toBe(false);
		expect(offArm("webmcp", "mcp__tab-mcp__page_add_todo")).toBe(false);
	});

	test("anything not tab-mcp's is outside every arm", () => {
		for (const arm of ["control", "webmcp"] as const) {
			expect(offArm(arm, "Bash")).toBe(true);
			expect(offArm(arm, "mcp__claude-in-chrome__navigate")).toBe(true);
		}
	});

	test("the chrome arm: Claude in Chrome's tools, not those that wait for a person", () => {
		expect(offArm("chrome", "mcp__claude-in-chrome__navigate")).toBe(false);
		expect(offArm("chrome", "mcp__claude-in-chrome__browser_batch")).toBe(
			false,
		);
		expect(offArm("chrome", "mcp__claude-in-chrome__switch_browser")).toBe(
			true,
		);
		expect(offArm("chrome", "mcp__tab-mcp__page_info")).toBe(true);
		expect(offArm("chrome", "Bash")).toBe(true);
		const needs = ["computer", "navigate", "read_page", "tabs_context_mcp"].map(
			(t) => `mcp__claude-in-chrome__${t}`,
		);
		expect(hadTools("chrome", needs)).toBe(true);
		expect(hadTools("chrome", needs.slice(1))).toBe(false);
		expect(
			hadTools(
				"chrome",
				RELAY.map((t) => `mcp__tab-mcp__${t}`),
			),
		).toBe(false);
	});

	test("what an arm cannot run without", () => {
		expect(missingFor("control", RELAY)).toBeUndefined();
		expect(missingFor("control", ["browser_snapshot", "page_info"])).toContain(
			"no browser_act",
		);
		expect(missingFor("webmcp", RELAY)).toBeUndefined();
		expect(missingFor("webmcp", ["page_info", "webmcp_call"])).toBe(
			"the extension sees no page tools there",
		);
		expect(hadTools("webmcp", ["mcp__tab-mcp__page_add_todo"])).toBe(true);
		expect(hadTools("webmcp", ["mcp__tab-mcp__page_info"])).toBe(false);
		expect(hadTools("webmcp", ["mcp__other__page_add_todo"])).toBe(false);
	});
});

describe("the child's environment", () => {
	test("leaves out what would change the run unseen, keeps the login", () => {
		const { env, dropped } = childEnv(
			{
				PATH: "/bin",
				HOME: "/h",
				ANTHROPIC_MODEL: "opus",
				ANTHROPIC_API_KEY: "k",
				CLAUDE_CODE_EFFORT_LEVEL: "max",
				CLAUDE_CODE_OAUTH_TOKEN: "o",
				MAX_THINKING_TOKENS: "9",
				ENABLE_TOOL_SEARCH: "true",
				CLAUDECODE: "1",
				UNSET: undefined,
			},
			"secret",
		);
		expect(env).toEqual({
			PATH: "/bin",
			HOME: "/h",
			ANTHROPIC_API_KEY: "k",
			CLAUDE_CODE_OAUTH_TOKEN: "o",
			...PINNED_ENV,
			TABMCP_TOKEN: "secret",
		});
		expect(dropped).toEqual([
			"ANTHROPIC_MODEL",
			"CLAUDECODE",
			"CLAUDE_CODE_EFFORT_LEVEL",
			"ENABLE_TOOL_SEARCH",
			"MAX_THINKING_TOKENS",
		]);
	});

	test("the chrome arm: no token, and Claude Code's own login (no key, no long-lived token)", () => {
		const { env, dropped } = childEnv({
			PATH: "/bin",
			ANTHROPIC_API_KEY: "k",
			ANTHROPIC_AUTH_TOKEN: "a",
			CLAUDE_CODE_OAUTH_TOKEN: "o",
			CLAUDE_CODE_USE_VERTEX: "1",
			ENABLE_TOOL_SEARCH: "true",
		});
		expect(env).toEqual({
			PATH: "/bin",
			CLAUDE_CODE_USE_VERTEX: "1",
			...PINNED_ENV,
		});
		expect(dropped).toEqual([
			"ANTHROPIC_API_KEY",
			"ANTHROPIC_AUTH_TOKEN",
			"CLAUDE_CODE_OAUTH_TOKEN",
			"ENABLE_TOOL_SEARCH",
		]);
	});
});

describe("a run's error", () => {
	const TOKEN = "tok-123456";
	const stream = (initTools: string[], result = true) =>
		[
			JSON.stringify({
				type: "system",
				subtype: "init",
				tools: initTools,
				mcp_servers: [{ name: "tab-mcp", status: "pending" }],
			}),
			...(result
				? [
						JSON.stringify({
							type: "result",
							subtype: "success",
							num_turns: 2,
							result: `done ${TOKEN}`,
						}),
					]
				: []),
		].join("\n");
	const judge = (
		out: string,
		over: { exitCode?: number; timedOut?: boolean; stderr?: string } = {},
	) =>
		runError({
			arm: "webmcp",
			timedOut: over.timedOut ?? false,
			timeoutMs: 900_000,
			exitCode: over.exitCode ?? 0,
			metrics: parseStream(redact(out, TOKEN)),
			stderr: redact(over.stderr ?? "", TOKEN),
		});

	test("the arm's tools decide, not the server's status at init", () => {
		expect(judge(stream(["mcp__tab-mcp__page_add_todo"]))).toBeUndefined();
		expect(judge(stream(["mcp__tab-mcp__page_info"]))).toContain(
			"had not the arm's tools",
		);
	});

	test("a timeout, an exit code, a missing result", () => {
		const good = stream(["mcp__tab-mcp__page_add_todo"]);
		expect(judge(good, { timedOut: true })).toBe("no end after 15 minutes");
		expect(judge(good, { exitCode: 1, stderr: `401 Bearer ${TOKEN}` })).toBe(
			"claude ended with 1 (success): 401 Bearer <token>",
		);
		expect(judge(stream(["mcp__tab-mcp__page_add_todo"], false))).toContain(
			"no result",
		);
	});

	test("no copy of the token is kept", () => {
		const metrics = parseStream(
			redact(stream(["mcp__tab-mcp__page_add_todo"]), TOKEN),
		);
		expect(metrics.answer).toBe("done <token>");
		expect(redact("a tok-123456 b tok-123456", TOKEN)).toBe(
			"a <token> b <token>",
		);
	});
});
