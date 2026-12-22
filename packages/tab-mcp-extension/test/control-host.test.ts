/** Browser control's place in the worker: the sites' levels, their access, the site's question, what the panel is shown (iterations 57, 61). */

import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { Engine } from "../src/control/engine.ts";
import {
	type AskAnswer,
	type AskMode,
	type RunRequest,
	type RunResult,
	STOPPED,
	type Step,
} from "../src/control/protocol.ts";
import type { AccessView, ActionView, Answer } from "../src/protocol.ts";
import {
	type ControlQuestion,
	declinedLevel,
	NEVER_ASK_OFF,
	NEVER_DONE,
	POLICY_OFF,
	type SiteQuestion,
	SWITCHED_OFF,
} from "../src/worker/control.ts";
import type { FrameSeen } from "../src/worker/control-frames.ts";
import {
	actionView,
	ControlHost,
	type ControlHostDeps,
	looksLikeMoney,
	NEEDS_APP,
	patternOf,
	TOO_MANY_QUESTIONS,
} from "../src/worker/control-host.ts";
import type { ControlSites } from "../src/worker/control-sites.ts";
import { memoryKv } from "../src/worker/kv.ts";
import { NEVER_ASK_KEY } from "../src/worker/never-ask.ts";
import { memorySession } from "../src/worker/targets.ts";

const SHOP = "https://shop.example";
const RELAY = "https://relay.example";
const ALL = "<all_urls>";

function setup(
	options: {
		granted?: string[];
		sites?: ControlSites;
		policyOff?: boolean;
		uses?: (pattern: string) => boolean;
		appHosts?: string[];
		/** The documents in the tab (`control-frames.ts`). */
		frames?: FrameSeen[];
		run?: (request: RunRequest) => RunResult;
		/** The page's own engine answers every run (`${SHOP}/form`). */
		engine?: () => Engine;
	} = {},
) {
	const granted = new Set(options.granted ?? []);
	const removed: string[] = [];
	const changed = { count: 0 };
	const asked: { question: ControlQuestion; action: ActionView }[] = [];
	const runs: RunRequest[] = [];
	const answers: (
		| Answer
		| "timeout"
		| "busy"
		| Promise<Answer | "timeout" | "busy">
	)[] = [];
	const siteAsked: {
		question: SiteQuestion;
		access: AccessView;
		action?: ActionView | undefined;
	}[] = [];
	const siteSignals: AbortSignal[] = [];
	/** The answers to the sites' questions; what the panel's click gives the browser first. */
	const siteAnswers: {
		answer: Answer | "timeout" | "busy";
		grants?: string[];
		/** What happens while the question is open (the panel, another answer). */
		meanwhile?: () => Promise<void>;
	}[] = [];
	const session = memorySession();
	const told: { page: unknown; what: string }[] = [];
	const opened: string[] = [];
	const unasked: AbortSignal[] = [];
	const ai = { on: true };
	const kv = memoryKv(
		options.sites ? { browserControlSites: options.sites } : {},
	);
	const permissions = {
		// `<all_urls>` covers every site's own pattern.
		contains: async ({ origins }: chrome.permissions.Permissions) =>
			(origins ?? []).every((o) => granted.has(o) || granted.has(ALL)),
		remove: async ({ origins }: chrome.permissions.Permissions) => {
			for (const o of origins ?? []) {
				granted.delete(o);
				removed.push(o);
			}
			return true;
		},
	} as NonNullable<ControlHostDeps["permissions"]>;
	const host = new ControlHost(
		kv,
		options.sites ?? {},
		options.policyOff ?? false,
		{
			forCall: async () => ({ id: 1, url: SHOP, title: "" }),
			ownMember: () => undefined,
			blocked: () => ({ relay: RELAY, appHosts: options.appHosts ?? [] }),
			appName: (h) => (h === "claude.ai" ? "Claude" : undefined),
			usesPattern: options.uses ?? (() => false),
			changed: () => void changed.count++,
			askAction: async (question, action) => {
				asked.push({ question, action });
				return await (answers.shift() ?? "deny");
			},
			askSite: async (question, access, signal, action) => {
				siteSignals.push(signal);
				siteAsked.push({ question, access, action });
				const next = siteAnswers.shift() ?? { answer: "deny" as const };
				await next.meanwhile?.();
				for (const g of next.grants ?? []) granted.add(g);
				return next.answer;
			},
			permissions,
			aiOn: () => ai.on,
			unasked: (call) => void unasked.push(call),
			session,
			getTab: async (id) => ({ id, url: `${SHOP}/form`, title: "Form" }),
			browser: {
				run: async (_page, request) => {
					runs.push(request);
					if (options.engine)
						return { result: await options.engine().run(request) };
					// A snapshot: the page's outline, with its key.
					if (request.steps.length === 0)
						return {
							result: {
								key: "k3f9x2",
								url: `${SHOP}/form`,
								steps: [],
								snapshot: {
									key: "k3f9x2",
									url: `${SHOP}/form`,
									title: "Form",
									outline: "",
									cut: 0,
									folded: 0,
									stopped: false,
								},
							},
						};
					return {
						result: options.run?.(request) ?? {
							key: "k3f9x2",
							url: `${SHOP}/form`,
							steps: request.steps.map(() => ({ notes: [] })),
						},
					};
				},
				waitForLoad: async () => {},
				frames: async () => options.frames ?? [],
				watchOpened: () => async () => [],
				openTab: async (url) => void opened.push(url),
				hideFrame: async (tabId) =>
					void told.push({ page: tabId, what: "hide" }),
				cancelRun: async (tabId) =>
					void told.push({ page: tabId, what: "cancel" }),
			},
		},
	);
	const tab = (url: string) => ({ id: 1, url, title: "" });
	return {
		host,
		kv,
		granted,
		removed,
		changed,
		tab,
		asked,
		answers,
		runs,
		siteAsked,
		siteAnswers,
		siteSignals,
		session,
		ai,
		told,
		opened,
		unasked,
	};
}

const site = (requested: boolean, ask: AskMode = "risky") => ({
	ask,
	requested,
	since: 1,
});

describe("browser control's sites", () => {
	test("each level above the first is stored as its own `ask`; the first has no entry", async () => {
		const { host, kv, changed } = setup();
		expect(host.announced).toBe(true);
		expect(host.levelAt(SHOP)).toBe(1);
		for (const [level, ask] of [
			[2, "read"],
			[3, "every"],
			[4, "risky"],
		] as const) {
			await host.setLevel(SHOP, level, level === 2);
			expect(host.levelAt(SHOP)).toBe(level);
			const stored = (await kv.get("browserControlSites")) as ControlSites;
			// Asked for once: the access goes back with the site, whatever its level later.
			expect(stored[SHOP]).toMatchObject({ ask, requested: true });
		}
		expect(host.levels).toEqual([{ origin: SHOP, level: 4 }]);
		await host.setLevel(SHOP, 1);
		expect(host.sites).toEqual([]);
		expect(changed.count).toBe(4);
	});

	test("the values of 0.6 keep their meaning: `every` is level 3, `risky` level 4", () => {
		const { host } = setup({
			sites: {
				[SHOP]: site(false, "every"),
				"https://b.example": site(false, "risky"),
			},
		});
		expect(host.levelAt(SHOP)).toBe(3);
		expect(host.levelAt("https://b.example")).toBe(4);
	});

	test("a level above the first does nothing for a page that is no site, or by policy", async () => {
		const { host, changed } = setup();
		await host.setLevel("null", 4);
		expect(host.sites).toEqual([]);
		const off = setup({ policyOff: true });
		await off.host.setLevel(SHOP, 2);
		expect(off.host.sites).toEqual([]);
		expect(changed.count + off.changed.count).toBe(0);
	});

	test("a lower level ends the calls running on the site; a higher one does not", async () => {
		const { host } = setup({ sites: { [SHOP]: site(false, "risky") } });
		const off: string[] = [];
		host.control.siteOff = (origin: string) => void off.push(origin);
		await host.setLevel(SHOP, 2);
		expect(off).toEqual([SHOP]);
		await host.setLevel(SHOP, 3);
		expect(off).toEqual([SHOP]);
	});

	test("switching off gives the access back when the extension asked for it", async () => {
		const { host, removed, granted, changed } = setup({
			granted: [patternOf(SHOP)],
			sites: { [SHOP]: site(true) },
		});
		await host.switchOff(SHOP);
		expect(host.sites).toEqual([]);
		expect(removed).toEqual([patternOf(SHOP)]);
		expect(granted.size).toBe(0);
		expect(changed.count).toBe(1);
	});

	test("switching off keeps access the extension did not ask for", async () => {
		const { host, removed } = setup({
			granted: [patternOf(SHOP)],
			sites: { [SHOP]: site(false) },
		});
		await host.switchOff(SHOP);
		expect(host.sites).toEqual([]);
		expect(removed).toEqual([]);
	});

	test("switching off keeps access another setting uses", async () => {
		const { host, removed } = setup({
			granted: [patternOf(SHOP)],
			sites: { [SHOP]: site(true) },
			uses: (pattern) => pattern === patternOf(SHOP),
		});
		await host.switchOff(SHOP);
		expect(host.sites).toEqual([]);
		expect(removed).toEqual([]);
	});

	test("a site whose access was taken away goes off and its host is listed", async () => {
		const other = "https://other.example";
		const { host, kv, changed } = setup({
			granted: [patternOf(other)],
			sites: { [SHOP]: site(true), [other]: site(true) },
		});
		await host.accessChanged();
		expect(host.sites).toEqual([other]);
		expect(host.lost).toEqual(["shop.example"]);
		expect(
			Object.keys((await kv.get("browserControlSites")) as object),
		).toEqual([other]);
		expect(changed.count).toBe(1);
		await host.accessChanged();
		expect(changed.count).toBe(1);
	});

	test("switching a lost site on again clears it from the list", async () => {
		const { host, granted } = setup({ sites: { [SHOP]: site(true) } });
		await host.accessChanged();
		expect(host.lost).toEqual(["shop.example"]);
		granted.add(patternOf(SHOP));
		await host.setLevel(SHOP, 2);
		expect(host.lost).toEqual([]);
	});

	test("a call while the switch's change is still being stored finds the site as the panel shows it (PR 334's Firefox failure)", async () => {
		const { host, kv, tab } = setup({ granted: [patternOf(SHOP)] });
		const set = kv.set.bind(kv);
		const stored = Promise.withResolvers<void>();
		kv.set = async (entries) => {
			await stored.promise;
			await set(entries);
		};
		// Switched on, not yet stored: the call waits for it, not "off".
		const on = host.setLevel(SHOP, 4);
		const checked = host.control.check(tab(SHOP));
		stored.resolve();
		await on;
		expect(await checked).toMatchObject({ origin: SHOP });
		// And off: a call after it does not find the site still on.
		const held = Promise.withResolvers<void>();
		kv.set = async (entries) => {
			await held.promise;
			await set(entries);
		};
		const off = host.switchOff(SHOP);
		const refused = host.control.check(tab(SHOP)).then(
			() => "on",
			(error: Error) => error.message,
		);
		held.resolve();
		await off;
		expect(await refused).toContain("AI apps may not read on shop.example");
	});
});

describe("browser control's policy", () => {
	test("while off by policy no tools are announced and the panel shows nothing, the sites stay", async () => {
		const { host, tab, changed } = setup({ sites: { [SHOP]: site(false) } });
		expect(host.announced).toBe(true);
		host.setPolicy(true);
		expect(host.policyOff).toBe(true);
		expect(host.announced).toBe(false);
		expect(host.sites).toEqual([SHOP]);
		expect(await host.view(tab(`${SHOP}/`))).toBeUndefined();
		host.setPolicy(true);
		expect(changed.count).toBe(1);
		host.setPolicy(false);
		expect(host.announced).toBe(true);
		expect(changed.count).toBe(2);
	});
});

describe("what the panel is shown for a tab", () => {
	test("a site that is off, with its access", async () => {
		const { host, tab } = setup({ granted: [patternOf(SHOP)] });
		expect(await host.view(tab(`${SHOP}/list`))).toEqual({
			origin: SHOP,
			host: "shop.example",
			level: 1,
			granted: true,
		});
	});

	test("a site above the first level shows it, and no access if the browser has none", async () => {
		const { host, tab } = setup({ sites: { [SHOP]: site(true, "every") } });
		expect(await host.view(tab(`${SHOP}/`))).toMatchObject({
			level: 3,
			granted: false,
		});
	});

	test("nothing for a page that is no http(s) site", async () => {
		const { host, tab } = setup();
		expect(await host.view(tab("about:blank"))).toBeUndefined();
		expect(await host.view(tab("chrome://extensions"))).toBeUndefined();
		expect(await host.view(tab("not a url"))).toBeUndefined();
	});

	test.each([
		[`${RELAY}/`, { kind: "relay" }],
		["https://claude.ai/chats", { kind: "app", name: "Claude" }],
		["https://console.anthropic.com/settings/keys", { kind: "console" }],
		["https://accounts.google.com/signin", { kind: "sign-in" }],
		["https://vault.bitwarden.com/#/vault", { kind: "vault" }],
	])("%s is blocked", async (url, blocked) => {
		const { host, tab } = setup({ appHosts: ["claude.ai"] });
		expect((await host.view(tab(url)))?.blocked).toEqual(
			blocked as { kind: "relay" },
		);
	});

	test("an app without a known name is shown by its host", async () => {
		const { host, tab } = setup({ appHosts: ["chat.example"] });
		expect((await host.view(tab("https://chat.example/")))?.blocked).toEqual({
			kind: "app",
			name: "chat.example",
		});
	});

	test("a checkout page or a bank is marked", async () => {
		const { host, tab } = setup();
		expect((await host.view(tab(`${SHOP}/checkout`)))?.money).toBe(true);
		expect((await host.view(tab("https://my-bank.example/")))?.money).toBe(
			true,
		);
		expect((await host.view(tab(`${SHOP}/list`)))?.money).toBeUndefined();
	});

	test("looksLikeMoney finds checkouts and banks", () => {
		expect(looksLikeMoney(`${SHOP}/cart/payment`)).toBe(true);
		expect(looksLikeMoney("https://onlinebank.example/")).toBe(true);
		expect(looksLikeMoney(`${SHOP}/`)).toBe(false);
		expect(looksLikeMoney("nonsense")).toBe(false);
	});
});

describe("browser control's questions (PR 4b)", () => {
	const CLIENT = {
		kind: "relay" as const,
		grantId: "g1",
		id: "https://claude.ai/oauth",
		name: "Claude",
		host: "claude.ai",
	};
	const STEPS: Step[] = [
		{ op: "type", ref: "e8", text: "joe@example.com" },
		{ op: "click", ref: "e9" },
	];
	const batchAsk: AskAnswer = {
		index: 0,
		verb: "do",
		target: "2 steps",
		reasons: [],
		steps: [
			{
				verb: "type into",
				target: "textbox “E-mail”",
				reasons: [],
				text: "joe@example.com",
			},
			{ verb: "click", target: "button “Continue”", reasons: [] },
		],
		token: "t1",
	};
	/** The page asks once (`ask`), then runs the steps it is sent. */
	const asksOnce = (ask: AskAnswer) => {
		let asked = false;
		return (request: RunRequest): RunResult => {
			// A snapshot (no steps) never asks: it gives the page key.
			if (!asked && request.allowed === undefined && request.steps.length > 0) {
				asked = true;
				return { key: "k3f9x2", url: `${SHOP}/form`, steps: [], ask };
			}
			return {
				key: "k3f9x2",
				url: `${SHOP}/form`,
				steps: request.steps.map(() => ({ notes: [] })),
				changes: "Nothing changed.",
			};
		};
	};
	const act = async (
		host: ControlHost,
		element?: (step: Step) => string | undefined,
	) => {
		// The page key, from a snapshot first, as an AI app gets it.
		const { snapshot } = await host.control.snapshot({});
		return host.control.act(
			{
				page: snapshot.key,
				steps: STEPS,
				changes: true,
				client: CLIENT,
				app: "Claude (claude.ai)",
				...(element ? { element } : {}),
			},
			new AbortController().signal,
		);
	};

	test("a risky step: the question with why and the AI app's words; Allow once runs it", async () => {
		const ask: AskAnswer = {
			index: 1,
			verb: "click",
			target: "button “Place order”",
			reasons: ["its words say “order”"],
			token: "t1",
		};
		const { host, asked, answers, runs } = setup({
			sites: { [SHOP]: site(false) },
			granted: [patternOf(SHOP)],
			run: asksOnce(ask),
		});
		answers.push("allow");
		const words = new Map<Step, string>([
			[STEPS[1] as Step, "the order button"],
		]);
		const outcome = await act(host, (s) => words.get(s));
		expect(asked).toHaveLength(1);
		const [{ question, action }] = asked as [
			{ question: ControlQuestion; action: ActionView },
		];
		expect(question.client).toEqual(CLIENT);
		expect(question.origin).toBe(SHOP);
		expect(action).toEqual({
			verb: "click",
			target: "button “Place order”",
			reasons: ["its words say “order”"],
			said: "the order button",
			stopAsking: false,
		});
		expect(runs.at(-1)?.allowed).toEqual({ index: 0, token: "t1" });
		// The act names its AI app for the frame (the snapshot before it did not).
		expect(runs[0]?.frame).toBeUndefined();
		expect(runs[1]?.frame).toBe("Claude (claude.ai)");
		expect(outcome.declined).toBeUndefined();
	});

	test("Don't allow and no answer: nothing more runs", async () => {
		for (const answer of ["deny", "timeout"] as const) {
			const { host, answers, runs } = setup({
				sites: { [SHOP]: site(false) },
				granted: [patternOf(SHOP)],
				run: asksOnce({
					index: 0,
					verb: "click",
					target: "x",
					reasons: ["r"],
					token: "t1",
				}),
			});
			answers.push(answer);
			const outcome = await act(host);
			// Not answered in time is not the user's no (L2).
			expect(outcome.declined).toEqual({
				verb: "click",
				step: 0,
				...(answer === "timeout" ? { unanswered: true } : {}),
			});
			// The snapshot, and the run that asked.
			expect(runs).toHaveLength(2);
		}
	});

	test("level 3, nothing risky: Stop asking on <host> is offered, and puts the site at level 4", async () => {
		const { host, asked, answers, kv } = setup({
			sites: { [SHOP]: site(false, "every") },
			granted: [patternOf(SHOP)],
			run: asksOnce(batchAsk),
		});
		answers.push("site");
		const outcome = await act(host);
		expect(asked[0]?.action.stopAsking).toBe(true);
		expect(asked[0]?.action.steps).toHaveLength(2);
		expect(outcome.steps).toHaveLength(2);
		expect(
			((await kv.get("browserControlSites")) as ControlSites)[SHOP]?.ask,
		).toBe("risky");
	});

	test("in a frame of another site: Stop asking on its host only where the page's site is at level 4, as the lower level holds", async () => {
		const GRID = "https://grid.example";
		const document = (frameId: number, path: string, url: string) => ({
			frameId,
			path,
			url,
			title: "",
			state: "complete",
			children: [],
		});
		for (const [shop, offered] of [
			["every", false],
			["risky", true],
		] as const) {
			const { host, asked, answers } = setup({
				sites: {
					[SHOP]: site(false, shop),
					[GRID]: site(false, "every"),
				},
				granted: [patternOf(SHOP), patternOf(GRID)],
				frames: [
					document(0, "", `${SHOP}/form`),
					document(4, "0", `${GRID}/sheet`),
				],
				run: asksOnce(batchAsk),
			});
			answers.push("deny");
			const { snapshot } = await host.control.snapshot({ frame: "0" });
			await host.control.act(
				{ page: snapshot.key, steps: STEPS, client: CLIENT },
				new AbortController().signal,
			);
			expect(asked[0]?.question.origin).toBe(GRID);
			expect(asked[0]?.action.stopAsking).toBe(offered);
		}
	});

	test("level 3 with a risky step: no Stop asking, and its answer allows nothing", async () => {
		const risky: AskAnswer = {
			...batchAsk,
			steps: [
				batchAsk.steps?.[0] as NonNullable<AskAnswer["steps"]>[number],
				{ verb: "click", target: "button “Pay”", reasons: ["it pays"] },
			],
			stopsAfter: 1,
		};
		const { host, asked, answers, kv } = setup({
			sites: { [SHOP]: site(false, "every") },
			granted: [patternOf(SHOP)],
			run: asksOnce(risky),
		});
		answers.push("site");
		const outcome = await act(host);
		expect(asked[0]?.action.stopAsking).toBe(false);
		expect(asked[0]?.action.stopsAfter).toBe(1);
		expect(outcome.declined).toEqual({ verb: "do", step: 0 });
		expect(
			((await kv.get("browserControlSites")) as ControlSites)[SHOP]?.ask,
		).toBe("every");
	});

	test("the cap of waiting questions, or no AI app to ask for: not the user's no", async () => {
		const ask: AskAnswer = {
			index: 0,
			verb: "click",
			target: "x",
			reasons: ["r"],
			token: "t1",
		};
		const busy = setup({
			sites: { [SHOP]: site(false) },
			granted: [patternOf(SHOP)],
			run: asksOnce(ask),
		});
		busy.answers.push("busy");
		await expect(act(busy.host)).rejects.toThrow(TOO_MANY_QUESTIONS);
		const none = setup({
			sites: { [SHOP]: site(false) },
			granted: [patternOf(SHOP)],
			run: asksOnce(ask),
		});
		const { snapshot } = await none.host.control.snapshot({});
		await expect(
			none.host.control.act(
				{ page: snapshot.key, steps: STEPS },
				new AbortController().signal,
			),
		).rejects.toThrow(NEEDS_APP);
		expect(none.asked).toEqual([]);
	});

	test("Stop and Stop asking at once: Stop wins, the site stays off", async () => {
		const { host, kv, asked, answers } = setup({
			sites: { [SHOP]: site(false, "every") },
			granted: [patternOf(SHOP)],
			run: asksOnce(batchAsk),
		});
		const answer = Promise.withResolvers<Answer>();
		answers.push(answer.promise);
		const { snapshot } = await host.control.snapshot({});
		// Stop in the page while the question waits, then "Stop asking on <host>".
		const acting = host.control
			.act(
				{ page: snapshot.key, steps: STEPS, client: CLIENT },
				new AbortController().signal,
			)
			.catch(() => undefined);
		while (asked.length === 0) await Bun.sleep(1);
		await host.control.stop(1, SHOP);
		answer.resolve("site");
		await acting;
		expect(host.sites).toEqual([]);
		expect(
			((await kv.get("browserControlSites")) as ControlSites)[SHOP],
		).toBeUndefined();
	});

	test("Stop in a page: browser control goes off for the site, the panel told", async () => {
		const { host, changed } = setup({
			sites: { [SHOP]: site(false) },
			granted: [patternOf(SHOP)],
		});
		const before = changed.count;
		await host.control.stop(1, SHOP);
		expect(host.sites).toEqual([]);
		expect(changed.count).toBe(before + 1);
	});

	test("M10: the panel's switch, the policy and access taken away end the runs going on there (the gate's siteOff, allOff)", async () => {
		const { host, granted } = setup({
			sites: { [SHOP]: site(false), "https://b.example": site(false) },
			granted: [patternOf(SHOP), patternOf("https://b.example")],
		});
		const off: string[] = [];
		host.control.siteOff = (origin: string) => void off.push(origin);
		const all: string[] = [];
		host.control.allOff = (why: string) => void all.push(why);
		await host.switchOff(SHOP);
		expect(off).toEqual([SHOP]);
		granted.delete(patternOf("https://b.example"));
		await host.accessChanged();
		expect(off).toEqual([SHOP, "https://b.example"]);
		// Stop in a page: the gate ended the site's runs itself, not again here.
		await host.control.stop(1, SHOP);
		expect(off).toEqual([SHOP, "https://b.example", SHOP]);
		host.setPolicy(true);
		expect(all).toEqual([POLICY_OFF]);
	});

	test("actionView: the batch's steps, each with the AI app's words", () => {
		const view = actionView(
			{
				...batchAsk,
				said: [undefined, "go on"],
			},
			false,
		);
		expect(view).toEqual({
			verb: "do",
			target: "2 steps",
			reasons: [],
			steps: [
				{
					verb: "type into",
					target: "textbox “E-mail”",
					reasons: [],
					text: "joe@example.com",
				},
				{
					verb: "click",
					target: "button “Continue”",
					reasons: [],
					said: "go on",
				},
			],
			stopAsking: false,
		});
	});
});

describe("ask on a new site (iteration 61)", () => {
	const CLIENT = {
		kind: "relay" as const,
		grantId: "g1",
		id: "https://claude.ai/oauth",
		name: "Claude",
		host: "claude.ai",
	};
	const read = (host: ControlHost, asks = true) =>
		host.control.snapshot(
			asks ? { client: CLIENT } : {},
			new AbortController().signal,
		);
	const STEP: Step = { op: "scroll", direction: "down" };
	const act = (host: ControlHost) =>
		host.control.act(
			{ steps: [STEP], client: CLIENT },
			new AbortController().signal,
		);

	test("a read on a level 1 site asks; Allow once reads at level 2 and gives back the access asked for it", async () => {
		const { host, siteAsked, siteAnswers, runs, granted, removed } = setup();
		siteAnswers.push({ answer: "allow", grants: [patternOf(SHOP)] });
		const outcome = await read(host);
		expect(outcome.snapshot.key).toBe("k3f9x2");
		expect(siteAsked).toHaveLength(1);
		expect(siteAsked[0]?.access).toEqual({ need: 2, grant: "site" });
		expect(siteAsked[0]?.question).toMatchObject({
			origin: SHOP,
			need: 2,
			level: 1,
			tool: "browser_snapshot",
			client: CLIENT,
		});
		expect(runs.at(-1)?.ask).toBe("read");
		// The call ended: the access asked for it goes; the site stays at level 1.
		await Bun.sleep(0);
		expect(removed).toEqual([patternOf(SHOP)]);
		expect(granted.size).toBe(0);
		expect(host.levelAt(SHOP)).toBe(1);
	});

	test("Allow on <host> puts the site at the level the call needs, with the access as its own", async () => {
		const { host, siteAnswers, kv, removed, changed } = setup();
		siteAnswers.push({ answer: "site", grants: [patternOf(SHOP)] });
		await read(host);
		expect(host.levelAt(SHOP)).toBe(2);
		const stored = (await kv.get("browserControlSites")) as ControlSites;
		expect(stored[SHOP]).toMatchObject({ ask: "read", requested: true });
		expect(removed).toEqual([]);
		expect(changed.count).toBe(1);
	});

	test("Allow on <host> only moves a site up: one put higher while asked stays there, its calls go on (review of PR 348)", async () => {
		const s = setup({ granted: [patternOf(SHOP)] });
		s.siteAnswers.push({
			answer: "site",
			meanwhile: () => s.host.setLevel(SHOP, 4),
		});
		const outcome = await read(s.host);
		expect(outcome.snapshot.key).toBe("k3f9x2");
		expect(s.host.levelAt(SHOP)).toBe(4);
		const stored = (await s.kv.get("browserControlSites")) as ControlSites;
		expect(stored[SHOP]).toMatchObject({ ask: "risky" });
	});

	test("Don't allow and no answer: refused with what the AI app reads; nothing ran", async () => {
		for (const [answer, unanswered] of [
			["deny", false],
			["timeout", true],
		] as const) {
			const { host, siteAnswers, runs } = setup();
			siteAnswers.push({ answer });
			await expect(read(host)).rejects.toThrow(
				declinedLevel("shop.example", 2, 1, unanswered),
			);
			expect(runs).toEqual([]);
		}
	});

	test("the browser did not give the access: as Don't allow", async () => {
		const { host, siteAnswers, runs } = setup();
		siteAnswers.push({ answer: "allow" });
		await expect(read(host)).rejects.toThrow(
			declinedLevel("shop.example", 2, 1, false),
		);
		expect(runs).toEqual([]);
	});

	test("a step on a site the browser gave no access to yet: the site's question alone, then the step's", async () => {
		const { host, siteAsked, siteAnswers, asked, answers, runs } = setup({
			run: (request) =>
				request.allowed === undefined
					? {
							key: "k3f9x2",
							url: `${SHOP}/form`,
							steps: [],
							ask: {
								index: 0,
								verb: "do",
								target: "1 step",
								reasons: [],
								steps: [{ verb: "scroll", target: "the page", reasons: [] }],
								token: "t1",
							},
						}
					: {
							key: "k3f9x2",
							url: `${SHOP}/form`,
							steps: [{ notes: [] }],
						},
		});
		siteAnswers.push({ answer: "site", grants: [patternOf(SHOP)] });
		answers.push("allow");
		const outcome = await act(host);
		expect(siteAsked[0]?.access).toEqual({ need: 3, grant: "site" });
		expect(siteAsked[0]?.action).toBeUndefined();
		expect(runs[0]?.describe).toBeUndefined();
		expect(host.levelAt(SHOP)).toBe(3);
		expect(runs[0]?.ask).toBe("every");
		expect(asked).toHaveLength(1);
		expect(outcome.steps).toHaveLength(1);
	});

	test("declined at level 2: the AI app hears that reading still works", async () => {
		const { host, siteAnswers } = setup({
			sites: { [SHOP]: site(true, "read") },
			granted: [patternOf(SHOP)],
		});
		siteAnswers.push({ answer: "deny" });
		await expect(act(host)).rejects.toThrow(
			"AI apps may still read its pages (browser_snapshot, browser_screenshot).",
		);
	});

	test("no AI app to ask for: refused as before, nobody asked", async () => {
		const { host, siteAsked } = setup();
		await expect(read(host, false)).rejects.toThrow(
			"AI apps may not read on shop.example. Ask the user to allow it in the tab-mcp",
		);
		expect(siteAsked).toEqual([]);
	});

	test("a level high enough asks nothing; level 4 runs at its own level", async () => {
		const { host, siteAsked, runs } = setup({
			sites: { [SHOP]: site(false, "risky") },
			granted: [patternOf(SHOP)],
		});
		await act(host);
		expect(siteAsked).toEqual([]);
		expect(runs[0]?.ask).toBe("risky");
	});

	test("a screenshot without the access to all sites: the question asks the browser for it", async () => {
		const { host, siteAsked, siteAnswers } = setup();
		siteAnswers.push({
			answer: "allow",
			grants: ["<all_urls>", patternOf(SHOP)],
		});
		const origin = await host.control.inTab(undefined, async (_tab, o) => o, {
			tool: "browser_screenshot",
			client: CLIENT,
			call: new AbortController().signal,
		});
		expect(origin).toBe(SHOP);
		expect(siteAsked[0]?.access).toEqual({ need: 2, grant: "all" });
	});
});

describe("one question for the site and the steps (owner, 2026-12-22)", () => {
	const CLIENT = {
		kind: "relay" as const,
		grantId: "g1",
		id: "https://claude.ai/oauth",
		name: "Claude",
		host: "claude.ai",
	};
	const FORM = `
		<form id="f"><input id="qty" aria-label="Qty" name="qty" value="1">
			<input id="pw" type="password" aria-label="Password" name="pw">
			<button id="order">Place order</button></form>
		<label role="button" tabindex="0" for="file">Receipt</label><input type="file" id="file">
		<button type="button" id="more">More</button>`;
	const waits = {
		reaction: 5,
		late: 20,
		quiet: 5,
		cap: 100,
		scroll: 1,
		ready: 100,
		poll: 2,
	};

	/** A site at `level`, its page read before (the AI app has the key and references). */
	async function shop(level: 1 | 2, html = FORM) {
		const window = new Window({ url: `${SHOP}/form` });
		window.document.body.innerHTML = html;
		const document = window.document as unknown as Document;
		const done: string[] = [];
		const framed: string[] = [];
		const listen = () => {
			for (const id of ["order", "more"])
				document.getElementById(id)?.addEventListener("click", (e) => {
					e.preventDefault();
					done.push(id);
					document.body.append(document.createElement("hr"));
				});
		};
		listen();
		const make = () =>
			new Engine(document, {
				layout: false,
				waits,
				onRun: (request) => void (request.frame && framed.push(request.frame)),
			});
		let engine = make();
		const s = setup({
			granted: [patternOf(SHOP)],
			sites: { [SHOP]: site(false, "read") },
			engine: () => engine,
		});
		const { snapshot } = await s.host.control.snapshot({});
		// Only the entry goes: the access stays (`requested: false`).
		if (level === 1) await s.host.setLevel(SHOP, 1);
		s.runs.length = 0;
		framed.length = 0;
		const ref = (name: string) => {
			const line = snapshot.outline
				.split("\n")
				.find((l) => l.includes(`"${name}"`));
			const found = /\[(e\d+)\]/.exec(line ?? "")?.[1];
			if (!found) throw new Error(`no ref for ${name} in\n${snapshot.outline}`);
			return found;
		};
		return {
			...s,
			document,
			done,
			framed,
			ref,
			field: (id: string) => document.getElementById(id) as HTMLInputElement,
			/** The page's script starts again, as after a reload. */
			reload: () => {
				engine = make();
			},
			act: (steps: Step[], element?: (step: Step) => string | undefined) =>
				s.host.control.act(
					{
						page: snapshot.key,
						steps,
						client: CLIENT,
						app: "Claude (claude.ai)",
						...(element ? { element } : {}),
					},
					new AbortController().signal,
				),
		};
	}
	const RISKY = ["it submits a form", "its words say “place order”"];

	test("the question shows the steps with why; Allow on <host> raises the site and runs them, no second question", async () => {
		for (const level of [1, 2] as const) {
			const s = await shop(level);
			s.siteAnswers.push({ answer: "site" });
			const outcome = await s.act(
				[
					{ op: "type", ref: s.ref("Qty"), text: "2" },
					{ op: "click", ref: s.ref("Place order") },
				],
				(step) => (step.op === "click" ? "the order button" : undefined),
			);
			expect(s.siteAsked).toHaveLength(1);
			expect(s.siteAsked[0]?.access).toEqual({ need: 3 });
			expect(s.siteAsked[0]?.action).toMatchObject({
				target: "2 steps",
				steps: [
					{ verb: "type into", target: "textbox “Qty”", text: "2" },
					{
						verb: "click",
						target: "button “Place order”",
						reasons: expect.arrayContaining([RISKY[1]]),
						said: "the order button",
					},
				],
				stopAsking: false,
			});
			expect(s.asked).toEqual([]);
			expect(outcome.error).toBeUndefined();
			expect(outcome.steps).toHaveLength(2);
			expect(s.done).toEqual(["order"]);
			expect(s.field("qty").value).toBe("2");
			expect(s.host.levelAt(SHOP)).toBe(3);
		}
	});

	test("Allow once runs what was shown and leaves the level alone", async () => {
		for (const level of [1, 2] as const) {
			const s = await shop(level);
			s.siteAnswers.push({ answer: "allow" });
			const steps: Step[] = [{ op: "click", ref: s.ref("More") }];
			const outcome = await s.act(steps);
			expect(outcome.steps).toHaveLength(1);
			expect(s.done).toEqual(["more"]);
			expect(s.asked).toEqual([]);
			expect(s.host.levelAt(SHOP)).toBe(level);
			// The next call asks again.
			s.siteAnswers.push({ answer: "deny" });
			await expect(s.act(steps)).rejects.toThrow("did not allow");
			expect(s.siteAsked).toHaveLength(2);
			expect(s.done).toEqual(["more"]);
		}
	});

	test("until the answer nothing runs and no frame shows; Don't allow and no answer do nothing", async () => {
		for (const answer of ["deny", "timeout"] as const) {
			const s = await shop(1);
			s.siteAnswers.push({
				answer,
				meanwhile: async () => {
					expect(s.runs.map((r) => r.describe)).toEqual([true]);
					expect(s.framed).toEqual([]);
				},
			});
			await expect(
				s.act([{ op: "click", ref: s.ref("Place order") }]),
			).rejects.toThrow(
				declinedLevel("shop.example", 3, 1, answer === "timeout"),
			);
			expect(s.runs).toHaveLength(1);
			expect(s.done).toEqual([]);
			expect(s.framed).toEqual([]);
		}
	});

	test("the page changed while asked (a value, the address of the form, the button, a reload): asked again, about the steps as they are now", async () => {
		const changes: ((s: Awaited<ReturnType<typeof shop>>) => void)[] = [
			(s) => {
				s.field("qty").value = "100";
			},
			(s) =>
				s.document.getElementById("f")?.setAttribute("action", "/elsewhere"),
			(s) => {
				s.document.getElementById("order")?.setAttribute("formaction", "/x");
			},
		];
		for (const change of changes)
			for (const answer of ["site", "allow"] as const) {
				const s = await shop(1);
				s.siteAnswers.push({ answer, meanwhile: async () => change(s) });
				s.answers.push("deny");
				const outcome = await s.act([
					{ op: "click", ref: s.ref("Place order") },
				]);
				expect(s.siteAsked).toHaveLength(1);
				expect(s.asked).toHaveLength(1);
				expect(s.asked[0]?.action.steps?.[0]?.target).toBe(
					"button “Place order”",
				);
				expect(outcome.declined).toMatchObject({ step: 0 });
				expect(s.done).toEqual([]);
				expect(s.host.levelAt(SHOP)).toBe(answer === "site" ? 3 : 1);
			}
	});

	test("a reload while asked: an Allow of the page before allows nothing in the new one", async () => {
		const s = await shop(1);
		s.siteAnswers.push({
			answer: "site",
			meanwhile: async () => s.reload(),
		});
		const outcome = await s.act([{ op: "click", ref: s.ref("Place order") }]);
		expect(outcome.stale).toBe("page");
		expect(s.done).toEqual([]);
		// Without a page key (a key where the focus is): the Allow is not known, so asked again.
		const k = await shop(1);
		k.field("qty").focus();
		k.siteAnswers.push({
			answer: "site",
			meanwhile: async () => k.reload(),
		});
		k.answers.push("deny");
		const pressed = await k.host.control.act(
			{ steps: [{ op: "key", key: "Enter" }], client: CLIENT },
			new AbortController().signal,
		);
		expect(k.siteAsked[0]?.action?.steps?.[0]?.verb).toBe("press Enter in");
		expect(k.asked).toHaveLength(1);
		expect(pressed.declined).toBeDefined();
	});

	test("a reason the question did not show asks again, before its step", async () => {
		const s = await shop(1);
		s.document.getElementById("more")?.addEventListener("click", () => {
			const button = s.document.createElement("button");
			button.id = "gone";
			button.type = "button";
			button.textContent = "Delete";
			button.addEventListener("click", () => s.done.push("gone"));
			s.document.body.append(button);
		});
		s.siteAnswers.push({ answer: "site" });
		s.answers.push("deny");
		const outcome = await s.act([
			{ op: "click", ref: s.ref("More") },
			{ op: "click", ref: { role: "button", name: "Delete" } },
		]);
		expect(s.siteAsked[0]?.action?.steps?.[1]?.reasons).toEqual([]);
		expect(s.asked).toHaveLength(1);
		expect(s.asked[0]?.action.reasons).toEqual(["its words say “delete”"]);
		expect(outcome.declined).toMatchObject({ step: 1 });
		expect(s.done).toEqual(["more"]);
	});

	test("a step a hard rule refuses: refused before anything is asked; which rule only where the page may be read", async () => {
		for (const level of [1, 2] as const)
			for (const refused of ["Password", "Receipt"]) {
				const s = await shop(level);
				const steps: Step[] = [
					{ op: "click", ref: s.ref("More") },
					refused === "Password"
						? { op: "type", ref: s.ref(refused), text: "x" }
						: { op: "click", ref: s.ref(refused) },
				];
				const error = await s.act(steps).then(
					() => undefined,
					(e: Error) => e.message,
				);
				if (level === 1) expect(error).toBe(NEVER_DONE);
				else
					expect(error).toBe(
						refused === "Password"
							? "The user must type into this field themselves."
							: "Choosing a file is for the user to do.",
					);
				expect(s.siteAsked).toEqual([]);
				expect(s.done).toEqual([]);
			}
	});

	test("before the Allow at level 1, a refusal says nothing of the other steps, nor where the focus is (review of PR 348)", async () => {
		for (const gone of [false, true]) {
			const s = await shop(1);
			if (gone) s.document.getElementById("more")?.remove();
			await expect(
				s.act([
					{ op: "click", ref: s.ref("More") },
					{ op: "type", ref: s.ref("Password"), text: "x" },
				]),
			).rejects.toThrow(NEVER_DONE);
			expect(s.siteAsked).toEqual([]);
		}
		for (const id of ["pw", "qty"]) {
			const s = await shop(1);
			s.field(id).focus();
			s.siteAnswers.push({ answer: "deny" });
			await expect(s.act([{ op: "key", key: "a" }])).rejects.toThrow(
				declinedLevel("shop.example", 3, 1, false),
			);
			expect(s.siteAsked).toHaveLength(1);
			// The user sees the step only where it could run.
			expect(s.siteAsked[0]?.action === undefined).toBe(id === "pw");
		}
		// Where the page may be read, at once and with why.
		const two = await shop(2);
		two.field("pw").focus();
		await expect(two.act([{ op: "key", key: "a" }])).rejects.toThrow(
			"The user must type into this field themselves.",
		);
		expect(two.siteAsked).toEqual([]);
	});

	test("Stop, or the site put lower, while the question is open: it closes, and a late Allow raises nothing (review of PR 348)", async () => {
		for (const [end, why] of [
			["stop", STOPPED],
			["lower", SWITCHED_OFF],
		] as const)
			for (const answer of ["site", "allow"] as const) {
				const s = await shop(2);
				s.siteAnswers.push({
					answer,
					meanwhile: async () => {
						if (end === "stop") await s.host.control.stop(1, SHOP, true);
						else await s.host.setLevel(SHOP, 1);
						expect(s.siteSignals[0]?.aborted).toBe(true);
					},
				});
				await expect(
					s.act([{ op: "click", ref: s.ref("More") }]),
				).rejects.toThrow(why);
				expect(s.host.levelAt(SHOP)).toBe(1);
				expect(s.done).toEqual([]);
			}
	});

	test("what the page would answer (a reference gone, no such element, another page) stays from the AI app until the Allow", async () => {
		const cases: ((s: Awaited<ReturnType<typeof shop>>) => Step[])[] = [
			(s) => {
				s.document.getElementById("more")?.remove();
				return [{ op: "click", ref: s.ref("More") }];
			},
			() => [{ op: "click", ref: { role: "button", name: "Nowhere" } }],
			(s) => {
				s.reload();
				return [{ op: "click", ref: s.ref("More") }];
			},
			() => [{ op: "wait_for", text: "Place order" }],
		];
		for (const make of cases) {
			const s = await shop(1);
			const steps = make(s);
			s.siteAnswers.push({ answer: "deny" });
			await expect(s.act(steps)).rejects.toThrow(
				declinedLevel("shop.example", 3, 1, false),
			);
			expect(s.siteAsked).toHaveLength(1);
			// Nobody can ask: the same words whatever is on the page.
			await expect(
				s.host.control.act(
					{ steps, page: "zzzzzz" },
					new AbortController().signal,
				),
			).rejects.toThrow("Ask the user to allow it in the tab-mcp");
		}
	});

	test("a page that does not answer: the site's question alone, then the step's", async () => {
		const s = setup({
			granted: [patternOf(SHOP)],
			run: (request) => {
				if (request.describe) throw new Error("Cannot access contents");
				return {
					key: "k3f9x2",
					url: `${SHOP}/form`,
					steps: request.steps.map(() => ({ notes: [] })),
				};
			},
		});
		s.siteAnswers.push({ answer: "allow" });
		const outcome = await s.host.control.act(
			{ steps: [{ op: "scroll", direction: "down" }], client: CLIENT },
			new AbortController().signal,
		);
		expect(s.siteAsked[0]?.action).toBeUndefined();
		expect(s.runs.at(-1)?.allowed).toBeUndefined();
		expect(outcome.steps).toHaveLength(1);
	});

	describe("Never ask (YOLO) (DEC-248)", () => {
		/** A page of a site at `level`, with "Never ask" on. */
		async function yolo(level: 1 | 2 = 1) {
			const s = await shop(level);
			s.granted.add(ALL);
			expect(await s.host.neverAsk.turnOn()).toBe(true);
			return s;
		}

		test("a site at the first level: risky steps run with no question; its level stays the first", async () => {
			const s = await yolo();
			const outcome = await s.act([
				{ op: "type", ref: s.ref("Qty"), text: "2" },
				{ op: "click", ref: s.ref("Place order") },
				{ op: "click", ref: s.ref("More") },
			]);
			expect(outcome.steps).toHaveLength(3);
			expect(s.done).toEqual(["order", "more"]);
			expect([s.siteAsked, s.asked]).toEqual([[], []]);
			expect(s.host.levelAt(SHOP)).toBe(1);
			expect(s.host.levels).toEqual([]);
			await s.host.control.snapshot({ client: CLIENT });
			await s.host.control.inTab(undefined, async () => {});
			expect(s.siteAsked).toEqual([]);
			// The engine is told, and only then.
			expect(s.runs.every((r) => r.neverAsk === true)).toBe(true);
			s.host.neverAsk.off();
			s.siteAnswers.push({ answer: "deny" });
			await expect(
				s.act([{ op: "click", ref: s.ref("More") }]),
			).rejects.toThrow(declinedLevel("shop.example", 3, 1, false));
			expect(s.siteAsked).toHaveLength(1);
		});

		test("still refused: a password field, a file chooser, a site tab-mcp never controls, the policy", async () => {
			const s = await yolo();
			for (const step of [
				{ op: "type", ref: s.ref("Password"), text: "x" },
				{ op: "click", ref: s.ref("Receipt") },
			] as Step[]) {
				const outcome = await s.act([step]).catch((e: Error) => e);
				expect(
					outcome instanceof Error ? outcome.message : JSON.stringify(outcome),
				).toMatch(
					/must type into this field themselves|Choosing a file is for the user/,
				);
			}
			expect(s.field("pw").value).toBe("");
			const relay = { id: 1, url: `${RELAY}/authorize`, title: "" };
			await expect(s.host.control.check(relay)).rejects.toThrow();
			s.host.setPolicy(true);
			expect(s.host.neverAsk.since).toBeUndefined();
			await expect(s.host.control.check(s.tab(SHOP))).rejects.toThrow(
				POLICY_OFF,
			);
			expect(await s.host.neverAsk.turnOn()).toBe(false);
			// The policy taken away again does not bring it back.
			s.host.setPolicy(false);
			expect(s.host.neverAsk.since).toBeUndefined();
			expect(s.session.data.has(NEVER_ASK_KEY)).toBe(false);
		});

		test("Stop, in the page or the panel, turns it off and puts the site to the first level", async () => {
			for (const fromPanel of [true, false]) {
				const s = await yolo(2);
				await s.host.control.stop(1, SHOP, fromPanel);
				expect(s.host.neverAsk.since).toBeUndefined();
				expect(s.host.levelAt(SHOP)).toBe(1);
				await Bun.sleep(1);
				expect(s.session.data.has(NEVER_ASK_KEY)).toBe(false);
			}
		});

		test("off while a call runs under it: the call ends, the page is told, no further step runs; a call that began under the site's level goes on", async () => {
			const s = await yolo();
			const acting = s
				.act([
					{ op: "wait_for", text: "Never shown", timeout: 5_000 },
					{ op: "click", ref: s.ref("More") },
				])
				.then(
					() => "ran",
					(e: Error) => e.message,
				);
			while (s.runs.length === 0) await Bun.sleep(1);
			s.host.neverAsk.off();
			expect(await acting).toBe(NEVER_ASK_OFF);
			expect(s.told.map((t) => t.what)).toEqual(["hide", "cancel"]);

			// A site at level 4, its call begun before the switch went on.
			const own = await shop(2);
			await own.host.setLevel(SHOP, 4);
			const running = own.act([
				{ op: "wait_for", text: "Shown now", timeout: 2_000 },
				{ op: "click", ref: own.ref("More") },
			]);
			while (own.runs.length === 0) await Bun.sleep(1);
			own.granted.add(ALL);
			expect(await own.host.neverAsk.turnOn()).toBe(true);
			own.host.neverAsk.off();
			own.document.body.append("Shown now");
			expect((await running).steps).toHaveLength(2);
			expect(own.done).toEqual(["more"]);
		});

		test("a call that ran without a question it would have asked is marked: a site below its level, a risky step; not one the level allows", async () => {
			const s = await yolo();
			// One mark a call, however often it is made.
			const marked = () => new Set(s.unasked).size;
			await s.act([{ op: "click", ref: s.ref("More") }]);
			expect(marked()).toBe(1);
			await s.host.setLevel(SHOP, 4);
			s.unasked.length = 0;
			await s.act([{ op: "click", ref: s.ref("More") }]);
			await s.host.control.snapshot(
				{ client: CLIENT },
				new AbortController().signal,
			);
			expect(s.unasked).toEqual([]);
			await s.act([{ op: "click", ref: s.ref("Place order") }]);
			expect(marked()).toBe(1);
			// Level 3 asks before every step.
			await s.host.setLevel(SHOP, 3);
			await s.act([{ op: "click", ref: s.ref("More") }]);
			expect(marked()).toBe(2);
			s.host.neverAsk.off();
			await s.host.setLevel(SHOP, 4);
			await s.act([{ op: "click", ref: s.ref("More") }]);
			expect(marked()).toBe(2);
		});

		test("turned on again after Stop in the page, the page works again: the run says since when", async () => {
			const s = await yolo();
			await s.act([{ op: "click", ref: s.ref("More") }]);
			expect(s.runs.at(-1)?.since).toBe(s.host.neverAsk.since as number);
		});

		test("off between two calls: the frame that says it is on goes from the page", async () => {
			const s = await yolo();
			await s.act([{ op: "click", ref: s.ref("More") }]);
			s.told.length = 0;
			s.host.neverAsk.off();
			expect(s.told).toEqual([{ page: 1, what: "hide" }]);
			// A frame of a call under the site's own level stays.
			const own = await shop(2);
			await own.host.setLevel(SHOP, 4);
			await own.act([{ op: "click", ref: own.ref("More") }]);
			own.granted.add(ALL);
			await own.host.neverAsk.turnOn();
			own.told.length = 0;
			own.host.neverAsk.off();
			expect(own.told).toEqual([]);
		});

		test("off while a link's tab is waited for: tab-mcp opens none for the call", async () => {
			const s = await yolo();
			const link = s.document.createElement("a");
			link.href = `${SHOP}/help`;
			link.target = "_blank";
			link.textContent = "Help";
			s.document.body.append(link);
			const { snapshot } = await s.host.control.snapshot({ client: CLIENT });
			const ref =
				/\[(e\d+)\]/.exec(
					snapshot.outline.split("\n").find((l) => l.includes(`"Help"`)) ?? "",
				)?.[1] ?? "";
			const run = () =>
				s.host.control.act(
					{
						page: snapshot.key,
						steps: [{ op: "click", ref }],
						client: CLIENT,
						app: "Claude",
					},
					new AbortController().signal,
				);
			await run();
			expect(s.opened).toEqual([`${SHOP}/help`]);
			s.runs.length = 0;
			const acting = run().then(
				() => "ran",
				(e: Error) => e.message,
			);
			while (s.runs.length === 0) await Bun.sleep(1);
			// The step is done by now; the wait for the browser's tab is not.
			await Bun.sleep(120);
			s.host.neverAsk.off();
			expect(await acting).toBe(NEVER_ASK_OFF);
			expect(s.opened).toHaveLength(1);
		});

		test("turned on while a question is open: the question stays the user's to answer", async () => {
			const s = await shop(1);
			s.granted.add(ALL);
			s.siteAnswers.push({
				answer: "deny",
				meanwhile: async () => {
					expect(await s.host.neverAsk.turnOn()).toBe(true);
					expect(s.siteSignals[0]?.aborted).toBe(false);
				},
			});
			await expect(
				s.act([{ op: "click", ref: s.ref("More") }]),
			).rejects.toThrow(declinedLevel("shop.example", 3, 1, false));
			expect(s.done).toEqual([]);
			await s.act([{ op: "click", ref: s.ref("More") }]);
			expect(s.done).toEqual(["more"]);
		});

		test("the access to all sites gone without an event: the next call finds it off and asks", async () => {
			const s = await yolo();
			s.granted.delete(ALL);
			s.siteAnswers.push({ answer: "deny" });
			await expect(
				s.act([{ op: "click", ref: s.ref("More") }]),
			).rejects.toThrow(declinedLevel("shop.example", 3, 1, false));
			expect(s.host.neverAsk.since).toBeUndefined();
		});
	});
});
