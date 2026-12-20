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
	FRAME_GLOBAL,
	NOT_INSTALLED,
	type RunRequest,
	type RunResult,
} from "../control/protocol.ts";
import {
	ControlError,
	type OpenedTab,
	type PageTarget,
	type Ran,
	type WatchedTab,
} from "./control.ts";

/**
 * The tabs `openerTabId` opens until the function returned is called (a
 * link with `target="_blank"`; `window.open` from a synthetic click is
 * blocked by the browser). Their addresses are read at the end: Firefox
 * creates the tab at `about:blank` first. The browser gives an address
 * only for a tab the extension may read.
 */
export function watchOpened(openerTabId: number): () => Promise<WatchedTab[]> {
	const seen: { id: number; created?: string }[] = [];
	const listener = (tab: chrome.tabs.Tab) => {
		if (tab.openerTabId !== openerTabId || tab.id === undefined) return;
		const created = tab.pendingUrl || tab.url;
		seen.push(
			created && created !== "about:blank"
				? { id: tab.id, created }
				: { id: tab.id },
		);
	};
	chrome.tabs.onCreated.addListener(listener);
	return async () => {
		chrome.tabs.onCreated.removeListener(listener);
		const watched: WatchedTab[] = [];
		for (const { id, created } of seen) {
			const tab = await chrome.tabs.get(id).catch(() => undefined);
			if (!tab) continue;
			const url = tab.pendingUrl || tab.url;
			watched.push({
				tab: id,
				...(url && url !== "about:blank" ? { url } : {}),
				...(created ? { created } : {}),
			});
		}
		return watched;
	};
}

/** Open `url` in a new tab next to `openerTabId`, not in front. */
export async function openTab(
	url: string,
	openerTabId: number,
): Promise<OpenedTab | undefined> {
	const tab = await chrome.tabs.create({ url, openerTabId, active: false });
	return tab.id === undefined ? undefined : { tab: tab.id, url };
}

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

/** Runs in the page's isolated world: take the frame away (and `stop` the engine), if the content script is there. */
function removeFrame(
	frameGlobal: string,
	engineGlobal: string,
	stop: boolean,
): void {
	const scope = globalThis as Record<string, unknown>;
	(scope[frameGlobal] as { hide(): void } | undefined)?.hide();
	if (stop) (scope[engineGlobal] as { stop(): void } | undefined)?.stop();
}

/**
 * Take the page's frame away in the tab's top document (nothing is put in
 * for it); `stop`: the user pressed Stop in another tab of the site, so
 * this page's batch ends too.
 */
export async function hideFrame(tabId: number, stop = false): Promise<void> {
	await chrome.scripting.executeScript({
		target: { tabId, frameIds: [0] },
		func: removeFrame,
		args: [FRAME_GLOBAL, CONTROL_GLOBAL, stop],
	});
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
