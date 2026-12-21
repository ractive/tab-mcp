/**
 * The page's WebMCP tools where the browser has no WebMCP of its own
 * (iteration 44): what the polyfill keeps, by the draft's rules (2026-11-13),
 * whichever world it runs in. Firefox keeps them in the content script
 * (`firefox/webmcp.ts`), Chrome without WebMCP in a script of the page's own
 * world (`chrome/webmcp-main.ts`). Nothing here touches the page's realm:
 * the callers make what the page gets (promises, errors, events) and pass
 * the page's objects in as they can read them.
 */

/** A tool as `getTools()` gives it (Chrome's shape, without `window`). */
export interface ToolInfo {
	name: string;
	title?: string;
	description: string;
	inputSchema?: unknown;
	outputSchema?: unknown;
	annotations?: Record<string, unknown>;
}

/** At most this many tools per page; more are refused. */
export const MAX_TOOLS = 1024;

/** A page's object, read as it is (Firefox: through `wrappedJSObject`). */
// biome-ignore lint/suspicious/noExplicitAny: the page's objects have no types
export type PageObject = any;

/** A tool as kept: what is listed, and the page's own object to run. */
export interface Entry {
	info: ToolInfo;
	/** The page's tool object, for `this` in `execute`. */
	tool: PageObject;
	/** The page's `execute`. */
	execute: PageObject;
	/** Registered with `toolManager` (`naturalLanguageProperties`, `readTool`). */
	nested?: true;
	/** The registration's signal, if it had one. */
	signal?: SignalLike;
	/** Stops listening to its signal; `undefined` without one. */
	stop?: () => void;
}

/** A tool as `records` gives it and `restore` takes it back. */
export interface ToolRecord {
	tool: PageObject;
	signal?: SignalLike;
	/** Given with `provideContext`, not `registerTool`. */
	provided: boolean;
	/** Registered with `toolManager`: its shape is the nested one. */
	nested?: boolean;
}

/** The part of an `AbortSignal` a registration uses. */
export interface SignalLike {
	readonly aborted: boolean;
	addEventListener(type: "abort", listener: () => void, options?: object): void;
	removeEventListener(type: "abort", listener: () => void): void;
}

/**
 * An error for the page: `kind` is `TypeError` or a `DOMException` name. The
 * caller makes the page's own error of that kind.
 */
export class PageError extends Error {
	readonly kind: string;

	constructor(kind: string, message: string) {
		super(message);
		this.kind = kind;
	}
}

/** A copy made with this world's `JSON` (the page's getters and `toJSON` run). */
export function copyJson(value: unknown): unknown {
	if (value === undefined) return undefined;
	const text = JSON.stringify(value);
	return text === undefined ? undefined : JSON.parse(text);
}

/** The text of an error from either world. */
export function messageOf(error: unknown): string {
	try {
		const raw = (error as PageObject)?.wrappedJSObject ?? error;
		if (raw && typeof raw.message === "string") return raw.message;
		return String(raw);
	} catch {
		return "the tool failed";
	}
}

/**
 * The string Chrome's `executeTool()` gives for a tool's result: a string as
 * it is, nothing as `null`, anything else as its JSON.
 */
export function resultText(value: unknown): string | null {
	if (value === undefined || value === null) return null;
	if (typeof value === "string") return value;
	const raw = (value as PageObject)?.wrappedJSObject ?? value;
	const text = JSON.stringify(raw);
	return text === undefined ? null : text;
}

/** The draft's rule for a tool's name (`registerTool` refuses others). */
export const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;

/** The members `naturalLanguageProperties` must have (WebIDL `required`). */
const REQUIRED = ["description", "inputSchema", "outputSchema"] as const;

const isObject = (value: unknown): boolean =>
	value !== null && (typeof value === "object" || typeof value === "function");

/**
 * The page's tool `raw` read into an entry, or a `PageError`. `nested`: a
 * tool of `window.toolManager.registerTool()` (webmcp#416), whose title,
 * description, schemas and annotations are in `naturalLanguageProperties`,
 * checked as that draft does: the dictionary's `required` members and its
 * schemas' objects (`TypeError`), a valid name and a description that is
 * not empty (`InvalidStateError`). A tool without them is registered, as
 * the draft registers it, but not for an agent (DEC-245). The older, flat
 * shape is read as before.
 */
export function readTool(raw: PageObject, nested = false): Entry {
	if (raw === null || typeof raw !== "object")
		throw new PageError("TypeError", "a tool must be an object");
	const name = raw.name;
	if (typeof name !== "string" || name === "")
		throw new PageError("TypeError", "a tool needs a name");
	const execute = raw.execute;
	if (typeof execute !== "function")
		throw new PageError("TypeError", `the tool ${name} has no execute`);
	// Without `naturalLanguageProperties` the draft registers the tool for
	// other documents and does not expose it to the browser agent (§3,
	// §4.3.1): listed as `getTools()` lists it, which the content script
	// leaves out (`forAgent`).
	if (nested && raw.naturalLanguageProperties === undefined) {
		if (!TOOL_NAME.test(name))
			throw new PageError(
				"InvalidStateError",
				`the tool ${name} has an invalid name`,
			);
		return {
			info: { name, description: "", inputSchema: null, outputSchema: null },
			tool: raw,
			execute,
			nested: true,
		};
	}
	const about: PageObject = nested ? propertiesOf(raw, name) : raw;
	const info: ToolInfo = {
		name,
		description:
			about.description === undefined ? "" : String(about.description),
	};
	if (nested && (!TOOL_NAME.test(name) || info.description === ""))
		throw new PageError(
			"InvalidStateError",
			`the tool ${name} has an invalid name or no description`,
		);
	if (about.title !== undefined) info.title = String(about.title);
	try {
		const inputSchema = copyJson(about.inputSchema);
		if (inputSchema !== undefined) info.inputSchema = inputSchema;
		const outputSchema = copyJson(about.outputSchema);
		if (outputSchema !== undefined) info.outputSchema = outputSchema;
	} catch (error) {
		throw new PageError(
			"TypeError",
			`the tool ${name} has a schema that is no JSON: ${messageOf(error)}`,
		);
	}
	// The draft's schemas are JSON objects, after their `toJSON` too (webmcp#410).
	if (nested && !(isObject(info.inputSchema) && isObject(info.outputSchema)))
		throw new PageError(
			"TypeError",
			`the tool ${name} has a schema that is no JSON object`,
		);
	const annotations = annotationsOf(name, about.annotations);
	if (annotations !== undefined) info.annotations = annotations;
	return { info, tool: raw, execute, ...(nested ? { nested: true } : {}) };
}

/** `raw`'s `naturalLanguageProperties`, with its required members, or a `PageError`. */
function propertiesOf(raw: PageObject, name: string): PageObject {
	const about = raw.naturalLanguageProperties;
	// `null` is a dictionary without its required members (WebIDL).
	if (about === null)
		throw new PageError(
			"TypeError",
			`the naturalLanguageProperties of the tool ${name} have no description`,
		);
	if (!isObject(about))
		throw new PageError(
			"TypeError",
			`the naturalLanguageProperties of the tool ${name} are not an object`,
		);
	for (const member of REQUIRED) {
		const value = about[member];
		if (value === undefined)
			throw new PageError(
				"TypeError",
				`the naturalLanguageProperties of the tool ${name} have no ${member}`,
			);
		if (member !== "description" && !isObject(value))
			throw new PageError(
				"TypeError",
				`the ${member} of the tool ${name} is not an object`,
			);
	}
	return about;
}

/** WebMCP's hints, in the order Chrome lists them. */
const HINTS = [
	"consequentialHint",
	"debugging",
	"readOnlyHint",
	"untrustedContentHint",
] as const;

/**
 * A tool's annotations as Chrome lists them (DEC-214): none when the page
 * gave none; otherwise all four hints, each a boolean (missing ones false,
 * `"yes"` true), `null` taken as no hints. Anything else is refused, as
 * Chrome's `registerTool()` refuses it.
 */
function annotationsOf(
	name: string,
	raw: PageObject,
): Record<string, boolean> | undefined {
	if (raw === undefined) return undefined;
	if (raw !== null && typeof raw !== "object" && typeof raw !== "function")
		throw new PageError(
			"TypeError",
			`the annotations of the tool ${name} are not an object`,
		);
	const hints: Record<string, boolean> = {};
	try {
		for (const hint of HINTS) hints[hint] = Boolean(raw?.[hint]);
	} catch (error) {
		throw new PageError(
			"TypeError",
			`the annotations of the tool ${name} cannot be read: ${messageOf(error)}`,
		);
	}
	return hints;
}

/**
 * The page's tools. Every change takes effect at once, in the order the page
 * makes its calls, and is told once through `changed`.
 */
export class ToolRegistry {
	readonly #tools = new Map<string, Entry>();
	readonly #changed: () => void;
	/**
	 * The registrations the last `provide` made (the older `provideContext`)
	 * that are still there: by entry, not name, so a tool registered later
	 * under one of their names is the page's own (code review 2026-11-22, CR-04).
	 */
	#provided = new Set<Entry>();
	/** While `restore` runs: no `changed`. */
	#quiet = false;

	constructor(changed: () => void) {
		this.#changed = changed;
	}

	/**
	 * `registerTool(tool, { signal })`: throws a `PageError`. `nested`: by
	 * `toolManager`, in its shape (`readTool`).
	 */
	register(raw: PageObject, signal?: SignalLike | null, nested = false): void {
		this.#add(raw, signal, nested);
	}

	/** `register`, giving the name it added (none for an aborted signal). */
	#add(
		raw: PageObject,
		signal?: SignalLike | null,
		nested = false,
	): string | undefined {
		const entry = readTool(raw, nested);
		const name = entry.info.name;
		if (this.#tools.has(name))
			throw new PageError("InvalidStateError", `Duplicate tool name: ${name}`);
		if (this.#tools.size >= MAX_TOOLS)
			throw new PageError("QuotaExceededError", "too many tools");
		if (signal !== undefined && signal !== null) {
			// A guard: the polyfills pass a signal of their own making
			// (`AbortSignal.any`, which refuses anything else first).
			if (typeof signal.aborted !== "boolean")
				throw new PageError("TypeError", "signal is not an AbortSignal");
			// Aborted already: nothing to register (the draft).
			if (signal.aborted) return undefined;
			const onAbort = () => this.unregister(name);
			signal.addEventListener("abort", onAbort, { once: true });
			entry.signal = signal;
			entry.stop = () => signal.removeEventListener("abort", onAbort);
		}
		this.#tools.set(name, entry);
		this.#notify();
		return name;
	}

	/** The older `unregisterTool(name)`, and a registration's signal. */
	unregister(name: string): void {
		if (this.#remove(name)) this.#notify();
	}

	/**
	 * The older `provideContext({ tools })`: these tools instead of the last
	 * ones given so. All are read and checked first, so an invalid tool
	 * changes nothing; at most `MAX_TOOLS` entries are read (a made-up
	 * `length`), and the limit holds over all the page's tools.
	 */
	provide(given: PageObject): void {
		const count = Number(given?.length ?? 0);
		const fresh = new Map<string, Entry>();
		for (let i = 0; i < Math.min(count, MAX_TOOLS); i++) {
			const entry = readTool(given[i]);
			const name = entry.info.name;
			// A name registered with registerTool keeps its tool.
			const current = this.#tools.get(name);
			if (current !== undefined && !this.#provided.has(current)) continue;
			if (!fresh.has(name)) fresh.set(name, entry);
		}
		const kept = this.#tools.size - this.#provided.size;
		if (kept + fresh.size > MAX_TOOLS)
			throw new PageError("QuotaExceededError", "too many tools");
		for (const entry of [...this.#provided]) this.#remove(entry.info.name);
		for (const [name, entry] of fresh) this.#tools.set(name, entry);
		this.#provided = new Set(fresh.values());
		this.#notify();
	}

	/** The older `clearContext()`: every tool goes. */
	clear(): void {
		const any = this.#tools.size > 0;
		for (const name of [...this.#tools.keys()]) this.#remove(name);
		if (any) this.#notify();
	}

	/** The tools in their order, with what `restore` needs to register them again. */
	records(): ToolRecord[] {
		return [...this.#tools.values()].map((entry) => ({
			tool: entry.tool,
			...(entry.signal ? { signal: entry.signal } : {}),
			provided: this.#provided.has(entry),
			...(entry.nested ? { nested: true } : {}),
		}));
	}

	/**
	 * Register `records` again, in their order (a registry taking over the
	 * tools of one that ended), without `changed`: the page's tools did not
	 * change. A tool that no longer reads as one is left out, alone.
	 */
	restore(records: readonly ToolRecord[]): void {
		this.#quiet = true;
		try {
			for (const record of records) {
				try {
					const name = this.#add(
						record.tool,
						record.provided ? undefined : record.signal,
						record.nested === true,
					);
					const entry = name === undefined ? undefined : this.#tools.get(name);
					if (record.provided && entry !== undefined) this.#provided.add(entry);
				} catch {
					// Changed meanwhile so that it is no tool: left out.
				}
			}
		} finally {
			this.#quiet = false;
		}
	}

	get(name: string): Entry | undefined {
		return this.#tools.get(name);
	}

	/** Copies of the tools' descriptions, in the order they came. */
	list(): ToolInfo[] {
		return [...this.#tools.values()].map(
			(entry) => copyJson(entry.info) as ToolInfo,
		);
	}

	#notify(): void {
		if (!this.#quiet) this.#changed();
	}

	#remove(name: string): boolean {
		const entry = this.#tools.get(name);
		if (entry === undefined) return false;
		this.#tools.delete(name);
		this.#provided.delete(entry);
		entry.stop?.();
		return true;
	}
}
