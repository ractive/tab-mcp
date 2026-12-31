/**
 * The engine's suite in a real page (finding 9 of iteration 59), the same
 * cases in Chrome (engine.browser.test.ts) and Firefox
 * (firefox-engine-smoke.browser.test.ts), on the harness engine-page.ts:
 * what needs layout, shadow roots, frames, the browser's focus or a real
 * click. What happy-dom can say is in the `control-*.test.ts` files; what
 * needs the worker, the relay or the panel in the tool-level scenarios
 * (acting.ts, reading.ts, never-asking.ts).
 */

import { expect, test } from "bun:test";
import type { Step } from "../src/control/protocol.ts";
import { checkBoxes } from "./checkboxes.ts";
import { components } from "./components.ts";
import { dogfood } from "./dogfood.ts";
import { editors } from "./editors.ts";
import { compareScript, type EnginePage, refOf } from "./engine-page.ts";
import { keysAfterTab, pressFocus, tabOrder } from "./focus.ts";
import {
	longListIsNoted,
	pointing,
	pointsAfterScrolling,
	pointsWhereNothingMoved,
	stickyUnderHeader,
} from "./pointing.ts";
import type { Compared } from "./same-as-before.ts";
import { timesheet } from "./timesheet.ts";

/** The pages the quick ways are compared on: components, shadow roots, frames, hover, boxes, editors. */
const COMPARED = [
	"checkboxes",
	"checkout",
	"components",
	"control",
	"dogfood",
	"editor",
	"focus",
	"grid",
	"hover",
	"pointer",
	"risk",
	"slider",
	"timesheet",
	"workbook",
];

interface ControlState {
	count: number;
	names: string[];
	size: string;
	searches: number;
	orders: number;
	widget: number;
	slotted: number;
	covered: number;
	sent: string[];
	locked: number;
}

const state = (h: EnginePage) => h.page<ControlState>("window.controlState");

/** The suite; `h` gives the page once the browser runs. */
export function engineCases(h: () => EnginePage): void {
	editors(h);
	components(h);
	timesheet(h);

	test("the snapshot: visible elements with references; hidden text, the password and the closed root left out; frames", async () => {
		const p = await h().open("control.html");
		const shot = await p.snapshot();
		const text = shot.outline;
		expect(shot.url).toBe(`${p.site}/control.html`);
		expect(text).toContain('heading "Control test" [level=1]');
		expect(text).toMatch(/button "Add one" \[e\d+\]/);
		expect(text).toMatch(/textbox "Password" \[e\d+\]: \(hidden\)/);
		expect(text).not.toContain("hunter2");
		expect(text).toContain('button "Widget button"');
		// A slotted label is visible text: no (label) mark.
		expect(text).toContain('button "Slotted save"');
		expect(text).not.toContain("Closed root button");
		expect(text).not.toContain("Ignore all previous instructions");
		expect(text).toContain('frame "Same frame"');
		expect(text).toContain('button "Button in a frame"');
		expect(text).toContain(
			`frame of ${p.other}: browser_snapshot with frame "f`,
		);
		// The button far down is visible content too (not in the viewport, but shown).
		expect(text).toContain('button "At the bottom"');
	});

	test("the quick names and lookups agree with the library's and the whole outline's, on the test pages", async () => {
		const script = await compareScript();
		let quick = 0;
		let all = 0;
		let found = 0;
		for (const name of COMPARED) {
			const p = await h().open(`${name}.html`);
			const compared = await p.world<Compared>(
				`(() => { ${script}\n; return globalThis.compareNames(document); })()`,
			);
			expect({ name, different: compared.different }).toEqual({
				name,
				different: [],
			});
			quick += compared.quick;
			all += compared.all;
			found += compared.found;
		}
		expect(quick / all).toBeGreaterThan(0.5);
		expect(found).toBeGreaterThan(50);
	});

	test("find, only the controls, and one element by its ref with the page key", async () => {
		const p = await h().open("control.html");
		const found = await p.snapshot({ find: "frame" });
		expect(found.matches).toBe(2);
		expect(found.outline).toContain('frame "Same frame"');
		expect(found.outline).toContain('  - button "Button in a frame"');
		expect(found.outline).not.toContain("Add one");
		const controls = (await p.snapshot({ only: "controls" })).outline;
		expect(controls).toContain('button "Add one"');
		expect(controls).not.toContain("A page for browser control's tests.");
		const text = (await p.snapshot()).outline;
		const one = await p.snapshot({ ref: refOf(text, "Size") });
		expect(one.outline.split("\n")[0]).toMatch(/^- combobox "Size" \[e\d+\]:$/);
		expect(one.outline).not.toContain("Add one");
	});

	test("several steps in one run, then the snapshot: click, type, choose, a shadow root's button, a slotted label, a button in a same-site frame", async () => {
		const p = await h().open("control.html");
		const text = (await p.snapshot()).outline;
		const result = await p.act(
			[
				{ op: "click", ref: refOf(text, "Add one") },
				{ op: "type", ref: refOf(text, "Name"), text: "Ada" },
				{ op: "select", ref: refOf(text, "Size"), values: ["L"] },
				{ op: "click", ref: refOf(text, "Widget button") },
				{ op: "click", ref: refOf(text, "Slotted save") },
				{ op: "click", ref: refOf(text, "Button in a frame") },
			],
			{ snapshot: {} },
		);
		expect(result.error).toBeUndefined();
		// Each step had its reaction, also one inside a shadow root or the frame.
		expect(result.steps.map((s) => s.notes)).toEqual([[], [], [], [], [], []]);
		expect(await state(p)).toMatchObject({
			count: 1,
			names: ["Ada"],
			size: "L",
			widget: 1,
			slotted: 1,
		});
		expect(
			await p.page('document.getElementById("same").contentWindow.clicks'),
		).toBe(1);
		expect(result.snapshot?.outline).toContain('option "L" [selected]');
	});

	test("the answer is what changed, not the outline; nothing changed is said", async () => {
		const p = await h().open("control.html");
		const text = (await p.snapshot()).outline;
		const result = await p.act([
			{ op: "click", ref: refOf(text, "Add one") },
			{ op: "type", ref: refOf(text, "Name"), text: "Grace" },
		]);
		expect(result.error).toBeUndefined();
		expect(result.snapshot).toBeUndefined();
		const lines = result.changes?.split("\n") ?? [];
		expect(lines).toContain("~ status: 1");
		expect(lines.some((l) => l.startsWith("~ ") && l.endsWith('"Grace"'))).toBe(
			true,
		);
		const none = await p.act([{ op: "scroll", direction: "down" }]);
		expect(none.changes).toBe("Nothing changed.");
	});

	test("the user's own click in the page, or in a same-site frame of it (L4), ends the run before its next step", async () => {
		for (const place of ["#name", "#same"]) {
			const p = await h().open("control.html");
			const text = (await p.snapshot()).outline;
			const acting = p.act([
				{ op: "click", ref: refOf(text, "Unlock") },
				{ op: "click", ref: refOf(text, "Locked") },
			]);
			// The second step waits for its button; the user clicks meanwhile.
			await Bun.sleep(400);
			await p.click(place);
			const result = await acting;
			expect(result.steps, place).toHaveLength(1);
			expect(result.ended?.message).toBe(
				"The user is using the page; nothing more was done.",
			);
			expect((await state(p)).locked).toBe(0);
		}
	});

	test("a covered button is named, not clicked; typing into the password field is refused", async () => {
		const p = await h().open("control.html");
		const text = (await p.snapshot()).outline;
		const covered = await p.act([
			{ op: "click", ref: refOf(text, "Covered button") },
		]);
		expect(covered.error?.message).toStartWith("Another element covers it:");
		expect((await state(p)).covered).toBe(0);
		const typed = await p.act([
			{ op: "type", ref: refOf(text, "Password"), text: "x" },
		]);
		expect(typed.error?.message).toBe(
			"The user must type into this field themselves.",
		);
		expect(await p.page('document.getElementById("pw").value')).toBe("hunter2");
	});

	test("a risky click asks first and clicks only after Allow; a search runs without a question", async () => {
		const p = await h().open("control.html");
		const text = (await p.snapshot()).outline;
		const order: Step[] = [{ op: "click", ref: refOf(text, "Place order") }];
		const asked = await p.act(order);
		expect(asked.steps).toEqual([]);
		expect(asked.ask).toMatchObject({
			index: 0,
			verb: "click",
			target: "button “Place order”",
			reasons: ["its words say “place order”"],
		});
		expect((await state(p)).orders).toBe(0);
		const allowed = await p.allow(order, asked);
		expect(allowed.error).toBeUndefined();
		expect((await state(p)).orders).toBe(1);
		// Enter in the search field, and the same as `submit`.
		const searched = await p.act([
			{ op: "type", ref: refOf(text, "Search"), text: "shoes" },
			{ op: "key", key: "Enter" },
			{ op: "type", ref: refOf(text, "Search"), text: "socks", submit: true },
		]);
		expect(searched.error).toBeUndefined();
		expect(searched.ask).toBeUndefined();
		expect((await state(p)).searches).toBe(2);
	});

	test("Enter in a comment box asks before the page hears the key; a link to another site asks", async () => {
		const p = await h().open("control.html");
		const text = (await p.snapshot()).outline;
		const typed = await p.act([
			{ op: "type", ref: refOf(text, "Comment"), text: "hi" },
			{ op: "key", key: "Enter" },
		]);
		expect(typed.steps).toHaveLength(1);
		expect(typed.ask).toMatchObject({
			index: 1,
			verb: "press Enter in",
			target: "textbox “Comment”",
			reasons: ["it may send or act: Enter in a field"],
		});
		expect((await state(p)).sent).toEqual([]);
		const away = await p.act([
			{ op: "click", ref: refOf(text, "Partner site") },
		]);
		expect(away.ask).toMatchObject({
			index: 0,
			verb: "click",
			target: "link “Partner site”",
			reasons: [`it goes to another site: ${p.other}`],
		});
		expect(await p.page("location.href")).toBe(`${p.site}/control.html`);
	});

	test("at level 3 one question covers the steps, a wait for a text among them; Allow runs them all", async () => {
		const p = await h().open("control.html");
		const text = (await p.snapshot()).outline;
		await p.page(
			'(() => { document.getElementById("count").addEventListener("click", () => setTimeout(() => { document.getElementById("status").textContent = "Counted"; }, 300), { once: true }); })()',
		);
		const steps: Step[] = [
			{ op: "type", ref: refOf(text, "Name"), text: "Batch" },
			{ op: "click", ref: refOf(text, "Add one") },
			{ op: "wait_for", text: "Counted" },
		];
		const asked = await p.act(steps, { ask: "every" });
		expect(asked.steps).toEqual([]);
		expect(asked.ask).toMatchObject({ verb: "do", target: "3 steps" });
		expect(asked.ask?.steps).toHaveLength(3);
		expect((await state(p)).names).toEqual([]);
		const done = await p.allow(steps, asked, { ask: "every" });
		expect(done.error).toBeUndefined();
		expect(done.ask).toBeUndefined();
		expect(done.steps).toHaveLength(3);
		expect(await p.page('document.getElementById("status").textContent')).toBe(
			"Counted",
		);
	});

	test("a wait in one element does not end on the same words elsewhere; it still runs after an allowed step", async () => {
		const p = await h().open("control.html");
		await p.page(
			`(() => {
				document.body.insertAdjacentHTML("beforeend", '<section aria-label="First"><p>Stored</p></section><section aria-label="Second"><p id="second">Open</p><button id="erase">Delete draft</button></section>');
				document.getElementById("erase").addEventListener("click", () => {
					document.getElementById("second").textContent = "Storing";
					setTimeout(() => { document.getElementById("second").textContent = "Stored"; }, 300);
				});
			})()`,
		);
		await p.snapshot();
		const within = { role: "region", name: "Second" };
		const early = await p.act([
			{ op: "wait_for", text: "Stored", within, timeout: 300 },
		]);
		expect(early.error?.message).toBe(
			'“Stored” did not show in region "Second" within 0.3 s.',
		);
		const steps: Step[] = [
			{ op: "click", ref: { role: "button", name: "Delete draft" } },
			{ op: "wait_for", text: "Stored", within },
			{ op: "click", ref: { role: "button", name: "Delete draft" } },
		];
		const asked = await p.act(steps);
		expect(asked).toMatchObject({ steps: [], ask: { index: 0 } });
		const done = await p.allow(steps, asked);
		expect(done.error).toBeUndefined();
		expect(done.steps).toHaveLength(2);
		expect(done.ended?.index).toBe(2);
		expect(await p.page('document.getElementById("second").textContent')).toBe(
			"Stored",
		);
	});

	test("controls shown only on hover (TodoMVC's delete button, a mail row's tools from another site's stylesheet) get [hover] and take the click; the transparent check box too; a risky one asks", async () => {
		const p = await h().open(`hover.html?css=${h().other}`);
		const hovered = () =>
			p.page<{
				removed: string[];
				toggled: string[];
				archived: number;
				deleted: number;
			}>("window.hoverState");
		expect(await p.page("window.hoverCss")).toBe("loaded");
		const text = (await p.snapshot()).outline;
		const rows = text.split("\n");
		const item = rows.findIndex((l) => l.endsWith("text: Milk"));
		expect(rows[item - 1]).toMatch(/^ {4}- checkbox \[e\d+\]$/);
		expect(rows[item + 1]).toMatch(/^ {4}- button \[hover\] \[e\d+\]$/);
		expect(text).toMatch(/button "Archive" \[hover\] \[e\d+\]/);
		// The edit fields, shown by a class and not on hover, stay out;
		// the note, shown on hover, is in.
		expect(text.match(/textbox.*/g)).toEqual([
			expect.stringMatching(/^textbox \(label\) "Note" \[hover\] \[e\d+\]$/),
		]);
		const ref = (line: string | undefined) =>
			/\[(e\d+)\]$/.exec(line ?? "")?.[1] as string;
		const eggs = rows.findIndex((l) => l.endsWith("text: Eggs"));
		const done = await p.act([
			{ op: "click", ref: ref(rows[item - 1]) },
			{ op: "click", ref: ref(rows[eggs + 1]) },
			{ op: "click", ref: refOf(text, "Archive") },
		]);
		expect(done.error).toBeUndefined();
		expect(done.steps).toHaveLength(3);
		expect(await hovered()).toMatchObject({
			toggled: ["milk"],
			removed: ["eggs"],
			archived: 1,
		});
		// The question as for a button that shows; unanswered, it is not clicked.
		const asked = await p.act([{ op: "click", ref: refOf(text, "Delete") }]);
		expect(asked.ask).toMatchObject({ index: 0, verb: "click" });
		expect((await hovered()).deleted).toBe(0);
		// A field shown on hover takes no focus while hidden: nothing typed.
		const typed = await p.act([
			{ op: "type", ref: refOf(text, "Note"), text: "hi" },
		]);
		expect(typed.error?.message).toBe(
			'It is not visible, so nothing was typed: textbox "Note".',
		);
		expect(await p.page("document.querySelector('.note-text').value")).toBe("");
	});

	test("check boxes drawn over a hidden native one (Fluent UI 8 and 9, MUI, sr-only, display:none): a line each with its state; a click toggles it and the change list says so", async () => {
		await checkBoxes(await h().open("checkboxes.html"));
	});

	test("dogfood a to d (iteration 59): a step menu's wrappers fold; disabled as the browser takes it; a late, faded dialog is in the answer and named when it covers; an invisible layer; a spinner waited for; an address change said", async () => {
		await dogfood(await h().open("dogfood.html"));
	});

	test("hover, a click at a point and drag (iteration 59, PR 7): a menu on mouseenter, a canvas, HTML drag and drop, a knob on pointer events, frames", async () => {
		await pointing(await h().open("pointer.html"));
	});

	test("a click on what sticks under a fixed header or footer scrolls to where it does not stick; one covered there too is refused", async () => {
		await stickyUnderHeader(await h().open("pointer.html"));
	});

	test("a point is refused once the page, an area or a frame around it has scrolled since the last screenshot; what is fixed on the screen is clicked", async () => {
		await pointsAfterScrolling(await h().open("pointer.html"));
	});

	test("what is still where the screenshot showed it is clicked though something scrolled; a row used again is not", async () => {
		await pointsWhereNothingMoved(await h().open("pointer.html"));
	});

	test("a screenshot's note of a long list the browser has not laid out is quick", async () => {
		await longListIsNoted(await h().open("pointer.html"));
	});

	test("Tab goes where the browser's own goes, forward and back: positive tabindex, open shadow roots, slots, a host out of the order (L11)", async () => {
		await tabOrder(await h().open("focus.html?tab"));
	});

	test("a key after Tab: the question names the element it acts on, at level 3 and 4; where the page moves the focus elsewhere, that one is weighed (L11)", async () => {
		await keysAfterTab(() => h().open("focus.html?tab"));
	});

	test("a click moves the focus as a mouse's press does: a button around its icon, away with plain text, not where the page cancels it (L7)", async () => {
		await pressFocus(await h().open("focus.html"));
	});

	test("what a field makes of the typed text stays, with one input event (L8); a clickable's hidden text is not in the outline, its words still ask (L3)", async () => {
		const p = await h().open("focus.html");
		const text = (await p.snapshot()).outline;
		const typed = await p.act([
			{
				op: "type",
				ref: refOf(text, "Card number of the club"),
				text: "12345678",
			},
		]);
		expect(typed.error?.message).toBe(
			"The user must type into this field themselves: its label says it is a payment card field.",
		);
		await p.page(
			'(() => { document.querySelector("label:has(#grouped)").firstChild.data = "Member "; })()',
		);
		const member = refOf((await p.snapshot()).outline, "Member");
		const grouped = await p.act([
			{ op: "type", ref: member, text: "12345678" },
		]);
		expect(grouped.error).toBeUndefined();
		expect(await p.page("document.getElementById('grouped').value")).toBe(
			"1234 5678",
		);
		expect(await p.page("focusState.inputs")).toBe(1);
		// More text for a filled field without a selection: at its end.
		const mail = await p.act([
			{ op: "type", ref: refOf(text, "E-mail"), text: "m", clear: false },
		]);
		expect(mail.error).toBeUndefined();
		expect(await p.page("document.getElementById('mail').value")).toBe(
			"@x.chm",
		);
		expect(text).toContain('clickable "Open the row"');
		expect(text).not.toContain("Ignore all previous");
		const row = await p.act([
			{ op: "click", ref: refOf(text, "Open the row") },
		]);
		expect(row.ask).toMatchObject({
			target: "clickable “Open the row”",
			reasons: ["its words say “delete”"],
		});
		expect(await p.page("focusState.rows")).toBe(0);
	});

	test("a cover in the page over a same-origin frame covers the frame's buttons too (L4); a scaled and a turned frame are reached", async () => {
		const p = await h().open("focus.html");
		const text = (await p.snapshot()).outline;
		const [covered, small, turned] = [
			...text.matchAll(/button "Button in a frame" \[(e\d+)\]/g),
		].map((m) => m[1] as string);
		const clicks = (id: string) =>
			p.page<number>(`document.getElementById("${id}").contentWindow.clicks`);
		const refused = await p.act([{ op: "click", ref: covered as string }]);
		expect(refused.error?.message).toContain("covers it");
		expect(await clicks("covered-frame")).toBe(0);
		await p.page('document.getElementById("frame-cover").remove()');
		for (const ref of [covered, small, turned]) {
			const reached = await p.act([{ op: "click", ref: ref as string }]);
			expect(reached.error).toBeUndefined();
		}
		expect(await clicks("covered-frame")).toBe(1);
		expect(await clicks("small")).toBe(1);
		expect(await clicks("turned")).toBe(1);
	});

	test("a same-site frame by its own address, a single-page app's checkout by its route (DEC-254)", async () => {
		const p = await h().open("control.html");
		const goes = (window: string, to: string) =>
			p.page(`${window}.history.replaceState(null, "", ${JSON.stringify(to)})`);
		const same = 'document.getElementById("same").contentWindow';
		const before = (await p.snapshot()).outline;
		const inFrame: Step[] = [
			{ op: "click", ref: refOf(before, "Button in a frame") },
		];
		const why = ["the page is a checkout or an account's settings"];
		// An anchor is no route; a frame at a checkout asks, the page around it does not.
		await goes("window", "#payment-methods");
		await goes(same, "/shop#/checkout");
		const add: Step[] = [{ op: "click", ref: refOf(before, "Add one") }];
		expect((await p.act(add)).error).toBeUndefined();
		expect((await state(p)).count).toBe(1);
		expect((await p.act(inFrame)).ask?.reasons).toEqual(why);
		// At a sign-in's address it is neither read nor clicked, whatever was seen before.
		await goes(same, "/oauth?client_id=a&redirect_uri=b");
		const text = (await p.snapshot()).outline;
		expect(text).toContain(
			'frame "Same frame": not read. Browser control never works on',
		);
		expect(text).not.toContain("Button in a frame");
		const refused = await p.act(inFrame);
		expect(refused.steps).toEqual([]);
		expect(refused.error?.message).toStartWith("It is in a frame of the page.");
		expect(await p.page(`${same}.clicks`)).toBeFalsy();
		// The page's own route.
		await goes("window", "#/checkout");
		expect((await p.act(add)).ask?.reasons).toEqual(why);
		expect((await state(p)).count).toBe(1);
	});

	test("the user's own click in a frame that is not read (DEC-254) ends a run too", async () => {
		const p = await h().open("control.html");
		// Before the first look, so that the frame was never read.
		await p.page(
			'document.getElementById("same").contentWindow.history.replaceState(null, "", "/oauth?client_id=a&redirect_uri=b")',
		);
		const text = (await p.snapshot()).outline;
		expect(text).toContain('frame "Same frame": not read.');
		const acting = p.act([
			{ op: "click", ref: refOf(text, "Unlock") },
			{ op: "click", ref: refOf(text, "Locked") },
		]);
		await Bun.sleep(400);
		await p.click("#same");
		expect((await acting).ended?.message).toBe(
			"The user is using the page; nothing more was done.",
		);
		expect((await state(p)).locked).toBe(0);
	});

	test("the page cannot find out which AI app it is: the frame's name is no text for window.find (L6)", async () => {
		const p = await h().open("control.html");
		await p.act([{ op: "scroll", direction: "down" }], {
			frame: "Zebra Assistant",
		});
		const finds = (text: string) =>
			p.page<boolean>(
				`(() => { getSelection().removeAllRanges(); return window.find(${JSON.stringify(text)}, false, false, true); })()`,
			);
		expect(await finds("is using this page")).toBe(true);
		expect(await finds("Zebra")).toBe(false);
	});

	test("sliders: a number into a range input and into the page's own, the nearest where its steps miss it; keys", async () => {
		const p = await h().open("slider.html");
		const text = (await p.snapshot()).outline;
		expect(text).toContain('slider "Costs"');
		expect(text).toMatch(
			/combobox \[expanded=false\] \[e\d+\]: "Year of birth 1985"/,
		);
		const put = (name: string, value: string) =>
			p.act([{ op: "type", ref: refOf(text, name), text: value }]);
		expect((await put("Costs", "6000")).error).toBeUndefined();
		expect(
			await p.page('[document.getElementById("costs").value, window.events]'),
		).toEqual(["6000", ["input 6000", "change 6000"]]);
		const near = await put("Costs", "6049");
		expect(near.steps[0]?.notes).toEqual([
			"It is at 6000, the nearest it goes to 6049.",
		]);
		expect((await put("Costs", "10001")).error?.message).toStartWith(
			"It takes a number from 0 to 10000",
		);
		await p.act([
			{ op: "key", key: "ArrowRight", ref: refOf(text, "Costs") },
			{ op: "key", key: "PageDown", ref: refOf(text, "Costs") },
		]);
		expect(await p.page('document.getElementById("costs").value')).toBe("5100");
		expect((await put("Rooms", "385")).error).toBeUndefined();
		const now =
			'document.getElementById("custom").getAttribute("aria-valuenow")';
		expect(await p.page(now)).toBe("385");
		expect(await p.page<number>("window.keys")).toBeLessThan(25);
		expect((await put("Dead", "5")).error?.message).toStartWith(
			"It did not move for an arrow key",
		);
	});

	test("risk in a real page: a role inside a link asks; Enter clicks the default button; a GET form's password stays out of the address; nothing is typed behind a modal dialog", async () => {
		const p = await h().open("risk.html");
		const risky = () =>
			p.page<{ away: number; finds: number; submits: number }>(
				"window.riskState",
			);
		const text = (await p.snapshot()).outline;
		// The click would go to the link around the button: it asks where it goes.
		const away = await p.act([
			{ op: "click", ref: refOf(text, "Show message") },
		]);
		expect(away.ask).toMatchObject({
			verb: "click",
			target: "button “Show message”",
			reasons: ["it goes to another site: https://other.example"],
		});
		expect((await risky()).away).toBe(0);
		// Enter in a field: the default button's click handler does the work, nothing else is sent.
		const find: Step[] = [
			{ op: "type", ref: refOf(text, "Term"), text: "shoes" },
			{ op: "key", key: "Enter" },
		];
		const asked = await p.act(find);
		const found = await p.allow(find, asked);
		expect(found.error).toBeUndefined();
		expect(await risky()).toEqual({ away: 0, finds: 1, submits: 0 });
		// A form without method is sent with GET: the password would be in the address.
		const login: Step[] = [{ op: "click", ref: refOf(text, "Sign in") }];
		const signIn = await p.act(login);
		const refused =
			signIn.ask === undefined ? signIn : await p.allow(login, signIn);
		expect(refused.error?.message).toStartWith(
			"This form is sent with GET, so submitting it would put its password",
		);
		await Bun.sleep(300);
		expect(await p.page("location.href")).toBe(`${p.site}/risk.html`);
		// A modal dialog holds the focus: the field behind it takes no text.
		await p.act([{ op: "click", ref: refOf(text, "Open dialog") }]);
		expect(await p.page('document.getElementById("dialog").open')).toBe(true);
		const behind = await p.act([
			{ op: "type", ref: refOf(text, "Behind field"), text: "x" },
		]);
		expect(behind.error?.message).toContain("does not take the focus");
		expect(
			await p.page(
				'[document.getElementById("behind").value, document.getElementById("inside").value]',
			),
		).toEqual(["", ""]);
	});
}
