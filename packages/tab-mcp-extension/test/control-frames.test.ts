/**
 * Browser control in a frame of another site (iteration 62): how a frame
 * is named and found, where its points are, and the gate with two sites,
 * with the browser and the pages faked. At the end, the page's own frames
 * (same-origin), which the engine reads as part of it and judges by their
 * own address too (DEC-254).
 */

import { describe, expect, test } from "bun:test";
import { insideText } from "../src/action-text.ts";
import { Engine } from "../src/control/engine.ts";
import {
	frameLine,
	frameNameOf,
	framePath,
	hasUnnamedFrames,
	nameFrames,
	pathOfName,
	setOwnPath,
} from "../src/control/frame-path.ts";
import type {
	AskMode,
	RunRequest,
	RunResult,
	Step,
} from "../src/control/protocol.ts";
import { STOPPED } from "../src/control/protocol.ts";
import type { TargetTab } from "../src/tabs.ts";
import {
	AROUND_MOVED,
	BrowserControl,
	type ControlDeps,
	FRAME_COVERED,
	FRAME_GONE,
	FRAME_LEFT,
	FRAME_PLACE_UNKNOWN,
	FRAME_SCROLLED,
	FRAME_WITH_REF,
	noFrame,
	type PageTarget,
	type SiteAnswer,
} from "../src/worker/control.ts";
import {
	type FrameAt,
	type FrameChild,
	type FrameSeen,
	frameTab,
	fromThePage,
	placesOf,
} from "../src/worker/control-frames.ts";
import { insidePage } from "../src/worker/control-host.ts";
import { $, putInFrame, testPages } from "./control-dom.ts";

const DRIVE = "https://drive.example";
const GRID = "https://grid.example";
const TOP: TargetTab = { id: 1, url: `${DRIVE}/doc`, title: "Doc" };

const child = (
	part: number | string,
	more: Partial<FrameChild> = {},
): FrameChild => ({
	part: `${part}`,
	mark: `m${part}`,
	x: 0,
	y: 0,
	scaleX: 1,
	scaleY: 1,
	width: 800,
	height: 600,
	turned: false,
	...more,
});
const seen = (
	frameId: number,
	path: string,
	url: string,
	more: Partial<FrameSeen> = {},
): FrameSeen => ({
	frameId,
	documentId: `doc${frameId}`,
	path,
	url,
	title: "",
	state: "complete",
	children: [],
	...more,
});

describe("a frame's path", () => {
	test("in Firefox: from the page down, whatever a frame says itself; one no page shows has none", () => {
		// The page shows 7 and, in a closed shadow root, 5; from inside, 5 is the first.
		const frames = [
			seen(0, "", TOP.url, { children: [child(0, { frameId: 7 })] }),
			seen(5, "0", `${DRIVE}/shadow`),
			seen(7, "1", `${GRID}/app`, { children: [child(0, { frameId: 9 })] }),
			seen(9, "1.1", `${GRID}/inner`),
		];
		expect(fromThePage(frames).map((f) => [f.frameId, f.path])).toEqual([
			[0, ""],
			[7, "0"],
			[9, "0.0"],
		]);
		// The page around 9 does not answer (no access): neither it nor 9 is known.
		expect(
			fromThePage(frames.filter((f) => f.frameId !== 7)).map((f) => f.frameId),
		).toEqual([0]);
	});

	test("in Chrome: a frame's own word holds; one in a shadow root, and what is in it, comes from the page", () => {
		const lost = (frameId: number, url: string, children: FrameChild[]) => ({
			...seen(frameId, "", url, { children }),
			path: null,
		});
		const frames = [
			seen(0, "", TOP.url, {
				children: [child("s0", { frameId: 5 }), child(0), child("s1")],
			}),
			lost(5, `${GRID}/app`, [child(0, { frameId: 9 })]),
			seen(7, "0", `${GRID}/plain`),
			lost(9, `${GRID}/inner`, []),
			// It did not say which it is.
			lost(11, `${GRID}/silent`, []),
		];
		expect(fromThePage(frames, true).map((f) => [f.frameId, f.path])).toEqual([
			[0, ""],
			[5, "s0"],
			[9, "s0.0"],
			[7, "0"],
		]);
	});

	test("a word heard in one frame, from the page that said it, says which frame that is; repeated in another, or from another origin, it says nothing", () => {
		const said = new Map([
			["a", { page: 0, origin: DRIVE, part: "s0" }],
			["b", { page: 0, origin: DRIVE, part: "s1" }],
		]);
		const heard = (frameId: number, token: string, origin = DRIVE) => ({
			frameId,
			token,
			origin,
		});
		const found = (...words: ReturnType<typeof heard>[]) =>
			Object.fromEntries(placesOf(said, words, new Set([9])));
		expect(found(heard(5, "a"), heard(6, "b"))).toEqual({
			"0/s0": 5,
			"0/s1": 6,
		});
		// A word the extension did not say changes nothing.
		expect(found(heard(5, "a"), heard(5, "x"))).toEqual({ "0/s0": 5 });
		// Passed on to another frame, through the page around that one.
		expect(found(heard(7, "a", GRID))).toEqual({});
		expect(found(heard(5, "a"), heard(7, "a"))).toEqual({});
		// Passed on to a frame that is known, so was not told its own.
		expect(found(heard(9, "a"))).toEqual({});
		// Two words in one frame.
		expect(found(heard(5, "a"), heard(5, "b"))).toEqual({});
	});

	test("an engine in a frame starts its frames' paths at its own, as the worker says it", () => {
		const top: Record<string | number, unknown> = { length: 1 };
		const view: Record<string | number, unknown> = { length: 2, parent: top };
		top["parent"] = top;
		// What the page around counts from inside: another number.
		top[0] = {};
		const inner = {};
		view[0] = {};
		view[1] = inner;
		const document = { nodeType: 9, defaultView: view };
		const frame = {
			contentWindow: inner,
			ownerDocument: document,
			getRootNode: () => document,
		} as unknown as Element;
		expect(framePath(frame)).toBeUndefined();
		setOwnPath(view as unknown as Window, "0");
		expect(framePath(frame)).toBe("0.1");
		setOwnPath(view as unknown as Window);
		expect(framePath(frame)).toBeUndefined();
	});
});

describe("a frame's name", () => {
	test("is no number, so that a client that does not know the argument leaves it as it is; and names one path", () => {
		for (const path of ["0", "0.1", "0.10", "12.0.3", "s0", "0.s10.2"]) {
			const name = frameNameOf(path);
			expect(Number.isNaN(Number(name))).toBe(true);
			expect(pathOfName(name)).toBe(path);
		}
		for (const name of [
			"",
			"0",
			"f",
			"f0.",
			"f.1",
			"f-1",
			"f0 ",
			"F0",
			"f0a",
			"fs",
			"f0s",
			"fss0",
		])
			expect(pathOfName(name)).toBeUndefined();
	});

	test("the outline's line; a site its page does not say is filled in, and only there", () => {
		expect(frameLine(GRID, "0")).toBe(
			`frame of ${GRID}: browser_snapshot with frame "f0" reads it`,
		);
		expect(frameLine(GRID, undefined)).toBe(`frame of ${GRID}: cannot be read`);
		const outline = [
			`- ${frameLine(undefined, "0")}`,
			`  - ${frameLine(undefined, "1.2")}`,
			`- text: ${frameLine(undefined, "0")}`,
		].join("\n");
		expect(hasUnnamedFrames(outline)).toBe(true);
		const named = nameFrames(outline, (path) =>
			path === "0" ? GRID : undefined,
		).split("\n");
		expect(named[0]).toBe(`- ${frameLine(GRID, "0")}`);
		expect(named[1]).toBe(`  - ${frameLine(undefined, "1.2")}`);
		// The page's own text that looks like it stays.
		expect(named[2]).toBe(`- text: ${frameLine(undefined, "0")}`);
	});
});

describe("a frame as the tab a call works in", () => {
	test("its pages around, and its place through a scaled frame in another", () => {
		const frames = [
			seen(0, "", TOP.url, {
				children: [child(0, { x: 100, y: 50, scaleX: 2, scaleY: 2 })],
			}),
			seen(4, "0", `${GRID}/`, {
				children: [child(1, { x: 10, y: 20, width: 30, height: 40 })],
			}),
			seen(7, "0.1", "https://deep.example/"),
		];
		const tab = frameTab(TOP, frames, (one) => one.path === "0.1");
		expect(tab).toEqual({
			id: 1,
			url: "https://deep.example/",
			title: "",
			frame: {
				id: 7,
				documentId: "doc7",
				path: "0.1",
				around: [TOP.url, `${GRID}/`],
				through: [
					{ id: 0, documentId: "doc0", mark: "m0" },
					{
						id: 4,
						documentId: "doc4",
						mark: "m1",
						box: {
							x: 100,
							y: 50,
							scaleX: 2,
							scaleY: 2,
							width: 800,
							height: 600,
						},
					},
				],
				box: { x: 120, y: 90, scaleX: 2, scaleY: 2, width: 60, height: 80 },
			},
		});
	});

	test("a turned frame has no place; one in a page that cannot be read is not found, nor is the top page", () => {
		const turned = [
			seen(0, "", TOP.url, { children: [child(0, { turned: true })] }),
			seen(4, "0", `${GRID}/`),
		];
		const tab = frameTab(TOP, turned, (one) => one.path === "0");
		expect(tab?.frame?.id).toBe(4);
		expect(tab?.frame).not.toHaveProperty("box");
		const without = [
			seen(0, "", TOP.url),
			seen(7, "0.1", "https://deep.example/"),
		];
		expect(frameTab(TOP, without, (one) => one.path === "0.1")).toBeUndefined();
		expect(frameTab(TOP, without, () => true)?.frame?.path).not.toBe("");
	});
});

interface Fake {
	control: BrowserControl;
	runs: { target: PageTarget; request: RunRequest }[];
	asked: { origin: string; steps: boolean }[];
	answer: SiteAnswer["answer"];
	questions: string[];
	frames: FrameSeen[];
	levels: Record<string, AskMode>;
	answers: ((target: PageTarget) => Partial<RunResult> | undefined)[];
	off: string[];
	cancelled: [number, number | undefined][];
	top: TargetTab;
	/** The points the tab was asked about, and whether it shows the frame there. */
	shownAt: { x: number; y: number }[];
	shown: FrameAt;
}

/** The gate for a tab of `DRIVE` whose frame f0 is of `GRID`, at (100, 50). */
function fake(more: Partial<ControlDeps> = {}): Fake {
	const f = {
		runs: [],
		asked: [],
		answer: "site",
		questions: [],
		frames: [
			seen(0, "", TOP.url, { children: [child(0, { x: 100, y: 50 })] }),
			seen(4, "0", `${GRID}/sheet`),
		],
		levels: { [DRIVE]: "risky", [GRID]: "risky" },
		answers: [],
		off: [],
		cancelled: [],
		top: TOP,
		shownAt: [],
		shown: "shown",
	} as unknown as Fake;
	f.control = new BrowserControl({
		forCall: async () => f.top,
		getTab: async () => f.top,
		ownMember: () => "m_self",
		blocked: () => ({ relay: "https://relay.example", appHosts: [] }),
		sites: async () =>
			Object.fromEntries(
				Object.entries(f.levels).map(([origin, ask]) => [
					origin,
					{ ask, requested: false, since: 1 },
				]),
			),
		granted: async () => true,
		policyOff: () => false,
		run: async (target, request) => {
			f.runs.push({ target, request });
			const frameId = target.frameId ?? 0;
			const key = request.key ?? `p${frameId}aaaa`;
			return {
				result: {
					key,
					url: request.href,
					steps: request.steps.map(() => ({ notes: [] })),
					...(request.snapshot
						? {
								snapshot: {
									key,
									url: request.href,
									title: "",
									outline: `- ${frameLine(undefined, "0")}`,
									cut: 0,
									folded: 0,
									stopped: false,
								},
							}
						: {}),
					...f.answers.shift()?.(target),
				} as RunResult,
				documentId: `doc${frameId}`,
			};
		},
		ask: async (question) => {
			f.questions.push(question.origin);
			return true;
		},
		askSite: async (question) => {
			f.asked.push({
				origin: question.origin,
				steps: question.steps !== undefined,
			});
			if (f.answer === "site") f.levels[question.origin] = "risky";
			return { answer: f.answer };
		},
		switchOff: async (origin) => {
			f.off.push(origin);
		},
		cancelRun: async (tabId, _run, frameId) => {
			f.cancelled.push([tabId, frameId]);
		},
		frames: async () => f.frames,
		frameShownAt: async (_tab, points) => {
			f.shownAt.push(...points);
			return f.shown;
		},
		waitForLoad: async () => {},
		...more,
	});
	return f;
}

const CLIENT = {
	kind: "relay",
	grantId: "g1",
	id: "https://claude.ai/oauth",
	name: "Claude",
	host: "claude.ai",
} as const;
const signal = () => new AbortController().signal;
const click = (x: number, y: number) =>
	({ op: "click", ref: { x, y } }) as const;

describe("the gate in a frame of another site", () => {
	test("the page's outline names the frame's site; frame reads it; its key goes back to that document", async () => {
		const f = fake();
		const page = await f.control.snapshot({});
		expect(page.snapshot.outline).toBe(`- ${frameLine(GRID, "0")}`);
		const read = await f.control.snapshot({ frame: "0" });
		expect(read.snapshot.key).toBe("p4aaaa");
		expect(read.tab.frame?.path).toBe("0");
		expect(f.runs.at(-1)?.target).toMatchObject({ tabId: 1, frameId: 4 });
		await f.control.act(
			{ page: "p4aaaa", steps: [{ op: "click", ref: "e1" }] },
			signal(),
		);
		expect(f.runs.at(-1)?.target).toEqual({
			tabId: 1,
			frameId: 4,
			documentId: "doc4",
		});
		expect(f.runs.at(-1)?.request.origin).toBe(GRID);
	});

	test("points are the tab's: into the frame's own, none outside it, none where its place is not known", async () => {
		const f = fake();
		await f.control.snapshot({ frame: "0" });
		await f.control.act({ page: "p4aaaa", steps: [click(110, 70)] }, signal());
		// Named by the tab's point, which the AI app gave.
		expect(f.runs.at(-1)?.request.steps).toEqual([
			{ op: "click", ref: { x: 10, y: 20, inTab: { x: 110, y: 70 } } },
		]);
		expect(f.shownAt).toEqual([{ x: 110, y: 70 }]);
		const ran = f.runs.length;
		await expect(
			f.control.act({ page: "p4aaaa", steps: [click(99, 70)] }, signal()),
		).rejects.toThrow("is outside the frame this page key is of");
		f.frames[0]?.children.splice(0, 1, child(0, { turned: true }));
		await expect(
			f.control.act({ page: "p4aaaa", steps: [click(110, 70)] }, signal()),
		).rejects.toThrow(FRAME_PLACE_UNKNOWN);
		expect(f.runs).toHaveLength(ran);
	});

	test("a point where the page shows something over the frame does nothing; one is moved with a frame that moved while the user was asked", async () => {
		const f = fake();
		await f.control.snapshot({ frame: "0" });
		f.shown = "covered";
		const ran = f.runs.length;
		const act = () =>
			f.control.act(
				{ page: "p4aaaa", steps: [click(310, 70)], client: CLIENT },
				signal(),
			);
		await expect(act()).rejects.toThrow(FRAME_COVERED);
		f.shown = "scrolled";
		await expect(act()).rejects.toThrow(FRAME_SCROLLED);
		expect(f.runs).toHaveLength(ran);
		f.shown = "shown";
		f.answers.push(() => {
			f.frames[0]?.children.splice(0, 1, child(0, { x: 300, y: 50 }));
			return {
				steps: [],
				ask: {
					index: 0,
					verb: "click",
					target: "button",
					reasons: ["it says “delete”"],
					token: "t1",
				},
			};
		});
		await act();
		expect(f.runs.at(-1)?.request.steps).toEqual([
			{ op: "click", ref: { x: 10, y: 20, inTab: { x: 310, y: 70 } } },
		]);
	});

	test("the frame moved while the user was asked about the site: its points are placed where it is now; steps that ran before a covered point are told", async () => {
		const f = fake();
		await f.control.snapshot({ frame: "0" });
		f.levels = { [DRIVE]: "risky", [GRID]: "read" };
		const lifted = f.control.act(
			{ page: "p4aaaa", steps: [click(310, 70)], client: CLIENT },
			signal(),
		);
		f.frames[0]?.children.splice(0, 1, child(0, { x: 300, y: 50 }));
		await lifted;
		expect(f.runs.at(-1)?.request.steps).toEqual([
			{ op: "click", ref: { x: 10, y: 20, inTab: { x: 310, y: 70 } } },
		]);

		f.answers.push(() => {
			f.shown = "covered";
			return {
				steps: [{ notes: [] }],
				ask: {
					index: 1,
					verb: "click",
					target: "button",
					reasons: ["it says “delete”"],
					token: "t1",
				},
			};
		});
		const outcome = await f.control.act(
			{
				page: "p4aaaa",
				steps: [{ op: "click", ref: "e1" }, click(310, 70)],
				client: CLIENT,
			},
			signal(),
		);
		expect(outcome.steps).toHaveLength(1);
		expect(outcome.error).toBe(FRAME_COVERED);
		expect(outcome.failed).toBe(1);
	});

	test("a page whose frames do not answer (one behind a dialog): the AI app's cancel and Stop end the call, and the next one runs", async () => {
		let hang = false;
		const f = fake();
		const frames = () =>
			hang ? new Promise<never>(() => {}) : Promise.resolve(f.frames);
		const g = fake({ frames });
		await g.control.snapshot({ frame: "0" });
		hang = true;
		const cancel = new AbortController();
		const cancelled = g.control.snapshot({ client: CLIENT }, cancel.signal);
		await Bun.sleep(5);
		cancel.abort(new Error("cancelled"));
		await expect(cancelled).rejects.toThrow("cancelled");
		const stopped = g.control.snapshot(
			{ frame: "0", client: CLIENT },
			signal(),
		);
		await Bun.sleep(5);
		await g.control.stop(1, DRIVE, true);
		await expect(stopped).rejects.toThrow(STOPPED);
		hang = false;
		expect((await g.control.snapshot({})).snapshot.key).toBe("p0aaaa");
	});

	test("frames that do not answer in time: the page is read with its frame unnamed", async () => {
		const f = fake({ frames: () => new Promise<never>(() => {}) });
		const read = await f.control.snapshot({});
		expect(read.snapshot.outline).toBe(`- ${frameLine(undefined, "0")}`);
	});

	test("the page around moved as the overlay came: nothing is read in the frame", async () => {
		const f = fake();
		f.answers.push(() => ({
			moved: `${DRIVE}/oauth/authorize?client_id=1&redirect_uri=x`,
		}));
		await expect(
			f.control.snapshot({ frame: "0", app: "claude.ai" }),
		).rejects.toThrow(AROUND_MOVED);
		expect(f.runs).toHaveLength(1);
	});

	test("Stop while the frame's question is open turns both sites off", async () => {
		const f = fake({
			askSite: (_question, ends) =>
				new Promise((resolve) =>
					ends.addEventListener("abort", () => resolve({ answer: "deny" })),
				),
		});
		f.levels = { [DRIVE]: "risky" };
		const reading = f.control.snapshot(
			{ frame: "0", client: CLIENT },
			signal(),
		);
		await Bun.sleep(5);
		await f.control.stop(1, DRIVE, true);
		await expect(reading).rejects.toThrow(STOPPED);
		expect(f.off).toEqual([DRIVE, GRID]);
	});

	test("a question names both sites, whichever it is about; one site alone where both are the same", () => {
		const tab = frameTab(
			TOP,
			[seen(0, "", TOP.url), seen(4, "0", `${GRID}/sheet`)],
			() => true,
		) as TargetTab;
		const said = (origin: string, of = tab) =>
			insideText(new URL(origin).host, insidePage(of, origin));
		expect(said(GRID)).toBe("grid.example, inside drive.example");
		expect(said(DRIVE)).toBe("drive.example, for its frame of grid.example");
		expect(said(DRIVE, TOP)).toBe("drive.example");
		expect(said(DRIVE, { ...tab, url: `${DRIVE}/inner` })).toBe(
			"drive.example",
		);
	});

	test("the lower level of the two sites holds", async () => {
		for (const [drive, grid] of [
			["every", "risky"],
			["risky", "every"],
		] as const) {
			const f = fake();
			f.levels = { [DRIVE]: drive, [GRID]: grid };
			await f.control.snapshot({ frame: "0" });
			expect(f.runs.at(-1)?.request.ask).toBe("every");
		}
	});

	test("without a level on either, nothing is read and the refusal names the site", async () => {
		for (const missing of [DRIVE, GRID]) {
			const f = fake();
			delete f.levels[missing];
			await expect(f.control.snapshot({ frame: "0" })).rejects.toThrow(
				new URL(missing).host,
			);
			expect(f.runs).toHaveLength(0);
		}
	});

	test("each site below the level is asked about, the page's first; the steps are in the last question; a no ends it", async () => {
		for (const answer of ["site", "once"] as const) {
			const f = fake();
			f.answer = answer;
			f.levels = {};
			await f.control.snapshot({ frame: "0", client: CLIENT }, signal());
			expect(f.asked.map((one) => one.origin)).toEqual([DRIVE, GRID]);
			f.asked.length = 0;
			f.levels = { [DRIVE]: "read", [GRID]: "read" };
			f.answers.push(() => ({
				steps: [],
				ask: {
					index: 0,
					verb: "click",
					target: "cell",
					reasons: [],
					token: "t1",
				},
			}));
			await f.control.act(
				{
					page: "p4aaaa",
					steps: [{ op: "click", ref: "e1" }],
					client: CLIENT,
				},
				signal(),
			);
			expect(f.asked).toEqual([
				{ origin: DRIVE, steps: false },
				{ origin: GRID, steps: true },
			]);
		}
		const f = fake();
		f.answer = "deny";
		f.levels = {};
		await expect(
			f.control.snapshot({ frame: "0", client: CLIENT }, signal()),
		).rejects.toThrow("drive.example");
		expect(f.asked).toHaveLength(1);
		expect(f.runs).toHaveLength(0);
	});

	test("a blocked page around the frame blocks it", async () => {
		const f = fake();
		f.top = { id: 1, url: "https://github.com/login", title: "" };
		f.levels["https://github.com"] = "risky";
		await expect(f.control.snapshot({ frame: "0" })).rejects.toThrow("sign-in");
		expect(f.runs).toHaveLength(0);
	});

	test("a frame in a checkout page is weighed as one", async () => {
		const f = fake();
		f.top = { id: 1, url: `${DRIVE}/checkout`, title: "" };
		await f.control.snapshot({ frame: "0" });
		expect(f.runs.at(-1)?.request.inCheckout).toBe(true);
	});

	test("the overlay and its Stop are in the tab's own page, before the frame's run; Stop turns both sites off", async () => {
		const f = fake();
		await f.control.snapshot({ frame: "0", app: "claude.ai" });
		const [overlay, run] = f.runs.slice(-2);
		expect(overlay?.target).toEqual({ tabId: 1 });
		expect(overlay?.request).toMatchObject({
			origin: DRIVE,
			frame: "claude.ai",
			steps: [],
		});
		expect(run?.target.frameId).toBe(4);
		expect(run?.request.frame).toBeUndefined();
		await f.control.stop(1, DRIVE);
		expect(f.off).toEqual([DRIVE, GRID]);
	});

	test("Stop pressed in the page since: the overlay's run says so, and nothing runs in the frame", async () => {
		const f = fake();
		f.answers.push(() => ({ error: { index: 0, message: "Stopped." } }));
		await expect(
			f.control.snapshot({ frame: "0", app: "claude.ai" }),
		).rejects.toThrow("Stopped.");
		expect(f.runs.every(({ target }) => target.frameId === undefined)).toBe(
			true,
		);
	});

	test("a cancelled call ends the run in the frame, not in the page", async () => {
		const f = fake();
		await f.control.snapshot({ frame: "0" });
		const cancel = new AbortController();
		f.answers.push(() => {
			cancel.abort(new Error("cancelled"));
			return undefined;
		});
		await expect(
			f.control.act(
				{ page: "p4aaaa", steps: [{ op: "click", ref: "e1" }] },
				cancel.signal,
			),
		).rejects.toThrow("cancelled");
		expect(f.cancelled).toEqual([[1, 4]]);
	});

	test("refused: a reference with frame, a frame that is not there, a page key whose frame went", async () => {
		const f = fake();
		await expect(
			f.control.snapshot({ frame: "0", ref: "e1", page: "p4aaaa" }),
		).rejects.toThrow(FRAME_WITH_REF);
		await expect(f.control.snapshot({ frame: "3" })).rejects.toThrow(
			noFrame("3"),
		);
		await f.control.snapshot({ frame: "0" });
		f.frames.splice(1, 1);
		await expect(
			f.control.act({ page: "p4aaaa", steps: [click(110, 70)] }, signal()),
		).rejects.toThrow(FRAME_GONE);
	});

	test("a step that navigates the frame gives the frame's new page; one that closes it says so and reads no other page", async () => {
		const f = fake();
		await f.control.snapshot({ frame: "0" });
		f.answers.push(() => {
			f.frames[1] = seen(4, "0", `${GRID}/next`, { documentId: "doc4b" });
			return { steps: [{ notes: [], left: true }] };
		});
		const next = await f.control.act(
			{ page: "p4aaaa", steps: [{ op: "click", ref: "e1" }], changes: true },
			signal(),
		);
		expect(next.wentTo).toBe(`${GRID}/next`);
		expect(next.snapshot?.url).toBe(`${GRID}/next`);

		const g = fake();
		await g.control.snapshot({ frame: "0" });
		g.answers.push(() => {
			g.frames.splice(1, 1);
			return { steps: [{ notes: [], left: true }] };
		});
		const ran = g.runs.length;
		const gone = await g.control.act(
			{ page: "p4aaaa", steps: [{ op: "click", ref: "e1" }], changes: true },
			signal(),
		);
		expect(gone.stoppedThere).toBe(FRAME_LEFT);
		expect(gone.snapshot).toBeUndefined();
		expect(g.runs).toHaveLength(ran + 1);
	});
});

describe("a frame of the page's own site, by its own address (DEC-254)", () => {
	const { page } = testPages();
	const GIT = "https://github.com";
	const CONSENT = `${GIT}/oauth?client_id=a&redirect_uri=b`;
	const WHY = /^It is in a frame of the page\. Browser control never works on/;

	/** A page with a frame at `url`, the engine, and what a run of `steps` does. */
	function framed(url: string) {
		const top = `${GIT}/ada/app`;
		const outer = page(
			`<button id="out">Out</button><iframe id="f" title="Part" tabindex="0"></iframe>`,
			top,
		);
		const inner = page(
			`<h2>Tokens</h2><button id="in">Make one</button><input id="name" aria-label="Name">`,
			url,
		);
		putInFrame(outer, "#f", inner);
		let clicks = 0;
		$(inner, "#in").addEventListener("click", () => clicks++);
		const engine = new Engine(outer, {
			layout: false,
			waits: {
				reaction: 5,
				late: 5,
				quiet: 5,
				cap: 50,
				ready: 20,
				waitFor: 20,
			},
		});
		return {
			outer,
			inner,
			engine,
			clicks: () => clicks,
			ref: (name: string) => {
				const line = engine
					.snapshot()
					.outline.split("\n")
					.find((l) => l.includes(`"${name}"`));
				const ref = /\[(e\d+)\]/.exec(line ?? "")?.[1];
				if (ref === undefined) throw new Error(`no ref for ${name}`);
				return ref;
			},
			/** The frame's page goes to `to` without a load (`pushState`). */
			goes: (to: string) =>
				(
					inner.defaultView as unknown as {
						happyDOM: { setURL(url: string): void };
					}
				).happyDOM.setURL(to),
			run: (steps: Step[], more: Partial<RunRequest> = {}) =>
				engine.run({
					key: engine.key,
					origin: GIT,
					href: top,
					ask: "risky",
					steps,
					...more,
				}),
		};
	}

	test("one at an address browser control never works on is not read: its line says so, also by find and wait_for; any other is", async () => {
		for (const url of [`${GIT}/settings/tokens`, CONSENT]) {
			const f = framed(url);
			for (const only of [undefined, "controls"] as const) {
				const { outline } = f.engine.snapshot(only ? { only } : {});
				expect(outline).toMatch(
					/- frame "Part": not read\. Browser control never works on sign-in/,
				);
				expect(outline).toContain('button "Out"');
				expect(outline).not.toMatch(/Tokens|Make one|Name/);
			}
			expect(f.engine.snapshot({ find: "Tokens" }).matches).toBe(0);
			const waited = await f.run([{ op: "wait_for", text: "Tokens" }]);
			expect(waited.error).toBeDefined();
		}
		// No address of its own: the page around it was checked.
		for (const url of [`${GIT}/ada/app/issues`, "about:blank", "about:srcdoc"])
			expect(framed(url).engine.snapshot().outline).toContain("Tokens");
	});

	test("nothing is done in it, with Never ask too: by a reference from before it went there, at a point, by a key where the focus is", async () => {
		for (const neverAsk of [undefined, true] as const) {
			const more = neverAsk ? { neverAsk } : {};
			const f = framed(`${GIT}/ada/app/issues`);
			const button = f.ref("Make one");
			const name = f.ref("Name");
			expect((await f.run([{ op: "click", ref: button }], more)).error).toBe(
				undefined,
			);
			expect(f.clicks()).toBe(1);
			f.goes(`${GIT}/settings/tokens`);
			f.outer.elementsFromPoint = () => [$(f.outer, "#f")];
			f.inner.elementsFromPoint = () => [$(f.inner, "#in")];
			($(f.outer, "#f") as HTMLElement).focus();
			($(f.inner, "#name") as HTMLElement).focus();
			for (const step of [
				{ op: "click", ref: button },
				{ op: "hover", ref: button },
				{ op: "scroll", direction: "down", ref: button },
				{ op: "type", ref: name, text: "x" },
				{ op: "click", ref: { x: 5, y: 5 } },
				{ op: "drag", ref: button, to: name },
				{ op: "key", key: "Enter" },
				{ op: "key", key: "Tab" },
			] as Step[]) {
				const { error, steps } = await f.run([step], more);
				expect([step.op, error?.message]).toEqual([
					step.op,
					expect.stringMatching(WHY),
				]);
				// Not what has the focus there, either.
				expect(error?.message).not.toContain("Name");
				expect(steps).toEqual([]);
			}
			expect(f.clicks()).toBe(1);
			expect(($(f.inner, "#name") as HTMLInputElement).value).toBe("");
			// Nor read by a reference.
			const read = await f.run([], { snapshot: { ref: button } });
			expect(read.error?.message).toMatch(WHY);
			expect(read.snapshot).toBeUndefined();
		}
	});

	test("before the user is asked about the site: refused, so nobody raises a site for it", async () => {
		const f = framed(`${GIT}/ada/app/issues`);
		const ref = f.ref("Make one");
		f.goes(`${GIT}/settings/tokens`);
		const described = await f.run([{ op: "click", ref }], {
			describe: true,
			ask: "every",
		});
		expect(described.error).toMatchObject({ refused: true });
		expect(described.ask).toBeUndefined();
	});

	test("a checkout in it asks before a click, though the page around it is none", async () => {
		const f = framed(`${GIT}/ada/app#/checkout`);
		const { ask } = await f.run([{ op: "click", ref: f.ref("Make one") }]);
		expect(ask?.reasons).toEqual([
			"the page is a checkout or an account's settings",
		]);
		expect((await f.run([{ op: "click", ref: f.ref("Out") }])).ask).toBe(
			undefined,
		);
		expect(f.clicks()).toBe(0);
	});
});
