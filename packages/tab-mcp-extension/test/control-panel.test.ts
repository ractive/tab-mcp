/** Browser control in the panel's page (iteration 57): the switch, its lines, Settings' list. */

import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Window } from "happy-dom";
import type { ControlView, PanelState } from "../src/protocol.ts";
import {
	type ControlCommand,
	type ControlElements,
	type ControlPermissions,
	controlPanel,
	lostLine,
	MONEY_LINE,
	NEW_TOOLS,
	NOT_ASKED,
	NOT_ASKED_PICTURES,
	PICTURE_BUTTON,
	PICTURE_HINT,
	POLICY_OFF,
	promptLine,
} from "../src/sidepanel/control.ts";

const ORIGIN = "https://shop.example";
const windows: Window[] = [];
afterEach(async () => {
	for (const win of windows.splice(0)) await win.happyDOM.close();
});

const view = (change: Partial<ControlView> = {}): ControlView => ({
	origin: ORIGIN,
	host: "shop.example",
	on: false,
	ask: "risky",
	granted: false,
	...change,
});

const state = (
	control?: ControlView,
	more: Partial<PanelState> = {},
): PanelState =>
	({
		...(control ? { tab: { control } } : {}),
		...more,
	}) as unknown as PanelState;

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
	const elements: ControlElements = {
		box: $("control"),
		toggle: $<HTMLInputElement>("control-switch"),
		label: $("control-label"),
		text: $("control-text"),
		blocked: $("control-blocked"),
		prompt: $("control-prompt"),
		money: $("control-money"),
		on: $("control-on"),
		every: $<HTMLInputElement>("control-every"),
		picture: $("control-picture"),
		pictureText: $("control-picture-text"),
		pictureButton: $<HTMLButtonElement>("control-picture-allow"),
		note: $("control-new"),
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
		},
	);
	return {
		...panel,
		el: elements,
		sent,
		problems,
		requests,
		click: () => (elements.toggle as HTMLElement).click(),
		/** The promise callbacks of a click run. */
		settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
		change: (element: HTMLInputElement) => {
			element.checked = !element.checked;
			element.dispatchEvent(new win.Event("change") as unknown as Event);
		},
	};
}

describe("browser control in the panel", () => {
	test("the section is hidden for a tab without a control view", async () => {
		const p = await open();
		p.show(state());
		expect(p.el.box.hidden).toBe(true);
		p.show(state(view()));
		expect(p.el.box.hidden).toBe(false);
	});

	test("the switch is named after the site, off, with the prompt line", async () => {
		const p = await open();
		p.show(state(view()));
		expect(p.el.label.textContent).toBe("Let AI apps control shop.example");
		expect(p.el.toggle.checked).toBe(false);
		expect(p.el.prompt.hidden).toBe(false);
		expect(p.el.prompt.textContent).toBe(promptLine("shop.example"));
		expect(p.el.on.hidden).toBe(true);
	});

	test("a site with access already needs no prompt line, and its click sends no request for it", async () => {
		const p = await open();
		p.show(state(view({ granted: true })));
		expect(p.el.prompt.hidden).toBe(true);
		p.click();
		expect(p.requests).toEqual([]);
		expect(p.sent).toEqual([{ type: "set-control", origin: ORIGIN, on: true }]);
	});

	test("a site without access asks the browser first, then switches on", async () => {
		const p = await open();
		p.show(state(view()));
		p.click();
		expect(p.requests).toEqual([{ origins: [`${ORIGIN}/*`] }]);
		expect(p.sent).toEqual([]);
		await p.settle();
		expect(p.sent).toEqual([
			{ type: "set-control", origin: ORIGIN, on: true, requested: true },
		]);
		expect(p.el.toggle.checked).toBe(true);
	});

	test("when the browser refuses, nothing is sent and the switch goes back", async () => {
		const p = await open(async () => false);
		p.show(state(view()));
		p.click();
		expect(p.el.toggle.checked).toBe(true);
		await p.settle();
		expect(p.sent).toEqual([]);
		expect(p.el.toggle.checked).toBe(false);
		expect(p.problems).toEqual([]);
	});

	test("when the browser cannot ask, the panel says so", async () => {
		const p = await open(() => Promise.reject(new Error("no")));
		p.show(state(view()));
		p.click();
		await p.settle();
		expect(p.sent).toEqual([]);
		expect(p.problems).toEqual([NOT_ASKED]);
		expect(p.el.toggle.checked).toBe(false);
	});

	test("switching off sends it at once", async () => {
		const p = await open();
		p.show(
			state(view({ on: true, granted: true }), { controlSites: [ORIGIN] }),
		);
		expect(p.el.toggle.checked).toBe(true);
		expect(p.el.on.hidden).toBe(false);
		p.click();
		expect(p.sent).toEqual([
			{ type: "set-control", origin: ORIGIN, on: false },
		]);
	});

	test("pictures: until <all_urls> is granted, the hint and Allow screenshots, which asks for it from the click; then neither", async () => {
		const p = await open();
		const on = view({ on: true, granted: true });
		p.show(state(on, { controlSites: [ORIGIN], allSites: true }));
		// The old grant of all sites (http and https) takes no pictures.
		expect(p.el.picture.hidden).toBe(false);
		expect(p.el.pictureText.textContent).toBe(PICTURE_HINT);
		expect(PICTURE_HINT).toBe(
			"To take screenshots of pages, tab-mcp needs access to all sites. Your browser asks you first.",
		);
		expect(p.el.pictureButton.textContent).toBe(PICTURE_BUTTON);
		expect(PICTURE_BUTTON).toBe("Allow screenshots");
		expect(PICTURE_HINT).not.toContain("icon");
		p.el.pictureButton.click();
		// At once, in the click's gesture.
		expect(p.requests).toEqual([{ origins: ["<all_urls>"] }]);
		expect(p.sent).toEqual([]);
		await p.settle();
		expect(p.problems).toEqual([]);
		// The worker's next state says it is granted: nothing more to do.
		p.show(state(on, { controlSites: [ORIGIN], pictures: true }));
		expect(p.el.picture.hidden).toBe(true);
		// Only while the site is on (inside "on").
		p.show(state(view({ granted: true })));
		expect(p.el.on.hidden).toBe(true);
	});

	test("pictures: when the browser cannot ask, the panel says so", async () => {
		const p = await open(() => Promise.reject(new Error("no")));
		p.show(
			state(view({ on: true, granted: true }), { controlSites: [ORIGIN] }),
		);
		p.el.pictureButton.click();
		await p.settle();
		expect(p.problems).toEqual([NOT_ASKED_PICTURES]);
		expect(p.el.picture.hidden).toBe(false);
	});

	test("a blocked site's switch is disabled, says why, and a click sends nothing", async () => {
		const p = await open();
		p.show(state(view({ blocked: { kind: "relay" } })));
		expect(p.el.toggle.getAttribute("aria-disabled")).toBe("true");
		expect(p.el.blocked.hidden).toBe(false);
		expect(p.el.blocked.textContent).toBe(
			"AI apps cannot control this site: it is the relay's site.",
		);
		expect(p.el.prompt.hidden).toBe(true);
		p.click();
		await p.settle();
		expect(p.sent).toEqual([]);
		expect(p.requests).toEqual([]);
		expect(p.el.toggle.checked).toBe(false);
	});

	test("a connected app's site is named in the blocked line", async () => {
		const p = await open();
		p.show(state(view({ blocked: { kind: "app", name: "Claude" } })));
		expect(p.el.blocked.textContent).toBe(
			"AI apps cannot control this site: it is Claude's own site.",
		);
	});

	test("the actions: reading, pictures, clicking and typing; the money line; Ask before every action", async () => {
		const p = await open();
		p.show(
			state(view({ on: true, granted: true, money: true }), {
				controlSites: [ORIGIN],
			}),
		);
		expect(p.el.text.textContent).toBe(
			"Let AI apps read this site's pages, take screenshots of them, click, type and scroll. What they read goes through the relay to your AI app. tab-mcp asks you before actions that look risky. It cannot recognise all of them.",
		);
		expect(p.el.money.hidden).toBe(false);
		expect(p.el.money.textContent).toBe(MONEY_LINE);
		expect(p.el.every.closest("label")?.hidden).toBe(false);
		// A site that does not look like money: no warning.
		p.show(
			state(view({ on: true, granted: true }), { controlSites: [ORIGIN] }),
		);
		expect(p.el.money.hidden).toBe(true);
	});

	test("a site switched on before it was blocked: on, with the reason", async () => {
		const p = await open();
		p.show(
			state(view({ on: true, granted: true, blocked: { kind: "vault" } }), {
				controlSites: [ORIGIN],
			}),
		);
		expect(p.el.toggle.checked).toBe(true);
		expect(p.el.toggle.hasAttribute("aria-disabled")).toBe(false);
		expect(p.el.blocked.hidden).toBe(false);
	});

	test("Ask before every action sends the choice", async () => {
		const p = await open();
		p.show(
			state(view({ on: true, granted: true }), { controlSites: [ORIGIN] }),
		);
		p.change(p.el.every);
		p.change(p.el.every);
		expect(p.sent).toEqual([
			{ type: "set-control-ask", origin: ORIGIN, ask: "every" },
			{ type: "set-control-ask", origin: ORIGIN, ask: "risky" },
		]);
	});

	test("the note about new tools comes after the first site is switched on", async () => {
		const p = await open();
		p.show(state(view({ granted: true })));
		expect(p.el.note.hidden).toBe(true);
		p.click();
		expect(p.el.note.hidden).toBe(false);
		expect(p.el.note.textContent).toBe(NEW_TOOLS);
	});

	test("no note when another site was on already", async () => {
		const p = await open();
		p.show(
			state(view({ granted: true }), { controlSites: ["https://a.example"] }),
		);
		p.click();
		expect(p.el.note.hidden).toBe(true);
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

describe("browser control in Settings", () => {
	test("each site is listed with a Remove button that switches it off", async () => {
		const p = await open();
		const other = "https://other.example";
		p.show(state(undefined, { controlSites: [ORIGIN, other] }));
		expect(p.el.sites.hidden).toBe(false);
		const items = [...p.el.sitesList.querySelectorAll("li")];
		expect(items.map((li) => li.querySelector("span")?.textContent)).toEqual([
			"shop.example",
			"other.example",
		]);
		items[1]?.querySelector("button")?.click();
		expect(p.sent).toEqual([{ type: "set-control", origin: other, on: false }]);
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
