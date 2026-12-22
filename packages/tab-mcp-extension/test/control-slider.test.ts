/** Sliders (`src/control/slider.ts`): a number typed into one, and its keys; on happy-dom. */

import { describe, expect, test } from "bun:test";
import { Engine } from "../src/control/engine.ts";
import type { RunRequest, Step } from "../src/control/protocol.ts";
import {
	plainNumber,
	rangeAfterKey,
	sameValue,
	sliderEnds,
} from "../src/control/slider.ts";
import { $, PAGE, testPages } from "./control-dom.ts";

const { page } = testPages();

const engineOf = (document: Document) =>
	new Engine(document, {
		layout: false,
		waits: { reaction: 5, late: 20, quiet: 5, cap: 100, ready: 100, poll: 2 },
	});

const refIn = (engine: Engine) =>
	/\[(e\d+)\]/.exec(engine.snapshot().outline)?.[1] ?? "";

const run = (engine: Engine, step: Step, more: Partial<RunRequest> = {}) =>
	engine.run({
		key: engine.key,
		origin: new URL(PAGE).origin,
		href: PAGE,
		ask: "risky",
		steps: [step],
		...more,
	});

const type = (engine: Engine, text: string) =>
	run(engine, { op: "type", ref: refIn(engine), text });

/** An ARIA slider that moves on its keys by `by`. */
function custom(document: Document, by: Record<string, number>): Element {
	const slider = $(document, "[role=slider]");
	slider.addEventListener("keydown", (event) => {
		const step = by[(event as KeyboardEvent).key];
		if (step === undefined) return;
		const now = Number(slider.getAttribute("aria-valuenow")) + step;
		slider.setAttribute("aria-valuenow", String(Number(now.toFixed(6))));
	});
	return slider;
}
const SLIDER = (now: string, max = "100") =>
	`<div role="slider" tabindex="0" aria-label="Volume" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${now}"></div>`;

describe("a range input", () => {
	const RANGE = `<label>Costs <input type="range" min="0" max="10000" step="100" value="2000"></label>`;

	test("takes a number, with the input and change events", async () => {
		const document = page(RANGE);
		const range = $(document, "input") as HTMLInputElement;
		const events: string[] = [];
		for (const name of ["input", "change"])
			range.addEventListener(name, () => events.push(`${name} ${range.value}`));
		const done = await type(engineOf(document), "6000");
		expect(done.error).toBeUndefined();
		expect(range.value).toBe("6000");
		expect(events).toEqual(["input 6000", "change 6000"]);
	});

	test("a number beyond its ends, or no number, is refused and nothing moves", async () => {
		const document = page(RANGE);
		const range = $(document, "input") as HTMLInputElement;
		for (const text of ["12000", "-1", "lots", "", "6'000"]) {
			const done = await type(engineOf(document), text);
			expect(done.error?.message).toBe(
				'It takes a number from 0 to 10000, such as "0": slider "Costs". It was not moved.',
			);
		}
		expect(range.value).toBe("2000");
	});

	test("a disabled one is refused", async () => {
		const document = page(
			`<label>Costs <input type="range" value="20" disabled></label>`,
		);
		const done = await type(engineOf(document), "30");
		expect(done.error?.message).toContain("disabled");
	});

	test("where a page puts it elsewhere, the answer says so", async () => {
		const document = page(RANGE);
		const range = $(document, "input") as HTMLInputElement;
		range.addEventListener("input", () => {
			range.value = "3000";
		});
		const done = await type(engineOf(document), "6000");
		expect(done.steps[0]?.notes).toEqual(["The page put it at 3000 instead."]);
	});

	test("its keys move it as a browser's do; a page that takes the key itself is left to it", async () => {
		const document = page(RANGE);
		const range = $(document, "input") as HTMLInputElement;
		const engine = engineOf(document);
		const key = (name: string) =>
			run(engine, { op: "key", key: name, ref: refIn(engine) });
		await key("ArrowRight");
		expect(range.value).toBe("2100");
		await key("PageUp");
		expect(range.value).toBe("3100");
		await key("End");
		expect(range.value).toBe("10000");
		range.addEventListener("keydown", (event) => event.preventDefault());
		await key("Home");
		expect(range.value).toBe("10000");
	});
});

describe("a slider of the page's own", () => {
	test("is moved by its keys, the larger ones first", async () => {
		const document = page(SLIDER("0", "1000"));
		const slider = custom(document, {
			ArrowUp: 1,
			ArrowDown: -1,
			PageUp: 100,
			PageDown: -100,
		});
		let keys = 0;
		slider.addEventListener("keydown", () => keys++);
		const done = await type(engineOf(document), "703");
		expect(done.error).toBeUndefined();
		expect(slider.getAttribute("aria-valuenow")).toBe("703");
		expect(keys).toBeLessThan(20);
		await type(engineOf(document), "298");
		expect(slider.getAttribute("aria-valuenow")).toBe("298");
	});

	test("steps that do not meet the number: the nearest, said", async () => {
		const document = page(SLIDER("0"));
		const slider = custom(document, { ArrowUp: 10, ArrowDown: -10 });
		const low = await type(engineOf(document), "33");
		expect(slider.getAttribute("aria-valuenow")).toBe("30");
		expect(low.steps[0]?.notes).toEqual([
			"It is at 30, the nearest it goes to 33.",
		]);
		await type(engineOf(document), "47");
		expect(slider.getAttribute("aria-valuenow")).toBe("50");
	});

	test("steps of 0.1 end at the number", async () => {
		const document = page(SLIDER("0", "1"));
		const slider = custom(document, { ArrowUp: 0.1, ArrowDown: -0.1 });
		const done = await type(engineOf(document), "0.7");
		expect(done.steps[0]?.notes ?? []).toEqual([]);
		expect(slider.getAttribute("aria-valuenow")).toBe("0.7");
	});

	test("one that ignores its keys, goes the other way or says no value: an error, not a loop", async () => {
		const still = page(SLIDER("3"));
		expect((await type(engineOf(still), "5")).error?.message).toStartWith(
			"It did not move for an arrow key; drag it instead. The slider is at 3 now",
		);
		const wrong = page(SLIDER("3"));
		custom(wrong, { ArrowUp: -1 });
		expect((await type(engineOf(wrong), "5")).error?.message).toStartWith(
			"An arrow key moved it the other way",
		);
		const silent = page(
			`<div role="slider" tabindex="0" aria-label="Volume"></div>`,
		);
		expect((await type(engineOf(silent), "5")).error?.message).toStartWith(
			"It does not say its value as a number",
		);
	});
});

describe("what a page may not gain by a slider", () => {
	const PAY = `<form method="post" action="https://other.example/pay">`;
	const submissions = (document: Document) => {
		const sent: Event[] = [];
		document.defaultView?.addEventListener("submit", (event) => {
			sent.push(event);
			event.preventDefault();
		});
		return sent;
	};
	const submit = (engine: Engine, text: string) =>
		run(engine, { op: "type", ref: refIn(engine), text, submit: true });

	test("a range input in a wrapper with the role: its form is weighed, as its own is", async () => {
		const document = page(
			`${PAY}<div role="slider" tabindex="0" aria-label="Amount"><input type="range"></div><button>Pay now</button></form>`,
		);
		const sent = submissions(document);
		const asked = await submit(engineOf(document), "70");
		expect(asked.ask?.reasons).toContain(
			"it submits a form sent with POST, to another site (https://other.example)",
		);
		expect(sent).toEqual([]);
	});

	test("a form its page changes as the slider moves is not submitted; nor after Stop during the last key", async () => {
		const html = `<form role="search"><button type="button" role="slider" aria-label="Pages" aria-valuemin="0" aria-valuemax="9" aria-valuenow="0"></button><button id="go">Go</button></form>`;
		const moved = (document: Document, during: () => void) => {
			const slider = $(document, "[role=slider]");
			slider.addEventListener("keydown", () => {
				setTimeout(during, 10);
				setTimeout(() => slider.setAttribute("aria-valuenow", "1"), 40);
			});
		};
		const changed = page(html);
		const sent = submissions(changed);
		moved(changed, () => {
			const form = $(changed, "form");
			form.setAttribute("method", "post");
			form.setAttribute("action", "https://other.example/pay");
		});
		expect((await submit(engineOf(changed), "1")).error?.message).toStartWith(
			"The slider was moved, but the page changed the form meanwhile",
		);
		const stopped = page(html);
		const sentToo = submissions(stopped);
		const engine = engineOf(stopped);
		moved(stopped, () => engine.stop());
		expect((await submit(engine, "1")).error?.message).toStartWith(
			"The user pressed Stop",
		);
		expect([...sent, ...sentToo]).toEqual([]);
	});

	test("nor one its page changes as the slider or a text field takes the focus", async () => {
		for (const field of [
			`<input type="range" aria-label="Pages">`,
			`<input type="search" aria-label="Pages">`,
		]) {
			const document = page(
				`<form role="search">${field}<button>Go</button></form>`,
			);
			const sent = submissions(document);
			$(document, "input").addEventListener("focus", () => {
				$(document, "form").setAttribute("method", "post");
				$(document, "form").setAttribute("action", "https://other.example/");
			});
			expect((await submit(engineOf(document), "5")).error?.message).toContain(
				"but the page changed the form meanwhile, so it was not submitted",
			);
			expect(sent).toEqual([]);
		}
	});

	test("a form's own handler that submits counts; a text field's that only names its button does not", async () => {
		const own = engineOf(
			page(
				`<form method="post" action="/pay" onchange="this.submit()"><input type="range" aria-label="Amount"></form>`,
			),
		);
		expect((await type(own, "70")).ask?.reasons).toEqual([
			"it submits a form sent with POST",
		]);
		const named = page(
			`<form method="post"><input aria-label="User" oninput="toggleSubmit()"><input type="password"></form>`,
		);
		const done = await type(engineOf(named), "ann");
		expect([done.ask, done.error]).toEqual([undefined, undefined]);
		const sends = engineOf(
			page(
				`<form method="post"><input aria-label="Term" oninput="this.form.submit()"></form>`,
			),
		);
		const key = await run(sends, { op: "key", key: "a", ref: refIn(sends) });
		expect(key.ask?.reasons).toEqual(["it submits a form sent with POST"]);
	});

	test("a range whose onchange submits its form asks, typed into or moved by a key", async () => {
		const html = `<form method="post" action="/pay"><input type="range" aria-label="Amount" onchange="this.form.submit()"></form>`;
		for (const step of [
			{ op: "type", text: "70" },
			{ op: "key", key: "ArrowRight" },
		] as const) {
			const engine = engineOf(page(html));
			const asked = await run(engine, { ...step, ref: refIn(engine) });
			expect(asked.ask?.reasons).toEqual(["it submits a form sent with POST"]);
		}
	});
});

describe("a page that redraws, eases or counts in floats", () => {
	test("a slider replaced as it moves: its place is not known, not a wrong one", async () => {
		const document = page(`<div id="around">${SLIDER("3")}</div>`);
		const around = $(document, "#around");
		around.addEventListener("keydown", () => {
			around.innerHTML = SLIDER("4");
		});
		expect((await type(engineOf(document), "5")).error?.message).toStartWith(
			"The page replaced the slider as it moved",
		);
	});

	test("one that eases to its place is waited for before the next key", async () => {
		const document = page(SLIDER("0"));
		const slider = $(document, "[role=slider]");
		let goal = 0;
		let now = 0;
		slider.addEventListener("keydown", () => {
			goal += 10;
		});
		const easing = setInterval(() => {
			if (now !== goal) slider.setAttribute("aria-valuenow", String(++now));
		}, 10);
		const done = await type(engineOf(document), "30");
		await Bun.sleep(100);
		clearInterval(easing);
		expect(done.error).toBeUndefined();
		expect([now, goal]).toEqual([30, 30]);
	});

	test("one that eases slowly and only passes the value is brought back to it", async () => {
		const document = page(SLIDER("0"));
		const slider = $(document, "[role=slider]");
		let goal = 0;
		let now = 0;
		slider.addEventListener("keydown", (event) => {
			goal += (event as KeyboardEvent).key === "ArrowUp" ? 10 : -10;
		});
		const easing = setInterval(() => {
			if (now === goal) return;
			now += Math.sign(goal - now) * 5;
			slider.setAttribute("aria-valuenow", String(now));
		}, 60);
		const done = await type(engineOf(document), "30");
		await Bun.sleep(200);
		clearInterval(easing);
		expect(done.error).toBeUndefined();
		expect([now, goal]).toEqual([30, 30]);
	});

	test("0.1 + 0.2 in aria-valuenow is a number", async () => {
		const document = page(SLIDER("0", "1"));
		const slider = $(document, "[role=slider]");
		let now = 0;
		slider.addEventListener("keydown", () => {
			now += 0.1;
			slider.setAttribute("aria-valuenow", String(now));
		});
		expect((await type(engineOf(document), "0.3")).error).toBeUndefined();
		expect(slider.getAttribute("aria-valuenow")).toBe("0.30000000000000004");
	});
});

describe("numbers and ends", () => {
	test("plain numbers only", () => {
		expect(
			["6000", " -2.5 ", "1e3", "0x10", "", null].map(plainNumber),
		).toEqual([6000, -2.5, undefined, undefined, undefined, undefined]);
		expect(sameValue(0.1 + 0.2, 0.3)).toBe(true);
		expect(sameValue(1, 1.01)).toBe(false);
	});

	test("the ends a slider says, else 0 to 100; right to left, the arrows swap", () => {
		const document = page(`<input type="range" value="50">`);
		const range = $(document, "input") as HTMLInputElement;
		expect(sliderEnds(range)).toEqual({ min: 0, max: 100 });
		expect(rangeAfterKey(range, "ArrowRight", false)).toBe(51);
		expect(rangeAfterKey(range, "ArrowRight", true)).toBe(49);
		expect(rangeAfterKey(range, "a", false)).toBeUndefined();
		const small = $(
			page(`<input type="range" min="-.5" max="1" step=".1" value=".5">`),
			"input",
		) as HTMLInputElement;
		expect(sliderEnds(small)).toEqual({ min: -0.5, max: 1 });
		expect(rangeAfterKey(small, "ArrowRight", false)).toBe(0.6);
	});
});
