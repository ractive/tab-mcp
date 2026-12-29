/**
 * "Never ask (YOLO)" end to end (iteration 61, PR 3, DEC-248), the same
 * checks in Chrome (extension.browser.test.ts) and Firefox
 * (firefox-reading-smoke.browser.test.ts): turned on through the warning in
 * Settings (its 3 s, and Firefox's own question for the access to all
 * sites), a site at the first level acted on without a question, a password
 * field refused all the same, still on after the worker started again in
 * the same session, off after Stop in the page's frame, off after AI access
 * went off. On `pages/control.html`, its site at the first level. (A browser
 * restart is each browser's own test.)
 */

import { expect } from "bun:test";
import { declinedLevel } from "../src/worker/control.ts";
import { NEVER_ASK_NOW } from "../src/worker/never-ask.ts";
import {
	type Acting,
	refOf,
	snapshot,
	state,
	stopInTheFrame,
	textOf,
	until,
} from "./acting.ts";
import { checkedLevel } from "./reading.ts";

/** What the scenarios need beyond acting's harness. */
export interface NeverAsking extends Acting {
	/** The panel visible, in front and focused, as "Turn on" wants it. */
	focusPanel(): Promise<void>;
	/** The browser's own question for the access to all sites: what it says, and Allow; undefined: held already. */
	allowPrompt?: () => Promise<string>;
	/** The worker stopped by the browser and started again, in the same session. */
	restartWorker(): Promise<void>;
}

const badge = (h: Pick<NeverAsking, "panel">) =>
	h.panel<string>("chrome.action.getBadgeText({})");

/** Whether the panel shows it on, or off everywhere it shows it. */
export async function shows(
	h: Pick<NeverAsking, "panel">,
	on: boolean,
): Promise<void> {
	await until(
		`Never ask ${on ? "on" : "off"} in the panel`,
		() =>
			h.panel<string>(
				`JSON.stringify([document.getElementById("never-ask-on").textContent, document.getElementById("never-ask-off").hidden, document.getElementById("never-ask-switch").checked, document.getElementById("never-ask-switch").getAttribute("aria-checked")])`,
			),
		(seen) =>
			seen ===
			JSON.stringify(
				on
					? ["Never ask (YOLO) is on", false, true, "true"]
					: ["", true, false, "false"],
			),
	);
}

/**
 * A real click on the panel's `selector` once it can land: its fold open,
 * the panel past the moment it ignores clicks after a question closed, the
 * element at rest and on top at its centre.
 */
async function clickAtRest(
	h: Pick<NeverAsking, "panel" | "click" | "focusPanel">,
	selector: string,
): Promise<void> {
	await h.focusPanel();
	let last = "";
	await until(
		`${selector} at rest`,
		async () => {
			const now = await h.panel<string>(
				`(() => { const e = document.querySelector(${JSON.stringify(selector)}); for (let d = e.closest("details:not([open])"); d; d = d.parentElement?.closest("details:not([open])") ?? null) d.open = true; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return JSON.stringify([Math.round(r.x), Math.round(r.y), document.body.hasAttribute("data-quiet") ? "quiet" : hit === e || e.contains(hit) || hit?.contains(e) ? "ready" : hit?.id || hit?.tagName || "nothing"]); })()`,
			);
			const still = now === last && now.endsWith(',"ready"]');
			last = now;
			return still ? "" : now;
		},
		(where) => where === "",
	);
	await h.click(selector);
}

/**
 * On, through the warning: the switch alone turns nothing on, "Turn on"
 * takes no click for its first 3 s, then a real click there asks the
 * browser for the access to all sites (`permissions.request` needs the
 * user's gesture), and it is on.
 */
export async function turnsOn(
	h: Pick<NeverAsking, "panel" | "click" | "focusPanel" | "allowPrompt">,
): Promise<void> {
	await clickAtRest(h, "#never-ask-switch");
	const opened = Date.now();
	await until(
		"the warning",
		() =>
			h.panel<boolean>(`!document.getElementById("never-ask-warning").hidden`),
		(open) => open,
	);
	const waits = () =>
		h.panel<boolean>(
			`document.getElementById("never-ask-turn-on").getAttribute("aria-disabled") === "true"`,
		);
	expect(await waits()).toBe(true);
	await h.click("#never-ask-turn-on");
	expect(
		await h.panel<boolean>(
			`!document.getElementById("never-ask-warning").hidden`,
		),
	).toBe(true);
	await shows(h, false);
	await until(
		"“Turn on” taking clicks",
		async () => {
			await h.focusPanel();
			return waits();
		},
		(waiting) => !waiting,
	);
	// By the panel's own clock from the click on; a little less here.
	expect(Date.now() - opened).toBeGreaterThan(2_500);
	await shows(h, false);
	// Scrolled to its place it waits a moment more: a click it takes, at rest.
	await until(
		"“Turn on” at rest and taking clicks",
		async () => {
			await h.focusPanel();
			await h.panel(
				`document.getElementById("never-ask-turn-on").scrollIntoView({ block: "center" })`,
			);
			await Bun.sleep(200);
			return waits();
		},
		(waiting) => !waiting,
	);
	await clickAtRest(h, "#never-ask-turn-on");
	if (h.allowPrompt) {
		expect(await h.allowPrompt()).toContain(
			"Access your data for all websites",
		);
	}
	await shows(h, true);
	expect(await badge(h)).toBe("YOLO");
}

/**
 * The site at the first level: read, and a risky step done, with no
 * question; the levels shown as held, the site's own not changed. A
 * password field is refused.
 */
export async function actsWithoutAsking(h: NeverAsking): Promise<void> {
	// Every question the panel shows from now on, answered by nobody.
	await h.panel(`(() => {
		window.e2eAsked = 0;
		window.e2eWatch = new MutationObserver(() => { if (document.querySelector("[data-question]")) window.e2eAsked++; });
		window.e2eWatch.observe(document.body, { childList: true, subtree: true });
	})()`);
	try {
		const { page, text } = await snapshot(h);
		// The AI app is told, where it reads the page (DEC-254).
		expect(text).toContain(NEVER_ASK_NOW);
		const before = (await state(h)).orders;
		const done = await h.call("browser_act", {
			page,
			steps: [{ click: refOf(text, "Place order") }],
		});
		expect(done.isError, textOf(done)).toBeFalsy();
		expect((await state(h)).orders).toBe(before + 1);
		const secret = await h.call("browser_act", {
			page,
			steps: [{ type: refOf(text, "Password"), text: "x" }],
		});
		// The engine refuses the step, as at every level.
		expect(textOf(secret)).toContain("Done: 0 of 1 step.");
		expect(textOf(secret)).toContain(
			"The user must type into this field themselves.",
		);
		expect(await h.page<string>(`document.getElementById("pw").value`)).toBe(
			"hunter2",
		);
		expect(await h.panel<number>("window.e2eAsked")).toBe(0);
	} finally {
		await h.panel("window.e2eWatch.disconnect()");
	}
	expect(
		await h.panel<string>(
			`[1, 2, 3, 4].map((n) => document.getElementById("control-level-" + n).getAttribute("aria-disabled")).join(" ")`,
		),
	).toBe("true true true true");
	expect(
		await h.panel<string>(
			`document.getElementById("control-held").textContent`,
		),
	).toContain("Never ask");
	expect(
		await h.panel<string>(
			`document.getElementById("control-sites-list").textContent`,
		),
	).toBe("");
}

/** The browser stopped the worker, idle, and started it again: still on, and it acts. */
export async function outlivesTheWorker(h: NeverAsking): Promise<void> {
	await h.restartWorker();
	await shows(h, true);
	await until(
		"a snapshot without a question after the restart",
		() => h.call("browser_snapshot"),
		(result) => !result.isError,
		15_000,
	);
}

/** Off, and the site at the first level: a call asks again. */
async function asksAgain(h: NeverAsking): Promise<void> {
	await shows(h, false);
	expect(await badge(h)).not.toBe("YOLO");
	expect(await checkedLevel(h)).toBe(1);
	const asked = h.call("browser_snapshot");
	await h.answer("deny");
	const after = await asked;
	expect(after.isError).toBe(true);
	expect(textOf(after)).toContain(
		declinedLevel(new URL(h.site).host, 2, 1, false),
	);
}

/** Stop in the page's frame, a real click, while a call waits: off. */
export async function offAfterStop(h: NeverAsking): Promise<void> {
	await stopInTheFrame(h);
	await asksAgain(h);
}

/** AI access off with its switch: off at once, and still off once AI access is on again. */
export async function offAfterAiAccess(h: NeverAsking): Promise<void> {
	const access = async (on: boolean) => {
		await clickAtRest(h, "#ai-switch");
		await until(
			`AI access ${on ? "on" : "off"}`,
			() => h.panel<string>(`document.getElementById("state").dataset.state`),
			(seen) => seen === (on ? "on" : "off"),
			15_000,
		);
	};
	await access(false);
	await shows(h, false);
	// Not to be turned on while it is off, and the panel says why.
	expect(
		await h.panel<string>(
			`JSON.stringify([document.getElementById("never-ask-switch").getAttribute("aria-disabled"), document.getElementById("never-ask-why").textContent])`,
		),
	).toBe(JSON.stringify(["true", "Turn on AI access first."]));
	await access(true);
	await asksAgain(h);
}
