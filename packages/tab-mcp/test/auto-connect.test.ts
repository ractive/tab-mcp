/**
 * Auto-connect (iteration 55): an AI app presents an identity assertion
 * (ID-JAG) of its organisation's issuer at `/token` with the JWT bearer
 * grant and gets an access token for the group of the asserted e-mail
 * address, if that group trusts the issuer. A test issuer with ES256 and
 * RS256 keys serves its discovery document on loopback, as does a
 * `private_key_jwt` client; members are scripted extensions signed in with
 * the fake providers. Keys are made per process.
 */
import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	test,
} from "bun:test";
import { groupAddress } from "../src/address.ts";
import { CLIENT_ASSERTION_TYPE } from "../src/oauth/client-auth.ts";
import {
	JWT_BEARER_GRANT,
	NO_GROUP_TEXT,
	NOT_ACCEPTED_TEXT,
} from "../src/oauth/id-jag.ts";
import type {
	GroupMessage,
	HttpRequestMessage,
	SessionMessage,
} from "../src/protocol.ts";
import {
	type CreateRelayOptions,
	createTestRelay,
	type Relay,
} from "../src/relay.ts";
import { legacyAccountKey } from "../src/signin/providers.ts";
import { MemoryTokenStore } from "../src/store/memory.ts";
import type { TokenStore } from "../src/store/types.ts";
import { LogCapture, mcpPost, rpc, ScriptedTab, waitFor } from "./helpers.ts";
import {
	type CimdServer,
	postForm,
	startCimdServer,
	testUrls,
} from "./oauth-helpers.ts";
import { type SigningKey, signingKey, signJwt } from "./oidc-fixture.ts";
import {
	defaultAccounts,
	type FakeProviders,
	startFakeProviders,
	TEST_HASH_KEY,
	testGroupKey,
} from "./signin-fixture.ts";

type Json = Record<string, unknown>;

const CHROME = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const CHROME_REDIRECT = `${CHROME}/signin.html`;
const APP = "tab-mcp-extension";
const ALICE = "alice@gmail.example";

let fakes: FakeProviders;
let cimd: CimdServer;
let es: SigningKey;
let rs: SigningKey;
let ps: SigningKey;
let clientKey: SigningKey;
/** A private_key_jwt client, as Claude's confidential client. */
let clientId: string;
/** Another one, which the settings may leave out. */
let otherClientId: string;
/** A public client (`none`). */
let publicClientId: string;
/** Trusted issuers' URLs on the test server. */
let org1: string;
let org2: string;
let acme: string;
let broken: string;
let liar: string;
let rfc8414: string;
/** An issuer whose documents answer 503 while `flakyDown`. */
let flaky: string;
let flakyDown = false;
/** Added to the issuer key cache's clock: past the keys' lifetime and grace. */
let keysOffset = 0;
const open: ScriptedTab[] = [];
let current: Ctx | undefined;

/** Serve an issuer's discovery document (`at`: the OpenID path or RFC 8414's). */
function issuer(
	path: string,
	at: "openid" | "rfc8414" = "openid",
	doc?: Json,
): string {
	const url = `${cimd.origin}${path}`;
	const body = doc ?? {
		issuer: url,
		jwks_uri: `${cimd.origin}/issuer-keys.json`,
	};
	cimd.serve(
		at === "openid"
			? `${path}/.well-known/openid-configuration`
			: `/.well-known/oauth-authorization-server${path}`,
		body,
	);
	return url;
}

beforeAll(async () => {
	fakes = await startFakeProviders();
	cimd = await startCimdServer();
	es = await signingKey("ES256", "e1");
	rs = await signingKey("RS256", "r1");
	ps = await signingKey("PS256", "p1");
	clientKey = await signingKey("ES256", "c1");
	cimd.serve("/issuer-keys.json", {
		keys: [es.publicJwk, rs.publicJwk, ps.publicJwk],
	});
	const clientJwks = cimd.serve("/client-keys.json", {
		keys: [clientKey.publicJwk],
	});
	for (const [path, name] of [
		["/confidential.json", "Claude"],
		["/other.json", "Other AI"],
	] as const) {
		cimd.serve(
			path,
			cimd.document(`${cimd.origin}${path}`, {
				client_name: name,
				token_endpoint_auth_method: "private_key_jwt",
				token_endpoint_auth_signing_alg: "ES256",
				jwks_uri: clientJwks,
				grant_types: ["authorization_code", "refresh_token", JWT_BEARER_GRANT],
			}),
		);
	}
	clientId = `${cimd.origin}/confidential.json`;
	otherClientId = `${cimd.origin}/other.json`;
	publicClientId = cimd.serve(
		"/public.json",
		cimd.document(`${cimd.origin}/public.json`),
	);
	org1 = issuer("/issuers/org1");
	org2 = issuer("/issuers/org2");
	acme = issuer("/acme");
	rfc8414 = issuer("/issuers/rfc8414", "rfc8414");
	broken = `${cimd.origin}/issuers/broken`;
	cimd.serve(
		"/issuers/broken/.well-known/openid-configuration",
		() => new Response("down", { status: 500 }),
	);
	liar = issuer("/issuers/liar", "openid", {
		issuer: `${cimd.origin}/issuers/org1`,
		jwks_uri: `${cimd.origin}/issuer-keys.json`,
	});
	for (let i = 0; i < 8; i++) issuer(`/issuers/o${i}`);
	flaky = `${cimd.origin}/issuers/flaky`;
	cimd.serve("/issuers/flaky/.well-known/openid-configuration", () =>
		flakyDown
			? new Response("down", { status: 503 })
			: Response.json({ issuer: flaky, jwks_uri: `${flaky}/keys.json` }),
	);
	cimd.serve("/issuers/flaky/keys.json", () =>
		flakyDown
			? new Response("down", { status: 503 })
			: Response.json({ keys: [es.publicJwk, rs.publicJwk] }),
	);
});
afterAll(async () => {
	await fakes.stop();
	await cimd.stop();
});
afterEach(async () => {
	for (const t of open.splice(0)) if (t.ws.readyState <= 1) t.close();
	await current?.relay.stop();
	current = undefined;
	Object.assign(fakes, defaultAccounts());
	flakyDown = false;
	keysOffset = 0;
});

interface Ctx {
	relay: Relay;
	store: TokenStore;
	logs: LogCapture;
	url: string;
	wsUrl: string;
	address: string;
}

/** A relay with sign-in; `user`: the test issuers as a user pattern. */
function start(options: CreateRelayOptions = {}, user = true): Ctx {
	const store = options.store ?? new MemoryTokenStore();
	const logs = new LogCapture();
	const relay = createTestRelay(
		{
			development: true,
			port: 0,
			host: "127.0.0.1",
			allowedOrigins: [CHROME],
			store,
			logger: logs.logger,
			signIn: {
				apps: [APP],
				providers: { google: fakes.clients.google },
			},
			hashKey: TEST_HASH_KEY,
			maxSessionsPerIp: 40,
			pageWaitMs: 0,
			...(user
				? {
						idJagUserIssuers: [
							{ pattern: `${cimd.origin}/issuers/*`, name: "Claude" },
						],
					}
				: {}),
			...options,
		},
		{
			signInEndpoints: fakes.endpoints,
			cimdUrls: testUrls(cimd.ca),
			issuerKeysNow: () => Date.now() + keysOffset,
			cimdIssuerHosts: [new URL(cimd.origin).host],
		},
	);
	current = {
		relay,
		store: store as TokenStore,
		logs,
		url: relay.url,
		wsUrl: `ws://127.0.0.1:${relay.port}/tab`,
		address: relay.addressFor(APP),
	};
	return current;
}

/** A scripted extension: answers tool calls, holds one tool's calls if asked. */
class Member {
	readonly requests: HttpRequestMessage[] = [];
	readonly tab: ScriptedTab;
	memberId = "";
	hold: string | undefined;
	held: (() => void)[] = [];
	#latest: GroupMessage | undefined;

	constructor(ctx: Ctx, capabilities: string[] = ["signin.v2"]) {
		this.tab = new ScriptedTab(ctx.wsUrl, {
			origin: CHROME,
			appId: APP,
			capabilities,
			onRequest: (msg, tab) => this.#answer(msg, tab),
		});
		open.push(this.tab);
	}

	async #answer(msg: HttpRequestMessage, tab: ScriptedTab): Promise<void> {
		this.requests.push(msg);
		const body = JSON.parse(msg.body) as {
			id: number;
			method: string;
			params?: { name?: string };
		};
		if (body.method === "tools/call" && body.params?.name === this.hold) {
			await new Promise<void>((resolve) => this.held.push(resolve));
		}
		tab.send({
			type: "http.response",
			id: msg.id,
			status: 200,
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: body.id,
				result:
					body.method === "tools/call"
						? { content: [{ type: "text", text: "done" }] }
						: { resultType: "complete", tools: [] },
			}),
		});
	}

	group(
		match: (g: GroupMessage) => boolean = () => true,
	): Promise<GroupMessage> {
		const received = this.tab.received;
		const groups = received.filter((m) => m.type === "group");
		for (const g of groups) received.splice(received.indexOf(g), 1);
		this.#latest = (groups.at(-1) as GroupMessage | undefined) ?? this.#latest;
		const latest = this.#latest;
		if (latest !== undefined && match(latest)) return Promise.resolve(latest);
		return this.tab
			.next("group", (m) => match(m as GroupMessage))
			.then((m) => {
				this.#latest = m as GroupMessage;
				return this.#latest;
			});
	}
}

/** Connect a member and sign it in with Google (the fakes' account). */
async function member(
	ctx: Ctx,
	capabilities: string[] = ["signin.v2"],
): Promise<Member> {
	const m = new Member(ctx, capabilities);
	await m.tab.connect();
	await signIn(m);
	return m;
}

/**
 * A member of the account's group of before e-mail groups (DEC-239): its
 * address has a legacy binding before it connects.
 */
async function legacyMember(ctx: Ctx, memberId: string): Promise<Member> {
	const m = new Member(ctx);
	const now = Date.now();
	await ctx.store.putBinding?.(
		{
			addressId: m.tab.addressId,
			group: legacyAccountKey("google", [
				fakes.endpoints.googleIssuer ?? "",
				defaultAccounts().google.sub,
			]),
			memberId,
			provider: "google",
			app: APP,
			label: "Old",
			createdAt: now,
			expiresAt: now + 3_600_000,
			legacy: true,
		},
		16,
		now,
	);
	const session = await m.tab.connect();
	expect(session.signIn).toMatchObject({ member: memberId, legacy: true });
	m.memberId = memberId;
	await m.group((g) => g.legacy === true);
	return m;
}

/** Sign a connected member in with Google (the fakes' account). */
async function signIn(m: Member): Promise<void> {
	m.tab.send({
		type: "signin.start",
		provider: "google",
		redirectUrl: CHROME_REDIRECT,
		label: "Chrome",
	});
	const { url } = (await m.tab.next("signin.url")) as { url: string };
	const cookies = new Map<string, string>();
	const get = async (target: string) => {
		const cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
		const res = await fetch(target, {
			redirect: "manual",
			headers: cookie === "" ? {} : { cookie },
		});
		for (const line of res.headers.getSetCookie()) {
			const [k, v] = (line.split(";")[0] ?? "").split("=");
			if (k !== undefined && v !== undefined) cookies.set(k, v);
		}
		return res.headers.get("location") ?? "";
	};
	const back = await get(await get(await get(url)));
	m.tab.send({
		type: "signin.complete",
		code: new URL(back).searchParams.get("signin") ?? "",
	});
	const done = (await m.tab.next("signin.done")) as { member: string };
	m.memberId = done.member;
	await m.group((g) => g.members.some((x) => x.id === m.memberId && x.online));
}

/** Add a trust from a member and wait for the group to show it. */
async function trust(m: Member, iss: string): Promise<GroupMessage> {
	m.tab.send({ type: "trust.add", issuer: iss });
	return m.group(
		(g) => g.autoConnect?.trusts.some((t) => t.issuer === iss) === true,
	);
}

/** A signed identity assertion; `undefined` in claims or header drops one. */
async function idJag(
	ctx: Ctx,
	claims: Json = {},
	header: Json = {},
	key: SigningKey = es,
): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	const payload: Json = {
		iss: org1,
		sub: "opaque-subject",
		aud: [ctx.url],
		client_id: clientId,
		email: ALICE,
		resource: `${ctx.url}/s/${APP}/mcp`,
		scope: "tools",
		jti: crypto.randomUUID(),
		iat: now,
		nbf: now - 15,
		exp: now + 45,
		...claims,
	};
	for (const [k, v] of Object.entries(payload)) {
		if (v === undefined) delete payload[k];
	}
	const h: Json = { typ: "oauth-id-jag+jwt", ...header };
	for (const [k, v] of Object.entries(h)) if (v === undefined) delete h[k];
	return signJwt(key, payload, h);
}

/** Claude's client assertion: typ client-authentication+jwt, aud the issuer as a string. */
async function clientAssertion(ctx: Ctx, id = clientId): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	return signJwt(
		clientKey,
		{
			iss: id,
			sub: id,
			aud: ctx.url,
			jti: crypto.randomUUID(),
			iat: now,
			nbf: now,
			exp: now + 150,
		},
		{ typ: "client-authentication+jwt" },
	);
}

/** The token request Claude sends; `undefined` drops a field. */
async function exchange(
	ctx: Ctx,
	assertion: string,
	fields: Record<string, string | undefined> = {},
): Promise<{ status: number; body: Json }> {
	const id = fields["client_id"] ?? clientId;
	const res = await postForm(`${ctx.url}/token`, {
		grant_type: JWT_BEARER_GRANT,
		assertion,
		client_id: id,
		client_assertion_type: CLIENT_ASSERTION_TYPE,
		client_assertion: await clientAssertion(ctx, id),
		resource: `${ctx.url}/s/${APP}/mcp`,
		scope: "tools",
		...fields,
	});
	return { status: res.status, body: (await res.json()) as Json };
}

async function refused(
	ctx: Ctx,
	assertion: string,
	fields: Record<string, string | undefined> = {},
): Promise<{ status: number; error: unknown; description: unknown }> {
	const { status, body } = await exchange(ctx, assertion, fields);
	return {
		status,
		error: body["error"],
		description: body["error_description"],
	};
}

function reasons(ctx: Ctx): unknown[] {
	return ctx.logs.events("oauth.id_jag_refused").map((e) => e["reason"]);
}

async function call(ctx: Ctx, token: string, id = 1): Promise<Response> {
	return mcpPost(
		ctx.address,
		rpc(id, "tools/call", { name: "page_info", arguments: {} }),
		{ token },
	);
}

const INVALID = { status: 400, error: "invalid_grant" };
const DENIED = {
	status: 400,
	error: "access_denied",
	description: NO_GROUP_TEXT,
};

describe("without an auto-connect setting", () => {
	test("the metadata and the token endpoint answer as before: no jwt-bearer, no profile", async () => {
		const ctx = start({}, false);
		const meta = (await (
			await fetch(`${ctx.url}/.well-known/oauth-authorization-server`)
		).json()) as Json;
		expect(meta["grant_types_supported"]).toEqual([
			"authorization_code",
			"refresh_token",
		]);
		expect(meta).not.toHaveProperty("authorization_grant_profiles_supported");
		const res = await postForm(`${ctx.url}/token`, {
			grant_type: JWT_BEARER_GRANT,
			assertion: "x.y.z",
			client_id: publicClientId,
		});
		expect(res.status).toBe(400);
		expect(await res.json()).toEqual({
			error: "unsupported_grant_type",
			error_description:
				"only authorization_code and refresh_token are supported",
		});
		// `assertion` sent twice is not looked at either.
		const twice = await fetch(`${ctx.url}/token`, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: `grant_type=${encodeURIComponent(JWT_BEARER_GRANT)}&assertion=a&assertion=b&client_id=${encodeURIComponent(publicClientId)}`,
		});
		expect(((await twice.json()) as Json)["error"]).toBe(
			"unsupported_grant_type",
		);
		// The session offers nothing.
		const m = await member(ctx);
		expect(m.tab.session?.signIn).not.toHaveProperty("autoConnect");
		expect((await m.group()).autoConnect).toBeUndefined();
	});
});

describe("the grant", () => {
	test("metadata names the grant and the profile, never an issuer", async () => {
		const ctx = start({
			idJagIssuers: [{ issuer: acme, name: "Acme", domains: ["acme.example"] }],
		});
		const res = await fetch(
			`${ctx.url}/.well-known/oauth-authorization-server`,
		);
		const text = await res.text();
		const meta = JSON.parse(text) as Json;
		expect(meta["grant_types_supported"]).toEqual([
			"authorization_code",
			"refresh_token",
			JWT_BEARER_GRANT,
		]);
		expect(meta["authorization_grant_profiles_supported"]).toEqual([
			"urn:ietf:params:oauth:grant-profile:id-jag",
		]);
		expect(meta["token_endpoint_auth_methods_supported"]).toContain(
			"private_key_jwt",
		);
		expect(text).not.toContain("issuers");
		expect(text).not.toContain("acme");
	});

	test("an assertion of a trusted issuer for a fresh group: a one-hour access token without refresh token, whose calls reach the group", async () => {
		const ctx = start();
		const m = await member(ctx);
		expect(m.tab.session?.signIn?.autoConnect).toEqual({
			operator: [],
			user: [{ name: "Claude", example: `${cimd.origin}/issuers/…` }],
		});
		const g = await trust(m, org1);
		expect(g.autoConnect).toMatchObject({
			fresh: true,
			maxTrusts: 8,
			trusts: [{ issuer: org1, name: "Claude", addedBy: m.memberId }],
		});
		const { status, body } = await exchange(ctx, await idJag(ctx));
		expect(status).toBe(200);
		expect(Object.keys(body).sort()).toEqual([
			"access_token",
			"expires_in",
			"scope",
			"token_type",
		]);
		expect(body).toMatchObject({
			token_type: "Bearer",
			expires_in: 3600,
			scope: "tools",
		});
		const res = await call(ctx, String(body["access_token"]));
		expect(res.status).toBe(200);
		expect(m.requests).toHaveLength(1);
		expect(m.requests[0]?.grant.clientId).toBe(clientId);
		// The members see the grant as auto-connect from the organisation.
		const shown = await m.group((x) => x.grants.length === 1);
		expect(shown.grants[0]).toMatchObject({
			client: { id: clientId, name: "Claude" },
			autoConnect: { issuer: org1, name: "Claude" },
		});
		// The next token (an RS256 assertion) joins the same grant.
		const again = await exchange(ctx, await idJag(ctx, {}, {}, rs));
		expect(again.status).toBe(200);
		const grants = await ctx.store.listGrants(
			groupAddress(testGroupKey(ALICE)),
			Date.now(),
		);
		expect(grants).toHaveLength(1);
		expect(grants[0]?.issuer).toBe(org1);
		const granted = ctx.logs.events("oauth.id_jag_granted");
		expect(granted).toHaveLength(2);
		expect(granted[0]).toMatchObject({ app: APP, newGrant: true });
		expect(granted[1]).toMatchObject({ newGrant: false });
		// Neither the address nor the subject is logged anywhere.
		const all = ctx.logs.lines.join("\n");
		expect(all).not.toContain(ALICE);
		expect(all).not.toContain("opaque-subject");
		expect(all).not.toContain("/issuers/org1");
	});

	test("the name a user gave it waits for its next token (grant.names)", async () => {
		const ctx = start();
		const m = await member(ctx, ["signin.v2", "grant.names"]);
		await trust(m, org1);
		expect((await exchange(ctx, await idJag(ctx))).status).toBe(200);
		const { grants } = await m.group((g) => g.grants.length === 1);
		m.tab.send({
			type: "group.grant.rename",
			grantId: grants[0]?.grantId,
			label: "Work",
		});
		await m.group((g) => g.grants[0]?.label === "Work");
		// Its only token ran out two hours later, and the sweep dropped it.
		await ctx.store.deleteExpired(Date.now() + 7_200_000);
		const address = groupAddress(testGroupKey(ALICE));
		expect(await ctx.store.listGrants(address, Date.now())).toEqual([]);
		expect((await exchange(ctx, await idJag(ctx))).status).toBe(200);
		expect(await ctx.store.listGrants(address, Date.now())).toMatchObject([
			{ grantId: grants[0]?.grantId, label: "Work" },
		]);
	});

	test("a signin.v1 member sees the grant without autoConnect, and gets no trust messages", async () => {
		const ctx = start();
		const v2 = await member(ctx);
		const v1 = await member(ctx, ["signin.v1"]);
		expect(v1.tab.session?.signIn).not.toHaveProperty("autoConnect");
		await trust(v2, org1);
		expect((await exchange(ctx, await idJag(ctx))).status).toBe(200);
		const g = await v1.group((x) => x.grants.length === 1);
		expect(g.grants[0]).not.toHaveProperty("autoConnect");
		expect(g.autoConnect).toBeUndefined();
		v1.tab.send({ type: "trust.add", issuer: org1, id: "t1" });
		expect(await v1.tab.next("error")).toMatchObject({
			code: "unknown_type",
			id: "t1",
		});
	});

	test("the resource claim and parameter: a trailing slash and the scheme's case ignored; the parameter may be left out", async () => {
		const ctx = start();
		await trust(await member(ctx), org1);
		const loud = `${ctx.url.replace("http://", "HTTP://")}/s/${APP}/mcp/`;
		expect(
			(await exchange(ctx, await idJag(ctx, { resource: [loud] }))).status,
		).toBe(200);
		expect(
			(
				await exchange(ctx, await idJag(ctx), {
					resource: undefined,
					scope: undefined,
				})
			).status,
		).toBe(200);
	});

	test("an issuer found through RFC 8414's metadata path", async () => {
		const ctx = start();
		await trust(await member(ctx), rfc8414);
		expect(
			(await exchange(ctx, await idJag(ctx, { iss: rfc8414 }))).status,
		).toBe(200);
	});
});

describe("refusals", () => {
	test("no client authentication, or a public client: invalid_client", async () => {
		const ctx = start();
		await trust(await member(ctx), org1);
		const assertion = await idJag(ctx);
		const res = await postForm(`${ctx.url}/token`, {
			grant_type: JWT_BEARER_GRANT,
			assertion,
			client_id: clientId,
		});
		expect(res.status).toBe(401);
		expect(((await res.json()) as Json)["error"]).toBe("invalid_client");
		const pub = await postForm(`${ctx.url}/token`, {
			grant_type: JWT_BEARER_GRANT,
			assertion: await idJag(ctx, { client_id: publicClientId }),
			client_id: publicClientId,
		});
		expect(pub.status).toBe(401);
		expect(((await pub.json()) as Json)["error"]).toBe("invalid_client");
		expect(reasons(ctx)).toEqual(["no_client_auth", "no_client_auth"]);
		// No assertion at all.
		expect(await refused(ctx, "", { assertion: undefined })).toMatchObject({
			status: 400,
			error: "invalid_request",
		});
	});

	test("the header: typ, alg (only ES256 and RS256), a malformed token", async () => {
		const ctx = start();
		await trust(await member(ctx), org1);
		for (const header of [{ typ: "JWT" }, { typ: undefined }]) {
			expect(await refused(ctx, await idJag(ctx, {}, header))).toMatchObject(
				INVALID,
			);
		}
		// typ is compared case-insensitively.
		expect(
			(await exchange(ctx, await idJag(ctx, {}, { typ: "OAuth-ID-JAG+JWT" })))
				.status,
		).toBe(200);
		expect(await refused(ctx, await idJag(ctx, {}, {}, ps))).toMatchObject(
			INVALID,
		);
		const parts = (await idJag(ctx)).split(".");
		const none = `${btoa(JSON.stringify({ alg: "none", typ: "oauth-id-jag+jwt" })).replace(/=+$/, "")}.${parts[1]}.`;
		expect(await refused(ctx, none)).toMatchObject(INVALID);
		expect(await refused(ctx, "not-a-jwt")).toMatchObject(INVALID);
		expect(reasons(ctx)).toEqual(["typ", "typ", "alg", "alg", "malformed"]);
	});

	test("the claims: aud, client_id, sub, email, exp, iat, nbf, lifetime, jti", async () => {
		const ctx = start();
		await trust(await member(ctx), org1);
		const now = Math.floor(Date.now() / 1000);
		const cases: [Json, string][] = [
			[{ aud: `${ctx.url}/token` }, "aud"],
			[{ aud: [ctx.url, "https://other.example"] }, "aud"],
			[{ client_id: otherClientId }, "client_id"],
			[{ sub: undefined }, "sub"],
			[{ exp: now - 120, iat: now - 160, nbf: undefined }, "expired"],
			[{ iat: now + 120, exp: now + 160, nbf: undefined }, "iat"],
			[{ nbf: now + 120 }, "nbf"],
			[{ exp: now + 11 * 60 }, "lifetime"],
			[{ jti: undefined }, "jti"],
			[{ jti: "x".repeat(257) }, "jti"],
		];
		for (const [claims] of cases) {
			expect(await refused(ctx, await idJag(ctx, claims))).toMatchObject(
				INVALID,
			);
		}
		expect(reasons(ctx)).toEqual(cases.map(([, r]) => r));
		// Within the skew: an exp 30 s past and an iat 30 s ahead pass.
		expect(
			(await exchange(ctx, await idJag(ctx, { exp: now - 30, iat: now - 60 })))
				.status,
		).toBe(200);
		expect(
			(await exchange(ctx, await idJag(ctx, { iat: now + 30, exp: now + 75 })))
				.status,
		).toBe(200);
	});

	test("an assertion presented a second time", async () => {
		const ctx = start();
		await trust(await member(ctx), org1);
		const assertion = await idJag(ctx);
		expect((await exchange(ctx, assertion)).status).toBe(200);
		expect(await refused(ctx, assertion)).toMatchObject(INVALID);
		expect(reasons(ctx)).toEqual(["replayed"]);
	});

	test("resource: none in the assertion, one not the relay's, a parameter the claim does not name; a scope without tools", async () => {
		const ctx = start();
		await trust(await member(ctx), org1);
		expect(
			await refused(ctx, await idJag(ctx, { resource: undefined })),
		).toMatchObject(INVALID);
		expect(
			await refused(ctx, await idJag(ctx, { resource: ctx.url })),
		).toMatchObject(INVALID);
		expect(
			await refused(
				ctx,
				await idJag(ctx, {
					resource: [`${ctx.url}/s/${APP}/mcp`, "https://other.example/mcp"],
				}),
			),
		).toMatchObject(INVALID);
		expect(
			await refused(
				ctx,
				await idJag(ctx, { resource: `${ctx.url}/s/other/mcp` }),
			),
		).toMatchObject(INVALID);
		expect(
			await refused(ctx, await idJag(ctx), {
				resource: "https://other.example/mcp",
			}),
		).toMatchObject({ status: 400, error: "invalid_target" });
		expect(
			await refused(ctx, await idJag(ctx), { scope: "admin" }),
		).toMatchObject({ status: 400, error: "invalid_scope" });
		expect(reasons(ctx)).toEqual([
			"no_resource",
			"resource",
			"resource",
			"resource",
			"resource_parameter",
			"scope",
		]);
	});

	test("an issuer differing only in its path, or no group's, is refused before any of its documents is fetched", async () => {
		const ctx = start();
		await trust(await member(ctx), org1);
		const before = cimd.hits.get(
			"/issuers/org2/.well-known/openid-configuration",
		);
		const forged = await idJag(ctx, { iss: org2 });
		const r = await refused(ctx, forged);
		expect(r).toMatchObject(INVALID);
		// The same answer as a bad signature: it does not tell whether a group trusts the issuer.
		const bad = (await idJag(ctx)).replace(/\.[^.]+$/, ".AAAA");
		expect(await refused(ctx, bad)).toEqual(r);
		// Another address, whose group trusts nothing.
		expect(
			await refused(ctx, await idJag(ctx, { email: "bob@gmail.example" })),
		).toEqual(r);
		// An issuer no setting allows.
		expect(
			await refused(ctx, await idJag(ctx, { iss: "https://idp.example/x" })),
		).toEqual(r);
		expect(
			cimd.hits.get("/issuers/org2/.well-known/openid-configuration"),
		).toBe(before);
		expect(reasons(ctx)).toEqual([
			"issuer_not_trusted",
			"signature",
			"issuer_not_trusted",
			"issuer_not_allowed",
		]);
	});

	test("an issuer the settings no longer allow, though a group trusts it", async () => {
		const store = new MemoryTokenStore();
		const first = start({ store });
		const m = await member(first);
		await trust(m, org1);
		m.tab.close();
		await first.relay.stop();
		const ctx = start({
			store,
			idJagUserIssuers: [
				{ pattern: `${cimd.origin}/issuers/org2`, name: "Claude" },
			],
		});
		expect(await store.getTrust?.(testGroupKey(ALICE), org1)).toBeDefined();
		expect(await refused(ctx, await idJag(ctx))).toMatchObject(INVALID);
		expect(reasons(ctx)).toEqual(["issuer_not_allowed"]);
	});

	test("a group whose latest sign-in is older than 30 days: access_denied, until a member signs in again", async () => {
		const ctx = start();
		const m = await member(ctx);
		await trust(m, org1);
		const store = ctx.store;
		const b = await store.getBinding?.(m.tab.addressId, Date.now());
		if (b === undefined) throw new Error("no binding");
		await store.putBinding?.(
			{ ...b, createdAt: Date.now() - 31 * 86_400_000 },
			16,
			Date.now(),
		);
		expect(await refused(ctx, await idJag(ctx))).toEqual(DENIED);
		expect(reasons(ctx)).toEqual(["not_fresh"]);
		await store.putBinding?.(b, 16, Date.now());
		expect((await exchange(ctx, await idJag(ctx))).status).toBe(200);
	});

	test("the keys of a trusted issuer cannot be loaded any more: a user's issuer answers as an untrusted one; an operator's 503", async () => {
		const ctx = start({
			idJagIssuers: [
				{ issuer: flaky, name: "Flaky", domains: ["gmail.example"] },
			],
		});
		const m = await member(ctx);
		await trust(m, org1);
		await trust(m, flaky);
		expect((await exchange(ctx, await idJag(ctx, { iss: flaky }))).status).toBe(
			200,
		);
		// Two hours on: past the keys' lifetime and grace; the issuer is down.
		flakyDown = true;
		keysOffset = 2 * 3_600_000;
		const r = await refused(ctx, await idJag(ctx, { iss: flaky }));
		expect(r).toMatchObject({ status: 503, error: "temporarily_unavailable" });
		expect(reasons(ctx)).toEqual(["keys_unavailable"]);
		expect(ctx.logs.events("oauth.id_jag_keys_unavailable")).toHaveLength(1);
	});
});

describe("what a refusal tells (review of #279)", () => {
	test("an unknown key id, twice, of a trusted issuer is answered as for an untrusted one, and both are charged to the network", async () => {
		const ctx = start();
		await trust(await member(ctx), org1);
		const stranger = await signingKey("ES256", "unknown");
		const answers: { status: number; body: Json }[] = [];
		for (const email of [
			ALICE,
			"bob@gmail.example",
			ALICE,
			"bob@gmail.example",
		]) {
			answers.push(
				await exchange(ctx, await idJag(ctx, { email }, {}, stranger)),
			);
		}
		for (const a of answers) expect(a).toEqual(answers[1] as never);
		expect(answers[0]).toMatchObject({
			status: 400,
			body: { error: "invalid_grant", error_description: NOT_ACCEPTED_TEXT },
		});
		// The causes are in the log only.
		expect(reasons(ctx)).toEqual([
			"keys_unavailable",
			"issuer_not_trusted",
			"keys_unavailable",
			"issuer_not_trusted",
		]);
		// Charged: 30 failures per network, then 429 before any check.
		for (let i = 0; i < 26; i++) {
			await exchange(ctx, await idJag(ctx, {}, {}, stranger));
		}
		expect((await exchange(ctx, await idJag(ctx))).status).toBe(429);
	});
});

describe("issuers' keys (review of #279)", () => {
	test("trust.add fetches the issuer's discovery document and keys first: a wrong URL is not_found, one that is down unavailable; the keys stay cached for its assertions", async () => {
		const ctx = start();
		const m = await member(ctx);
		const cases: [string, string][] = [
			[`${cimd.origin}/issuers/missing`, "not_found"],
			[liar, "not_found"],
			[broken, "unavailable"],
		];
		for (const [iss, reason] of cases) {
			m.tab.send({ type: "trust.add", issuer: iss });
			expect(await m.tab.next("trust.failed")).toMatchObject({
				issuer: iss,
				reason,
			});
		}
		expect(await ctx.store.listTrusts?.(testGroupKey(ALICE))).toEqual([]);
		const hits = () =>
			cimd.hits.get("/issuers/flaky/.well-known/openid-configuration") ?? 0;
		const before = hits();
		await trust(m, flaky);
		expect(hits()).toBe(before + 1);
		expect((await exchange(ctx, await idJag(ctx, { iss: flaky }))).status).toBe(
			200,
		);
		expect(hits()).toBe(before + 1);
		// A broken issuer asked again at once is answered from its wait.
		const down =
			cimd.hits.get("/issuers/broken/.well-known/openid-configuration") ?? 0;
		m.tab.send({ type: "trust.add", issuer: broken });
		expect(await m.tab.next("trust.failed")).toMatchObject({
			reason: "unavailable",
		});
		expect(
			cimd.hits.get("/issuers/broken/.well-known/openid-configuration") ?? 0,
		).toBe(down);
	});

	test("a group adds at most 10 issuers at once, then one a minute", async () => {
		const ctx = start();
		const m = await member(ctx);
		for (let i = 0; i < 10; i++) {
			m.tab.send({
				type: "trust.add",
				issuer: `${cimd.origin}/issuers/nx${i}`,
			});
			expect(await m.tab.next("trust.failed")).toMatchObject({
				reason: "not_found",
			});
		}
		const before = cimd.hits.get(
			"/issuers/o0/.well-known/openid-configuration",
		);
		m.tab.send({ type: "trust.add", issuer: `${cimd.origin}/issuers/o0` });
		expect(await m.tab.next("trust.failed")).toMatchObject({
			reason: "rate_limited",
		});
		expect(cimd.hits.get("/issuers/o0/.well-known/openid-configuration")).toBe(
			before,
		);
	});
});

describe("a client's /revoke (review of #279)", () => {
	test("ends the grant's tokens; the next assertion gets a token of a new grant", async () => {
		const ctx = start();
		const m = await member(ctx);
		await trust(m, org1);
		const first = String(
			(await exchange(ctx, await idJag(ctx))).body["access_token"],
		);
		const g1 = await m.group((x) => x.grants.length === 1);
		const res = await postForm(`${ctx.url}/revoke`, {
			token: first,
			client_id: clientId,
			client_assertion_type: CLIENT_ASSERTION_TYPE,
			client_assertion: await clientAssertion(ctx),
		});
		expect(res.status).toBe(200);
		expect((await call(ctx, first)).status).toBe(401);
		await m.group((x) => x.grants.length === 0);
		const next = await exchange(ctx, await idJag(ctx));
		expect(next.status).toBe(200);
		expect((await call(ctx, String(next.body["access_token"]))).status).toBe(
			200,
		);
		const g2 = await m.group((x) => x.grants.length === 1);
		expect(g2.grants[0]?.grantId).not.toBe(g1.grants[0]?.grantId);
		expect(g2.grants[0]?.autoConnect).toEqual({ issuer: org1, name: "Claude" });
		// The trust is untouched: the user's control.
		expect(await ctx.store.listTrusts?.(testGroupKey(ALICE))).toHaveLength(1);
	});
});

describe("operator issuers", () => {
	test("offered with its name; the user allows it; only addresses of its domains", async () => {
		fakes.google = { ...fakes.google, email: "carol@acme.example" };
		const ctx = start(
			{
				idJagIssuers: [
					{
						issuer: acme,
						name: "Acme's Claude",
						domains: ["acme.example"],
						clients: [clientId],
					},
				],
			},
			false,
		);
		const m = await member(ctx);
		expect(m.tab.session?.signIn?.autoConnect).toEqual({
			operator: [{ issuer: acme, name: "Acme's Claude" }],
			user: [],
		});
		const claims = { iss: acme, email: "carol@acme.example" };
		// Offered is not allowed: no trust yet.
		expect(await refused(ctx, await idJag(ctx, claims))).toEqual(DENIED);
		await trust(m, acme);
		expect((await exchange(ctx, await idJag(ctx, claims))).status).toBe(200);
		// A client the setting does not name.
		expect(
			await refused(
				ctx,
				await idJag(ctx, { ...claims, client_id: otherClientId }),
				{
					client_id: otherClientId,
				},
			),
		).toMatchObject(INVALID);
		expect(reasons(ctx)).toEqual(["no_trust", "client_not_allowed"]);
	});

	test("an address outside its domains is refused, even for a group that trusts it", async () => {
		const ctx = start(
			{
				idJagIssuers: [
					{ issuer: acme, name: "Acme", domains: ["acme.example"] },
				],
			},
			false,
		);
		await trust(await member(ctx), acme);
		expect(await refused(ctx, await idJag(ctx, { iss: acme }))).toEqual(DENIED);
		expect(reasons(ctx)).toEqual(["domain"]);
	});
});

describe("stopping auto-connect", () => {
	test("trust.remove ends the trust's tokens at once, a call in flight with -31009; the next assertion is refused; adding it again works", async () => {
		const ctx = start();
		const m = await member(ctx);
		await trust(m, org1);
		const first = await exchange(ctx, await idJag(ctx));
		const token = String(first.body["access_token"]);
		await m.group((g) => g.grants.length === 1);
		m.hold = "page_info";
		const inFlight = call(ctx, token, 9);
		await waitFor(
			() => m.requests.length === 1,
			"the call to reach the member",
		);
		m.tab.send({ type: "trust.remove", issuer: org1 });
		const g = await m.group(
			(x) => x.grants.length === 0 && x.autoConnect?.trusts.length === 0,
		);
		expect(g.autoConnect?.trusts).toEqual([]);
		const ended = await inFlight;
		expect(ended.status).toBe(401);
		expect(
			(((await ended.json()) as Json)["error"] as { code: number }).code,
		).toBe(-31009);
		m.hold = undefined;
		for (const release of m.held.splice(0)) release();
		expect((await call(ctx, token)).status).toBe(401);
		expect(await refused(ctx, await idJag(ctx))).toMatchObject(INVALID);
		// Again: a new grant, which the old one's tombstone does not refuse.
		await trust(m, org1);
		const again = await exchange(ctx, await idJag(ctx));
		expect(again.status).toBe(200);
		expect((await call(ctx, String(again.body["access_token"]))).status).toBe(
			200,
		);
		m.tab.send({ type: "trust.remove", issuer: org1 });
		await m.group((x) => x.autoConnect?.trusts.length === 0);
		m.tab.send({ type: "trust.remove", issuer: org1 });
		expect(await m.tab.next("error")).toMatchObject({
			code: "unknown_id",
			for: "trust.remove",
			issuer: org1,
		});
	});

	test("group.grant.revoke of an auto-connect grant stops auto-connect from its issuer", async () => {
		const ctx = start();
		const m = await member(ctx);
		await trust(m, org1);
		const token = String(
			(await exchange(ctx, await idJag(ctx))).body["access_token"],
		);
		const g = await m.group((x) => x.grants.length === 1);
		m.tab.send({ type: "group.grant.revoke", grantId: g.grants[0]?.grantId });
		await m.group(
			(x) => x.grants.length === 0 && x.autoConnect?.trusts.length === 0,
		);
		expect((await call(ctx, token)).status).toBe(401);
		expect(await ctx.store.listTrusts?.(testGroupKey(ALICE))).toEqual([]);
	});

	test("the last member signing out ends the group's trusts and their tokens", async () => {
		const ctx = start();
		const m = await member(ctx);
		await trust(m, org1);
		const token = String(
			(await exchange(ctx, await idJag(ctx))).body["access_token"],
		);
		m.tab.send({ type: "signin.out" });
		await m.tab.next("signin.ended");
		// Ended before `signin.ended` is sent.
		expect(await ctx.store.listTrusts?.(testGroupKey(ALICE))).toEqual([]);
		expect((await call(ctx, token)).status).toBe(401);
	});
});

describe("sign-ins of before e-mail groups (DEC-239)", () => {
	test("a browser still in its account's group of before: its group has no autoConnect, trust.add says sign in again, trust.remove knows no trust, and no assertion maps to that group", async () => {
		const ctx = start();
		const m = await legacyMember(ctx, "m_old");
		// The relay's offer, as to a browser not signed in.
		const session = m.tab.session as SessionMessage;
		expect(session.signIn?.autoConnect?.user).toHaveLength(1);
		const g = await m.group();
		expect(g.legacy).toBe(true);
		expect(g.autoConnect).toBeUndefined();
		m.tab.send({ type: "trust.add", issuer: org1 });
		expect(await m.tab.next("trust.failed")).toMatchObject({
			issuer: org1,
			reason: "legacy",
		});
		m.tab.send({ type: "trust.remove", issuer: org1 });
		expect(await m.tab.next("error")).toMatchObject({
			code: "unknown_id",
			for: "trust.remove",
			issuer: org1,
		});
		expect(await ctx.store.listTrusts?.(testGroupKey(ALICE))).toEqual([]);
		expect(await refused(ctx, await idJag(ctx))).toMatchObject(INVALID);
		expect(reasons(ctx)).toEqual(["issuer_not_trusted"]);
	});

	test("joining an address's group that trusts an issuer: its auto-connect token keeps working, the browsers of before see the trust, and the next assertion is answered", async () => {
		const ctx = start();
		const a = await member(ctx);
		await trust(a, org1);
		const first = await exchange(ctx, await idJag(ctx));
		expect(first.status).toBe(200);
		const token = String(first.body["access_token"]);
		await a.group((g) => g.grants.length === 1);
		const old = await legacyMember(ctx, "m_old");
		await signIn(old);
		expect(old.memberId).toBe("m_old");
		const g = await old.group(
			(x) =>
				x.legacy === undefined &&
				x.autoConnect?.trusts.some((t) => t.issuer === org1) === true,
		);
		expect(g.self).toBe("m_old");
		expect(g.members.map((x) => x.id).sort()).toEqual(
			[a.memberId, "m_old"].sort(),
		);
		expect(g.grants).toHaveLength(1);
		await a.group((x) => x.members.length === 2);
		expect((await call(ctx, token)).status).toBe(200);
		const next = await exchange(ctx, await idJag(ctx));
		expect(next.status).toBe(200);
		expect((await call(ctx, String(next.body["access_token"]))).status).toBe(
			200,
		);
		// The browser of before may now stop it.
		old.tab.send({ type: "trust.remove", issuer: org1 });
		await a.group((x) => x.autoConnect?.trusts.length === 0);
		expect((await call(ctx, token)).status).toBe(401);
	});
});

describe("trust.add", () => {
	test("refused: an issuer no setting allows, a ninth, a browser not signed in; adding one twice changes nothing", async () => {
		const ctx = start();
		const m = await member(ctx);
		m.tab.send({ type: "trust.add", issuer: "https://idp.example/issuers/x" });
		expect(await m.tab.next("trust.failed")).toMatchObject({
			issuer: "https://idp.example/issuers/x",
			reason: "not_allowed",
		});
		// The pattern's * is one segment, not two.
		m.tab.send({ type: "trust.add", issuer: `${cimd.origin}/issuers/a/b` });
		expect(await m.tab.next("trust.failed")).toMatchObject({
			reason: "not_allowed",
		});
		for (let i = 0; i < 8; i++) await trust(m, `${cimd.origin}/issuers/o${i}`);
		const before = await ctx.store.getTrust?.(
			testGroupKey(ALICE),
			`${cimd.origin}/issuers/o0`,
		);
		m.tab.send({ type: "trust.add", issuer: `${cimd.origin}/issuers/o0` });
		await m.group();
		expect(
			await ctx.store.getTrust?.(
				testGroupKey(ALICE),
				`${cimd.origin}/issuers/o0`,
			),
		).toEqual(before);
		m.tab.send({ type: "trust.add", issuer: `${cimd.origin}/issuers/o9` });
		expect(await m.tab.next("trust.failed")).toMatchObject({ reason: "full" });
		const stranger = new Member(ctx);
		await stranger.tab.connect();
		const session = stranger.tab.session as SessionMessage;
		expect(session.signIn?.autoConnect?.user).toHaveLength(1);
		stranger.tab.send({ type: "trust.add", issuer: org1 });
		expect(await stranger.tab.next("error")).toMatchObject({
			code: "unknown_id",
			for: "trust.add",
			issuer: org1,
		});
		expect(ctx.logs.lines.join("\n")).not.toContain(ALICE);
	});

	test("a relay whose store has no trusts refuses to start with an auto-connect setting", () => {
		const store = new MemoryTokenStore() as unknown as Record<string, unknown>;
		const plain: Record<string, unknown> = {};
		for (const name of [
			"put",
			"get",
			"markUsed",
			"revoke",
			"listGrants",
			"deleteExpired",
			"putBinding",
			"getBinding",
			"listBindings",
			"renameBinding",
			"deleteBinding",
		]) {
			plain[name] = (store[name] as (...a: unknown[]) => unknown).bind(store);
		}
		expect(() => start({ store: plain as unknown as TokenStore })).toThrow(
			/needs a token store with trusts/,
		);
	});
});
