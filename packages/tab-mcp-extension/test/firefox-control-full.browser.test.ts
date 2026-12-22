/**
 * The rest of browser control's tool-level scenarios in the test Firefox
 * (iteration 59, PR 6), in the full run only (browser-full.yml): the
 * frame's coming and going, a run ended by the panel or the AI app's
 * cancel (M10), Stop behind a modal dialog (M11), and references from
 * before a reload, which Chrome runs on every pull request
 * (extension.browser.test.ts, acting.ts); and a hover and a drag in the
 * add-on's own content script, which the engine's cases do not have in
 * Firefox (engine-page.ts). Firefox's pull request files are
 * firefox-reading-smoke and firefox-engine-smoke.
 *
 * Runs with `bun run test:browser` only (test/browser-gate.ts).
 */

import {
	afterAll,
	beforeAll,
	describe,
	setDefaultTimeout,
	test,
} from "bun:test";
import { browserTests } from "../../../test/browser-gate.ts";
import {
	endsARunInThePage,
	frameComesAndGoes,
	hoversAndDrags,
	refusesOldReferences,
	stopBehindADialog,
} from "./acting.ts";
import { findFirefox } from "./firefox.ts";
import { firefoxActing } from "./firefox-acting.ts";
import { type Stack, start, useFirefox } from "./firefox-e2e.ts";
import { chooseLevel, firstLevel } from "./reading.ts";

setDefaultTimeout(30_000);

const firefoxOk = useFirefox(browserTests ? findFirefox() : undefined);

describe.skipIf(!firefoxOk)("browser control, the rest (Firefox)", () => {
	let stack: Stack;
	const h = () => firefoxActing(stack);

	beforeAll(async () => {
		stack = await start("control.html");
		await firstLevel(h());
		await chooseLevel(h(), 4);
	}, 90_000);

	afterAll(async () => {
		await stack?.client.close();
		await stack?.stop();
	});

	test("the frame: there while an AI app's call acts, not in the snapshot, gone after the hold", () =>
		frameComesAndGoes(h()));

	test("after a reload the page key and references from before are refused, and the answer is the new page", () =>
		refusesOldReferences(h()));

	test("a hover's menu and a drag and drop, in the add-on's own content script", () =>
		hoversAndDrags(h()));

	test("M10: the first level chosen in the panel, or the AI app's cancel, ends a run already in the page within a step", () =>
		endsARunInThePage(h()));

	test("M11: Stop (a real click) works while the page shows a modal dialog and swallows clicks in the capture phase; the page gets no click", () =>
		stopBehindADialog(h()));
});
