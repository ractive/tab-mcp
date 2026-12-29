/**
 * Group grants (DEC-232, iteration 53): an AI app connected to every browser
 * signed in with one account. The relay chooses the member for each request
 * (a `tab` argument's, the pin's, or the one whose window had the focus
 * last), joins `list_tabs`, and names the member in every result. The
 * members are scripted extensions that answer tunnelled requests the way
 * the tab-mcp browser extension does.
 */
import { Database } from "bun:sqlite";
import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	test,
} from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	addressIdFromSecret,
	groupAddress,
	newSecret,
} from "../src/address.ts";
import type {
	GroupMessage,
	HttpRequestMessage,
	RelayMessage,
} from "../src/protocol.ts";
import {
	type CreateRelayOptions,
	createTestRelay,
	type Relay,
	type RelayTestHooks,
} from "../src/relay.ts";
import { legacyAccountKey } from "../src/signin/providers.ts";
import { ANSWERED_BY_META, editResponse } from "../src/signin/route.ts";
import { MemoryTokenStore } from "../src/store/memory.ts";
import { SqliteTokenStore } from "../src/store/sqlite.ts";
import { issueAccessToken } from "../src/test-token.ts";
import {
	LogCapture,
	mcpPost,
	ORIGIN,
	rpc,
	ScriptedTab,
	waitFor,
} from "./helpers.ts";
import {
	authorizeUrl,
	type CimdServer,
	pkce,
	postForm,
	startCimdServer,
	TestBrowser,
	testUrls,
} from "./oauth-helpers.ts";
import {
	defaultAccounts,
	type FakeProviders,
	startFakeProviders,
	TEST_HASH_KEY,
	testGroupKey,
} from "./signin-fixture.ts";

const CHROME_ID = "abcdefghijklmnopabcdefghijklmnop";
const CHROME = `chrome-extension://${CHROME_ID}`;
const CHROME_REDIRECT = `${CHROME}/signin.html`;
const APP = "tab-mcp-extension";
const REDIRECT = "http://127.0.0.1:4567/callback";

let fakes: FakeProviders;
let cimd: CimdServer;
let clientId: string;
let current: Ctx | undefined;
const open: ScriptedTab[] = [];

beforeAll(async () => {
	fakes = await startFakeProviders();
	cimd = await startCimdServer();
	clientId = cimd.serve(
		"/client.json",
		cimd.document(`${cimd.origin}/client.json`),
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
	fakes.deny = undefined;
	fakes.denyDescription = undefined;
	fakes.tokenError = undefined;
});

/** A memory store whose group grants can fail to list, as a store that is down. */
class FlakyStore extends MemoryTokenStore {
	failGroupGrants = false;
	/** One address whose grants cannot be listed. */
	failGrantsOf: string | undefined;
	failGetBinding = false;
	failListBindings = false;
	override async listBindings(
		group: string,
		now: number,
	): ReturnType<MemoryTokenStore["listBindings"]> {
		if (this.failListBindings) throw new Error("the store is down");
		return super.listBindings(group, now);
	}
	override async listGrants(
		addressId: string,
		now: number,
	): ReturnType<MemoryTokenStore["listGrants"]> {
		if (
			(this.failGroupGrants && addressId.startsWith("group:")) ||
			addressId === this.failGrantsOf
		) {
			throw new Error("the store is down");
		}
		return super.listGrants(addressId, now);
	}
	override async getBinding(
		addressId: string,
		now: number,
	): ReturnType<MemoryTokenStore["getBinding"]> {
		if (this.failGetBinding) throw new Error("the store is down");
		return super.getBinding(addressId, now);
	}
}

interface Ctx {
	relay: Relay;
	store: FlakyStore;
	logs: LogCapture;
	wsUrl: string;
	address: string;
}

function start(
	options: CreateRelayOptions = {},
	hooks: RelayTestHooks = {},
): Ctx {
	const store = new FlakyStore();
	const logs = new LogCapture();
	const relay = createTestRelay(
		{
			development: true,
			port: 0,
			host: "127.0.0.1",
			allowedOrigins: [CHROME, ORIGIN],
			store,
			logger: logs.logger,
			signIn: {
				apps: [APP],
				providers: {
					google: fakes.clients.google,
					github: fakes.clients.github,
				},
			},
			hashKey: TEST_HASH_KEY,
			maxSessionsPerIp: 40,
			pageWaitMs: 0,
			...options,
		},
		{
			signInEndpoints: fakes.endpoints,
			cimdUrls: testUrls(cimd.ca),
			...hooks,
		},
	);
	current = {
		relay,
		store,
		logs,
		wsUrl: `ws://127.0.0.1:${relay.port}/tab`,
		address: relay.addressFor(APP),
	};
	return current;
}

/** A tab of a browser's page as `list_tabs` names it. */
interface FakeTab {
	tab: string;
	title: string;
	url: string;
	inFront?: true;
}

/** A scripted extension that answers like the tab-mcp browser extension. */
class Member {
	readonly requests: HttpRequestMessage[] = [];
	readonly tab: ScriptedTab;
	memberId = "";
	/** Hold back answers to `tools/call` of this tool until released. */
	hold: string | undefined;
	held: (() => void)[] = [];
	/** Its listen streams open now: the tunnelled request's id to its JSON-RPC id. */
	readonly listens = new Map<string, unknown>();
	/** Refuse listen streams, as a browser that cannot take one more. */
	refuseListen = false;

	constructor(
		ctx: Ctx,
		readonly name: string,
		readonly tabs: FakeTab[],
		options: {
			secret?: string;
			capabilities?: unknown;
			sse?: boolean;
			app?: string;
		} = {},
	) {
		this.tab = new ScriptedTab(ctx.wsUrl, {
			origin: CHROME,
			appId: options.app ?? APP,
			...(options.capabilities === null
				? {}
				: { capabilities: options.capabilities ?? ["signin.v1"] }),
			...(options.secret === undefined ? {} : { secret: options.secret }),
			onRequest: (msg, tab) => this.#answer(msg, tab, options.sse ?? true),
		});
		open.push(this.tab);
	}

	/** Every tool call this member got, with its tool and arguments. */
	get calls(): { name: string; args: Record<string, unknown> }[] {
		return this.requests.flatMap((r) => {
			const body = JSON.parse(r.body) as {
				method: string;
				params?: { name?: string; arguments?: Record<string, unknown> };
			};
			return body.method === "tools/call"
				? [
						{
							name: String(body.params?.name),
							args: body.params?.arguments ?? {},
						},
					]
				: [];
		});
	}

	/** This browser ends its listen streams, and takes no more for now. */
	endListens(): void {
		this.refuseListen = true;
		for (const id of this.listens.keys())
			this.tab.send({ type: "http.response.end", id });
		this.listens.clear();
	}

	/** This browser's tools changed: its listen streams hear it. */
	toolsChanged(): void {
		for (const id of this.listens.keys())
			this.#notify(id, "notifications/tools/list_changed");
	}

	#notify(id: string, method: string, params: Record<string, unknown> = {}) {
		const _meta = {
			"io.modelcontextprotocol/subscriptionId": this.listens.get(id),
		};
		this.tab.send({
			type: "http.response.chunk",
			id,
			data: `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method, params: { ...params, _meta } })}\n\n`,
		});
	}

	async #answer(
		msg: HttpRequestMessage,
		tab: ScriptedTab,
		sse: boolean,
	): Promise<void> {
		this.requests.push(msg);
		const body = JSON.parse(msg.body) as {
			id: number | string;
			method: string;
			params?: { name?: string; arguments?: Record<string, unknown> };
		};
		if (body.method === "subscriptions/listen" && !this.refuseListen) {
			// As the client library answers it (`mcp.ts`).
			tab.send({
				type: "http.response.start",
				id: msg.id,
				status: 200,
				headers: { "content-type": "text/event-stream" },
			});
			this.listens.set(msg.id, body.id);
			tab.signalFor(msg.id)?.addEventListener("abort", () => {
				this.listens.delete(msg.id);
			});
			this.#notify(msg.id, "notifications/subscriptions/acknowledged", {
				notifications: { toolsListChanged: true },
			});
			return;
		}
		let result: Record<string, unknown>;
		if (body.method === "tools/list") {
			result = {
				resultType: "complete",
				tools: [
					{ name: "page_info", inputSchema: { type: "object" } },
					{ name: `only_${this.name}`, inputSchema: { type: "object" } },
				],
			};
		} else if (body.method === "tools/call") {
			const name = String(body.params?.name);
			const args = body.params?.arguments ?? {};
			if (this.hold === name) {
				await new Promise<void>((resolve) => this.held.push(resolve));
			}
			if (name === "list_tabs") {
				const value = { tabs: this.tabs, note: "x" };
				result = {
					content: [{ type: "text", text: JSON.stringify(value) }],
					structuredContent: value,
				};
			} else if (name === "use_tab" && args["tab"] === "999") {
				result = {
					content: [{ type: "text", text: "No tab 999 is open." }],
					isError: true,
				};
			} else {
				const value = { browser: this.name, tool: name, args };
				result = {
					content: [{ type: "text", text: JSON.stringify(value) }],
					structuredContent: value,
				};
			}
		} else {
			result = { resultType: "complete" };
		}
		// `big: true`: numbers JavaScript cannot hold, written as text.
		const answer =
			body.params?.arguments?.["big"] === true
				? `{"jsonrpc":"2.0","id":${JSON.stringify(body.id)},"result":{"content":[{"type":"text","text":"big"}],"structuredContent":{"n":12345678901234567890,"f":1e400}}}`
				: JSON.stringify({ jsonrpc: "2.0", id: body.id, result });
		if (!sse) {
			tab.send({
				type: "http.response",
				id: msg.id,
				status: 200,
				headers: { "content-type": "application/json" },
				body: answer,
			});
			return;
		}
		tab.send({
			type: "http.response.start",
			id: msg.id,
			status: 200,
			headers: { "content-type": "text/event-stream" },
		});
		// A notification first, split across pieces, as streams come.
		const progress = `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progress: 1 } })}\n\n`;
		const events = `${progress}event: message\ndata: ${answer}\n\n`;
		const cut = Math.floor(events.length / 2);
		for (const data of [events.slice(0, cut), events.slice(cut)]) {
			tab.send({ type: "http.response.chunk", id: msg.id, data });
		}
		tab.send({ type: "http.response.end", id: msg.id });
	}

	/**
	 * The group's state once it matches: the latest `group` message if it
	 * does (a `group` message is the whole state), else the next one that
	 * does. Older ones are dropped.
	 */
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

	#latest: GroupMessage | undefined;
}

class Browser {
	readonly cookies = new Map<string, string>();
	async get(url: string) {
		const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
		const res = await fetch(url, {
			redirect: "manual",
			headers: cookie === "" ? {} : { cookie },
		});
		for (const line of res.headers.getSetCookie()) {
			const [pair] = line.split(";");
			const [k, v] = (pair ?? "").split("=");
			if (k !== undefined && v !== undefined) this.cookies.set(k, v);
		}
		return { status: res.status, location: res.headers.get("location") ?? "" };
	}
}

/** Connect a member and sign it in with Google (the fakes' account). */
async function member(
	ctx: Ctx,
	name: string,
	tabsOf: FakeTab[] = [],
	options: { sse?: boolean; app?: string; capabilities?: unknown } = {},
): Promise<Member> {
	const m = new Member(ctx, name, tabsOf, options);
	await m.tab.connect();
	m.tab.send({
		type: "signin.start",
		provider: "google",
		redirectUrl: CHROME_REDIRECT,
		label: name,
	});
	const { url } = (await m.tab.next("signin.url")) as { url: string };
	const browser = new Browser();
	const visit = await browser.get(url);
	const back = await browser.get(visit.location);
	const done = await browser.get(back.location);
	const code = new URL(done.location).searchParams.get("signin") ?? "";
	m.tab.send({ type: "signin.complete", code });
	const signed = (await m.tab.next("signin.done")) as { member: string };
	m.memberId = signed.member;
	await m.group((g) => g.members.some((x) => x.id === m.memberId && x.online));
	return m;
}

/** The group key of the fakes' Google account. */
async function groupOf(ctx: Ctx, m: Member): Promise<string> {
	const b = await ctx.store.getBinding?.(m.tab.addressId, Date.now());
	return b?.group ?? "";
}

async function groupToken(
	ctx: Ctx,
	group: string,
	grantId?: string,
	app = APP,
): Promise<string> {
	const { token } = await issueAccessToken(
		ctx.store,
		{
			...(grantId === undefined ? {} : { grantId }),
			addressId: groupAddress(group),
			app,
			clientId: "https://client.example/cimd.json",
			clientName: "Test client",
			group,
		},
		{ ttlMs: 3_600_000 },
	);
	return token;
}

/** The JSON-RPC answer in a response (JSON or an event stream). */
async function answer(res: Response): Promise<Record<string, unknown>> {
	const text = await res.text();
	if ((res.headers.get("content-type") ?? "").startsWith("text/event-stream")) {
		const events = text
			.split(/\n\n/)
			.flatMap((e) => e.split("\n").filter((l) => l.startsWith("data: ")))
			.map((l) => JSON.parse(l.slice(6)) as Record<string, unknown>);
		const found = events.find((e) => "result" in e || "error" in e);
		if (found === undefined) throw new Error(`no answer in ${text}`);
		return found;
	}
	return JSON.parse(text) as Record<string, unknown>;
}

interface ToolResult {
	content: { type: string; text: string }[];
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
	_meta?: Record<string, unknown>;
}

async function call(
	ctx: Ctx,
	token: string,
	name: string,
	args: Record<string, unknown> = {},
	id = 1,
): Promise<ToolResult> {
	const res = await mcpPost(
		ctx.address,
		rpc(id, "tools/call", { name, arguments: args }),
		{ token },
	);
	expect(res.status).toBe(200);
	return (await answer(res))["result"] as ToolResult;
}

const lastText = (r: ToolResult) => r.content.at(-1)?.text ?? "";

describe("routing a group grant's calls", () => {
	test("a tab argument <member>:<tab> goes to that member, with the member taken off; the result names it", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const result = await call(ctx, token, "page_info", {
			tab: `${b.memberId}:42`,
		});
		expect(b.calls).toEqual([{ name: "page_info", args: { tab: "42" } }]);
		expect(a.calls).toEqual([]);
		// The member's own content and structuredContent are as it sent them.
		expect(result.structuredContent).toEqual({
			browser: "Firefox",
			tool: "page_info",
			args: { tab: "42" },
		});
		expect(result.content).toHaveLength(2);
		expect(lastText(result)).toBe(
			`Answered by the browser “Firefox” (its tabs are ${b.memberId}:<id> in list_tabs).`,
		);
		expect(result._meta?.[ANSWERED_BY_META]).toEqual({
			member: b.memberId,
			label: "Firefox",
		});
	});

	test("the same with a JSON answer instead of an event stream", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome", [], { sse: false });
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const result = await call(ctx, token, "reload", {
			tab: `${a.memberId}:7`,
		});
		expect(a.calls).toEqual([{ name: "reload", args: { tab: "7" } }]);
		expect(lastText(result)).toContain("Answered by the browser “work Chrome”");
	});

	test("a tab without a known member is an error result that says to call list_tabs; no member gets it", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		for (const tab of ["42", "m_nobody:42", `${a.memberId}:x`, 42]) {
			const result = await call(ctx, token, "page_info", { tab });
			expect(result.isError).toBe(true);
			expect(result.content[0]?.text).toContain("Call list_tabs");
		}
		expect(a.calls).toEqual([]);
	});

	test("nothing pinned: the member whose window had the focus last; the members see which", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		b.tab.send({ type: "focus" });
		await a.group((g) => g.focus === b.memberId);
		await call(ctx, token, "page_info");
		expect(b.calls.map((c) => c.name)).toEqual(["page_info"]);
		a.tab.send({ type: "focus" });
		const shown = await b.group((g) => g.focus === a.memberId);
		expect(shown.pin).toBeUndefined();
		const result = await call(ctx, token, "page_info");
		expect(a.calls.map((c) => c.name)).toEqual(["page_info"]);
		expect(lastText(result)).toBe(
			`Answered by the browser “work Chrome” (its tabs are ${a.memberId}:<id> in list_tabs).`,
		);
		// tools/list goes there too, named in _meta.
		const res = await mcpPost(ctx.address, rpc(2, "tools/list"), { token });
		const list = (await answer(res))["result"] as Record<string, unknown>;
		expect(
			(list["_meta"] as Record<string, unknown>)[ANSWERED_BY_META],
		).toEqual({
			member: a.memberId,
			label: "work Chrome",
		});
		expect(a.requests).toHaveLength(2);
	});

	test("the browser used last is offline: the most recently online one answers, and the result says so", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const c = await member(ctx, "Edge");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		// Nobody said where the focus is: the one that came online last.
		let result = await call(ctx, token, "page_info");
		expect(c.calls).toHaveLength(1);
		expect(lastText(result)).toContain(
			"No browser of the group has said which window has the focus",
		);
		b.tab.send({ type: "focus" });
		await a.group((g) => g.focus === b.memberId);
		b.tab.close();
		await a.group((g) =>
			g.members.some((m) => m.id === b.memberId && !m.online),
		);
		result = await call(ctx, token, "page_info");
		expect(c.calls).toHaveLength(2);
		expect(lastText(result)).toContain(
			"The browser whose window had the focus last, “Firefox”, is not online",
		);
		expect(a.calls).toEqual([]);
	});

	test("no browser of the group online: the answer for a page that is not open, adapted", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const group = await groupOf(ctx, a);
		const token = await groupToken(ctx, group);
		a.tab.close();
		await waitFor(
			() => ctx.relay.sessionCount === 0,
			"the member's session to end",
		);
		const result = await call(ctx, token, "page_info");
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain(
			"No browser signed in with the user's account in the tab-mcp browser extension is online",
		);
		const res = await mcpPost(ctx.address, rpc(2, "tools/list"), { token });
		expect(res.status).toBe(200);
		expect(((await answer(res))["error"] as { code: number }).code).toBe(
			-31001,
		);
	});

	test("a member that comes online within the wait gets the call", async () => {
		const ctx = start({ pageWaitMs: 3000 });
		const a = await member(ctx, "work Chrome");
		const group = await groupOf(ctx, a);
		const token = await groupToken(ctx, group);
		a.tab.close();
		await waitFor(() => ctx.relay.sessionCount === 0, "the session to end");
		const pending = call(ctx, token, "page_info");
		await Bun.sleep(100);
		const again = new Member(ctx, "work Chrome", [], { secret: a.tab.secret });
		await again.tab.connect();
		const result = await pending;
		expect(again.calls.map((c) => c.name)).toEqual(["page_info"]);
		expect(lastText(result)).toContain("work Chrome");
	});
});

/** An AI app's listen stream: what it was sent, and whether it is still open. */
async function listen(ctx: Ctx, token: string, id = 77, padding = "") {
	const abort = new AbortController();
	const res = await mcpPost(
		ctx.address,
		rpc(id, "subscriptions/listen", {
			notifications: { toolsListChanged: true },
			...(padding === "" ? {} : { padding }),
		}),
		{ token, signal: abort.signal },
	);
	const events: {
		id?: unknown;
		method?: string;
		error?: { code: number };
		params?: { _meta?: Record<string, unknown> };
	}[] = [];
	const stream = {
		status: res.status,
		events,
		ended: false,
		/** The tool-list changes heard so far. */
		get changes() {
			return events.filter(
				(e) => e.method === "notifications/tools/list_changed",
			);
		},
		close: () => abort.abort(),
	};
	void (async () => {
		let text = "";
		const decoder = new TextDecoder();
		try {
			for await (const chunk of res.body ?? []) {
				text += decoder.decode(chunk, { stream: true });
				const parts = text.split("\n\n");
				text = parts.pop() ?? "";
				for (const part of parts) {
					const data = part.split("\n").find((l) => l.startsWith("data: "));
					if (data !== undefined) events.push(JSON.parse(data.slice(6)));
				}
			}
		} catch {
			// closed by the test
		}
		stream.ended = true;
	})();
	if (res.status === 200)
		await waitFor(() => events.length > 0 || stream.ended, "the first event");
	return stream;
}

describe("a listen stream follows the browser that answers", () => {
	const toolsOf = async (ctx: Ctx, token: string) => {
		const res = await mcpPost(ctx.address, rpc(5, "tools/list"), { token });
		const { result } = (await answer(res)) as {
			result: { tools: { name: string }[] };
		};
		return result.tools.map((t) => t.name);
	};

	test("the owner's case: A goes, B answers, A comes back and is used: the AI app hears of each change, and lists the tools of the browser that answers", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const b = await member(ctx, "B");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		a.tab.send({ type: "focus" });
		await b.group((g) => g.focus === a.memberId);
		const stream = await listen(ctx, token);
		expect(a.listens.size).toBe(1);
		expect(stream.changes).toHaveLength(0);

		a.tab.close();
		await waitFor(() => stream.changes.length === 1, "A gone: a change");
		expect(stream.ended).toBe(false);
		expect(await toolsOf(ctx, token)).toContain("only_B");

		// A again, under a new address as after DEC-249: another member.
		const again = await member(ctx, "A2");
		again.tab.send({ type: "focus" });
		await waitFor(() => stream.changes.length === 2, "A back: a change");
		expect(await toolsOf(ctx, token)).toContain("only_A2");
		// Heard as the AI app's own subscription, and from A alone now.
		expect(
			stream.changes[1]?.params?._meta?.[
				"io.modelcontextprotocol/subscriptionId"
			],
		).toBe(77);
		await waitFor(() => b.listens.size === 0, "B's stream to end");
		b.toolsChanged();
		again.toolsChanged();
		await waitFor(() => stream.changes.length === 3, "A's own change");
		await Bun.sleep(50);
		expect(stream.changes).toHaveLength(3);
		stream.close();
		await waitFor(() => again.listens.size === 0, "A's stream to end");
	});

	test("opened while B answers (an AI app that opened it again): it hears when A is used", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const b = await member(ctx, "B");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		b.tab.send({ type: "focus" });
		await a.group((g) => g.focus === b.memberId);
		const stream = await listen(ctx, token);
		expect(b.listens.size).toBe(1);
		a.tab.send({ type: "focus" });
		await waitFor(() => stream.changes.length === 1, "the change to A");
		expect(await toolsOf(ctx, token)).toContain("only_A");
		// Pinned: the pin's browser answers, whoever has the focus.
		await call(ctx, token, "use_tab", { tab: `${b.memberId}:5` });
		await waitFor(() => stream.changes.length === 2, "the change to the pin");
		expect(await toolsOf(ctx, token)).toContain("only_B");
		stream.close();
	});

	test("no browser left: the stream stays and hears of the first one back; the relay's stop ends it with the reason", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const stream = await listen(ctx, token);
		a.tab.close();
		await a.tab.closed;
		await Bun.sleep(50);
		expect(stream.ended).toBe(false);
		expect(stream.changes).toHaveLength(0);
		await member(ctx, "back");
		await waitFor(() => stream.changes.length === 1, "a browser is back");
		expect(await toolsOf(ctx, token)).toContain("only_back");
		await ctx.relay.stop();
		await waitFor(() => stream.ended, "the end");
		expect(stream.events.at(-1)).toMatchObject({
			id: 77,
			error: { code: -31010 },
		});
	});

	test("the grant revoked while no browser is online: the stream ends", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const token = await groupToken(ctx, await groupOf(ctx, a), "g_held");
		const stream = await listen(ctx, token);
		a.tab.close();
		await a.tab.closed;
		await Bun.sleep(20);
		// By another instance: this one hears nothing, and asks the store
		// before it opens the stream on a browser that came.
		await ctx.store.revoke({ grantId: "g_held" }, { now: 0, keepUntil: 1 });
		const back = await member(ctx, "back");
		await waitFor(() => stream.ended, "the end");
		// It may as well have run out: the relay cannot tell.
		expect(stream.events.at(-1)).toMatchObject({
			error: {
				code: -31009,
				message: "The connection to this page has expired.",
			},
		});
		expect(back.listens.size).toBe(0);
	});

	test("the sweep ends the streams of a grant that is gone, also with no browser online; a store that fails ends none", async () => {
		const ctx = start({ sweepIntervalMs: 50 });
		const a = await member(ctx, "A");
		const group = await groupOf(ctx, a);
		const gone = await listen(ctx, await groupToken(ctx, group, "g_gone"));
		const stays = await listen(ctx, await groupToken(ctx, group, "g_stays"));
		a.tab.close();
		await a.tab.closed;
		ctx.store.failGroupGrants = true;
		await ctx.store.revoke({ grantId: "g_gone" }, { now: 0, keepUntil: 1 });
		await Bun.sleep(200);
		expect([gone.ended, stays.ended]).toEqual([false, false]);
		ctx.store.failGroupGrants = false;
		await waitFor(() => gone.ended, "the end");
		expect(gone.events.at(-1)).toMatchObject({
			error: {
				code: -31009,
				message: "The connection to this page has expired.",
			},
		});
		await Bun.sleep(150);
		expect(stays.ended).toBe(false);
		expect(ctx.logs.events("grant.expired")).toHaveLength(1);
		stays.close();
	});

	test("the store down at a change: back to the browser before, the stream goes back too", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const b = await member(ctx, "B");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		a.tab.send({ type: "focus" });
		await b.group((g) => g.focus === a.memberId);
		const stream = await listen(ctx, token);
		ctx.store.failListBindings = true;
		b.tab.send({ type: "focus" });
		await waitFor(() => b.listens.size === 1, "the stream on B");
		ctx.store.failListBindings = false;
		a.tab.send({ type: "focus" });
		await waitFor(() => a.listens.size === 1, "the stream on A");
		await waitFor(() => stream.changes.length === 2, "both changes");
		expect(await toolsOf(ctx, token)).toContain("only_A");
		stream.close();
	});

	test("the grants cannot be read at a change: logged, the AI app hears of it, the stream stays", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const b = await member(ctx, "B");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		a.tab.send({ type: "focus" });
		await b.group((g) => g.focus === a.memberId);
		const stream = await listen(ctx, token);
		ctx.store.failGroupGrants = true;
		b.tab.send({ type: "focus" });
		await waitFor(() => stream.changes.length === 1, "the change");
		expect(stream.ended).toBe(false);
		expect(
			ctx.logs.events("store.error").filter((e) => e["for"] === "listen"),
		).toMatchObject([{ op: "listGrants" }]);
		stream.close();
	});

	test("an AI app that connects while the pin's browser is offline lists the tools of another one at once; its calls still go nowhere else", async () => {
		// A call waits for the pin's browser, the list of tools does not.
		const ctx = start({ pageWaitMs: 300 });
		const a = await member(ctx, "A");
		const b = await member(ctx, "B");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		b.tab.send({ type: "group.pin", tab: "8" });
		await a.group((g) => g.pin !== undefined);
		b.tab.close();
		await a.group((g) =>
			g.members.some((m) => m.id === b.memberId && !m.online),
		);
		const asked = performance.now();
		expect(await toolsOf(ctx, token)).toEqual(["page_info", "only_A"]);
		const stream = await listen(ctx, token);
		expect(performance.now() - asked).toBeLessThan(250);
		expect(stream.status).toBe(200);
		// The stream stays on A: a change of its tools is heard.
		await Bun.sleep(30);
		expect(a.listens.size).toBe(1);
		a.toolsChanged();
		await waitFor(() => stream.changes.length === 1, "A's change");
		const refused = await call(ctx, token, "page_info");
		expect(refused.isError).toBe(true);
		expect(refused.content[0]?.text).toContain("which is not online");
		expect(a.calls).toEqual([]);
		// Pinned in A instead: calls go there, and the AI app hears of it.
		await call(ctx, token, "use_tab", { tab: `${a.memberId}:5` });
		await call(ctx, token, "page_info");
		expect(a.calls.map((c) => c.name)).toEqual(["use_tab", "page_info"]);
		stream.close();
	});

	for (const when of ["before", "after"] as const)
		test(`the pin's browser is back ${when} the AI app's listen stream opens: the AI app hears of it, and lists its tools`, async () => {
			const ctx = start();
			const a = await member(ctx, "A");
			const b = await member(ctx, "B");
			const token = await groupToken(ctx, await groupOf(ctx, a));
			// Signed in by itself with its secret, as a browser that comes back.
			b.tab.send({ type: "group.pin", tab: "8" });
			await a.group((g) => g.pin !== undefined);
			b.tab.close();
			await a.group((g) =>
				g.members.some((m) => m.id === b.memberId && !m.online),
			);
			expect(await toolsOf(ctx, token)).toEqual(["page_info", "only_A"]);
			const back = async () => {
				const again = new Member(ctx, "B", [], { secret: b.tab.secret });
				await again.tab.connect();
				await a.group((g) =>
					g.members.some((m) => m.id === b.memberId && m.online),
				);
			};
			if (when === "before") await back();
			const stream = await listen(ctx, token);
			if (when === "after") {
				expect(stream.changes).toHaveLength(0);
				await back();
			}
			await waitFor(() => stream.changes.length === 1, "the change");
			expect(await toolsOf(ctx, token)).toEqual(["page_info", "only_B"]);
			await Bun.sleep(30);
			expect(stream.changes).toHaveLength(1);
			stream.close();
		});

	test("the pin's browser left the group: an AI app still connects and lists the tools of another one; a call says why it fails", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const b = await member(ctx, "B");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		b.tab.send({ type: "group.pin", tab: "8" });
		await a.group((g) => g.pin !== undefined);
		a.tab.send({ type: "member.remove", member: b.memberId });
		await a.group((g) => g.members.every((m) => m.id !== b.memberId));
		const probe = await answer(
			await mcpPost(ctx.address, rpc(1, "server/discover"), { token }),
		);
		expect(probe["error"]).toBeUndefined();
		expect(await toolsOf(ctx, token)).toEqual(["page_info", "only_A"]);
		const refused = await call(ctx, token, "page_info");
		expect(refused.isError).toBe(true);
		expect(refused.content[0]?.text).toContain("no longer signed in");
		expect(a.calls).toEqual([]);
	});

	test("held streams leave a browser a slot for calls", async () => {
		const ctx = start({ maxConcurrentRequests: 3 });
		const a = await member(ctx, "A");
		const b = await member(ctx, "B");
		const group = await groupOf(ctx, a);
		const token = await groupToken(ctx, group, "g_1");
		const other = await groupToken(ctx, group, "g_2");
		a.tab.send({ type: "focus" });
		await b.group((g) => g.focus === a.memberId);
		const streams = [
			await listen(ctx, token, 1),
			await listen(ctx, token, 2),
			await listen(ctx, other, 3),
		];
		b.tab.send({ type: "focus" });
		await waitFor(
			() => streams.every((s) => s.changes.length === 1),
			"each to hear of the change",
		);
		expect(b.listens.size).toBe(2);
		expect(await toolsOf(ctx, token)).toContain("only_B");
		for (const s of streams) s.close();
	});

	test("at most 32 held streams for a group, though no browser has one", async () => {
		const ctx = start({ maxConcurrentRequests: 100 });
		const a = await member(ctx, "A");
		const group = await groupOf(ctx, a);
		const streams: Awaited<ReturnType<typeof listen>>[] = [];
		for (let i = 0; i < 16; i++) {
			const token = await groupToken(ctx, group, `g_${i}`);
			streams.push(await listen(ctx, token, 1), await listen(ctx, token, 2));
		}
		expect(new Set(streams.map((s) => s.status))).toEqual(new Set([200]));
		a.endListens();
		await toolsOf(ctx, await groupToken(ctx, group, "g_0"));
		a.refuseListen = false;
		const more = await groupToken(ctx, group, "g_more");
		expect((await listen(ctx, more)).status).toBe(429);
		streams[0]?.close();
		await Bun.sleep(50);
		const next = await listen(ctx, more);
		expect(next.status).toBe(200);
		for (const s of [...streams, next]) s.close();
	});

	test("at most maxSessions held streams in all, also of those asked for at once", async () => {
		const ctx = start({ maxSessions: 3 });
		const a = await member(ctx, "A");
		const group = await groupOf(ctx, a);
		const tokens = [
			await groupToken(ctx, group, "g_1"),
			await groupToken(ctx, group, "g_2"),
			await groupToken(ctx, group, "g_3"),
		];
		const streams = await Promise.all(
			[...tokens, ...tokens].map((token, i) => listen(ctx, token, i)),
		);
		expect(streams.map((s) => s.status).sort()).toEqual([
			200, 200, 200, 429, 429, 429,
		]);
		for (const s of streams) s.close();
	});

	test("a large listen request is not held: its stream stays on its browser and ends with it", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const small = await listen(ctx, token, 1, "x".repeat(10_000));
		const large = await listen(ctx, token, 2, "x".repeat(20_000));
		expect([small.status, large.status]).toEqual([200, 200]);
		a.tab.close();
		await waitFor(() => large.ended, "the large one's end");
		expect(small.ended).toBe(false);
		small.close();
	});

	test("Disconnect in a browser ends the stream", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const token = await groupToken(ctx, await groupOf(ctx, a), "g_cut");
		const stream = await listen(ctx, token);
		a.tab.send({ type: "group.grant.revoke", grantId: "g_cut" });
		await waitFor(() => stream.ended, "the end");
		expect(stream.events.at(-1)).toMatchObject({ error: { code: -31009 } });
		await waitFor(() => a.listens.size === 0, "A's stream to end");
	});

	test("a browser that takes no listen stream: the change is heard all the same", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const b = await member(ctx, "B");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		a.tab.send({ type: "focus" });
		await b.group((g) => g.focus === a.memberId);
		const stream = await listen(ctx, token);
		b.refuseListen = true;
		b.tab.send({ type: "focus" });
		await waitFor(() => stream.changes.length === 1, "the change to B");
		expect(stream.ended).toBe(false);
		a.tab.send({ type: "focus" });
		await waitFor(() => stream.changes.length === 2, "the change to A");
		stream.close();
	});

	test("two streams per AI app, the held ones counted", async () => {
		const ctx = start();
		const a = await member(ctx, "A");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const one = await listen(ctx, token, 1);
		const two = await listen(ctx, token, 2);
		expect((await listen(ctx, token, 3)).status).toBe(429);
		one.close();
		await waitFor(() => a.listens.size === 1, "one to end");
		const three = await listen(ctx, token, 3);
		expect(three.status).toBe(200);
		// Held without a browser, they count as well.
		a.endListens();
		await toolsOf(ctx, token);
		a.refuseListen = false;
		expect((await listen(ctx, token, 4)).status).toBe(429);
		expect([two.ended, three.ended]).toEqual([false, false]);
		two.close();
		three.close();
	});
});

describe("list_tabs and use_tab", () => {
	test("list_tabs goes to every member online and joins the answers; no member sees another's tabs", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome", [
			{ tab: "1", title: "Mail", url: "https://mail.example/", inFront: true },
			{ tab: "2", title: "Shop", url: "https://shop.example/" },
		]);
		const b = await member(ctx, "Firefox", [
			{ tab: "1", title: "Docs", url: "https://docs.example/" },
		]);
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const result = await call(ctx, token, "list_tabs");
		const list = result.structuredContent as {
			tabs: {
				tab: string;
				browser: string;
				title: string;
				url: string;
				inFront?: true;
			}[];
			browsers: { member: string; browser: string; online: boolean }[];
			note: string;
		};
		expect("mode" in list).toBe(false);
		expect(list.note).toContain(
			"Nothing is pinned: calls without a tab argument go to the tab in front (inFront) of the browser “Firefox”, the browser whose window had the focus last.",
		);
		expect(list.note).toContain(
			"When the user names a tab or browser to work in, pass that tab's id as tab with every call.",
		);
		expect(list.tabs).toEqual([
			{
				tab: `${a.memberId}:1`,
				browser: "work Chrome",
				title: "Mail",
				url: "https://mail.example/",
				inFront: true,
			},
			{
				tab: `${a.memberId}:2`,
				browser: "work Chrome",
				title: "Shop",
				url: "https://shop.example/",
			},
			{
				tab: `${b.memberId}:1`,
				browser: "Firefox",
				title: "Docs",
				url: "https://docs.example/",
			},
		]);
		expect(list.browsers.map((x) => [x.browser, x.online])).toEqual([
			["work Chrome", true],
			["Firefox", true],
		]);
		expect(JSON.parse(result.content[0]?.text ?? "")).toEqual(list);
		expect(lastText(result)).toContain(
			"Answered by the browser “work Chrome”, the browser “Firefox”",
		);
		// Each member got its own list_tabs once, and nothing of the other's.
		for (const [m, other] of [
			[a, "Docs"],
			[b, "Shop"],
		] as const) {
			expect(m.calls).toEqual([{ name: "list_tabs", args: {} }]);
			expect(JSON.stringify(m.requests)).not.toContain(other);
			expect(
				m.tab.received.some((r) => JSON.stringify(r).includes(other)),
			).toBe(false);
		}
	});

	test("a member that goes away while asked, and an offline one, are listed without tabs", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome", [
			{ tab: "1", title: "Mail", url: "https://mail.example/" },
		]);
		const b = await member(ctx, "Firefox");
		const c = await member(ctx, "Edge");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		c.tab.close();
		await a.group((g) =>
			g.members.some((m) => m.id === c.memberId && !m.online),
		);
		b.hold = "list_tabs";
		const pending = call(ctx, token, "list_tabs");
		await waitFor(() => b.requests.length === 1, "b to be asked");
		b.tab.close();
		const result = await pending;
		const list = result.structuredContent as {
			tabs: unknown[];
			browsers: { browser: string; online: boolean; error?: string }[];
		};
		expect(list.tabs).toHaveLength(1);
		expect(list.browsers.find((x) => x.browser === "Firefox")).toMatchObject({
			online: true,
			error: "Its answer was not a list of tabs.",
		});
		expect(list.browsers.find((x) => x.browser === "Edge")).toMatchObject({
			online: false,
			error: "Not online.",
		});
		expect(lastText(result)).toBe(
			"Answered by the browser “work Chrome”: each lists only its own tabs.",
		);
	});

	test("use_tab pins the member's tab for the group; every member sees it; later calls go there; list_tabs marks it", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const group = await groupOf(ctx, a);
		const token = await groupToken(ctx, group);
		const result = await call(ctx, token, "use_tab", {
			tab: `${b.memberId}:5`,
		});
		expect(b.calls).toEqual([{ name: "use_tab", args: { tab: "5" } }]);
		expect(lastText(result)).toContain("Firefox");
		for (const m of [a, b]) {
			const g = await m.group((x) => x.pin !== undefined);
			expect(g.pin).toEqual({ member: b.memberId, tab: "5" });
			expect(g.focus).toBeUndefined();
		}
		// Focus is ignored while a tab is pinned; calls without tab go to the pin's member.
		a.tab.send({ type: "focus" });
		await call(ctx, token, "page_info");
		expect(b.calls.map((c) => c.name)).toEqual(["use_tab", "page_info"]);
		// The member holds the pin: the relay does not add a tab argument.
		expect(b.calls[1]?.args).toEqual({});
		expect(a.calls).toEqual([]);
		b.tabs.push({ tab: "5", title: "Shop", url: "https://shop.example/" });
		const listed = await call(ctx, token, "list_tabs");
		const list = listed.structuredContent as {
			tabs: { tab: string; pinned?: true }[];
			note: string;
		};
		expect(list.tabs).toEqual([
			expect.objectContaining({ tab: `${b.memberId}:5`, pinned: true }),
		]);
		expect(list.note).toContain(
			`Calls without a tab argument go to the pinned tab ${b.memberId}:5 in the browser “Firefox” (pinned), wherever the user is.`,
		);
	});

	test("a use_tab the member refuses pins nothing", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const result = await call(ctx, token, "use_tab", {
			tab: `${a.memberId}:999`,
		});
		expect(result.isError).toBe(true);
		const quiet = await Promise.race([
			a.group((g) => g.pin !== undefined).then(() => "pinned"),
			Bun.sleep(150).then(() => "quiet"),
		]);
		expect(quiet).toBe("quiet");
	});

	test("the pinned member offline: the call fails with that reason and the list_tabs hint, nothing goes elsewhere", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		await call(ctx, token, "use_tab", { tab: `${b.memberId}:5` });
		await a.group((g) => g.pin !== undefined);
		b.tab.close();
		await a.group((g) =>
			g.members.some((m) => m.id === b.memberId && !m.online),
		);
		const result = await call(ctx, token, "page_info");
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toBe(
			"The pinned tab is in the browser “Firefox”, which is not online; nothing was done in another tab. Call list_tabs for the tabs you may use, then pass tab with the call, or use_tab to pin one.",
		);
		// The era probe succeeds, with the reason: an error there makes AI apps
		// fall back to the old handshake, and they do not connect at all.
		const probed = await mcpPost(ctx.address, rpc("probe", "server/discover"), {
			token,
		});
		expect(probed.status).toBe(200);
		const probe = await answer(probed);
		expect(probe["error"]).toBeUndefined();
		expect(probe["id"]).toBe("probe");
		expect(probe["result"]).toMatchObject({
			resultType: "complete",
			supportedVersions: ["2026-07-28"],
			capabilities: { tools: { listChanged: true } },
			ttlMs: 0,
			cacheScope: "private",
			instructions: expect.stringContaining(
				"The pinned tab is in the browser “Firefox”, which is not online",
			),
		});
		// Any other request but the list of tools keeps the error.
		const other = await answer(
			await mcpPost(ctx.address, rpc(9, "resources/list"), { token }),
		);
		expect(other["error"]).toMatchObject({ code: -31001 });
		// The same for a tab argument naming that member.
		const named = await call(ctx, token, "reload", { tab: `${b.memberId}:5` });
		expect(named.content[0]?.text).toContain("which is not online");
		expect(a.calls).toEqual([]);
	});
});

describe("the group's pin from the members", () => {
	test("group.pin and group.unpin from any member reach every member; with nothing pinned calls follow the focus again", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const group = await groupOf(ctx, a);
		const token = await groupToken(ctx, group);
		a.tab.send({ type: "focus" });
		let g = await b.group((x) => x.focus === a.memberId);
		expect(g.pin).toBeUndefined();
		// The user pins a tab of b ("Pin" in b's panel): calls go there.
		b.tab.send({ type: "group.pin", tab: "8" });
		g = await a.group((x) => x.pin !== undefined);
		expect(g.pin).toEqual({ member: b.memberId, tab: "8" });
		expect(g.focus).toBeUndefined();
		await call(ctx, token, "page_info");
		expect(b.calls).toHaveLength(1);
		expect(a.calls).toEqual([]);
		// a unpins it for the whole group ("Pinned" in a's panel).
		a.tab.send({ type: "group.unpin" });
		g = await b.group((x) => x.pin === undefined);
		expect(g.focus).toBe(a.memberId);
		await call(ctx, token, "page_info");
		expect(a.calls.map((c) => c.name)).toEqual(["page_info"]);
		// Unpinning with nothing pinned changes nothing and is no error.
		a.tab.send({ type: "group.unpin" });
		g = await b.group();
		expect(g.pin).toBeUndefined();
	});

	test("a relay that restarted has no pin: calls go to the tab in front", async () => {
		const ctx = start();
		const key = testGroupKey("alice@gmail.example");
		const a = await member(ctx, "work Chrome");
		expect(await groupOf(ctx, a)).toBe(key);
		const g = await a.group();
		expect(g.pin).toBeUndefined();
		expect("mode" in g).toBe(false);
		expect(g.grants).toEqual([]);
	});

	test("malformed group messages are bad_message; a browser that is not signed in gets unknown_id", async () => {
		const ctx = start();
		const m = new Member(ctx, "x", []);
		await m.tab.connect();
		m.tab.send({ type: "group.pin", tab: "m_x:1" });
		expect(((await m.tab.next("error")) as { code: string }).code).toBe(
			"bad_message",
		);
		// The removed group.mode is an unknown type.
		m.tab.send({ type: "group.mode", mode: "pinned", id: "m1" });
		expect(await m.tab.next("error")).toMatchObject({
			code: "unknown_type",
			id: "m1",
		});
		m.tab.send({ type: "group.unpin" });
		expect(await m.tab.next("error")).toMatchObject({
			code: "unknown_id",
			for: "group.unpin",
		});
		m.tab.send({ type: "group.pin", tab: "1" });
		expect(await m.tab.next("error")).toMatchObject({
			code: "unknown_id",
			for: "group.pin",
		});
		m.tab.send({ type: "group.grant.revoke", grantId: "g_x" });
		expect(await m.tab.next("error")).toMatchObject({
			code: "unknown_id",
			for: "group.grant.revoke",
			grantId: "g_x",
		});
	});

	test("focus messages never end the session, however many; past their budget they are dropped", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		for (let i = 0; i < 100; i++) a.tab.send({ type: "focus" });
		await Bun.sleep(200);
		expect(a.tab.ws.readyState).toBe(WebSocket.OPEN);
		expect(ctx.logs.events("group.focus_limited")).toHaveLength(1);
	});
});

describe("the group's grants", () => {
	test("every member sees the group's grants; any member revokes one for the whole group", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const group = await groupOf(ctx, a);
		const token = await groupToken(ctx, group, "g_group");
		a.tab.send({ type: "group.unpin" });
		for (const m of [a, b]) {
			const g = await m.group((x) => x.grants.length === 1);
			expect(g.grants[0]?.grantId).toBe("g_group");
			expect(g.grants[0]?.client.host).toBe("client.example");
		}
		// A call in flight on a when b revokes: it ends with -31009.
		a.hold = "page_info";
		a.tab.send({ type: "focus" });
		await b.group((x) => x.focus === a.memberId);
		const inFlight = mcpPost(
			ctx.address,
			rpc(9, "tools/call", { name: "page_info", arguments: {} }),
			{ token },
		);
		await waitFor(() => a.requests.length === 1, "the call to reach a");
		b.tab.send({ type: "group.grant.revoke", grantId: "g_group" });
		for (const m of [a, b]) await m.group((x) => x.grants.length === 0);
		const ended = await inFlight;
		expect(ended.status).toBe(401);
		expect(((await answer(ended))["error"] as { code: number }).code).toBe(
			-31009,
		);
		const after = await mcpPost(ctx.address, rpc(3, "tools/list"), { token });
		expect(after.status).toBe(401);
		b.tab.send({ type: "group.grant.revoke", grantId: "g_group" });
		expect(await b.tab.next("error")).toMatchObject({
			code: "unknown_id",
			for: "group.grant.revoke",
		});
	});
});

describe("the names of the group's AI apps (grant.names)", () => {
	const NAMES = ["signin.v2", "grant.names"];

	test("any member names one, all of them see it at once; an older extension sees the grants as before", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome", [], { capabilities: NAMES });
		const b = await member(ctx, "Firefox", [], { capabilities: NAMES });
		const old = await member(ctx, "old Chrome", [], {
			capabilities: ["signin.v2"],
		});
		await groupToken(ctx, await groupOf(ctx, a), "g_group");
		a.tab.send({
			type: "group.grant.rename",
			grantId: "g_group",
			label: "Laptop",
		});
		for (const m of [a, b])
			await m.group((g) => g.grants[0]?.label === "Laptop");
		const seen = await old.group((g) => g.grants.length === 1);
		expect(Object.keys(seen.grants[0] ?? {}).sort()).toEqual([
			"client",
			"createdAt",
			"grantId",
		]);
		old.tab.send({
			type: "group.grant.rename",
			id: "r1",
			grantId: "g_group",
			label: "x",
		});
		expect(await old.tab.next("error")).toMatchObject({ code: "unknown_type" });
		b.tab.send({ type: "group.grant.rename", grantId: "g_group", label: "" });
		for (const m of [a, b])
			await m.group(
				(g) => g.grants.length === 1 && g.grants[0]?.label === undefined,
			);
	});

	test("not a grant of another group, nor one's own address's, nor once signed out", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome", [], { capabilities: NAMES });
		await groupToken(ctx, "another-group", "g_other");
		await issueAccessToken(
			ctx.store,
			{
				grantId: "g_page",
				addressId: a.tab.addressId,
				app: APP,
				clientId: "https://client.example/cimd.json",
				clientName: "Test client",
			},
			{ ttlMs: 3_600_000 },
		);
		await groupToken(ctx, await groupOf(ctx, a), "g_group");
		const refused = async (grantId: string) => {
			a.tab.send({ type: "group.grant.rename", grantId, label: "x" });
			expect(await a.tab.next("error")).toMatchObject({
				code: "unknown_id",
				for: "group.grant.rename",
				grantId,
			});
		};
		await refused("g_other");
		await refused("g_page");
		a.tab.send({ type: "signin.out" });
		await a.tab.next("signin.ended");
		await refused("g_group");
	});
});

describe("browser control tools take tab (iteration 57)", () => {
	const FIREFOX_APP = "tab-mcp-extension-firefox";
	const OTHER_APP = "other-sign-in-app";

	/** A tool call at an app's address. */
	async function callAt(
		ctx: Ctx,
		app: string,
		token: string,
		name: string,
		args: Record<string, unknown> = {},
		headers: Record<string, string> = {},
	): Promise<ToolResult> {
		const res = await mcpPost(
			ctx.relay.addressFor(app),
			rpc(1, "tools/call", { name, arguments: args }),
			{ token, headers },
		);
		expect(res.status).toBe(200);
		return (await answer(res))["result"] as ToolResult;
	}

	test("browser_click with <member>:<tab> goes to that member with the browser's own tab id, the header too", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const result = await callAt(
			ctx,
			APP,
			token,
			"browser_click",
			{ tab: `${b.memberId}:42`, ref: "e3" },
			{ "mcp-param-tab": `${b.memberId}:42` },
		);
		expect(b.calls).toEqual([
			{ name: "browser_click", args: { tab: "42", ref: "e3" } },
		]);
		expect(b.requests[0]?.headers["mcp-param-tab"]).toBe("42");
		expect(a.calls).toEqual([]);
		expect(lastText(result)).toBe(
			`Answered by the browser “Firefox” (its tabs are ${b.memberId}:<id> in list_tabs).`,
		);
	});

	test("the same at the Firefox extension's address", async () => {
		const ctx = start({
			signIn: {
				apps: [APP, FIREFOX_APP],
				providers: { google: fakes.clients.google },
			},
		});
		const a = await member(ctx, "Firefox", [], { app: FIREFOX_APP });
		const b = await member(ctx, "work Chrome", [], { app: FIREFOX_APP });
		const token = await groupToken(
			ctx,
			await groupOf(ctx, a),
			undefined,
			FIREFOX_APP,
		);
		await callAt(ctx, FIREFOX_APP, token, "browser_snapshot", {
			tab: `${b.memberId}:7`,
		});
		expect(b.calls).toEqual([{ name: "browser_snapshot", args: { tab: "7" } }]);
		expect(a.calls).toEqual([]);
	});

	test("without tab: by the focus, then by the pin; the call arrives as it was sent", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome", [], { sse: false });
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		a.tab.send({ type: "focus" });
		await b.group((g) => g.focus === a.memberId);
		await callAt(ctx, APP, token, "browser_snapshot");
		expect(a.calls).toEqual([{ name: "browser_snapshot", args: {} }]);
		await callAt(ctx, APP, token, "use_tab", { tab: `${b.memberId}:5` });
		await a.group((g) => g.pin?.member === b.memberId);
		await callAt(ctx, APP, token, "browser_type", { ref: "e1", text: "hi" });
		expect(b.calls.at(-1)).toEqual({
			name: "browser_type",
			args: { ref: "e1", text: "hi" },
		});
		expect(a.calls).toHaveLength(1);
	});

	test("a tab that names no member is an error result with the list_tabs hint; no member gets it", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		for (const tab of ["42", "m_nobody:42", `${a.memberId}:x`, 42]) {
			const result = await callAt(ctx, APP, token, "browser_click", {
				tab,
				ref: "e1",
			});
			expect(result.isError).toBe(true);
			expect(result.content[0]?.text).toContain("Call list_tabs");
		}
		expect(a.calls).toEqual([]);
	});

	test("a browser's own tab id is refused with the ids it can mean, one per browser", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const text = async (tab: string) =>
			(await callAt(ctx, APP, token, "browser_click", { tab, ref: "e1" }))
				.content[0]?.text;
		const plain = await text("89");
		expect(plain).toContain("It does not say which browser: ");
		expect(plain).toContain(`${a.memberId}:89 in the browser “work Chrome”`);
		expect(plain).toContain(`${b.memberId}:89 in the browser “Firefox”`);
		expect(await text("m_nobody:89")).not.toContain("which browser");
		expect([...a.calls, ...b.calls]).toEqual([]);
	});

	test("a page's tool called browser_x (page_browser_x) keeps its tab, byte for byte; the call follows the focus", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome", [], { sse: false });
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		a.tab.send({ type: "focus" });
		await b.group((g) => g.focus === a.memberId);
		const body = JSON.stringify(
			rpc(7, "tools/call", {
				name: "page_browser_x",
				arguments: { tab: `${b.memberId}:1` },
			}),
		);
		const res = await mcpPost(ctx.address, body, { token });
		const result = (await answer(res))["result"] as ToolResult;
		expect(result.isError).toBeUndefined();
		expect(a.requests.at(-1)?.body).toBe(body);
		expect(b.calls).toEqual([]);
	});

	test("at another sign-in app's address browser_x keeps its tab, byte for byte, also to an extension's member; the eight tab tools still take tab", async () => {
		const ctx = start({
			signIn: {
				apps: [APP, OTHER_APP],
				providers: { google: fakes.clients.google },
			},
		});
		const a = await member(ctx, "work Chrome", [], {
			sse: false,
			app: OTHER_APP,
		});
		// The group mixes the apps: b serves the extension's.
		const b = await member(ctx, "Firefox");
		const token = await groupToken(
			ctx,
			await groupOf(ctx, a),
			undefined,
			OTHER_APP,
		);
		a.tab.send({ type: "focus" });
		await b.group((g) => g.focus === a.memberId);
		for (const tab of [`${b.memberId}:1`, "m_nobody:1", "Sheet2"]) {
			const body = JSON.stringify(
				rpc(7, "tools/call", { name: "browser_x", arguments: { tab } }),
			);
			const res = await mcpPost(ctx.relay.addressFor(OTHER_APP), body, {
				token,
			});
			const result = (await answer(res))["result"] as ToolResult;
			expect(result.isError).toBeUndefined();
			expect(a.requests.at(-1)?.body).toBe(body);
		}
		expect(b.calls).toEqual([]);
		await callAt(ctx, OTHER_APP, token, "page_info", {
			tab: `${b.memberId}:3`,
		});
		expect(b.calls).toEqual([{ name: "page_info", args: { tab: "3" } }]);
		// Its joined list_tabs names only the eight.
		const list = (await callAt(ctx, OTHER_APP, token, "list_tabs"))
			.structuredContent as { note: string };
		expect(list.note).toContain("go_back, go_forward or reload to work");
		expect(list.note).not.toContain("browser_");
	});

	test("the eight tab tools take tab as before; the joined list_tabs names the browser_ tools too", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const names = [
			"page_info",
			"webmcp_tools",
			"webmcp_call",
			"navigate",
			"go_back",
			"go_forward",
			"reload",
			"use_tab",
		];
		for (const name of names) {
			await callAt(ctx, APP, token, name, { tab: `${b.memberId}:9` });
		}
		expect(b.calls).toEqual(
			names.map((name) => ({ name, args: { tab: "9" } })),
		);
		expect(a.calls).toEqual([]);
		const list = (await callAt(ctx, APP, token, "list_tabs"))
			.structuredContent as { note: string };
		expect(list.note).toContain(
			"Pass it as tab to page_info, webmcp_tools, webmcp_call, navigate, go_back, go_forward, reload or a browser_ tool where the browser offers one to work in that tab without moving the pin, or call use_tab to pin it.",
		);
	});
});

describe("review of PR 258", () => {
	test("a page_<name> tool's own tab argument is the page's: read by nobody, changed by nobody; the call follows the focus", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome", [], { sse: false });
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		a.tab.send({ type: "focus" });
		await b.group((g) => g.focus === a.memberId);
		for (const tab of ["Sheet2", `${b.memberId}:1`, "m_nobody:1"]) {
			const body = JSON.stringify(
				rpc(7, "tools/call", { name: "page_select_sheet", arguments: { tab } }),
			);
			const res = await mcpPost(ctx.address, body, {
				token,
				headers: {
					"mcp-method": "tools/call",
					"mcp-name": "page_select_sheet",
				},
			});
			const result = (await answer(res))["result"] as ToolResult;
			expect(result.isError).toBeUndefined();
			expect(a.requests.at(-1)?.body).toBe(body);
		}
		expect(a.calls.map((c) => c.args)).toEqual([
			{ tab: "Sheet2" },
			{ tab: `${b.memberId}:1` },
			{ tab: "m_nobody:1" },
		]);
		expect(b.calls).toEqual([]);
	});

	for (const sse of [false, true]) {
		test(`numbers JavaScript cannot hold pass unchanged both ways (${sse ? "event stream" : "JSON"})`, async () => {
			const ctx = start();
			const a = await member(ctx, "work Chrome", [], { sse });
			const token = await groupToken(ctx, await groupOf(ctx, a));
			const body = `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"webmcp_call","arguments":{"n":12345678901234567890,"tab" : "${a.memberId}:9","f":1e400,"big":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}`;
			const res = await mcpPost(ctx.address, body, {
				token,
				headers: { "mcp-method": "tools/call", "mcp-name": "webmcp_call" },
			});
			expect(a.requests[0]?.body).toBe(
				body.replace(`"${a.memberId}:9"`, '"9"'),
			);
			const text = await res.text();
			expect(text).toContain(
				'"structuredContent":{"n":12345678901234567890,"f":1e400}',
			);
			expect(text).toContain(
				`"content":[{"type":"text","text":"big"},{"type":"text","text":"Answered by the browser “work Chrome” (its tabs are ${a.memberId}:<id> in list_tabs)."}]`,
			);
			expect(text).toContain(
				`"_meta":{"ch.ractive.tab-mcp/answeredBy":{"member":"${a.memberId}","label":"work Chrome"}}`,
			);
		});
	}

	test("a group message is still sent when the group's grants cannot be listed: with the last ones, or none", async () => {
		const ctx = start();
		ctx.store.failGroupGrants = true;
		const a = await member(ctx, "work Chrome");
		expect((await a.group()).grants).toEqual([]);
		ctx.store.failGroupGrants = false;
		await groupToken(ctx, await groupOf(ctx, a), "g_kept");
		a.tab.send({ type: "group.unpin" });
		await a.group((g) => g.grants.length === 1);
		ctx.store.failGroupGrants = true;
		a.tab.send({ type: "member.rename", member: a.memberId, label: "Work" });
		const g = await a.group((x) => x.members[0]?.label === "Work");
		expect(g.grants.map((x) => x.grantId)).toEqual(["g_kept"]);
		expect(
			ctx.logs.events("store.error").filter((e) => e["op"] === "listGrants")
				.length,
		).toBeGreaterThanOrEqual(2);
	});
});

describe("review 2 of PR 258 and PR 259", () => {
	test("a group grant revoked ends its requests also on a browser that left the group meanwhile", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a), "g_left");
		a.hold = "page_info";
		a.tab.send({ type: "focus" });
		await b.group((g) => g.focus === a.memberId);
		const inFlight = mcpPost(
			ctx.address,
			rpc(9, "tools/call", { name: "page_info", arguments: {} }),
			{ token },
		);
		await waitFor(() => a.requests.length === 1, "the call to reach a");
		// a signs out: its session stays, out of the group, with the call.
		a.tab.send({ type: "signin.out" });
		await a.tab.next("signin.ended");
		await b.group((g) => g.members.every((m) => m.id !== a.memberId));
		b.tab.send({ type: "group.grant.revoke", grantId: "g_left" });
		const ended = await inFlight;
		expect(ended.status).toBe(401);
		expect(((await answer(ended))["error"] as { code: number }).code).toBe(
			-31009,
		);
	});

	test("list_tabs reaches no member whose limit its body exceeds; that member is listed with the reason", async () => {
		const ctx = start({
			allowedOrigins: [ORIGIN],
			sites: [{ origin: CHROME, limits: { maxMessageBytes: 16_384 } }],
		});
		const a = await member(ctx, "work Chrome", [
			{ tab: "1", title: "Mail", url: "https://mail.example/" },
		]);
		const token = await groupToken(ctx, await groupOf(ctx, a));
		const res = await mcpPost(
			ctx.address,
			rpc(4, "tools/call", {
				name: "list_tabs",
				arguments: { pad: "x".repeat(20_000) },
			}),
			{ token },
		);
		const result = (await answer(res))["result"] as {
			structuredContent: {
				tabs: unknown[];
				browsers: { browser: string; error?: string }[];
			};
		};
		expect(a.requests).toEqual([]);
		expect(result.structuredContent.tabs).toEqual([]);
		expect(result.structuredContent.browsers).toEqual([
			expect.objectContaining({
				browser: "work Chrome",
				error: "The request is too large for it.",
			}),
		]);
	});

	test("an event stream cut anywhere, a large event in small pieces and a line end split between pieces among them, is edited as a whole", async () => {
		const big = "y".repeat(200_000);
		const answerEvent = JSON.stringify({
			jsonrpc: "2.0",
			id: 3,
			result: { content: [{ type: "text", text: big }] },
		});
		const stream = `: keep-alive\r\n\r\nevent: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress" })}\r\n\r\nevent: message\r\ndata: ${answerEvent}\r\n\r\n`;
		const encoder = new TextEncoder();
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				for (let i = 0; i < stream.length; i += 7)
					controller.enqueue(encoder.encode(stream.slice(i, i + 7)));
				controller.close();
			},
		});
		const edited = await editResponse(
			new Response(body, { headers: { "content-type": "text/event-stream" } }),
			3,
			(text) => text.replace(big, "edited"),
		);
		const text = await edited.text();
		// The other events as they came; the edited one written anew.
		const head = stream.slice(
			0,
			stream.indexOf('event: message\r\ndata: {"jsonrpc":"2.0","id":3'),
		);
		expect(text).toBe(
			`${head}event: message\ndata: ${answerEvent.replace(big, "edited")}\n\n`,
		);
	});

	test("the expiry sweep goes on past a group whose grants cannot be listed, and reports an expired grant once", async () => {
		const ctx = start({ sweepIntervalMs: 50 });
		const a = await member(ctx, "work Chrome");
		const groupA = await groupOf(ctx, a);
		// A grant in the first group, so that the sweep lists its grants.
		await groupToken(ctx, groupA, "g_long");
		a.tab.send({ type: "group.unpin" });
		await a.group((g) => g.grants.length === 1);
		fakes.google = {
			sub: "g-bob",
			email: "bob@gmail.example",
			email_verified: true,
		};
		const b = await member(ctx, "Firefox");
		const groupB = await groupOf(ctx, b);
		expect(groupB).not.toBe(groupA);
		await issueAccessToken(
			ctx.store,
			{
				grantId: "g_short",
				addressId: groupAddress(groupB),
				app: APP,
				clientId: "https://client.example/cimd.json",
				clientName: "Test client",
				group: groupB,
			},
			{ ttlMs: 400 },
		);
		b.tab.send({ type: "group.unpin" });
		await b.group((g) => g.grants.length === 1);
		// The first group's listing fails at every sweep.
		ctx.store.failGrantsOf = groupAddress(groupA);
		await b.group((g) => g.grants.length === 0);
		await Bun.sleep(300);
		expect(
			ctx.logs.events("grant.expired").filter((e) => e["address"] !== undefined)
				.length,
		).toBe(1);
	});

	test("a browser removed from the group is no longer the one used last: the fallback does not name it", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const token = await groupToken(ctx, await groupOf(ctx, a));
		b.tab.send({ type: "focus" });
		await a.group((g) => g.focus === b.memberId);
		a.tab.send({ type: "member.remove", member: b.memberId });
		await a.group((g) => g.members.every((m) => m.id !== b.memberId));
		const result = await call(ctx, token, "page_info");
		expect(a.calls.map((c) => c.name)).toEqual(["page_info"]);
		expect(lastText(result)).not.toContain("is not online");
		expect(lastText(result)).not.toContain("“Browser”");
	});

	test("Disconnect all apps (a hello that takes the address back) ends the address's sign-in; its group no longer lists it", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const back = new ScriptedTab(ctx.wsUrl, {
			origin: CHROME,
			appId: APP,
			capabilities: ["signin.v1"],
			secret: a.tab.secret,
			revokeAll: true,
		});
		open.push(back);
		const session = await back.connect();
		expect(session.signIn).toEqual({
			providers: expect.any(Array),
		});
		expect(await ctx.store.getBinding?.(a.tab.addressId, Date.now())).toBe(
			undefined,
		);
		const g = await b.group((x) => x.members.every((m) => m.id !== a.memberId));
		expect(g.members.map((m) => m.id)).toEqual([b.memberId]);
		expect(ctx.logs.events("signin.ended").at(-1)?.["reason"]).toBe(
			"disconnect_all",
		);
	});

	test("a sign-in the relay could not read at the hello says so (unknown), so the extension keeps it", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		a.tab.close();
		await waitFor(() => ctx.relay.sessionCount === 0, "the session to end");
		ctx.store.failGetBinding = true;
		const again = new Member(ctx, "work Chrome", [], { secret: a.tab.secret });
		const session = await again.tab.connect();
		expect(session.signIn).toEqual({
			providers: expect.any(Array),
			unknown: true,
		});
		ctx.store.failGetBinding = false;
		// Not signed in at all: neither member nor unknown.
		const fresh = new Member(ctx, "new", []);
		expect((await fresh.tab.connect()).signIn).toEqual({
			providers: expect.any(Array),
		});
	});
});

describe("backwards compatibility", () => {
	test("a page grant of a signed-in browser passes byte for byte, without a name", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome", [], { sse: false });
		const { token } = await issueAccessToken(
			ctx.store,
			{
				addressId: a.tab.addressId,
				app: APP,
				clientId: "https://client.example/cimd.json",
				clientName: "Test client",
			},
			{ ttlMs: 3_600_000 },
		);
		// Odd spacing, and a tab argument of the group's form: neither is touched.
		const body = `{ "jsonrpc":"2.0","id":5, "method":"tools/call","params":{"name":"page_info","arguments":{"tab":"m_x:1"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}} }`;
		const res = await mcpPost(ctx.address, body, {
			token,
			headers: { "mcp-method": "tools/call", "mcp-name": "page_info" },
		});
		expect(a.requests[0]?.body).toBe(body);
		const text = await res.text();
		expect(text).toBe(
			JSON.stringify({
				jsonrpc: "2.0",
				id: 5,
				result: {
					content: [
						{
							type: "text",
							text: JSON.stringify({
								browser: "work Chrome",
								tool: "page_info",
								args: { tab: "m_x:1" },
							}),
						},
					],
					structuredContent: {
						browser: "work Chrome",
						tool: "page_info",
						args: { tab: "m_x:1" },
					},
				},
			}),
		);
	});

	test("an extension without signin.v1 gets none of the new messages, and its group messages are unknown types", async () => {
		const ctx = start();
		const old = new Member(ctx, "old", [], { capabilities: null });
		const session = await old.tab.connect();
		expect("signIn" in session).toBe(false);
		old.tab.send({ type: "focus", id: "f1" });
		old.tab.send({ type: "group.unpin", id: "f2" });
		expect(await old.tab.next("error")).toMatchObject({
			code: "unknown_type",
			id: "f1",
		});
		expect(await old.tab.next("error")).toMatchObject({
			code: "unknown_type",
			id: "f2",
		});
		const rest: RelayMessage[] = old.tab.received.filter(
			(m) => m.type !== "ping",
		);
		expect(rest).toEqual([]);
	});

	test("a group token whose record lost its group reaches no browser", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const group = await groupOf(ctx, a);
		const { token } = await issueAccessToken(
			ctx.store,
			{
				addressId: groupAddress(group),
				app: APP,
				clientId: "https://client.example/cimd.json",
				clientName: "Test client",
			},
			{ ttlMs: 3_600_000 },
		);
		const result = await call(ctx, token, "page_info");
		expect(result.isError).toBe(true);
		expect(a.requests).toEqual([]);
	});
});

describe("pairing an AI app with a group by signing in", () => {
	async function openPage(ctx: Ctx, headers: Record<string, string> = {}) {
		const browser = new TestBrowser(ctx.relay.url, headers);
		const { verifier, challenge } = pkce();
		const page = await browser.open(
			authorizeUrl(ctx.relay.url, {
				client_id: clientId,
				redirect_uri: REDIRECT,
				code_challenge: challenge,
				resource: ctx.address,
			}),
		);
		expect(page.status).toBe(200);
		return { browser, page, verifier };
	}

	/** The authorization code of a redirect back to the AI app, for tokens. */
	async function exchange(
		ctx: Ctx,
		location: string | undefined,
		verifier: string,
	): Promise<void> {
		const code = new URL(location ?? "").searchParams.get("code") ?? "";
		const res = await postForm(`${ctx.relay.url}/token`, {
			grant_type: "authorization_code",
			code,
			redirect_uri: REDIRECT,
			code_verifier: verifier,
			client_id: clientId,
			resource: ctx.address,
		});
		expect(res.status).toBe(200);
	}

	/** Follow the provider back to the relay's callback with the browser's cookies. */
	async function viaProvider(browser: TestBrowser, location: string) {
		const atProvider = await fetch(location, { redirect: "manual" });
		const callback = atProvider.headers.get("location") ?? "";
		return browser.open(callback);
	}

	test("the pairing page of a sign-in app offers the providers beside the code; a sign-in makes one grant for the group", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		const b = await member(ctx, "Firefox");
		const { browser, page, verifier } = await openPage(ctx, {
			"user-agent":
				"Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0",
		});
		expect(page.html).toContain('name="code"');
		expect(page.html).toContain(
			'value="account.google" formnovalidate>Sign in with Google</button>',
		);
		expect(page.html).toContain("Sign in with GitHub");
		expect(page.html).not.toContain("Sign in with Microsoft");
		expect(page.headers.get("content-security-policy")).toContain(
			new URL(fakes.endpoints.googleIssuer ?? "").origin,
		);
		const redirect = await browser.submit(page, { action: "account.google" });
		expect(redirect.status).toBe(303);
		const state = new URL(redirect.location ?? "").searchParams.get("state");
		expect(state?.startsWith("account.google.")).toBe(true);
		const back = await viaProvider(browser, redirect.location ?? "");
		expect(back.status).toBe(303);
		const code = new URL(back.location ?? "").searchParams.get("code") ?? "";
		const res = await postForm(`${ctx.relay.url}/token`, {
			grant_type: "authorization_code",
			code,
			redirect_uri: REDIRECT,
			code_verifier: verifier,
			client_id: clientId,
			resource: ctx.address,
		});
		expect(res.status).toBe(200);
		const tokens = (await res.json()) as {
			access_token: string;
			refresh_token: string;
		};
		const group = await groupOf(ctx, a);
		const grants = await ctx.store.listGrants(groupAddress(group), Date.now());
		expect(grants).toHaveLength(1);
		// Any browser of the group may show it, so it is noted.
		expect(grants[0]?.browser).toBe("Firefox on Linux");
		for (const m of [a, b]) await m.group((g) => g.grants.length === 1);
		// No page of the group got a page grant.
		expect(await ctx.store.listGrants(a.tab.addressId, Date.now())).toEqual([]);
		const result = await call(ctx, tokens.access_token, "list_tabs");
		expect(
			(result.structuredContent as { browsers: unknown[] }).browsers,
		).toHaveLength(2);
		// A refresh keeps the group.
		const refreshed = await postForm(`${ctx.relay.url}/token`, {
			grant_type: "refresh_token",
			refresh_token: tokens.refresh_token,
			client_id: clientId,
		});
		expect(refreshed.status).toBe(200);
		const next = (await refreshed.json()) as { access_token: string };
		const again = await call(ctx, next.access_token, "page_info");
		expect(lastText(again)).toContain("Answered by");
	});

	test("an AI app's sign-in with an account whose browsers signed in before groups were addresses: their group joins the address's, and the AI app is connected to it (DEC-239)", async () => {
		const ctx = start();
		const legacy = legacyAccountKey("google", [
			fakes.endpoints.googleIssuer ?? "",
			defaultAccounts().google.sub,
		]);
		const a = new Member(ctx, "A", [], {
			capabilities: ["signin.v1", "signin.v2"],
		});
		const now = Date.now();
		await ctx.store.putBinding(
			{
				addressId: a.tab.addressId,
				group: legacy,
				memberId: "m_before",
				provider: "google",
				app: APP,
				label: "A",
				createdAt: now,
				expiresAt: now + 3_600_000,
				legacy: true,
			},
			16,
			now,
		);
		const session = await a.tab.connect();
		expect(session.signIn).toMatchObject({ member: "m_before", legacy: true });
		await a.group((g) => g.legacy === true && g.members.length === 1);
		const { browser, page, verifier } = await openPage(ctx);
		const redirect = await browser.submit(page, { action: "account.google" });
		const back = await viaProvider(browser, redirect.location ?? "");
		expect(back.status).toBe(303);
		await exchange(ctx, back.location, verifier);
		const email = testGroupKey("alice@gmail.example");
		const moved = await ctx.store.getBinding(a.tab.addressId, Date.now());
		expect(moved).toMatchObject({ group: email, memberId: "m_before" });
		expect(moved !== undefined && "legacy" in moved).toBe(false);
		const g = await a.group(
			(x) => x.legacy === undefined && x.grants.length === 1,
		);
		expect(g.self).toBe("m_before");
		expect(
			await ctx.store.listGrants(groupAddress(email), Date.now()),
		).toHaveLength(1);
	});

	test("Microsoft's refusal for an administrator's approval says so on the page, never in Microsoft's words (DEC-232)", async () => {
		const ctx = start({
			signIn: {
				apps: [APP],
				providers: { microsoft: fakes.clients.microsoft },
			},
			hashKey: TEST_HASH_KEY,
		});
		const text =
			"This account's organisation requires an administrator to approve tab-mcp relay first.";
		const cases: [() => void, string][] = [
			[
				() => {
					fakes.deny = "consent_required";
					fakes.denyDescription =
						"AADSTS90094: An administrator of secret-tenant has set a policy.";
				},
				text,
			],
			[
				() => {
					fakes.deny = undefined;
					fakes.denyDescription = undefined;
					fakes.tokenError = {
						error: "invalid_grant",
						error_description: "AADSTS65001: secret-tenant has not consented.",
						error_codes: [65001],
					};
				},
				text,
			],
			[
				() => {
					fakes.tokenError = { error: "invalid_grant", error_codes: [70008] };
				},
				"The sign-in with Microsoft could not be checked. Try again, or type the code.",
			],
		];
		for (const [arrange, expected] of cases) {
			arrange();
			const { browser, page } = await openPage(ctx);
			const redirect = await browser.submit(page, {
				action: "account.microsoft",
			});
			const back = await viaProvider(browser, redirect.location ?? "");
			expect(back.html).toContain(expected.replaceAll("'", "&#39;"));
			expect(back.html).not.toContain("secret-tenant");
			if (expected === text) expect(back.status).toBe(403);
		}
	});

	test("an account without a signed-in browser pairs nothing and says what to do", async () => {
		const ctx = start();
		const { browser, page } = await openPage(ctx);
		const redirect = await browser.submit(page, { action: "account.google" });
		const back = await viaProvider(browser, redirect.location ?? "");
		expect(back.status).toBe(403);
		expect(back.html).toContain(
			"No browser is signed in with alice@gmail.example. In the tab-mcp browser extension, sign in with the same e-mail address (with Google, Microsoft or GitHub), then sign in here again, or type the code.",
		);
	});

	test("GitHub with the address a browser signed in with at Google pairs with that group (DEC-239)", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		fakes.github = {
			id: 1001,
			login: "alice",
			emails: [{ email: "Alice@Gmail.example", primary: true, verified: true }],
		};
		const { browser, page, verifier } = await openPage(ctx);
		const redirect = await browser.submit(page, { action: "account.github" });
		const back = await viaProvider(browser, redirect.location ?? "");
		expect(back.status).toBe(303);
		await exchange(ctx, back.location, verifier);
		await a.group((g) => g.grants.length === 1);
	});

	test("GitHub with several verified addresses: the relay's page asks which, then pairs with that address's group (DEC-239)", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		fakes.github = {
			id: 1001,
			login: "alice",
			emails: [
				{ email: "alice@github.example", primary: true, verified: true },
				{ email: "alice@unverified.example", primary: false, verified: false },
				{ email: "alice@gmail.example", primary: false, verified: true },
			],
		};
		const { browser, page, verifier } = await openPage(ctx);
		const redirect = await browser.submit(page, { action: "account.github" });
		const choice = await viaProvider(browser, redirect.location ?? "");
		expect(choice.status).toBe(200);
		expect(choice.html).toContain("Which e-mail address is yours here?");
		expect(choice.html).toContain(
			'<input type="radio" name="email" value="alice@github.example" required checked>',
		);
		expect(choice.html).toContain('value="alice@gmail.example"');
		expect(choice.html).not.toContain("alice@unverified.example");
		expect(choice.html).toContain(
			'value="account.pick">Use this address</button>',
		);
		// No code field and no provider buttons while it asks.
		expect(choice.html).not.toContain('name="code"');
		expect(choice.html).not.toContain("Sign in with Google");
		// An address it did not offer: refused, and the choice is spent.
		const wrong = await browser.submit(choice, {
			action: "account.pick",
			email: "mallory@evil.example",
		});
		expect(wrong.status).toBe(400);
		expect(wrong.html).toContain(
			"This choice has expired or was already made.",
		);
		const late = await browser.submit(choice, {
			action: "account.pick",
			email: "alice@gmail.example",
		});
		expect(late.status).toBe(400);
		// Again, and this time the address of the browser's group.
		const again = await browser.submit(late, { action: "account.github" });
		const asked = await viaProvider(browser, again.location ?? "");
		const paired = await browser.submit(asked, {
			action: "account.pick",
			email: "alice@gmail.example",
		});
		expect(paired.status).toBe(303);
		await exchange(ctx, paired.location, verifier);
		await a.group((g) => g.grants.length === 1);
		expect(ctx.logs.lines.join("\n")).not.toContain("alice@");
	});

	test("an account without a verified address pairs nothing and says why (DEC-239)", async () => {
		const ctx = start();
		fakes.github = {
			id: 1001,
			login: "alice",
			emails: [
				{ email: "alice@github.example", primary: true, verified: false },
			],
		};
		const { browser, page } = await openPage(ctx);
		const redirect = await browser.submit(page, { action: "account.github" });
		const back = await viaProvider(browser, redirect.location ?? "");
		expect(back.status).toBe(400);
		expect(back.html).toContain(
			"This account has no verified e-mail address, so tab-mcp cannot tell who you are. Verify one at GitHub, or sign in with another provider, or type the code.",
		);
	});

	test("a group whose browsers are all offline still pairs", async () => {
		const ctx = start();
		const a = await member(ctx, "work Chrome");
		a.tab.close();
		await waitFor(() => ctx.relay.sessionCount === 0, "the session to end");
		const { browser, page } = await openPage(ctx);
		const redirect = await browser.submit(page, { action: "account.google" });
		const back = await viaProvider(browser, redirect.location ?? "");
		expect(back.status).toBe(303);
		expect(
			new URL(back.location ?? "").searchParams.get("code"),
		).not.toBeNull();
	});

	test("an app that may not sign in, or a relay without sign-in, shows the code alone", async () => {
		const ctx = start({
			signIn: {
				apps: ["other-app"],
				providers: { google: fakes.clients.google },
			},
			hashKey: TEST_HASH_KEY,
		});
		const { page } = await openPage(ctx);
		expect(page.html).not.toContain("Sign in with");
	});
});

describe("sign-ins of before groups were addresses keep working (DEC-239, owner 2026-12-18)", () => {
	const dir = mkdtempSync(join(tmpdir(), "tab-mcp-legacy-"));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	test("a schema 8 file opens under 9: its browsers stay signed in and its AI app's grant still reaches them; the account's next sign-in moves them and the grant into the address's group", async () => {
		const path = join(dir, "v8.db");
		await new SqliteTokenStore(path).close();
		// The file as a relay of schema 8 left it.
		const v8 = new Database(path, { strict: true });
		v8.run("ALTER TABLE bindings DROP COLUMN legacy");
		v8.run("DROP TABLE hash_key");
		v8.run("PRAGMA user_version = 8");
		const legacy = legacyAccountKey("google", [
			fakes.endpoints.googleIssuer ?? "",
			defaultAccounts().google.sub,
		]);
		const secrets = { A: newSecret(), B: newSecret() };
		const until = Date.now() + 3_600_000;
		for (const [name, id] of [
			["A", "m_a"],
			["B", "m_b"],
		] as const) {
			v8.query(
				`INSERT INTO bindings (address_id, group_key, member_id, provider, app, label, created_at, expires_at)
				VALUES ($address, $group, $member, 'google', $app, $label, 1, $until)`,
			).run({
				address: addressIdFromSecret(secrets[name], APP),
				group: legacy,
				member: id,
				app: APP,
				label: name,
				until,
			});
		}
		v8.close();
		const sqlite = new SqliteTokenStore(path);
		const { token } = await issueAccessToken(
			sqlite,
			{
				addressId: groupAddress(legacy),
				app: APP,
				clientId: "https://client.example/cimd.json",
				clientName: "Test client",
				group: legacy,
			},
			{ ttlMs: 3_600_000 },
		);
		const ctx = start({ store: sqlite });
		const a = new Member(ctx, "A", [], {
			secret: secrets.A,
			capabilities: ["signin.v1"],
		});
		const b = new Member(ctx, "B", [], {
			secret: secrets.B,
			capabilities: ["signin.v1", "signin.v2"],
		});
		// A signin.v1 extension sees no difference; a signin.v2 one is told.
		expect((await a.tab.connect()).signIn).toEqual({
			providers: expect.any(Array),
			member: "m_a",
		});
		expect((await b.tab.connect()).signIn).toMatchObject({
			member: "m_b",
			legacy: true,
		});
		const seenByA = await a.group((g) => g.members.every((x) => x.online));
		expect("legacy" in seenByA).toBe(false);
		await b.group((g) => g.legacy === true && g.members.every((x) => x.online));
		// The AI app of before reaches them.
		const before = await call(ctx, token, "page_info", { tab: "m_b:7" });
		expect(before.structuredContent?.["browser"]).toBe("B");

		// A third browser signs in with the same Google account.
		const c = await member(ctx, "C");
		const email = testGroupKey("alice@gmail.example");
		for (const m of [a, b]) {
			const moved = await sqlite.getBinding(m.tab.addressId, Date.now());
			expect(moved?.group).toBe(email);
			expect(moved !== undefined && "legacy" in moved).toBe(false);
		}
		expect(await sqlite.listBindings(legacy, Date.now())).toEqual([]);
		const seenByB = await b.group(
			(g) => g.members.length === 3 && g.grants.length === 1,
		);
		expect("legacy" in seenByB).toBe(false);
		expect(seenByB.self).toBe("m_b");
		await a.group((g) => g.members.length === 3);
		await c.group((g) => g.members.length === 3 && g.grants.length === 1);
		expect(
			ctx.logs.events("signin.merged").map((e) => [e["members"], e["tokens"]]),
		).toEqual([[2, 1]]);
		// The same token: its grant is the address's group's now.
		const after = await call(ctx, token, "page_info", { tab: "m_a:7" });
		expect(after.structuredContent?.["browser"]).toBe("A");
		expect(
			await sqlite.listGrants(groupAddress(email), Date.now()),
		).toHaveLength(1);
		expect(await sqlite.listGrants(groupAddress(legacy), Date.now())).toEqual(
			[],
		);
	});
});
