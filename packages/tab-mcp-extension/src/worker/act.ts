/**
 * `browser_act`'s steps as the worker reads them (iteration 57,
 * "browser_act"): each names its kind by its key (`{ "click": "e10" }`).
 * One row per kind (finding 7 of iteration 59): the schema of its key and
 * of the other keys it takes, its example in the tool's description, how
 * it is read into the engine's `Step`, and its name in the answer. The
 * tool's JSON schema is made from the rows (`stepSchema`); the page's half
 * of each row is `control/steps.ts`. The answer's text is
 * `control-text.ts`.
 */

import {
	MAX_STEPS,
	MAX_TARGET_NAME,
	MAX_TARGET_ROLE,
	MAX_WAIT_SECONDS,
	MAX_WAIT_TEXT,
	type Named,
	type Step,
	type StepKind,
	type StepOf,
	type Target,
	targetName,
} from "../control/protocol.ts";

/** A `type` step's text at most. */
export const MAX_TYPE_TEXT = 10_000;
/** A step's `element` (the AI app's words for it) at most. */
export const MAX_ELEMENT = 200;
/** A `select` step's values at most. */
export const MAX_VALUES = 50;
/** A `key` step's key at most ("Control+Shift+ArrowDown"). */
const MAX_KEY = 40;
/** A reference as the schema takes it (the engine checks its form). */
const MAX_REF = 16;

/** A JSON schema of one key. */
type Schema = Record<string, unknown>;

/** The AI app's fields of one step. */
type Fields = Record<string, unknown>;

/** A step that is not one: why, for the AI app (nothing runs). */
class StepError extends Error {}

/** One kind of step, as the worker reads it. */
export interface WorkerKind<K extends StepKind> {
	/** The schema of the key that names the kind. */
	schema: Schema;
	/** The other keys it takes, with their schemas, in the schema's order. */
	options: Readonly<Record<string, Schema>>;
	/** The kind in the tool's description: an example and what it does. */
	example: string;
	/** The step, read from the AI app's fields (the kind's key and its options); throws `StepError`. */
	parse(fields: Fields): StepOf<K>;
	/** The step as its line in the answer names it: "click e10", "key Enter in e8". */
	name(step: StepOf<K>): string;
}

/** A text's length as the schema counts it: in code points. */
const chars = (text: string) => Array.from(text).length;

const quote = (value: unknown) => JSON.stringify(value)?.slice(0, 60) ?? "";

/** A role and name (finding 1 of iteration 59), or undefined where `value` is none. */
function namedOf(value: unknown, what: string): Named | undefined {
	if (value === null || typeof value !== "object" || Array.isArray(value))
		return undefined;
	const fields = value as Fields;
	const { role, name } = fields;
	if (
		Object.keys(fields).some((key) => key !== "role" && key !== "name") ||
		typeof role !== "string" ||
		role.trim() === "" ||
		chars(role) > MAX_TARGET_ROLE ||
		typeof name !== "string" ||
		name.trim() === "" ||
		chars(name) > MAX_TARGET_NAME
	)
		throw new StepError(
			`${what} takes a role and a name as the outline shows them, such as {"role": "menuitem", "name": "Delete"} (a name of at most ${MAX_TARGET_NAME} characters).`,
		);
	return { role: role.trim().toLowerCase(), name };
}

/** A step's element: a reference from browser_snapshot, or a role and name. */
function targetOf(value: unknown, what: string): Target {
	const named = namedOf(value, what);
	if (named !== undefined) return named;
	if (typeof value !== "string" || value === "" || value.length > MAX_REF)
		throw new StepError(
			`${what} takes a reference from browser_snapshot, such as "e10", or a role and name, such as {"role": "menuitem", "name": "Delete"}.`,
		);
	return value;
}

function flag(value: unknown, what: string): boolean | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "boolean")
		throw new StepError(`${what} is true or false.`);
	return value;
}

/** A role and name, in the schema. */
const NAMED: Schema = {
	type: "object",
	properties: {
		role: { type: "string", maxLength: MAX_TARGET_ROLE },
		name: { type: "string", maxLength: MAX_TARGET_NAME },
	},
	required: ["role", "name"],
	additionalProperties: false,
};

/** A key whose value is an element: a reference, or a role and name. */
const reference = (description: string): Schema => ({
	anyOf: [{ type: "string", maxLength: MAX_REF }, NAMED],
	description,
});

const boolean = (description: string): Schema => ({
	type: "boolean",
	description,
});

const DIRECTIONS = ["up", "down", "left", "right"] as const;

const click: WorkerKind<"click"> = {
	schema: reference(
		'Click this element: a reference (e10), or its role and name ({"role": "menuitem", "name": "Delete"}).',
	),
	options: { double: boolean("With click: a double click.") },
	example: `{"click": "e10"}`,
	parse(fields) {
		const double = flag(fields["double"], "double");
		return {
			op: "click",
			ref: targetOf(fields["click"], "click"),
			...(double ? { double } : {}),
		};
	},
	name: (step) =>
		`${step.double ? "double-click" : "click"} ${targetName(step.ref)}`,
};

const type: WorkerKind<"type"> = {
	schema: reference(
		"Type text into this field (a reference, or a role and name).",
	),
	options: {
		text: {
			type: "string",
			maxLength: MAX_TYPE_TEXT,
			description: "With type: the text.",
		},
		clear: boolean(
			"With type: replace what the field has (true, the default) or add to it.",
		),
		submit: boolean("With type: submit the field's form afterwards."),
	},
	example: `{"type": "e8", "text": "…"} (replaces what is there; clear: false adds to it; submit: true submits its form)`,
	parse(fields) {
		const text = fields["text"];
		if (typeof text !== "string" || chars(text) > MAX_TYPE_TEXT)
			throw new StepError(
				`type takes text, at most ${MAX_TYPE_TEXT.toLocaleString("en")} characters.`,
			);
		const clear = flag(fields["clear"], "clear");
		const submit = flag(fields["submit"], "submit");
		return {
			op: "type",
			ref: targetOf(fields["type"], "type"),
			text,
			...(clear === undefined ? {} : { clear }),
			...(submit ? { submit } : {}),
		};
	},
	name: (step) => `type into ${targetName(step.ref)}`,
};

const select: WorkerKind<"select"> = {
	schema: reference(
		"Choose in this native list (a reference, or a role and name).",
	),
	options: {
		values: {
			type: "array",
			minItems: 1,
			maxItems: MAX_VALUES,
			items: { type: "string" },
			description: "With select: the options, by label or value.",
		},
	},
	example: `{"select": "e9", "values": ["Express"]} (a native list; for a custom one, click its options)`,
	parse(fields) {
		const values = fields["values"];
		if (
			!Array.isArray(values) ||
			values.length === 0 ||
			values.length > MAX_VALUES ||
			!values.every((v) => typeof v === "string")
		)
			throw new StepError(
				`select takes values: 1 to ${MAX_VALUES} options' labels or values.`,
			);
		return {
			op: "select",
			ref: targetOf(fields["select"], "select"),
			values: values as string[],
		};
	},
	name: (step) => `select in ${targetName(step.ref)}`,
};

const key: WorkerKind<"key"> = {
	schema: {
		type: "string",
		maxLength: MAX_KEY,
		description:
			"Press this key: Enter, Escape, Tab, ArrowDown, a; modifiers as Shift+Tab or Control+a.",
	},
	options: {
		in: reference(
			"With key: the element (a reference, or a role and name); without it, where the focus is.",
		),
	},
	example: `{"key": "Enter", "in": "e8"}`,
	parse(fields) {
		const key = fields["key"];
		if (typeof key !== "string" || key === "" || chars(key) > MAX_KEY)
			throw new StepError(
				`key takes a key name such as "Enter", "Tab" or "Shift+Tab".`,
			);
		const into = fields["in"];
		return {
			op: "key",
			key,
			...(into === undefined ? {} : { ref: targetOf(into, "in") }),
		};
	},
	name: (step) =>
		step.ref === undefined
			? `key ${step.key}`
			: `key ${step.key} in ${targetName(step.ref)}`,
};

const scroll: WorkerKind<"scroll"> = {
	schema: {
		type: "string",
		enum: [...DIRECTIONS, "to"],
		description:
			"Scroll the page (or ref's container) by pages screens, or to: bring ref into view.",
	},
	options: {
		ref: reference(
			"With scroll: the element (a reference, or a role and name).",
		),
		pages: {
			type: "number",
			minimum: 0.1,
			maximum: 10,
			description: "With scroll: how many screens (default 1).",
		},
	},
	example: `{"scroll": "down"} (or "to" with ref)`,
	parse(fields) {
		const where = fields["scroll"];
		const ref =
			fields["ref"] === undefined ? undefined : targetOf(fields["ref"], "ref");
		const pages = fields["pages"];
		if (
			pages !== undefined &&
			(typeof pages !== "number" ||
				!Number.isFinite(pages) ||
				pages < 0.1 ||
				pages > 10)
		)
			throw new StepError("pages is a number from 0.1 to 10.");
		if (where === "to") {
			if (ref === undefined)
				throw new StepError(
					`scroll "to" takes ref: the element to bring into view.`,
				);
			return { op: "scroll", ref };
		}
		if (!DIRECTIONS.includes(where as (typeof DIRECTIONS)[number]))
			throw new StepError(
				`scroll takes "up", "down", "left", "right" or "to" (with ref).`,
			);
		return {
			op: "scroll",
			direction: where as (typeof DIRECTIONS)[number],
			...(ref === undefined ? {} : { ref }),
			...(pages === undefined ? {} : { pages: pages as number }),
		};
	},
	name: (step) =>
		step.direction === undefined
			? `scroll to ${step.ref === undefined ? "" : targetName(step.ref)}`
			: `scroll ${step.direction}${step.ref === undefined ? "" : ` in ${targetName(step.ref)}`}`,
};

const waitFor: WorkerKind<"wait_for"> = {
	schema: {
		anyOf: [{ type: "string", maxLength: MAX_WAIT_TEXT }, NAMED],
		description:
			"Wait until this text, or an element by its role and name, shows in the page, at most 5 s or timeout.",
	},
	options: {
		gone: boolean("With wait_for: wait until the text no longer shows."),
		timeout: {
			type: "number",
			minimum: 0.1,
			maximum: MAX_WAIT_SECONDS,
			description: `With wait_for: at most this many seconds (default 5), within the call's ${MAX_WAIT_SECONDS} s.`,
		},
	},
	example: `{"wait_for": "Order received"} (or a role and name: {"wait_for": {"role": "dialog", "name": "Confirm"}}; gone: true waits until it goes; timeout: 15 waits up to 15 s)`,
	parse(fields) {
		const text = fields["wait_for"];
		const named = namedOf(text, "wait_for");
		if (
			named === undefined &&
			(typeof text !== "string" ||
				text.trim() === "" ||
				chars(text) > MAX_WAIT_TEXT)
		)
			throw new StepError(
				`wait_for takes a text the page shows, at most ${MAX_WAIT_TEXT} characters, or a role and name such as {"role": "dialog", "name": "Confirm"}.`,
			);
		const gone = flag(fields["gone"], "gone");
		const timeout = fields["timeout"];
		if (
			timeout !== undefined &&
			(typeof timeout !== "number" ||
				!Number.isFinite(timeout) ||
				timeout < 0.1 ||
				timeout > MAX_WAIT_SECONDS)
		)
			throw new StepError(
				`timeout is a number of seconds from 0.1 to ${MAX_WAIT_SECONDS}.`,
			);
		return {
			op: "wait_for",
			...(named === undefined ? { text: text as string } : { named }),
			...(gone ? { gone } : {}),
			...(timeout === undefined
				? {}
				: { timeout: Math.round((timeout as number) * 1000) }),
		};
	},
	name: (step) =>
		`wait_for ${"named" in step ? targetName(step.named) : JSON.stringify(step.text.slice(0, 60))}`,
};

/** Every kind of step, in the order the schema and the description name them. */
export const WORKER_KINDS: { readonly [K in StepKind]: WorkerKind<K> } = {
	click,
	type,
	select,
	key,
	scroll,
	wait_for: waitFor,
};

/** The kinds of step, by the key that names each. */
export const KINDS = Object.keys(WORKER_KINDS) as StepKind[];

/** The row of `kind`, for any step of it. */
const rowOf = <K extends StepKind>(kind: K) =>
	WORKER_KINDS[kind] as unknown as WorkerKind<StepKind>;

/** "a, b or c". */
const either = (names: readonly string[]) =>
	names.length < 2
		? names.join("")
		: `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;

/**
 * The schema of one step, made from the rows: each kind's key and then
 * its options, and `element`. Two kinds that took one option name would
 * share its schema; a name taken twice throws, so each row stays its own.
 */
export function stepSchema(): Schema {
	const properties: Record<string, Schema> = {};
	for (const kind of KINDS) {
		const row = rowOf(kind);
		for (const [name, schema] of [
			[kind, row.schema],
			...Object.entries(row.options),
		] as const) {
			if (name in properties || name === "element")
				throw new Error(`Two step kinds take ${name}.`);
			properties[name] = schema;
		}
	}
	properties["element"] = {
		type: "string",
		maxLength: MAX_ELEMENT,
		description:
			"What you mean by the element, in your words: the user sees it if asked.",
	};
	return { type: "object", properties, additionalProperties: false };
}

/** The `steps` argument's description: the kinds by name. */
export const STEPS_DESCRIPTION = `The steps, in order; each names its kind by one key: ${either(KINDS)}.`;

/** The kinds' examples for the tool's description, one after the other. */
export const STEP_EXAMPLES = KINDS.map((kind) => rowOf(kind).example).join(
	"; ",
);

/** The AI app's steps, read: the engine's, and its words for each one's element. */
export interface ParsedSteps {
	steps: Step[];
	element: WeakMap<Step, string>;
}

function oneStep(raw: unknown): { step: Step; element?: string } {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw))
		throw new StepError(
			`it is not an object such as {"click": "e10"}; give one of ${KINDS.join(", ")}.`,
		);
	const fields = raw as Fields;
	const kinds = KINDS.filter((kind) => kind in fields);
	const kind = kinds[0];
	if (kind === undefined || kinds.length > 1)
		throw new StepError(
			kinds.length > 1
				? `it names ${kinds.join(" and ")}; one kind per step.`
				: `it names no kind; give one of ${KINDS.join(", ")}.`,
		);
	const row = rowOf(kind);
	const options = Object.keys(row.options);
	for (const name of Object.keys(fields))
		if (name !== kind && name !== "element" && !options.includes(name))
			throw new StepError(
				`${kind} does not take ${quote(name)}${options.length > 0 ? `; it takes ${options.join(", ")} and element` : "; it takes element"}.`,
			);
	const words = fields["element"];
	if (
		words !== undefined &&
		(typeof words !== "string" || chars(words) > MAX_ELEMENT)
	)
		throw new StepError(
			`element is a text of at most ${MAX_ELEMENT} characters.`,
		);
	const element = typeof words === "string" && words !== "" ? words : undefined;
	const step = row.parse(fields);
	return element === undefined ? { step } : { step, element };
}

/** The AI app's `steps`, read; a step that is not one throws, and nothing runs. */
export function parseSteps(raw: unknown): ParsedSteps {
	if (!Array.isArray(raw) || raw.length === 0)
		throw new Error(
			`steps is a list of 1 to ${MAX_STEPS} steps, such as [{"click": "e10"}]. Nothing was done.`,
		);
	if (raw.length > MAX_STEPS)
		throw new Error(
			`At most ${MAX_STEPS} steps in one call; nothing was done. Split them into several calls.`,
		);
	const steps: Step[] = [];
	const element = new WeakMap<Step, string>();
	for (const [index, item] of raw.entries()) {
		try {
			const read = oneStep(item);
			steps.push(read.step);
			if (read.element !== undefined) element.set(read.step, read.element);
		} catch (error) {
			if (!(error instanceof StepError)) throw error;
			throw new Error(`Step ${index + 1}: ${error.message} Nothing was done.`);
		}
	}
	return { steps, element };
}

/** A step as its line in the answer names it: "click e10", "key Enter in e8". */
export function stepName(step: Step): string {
	return rowOf(step.op).name(step);
}
