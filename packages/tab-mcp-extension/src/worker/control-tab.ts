/**
 * Calling browser control's engine in a tab (iteration 57): one
 * `scripting.executeScript` of a function in the extension's isolated
 * world, which calls the engine `control.js` installed there; if it is
 * not there yet, `control.js` is put in and the call made again. Chrome
 * names the document (`documentIds`), so a call never reaches another
 * page; Firefox cannot, and the page key and origin the engine checks
 * stand in for it.
 */

import { FIREFOX } from "../browser.ts";
import {
	CONTROL_GLOBAL,
	CONTROL_SCRIPT,
	NOT_INSTALLED,
	type RunRequest,
	type RunResult,
	type Snapshot,
} from "../control/protocol.ts";
import { ControlError, type PageTarget, type Ran } from "./control.ts";

type Method = "run" | "snapshot";

/** Runs in the page's isolated world: no closure, its arguments only. */
function callEngine(
	global: string,
	missing: string,
	method: Method,
	argument: unknown,
): unknown {
	const engine = (globalThis as Record<string, unknown>)[global] as
		| {
				run(request: unknown): Promise<unknown>;
				snapshot(ref?: string): unknown;
		  }
		| undefined;
	if (engine === undefined) return missing;
	const failed = (error: unknown) => ({
		failed: error instanceof Error ? error.message : String(error),
	});
	try {
		if (method === "run") return engine.run(argument).catch(failed);
		// executeScript carries null, not undefined: no ref.
		return engine.snapshot((argument as string | null) ?? undefined);
	} catch (error) {
		return failed(error);
	}
}

function injectionTarget(page: PageTarget): chrome.scripting.InjectionTarget {
	return page.documentId !== undefined && !FIREFOX
		? { tabId: page.tabId, documentIds: [page.documentId] }
		: { tabId: page.tabId, frameIds: [0] };
}

async function call<T>(
	page: PageTarget,
	method: Method,
	argument: unknown,
): Promise<Ran<T>> {
	const target = injectionTarget(page);
	const once = async () => {
		const [first] = await chrome.scripting.executeScript({
			target,
			func: callEngine,
			args: [CONTROL_GLOBAL, NOT_INSTALLED, method, argument ?? null],
		});
		return first;
	};
	let first = await once();
	if (first?.result === NOT_INSTALLED) {
		await chrome.scripting.executeScript({ target, files: [CONTROL_SCRIPT] });
		first = await once();
	}
	const result = first?.result as T | { failed: string } | undefined;
	if (result === undefined || result === null || result === NOT_INSTALLED)
		throw new ControlError(
			"The page in the tab did not answer. Call again once it has loaded.",
		);
	if (typeof result === "object" && "failed" in (result as object))
		throw new ControlError((result as { failed: string }).failed);
	const documentId = (first as { documentId?: string }).documentId;
	return { result: result as T, ...(documentId ? { documentId } : {}) };
}

export const runInTab = (
	page: PageTarget,
	request: RunRequest,
): Promise<Ran<RunResult>> => call<RunResult>(page, "run", request);

export const snapshotInTab = (
	page: PageTarget,
	ref: string | undefined,
): Promise<Ran<Snapshot>> => call<Snapshot>(page, "snapshot", ref);
