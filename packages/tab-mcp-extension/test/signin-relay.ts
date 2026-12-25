/**
 * A relay with browser sign-in (DEC-231) for the extension's sign-in
 * end-to-end tests (extension-signin.browser.test.ts,
 * firefox-signin-*.browser.test.ts): a real relay of this repository in the
 * test process, on 127.0.0.1, with the relay's own fakes of Google,
 * Microsoft and GitHub (packages/tab-mcp/test/signin-fixture.ts) as its
 * providers. The extension signs in there as a person would: the panel's
 * button, a normal tab at the relay's `/signin`, the provider, the relay's
 * callback and the extension's own `signin.html`.
 */

import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { groupAddress } from "../../tab-mcp/src/address.ts";
import { createLogger } from "../../tab-mcp/src/log.ts";
import { createTestRelay, type Relay } from "../../tab-mcp/src/relay.ts";
import { MemoryTokenStore } from "../../tab-mcp/src/store/memory.ts";
import { issueAccessToken } from "../../tab-mcp/src/test-token.ts";
import {
	type CimdServer,
	startCimdServer,
	testUrls,
} from "../../tab-mcp/test/oauth-helpers.ts";
import { signingKey } from "../../tab-mcp/test/oidc-fixture.ts";
import {
	type FakeProviders,
	startFakeProviders,
	TEST_HASH_KEY,
} from "../../tab-mcp/test/signin-fixture.ts";

/**
 * Auto-connect's issuers (iteration 55) on a test server of the relay's own
 * tests (https on loopback, its certificate trusted by the relay alone): one
 * that answers, one that does not, and the operator's own.
 */
export interface TestIssuers {
	/** A Claude-like organisation: discovery document and keys. */
	acme: string;
	/** Of the user's pattern's form, nothing there: `not_found`. */
	missing: string;
	/** The relay's operator's offer ("Allow"), named "Acme's Claude". */
	operator: string;
	/** The user pattern's example, as the relay shows it. */
	example: string;
}

export interface SignInRelay {
	relay: Relay;
	/** With `autoConnect`: the issuers it accepts. */
	issuers?: TestIssuers;
	/** The relay's token store: the bindings of the signed-in browsers, the tokens. */
	store: MemoryTokenStore;
	/** For the panel's relay setting: `http://127.0.0.1:<port>`. */
	url: string;
	fakes: FakeProviders;
	/** The relay's log lines (info and up), for a failure's message. */
	logs: string[];
	/** The fakes as they started: what a test changed goes. */
	reset(): void;
	stop(): Promise<void>;
}

/** `autoConnect`: the relay offers auto-connect, with test issuers (`issuers`). */
export async function startSignInRelay(
	options: { autoConnect?: boolean } = {},
): Promise<SignInRelay> {
	const fakes = await startFakeProviders();
	const logs: string[] = [];
	const store = new MemoryTokenStore();
	let cimd: CimdServer | undefined;
	let issuers: TestIssuers | undefined;
	if (options.autoConnect) {
		const server = await startCimdServer();
		cimd = server;
		const key = await signingKey("ES256", "e1");
		const keys = server.serve("/issuer-keys.json", { keys: [key.publicJwk] });
		const serveIssuer = (path: string) => {
			const issuer = `${server.origin}${path}`;
			server.serve(`${path}/.well-known/openid-configuration`, {
				issuer,
				jwks_uri: keys,
			});
			return issuer;
		};
		issuers = {
			acme: serveIssuer("/issuers/acme"),
			missing: `${server.origin}/issuers/missing`,
			operator: serveIssuer("/operator"),
			example: `${server.origin}/issuers/…`,
		};
	}
	const relay = createTestRelay(
		{
			development: true,
			port: 0,
			host: "127.0.0.1",
			allowedOrigins: "*",
			store,
			logger: createLogger("info", (line) => {
				logs.push(line);
				if (logs.length > 200) logs.shift();
			}),
			signIn: {
				apps: ["tab-mcp-extension", "tab-mcp-extension-firefox"],
				providers: {
					google: fakes.clients.google,
					github: fakes.clients.github,
				},
			},
			hashKey: TEST_HASH_KEY,
			...(cimd === undefined || issuers === undefined
				? {}
				: {
						idJagUserIssuers: [
							{ pattern: `${cimd.origin}/issuers/*`, name: "Claude" },
						],
						idJagIssuers: [
							{
								issuer: issuers.operator,
								name: "Acme's Claude",
								domains: ["gmail.example"],
							},
						],
					}),
		},
		{
			signInEndpoints: fakes.endpoints,
			...(cimd === undefined
				? {}
				: {
						cimdUrls: testUrls(cimd.ca),
						cimdIssuerHosts: [new URL(cimd.origin).host],
					}),
		},
	);
	const google = structuredClone(fakes.google);
	const github = structuredClone(fakes.github);
	return {
		relay,
		...(issuers === undefined ? {} : { issuers }),
		store,
		url: relay.url,
		fakes,
		logs,
		reset() {
			fakes.deny = undefined;
			fakes.denyDescription = undefined;
			fakes.hold = undefined;
			fakes.tamper = undefined;
			fakes.tokenError = undefined;
			fakes.githubTokenError = undefined;
			fakes.google = structuredClone(google);
			fakes.github = structuredClone(github);
		},
		async stop() {
			await relay.stop();
			await fakes.stop();
			await cimd?.stop();
		},
	};
}

/**
 * An AI app connected to all the browsers signed in with the account of the
 * page of `app` connected now (a group grant, DEC-232): its token written
 * straight into the relay's store, as if it had signed in with the account
 * on the AI app's sign-in page (the relay's own tests do that part).
 */
export async function groupClient(
	signIn: SignInRelay,
	app: string,
): Promise<Client> {
	const [page] = signIn.relay.pagesOf(app);
	const binding =
		page === undefined
			? undefined
			: await signIn.store.getBinding(page, Date.now());
	if (binding === undefined)
		throw new Error(`no page of "${app}" is signed in at the relay`);
	const { token } = await issueAccessToken(
		signIn.store,
		{
			addressId: groupAddress(binding.group),
			app,
			clientId: "https://client.example/cimd.json",
			clientName: "Group test AI",
			group: binding.group,
		},
		{ ttlMs: 3_600_000 },
	);
	const client = new Client(
		{ name: "signin-e2e", version: "1.0.0" },
		{ versionNegotiation: { mode: { pin: "2026-07-28" } } },
	);
	await client.connect(
		new StreamableHTTPClientTransport(new URL(signIn.relay.addressFor(app)), {
			requestInit: { headers: { authorization: `Bearer ${token}` } },
		}),
	);
	return client;
}

export interface CallResult {
	content: { type: string; text?: string }[];
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
}

export const callTool = (
	client: Client,
	name: string,
	args: Record<string, unknown> = {},
) => client.callTool({ name, arguments: args }) as Promise<CallResult>;

/** The group's list_tabs, as the relay joins the browsers' answers. */
export async function listTabs(client: Client): Promise<{
	tabs: { tab: string; browser: string }[];
	browsers: { member: string; browser: string; online: boolean }[];
}> {
	const result = await callTool(client, "list_tabs");
	if (result.isError)
		throw new Error(`list_tabs failed: ${JSON.stringify(result.content)}`);
	return result.structuredContent as Awaited<ReturnType<typeof listTabs>>;
}

/** A promise and what settles it: `fakes.hold` until the test lets go. */
export function gate(): { promise: Promise<void>; open: () => void } {
	let open = () => {};
	const promise = new Promise<void>((resolve) => {
		open = resolve;
	});
	return { promise, open };
}

/**
 * The sign-in page's answer, once it shows one: `{ ok, text }`, or the
 * addresses it offers to choose from (DEC-239): `{ choose: [...] }`.
 */
export const PAGE_ANSWER = `(() => {
	const status = document.getElementById("signin-status");
	const problem = document.getElementById("signin-problem");
	const form = document.getElementById("signin-choice");
	if (!status || !problem) return false;
	if (form && !form.hidden) return { choose: [...form.querySelectorAll("#choice-list input")].map((i) => i.value) };
	if (!problem.hidden) return { ok: false, text: problem.textContent };
	return !status.hidden && status.textContent !== "Finishing the sign-in…" && { ok: true, text: status.textContent };
})()`;

/** On the sign-in page's choice: take `email` and click "Use this address"; whether it was offered. */
export const PICK = (email: string) => `(() => {
	const input = [...document.querySelectorAll("#choice-list input")].find((i) => i.value === ${JSON.stringify(email)});
	if (!input) return false;
	input.click();
	document.getElementById("choice-use").click();
	return true;
})()`;

/** The fake GitHub account with two verified addresses, the primary first (DEC-239). */
export function twoAddresses(signIn: SignInRelay, other: string): void {
	signIn.fakes.github.emails = [
		{
			email: "alice@github.example",
			primary: true,
			verified: true,
			visibility: "private",
		},
		{ email: other, primary: false, verified: true, visibility: null },
		{
			email: "old@github.example",
			primary: false,
			verified: false,
			visibility: null,
		},
	];
}

/** What the panel's "Your browsers" card shows, for the assertions. */
export const ACCOUNT_VIEW = `(() => {
	const shown = (id) => { const e = document.getElementById(id); return e && !e.hidden ? e.textContent : null; };
	return {
		card: !document.getElementById("account").hidden,
		buttons: document.getElementById("sign-in").hidden ? [] : [...document.querySelectorAll("#sign-in button")].map((b) => b.dataset.provider),
		pending: shown("sign-in-pending"),
		signedIn: shown("signed-in"),
		addressNote: shown("address-note"),
		legacy: shown("legacy") === null ? null : document.getElementById("legacy-note").textContent,
		signInAgain: shown("legacy") === null ? null : shown("sign-in-again"),
		// A sign-in's problem by its buttons (under Connect your AI app), the group's in Your browsers.
		problem: shown("sign-in-problem") ?? shown("account-problem"),
		notice: shown("account-notice-box") === null ? null : document.getElementById("account-notice").textContent,
		members: [...document.querySelectorAll("#members li")].map((li) => li.querySelector(".app")?.textContent ?? li.textContent),
		signOut: document.querySelector("#members [data-sign-out]") !== null,
	};
})()`;

/** What Settings > Auto-connect shows (iteration 55), for the assertions. */
export const AUTO_CONNECT_VIEW = `(() => {
	const shown = (id) => { const e = document.getElementById(id); return e && !e.hidden ? e.textContent : null; };
	return {
		shown: !document.getElementById("auto-connect").hidden,
		what: shown("auto-connect-what"),
		who: shown("auto-connect-who"),
		trusts: [...document.querySelectorAll("#trusts li .app")].map((e) => e.textContent),
		offers: document.getElementById("operator-issuers").hidden ? [] : [...document.querySelectorAll("#operator-issuers li button")].map((b) => b.dataset.offer),
		form: !document.getElementById("trust-form").hidden,
		confirm: shown("trust-confirm") === null ? null : [shown("trust-confirm-text"), shown("trust-confirm-url")],
		pending: shown("trust-pending"),
		problem: shown("trust-problem"),
	};
})()`;

export interface AutoConnectView {
	shown: boolean;
	what: string | null;
	who: string | null;
	trusts: string[];
	offers: string[];
	form: boolean;
	confirm: [string, string] | null;
	pending: string | null;
	problem: string | null;
}

/** Type `issuer` into "Add organisation" and submit it, as a paste and Enter. */
export const ADD_ORGANISATION = (issuer: string) => `(() => {
	const field = document.getElementById("trust-issuer");
	field.value = ${JSON.stringify(issuer)};
	field.dispatchEvent(new Event("input"));
	document.getElementById("trust-form").requestSubmit();
	return true;
})()`;

/** This browser's member id, from its own row in "Your browsers". */
export const SELF_ID = `[...document.querySelectorAll("#members li")].find((li) => li.querySelector(".badge.self") !== null)?.dataset.member`;

export interface AccountView {
	card: boolean;
	buttons: string[];
	pending: string | null;
	signedIn: string | null;
	addressNote: string | null;
	/** A sign-in of before (DEC-239): why to sign in again, and its button. */
	legacy: string | null;
	signInAgain: string | null;
	problem: string | null;
	notice: string | null;
	members: string[];
	signOut: boolean;
}

/** The sign-in button of `provider`, once it takes clicks (its wait is over). */
export const signInButton = (provider: string) =>
	`#sign-in button[data-provider="${provider}"]`;
export const READY = (selector: string) =>
	`(() => { const b = document.querySelector(${JSON.stringify(selector)}); return b !== null && b.getAttribute("aria-disabled") !== "true" && !document.body.hasAttribute("data-quiet"); })()`;
