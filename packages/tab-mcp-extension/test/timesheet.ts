/**
 * Engine cases on pages/timesheet.html, in both browsers (engine-cases.ts):
 * a day filled in by the keyboard, as in the company timesheet that showed
 * the need: a cell by its name, several keys in one step, where the focus
 * is after them, and a table drawn anew in the changes.
 */

import { expect, test } from "bun:test";
import type { EnginePage } from "./engine-page.ts";

export function timesheet(h: () => EnginePage): void {
	test("a day by its cell's name, its times key by key in one step, and what the redrawn table changed", async () => {
		const p = await h().open("timesheet.html");
		// The cell shows no sign that it takes clicks.
		expect((await p.snapshot()).outline).toMatch(/gridcell "9 Nov"$/m);
		const filled = await p.act([
			{ op: "click", ref: { role: "gridcell", name: "9 Nov" } },
			{
				op: "key",
				ref: { role: "button", name: "Close" },
				key: "Tab 0 8 3 0 1 7 0 0",
			},
		]);
		expect(filled.error).toBeUndefined();
		expect(filled.steps[1]?.notes).toEqual([
			expect.stringMatching(
				/^The focus is now on spinbutton "End minute" \[e\d+\]\.$/,
			),
		]);

		const saved = await p.act([
			{ op: "click", ref: { role: "button", name: "Save" } },
		]);
		expect(saved.error).toBeUndefined();
		expect(await p.page<string>("JSON.stringify(hours)")).toBe(
			'{"9":"08:30-17:00"}',
		);
		// 30 buttons have new references: one line for them, and the day that changed.
		const { changes = "" } = saved;
		expect(changes).toContain("08:30-17:00");
		expect(changes).toMatch(/\(30 more lines were drawn again .*ref=e\d+/);
		expect(changes.length).toBeLessThan(700);
	});

	test("Tab to Save and Enter in one step: Enter on a button needs its own", async () => {
		const p = await h().open("timesheet.html");
		await p.snapshot();
		const result = await p.act([
			{ op: "click", ref: { role: "gridcell", name: "10 Nov" } },
			{
				op: "key",
				ref: { role: "spinbutton", name: "End minute" },
				key: "0 Tab Enter",
			},
		]);
		expect(result.error?.message).toMatch(
			/^Enter where the focus is now needs its own step, .* Pressed so far: 2 of 3 keys\. The focus is now on button "Save"/,
		);
		expect(await p.page<string>("JSON.stringify(hours)")).toBe("{}");
	});
}
