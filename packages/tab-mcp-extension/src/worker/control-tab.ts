/**
 * Calling browser control's engine in a tab (iteration 57): one
 * `scripting.executeScript` of a function in the extension's isolated
 * world, which calls the engine `control.js` installed there; if it is
 * not there yet, `control.js` is put in and the call made again. Chrome
 * names the document (`documentIds`), so a call never reaches another
 * page; Firefox cannot, and the page key, origin and address the engine
 * checks stand in for it. Snapshots are runs too (no steps, a snapshot).
 */

import { FIREFOX } from "../browser.ts";
import {
	CONTROL_GLOBAL,
	CONTROL_SCRIPT,
	NOT_INSTALLED,
	type RunRequest,
	type RunResult,
} from "../control/protocol.ts";
import { ControlError, type PageTarget, type Ran } from "./control.ts";

/** Runs in the page's isolated world: no closure, its arguments only. */
function callEngine(
	global: string,
	missing: string,
	request: unknown,
): unknown {
	const engine = (globalThis as Record<string, unknown>)[global] as
		| { run(request: unknown): Promise<unknown> }
		| undefined;
	if (engine === undefined) return missing;
	const failed = (error: unknown) => ({
		failed: error instanceof Error ? error.message : String(error),
	});
	try {
		return engine.run(request).catch(failed);
	} catch (error) {
		return failed(error);
	}
}

function injectionTarget(page: PageTarget): chrome.scripting.InjectionTarget {
	return page.documentId !== undefined && !FIREFOX
		? { tabId: page.tabId, documentIds: [page.documentId] }
		: { tabId: page.tabId, frameIds: [0] };
}

/** Run `request` in the page's engine (put in first if missing). */
export async function runInTab(
	page: PageTarget,
	request: RunRequest,
): Promise<Ran<RunResult>> {
	const target = injectionTarget(page);
	const once = async () => {
		const [first] = await chrome.scripting.executeScript({
			target,
			func: callEngine,
			args: [CONTROL_GLOBAL, NOT_INSTALLED, request],
		});
		return first;
	};
	let first = await once();
	if (first?.result === NOT_INSTALLED) {
		await chrome.scripting.executeScript({ target, files: [CONTROL_SCRIPT] });
		first = await once();
	}
	const result = first?.result as
		| RunResult
		| { failed: string }
		| typeof NOT_INSTALLED
		| undefined;
	if (result === undefined || result === null || result === NOT_INSTALLED)
		throw new ControlError(
			"The page in the tab did not answer. Call again once it has loaded.",
		);
	if (typeof result === "object" && "failed" in (result as object))
		throw new ControlError((result as { failed: string }).failed);
	const documentId = (first as { documentId?: string }).documentId;
	return { result: result as RunResult, ...(documentId ? { documentId } : {}) };
}
