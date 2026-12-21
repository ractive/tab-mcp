/**
 * Browser control in the panel (iteration 57, "The panel"): in the tab part,
 * for an http(s) tab, a switch per site, off by default.
 * Switching on asks the browser for the site's access first (the click is
 * the gesture `permissions.request` needs), unless the extension has it
 * already; then "Ask before every action" and, until screenshots work, "Allow
 * screenshots", which asks for access to all sites (`<all_urls>`, DEC-244).
 * In Settings, "Sites AI apps can control", each with Remove.
 */

import { BROWSER } from "../browser.ts";
import type { ControlView, PanelState } from "../protocol.ts";
import { EVERYWHERE } from "../tabs.ts";

/** What the section says under its heading. */
export const CONTROL_TEXT =
	"Let AI apps read this site's pages, take screenshots of them, click, type and scroll. What they read goes through the relay to your AI app. tab-mcp asks you before actions that look risky. It cannot recognise all of them.";

/**
 * Shown while the site is on and pictures do not work yet (DEC-244): the
 * browser lets an extension take pictures only with access to all sites.
 */
export const PICTURE_HINT = `To take screenshots of pages, tab-mcp needs access to all sites. ${BROWSER} asks you first.`;

/** The button under `PICTURE_HINT`. */
export const PICTURE_BUTTON = "Allow screenshots";

/** After the first site was switched on. */
export const NEW_TOOLS =
	"Some AI apps see the new tools only in a new conversation.";

/** Under the dock's line while an AI app works (iteration 61): what Stop does. */
export const DOCK_NOTE = "Stop also turns off browser control for this site.";

/** The switch's label. */
export const switchLabel = (host: string) => `Let AI apps control ${host}`;

/** Before the browser's own prompt: what the access also does. */
export const promptLine = (host: string) =>
	`${BROWSER} asks you to give tab-mcp access to ${host}. AI apps can then also see this site's tabs without a click.`;

/** Decision 1's warning, on a site that looks like a checkout or a bank. */
export const MONEY_LINE =
	"This looks like a shop's checkout or a bank. Your AI app could pay or transfer money here; tab-mcp asks first only where it recognises that.";

/** Why the switch is off and cannot be turned on. */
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
	return `AI apps cannot control this site: ${why}`;
}

/** The access went away, so browser control went off there. */
export const lostLine = (host: string) =>
	`tab-mcp no longer has access to ${host}, so browser control is off there.`;

/** What the browser would not do when asked for the site's access. */
export const NOT_ASKED =
	"tab-mcp could not ask for access to this site. Try again.";

/** What the browser would not do when asked for access to all sites for pictures. */
export const NOT_ASKED_PICTURES =
	"tab-mcp could not ask for access to all sites. Try again.";

/** The heading of the list in Settings. */
export const SITES_HEADING = "Sites AI apps can control";
/** In Settings, under the organization's policy. */
export const POLICY_OFF = "Your organisation turned off browser control.";

export interface ControlElements {
	box: HTMLElement;
	toggle: HTMLInputElement;
	label: HTMLElement;
	text: HTMLElement;
	blocked: HTMLElement;
	prompt: HTMLElement;
	money: HTMLElement;
	on: HTMLElement;
	every: HTMLInputElement;
	/** `PICTURE_HINT` and `PICTURE_BUTTON`, together. */
	picture: HTMLElement;
	pictureText: HTMLElement;
	pictureButton: HTMLButtonElement;
	note: HTMLElement;
	/** "What does this allow?", around `text` (iteration 61). */
	why?: HTMLDetailsElement;
	lost: HTMLElement;
	sites: HTMLElement;
	sitesList: HTMLElement;
	policy: HTMLElement;
}

export type ControlPermissions = Pick<typeof chrome.permissions, "request">;

export type ControlCommand =
	| { type: "set-control"; origin: string; on: boolean; requested?: boolean }
	| { type: "set-control-ask"; origin: string; ask: "risky" | "every" };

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

/** Settings' list: each site with Remove. */
export function siteItems(
	document: Document,
	origins: readonly string[],
	remove: (origin: string) => void,
): HTMLElement[] {
	return origins.map((origin) => {
		const host = hostOf(origin);
		const item = document.createElement("li");
		const name = document.createElement("span");
		name.className = "always-host";
		name.textContent = host;
		const button = document.createElement("button");
		button.type = "button";
		button.className = "quiet small";
		button.textContent = "Remove";
		button.dataset["origin"] = origin;
		button.setAttribute(
			"aria-label",
			`Remove ${host}: AI apps can no longer control it`,
		);
		button.addEventListener("click", () => remove(origin));
		item.append(name, button);
		return item;
	});
}

/**
 * Wire the section and the Settings list; returns what takes each state.
 * A click is the switch's state until the worker's state shows it (or the
 * browser declines), so it does not flicker back meanwhile.
 */
export function controlPanel(
	elements: ControlElements,
	send: (command: ControlCommand) => void,
	problem: (text: string) => void,
	permissions: ControlPermissions = chrome.permissions,
): { show(state: PanelState): void } {
	let view: ControlView | undefined;
	/** `<all_urls>` is granted: no "Allow pictures". */
	let pictures = false;
	let sites: string[] = [];
	/** The user's click, until the state shows it: the origin and on or off. */
	let wanted: { origin: string; on: boolean } | undefined;
	/** The first site was switched on in this panel: the note about new tools. */
	let first = false;
	let sitesShown = "";
	/** Whether any site was on when "What does this allow?" was last set. */
	let whyFor: boolean | undefined;

	const render = () => {
		const v = view;
		elements.box.hidden = v === undefined;
		if (v === undefined) return;
		const on = wanted?.origin === v.origin ? wanted.on : v.on;
		setText(elements.label, switchLabel(v.host));
		elements.toggle.checked = on;
		elements.toggle.setAttribute("aria-checked", String(on));
		const blocked = v.blocked !== undefined && !v.on;
		// `aria-disabled`, not `disabled`: it keeps its place in the keyboard's
		// order, so the reason can be heard.
		if (blocked) elements.toggle.setAttribute("aria-disabled", "true");
		else elements.toggle.removeAttribute("aria-disabled");
		setText(elements.blocked, v.blocked ? blockedLine(v.blocked) : "");
		// Also while on (switched on before the site was blocked): every call
		// is refused, and the line says why; the switch can still go off.
		elements.blocked.hidden = v.blocked === undefined;
		setText(elements.prompt, promptLine(v.host));
		elements.prompt.hidden = on || blocked || v.granted;
		elements.money.hidden = v.money !== true || blocked;
		elements.on.hidden = !on;
		elements.picture.hidden = pictures;
		elements.every.checked = v.ask === "every";
		elements.every.setAttribute("aria-checked", String(v.ask === "every"));
		elements.note.hidden = !(first && on);
		// Open until the first site is on, closed from then on (iteration
		// 61); the user's own click on it counts until the next site.
		const anyOn = sites.length > 0;
		if (elements.why && anyOn !== whyFor) {
			whyFor = anyOn;
			elements.why.open = !anyOn;
		}
	};

	elements.toggle.addEventListener("click", () => {
		const v = view;
		if (v === undefined) return;
		if (elements.toggle.getAttribute("aria-disabled") === "true") {
			render();
			return;
		}
		const on = elements.toggle.checked;
		wanted = { origin: v.origin, on };
		render();
		if (!on) {
			send({ type: "set-control", origin: v.origin, on: false });
			return;
		}
		const firstSite = sites.length === 0;
		const turnOn = (requested: boolean) => {
			first ||= firstSite;
			send({
				type: "set-control",
				origin: v.origin,
				on: true,
				...(requested ? { requested: true } : {}),
			});
			render();
		};
		if (v.granted) {
			turnOn(false);
			return;
		}
		// From the click, before any await: the browser asks the user.
		permissions.request({ origins: [`${v.origin}/*`] }).then(
			(given) => {
				if (given) turnOn(true);
				else {
					wanted = undefined;
					render();
				}
			},
			() => {
				wanted = undefined;
				problem(NOT_ASKED);
				render();
			},
		);
	});
	elements.pictureButton.addEventListener("click", () => {
		// From the click, before any await: the browser asks the user. The
		// worker hears of the change, and the state hides the button.
		permissions.request(EVERYWHERE).then(
			() => {},
			() => problem(NOT_ASKED_PICTURES),
		);
	});
	elements.every.addEventListener("change", () => {
		if (view === undefined) return;
		send({
			type: "set-control-ask",
			origin: view.origin,
			ask: elements.every.checked ? "every" : "risky",
		});
	});
	setText(elements.text, CONTROL_TEXT);
	setText(elements.pictureText, PICTURE_HINT);
	setText(elements.pictureButton, PICTURE_BUTTON);
	setText(elements.note, NEW_TOOLS);
	setText(elements.money, MONEY_LINE);
	setText(elements.policy, POLICY_OFF);

	return {
		show(state) {
			view = state.tab?.control;
			pictures = state.pictures === true;
			sites = state.controlSites ?? [];
			if (
				wanted !== undefined &&
				(view === undefined ||
					view.origin !== wanted.origin ||
					view.on === wanted.on)
			)
				wanted = undefined;
			const lost =
				view !== undefined && !view.on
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
						send({ type: "set-control", origin, on: false }),
					),
				);
				if (focused) elements.sitesList.querySelector("button")?.focus();
			}
		},
	};
}
