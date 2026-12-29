/**
 * Check boxes and radio buttons a page draws over a hidden native one, as
 * component libraries build them (Fluent UI 8, as Microsoft Partner Center
 * has it, and 9; MUI, also a box without a label in a card; a `sr-only`
 * input; a `display: none` one in a row that takes clicks),
 * on `pages/checkboxes.html`; one of engine-cases.ts's cases.
 * Each is one line with its role, name and state, no wrapper lines; a
 * click on its reference toggles it, and the change list says so.
 */

import { expect } from "bun:test";
import type { Step } from "../src/control/protocol.ts";
import type { EnginePage } from "./engine-page.ts";

/** Each box: its role, name, state at first, and its input's key in the page's `window.boxes()`. */
const BOXES: readonly [string, string, boolean, string][] = [
	[
		"checkbox",
		"Personally identifiable information For example: name, address",
		true,
		"checkbox-pii",
	],
	["checkbox", "Location", false, "checkbox-location"],
	["checkbox", "Usage data", true, "checkbox-r1"],
	["checkbox", "Email me updates", true, "updates"],
	["radio", "Free", true, "free"],
	["radio", "Pro", false, "pro"],
	["checkbox", "Newsletter", false, "news"],
	["radio", "Standard", true, "std"],
	["radio", "Express", false, "exp"],
	["checkbox", "Show in search", true, "search"],
	["checkbox", "Plan A", false, "plan-a"],
	[
		"checkbox",
		"I do not sell user data, outside of the approved use cases",
		true,
		"certify-sell",
	],
];

/** A box's line as the outline writes it. */
const lineOf = (role: string, name: string, checked: boolean, ref: string) =>
	`${role} ${JSON.stringify(name)}${checked ? " [checked]" : ""} [${ref}]`;

export async function checkBoxes(h: EnginePage): Promise<void> {
	const text = (await h.snapshot()).outline;
	const lines = text.split("\n").map((line) => line.trim());
	const refs = BOXES.map(([role, name, checked]) => {
		const line = lines.find((l) => l.includes(JSON.stringify(name))) ?? "";
		const ref = /\[(e\d+)\]$/.exec(line)?.[1] ?? "";
		expect(line).toBe(`- ${lineOf(role, name, checked, ref)}`);
		return ref;
	});
	// No wrapper or label of a box has a line of its own.
	expect(text).not.toContain("clickable");
	// A link in a box's words stays a link of its own.
	expect(text).toMatch(/- link "approved use cases" \[e\d+\]/);
	// Every box clicked, and the radio buttons not on: the others go off with them.
	const steps: Step[] = BOXES.flatMap(([role, , checked], i) =>
		role === "checkbox" || !checked
			? [{ op: "click", ref: refs[i] as string }]
			: [],
	);
	const outcome = await h.act(steps);
	expect(outcome.error).toBeUndefined();
	expect(outcome.steps).toHaveLength(steps.length);
	const changed = (outcome.changes ?? "")
		.split("\n")
		.filter((line) => line.startsWith("~"))
		.map((line) => line.replace(/^~\s+/, ""));
	expect(changed).toEqual(
		BOXES.map(([role, name, checked], i) =>
			lineOf(role, name, !checked, refs[i] as string),
		),
	);
	// The click on the box did not follow the link in its words.
	expect(await h.page("location.hash")).toBe("");
	expect(await h.page("window.boxes()")).toEqual(
		Object.fromEntries(BOXES.map(([, , checked, key]) => [key, !checked])),
	);
}
