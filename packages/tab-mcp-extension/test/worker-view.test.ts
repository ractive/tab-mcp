/** What a screenshot notes in the tab's pages (`worker/view.ts`): slow and failing ones hold nothing up. */

import { afterEach, describe, expect, test } from "bun:test";
import { VIEW_GLOBAL } from "../src/control/protocol.ts";
import { keepView, noteView } from "../src/control/view.ts";
import { noteShown } from "../src/worker/view.ts";

const before = (globalThis as { chrome?: unknown }).chrome;
afterEach(() => {
	(globalThis as { chrome?: unknown }).chrome = before;
});

interface Injected {
	target: unknown;
	func: unknown;
	args: unknown[];
}

function scripting(answer: () => Promise<unknown>): Injected[] {
	const calls: Injected[] = [];
	(globalThis as { chrome?: unknown }).chrome = {
		scripting: {
			executeScript: ({ target, func, args }: Injected) => {
				calls.push({ target, func, args });
				return answer();
			},
		},
	};
	return calls;
}

describe("noteShown", () => {
	test("noted in every frame, then kept, for the same run, as of before the picture", async () => {
		const calls = scripting(async () => []);
		const keep = await noteShown(7);
		const taken = Date.now();
		await Bun.sleep(5);
		await keep();
		expect(calls.map(({ func }) => func)).toEqual([noteView, keepView]);
		const [noted, kept] = calls;
		expect(noted?.target).toEqual({ tabId: 7, allFrames: true });
		expect(kept?.target).toEqual({ tabId: 7, allFrames: true });
		expect(noted?.args.slice(0, 2)).toEqual(kept?.args.slice(0, 2) ?? []);
		expect(kept?.args[0]).toBe(VIEW_GLOBAL);
		expect(kept?.args[2] as number).toBeLessThanOrEqual(taken);
	});

	test("a page that never answers, or an error: the screenshot goes on", async () => {
		for (const answer of [
			() => new Promise(() => {}),
			() => Promise.reject(new Error("no access")),
		]) {
			const calls = scripting(answer);
			const keep = await noteShown(7, 10);
			await keep();
			expect(calls).toHaveLength(2);
		}
	});
});
