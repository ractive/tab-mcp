/**
 * The sign-in's own parts (`worker/signin.ts`, DEC-233), without a
 * connection: what it reads of the relay's messages, its words, where calls
 * go from the group's record, and the announcement of a browser that joined,
 * also one that joined while this browser was off. connection.test.ts runs
 * the whole flow through the worker's connection.
 */

import { describe, expect, test } from "bun:test";
import { memoryKv } from "../src/worker/kv.ts";
import {
	ADMIN_APPROVAL,
	browserName,
	CHOICE_EXPIRED,
	failedText,
	NO_ANSWER_TEXT,
	NO_LONGER_SIGNED_IN,
	NO_SIGN_IN_HERE,
	osName,
	parseChoice,
	parseGroup,
	parseSessionSignIn,
	REKEYED,
	redirectErrorText,
	SIGNED_IN_PAGE,
	SignIn,
	type SignInHost,
	type SignInTab,
	settingOf,
	TAB_CLOSED,
} from "../src/worker/signin.ts";

const SELF = "m_self000000000000";
const B = "m_bbbbbbbbbbbbbbbb";
const C = "m_cccccccccccccccc";

describe("what it reads of the relay's messages", () => {
	test("session.signIn: the providers, this browser's member id; anything else left out", () => {
		expect(
			parseSessionSignIn({
				providers: [
					{ id: "google", name: "Google" },
					{ id: "bad id", name: "x" },
					{ id: "github" },
				],
				member: SELF,
			}),
		).toEqual({ providers: [{ id: "google", name: "Google" }], member: SELF });
		expect(parseSessionSignIn({ providers: [] })).toEqual({ providers: [] });
		expect(parseSessionSignIn(undefined)).toBeUndefined();
		expect(parseSessionSignIn({ providers: [], unknown: true })).toEqual({
			providers: [],
			unknown: true,
		});
		expect(parseSessionSignIn({ providers: [], unknown: "yes" })).toEqual({
			providers: [],
		});
		expect(parseSessionSignIn({ member: SELF })).toBeUndefined();
	});

	test("group: members, pin and focus checked; a focus only with nothing pinned; labels cut and cleaned", () => {
		const record = parseGroup({
			type: "group",
			self: SELF,
			maxMembers: 16,
			members: [
				{ id: SELF, label: "Chrome on macOS", online: true },
				{ id: B, label: "work‮Chrome", online: false },
				{ id: C, label: 3, online: true },
			],
			pin: { member: B, tab: "42" },
			focus: B,
			grants: [
				{
					grantId: "g_1",
					client: { id: "https://x", name: "Claude", host: "claude.ai" },
				},
				{ grantId: "g_2" },
			],
		});
		expect(record).toEqual({
			self: SELF,
			maxMembers: 16,
			members: [
				{ id: SELF, label: "Chrome on macOS", online: true },
				{ id: B, label: "workChrome", online: false },
			],
			pin: { member: B, tab: "42" },
			grants: [{ grantId: "g_1", name: "Claude", host: "claude.ai" }],
		});
		expect(parseGroup({ self: SELF, members: [], focus: B })).toMatchObject({
			focus: B,
		});
		const bad = parseGroup({
			self: SELF,
			members: [],
			pin: { member: B, tab: "x1" },
			focus: B,
		});
		expect(bad?.pin).toBeUndefined();
		expect(bad?.focus).toBe(B);
		// A relay of the first version's mode field: ignored.
		expect(
			parseGroup({ self: SELF, members: [], mode: "pinned" }),
		).not.toHaveProperty("mode");
		expect(parseGroup({ members: [] })).toBeUndefined();
	});

	test("group: each member's provider, when the relay names one (signin.v2)", () => {
		const record = parseGroup({
			self: SELF,
			members: [
				{ id: SELF, label: "here", online: true, provider: "github" },
				{ id: B, label: "there", online: true, provider: "not an id" },
				{ id: C, label: "else", online: false },
			],
		});
		expect(record?.members).toEqual([
			{ id: SELF, label: "here", online: true, provider: "github" },
			{ id: B, label: "there", online: true },
			{ id: C, label: "else", online: false },
		]);
	});

	test("signin.choose: the addresses as strings of 1-254 characters, each once, at most 100; nothing else", () => {
		expect(
			parseChoice([
				"ada@example.ch",
				"ada@users.example",
				"ada@example.ch",
				"",
				3,
				"a b@example.ch",
				"ada\u202e@example.ch",
				`${"a".repeat(250)}@x.ch`,
			]),
		).toEqual(["ada@example.ch", "ada@users.example"]);
		expect(parseChoice("ada@example.ch")).toEqual([]);
		expect(
			parseChoice(Array.from({ length: 120 }, (_, i) => `a${i}@x.ch`)),
		).toHaveLength(100);
	});

	test("where calls go, from the group's record", () => {
		expect(settingOf(undefined)).toEqual({});
		const base = { self: SELF, members: [], maxMembers: 16, grants: [] };
		expect(settingOf({ ...base, focus: B })).toEqual({});
		expect(settingOf({ ...base, pin: { member: SELF, tab: "7" } })).toEqual({
			pin: 7,
		});
		expect(settingOf({ ...base, pin: { member: B, tab: "7" } })).toEqual({
			elsewhere: true,
		});
	});
});

describe("its words", () => {
	const microsoft = { id: "microsoft", name: "Microsoft" };
	const github = { id: "github", name: "GitHub" };
	test("a Microsoft sign-in its organisation has to approve says so, not the code", () => {
		for (const description of [
			"AADSTS65001: The user or administrator has not consented",
			"AADSTS90094: Admin consent is required",
			"AADSTS90095: Admin consent is required",
		]) {
			const text = redirectErrorText(
				"provider_error",
				microsoft,
				new URLSearchParams({
					signin_error: "provider_error",
					error_description: description,
				}),
			);
			expect(text).toBe(ADMIN_APPROVAL);
			expect(text).not.toContain("AADSTS");
		}
		expect(
			redirectErrorText("admin_approval", microsoft, new URLSearchParams()),
		).toBe(ADMIN_APPROVAL);
		// Without the provider's word, that it may be the reason.
		expect(
			redirectErrorText("provider_error", microsoft, new URLSearchParams()),
		).toContain("may have to approve the app “tab-mcp relay” first");
		expect(
			redirectErrorText("provider_error", github, new URLSearchParams()),
		).toBe("GitHub did not sign you in: the sign-in was cancelled or refused.");
		expect(
			redirectErrorText("session_gone", github, new URLSearchParams()),
		).toBe("The connection was restarted during the sign-in. Sign in again.");
	});

	test("an account without a verified e-mail address: why, and what to do, naming the provider", () => {
		expect(
			redirectErrorText("no_verified_email", github, new URLSearchParams()),
		).toBe(
			"This account has no verified e-mail address, so tab-mcp cannot tell who you are. Verify one at GitHub, or sign in with another provider.",
		);
		expect(failedText("group_full", "Google")).toBe(
			"Your e-mail address has reached its limit of signed-in browsers. Remove one first, in the tab-mcp panel of another of your browsers.",
		);
	});

	test("every refusal of the relay in a sentence of its own, none with the relay's code", () => {
		const reasons = [
			"not_offered",
			"bad_redirect",
			"rate_limited",
			"busy",
			"provider_unavailable",
			"code_refused",
			"group_full",
			"store_unavailable",
			"something_new",
		];
		const texts = reasons.map((r) => failedText(r, "Google"));
		expect(new Set(texts).size).toBe(reasons.length);
		for (const t of texts) expect(t).not.toContain("_");
	});

	test("a member's default label: the browser on the system", () => {
		expect(
			`${browserName(false, "Mozilla/5.0 Chrome/150.0")} on ${osName("mac")}`,
		).toBe("Chrome on macOS");
		expect(browserName(false, "Mozilla/5.0 Chrome/150.0 Edg/150.0")).toBe(
			"Edge",
		);
		expect(browserName(true, "")).toBe("Firefox");
		expect(osName("win")).toBe("Windows");
		expect(osName("linux")).toBe("Linux");
	});
});

describe("a browser that joined the group", () => {
	function host() {
		const sent: Record<string, unknown>[] = [];
		const notified: { title: string; message: string }[] = [];
		const h: SignInHost = {
			send: (m) => {
				sent.push(m);
				return true;
			},
			tabs: {
				redirectUrl: () => "chrome-extension://x/signin.html",
				open: async () => ({ id: 9 }),
				close: () => {},
			},
			label: async () => "Chrome on macOS",
			relayOrigin: () => "https://relay.example",
			notify: (_id, title, message) => void notified.push({ title, message }),
			changed: () => {},
			targetsChanged: () => {},
			targetShown: () => {},
			focusedHere: async () => false,
		};
		return { h, sent, notified };
	}
	const group = (members: string[]) => ({
		type: "group",
		self: SELF,
		members: members.map((id) => ({
			id,
			label: id === SELF ? "here" : `browser ${id.slice(2, 3)}`,
			online: true,
		})),
		grants: [],
	});
	const settle = () => Bun.sleep(5);

	test("announced once, also after the worker restarted; one that left and comes back is announced again", async () => {
		const kv = memoryKv();
		const first = host();
		const signIn = new SignIn(kv, first.h, await SignIn.stored(kv));
		signIn.receive({
			type: "session",
			signIn: { providers: [], member: SELF },
		});
		signIn.receive(group([SELF, B]));
		await settle();
		// The members there when it signed in (or first saw the group) are not news.
		expect(signIn.view()?.notice).toBeUndefined();
		expect(first.notified).toEqual([]);
		// A new worker (the browser restarted): C joined meanwhile.
		const second = host();
		const again = new SignIn(kv, second.h, await SignIn.stored(kv));
		again.receive({ type: "session", signIn: { providers: [], member: SELF } });
		again.receive(group([SELF, B, C]));
		await settle();
		expect(again.view()?.notice).toBe(
			"“browser c” signed in with your e-mail address and is now one of your browsers. If this was not you, remove it below.",
		);
		expect(second.notified).toEqual([
			{
				title: "A browser signed in with your e-mail address",
				message:
					"“browser c” is now one of your browsers. If this was not you, remove it in the tab-mcp panel.",
			},
		]);
		again.receive(group([SELF, B, C]));
		await settle();
		expect(second.notified.length).toBe(1);
		// C was removed, then signed in again.
		again.receive(group([SELF, B]));
		again.receive(group([SELF, B, C]));
		await settle();
		expect(second.notified.length).toBe(2);
	});

	test("the relay signed out every browser (rekeyed): the sign-in kept here goes, and the panel says to sign in again", async () => {
		const kv = memoryKv();
		await kv.set({
			signInAccount: {
				provider: "google",
				providerName: "Google",
				displayName: "ada@example.ch",
			},
		});
		const { h } = host();
		const signIn = new SignIn(kv, h, await SignIn.stored(kv));
		// The session names no member; the relay's reason follows it.
		signIn.receive({
			type: "session",
			signIn: { providers: [{ id: "google", name: "Google" }] },
		});
		await settle();
		expect(signIn.view()?.notice).toBe(NO_LONGER_SIGNED_IN);
		signIn.receive({ type: "signin.ended", reason: "rekeyed" });
		await settle();
		expect(signIn.view()).toMatchObject({
			providers: [{ id: "google", name: "Google" }],
			notice: REKEYED,
		});
		expect(signIn.view()?.account).toBeUndefined();
		expect(kv.data.get("signInAccount")).toBeUndefined();
		expect(REKEYED).toBe(
			"The tab-mcp server signed out all browsers. Sign in again to use this one with your other browsers.",
		);
	});

	test("a sign-in of before groups were e-mail addresses: shown with the name it had and a way to sign in again, until a group without legacy comes (DEC-239)", async () => {
		const kv = memoryKv();
		// What an extension that named only signin.v1 kept: a login, no address.
		await kv.set({
			signInAccount: {
				provider: "github",
				providerName: "GitHub",
				displayName: "ada",
				kind: "work",
			},
		});
		const { h, sent } = host();
		const signIn = new SignIn(kv, h, await SignIn.stored(kv));
		const providers = [
			{ id: "google", name: "Google" },
			{ id: "github", name: "GitHub" },
		];
		signIn.receive({
			type: "session",
			signIn: { providers, member: SELF, legacy: true },
		});
		// Before its group came: legacy already.
		expect(signIn.view()?.legacy).toEqual({ provider: "github" });
		signIn.receive({ ...group([SELF, B]), legacy: true });
		await settle();
		expect(signIn.view()).toMatchObject({
			account: { providerName: "GitHub", displayName: "ada" },
			legacy: { provider: "github" },
			providers: [],
		});
		expect(signIn.view()?.account).not.toHaveProperty("address");
		expect(signIn.view()?.account).not.toHaveProperty("kind");
		// A browser joined the group of before: announced.
		signIn.receive({ ...group([SELF, B, C]), legacy: true });
		await settle();
		const joined = signIn.view()?.notice;
		expect(joined).toContain("signed in with your e-mail address");
		// Signing in again is allowed while legacy, and keeps that notice
		// until OK (review of PR 280).
		await signIn.start("github");
		expect(sent.filter((m) => m["type"] === "signin.start")).toHaveLength(1);
		expect(signIn.view()?.notice).toBe(joined);
		expect(kv.data.get("signInNotice")).toEqual([
			{ text: joined, warning: true },
		]);
		// Another browser signed in with the account: the group moved.
		signIn.receive(group([SELF, B, C]));
		await settle();
		expect(signIn.view()?.legacy).toBeUndefined();
		expect(signIn.view()?.account?.displayName).toBe("ada");
		// Signed in by address: no second sign-in from the panel.
		await signIn.start("google");
		expect(sent.filter((m) => m["type"] === "signin.start")).toHaveLength(1);
	});

	test("session.signIn and group: legacy only as true, and in session.signIn only with a member", () => {
		expect(
			parseSessionSignIn({ providers: [], member: SELF, legacy: true }),
		).toEqual({ providers: [], member: SELF, legacy: true });
		expect(
			parseSessionSignIn({ providers: [], member: SELF, legacy: 1 }),
		).toEqual({ providers: [], member: SELF });
		expect(parseSessionSignIn({ providers: [], legacy: true })).toEqual({
			providers: [],
		});
		expect(parseGroup({ self: SELF, members: [], legacy: true })?.legacy).toBe(
			true,
		);
		expect(
			parseGroup({ self: SELF, members: [], legacy: "yes" }),
		).not.toHaveProperty("legacy");
	});

	test("a group of another member id than the session's is not this browser's", async () => {
		const kv = memoryKv();
		const { h, notified } = host();
		const signIn = new SignIn(kv, h);
		signIn.receive({
			type: "session",
			signIn: { providers: [], member: SELF },
		});
		signIn.receive({ ...group([B, C]), self: B });
		await settle();
		expect(signIn.group).toBeUndefined();
		expect(notified).toEqual([]);
	});
});

const CONNECTION_LOST =
	"The connection was lost during the sign-in. Sign in again.";

describe("the sign-in's tab (DEC-233)", () => {
	const PAGE = "chrome-extension://x/signin.html";
	const RELAY = "https://relay.example";
	const PROVIDERS = [
		{ id: "google", name: "Google" },
		{ id: "microsoft", name: "Microsoft" },
		{ id: "github", name: "GitHub" },
	];

	/** A sign-in connected to a relay that offers it, and the tabs it opened and closed. */
	function setup(answerWaitMs?: number, choiceMs?: number) {
		const sent: Record<string, unknown>[] = [];
		const opened: { url: string; windowId?: number; id: number }[] = [];
		const closed: SignInTab[] = [];
		let next = 100;
		let changes = 0;
		const h: SignInHost = {
			send: (m) => {
				sent.push(m);
				return true;
			},
			tabs: {
				redirectUrl: () => PAGE,
				open: async (url, windowId) => {
					const id = next++;
					opened.push({
						url,
						id,
						...(windowId === undefined ? {} : { windowId }),
					});
					return { id, from: { tabId: 1, windowId: windowId ?? 1 } };
				},
				close: (tab) => void closed.push(tab),
			},
			label: async () => "Chrome on macOS",
			relayOrigin: () => RELAY,
			notify: () => {},
			changed: () => void changes++,
			targetsChanged: () => {},
			targetShown: () => {},
			focusedHere: async () => false,
		};
		const signIn = new SignIn(memoryKv(), h, {}, answerWaitMs, choiceMs);
		signIn.receive({ type: "session", signIn: { providers: PROVIDERS } });
		const of = (type: string) => sent.filter((m) => m["type"] === type);
		/** "Sign in with Google" in window 3, and the relay's URL: the tab's id. */
		const begin = async (provider = "google", flow = "f") => {
			const starts = of("signin.start").length;
			await signIn.start(provider, 3);
			expect(of("signin.start").length).toBe(starts + 1);
			const tabs = opened.length;
			signIn.receive({
				type: "signin.url",
				provider,
				url: `${RELAY}/signin?flow=${flow}`,
			});
			await Bun.sleep(1);
			expect(opened.length).toBe(tabs + 1);
			return opened.at(-1)?.id as number;
		};
		return { signIn, sent, of, opened, closed, begin, changes: () => changes };
	}

	test("the relay's URL opens a tab in the panel's window; the page of that tab hands the code over; signed in, the tab closes and the user is back", async () => {
		const { signIn, of, opened, closed, begin } = setup();
		const tab = await begin();
		expect(of("signin.start")[0]).toEqual({
			type: "signin.start",
			provider: "google",
			redirectUrl: PAGE,
			label: "Chrome on macOS",
		});
		expect(opened).toEqual([
			{ url: `${RELAY}/signin?flow=f`, windowId: 3, id: tab },
		]);
		expect(signIn.view()?.pending).toBe("Google");
		const answer = signIn.pageReturned(tab, "?signin=code-1");
		expect(of("signin.complete")).toEqual([
			{ type: "signin.complete", code: "code-1" },
		]);
		// The page waits for the relay's answer.
		let shown: unknown;
		void answer.then((a) => {
			shown = a;
		});
		await Bun.sleep(1);
		expect(shown).toBeUndefined();
		expect(closed).toEqual([]);
		signIn.receive({
			type: "signin.done",
			provider: "google",
			displayName: "ada@example.ch",
			member: SELF,
		});
		expect(await answer).toEqual({ ok: true, text: SIGNED_IN_PAGE });
		await Bun.sleep(1);
		expect(closed).toEqual([{ id: tab, from: { tabId: 1, windowId: 3 } }]);
		expect(signIn.view()?.account?.displayName).toBe("ada@example.ch");
	});

	test("a page in another tab, without a sign-in, or a second time changes nothing and says there is no sign-in to finish", async () => {
		const { signIn, of, begin } = setup();
		// No sign-in under way: a web page opened it with a code of its own.
		expect(await signIn.pageReturned(5, "?signin=forged")).toEqual({
			ok: false,
			text: NO_SIGN_IN_HERE,
		});
		const tab = await begin();
		// Another tab than the sign-in's.
		expect(await signIn.pageReturned(tab + 1, "?signin=forged")).toEqual({
			ok: false,
			text: NO_SIGN_IN_HERE,
		});
		expect(of("signin.complete")).toEqual([]);
		expect(signIn.view()?.pending).toBe("Google");
		void signIn.pageReturned(tab, "?signin=code-1");
		// Once: a reload, or a redirect again, is nothing.
		expect(await signIn.pageReturned(tab, "?signin=code-2")).toEqual({
			ok: false,
			text: NO_SIGN_IN_HERE,
		});
		expect(of("signin.complete")).toEqual([
			{ type: "signin.complete", code: "code-1" },
		]);
	});

	test("an error in the page's address: the panel and the page say why, the tab stays open", async () => {
		const { signIn, of, closed, begin } = setup();
		const tab = await begin("microsoft");
		const answer = await signIn.pageReturned(
			tab,
			"?signin_error=admin_approval",
		);
		expect(answer).toEqual({ ok: false, text: ADMIN_APPROVAL });
		expect(signIn.view()?.problem).toBe(ADMIN_APPROVAL);
		expect(signIn.view()?.pending).toBeUndefined();
		expect(of("signin.complete")).toEqual([]);
		expect(closed).toEqual([]);
		// No code and no error: did not finish.
		const again = await begin();
		expect(await signIn.pageReturned(again, "")).toEqual({
			ok: false,
			text: "The sign-in did not finish. Try again.",
		});
	});

	test("the relay refuses the code, or the connection goes, while the page waits: the page says why", async () => {
		const { signIn, begin } = setup();
		const tab = await begin();
		const refused = signIn.pageReturned(tab, "?signin=code-1");
		signIn.receive({
			type: "signin.failed",
			provider: "google",
			reason: "group_full",
		});
		expect(await refused).toEqual({
			ok: false,
			text: failedText("group_full", "Google"),
		});
		const other = await begin();
		const lost = signIn.pageReturned(other, "?signin=code-2");
		signIn.disconnected();
		expect(await lost).toEqual({
			ok: false,
			text: "The connection was lost during the sign-in. Sign in again.",
		});
	});

	test("the tab closed before the relay sent it back: cancelled in the panel; closed before the relay answered the code, ended too, and a signin.done that still comes signs in", async () => {
		const { signIn, begin, closed } = setup();
		const tab = await begin();
		signIn.tabClosed(tab + 7);
		expect(signIn.view()?.pending).toBe("Google");
		signIn.tabClosed(tab);
		expect(signIn.view()?.pending).toBeUndefined();
		expect(signIn.view()?.problem).toBe(TAB_CLOSED);
		expect(await signIn.pageReturned(tab, "?signin=late")).toEqual({
			ok: false,
			text: NO_SIGN_IN_HERE,
		});
		const second = await begin();
		const answer = signIn.pageReturned(second, "?signin=code-1");
		signIn.tabClosed(second);
		// The panel's buttons are back: nothing waits for a closed tab.
		expect(signIn.view()?.pending).toBeUndefined();
		expect(signIn.view()?.problem).toBe(TAB_CLOSED);
		signIn.receive({
			type: "signin.done",
			provider: "google",
			displayName: "ada@example.ch",
			member: SELF,
		});
		await Bun.sleep(1);
		expect(signIn.view()?.account?.displayName).toBe("ada@example.ch");
		expect(signIn.view()?.problem).toBeUndefined();
		// Its page went with the tab, and there is no tab to close.
		expect(closed).toEqual([]);
		void answer;
	});

	test("a code the relay would refuse is not sent: the sign-in ends as with an error", async () => {
		const { signIn, of, begin } = setup();
		for (const search of [
			`?signin=${"a".repeat(129)}`,
			"?signin=a%20b",
			"?signin=x.y",
		]) {
			const tab = await begin();
			expect(await signIn.pageReturned(tab, search)).toEqual({
				ok: false,
				text: "The sign-in did not finish. Try again.",
			});
			expect(signIn.view()?.pending).toBeUndefined();
		}
		expect(of("signin.complete")).toEqual([]);
		const tab = await begin();
		void signIn.pageReturned(tab, `?signin=${"A-_9".repeat(8)}`);
		expect(of("signin.complete")).toEqual([
			{ type: "signin.complete", code: "A-_9".repeat(8) },
		]);
	});

	test("a relay that answers the code with nothing: the sign-in ends after a while; a signin.done that still comes signs in", async () => {
		const { signIn, begin, closed } = setup(20);
		const tab = await begin();
		expect(await signIn.pageReturned(tab, "?signin=code-1")).toEqual({
			ok: false,
			text: NO_ANSWER_TEXT,
		});
		expect(signIn.view()?.pending).toBeUndefined();
		expect(signIn.view()?.problem).toBe(NO_ANSWER_TEXT);
		signIn.receive({
			type: "signin.done",
			provider: "google",
			displayName: "ada@example.ch",
			member: SELF,
		});
		await Bun.sleep(1);
		expect(signIn.view()?.account?.displayName).toBe("ada@example.ch");
		expect(signIn.view()?.problem).toBeUndefined();
		// The tab is no longer the sign-in's: the user closes it.
		expect(closed).toEqual([]);
		// One answered in time sets no timer that fires later.
		const { signIn: other, begin: beginOther } = setup(20);
		const second = await beginOther();
		const answer = other.pageReturned(second, "?signin=code-2");
		other.receive({
			type: "signin.done",
			provider: "google",
			displayName: "ada@example.ch",
			member: SELF,
		});
		expect(await answer).toEqual({ ok: true, text: SIGNED_IN_PAGE });
		await Bun.sleep(40);
		expect(other.view()?.problem).toBeUndefined();
	});

	test("the connection lost while the user is at the provider: the panel says so, and so does the tab's page when it comes, once", async () => {
		const { signIn, of, begin } = setup();
		const tab = await begin();
		signIn.disconnected();
		// Said while not connected, not at the next connect.
		expect(signIn.view()).toEqual({
			providers: [],
			connected: false,
			problem: CONNECTION_LOST,
		});
		// A new connection: it no longer applies.
		signIn.receive({ type: "session", signIn: { providers: PROVIDERS } });
		expect(signIn.view()?.problem).toBeUndefined();
		expect(signIn.view()?.pending).toBeUndefined();
		expect(await signIn.pageReturned(tab, "?signin=code-1")).toEqual({
			ok: false,
			text: CONNECTION_LOST,
		});
		expect(await signIn.pageReturned(tab, "?signin=code-1")).toEqual({
			ok: false,
			text: NO_SIGN_IN_HERE,
		});
		expect(of("signin.complete")).toEqual([]);
		// Without a sign-in under way, a lost connection is no problem of it.
		const { signIn: idle } = setup();
		idle.disconnected();
		idle.receive({ type: "session", signIn: { providers: PROVIDERS } });
		expect(idle.view()?.problem).toBeUndefined();
	});

	test("a new sign-in replaces the one under way: its tab closes, and its page and its closing count for nothing", async () => {
		const { signIn, of, begin, closed } = setup();
		const first = await begin("google", "a");
		const second = await begin("microsoft", "b");
		expect(closed).toEqual([{ id: first }]);
		// The old tab's closing does not cancel the new sign-in.
		signIn.tabClosed(first);
		expect(signIn.view()?.pending).toBe("Microsoft");
		expect(await signIn.pageReturned(first, "?signin=old")).toEqual({
			ok: false,
			text: NO_SIGN_IN_HERE,
		});
		void signIn.pageReturned(second, "?signin=new");
		expect(of("signin.complete")).toEqual([
			{ type: "signin.complete", code: "new" },
		]);
	});

	test("a tab that opens after its sign-in was replaced closes at once", async () => {
		const sent: Record<string, unknown>[] = [];
		const closed: SignInTab[] = [];
		let open: (tab: SignInTab) => void = () => {};
		const h: SignInHost = {
			send: (m) => {
				sent.push(m);
				return true;
			},
			tabs: {
				redirectUrl: () => PAGE,
				open: () =>
					new Promise<SignInTab>((resolve) => {
						open = resolve;
					}),
				close: (tab) => void closed.push(tab),
			},
			label: async () => "Chrome on macOS",
			relayOrigin: () => RELAY,
			notify: () => {},
			changed: () => {},
			targetsChanged: () => {},
			targetShown: () => {},
			focusedHere: async () => false,
		};
		const signIn = new SignIn(memoryKv(), h);
		signIn.receive({ type: "session", signIn: { providers: PROVIDERS } });
		await signIn.start("google");
		signIn.receive({
			type: "signin.url",
			provider: "google",
			url: `${RELAY}/signin?flow=a`,
		});
		await signIn.start("google");
		open({ id: 40 });
		await Bun.sleep(1);
		expect(closed).toEqual([{ id: 40 }]);
		expect(await signIn.pageReturned(40, "?signin=x")).toEqual({
			ok: false,
			text: NO_SIGN_IN_HERE,
		});
	});

	describe("GitHub with several verified addresses (DEC-239)", () => {
		const EMAILS = ["ada@users.example", "ada@example.ch"];
		const choose = (emails: unknown = EMAILS, inMs = 120_000) => ({
			type: "signin.choose",
			provider: "github",
			emails,
			expiresAt: new Date(Date.now() + inMs).toISOString(),
		});

		test("the page that waits for the relay's answer gets the choice; the address taken goes to the relay once; signed in, the tab closes", async () => {
			const { signIn, of, closed, begin } = setup();
			const tab = await begin("github");
			const answer = signIn.pageReturned(tab, "?signin=code-1");
			signIn.receive(choose());
			const got = await answer;
			expect(got.ok).toBe(true);
			expect(got.choose?.provider).toBe("GitHub");
			expect(got.choose?.emails).toEqual(EMAILS);
			expect(got.choose?.expiresAt).toBeGreaterThan(Date.now() + 100_000);
			// A second choice while one is open changes nothing.
			signIn.receive(choose(["eve@example.com"]));
			expect(signIn.view()?.pending).toBe("GitHub");
			// Another tab, an address not offered: refused, nothing sent.
			const nothing = { ok: false, text: NO_SIGN_IN_HERE };
			expect(await signIn.pagePicked(tab + 1, "ada@example.ch")).toEqual(
				nothing,
			);
			expect(await signIn.pagePicked(tab, "eve@example.com")).toEqual(nothing);
			expect(of("signin.pick")).toEqual([]);
			const picked = signIn.pagePicked(tab, "ada@example.ch");
			expect(await signIn.pagePicked(tab, "ada@users.example")).toEqual(
				nothing,
			);
			expect(of("signin.pick")).toEqual([
				{ type: "signin.pick", email: "ada@example.ch" },
			]);
			signIn.receive({
				type: "signin.done",
				provider: "github",
				displayName: "ada@example.ch",
				member: SELF,
			});
			expect(await picked).toEqual({ ok: true, text: SIGNED_IN_PAGE });
			await Bun.sleep(1);
			expect(closed.map((t) => t.id)).toEqual([tab]);
			expect(signIn.view()?.account).toEqual({
				providerName: "GitHub",
				displayName: "ada@example.ch",
				address: true,
			});
		});

		test("the relay refuses the address: the page and the panel say why", async () => {
			const { signIn, begin } = setup();
			const tab = await begin("github");
			void signIn.pageReturned(tab, "?signin=code-1");
			signIn.receive(choose());
			await Bun.sleep(1);
			const picked = signIn.pagePicked(tab, "ada@example.ch");
			signIn.receive({
				type: "signin.failed",
				provider: "github",
				reason: "code_refused",
			});
			const why = failedText("code_refused", "GitHub");
			expect(await picked).toEqual({ ok: false, text: why });
			expect(signIn.view()?.problem).toBe(why);
			expect(signIn.view()?.pending).toBeUndefined();
		});

		test("not chosen in time: the panel says so, and a late choice is not sent", async () => {
			const { signIn, of, begin } = setup(undefined, 20);
			const tab = await begin("github");
			void signIn.pageReturned(tab, "?signin=code-1");
			signIn.receive(choose());
			await Bun.sleep(40);
			expect(signIn.view()?.problem).toBe(CHOICE_EXPIRED);
			expect(signIn.view()?.pending).toBeUndefined();
			expect(await signIn.pagePicked(tab, "ada@example.ch")).toEqual({
				ok: false,
				text: NO_SIGN_IN_HERE,
			});
			expect(of("signin.pick")).toEqual([]);
		});

		test("the time to choose is the relay's 2 minutes on this browser's clock, not the relay's expiresAt: a clock ahead of the relay's still gets all of it (review of PR 280)", async () => {
			const { signIn, begin } = setup();
			const tab = await begin("github");
			const answer = signIn.pageReturned(tab, "?signin=code-1");
			// This browser 3 minutes ahead: the relay's expiresAt is past here.
			signIn.receive(choose(EMAILS, -60_000));
			const before = Date.now();
			const got = await answer;
			expect(got.choose?.expiresAt).toBeGreaterThanOrEqual(before + 119_000);
			expect(got.choose?.expiresAt).toBeLessThanOrEqual(Date.now() + 120_000);
			await Bun.sleep(20);
			expect(signIn.view()?.problem).toBeUndefined();
			expect(signIn.view()?.pending).toBe("GitHub");
			// Nor longer, whatever the relay says.
			const other = await begin("github");
			const longer = signIn.pageReturned(other, "?signin=code-2");
			signIn.receive(choose(EMAILS, 86_400_000));
			expect((await longer).choose?.expiresAt).toBeLessThanOrEqual(
				Date.now() + 120_000,
			);
		});

		test("the connection lost, or the tab closed, while the choice is open: the page and the panel say so", async () => {
			const { signIn, of, begin } = setup();
			const tab = await begin("github");
			void signIn.pageReturned(tab, "?signin=code-1");
			signIn.receive(choose());
			await Bun.sleep(1);
			signIn.disconnected();
			expect(signIn.view()?.problem).toBe(CONNECTION_LOST);
			expect(await signIn.pagePicked(tab, "ada@example.ch")).toEqual({
				ok: false,
				text: CONNECTION_LOST,
			});
			expect(of("signin.pick")).toEqual([]);
			signIn.receive({ type: "session", signIn: { providers: PROVIDERS } });
			const other = await begin("github");
			void signIn.pageReturned(other, "?signin=code-2");
			signIn.receive(choose());
			await Bun.sleep(1);
			signIn.tabClosed(other);
			expect(signIn.view()?.problem).toBe(TAB_CLOSED);
		});

		test("a choice nobody waits for, of another provider, or without an address is not shown", async () => {
			const { signIn, begin } = setup();
			// No sign-in under way.
			signIn.receive(choose());
			expect(signIn.view()?.problem).toBeUndefined();
			const tab = await begin("github");
			// Before the page handed the code over: nothing waits for it.
			signIn.receive(choose());
			expect(signIn.view()?.pending).toBe("GitHub");
			const answer = signIn.pageReturned(tab, "?signin=code-1");
			signIn.receive({ ...choose(), provider: "google" });
			expect(signIn.view()?.pending).toBe("GitHub");
			signIn.receive(choose([3, ""]));
			expect(await answer).toEqual({
				ok: false,
				text: "The sign-in did not finish. Try again.",
			});
		});
	});
});
