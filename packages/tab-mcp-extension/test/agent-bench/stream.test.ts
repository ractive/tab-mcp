import { describe, expect, test } from "bun:test";
import { parseStream } from "./stream.ts";

const line = (value: unknown) => JSON.stringify(value);

const RUN = [
	line({
		type: "system",
		subtype: "init",
		model: "claude-sonnet-5-5",
		mcp_servers: [{ name: "tab-mcp", status: "connected" }],
		tools: ["mcp__tab-mcp__page_add_todo", "mcp__tab-mcp__page_info"],
	}),
	line({
		type: "assistant",
		message: {
			content: [
				{ type: "text", text: "Adding." },
				{ type: "tool_use", id: "u1", name: "mcp__tab-mcp__page_add_todo" },
			],
		},
	}),
	line({
		type: "user",
		message: {
			content: [{ type: "tool_result", tool_use_id: "u1", content: "ok" }],
		},
	}),
	line({
		type: "assistant",
		message: {
			content: [
				{ type: "tool_use", id: "u2", name: "mcp__tab-mcp__page_list_todos" },
			],
		},
	}),
	line({
		type: "user",
		message: {
			content: [
				{
					type: "tool_result",
					tool_use_id: "u2",
					is_error: true,
					content: [{ type: "text", text: "No such tab" }],
				},
			],
		},
	}),
	"not json: a warning of Claude Code's",
	line({
		type: "result",
		subtype: "success",
		is_error: false,
		num_turns: 3,
		duration_ms: 12_000,
		duration_api_ms: 9_000,
		total_cost_usd: 0.02,
		result: "Left: Buy milk",
		usage: {
			input_tokens: 10,
			cache_creation_input_tokens: 2000,
			cache_read_input_tokens: 5000,
			output_tokens: 300,
		},
		permission_denials: [{ tool_name: "mcp__tab-mcp__browser_act" }],
	}),
].join("\n");

describe("parseStream", () => {
	test("counts calls, errors, denials, turns, time and tokens", () => {
		const metrics = parseStream(RUN);
		expect(metrics.model).toBe("claude-sonnet-5-5");
		expect(metrics.mcpServers).toEqual({ "tab-mcp": "connected" });
		expect(metrics.initTools).toEqual([
			"mcp__tab-mcp__page_add_todo",
			"mcp__tab-mcp__page_info",
		]);
		expect(metrics.toolCalls).toEqual([
			"mcp__tab-mcp__page_add_todo",
			"mcp__tab-mcp__page_list_todos",
		]);
		expect(metrics.toolErrors).toEqual([
			{ tool: "mcp__tab-mcp__page_list_todos", text: "No such tab" },
		]);
		expect(metrics.denied).toEqual(["mcp__tab-mcp__browser_act"]);
		expect(metrics.turns).toBe(3);
		expect(metrics.durationMs).toBe(12_000);
		expect(metrics.apiMs).toBe(9_000);
		expect(metrics.costUsd).toBe(0.02);
		expect(metrics.tokens).toEqual({
			input: 10,
			cacheCreation: 2000,
			cacheRead: 5000,
			output: 300,
		});
		expect(metrics.isError).toBe(false);
		expect(metrics.answer).toBe("Left: Buy milk");
		expect(metrics.other).toEqual(["not json: a warning of Claude Code's"]);
	});

	test("keeps the session, each call's input and its result's text", () => {
		const metrics = parseStream(
			[
				line({
					type: "system",
					subtype: "init",
					session_id: "s-42",
					tools: [],
				}),
				line({
					type: "assistant",
					message: {
						content: [
							{
								type: "tool_use",
								id: "a",
								name: "mcp__claude-in-chrome__javascript_tool",
								input: { text: "1 + 1", tabId: 3 },
							},
							{
								type: "tool_use",
								id: "b",
								name: "mcp__claude-in-chrome__read_page",
								input: { tabId: 3 },
							},
						],
					},
				}),
				line({
					type: "user",
					message: {
						content: [
							{
								type: "tool_result",
								tool_use_id: "a",
								content: [{ type: "text", text: "2" }],
							},
						],
					},
				}),
			].join("\n"),
		);
		expect(metrics.sessionId).toBe("s-42");
		expect(metrics.toolUses).toEqual([
			{
				name: "mcp__claude-in-chrome__javascript_tool",
				input: { text: "1 + 1", tabId: 3 },
				result: "2",
				isError: false,
			},
			{ name: "mcp__claude-in-chrome__read_page", input: { tabId: 3 } },
		]);
	});

	test("a run cut off before its result has no totals", () => {
		const metrics = parseStream(RUN.split("\n").slice(0, 3).join("\n"));
		expect(metrics.toolCalls).toHaveLength(1);
		expect(metrics.turns).toBeUndefined();
		expect(metrics.tokens).toBeUndefined();
	});
});
