/**
 * What AI apps may do on the tab's site, in the panel (iteration 57; the
 * levels of iteration 61, model 1): "On <host>, AI apps may", four choices
 * in one group of radio buttons, each holding the ones above it. Level 1,
 * the page's own tools, is the default. A choice above it asks the browser
 * for the site's access first (the click or the arrow key is the gesture
 * `permissions.request` needs), unless the extension has it already.
 * Screenshots belong to level 2 and up; the access to all sites they need
 * is asked for when an AI app first wants one, or in Settings. In
 * Settings, "Sites AI apps can do more on", each with its level and Remove.
 */

import { LEVEL_NAMES } from "../action-text.ts";
import { BROWSER } from "../browser.ts";
import type { Level } from "../control/consent.ts";
import type { ControlView, PanelState, TabView } from "../protocol.ts";

/** What "What you should know" says (iteration 61). */
export const CONTROL_TEXT =
	"What AI apps read on a page goes through the relay to your AI app. tab-mcp asks you before steps that look risky; it cannot recognise every one.";

/** The same while "Never ask" is on (DEC-248). */
export const CONTROL_TEXT_NEVER_ASK =
	"What AI apps read on a page goes through the relay to your AI app. While Never ask (YOLO) is on, tab-mcp does not ask you before any step.";

/** Under each level, what it adds (the first: `toolsLine`). */
export const LEVEL_LINES = [
	"",
	"Its text and controls, and screenshots.",
	"tab-mcp asks you before every step.",
	"tab-mcp still asks before steps that look risky.",
] as const;

/**
 * What the page's tools are, under level 1. How many ask first is the tools
 * fold's line: said here too, it came and went with "Always allow all tools on
 * <host>", and what is under it jumped (owner, 2026-12-22).
 */
export function toolsLine(tab: TabView | undefined): string {
	if (tab?.webmcp === undefined)
		return "Its own WebMCP tools, if it offers any.";
	const tools = (tab.tools ?? []).filter(
		(t) => t.problem === undefined && t.offered,
	);
	if (tools.length === 0)
		return "This page offers no WebMCP tools. AI apps see only its address and title.";
	return `It offers ${tools.length} WebMCP ${tools.length === 1 ? "tool" : "tools"}.`;
}

/** Under Settings' list: a level in a few words. */
export const LEVEL_SHORT = [
	"tools",
	"reads",
	"clicks and types with your OK",
	"clicks and types on its own",
] as const;

/** Under Dock's line while an AI app works (iteration 61): what Stop does. */
export const DOCK_NOTE = "Stop also turns off browser control for this site.";
/** The same while "Never ask" is on (DEC-248). */
export const DOCK_NOTE_NEVER_ASK =
	"Stop also turns off Never ask, and browser control for this site.";

/** The group's legend. */
export const levelsLegend = (host: string) => `On ${host}, AI apps may`;

/** Before the browser's own prompt: what the access also does. */
export const promptLine = (host: string) =>
	`Above the first choice, ${BROWSER} asks you to give tab-mcp access to ${host}. AI apps can then also see this site's tabs without a click.`;

/** The browser was asked for the site's access and the user said no. */
export const declinedLine = (host: string) =>
	`${BROWSER} did not give tab-mcp access to ${host}, so AI apps still only use its tools.`;

/** Decision 1's warning, on a site that looks like a checkout or a bank. */
export const MONEY_LINE =
	"This looks like a shop's checkout or a bank. Your AI app could pay or transfer money here; tab-mcp asks first only where it recognises that.";

/** The same while "Never ask" is on (DEC-248). */
export const MONEY_LINE_NEVER_ASK =
	"This looks like a shop's checkout or a bank. Your AI app could pay or transfer money here, and tab-mcp does not ask: Never ask (YOLO) is on.";

/** Under the fourth level, chosen because "Never ask" is on. */
export const NEVER_ASK_LEVEL_LINE =
	"tab-mcp does not ask, also not before steps that look risky.";
/** Why no level can be chosen while "Never ask" is on, and what counts after it. */
export const heldLine = (level: Level): string =>
	`Set by Never ask (YOLO), which is on for every site. Once it is off, your own choice for this site counts again: “${LEVEL_NAMES[level - 1]}”.`;

/** Why the levels above the first cannot be chosen. */
export function blockedLine(blocked: NonNullable<ControlView["blocked"]>) {
	const why =
		blocked.kind === "app"
			? `it is ${blocked.name}'s own site.`
			: blocked.kind === "relay"
				? "it is the relay's site."
				: blocked.kind === "console"
					? "it is where API keys for AI apps are made."
					: blocked.kind === "sign-in"
						? "it is where you sign in to other apps."
						: "it is your password manager.";
	return `AI apps cannot read or control this site: ${why}`;
}

/** The access went away, so the site went back to the first level. */
export const lostLine = (host: string) =>
	`tab-mcp no longer has access to ${host}, so AI apps only use its tools there.`;

/** What the browser would not do when asked for the site's access. */
export const NOT_ASKED =
	"tab-mcp could not ask for access to this site. Try again.";

/** The heading of the list in Settings. */
export const SITES_HEADING = "Sites AI apps can do more on";
/** In Settings, under the organization's policy. */
export const POLICY_OFF = "Your organisation turned off browser control.";

export interface ControlElements {
	box: HTMLElement;
	legend: HTMLElement;
	/** The four radio buttons, level 1 first. */
	levels: HTMLInputElement[];
	/** The line under each level. */
	lines: HTMLElement[];
	text: HTMLElement;
	/** Why the levels are held while "Never ask" is on (DEC-248). */
	held: HTMLElement;
	blocked: HTMLElement;
	prompt: HTMLElement;
	money: HTMLElement;
	declined: HTMLElement;
	/** "What you should know", around `text` (iteration 61). */
	why?: HTMLDetailsElement;
	lost: HTMLElement;
	sites: HTMLElement;
	sitesList: HTMLElement;
	policy: HTMLElement;
}

export type ControlPermissions = Pick<
	typeof chrome.permissions,
	"request" | "remove"
>;

export type ControlCommand = {
	type: "set-control";
	origin: string;
	level: Level;
	requested?: boolean;
};

const hostOf = (origin: string) => {
	try {
		return new URL(origin).host;
	} catch {
		return origin;
	}
};

const setText = (element: HTMLElement, text: string) => {
	if (element.textContent !== text) element.textContent = text;
};

/** Settings' list: each site with its level and Remove (back to the first level). */
export function siteItems(
	document: Document,
	sites: readonly { origin: string; level: Level }[],
	remove: (origin: string) => void,
): HTMLElement[] {
	return sites.map(({ origin, level }) => {
		const host = hostOf(origin);
		const item = document.createElement("li");
		const name = document.createElement("span");
		name.className = "always-host";
		name.textContent = host;
		const what = document.createElement("span");
		what.className = "muted small";
		what.textContent = ` · ${LEVEL_SHORT[level - 1]}`;
		name.append(what);
		const button = document.createElement("button");
		button.type = "button";
		button.className = "quiet small";
		button.textContent = "Remove";
		button.dataset["origin"] = origin;
		button.setAttribute(
			"aria-label",
			`Remove ${host}: AI apps then only use its pages' tools`,
		);
		button.addEventListener("click", () => remove(origin));
		item.append(name, button);
		return item;
	});
}

/**
 * Wire the levels and the Settings list; returns what takes each state.
 * A choice is the group's state until the worker's state shows it (or the
 * browser declines), so it does not flicker back meanwhile.
 */
export function controlPanel(
	elements: ControlElements,
	send: (command: ControlCommand) => void,
	problem: (text: string) => void,
	permissions: ControlPermissions = chrome.permissions,
): { show(state: PanelState): void } {
	let view: ControlView | undefined;
	let tab: TabView | undefined;
	let sites: { origin: string; level: Level }[] = [];
	/** "Never ask" is on: every site's level is held. */
	let neverAsk = false;
	/** The user's choice, until the state shows it. */
	let wanted: { origin: string; level: Level } | undefined;
	/** The browser did not give the access for this site's choice. */
	let declinedFor: string | undefined;
	/**
	 * The sites whose access the browser is asking the user for now, each
	 * with the choice made last: a state that comes meanwhile may clear
	 * `wanted` (back at the first level, or another tab in front).
	 */
	const asking = new Map<string, Level>();
	let sitesShown = "";
	/** "What you should know" was opened or closed for this panel: from then on it is the user's. */
	let whySet = false;

	const render = () => {
		const v = view;
		elements.box.hidden = v === undefined;
		if (elements.why) elements.why.hidden = v === undefined;
		if (v === undefined) {
			// Outside the box, under the switch that holds the levels.
			elements.held.hidden = true;
			return;
		}
		// "Never ask" holds every level but a blocked site's, which it does not open.
		const held = neverAsk && v.blocked === undefined;
		const chosen = wanted?.origin === v.origin ? wanted.level : v.level;
		const level = held ? 4 : chosen;
		setText(elements.legend, levelsLegend(v.host));
		// Blocked: only the first, or back to it (a site put higher before it was blocked).
		const blocked = v.blocked !== undefined;
		for (const [index, input] of elements.levels.entries()) {
			const checked = index + 1 === level;
			input.checked = checked;
			input.closest("label")?.toggleAttribute("data-checked", checked);
			// `aria-disabled`, not `disabled`: it keeps its place in the
			// keyboard's order, so the reason can be heard.
			if (held || (blocked && index > 0))
				input.setAttribute("aria-disabled", "true");
			else input.removeAttribute("aria-disabled");
		}
		setText(elements.lines[0] as HTMLElement, toolsLine(tab));
		setText(
			elements.lines[3] as HTMLElement,
			held ? NEVER_ASK_LEVEL_LINE : LEVEL_LINES[3],
		);
		setText(elements.held, held ? heldLine(chosen) : "");
		elements.held.hidden = !held;
		setText(elements.text, neverAsk ? CONTROL_TEXT_NEVER_ASK : CONTROL_TEXT);
		setText(elements.money, neverAsk ? MONEY_LINE_NEVER_ASK : MONEY_LINE);
		setText(elements.blocked, v.blocked ? blockedLine(v.blocked) : "");
		elements.blocked.hidden = v.blocked === undefined;
		setText(elements.prompt, promptLine(v.host));
		elements.prompt.hidden = level > 1 || blocked || v.granted;
		elements.money.hidden = v.money !== true || blocked;
		setText(
			elements.declined,
			declinedFor === v.origin ? declinedLine(v.host) : "",
		);
		elements.declined.hidden = declinedFor !== v.origin;
		// Open in a panel opened with no site above the first level, else
		// closed (iteration 61). Never set again: it opened and closed by itself
		// under the user's click on a level, and what is under it jumped
		// (owner, 2026-12-22).
		if (elements.why && v !== undefined && !whySet) {
			whySet = true;
			elements.why.open = sites.length === 0;
		}
	};

	const choose = (input: HTMLInputElement, level: Level) => {
		const v = view;
		if (v === undefined) return;
		if (input.getAttribute("aria-disabled") === "true") {
			render();
			return;
		}
		const from = wanted?.origin === v.origin ? wanted.level : v.level;
		if (level === from) return;
		wanted = { origin: v.origin, level };
		declinedFor = undefined;
		render();
		// The browser's prompt is open: its answer sends the choice made by then.
		if (asking.has(v.origin)) {
			asking.set(v.origin, level);
			// An answer put the site higher meanwhile: down again at once.
			if (level === 1 && v.level > 1)
				send({ type: "set-control", origin: v.origin, level });
			return;
		}
		if (level === 1 || v.level > 1 || v.granted) {
			send({ type: "set-control", origin: v.origin, level });
			return;
		}
		asking.set(v.origin, level);
		const access = { origins: [`${v.origin}/*`] };
		// From the click or the key, before any await: the browser asks the user.
		permissions.request(access).then(
			(given) => {
				// The choice the user made meanwhile (the arrow keys go on).
				const now = asking.get(v.origin) ?? level;
				asking.delete(v.origin);
				if (given && now > 1) {
					send({
						type: "set-control",
						origin: v.origin,
						level: now,
						requested: true,
					});
					return;
				}
				if (wanted?.origin === v.origin) wanted = undefined;
				if (!given) declinedFor = v.origin;
				// Back at the first level, which needs no access: what the
				// prompt gave goes back, unless an answer put the site higher.
				else if (!sites.some((s) => s.origin === v.origin))
					permissions.remove(access).catch(() => false);
				render();
			},
			() => {
				asking.delete(v.origin);
				if (wanted?.origin === v.origin) wanted = undefined;
				problem(NOT_ASKED);
				render();
			},
		);
	};
	for (const [index, input] of elements.levels.entries()) {
		input.value = String(index + 1);
		input.addEventListener("change", () => {
			if (input.checked) choose(input, (index + 1) as Level);
		});
		const name = input.closest("label")?.querySelector(".level-name");
		if (name) name.textContent = LEVEL_NAMES[index] ?? "";
		const line = elements.lines[index];
		if (line && index > 0) line.textContent = LEVEL_LINES[index] ?? "";
	}
	setText(elements.policy, POLICY_OFF);

	return {
		show(state) {
			view = state.tab?.control;
			tab = state.tab;
			neverAsk = state.neverAsk === true;
			sites = state.controlSites ?? [];
			if (
				wanted !== undefined &&
				(view === undefined ||
					view.origin !== wanted.origin ||
					view.level === wanted.level)
			)
				wanted = undefined;
			if (view !== undefined && view.level > 1) declinedFor = undefined;
			const lost =
				view !== undefined && view.level === 1
					? state.controlLost?.includes(view.host)
					: false;
			setText(elements.lost, lost && view ? lostLine(view.host) : "");
			elements.lost.hidden = !lost;
			render();
			elements.policy.hidden = state.controlOff !== true;
			elements.sites.hidden = sites.length === 0;
			const json = JSON.stringify(sites);
			if (json !== sitesShown) {
				sitesShown = json;
				const focused = elements.sitesList.contains(
					elements.sitesList.ownerDocument.activeElement,
				);
				elements.sitesList.replaceChildren(
					...siteItems(elements.sitesList.ownerDocument, sites, (origin) =>
						send({ type: "set-control", origin, level: 1 }),
					),
				);
				if (focused) elements.sitesList.querySelector("button")?.focus();
			}
		},
	};
}
