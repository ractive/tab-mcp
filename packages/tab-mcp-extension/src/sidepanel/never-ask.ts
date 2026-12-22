/**
 * "Never ask (YOLO)" in the panel (iteration 61, DEC-248): the switch in
 * Settings, the warning it opens, and the strip under the bar while it is
 * on. The switch itself turns nothing on: a click opens the warning, whose
 * "Turn on" takes no click for its first 3 s and then asks the browser for
 * the access to all sites, from that click (the user's gesture the request
 * needs). The worker turns it on, and checks the access itself; the panel
 * shows what the worker's state says. Turning it off is one click, here
 * and in the strip.
 */

import { BROWSER } from "../browser.ts";
import type { PanelState } from "../protocol.ts";
import { EVERYWHERE } from "../tabs.ts";
import { isUnavailable, setAvailable } from "./question.ts";

/** How long "Turn on" takes no click, with the warning in sight; the same in every build. */
export const NEVER_ASK_WAIT_MS = 3_000;

/** After "Turn on", or the page around it, moved: no click for this long. */
const MOVED_WAIT_MS = 750;

/** Under "Turn on": while it waits, and once it takes clicks (read out). */
export const WAIT_LINE =
	"“Turn on” works after 3 seconds, so that you can read this first.";
export const READY_LINE = "“Turn on” works now.";

export const NEVER_ASK_TITLE = "Never ask is on";
export const NEVER_ASK_LINE =
	"AI apps may do anything on every site, without asking.";

/** Why the switch cannot be turned on now. */
export const NEEDS_AI_ACCESS = "Turn on AI access first.";
export const NOT_BY_POLICY =
	"Not available: your organisation turned off browser control.";

/** The browser was asked for the access to all sites and the user said no. */
export const NEVER_ASK_DECLINED = `${BROWSER} did not give tab-mcp access to all sites, so Never ask stays off.`;
/** The browser would not even ask. */
export const NEVER_ASK_NOT_ASKED =
	"tab-mcp could not ask for access to all sites, so Never ask stays off. Try again.";

/** What the warning says of the browser's own question, which comes next. */
export const accessNote = (held: boolean): string =>
	held
		? "tab-mcp has access to all sites already, so your click turns it on at once."
		: `It needs access to all sites. ${BROWSER} asks you for it next. That access stays until you remove it in Settings.`;

/** Why it cannot be turned on, if it cannot. */
export function neverAskWhy(
	s: Pick<PanelState, "status" | "controlOff">,
): string | undefined {
	if (s.controlOff === true) return NOT_BY_POLICY;
	return s.status === "off" ? NEEDS_AI_ACCESS : undefined;
}

export interface NeverAskElements {
	/** Under the bar: always there, so that its status is read out. */
	strip: HTMLElement;
	/** In the strip's status: what is on, and what that means. */
	stripTitle: HTMLElement;
	stripLine: HTMLElement;
	off: HTMLElement;
	toggle: HTMLInputElement;
	why: HTMLElement;
	warning: HTMLElement;
	access: HTMLElement;
	turnOn: HTMLElement;
	/** Under it, a status: `WAIT_LINE`, then `READY_LINE`. */
	wait: HTMLElement;
	cancel: HTMLElement;
	declined: HTMLElement;
	/** Settings, around the switch: closed, the warning closes. */
	fold: HTMLDetailsElement;
}

export interface NeverAskOptions {
	/** The panel ignores clicks now (a dialog just closed). */
	quiet(): boolean;
	problem(text: string): void;
	/** The strip's button went with the focus on it: where the focus goes. */
	keepFocus(): void;
	permissions?: Pick<typeof chrome.permissions, "request" | "remove">;
}

const setText = (element: HTMLElement, text: string) => {
	if (element.textContent !== text) element.textContent = text;
};

export function neverAskPanel(
	el: NeverAskElements,
	send: (command: { type: "never-ask"; on: boolean }) => void,
	options: NeverAskOptions,
) {
	const permissions = options.permissions ?? chrome.permissions;
	let state: PanelState | undefined;
	/** Since when the warning has been open and nothing covered it. */
	let openSince: number | undefined;
	/** The browser's question is open for this opening of the warning. */
	let asking = false;
	/** Where "Turn on" was at the last look, and since when. */
	let place = "";
	let restSince = 0;
	/** "Turn off" was clicked, and no state has said yet that it is off. */
	let offWanted = false;
	/** Counts the warning's closings: an answer for one that was closed turns nothing on. */
	let closed = 0;

	const render = () => {
		const on = state?.neverAsk === true;
		const why = state === undefined || on ? undefined : neverAskWhy(state);
		el.toggle.checked = on;
		el.toggle.setAttribute("aria-checked", String(on));
		setAvailable(el.toggle, why === undefined);
		setText(el.why, why ?? "");
		el.why.hidden = why === undefined;
		const open = openSince !== undefined;
		el.warning.hidden = !open;
		if (open) setText(el.access, accessNote(state?.pictures === true));
	};

	const look = (now: number) => {
		const { x, y } = el.turnOn.getBoundingClientRect();
		const at = `${Math.round(x)},${Math.round(y)}`;
		if (at === place) return;
		place = at;
		restSince = now;
	};

	const close = (focus: boolean) => {
		if (openSince === undefined) return;
		openSince = undefined;
		asking = false;
		closed++;
		render();
		if (focus) el.toggle.focus();
	};

	/** Off: never kept waiting, and said again until the worker's state says so (a port that just went takes no message). */
	const turnOff = () => {
		offWanted = true;
		send({ type: "never-ask", on: false });
	};

	const decline = (text: string) => {
		setText(el.declined, text);
		el.declined.hidden = text === "";
	};

	el.toggle.addEventListener("click", (event) => {
		if (state?.neverAsk === true) {
			// Off is one click; the state follows.
			turnOff();
			return;
		}
		// Off it stays, whatever the click: only the warning can turn it on.
		event.preventDefault();
		if (isUnavailable(el.toggle) || options.quiet()) return;
		decline("");
		if (openSince !== undefined) {
			close(false);
			return;
		}
		openSince = Date.now();
		setAvailable(el.turnOn, false);
		setText(el.wait, WAIT_LINE);
		render();
		el.warning.focus();
		el.warning.scrollIntoView?.({ block: "nearest" });
		look(openSince);
	});

	el.cancel.addEventListener("click", () => close(true));
	el.warning.addEventListener("keydown", (event) => {
		if (event.key !== "Escape") return;
		event.preventDefault();
		close(true);
	});
	el.fold.addEventListener("toggle", () => {
		if (!el.fold.open) close(false);
	});

	el.turnOn.addEventListener("click", () => {
		if (
			openSince === undefined ||
			asking ||
			isUnavailable(el.turnOn) ||
			options.quiet() ||
			state === undefined ||
			state.neverAsk === true ||
			neverAskWhy(state) !== undefined
		)
			return;
		asking = true;
		const opening = closed;
		const held = state.pictures === true;
		// From the click, before any await: the browser asks the user.
		permissions.request(EVERYWHERE).then(
			(given) => {
				if (closed !== opening) {
					// Cancelled while the browser asked: nothing goes on, and an
					// access given only for this goes back.
					if (given && !held) permissions.remove(EVERYWHERE).catch(() => false);
					return;
				}
				if (given) send({ type: "never-ask", on: true });
				else decline(NEVER_ASK_DECLINED);
				close(true);
			},
			() => {
				if (closed !== opening) return;
				options.problem(NEVER_ASK_NOT_ASKED);
				close(true);
			},
		);
	});

	el.off.addEventListener("click", turnOff);

	return {
		show(next: PanelState): void {
			const was = state?.neverAsk === true;
			state = next;
			const on = next.neverAsk === true;
			if (!on) offWanted = false;
			else if (offWanted) send({ type: "never-ask", on: false });
			// On (from another window's panel too), or not possible any more.
			if (on || neverAskWhy(next) !== undefined)
				close(el.warning.contains(el.warning.ownerDocument.activeElement));
			if (on) decline("");
			const focused = el.off.ownerDocument.activeElement === el.off;
			el.strip.toggleAttribute("data-on", on);
			el.off.hidden = !on;
			setText(el.stripTitle, on ? NEVER_ASK_TITLE : "");
			setText(el.stripLine, on ? NEVER_ASK_LINE : "");
			if (was && !on && focused) options.keepFocus();
			render();
		},
		/**
		 * "Turn on" waits until the warning has been in sight, with the panel
		 * visible and focused (`focusedSince`) and no question over it
		 * (`covered`), for `NEVER_ASK_WAIT_MS`; leaving starts the wait again.
		 * After it moved (a scroll, something above it that grew), a moment
		 * more, as for every button that allows something: a click meant for
		 * what was there before is none.
		 */
		arm(now: number, focusedSince: number | undefined, covered: boolean): void {
			if (openSince === undefined) return;
			if (covered) openSince = now;
			look(now);
			const read =
				focusedSince !== undefined &&
				now - Math.max(openSince, focusedSince) >= NEVER_ASK_WAIT_MS;
			setAvailable(el.turnOn, read && now - restSince >= MOVED_WAIT_MS);
			setText(el.wait, read ? READY_LINE : WAIT_LINE);
		},
		/** The warning is open: `arm` is to be called. */
		get open(): boolean {
			return openSince !== undefined;
		},
	};
}
