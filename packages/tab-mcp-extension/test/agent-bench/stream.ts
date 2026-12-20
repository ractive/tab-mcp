/**
 * What a `claude -p --output-format stream-json --verbose` run counts: one
 * JSON object a line (`system` init, `assistant` and `user` messages, the
 * closing `result`).
 */

export interface Tokens {
	input: number;
	cacheCreation: number;
	cacheRead: number;
	output: number;
}

/** A tool call with its input and, once it came, its result's text. */
export interface ToolUse {
	name: string;
	input: unknown;
	result?: string;
	isError?: boolean;
}

export interface StreamMetrics {
	/** The session's id (from `system` init), to resume it. */
	sessionId?: string;
	/** The model the session used (from `system` init). */
	model?: string;
	/** Each MCP server's status at the start ("connected", "failed", ...). */
	mcpServers: Record<string, string>;
	/** The tools the model had (from `system` init); `undefined` without an init. */
	initTools?: string[];
	/** Every tool call, in order, by name. */
	toolCalls: string[];
	/** The same calls with their inputs and results. */
	toolUses: ToolUse[];
	/** The calls whose result came back with `is_error`. */
	toolErrors: { tool: string; text: string }[];
	/** Calls Claude Code refused (no permission). */
	denied: string[];
	/** From `result`; `undefined` when the run ended without one. */
	turns?: number;
	durationMs?: number;
	apiMs?: number;
	costUsd?: number;
	tokens?: Tokens;
	isError?: boolean;
	subtype?: string;
	answer?: string;
	/** Lines that were not JSON (Claude Code's own messages, a crash). */
	other: string[];
}

type Json = Record<string, unknown>;

const text = (content: unknown): string =>
	typeof content === "string"
		? content
		: Array.isArray(content)
			? content
					.map((part) =>
						typeof part === "object" && part !== null && "text" in part
							? String((part as Json)["text"])
							: "",
					)
					.join(" ")
			: "";

const number = (value: unknown): number =>
	typeof value === "number" ? value : 0;

export function parseStream(output: string): StreamMetrics {
	const metrics: StreamMetrics = {
		mcpServers: {},
		toolCalls: [],
		toolUses: [],
		toolErrors: [],
		denied: [],
		other: [],
	};
	const names = new Map<string, string>();
	const uses = new Map<string, ToolUse>();
	for (const line of output.split("\n")) {
		if (line.trim() === "") continue;
		let event: Json;
		try {
			event = JSON.parse(line) as Json;
		} catch {
			metrics.other.push(line);
			continue;
		}
		const message = event["message"] as Json | undefined;
		const content = Array.isArray(message?.["content"])
			? (message["content"] as Json[])
			: [];
		switch (event["type"]) {
			case "system":
				if (event["subtype"] !== "init") break;
				if (typeof event["session_id"] === "string")
					metrics.sessionId = event["session_id"];
				if (typeof event["model"] === "string") metrics.model = event["model"];
				if (Array.isArray(event["tools"]))
					metrics.initTools = (event["tools"] as unknown[]).map(String);
				for (const server of (event["mcp_servers"] as Json[]) ?? [])
					metrics.mcpServers[String(server["name"])] = String(server["status"]);
				break;
			case "assistant":
				for (const part of content)
					if (part["type"] === "tool_use") {
						const name = String(part["name"]);
						const use: ToolUse = { name, input: part["input"] };
						names.set(String(part["id"]), name);
						uses.set(String(part["id"]), use);
						metrics.toolCalls.push(name);
						metrics.toolUses.push(use);
					}
				break;
			case "user":
				for (const part of content) {
					if (part["type"] !== "tool_result") continue;
					const use = uses.get(String(part["tool_use_id"]));
					if (use !== undefined) {
						use.result = text(part["content"]);
						use.isError = part["is_error"] === true;
					}
					if (part["is_error"] === true)
						metrics.toolErrors.push({
							tool: names.get(String(part["tool_use_id"])) ?? "?",
							text: text(part["content"]).slice(0, 300),
						});
				}
				break;
			case "result": {
				const usage = (event["usage"] as Json | undefined) ?? {};
				metrics.turns = number(event["num_turns"]);
				metrics.durationMs = number(event["duration_ms"]);
				metrics.apiMs = number(event["duration_api_ms"]);
				metrics.costUsd = number(event["total_cost_usd"]);
				metrics.tokens = {
					input: number(usage["input_tokens"]),
					cacheCreation: number(usage["cache_creation_input_tokens"]),
					cacheRead: number(usage["cache_read_input_tokens"]),
					output: number(usage["output_tokens"]),
				};
				metrics.isError = event["is_error"] === true;
				metrics.subtype = String(event["subtype"] ?? "");
				if (typeof event["result"] === "string")
					metrics.answer = event["result"];
				for (const denial of (event["permission_denials"] as Json[]) ?? [])
					metrics.denied.push(String(denial["tool_name"]));
				break;
			}
		}
	}
	return metrics;
}
