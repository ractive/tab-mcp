/**
 * `wait_for` in one element (`in`), and the waits after a step the user
 * allowed, on happy-dom with short waits.
 */

import { describe, expect, test } from "bun:test";
import { ALLOWED_BATCH, ALLOWED_ONE, Engine } from "../src/control/engine.ts";
import type { RunRequest, Step } from "../src/control/protocol.ts";
import { $, PAGE, testPages } from "./control-dom.ts";

const { page } = testPages();

const fast = {
	layout: false,
	waits: {
		reaction: 5,
		late: 20,
		quiet: 5,
		cap: 100,
		scroll: 1,
		ready: 200,
		poll: 2,
		waitFor: 100,
	},
} as const;

const run = (engine: Engine, steps: Step[], more: Partial<RunRequest> = {}) =>
	engine.run({
		key: engine.key,
		origin: new URL(PAGE).origin,
		href: PAGE,
		ask: "risky",
		steps,
		...more,
	});

const refOf = (text: string, name: string) => {
	const found = text.split("\n").find((l) => l.includes(`"${name}"`));
	const ref = /\[(e\d+)\]/.exec(found ?? "")?.[1];
	if (!ref) throw new Error(`no ref for ${name} in\n${text}`);
	return ref;
};

describe("wait_for in one element", () => {
	/** Two entries of a list, two sections and a dialog, whose words are alike. */
	const alike = () => {
		const document = page(`
			<section aria-label="Billing"><p id="billing">Saved</p></section>
			<section aria-label="Shipping"><p id="shipping">Draft</p></section>
			<ul>
				<li><button id="a">Parcel A</button> <span id="a-state">Sent</span></li>
				<li><button id="b">Parcel B</button> <span id="b-state">Waiting</span></li>
			</ul>
			<div role="dialog" aria-label="Rename" id="dialog"><p id="hint">Type a name</p><button>OK</button></div>
			<button>OK</button>`);
		return { document, engine: new Engine(document, fast) };
	};
	const shipping = { role: "region", name: "Shipping" };
	const rename = { role: "dialog", name: "Rename" };

	test("the same words elsewhere do not count: it waits until they show in the element", async () => {
		const { document, engine } = alike();
		// The page has the words, so a wait without `in` passes at once.
		const anywhere = await run(engine, [{ op: "wait_for", text: "Saved" }]);
		expect(anywhere.error).toBeUndefined();
		const not = await run(engine, [
			{ op: "wait_for", text: "Saved", within: shipping },
		]);
		expect(not.error).toEqual({
			index: 0,
			message: '“Saved” did not show in region "Shipping" within 0.1 s.',
		});
		setTimeout(() => {
			$(document, "#shipping").textContent = "Saved";
		}, 15);
		const later = await run(engine, [
			{ op: "wait_for", text: "Saved", within: shipping },
		]);
		expect(later.error).toBeUndefined();
		expect(later.steps[0]?.notes).toEqual([]);
	});

	test("gone, and a role and name, in the element only", async () => {
		const { document, engine } = alike();
		const ok = { role: "button", name: "OK" };
		const there = await run(engine, [
			{ op: "wait_for", named: ok, within: rename },
		]);
		expect(there.error).toBeUndefined();
		const stays = await run(engine, [
			{ op: "wait_for", named: ok, gone: true, within: rename },
		]);
		expect(stays.error?.message).toBe(
			'button "OK" still showed in dialog "Rename" after 0.1 s.',
		);
		// Gone from the dialog, though the page has another one.
		setTimeout(() => $(document, "#dialog button").remove(), 15);
		const gone = await run(engine, [
			{ op: "wait_for", named: ok, gone: true, within: rename },
		]);
		expect(gone.error).toBeUndefined();
		// An element is not in itself.
		const self = await run(engine, [
			{ op: "wait_for", named: rename, within: rename },
		]);
		expect(self.error?.message).toContain("did not show in dialog");
	});

	test("an element that does not show yet is waited for; one that is not there says so", async () => {
		const { document, engine } = alike();
		const done = { role: "dialog", name: "Done" };
		setTimeout(() => {
			$(document, "#hint").textContent = "Order 7";
			$(document, "#dialog").setAttribute("aria-label", "Done");
		}, 15);
		const shown = await run(engine, [
			{ op: "wait_for", text: "Order 7", within: done },
		]);
		expect(shown.error).toBeUndefined();
		const missing = await run(engine, [
			{ op: "wait_for", text: "Order 7", within: rename },
		]);
		expect(missing.error?.message).toBe(
			'“Order 7” did not show in dialog "Rename" within 0.1 s. No dialog "Rename" shows in the page now.',
		);
		// A closed dialog shows nothing; the note tells a wrong name from it.
		const gone = await run(engine, [
			{ op: "wait_for", text: "Order 7", gone: true, within: rename },
		]);
		expect(gone.error).toBeUndefined();
		expect(gone.steps[0]?.notes).toEqual([
			'No dialog "Rename" shows in the page now.',
		]);
	});

	test("several elements of that name: neither shown nor gone, and the error lists them", async () => {
		const document = page(
			`<section aria-label="Step"><p>Done</p></section><section aria-label="Step"><p>Open</p></section>`,
		);
		const engine = new Engine(document, fast);
		const within = { role: "region", name: "Step" };
		for (const step of [
			{ op: "wait_for", text: "Done", within },
			{ op: "wait_for", text: "Never there", gone: true, within },
		] as const) {
			const result = await run(engine, [step]);
			expect(result.error?.message).toContain(
				'2 elements show as region "Step", so none was looked in: ',
			);
		}
	});

	test("by reference: the element itself, though its words change as the page is used", async () => {
		// Rows named by their first cell only, as a grid's often are.
		const document = page(`
			<table><tbody>
				<tr id="r1" tabindex="0"><td>Mon</td><td>08:00 16:00</td></tr>
				<tr id="r2" tabindex="0"><td>Mon</td><td id="time">-</td></tr>
			</tbody></table>
			<button id="fill">Fill</button>`);
		$(document, "#r1").addEventListener("click", () => {});
		$(document, "#fill").addEventListener("click", () => {
			$(document, "#fill").textContent = "Filled";
			setTimeout(() => {
				$(document, "#time").textContent = "08:00 16:00";
			}, 15);
		});
		const engine = new Engine(document, fast);
		const lines = engine
			.snapshot()
			.outline.split("\n")
			.filter((line) => /- row .*\[e/.test(line));
		const second = /\[(e\d+)\]/.exec(lines[1] ?? "")?.[1] ?? "";
		expect(second).not.toBe("");
		const early = await run(engine, [
			{ op: "wait_for", text: "08:00 16:00", within: second },
		]);
		expect(early.error?.message).toBe(
			`“08:00 16:00” did not show in ${second} within 0.1 s.`,
		);
		const filled = await run(engine, [
			{ op: "click", ref: { role: "button", name: "Fill" } },
			{ op: "wait_for", text: "08:00 16:00", within: second },
			// The row was read again meanwhile: its reference still means it here.
			{ op: "wait_for", text: "-", gone: true, within: second, timeout: 50 },
		]);
		expect(filled.error).toBeUndefined();
		expect(filled.steps).toHaveLength(3);
	});

	test("by reference: an element the page drew again is not known to be the same, so nothing is said to be gone", async () => {
		const { document, engine } = alike();
		const text = engine.snapshot().outline;
		const parcel = refOf(text, "Parcel B");
		setTimeout(() => {
			const old = $(document, "#b");
			old.replaceWith(old.cloneNode(true));
		}, 15);
		const result = await run(engine, [
			{ op: "wait_for", text: "Parcel B", gone: true, within: parcel },
		]);
		expect(result.error?.message).toStartWith(
			`${parcel} is no longer in the page: the page took it away or drew it again`,
		);
		// Gone before the wait began: as for any step, with the page as it is now.
		const stale = await run(engine, [
			{ op: "wait_for", text: "Parcel B", within: parcel },
		]);
		expect(stale.error?.stale).toBe("page");
		const unknown = await run(engine, [
			{ op: "wait_for", text: "Parcel B", within: "e999" },
		]);
		expect(unknown.error?.message).toStartWith("No element e999 in this page.");
	});

	test("by reference: an element the page now uses for another entry is named", async () => {
		const { document, engine } = alike();
		const parcel = refOf(engine.snapshot().outline, "Parcel A");
		$(document, "#a").textContent = "Parcel C";
		const result = await run(engine, [
			{ op: "wait_for", text: "Parcel C", within: parcel },
		]);
		expect(result.error).toBeUndefined();
		expect(result.steps[0]?.notes).toEqual([
			`${parcel} is now button "Parcel C" in "Sent".`,
		]);
	});

	test("by reference: still that element after the words around it or its role changed", async () => {
		const document = page(
			`<ul><li><span id="state">Open</span> <button id="b">Parcel</button></li></ul><button id="go">Go</button>`,
		);
		$(document, "#go").addEventListener("click", () => {
			$(document, "#state").textContent = "Closed";
			setTimeout(() => {
				$(document, "#b").setAttribute("role", "switch");
				$(document, "#b").textContent = "Parcel sent";
			}, 15);
		});
		const engine = new Engine(document, fast);
		const parcel = refOf(engine.snapshot().outline, "Parcel");
		const result = await run(engine, [
			{ op: "click", ref: { role: "button", name: "Go" } },
			{ op: "wait_for", text: "Parcel", within: parcel },
			{ op: "wait_for", text: "sent", within: parcel },
			{ op: "wait_for", text: "sent", within: parcel },
		]);
		expect(result.error).toBeUndefined();
		expect(result.steps).toHaveLength(4);
		// Acting on it is another matter: the page may use it for another entry.
		const click = await run(engine, [{ op: "click", ref: parcel }]);
		expect(click.error?.stale).toBe("page");
	});

	test("by reference: hidden, itself or by what it is in, its words do not show", async () => {
		for (const hide of ["#b", "#around"]) {
			const document = page(
				`<div id="around"><button id="b">Loading</button></div><p>Else</p>`,
			);
			const engine = new Engine(document, fast);
			const within = refOf(engine.snapshot().outline, "Loading");
			setTimeout(() => {
				$(document, hide).setAttribute("style", "display: none");
			}, 15);
			const gone = await run(engine, [
				{ op: "wait_for", text: "Loading", gone: true, within },
			]);
			expect(gone.error).toBeUndefined();
			const shown = await run(engine, [
				{ op: "wait_for", text: "Loading", within },
			]);
			expect(shown.error?.message).toContain("did not show in");
		}
	});

	test("by reference: the element is read by itself, so a page too long to read in time does not matter", async () => {
		const document = page(
			`<main>${"<p>Line</p>".repeat(3_000)}</main><button id="b">Parcel</button>`,
		);
		const engine = new Engine(document, { ...fast, budgetMs: 10 });
		expect(engine.snapshot().stopped).toBe(true);
		const b = $(document, "#b");
		const within = engine.refs.refFor(b, "button", "Parcel");
		setTimeout(() => {
			b.textContent = "Parcel sent";
		}, 15);
		const result = await run(engine, [
			{ op: "wait_for", text: "sent", within },
			{ op: "wait_for", text: "sent", gone: true, within, timeout: 50 },
		]);
		expect(result.steps).toHaveLength(1);
		expect(result.error?.message).toContain("still showed in");
	});

	test("by reference in a frame: not read at an address browser control never reads, nor once the frame is gone", async () => {
		const document = page(`<iframe id="f"></iframe>`);
		const frame = $(document, "#f") as HTMLIFrameElement;
		const inner = page(`<button id="b">Repo</button>`);
		let href = `${new URL(PAGE).origin}/frame`;
		let there = true;
		Object.defineProperty(frame, "contentDocument", { get: () => inner });
		Object.defineProperty(inner.defaultView, "frameElement", {
			get: () => (there ? frame : null),
		});
		Object.defineProperty(inner, "location", { get: () => ({ href }) });
		const engine = new Engine(document, fast);
		const within = refOf(engine.snapshot().outline, "Repo");
		const read = await run(engine, [{ op: "wait_for", text: "Repo", within }]);
		expect(read.error).toBeUndefined();
		href = "https://github.com/settings/tokens";
		$(inner, "#b").textContent = "Token abc";
		const refused = await run(engine, [
			{ op: "wait_for", text: "Token", within },
		]);
		expect(refused.error?.message).toStartWith("It is in a frame of the page.");
		expect(JSON.stringify(refused)).not.toContain("abc");
		href = `${new URL(PAGE).origin}/frame`;
		setTimeout(() => {
			there = false;
			frame.remove();
		}, 15);
		const gone = await run(engine, [
			{ op: "wait_for", text: "Token", gone: true, within },
		]);
		expect(gone.error?.message).toContain("is no longer in the page");
	});

	test("by reference: a control shown only on hover counts as showing, however the page hides its toolbar", async () => {
		for (const [hide, show] of [
			["visibility: hidden", "visibility: visible"],
			["display: none", "display: block"],
			["opacity: 0", "opacity: 1"],
		]) {
			const document = page(
				`<main>${"<p>Line</p>".repeat(1_500)}</main><style>.tools { ${hide} } .row:hover .tools { ${show} }</style><ul><li class="row">Mail <span class="tools"><button id="b">Archive</button></span></li></ul>`,
			);
			const engine = new Engine(document, { ...fast, budgetMs: 10 });
			expect(engine.snapshot().stopped).toBe(true);
			const b = $(document, "#b");
			const within = engine.refs.refFor(b, "button", "Archive");
			const there = await run(engine, [
				{ op: "wait_for", text: "Archive", within },
				{ op: "wait_for", text: "Archive", gone: true, within, timeout: 30 },
			]);
			expect(there.steps).toHaveLength(1);
			expect(there.error?.message).toContain("still showed in");
			// Hidden by the page itself, no pointer brings it up.
			$(document, ".tools").setAttribute("style", "display: none");
			const gone = await run(engine, [
				{ op: "wait_for", text: "Archive", gone: true, within },
			]);
			expect(gone.error).toBeUndefined();
		}
	});

	test("by reference: an element the page now uses for another row says which", async () => {
		const document = page(
			`<ul><li><b id="name">Alpha</b> <button id="b">Waiting</button></li></ul>`,
		);
		const engine = new Engine(document, fast);
		const within = refOf(engine.snapshot().outline, "Waiting");
		setTimeout(() => {
			$(document, "#name").textContent = "Beta";
			$(document, "#b").textContent = "Sent";
		}, 15);
		const result = await run(engine, [
			{ op: "wait_for", text: "Sent", within },
		]);
		expect(result.steps[0]?.notes).toEqual([
			`${within} is now button "Sent" in "Beta".`,
		]);
	});

	test("the address moved during the wait: nothing of the page is told", async () => {
		const { document, engine } = alike();
		const parcel = refOf(engine.snapshot().outline, "Parcel A");
		setTimeout(() => {
			document.defaultView?.history.pushState({}, "", "/settings/tokens");
			$(document, "#a").textContent = "Token abc";
		}, 15);
		const renamed = await run(engine, [
			{ op: "wait_for", text: "Token", within: parcel },
		]);
		expect(renamed.moved).toContain("/settings/tokens");
		expect(JSON.stringify(renamed)).not.toContain("abc");
		const other = page(
			`<ul><li>Row <section aria-label="Step">Done</section></li><li id="secret">Row <section aria-label="Step">Open</section></li></ul>`,
		);
		setTimeout(() => {
			other.defaultView?.history.pushState({}, "", "/settings/tokens");
			$(other, "#secret").insertAdjacentText("afterbegin", "Token abc ");
		}, 15);
		const several = await run(new Engine(other, fast), [
			{
				op: "wait_for",
				text: "Never",
				within: { role: "region", name: "Step" },
			},
		]);
		expect(several.error?.message).toContain("2 elements show as");
		expect(JSON.stringify(several)).not.toContain("abc");
	});

	test("a reference needs its page key", async () => {
		const { engine } = alike();
		const parcel = refOf(engine.snapshot().outline, "Parcel A");
		const { error } = await engine.run({
			origin: new URL(PAGE).origin,
			href: PAGE,
			ask: "risky",
			steps: [{ op: "wait_for", text: "Parcel A", within: parcel }],
		});
		expect(error?.message).toStartWith("A ref needs its page key");
	});
});

describe("the waits after a step the user allowed", () => {
	const order = (onSubmit?: (document: Document) => void) => {
		const document = page(
			`<form id="f"><button>Place order</button></form><p id="state">Cart</p><button id="more">More</button>`,
		);
		const done: string[] = [];
		$(document, "#f").addEventListener("submit", (e) => {
			e.preventDefault();
			done.push("order");
			$(document, "#state").textContent = "Sending";
			setTimeout(() => {
				$(document, "#state").textContent = "Order received";
			}, 15);
			onSubmit?.(document);
		});
		$(document, "#more").addEventListener("click", () => {
			done.push("more");
			$(document, "#more").textContent = "Less";
		});
		const engine = new Engine(document, fast);
		engine.snapshot();
		return { document, engine, done };
	};
	const place: Step = {
		op: "click",
		ref: { role: "button", name: "Place order" },
	};
	const more: Step = { op: "click", ref: { role: "button", name: "More" } };
	const received: Step = { op: "wait_for", text: "Order received" };
	const sent: Step = { op: "wait_for", text: "Sending", gone: true };
	/** Asks, and runs with the user's Allow. */
	const allow = async (
		engine: Engine,
		steps: Step[],
		ask: "risky" | "every" = "risky",
	) => {
		const { ask: question } = await run(engine, steps, { ask });
		if (!question) throw new Error("no question");
		return {
			question,
			result: await run(engine, steps, {
				ask,
				allowed: {
					index: question.index,
					token: question.token,
					...(question.steps ? { offset: 0 } : {}),
				},
			}),
		};
	};

	test("they still run, and nothing after them does", async () => {
		const { engine, done } = order();
		const { result } = await allow(engine, [
			place,
			sent,
			received,
			more,
			received,
		]);
		expect(result.error).toBeUndefined();
		expect(result.steps).toHaveLength(3);
		expect(result.ended).toEqual({ index: 3, message: ALLOWED_ONE });
		expect(done).toEqual(["order"]);
	});

	test("only waits after it: the batch is done; one that fails says so", async () => {
		const { engine } = order();
		const { result } = await allow(engine, [place, received]);
		expect(result.steps).toHaveLength(2);
		expect(result.ended).toBeUndefined();
		const other = order();
		const failed = await allow(other.engine, [
			place,
			{ op: "wait_for", text: "Shipped" },
			more,
		]);
		expect(failed.result.error?.index).toBe(1);
		expect(other.done).toEqual(["order"]);
	});

	test("an Allow for the whole batch: the same after its first risky step, and the question says where it stops", async () => {
		const { engine, done } = order();
		const { question, result } = await allow(
			engine,
			[place, sent, received, more],
			"every",
		);
		expect(question.stopsAfter).toBe(2);
		expect(result.steps).toHaveLength(3);
		expect(result.ended).toEqual({ index: 3, message: ALLOWED_BATCH });
		expect(done).toEqual(["order"]);
		const only = order();
		const all = await allow(only.engine, [place, sent, received], "every");
		expect(all.question.stopsAfter).toBeUndefined();
		expect(all.result.steps).toHaveLength(3);
	});

	test("the address moved: the next run does the waits and no other step, whatever the site's level", async () => {
		for (const ask of ["risky", "every"] as const) {
			const { document, engine, done } = order((page) =>
				page.defaultView?.history.pushState({}, "", "/orders/42"),
			);
			const steps = [place, received, more];
			const { result } = await allow(engine, steps, ask);
			expect(result.steps).toHaveLength(1);
			expect(result.ended).toBeUndefined();
			expect(result.moved).toContain("/orders/42");
			const message = ask === "risky" ? ALLOWED_ONE : ALLOWED_BATCH;
			expect(result.waitsOnly).toBe(message);
			const next = await run(engine, steps.slice(1), {
				ask,
				href: document.location.href,
				waitsOnly: message,
			});
			expect(next.ask).toBeUndefined();
			expect(next.steps).toHaveLength(1);
			expect(next.ended).toEqual({ index: 1, message });
			expect(done).toEqual(["order"]);
		}
	});

	test("the question names the element a wait looks in", async () => {
		const { engine } = order();
		const form = refOf(engine.snapshot().outline, "More");
		const { question } = await allow(
			engine,
			[
				more,
				{ op: "wait_for", text: "Less", within: form },
				{
					op: "wait_for",
					text: "Hello",
					within: { role: "dialog", name: "Later" },
				},
			],
			"every",
		);
		expect(question.steps?.map(({ target }) => target)).toEqual([
			"button “More”",
			"“Less” in button “More”",
			"“Hello” in dialog “Later”",
		]);
	});
});
