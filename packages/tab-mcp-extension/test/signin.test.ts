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
	failedText,
	NO_ANSWER_TEXT,
	NO_SIGN_IN_HERE,
	osName,
	parseGroup,
	parseSessionSignIn,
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
		).toContain("may have to approve tab-mcp relay first");
		expect(
			redirectErrorText("provider_error", github, new URLSearchParams()),
		).toBe("GitHub did not sign you in: cancelled or refused.");
		expect(
			redirectErrorText("session_gone", github, new URLSearchParams()),
		).toBe(
			"The connection to the relay was renewed during the sign-in. Sign in again.",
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
			"“browser c” signed in with your account and joined your browsers. If you did not sign it in, remove it below.",
		);
		expect(second.notified).toEqual([
			{
				title: "A browser joined your browsers",
				message:
					"“browser c” signed in with your account. If you did not sign it in, remove it in the tab-mcp panel.",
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
	"The connection to the relay was lost during the sign-in. Sign in again.";

describe("the sign-in's tab (DEC-233)", () => {
	const PAGE = "chrome-extension://x/signin.html";
	const RELAY = "https://relay.example";
	const PROVIDERS = [
		{ id: "google", name: "Google" },
		{ id: "microsoft", name: "Microsoft" },
	];

	/** A sign-in connected to a relay that offers it, and the tabs it opened and closed. */
	function setup(answerWaitMs?: number) {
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
		const signIn = new SignIn(memoryKv(), h, {}, answerWaitMs);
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
			text: "The connection to the relay was lost during the sign-in. Sign in again.",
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
});
