/**
 * Hover, a click at a point and drag (iteration 59, PR 7) in a real page,
 * `pages/pointer.html`; one of engine-cases.ts's cases.
 *
 * - A hover opens a menu the page opens on mouseenter, and its item is
 *   clicked by role and name in the same call (the event is synthetic:
 *   `isTrusted` false, which the page records).
 * - A click at a point of a canvas lands there (the page's `offsetX`),
 *   and the answer names the canvas.
 * - HTML drag and drop: the draggable card has a reference and
 *   `[draggable]`; a drag onto the "Done" heading by role and name moves
 *   it, through the page's own `setData` and `getData`.
 * - A knob the page drags with pointer events moves to a point.
 * - A point in a same-origin frame clicks its button; one in a frame of
 *   another site is refused, and so is a drag into it.
 * - Once the page, a scrolled area or a frame has scrolled since the last
 *   screenshot, a point in it is refused; what is still where it was is
 *   clicked: fixed or sticky, or in a list drawn anew. Not a list's row used again for
 *   another entry, nor one that is fixed in a transformed part.
 */

import { expect } from "bun:test";
import { VIEW_GLOBAL } from "../src/control/protocol.ts";
import { keepView, noteView } from "../src/control/view.ts";
import { type EnginePage, refOf } from "./engine-page.ts";

interface PointerState {
	hovered: number;
	saved: number;
	dots: [number, number][];
	moved: [string, string][];
	knob: number;
	trusted: boolean[];
}

/** The viewport point at `x`, `y` within the element `selector` names (CSS pixels). */
const pointIn = (h: EnginePage, selector: string, x: number, y: number) =>
	h.page<{ x: number; y: number }>(
		`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + ${x}, y: r.top + ${y} }; })()`,
	);

export async function pointing(h: EnginePage): Promise<void> {
	const state = () => h.page<PointerState>("window.pointerState");
	const text = (await h.snapshot()).outline;

	// A hover opens the menu; its item by role and name in the same call.
	const hovered = await h.act([
		{ op: "hover", ref: refOf(text, "File") },
		{ op: "click", ref: { role: "menuitem", name: "Save as" } },
	]);
	expect(hovered.error).toBeUndefined();
	expect(await state()).toMatchObject({
		hovered: 1,
		saved: 1,
		trusted: [false],
	});

	// A click at a point of the canvas: there, and the answer names the canvas.
	const dot = await pointIn(h, "#pad", 30, 40);
	const clicked = await h.act([{ op: "click", ref: dot }]);
	expect(clicked.error).toBeUndefined();
	// Within a pixel: a box at a fraction of a pixel rounds either way.
	const [dotted] = (await state()).dots;
	expect(Math.abs((dotted?.[0] ?? 0) - 30)).toBeLessThanOrEqual(1);
	expect(Math.abs((dotted?.[1] ?? 0) - 40)).toBeLessThanOrEqual(1);
	expect(clicked.steps[0]?.notes[0]).toBe('The point was on img "Pad".');

	// HTML drag and drop: the card has a reference; onto the heading "Done".
	const card =
		/clickable \[draggable\] \[(e\d+)\]:\n\s+- heading "Fix login bug"/.exec(
			text,
		)?.[1];
	expect(card).toBeDefined();
	const dropped = await h.act([
		{
			op: "drag",
			ref: card as string,
			to: { role: "heading", name: "Done" },
		},
	]);
	expect(dropped.error).toBeUndefined();
	expect(dropped.steps[0]?.notes).toEqual([]);
	expect((await state()).moved).toEqual([["bug", "done"]]);
	expect(
		await h.page("document.querySelector('#done #card-bug') !== null"),
	).toBe(true);

	// A knob the page drags with pointer events: to the track's far end.
	const end = await pointIn(h, "#track", 290, 12);
	const slid = await h.act([
		{ op: "drag", ref: refOf(text, "Volume"), to: end },
	]);
	expect(slid.error).toBeUndefined();
	expect((await state()).knob).toBe(100);

	// A same-origin frame: the point is in its document, its button clicked.
	const inFrame = await pointIn(h, "#same", 20, 12);
	const framed = await h.act([{ op: "click", ref: inFrame }]);
	expect(framed.error).toBeUndefined();
	expect(
		await h.page("document.getElementById('same').contentWindow.clicks"),
	).toBe(1);
	expect(framed.steps[0]?.notes[0]).toMatch(
		/^The point was on button "Button in a frame"/,
	);

	// A frame of another site: refused, a drag into it too.
	const inCross = await pointIn(h, "#cross", 20, 12);
	const cross = await h.act([{ op: "click", ref: inCross }]);
	expect(cross.error?.message).toMatch(
		/^The point \(\d+, \d+\) is in a frame of another site \(.+\): nothing was done\. To act there, call browser_snapshot with frame "f\d+" and give its page key with the same point\.$/,
	);
	const into = await h.act([
		{ op: "drag", ref: refOf(text, "Volume"), to: inCross },
	]);
	expect(into.error?.message).toMatch(/is in a frame of another site/);
}

/** What a screenshot does in the page (`worker/view.ts`), in the engine's world. */
const picture = (h: EnginePage) =>
	h.world<boolean>(
		`(() => { (${noteView})(${JSON.stringify(VIEW_GLOBAL)}, "r", 300); (${keepView})(${JSON.stringify(VIEW_GLOBAL)}, "r", Date.now()); return true; })()`,
	);

/**
 * A bar that sticks at the top, under a page's fixed header, with the page
 * scrolled to its end (Partner Center's "Save & Continue"); one that sticks
 * at the bottom under a fixed notice. A click scrolls to where the bar is
 * without sticking. One the header covers there too, and one under a
 * dialog's backdrop, are refused, and the page stays where it was.
 */
export async function stickyUnderHeader(h: EnginePage): Promise<void> {
	await h.page(`(() => {
		document.body.innerHTML = \`
			<header style="position: fixed; top: 0; left: 0; right: 0; height: 60px; background: #333; z-index: 9"><button style="width: 100%; height: 60px">Site menu</button></header>
			<button id="under" style="position: absolute; top: 5px; left: 5px">Under</button>
			<main style="padding-top: 80px">
				<div style="position: sticky; top: 0; background: #fff"><button id="save">Save form</button></div>
				<p style="height: 6000px">Form</p>
				<div style="position: sticky; bottom: 0; background: #fff"><button id="send">Next page</button></div>
				<p id="end" style="height: 80px">End</p>
			</main>
			<footer style="position: fixed; bottom: 0; left: 0; right: 0; height: 60px; background: #ddd; z-index: 9">Notice</footer>\`;
		window.hits = [];
		for (const id of ["under", "save", "send"])
			document.getElementById(id).onclick = () => window.hits.push(id);
		return true;
	})()`);
	const text = (await h.snapshot()).outline;
	await h.page("(scrollTo(0, 1e6), true)");
	const save = await h.act([{ op: "click", ref: refOf(text, "Save form") }]);
	expect(save.error).toBeUndefined();
	await h.page("(scrollTo(0, 0), true)");
	const send = await h.act([{ op: "click", ref: refOf(text, "Next page") }]);
	expect(send.error).toBeUndefined();
	const under = await h.act([{ op: "click", ref: refOf(text, "Under") }]);
	expect(under.error?.message).toBe(
		'Another element covers it: button "Site menu".',
	);
	expect(await h.page<string[]>("window.hits")).toEqual(["save", "send"]);

	// Covered without sticking too (the header grew), then by a backdrop: where
	// the first look had the page, half a screen from where it was.
	const refused = async (cover: string) => {
		await h.page(`(scrollTo(0, 3000), true)`);
		await h.page(
			`(window.far = 0, onscroll = () => { far = Math.max(far, Math.abs(scrollY - 3000)); }, true)`,
		);
		const click = await h.act([{ op: "click", ref: refOf(text, "Save form") }]);
		expect(click.error?.message).toContain(cover);
		const [at, height] = await h.page<[number, number]>(
			"[scrollY, innerHeight]",
		);
		expect(Math.abs(at - 3000)).toBeLessThanOrEqual(height / 2);
		// The page heard of no other place either: one that loads more at its end would.
		expect(
			await h.page<number>(
				"new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(far))))",
			),
		).toBeLessThanOrEqual(height / 2);
	};
	await h.page(
		`(document.querySelector("header").style.height = document.querySelector("header button").style.height = "130px", true)`,
	);
	await refused('button "Site menu"');
	await h.page(`(() => {
		document.querySelector("header").remove();
		document.body.insertAdjacentHTML("beforeend", '<div style="position: fixed; inset: 0; z-index: 10; background: rgba(0,0,0,.3)"><div role="dialog" aria-label="Sign in" style="margin: 40vh auto; width: 200px; background: #fff">Sign in</div></div>');
		return true;
	})()`);
	await refused('dialog "Sign in"');
}

export async function pointsAfterScrolling(h: EnginePage): Promise<void> {
	await h.page(`(() => {
		const parts = document.createElement("template");
		parts.innerHTML = \`
			<button id="fixed" style="position: fixed; right: 0; top: 0; width: 80px; height: 30px">Fixed</button>
			<div id="area" style="height: 100px; width: 200px; overflow: auto"><div id="shadow"></div></div>
			<div style="height: 3000px"></div>\`;
		document.body.prepend(parts.content);
		const root = document.getElementById("shadow").attachShadow({ mode: "open" });
		root.innerHTML = '<button style="display: block; width: 150px; height: 400px">Tall</button>';
		window.hits = [];
		document.getElementById("fixed").onclick = () => window.hits.push("fixed");
		root.querySelector("button").onclick = () => window.hits.push("tall");
		return true;
	})()`);
	await h.snapshot();
	const hits = () => h.page<string[]>("window.hits");
	const tall = await pointIn(h, "#area", 50, 50);
	const fixed = await pointIn(h, "#fixed", 20, 10);
	const click = async (at: { x: number; y: number }) =>
		(await h.act([{ op: "click", ref: at }])).error?.message;
	const scrolled =
		/^The page has scrolled since the last screenshot, .+ at the point \(\d+, \d+\) now: this step did nothing\./;
	const scroll = (expression: string) => h.page(`(${expression}, true)`);

	// No screenshot yet: a point is taken as it is.
	await scroll("scrollTo(0, 20)");
	expect(await click(tall)).toBeUndefined();
	await picture(h);
	expect(await click(tall)).toBeUndefined();
	expect(await hits()).toEqual(["tall", "tall"]);

	// The page scrolled: not the point, but what is fixed on the screen.
	await scroll("scrollTo(0, 40)");
	expect(await click(tall)).toMatch(scrolled);
	expect(await click(fixed)).toBeUndefined();
	expect(await hits()).toEqual(["tall", "tall", "fixed"]);
	// Back where it was, or a new screenshot: taken again.
	await scroll("scrollTo(0, 20)");
	expect(await click(tall)).toBeUndefined();

	// An area around the point, from inside its shadow root.
	await scroll("document.getElementById('area').scrollTop = 60");
	expect(await click(tall)).toMatch(scrolled);
	await picture(h);
	expect(await click(tall)).toBeUndefined();

	// A frame of the same site; one of another is told apart before its own refusal.
	for (const [frame, then] of [
		["same", undefined],
		["cross", /is in a frame of another site/],
	] as const) {
		await scroll(`document.getElementById("${frame}").scrollIntoView()`);
		await picture(h);
		// The two are side by side: each needs a scroll of its own.
		await scroll("scrollBy(0, -30)");
		const at = await pointIn(h, `#${frame}`, 20, 12);
		expect(await click(at)).toMatch(scrolled);
		await picture(h);
		if (then === undefined) expect(await click(at)).toBeUndefined();
		else expect(await click(at)).toMatch(then);
	}
	// The frame's own page.
	await scroll(
		`(() => { const d = document.getElementById("same").contentDocument; d.body.style.height = "2000px"; d.scrollingElement.scrollTop = 10; })()`,
	);
	await scroll("document.getElementById('same').scrollIntoView()");
	await picture(h);
	const now = await pointIn(h, "#same", 20, 12);
	await scroll(
		`document.getElementById("same").contentDocument.scrollingElement.scrollTop = 14`,
	);
	expect(await click(now)).toMatch(scrolled);
}

export async function pointsWhereNothingMoved(h: EnginePage): Promise<void> {
	await h.page(`(() => {
		const row = (n) => '<li style="height: 40px"><span>Entry ' + n + '</span> <button>Open</button></li>';
		window.rows = (from, to) => Array.from({ length: to - from }, (_, i) => row(from + i)).join("");
		document.body.innerHTML = \`
			<div id="bar" style="position: sticky; top: 0; height: 40px; background: #fff"><button>Menu</button></div>
			<ul id="feed" style="margin: 0; padding: 0; list-style: none">\${window.rows(0, 60)}</ul>
			<ul id="list" style="position: fixed; right: 0; top: 60px; width: 200px; height: 200px; overflow: auto; margin: 0; padding: 0; background: #fff">\${window.rows(0, 40)}</ul>
			<div style="transform: translateZ(0)"><button id="one" style="position: fixed; left: 300px; top: -2000px; height: 40px">One</button><button id="two" style="position: fixed; left: 300px; top: -1960px; height: 40px">Two</button></div>\`;
		window.hits = [];
		document.addEventListener("click", (event) => window.hits.push((event.target.closest("li") ?? event.target).textContent.trim()));
		return true;
	})()`);
	await h.snapshot();
	const hits = () => h.page<string[]>("window.hits.splice(0)");
	const error = async (at: { x: number; y: number }) =>
		(await h.act([{ op: "click", ref: at }])).error?.message;
	const scrolled = /^The page has scrolled since the last screenshot/;
	const scroll = (expression: string) => h.page(`(${expression}, true)`);

	// A bar that sticks to the top.
	await scroll("scrollTo(0, 400)");
	const stuck = await pointIn(h, "#bar button", 5, 5);
	await picture(h);
	await scroll("scrollTo(0, 600)");
	expect(await error(stuck)).toBeUndefined();
	expect(await hits()).toEqual(["Menu"]);

	// A fixed bar with an empty part, a drawer out of sight and a text longer than the window.
	await h.page(
		`(() => { const side = document.createElement("div"); side.id = "side"; side.style = "position: fixed; left: 420px; top: 60px; width: 100px; background: #fff"; side.innerHTML = '<div></div><p style="position: fixed; left: -500px; top: 0; width: 400px">Drawer</p><button>Side</button><div style="height: 5000px">Long</div>'; document.body.append(side); return true; })()`,
	);
	const side = await pointIn(h, "#side button", 5, 5);
	await picture(h);
	await scroll("scrollTo(0, 620)");
	expect(await error(side)).toBeUndefined();
	expect(await hits()).toEqual(["Side"]);
	await scroll("document.getElementById('side').remove()");

	// Entries that come in above: the browser keeps in place what shows. It
	// cannot be told from a log that follows its end and uses its rows again,
	// so it is refused, and the answer names the way that works: a reference.
	const entry = await pointIn(h, "#feed li:nth-child(20) button", 5, 5);
	await picture(h);
	const from = await h.page<number>("scrollY");
	await scroll(
		"document.getElementById('feed').insertAdjacentHTML('afterbegin', window.rows(100, 103))",
	);
	// It does so with the next frame.
	await h.page(
		"new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))",
	);
	expect(await h.page<number>("scrollY")).toBe(from + 120);
	expect(await error(entry)).toMatch(
		/or use a reference from browser_snapshot\.$/,
	);
	expect(await hits()).toEqual([]);

	// A list drawn anew at the same place.
	await scroll("document.getElementById('list').scrollTop = 80");
	const listed = await pointIn(h, "#list li:nth-child(4) button", 5, 5);
	await picture(h);
	await scroll(
		"(() => { const old = document.getElementById('list'); const list = old.cloneNode(true); old.replaceWith(list); list.scrollTop = 80; })()",
	);
	expect(await error(listed)).toBeUndefined();
	expect(await hits()).toEqual(["Entry 3 Open"]);

	// Its rows used again for other entries, each at the place of another.
	await picture(h);
	await scroll(
		"(() => { const list = document.getElementById('list'); const rows = [...list.children]; for (const row of rows.slice(0, 2)) list.append(row); list.scrollTop = 160; for (const [i, row] of [...list.children].entries()) row.firstChild.textContent = 'Entry ' + i; })()",
	);
	expect(await error(listed)).toMatch(scrolled);

	// Rows used again on a scroll by whole rows, at the very places of others,
	// each with a "Delete" at the point; and a canvas that sticks there.
	const row = {
		"text beside the button": "Entry <button>Delete</button>",
		"text in an attribute": '<i title="Entry"></i><button>Delete</button>',
		"a wrapper without a box":
			'<div style="display: contents"><b>Entry</b><button>Delete</button></div>',
		"a slotted button": "<x-row><b>Entry</b><button>Delete</button></x-row>",
		"cells that stick to the left":
			'<b>Entry</b><span style="position: sticky; left: 0"><button>Delete</button></span>',
	};
	await h.page(`(() => {
		customElements.define("x-row", class extends HTMLElement {
			constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = "<div><slot></slot></div>"; }
		});
		return true;
	})()`);
	const again = async (inner: string) => {
		await h.page(`(() => {
			const list = document.getElementById("list");
			list.innerHTML = '<div style="height: 4000px; position: relative"><div id="slice" style="position: absolute; left: 0; top: 0; width: 100%">' + Array(8).fill('<div class="again" style="height: 40px">' + ${JSON.stringify(inner)} + '</div>').join("") + '</div></div>';
			const templates = [...document.querySelectorAll(".again")].map((row) => row.innerHTML);
			window.draw = (first) => {
				list.scrollTop = first * 40;
				document.getElementById("slice").style.top = first * 40 + "px";
				for (const [i, row] of [...document.querySelectorAll(".again")].entries()) {
					const walk = document.createTreeWalker(row, 5);
					while (walk.nextNode()) {
						const node = walk.currentNode;
						if (node.nodeType === 3 && node.nodeValue.includes("Entry")) node.nodeValue = "Entry " + (first + i);
						if (node.nodeType === 1 && node.title) node.title = "Entry " + (first + i);
					}
				}
			};
			window.draw(0);
			return templates.length;
		})()`);
		const at = await pointIn(h, ".again:nth-child(3) button", 5, 5);
		await picture(h);
		await scroll("window.draw(10)");
		return at;
	};
	for (const [what, inner] of Object.entries(row))
		expect([what, await error(await again(inner))]).toEqual([
			what,
			expect.stringMatching(scrolled),
		]);
	await h.page(
		`(() => { const list = document.getElementById("list"); list.scrollTop = 0; list.innerHTML = '<div style="height: 4000px"><canvas id="cells" width="180" height="200" style="position: sticky; top: 0; display: block"></canvas></div>'; return true; })()`,
	);
	const cell = await pointIn(h, "#cells", 50, 50);
	await picture(h);
	await scroll("document.getElementById('list').scrollTop = 400");
	expect(await error(cell)).toMatch(scrolled);
	expect(await hits()).toEqual([]);

	// Fixed in a transformed part: it scrolls with the page.
	await scroll(
		"(() => { const top = document.getElementById('one').getBoundingClientRect().top; scrollBy(0, top - 300); })()",
	);
	const one = await pointIn(h, "#one", 5, 5);
	await picture(h);
	await scroll("scrollBy(0, 40)");
	expect(await error(one)).toMatch(scrolled);
	expect(await hits()).toEqual([]);
}

/** A long list the browser lays out only where it shows: noting it does not lay out the rest. */
export async function longListIsNoted(h: EnginePage): Promise<void> {
	await h.page(`(() => {
		document.body.innerHTML = Array.from({ length: 3000 }, (_, i) => '<div style="content-visibility: auto; contain-intrinsic-size: auto 60px"><p>Entry <b>' + i + '</b></p><p><i>more</i> <button>Open</button></p></div>').join("");
		return document.body.offsetHeight > 0;
	})()`);
	const began = performance.now();
	await picture(h);
	const took = performance.now() - began;
	// Laid out whole, it takes over a second.
	expect(took).toBeLessThan(600);

	// Nor does the check, with the list fixed and the page scrolled.
	await h.page(
		`(() => { const list = document.createElement("div"); list.id = "long"; list.style = "position: fixed; inset: 0 auto 0 0; width: 300px; overflow: hidden; background: #fff"; list.append(...document.body.children); document.body.append(list); document.body.style.height = "3000px"; scrollTo(0, 100); return true; })()`,
	);
	await h.snapshot();
	const at = await pointIn(h, "#long button", 5, 5);
	await picture(h);
	await h.page("(scrollTo(0, 200), true)");
	const checking = performance.now();
	await h.world(
		`globalThis[${JSON.stringify(VIEW_GLOBAL)}].seen.moved(document.elementFromPoint(${at.x}, ${at.y}))`,
	);
	expect(performance.now() - checking).toBeLessThan(600);
	expect(
		await h.world<boolean>(
			`globalThis[${JSON.stringify(VIEW_GLOBAL)}].seen !== undefined`,
		),
	).toBe(true);
}
