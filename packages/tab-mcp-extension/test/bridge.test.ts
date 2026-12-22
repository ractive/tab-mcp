/**
 * The WebMCP bridge without a browser: names, descriptions, schemas, results,
 * how the offered tools follow the page, and calls by name.
 */

import { describe, expect, test } from "bun:test";
import { Validator } from "@cfworker/json-schema";
import type {
	ConfirmRequest,
	ModelContextTool,
	ToolExecuteCallbackOptions,
} from "@ractive-ch/tab-mcp-client";
import { canonicalJson } from "../src/canonical.ts";
import { callTool, pageTools } from "../src/content.ts";
import type { CallResult, PageTool, PageTools } from "../src/messages.ts";
import {
	type BridgeChrome,
	bridgedName,
	type CallTarget,
	type Confirm,
	cutBytes,
	describe as describeTool,
	descriptionCap,
	type LookedUp,
	MAX_BLOCKS,
	MAX_DESCRIPTION,
	MAX_DESCRIPTIONS_BYTES,
	MAX_ERROR,
	MAX_IMAGES_BASE64,
	MAX_NAME,
	MAX_PATTERN,
	MAX_RESULT,
	MAX_SCHEMA_BYTES,
	MAX_TOOLS,
	outputSchemaOf,
	PageToolBridge,
	resultOf,
	schemaFor,
} from "../src/worker/bridge.ts";
import {
	createTools,
	type Listing,
	listing,
	MAX_LISTED_SCHEMAS,
	OWN_TOOL_NAMES,
} from "../src/worker/tools.ts";

describe("names, descriptions, schemas", () => {
	test("page tools are page_<name>, in names every AI app takes (Claude: no dots, 64)", () => {
		expect(bridgedName("search")).toBe("page_search");
		expect(bridgedName("dotted.name")).toBe("page_dotted_name");
		expect(bridgedName("with space")).toBe("page_with_space");
		expect(bridgedName("a".repeat(59))).toBe(`page_${"a".repeat(59)}`);
		expect(bridgedName("a".repeat(60))).toBeUndefined();
		expect(bridgedName("")).toBeUndefined();
	});

	test("descriptions start with the page's origin and are cut", () => {
		expect(describeTool("https://shop.example", "Finds things.")).toBe(
			"From https://shop.example: Finds things.",
		);
		expect(MAX_DESCRIPTION).toBe(8000);
		const long = describeTool("https://x.example", "y".repeat(20_000));
		expect(long.length).toBe(
			"From https://x.example: ".length + MAX_DESCRIPTION,
		);
		expect(long.endsWith("…")).toBe(true);
		expect(describeTool("https://x.example", "  ")).toBe(
			"From https://x.example: (no description)",
		);
	});

	test("descriptions share a byte budget: the longest are cut to one length, short ones stay whole (DEC-192)", () => {
		expect(MAX_DESCRIPTIONS_BYTES).toBe(65_536);
		expect(descriptionCap([10, 20], 100)).toBe(Number.POSITIVE_INFINITY);
		expect(descriptionCap([10, 100, 100], 150)).toBe(70);
		expect(descriptionCap([100, 10, 100], 150)).toBe(70);
		// Cut by bytes, never half a character, "…" counted.
		const cut = cutBytes("ab語語語", 9);
		expect(cut).toBe("ab語…");
		expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(9);
		expect(cutBytes("short", 9)).toBe("short");
		expect(describeTool("https://x.example", "語".repeat(100), 30)).toBe(
			`From https://x.example: ${"語".repeat(9)}…`,
		);
	});

	test("schemas: object schemas pass, others and big ones are left out", () => {
		expect(schemaFor({})).toEqual({
			schema: { type: "object", properties: {} },
		});
		expect(
			schemaFor({
				inputSchema: { type: "object", properties: { q: { type: "string" } } },
			}),
		).toEqual({
			schema: { type: "object", properties: { q: { type: "string" } } },
		});
		expect(schemaFor({ inputSchema: { type: "string" } })).toHaveProperty(
			"problem",
		);
		expect(schemaFor({ inputSchema: ["object"] })).toHaveProperty("problem");
		expect(schemaFor({ schemaTooBig: true })).toHaveProperty("problem");
		const big = { type: "object", description: "z".repeat(MAX_SCHEMA_BYTES) };
		expect(schemaFor({ inputSchema: big })).toHaveProperty("problem");
	});

	test("the page's regular expressions are not run in the panel; a pattern is noted in the description (WM 8)", () => {
		expect(
			schemaFor({
				inputSchema: {
					type: "object",
					properties: {
						q: { type: "string", pattern: "^(a+)+$" },
						code: {
							type: "string",
							description: "The order code.",
							pattern: `^[A-Z]{3}${"x".repeat(MAX_PATTERN)}`,
						},
						// A description that is not a string gives way to the note.
						odd: { type: "string", description: 7, pattern: "^x$" },
					},
					patternProperties: { "^x": { type: "number" } },
				},
			}),
		).toEqual({
			schema: {
				type: "object",
				description:
					"(Properties whose names match the regular expression ^x are allowed too.)",
				properties: {
					q: {
						type: "string",
						description: "(Must match the regular expression ^(a+)+$.)",
					},
					code: {
						type: "string",
						description: `The order code. (Must match the regular expression ^[A-Z]{3}${"x".repeat(MAX_PATTERN - 10)}….)`,
					},
					odd: {
						type: "string",
						description: "(Must match the regular expression ^x$.)",
					},
				},
			},
		});
	});

	test("a parameter named pattern stays: only the keyword goes (ES 2)", () => {
		const schema = {
			type: "object",
			properties: {
				pattern: { type: "string", pattern: "^(a+)+$" },
				patternProperties: { type: "object" },
			},
			required: ["pattern"],
			additionalProperties: false,
			$defs: { pattern: { type: "string", pattern: "x" } },
			dependentSchemas: { pattern: { required: ["patternProperties"] } },
			dependencies: { pattern: ["patternProperties"] },
			// Data, not schemas: kept as they are.
			default: { pattern: "keep" },
			examples: [{ pattern: "keep" }],
			enum: [{ pattern: "keep" }],
			// A keyword the validator does not know but would reach by a $ref.
			"x-extra": { type: "string", pattern: "(a|a)*$" },
			anyOf: [{ properties: { q: { pattern: "y" } } }],
		};
		expect(schemaFor({ inputSchema: schema })).toEqual({
			schema: {
				type: "object",
				properties: {
					pattern: {
						type: "string",
						description: "(Must match the regular expression ^(a+)+$.)",
					},
					patternProperties: { type: "object" },
				},
				required: ["pattern"],
				additionalProperties: false,
				$defs: {
					pattern: {
						type: "string",
						description: "(Must match the regular expression x.)",
					},
				},
				dependentSchemas: { pattern: { required: ["patternProperties"] } },
				dependencies: { pattern: ["patternProperties"] },
				default: { pattern: "keep" },
				examples: [{ pattern: "keep" }],
				enum: [{ pattern: "keep" }],
				"x-extra": {
					type: "string",
					description: "(Must match the regular expression (a|a)*$.)",
				},
				anyOf: [
					{
						properties: {
							q: { description: "(Must match the regular expression y.)" },
						},
					},
				],
			},
		});
	});

	/** Whether `schema` (validated in full, patterns included) accepts `value`. */
	const accepts = (schema: unknown, value: unknown) =>
		new Validator(schema as Record<string, unknown>, "2020-12", false).validate(
			value,
		).valid;
	const offered = (schema: Record<string, unknown>) => {
		const made = schemaFor({ inputSchema: schema });
		if (!("schema" in made)) throw new Error(made.problem);
		return made.schema;
	};
	/**
	 * Each case: a schema with a regular expression where taking it away
	 * would have refused arguments the page's schema takes, and such arguments.
	 */
	const cases: [string, Record<string, unknown>, unknown[]][] = [
		[
			"patternProperties with additionalProperties: false (the review's)",
			{
				type: "object",
				patternProperties: { "^x-": { type: "string" } },
				additionalProperties: false,
			},
			[{ "x-name": "Alice" }, {}],
		],
		[
			"patternProperties with an additionalProperties schema",
			{
				type: "object",
				patternProperties: { "^x-": { type: "string" } },
				additionalProperties: { type: "number" },
			},
			[{ "x-name": "Alice", n: 1 }],
		],
		[
			"patternProperties with unevaluatedProperties: false",
			{
				type: "object",
				patternProperties: { "^x-": { type: "string" } },
				unevaluatedProperties: false,
			},
			[{ "x-name": "Alice" }],
		],
		[
			"patternProperties in an allOf, unevaluatedProperties beside it",
			{
				type: "object",
				allOf: [{ patternProperties: { "^x-": { type: "string" } } }],
				unevaluatedProperties: false,
			},
			[{ "x-name": "Alice" }],
		],
		[
			"patternProperties nested in a property",
			{
				type: "object",
				properties: {
					tags: {
						type: "object",
						patternProperties: { "^[a-z]+$": { type: "string" } },
						additionalProperties: false,
					},
				},
			},
			[{ tags: { colour: "red" } }],
		],
		[
			"a pattern under not",
			{
				type: "object",
				properties: { code: { type: "string", not: { pattern: "^x" } } },
			},
			[{ code: "abc" }],
		],
		[
			"patternProperties under not",
			{
				type: "object",
				not: { patternProperties: { "^x-": { type: "number" } } },
			},
			[{ "x-a": "text" }],
		],
		[
			"patterns in oneOf",
			{
				type: "object",
				properties: {
					id: {
						oneOf: [
							{ type: "string", pattern: "^a" },
							{ type: "string", pattern: "^b" },
						],
					},
				},
			},
			[{ id: "abc" }],
		],
		[
			"a pattern in if",
			{
				type: "object",
				properties: { id: { type: "string" } },
				if: { properties: { id: { pattern: "^x" } } },
				// biome-ignore lint/suspicious/noThenProperty: a JSON Schema keyword
				then: { required: ["extra"] },
			},
			[{ id: "abc" }],
		],
		[
			"a pattern in contains with maxContains",
			{
				type: "object",
				properties: {
					list: {
						type: "array",
						contains: { type: "string", pattern: "^x" },
						maxContains: 1,
					},
				},
			},
			[{ list: ["x1", "a", "b"] }],
		],
		[
			"a pattern in a $defs entry that a not reaches by $ref",
			{
				type: "object",
				$defs: { x: { type: "string", pattern: "^x" } },
				properties: { code: { not: { $ref: "#/$defs/x" } } },
			},
			[{ code: "abc" }],
		],
		[
			"a pattern in a $defs entry, unevaluatedProperties beside its $ref",
			{
				type: "object",
				$defs: {
					tags: { patternProperties: { "^x-": { type: "string" } } },
				},
				$ref: "#/$defs/tags",
				unevaluatedProperties: false,
			},
			[{ "x-name": "Alice" }],
		],
	];

	for (const [name, schema, values] of cases)
		test(`what the page's schema takes, the offered one takes: ${name} (DEC-217)`, () => {
			for (const value of values) {
				expect(accepts(schema, value)).toBe(true);
				expect(accepts(offered(schema), value)).toBe(true);
			}
		});

	test("the review's schema: offered without its regular expression, the names noted (DEC-217)", () => {
		expect(
			offered({
				type: "object",
				patternProperties: { "^x-": { type: "string" } },
				additionalProperties: false,
			}),
		).toEqual({
			type: "object",
			description:
				"(Properties whose names match the regular expression ^x- are allowed too.)",
		});
	});

	test("only what the regular expressions touch goes (DEC-217)", () => {
		// propertyNames and properties only get looser: they stay.
		expect(
			offered({
				type: "object",
				description: "Tags.",
				propertyNames: { pattern: "^[a-z]+$", maxLength: 8 },
				properties: { a: { type: "string", pattern: "^a" } },
				additionalProperties: false,
				required: ["a"],
			}),
		).toEqual({
			type: "object",
			description: "Tags.",
			propertyNames: {
				maxLength: 8,
				description: "(Must match the regular expression ^[a-z]+$.)",
			},
			properties: {
				a: {
					type: "string",
					description: "(Must match the regular expression ^a.)",
				},
			},
			additionalProperties: false,
			required: ["a"],
		});
		// A oneOf beside an anyOf goes; maxContains without a looser contains stays.
		expect(
			offered({
				type: "object",
				anyOf: [{ required: ["a"] }, { required: ["b"] }],
				oneOf: [{ properties: { a: { pattern: "^a" } } }, { required: ["c"] }],
				properties: {
					list: { contains: { type: "number" }, maxContains: 2 },
				},
			}),
		).toEqual({
			type: "object",
			anyOf: [{ required: ["a"] }, { required: ["b"] }],
			properties: { list: { contains: { type: "number" }, maxContains: 2 } },
		});
	});

	test("a $ref to a schema that lost nothing keeps what is around it; one that did, or may have, does not (DEC-217)", () => {
		const defs = {
			Card: { type: "object", properties: { number: { type: "string" } } },
			Bank: { type: "object", properties: { iban: { type: "string" } } },
			Code: { type: "string", pattern: "^[A-Z]+$" },
			// Through another $ref, to a schema that lost something.
			Wrapped: { $ref: "#/$defs/Code" },
			// A cycle: each leads to the other; neither lost anything.
			A: { properties: { b: { $ref: "#/$defs/B" } } },
			B: { properties: { a: { $ref: "#/$defs/A" } } },
		};
		const made = offered({
			type: "object",
			$defs: defs,
			properties: {
				id: { type: "string", pattern: "^[0-9a-f-]+$" },
				payment: {
					oneOf: [{ $ref: "#/$defs/Card" }, { $ref: "#/$defs/Bank" }],
				},
				mode: { not: { $ref: "#/$defs/Card" } },
				tree: { not: { $ref: "#/$defs/A" } },
				code: { not: { $ref: "#/$defs/Code" } },
				wrapped: { not: { $ref: "#/$defs/Wrapped" } },
				elsewhere: { not: { $ref: "other.json#/x" } },
			},
			unevaluatedProperties: false,
		});
		const properties = made["properties"] as Record<string, unknown>;
		// Clean targets: not, oneOf and the cycle stay as the page wrote them.
		expect(properties["payment"]).toEqual({
			oneOf: [{ $ref: "#/$defs/Card" }, { $ref: "#/$defs/Bank" }],
		});
		expect(properties["mode"]).toEqual({ not: { $ref: "#/$defs/Card" } });
		expect(properties["tree"]).toEqual({ not: { $ref: "#/$defs/A" } });
		// A target that lost its pattern, directly or through a $ref, and one
		// that is not in this schema: the not goes.
		expect(properties["code"]).toEqual({});
		expect(properties["wrapped"]).toEqual({});
		expect(properties["elsewhere"]).toEqual({});
		// The root lost a pattern below it: unevaluatedProperties goes there.
		expect(made).not.toHaveProperty("unevaluatedProperties");
		// What the page's schema takes, the offered one takes.
		const value = { mode: "x", code: "abc", wrapped: "abc", elsewhere: 1 };
		expect(accepts(made, value)).toBe(true);
	});

	test("an $id below the root: every $ref counts as leading to a schema that lost something (DEC-217)", () => {
		const made = offered({
			type: "object",
			$defs: { Card: { $id: "https://x.example/card", type: "object" } },
			properties: {
				id: { type: "string", pattern: "^x" },
				mode: { not: { $ref: "#/$defs/Card" } },
			},
		});
		expect((made["properties"] as Record<string, unknown>)["mode"]).toEqual({});
	});

	test("a schema without regular expressions is offered as it is, $ref, not and oneOf included", () => {
		const schema = {
			type: "object",
			$defs: { s: { type: "string" } },
			properties: {
				a: { $ref: "#/$defs/s" },
				b: { not: { type: "number" } },
				c: { oneOf: [{ type: "string" }, { type: "number" }] },
				d: { type: "array", contains: { type: "number" }, maxContains: 1 },
			},
			if: { required: ["a"] },
			// biome-ignore lint/suspicious/noThenProperty: a JSON Schema keyword
			then: { required: ["b"] },
			additionalProperties: false,
			unevaluatedProperties: false,
		};
		expect(offered(schema)).toEqual(schema);
	});

	test("the review's arguments reach the page through webmcp_call (DEC-217)", async () => {
		const { state, chrome } = fakeChrome(
			page([
				pageTool("tag", {
					inputSchema: {
						type: "object",
						patternProperties: { "^x-": { type: "string" } },
						additionalProperties: false,
					},
				}),
			]),
		);
		const bridge = new PageToolBridge(registrar(), chrome);
		await bridge.refresh();
		expect(
			await bridge.callByName("tag", { "x-name": "Alice" }, options()),
		).toBe("done");
		expect(state.calls.map((c) => c.input)).toEqual([{ "x-name": "Alice" }]);
	});
});

describe("results", () => {
	test("a string is the text, cut to the limit", () => {
		expect(resultOf("Hello")).toBe("Hello");
		expect((resultOf("x".repeat(MAX_RESULT + 10)) as string).length).toBe(
			MAX_RESULT,
		);
	});

	test("the JSON of an MCP result passes as its text and image blocks", () => {
		expect(
			resultOf(JSON.stringify({ content: [{ type: "text", text: "hi" }] })),
		).toEqual({ content: [{ type: "text", text: "hi" }] });
		expect(
			resultOf(
				JSON.stringify({
					content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
					isError: true,
				}),
			),
		).toEqual({
			content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
			isError: true,
		});
	});

	test("the text of all blocks together stays within the budget", () => {
		const many = JSON.stringify({
			content: Array.from({ length: 5 }, () => ({
				type: "text",
				text: "y".repeat(MAX_RESULT / 2),
			})),
		});
		const result = resultOf(many) as { content: { text: string }[] };
		const total = result.content.reduce((n, b) => n + b.text.length, 0);
		expect(total).toBeLessThanOrEqual(MAX_RESULT);
	});

	test("images share one budget that fits the relay's 1 MiB; one beyond it is a note (ES 6)", () => {
		const half = "A".repeat(MAX_IMAGES_BASE64 / 2);
		const result = resultOf(
			JSON.stringify({
				content: [
					{ type: "image", data: half, mimeType: "image/png" },
					{ type: "image", data: half, mimeType: "image/png" },
					{ type: "image", data: "AAAA", mimeType: "image/png" },
					{ type: "text", text: "after" },
				],
			}),
		) as { content: { type: string; text?: string }[] };
		expect(result.content.map((b) => b.type)).toEqual([
			"image",
			"image",
			"text",
			"text",
		]);
		expect(result.content[2]?.text).toContain("left out");
		expect(result.content[3]?.text).toBe("after");
		// The most a result can carry: under 1 MiB as JSON (text as 3-byte UTF-8).
		expect(MAX_IMAGES_BASE64 + MAX_RESULT * 3).toBeLessThan(1024 * 1024);
	});

	test("past 32 blocks the rest are one line; MCP blocks it does not carry are a line each (DEC-224)", () => {
		const many = (n: number) =>
			JSON.stringify({
				content: Array.from({ length: n }, (_, i) => ({
					type: "text",
					text: `t${i}`,
				})),
			});
		const exactly = resultOf(many(MAX_BLOCKS)) as {
			content: { text: string }[];
		};
		expect(exactly.content).toHaveLength(MAX_BLOCKS);
		expect(exactly.content.at(-1)?.text).toBe(`t${MAX_BLOCKS - 1}`);
		const over = resultOf(many(MAX_BLOCKS + 8)) as {
			content: { text: string }[];
		};
		expect(over.content).toHaveLength(MAX_BLOCKS);
		expect(over.content.at(-1)?.text).toBe(
			"[9 more content blocks left out: the tab-mcp browser extension passes on 32 blocks of a result.]",
		);
		// With structuredContent one block less, for its note.
		const withStructured = resultOf(
			JSON.stringify({
				...JSON.parse(many(MAX_BLOCKS + 8)),
				structuredContent: { n: 1 },
			}),
		) as { content: { text: string }[] };
		expect(withStructured.content).toHaveLength(MAX_BLOCKS - 1);
		expect(withStructured.content.at(-1)?.text).toBe(
			"[10 more content blocks left out: the tab-mcp browser extension passes on 32 blocks of a result.]",
		);
		const others = resultOf(
			JSON.stringify({
				content: [
					{ type: "image", data: "<svg/>", mimeType: "image/png" },
					{ type: "image", data: "PHN2Zy8+", mimeType: "image/svg+xml" },
					{ type: "audio", data: "AAAA", mimeType: "audio/wav" },
					{ type: "resource_link", uri: "https://a.example/x", name: "x" },
					{ type: "resource", resource: { uri: "file:///b", blob: "AAAA" } },
					{ type: "text", text: "after" },
				],
			}),
		) as { content: { type: string; text?: string }[] };
		expect(others.content.map((b) => b.text)).toEqual([
			"[An image (image/png) was left out: its data is not base64.]",
			"[An image (image/svg+xml) was left out: the tab-mcp browser extension passes on text and PNG, JPEG, GIF and WebP images.]",
			"[audio content was left out: the tab-mcp browser extension passes on text and PNG, JPEG, GIF and WebP images.]",
			"[resource_link content was left out: the tab-mcp browser extension passes on text and PNG, JPEG, GIF and WebP images.]",
			"[resource content was left out: the tab-mcp browser extension passes on text and PNG, JPEG, GIF and WebP images.]",
			"after",
		]);
	});

	test("a text resource passes as text after its uri, within the text budget (review of PR 236)", () => {
		const notes = "n".repeat(MAX_RESULT);
		expect(
			resultOf(
				JSON.stringify({
					content: [
						{ type: "text", text: "See file" },
						{
							type: "resource",
							resource: {
								uri: "file:///notes.txt",
								mimeType: "text/plain",
								text: notes,
							},
						},
					],
				}),
			),
		).toEqual({
			content: [
				{ type: "text", text: "See file" },
				{
					type: "text",
					text: `file:///notes.txt\n${notes.slice(0, MAX_RESULT - "See file".length - "file:///notes.txt\n".length - 1)}…`,
				},
			],
		});
	});

	test("what it makes comes back unchanged when given again: the content script's shrink, then the worker (review of PR 236)", () => {
		const big = "A".repeat(MAX_IMAGES_BASE64);
		const pages = [
			{
				content: [
					{ type: "text", text: "t".repeat(MAX_RESULT) },
					{ type: "image", data: big, mimeType: "image/png" },
					{ type: "image", data: big, mimeType: "image/png" },
				],
				structuredContent: { s: "s".repeat(MAX_RESULT) },
			},
			{
				content: Array.from({ length: MAX_BLOCKS }, () => ({
					type: "text",
					text: "x",
				})),
				structuredContent: { s: "s".repeat(MAX_RESULT) },
			},
			{
				content: [
					{ type: "audio", data: "AAAA", mimeType: "audio/wav" },
					{ type: "text", text: "y".repeat(MAX_RESULT * 2) },
				],
			},
		];
		for (const page of pages) {
			const once = resultOf(JSON.stringify(page));
			expect(resultOf(JSON.stringify(once))).toEqual(once);
			const text = (once as { content: { text?: string }[] }).content.reduce(
				(n, b) => n + (b.text?.length ?? 0),
				0,
			);
			expect(text).toBeLessThanOrEqual(MAX_RESULT);
		}
	});

	test("structuredContent passes where it fits the text budget the blocks left, with isError (DEC-224)", () => {
		const text = { type: "text", text: '{"n":1}' };
		expect(
			resultOf(
				JSON.stringify({
					content: [text],
					structuredContent: { n: 1 },
					isError: true,
					_meta: { "example.com/x": 1 },
					other: 2,
				}),
			),
		).toEqual({ content: [text], structuredContent: { n: 1 }, isError: true });
		// Not an object: left out.
		expect(
			resultOf(JSON.stringify({ content: [text], structuredContent: [1] })),
		).toEqual({ content: [text] });
		// The blocks' text and the structuredContent's JSON together within MAX_RESULT.
		const half = "y".repeat(MAX_RESULT / 2);
		const fits = { s: "y".repeat(MAX_RESULT / 2 - 20) };
		expect(
			resultOf(
				JSON.stringify({
					content: [{ type: "text", text: half }],
					structuredContent: fits,
				}),
			),
		).toMatchObject({ structuredContent: fits });
		// Past it: left out, with a note that says so (review of PR 236).
		const tooBig = { s: half };
		expect(
			resultOf(
				JSON.stringify({
					content: [{ type: "text", text: half }],
					structuredContent: tooBig,
				}),
			),
		).toEqual({
			content: [
				{ type: "text", text: half },
				{
					type: "text",
					text: `[structuredContent of ${JSON.stringify(tooBig).length} characters was left out: with the text it is over the 100000 characters the tab-mcp browser extension passes on.]`,
				},
			],
		});
	});

	test("content that is not MCP blocks, other JSON stay (cut) text", () => {
		const odd = JSON.stringify({
			content: [{ type: "resource", uri: "file:///etc/passwd" }],
		});
		expect(resultOf(odd)).toBe(odd);
		// Data with a content key that is no MCP result: text, so that the
		// library cannot take it for one past the budget.
		const data = JSON.stringify({ title: "Post", content: ["para"] });
		expect(resultOf(data)).toBe(data);
		expect(resultOf("{not json")).toBe("{not json");
		expect(resultOf("[1,2]")).toBe("[1,2]");
	});

	test("the JSON of another object is that object, so the AI app gets structuredContent (WM 8)", () => {
		expect(resultOf('{"ordered":"tea","cups":2}')).toEqual({
			ordered: "tea",
			cups: 2,
		});
		// Past the text budget it stays (cut) text.
		const big = JSON.stringify({ text: "x".repeat(MAX_RESULT) });
		expect(typeof resultOf(big)).toBe("string");
	});

	test("a JSON-encoded string, as the draft serializes every result, is that string (WM 7)", () => {
		expect(resultOf('"Hello, Ada!"')).toBe("Hello, Ada!");
		expect(resultOf('"line 1\\nline 2"')).toBe("line 1\nline 2");
		// Text that only starts with a quote stays as it is.
		expect(resultOf('"Hello" was said')).toBe('"Hello" was said');
		expect(
			(resultOf(JSON.stringify("x".repeat(MAX_RESULT + 10))) as string).length,
		).toBe(MAX_RESULT);
	});
});

/** A registrar like `TabMcp`: tools by name, gone when their signal aborts. */
function registrar(refuse: (tool: ModelContextTool) => boolean = () => false) {
	const tools = new Map<string, ModelContextTool>();
	return {
		tools,
		async registerTool(
			tool: ModelContextTool,
			options: { signal: AbortSignal },
		) {
			if (refuse(tool)) throw new TypeError(`refused ${tool.name}`);
			if (tools.has(tool.name)) throw new Error(`duplicate ${tool.name}`);
			tools.set(tool.name, tool);
			options.signal.addEventListener("abort", () => tools.delete(tool.name));
		},
	};
}

const pageTool = (name: string, extra: Partial<PageTool> = {}): PageTool => ({
	name,
	description: `The ${name} tool.`,
	inputSchema: { type: "object" },
	annotations: { readOnlyHint: true },
	...extra,
});

function page(tools: PageTool[], extra: Partial<PageTools> = {}): PageTools {
	return {
		url: "https://shop.example/",
		origin: "https://shop.example",
		documentId: "doc-1",
		more: 0,
		available: true,
		tools,
		...extra,
	};
}

/** Chrome as the bridge sees it, with the page's answer set by the test. */
function fakeChrome(initial: PageTools) {
	const state = {
		tabId: 1,
		/** The tab's address as Chrome reports it. */
		url: "https://shop.example/",
		page: initial as PageTools | Error,
		calls: [] as { tabId: number; target: CallTarget; input: unknown }[],
		answer: (async () => ({ ok: true, value: "done" })) as (
			signal: AbortSignal,
		) => Promise<CallResult>,
		settled: [] as number[],
		settledSignals: [] as AbortSignal[],
	};
	const chrome: BridgeChrome = {
		current: async () => ({ id: state.tabId, url: state.url, title: "" }),
		list: async () => {
			if (state.page instanceof Error) throw state.page;
			return state.page;
		},
		call: async (tabId, target, input, signal) => {
			state.calls.push({ tabId, target, input });
			return state.answer(signal);
		},
		settled: async (tabId, signal) => {
			state.settled.push(tabId);
			state.settledSignals.push(signal);
			return { url: "https://shop.example/thanks", title: "Thanks" };
		},
	};
	return { state, chrome };
}

/** A confirmation that answers `allow` and records what it was asked. */
function confirmer(allow: boolean | string = true) {
	const asked: { request: ConfirmRequest; tool: LookedUp }[] = [];
	const confirm: Confirm = async (request, tool) => {
		asked.push({ request, tool });
		if (allow === true) return;
		throw new Error(
			typeof allow === "string" ? allow : "The user did not allow this call.",
		);
	};
	return { asked, confirm };
}

const client = {
	kind: "relay" as const,
	grantId: "g",
	id: "https://client.example",
	host: "client.example",
};
const options = (
	signal = new AbortController().signal,
): ToolExecuteCallbackOptions => ({
	signal,
	client,
});

describe("the WebMCP draft's hints decide who asks (DEC-245)", () => {
	// Each row: the page's annotations as the content script sends them (or
	// none), what the AI app's page_<name> tool says, and whether tab-mcp
	// asks before a call. The draft: every hint defaults to false (§4.3.1);
	// consequentialHint is the place for "mandatory user confirmation
	// prompts" (§6.4.5); the others are the AI app's to act on.
	const rows: [
		string,
		PageTool["annotations"] | undefined,
		{ readOnlyHint: boolean; destructiveHint: boolean; asks: boolean },
	][] = [
		[
			"no annotations",
			undefined,
			{ readOnlyHint: false, destructiveHint: false, asks: false },
		],
		[
			"empty annotations",
			{},
			{ readOnlyHint: false, destructiveHint: false, asks: false },
		],
		[
			"every hint false",
			{ readOnlyHint: false, consequentialHint: false, debugging: false },
			{ readOnlyHint: false, destructiveHint: false, asks: false },
		],
		[
			"readOnlyHint",
			{ readOnlyHint: true },
			{ readOnlyHint: true, destructiveHint: false, asks: false },
		],
		[
			"consequentialHint",
			{ consequentialHint: true },
			{ readOnlyHint: false, destructiveHint: true, asks: true },
		],
		[
			"both: the reading that asks",
			{ readOnlyHint: true, consequentialHint: true },
			{ readOnlyHint: false, destructiveHint: true, asks: true },
		],
	];
	for (const [label, annotations, want] of rows)
		test(label, async () => {
			const reg = registrar();
			const { state, chrome } = fakeChrome(
				page([
					{
						name: "t",
						description: "The t tool.",
						inputSchema: { type: "object" },
						...(annotations === undefined ? {} : { annotations }),
					},
				]),
			);
			const { asked, confirm } = confirmer();
			const bridge = new PageToolBridge(reg, chrome, { confirm });
			await bridge.refresh();
			// Every result is the page's: untrusted, whatever the page's hint.
			expect(reg.tools.get("page_t")?.annotations).toEqual({
				readOnlyHint: want.readOnlyHint,
				destructiveHint: want.destructiveHint,
				openWorldHint: true,
				untrustedContentHint: true,
			});
			// webmcp_tools says the same.
			expect(bridge.state.tools[0]).toMatchObject({
				readOnly: want.readOnlyHint,
				consequential: want.destructiveHint,
			});
			await reg.tools.get("page_t")?.execute({}, options());
			await bridge.callByName("t", {}, options());
			expect(asked.length).toBe(want.asks ? 2 : 0);
			expect(state.calls.length).toBe(2);
			// The call goes with the claim it was offered with.
			expect(state.calls[0]?.target.readOnly).toBe(want.readOnlyHint);
		});

	test("debugging: not offered, by no setting (§4.3.1)", async () => {
		const reg = registrar();
		const { chrome } = fakeChrome(
			page([pageTool("dev", { annotations: { debugging: true } })]),
		);
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		expect(reg.tools.size).toBe(0);
		expect(bridge.state.tools[0]?.problem).toBe(
			"it is marked as a debugging tool, for the page's developers",
		);
	});

	test("a consequential tool the user does not allow does not run", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(
			page([pageTool("pay", { annotations: { consequentialHint: true } })]),
		);
		const { confirm } = confirmer(false);
		const bridge = new PageToolBridge(reg, chrome, { confirm });
		await bridge.refresh();
		await expect(
			reg.tools.get("page_pay")?.execute({}, options()),
		).rejects.toThrow("The user did not allow this call.");
		expect(state.calls).toEqual([]);
	});

	test("a tool the user left out is not offered and webmcp_call refuses it; offered again once the switch is on", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(
			page([pageTool("search"), pageTool("add", { annotations: {} })]),
		);
		const out = new Set(["https://shop.example add"]);
		const bridge = new PageToolBridge(reg, chrome, {
			leftOut: (origin, name) => out.has(`${origin} ${name}`),
		});
		await bridge.refresh();
		expect([...reg.tools.keys()]).toEqual(["page_search"]);
		expect(bridge.state.tools[1]).toMatchObject({
			name: "add",
			leftOut: true,
			problem: "the user left it out in the tab-mcp panel",
		});
		await expect(bridge.callByName("add", {}, options())).rejects.toThrow(
			"The page's tool add is not offered: the user left it out in the tab-mcp panel.",
		);
		expect(state.calls).toEqual([]);
		out.clear();
		await bridge.refresh();
		expect([...reg.tools.keys()].sort()).toEqual(["page_add", "page_search"]);
		// Left out again: its page_<name> tool, still registered until the
		// next read, refuses at once (review of PR 342).
		out.add("https://shop.example add");
		await expect(
			reg.tools.get("page_add")?.execute({}, options()),
		).rejects.toThrow(
			"The page's tool add is not offered: the user left it out in the tab-mcp panel.",
		);
		expect(state.calls).toEqual([]);
	});
});

describe("PageToolBridge", () => {
	test("offers the page's tools with the bridge's hints", async () => {
		const reg = registrar();
		const { chrome } = fakeChrome(
			page([pageTool("search"), pageTool("buy", { annotations: {} })]),
		);
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		expect([...reg.tools.keys()].sort()).toEqual(["page_buy", "page_search"]);
		expect(reg.tools.get("page_search")?.annotations).toEqual({
			readOnlyHint: true,
			destructiveHint: false,
			openWorldHint: true,
			untrustedContentHint: true,
		});
		// Nothing said about it: an ordinary tool, the draft's default
		// (DEC-245); untrusted whatever the page said.
		expect(reg.tools.get("page_buy")?.annotations).toEqual({
			readOnlyHint: false,
			destructiveHint: false,
			openWorldHint: true,
			untrustedContentHint: true,
		});
		expect(reg.tools.get("page_search")?.description).toBe(
			"From https://shop.example: The search tool.",
		);
		// The listed descriptions carry the origin too.
		expect(bridge.state.tools[0]?.description).toStartWith(
			"From https://shop.example: ",
		);
	});

	test("a page cannot give its page_<name> tool a _meta (anthropic/alwaysLoad stays the extension's)", async () => {
		const reg = registrar();
		const smuggled = {
			...pageTool("search"),
			_meta: { "anthropic/alwaysLoad": true },
		} as PageTool;
		const { chrome } = fakeChrome(page([smuggled]));
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		expect(reg.tools.has("page_search")).toBe(true);
		expect(Object.hasOwn(reg.tools.get("page_search") ?? {}, "_meta")).toBe(
			false,
		);
	});

	test("destructiveHint is the page's consequentialHint, false when it said nothing (DEC-245)", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(
			page([
				pageTool("search"),
				pageTool("add_todo", { annotations: { consequentialHint: false } }),
				pageTool("delete_todos", {
					annotations: { consequentialHint: true },
				}),
				pageTool("place_order", { annotations: {} }),
			]),
		);
		const { asked, confirm } = confirmer();
		const bridge = new PageToolBridge(reg, chrome, { confirm });
		await bridge.refresh();
		const hint = (name: string) =>
			reg.tools.get(`page_${name}`)?.annotations?.destructiveHint;
		expect(hint("search")).toBe(false);
		// Given as false, not left out: MCP's default for a missing one is true.
		expect(hint("add_todo")).toBe(false);
		expect(hint("delete_todos")).toBe(true);
		expect(hint("place_order")).toBe(false);
		// webmcp_tools says the same.
		expect(
			Object.fromEntries(
				bridge.state.tools.map((t) => [t.name, [t.readOnly, t.consequential]]),
			),
		).toEqual({
			search: [true, false],
			add_todo: [false, false],
			delete_todos: [false, true],
			place_order: [false, false],
		});
		// Only the consequential one asks (DEC-245).
		await reg.tools.get("page_add_todo")?.execute({}, options());
		await reg.tools.get("page_delete_todos")?.execute({}, options());
		expect(asked.map((a) => a.tool.name)).toEqual(["delete_todos"]);
		expect(state.calls.map((c) => c.target.name)).toEqual([
			"add_todo",
			"delete_todos",
		]);
		// A page that registers the tool again with another hint: a new tool,
		// so the AI app hears that the tools changed.
		const before = reg.tools.get("page_add_todo");
		state.page = page([
			pageTool("search"),
			pageTool("add_todo", { annotations: { consequentialHint: true } }),
		]);
		await bridge.refresh();
		expect(reg.tools.get("page_add_todo")).not.toBe(before);
		expect(hint("add_todo")).toBe(true);
	});

	test("webmcp_tools gives each offered tool's input schema, as offered (EQ 1)", async () => {
		const reg = registrar();
		const schema = {
			type: "object",
			properties: { q: { type: "string", pattern: "^x" } },
			required: ["q"],
		};
		const { chrome } = fakeChrome(
			page([
				pageTool("search", { inputSchema: schema }),
				pageTool("odd", { inputSchema: { type: "array" } }),
			]),
		);
		const bridge = new PageToolBridge(reg, chrome);
		const listed = createTools(
			{
				current: async () => ({ id: 1, url: "", title: "" }),
				page: async () => ({}) as never,
			},
			() => bridge,
		).find((t) => t.name === "webmcp_tools");
		const state = (await listed?.execute({}, options())) as Listing;
		const offered = {
			type: "object",
			properties: {
				q: {
					type: "string",
					description: "(Must match the regular expression ^x.)",
				},
			},
			required: ["q"],
		};
		expect(state.tools.find((t) => t.name === "search")?.inputSchema).toEqual(
			offered,
		);
		// The same schema the page_<name> tool has.
		expect(reg.tools.get("page_search")?.inputSchema).toEqual(offered);
		// One that is not offered has none.
		expect(state.tools.find((t) => t.name === "odd")).not.toHaveProperty(
			"inputSchema",
		);
		// The tab as list_tabs names it and tab takes it (DEC-230).
		expect(state.tab).toBe("1");
		expect(state).not.toHaveProperty("tabId");
	});

	test("a page's outputSchema is shown in webmcp_tools, not declared on page_<name> (WM 3, DEC-144)", async () => {
		const reg = registrar();
		const outputSchema = {
			type: "object",
			properties: { total: { type: "string", pattern: "^\\d+$" } },
		};
		const { chrome } = fakeChrome(
			page([
				pageTool("order", { outputSchema }),
				pageTool("plain"),
				pageTool("odd", { outputSchema: "not a schema" }),
			]),
		);
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		const shown = {
			type: "object",
			properties: {
				total: {
					type: "string",
					description: "(Must match the regular expression ^\\d+$.)",
				},
			},
		};
		expect(bridge.state.tools.map((t) => t.outputSchema)).toEqual([
			shown,
			undefined,
			undefined,
		]);
		expect(reg.tools.get("page_order")).not.toHaveProperty("outputSchema");
		expect(
			outputSchemaOf({
				type: "object",
				description: "z".repeat(MAX_SCHEMA_BYTES),
			}),
		).toBeUndefined();
	});

	test("a tool marked debugging is listed with its problem, not offered and not callable (WM 8)", async () => {
		const reg = registrar();
		const { chrome, state } = fakeChrome(
			page([
				pageTool("dump_state", { annotations: { debugging: true } }),
				pageTool("search"),
			]),
		);
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		expect([...reg.tools.keys()]).toEqual(["page_search"]);
		expect(bridge.state.tools[0]).toMatchObject({
			name: "dump_state",
			problem: "it is marked as a debugging tool, for the page's developers",
		});
		await expect(
			bridge.callByName("dump_state", {}, options()),
		).rejects.toThrow(
			"The page's tool dump_state is not offered: it is marked as a debugging tool, for the page's developers.",
		);
		expect(state.calls).toEqual([]);
	});

	test("the schemas webmcp_tools lists stay within a budget; past it a tool says where its schema is", async () => {
		const reg = registrar();
		// 64 tools with schemas near the 16 KB cap.
		const big = (i: number) => ({
			type: "object",
			description: `${i} ${"d".repeat(MAX_SCHEMA_BYTES - 200)}`,
		});
		const { chrome } = fakeChrome(
			page(
				Array.from({ length: MAX_TOOLS }, (_, i) =>
					pageTool(`t${i}`, { inputSchema: big(i) }),
				),
			),
		);
		const bridge = new PageToolBridge(reg, chrome);
		const listed = createTools(
			{
				current: async () => ({ id: 1, url: "", title: "" }),
				page: async () => ({}) as never,
			},
			() => bridge,
		).find((t) => t.name === "webmcp_tools");
		const state = (await listed?.execute({}, options())) as typeof bridge.state;
		const withSchema = state.tools.filter((t) => t.inputSchema !== undefined);
		expect(withSchema.length).toBeGreaterThan(0);
		expect(withSchema.length).toBeLessThan(MAX_TOOLS);
		expect(
			JSON.stringify(withSchema.map((t) => t.inputSchema)).length,
		).toBeLessThanOrEqual(MAX_LISTED_SCHEMAS + MAX_TOOLS);
		const left = state.tools.find((t) => t.inputSchema === undefined);
		expect(left?.schemaLeftOut).toContain(`inputSchema of ${left?.tool}`);
		// Twice (text and structuredContent) it still fits the relay's 1 MiB.
		expect(JSON.stringify(state).length * 2.2).toBeLessThan(1024 * 1024);
		// The bridge's own state keeps every schema (webmcp_call checks them).
		expect(bridge.state.tools.every((t) => t.inputSchema !== undefined)).toBe(
			true,
		);
	});

	test("64 long descriptions, Latin or not, stay within the budget together; a short one stays whole", async () => {
		for (const char of ["d", "語"]) {
			const reg = registrar();
			const { chrome } = fakeChrome(
				page([
					pageTool("short", { description: "Finds things." }),
					...Array.from({ length: MAX_TOOLS - 1 }, (_, i) =>
						pageTool(`t${i}`, { description: char.repeat(MAX_DESCRIPTION) }),
					),
				]),
			);
			const bridge = new PageToolBridge(reg, chrome);
			await bridge.refresh();
			const prefix = "From https://shop.example: ";
			const texts = bridge.state.tools.map((t) =>
				(t.description ?? "").slice(prefix.length),
			);
			expect(texts[0]).toBe("Finds things.");
			const bytes = texts.map((t) => new TextEncoder().encode(t).length);
			expect(bytes.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(
				MAX_DESCRIPTIONS_BYTES,
			);
			expect(texts.slice(1).every((t) => t.endsWith("…"))).toBe(true);
			// The offered tools carry the same cut description.
			expect(reg.tools.get("page_t0")?.description).toBe(
				bridge.state.tools[1]?.description,
			);
		}
	});

	test("output schemas count against the same budget and go first (WM 3)", () => {
		const schema = (n: number) => ({
			type: "object",
			description: "d".repeat(n),
		});
		const tool = (name: string, input: number, output: number) => ({
			name,
			tool: `page_${name}`,
			description: "d",
			readOnly: true,
			consequential: false,
			inputSchema: schema(input),
			outputSchema: schema(output),
		});
		const half = MAX_LISTED_SCHEMAS / 2;
		const listed = listing({
			available: true,
			tools: [tool("a", 1000, half), tool("b", half - 2000, 1000)],
		});
		// a keeps both; b keeps its input schema, which leaves no room for its output schema.
		expect(listed.tools[0]?.outputSchema).toBeDefined();
		expect(listed.tools[1]?.inputSchema).toBeDefined();
		expect(listed.tools[1]).not.toHaveProperty("outputSchema");
		expect(listed.tools[1]).not.toHaveProperty("schemaLeftOut");
		// Another tab's tools (no page_<name> tool): left out, webmcp_call says.
		const { tool: _, ...other } = tool("c", MAX_LISTED_SCHEMAS + 1, 10);
		const otherListed = listing({ available: true, tools: [other] });
		expect(otherListed.tools[0]?.schemaLeftOut).toBe(
			"The schemas of this page's tools are too large to list together: call webmcp_call with this tab (its error names what does not match).",
		);
	});

	test("a read that caught the tab between two pages reads once more by itself (back/forward cache)", async () => {
		const reg = registrar();
		// Chrome still reports the page before; the page is the next one.
		const { state, chrome } = fakeChrome(
			page([pageTool("buy", { annotations: { consequentialHint: true } })]),
		);
		state.url = "https://other.example/";
		const bridge = new PageToolBridge(reg, chrome, { pageChangedRetryMs: 10 });
		await bridge.refresh();
		expect(bridge.state.error).toContain("changed while its tools were read");
		// The tab it failed on, for the panel to say why the list is empty.
		expect(bridge.state.tabId).toBe(1);
		// No event comes (a page shown again from the cache loads nothing):
		// the bridge reads again on its own once the tab has settled.
		state.url = "https://shop.example/";
		await Bun.sleep(60);
		expect([...reg.tools.keys()]).toEqual(["page_buy"]);
		expect(bridge.state.error).toBeUndefined();
		bridge.stop();
	});

	test("a page that says it is another site than Chrome reports gets no tools (ES 4)", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(
			page([pageTool("buy", { annotations: { consequentialHint: true } })], {
				origin: "https://bank.example",
				url: "https://bank.example/",
			}),
		);
		const { asked, confirm } = confirmer();
		const bridge = new PageToolBridge(reg, chrome, { confirm });
		await bridge.refresh();
		expect(reg.tools.size).toBe(0);
		expect(bridge.state.error).toContain("changed while its tools were read");
		await expect(bridge.callByName("buy", {}, options())).rejects.toThrow(
			"offers no tool",
		);
		expect(asked).toEqual([]);
		// The same page on its own address: offered.
		state.url = "https://bank.example/account";
		await bridge.refresh();
		expect([...reg.tools.keys()]).toEqual(["page_buy"]);
	});

	test("follows the page: tools come, go, change, and a new page replaces all", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(page([pageTool("a"), pageTool("b")]));
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		const first = reg.tools.get("page_a");
		state.page = page([pageTool("a"), pageTool("c", { description: "New." })]);
		await bridge.refresh();
		expect([...reg.tools.keys()].sort()).toEqual(["page_a", "page_c"]);
		// An unchanged tool is not registered again.
		expect(reg.tools.get("page_a")).toBe(first);
		state.page = page([pageTool("a", { description: "Changed." })]);
		await bridge.refresh();
		expect(reg.tools.get("page_a")?.description).toContain("Changed.");
		// The same names on another page (a navigation) are other tools.
		const beforeNavigation = reg.tools.get("page_a");
		state.page = page([pageTool("a", { description: "Changed." })], {
			documentId: "doc-2",
		});
		await bridge.refresh();
		expect(reg.tools.get("page_a")).not.toBe(beforeNavigation);
		state.page = new Error(
			"The tab-mcp browser extension may not read this tab yet.",
		);
		await bridge.refresh();
		expect(reg.tools.size).toBe(0);
		expect(bridge.state.error).toContain("may not read");
	});

	test("leaves out what cannot be offered, says why, and bounds what it lists", async () => {
		const reg = registrar((tool) => tool.name === "page_refused");
		const many = Array.from({ length: MAX_TOOLS + 2 }, (_, i) =>
			pageTool(`t${i}`),
		);
		const { chrome } = fakeChrome(
			page(
				[
					pageTool("x".repeat(5000)),
					pageTool("odd", { inputSchema: { type: "array" } }),
					pageTool("refused", {
						outputSchema: { type: "object", properties: {} },
					}),
					...many,
				],
				{ more: 10 },
			),
		);
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		await Bun.sleep(0);
		const { tools, more } = bridge.state;
		expect(tools.length).toBe(MAX_TOOLS);
		expect(more).toBe(10 + 3 + MAX_TOOLS + 2 - MAX_TOOLS);
		expect(tools[0]?.name.length).toBe(MAX_NAME);
		expect(tools[0]?.problem).toContain("name");
		expect(tools.find((t) => t.name === "odd")?.problem).toContain("object");
		expect(tools.find((t) => t.name === "refused")?.problem).toContain(
			"refused",
		);
		// A tool the library refused carries no schema in the list either.
		expect(tools.find((t) => t.name === "refused")).not.toHaveProperty(
			"inputSchema",
		);
		expect(tools.find((t) => t.name === "refused")).not.toHaveProperty(
			"outputSchema",
		);
		// And listing() leaves out any output schema of a tool not offered.
		expect(
			listing({
				available: true,
				tools: [
					{
						name: "x",
						description: "d",
						readOnly: true,
						consequential: false,
						problem: "p",
						outputSchema: { type: "object" },
					},
				],
			}).tools[0],
		).not.toHaveProperty("outputSchema");
		expect(reg.tools.size).toBeLessThanOrEqual(MAX_TOOLS);
	});

	test("two page names that become one tool name: the second is left out", async () => {
		const reg = registrar();
		const { chrome } = fakeChrome(page([pageTool("a.b"), pageTool("a_b")]));
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		expect([...reg.tools.keys()]).toEqual(["page_a_b"]);
		expect(bridge.state.tools[1]?.problem).toContain("page_a_b");
	});

	test("a page tool whose name becomes one of the extension's own is left out, also from webmcp_call", async () => {
		// The extension's own tools are those names.
		const own = createTools(
			{
				current: async () => ({ id: 1, url: "", title: "" }),
				page: async () => ({}) as never,
			},
			() => ({}) as never,
		).map((t) => t.name);
		expect(own.sort()).toEqual([...OWN_TOOL_NAMES].sort());
		const reg = registrar();
		const { state, chrome } = fakeChrome(
			page([pageTool("info", { annotations: {} }), pageTool("search")]),
		);
		const bridge = new PageToolBridge(reg, chrome, {
			confirm: confirmer().confirm,
		});
		await bridge.refresh();
		expect([...reg.tools.keys()]).toEqual(["page_search"]);
		const info = bridge.state.tools.find((t) => t.name === "info");
		expect(info?.tool).toBeUndefined();
		expect(info?.problem).toContain("page_info");
		await expect(bridge.callByName("info", {}, options())).rejects.toThrow(
			"not offered",
		);
		expect(state.calls).toEqual([]);
	});

	test("a page's error and a refusal stay cut at MAX_ERROR, not at the descriptions' limit", async () => {
		expect(MAX_ERROR).toBe(1000);
		const reg = {
			async registerTool(tool: ModelContextTool) {
				if (tool.name === "page_refused") throw new TypeError("r".repeat(5000));
			},
		};
		const { chrome } = fakeChrome(
			page([pageTool("refused")], { error: "e".repeat(5000) }),
		);
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		await Bun.sleep(0);
		expect(bridge.state.error?.length).toBe(MAX_ERROR);
		expect(
			bridge.state.tools.find((t) => t.name === "refused")?.problem?.length,
		).toBe(MAX_ERROR);
	});

	test("a tool the library refuses is not callable through webmcp_call either", async () => {
		let refusals = 0;
		const reg = registrar((tool) => {
			if (tool.name !== "page_refused") return false;
			refusals++;
			return true;
		});
		const { state, chrome } = fakeChrome(
			page([pageTool("refused"), pageTool("search")]),
		);
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		await Bun.sleep(0);
		// Read again (webmcp_call refreshes first): not offered again.
		await bridge.refresh();
		expect(refusals).toBe(1);
		expect(
			bridge.state.tools.find((t) => t.name === "refused")?.problem,
		).toContain("refused");
		await expect(bridge.callByName("refused", {}, options())).rejects.toThrow(
			"refused",
		);
		expect(state.calls).toEqual([]);
		expect(await bridge.callByName("search", {}, options())).toBe("done");
	});

	test("a question names the page tool and the page it was listed from", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(
			page([pageTool("buy", { annotations: { consequentialHint: true } })]),
		);
		const { asked, confirm } = confirmer();
		const bridge = new PageToolBridge(reg, chrome, { confirm });
		await bridge.refresh();
		await reg.tools.get("page_buy")?.execute({}, options());
		expect(asked[0]?.tool).toEqual({
			tabId: 1,
			origin: "https://shop.example",
			documentId: "doc-1",
			name: "buy",
			readOnly: false,
		});
		state.page = page(
			[pageTool("buy", { annotations: { consequentialHint: true } })],
			{
				documentId: "doc-2",
			},
		);
		await bridge.refresh();
		await reg.tools.get("page_buy")?.execute({}, options());
		expect(asked[1]?.tool.documentId).toBe("doc-2");
	});

	test("page_<name> asks in the bridge; why a call did not run reaches the AI app (EQ 4)", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(
			page([pageTool("buy", { annotations: { consequentialHint: true } })]),
		);
		const answer = {
			allow: "The user was asked and did not answer within 60 s." as
				| boolean
				| string,
		};
		const bridge = new PageToolBridge(reg, chrome, {
			confirm: async () => {
				if (answer.allow !== true) throw new Error(String(answer.allow));
			},
		});
		await bridge.refresh();
		const tool = reg.tools.get("page_buy");
		// Not the library's "The user did not allow this call.": the bridge's own reason.
		await expect(Promise.resolve(tool?.execute({}, options()))).rejects.toThrow(
			"did not answer within 60 s",
		);
		answer.allow =
			"5 calls of this AI app already wait for the user's answer; this one was not asked.";
		await expect(Promise.resolve(tool?.execute({}, options()))).rejects.toThrow(
			"was not asked",
		);
		expect(state.calls).toEqual([]);
		answer.allow = true;
		expect(await tool?.execute({}, options())).toBe("done");
	});

	test("a page that changed while the user was asked: the tool does not run", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(
			page([pageTool("buy", { annotations: { consequentialHint: true } })]),
		);
		let bridge: PageToolBridge | undefined;
		let documents = 1;
		const confirm: Confirm = async () => {
			// While the question is open, the tab navigates.
			state.page = page(
				[pageTool("buy", { annotations: { consequentialHint: true } })],
				{
					documentId: `doc-${++documents}`,
				},
			);
			await bridge?.refresh();
		};
		bridge = new PageToolBridge(reg, chrome, { confirm });
		await bridge.refresh();
		const tool = reg.tools.get("page_buy");
		await expect(Promise.resolve(tool?.execute({}, options()))).rejects.toThrow(
			"changed while the user was asked",
		);
		await expect(bridge.callByName("buy", {}, options())).rejects.toThrow(
			"changed while the user was asked",
		);
		expect(state.calls).toEqual([]);
	});

	test("a tool offered again with another definition while the user was asked: it does not run", async () => {
		// The review of 2026-11-22: same document, name and read-only flag.
		const draft = pageTool("save", {
			title: "Save draft",
			description: "Save a draft only.",
			inputSchema: { type: "object", properties: { text: { type: "string" } } },
			annotations: { consequentialHint: true },
		});
		const changes: Partial<PageTool>[] = [
			{ title: "Publish" },
			{ description: "Publish the draft publicly." },
			{
				description: "Publish the draft publicly.",
				annotations: { consequentialHint: true, readOnlyHint: false },
			},
			{ annotations: {} },
			{
				inputSchema: { type: "object", properties: { to: { type: "string" } } },
			},
			{ outputSchema: { type: "object" } },
		];
		// Both ways of calling it: webmcp_call and the page_save tool.
		for (const way of ["webmcp_call", "page_save"])
			for (const change of changes) {
				const reg = registrar();
				const { state, chrome } = fakeChrome(page([draft]));
				let bridge: PageToolBridge | undefined;
				const asked: string[] = [];
				const confirm: Confirm = async (request) => {
					asked.push(request.tool.description);
					state.page = page([{ ...draft, ...change }]);
					await bridge?.refresh();
				};
				bridge = new PageToolBridge(reg, chrome, { confirm });
				await bridge.refresh();
				const call =
					way === "webmcp_call"
						? bridge.callByName("save", {}, options())
						: Promise.resolve(
								reg.tools.get("page_save")?.execute({}, options()),
							);
				await expect(call).rejects.toThrow(
					"The page's tool save changed while the user was asked; it did not run.",
				);
				expect(asked).toHaveLength(1);
				expect(asked[0]).toContain("Save a draft only.");
				expect(state.calls).toEqual([]);
			}
	});

	test("a tool offered again unchanged while the user was asked still runs", async () => {
		const draft = pageTool("save", {
			title: "Save draft",
			description: "Save a draft only.",
			annotations: { consequentialHint: true },
		});
		const reg = registrar();
		const { state, chrome } = fakeChrome(page([draft]));
		let bridge: PageToolBridge | undefined;
		const confirm: Confirm = async () => {
			// The same definition in new objects, as a page's toolchange gives it.
			state.page = page([structuredClone(draft)]);
			await bridge?.refresh();
		};
		bridge = new PageToolBridge(reg, chrome, { confirm });
		await bridge.refresh();
		expect(await bridge.callByName("save", {}, options())).toBe("done");
		expect(await reg.tools.get("page_save")?.execute({}, options())).toBe(
			"done",
		);
		expect(state.calls).toHaveLength(2);
	});

	test("the same tool with its fields in another order is the same tool: not offered anew, still runs (DEC-217)", async () => {
		const reg = registrar();
		let registrations = 0;
		const counting = {
			registerTool: (tool: ModelContextTool, opts: { signal: AbortSignal }) => {
				registrations++;
				return reg.registerTool(tool, opts);
			},
		};
		const draft: PageTool = {
			name: "save",
			title: "Save draft",
			description: "Save a draft only.",
			inputSchema: { type: "object", properties: { a: {}, b: {} } },
			annotations: { readOnlyHint: false, consequentialHint: true },
		};
		const reordered: PageTool = {
			annotations: { consequentialHint: true, readOnlyHint: false },
			inputSchema: { properties: { b: {}, a: {} }, type: "object" },
			description: "Save a draft only.",
			title: "Save draft",
			name: "save",
		};
		const { state, chrome } = fakeChrome(page([draft]));
		let bridge: PageToolBridge | undefined;
		const confirm: Confirm = async () => {
			state.page = page([reordered]);
			await bridge?.refresh();
		};
		bridge = new PageToolBridge(counting, chrome, { confirm });
		await bridge.refresh();
		expect(registrations).toBe(1);
		expect(await bridge.callByName("save", {}, options())).toBe("done");
		expect(registrations).toBe(1);
		expect(state.calls[0]?.target.definition).toBe(canonicalJson(reordered));
	});

	test("a tool registered again after the answer, before the bridge read it: the content script refuses the call (DEC-217)", async () => {
		// The page as the content script reads it, with a tool the test changes.
		const registered: Record<string, unknown>[] = [
			{
				name: "save",
				description: "Save a draft only.",
				inputSchema: { type: "object" },
				annotations: { readOnlyHint: false, consequentialHint: true },
			},
		];
		const executed: string[] = [];
		const doc = {
			location: {
				href: "https://shop.example/",
				origin: "https://shop.example",
			},
			modelContext: {
				getTools: async () => registered,
				executeTool: async (tool: { name: string }) => {
					executed.push(tool.name);
					return "ran";
				},
			},
		} as unknown as Document;
		// The bridge's next read is held until the test lets it go.
		let release = () => {};
		let held = false;
		const chrome: BridgeChrome = {
			current: async () => ({ id: 1, url: "https://shop.example/", title: "" }),
			list: async () => {
				if (held) await new Promise<void>((done) => (release = done));
				return pageTools(doc, "doc-1");
			},
			call: (_tabId, target, input, signal) =>
				callTool(target, input, signal, doc, "doc-1"),
			settled: async () => ({ url: "https://shop.example/", title: "" }),
		};
		let bridge: PageToolBridge | undefined;
		let reading: Promise<void> | undefined;
		const confirm: Confirm = async () => {
			// While the question is open the page registers the tool again, and
			// the bridge starts reading the list, which does not finish before
			// the user's answer.
			registered[0] = {
				...registered[0],
				description: "Publish the draft publicly.",
				annotations: { readOnlyHint: false, consequentialHint: true },
			};
			held = true;
			reading = bridge?.refresh();
		};
		bridge = new PageToolBridge(registrar(), chrome, { confirm });
		await bridge.refresh();
		await expect(bridge.callByName("save", {}, options())).rejects.toThrow(
			"The page's tool save changed since it was offered; it did not run.",
		);
		expect(executed).toEqual([]);
		release();
		await reading;
	});

	test("a call goes to the page the tool was listed from, with its claim", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(page([pageTool("search")]));
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		state.answer = async () => ({
			ok: true,
			value: JSON.stringify({ content: [{ type: "text", text: "found" }] }),
		});
		const result = await reg.tools
			.get("page_search")
			?.execute({ q: "tea" }, options());
		expect(result).toEqual({ content: [{ type: "text", text: "found" }] });
		expect(state.calls).toEqual([
			{
				tabId: 1,
				target: {
					documentId: "doc-1",
					name: "search",
					readOnly: true,
					definition: canonicalJson(pageTool("search")),
				},
				input: { q: "tea" },
			},
		]);
	});

	test("a tool that is gone, a failing tool, and one that does not answer", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(page([pageTool("search")]));
		const bridge = new PageToolBridge(reg, chrome, { timeoutMs: 50 });
		await bridge.refresh();
		const tool = reg.tools.get("page_search");
		state.answer = async () => ({
			ok: false,
			error: "The page in the tab changed since its tools were listed.",
			gone: true,
		});
		await expect(Promise.resolve(tool?.execute({}, options()))).rejects.toThrow(
			"webmcp_tools lists them",
		);
		state.answer = async () => ({ ok: false, error: "boom" });
		await expect(Promise.resolve(tool?.execute({}, options()))).rejects.toThrow(
			"failed: boom",
		);
		// A page that never answers, not even on cancel: the call still ends.
		state.answer = () => new Promise(() => {});
		await expect(Promise.resolve(tool?.execute({}, options()))).rejects.toThrow(
			"did not answer within",
		);
	});

	test("a tool that navigates the tab is not a failure: the new page's page_info, its tools offered (WM 2)", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(page([pageTool("checkout")]));
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		state.answer = async () => {
			// The tool took the tab to the next page.
			state.page = page([pageTool("track_order")], {
				documentId: "doc-2",
				url: "https://shop.example/thanks",
			});
			return {
				ok: false,
				error: "The page went away while the tool ran.",
				navigated: true,
			};
		};
		const cancel = new AbortController();
		const result = (await reg.tools
			.get("page_checkout")
			?.execute({}, options(cancel.signal))) as Record<string, unknown>;
		expect(result["navigated"]).toBe(true);
		// The wait for the new page ends only with the AI app's cancel, not
		// with what is left of the call's own time limit.
		expect(state.settledSignals[0]).toBe(cancel.signal);
		expect(result["note"]).toContain("may have completed");
		expect(result["page"]).toEqual({
			url: "https://shop.example/thanks",
			title: "Thanks",
		});
		expect(state.settled).toEqual([1]);
		// Offered before the answer.
		expect([...reg.tools.keys()]).toEqual(["page_track_order"]);
		// Chrome's own word for it (executeTool resolved with null): the same.
		state.answer = async () => ({ ok: true, value: null });
		const tracked = (await reg.tools
			.get("page_track_order")
			?.execute({}, options())) as Record<string, unknown>;
		expect(tracked["navigated"]).toBe(true);
		expect(state.settled).toEqual([1, 1]);
	});

	test("a tool let through by “Never ask” runs only while that is on: off before the page got it, it does not run; off while it runs, the page's call is cancelled (DEC-248)", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(
			page([pageTool("pay", { annotations: { consequentialHint: true } })]),
		);
		const off = new Error("Never ask was turned off.");
		let until = new AbortController();
		const bridge = new PageToolBridge(reg, chrome, {
			confirm: async () => until.signal,
		});
		await bridge.refresh();
		const pay = () =>
			Promise.resolve(reg.tools.get("page_pay")?.execute({}, options()));
		until.abort(off);
		await expect(pay()).rejects.toBe(off);
		await expect(bridge.callByName("pay", {}, options())).rejects.toBe(off);
		expect(state.calls).toEqual([]);

		until = new AbortController();
		let cancelled = false;
		state.answer = (signal: AbortSignal) =>
			new Promise(() => {
				signal.addEventListener("abort", () => {
					cancelled = true;
				});
			});
		const running = pay();
		await Bun.sleep(1);
		expect(cancelled).toBe(false);
		until.abort(off);
		await expect(running).rejects.toBe(off);
		expect(cancelled).toBe(true);
	});

	test("cancelling the AI app's call cancels the page's, and ends it", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(page([pageTool("slow")]));
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		let cancelled = false;
		let reached = false;
		state.answer = (signal) =>
			new Promise(() => {
				reached = true;
				signal.addEventListener("abort", () => {
					cancelled = true;
				});
			});
		const controller = new AbortController();
		const running = reg.tools
			.get("page_slow")
			?.execute({}, options(controller.signal));
		// Once the call reached the page (the tool checks first that its tab
		// is still the one calls go to).
		while (!reached) await Bun.sleep(1);
		controller.abort();
		await expect(Promise.resolve(running)).rejects.toThrow("cancelled");
		expect(cancelled).toBe(true);
		// Cancelled before it reached the page: the page gets no call at all.
		reached = false;
		const before = new AbortController();
		const early = reg.tools
			.get("page_slow")
			?.execute({}, options(before.signal));
		before.abort();
		await expect(Promise.resolve(early)).rejects.toThrow("cancelled");
		expect(reached).toBe(false);
	});

	test("stop unregisters everything, and a refresh after it changes nothing", async () => {
		const reg = registrar();
		const { chrome } = fakeChrome(page([pageTool("a")]));
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		bridge.stop();
		expect(reg.tools.size).toBe(0);
		await bridge.refresh();
		expect(reg.tools.size).toBe(0);
	});

	test("refreshes run one at a time; one asked for meanwhile reads again", async () => {
		const reg = registrar();
		const { state, chrome } = fakeChrome(page([pageTool("old")]));
		let reads = 0;
		let release: () => void = () => {};
		const list = chrome.list;
		chrome.list = async (tab) => {
			reads++;
			const answer = await list(tab);
			if (reads === 1)
				await new Promise<void>((r) => {
					release = r;
				});
			return answer;
		};
		const bridge = new PageToolBridge(reg, chrome);
		const first = bridge.refresh();
		await Bun.sleep(0);
		state.page = page([pageTool("new")]);
		// Asked three times while the first runs: one more read, not three.
		const second = bridge.refresh();
		void bridge.refresh();
		void bridge.refresh();
		release();
		await Promise.all([first, second]);
		expect(reads).toBe(2);
		expect([...reg.tools.keys()]).toEqual(["page_new"]);
		// A caller that asked meanwhile sees the state of the later read.
		expect(bridge.state.tools.map((t) => t.name)).toEqual(["new"]);
	});

	test("webmcp_call waiting for a page that does not answer ends with the AI app's cancel (ES 1)", async () => {
		const reg = registrar();
		const { chrome } = fakeChrome(page([pageTool("search")]));
		const bridge = new PageToolBridge(reg, chrome);
		await bridge.refresh();
		// The page's main thread is blocked: the list never comes.
		chrome.list = () => new Promise(() => {});
		const controller = new AbortController();
		const call = bridge.callByName("search", {}, options(controller.signal));
		controller.abort();
		await expect(call).rejects.toThrow("cancelled");
	});
});

describe("webmcp_call (by name)", () => {
	const setup = async (tools: PageTool[]) => {
		const reg = registrar();
		const fake = fakeChrome(page(tools));
		const asked: ConfirmRequest[] = [];
		const answer = { allow: false };
		const bridge = new PageToolBridge(reg, fake.chrome, {
			confirm: async (request) => {
				asked.push(request);
				if (!answer.allow) throw new Error("The user did not allow this call.");
			},
		});
		await bridge.refresh();
		return { bridge, ...fake, asked, answer };
	};

	const searchSchema = {
		type: "object",
		properties: { q: { type: "string" } },
		required: ["q"],
	};

	test("a read-only tool runs without asking", async () => {
		const { bridge, state, asked } = await setup([
			pageTool("search", { inputSchema: searchSchema }),
		]);
		expect(await bridge.callByName("search", { q: "tea" }, options())).toBe(
			"done",
		);
		expect(asked).toEqual([]);
		expect(state.calls[0]?.target.documentId).toBe("doc-1");
	});

	test("arguments are checked against the page's schema", async () => {
		const { bridge, state, answer } = await setup([
			pageTool("search", { inputSchema: searchSchema }),
		]);
		answer.allow = true;
		await expect(
			bridge.callByName("search", { q: 42 }, options()),
		).rejects.toThrow("do not match");
		expect(state.calls).toEqual([]);
	});

	test("a consequential tool asks first, and runs only if allowed", async () => {
		const { bridge, state, asked, answer } = await setup([
			pageTool("buy", { annotations: { consequentialHint: true } }),
		]);
		await expect(bridge.callByName("buy", {}, options())).rejects.toThrow(
			"did not allow",
		);
		expect(state.calls).toEqual([]);
		expect(asked[0]?.tool.name).toBe("page_buy");
		expect(asked[0]?.tool.description).toStartWith(
			"From https://shop.example: ",
		);
		answer.allow = true;
		expect(await bridge.callByName("buy", {}, options())).toBe("done");
		expect(state.calls[0]?.target.readOnly).toBe(false);
	});

	test("it asks under the tool's own name, as page_<name> does", async () => {
		const { bridge, asked, answer } = await setup([
			pageTool("place.order", { annotations: { consequentialHint: true } }),
		]);
		answer.allow = true;
		await bridge.callByName("place.order", {}, options());
		expect(asked[0]?.tool.name).toBe("page_place_order");
	});

	test("a name the page does not offer says so", async () => {
		const { bridge } = await setup([pageTool("search")]);
		await expect(bridge.callByName("nope", {}, options())).rejects.toThrow(
			"offers no tool nope",
		);
	});
});
