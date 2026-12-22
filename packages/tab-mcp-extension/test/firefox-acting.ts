/**
 * The harness of browser control's tool-level scenarios (reading.ts,
 * acting.ts) on a Firefox stack (firefox-e2e.ts), for
 * firefox-reading-smoke.browser.test.ts and
 * firefox-control-full.browser.test.ts.
 */

import type { Acting } from "./acting.ts";
import {
	answerInPanel,
	call,
	inBackground,
	type Stack,
	toolNames,
} from "./firefox-e2e.ts";

export function firefoxActing(stack: Stack): Acting {
	const port = new URL(stack.site).port;
	return {
		site: stack.site,
		// Firefox's pages are on localhost; 127.0.0.1 is the other origin.
		other: `http://127.0.0.1:${port}`,
		firefox: true,
		call: (name, args, options) => call(stack, name, args, options),
		toolNames: () => toolNames(stack),
		panel: (expression) => stack.panel.eval(expression),
		click: (selector) => stack.panel.click(selector),
		page: (expression) => stack.tab.eval(expression),
		answer: (answer) => answerInPanel(stack, answer),
		hide: async () => {
			const tabs = await stack.panel.eval<{ site: number; other: number }>(
				`browser.tabs.query({}).then(async (all) => { const site = all.find((t) => t.url?.startsWith(${JSON.stringify(stack.site)})); const other = await browser.tabs.create({ windowId: site.windowId, url: "about:blank", active: true }); return { site: site.id, other: other.id }; })`,
			);
			return async () => {
				await stack.panel.eval(
					`browser.tabs.remove(${tabs.other}).then(() => browser.tabs.update(${tabs.site}, { active: true })).then(() => true)`,
				);
			};
		},
		clickPageAt: (x, y) => stack.tab.clickAt(x, y),
		ticks: () => inBackground<number>(stack, "(bg.tabMcpTicks ?? 0)"),
	};
}
