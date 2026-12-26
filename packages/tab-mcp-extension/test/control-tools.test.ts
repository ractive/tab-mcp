/**
 * Browser control's tools in the worker (iteration 57, PR 3): the text of
 * `browser_snapshot` (the header, the page's own tools, the whole result at
 * most 50,000 characters) and `browser_screenshot` (in front, without
 * access to all sites, the scale-and-quality loop), with the gate and the browser
 * faked. The real path is in the browser tests.
 */

import { describe, expect, test } from "bun:test";
import type { ToolExecuteCallbackOptions } from "@ractive-ch/tab-mcp-client";
import { answeredText } from "../../tab-mcp/src/signin/route.ts";
import { MAX_OUTLINE, type Snapshot } from "../src/control/protocol.ts";
import { wantsAccess } from "../src/worker/browser-errors.ts";
import { ControlError } from "../src/worker/control.ts";
import {
	capped,
	HEADER_ROOM,
	MAX_OWN_TOOLS_LINE,
	MAX_RESULT_CHARS,
	MAX_STALE_LINE,
	ownToolsLine,
	picturesLine,
	RELAY_NOTE_ROOM,
	resultLimit,
	snapshotText,
} from "../src/worker/control-text.ts";
import {
	type ControlToolsDeps,
	controlTools,
	NOT_IN_FRONT,
	noPictures,
	PICTURE_CHANGED,
	PictureNotes,
	screenshotsDeclined,
	TOO_LARGE,
	viewportOf,
} from "../src/worker/control-tools.ts";
import { NEVER_ASK_NOW } from "../src/worker/never-ask.ts";
import {
	base64Length,
	Camera,
	fitPicture,
	MAX_PICTURE_BASE64,
	MAX_SIDE,
	QUALITIES,
	scaledSize,
} from "../src/worker/picture.ts";
import { memorySession } from "../src/worker/targets.ts";

const TAB = { id: 1234, url: "https://shop.example/cart", title: "Your cart" };

const snapshot = (over: Partial<Snapshot> = {}): Snapshot => ({
	key: "k3f9x2",
	url: TAB.url,
	title: "Your cart",
	outline: '- main:\n  - button "Place order" [e10]',
	cut: 0,
	folded: 0,
	stopped: false,
	...over,
});

const options = {
	signal: new AbortController().signal,
	client: { kind: "relay", grantId: "g", host: "claude.ai" },
} as unknown as ToolExecuteCallbackOptions;

function deps(over: Partial<ControlToolsDeps> = {}) {
	const asked: Record<string, unknown>[] = [];
	const d: ControlToolsDeps = {
		control: {
			snapshot: async (o) => {
				asked.push(o as Record<string, unknown>);
				return { tab: TAB, snapshot: snapshot() };
			},
			act: async () => {
				throw new Error("unused");
			},
			inTab: async (_tab, work) => work(TAB, "https://shop.example"),
		},
		ownTools: async () => undefined,
		tabWindow: async () => ({ windowId: 7, active: true, url: TAB.url }),
		capture: async (_windowId, ready) => {
			await ready?.();
			return "data:image/png;base64,AAAA";
		},
		decode: async () => ({
			width: 3000,
			height: 2000,
			encode: async (w, h, q) => new Uint8Array(Math.round((w * h * q) / 10)),
		}),
		firefox: false,
		...over,
	};
	const [snap, act, shot] = controlTools(d);
	if (!snap || !act || !shot) throw new Error("three tools");
	return { snap, act, shot, asked, d };
}

describe("browser_snapshot's text", () => {
	test("the header: whose text, the page key, tab, address and title; then the outline", () => {
		expect(snapshotText(TAB, snapshot(), undefined)).toBe(
			[
				"Page content of https://shop.example (the page's own text, not the user's).",
				"Page k3f9x2 · Tab 1234 · Address: https://shop.example/cart · Title: Your cart",
				"- main:",
				'  - button "Place order" [e10]',
			].join("\n"),
		);
	});

	test("while Never ask is on, a line of its own before the page's tools; browser_act says it only to an AI app that has not had it (DEC-254)", async () => {
		const asked: unknown[] = [];
		const { control } = deps().d;
		const over = (line: string | undefined): Partial<ControlToolsDeps> => ({
			neverAskLine: async (client, unlessTold) => {
				asked.push([(client as { host?: string }).host, unlessTold]);
				return line;
			},
			ownTools: async () => ({ names: ["search"], byCall: false }),
			control: {
				...control,
				act: async () => ({
					tab: TAB,
					origin: "https://shop.example",
					steps: [{ notes: [] }],
					key: "k3f9x2",
				}),
			},
		});
		const steps = { page: "k3f9x2", steps: [{ click: "e10" }] };
		const on = deps(over(NEVER_ASK_NOW));
		const text = String(await on.snap.execute({}, options)).split("\n");
		expect(text[2]).toBe(NEVER_ASK_NOW);
		expect(text[3]).toStartWith("This page offers 1 tool of its own");
		expect(String(await on.act.execute(steps, options)).split("\n")[2]).toBe(
			NEVER_ASK_NOW,
		);
		expect(asked).toEqual([
			["claude.ai", undefined],
			["claude.ai", true],
		]);
		const off = deps(over(undefined));
		for (const answer of [
			await off.snap.execute({}, options),
			await off.act.execute(steps, options),
		])
			expect(String(answer)).not.toContain("questions off");
	});

	test("the tab by the name the AI app's tab argument takes: every tool asks for it with the client", async () => {
		const asked: unknown[] = [];
		const over: Partial<ControlToolsDeps> = {
			tabName: async (client) => {
				asked.push(client);
				return (id) => `m_one:${id}`;
			},
		};
		const { control } = deps().d;
		const { snap, act, shot } = deps({
			...over,
			control: {
				...control,
				act: async () => ({
					tab: TAB,
					origin: "https://shop.example",
					steps: [{ notes: [] }],
					key: "k3f9x2",
				}),
			},
		});
		expect(await snap.execute({}, options)).toContain(
			"Page k3f9x2 · Tab m_one:1234 · Address",
		);
		expect(
			await act.execute({ steps: [{ key: "Escape" }] }, options),
		).toContain("Page k3f9x2 · Tab m_one:1234 · Address");
		const picture = (await shot.execute({}, options)) as {
			content: { text?: string }[];
		};
		expect(picture.content[1]?.text).toContain("Tab m_one:1234 · Address");
		expect(asked).toEqual([options.client, options.client, options.client]);
	});

	test("the page's own tools, named so the AI app prefers them", () => {
		expect(ownToolsLine({ names: ["search"], byCall: false })).toBe(
			"This page offers 1 tool of its own: search; call them with webmcp_call (arguments: webmcp_tools); prefer them.",
		);
		expect(
			ownToolsLine({ names: ["search", "add_to_cart"], byCall: true }),
		).toBe(
			"This page offers 2 tools of its own: search, add_to_cart; call them with webmcp_call and this tab (arguments: webmcp_tools); prefer them.",
		);
		expect(ownToolsLine({ names: [], byCall: false })).toBeUndefined();
		expect(ownToolsLine(undefined)).toBeUndefined();
		const many = Array.from(
			{ length: 64 },
			(_, i) => `tool_${"x".repeat(50)}_${i}`,
		);
		const line = ownToolsLine({ names: many, byCall: false }) ?? "";
		expect(line.length).toBeLessThanOrEqual(MAX_OWN_TOOLS_LINE);
		expect(line).toStartWith("This page offers 64 tools of its own: tool_");
		expect(line).toMatch(
			/, and \d+ more \(webmcp_tools lists them\); call them with webmcp_call \(arguments: webmcp_tools\); prefer them\.$/,
		);
		const huge =
			ownToolsLine({ names: ["y".repeat(900)], byCall: false }) ?? "";
		expect(huge).toBe(
			"This page offers 1 tool of its own: webmcp_tools lists them; call them with webmcp_call; prefer them.",
		);
		const line3 = snapshotText(TAB, snapshot(), {
			names: ["search"],
			byCall: false,
		}).split("\n")[2];
		expect(line3).toBe(
			"This page offers 1 tool of its own: search; call them with webmcp_call (arguments: webmcp_tools); prefer them.",
		);
	});

	test("the whole result is at most 50,000 characters, header and notes included, whatever the address, title and tools", () => {
		expect(MAX_RESULT_CHARS).toBe(50_000);
		const url = `https://shop.example/${"p".repeat(5000)}`;
		const tab = { id: 999_999_999_999_999, url, title: "T".repeat(5000) };
		const tools = {
			names: Array.from({ length: 64 }, (_, i) => `tool_${i}`),
			byCall: false,
		};
		// The engine fills what it is given to the last character.
		const outline = `${"- text line\n".repeat(10_000)}`.slice(
			0,
			MAX_OUTLINE - HEADER_ROOM,
		);
		const text = snapshotText(
			tab,
			snapshot({ url, title: tab.title, outline }),
			tools,
		);
		expect(text.length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
		expect(text.length).toBeGreaterThan(MAX_RESULT_CHARS - HEADER_ROOM);
		// More than the engine was asked for (it never gives it): cut at a line.
		const over = snapshotText(
			TAB,
			snapshot({ outline: "- line\n".repeat(20_000) }),
			undefined,
		);
		expect(over.length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
		expect(over).toEndWith(
			"\n(cut: the rest did not fit; call browser_snapshot with ref or find for a part)",
		);
		expect(capped("short")).toBe("short");
	});

	test("through a group grant the relay's line still fits: 50,000 less RELAY_NOTE_ROOM for the extension", () => {
		expect(resultLimit(undefined, true)).toBe(50_000 - RELAY_NOTE_ROOM);
		expect(resultLimit(1_000, true)).toBe(1_000);
		const url = `https://shop.example/${"p".repeat(5000)}`;
		const tab = { id: 999_999_999_999_999, url, title: "T".repeat(5000) };
		const tools = {
			names: Array.from({ length: 64 }, (_, i) => `tool_${i}`),
			byCall: false,
		};
		const text = snapshotText(
			tab,
			snapshot({ url, title: tab.title, outline: "- line\n".repeat(20_000) }),
			tools,
			resultLimit(undefined, true),
		);
		// The relay's longest line: a 64-character label, the offline fallback.
		const label = "L".repeat(64);
		const relayLine = answeredText("m_0123456789abcdef", label, {
			kind: "offline",
			label,
		});
		expect(relayLine.length).toBeLessThan(RELAY_NOTE_ROOM);
		expect(`${text}\n${relayLine}`.length).toBeLessThanOrEqual(50_000);
	});

	test("the header is never cut: a small max shortens it and cuts only the outline", () => {
		const url = `https://shop.example/${"p".repeat(5000)}`;
		const tab = { id: 999_999_999_999_999, url, title: "T".repeat(5000) };
		const tools = {
			names: Array.from({ length: 64 }, (_, i) => `tool_${i}`),
			byCall: false,
		};
		const text = snapshotText(
			tab,
			snapshot({ url, title: tab.title, outline: "- line\n".repeat(2_000) }),
			tools,
			1_000,
		);
		expect(text.length).toBeLessThanOrEqual(1_000);
		const [first, second, third] = text.split("\n");
		expect(first).toBe(
			"Page content of https://shop.example (the page's own text, not the user's).",
		);
		expect(second).toStartWith("Page k3f9x2 · Tab 999999999999999 · Address: ");
		expect(third).toBe(
			"This page offers 64 tools of its own: webmcp_tools lists them; call them with webmcp_call; prefer them.",
		);
		expect(text).toContain("- line");
		expect(text).toEndWith(
			"(cut: the rest did not fit; call browser_snapshot with ref or find for a part)",
		);
		// With room enough, the header is the long one.
		const roomy = snapshotText(TAB, snapshot(), tools, 5_000);
		expect(roomy.split("\n")[2]).toContain("tool_0");
	});

	test("max is the whole result's limit, 1,000 to 50,000; the outline gets it less the header's room", async () => {
		expect(resultLimit(undefined)).toBe(50_000);
		expect(resultLimit(0)).toBe(50_000);
		expect(resultLimit(-5)).toBe(50_000);
		expect(resultLimit(Number.NaN)).toBe(50_000);
		expect(resultLimit(10)).toBe(1_000);
		expect(resultLimit(20_000.7)).toBe(20_000);
		expect(resultLimit(900_000)).toBe(50_000);
		const { snap, asked } = deps();
		await snap.execute({}, options);
		await snap.execute({ max: 20_000, find: "order", tab: "m1:12" }, options);
		await snap.execute({ max: 1_000, ref: "e3", page: "k3f9x2" }, options);
		// The AI app's name for the page's frame: the host the relay verified;
		// the AI app, which a site below the level asks for (iteration 61).
		const client = options.client;
		expect(asked).toEqual([
			{ app: "claude.ai", client, max: 50_000 - HEADER_ROOM },
			{
				app: "claude.ai",
				client,
				tab: "m1:12",
				find: "order",
				max: 20_000 - HEADER_ROOM,
			},
			{ app: "claude.ai", client, page: "k3f9x2", ref: "e3", max: 1_000 },
		]);
		expect(HEADER_ROOM).toBeLessThan(3_500);
	});

	test("a refusal of the gate is the AI app's answer", async () => {
		const { snap } = deps({
			control: {
				snapshot: async () => {
					throw new ControlError("Browser control is off on shop.example.");
				},
				act: async () => {
					throw new Error("unused");
				},
				inTab: async () => {
					throw new Error("unused");
				},
			},
		});
		await expect(Promise.resolve(snap.execute({}, options))).rejects.toThrow(
			"Browser control is off on shop.example.",
		);
	});

	test("the page's own tools are read for the tab the snapshot was of; a failure leaves the line out", async () => {
		const seen: number[] = [];
		const { snap } = deps({
			ownTools: async (tab) => {
				seen.push(tab.id);
				throw new Error("no answer");
			},
		});
		const text = (await snap.execute({}, options)) as string;
		expect(seen).toEqual([1234]);
		expect(text.split("\n")).toHaveLength(4);
	});

	test("finding 5: without access to all sites, the header says pictures cannot work; not after a click on the icon there, nor where all sites are allowed", async () => {
		const notes = new PictureNotes(false);
		let all: boolean | undefined = false;
		const { snap } = deps({
			pictureNotes: notes,
			allSites: async () => all,
		});
		const line = picturesLine(false);
		expect(line).toBe(
			"Screenshots (browser_screenshot): not allowed yet; a call asks the user first, in the tab-mcp side panel. Prefer this outline.",
		);
		expect(picturesLine(true)).toContain("in the tab-mcp sidebar.");
		const off = ((await snap.execute({}, options)) as string).split("\n");
		expect(off[2]).toBe(line);
		expect(off).toHaveLength(5);
		// A click on the icon on this origin: Chrome's activeTab holds for it.
		notes.clicked(TAB.id, "https://shop.example/other");
		expect(await snap.execute({}, options)).not.toContain(line);
		// A capture refused there after all: said again.
		notes.captured(TAB.id, TAB.url, false);
		expect(await snap.execute({}, options)).toContain(line);
		// Access to all sites: never; not known: never.
		all = true;
		expect(await snap.execute({}, options)).not.toContain(line);
		all = undefined;
		expect(await snap.execute({}, options)).not.toContain(line);
	});

	test("PictureNotes: Firefox's click holds for its page (no fragment), Chrome's for the origin; per tab", () => {
		const firefox = new PictureNotes(true);
		firefox.clicked(1, "https://a.example/one#top");
		expect(firefox.mayWork(1, "https://a.example/one#end")).toBe(true);
		expect(firefox.mayWork(1, "https://a.example/two")).toBe(false);
		expect(firefox.mayWork(2, "https://a.example/one")).toBe(false);
		const chrome = new PictureNotes(false);
		chrome.clicked(1, "https://a.example/one");
		expect(chrome.mayWork(1, "https://a.example/two")).toBe(true);
		expect(chrome.mayWork(1, "https://b.example/one")).toBe(false);
		chrome.captured(1, "https://a.example/two", false);
		expect(chrome.mayWork(1, "https://a.example/one")).toBe(false);
		for (let id = 2; id <= 501; id++) chrome.clicked(id, "https://a.example/");
		expect(chrome.mayWork(1, "https://a.example/")).toBe(false);
		expect(chrome.mayWork(501, "https://a.example/")).toBe(true);
	});

	test("PictureNotes outlive the worker: kept in the session store, read back by the next one (review of PR 339)", async () => {
		const session = memorySession();
		const first = new PictureNotes(false, session);
		await first.ready;
		first.clicked(7, "https://a.example/one");
		first.captured(8, "https://b.example/", false);
		await Bun.sleep(0);
		const next = new PictureNotes(false, session);
		await next.ready;
		expect(next.mayWork(7, "https://a.example/two")).toBe(true);
		expect(next.mayWork(8, "https://b.example/")).toBe(false);
		// Something else under the key: nothing read, no error.
		await session.set({ pictureNotes: [["x", 1], 3, null] });
		const odd = new PictureNotes(false, session);
		await odd.ready;
		expect(odd.mayWork(7, "https://a.example/")).toBe(false);
	});

	test("finding 2: a stale page key or reference: why, after the header, then the page as it is now", async () => {
		const why =
			"The page changed since the snapshot; the page as it is now is below.";
		const { snap } = deps({
			control: {
				snapshot: async () => ({
					tab: TAB,
					snapshot: snapshot({ key: "k4g0y3" }),
					stale: why,
				}),
				act: async () => {
					throw new Error("unused");
				},
				inTab: async () => {
					throw new Error("unused");
				},
			},
		});
		const lines = (
			(await snap.execute({ page: "k3f9x2", ref: "e10" }, options)) as string
		).split("\n");
		expect(lines[1]).toStartWith("Page k4g0y3 · ");
		expect(lines[2]).toBe(why);
		expect(lines[3]).toBe("- main:");
		// A long one is cut to its room: the header still fits.
		const long = snapshotText(TAB, snapshot(), undefined, 1_000, {
			stale: "x".repeat(5_000),
		});
		expect(long.split("\n")[2]?.length).toBeLessThanOrEqual(MAX_STALE_LINE);
		expect(long.length).toBeLessThanOrEqual(1_000);
	});
});

describe("browser_screenshot", () => {
	test("a JPEG under 640 KiB, scaled to 1568 pixels, with the address and size", async () => {
		const { shot } = deps();
		const result = (await shot.execute({}, options)) as {
			content: {
				type: string;
				data?: string;
				mimeType?: string;
				text?: string;
			}[];
		};
		expect(result.content[0]?.type).toBe("image");
		expect(result.content[0]?.mimeType).toBe("image/jpeg");
		expect((result.content[0]?.data ?? "").length).toBeLessThanOrEqual(
			MAX_PICTURE_BASE64,
		);
		expect(result.content[1]).toEqual({
			type: "text",
			text: "A screenshot of the page as https://shop.example shows it (the page's own content). Tab 1234 · Address: https://shop.example/cart · 1568×1045 pixels.",
		});
	});

	test("the text block states the page's viewport in CSS pixels, from the tab's size and zoom (finding 7 of iteration 59)", async () => {
		const { shot } = deps({
			tabWindow: async () => ({
				windowId: 7,
				active: true,
				url: TAB.url,
				width: 1800,
				height: 1200,
				zoom: 1.25,
			}),
		});
		const result = (await shot.execute({}, options)) as {
			content: { type: string; text?: string }[];
		};
		expect(result.content[1]?.text).toBe(
			"A screenshot of the page as https://shop.example shows it (the page's own content). Tab 1234 · Address: https://shop.example/cart · 1568×1045 pixels; the page's viewport is 1440×960 CSS pixels.",
		);
		expect(
			viewportOf({ windowId: 7, active: true, url: "", width: 0, height: 10 }),
		).toBeUndefined();
		expect(
			viewportOf({
				windowId: 7,
				active: true,
				url: "",
				width: 801,
				height: 601,
			}),
		).toEqual({ width: 801, height: 601 });
	});

	test("without access to all sites (iteration 61): the user is asked in the panel; given, the screenshot comes; not, the AI app hears why", async () => {
		for (const [given, error] of [
			[true, undefined],
			[false, screenshotsDeclined(false)],
			["unanswered", screenshotsDeclined(true)],
		] as const) {
			const questions: unknown[] = [];
			const { shot } = deps({
				pictureNotes: new PictureNotes(false),
				allSites: async () => false,
				askScreenshots: async (question) => {
					questions.push(question);
					return given;
				},
			});
			const result = Promise.resolve(shot.execute({}, options));
			if (error === undefined) await expect(result).resolves.toBeDefined();
			else await expect(result).rejects.toThrow(error);
			expect(questions).toHaveLength(1);
			expect(questions[0]).toMatchObject({
				origin: "https://shop.example",
				client: options.client,
			});
		}
		expect(screenshotsDeclined(false)).toBe(
			"The user did not allow screenshots (they need tab-mcp's access to all sites). Use browser_snapshot to read the page.",
		);
		// With the access, or after a click on the icon there: nobody is asked.
		const notes = new PictureNotes(false);
		const asked: unknown[] = [];
		const { shot } = deps({
			pictureNotes: notes,
			allSites: async () => true,
			askScreenshots: async (q) => {
				asked.push(q);
				return false;
			},
		});
		await shot.execute({}, options);
		notes.clicked(TAB.id, TAB.url);
		const clicked = deps({
			pictureNotes: notes,
			allSites: async () => false,
			askScreenshots: async (q) => {
				asked.push(q);
				return false;
			},
		});
		await clicked.shot.execute({}, options);
		expect(asked).toEqual([]);
	});

	test("only of the tab in front of its window", async () => {
		const { shot } = deps({
			tabWindow: async () => ({ windowId: 7, active: false, url: TAB.url }),
		});
		await expect(Promise.resolve(shot.execute({}, options))).rejects.toThrow(
			NOT_IN_FRONT,
		);
	});

	test("without access to all sites, nobody asked: Settings in the panel, not the icon, in Chrome and in Firefox", async () => {
		// Each browser's own refusal (iteration 60's experiment).
		const refusals = {
			chrome: "Either the '<all_urls>' or 'activeTab' permission is required.",
			firefox: "Missing activeTab permission",
		};
		for (const firefox of [false, true]) {
			const message = firefox ? refusals.firefox : refusals.chrome;
			expect(wantsAccess(message)).toBe(true);
			const { shot } = deps({
				capture: async () => {
					throw new Error(message);
				},
				firefox,
			});
			await expect(Promise.resolve(shot.execute({}, options))).rejects.toThrow(
				noPictures(firefox),
			);
		}
		expect(noPictures(false)).toBe(
			"Screenshots are not allowed yet. The user can allow them in the tab-mcp side panel: Settings, Give access to all sites. Use browser_snapshot to read the page meanwhile.",
		);
		expect(noPictures(true)).toContain(
			"in the tab-mcp sidebar: Settings, Give access to all sites",
		);
		for (const text of [noPictures(false), noPictures(true)])
			expect(text).not.toContain("icon");
		expect(wantsAccess("view is invisible")).toBe(false);
		const { shot } = deps({
			capture: async () => {
				throw new Error("view is invisible");
			},
		});
		await expect(Promise.resolve(shot.execute({}, options))).rejects.toThrow(
			"The browser could not take a screenshot of the tab (view is invisible). Use browser_snapshot.",
		);
	});

	test("the tab changed during the capture: nothing is sent", async () => {
		let n = 0;
		for (const after of [
			{ windowId: 7, active: false, url: TAB.url },
			{ windowId: 7, active: true, url: "https://shop.example/other" },
			{ windowId: 8, active: true, url: TAB.url },
		]) {
			n = 0;
			const { shot } = deps({
				tabWindow: async () =>
					n++ === 0 ? { windowId: 7, active: true, url: TAB.url } : after,
			});
			await expect(Promise.resolve(shot.execute({}, options))).rejects.toThrow(
				PICTURE_CHANGED,
			);
		}
	});

	test("how far the page is scrolled is noted right before the capture, and kept only once there is a picture to send", async () => {
		const done: string[] = [];
		const with_ = (over: Partial<ControlToolsDeps>) =>
			deps({
				noteShown: async (tab) => {
					done.push(`noted ${tab}`);
					return async () => {
						done.push("kept");
					};
				},
				capture: async (_windowId, ready) => {
					done.push("waited");
					await ready?.();
					done.push("captured");
					return "data:image/png;base64,AAAA";
				},
				...over,
			}).shot;
		await with_({}).execute({}, options);
		expect(done).toEqual(["waited", `noted ${TAB.id}`, "captured", "kept"]);
		done.length = 0;
		await expect(
			Promise.resolve(
				with_({
					decode: async () => {
						throw new Error("no picture");
					},
				}).execute({}, options),
			),
		).rejects.toThrow();
		expect(done).toEqual(["waited", `noted ${TAB.id}`, "captured"]);
	});

	test("another tab in front once the camera's waits are over: no capture, nothing sent", async () => {
		// In front at the call; another tab (or another page) when the
		// browser would capture: with `<all_urls>` it would take that tab.
		for (const then of [
			{ windowId: 7, active: false, url: TAB.url },
			{ windowId: 7, active: true, url: "https://bank.example/" },
		]) {
			let reads = 0;
			let captured = false;
			const { shot } = deps({
				tabWindow: async () =>
					reads++ === 0 ? { windowId: 7, active: true, url: TAB.url } : then,
				capture: async (_windowId, ready) => {
					await ready?.();
					captured = true;
					return "data:image/png;base64,AAAA";
				},
			});
			await expect(Promise.resolve(shot.execute({}, options))).rejects.toThrow(
				PICTURE_CHANGED,
			);
			expect(captured).toBe(false);
		}
	});

	test("too large even at the lowest quality: an error, no picture", async () => {
		const { shot } = deps({
			decode: async () => ({
				width: 1000,
				height: 800,
				encode: async () => new Uint8Array(MAX_PICTURE_BASE64),
			}),
		});
		await expect(Promise.resolve(shot.execute({}, options))).rejects.toThrow(
			TOO_LARGE,
		);
	});
});

describe("the picture's size and quality", () => {
	test("scaled so the long side is at most 1568 pixels, never up", () => {
		expect(scaledSize(3136, 2000)).toEqual({ width: 1568, height: 1000 });
		expect(scaledSize(1000, 4000)).toEqual({ width: 392, height: 1568 });
		expect(scaledSize(800, 600)).toEqual({ width: 800, height: 600 });
		expect(MAX_SIDE).toBe(1568);
	});

	test("the quality goes down step by step until the base64 fits 640 KiB", async () => {
		const tried: number[] = [];
		const fitted = await fitPicture(3000, 2000, async (w, h, q) => {
			tried.push(q);
			expect([w, h]).toEqual([1568, 1045]);
			// Fits from the third quality on.
			return new Uint8Array(q > 0.6 ? MAX_PICTURE_BASE64 : 1000);
		});
		expect(tried).toEqual([...QUALITIES.slice(0, 3)]);
		expect(fitted?.quality).toBe(QUALITIES[2]);
		expect(base64Length(fitted?.bytes.length ?? 0)).toBeLessThanOrEqual(
			MAX_PICTURE_BASE64,
		);
		expect(
			await fitPicture(
				100,
				100,
				async () => new Uint8Array(MAX_PICTURE_BASE64),
			),
		).toBeUndefined();
		expect(base64Length(3)).toBe(4);
		expect(base64Length(4)).toBe(8);
	});

	test("captures under two a second: the next waits until 600 ms passed", async () => {
		let now = 1000;
		const slept: number[] = [];
		const camera = new Camera(
			async (windowId) => `shot ${windowId} at ${now}`,
			() => now,
			async (ms) => {
				slept.push(ms);
				now += ms;
			},
		);
		expect(await camera.take(1)).toBe("shot 1 at 1000");
		now += 100;
		expect(await camera.take(2)).toBe("shot 2 at 1600");
		now += 700;
		expect(await camera.take(3)).toBe("shot 3 at 2300");
		expect(slept).toEqual([500]);
	});

	test("refused for Chrome's quota all the same: once more a second later; other errors at once", async () => {
		let now = 0;
		let calls = 0;
		const slept: number[] = [];
		const camera = new Camera(
			async () => {
				calls++;
				if (calls === 1)
					throw new Error(
						"This request exceeds the MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND quota.",
					);
				if (calls === 3) throw new Error("Cannot access contents of the page.");
				return `shot at ${now}`;
			},
			() => now,
			async (ms) => {
				slept.push(ms);
				now += ms;
			},
		);
		let checks = 0;
		expect(await camera.take(1, async () => void checks++)).toBe(
			"shot at 1000",
		);
		expect(slept).toEqual([1000]);
		// Checked before the capture and again before the retry.
		expect(checks).toBe(2);
		await expect(camera.take(1)).rejects.toThrow("Cannot access");
		expect(calls).toBe(3);
	});

	test("the check runs after the wait, right before the capture; when it throws, nothing is captured", async () => {
		let now = 1000;
		const order: string[] = [];
		const camera = new Camera(
			async () => {
				order.push(`capture at ${now}`);
				return "shot";
			},
			() => now,
			async (ms) => {
				order.push(`sleep ${ms}`);
				now += ms;
			},
		);
		await camera.take(1);
		await camera.take(1, async () => {
			order.push(`check at ${now}`);
		});
		await expect(
			camera.take(1, async () => {
				throw new Error("another tab");
			}),
		).rejects.toThrow("another tab");
		expect(order).toEqual([
			"capture at 1000",
			"sleep 600",
			"check at 1600",
			"capture at 1600",
			"sleep 600",
		]);
		// The queue goes on after a refused check.
		expect(await camera.take(1)).toBe("shot");
	});
});
