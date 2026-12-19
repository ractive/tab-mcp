/**
 * Auto-connect in the worker (iteration 55, `worker/signin.ts`), without a
 * connection: what it reads of the relay's offer and the group's trusts,
 * Settings > Auto-connect's view, an allow and a removal with the relay's
 * answers, and the announcements of a new trust and of the first AI app
 * connected through one. sidepanel.test.ts has the panel's side.
 */

import { describe, expect, test } from "bun:test";
import { memoryKv } from "../src/worker/kv.ts";
import {
	parseGroup,
	parseOffer,
	parseSessionSignIn,
	SignIn,
	type SignInHost,
	TRUST_CONNECTION_LOST,
	TRUST_NO_ANSWER,
	trustFailedText,
} from "../src/worker/signin.ts";

const SELF = "m_self000000000000";
const B = "m_bbbbbbbbbbbbbbbb";
const ACME = "https://identity.anthropic.com/issuers/acme";
const OTHER = "https://identity.anthropic.com/issuers/other";
const OPERATOR = "https://login.example.com/acme";
const OFFER = {
	operator: [{ issuer: OPERATOR, name: "Acme's Claude" }],
	user: [
		{ name: "Claude", example: "https://identity.anthropic.com/issuers/…" },
		{ name: "ChatGPT", example: "https://auth.openai.com/issuers/…" },
	],
};
const settle = () => Bun.sleep(5);

function host() {
	const sent: Record<string, unknown>[] = [];
	const notified: { title: string; message: string }[] = [];
	const link = { up: true };
	const h: SignInHost = {
		send: (m) => {
			if (!link.up) return false;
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
	return { h, sent, notified, link };
}

const trust = (issuer: string, addedBy = B, name = "Claude") => ({
	issuer,
	name,
	addedAt: "2026-12-19T10:00:00.000Z",
	addedBy,
});

function group(
	trusts: ReturnType<typeof trust>[],
	more: Record<string, unknown> = {},
) {
	return {
		type: "group",
		self: SELF,
		members: [
			{ id: SELF, label: "here", online: true, provider: "google" },
			{ id: B, label: "work Chrome", online: true, provider: "github" },
		],
		grants: [],
		autoConnect: { fresh: true, trusts, maxTrusts: 8 },
		...more,
	};
}

/** Signed in by address, on a relay that offers auto-connect. */
async function signedIn(
	options: { offer?: unknown; legacy?: true; waitMs?: number } = {},
) {
	const kv = memoryKv();
	await kv.set({
		signInAccount: {
			provider: "google",
			providerName: "Google",
			displayName: "ada@example.ch",
			address: true,
		},
	});
	const parts = host();
	const signIn = new SignIn(
		kv,
		parts.h,
		await SignIn.stored(kv),
		undefined,
		undefined,
		options.waitMs,
	);
	signIn.receive({
		type: "session",
		signIn: {
			providers: [{ id: "google", name: "Google" }],
			member: SELF,
			...("offer" in options
				? options.offer === undefined
					? {}
					: { autoConnect: options.offer }
				: { autoConnect: OFFER }),
			...(options.legacy ? { legacy: true } : {}),
		},
	});
	return { kv, signIn, ...parts };
}

describe("what it reads of the relay's auto-connect", () => {
	test("session.signIn.autoConnect: the operator's issuers and the kinds a user may add, each checked; none: no offer", () => {
		expect(
			parseOffer({
				operator: [
					{ issuer: OPERATOR, name: "Acme's Claude" },
					{ issuer: "with space", name: "x" },
					{ issuer: OPERATOR },
				],
				user: [
					{
						name: "Claude",
						example: "https://identity.anthropic.com/issuers/…",
					},
					{ name: "", example: "https://x.example/…" },
					{ name: "Bad", example: 3 },
				],
			}),
		).toEqual({
			operator: [{ issuer: OPERATOR, name: "Acme's Claude" }],
			user: [
				{
					name: "Claude",
					example: "https://identity.anthropic.com/issuers/…",
				},
			],
		});
		expect(parseOffer({ operator: [], user: [] })).toBeUndefined();
		expect(parseOffer("yes")).toBeUndefined();
		expect(
			parseSessionSignIn({ providers: [], member: SELF, autoConnect: OFFER }),
		).toEqual({ providers: [], member: SELF, autoConnect: OFFER });
		// Also before signing in, and for a sign-in of before.
		expect(
			parseSessionSignIn({ providers: [], autoConnect: OFFER })?.autoConnect,
		).toEqual(OFFER);
		expect(
			parseSessionSignIn({
				providers: [],
				member: SELF,
				legacy: true,
				autoConnect: OFFER,
			}),
		).toEqual({
			providers: [],
			member: SELF,
			legacy: true,
			autoConnect: OFFER,
		});
	});

	test("group: the trusts, fresh and the most there can be; an auto-connect grant's organisation; none for a group of before", () => {
		const record = parseGroup({
			...group([trust(ACME), trust("a b")]),
			autoConnect: {
				fresh: true,
				trusts: [trust(ACME), { issuer: ACME }, trust("a b")],
				maxTrusts: 8,
			},
			grants: [
				{
					grantId: "g_1",
					client: {
						id: "https://claude.ai/x",
						name: "Claude",
						host: "claude.ai",
					},
					autoConnect: { issuer: ACME, name: "Claude" },
				},
				{
					grantId: "g_2",
					client: { id: "https://x", name: "Other", host: "x.example" },
					autoConnect: { issuer: ACME },
				},
			],
		});
		expect(record?.autoConnect).toEqual({
			fresh: true,
			trusts: [trust(ACME)],
			maxTrusts: 8,
		});
		expect(record?.grants).toEqual([
			{
				grantId: "g_1",
				name: "Claude",
				host: "claude.ai",
				autoConnect: { issuer: ACME, name: "Claude" },
			},
			{ grantId: "g_2", name: "Other", host: "x.example" },
		]);
		expect(
			parseGroup({ ...group([trust(ACME)]), legacy: true }),
		).not.toHaveProperty("autoConnect");
		expect(
			parseGroup({ ...group([]), autoConnect: { trusts: [] } }),
		).not.toHaveProperty("autoConnect");
	});

	test("every refusal of trust.add in a sentence of its own, none with the relay's code", () => {
		const reasons = [
			"legacy",
			"not_allowed",
			"not_found",
			"unavailable",
			"rate_limited",
			"full",
			"store_unavailable",
			"something new",
		];
		const texts = reasons.map((r) => trustFailedText(r, 8));
		expect(new Set(texts).size).toBe(reasons.length);
		for (const t of texts) expect(t).not.toMatch(/_/);
		expect(trustFailedText("legacy", 8)).toStartWith("Sign in again first");
		expect(trustFailedText("full", 8)).toContain("8 organisations");
	});
});

describe("Settings > Auto-connect's view", () => {
	test("signed in by address: the kinds, the operator's offers not allowed yet, the trusts with the browser that added each", async () => {
		const { signIn } = await signedIn();
		// Before the group came: nothing yet.
		expect(signIn.view()?.autoConnect).toBeUndefined();
		signIn.receive(
			group([trust(OPERATOR, SELF, "Acme's Claude"), trust(ACME, B)]),
		);
		await settle();
		expect(signIn.view()?.autoConnect).toEqual({
			kinds: OFFER.user,
			provider: "google",
			operator: [],
			trusts: [
				{
					...trust(OPERATOR, SELF, "Acme's Claude"),
					addedByLabel: "here",
					addedHere: true,
				},
				{ ...trust(ACME, B), addedByLabel: "work Chrome", addedHere: false },
			],
			maxTrusts: 8,
		});
		signIn.receive(group([]));
		await settle();
		expect(signIn.view()?.autoConnect?.operator).toEqual(OFFER.operator);
	});

	test("a relay without auto-connect: no view, and nothing is sent", async () => {
		const { signIn, sent } = await signedIn({ offer: undefined });
		signIn.receive(group([trust(ACME)]));
		await settle();
		expect(signIn.view()?.autoConnect).toBeUndefined();
		signIn.addTrust(ACME);
		expect(sent).toEqual([]);
	});

	test("no browser signed in during 30 days: sign in again, which the panel may start while signed in", async () => {
		const { signIn, sent } = await signedIn();
		signIn.receive({
			...group([trust(ACME)]),
			autoConnect: { fresh: false, trusts: [trust(ACME)], maxTrusts: 8 },
		});
		await settle();
		expect(signIn.view()?.autoConnect).toMatchObject({
			blocked: "stale",
			provider: "google",
		});
		await signIn.start("google");
		expect(sent.filter((m) => m["type"] === "signin.start")).toHaveLength(1);
	});

	test("fresh, signed in by address: no second sign-in from the panel", async () => {
		const { signIn, sent } = await signedIn();
		signIn.receive(group([]));
		await settle();
		await signIn.start("google");
		expect(sent.filter((m) => m["type"] === "signin.start")).toEqual([]);
	});

	test("a sign-in of before: the relay offers it, the group has none: sign in again first, and nothing to allow or remove", async () => {
		const { signIn, sent } = await signedIn({ legacy: true });
		signIn.receive({ ...group([]), legacy: true });
		await settle();
		expect(signIn.view()?.autoConnect).toEqual({
			kinds: OFFER.user,
			provider: "google",
			operator: [],
			blocked: "legacy",
			trusts: [],
			maxTrusts: 8,
		});
		signIn.addTrust(ACME);
		signIn.removeTrust(ACME);
		expect(sent).toEqual([]);
		// Moved into the address's group: its trusts show.
		signIn.receive(group([trust(ACME)]));
		await settle();
		expect(signIn.view()?.autoConnect?.blocked).toBeUndefined();
		expect(signIn.view()?.autoConnect?.trusts).toHaveLength(1);
	});
});

describe("allowing and removing an organisation", () => {
	test("Allow: sent, under way until the group lists it; one at a time", async () => {
		const { signIn, sent } = await signedIn();
		signIn.receive(group([]));
		await settle();
		signIn.addTrust(ACME);
		expect(sent).toEqual([{ type: "trust.add", issuer: ACME }]);
		expect(signIn.view()?.autoConnect?.pending).toEqual({
			issuer: ACME,
			adding: true,
		});
		signIn.addTrust(OTHER);
		expect(sent).toHaveLength(1);
		// Another member's change meanwhile: still under way.
		signIn.receive(group([trust(OTHER)]));
		await settle();
		expect(signIn.view()?.autoConnect?.pending).toBeDefined();
		signIn.receive(group([trust(OTHER), trust(ACME, SELF)]));
		await settle();
		expect(signIn.view()?.autoConnect).not.toHaveProperty("pending");
		expect(signIn.view()?.autoConnect).not.toHaveProperty("problem");
	});

	test("trust.failed for it: why, in the panel's words; one for another issuer changes nothing", async () => {
		const { signIn } = await signedIn();
		signIn.receive(group([]));
		await settle();
		signIn.addTrust(ACME);
		signIn.receive({
			type: "trust.failed",
			issuer: OTHER,
			reason: "not_found",
			message: "x",
		});
		expect(signIn.view()?.autoConnect?.pending).toBeDefined();
		signIn.receive({
			type: "trust.failed",
			issuer: ACME,
			reason: "not_found",
			message: "The relay's own words",
		});
		expect(signIn.view()?.autoConnect).toMatchObject({
			problem: trustFailedText("not_found", 8),
		});
		expect(signIn.view()?.autoConnect).not.toHaveProperty("pending");
		// The next try starts without it.
		signIn.addTrust(ACME);
		expect(signIn.view()?.autoConnect).not.toHaveProperty("problem");
	});

	test("the relay's error for it: not signed in, or a store failure", async () => {
		const { signIn } = await signedIn();
		signIn.receive(group([trust(ACME)]));
		await settle();
		signIn.addTrust(OTHER);
		expect(signIn.refused("trust.add", "store_unavailable")).toBe(true);
		expect(signIn.view()?.autoConnect?.problem).toBe(
			"The change could not be saved. Try again in a moment.",
		);
		signIn.addTrust(OTHER);
		signIn.refused("trust.add", "unknown_id");
		expect(signIn.view()?.autoConnect?.problem).toBe(
			"This browser is no longer signed in. Sign in again.",
		);
		// A removal of one that is gone already: no problem, the group shows it.
		signIn.removeTrust(ACME);
		signIn.refused("trust.remove", "unknown_id");
		expect(signIn.view()?.autoConnect).not.toHaveProperty("problem");
		expect(signIn.view()?.autoConnect).not.toHaveProperty("pending");
		// Not the panel's sign-in line.
		expect(signIn.view()?.problem).toBeUndefined();
	});

	test("no answer in time: the panel says so", async () => {
		const { signIn } = await signedIn({ waitMs: 20 });
		signIn.receive(group([]));
		await settle();
		signIn.addTrust(ACME);
		await Bun.sleep(40);
		expect(signIn.view()?.autoConnect?.problem).toBe(TRUST_NO_ANSWER);
		expect(signIn.view()?.autoConnect).not.toHaveProperty("pending");
	});

	test("the connection lost while it waited: said once AI access is back, as it may have been done", async () => {
		const { signIn } = await signedIn();
		signIn.receive(group([]));
		await settle();
		signIn.addTrust(ACME);
		signIn.disconnected();
		signIn.receive({
			type: "session",
			signIn: { providers: [], member: SELF, autoConnect: OFFER },
		});
		signIn.receive(group([trust(ACME, SELF)]));
		await settle();
		expect(signIn.view()?.autoConnect?.problem).toBe(TRUST_CONNECTION_LOST);
		expect(signIn.view()?.autoConnect?.trusts).toHaveLength(1);
	});

	test("Remove: only a trust the group has; under way until the group no longer lists it", async () => {
		const { signIn, sent } = await signedIn();
		signIn.receive(group([trust(ACME)]));
		await settle();
		signIn.removeTrust(OTHER);
		expect(sent).toEqual([]);
		signIn.removeTrust(ACME);
		expect(sent).toEqual([{ type: "trust.remove", issuer: ACME }]);
		expect(signIn.view()?.autoConnect?.pending).toEqual({
			issuer: ACME,
			adding: false,
		});
		signIn.receive(group([]));
		await settle();
		expect(signIn.view()?.autoConnect).not.toHaveProperty("pending");
	});

	test("the message cannot be sent: the panel says to turn on AI access, and nothing is under way", async () => {
		const { signIn, link } = await signedIn();
		signIn.receive(group([]));
		await settle();
		link.up = false;
		signIn.addTrust(ACME);
		expect(signIn.view()?.autoConnect?.problem).toBe(
			"Turn on AI access to change this.",
		);
		expect(signIn.view()?.autoConnect).not.toHaveProperty("pending");
	});
});

describe("the announcements (iteration 55)", () => {
	test("an organisation allowed in another browser: a notice and a notification, once; one allowed here is no news", async () => {
		const { kv, signIn, notified } = await signedIn();
		signIn.receive(group([]));
		await settle();
		signIn.receive(group([trust(ACME, B)]));
		await settle();
		expect(signIn.view()?.notice).toBe(
			`Auto-connect from Claude (${ACME}) was allowed in “work Chrome”: AI apps of that organisation can now reach your browsers without pairing. If this was not you, remove it in Settings > Auto-connect.`,
		);
		expect(notified).toEqual([
			{
				title: "Auto-connect allowed",
				message: `Claude (${ACME}) can now reach your browsers without pairing. If this was not you, remove it in the tab-mcp panel's settings.`,
			},
		]);
		signIn.receive(group([trust(ACME, B)]));
		signIn.receive(group([trust(ACME, B), trust(OTHER, SELF)]));
		await settle();
		expect(notified).toHaveLength(1);
		// A worker started anew knows them.
		const again = host();
		const restarted = new SignIn(kv, again.h, await SignIn.stored(kv));
		restarted.receive({
			type: "session",
			signIn: { providers: [], member: SELF, autoConnect: OFFER },
		});
		restarted.receive(group([trust(ACME, B), trust(OTHER, SELF)]));
		await settle();
		expect(again.notified).toEqual([]);
	});

	test("the first AI app connected through an organisation: announced once, not again for a new grant of it; again after the organisation was removed and allowed again", async () => {
		const { signIn, notified } = await signedIn();
		const autoGrant = (grantId: string) => ({
			grantId,
			client: { id: "https://claude.ai/x", name: "Claude", host: "claude.ai" },
			autoConnect: { issuer: ACME, name: "Acme" },
		});
		signIn.receive(group([trust(ACME, SELF, "Acme")]));
		await settle();
		signIn.receive({
			...group([trust(ACME, SELF, "Acme")]),
			grants: [autoGrant("g_1")],
		});
		await settle();
		expect(signIn.view()?.notice).toBe(
			"“Claude” connected to your browsers through auto-connect from Acme. To stop it, click “Stop auto-connect” in the list of AI apps.",
		);
		expect(notified).toEqual([
			{
				title: "An AI app connected through auto-connect",
				message:
					"“Claude” can now reach your browsers, through auto-connect from Acme.",
			},
		]);
		// The AI app revoked its own token: a new grant id, the same trust.
		signIn.receive({
			...group([trust(ACME, SELF, "Acme")]),
			grants: [autoGrant("g_2")],
		});
		await settle();
		expect(notified).toHaveLength(1);
		signIn.receive(group([]));
		signIn.receive(group([trust(ACME, SELF, "Acme")]));
		signIn.receive({
			...group([trust(ACME, SELF, "Acme")]),
			grants: [autoGrant("g_3")],
		});
		await settle();
		expect(notified).toHaveLength(2);
	});

	test("what an extension of before kept, without trusts, and the first group after a merge are not news", async () => {
		const kv = memoryKv();
		await kv.set({
			signInAccount: {
				provider: "google",
				providerName: "Google",
				displayName: "ada@example.ch",
				address: true,
			},
			signInKnown: { self: SELF, members: [SELF, B] },
		});
		const { h, notified } = host();
		const signIn = new SignIn(kv, h, await SignIn.stored(kv));
		signIn.receive({
			type: "session",
			signIn: { providers: [], member: SELF, autoConnect: OFFER },
		});
		signIn.receive(group([trust(ACME)]));
		await settle();
		expect(notified).toEqual([]);
		// A group of before has none; the address's group it moves into has.
		const merged = await signedIn({ legacy: true });
		merged.signIn.receive({ ...group([]), legacy: true });
		await settle();
		merged.signIn.receive(group([trust(ACME)]));
		await settle();
		expect(merged.notified).toEqual([]);
	});

	test("a browser that joined and an organisation allowed in one group message: one notice, two notifications", async () => {
		const { signIn, notified } = await signedIn();
		signIn.receive({ ...group([]), members: group([]).members.slice(0, 1) });
		await settle();
		signIn.receive(group([trust(ACME, B)]));
		await settle();
		expect(signIn.view()?.notice).toStartWith(
			"“work Chrome” signed in with your e-mail address",
		);
		expect(signIn.view()?.notice).toContain("Auto-connect from Claude");
		expect(notified.map((n) => n.title)).toEqual([
			"A browser signed in with your e-mail address",
			"Auto-connect allowed",
		]);
	});
});
