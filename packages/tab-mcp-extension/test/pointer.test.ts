/**
 * The pointer in the page (finding 7 of iteration 59): a click as a press
 * and a release, the events a mouse sends in order, a move with the
 * button held, and the guard that the element shows. On happy-dom, which
 * has no layout, so the hit test itself runs in the browser tests.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { Pointer, reach } from "../src/control/pointer.ts";
import { timerTick } from "../src/control/wait.ts";

let windows: Window[] = [];
afterEach(() => {
	for (const w of windows) w.close();
	windows = [];
});

function page(html: string): Document {
	const window = new Window({ url: "https://shop.example/" });
	windows.push(window);
	window.document.body.innerHTML = html;
	return window.document as unknown as Document;
}

/** The events `element` heard: type, click count, buttons held, point. */
function heard(element: Element): string[] {
	const seen: string[] = [];
	for (const type of [
		"pointerdown",
		"mousedown",
		"pointermove",
		"mousemove",
		"pointerup",
		"mouseup",
		"click",
		"dblclick",
		"focus",
	])
		element.addEventListener(type, (event) => {
			const mouse = event as MouseEvent;
			seen.push(
				type === "focus"
					? "focus"
					: `${type} ${mouse.detail} ${mouse.buttons} ${mouse.clientX},${mouse.clientY}`,
			);
		});
	return seen;
}

describe("the pointer", () => {
	test("a click: press (down, focus) and release (up, click) at the point, as a mouse sends them", () => {
		const document = page(`<button>Save</button>`);
		const button = document.querySelector("button") as Element;
		const seen = heard(button);
		const followed = new Pointer(timerTick).click(button, { x: 5, y: 7 });
		expect(followed).toBe(true);
		expect(seen).toEqual([
			"pointerdown 0 1 5,7",
			"mousedown 1 1 5,7",
			"focus",
			"pointerup 0 0 5,7",
			"mouseup 1 0 5,7",
			"click 1 0 5,7",
		]);
	});

	test("a double click: two presses and releases, the second with a count of 2, then dblclick", () => {
		const document = page(`<button>Open</button>`);
		const button = document.querySelector("button") as Element;
		const seen = heard(button);
		new Pointer(timerTick).click(button, { x: 1, y: 1 }, true);
		expect(seen.filter((one) => !one.startsWith("pointer"))).toEqual([
			"mousedown 1 1 1,1",
			"focus",
			"mouseup 1 0 1,1",
			"click 1 0 1,1",
			"mousedown 2 1 1,1",
			"mouseup 2 0 1,1",
			"click 2 0 1,1",
			"dblclick 2 0 1,1",
		]);
	});

	test("a cancelled click is not followed; a release without a press sends nothing", () => {
		const document = page(`<a href="/x">X</a>`);
		const link = document.querySelector("a") as Element;
		const seen = heard(link);
		link.addEventListener("click", (event) => event.preventDefault());
		const pointer = new Pointer(timerTick);
		expect(pointer.release()).toBe(false);
		expect(seen).toEqual([]);
		expect(pointer.click(link, { x: 0, y: 0 })).toBe(false);
	});

	test("a move while pressed holds the button, and the release is where it ended", async () => {
		const document = page(`<div id="card">Card</div>`);
		const card = document.querySelector("#card") as Element;
		// happy-dom has no layout: every point hits the card.
		document.elementsFromPoint = () => [card];
		const seen = heard(card);
		const ticks: number[] = [];
		const pointer = new Pointer(async (ms) => {
			ticks.push(ms);
		});
		pointer.press(card, { x: 1, y: 1 });
		await pointer.move(document, [
			{ x: 2, y: 2 },
			{ x: 3, y: 3 },
		]);
		pointer.release();
		expect(
			seen.filter((one) => one.includes("move") || one.includes("up")),
		).toEqual([
			"pointermove 0 1 2,2",
			"mousemove 0 1 2,2",
			"pointermove 0 1 3,3",
			"mousemove 0 1 3,3",
			"pointerup 0 0 3,3",
			"mouseup 1 0 3,3",
		]);
		// One tick between two points, on the engine's clock.
		expect(ticks).toEqual([0]);
	});

	test("the guard without layout: the element itself, no hit test", () => {
		const document = page(`<button>Save</button>`);
		const button = document.querySelector("button") as Element;
		const reached = reach(button, false);
		expect("over" in reached && reached.over).toBe(button);
	});
});
