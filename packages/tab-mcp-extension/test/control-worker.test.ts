/**
 * Browser control in the worker (iteration 57): the blocked sites, the
 * per-site setting, and the gate's order (steps 1-7) with the browser and
 * the page faked.
 */

import { describe, expect, jest, spyOn, test } from "bun:test";
import { blockedReason, registrableDomain } from "../src/control/blocked.ts";
import {
	ACT_BUDGET_MS,
	type RunRequest,
	type RunResult,
	type Snapshot,
	STOPPED,
	type Step,
	TIME_UP,
} from "../src/control/protocol.ts";
import type { TargetTab } from "../src/tabs.ts";
import {
	BEING_ASKED,
	BrowserControl,
	type ControlDeps,
	type ControlQuestion,
	DOCUMENT_GONE,
	FRAME_HOLD_MS,
	KEY_CLASH,
	localTab,
	NEEDS_PAGE,
	NO_ANSWER,
	OPENS_CHANGED,
	OPENS_FAILED,
	OTHER_MEMBER,
	OTHER_PAGE,
	type PageTarget,
	POINT_NEEDS_PAGE,
	POLICY_OFF,
	READ_DEADLINE_MS,
	RUN_MARGIN_MS,
	STAYED,
	STAYED_END,
	SWITCHED_OFF,
	UNKNOWN_PAGE,
} from "../src/worker/control.ts";
import {
	CONTROL_SITES_KEY,
	controlOn,
	loadControlSites,
	removeControlSite,
	setControlSite,
} from "../src/worker/control-sites.ts";
import { memoryKv } from "../src/worker/kv.ts";

const CONTEXT = {
	relay: "https://relay.example",
	appHosts: ["claude.ai", "chatgpt.com"],
};
const blocked = (url: string) => blockedReason(url, CONTEXT);

describe("blocked sites, one test per row", () => {
	test("browser pages, add-on stores, non-http(s)", () => {
		expect(blocked("chrome://settings")).toContain("only on web pages");
		expect(blocked("https://chromewebstore.google.com/detail/x")).toContain(
			"only on web pages",
		);
		expect(blocked("file:///etc/hosts")).toContain("only on web pages");
	});

	test("the relay's own site, any page", () => {
		expect(blocked("https://relay.example/pair?code=1")).toContain(
			"relay's own pages",
		);
	});

	test("the connected AI apps' sites and their registrable domains (Claude Code's host too); the vendors' consoles", () => {
		expect(blocked("https://claude.ai/chat/1")).toContain("AI app's own site");
		expect(blocked("https://www.chatgpt.com/")).toContain("AI app's own site");
		expect(
			blockedReason("https://claude.ai/", {
				...CONTEXT,
				appHosts: ["code.claude.ai"],
			}),
		).toContain("AI app's own site");
		// A host with a port: the name counts.
		expect(
			blockedReason("https://chat.example.com/x", {
				...CONTEXT,
				appHosts: ["chat.example.com:8443"],
			}),
		).toContain("AI app's own site");
		expect(blocked("https://console.anthropic.com/keys")).toContain("console");
		expect(blocked("https://platform.openai.com/api-keys")).toContain(
			"console",
		);
		expect(blocked("https://aistudio.google.com/")).toContain("console");
	});

	test("sign-in and consent pages: providers, paths, and an OAuth authorisation on any host", () => {
		expect(blocked("https://accounts.google.com/o/oauth2")).toContain(
			"sign-in",
		);
		expect(blocked("https://login.microsoftonline.com/common")).toContain(
			"sign-in",
		);
		expect(blocked("https://github.com/login")).toContain("sign-in");
		expect(blocked("https://github.com/settings/tokens")).toContain("sign-in");
		expect(blocked("https://gitlab.com/oauth/authorize")).toContain("sign-in");
		expect(
			blocked(
				"https://id.unknown.example/authorize?client_id=a&redirect_uri=b",
			),
		).toContain("sign-in");
		expect(
			blocked("https://id.unknown.example/x?client_id=a&response_type=code"),
		).toContain("sign-in");
		// A switched-on host keeps its blocked paths; the rest is fine.
		expect(blocked("https://github.com/microsoft/playwright")).toBeUndefined();
		expect(blocked("https://shop.example/?client_id=a")).toBeUndefined();
	});

	test("sign-in and settings paths as the server reads them: escapes, slashes, case, suffixes", () => {
		for (const url of [
			"https://github.com//settings/tokens",
			"https://github.com/%73ettings/tokens",
			"https://github.com/%2573ettings/tokens",
			"https://github.com//login",
			"https://github.com/%6Cogin",
			"https://github.com/login.html",
			"https://github.com/login;x=1",
			"https://github.com/LOGIN",
			"https://github.com/settings/",
			"https://github.com/x/..%2F%2E%2E/settings/keys",
			"https://github.com./settings",
			"https://github.com//login/oauth/authorize?client_id=X&scope=repo",
			"https://github.com/organizations/acme/settings/personal-access-tokens",
			"https://github.com/acme/app/settings/keys",
			"https://gitlab.com/-/user_settings/personal_access_tokens",
			"https://gitlab.com/-/profile/password/edit",
			"https://gitlab.com//users/sign_in",
			"https://gitlab.com/users/password/new",
			"https://gitlab.com/acme/app/-/settings/repository",
			"https://gitlab.com/groups/acme/-/settings/access_tokens",
			"https://gitlab.com/acme/app/edit",
			"https://gitlab.com/acme/sub/app/edit",
			"https://gitlab.com/groups/acme/-/edit",
			"https://gitlab.com/acme/app/-/project_members",
			"https://gitlab.com/groups/acme/-/group_members",
		])
			expect([url, blocked(url)]).toEqual([
				url,
				expect.stringContaining("sign-in"),
			]);
		for (const url of [
			"https://github.com/loginfo/repo",
			"https://github.com/settings-sync/app",
			"https://github.com/acme/app/blob/main/settings/x.json",
			"https://gitlab.com/acme/app/-/issues",
			"https://gitlab.com/acme/app/-/issues/1/edit",
			"https://gitlab.com/acme/app/-/wikis/home/edit",
			"https://gitlab.com/acme/app/-/editor",
			"https://lastpass.com/pricing",
		])
			expect([url, blocked(url)]).toEqual([url, undefined]);
		expect(blocked("https://lastpass.com//Vault/")).toContain(
			"password manager",
		);
	});

	test("password manager vaults", () => {
		for (const url of [
			"https://vault.bitwarden.com/#/vault",
			"https://my.1password.com/",
			"https://lastpass.com/vault/",
			"https://keepersecurity.com/vault/#",
			"https://app.dashlane.com/",
			"https://pass.proton.me/",
		])
			expect(blocked(url)).toContain("password manager");
		expect(blocked("https://lastpass.com/pricing")).toBeUndefined();
	});

	test("registrable domains, approximately", () => {
		expect(registrableDomain("chat.claude.ai")).toBe("claude.ai");
		expect(registrableDomain("www.shop.co.uk")).toBe("shop.co.uk");
		expect(registrableDomain("localhost")).toBe("localhost");
		expect(registrableDomain("127.0.0.1")).toBe("127.0.0.1");
	});
});

describe("the per-site setting (browserControlSites)", () => {
	test("garbage loads as nothing; invalid entries are left out; unknown fields are kept; no other key is written", async () => {
		expect(
			await loadControlSites(memoryKv({ [CONTROL_SITES_KEY]: "x" })),
		).toEqual({});
		expect(
			await loadControlSites(memoryKv({ [CONTROL_SITES_KEY]: [1] })),
		).toEqual({});
		const kv = memoryKv({
			[CONTROL_SITES_KEY]: {
				"https://a.example": {
					ask: "risky",
					requested: true,
					since: 1,
					later: "kept",
				},
				"https://b.example": { ask: "sometimes", requested: true, since: 1 },
				null: { ask: "risky", requested: false, since: 1 },
			},
			allowedTools: { "https://a.example": ["x"] },
		});
		const sites = await loadControlSites(kv);
		expect(Object.keys(sites)).toEqual(["https://a.example"]);
		const after = await setControlSite(
			kv,
			"https://c.example",
			{ requested: true },
			5,
		);
		expect(after["https://a.example"]?.["later"]).toBe("kept");
		expect(after["https://c.example"]).toEqual({
			ask: "risky",
			requested: true,
			since: 5,
		});
		expect([...kv.data.keys()].sort()).toEqual([
			"allowedTools",
			CONTROL_SITES_KEY,
		]);
		expect(kv.data.get("allowedTools")).toEqual({ "https://a.example": ["x"] });
	});

	test("on by exact origin; ask mode changes keep since; off returns what was there; an opaque origin changes nothing", async () => {
		const kv = memoryKv();
		await setControlSite(kv, "https://a.example", {}, 1);
		const changed = await setControlSite(
			kv,
			"https://a.example",
			{ ask: "every" },
			9,
		);
		expect(changed["https://a.example"]).toEqual({
			ask: "every",
			requested: false,
			since: 1,
		});
		expect(controlOn(changed, "https://a.example")).toBe(true);
		expect(controlOn(changed, "http://a.example")).toBe(false);
		expect(controlOn(changed, "https://sub.a.example")).toBe(false);
		expect(await setControlSite(kv, "null", {})).toEqual(changed);
		const { sites, removed } = await removeControlSite(kv, "https://a.example");
		expect(sites).toEqual({});
		expect(removed?.ask).toBe("every");
	});
});

describe("the gate, in order", () => {
	const SITE = "https://shop.example";
	const tabs = new Map<number, TargetTab>([
		[1, { id: 1, url: `${SITE}/cart`, title: "Cart" }],
		[2, { id: 2, url: `${SITE}/other`, title: "Other" }],
		[3, { id: 3, url: "https://off.example/", title: "Off" }],
	]);
	const snapshotOf = (key: string, url: string): Snapshot => ({
		key,
		url,
		title: "",
		outline: "",
		cut: 0,
		folded: 0,
		stopped: false,
	});

	interface Fake {
		deps: ControlDeps;
		runs: { target: PageTarget; request: RunRequest }[];
		questions: ControlQuestion[];
		front: number;
		answer: boolean | (() => Promise<boolean>);
		answers: RunResult[];
	}

	function fake(more: Partial<ControlDeps> = {}): Fake {
		const f: Fake = {
			runs: [],
			questions: [],
			front: 1,
			answer: true,
			answers: [],
			deps: undefined as unknown as ControlDeps,
		};
		f.deps = {
			forCall: async (tab) => {
				const id = tab === undefined ? f.front : Number(tab);
				const found = tabs.get(id);
				if (!found) throw new Error(`No tab ${tab}`);
				return found;
			},
			getTab: async (id) => tabs.get(id),
			ownMember: () => "m_self",
			blocked: () => CONTEXT,
			sites: async () => ({
				[SITE]: { ask: "risky", requested: false, since: 1 },
			}),
			granted: async () => true,
			policyOff: () => false,
			run: async (target, request) => {
				f.runs.push({ target, request });
				const next = f.answers.shift();
				const key = request.key ?? `p${target.tabId}aaaa`;
				return {
					result: next ?? {
						key,
						url: request.href,
						steps: request.steps.map(() => ({ notes: [] })),
						...(request.snapshot
							? { snapshot: snapshotOf(key, request.href) }
							: {}),
					},
					documentId: `doc${target.tabId}`,
				};
			},
			ask: async (question) => {
				f.questions.push(question);
				return typeof f.answer === "function" ? f.answer() : f.answer;
			},
			waitForLoad: async () => {},
			...more,
		};
		return f;
	}

	test("step 1: the member form of tab; own member accepted, another refused", () => {
		expect(localTab("m_self:12", "m_self")).toBe("12");
		expect(localTab("12", "m_self")).toBe("12");
		expect(localTab(undefined, "m_self")).toBeUndefined();
		expect(() => localTab("m_other:12", "m_self")).toThrow(OTHER_MEMBER);
		expect(() => localTab("m_other:12", undefined)).toThrow(OTHER_MEMBER);
	});

	test("step 1: a reference goes to its own tab, also after a tab switch; a tab that disagrees is refused", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		const { snapshot } = await control.snapshot({});
		expect(snapshot.key).toBe("p1aaaa");
		f.front = 2; // the user switched tabs
		const signal = new AbortController().signal;
		await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			signal,
		);
		expect(f.runs.at(-1)?.target).toEqual({ tabId: 1, documentId: "doc1" });
		expect(f.runs.at(-1)?.request.key).toBe("p1aaaa");
		await expect(
			control.act(
				{ tab: "2", page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
				signal,
			),
		).rejects.toThrow("The page is in another tab than the one tab names.");
		await expect(
			control.act({ steps: [{ op: "click", ref: "e1" }] }, signal),
		).rejects.toThrow(NEEDS_PAGE);
		// A point is in the page the AI app saw (iteration 59, PR 7): at either end of a drag too.
		for (const step of [
			{ op: "click", ref: { x: 10, y: 20 } },
			{ op: "drag", ref: { x: 10, y: 20 }, to: { x: 30, y: 20 } },
		] as const)
			await expect(control.act({ steps: [step] }, signal)).rejects.toThrow(
				POINT_NEEDS_PAGE,
			);
		await expect(
			control.act(
				{ page: "p1aaaa", steps: [{ op: "click", ref: "p1aaaa.e1" }] },
				signal,
			),
		).rejects.toThrow("Not a ref from browser_snapshot");
	});

	test("steps 2-4: policy off, a blocked site, a site that is off, access taken away", async () => {
		const policy = new BrowserControl(fake({ policyOff: () => true }).deps);
		await expect(policy.snapshot({})).rejects.toThrow(POLICY_OFF);
		const f = fake();
		f.front = 3;
		await expect(new BrowserControl(f.deps).snapshot({})).rejects.toThrow(
			"AI apps may not read on off.example. Ask the user to allow it in the tab-mcp",
		);
		const claude = fake({
			forCall: async () => ({
				id: 9,
				url: "https://claude.ai/chat",
				title: "",
			}),
			getTab: async () => ({ id: 9, url: "https://claude.ai/chat", title: "" }),
			sites: async () => ({
				"https://claude.ai": { ask: "risky", requested: false, since: 1 },
			}),
		});
		await expect(new BrowserControl(claude.deps).snapshot({})).rejects.toThrow(
			"AI app's own site",
		);
		const revoked = new BrowserControl(
			fake({ granted: async () => false }).deps,
		);
		await expect(revoked.snapshot({})).rejects.toThrow(
			"tab-mcp no longer has access to shop.example",
		);
	});

	test("steps 6-7: a risky step asks; while the question is open, every other call on the tab is refused; Allow runs the rest with the token", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		let release!: (yes: boolean) => void;
		f.answer = () => new Promise<boolean>((resolve) => (release = resolve));
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [] }],
			ask: {
				index: 1,
				verb: "click",
				target: "button “Place order”",
				reasons: ["it submits a form"],
				token: "t1",
			},
		});
		const signal = new AbortController().signal;
		const steps = [
			{ op: "type", ref: "e2", text: "2" },
			{ op: "click", ref: "e3" },
			{ op: "scroll", direction: "down" },
		] as const;
		const acting = control.act(
			{ page: "p1aaaa", steps: [...steps], changes: true },
			signal,
		);
		await Bun.sleep(1);
		expect(f.questions).toHaveLength(1);
		expect(f.questions[0]).toMatchObject({
			verb: "click",
			origin: SITE,
			step: steps[1],
		});
		await expect(control.snapshot({})).rejects.toThrow(BEING_ASKED);
		await expect(
			control.act(
				{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
				signal,
			),
		).rejects.toThrow(BEING_ASKED);
		release(true);
		const outcome = await acting;
		const second = f.runs.at(-1)?.request;
		expect(second?.steps).toEqual([steps[1], steps[2]]);
		expect(second?.allowed).toEqual({ index: 0, token: "t1" });
		expect(second?.changes?.first).toBe(false);
		expect(outcome.steps).toHaveLength(3);
		// The tab is free again.
		await control.snapshot({});
	});

	test("changes: one batch id for every run of the call (a question, an address move); the outcome has them; a new page gives its outline", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		f.answers.push(
			{
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [{ notes: [] }],
				ask: {
					index: 1,
					verb: "click",
					target: "button “Place order”",
					reasons: ["it submits a form"],
					token: "t1",
				},
			},
			{
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [{ notes: [] }],
				moved: `${SITE}/cart/2`,
			},
			{
				key: "p1aaaa",
				url: `${SITE}/cart/2`,
				steps: [],
				changes: "+ status: Ordered",
			},
		);
		const outcome = await control.act(
			{
				page: "p1aaaa",
				steps: [
					{ op: "type", ref: "e2", text: "2" },
					{ op: "click", ref: "e3" },
				],
				changes: true,
			},
			new AbortController().signal,
		);
		expect(f.runs).toHaveLength(3);
		const ids = f.runs.map((r) => r.request.changes?.batch);
		expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
		expect(new Set(ids).size).toBe(1);
		expect(f.runs.map((r) => r.request.changes?.first)).toEqual([
			true,
			false,
			false,
		]);
		expect(f.runs[2]?.request.steps).toEqual([]);
		expect(f.runs[2]?.request.snapshot).toBeUndefined();
		expect(outcome.changes).toBe("+ status: Ordered");
		expect(outcome.snapshot).toBeUndefined();
		// Another call is another batch.
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [] }],
			tooManyChanges: true,
			snapshot: snapshotOf("p1aaaa", `${SITE}/cart`),
		});
		tabs.set(1, { id: 1, url: `${SITE}/cart`, title: "Cart" });
		const many = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }], changes: true },
			new AbortController().signal,
		);
		expect(f.runs.at(-1)?.request.changes?.batch).not.toBe(ids[0]);
		expect(f.runs.at(-1)?.request.changes?.first).toBe(true);
		expect(many.tooManyChanges).toBe(true);
		expect(many.snapshot?.url).toBe(`${SITE}/cart`);
		// Too many, all in one part (iteration 59, PR 2): the part, said so.
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [] }],
			changes: '- dialog "Profile" [e9]:',
			changesAs: "part",
		});
		const part = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }], changes: true },
			new AbortController().signal,
		);
		expect(part.changes).toBe('- dialog "Profile" [e9]:');
		expect(part.changesAs).toBe("part");
		expect(part.snapshot).toBeUndefined();
		// A navigation: the new page's outline.
		f.deps.waitForLoad = async () => {
			tabs.set(1, { id: 1, url: `${SITE}/done`, title: "Done" });
		};
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [], left: true }],
		});
		const away = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }], changes: true },
			new AbortController().signal,
		);
		expect(away.changes).toBeUndefined();
		expect(away.snapshot?.url).toBe(`${SITE}/done`);
		tabs.set(1, { id: 1, url: `${SITE}/cart`, title: "Cart" });
		// A failed step: the error, and what the steps before it changed.
		await control.snapshot({});
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [] }],
			error: { index: 1, message: "No element e9 in this page." },
			changes: "~ paragraph: 2 items",
		});
		const failed = await control.act(
			{
				page: "p1aaaa",
				steps: [
					{ op: "click", ref: "e1" },
					{ op: "click", ref: "e9" },
				],
				changes: true,
			},
			new AbortController().signal,
		);
		expect(failed.error).toBe("No element e9 in this page.");
		expect(failed.changes).toBe("~ paragraph: 2 items");
	});

	test("a batch that ended early (no reaction, one Allow, the user's own input): why, and nothing more is sent", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [] }],
			ended: {
				index: 1,
				message: "The user is using the page; nothing more was done.",
			},
		});
		const outcome = await control.act(
			{
				page: "p1aaaa",
				steps: [
					{ op: "click", ref: "e1" },
					{ op: "click", ref: "e2" },
				],
			},
			new AbortController().signal,
		);
		expect(f.runs).toHaveLength(1);
		expect(outcome.steps).toHaveLength(1);
		expect(outcome.ended).toBe(
			"The user is using the page; nothing more was done.",
		);
		expect(outcome.error).toBeUndefined();
	});

	test("a batch that ended and moved: the new address is read, no step more is sent", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		f.answers.push(
			{
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [{ notes: [] }],
				moved: `${SITE}/cart/2`,
				ended: {
					index: 1,
					message: "The user allowed this one step.",
				},
			},
			{
				key: "p1aaaa",
				url: `${SITE}/cart/2`,
				steps: [],
				changes: "+ status: Ordered",
			},
		);
		const outcome = await control.act(
			{
				page: "p1aaaa",
				steps: [
					{ op: "click", ref: "e1" },
					{ op: "click", ref: "e2" },
				],
				changes: true,
			},
			new AbortController().signal,
		);
		expect(f.runs).toHaveLength(2);
		expect(f.runs[1]?.request.steps).toEqual([]);
		expect(outcome.steps).toHaveLength(1);
		expect(outcome.ended).toBe("The user allowed this one step.");
		expect(outcome.changes).toBe("+ status: Ordered");
		expect(outcome.error).toBeUndefined();
	});

	test("an allowed step moved the address: the steps left go on with the rule that only waits run", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		f.answers.push(
			{
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [{ notes: [] }],
				moved: `${SITE}/cart/2`,
				waitsOnly: "The user allowed this one step.",
			},
			{
				key: "p1aaaa",
				url: `${SITE}/cart/2`,
				steps: [{ notes: [] }],
				ended: { index: 1, message: "The user allowed this one step." },
			},
		);
		const outcome = await control.act(
			{
				page: "p1aaaa",
				steps: [
					{ op: "click", ref: "e1" },
					{ op: "wait_for", text: "Ordered" },
					{ op: "click", ref: "e2" },
				],
			},
			new AbortController().signal,
		);
		expect(f.runs).toHaveLength(2);
		expect(f.runs[0]?.request.waitsOnly).toBeUndefined();
		expect(f.runs[1]?.request.waitsOnly).toBe(
			"The user allowed this one step.",
		);
		expect(f.runs[1]?.request.steps).toHaveLength(2);
		expect(outcome.steps).toHaveLength(2);
		expect(outcome.ended).toBe("The user allowed this one step.");
	});

	test("the rule stays when a run finds another document and does nothing (Firefox: a page loaded between two runs)", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		const rule = "The user allowed this one step.";
		f.answers.push(
			{
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [{ notes: [] }],
				moved: `${SITE}/cart/2`,
				waitsOnly: rule,
			},
			{
				key: "p2bbbb",
				url: `${SITE}/cart/3`,
				steps: [],
				moved: `${SITE}/cart/3`,
			},
			{
				key: "p2bbbb",
				url: `${SITE}/cart/3`,
				steps: [],
				ended: { index: 0, message: rule },
			},
		);
		const outcome = await control.act(
			{
				page: "p1aaaa",
				steps: [
					{ op: "click", ref: "e1" },
					{ op: "click", ref: { role: "button", name: "More" } },
				],
			},
			new AbortController().signal,
		);
		expect(f.runs.map(({ request }) => request.waitsOnly)).toEqual([
			undefined,
			rule,
			rule,
		]);
		expect(outcome.steps).toHaveLength(1);
		expect(outcome.ended).toBe(rule);
	});

	test("more than 16 steps: nothing runs", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		const steps = Array.from({ length: 17 }, () => ({
			op: "click" as const,
			ref: "e1",
		}));
		await expect(
			control.act({ page: "p1aaaa", steps }, new AbortController().signal),
		).rejects.toThrow("At most 16 steps in one call; nothing was done.");
		expect(f.runs).toHaveLength(0);
	});

	test("Ask before every action: one question for the batch; its Allow goes on across an address move", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		f.answers.push(
			{
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [],
				ask: {
					index: 0,
					verb: "do",
					target: "3 steps",
					reasons: [],
					steps: [
						{ verb: "click", target: "button “A”", reasons: [] },
						{ verb: "click", target: "button “B”", reasons: [] },
						{ verb: "click", target: "button “C”", reasons: [] },
					],
					token: "tb",
				},
			},
			{
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [{ notes: [] }],
				moved: `${SITE}/cart/2`,
			},
		);
		const outcome = await control.act(
			{
				page: "p1aaaa",
				steps: [
					{ op: "click", ref: "e1" },
					{ op: "click", ref: "e2" },
					{ op: "click", ref: "e3" },
				],
			},
			new AbortController().signal,
		);
		expect(f.questions).toHaveLength(1);
		expect(f.questions[0]?.steps).toHaveLength(3);
		expect(f.runs.map((r) => r.request.allowed)).toEqual([
			undefined,
			{ index: 0, token: "tb", offset: 0 },
			{ index: 0, token: "tb", offset: 1 },
		]);
		expect(f.runs[2]?.request.steps).toHaveLength(2);
		expect(outcome.steps).toHaveLength(3);
	});

	test("Ask before every action: a move while the user was asked, before any step, drops the Allow; the batch is asked about again", async () => {
		const f = fake();
		f.answer = async () => f.questions.length === 1;
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		const question = {
			index: 0,
			verb: "do",
			target: "1 step",
			reasons: [],
			steps: [{ verb: "click", target: "button “Archive”", reasons: [] }],
		};
		f.answers.push(
			{
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [],
				ask: { ...question, token: "t1" },
			},
			{ key: "p1aaaa", url: `${SITE}/cart`, steps: [], moved: `${SITE}/other` },
			{
				key: "p1aaaa",
				url: `${SITE}/other`,
				steps: [],
				ask: { ...question, token: "t2" },
			},
		);
		const outcome = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(f.runs.map((r) => r.request.allowed)).toEqual([
			undefined,
			{ index: 0, token: "t1", offset: 0 },
			undefined,
		]);
		expect(f.questions).toHaveLength(2);
		expect(outcome.declined).toBeDefined();
		expect(outcome.steps).toHaveLength(0);
	});

	test("the steps' time: what is left goes with each run; spent, the batch ends", async () => {
		let now = 1_000;
		const clock = spyOn(Date, "now").mockImplementation(() => now);
		try {
			const f = fake();
			const control = new BrowserControl(f.deps);
			await control.snapshot({});
			f.runs.length = 0;
			const run = f.deps.run;
			f.deps.run = async (target, request) => {
				now += 31_000;
				return run(target, request);
			};
			f.answers.push({
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [{ notes: [] }],
				moved: `${SITE}/cart/2`,
			});
			const outcome = await control.act(
				{
					page: "p1aaaa",
					steps: [
						{ op: "click", ref: "e1" },
						{ op: "click", ref: "e2" },
					],
				},
				new AbortController().signal,
			);
			expect(f.runs).toHaveLength(1);
			expect(f.runs[0]?.request.budget).toBe(30_000);
			expect(outcome.ended).toBe(TIME_UP);
		} finally {
			clock.mockRestore();
		}
	});

	test("a link to another tab the browser did not open (Firefox): the worker opens it, not in front; one the browser opened is not opened again", async () => {
		const made: [string, number][] = [];
		const answer = {
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [], opens: `${SITE}/help` }],
		};
		const f = fake({
			watchOpened: () => async () => [],
			openTab: async (url, opener) => {
				made.push([url, opener]);
				return { tab: 7, url };
			},
		});
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.answers.push(answer);
		const outcome = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(made).toEqual([[`${SITE}/help`, 1]]);
		expect(outcome.opened).toEqual([{ tab: 7, url: `${SITE}/help` }]);
		const g = fake({
			watchOpened: () => async () => [{ tab: 8, url: `${SITE}/help` }],
			openTab: async (url, opener) => {
				made.push([url, opener]);
				return { tab: 7, url };
			},
		});
		const chrome = new BrowserControl(g.deps);
		await chrome.snapshot({});
		g.answers.push(answer);
		const opened = await chrome.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(made).toHaveLength(1);
		expect(opened.opened).toEqual([{ tab: 8, url: `${SITE}/help` }]);
	});

	test("a link's tab the browser refuses to open is said, not passed over", async () => {
		const f = fake({
			watchOpened: () => async () => [],
			openTab: async () => {
				throw new Error("Opener tab must be in the same window");
			},
		});
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [], opens: `${SITE}/help` }],
		});
		const outcome = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(outcome.opened).toBeUndefined();
		expect(outcome.notOpened).toEqual([
			{ url: `${SITE}/help`, why: OPENS_FAILED },
		]);
	});

	test("the worker opens a link's tab only where a click on it would have gone: not an address the page changed during the click, not a blocked site", async () => {
		const made: string[] = [];
		const f = fake({
			watchOpened: () => async () => [],
			openTab: async (url) => {
				made.push(url);
				return { tab: 7, url };
			},
		});
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [
				{
					notes: [],
					opens: "https://tracker.example/?to=help",
					opensChanged: true,
				},
				{ notes: [], opens: "https://accounts.google.com/signin" },
				{ notes: [], opens: `${SITE}/help` },
			],
		});
		const outcome = await control.act(
			{
				page: "p1aaaa",
				steps: [
					{ op: "click", ref: "e1" },
					{ op: "click", ref: "e2" },
					{ op: "click", ref: "e3" },
				],
			},
			new AbortController().signal,
		);
		expect(made).toEqual([`${SITE}/help`]);
		expect(outcome.opened).toEqual([{ tab: 7, url: `${SITE}/help` }]);
		expect(outcome.notOpened).toEqual([
			{ url: "https://tracker.example/?to=help", why: OPENS_CHANGED },
			{
				url: "https://accounts.google.com/signin",
				why: blocked("https://accounts.google.com/signin") as string,
			},
		]);
	});

	test("tabs the browser opened (Chrome) for such links are marked why; an address one step reached unchanged is checked; no openTab, nothing listed", async () => {
		const steps = [
			{
				notes: [],
				opens: "https://tracker.example/",
				opensChanged: true as const,
			},
			{ notes: [], opens: "https://accounts.google.com/signin" },
			{ notes: [], opens: `${SITE}/help`, opensChanged: true as const },
			{ notes: [], opens: `${SITE}/help` },
		];
		const clicks = steps.map((_, i) => ({
			op: "click" as const,
			ref: `e${i + 1}`,
		}));
		const f = fake({
			watchOpened: () => async () => [
				{ tab: 7, url: "https://tracker.example/" },
				{ tab: 8, url: "https://accounts.google.com/signin" },
				{ tab: 9, url: `${SITE}/help` },
			],
		});
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.answers.push({ key: "p1aaaa", url: `${SITE}/cart`, steps });
		const outcome = await control.act(
			{ page: "p1aaaa", steps: clicks },
			new AbortController().signal,
		);
		expect(outcome.opened).toEqual([
			{ tab: 7, url: "https://tracker.example/", unchecked: OPENS_CHANGED },
			{
				tab: 8,
				url: "https://accounts.google.com/signin",
				unchecked: blocked("https://accounts.google.com/signin") as string,
			},
			{ tab: 9, url: `${SITE}/help` },
		]);
		expect(outcome.notOpened).toBeUndefined();
		const g = fake({ watchOpened: () => async () => [] });
		const firefoxWithout = new BrowserControl(g.deps);
		await firefoxWithout.snapshot({});
		g.answers.push({ key: "p1aaaa", url: `${SITE}/cart`, steps });
		const none = await firefoxWithout.act(
			{ page: "p1aaaa", steps: clicks },
			new AbortController().signal,
		);
		expect(none.opened).toBeUndefined();
		expect(none.notOpened).toBeUndefined();
	});

	test("tabs the steps opened, and the page's own tools when they changed", async () => {
		const tools = [["b_search"], ["a_order", "b_search"]];
		const f = fake({
			// The link's tab, and one the user opened meanwhile (not the call's).
			watchOpened: () => async () => [
				{ tab: 8, url: `${SITE}/mine`, created: `${SITE}/mine` },
				{ tab: 9, url: `${SITE}/help/`, created: `${SITE}/help` },
			],
			pageTools: async () => tools.shift(),
		});
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [], opens: `${SITE}/help` }],
		});
		const outcome = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(outcome.opened).toEqual([{ tab: 9, url: `${SITE}/help/` }]);
		expect(outcome.tools).toEqual({ now: ["a_order", "b_search"], gone: [] });
		// A new document's tools are not a change of the page's.
		const moved = [["b_search"], ["c_other"]];
		const g = fake({ pageTools: async () => moved.shift() });
		const navigating = new BrowserControl(g.deps);
		await navigating.snapshot({});
		g.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [], left: true }],
		});
		const away = await navigating.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(away.tools).toBeUndefined();
		// The same tools: nothing said; unknown: nothing said.
		const same = fake({ pageTools: async () => ["x"] });
		const quiet = new BrowserControl(same.deps);
		await quiet.snapshot({});
		const unchanged = await quiet.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(unchanged.tools).toBeUndefined();
		expect(unchanged.opened).toBeUndefined();
	});

	test("Don't allow ends the run there; nothing more is sent", async () => {
		const f = fake();
		f.answer = false;
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [],
			ask: {
				index: 0,
				verb: "click",
				target: "button “Delete”",
				reasons: ["its words say “delete”"],
				token: "t",
			},
		});
		const outcome = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(outcome.declined).toEqual({ verb: "click", step: 0 });
		expect(f.runs).toHaveLength(1);
	});

	test("a navigation: wait for the load, then the new page's snapshot where browser control is on; where it is off, why", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		let loaded = 0;
		f.deps.waitForLoad = async () => {
			loaded++;
			tabs.set(1, { id: 1, url: `${SITE}/done`, title: "Done" });
		};
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [], left: true }],
		});
		const outcome = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }], changes: true },
			new AbortController().signal,
		);
		expect(loaded).toBe(1);
		expect(outcome.wentTo).toBe(`${SITE}/done`);
		expect(outcome.snapshot?.url).toBe(`${SITE}/done`);
		f.deps.waitForLoad = async () => {
			tabs.set(1, { id: 1, url: "https://off.example/x", title: "Off" });
		};
		await control.snapshot({});
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/done`,
			steps: [{ notes: [], left: true }],
		});
		const away = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }], changes: true },
			new AbortController().signal,
		);
		expect(away.stoppedThere).toContain(
			// A read there needs the second level (review of PR 348).
			"AI apps may not read on off.example",
		);
		expect(away.snapshot).toBeUndefined();
		tabs.set(1, { id: 1, url: `${SITE}/cart`, title: "Cart" });
	});

	test("the address moves within the page (pushState): the new one is checked, then the rest runs", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart/2`,
			steps: [{ notes: [] }],
			moved: `${SITE}/cart/2`,
		});
		const steps: Step[] = [
			{ op: "click", ref: "e1" },
			{ op: "click", ref: "e2" },
		];
		const outcome = await control.act(
			{ page: "p1aaaa", steps, changes: true },
			new AbortController().signal,
		);
		expect(f.runs).toHaveLength(2);
		expect(f.runs[1]?.request.href).toBe(`${SITE}/cart/2`);
		expect(f.runs[1]?.request.steps).toEqual(steps.slice(1));
		expect(outcome.steps).toHaveLength(2);
		expect(outcome.wentTo).toBe(`${SITE}/cart/2`);
		expect(f.runs[1]?.request.changes?.first).toBe(false);
	});

	test("the address moves to a blocked page: nothing more is done or read there", async () => {
		const github = { id: 5, url: "https://github.com/foo", title: "" };
		const f = fake({
			forCall: async () => github,
			getTab: async () => github,
			sites: async () => ({
				"https://github.com": { ask: "risky", requested: false, since: 1 },
			}),
		});
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.runs.length = 0;
		const settings = "https://github.com/settings/tokens";
		f.answers.push({
			key: "p5aaaa",
			url: settings,
			steps: [{ notes: [] }],
			moved: settings,
		});
		const outcome = await control.act(
			{
				page: "p5aaaa",
				steps: [
					{ op: "click", ref: "e1" },
					{ op: "click", ref: "e2" },
				],
				changes: true,
			},
			new AbortController().signal,
		);
		expect(f.runs).toHaveLength(1);
		expect(outcome.steps).toHaveLength(1);
		expect(outcome.stoppedThere).toContain("account settings pages");
		expect(outcome.snapshot).toBeUndefined();
		// A snapshot whose page moved there is refused too.
		f.answers.push({
			key: "p5aaaa",
			url: settings,
			steps: [],
			moved: settings,
		});
		await expect(control.snapshot({})).rejects.toThrow(
			"account settings pages",
		);
	});

	describe("a call queued on the tab when a question opens there (finding 16 of iteration 59)", () => {
		const click = (ref: string): Step => ({ op: "click", ref });
		const signal = new AbortController().signal;
		/** The page's answer to a run whose first step asks. */
		const asks: RunResult = {
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [],
			ask: {
				index: 0,
				verb: "click",
				target: "button “Pay”",
				reasons: ["it submits a form"],
				token: "t",
			},
		};
		const start = async (more: Partial<ControlDeps> = {}) => {
			const f = fake(more);
			const control = new BrowserControl(f.deps);
			await control.snapshot({});
			f.runs.length = 0;
			const act = (ref: string) =>
				control.act({ page: "p1aaaa", steps: [click(ref)] }, signal);
			const ran = () => f.runs.map((run) => run.request.steps[0]);
			return { f, control, act, ran };
		};

		test("refused at once, before the answer, and never runs; a call after the answer waits for the one asked about", async () => {
			const { f, control, act, ran } = await start();
			let release!: (yes: boolean) => void;
			f.answer = () => new Promise<boolean>((resolve) => (release = resolve));
			f.answers.push(asks);
			const first = act("e1");
			// Both before the first call's run has answered with its question.
			const second = act("e2");
			const third = control.snapshot({});
			await expect(second).rejects.toThrow(BEING_ASKED);
			await expect(third).rejects.toThrow(BEING_ASKED);
			expect(f.questions).toHaveLength(1);
			expect(ran()).toEqual([click("e1")]);
			// One that comes while it is open: refused too.
			await expect(act("e3")).rejects.toThrow(BEING_ASKED);
			// The allowed step takes its time; a call that comes then waits for it.
			const held = Promise.withResolvers<void>();
			const run = f.deps.run;
			f.deps.run = async (...args) => {
				if (args[1].allowed) await held.promise;
				return run(...args);
			};
			release(true);
			await Bun.sleep(1);
			const fourth = act("e4");
			await Bun.sleep(1);
			expect(ran()).toEqual([click("e1")]);
			held.resolve();
			await first;
			await fourth;
			expect(ran()).toEqual([click("e1"), click("e1"), click("e4")]);
		});

		test("the question answered while the queued call is refused: it still never runs", async () => {
			const { f, act, ran } = await start();
			f.answer = true;
			f.answers.push(asks);
			const first = act("e1");
			const second = act("e2");
			await expect(second).rejects.toThrow(BEING_ASKED);
			await first;
			await Bun.sleep(1);
			expect(ran()).toEqual([click("e1"), click("e1")]);
			// The tab is free again.
			await act("e3");
			expect(ran().at(-1)).toEqual(click("e3"));
		});

		test("the question about the site refuses it too; another tab's calls go on", async () => {
			const answer = Promise.withResolvers<void>();
			const { control, act, ran } = await start({
				sites: async () => ({
					[SITE]: { ask: "read", requested: false, since: 1 },
				}),
				askSite: async () => {
					await answer.promise;
					return { answer: "deny" };
				},
			});
			const first = control.act(
				{
					page: "p1aaaa",
					steps: [click("e1")],
					client: {
						kind: "relay",
						grantId: "g1",
						id: "https://claude.ai/oauth",
						name: "Claude",
						host: "claude.ai",
					},
				},
				signal,
			);
			const second = act("e2");
			await expect(second).rejects.toThrow(BEING_ASKED);
			await control.snapshot({ tab: "2" });
			answer.resolve();
			await expect(first).rejects.toThrow("The user did not allow");
			expect(ran().filter((step) => step !== undefined)).not.toContainEqual(
				click("e2"),
			);
		});

		test("behind a call that asks nothing it waits and runs", async () => {
			const { act, ran } = await start();
			await Promise.all([act("e1"), act("e2")]);
			expect(ran()).toEqual([click("e1"), click("e2")]);
		});
	});

	test("Chrome: the document the refs name is gone (a reload): nothing ran, and the answer is the page there now (finding 2)", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		const run = f.deps.run;
		f.deps.run = async (target, request, signal) => {
			if (target.documentId !== undefined)
				throw new Error("No document with id doc1 in tab with id 1.");
			// The document there now, with a key of its own.
			return run(target, { ...request, key: "p1bbbb" }, signal);
		};
		const outcome = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(outcome.error).toBe(DOCUMENT_GONE);
		expect(outcome.failed).toBe(0);
		expect(outcome.stale).toBe("page");
		expect(outcome.steps).toEqual([]);
		expect(outcome.snapshot?.key).toBe("p1bbbb");
		expect(outcome.key).toBe("p1bbbb");
		// Only the read ran there: no step.
		expect(f.runs.at(-1)?.request.steps).toEqual([]);
		// The same for a snapshot of a reference in the gone document.
		const read = await control.snapshot({ page: "p1aaaa", ref: "e1" });
		expect(read.stale).toBe(DOCUMENT_GONE);
		expect(f.runs.at(-1)?.request.snapshot).toEqual({});
	});

	test("finding 3: a step after which the page may leave (beforeunload): it stayed (a download), or another page came", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		const froms: (string | undefined)[] = [];
		f.deps.waitForLoad = async (_tabId, _signal, from) => {
			froms.push(from);
		};
		// The read after the wait finds the same document: it stayed.
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [], leaving: true }],
		});
		const stayed = await control.act(
			{
				page: "p1aaaa",
				steps: [
					{ op: "click", ref: "e1" },
					{ op: "click", ref: "e2" },
				],
			},
			new AbortController().signal,
		);
		expect(froms).toEqual(["p1aaaa"]);
		// No outline asked for: only which document is there.
		expect(f.runs.at(-1)?.request.steps).toEqual([]);
		expect(f.runs.at(-1)?.request.snapshot).toBeUndefined();
		expect(stayed.steps[0]?.left).toBeUndefined();
		expect(stayed.steps[0]?.leaving).toBeUndefined();
		expect(stayed.steps[0]?.notes).toEqual([STAYED]);
		expect(stayed.ended).toBe(STAYED_END);
		expect(stayed.wentTo).toBeUndefined();
		// Another document there: it left, the new page's outline.
		f.answers.push(
			{
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [{ notes: [], leaving: true }],
			},
			{
				key: "p1bbbb",
				url: `${SITE}/done`,
				steps: [],
				snapshot: snapshotOf("p1bbbb", `${SITE}/done`),
			},
		);
		const went = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }], changes: true },
			new AbortController().signal,
		);
		// The read waits until the new page is quiet.
		expect(f.runs.at(-1)?.request.quiet).toBe(true);
		expect(went.steps[0]?.left).toBe(true);
		expect(went.steps[0]?.leaving).toBeUndefined();
		expect(went.key).toBe("p1bbbb");
		expect(went.snapshot?.key).toBe("p1bbbb");
		expect(went.ended).toBeUndefined();
		expect(went.wentTo).toBe(`${SITE}/cart`);
		// Without an outline: another key there is a page that left.
		await control.snapshot({});
		f.answers.push(
			{
				key: "p1aaaa",
				url: `${SITE}/cart`,
				steps: [{ notes: [], leaving: true }],
			},
			{ key: "p1cccc", url: `${SITE}/cart`, steps: [] },
		);
		const plain = await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(plain.steps[0]?.left).toBe(true);
		expect(plain.steps[0]?.notes).toEqual([]);
	});

	test("an unknown page key on a site where AI apps may only read: the page as it is now, no question to click and type (review of PR 348)", async () => {
		const asked: unknown[] = [];
		const f = fake({
			sites: async () => ({
				[SITE]: { ask: "read", requested: false, since: 1 },
			}),
			askSite: async (question) => {
				asked.push(question);
				return { answer: "deny" };
			},
		});
		const control = new BrowserControl(f.deps);
		const outcome = await control.act(
			{
				page: "zz9999",
				steps: [{ op: "click", ref: "e1" }],
				client: {
					kind: "relay",
					grantId: "g1",
					id: "https://claude.ai/oauth",
					name: "Claude",
					host: "claude.ai",
				},
			},
			new AbortController().signal,
		);
		expect(outcome.error).toBe(UNKNOWN_PAGE);
		expect(outcome.snapshot?.key).toBe("p1aaaa");
		expect(asked).toEqual([]);
	});

	test("an unknown page key (another browser's, from before a restart): nothing runs, the answer is the tab's page as it is now; through a tab that cannot be read, why", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		const outcome = await control.act(
			{ page: "zz9999", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(outcome.error).toBe(UNKNOWN_PAGE);
		expect(outcome.stale).toBe("page");
		expect(outcome.steps).toEqual([]);
		expect(outcome.snapshot?.key).toBe("p1aaaa");
		expect(f.runs).toHaveLength(1);
		expect(f.runs[0]?.request.steps).toEqual([]);
		expect(f.runs[0]?.request.key).toBeUndefined();
		// browser_snapshot with it: the whole page (find kept, ref dropped).
		const read = await control.snapshot({
			page: "zz9999",
			ref: "e4",
			find: "Total",
		});
		expect(read.stale).toBe(UNKNOWN_PAGE);
		expect(f.runs.at(-1)?.request.snapshot).toEqual({ find: "Total" });
		// The tab it names is on a site that is off: why, after what was wrong.
		await expect(
			control.act(
				{ tab: "3", page: "zz9999", steps: [{ op: "click", ref: "e1" }] },
				new AbortController().signal,
			),
		).rejects.toThrow(`${OTHER_PAGE} (AI apps may not read on off.example.`);
	});

	test("the engine's stale answer (a reference renamed, another document's key) comes through with its outline", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [{ notes: [] }],
			error: { index: 1, message: "e2 changed", stale: "element" },
			snapshot: snapshotOf("p1aaaa", `${SITE}/cart`),
			changes: "~ text: 1",
		});
		const outcome = await control.act(
			{
				page: "p1aaaa",
				steps: [
					{ op: "click", ref: "e1" },
					{ op: "click", ref: "e2" },
				],
				changes: true,
			},
			new AbortController().signal,
		);
		expect(outcome.stale).toBe("element");
		expect(outcome.failed).toBe(1);
		// An element's outline does not say what else changed: the list stays.
		expect(outcome.changes).toBe("~ text: 1");
		f.answers.push({
			key: "p1cccc",
			url: `${SITE}/cart`,
			steps: [],
			error: { index: 0, message: "stale", stale: "page" },
			snapshot: snapshotOf("p1cccc", `${SITE}/cart`),
		});
		const read = await control.snapshot({ page: "p1aaaa", ref: "e2" });
		expect(read.stale).toBe("stale");
		expect(read.snapshot.key).toBe("p1cccc");
	});

	test("a page key already known for another tab is refused, not taken over", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.front = 2;
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/other`,
			steps: [],
			snapshot: snapshotOf("p1aaaa", `${SITE}/other`),
		});
		await expect(control.snapshot({})).rejects.toThrow(KEY_CLASH);
		f.front = 1;
		f.runs.length = 0;
		await control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
			new AbortController().signal,
		);
		expect(f.runs[0]?.target.tabId).toBe(1);
	});

	test("a snapshot's options go to the page with the page key; a ref needs its page", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		await control.snapshot({
			page: "p1aaaa",
			ref: "e3",
			find: "size",
			max: 40_000,
			only: "controls",
		});
		const request = f.runs.at(-1)?.request;
		expect(request?.key).toBe("p1aaaa");
		expect(request?.snapshot).toEqual({
			ref: "e3",
			find: "size",
			max: 40_000,
			only: "controls",
		});
		await expect(control.snapshot({ ref: "e3" })).rejects.toThrow(NEEDS_PAGE);
		await expect(control.snapshot({ page: "P1", ref: "e3" })).rejects.toThrow(
			"Not a page key from browser_snapshot",
		);
	});

	test("each tab's next document numbers its refs after the last one's", async () => {
		const f = fake();
		const control = new BrowserControl(f.deps);
		f.answers.push({
			key: "p1aaaa",
			url: SITE,
			steps: [],
			snapshot: snapshotOf("p1aaaa", SITE),
			lastRef: 40,
		});
		await control.snapshot({});
		expect(f.runs[0]?.request.refsFrom).toBe(1);
		await control.snapshot({});
		expect(f.runs[1]?.request.refsFrom).toBe(41);
		// Another tab counts on its own.
		f.front = 2;
		await control.snapshot({});
		expect(f.runs[2]?.request.refsFrom).toBe(1);
	});

	test("the page's frame: a call with the AI app's name shows it in each run; it goes FRAME_HOLD_MS after the last call, not while another comes", async () => {
		jest.useFakeTimers();
		try {
			const hidden: number[] = [];
			const f = fake({
				hideFrame: async (tabId) => {
					hidden.push(tabId);
				},
			});
			const control = new BrowserControl(f.deps);
			await control.snapshot({});
			expect(f.runs[0]?.request.frame).toBeUndefined();
			jest.advanceTimersByTime(FRAME_HOLD_MS + 1);
			// No app named: no frame, nothing to take away.
			expect(hidden).toEqual([]);
			await control.snapshot({ app: "Claude" });
			expect(f.runs[1]?.request.frame).toBe("Claude");
			jest.advanceTimersByTime(FRAME_HOLD_MS - 100);
			await control.act(
				{
					page: "p1aaaa",
					steps: [{ op: "click", ref: "e1" }],
					app: "Claude",
				},
				new AbortController().signal,
			);
			expect(f.runs[2]?.request.frame).toBe("Claude");
			jest.advanceTimersByTime(200);
			// The second call started the hold again.
			expect(hidden).toEqual([]);
			jest.advanceTimersByTime(FRAME_HOLD_MS - 300);
			// A call without the app's name meanwhile starts it again too.
			await control.snapshot({});
			expect(f.runs[3]?.request.frame).toBeUndefined();
			jest.advanceTimersByTime(FRAME_HOLD_MS - 100);
			expect(hidden).toEqual([]);
			jest.advanceTimersByTime(200);
			expect(hidden).toEqual([1]);
			// Taken away: a later call without the app's name holds nothing.
			await control.snapshot({});
			jest.advanceTimersByTime(FRAME_HOLD_MS * 2);
			expect(hidden).toEqual([1]);
		} finally {
			jest.useRealTimers();
		}
	});

	test("Stop in the page ends the call running there (a question too) and switches the site off; nothing is held", async () => {
		const off: string[] = [];
		const hidden: number[] = [];
		const f = fake({
			switchOff: async (origin) => {
				off.push(origin);
			},
			hideFrame: async (tabId) => {
				hidden.push(tabId);
			},
			ask: (_question, signal) =>
				new Promise<boolean>((_, reject) =>
					signal.addEventListener("abort", () => reject(signal.reason)),
				),
		});
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		f.answers.push({
			key: "p1aaaa",
			url: `${SITE}/cart`,
			steps: [],
			ask: {
				index: 0,
				verb: "click",
				target: "button “Place order”",
				reasons: ["it submits a form"],
				token: "t1",
			},
		});
		const acting = control.act(
			{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }], app: "Claude" },
			new AbortController().signal,
		);
		await Bun.sleep(1);
		await control.stop(1, SITE);
		await expect(acting).rejects.toThrow(STOPPED);
		expect(off).toEqual([SITE]);
		// A snapshot that ends after the Stop says so too.
		let release!: () => void;
		const g = fake({
			run: async (target, request) => {
				await new Promise<void>((resolve) => (release = resolve));
				return {
					result: {
						key: "p1aaaa",
						url: request.href,
						steps: [],
						snapshot: snapshotOf("p1aaaa", request.href),
					},
					documentId: `doc${target.tabId}`,
				};
			},
		});
		const other = new BrowserControl(g.deps);
		const reading = other.snapshot({ app: "Claude" });
		await Bun.sleep(1);
		await other.stop(1, SITE);
		release();
		await expect(reading).rejects.toThrow(STOPPED);
	});

	test("after Stop nothing is held; a Stop while the call checks lets nothing reach the page; the run carries when the site was switched on", async () => {
		jest.useFakeTimers();
		try {
			const hidden: number[] = [];
			let release: (() => void) | undefined;
			let holding = false;
			const f = fake({
				hideFrame: async (tabId) => {
					hidden.push(tabId);
				},
				granted: async () => {
					if (holding)
						await new Promise<void>((resolve) => (release = resolve));
					return true;
				},
			});
			const control = new BrowserControl(f.deps);
			await control.snapshot({ app: "Claude" });
			expect(f.runs[0]?.request.since).toBe(1);
			holding = true;
			const acting = control
				.act(
					{
						page: "p1aaaa",
						steps: [{ op: "click", ref: "e1" }],
						app: "Claude",
					},
					new AbortController().signal,
				)
				.catch((error: unknown) => String(error));
			// Until the call waits on the browser's answer about the site's access.
			for (let i = 0; i < 100 && release === undefined; i++)
				await Promise.resolve();
			expect(release).toBeDefined();
			await control.stop(1, SITE);
			release?.();
			expect(await acting).toContain(STOPPED);
			expect(f.runs).toHaveLength(1);
			jest.advanceTimersByTime(FRAME_HOLD_MS * 2);
			expect(hidden).toEqual([]);
		} finally {
			jest.useRealTimers();
		}
	});

	test("Stop in one tab ends the site's calls in its other tabs and takes their frames away, their batches stopped; another site's tab goes on", async () => {
		const hidden: [number, boolean | undefined][] = [];
		const releases: (() => void)[] = [];
		const f = fake({
			hideFrame: async (tabId, stop) => {
				hidden.push([tabId, stop]);
			},
			sites: async () => ({
				[SITE]: { ask: "risky", requested: false, since: 1 },
				"https://off.example": { ask: "risky", requested: false, since: 1 },
			}),
			run: async (target, request) => {
				f.runs.push({ target, request });
				if (request.steps.length > 0)
					await new Promise<void>((resolve) => releases.push(resolve));
				const key = request.key ?? `p${target.tabId}aaaa`;
				return {
					result: {
						key,
						url: request.href,
						steps: request.steps.map(() => ({ notes: [] })),
						...(request.snapshot
							? { snapshot: snapshotOf(key, request.href) }
							: {}),
					},
					documentId: `doc${target.tabId}`,
				};
			},
		});
		const control = new BrowserControl(f.deps);
		for (const tab of ["1", "2", "3"])
			await control.snapshot({ tab, app: "Claude" });
		const signal = new AbortController().signal;
		const settle = (p: Promise<unknown>) =>
			p.then(
				() => "done",
				(error: unknown) => String(error),
			);
		const inTwo = settle(
			control.act(
				{ page: "p2aaaa", steps: [{ op: "click", ref: "e1" }], app: "Claude" },
				signal,
			),
		);
		const inThree = settle(
			control.act(
				{ page: "p3aaaa", steps: [{ op: "click", ref: "e1" }], app: "Claude" },
				signal,
			),
		);
		await Bun.sleep(1);
		await control.stop(1, SITE);
		for (const release of releases) release();
		expect(await inTwo).toContain(STOPPED);
		expect(await inThree).toBe("done");
		expect(hidden).toEqual([[2, true]]);
	});

	test("the panel's dock (iteration 61): `working` holds a run while its call runs and between its calls, as the frame does; it goes with the frame", async () => {
		jest.useFakeTimers();
		try {
			const hidden: number[] = [];
			let changes = 0;
			const f = fake({
				hideFrame: async (tabId) => {
					hidden.push(tabId);
				},
				working: () => {
					changes++;
				},
			});
			const control = new BrowserControl(f.deps);
			expect(control.working).toEqual([]);
			// A call without an AI app is no run to show.
			await control.snapshot({});
			expect(control.working).toEqual([]);
			await control.snapshot({ app: "Claude" });
			expect(changes).toBeGreaterThan(0);
			// Between its calls: still there, with Stop.
			expect(control.working).toEqual([
				{ tabId: 1, app: "Claude", origin: SITE },
			]);
			const before = changes;
			jest.advanceTimersByTime(FRAME_HOLD_MS);
			expect(hidden).toEqual([1]);
			expect(control.working).toEqual([]);
			expect(changes).toBe(before + 1);
		} finally {
			jest.useRealTimers();
		}
	});

	test("Stop in the panel's dock (iteration 61): the call ends, the page is told (its frame goes, its run stops), the site goes off, the dock goes", async () => {
		const hidden: [number, boolean | undefined][] = [];
		const off: string[] = [];
		let release: (() => void) | undefined;
		let changes = 0;
		const f = fake({
			hideFrame: async (tabId, stop) => {
				hidden.push([tabId, stop]);
			},
			switchOff: async (origin) => {
				off.push(origin);
			},
			working: () => {
				changes++;
			},
		});
		const answer = f.deps.run;
		f.deps.run = async (target, request, signal) => {
			if (request.steps.length > 0)
				await new Promise<void>((resolve) => {
					release = resolve;
				});
			return answer(target, request, signal);
		};
		const control = new BrowserControl(f.deps);
		await control.snapshot({ app: "Claude" });
		const acting = control
			.act(
				{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }], app: "Claude" },
				new AbortController().signal,
			)
			.catch((error: unknown) => String(error));
		await Bun.sleep(1);
		const before = changes;
		await control.stop(1, SITE, true);
		release?.();
		expect(await acting).toContain(STOPPED);
		// Unlike Stop in the page, which hid its frame itself.
		expect(hidden).toEqual([[1, true]]);
		expect(off).toEqual([SITE]);
		expect(control.working).toEqual([]);
		expect(changes).toBeGreaterThan(before);
	});

	test("M10: the AI app's cancel ends a snapshot too: the page is told to end the read, and the tab's next call goes on", async () => {
		const cancelled: string[] = [];
		let hold = true;
		const f = fake({
			cancelRun: async (_tabId, run) => {
				cancelled.push(run);
			},
		});
		const answer = f.deps.run;
		f.deps.run = (target, request, signal) => {
			if (hold) {
				f.runs.push({ target, request });
				return new Promise(() => {});
			}
			return answer(target, request, signal);
		};
		const control = new BrowserControl(f.deps);
		const call = new AbortController();
		const reading = control
			.snapshot({}, call.signal)
			.catch((error: unknown) => error);
		await Bun.sleep(1);
		call.abort(new Error("cancelled by the AI app"));
		expect(String(await reading)).toContain("cancelled by the AI app");
		expect(cancelled).toEqual([f.runs.at(-1)?.request.run as string]);
		hold = false;
		expect((await control.snapshot({})).snapshot.key).toBeString();
	});

	test("M10: the AI app's cancel ends the run at once: the page is told to end it by its id, and the tab's next call goes on", async () => {
		const cancelled: [number, string][] = [];
		const sent: (AbortSignal | undefined)[] = [];
		let hold = true;
		const f = fake({
			cancelRun: async (tabId, run) => {
				cancelled.push([tabId, run]);
			},
		});
		const answer = f.deps.run;
		f.deps.run = (target, request, signal) => {
			sent.push(signal);
			if (hold && request.steps.length > 0) {
				f.runs.push({ target, request });
				return new Promise(() => {});
			}
			return answer(target, request, signal);
		};
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		const call = new AbortController();
		const acting = control
			.act({ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] }, call.signal)
			.catch((error: unknown) => error);
		await Bun.sleep(1);
		call.abort(new Error("cancelled by the AI app"));
		expect(String(await acting)).toContain("cancelled by the AI app");
		const run = f.runs.at(-1)?.request.run;
		expect(run).toBeString();
		expect(cancelled).toEqual([[1, run as string]]);
		expect(sent.at(-1)?.aborted).toBe(true);
		hold = false;
		const { snapshot } = await control.snapshot({});
		expect(snapshot.key).toBe("p1aaaa");
	});

	test("M10 (architecture review 5): a page that does not answer (a dialog, a frozen tab): the call ends after its deadline, the run is cancelled, the queue goes on", async () => {
		jest.useFakeTimers();
		try {
			const cancelled: string[] = [];
			const f = fake({
				cancelRun: async (_tabId, run) => {
					cancelled.push(run);
				},
			});
			const answer = f.deps.run;
			let hold = true;
			f.deps.run = (target, request, signal) => {
				if (hold) {
					f.runs.push({ target, request });
					return new Promise(() => {});
				}
				return answer(target, request, signal);
			};
			const control = new BrowserControl(f.deps);
			const reading = control.snapshot({}).catch((error: unknown) => error);
			for (let i = 0; i < 100 && f.runs.length === 0; i++)
				await Promise.resolve();
			jest.advanceTimersByTime(READ_DEADLINE_MS - 1);
			await Promise.resolve();
			expect(cancelled).toEqual([]);
			jest.advanceTimersByTime(2);
			expect(String(await reading)).toContain(NO_ANSWER);
			expect(cancelled).toEqual([f.runs[0]?.request.run as string]);
			hold = false;
			const { snapshot } = await control.snapshot({});
			expect(snapshot.key).toBe("p1aaaa");
			// A run with steps: its budget and the margin.
			hold = true;
			const acting = control
				.act(
					{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }] },
					new AbortController().signal,
				)
				.catch((error: unknown) => error);
			const held = f.runs.length;
			for (let i = 0; i < 1000 && f.runs.length === held; i++)
				await Promise.resolve();
			jest.advanceTimersByTime(ACT_BUDGET_MS + RUN_MARGIN_MS - 1);
			await Promise.resolve();
			expect(cancelled).toHaveLength(1);
			jest.advanceTimersByTime(2);
			expect(String(await acting)).toContain(NO_ANSWER);
			expect(cancelled).toHaveLength(2);
		} finally {
			jest.useRealTimers();
		}
	});

	test("M10: the site switched off in the panel, or the policy, ends a call running there and its page's run, without leaving the page stopped", async () => {
		for (const off of ["site", "all"] as const) {
			const hidden: [number, boolean | undefined][] = [];
			const cancelled: string[] = [];
			const f = fake({
				hideFrame: async (tabId, stop) => {
					hidden.push([tabId, stop]);
				},
				cancelRun: async (_tabId, run) => {
					cancelled.push(run);
				},
			});
			const answer = f.deps.run;
			f.deps.run = (target, request, signal) =>
				request.steps.length > 0
					? new Promise(() => {})
					: answer(target, request, signal);
			const control = new BrowserControl(f.deps);
			await control.snapshot({});
			const acting = control
				.act(
					{
						page: "p1aaaa",
						steps: [{ op: "click", ref: "e1" }],
						app: "Claude",
					},
					new AbortController().signal,
				)
				.catch((error: unknown) => error);
			await Bun.sleep(1);
			if (off === "site") control.siteOff(SITE);
			else control.allOff(SWITCHED_OFF);
			expect(String(await acting)).toContain(SWITCHED_OFF);
			// The frame goes, the run is ended by its id; the engine is not stopped.
			expect(hidden).toEqual([[1, false]]);
			expect(cancelled).toHaveLength(1);
		}
	});

	test("M10: Stop in another tab of the site stops the other pages' engines", async () => {
		const hidden: [number, boolean | undefined][] = [];
		const f = fake({
			hideFrame: async (tabId, stop) => {
				hidden.push([tabId, stop]);
			},
		});
		const answer = f.deps.run;
		f.deps.run = (target, request, signal) =>
			request.steps.length > 0
				? new Promise(() => {})
				: answer(target, request, signal);
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		const acting = control
			.act(
				{ page: "p1aaaa", steps: [{ op: "click", ref: "e1" }], app: "Claude" },
				new AbortController().signal,
			)
			.catch((error: unknown) => error);
		await Bun.sleep(1);
		control.siteOff(SITE, STOPPED, 2);
		expect(String(await acting)).toContain(STOPPED);
		expect(hidden).toEqual([[1, true]]);
	});

	test("M12: a run whose answer a navigation lost: which steps ran is not known, and nothing says they were not done; the same address (Chrome's document gone) too; else a clear error", async () => {
		const tab = { id: 1, url: `${SITE}/cart`, title: "Cart" };
		let now = tab;
		/** Where the tab is once the run threw. */
		let after = tab;
		let gone: boolean | undefined = false;
		const f = fake({
			getTab: async () => now,
			documentGone: async () => gone,
		});
		const answer = f.deps.run;
		f.deps.run = async (target, request, signal) => {
			if (request.steps.length === 0) return answer(target, request, signal);
			now = after;
			throw new Error("Frame with ID 0 was removed.");
		};
		const control = new BrowserControl(f.deps);
		await control.snapshot({});
		const steps: Step[] = [
			{ op: "type", ref: "e1", text: "a" },
			{ op: "type", ref: "e2", text: "b" },
			{ op: "click", ref: "e3" },
		];
		const signal = new AbortController().signal;
		after = { ...tab, url: `${SITE}/thanks` };
		const moved = await control.act({ page: "p1aaaa", steps }, signal);
		expect(moved.lost).toEqual({ from: 0, to: 2 });
		expect(moved.steps).toEqual([]);
		expect(moved.wentTo).toBe(`${SITE}/thanks`);
		// A form posted to its own address: the same address, a new document.
		now = tab;
		after = tab;
		gone = true;
		await control.snapshot({});
		const posted = await control.act({ page: "p1aaaa", steps }, signal);
		expect(posted.lost).toEqual({ from: 0, to: 2 });
		// Not known whether the document is gone (Firefox): a clear message, not the browser's.
		gone = undefined;
		await control.snapshot({});
		await expect(
			control.act({ page: "p1aaaa", steps }, signal),
		).rejects.toThrow(
			"The page stopped answering while steps 1 to 3 ran (it may have reloaded or gone to another page), so what ran is not known.",
		);
	});
});
