/**
 * Browser control's gate with the real browser under it, for the test
 * build only (`background.ts` puts it on `globalThis` there): the browser
 * tests switch sites on and answer questions through it until the
 * `browser_*` tools (iteration 57, PR 3 and 4) do so through the panel.
 */

import type { AskMode } from "../control/protocol.ts";
import { getTab, tabInFront } from "../tabs.ts";
import { BrowserControl, type ControlQuestion } from "./control.ts";
import type { ControlSites } from "./control-sites.ts";
import {
	cancelRun,
	documentGone,
	hideFrame,
	openTab,
	runInTab,
	watchOpened,
} from "./control-tab.ts";

export type ControlForTests = ReturnType<typeof controlForTests>;

export function controlForTests() {
	const sites: ControlSites = {};
	/** The answers to the next questions; none left: Don't allow. */
	const answers: boolean[] = [];
	const questions: ControlQuestion[] = [];
	const control = new BrowserControl({
		forCall: async (tab) => {
			if (tab === undefined) return tabInFront();
			const found = await getTab(Number(tab));
			if (!found) throw new Error(`No tab ${tab}`);
			return found;
		},
		getTab,
		ownMember: () => undefined,
		blocked: () => ({ relay: "https://relay.invalid", appHosts: [] }),
		sites: async () => structuredClone(sites),
		granted: (origin) =>
			chrome.permissions.contains({ origins: [`${origin}/*`] }),
		policyOff: () => false,
		run: runInTab,
		watchOpened,
		openTab,
		hideFrame,
		cancelRun,
		documentGone,
		switchOff: async (origin) => {
			delete sites[origin];
		},
		ask: async (question) => {
			questions.push(question);
			return answers.shift() ?? false;
		},
		waitForLoad: async (tabId) => {
			for (let i = 0; i < 100; i++) {
				if ((await chrome.tabs.get(tabId)).status === "complete") return;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
		},
	});
	return {
		control,
		answers,
		questions,
		setSite(origin: string, ask: AskMode = "risky") {
			sites[origin] = { ask, requested: false, since: Date.now() };
		},
		/** The panel's switch, as `ControlHost.switchOff` does it: the site's runs end, the site goes off. */
		switchOff(origin: string) {
			control.siteOff(origin);
			delete sites[origin];
		},
		/** Calls the tests cancel, as an AI app cancels its call. */
		calls: new Map<string, AbortController>(),
	};
}
