/**
 * Browser control's frame around the page (iteration 57, "The visible
 * stop") on happy-dom: shown and taken away, out of the snapshot, the
 * waits and the differences, Stop only for a trusted click, and a batch
 * ended by Stop. The real click on Stop is in the browser tests.
 */

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { Engine, USER_ACTED } from "../src/control/engine.ts";
import { FRAME_TAG, Frame } from "../src/control/frame.ts";
import { outline, Refs } from "../src/control/outline.ts";
import { isOwn } from "../src/control/own.ts";
import { type RunRequest, STOPPED } from "../src/control/protocol.ts";
import { Mutations } from "../src/control/wait.ts";

const PAGE = "https://shop.example/products/1";
let windows: Window[] = [];
const spies: { mockRestore(): void }[] = [];
afterEach(() => {
	for (const spy of spies.splice(0)) spy.mockRestore();
	for (const w of windows) w.close();
	windows = [];
});

function page(html: string): Document {
	const window = new Window({ url: PAGE });
	windows.push(window);
	window.document.body.innerHTML = html;
	return window.document as unknown as Document;
}

/** The frame's shadow root, caught as it is made (closed: the page never gets it). */
function rootOf(document: Document): { root: () => ShadowRoot } {
	const prototype = (document.defaultView as unknown as typeof globalThis)
		.HTMLElement.prototype;
	let made: ShadowRoot | undefined;
	const original = prototype.attachShadow;
	const spy = spyOn(prototype, "attachShadow");
	spies.push(spy);
	spy.mockImplementation(function (this: HTMLElement, init: ShadowRootInit) {
		made = original.call(this, init);
		return made;
	});
	return {
		root: () => {
			if (!made) throw new Error("no shadow root made");
			return made;
		},
	};
}

describe("the page's frame", () => {
	test("shown with the AI app's name in a closed root under <html>, again after the page removed it, and taken away", () => {
		const document = page(`<p>Hello</p>`);
		const caught = rootOf(document);
		const frame = new Frame(document, () => {});
		expect(frame.shown).toBe(false);
		frame.show("Claude");
		const host = document.querySelector(FRAME_TAG) as HTMLElement;
		expect(host.parentElement).toBe(document.documentElement);
		expect(host.shadowRoot).toBeNull();
		expect(isOwn(host)).toBe(true);
		expect(host.style.getPropertyValue("pointer-events")).toBe("none");
		expect(caught.root().querySelector(".text")?.textContent).toBe(
			"tab-mcp: Claude is using this page",
		);
		expect(caught.root().querySelector("button")?.textContent).toBe("Stop");
		host.remove();
		frame.show("ChatGPT");
		expect(frame.shown).toBe(true);
		expect(document.querySelectorAll(FRAME_TAG)).toHaveLength(1);
		expect(caught.root().querySelector(".text")?.textContent).toBe(
			"tab-mcp: ChatGPT is using this page",
		);
		frame.hide();
		expect(frame.shown).toBe(false);
		expect(document.querySelector(FRAME_TAG)).toBeNull();
	});

	test("Stop counts only a trusted click: a script's click does nothing", () => {
		const document = page(``);
		const caught = rootOf(document);
		let stops = 0;
		const frame = new Frame(document, () => stops++);
		frame.show("Claude");
		const button = caught.root().querySelector("button") as HTMLButtonElement;
		button.click();
		button.dispatchEvent(
			new (document.defaultView as unknown as typeof globalThis).MouseEvent(
				"click",
				{ bubbles: true },
			),
		);
		expect(stops).toBe(0);
		expect(frame.shown).toBe(true);
	});

	test("not in the snapshot, not a change for the waits", () => {
		const document = page(`<button>Save</button>`);
		const frame = new Frame(document, () => {});
		const before = outline(document.documentElement, new Refs("k3f9x2"), {
			layout: false,
		}).outline;
		const mutations = new Mutations(document);
		frame.show("Claude");
		mutations.flush();
		expect(mutations.count).toBe(0);
		expect(
			outline(document.documentElement, new Refs("k3f9x2"), { layout: false })
				.outline,
		).toBe(before);
		frame.hide();
		mutations.flush();
		expect(mutations.count).toBe(0);
		document.body.append(document.createElement("p"));
		mutations.flush();
		expect(mutations.count).toBe(1);
		mutations.stop();
	});
});

describe("the engine and the frame", () => {
	const request = (
		engine: Engine,
		more: Partial<RunRequest> = {},
	): RunRequest => ({
		key: engine.key,
		origin: new URL(PAGE).origin,
		href: PAGE,
		ask: "risky",
		steps: [],
		...more,
	});

	test("a run shows the frame only once its origin is checked", async () => {
		const document = page(`<button>Save</button>`);
		const shown: (string | undefined)[] = [];
		const engine = new Engine(document, {
			layout: false,
			onRun: (r) => shown.push(r.frame),
		});
		await engine.run(
			request(engine, { origin: "https://other.example", frame: "Claude" }),
		);
		expect(shown).toEqual([]);
		await engine.run(request(engine, { frame: "Claude" }));
		expect(shown).toEqual(["Claude"]);
	});

	test("Stop during a batch ends it before the next step, saying so; the user's own input says the user acted", async () => {
		const document = page(
			`<button id="a">One</button><button id="b">Two</button>`,
		);
		const engine = new Engine(document, {
			layout: false,
			waits: { quiet: 1, reaction: 1, late: 1, cap: 5, ready: 1, poll: 1 },
		});
		let twos = 0;
		document.querySelector("#a")?.addEventListener("click", () => {
			document.body.append(document.createElement("p"));
			engine.stop();
		});
		document.querySelector("#b")?.addEventListener("click", () => twos++);
		const text = engine.snapshot().outline;
		const ref = (name: string) =>
			/\[(e\d+)\]/.exec(
				text.split("\n").find((l) => l.includes(name)) ?? "",
			)?.[1] ?? "";
		const result = await engine.run(
			request(engine, {
				steps: [
					{ op: "click", ref: ref("One") },
					{ op: "click", ref: ref("Two") },
				],
			}),
		);
		expect(result.ended).toEqual({ index: 1, message: STOPPED });
		expect(twos).toBe(0);
		expect(USER_ACTED).not.toBe(STOPPED);
	});
});
