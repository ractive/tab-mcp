/**
 * Browser control's content script (iteration 57), `control.js`: put into
 * the top frame by `scripting.executeScript` only when a `browser_*` call
 * needs it, only on a site the user switched on. It installs the engine
 * once per document in the extension's isolated world, where the page
 * cannot reach it; the worker then calls `run` and `snapshot` through
 * further `executeScript` calls, whose results come back to it. Beside it
 * the page's frame (`frame.ts`): shown by a run that names the AI app,
 * taken away by the worker, and its Stop told to the worker.
 */

import { Engine } from "./control/engine.ts";
import { Frame } from "./control/frame.ts";
import {
	CONTROL_GLOBAL,
	type ControlStopMessage,
	FRAME_GLOBAL,
} from "./control/protocol.ts";
import { type Tick, timerTick, workerTick } from "./control/wait.ts";

/** In a hidden tab the page's timers run once a second: the worker's ticks instead. */
const fromWorker = workerTick((message) => chrome.runtime.sendMessage(message));
const tick: Tick = (ms) => (document.hidden ? fromWorker(ms) : timerTick(ms));

const scope = globalThis as unknown as Record<string, unknown>;
if (scope[CONTROL_GLOBAL] === undefined) {
	const frame = new Frame(document, () => {
		engine.stop();
		const stop: ControlStopMessage = { tabMcpControlStop: true };
		chrome.runtime.sendMessage(stop).catch(() => {});
	});
	const engine = new Engine(document, {
		tick,
		onRun: (request) => {
			if (request.frame !== undefined)
				frame.show(request.frame, request.neverAsk === true);
		},
	});
	scope[CONTROL_GLOBAL] = engine;
	scope[FRAME_GLOBAL] = frame;
	// A page kept in the back/forward cache comes back without it.
	addEventListener("pagehide", () => frame.hide());
}
