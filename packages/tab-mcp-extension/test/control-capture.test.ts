/**
 * The stand-in for pointer capture in Firefox (`src/control/capture.ts`),
 * with the page's functions faked: real ones run in the Firefox smoke test
 * (`dragsACapturingSlider`).
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { POINTER_ID, standIn } from "../src/control/capture.ts";
import { testPages } from "./control-dom.ts";

const { page } = testPages();
const world = globalThis as { exportFunction?: unknown };

beforeEach(() => {
	world.exportFunction = (fn: unknown) => fn;
});
afterEach(() => {
	delete world.exportFunction;
});

type Fn = (this: unknown, id: number) => unknown;

function faked() {
	const document = page("<div></div>");
	const view = document.defaultView as Window & typeof globalThis;
	const native: number[] = [];
	const element = document.querySelector("div") as HTMLElement;
	// What the element answers the stand-in with: the browser's own, past the page's.
	for (const name of [
		"setPointerCapture",
		"releasePointerCapture",
		"hasPointerCapture",
	] as const)
		element[name] = ((id: number) => native.push(id)) as never;
	const own = { set: () => {}, release: () => {}, has: () => false };
	const prototype: Record<string, unknown> = {
		setPointerCapture: own.set,
		releasePointerCapture: own.release,
		hasPointerCapture: own.has,
	};
	return { view, element, native, own, prototype };
}

describe("pointer capture while pressed", () => {
	test("who has the pointer; other pointers are the browser's; put back at the end, a kept one is the browser's again", () => {
		const { view, element, native, own, prototype } = faked();
		const capture = standIn(view, { Element: { prototype } } as never);
		const set = prototype["setPointerCapture"] as Fn;
		const has = prototype["hasPointerCapture"] as Fn;
		set.call(element, POINTER_ID);
		expect(capture?.held()).toBe(element);
		expect(has.call(element, POINTER_ID)).toBe(true);
		set.call(element, 77);
		expect(native).toEqual([77]);
		capture?.end();
		expect(capture?.held()).toBeUndefined();
		expect(prototype["setPointerCapture"]).toBe(own.set);
		set.call(element, POINTER_ID);
		expect(native).toEqual([77, POINTER_ID]);
	});

	test("what is no element captures nothing; the page's own change stays", () => {
		const { view, own, prototype } = faked();
		const capture = standIn(view, { Element: { prototype } } as never);
		const set = prototype["setPointerCapture"] as Fn;
		const fake = { isConnected: true, setPointerCapture: () => {} };
		set.call(fake, POINTER_ID);
		expect(capture?.held()).toBeUndefined();
		const theirs = () => {};
		prototype["hasPointerCapture"] = theirs;
		capture?.end();
		expect(prototype["hasPointerCapture"]).toBe(theirs);
		expect(prototype["releasePointerCapture"]).toBe(own.release);
	});

	test("a page whose functions cannot be replaced, or whose document is gone, throws nothing", () => {
		const { view, prototype } = faked();
		expect(
			standIn(view, {
				Element: { prototype: Object.freeze(prototype) },
			} as never),
		).toBeUndefined();
		const gone = faked();
		const window = { Element: { prototype: gone.prototype } };
		const capture = standIn(gone.view, window as never);
		Object.defineProperty(window, "Element", {
			get() {
				throw new TypeError("can't access dead object");
			},
		});
		expect(() => capture?.end()).not.toThrow();
	});
});
