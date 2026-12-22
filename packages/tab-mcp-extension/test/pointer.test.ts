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
	test("a click: press (down, focus) and release (up, click) at the point, as a mouse sends them", async () => {
		const document = page(`<button>Save</button>`);
		const button = document.querySelector("button") as Element;
		const seen = heard(button);
		const followed = await new Pointer(timerTick).click(button, { x: 5, y: 7 });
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

	test("a double click: two presses and releases, the second with a count of 2, then dblclick", async () => {
		const document = page(`<button>Open</button>`);
		const button = document.querySelector("button") as Element;
		const seen = heard(button);
		await new Pointer(timerTick).click(button, { x: 1, y: 1 }, true);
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

	test("a cancelled click is not followed; a release without a press sends nothing", async () => {
		const document = page(`<a href="/x">X</a>`);
		const link = document.querySelector("a") as Element;
		const seen = heard(link);
		link.addEventListener("click", (event) => event.preventDefault());
		const pointer = new Pointer(timerTick);
		expect(await pointer.release()).toBe(false);
		expect(seen).toEqual([]);
		expect(await pointer.click(link, { x: 0, y: 0 })).toBe(false);
	});

	test("an app that draws its state in a microtask has seen the press at the release, and the release at the click", async () => {
		const document = page(`<button>Draw</button>`);
		const button = document.querySelector("button") as Element;
		let state = "";
		const later = (next: string) => {
			queueMicrotask(() => queueMicrotask(() => (state = next)));
		};
		const seen: string[] = [];
		button.addEventListener("pointerdown", () => later("pressed"));
		button.addEventListener("pointerup", () => {
			seen.push(state);
			later("released");
		});
		button.addEventListener("click", () => seen.push(state));
		await new Pointer(timerTick).click(button, { x: 0, y: 0 });
		expect(seen).toEqual(["pressed", "released"]);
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
		await pointer.release();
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

/** Every pointer, mouse and drag event in `document`, as `type#id`, in order. */
function log(document: Document): string[] {
	const seen: string[] = [];
	// Capture: the enter and leave events do not bubble.
	for (const type of [
		"pointerover",
		"pointerenter",
		"pointerout",
		"pointerleave",
		"pointerdown",
		"pointermove",
		"pointerup",
		"pointercancel",
		"mouseover",
		"mouseenter",
		"mouseout",
		"mouseleave",
		"mousedown",
		"mousemove",
		"mouseup",
		"click",
		"dragstart",
		"drag",
		"dragenter",
		"dragleave",
		"dragover",
		"drop",
		"dragend",
	])
		document.addEventListener(
			type,
			(event) => {
				const id = (event.target as Element).id;
				if (id) seen.push(`${type}#${id}`);
			},
			true,
		);
	return seen;
}

describe("the pointer's hover and drag (iteration 59, PR 7)", () => {
	test("a hover: over and enter (outermost first), then a move; to another element: out and leave where it was", () => {
		const document = page(
			`<nav id="nav"><span id="file">File</span><span id="edit">Edit</span></nav>`,
		);
		const seen = log(document);
		const pointer = new Pointer(timerTick);
		const file = document.querySelector("#file") as Element;
		const edit = document.querySelector("#edit") as Element;
		pointer.hover(file, { x: 1, y: 1 });
		expect(seen.splice(0)).toEqual([
			"pointerover#file",
			"pointerenter#nav",
			"pointerenter#file",
			"mouseover#file",
			"mouseenter#nav",
			"mouseenter#file",
			"pointermove#file",
			"mousemove#file",
		]);
		pointer.hover(edit, { x: 9, y: 1 });
		expect(seen).toEqual([
			"pointerout#file",
			"pointerleave#file",
			"mouseout#file",
			"mouseleave#file",
			"pointerover#edit",
			"pointerenter#edit",
			"mouseover#edit",
			"mouseenter#edit",
			"pointermove#edit",
			"mousemove#edit",
		]);
	});

	test("a drag the page does with pointer events: press, moves with the button held, release on the element at the end; no click", async () => {
		const document = page(`<div id="card">Card</div><div id="done">Done</div>`);
		const card = document.querySelector("#card") as Element;
		const done = document.querySelector("#done") as Element;
		// happy-dom has no layout: the moves are over the drop target.
		document.elementsFromPoint = () => [done];
		const seen = log(document);
		const ticks: number[] = [];
		const dragged = await new Pointer(async (ms) => {
			ticks.push(ms);
		}).drag(
			{ element: card, point: { x: 0, y: 0 } },
			{ element: done, point: { x: 100, y: 0 } },
		);
		expect(dragged).toEqual({ native: false });
		const kinds = [...new Set(seen)];
		expect(kinds).toEqual([
			"pointerover#card",
			"pointerenter#card",
			"mouseover#card",
			"mouseenter#card",
			"pointerdown#card",
			"mousedown#card",
			"pointerout#card",
			"pointerleave#card",
			"mouseout#card",
			"mouseleave#card",
			"pointerover#done",
			"pointerenter#done",
			"mouseover#done",
			"mouseenter#done",
			"pointermove#done",
			"mousemove#done",
			"pointerup#done",
			"mouseup#done",
		]);
		expect(seen).not.toContain("click#done");
		expect(seen).not.toContain("click#card");
		// 5 points for 100 pixels, one frame apart.
		expect(seen.filter((one) => one === "pointermove#done")).toHaveLength(5);
		expect(ticks).toEqual([16, 16, 16, 16, 16]);
	});

	test("HTML drag and drop where the element is draggable: dragstart, then drag, dragenter and dragover, drop where dragover was cancelled, dragend", async () => {
		const document = page(
			`<div id="card" draggable="true"><h3 id="title">Card</h3></div><div id="done">Done</div>`,
		);
		const title = document.querySelector("#title") as Element;
		const done = document.querySelector("#done") as Element;
		done.addEventListener("dragover", (event) => event.preventDefault());
		document.elementsFromPoint = () => [done];
		const seen = log(document);
		const dragged = await new Pointer(timerTick).drag(
			{ element: title, point: { x: 0, y: 0 } },
			{ element: done, point: { x: 10, y: 0 } },
			0,
		);
		expect(dragged).toEqual({ native: true, dropped: true });
		// The enter and leave events as in the test before.
		const boundary = /^(pointer|mouse)(enter|leave)/;
		expect([...new Set(seen)].filter((one) => !boundary.test(one))).toEqual([
			"pointerover#title",
			"mouseover#title",
			"pointerdown#title",
			"mousedown#title",
			"pointerout#title",
			"mouseout#title",
			"pointerover#done",
			"mouseover#done",
			"pointermove#done",
			"mousemove#done",
			// From the draggable element the title is in.
			"dragstart#card",
			"pointercancel#title",
			"drag#card",
			"dragenter#done",
			"dragover#done",
			"drop#done",
			"dragend#card",
		]);
		// No mouse events once the drag started, and no release.
		const started = seen.indexOf("dragstart#card");
		expect(
			seen.slice(started).filter((one) => /^(mouse|pointerup)/.test(one)),
		).toEqual([]);
	});

	test("a drop target that does not take it: dragleave instead of drop; a page that cancels the press: no HTML drag at all", async () => {
		const document = page(
			`<div id="card" draggable="true">Card</div><div id="done">Done</div>`,
		);
		const card = document.querySelector("#card") as Element;
		const done = document.querySelector("#done") as Element;
		document.elementsFromPoint = () => [done];
		const seen = log(document);
		const pointer = new Pointer(timerTick);
		const grips = [
			{ element: card, point: { x: 0, y: 0 } },
			{ element: done, point: { x: 10, y: 0 } },
		] as const;
		expect(await pointer.drag(...grips, 0)).toEqual({
			native: true,
			dropped: false,
		});
		expect(seen).toContain("dragleave#done");
		expect(seen).not.toContain("drop#done");
		seen.length = 0;
		card.addEventListener("mousedown", (event) => event.preventDefault());
		expect(await pointer.drag(...grips, 0)).toEqual({ native: false });
		expect(seen).not.toContain("dragstart#card");
		expect(seen).toContain("pointerup#done");
	});
});
