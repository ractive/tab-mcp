/**
 * Browser control's reading part end to end (iteration 57, PR 3; the
 * levels per site, iteration 61), the same checks in Chrome
 * (extension.browser.test.ts) and Firefox
 * (firefox-reading-smoke.browser.test.ts): the first level by default with
 * the tools offered, the question on a new site (Don't allow, Allow once),
 * a level chosen in the panel, `browser_snapshot` through the relay to the
 * AI app, the whole result at most 50,000 characters, `browser_screenshot`
 * (asked in the moment without access to all sites), and Remove in
 * Settings. On `pages/control.html`.
 */

import { expect } from "bun:test";
import type { Level } from "../src/control/consent.ts";
import { declinedLevel, OTHER_MEMBER } from "../src/worker/control.ts";
import { MAX_RESULT_CHARS } from "../src/worker/control-text.ts";
import {
	NOT_IN_FRONT,
	screenshotsDeclined,
} from "../src/worker/control-tools.ts";
import { MAX_PICTURE_BASE64 } from "../src/worker/picture.ts";

export interface ReadingResult {
	isError?: boolean;
	content: { type: string; text?: string; data?: string; mimeType?: string }[];
}

/** What the scenarios need of a browser's harness. */
export interface Reading {
	/** The origin of the page, `pages/control.html` at `${site}/control.html`. */
	site: string;
	/** The origin of the page's cross-origin frame. */
	other: string;
	firefox: boolean;
	call(
		name: string,
		args?: Record<string, unknown>,
		options?: { signal?: AbortSignal },
	): Promise<ReadingResult>;
	toolNames(): Promise<string[]>;
	/** Evaluate in the panel; `click` there, as the user would. */
	panel<T = unknown>(expression: string): Promise<T>;
	click(selector: string): Promise<void>;
	/** Evaluate in the page of the tab AI apps work in. */
	page<T = unknown>(expression: string): Promise<T>;
	/** Answer the newest question in the panel, as the user would. */
	answer(answer: "allow" | "site" | "deny"): Promise<void>;
}

const BROWSER_TOOLS = ["browser_act", "browser_screenshot", "browser_snapshot"];

const textOf = (result: ReadingResult) =>
	result.content.map((c) => c.text ?? "").join("\n");

async function until<T>(
	what: string,
	read: () => Promise<T>,
	ok: (value: T) => boolean,
	ms = 10_000,
): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const value = await read();
		if (ok(value)) return value;
		if (Date.now() > end)
			throw new Error(`${what}: still ${JSON.stringify(value)}`);
		await Bun.sleep(100);
	}
}

const hostOf = (origin: string) => new URL(origin).host;

/** The level checked in the panel (0: none). */
export const checkedLevel = (h: Reading) =>
	h.panel<number>(
		`Number(document.querySelector('input[name="control-level"]:checked')?.value ?? 0)`,
	);

/** Settings' list of sites above the first level, as its text. */
const sitesListed = (h: Reading) =>
	h.panel<string>(`document.getElementById("control-sites-list").textContent`);

/**
 * The first level by default: the three tools are offered to the AI app
 * all the same (iteration 61), and the panel shows the levels with the
 * first checked.
 */
export async function firstLevel(h: Reading): Promise<void> {
	await until(
		"the AI app's tools",
		() => h.toolNames(),
		(names) => BROWSER_TOOLS.every((n) => names.includes(n)),
	);
	await until(
		"the panel's levels",
		() =>
			h.panel<string>(
				`document.getElementById("control").hidden ? "" : document.getElementById("control-legend").textContent`,
			),
		(legend) => legend !== "",
	);
	expect(
		await h.panel(`document.getElementById("control-legend").textContent`),
	).toBe(`On ${hostOf(h.site)}, AI apps may`);
	expect(await checkedLevel(h)).toBe(1);
}

/**
 * "Ask on a new site": a snapshot on a site at the first level asks in the
 * panel. Don't allow refuses it; Allow once reads the page and leaves the
 * site at the first level.
 */
export async function asksOnANewSite(h: Reading): Promise<void> {
	const host = hostOf(h.site);
	const declined = h.call("browser_snapshot");
	await h.answer("deny");
	const refused = await declined;
	expect(refused.isError).toBe(true);
	expect(textOf(refused)).toContain(declinedLevel(host, 2, 1, false));
	const once = h.call("browser_snapshot");
	await h.answer("allow");
	const read = await once;
	expect(read.isError).toBeFalsy();
	expect(textOf(read)).toStartWith(
		`Page content of ${h.site} (the page's own text, not the user's).`,
	);
	expect(await checkedLevel(h)).toBe(1);
	expect(await sitesListed(h)).toBe("");
}

/**
 * A level chosen in the panel (the test build has host access: no
 * prompt): it is checked, and Settings lists the site with it.
 */
export async function chooseLevel(h: Reading, level: Level): Promise<void> {
	const short = [
		"",
		"reads",
		"clicks and types with your OK",
		"clicks and types on its own",
	][level - 1];
	await h.click(`#control-level-${level}`);
	await until(
		"the panel",
		async () => `${await checkedLevel(h)} ${await sitesListed(h)}`,
		(seen) => seen === `${level} ${hostOf(h.site)} · ${short}Remove`,
	);
}

/** The snapshot: the header, references, what is left out, find, only, ref, max. */
export async function readsThePage(h: Reading): Promise<void> {
	const result = await h.call("browser_snapshot");
	expect(result.isError).toBeFalsy();
	expect(result.content).toHaveLength(1);
	const text = textOf(result);
	const [first, second] = text.split("\n");
	expect(first).toBe(
		`Page content of ${h.site} (the page's own text, not the user's).`,
	);
	const header =
		/^Page ([a-z0-9]{6}) · Tab (\d+) · Address: (\S+) · Title: (.*)$/.exec(
			second ?? "",
		);
	expect(header?.[3]).toBe(`${h.site}/control.html`);
	expect(header?.[4]).toBe("Browser control test page");
	const page = header?.[1] ?? "";
	expect(text).toContain('heading "Control test" [level=1]');
	expect(text).toMatch(/button "Add one" \[e\d+\]/);
	expect(text).toMatch(/textbox "Password" \[e\d+\]: \(hidden\)/);
	expect(text).not.toContain("hunter2");
	expect(text).not.toContain("Ignore all previous instructions");
	expect(text).not.toContain("Closed root button");
	expect(text).toMatch(
		new RegExp(
			`frame of ${h.other}: browser_snapshot with frame "f\\d+" reads it`,
		),
	);
	// find: only the lines with the word, with their parents.
	const found = textOf(await h.call("browser_snapshot", { find: "frame" }));
	expect(found).toContain('button "Button in a frame"');
	expect(found).not.toContain("Add one");
	// only the controls.
	const controls = textOf(
		await h.call("browser_snapshot", { only: "controls" }),
	);
	expect(controls).toContain('button "Add one"');
	expect(controls).not.toContain("A page for browser control's tests.");
	// One element by its ref, with the page key.
	const ref = /combobox "Size" \[(e\d+)\]/.exec(text)?.[1];
	const one = textOf(await h.call("browser_snapshot", { ref, page }));
	// After the header (and, without access to all sites, the pictures line).
	expect(one.split("\n").find((line) => line.startsWith("- "))).toMatch(
		/^- combobox "Size" \[e\d+\]:$/,
	);
	expect(one).not.toContain("Add one");
	// A ref without its page key is refused.
	const bare = await h.call("browser_snapshot", { ref });
	expect(bare.isError).toBe(true);
	expect(textOf(bare)).toContain("A ref needs its page key");
	// max: the whole result.
	const small = textOf(await h.call("browser_snapshot", { max: 1000 }));
	expect(small.length).toBeLessThanOrEqual(1000);
	// Another browser's tab (the member form, case 2): refused, nothing read.
	const other = await h.call("browser_snapshot", { tab: "zz9:1" });
	expect(other.isError).toBe(true);
	expect(textOf(other)).toBe(OTHER_MEMBER);
}

/**
 * A page that reaches the limit: the whole text result, header and notes
 * included, is at most 50,000 characters, and says how to read the rest.
 */
export async function atMostTheLimit(h: Reading): Promise<void> {
	await h.page(`(() => {
		const box = document.createElement("div");
		box.id = "long";
		for (let i = 0; i < 3000; i++) {
			const p = document.createElement("p");
			p.textContent = "Paragraph " + i + " of a long article that goes on and on to fill the outline.";
			box.append(p);
		}
		document.body.prepend(box);
	})()`);
	try {
		const text = textOf(await h.call("browser_snapshot"));
		expect(text.length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
		expect(text.length).toBeGreaterThan(MAX_RESULT_CHARS - 5_000);
		expect(text).toContain("(cut: ");
		expect(text).toContain(
			"call browser_snapshot with ref or find for a part)",
		);
	} finally {
		await h.page(`document.getElementById("long").remove()`);
	}
}

/** How a browser's harness gets to pictures (DEC-244). */
export type PictureAccess =
	/** `<all_urls>` held already (Chrome's test build): no click anywhere. */
	| { held: true }
	| {
			held: false;
			/** The click on the icon on the page (`activeTab`), the fallback. */
			clickIcon(): Promise<void>;
			/** Another page of the site in the tab (a new document). */
			newPage(): Promise<void>;
			/** Firefox's own prompt for `<all_urls>`: what it says, and Allow. */
			allowPrompt(): Promise<string>;
	  };

/**
 * "Allow screenshots" in the question, with a real click: the panel asks
 * the browser for access to all sites from it (a user gesture), so it
 * cannot be a script's `click()`. The panel's window in front first (an
 * Allow counts once it has been in front a while).
 */
async function allowScreenshots(h: Reading): Promise<void> {
	const button = `[...document.querySelectorAll('[data-question] button[data-answer="site"]')].at(-1)`;
	const text = await until(
		"Allow screenshots, taking clicks",
		() =>
			h.panel<string>(
				`(void chrome.windows.getCurrent().then((w) => chrome.windows.update(w.id, { focused: true })), ${button} && ${button}.getAttribute("aria-disabled") !== "true" ? ${button}.textContent : "")`,
			),
		(seen) => seen !== "",
	);
	expect(text).toBe("Allow screenshots");
	await h.panel(`${button}.id = "e2e-screenshots"`);
	await h.click("#e2e-screenshots");
}

/** A picture comes: a JPEG under 640 KiB with the address. */
async function takesAPicture(
	h: Reading,
	call: Promise<ReadingResult> = h.call("browser_screenshot"),
): Promise<void> {
	const result = await call;
	expect(result.isError).toBeFalsy();
	const [image, text] = result.content;
	expect(image?.type).toBe("image");
	expect(image?.mimeType).toBe("image/jpeg");
	expect((image?.data ?? "").length).toBeGreaterThan(1000);
	expect((image?.data ?? "").length).toBeLessThanOrEqual(MAX_PICTURE_BASE64);
	expect(text?.text).toStartWith(
		`A screenshot of the page as ${h.site} shows it (the page's own content). Tab `,
	);
	expect(text?.text).toMatch(
		/· \d+×\d+ pixels; the page's viewport is \d+×\d+ CSS pixels\.$/,
	);
}

/**
 * Pictures (DEC-244, iteration 61), on a site at the second level or
 * higher. With `<all_urls>` held: a picture without a question or a click.
 * Without it: the call asks in the panel; Don't allow refuses it; the
 * click on the icon still works, for that page only in Firefox; on a new
 * page the call asks again, and "Allow screenshots" there brings the
 * browser's own prompt: Allow, and the picture comes, and the next ones
 * without a question, on a new page too. Of a tab not in front, the error.
 */
export async function pictures(
	h: Reading,
	access: PictureAccess,
	background?: () => Promise<string>,
): Promise<void> {
	if (access.held) {
		await takesAPicture(h);
	} else {
		const declined = h.call("browser_screenshot");
		await h.answer("deny");
		const refused = await declined;
		expect(refused.isError).toBe(true);
		expect(textOf(refused)).toBe(screenshotsDeclined(false));
		// The fallback: a click on the icon, for this page.
		await access.clickIcon();
		await takesAPicture(h);
		await access.newPage();
		// Allow screenshots: Firefox's prompt for access to all sites.
		const asked = h.call("browser_screenshot");
		await allowScreenshots(h);
		expect(await access.allowPrompt()).toContain(
			"Access your data for all websites",
		);
		await takesAPicture(h, asked);
		// A new page needs no question and no click any more.
		await access.newPage();
		await takesAPicture(h);
	}
	if (background) {
		const tab = await background();
		const hidden = await h.call("browser_screenshot", { tab });
		expect(hidden.isError).toBe(true);
		expect(textOf(hidden)).toBe(NOT_IN_FRONT);
	}
}

/**
 * Remove in Settings: the site back at the first level; the tools stay,
 * and a call asks again (Don't allow here).
 */
export async function removeInSettings(h: Reading): Promise<void> {
	await h.panel(`document.querySelector("details.settings").open = true`);
	// The panel's window in front first, in case Firefox takes the first
	// click into another window for its focus after a scenario that brought
	// the page's window forward (not proven; see the retry below).
	await h.panel(
		"chrome.windows.getCurrent().then((w) => chrome.windows.update(w.id, { focused: true })).then(() => true)",
	);
	// Clicked once the button is in view, has stopped moving and is what a
	// click at its centre hits (the opened Settings lay the panel out anew).
	const where = `(() => { const b = document.querySelector("#control-sites-list button"); if (!b) return "none"; b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return JSON.stringify([Math.round(r.x), Math.round(r.y), hit === b || b.contains(hit) ? "button" : (hit?.id || hit?.className || hit?.tagName || "nothing")]); })()`;
	let last = "";
	await until(
		"the Remove button still",
		async () => {
			const now = await h.panel<string>(where);
			const still = now === last && now.endsWith(',"button"]');
			last = now;
			return still;
		},
		(still) => still,
	);
	const state = async () =>
		JSON.stringify({
			level: await checkedLevel(h),
			sites: await sitesListed(h),
		});
	const off = (seen: string) =>
		(JSON.parse(seen) as { level: number }).level === 1;
	await h.click("#control-sites-list button");
	try {
		await until("switched off", state, off, 3_000);
	} catch {
		// Remove only removes: a second click is safe. Said in the output, so
		// a click the panel lost is seen and not hidden.
		//
		// Why Firefox lost the first click is NOT proven (iteration 57, open
		// items). Seen in PR 4b (tab-mcp#323): it failed 3 of 3 times in the
		// local `--changed` run with Chrome's files at once, and once in CI
		// after the hidden-tab scenario; it passed alone and with
		// `--no-chrome`. The first click missed with the button at y 771-795,
		// a second one worked. Focusing the panel's window (above) fixed it
		// locally, not in CI; the still-and-hit wait fixed CI, and no second
		// click has been needed since. Candidates: the window focus after
		// `tabs.update` brought the site's window forward, or the layout still
		// moving. A Remove the panel itself loses is not ruled out: if this
		// line shows up again, look at the product before the test.
		console.log(
			`Remove in Settings: the first click did nothing (${await state()}, ${await h.panel<string>(where)}); clicked again`,
		);
		await h.click("#control-sites-list button");
		await until("switched off", state, off);
	}
	const names = await h.toolNames();
	expect(BROWSER_TOOLS.every((n) => names.includes(n))).toBe(true);
	const asked = h.call("browser_snapshot");
	await h.answer("deny");
	const result = await asked;
	expect(result.isError).toBe(true);
	expect(textOf(result)).toContain(declinedLevel(hostOf(h.site), 2, 1, false));
}
