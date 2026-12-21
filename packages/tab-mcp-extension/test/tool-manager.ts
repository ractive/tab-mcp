/**
 * A page written to the WebMCP draft's `window.toolManager` (webmcp#416,
 * iteration 58), `pages/toolmanager.html`: the same checks in Chrome (over
 * its own `document.modelContext`, and without WebMCP) and in Firefox. The
 * page registers only through `toolManager`, in the nested shape; its tool
 * reaches the AI app, and the extension's `toolManager` checks a tool as the
 * draft does.
 */

import { expect } from "bun:test";

interface Result {
	isError?: boolean;
	structuredContent?: unknown;
}

/** What the page sees of the extension's `toolManager`, and what it refuses. */
const IN_PAGE = `(async () => {
	const manager = window.toolManager;
	const all = async () => (await document.modelContext.getTools()).map((t) => t.name).sort();
	const names = async () => (await all()).filter((n) => n !== "bare");
	const nested = (name, about = {}) => ({
		name,
		naturalLanguageProperties: { description: "d", inputSchema: { type: "object" }, outputSchema: { type: "object" }, ...about },
		execute: () => name,
	});
	const kind = (promise) => promise.then(() => "none", (e) => e.name);
	await window.registered;
	const first = await names();
	const ours = "toolManager" in window && !Object.hasOwn(window, "toolManager");
	const bare = await kind(manager.registerTool({ name: "bare", execute: () => "x" }));
	const bareListed = (await all()).includes("bare");
	const noOutput = await kind(manager.registerTool(nested("no_output", { outputSchema: undefined })));
	const badName = await kind(manager.registerTool(nested("a b")));
	const taken = await kind(manager.registerTool(nested("new_greeting")));
	const flatTaken = await kind(document.modelContext.registerTool({ name: "new_greeting", description: "d", execute: () => "x" }));
	const controller = new AbortController();
	await manager.registerTool(nested("signalled"), { signal: controller.signal });
	const withSignal = await names();
	controller.abort();
	const afterAbort = await names();
	const aborted = new AbortController();
	aborted.abort();
	const early = await kind(manager.registerTool(nested("early"), { signal: aborted.signal }));
	const stale = new AbortController();
	stale.abort("stale");
	const reason = await manager.registerTool(nested("stale"), { signal: stale.signal }).then(() => "none", (e) => e);
	const fake = { aborted: false, addEventListener() {}, removeEventListener() {} };
	const fakeSignal = await kind(manager.registerTool(nested("fake"), { signal: fake }));
	const wait = manager.waitForToolsUntil(Promise.resolve()) === undefined;
	const handler = () => {};
	manager.ontoolactivated = handler;
	const handlerKept = manager.ontoolactivated === handler;
	manager.ontoolactivated = null;
	return { first, ours, bare, bareListed, noOutput, badName, taken, flatTaken, withSignal, afterAbort, early, reason, fakeSignal, wait, handlerKept, end: await names() };
})()`;

/**
 * The page's tool, waited for by `waitForGreeting`, called by the AI app
 * (`callGreeting`) with its object result as `structuredContent`; then the
 * page's own checks of the extension's `toolManager` (`evalInPage`). A tool
 * without `naturalLanguageProperties` is registered, not for the agent
 * (DEC-245); `bareListed`: the page's `getTools()` lists it (the extension's
 * registry does; over Chrome's own WebMCP it is not registered there).
 */
export async function toolManagerPage(
	waitForGreeting: () => Promise<unknown>,
	callGreeting: () => Promise<Result>,
	evalInPage: (expression: string) => Promise<unknown>,
	bareListed = true,
): Promise<void> {
	await waitForGreeting();
	const result = await callGreeting();
	expect(result.isError).toBeFalsy();
	expect(result.structuredContent).toEqual({ greeting: "Hello, Ada!" });
	expect(await evalInPage(IN_PAGE)).toEqual({
		first: ["new_greeting"],
		ours: true,
		bare: "none",
		bareListed,
		noOutput: "TypeError",
		badName: "InvalidStateError",
		taken: "InvalidStateError",
		flatTaken: "InvalidStateError",
		withSignal: ["new_greeting", "signalled"],
		afterAbort: ["new_greeting"],
		early: "AbortError",
		// The reason as it is, a primitive too; no AbortSignal, a TypeError (review of PR 331).
		reason: "stale",
		fakeSignal: "TypeError",
		wait: true,
		handlerKept: true,
		end: ["new_greeting"],
	});
}
