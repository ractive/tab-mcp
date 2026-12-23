/** What AI apps may do on the tab's site, in the panel's page (iterations 57, 61): the levels, their lines, Settings' list. */

import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Window } from "happy-dom";
import { LEVEL_NAMES } from "../src/action-text.ts";
import type { Level } from "../src/control/consent.ts";
import type { ControlView, PanelState, TabView } from "../src/protocol.ts";
import {
	CONTROL_TEXT,
	CONTROL_TEXT_NEVER_ASK,
	type ControlCommand,
	type ControlElements,
	type ControlPermissions,
	controlPanel,
	declinedLine,
	LEVEL_LINES,
	lostLine,
	MONEY_LINE,
	MONEY_LINE_NEVER_ASK,
	NEVER_ASK_LEVEL_LINE,
	NOT_ASKED,
	POLICY_OFF,
	promptLine,
	toolsLine,
} from "../src/sidepanel/control.ts";

const ORIGIN = "https://shop.example";
const windows: Window[] = [];
afterEach(async () => {
	for (const win of windows.splice(0)) await win.happyDOM.close();
});

const view = (change: Partial<ControlView> = {}): ControlView => ({
	origin: ORIGIN,
	host: "shop.example",
	level: 1,
	granted: false,
	...change,
});

const state = (
	control?: ControlView,
	more: Partial<PanelState> = {},
	tab: Partial<TabView> = {},
): PanelState =>
	({
		...(control ? { tab: { control, tools: [], ...tab } } : {}),
		...more,
	}) as unknown as PanelState;

const up = (level: Level) => [{ origin: ORIGIN, level }];

async function open(request: ControlPermissions["request"] = async () => true) {
	const win = new Window({
		url: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/sidepanel/index.html",
	});
	windows.push(win);
	win.document.write(
		await Bun.file(join(import.meta.dir, "../src/sidepanel/index.html")).text(),
	);
	const doc = win.document as unknown as Document;
	const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
		doc.getElementById(id) as T;
	const sent: ControlCommand[] = [];
	const problems: string[] = [];
	const requests: chrome.permissions.Permissions[] = [];
	const removed: chrome.permissions.Permissions[] = [];
	const elements: ControlElements = {
		box: $("control"),
		legend: $("control-legend"),
		levels: [1, 2, 3, 4].map((n) => $<HTMLInputElement>(`control-level-${n}`)),
		lines: [1, 2, 3, 4].map((n) => $(`control-line-${n}`)),
		text: $("control-text"),
		held: $("control-held"),
		blocked: $("control-blocked"),
		prompt: $("control-prompt"),
		money: $("control-money"),
		declined: $("control-declined"),
		info: $("control-info"),
		why: $("control-why"),
		lost: $("control-lost"),
		sites: $("control-sites"),
		sitesList: $("control-sites-list"),
		policy: $("control-policy"),
	};
	const panel = controlPanel(
		elements,
		(command) => void sent.push(command),
		(text) => void problems.push(text),
		{
			request: (permissions) => {
				requests.push(permissions);
				return request(permissions);
			},
			remove: async (permissions) => {
				removed.push(permissions);
				return true;
			},
		},
	);
	const radio = (level: Level) =>
		elements.levels[level - 1] as HTMLInputElement;
	return {
		...panel,
		el: elements,
		sent,
		problems,
		requests,
		removed,
		radio,
		/** The level checked now. */
		checked: () => elements.levels.findIndex((r) => r.checked) + 1,
		/** The user chooses `level` (a click or an arrow key): checked, then `change`. */
		choose: (level: Level) => {
			const input = radio(level);
			input.checked = true;
			input.dispatchEvent(new win.Event("change") as unknown as Event);
		},
		/** The promise callbacks of a click run. */
		settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
	};
}

describe("the levels in the panel", () => {
	test("hidden for a tab without a control view, with its explanation", async () => {
		const p = await open();
		p.show(state());
		expect(p.el.box.hidden).toBe(true);
		expect(p.el.box.contains(p.el.info)).toBe(true);
		expect(p.el.box.contains(p.el.why)).toBe(true);
		p.show(state(view()));
		expect(p.el.box.hidden).toBe(false);
	});

	test("the four levels, named for the site, each with its line; the first chosen by default", async () => {
		const p = await open();
		p.show(state(view()));
		expect(p.el.legend.textContent).toBe("On shop.example, AI apps may");
		expect(
			p.el.levels.map(
				(r) => r.closest("label")?.querySelector(".level-name")?.textContent,
			),
		).toEqual([...LEVEL_NAMES]);
		expect(LEVEL_NAMES).toEqual([
			"Use this page's tools",
			"Also read the page",
			"Also click and type, with your OK",
			"Also click and type on their own",
		]);
		expect(p.el.lines.slice(1).map((l) => l.textContent)).toEqual(
			LEVEL_LINES.slice(1),
		);
		expect(LEVEL_LINES.slice(1)).toEqual([
			"Its text and controls, and screenshots.",
			"tab-mcp asks you before every step.",
			"tab-mcp still asks before steps that look risky.",
		]);
		// One group: one Tab stop, the arrow keys choose.
		expect(new Set(p.el.levels.map((r) => r.name)).size).toBe(1);
		expect(p.el.levels.map((r) => r.type)).toEqual([
			"radio",
			"radio",
			"radio",
			"radio",
		]);
		expect(p.checked()).toBe(1);
		expect(p.el.text.textContent).toBe(CONTROL_TEXT);
		expect(p.el.prompt.hidden).toBe(false);
		expect(p.el.prompt.textContent).toBe(promptLine("shop.example"));
	});

	test("the first level's line says what the page's tools are", () => {
		const tool = (more: object = {}) => ({
			name: "t",
			readOnly: false,
			consequential: false,
			offered: true,
			...more,
		});
		const tab = (tools: object[], more: object = {}) =>
			({
				webmcp: { available: true, tools: tools.length },
				tools,
				...more,
			}) as unknown as TabView;
		expect(toolsLine(undefined)).toBe(
			"Its own WebMCP tools, if it offers any.",
		);
		expect(toolsLine(tab([]))).toBe(
			"This page offers no WebMCP tools. AI apps see only its address and title.",
		);
		expect(toolsLine(tab([tool(), tool({ consequential: true })]))).toBe(
			"It offers 2 WebMCP tools.",
		);
		expect(
			toolsLine(tab([tool({ consequential: true })], { siteAllowed: true })),
		).toBe("It offers 1 WebMCP tool.");
		// A tool left out is not offered.
		expect(toolsLine(tab([tool(), tool({ offered: false })]))).toBe(
			"It offers 1 WebMCP tool.",
		);
	});

	test("a site with access already: a level sends at once, no request", async () => {
		const p = await open();
		p.show(state(view({ granted: true })));
		expect(p.el.prompt.hidden).toBe(true);
		p.choose(3);
		expect(p.requests).toEqual([]);
		expect(p.sent).toEqual([{ type: "set-control", origin: ORIGIN, level: 3 }]);
		expect(p.checked()).toBe(3);
	});

	test("a site without access asks the browser first, from the choice; then the level", async () => {
		const p = await open();
		p.show(state(view()));
		p.choose(2);
		expect(p.requests).toEqual([{ origins: [`${ORIGIN}/*`] }]);
		expect(p.sent).toEqual([]);
		expect(p.checked()).toBe(2);
		await p.settle();
		expect(p.sent).toEqual([
			{ type: "set-control", origin: ORIGIN, level: 2, requested: true },
		]);
	});

	test("arrow keys while the browser asks: one prompt, the last choice is sent", async () => {
		const answer = Promise.withResolvers<boolean>();
		const p = await open(() => answer.promise);
		p.show(state(view()));
		p.choose(2);
		p.choose(3);
		p.choose(4);
		expect(p.requests).toHaveLength(1);
		expect(p.sent).toEqual([]);
		answer.resolve(true);
		await p.settle();
		expect(p.sent).toEqual([
			{ type: "set-control", origin: ORIGIN, level: 4, requested: true },
		]);
	});

	test("back to the first level while the browser asks: the access its prompt gave goes back, nothing is sent", async () => {
		for (const pushed of [false, true]) {
			const answer = Promise.withResolvers<boolean>();
			const p = await open(() => answer.promise);
			p.show(state(view()));
			p.choose(3);
			p.choose(1);
			// A state that comes meanwhile shows the first level, as chosen.
			if (pushed) p.show(state(view()));
			answer.resolve(true);
			await p.settle();
			expect(p.sent).toEqual([]);
			expect(p.removed).toEqual([{ origins: [`${ORIGIN}/*`] }]);
			expect(p.checked()).toBe(1);
			expect(p.el.declined.hidden).toBe(true);
		}
	});

	test("back to the first level while the browser asks, then up again: the access stays with the choice", async () => {
		const answer = Promise.withResolvers<boolean>();
		const p = await open(() => answer.promise);
		p.show(state(view()));
		p.choose(3);
		p.choose(1);
		p.show(state(view()));
		p.choose(2);
		expect(p.requests).toHaveLength(1);
		answer.resolve(true);
		await p.settle();
		expect(p.removed).toEqual([]);
		expect(p.sent).toEqual([
			{ type: "set-control", origin: ORIGIN, level: 2, requested: true },
		]);
	});

	test("back to the first level while the browser asks, an answer put the site higher meanwhile: its access stays", async () => {
		const answer = Promise.withResolvers<boolean>();
		const p = await open(() => answer.promise);
		p.show(state(view()));
		p.choose(3);
		p.choose(1);
		p.show(
			state(view({ level: 2 }), {
				controlSites: [{ origin: ORIGIN, level: 2 }],
			}),
		);
		answer.resolve(true);
		await p.settle();
		expect(p.removed).toEqual([]);
		expect(p.sent).toEqual([]);
	});

	test("an answer put the site higher while the browser asks, then back to the first level: sent at once (review of PR 348)", async () => {
		const answer = Promise.withResolvers<boolean>();
		const p = await open(() => answer.promise);
		p.show(state(view()));
		p.choose(3);
		p.show(
			state(view({ level: 2 }), {
				controlSites: [{ origin: ORIGIN, level: 2 }],
			}),
		);
		p.choose(1);
		expect(p.sent).toEqual([{ type: "set-control", origin: ORIGIN, level: 1 }]);
		p.show(state(view()));
		answer.resolve(true);
		await p.settle();
		expect(p.sent).toHaveLength(1);
		expect(p.removed).toEqual([{ origins: [`${ORIGIN}/*`] }]);
	});

	test("when the browser refuses: nothing is sent, the first level comes back, and a line says why", async () => {
		const p = await open(async () => false);
		p.show(state(view()));
		p.choose(4);
		expect(p.checked()).toBe(4);
		await p.settle();
		expect(p.sent).toEqual([]);
		expect(p.checked()).toBe(1);
		expect(p.problems).toEqual([]);
		expect(p.el.declined.hidden).toBe(false);
		expect(p.el.declined.textContent).toBe(declinedLine("shop.example"));
	});

	test("when the browser cannot ask, the panel says so", async () => {
		const p = await open(() => Promise.reject(new Error("no")));
		p.show(state(view()));
		p.choose(2);
		await p.settle();
		expect(p.sent).toEqual([]);
		expect(p.problems).toEqual([NOT_ASKED]);
		expect(p.checked()).toBe(1);
	});

	test("down from a level, or between levels above the first: sent at once", async () => {
		const p = await open();
		p.show(state(view({ level: 4, granted: true }), { controlSites: up(4) }));
		expect(p.checked()).toBe(4);
		p.choose(2);
		p.choose(1);
		expect(p.requests).toEqual([]);
		expect(p.sent).toEqual([
			{ type: "set-control", origin: ORIGIN, level: 2 },
			{ type: "set-control", origin: ORIGIN, level: 1 },
		]);
	});

	test("the choice holds until the worker's state shows it", async () => {
		const p = await open();
		p.show(state(view({ granted: true })));
		p.choose(3);
		// A state from before the choice came: the choice stays.
		p.show(state(view({ granted: true })));
		expect(p.checked()).toBe(3);
		p.show(state(view({ level: 3, granted: true }), { controlSites: up(3) }));
		expect(p.checked()).toBe(3);
		// From now on the worker's state.
		p.show(state(view({ level: 2, granted: true }), { controlSites: up(2) }));
		expect(p.checked()).toBe(2);
	});

	test("a blocked site: only the first level, why, and a choice above it sends nothing", async () => {
		const p = await open();
		p.show(state(view({ blocked: { kind: "relay" } })));
		expect(p.radio(2).getAttribute("aria-disabled")).toBe("true");
		expect(p.radio(1).hasAttribute("aria-disabled")).toBe(false);
		expect(p.el.blocked.hidden).toBe(false);
		expect(p.el.blocked.textContent).toBe(
			"AI apps cannot read or control this site: it is the relay's site.",
		);
		expect(p.el.prompt.hidden).toBe(true);
		p.choose(3);
		await p.settle();
		expect(p.sent).toEqual([]);
		expect(p.requests).toEqual([]);
		expect(p.checked()).toBe(1);
	});

	test("a connected app's site is named in the blocked line", async () => {
		const p = await open();
		p.show(state(view({ blocked: { kind: "app", name: "Claude" } })));
		expect(p.el.blocked.textContent).toBe(
			"AI apps cannot read or control this site: it is Claude's own site.",
		);
	});

	test("a site put higher before it was blocked: its level shows, with the reason, and it can go back to the first", async () => {
		const p = await open();
		p.show(
			state(view({ level: 4, granted: true, blocked: { kind: "vault" } }), {
				controlSites: up(4),
			}),
		);
		expect(p.checked()).toBe(4);
		expect(p.el.blocked.hidden).toBe(false);
		p.choose(1);
		expect(p.sent).toEqual([{ type: "set-control", origin: ORIGIN, level: 1 }]);
	});

	test("the money line on a checkout or a bank", async () => {
		const p = await open();
		p.show(state(view({ level: 4, granted: true, money: true })));
		expect(p.el.money.hidden).toBe(false);
		expect(p.el.money.textContent).toBe(MONEY_LINE);
		p.show(state(view({ level: 4, granted: true })));
		expect(p.el.money.hidden).toBe(true);
	});

	test("What you should know: behind the info button, closed until the user's click opens it, and only a click closes it (owner, 2026-12-23)", async () => {
		const p = await open();
		p.show(state(view({ granted: true })));
		expect(p.el.why.hidden).toBe(true);
		expect(p.el.info.getAttribute("aria-label")).toBe("What you should know");
		expect(p.el.info.getAttribute("aria-expanded")).toBe("false");
		expect(p.el.info.getAttribute("aria-controls")).toBe(p.el.why.id);
		p.el.info.click();
		expect(p.el.why.hidden).toBe(false);
		expect(p.el.why.contains(p.el.text)).toBe(true);
		expect(p.el.info.getAttribute("aria-expanded")).toBe("true");
		p.show(state(view({ level: 2, granted: true }), { controlSites: up(2) }));
		expect(p.el.why.hidden).toBe(false);
		p.el.info.click();
		expect(p.el.why.hidden).toBe(true);
		p.show(state(view({ granted: true })));
		expect(p.el.why.hidden).toBe(true);
	});

	test("the lost line names the host whose access went away", async () => {
		const p = await open();
		p.show(state(view(), { controlLost: ["shop.example"] }));
		expect(p.el.lost.hidden).toBe(false);
		expect(p.el.lost.textContent).toBe(lostLine("shop.example"));
		p.show(state(view(), { controlLost: ["other.example"] }));
		expect(p.el.lost.hidden).toBe(true);
	});
});

describe("the levels in Settings", () => {
	test("each site is listed with its level and a Remove button that puts it back to the first", async () => {
		const p = await open();
		const other = "https://other.example";
		p.show(
			state(undefined, {
				controlSites: [
					{ origin: ORIGIN, level: 4 },
					{ origin: other, level: 2 },
				],
			}),
		);
		expect(p.el.sites.hidden).toBe(false);
		const items = [...p.el.sitesList.querySelectorAll("li")];
		expect(
			items.map((li) => li.querySelector(".always-host")?.textContent),
		).toEqual([
			"shop.example · clicks and types on its own",
			"other.example · reads",
		]);
		items[1]?.querySelector("button")?.click();
		expect(p.sent).toEqual([{ type: "set-control", origin: other, level: 1 }]);
	});

	test("the list is hidden without sites", async () => {
		const p = await open();
		p.show(state(undefined, { controlSites: [] }));
		expect(p.el.sites.hidden).toBe(true);
		p.show(state(undefined));
		expect(p.el.sites.hidden).toBe(true);
	});

	test("the policy line shows when the organisation turned control off", async () => {
		const p = await open();
		p.show(state());
		expect(p.el.policy.hidden).toBe(true);
		p.show(state(undefined, { controlOff: true }));
		expect(p.el.policy.hidden).toBe(false);
		expect(p.el.policy.textContent).toBe(POLICY_OFF);
		expect(POLICY_OFF).toBe("Your organisation turned off browser control.");
		expect(p.el.box.hidden).toBe(true);
	});
});

describe("the levels while Never ask (YOLO) is on (DEC-248)", () => {
	test("held: the last one chosen, none can be, with why and what counts after it; the site's own level is back once it is off", async () => {
		const p = await open();
		const on = { neverAsk: true as const, controlSites: up(3) };
		p.show(state(view({ level: 3, granted: true }), on));
		expect(p.checked()).toBe(4);
		expect(p.el.levels.map((r) => r.getAttribute("aria-disabled"))).toEqual([
			"true",
			"true",
			"true",
			"true",
		]);
		expect(p.el.held.hidden).toBe(false);
		expect(p.el.held.textContent).toBe(
			"Set by Never ask (YOLO), which is on for every site. Once it is off, your own choice for this site counts again: “Also click and type, with your OK”.",
		);
		expect(p.el.lines[3]?.textContent).toBe(NEVER_ASK_LEVEL_LINE);
		expect(p.el.text.textContent).toBe(CONTROL_TEXT_NEVER_ASK);
		p.choose(1);
		expect(p.sent).toEqual([]);
		expect(p.requests).toEqual([]);
		expect(p.checked()).toBe(4);
		p.show(state(view({ level: 3, granted: true }), { controlSites: up(3) }));
		expect(p.checked()).toBe(3);
		expect(p.radio(4).hasAttribute("aria-disabled")).toBe(false);
		expect(p.el.held.hidden).toBe(true);
		expect(p.el.lines[3]?.textContent).toBe(LEVEL_LINES[3]);
		expect(p.el.text.textContent).toBe(CONTROL_TEXT);
	});

	test("no line says that tab-mcp asks: the page's tools, a shop's checkout, the browser's prompt", async () => {
		const p = await open();
		const tools = [
			{ name: "t", readOnly: false, consequential: true, offered: true },
		] as TabView["tools"];
		p.show(
			state(
				view({ money: true }),
				{ neverAsk: true },
				{ tools, webmcp: { available: true, tools: 1 } },
			),
		);
		expect(p.el.lines[0]?.textContent).toBe("It offers 1 WebMCP tool.");
		expect(p.el.money.textContent).toBe(MONEY_LINE_NEVER_ASK);
		expect(p.el.prompt.hidden).toBe(true);
	});

	test("a site tab-mcp never controls stays at the first level, with its reason", async () => {
		const p = await open();
		p.show(state(view({ blocked: { kind: "sign-in" } }), { neverAsk: true }));
		expect(p.checked()).toBe(1);
		expect(p.el.held.hidden).toBe(true);
		expect(p.el.blocked.hidden).toBe(false);
		expect(p.radio(4).getAttribute("aria-disabled")).toBe("true");
	});
});
