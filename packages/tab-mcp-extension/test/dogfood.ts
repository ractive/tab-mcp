/**
 * What the owner met on a single-page app (iteration 59, dogfood a to d),
 * on `pages/dogfood.html`: the same checks in Chrome
 * (extension-control.browser.test.ts) and Firefox
 * (firefox-control-smoke.browser.test.ts).
 *
 * - d: each entry of a wizard's step menu (a wrapper that takes clicks,
 *   its button, the button's "Step Completed" badge and icon) is one line
 *   with one reference, the badge's words in it.
 * - c: a fieldset's disabled button is marked so, its legend's is not; a
 *   button a check box enables: the change list says so.
 * - b: a dialog mounted into a portal 450 ms after the click and faded in
 *   is in the click's answer; find has a word inside another ("ancel"); a
 *   click behind it names the dialog; an invisible layer over the page is
 *   named as one; a save with a spinner answers once it is done.
 * - a: another view at another address, without a load: the answer has
 *   the address.
 * - Iteration 59, PR 2: a chip's × with only an onclick keeps its line and
 *   removes the chip; changes over the list's limit answer with the part
 *   of the page they are in.
 * - Iteration 59, PR 4: the late dialog's button by its role and name in
 *   the call that opens it, and a wait until the dialog is gone; one not
 *   shown is none.
 */

import { expect } from "bun:test";
import type {
	Snapshot,
	SnapshotOptions,
	Step,
} from "../src/control/protocol.ts";
import type { ActOutcome } from "../src/worker/control.ts";

/** What the scenario needs of a browser's harness, on `pages/dogfood.html`. */
export interface Dogfood {
	snapshot(options?: SnapshotOptions): Promise<Snapshot>;
	/** The steps, the answer with the change list. */
	act(steps: Step[]): Promise<ActOutcome>;
	/** Evaluate in the page. */
	page<T>(expression: string): Promise<T>;
}

/** The reference of the line naming `name`. */
function refOf(outline: string, name: string): string {
	const line = outline.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name} in\n${outline}`);
	return ref;
}

export async function dogfood(h: Dogfood): Promise<void> {
	const text = (await h.snapshot()).outline;
	// d: one line an entry, its badge's words in the button's name.
	const nav = text
		.split("\n")
		.filter((line) =>
			/^\s+- button "(Packages|Properties|Age ratings|Pricing|Store listings|Submission options)/.test(
				line,
			),
		);
	expect(nav).toHaveLength(6);
	expect(text).toMatch(
		/- button "Packages" \[e\d+\]: Packages Step Completed\n/,
	);
	// No wrapper or badge of its own: the only clickable lines are the chips' × below.
	expect(text.match(/clickable/g)).toHaveLength(2);
	console.log(
		`dogfood d: the step menu in ${
			text
				.split("\n")
				.filter(
					(l) =>
						l.includes("Step Completed") ||
						l.includes("Submission options") ||
						l.includes("Setup steps"),
				)
				.join("\n").length
		} characters`,
	);
	// A chip's × with only an onclick: a line and a reference of its own
	// (the chip's folding keeps it); a click on it removes the chip only.
	const chips = text
		.split("\n")
		.filter((line) => /clickable "×" \[e\d+\]/.test(line));
	expect(chips).toHaveLength(2);
	const cross = /\[(e\d+)\]/.exec(chips[0] ?? "")?.[1] as string;
	const removed = await h.act([{ op: "click", ref: cross }]);
	expect(removed.error).toBeUndefined();
	expect(await h.page("window.dogfood.removed")).toEqual(["lamp"]);
	expect(await h.page("window.dogfood.opened")).toEqual([]);
	const packages = await h.act([{ op: "click", ref: refOf(text, "Packages") }]);
	expect(packages.error).toBeUndefined();
	expect(await h.page("window.dogfood.steps")).toEqual(["Packages"]);

	// c: disabled as the browser takes it; enabled, the change list says so.
	expect(text).toMatch(/button "Save billing" \[disabled\] \[e\d+\]/);
	expect(text).toMatch(/button "Billing help" \[e\d+\]/);
	expect(text).toMatch(/button "Ready for review" \[disabled\] \[e\d+\]/);
	const ready = refOf(text, "Ready for review");
	const enabled = await h.act([
		{ op: "click", ref: refOf(text, "Listing complete") },
	]);
	expect(enabled.error).toBeUndefined();
	const changed = (enabled.changes ?? "")
		.split("\n")
		.filter((line) => line.startsWith("~"))
		.map((line) => line.replace(/^~\s+/, ""));
	expect(changed).toContain(`button "Ready for review" [${ready}]`);

	// b: the dialog that mounts late and fades in is in the click's answer.
	const opened = await h.act([
		{ op: "click", ref: refOf(text, "Show details") },
	]);
	expect(opened.error).toBeUndefined();
	expect(opened.changes).toContain('dialog "Package details"');
	expect(opened.changes).toContain("Microsoft is reviewing this package");
	// find: the whole outline's words, also inside a word.
	const cancel = (await h.snapshot({ find: "ancel" })).outline;
	expect(cancel).toMatch(/button "Cancel" \[e\d+\]/);
	expect(cancel).toContain("as a word: these have it inside one");
	expect((await h.snapshot({ find: "Microsoft is" })).outline).toContain(
		"Microsoft is reviewing",
	);
	// A click behind it: the dialog is named.
	const behind = await h.act([{ op: "click", ref: refOf(text, "Save draft") }]);
	// Its backdrop is over the button: the dialog open over the page is named.
	expect(behind.error).toBe(
		'Another element covers it while dialog "Package details" is open over the page: act in the dialog, or close it first.',
	);
	expect(await h.page("window.dogfood.saved")).toBe(0);
	const now = (await h.snapshot()).outline;
	// In the dialog, behind a bar of the dialog: the bar, in the words it shows
	// (not the dialog it is in; review of PR 339).
	const under = await h.act([
		{ op: "click", ref: refOf(now, "Under the bar") },
	]);
	expect(under.error).toStartWith("Another element covers it: ");
	expect(under.error).toContain('"Sticky bar"');
	expect(under.error).not.toContain("hidden words");
	expect(under.error).not.toContain("dialog");
	const closed = await h.act([{ op: "click", ref: refOf(now, "Cancel") }]);
	expect(closed.error).toBeUndefined();
	expect(await h.page("window.dogfood.cancelled")).toBe(1);

	// Iteration 59, PR 4: what a step brings up, by its role and name in the
	// same call; the dialog mounts 450 ms after the click and fades in. Not
	// shown, it is none: the step fails and says what shows.
	const absent = await h.act([
		{ op: "click", ref: { role: "button", name: "Done" } },
	]);
	expect(absent.error).toStartWith(
		'No button "Done" shows in the page now. The button elements that show: button "Packages" [e',
	);
	const named = await h.act([
		{ op: "click", ref: refOf(text, "Show details") },
		{ op: "click", ref: { role: "button", name: "done" } },
		{
			op: "wait_for",
			named: { role: "dialog", name: "Package details" },
			gone: true,
		},
	]);
	expect(named.error).toBeUndefined();
	expect(named.steps).toHaveLength(3);
	expect(await h.page("window.dogfood.done")).toBe(1);

	// b: an invisible layer over the page is named as one.
	const layer = await h.act([
		{ op: "click", ref: refOf(text, "Open overlay") },
	]);
	expect(layer.error).toBeUndefined();
	const covered = await h.act([
		{ op: "click", ref: refOf(text, "Save draft") },
	]);
	expect(covered.error).toStartWith(
		"Another element covers it: an invisible layer over the page (div)",
	);
	await h.act([{ op: "key", key: "Escape" }]);
	expect(await h.page("document.getElementById('layer') === null")).toBe(true);

	// b: a save with a spinner: the answer once it is done, not the spinner.
	const saved = await h.act([{ op: "click", ref: refOf(text, "Save draft") }]);
	expect(saved.error).toBeUndefined();
	expect(saved.changes).toContain("Draft saved");
	expect(saved.changes).not.toContain("progressbar");

	// Over the change list's limit: the part of the page the changes are in.
	const list = await h.act([
		{ op: "click", ref: refOf(text, "List all packages") },
	]);
	expect(list.error).toBeUndefined();
	expect(list.changesAs).toBe("part");
	expect(list.snapshot).toBeUndefined();
	expect(list.changes).toMatch(/^- list \[e\d+\]:\n/);
	expect(list.changes).toContain("Package 1.0.90 for x64");
	expect(list.changes).not.toContain("Ready for review");

	// a: another view at another address, no load: the address is in the answer.
	const next = await h.act([{ op: "click", ref: refOf(text, "Next step") }]);
	expect(next.error).toBeUndefined();
	expect(next.wentTo).toEndWith("/dogfood.html?step=2");
	expect(next.steps[0]?.left).toBeUndefined();
}
