/** Browser control's place in the worker: the sites, their access, what the panel is shown (iteration 57). */

import { describe, expect, test } from "bun:test";
import type {
	AskAnswer,
	RunRequest,
	RunResult,
	Step,
} from "../src/control/protocol.ts";
import type { ActionView, Answer } from "../src/protocol.ts";
import { type ControlQuestion, POLICY_OFF } from "../src/worker/control.ts";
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

const SHOP = "https://shop.example";
const RELAY = "https://relay.example";

function setup(
	options: {
		granted?: string[];
		sites?: ControlSites;
		policyOff?: boolean;
		uses?: (pattern: string) => boolean;
		appHosts?: string[];
		run?: (request: RunRequest) => RunResult;
	} = {},
) {
	const granted = new Set(options.granted ?? []);
	const removed: string[] = [];
	const changed = { count: 0 };
	const asked: { question: ControlQuestion; action: ActionView }[] = [];
	const runs: RunRequest[] = [];
	const answers: (Answer | "timeout" | "busy")[] = [];
	const kv = memoryKv(
		options.sites ? { browserControlSites: options.sites } : {},
	);
	const permissions = {
		contains: async ({ origins }: chrome.permissions.Permissions) =>
			(origins ?? []).every((o) => granted.has(o)),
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
				return answers.shift() ?? "deny";
			},
			permissions,
			getTab: async (id) => ({ id, url: `${SHOP}/form`, title: "Form" }),
			browser: {
				run: async (_page, request) => {
					runs.push(request);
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
				watchOpened: () => async () => [],
				openTab: async () => undefined,
				hideFrame: async () => {},
			},
		},
	);
	const tab = (url: string) => ({ id: 1, url, title: "" });
	return { host, kv, granted, removed, changed, tab, asked, answers, runs };
}

const site = (requested: boolean, ask: "risky" | "every" = "risky") => ({
	ask,
	requested,
	since: 1,
});

describe("browser control's sites", () => {
	test("switching on stores the site, asking only before risky actions", async () => {
		const { host, kv, changed } = setup();
		await host.switchOn(SHOP, true);
		expect(host.sites).toEqual([SHOP]);
		expect(host.announced).toBe(true);
		const stored = (await kv.get("browserControlSites")) as ControlSites;
		expect(stored[SHOP]).toMatchObject({ ask: "risky", requested: true });
		expect(changed.count).toBe(1);
	});

	test("switching on does nothing for a page that is no site, or by policy", async () => {
		const { host, changed } = setup();
		await host.switchOn("null", false);
		expect(host.sites).toEqual([]);
		const off = setup({ policyOff: true });
		await off.host.switchOn(SHOP, false);
		expect(off.host.sites).toEqual([]);
		expect(changed.count + off.changed.count).toBe(0);
	});

	test("asking before every action is kept, and only for a site that is on", async () => {
		const { host, kv } = setup({ sites: { [SHOP]: site(false) } });
		await host.setAsk(SHOP, "every");
		await host.setAsk("https://other.example", "every");
		const stored = (await kv.get("browserControlSites")) as ControlSites;
		expect(stored[SHOP]?.ask).toBe("every");
		expect(Object.keys(stored)).toEqual([SHOP]);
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
		await host.switchOn(SHOP, false);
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
		const on = host.switchOn(SHOP, false);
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
		expect(await refused).toContain("Browser control is off on shop.example");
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
			on: false,
			ask: "risky",
			granted: true,
		});
	});

	test("a site that is on shows how it asks, and no access if the browser has none", async () => {
		const { host, tab } = setup({ sites: { [SHOP]: site(true, "every") } });
		expect(await host.view(tab(`${SHOP}/`))).toMatchObject({
			on: true,
			ask: "every",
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
		target: "2 actions",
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

	test("Ask before every action, nothing risky: Stop asking on <host> is offered, and turns the mode off", async () => {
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

	test("Ask before every action with a risky step: no Stop asking, and its answer allows nothing", async () => {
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
		const { host, kv } = setup({
			sites: { [SHOP]: site(false, "every") },
			granted: [patternOf(SHOP)],
		});
		await Promise.all([host.setAsk(SHOP, "risky"), host.control.stop(1, SHOP)]);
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
				tab: { id: 1, url: SHOP, title: "" },
				origin: SHOP,
				step: STEPS[0] as Step,
				said: [undefined, "go on"],
				call: new AbortController().signal,
			},
			false,
		);
		expect(view).toEqual({
			verb: "do",
			target: "2 actions",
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
