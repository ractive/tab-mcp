/**
 * Browser control's content script (iteration 57), `control.js`: put into
 * the top frame by `scripting.executeScript` only when a `browser_*` call
 * needs it, only on a site the user switched on. It installs the engine
 * once per document in the extension's isolated world, where the page
 * cannot reach it; the worker then calls `run` and `snapshot` through
 * further `executeScript` calls, whose results come back to it.
 */

import { Engine } from "./control/engine.ts";
import { CONTROL_GLOBAL } from "./control/protocol.ts";

const scope = globalThis as unknown as Record<string, Engine | undefined>;
if (scope[CONTROL_GLOBAL] === undefined)
	scope[CONTROL_GLOBAL] = new Engine(document);
