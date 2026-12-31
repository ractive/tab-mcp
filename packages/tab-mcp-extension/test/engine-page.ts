/**
 * The middle test tier (finding 9 of iteration 59): browser control's
 * engine in a real page, without the extension. `control.js` is built from
 * `src/control.ts` as the extension has it and put into a world of its own
 * in the page (Chrome's isolated world; in Firefox a WebDriver sandbox,
 * which sees the page through Firefox's wrappers but is not a content
 * script), and a test calls its `run` there, as the
 * worker does through `scripting.executeScript`. So a test sees layout,
 * shadow roots, frames, the browser's own focus and the page's own
 * handlers, and none of the worker, the relay or the panel: those are in
 * the tool-level scenarios (acting.ts, reading.ts, never-asking.ts).
 */

import { join } from "node:path";
import {
	CONTROL_GLOBAL,
	type RunRequest,
	type RunResult,
	type Snapshot,
	type SnapshotOptions,
	type Step,
} from "../src/control/protocol.ts";

/** What the suite needs of a browser. */
export interface Browsing {
	/** The origin of the test's pages, `pages/<name>.html` at `${site}/<name>.html`. */
	site: string;
	/** Another origin that serves the same pages. */
	other: string;
	/** Load `url` in the test's tab, waiting for its load. */
	goto(url: string): Promise<void>;
	/** Evaluate in the page's own world. */
	page<T = unknown>(expression: string): Promise<T>;
	/** Evaluate in the engine's world of the page. */
	world<T = unknown>(expression: string): Promise<T>;
	/** A real click (trusted) in the middle of the element `selector` names. */
	click(selector: string): Promise<void>;
	/** The browser's own Tab (`back`: Shift+Tab), a real key press. */
	tab(back: boolean): Promise<void>;
}

/** `control.js`, built once per test file. */
export async function engineScript(firefox: boolean): Promise<string> {
	const built = await Bun.build({
		entrypoints: [join(import.meta.dir, "../src/control.ts")],
		target: "browser",
		format: "iife",
		define: { TAB_MCP_TEST: "true", TAB_MCP_FIREFOX: String(firefox) },
	});
	const [output] = built.outputs;
	if (!built.success || output === undefined)
		throw new AggregateError(built.logs, "control.js did not build");
	return output.text();
}

/** `same-as-before.ts` as a script that gives the world `compareNames(document)`. */
export async function compareScript(): Promise<string> {
	const built = await Bun.build({
		entrypoints: [join(import.meta.dir, "same-as-before.ts")],
		target: "browser",
		format: "iife",
	});
	const [output] = built.outputs;
	if (!built.success || output === undefined)
		throw new AggregateError(built.logs, "same-as-before.ts did not build");
	return output.text();
}

/** The reference of the line naming `name` in an outline. */
export function refOf(outline: string, name: string): string {
	const line = outline.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name} in\n${outline}`);
	return ref;
}

/** A page with the engine in it, as the tests drive it. */
export class EnginePage {
	readonly #in: Browsing;
	readonly #script: string;
	/** The page key of the last snapshot: the runs with references carry it. */
	#key: string | undefined;

	constructor(browsing: Browsing, script: string) {
		this.#in = browsing;
		this.#script = script;
	}

	get site(): string {
		return this.#in.site;
	}

	get other(): string {
		return this.#in.other;
	}

	/** Load a test page anew and put the engine in. */
	async open(path: string): Promise<this> {
		await this.#in.goto(`${this.#in.site}/${path}`);
		await this.#in.world(`(() => { ${this.#script}\n; return true; })()`);
		this.#key = undefined;
		return this;
	}

	page<T = unknown>(expression: string): Promise<T> {
		return this.#in.page<T>(expression);
	}

	world<T = unknown>(expression: string): Promise<T> {
		return this.#in.world<T>(expression);
	}

	click(selector: string): Promise<void> {
		return this.#in.click(selector);
	}

	tab(back = false): Promise<void> {
		return this.#in.tab(back);
	}

	/** One run in the page, checked for the address the page has now (level 4 unless said otherwise). */
	run(request: Partial<RunRequest>): Promise<RunResult> {
		return this.#in.world<RunResult>(
			`globalThis[${JSON.stringify(CONTROL_GLOBAL)}].run({ origin: location.origin, href: location.href, ask: "risky", ...${JSON.stringify({ steps: [], ...request })} })`,
		);
	}

	async snapshot(options: SnapshotOptions = {}): Promise<Snapshot> {
		const result = await this.run({
			...(options.ref === undefined ? {} : this.#keyed()),
			snapshot: options,
		});
		if (result.snapshot === undefined)
			throw new Error(`no snapshot: ${JSON.stringify(result)}`);
		this.#key = result.snapshot.key;
		return result.snapshot;
	}

	/** The steps on the page of the last snapshot; the answer has what changed, or the snapshot `more` asks for. */
	act(steps: Step[], more: Partial<RunRequest> = {}): Promise<RunResult> {
		return this.run({
			...this.#keyed(),
			steps,
			...(more.snapshot === undefined
				? { changes: { batch: crypto.randomUUID(), first: true } }
				: {}),
			...more,
		});
	}

	/** After the question `asked` about `steps`: the user's Allow, the steps from the one asked about. */
	allow(
		steps: Step[],
		asked: RunResult,
		more: Partial<RunRequest> = {},
	): Promise<RunResult> {
		if (asked.ask === undefined)
			throw new Error(`no question: ${JSON.stringify(asked)}`);
		return this.act(steps.slice(asked.ask.index), {
			allowed: {
				index: 0,
				token: asked.ask.token,
				...(asked.ask.steps === undefined ? {} : { offset: 0 }),
			},
			...more,
		});
	}

	#keyed(): { key?: string } {
		return this.#key === undefined ? {} : { key: this.#key };
	}
}
