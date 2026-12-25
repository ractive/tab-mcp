/**
 * Browser control's frame around the page (iteration 57, "The visible
 * stop") on happy-dom: shown and taken away, out of the snapshot, the
 * waits and the differences, Stop only for a trusted click, and a batch
 * ended by Stop. The real click on Stop is in the browser tests.
 */

import { afterEach, describe, expect, jest, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { Engine, USER_ACTED } from "../src/control/engine.ts";
import {
	appLabel,
	FRAME_ATTRIBUTE,
	FRAME_MAX_MS,
	Frame,
} from "../src/control/frame.ts";
import { outline, Refs } from "../src/control/outline.ts";
import { isOwn } from "../src/control/own.ts";
import {
	CONTROL_GLOBAL,
	FRAME_GLOBAL,
	type RunRequest,
	STOPPED,
} from "../src/control/protocol.ts";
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

const $ = (document: Document, selector: string): Element => {
	const found = document.querySelector(selector);
	if (!found) throw new Error(`no ${selector}`);
	return found;
};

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

/** What an element shows: its text, and the app's name, which the style sheet draws. */
const shownText = (element: Element | null | undefined): string => {
	const copy = element?.cloneNode(true) as HTMLElement | undefined;
	const app = copy?.querySelector<HTMLElement>(".app");
	if (app) app.append(app.dataset["app"] ?? "");
	return copy?.textContent ?? "";
};

describe("the page's frame", () => {
	test("shown with the AI app's name in a closed root under <html>, again after the page removed it, and taken away", () => {
		const document = page(`<p>Hello</p>`);
		const caught = rootOf(document);
		const frame = new Frame(document, () => {});
		expect(frame.shown).toBe(false);
		frame.show("Claude");
		const host = document.querySelector(`[${FRAME_ATTRIBUTE}]`) as HTMLElement;
		expect(host.parentElement).toBe(document.documentElement);
		expect(host.shadowRoot).toBeNull();
		expect(isOwn(host)).toBe(true);
		expect(host.style.getPropertyValue("pointer-events")).toBe("none");
		expect(shownText(caught.root().querySelector(".text"))).toBe(
			"tab-mcp: Claude is using this page",
		);
		// Not as text, which a page's `window.find` would find.
		expect(caught.root().textContent).not.toContain("Claude");
		expect(caught.root().querySelector("button")?.textContent).toBe("Stop");
		host.remove();
		frame.show("ChatGPT");
		expect(frame.shown).toBe(true);
		expect(document.querySelectorAll(`[${FRAME_ATTRIBUTE}]`)).toHaveLength(1);
		expect(shownText(caught.root().querySelector(".text"))).toBe(
			"tab-mcp: ChatGPT is using this page",
		);
		frame.hide();
		expect(frame.shown).toBe(false);
		expect(document.querySelector(`[${FRAME_ATTRIBUTE}]`)).toBeNull();
	});

	test("while Never ask (YOLO) is on the bar says so, beside the app's name and never cut with it (DEC-248)", () => {
		const document = page(``);
		const caught = rootOf(document);
		const frame = new Frame(document, () => {});
		frame.show("Claude");
		const never = caught.root().querySelector(".never") as HTMLElement;
		expect(never.hidden).toBe(true);
		frame.show("Claude", true);
		expect(never.hidden).toBe(false);
		expect(
			[...(caught.root().querySelector(".label")?.children ?? [])]
				.map(shownText)
				.filter((text) => text !== "")
				.join(" "),
		).toBe(
			"tab-mcp: Claude is using this page · Never ask (YOLO) is on · Stop",
		);
		expect(caught.root().querySelector(".text")?.contains(never)).toBe(false);
		frame.show("Claude");
		expect(never.hidden).toBe(true);
	});

	test("the bar in the page looks as the side panel: its colours, light and dark, and tab-mcp's logo", async () => {
		const document = page(``);
		const caught = rootOf(document);
		new Frame(document, () => {}).show("Claude");
		const tokens = (css: string) =>
			Object.fromEntries(
				[...css.matchAll(/(--[\w-]+):\s*(#[0-9a-f]+);/g)].map((m) => [
					m[1],
					m[2],
				]),
			);
		const DARK = "@media (prefers-color-scheme: dark)";
		const panel = await Bun.file(
			new URL("../src/sidepanel/style.css", import.meta.url),
		).text();
		const parts = (css: string) => {
			const [light = "", dark = ""] = css.split(DARK);
			return [tokens(light), tokens(dark)];
		};
		const bar = parts(caught.root().querySelector("style")?.textContent ?? "");
		const theirs = parts(panel);
		for (const i of [0, 1]) {
			expect(Object.keys(bar[i] ?? {}).length).toBe(7);
			expect(theirs[i]).toMatchObject(bar[i] ?? {});
		}
		// The logo, part by part, as the relay's and the extension's icon.
		const icon = await Bun.file(
			new URL("../../tab-mcp/scripts/favicon.svg", import.meta.url),
		).text();
		const drawn = [...(caught.root().querySelector(".logo")?.children ?? [])];
		expect(drawn.length).toBe(6);
		for (const part of drawn)
			for (const name of part.getAttributeNames())
				expect(icon).toContain(`${name}="${part.getAttribute(name)}"`);
	});

	test("the AI app's name: no control or bidi characters, cut; a frame that cannot be drawn fails nothing; it takes itself away after FRAME_MAX_MS", () => {
		expect(appLabel("Claude\u202E evil")).toBe("Claude evil");
		expect(appLabel("  ")).toBe("An AI app");
		expect(Array.from(appLabel("x".repeat(100)))).toHaveLength(40);
		const document = page(``);
		const prototype = (document.defaultView as unknown as typeof globalThis)
			.HTMLElement.prototype;
		const spy = spyOn(prototype, "attachShadow");
		spies.push(spy);
		spy.mockImplementation(() => {
			throw new Error("NotSupportedError");
		});
		expect(() => new Frame(document, () => {}).show("Claude")).not.toThrow();
		spy.mockRestore();
		jest.useFakeTimers();
		try {
			const frame = new Frame(document, () => {});
			frame.show("Claude");
			jest.advanceTimersByTime(FRAME_MAX_MS - 1);
			expect(frame.shown).toBe(true);
			frame.show("Claude");
			jest.advanceTimersByTime(FRAME_MAX_MS - 1);
			expect(frame.shown).toBe(true);
			jest.advanceTimersByTime(2);
			expect(frame.shown).toBe(false);
		} finally {
			jest.useRealTimers();
		}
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

	test("M11: a trusted press at Stop's place is Stop, also where the button gets no click (a modal dialog makes it inert, a capture-phase stopper); the page gets neither the press nor the click after it", () => {
		const document = page(`<button id="page">Page</button>`);
		const view = document.defaultView as unknown as typeof globalThis;
		const caught = rootOf(document);
		let stops = 0;
		const frame = new Frame(document, () => stops++);
		frame.show("Claude");
		const button = caught.root().querySelector("button") as HTMLButtonElement;
		button.getBoundingClientRect = () =>
			({
				left: 100,
				top: 200,
				right: 160,
				bottom: 230,
				width: 60,
				height: 30,
			}) as DOMRect;
		// A focus trap's outside-click handler: no click reaches the frame.
		const seen: string[] = [];
		document.addEventListener(
			"click",
			(event) => {
				seen.push("click");
				event.stopPropagation();
			},
			true,
		);
		document.addEventListener(
			"pointerdown",
			() => seen.push("pointerdown"),
			true,
		);
		const trusted = (event: Event) => {
			Object.defineProperty(event, "isTrusted", { value: true });
			return event;
		};
		const press = (x: number, y: number, isTrusted = true) => {
			const event = new view.PointerEvent("pointerdown", {
				bubbles: true,
				composed: true,
				clientX: x,
				clientY: y,
				button: 0,
			});
			// The page's element under the point (the frame is inert there).
			$(document, "#page").dispatchEvent(isTrusted ? trusted(event) : event);
		};
		press(130, 215, false);
		press(20, 20);
		expect(stops).toBe(0);
		expect(seen).toEqual(["pointerdown", "pointerdown"]);
		press(130, 215);
		expect(stops).toBe(1);
		expect(frame.shown).toBe(false);
		expect(seen).toEqual(["pointerdown", "pointerdown"]);
		$(document, "#page").dispatchEvent(
			trusted(new view.MouseEvent("click", { bubbles: true })),
		);
		expect(seen).toEqual(["pointerdown", "pointerdown"]);
		// The next click is the page's again.
		$(document, "#page").dispatchEvent(
			trusted(new view.MouseEvent("click", { bubbles: true })),
		);
		expect(seen).toEqual(["pointerdown", "pointerdown", "click"]);
		// Hidden, the frame's place is the page's.
		press(130, 215);
		expect(stops).toBe(1);
	});

	test("M11: a press at Stop’s place on what a dialog opened after the frame showed holds is the page’s (drawn above the frame); on its backdrop, or on a dialog open before, it is Stop", () => {
		const document = page(
			`<dialog id="late"><button id="ok">Confirm</button></dialog><dialog id="early"><button id="no">Cancel</button></dialog>`,
		);
		const view = document.defaultView as unknown as typeof globalThis;
		const caught = rootOf(document);
		let stops = 0;
		const frame = new Frame(document, () => stops++);
		($(document, "#early") as HTMLDialogElement).showModal();
		frame.show("Claude");
		(
			caught.root().querySelector("button") as HTMLButtonElement
		).getBoundingClientRect = () =>
			({
				left: 100,
				top: 200,
				right: 160,
				bottom: 230,
				width: 60,
				height: 30,
			}) as DOMRect;
		($(document, "#late") as HTMLDialogElement).showModal();
		const seen: string[] = [];
		document.addEventListener("pointerdown", (event) => {
			seen.push((event.target as Element).id);
		});
		const press = (on: string) => {
			const event = new view.PointerEvent("pointerdown", {
				bubbles: true,
				composed: true,
				clientX: 130,
				clientY: 215,
				button: 0,
			});
			Object.defineProperty(event, "isTrusted", { value: true });
			$(document, on).dispatchEvent(event);
		};
		press("#ok");
		expect(stops).toBe(0);
		expect(seen).toEqual(["ok"]);
		// The later dialog's backdrop (the press's target is the dialog itself): Stop shows through.
		press("#late");
		expect(stops).toBe(1);
		expect(seen).toEqual(["ok"]);
		frame.show("Claude");
		press("#no");
		expect(stops).toBe(2);
		expect(seen).toEqual(["ok"]);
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

describe("the content script", () => {
	test("a run under Never ask shows the frame that says so; any other does not (DEC-248)", async () => {
		const show = spyOn(Frame.prototype, "show").mockImplementation(() => {});
		const g = globalThis as unknown as Record<string, unknown>;
		const before = {
			document: g["document"],
			addEventListener: g["addEventListener"],
		};
		try {
			g["document"] = page("<button>Save</button>");
			g["addEventListener"] = () => {};
			await import(`${"../src/control.ts"}?never-ask`);
			const engine = g[CONTROL_GLOBAL] as Engine;
			const run = (more: Partial<RunRequest>) =>
				engine.run({
					key: engine.key,
					origin: new URL(PAGE).origin,
					href: PAGE,
					ask: "risky",
					steps: [],
					frame: "Claude",
					...more,
				});
			await run({});
			await run({ neverAsk: true });
			expect(show.mock.calls).toEqual([
				["Claude", false],
				["Claude", true],
			]);
		} finally {
			show.mockRestore();
			delete g[CONTROL_GLOBAL];
			delete g[FRAME_GLOBAL];
			for (const [name, value] of Object.entries(before))
				if (value === undefined) delete g[name];
				else g[name] = value;
		}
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

	test("after Stop the document refuses every run until the site was switched on again; Stop in the last step's wait ends the batch too", async () => {
		const document = page(`<p id="s">Waiting</p>`);
		const engine = new Engine(document, {
			layout: false,
			waits: { poll: 1, waitFor: 2_000 },
		});
		const waiting = engine.run(
			request(engine, {
				since: 1,
				steps: [{ op: "wait_for", text: "Never shown" }],
			}),
		);
		await Bun.sleep(20);
		engine.stop();
		const waited = await waiting;
		expect(waited.ended).toEqual({ index: 1, message: STOPPED });
		const stoppedAt = Date.now();
		for (const since of [undefined, 1, stoppedAt - 5_000])
			expect(
				(
					await engine.run(
						request(engine, {
							...(since === undefined ? {} : { since }),
							snapshot: {},
						}),
					)
				).error,
			).toEqual({ index: 0, message: STOPPED });
		await Bun.sleep(2);
		const again = await engine.run(
			request(engine, { since: Date.now(), snapshot: {} }),
		);
		expect(again.error).toBeUndefined();
		expect(again.snapshot?.outline).toContain("Waiting");
	});
});
