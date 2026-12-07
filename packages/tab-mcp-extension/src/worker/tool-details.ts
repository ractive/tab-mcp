/**
 * A page tool's details for the side panel's "Details" button (owner,
 * 2026-11-30): the page's description, and what the tool takes, a field
 * each with its type in plain words ("text", "whole number", "one of …"),
 * whether it is needed, and the page's description of it. From the tool as
 * the bridge offers it, so the panel shows what an AI app is told.
 *
 * Every text is the page's: cut, and invisible characters written as
 * escapes (`escapeInvisible`), as in a question; the panel shows it as text.
 * A field that is an object, or a list of objects, lists its own fields under
 * it (owner, 2026-12-06: "object" alone says nothing), `MAX_NESTING` deep.
 */

import { escapeInvisible } from "@ractive-ch/tab-mcp-client/visible";
import type { ToolDetails, ToolField } from "../protocol.ts";
import type { Offered } from "./bridge.ts";

/** At most this many fields are listed, nested ones included; `more` counts the rest. */
export const MAX_FIELDS = 40;
/** A field's name and type are cut to this many characters. */
export const MAX_FIELD_NAME = 100;
/** A field's description is cut to this many characters. */
export const MAX_FIELD_TEXT = 600;
/** At most this many of an enum's values are named. */
export const MAX_CHOICES = 8;
/** A field's type looks this deep into `anyOf` and a list's items. */
const MAX_DEPTH = 3;
/** Fields of fields are listed this deep; below that an object says "object" alone. */
export const MAX_NESTING = 5;

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const cut = (text: string, max: number) => {
	const points = Array.from(text);
	return points.length > max ? `${points.slice(0, max - 1).join("")}…` : text;
};

/** The page's text, safe to show: invisible characters escaped, then cut. */
const shown = (text: string, max: number) =>
	cut(escapeInvisible(text).trim(), max);

/** A value of an enum or a const as JSON would write it. */
function valueText(value: unknown): string {
	try {
		return JSON.stringify(value) ?? String(value);
	} catch {
		return String(value);
	}
}

/**
 * The type of a field in plain words, from its JSON Schema: what a person
 * who has never read one would call it.
 */
export function typeWords(schema: unknown, depth = 0): string {
	if (!isObject(schema) || depth > MAX_DEPTH) return "any value";
	const choices = schema["enum"];
	if (Array.isArray(choices) && choices.length > 0) {
		const named = choices.slice(0, MAX_CHOICES).map(valueText).join(", ");
		return `one of ${named}${choices.length > MAX_CHOICES ? ", …" : ""}`;
	}
	if ("const" in schema) return `always ${valueText(schema["const"])}`;
	const forms = schema["anyOf"] ?? schema["oneOf"];
	if (Array.isArray(forms) && forms.length > 0)
		return [...new Set(forms.map((f) => typeWords(f, depth + 1)))].join(" or ");
	const type = schema["type"];
	if (Array.isArray(type))
		return [
			...new Set(type.map((t) => typeWords({ ...schema, type: t }, depth + 1))),
		].join(" or ");
	switch (type) {
		case "string":
			return typeof schema["format"] === "string" && schema["format"] !== ""
				? `text (${schema["format"]})`
				: "text";
		case "number":
			return "number";
		case "integer":
			return "whole number";
		case "boolean":
			return "true or false";
		case "null":
			return "nothing";
		case "array":
			return isObject(schema["items"])
				? `list (${typeWords(schema["items"], depth + 1)})`
				: "list";
		case "object":
			return "object";
		default:
			return "any value";
	}
}

/**
 * The object whose fields a field lists under it: the field itself, or what a
 * list of it holds (a list of lists too).
 */
function objectIn(property: unknown): Record<string, unknown> | undefined {
	let schema = property;
	for (let i = 0; i <= MAX_DEPTH && isObject(schema); i++) {
		if (isObject(schema["properties"])) return schema;
		schema = schema["items"];
	}
	return undefined;
}

/** A schema's properties, the needed ones first, as the page ordered them. */
function propertiesOf(
	schema: Record<string, unknown>,
): { name: string; property: unknown; required: boolean }[] {
	const properties = schema["properties"];
	if (!isObject(properties)) return [];
	const required = new Set(
		Array.isArray(schema["required"])
			? schema["required"].filter((r) => typeof r === "string")
			: [],
	);
	const all = Object.entries(properties).map(([name, property]) => ({
		name,
		property,
		required: required.has(name),
	}));
	return [...all.filter((p) => p.required), ...all.filter((p) => !p.required)];
}

/** How many fields `property` would list under it, to `MAX_NESTING`. */
function countUnder(property: unknown, depth: number): number {
	const inner = depth < MAX_NESTING ? objectIn(property) : undefined;
	if (inner === undefined) return 0;
	return propertiesOf(inner).reduce(
		(sum, p) => sum + 1 + countUnder(p.property, depth + 1),
		0,
	);
}

/** What is left of `MAX_FIELDS`, and how many fields found no room. */
interface Room {
	left: number;
	more: number;
}

/**
 * The fields of an object's schema. A level is listed whole before what is
 * under its fields, so that the top level never gives way to a deep first
 * field; a field that found no room is counted with all under it.
 */
function fieldsOf(
	schema: Record<string, unknown>,
	room: Room,
	depth = 0,
): ToolField[] {
	const listed: { field: ToolField; property: unknown }[] = [];
	for (const { name, property, required } of propertiesOf(schema)) {
		if (room.left === 0) {
			room.more += 1 + countUnder(property, depth + 1);
			continue;
		}
		room.left--;
		listed.push({
			property,
			field: {
				name: shown(name, MAX_FIELD_NAME),
				type: shown(typeWords(property), MAX_FIELD_NAME),
				required,
				description:
					isObject(property) && typeof property["description"] === "string"
						? shown(property["description"], MAX_FIELD_TEXT)
						: "",
			},
		});
	}
	for (const { field, property } of listed) {
		const inner = depth + 1 < MAX_NESTING ? objectIn(property) : undefined;
		if (inner === undefined) continue;
		const fields = fieldsOf(inner, room, depth + 1);
		if (fields.length > 0) field.fields = fields;
	}
	return listed.map((l) => l.field);
}

/**
 * A schema without named fields that still takes input: other fields
 * (`additionalProperties`, `patternProperties`), or a shape given by
 * reference or as alternatives, which the panel does not follow.
 */
function takesMore(schema: Record<string, unknown>): boolean {
	const more = schema["additionalProperties"];
	return (
		more === true ||
		isObject(more) ||
		isObject(schema["patternProperties"]) ||
		["anyOf", "oneOf", "allOf", "$ref"].some((key) => key in schema)
	);
}

/**
 * The details of `tool` on `origin`: its description without the origin the
 * AI app's listing puts first ("From <origin>: "), "" where the page gave
 * none; its input's fields, where the tool is offered with a schema.
 */
export function toolDetails(
	tool: Offered,
	origin: string | undefined,
): ToolDetails {
	const prefix = `From ${origin}: `;
	const text =
		origin !== undefined && tool.description.startsWith(prefix)
			? tool.description.slice(prefix.length)
			: tool.description;
	const description = text === "(no description)" ? "" : escapeInvisible(text);
	if (tool.inputSchema === undefined) return { description };
	const room: Room = { left: MAX_FIELDS, more: 0 };
	const input = fieldsOf(tool.inputSchema, room);
	return {
		description,
		input,
		...(room.more > 0 ? { more: room.more } : {}),
		...(input.length === 0 && takesMore(tool.inputSchema)
			? { unlisted: true as const }
			: {}),
	};
}
