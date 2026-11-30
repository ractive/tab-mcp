import { describe, expect, test } from "bun:test";
import type { Offered } from "../src/worker/bridge.ts";
import {
	MAX_CHOICES,
	MAX_FIELD_TEXT,
	MAX_FIELDS,
	toolDetails,
	typeWords,
} from "../src/worker/tool-details.ts";

const ORIGIN = "https://docs.example";

const offered = (more: Partial<Offered> = {}): Offered => ({
	name: "search_docs",
	tool: "page_search_docs",
	description: `From ${ORIGIN}: Search the documentation.`,
	readOnly: true,
	destructive: false,
	inputSchema: { type: "object", properties: {} },
	...more,
});

describe("a tool's details for the panel", () => {
	test("the page's description, without the origin the AI app's listing puts first", () => {
		expect(toolDetails(offered(), ORIGIN).description).toBe(
			"Search the documentation.",
		);
		// The page gave none: nothing, not the listing's placeholder.
		expect(
			toolDetails(
				offered({ description: `From ${ORIGIN}: (no description)` }),
				ORIGIN,
			).description,
		).toBe("");
		// Another origin's prefix is the page's own text.
		expect(
			toolDetails(offered({ description: "From elsewhere: x" }), ORIGIN)
				.description,
		).toBe("From elsewhere: x");
		// Several lines stay several lines; invisible characters are escaped.
		expect(
			toolDetails(
				offered({ description: `From ${ORIGIN}: one\ntwo\u202Ethree` }),
				ORIGIN,
			).description,
		).toBe("one\ntwo\\u202Ethree");
	});

	test("the input: a field each, the needed ones first, with its type in plain words and the page's description", () => {
		const details = toolDetails(
			offered({
				inputSchema: {
					type: "object",
					properties: {
						limit: { type: "integer", description: "How many results." },
						query: { type: "string", description: "What to search for." },
						section: { enum: ["guides", "api"] },
					},
					required: ["query"],
				},
			}),
			ORIGIN,
		);
		expect(details.input).toEqual([
			{
				name: "query",
				type: "text",
				required: true,
				description: "What to search for.",
			},
			{
				name: "limit",
				type: "whole number",
				required: false,
				description: "How many results.",
			},
			{
				name: "section",
				type: 'one of "guides", "api"',
				required: false,
				description: "",
			},
		]);
		expect(details.more).toBeUndefined();
	});

	test("a tool that takes nothing has no fields; one that is not offered has no input at all", () => {
		expect(toolDetails(offered(), ORIGIN).input).toEqual([]);
		const { inputSchema: _, ...without } = offered();
		expect(
			toolDetails({ ...without, problem: "its name is too long" }, ORIGIN),
		).toEqual({ description: "Search the documentation." });
	});

	test("the page's texts are cut and their invisible characters escaped; many fields are counted", () => {
		const properties: Record<string, unknown> = {
			"a\u200Bb": { type: "string", description: "x".repeat(2000) },
		};
		for (let i = 0; i < MAX_FIELDS + 4; i++)
			properties[`f${i}`] = { type: "string" };
		const details = toolDetails(
			offered({ inputSchema: { type: "object", properties } }),
			ORIGIN,
		);
		expect(details.input?.length).toBe(MAX_FIELDS);
		expect(details.more).toBe(5);
		expect(details.input?.[0]?.name).toBe("a\\u200Bb");
		expect(Array.from(details.input?.[0]?.description ?? "").length).toBe(
			MAX_FIELD_TEXT,
		);
		expect(details.input?.[0]?.description.endsWith("…")).toBe(true);
	});

	test("types in plain words", () => {
		const words: [unknown, string][] = [
			[{ type: "string" }, "text"],
			[{ type: "string", format: "date" }, "text (date)"],
			[{ type: "number" }, "number"],
			[{ type: "integer" }, "whole number"],
			[{ type: "boolean" }, "true or false"],
			[{ type: "null" }, "nothing"],
			[{ type: "object" }, "object"],
			[{ type: "array" }, "list"],
			[{ type: "array", items: { type: "string" } }, "list (text)"],
			[{ type: ["string", "null"] }, "text or nothing"],
			[
				{ anyOf: [{ type: "string" }, { type: "integer" }] },
				"text or whole number",
			],
			[{ oneOf: [{ type: "string" }, { type: "string" }] }, "text"],
			[{ const: 3 }, "always 3"],
			[{}, "any value"],
			[true, "any value"],
			[{ type: "tuple" }, "any value"],
		];
		for (const [schema, word] of words) expect(typeWords(schema)).toBe(word);
		// A long enum names its first values.
		const many = Array.from({ length: MAX_CHOICES + 2 }, (_, i) => i);
		expect(typeWords({ enum: many })).toBe(
			`one of ${many.slice(0, MAX_CHOICES).join(", ")}, …`,
		);
		// A schema that nests without end stops.
		let deep: unknown = { type: "string" };
		for (let i = 0; i < 10; i++) deep = { type: "array", items: deep };
		expect(typeWords(deep)).toContain("any value");
	});
});
