/**
 * A gallery of the side panel's states, for a review of its look: the real
 * built panel (its index.html, style.css and bundled main.ts, the store
 * build's) in Chrome for Testing, as wide as the side panel and as tall as
 * the panel's content, light and dark. A stub of the few `chrome` APIs the
 * panel uses stands in for the worker: it hands the panel each state as the
 * worker's port would (and "Recent activity" its rows, a question its
 * arguments), and some states then click in the panel (Rename, Remove, the
 * questions' dialog comes by itself). One PNG per state and scheme,
 * `NN-<state>-light.png` and `-dark.png`. Then the extension's sign-in page
 * (`signin.html`) with what it shows for the worker's answers: the choice
 * of an address (DEC-239), a refusal, signed in.
 *
 *   bun scripts/panel-gallery.ts [--out <dir>] [--only <name-part>]
 *
 * Writes to `out/gallery/` by default (git-ignored). Holds the browser lock,
 * as the browser tests and scripts/screenshots.ts do.
 */

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { holdBrowserLock } from "../../../test/browser-lock.ts";
import type {
	CallView,
	ControlView,
	PanelState,
	QuestionSummary,
	QuestionView,
	SignInView,
	TabView,
	ToolDetails,
	ToolView,
} from "../src/protocol.ts";
import {
	noVerifiedEmailText,
	REKEYED,
	SIGNED_IN_PAGE,
} from "../src/worker/signin.ts";
import { Browser, findChromeForTesting, type Page } from "../test/browser.ts";
import { build } from "./build.ts";

const { values } = parseArgs({
	options: { out: { type: "string" }, only: { type: "string" } },
});
const ROOT = join(import.meta.dir, "..");
const OUT = resolve(values.out ?? join(ROOT, "out/gallery"));

/**
 * Chrome's and Edge's side panel, which is never narrower: Chromium's
 * `SidePanelEntry::kSidePanelDefaultContentWidth` (360), the minimum.
 */
const WIDTH = 360;
/**
 * Firefox's narrowest sidebar, its content as measured in Firefox 160:
 * 194 px with the new sidebar (`sidebar.revamp`, the default; its
 * `min-width` is `--size-layout-small`, 200 px), 162 px with the classic
 * one (`min-width: 14em` at 12 px).
 */
const FIREFOX_MIN = 194;
const FIREFOX_CLASSIC_MIN = 162;

const ORIGIN = "https://panel.test";
const RELAY = "https://tab-mcp.ractive.ch";
const ADDRESS = `${RELAY}/s/Zk3vQ9xR2mT8wLp4nB7cYd/mcp`;
const NOW = Date.now();

/** What the stand-in answers a tool's "Details" with. */
const DETAILS: ToolDetails = {
	description:
		"Searches the shop's catalogue and returns the matching products with their prices.\nResults are sorted by relevance.",
	input: [
		{
			name: "query",
			type: "text",
			required: true,
			description: "What to search for, in the shop's language.",
		},
		{
			name: "category",
			type: 'one of "tea", "coffee", "cups"',
			required: false,
			description: "Only products of this category.",
		},
		{ name: "limit", type: "whole number", required: false, description: "" },
		{
			name: "filters",
			type: "object",
			required: false,
			description: "Narrow the results.",
			fields: [
				{
					name: "in_stock",
					type: "true or false",
					required: false,
					description: "Only products that can be ordered now.",
				},
				{
					name: "price",
					type: "object",
					required: false,
					description: "",
					fields: [
						{ name: "min", type: "number", required: false, description: "" },
						{ name: "max", type: "number", required: false, description: "" },
					],
				},
			],
		},
	],
};

/** The stand-in for the worker and Chrome, run before the panel's module. */
const STUB = `(() => {
	let deliver = () => {};
	const sent = [];
	window.__gallery = { calls: [], ready: false, sent };
	const port = {
		postMessage(m) {
			sent.push(m);
			if (m && m.type === "calls" && m.open)
				setTimeout(() => deliver({ type: "calls", calls: window.__gallery.calls }), 0);
			if (m && m.type === "tool-details")
				setTimeout(() => deliver({ type: "tool-details", tabId: m.tabId, name: m.name, details: window.__gallery.details }), 0);
		},
		onMessage: { addListener(l) { deliver = l; window.__gallery.ready = true; } },
		onDisconnect: { addListener() {} },
		disconnect() {},
	};
	window.__gallery.post = (m) => deliver(m);
	const event = { addListener() {}, removeListener() {} };
	window.chrome = {
		windows: {
			getCurrent: async () => ({ id: 1 }),
			onFocusChanged: { addListener: () => {} },
		},
		runtime: { id: "gallery", connect: () => port, getURL: (p) => "${ORIGIN}/" + p },
		permissions: { contains: async () => true, request: async () => false, remove: async () => true, onAdded: event, onRemoved: event },
		sidePanel: { open: async () => {} },
	};
	// The sign-in page: the worker's answer for its query (PAGES below).
	const answers = ${JSON.stringify({
		"?gallery=choose": {
			ok: true,
			text: "",
			choose: {
				provider: "GitHub",
				emails: ["ada.lovelace@gmail.com", "ada@analytical-engine.example"],
			},
		},
		"?gallery=no-email": { ok: false, text: noVerifiedEmailText("GitHub") },
		"?gallery=done": { ok: true, text: SIGNED_IN_PAGE },
	})};
	window.chrome.runtime.sendMessage = async (m) => {
		const a = answers[m.search];
		return a && a.choose ? { ...a, choose: { ...a.choose, expiresAt: Date.now() + 120000 } } : a;
	};
})();`;

/** The sign-in page's pictures (`signin.html`): its query names the worker's answer (STUB). */
const PAGES: { name: string; search: string }[] = [
	{ name: "signin-page-choose-address", search: "?gallery=choose" },
	{ name: "signin-page-no-verified-email", search: "?gallery=no-email" },
	{ name: "signin-page-signed-in", search: "?gallery=done" },
];

/** The sign-in page is a tab of its own, wider than the panel. */
const PAGE_WIDTH = 720;

// --- The states ---------------------------------------------------------------

const tool = (
	name: string,
	readOnly: boolean,
	title?: string,
	{ consequential = false, offered = true } = {},
): ToolView => ({
	name,
	readOnly,
	consequential,
	offered,
	...(title ? { title } : {}),
});

const SHOP_TOOLS = [
	tool("search_products", true, "Search products"),
	tool("get_cart", true, undefined, { offered: false }),
	tool("add_to_cart", false, "Add to cart"),
	tool("place_order", false, "Place the order", { consequential: true }),
];

const shopTab = (tools = SHOP_TOOLS): TabView => ({
	tabId: 7,
	title: "Wool socks, 3 pairs – Example Shop",
	host: "shop.example",
	origin: "https://shop.example",
	access: "",
	webmcp: { available: true, tools: tools.length },
	tools,
	canAllow: true,
});

const controlView = (more: Partial<ControlView> = {}): ControlView => ({
	origin: "https://shop.example",
	host: "shop.example",
	level: 1,
	granted: true,
	...more,
});

const CLAUDE = { grantId: "g_claude", name: "Claude", host: "claude.ai" };
const CHATGPT = { grantId: "g_chatgpt", name: "ChatGPT", host: "chatgpt.com" };
const PROVIDERS = [
	{ id: "google", name: "Google" },
	{ id: "microsoft", name: "Microsoft" },
	{ id: "github", name: "GitHub" },
];
const SELF = "m_self000000000000";
const WORK = "m_work000000000000";
const LAPTOP = "m_laptop0000000000";

function base(more: Partial<PanelState> = {}): PanelState {
	return {
		relay: RELAY,
		status: "on",
		address: ADDRESS,
		grants: [CLAUDE],
		pairing: false,
		calling: false,
		recentCalls: 4,
		allSites: true,
		questions: [],
		expired: [],
		tab: shopTab(),
		...more,
	};
}

const pairingOpen = (more: Partial<PanelState> = {}): PanelState =>
	base({
		status: "waiting",
		grants: [],
		pairing: true,
		code: "4H7K-92QX",
		recentCalls: 0,
		...more,
	});

const signedIn = (more: Partial<SignInView> = {}): SignInView => ({
	providers: [],
	connected: true,
	account: {
		providerName: "Google",
		displayName: "ada.lovelace@gmail.com",
		address: true,
	},
	// Not first in the relay's order: the panel puts this browser first.
	members: [
		{
			id: WORK,
			label: "Chrome · work",
			online: true,
			self: false,
			providerName: "Microsoft",
		},
		{
			id: SELF,
			label: "Chrome on macOS",
			online: true,
			self: true,
			providerName: "Google",
		},
		{
			id: LAPTOP,
			label: "Firefox on Linux",
			online: false,
			self: false,
			providerName: "GitHub",
		},
	],
	ways: ["Google", "Microsoft", "GitHub"],
	grants: [CHATGPT],
	...more,
});

/** The same AI app several times: told apart by the user's names and by the browser. */
const CODE = { name: "Claude Code", host: "claude.ai" };
const SEVERAL_APPS = base({
	renameApps: true,
	grants: [
		{
			...CODE,
			grantId: "g_code1",
			label: "Work laptop",
			browser: "Firefox on macOS",
		},
	],
	signIn: signedIn({
		grants: [
			{ ...CODE, grantId: "g_code2", browser: "Chrome on Windows" },
			{ ...CODE, grantId: "g_code3" },
			CHATGPT,
			{
				grantId: "g_auto",
				name: "Claude",
				host: "claude.ai",
				autoConnect: { issuer: "https://identity.example/acme", name: "Acme" },
			},
		],
	}),
});

const OPEN_APPS = `document.getElementById("apps-fold").open = true; document.getElementById("apps-fold").scrollIntoView()`;

/** Settings > Auto-connect (iteration 55), as the hosted relay would offer it. */
const ORG = "https://identity.anthropic.com/issuers/9f3c1e2a-acme";
const autoConnect = (
	more: Partial<NonNullable<SignInView["autoConnect"]>> = {},
): NonNullable<SignInView["autoConnect"]> => ({
	kinds: [
		{ name: "Claude", example: "https://identity.anthropic.com/issuers/…" },
		{ name: "ChatGPT", example: "https://auth.openai.com/issuers/…" },
	],
	provider: "google",
	operator: [],
	trusts: [
		{
			issuer: ORG,
			name: "Claude",
			addedAt: "2026-12-19T10:00:00.000Z",
			addedBy: WORK,
			addedByLabel: "Chrome · work",
			addedHere: false,
		},
	],
	maxTrusts: 8,
	...more,
});
/** The panel with Settings open, signed in with auto-connect. */
const withAutoConnect = (
	auto: NonNullable<SignInView["autoConnect"]>,
	more: Partial<SignInView> = {},
): PanelState =>
	base({
		signIn: signedIn({
			autoConnect: auto,
			grants: [
				{
					grantId: "g_auto",
					name: "Claude",
					host: "claude.ai",
					autoConnect: { issuer: ORG, name: "Claude" },
				},
			],
			...more,
		}),
	});
const OPEN_SETTINGS = `document.querySelector("details.settings").open = true; document.getElementById("auto-connect").scrollIntoView()`;

const BUSY = base({
	signIn: signedIn({
		notice:
			"“Firefox on Linux” signed in with your e-mail address and is now one of your browsers. If this was not you, remove it below.",
	}),
	target: { browser: { label: "Chrome on macOS", self: true } },
});

const question = (q: Partial<QuestionView>): QuestionView => ({
	id: "q1",
	app: "Claude",
	host: "claude.ai",
	tool: "place_order",
	title: "Place the order",
	origin: "https://shop.example",
	args: JSON.stringify({ items: [{ sku: "SOCK-3", qty: 1 }], express: true }),
	site: true,
	expiresAt: NOW + 55_000,
	...q,
});

/** A question as the state lists it: its arguments come in `question-args`. */
const summary = ({ args: _, ...q }: QuestionView): QuestionSummary => q;

const CALLS: CallView[] = [
	{
		id: 4,
		at: NOW - 20_000,
		app: "Claude",
		host: "claude.ai",
		tool: "place_order",
		site: "https://shop.example",
		args: '{"items":[{"sku":"SOCK-3","qty":1}],"express":true}',
		state: "declined",
	},
	{
		id: 3,
		at: NOW - 60_000,
		app: "Claude",
		host: "claude.ai",
		tool: "add_to_cart",
		site: "https://shop.example",
		args: '{"sku":"SOCK-3","qty":1}',
		state: "ok",
		allowed: "always",
	},
	{
		id: 2,
		at: NOW - 90_000,
		app: "ChatGPT",
		host: "chatgpt.com",
		tool: "search_products",
		site: "https://shop.example",
		args: '{"query":"wool socks"}',
		state: "ok",
	},
	{
		id: 1,
		at: NOW - 120_000,
		app: "Claude",
		host: "claude.ai",
		tool: "page_info",
		args: "{}",
		state: "failed",
		error: "The page did not answer in 5 s.",
	},
];

interface Shot {
	name: string;
	state: PanelState;
	/** What runs in the panel after the state came (clicks). */
	click?: string;
	/** A question's arguments, before the state (`question-args`). */
	args?: { id: string; args: string }[];
	widths?: number[];
	/**
	 * The panel's height, as a window gives it (iteration 61: what fits in
	 * 880 and 700 px); without it, as tall as the content.
	 */
	heights?: number[];
}

const SHOTS: Shot[] = [
	{
		name: "off-first-run",
		state: base({
			status: "off",
			grants: [],
			recentCalls: 0,
			allSites: false,
			tab: shopTab(),
		}),
	},
	{ name: "pairing-no-sign-in", state: pairingOpen() },
	{
		name: "sign-in-box-signed-out",
		state: pairingOpen({ signIn: { providers: PROVIDERS, connected: true } }),
	},
	{
		name: "sign-in-pending",
		state: pairingOpen({
			signIn: { providers: PROVIDERS, connected: true, pending: "Google" },
		}),
	},
	{
		name: "sign-in-failed",
		state: pairingOpen({
			signIn: {
				providers: PROVIDERS,
				connected: true,
				problem:
					"Google did not sign you in: the sign-in was cancelled or refused.",
			},
		}),
	},
	{
		name: "sign-in-no-verified-email",
		state: pairingOpen({
			signIn: {
				providers: PROVIDERS,
				connected: true,
				problem: noVerifiedEmailText("GitHub"),
			},
		}),
	},
	{
		name: "signed-out-rekeyed",
		state: pairingOpen({
			signIn: { providers: PROVIDERS, connected: true, notice: REKEYED },
		}),
	},
	{
		name: "signed-in-legacy",
		state: base({
			signIn: signedIn({
				account: { providerName: "GitHub", displayName: "adalovelace" },
				legacy: { provider: "github" },
				grants: [],
			}),
			target: { browser: { label: "Chrome on macOS", self: true } },
		}),
	},
	{
		name: "signed-in-pairing-open",
		state: pairingOpen({
			signIn: signedIn({ grants: [] }),
			target: { browser: { label: "Chrome on macOS", self: true } },
		}),
	},
	{
		name: "signed-in-code-asked",
		state: pairingOpen({
			signIn: signedIn({ grants: [] }),
			target: { browser: { label: "Chrome on macOS", self: true } },
		}),
		click: `document.getElementById("code-instead-button").click()`,
	},
	{ name: "signed-in-busy", state: BUSY },
	{
		name: "app-names",
		state: SEVERAL_APPS,
		click: OPEN_APPS,
		widths: [WIDTH, FIREFOX_MIN],
	},
	{
		name: "app-names-renaming",
		state: SEVERAL_APPS,
		click: `${OPEN_APPS}; document.querySelector('[data-rename-app="g_code2"]').click()`,
		widths: [WIDTH, FIREFOX_MIN],
	},
	{
		name: "renaming-member",
		state: BUSY,
		click: `document.querySelector('[data-rename="${WORK}"]').click()`,
	},
	{
		name: "remove-armed",
		state: BUSY,
		click: `document.querySelector('[data-remove="${WORK}"]').click()`,
	},
	{
		name: "pinned-with-tools",
		state: base({ target: { pinned: { tabId: 7 } } }),
	},
	{
		name: "pinned-not-in-front",
		state: base({
			target: {
				pinned: { tabId: 7 },
				front: { tabId: 9, name: "news.example", canPin: true },
			},
		}),
	},
	{
		name: "pin-in-another-browser",
		state: base({
			signIn: signedIn(),
			tab: {
				title: "A tab in Chrome · work",
				host: "",
				access: "",
				tools: [],
				canAllow: false,
			},
			target: {
				elsewhere: true,
				front: { tabId: 9, name: "shop.example", canPin: true },
				browser: { label: "Chrome · work", self: false },
			},
		}),
	},
	{
		name: "page-without-tools",
		state: base({
			tab: {
				...shopTab([]),
				title: "Example News",
				host: "news.example",
				origin: "https://news.example",
				webmcp: { available: true, tools: 0 },
			},
		}),
	},
	{
		name: "page-cannot-offer-tools",
		state: base({
			tab: {
				...shopTab([]),
				title: "Example News",
				host: "news.example",
				origin: "https://news.example",
				webmcp: { available: false, tools: 0 },
			},
		}),
		click: `document.querySelector("#no-webmcp summary").click()`,
	},
	{
		name: "site-tools-allowed",
		state: base({ tab: { ...shopTab(), siteAllowed: true } }),
	},
	{
		name: "tool-details-open",
		state: base(),
		click: `document.querySelector("button.info").click()`,
	},
	{
		name: "own-site",
		state: base({
			tab: {
				...shopTab([]),
				title: "Claude",
				host: "claude.ai",
				origin: "https://claude.ai",
				webmcp: { available: true, tools: 0 },
			},
		}),
	},
	{
		name: "tab-not-readable",
		state: base({
			allSites: false,
			tab: {
				tabId: 9,
				title: "Example News",
				host: "news.example",
				access: "",
				noAccess: "no-grant",
				tools: [],
				canAllow: false,
			},
		}),
	},
	{
		name: "question-tool",
		args: [{ id: "q1", args: question({}).args }],
		state: base({
			calling: true,
			questions: [summary(question({}))],
		}),
	},
	{
		// Browser control's question about a risky step (iteration 57).
		name: "question-action",
		args: [{ id: "q3", args: "" }],
		state: base({
			calling: true,
			questions: [
				summary(
					question({
						id: "q3",
						tool: "browser_act",
						title: "",
						site: false,
						args: "",
						action: {
							verb: "click",
							target: "button “Place order”",
							reasons: [
								"it submits a form sent with POST",
								"its words say “order”",
							],
							said: "the order button",
							stopAsking: false,
						},
					}),
				),
			],
		}),
	},
	{
		// Level 3 ("with your OK"): one question for the batch.
		name: "question-action-batch",
		args: [{ id: "q4", args: "" }],
		state: base({
			calling: true,
			questions: [
				summary(
					question({
						id: "q4",
						tool: "browser_act",
						title: "",
						site: false,
						args: "",
						action: {
							verb: "do",
							target: "3 steps",
							reasons: [],
							steps: [
								{
									verb: "type into",
									target: "textbox “E-mail”",
									reasons: [],
									text: "joe@example.com",
								},
								{
									verb: "choose in",
									target: "combobox “Delivery”",
									reasons: [],
								},
								{ verb: "click", target: "button “Continue”", reasons: [] },
							],
							stopAsking: true,
						},
					}),
				),
			],
		}),
	},
	{
		// A call on a site below the level it needs (iteration 61).
		name: "question-site-read",
		args: [{ id: "q5", args: "" }],
		state: base({
			calling: true,
			tab: { ...shopTab(), control: controlView() },
			questions: [
				summary(
					question({
						id: "q5",
						tool: "browser_snapshot",
						title: "",
						site: false,
						args: "",
						access: { need: 2, grant: "site" },
					}),
				),
			],
		}),
	},
	{
		name: "question-site-act",
		args: [{ id: "q6", args: "" }],
		state: base({
			calling: true,
			tab: { ...shopTab(), control: controlView() },
			questions: [
				summary(
					question({
						id: "q6",
						tool: "browser_act",
						title: "",
						site: false,
						args: "",
						access: { need: 3, grant: "site" },
					}),
				),
			],
		}),
	},
	{
		// The site and the step in one question (owner, 2026-12-22).
		name: "question-site-and-step",
		args: [{ id: "q8", args: "" }],
		state: base({
			calling: true,
			tab: { ...shopTab(), control: controlView({ level: 2 }) },
			questions: [
				summary(
					question({
						id: "q8",
						tool: "browser_act",
						title: "",
						site: false,
						args: "",
						access: { need: 3 },
						action: {
							verb: "do",
							target: "1 step",
							reasons: [],
							steps: [
								{
									verb: "click",
									target: "button “Place order”",
									reasons: [
										"it submits a form sent with POST",
										"its words say “place order”",
									],
								},
							],
							stopAsking: false,
						},
					}),
				),
			],
		}),
	},
	{
		name: "question-site-and-steps",
		args: [{ id: "q9", args: "" }],
		state: base({
			calling: true,
			tab: { ...shopTab(), control: controlView({ level: 2 }) },
			questions: [
				summary(
					question({
						id: "q9",
						tool: "browser_act",
						title: "",
						site: false,
						args: "",
						access: { need: 3 },
						action: {
							verb: "do",
							target: "4 steps",
							reasons: [],
							stopsAfter: 2,
							steps: [
								{
									verb: "type into",
									target: "textbox “E-mail”",
									reasons: [],
									text: "joe@example.com",
								},
								{
									verb: "choose in",
									target: "combobox “Delivery”",
									reasons: [],
								},
								{
									verb: "click",
									target: "button “Place order”",
									reasons: [
										"it submits a form sent with POST",
										"its words say “place order”",
									],
									said: "the order button",
								},
								{ verb: "click", target: "link “Home”", reasons: [] },
							],
							stopAsking: false,
						},
					}),
				),
			],
		}),
	},
	{
		name: "question-screenshots",
		args: [{ id: "q7", args: "" }],
		state: base({
			calling: true,
			tab: { ...shopTab(), control: controlView({ level: 4 }) },
			questions: [
				summary(
					question({
						id: "q7",
						tool: "browser_screenshot",
						title: "",
						site: false,
						args: "",
						access: { need: "screenshots", grant: "all" },
					}),
				),
			],
		}),
	},
	{
		name: "question-fill-in",
		args: [{ id: "q2", args: "{}" }],
		state: pairingOpen({
			fillCode: true,
			questions: [
				summary(
					question({
						id: "q2",
						tool: "",
						title: "",
						origin: "",
						pairing: { name: "Claude" },
						args: "{}",
					}),
				),
			],
		}),
	},
	{
		name: "recent-calls-open",
		state: base(),
		click: `document.getElementById("calls-all").click()`,
	},
	// Iteration 61: the daily panel at a window's height, and an AI app working.
	{
		name: "day",
		state: base({
			grants: [CLAUDE, CHATGPT],
			tab: { ...shopTab(), control: controlView({ level: 4 }) },
			controlSites: [{ origin: "https://shop.example", level: 4 }],
		}),
		heights: [880, 700],
	},
	{
		name: "day-no-tools",
		state: base({
			grants: [CLAUDE, CHATGPT],
			tab: {
				...shopTab([]),
				title: "Overview | Partner Center",
				host: "partner.microsoft.com",
				origin: "https://partner.microsoft.com",
				webmcp: { available: true, tools: 0 },
				control: controlView({
					origin: "https://partner.microsoft.com",
					host: "partner.microsoft.com",
					level: 4,
				}),
			},
			target: { pinned: { tabId: 7 } },
			controlSites: [{ origin: "https://partner.microsoft.com", level: 4 }],
		}),
		heights: [700],
	},
	{
		name: "working",
		state: base({
			grants: [CLAUDE, CHATGPT],
			calling: true,
			tab: { ...shopTab(), control: controlView({ level: 4 }) },
			controlSites: [{ origin: "https://shop.example", level: 4 }],
			working: [
				{
					tabId: 7,
					app: "Claude (claude.ai)",
					origin: "https://shop.example",
					host: "shop.example",
				},
			],
		}),
		heights: [880],
	},
	{
		name: "day-narrow",
		state: base({
			grants: [CLAUDE, CHATGPT],
			tab: { ...shopTab(), control: controlView({ level: 4 }) },
			controlSites: [{ origin: "https://shop.example", level: 4 }],
			working: [
				{
					tabId: 7,
					app: "Claude (claude.ai)",
					origin: "https://shop.example",
					host: "shop.example",
				},
			],
		}),
		widths: [FIREFOX_MIN, FIREFOX_CLASSIC_MIN],
	},
	{
		name: "folds-open",
		state: base({ grants: [CLAUDE, CHATGPT] }),
		click: `for (const d of document.querySelectorAll(".fold, .tools-fold")) d.open = true`,
	},
	{
		name: "relay-problem",
		state: base({
			status: "retrying",
			problem:
				"The relay tab-mcp.ractive.ch cannot be reached. tab-mcp keeps trying.",
		}),
	},
	{
		name: "replaced",
		state: base({ status: "off", replaced: { sibling: false } }),
	},
	{
		name: "relay-set-by-organization",
		state: base({
			relay: "https://tab-mcp.company.example",
			managedRelay: { relay: "https://tab-mcp.company.example" },
		}),
		click: `document.querySelector("details.settings").open = true`,
	},
	{
		name: "relay-set-by-organization-not-valid",
		state: base({
			status: "off",
			grants: [],
			managedRelay: {
				relay: "http://tab-mcp.company.example",
				problem:
					"Plain http: works only for localhost; use https: for other hosts.",
			},
			problem:
				"The server address set by your organization does not work: “http://tab-mcp.company.example”. Plain http: works only for localhost; use https: for other hosts. AI access stays off until your organization corrects it.",
		}),
		click: `document.querySelector("details.settings").open = true`,
	},
	{
		name: "signed-in-busy-narrow",
		state: BUSY,
		widths: [FIREFOX_MIN, FIREFOX_CLASSIC_MIN],
	},
	{
		name: "auto-connect-settings",
		state: withAutoConnect(
			autoConnect({
				operator: [
					{
						issuer: "https://identity.anthropic.com/issuers/ractive",
						name: "ractive's Claude",
					},
				],
			}),
		),
		click: OPEN_SETTINGS,
	},
	{
		name: "auto-connect-confirm",
		state: withAutoConnect(autoConnect({ trusts: [] })),
		click: `${OPEN_SETTINGS}; document.getElementById("trust-issuer").value = ${JSON.stringify(ORG)}; document.getElementById("trust-form").requestSubmit()`,
	},
	{
		name: "auto-connect-checking",
		state: withAutoConnect(
			autoConnect({ trusts: [], pending: [{ issuer: ORG, adding: true }] }),
		),
		click: OPEN_SETTINGS,
	},
	{
		name: "auto-connect-not-found",
		state: withAutoConnect(
			autoConnect({
				trusts: [],
				problem:
					"No organisation answers at that address. Check the Issuer URL you copied from your organisation's auto-connect setup.",
			}),
		),
		click: OPEN_SETTINGS,
	},
	{
		name: "auto-connect-sign-in-again",
		state: withAutoConnect(autoConnect({ blocked: "stale" })),
		click: OPEN_SETTINGS,
	},
	{
		name: "auto-connect-legacy",
		state: withAutoConnect(autoConnect({ blocked: "legacy", trusts: [] }), {
			legacy: { provider: "google" },
			grants: [],
		}),
		click: OPEN_SETTINGS,
	},
	{
		name: "auto-connect-grant-announced",
		state: withAutoConnect(autoConnect(), {
			notice:
				"“Claude” connected to your browsers through auto-connect from Claude. To stop it, click “Stop auto-connect” in the list of AI apps.",
		}),
	},
	{
		name: "auto-connect-settings-narrow",
		state: withAutoConnect(autoConnect()),
		click: OPEN_SETTINGS,
		widths: [FIREFOX_MIN, FIREFOX_CLASSIC_MIN],
	},
	// What AI apps may do on the site (iteration 61): the levels, Settings' list.
	{
		name: "control-read",
		state: base({
			tab: { ...shopTab(), control: controlView({ level: 2 }) },
			controlSites: [{ origin: "https://shop.example", level: 2 }],
		}),
	},
	{
		name: "control-with-ok",
		state: base({
			tab: { ...shopTab(), control: controlView({ level: 3 }) },
			controlSites: [{ origin: "https://shop.example", level: 3 }],
		}),
	},
	{
		name: "control-off",
		state: base({ tab: { ...shopTab(), control: controlView() } }),
	},
	{
		name: "control-off-asks-access",
		state: base({
			allSites: false,
			tab: { ...shopTab(), control: controlView({ granted: false }) },
		}),
	},
	{
		name: "control-on",
		state: base({
			tab: { ...shopTab(), control: controlView({ level: 4 }) },
			controlSites: [
				{ origin: "https://shop.example", level: 4 },
				{ origin: "https://docs.example", level: 2 },
			],
		}),
	},
	{
		name: "control-on-checkout",
		state: base({
			tab: {
				...shopTab(),
				title: "Checkout – Example Shop",
				control: controlView({ level: 4, money: true }),
			},
			controlSites: [{ origin: "https://shop.example", level: 4 }],
		}),
	},
	{
		name: "control-blocked-app",
		state: base({
			tab: {
				...shopTab(),
				title: "Claude",
				host: "claude.ai",
				origin: "https://claude.ai",
				control: controlView({
					origin: "https://claude.ai",
					host: "claude.ai",
					blocked: { kind: "app", name: "Claude" },
				}),
			},
		}),
	},
	{
		name: "control-access-lost",
		state: base({
			tab: { ...shopTab(), control: controlView() },
			controlLost: ["shop.example"],
		}),
	},
	{
		name: "control-sites-settings",
		state: base({
			tab: { ...shopTab(), control: controlView({ level: 4 }) },
			controlSites: [
				{ origin: "https://shop.example", level: 4 },
				{ origin: "https://docs.example", level: 2 },
			],
		}),
		click: `document.querySelector("details.settings").open = true; document.getElementById("control-sites").scrollIntoView()`,
	},
	{
		name: "control-off-by-organization",
		state: base({ tab: shopTab(), controlOff: true }),
		click: `document.querySelector("details.settings").open = true; document.getElementById("control-policy").scrollIntoView()`,
	},
	{
		name: "control-on-narrow",
		state: base({
			tab: { ...shopTab(), control: controlView({ level: 4, money: true }) },
			controlSites: [{ origin: "https://shop.example", level: 4 }],
		}),
		widths: [FIREFOX_MIN, FIREFOX_CLASSIC_MIN],
	},
	{
		name: "never-ask-off",
		state: base({ tab: { ...shopTab(), control: controlView() } }),
	},
	{
		name: "never-ask-warning",
		state: base({ tab: { ...shopTab(), control: controlView() } }),
		click: `document.getElementById("never-ask-switch").click()`,
	},
	{
		name: "never-ask-warning-narrow",
		state: base({ tab: { ...shopTab(), control: controlView() } }),
		click: `document.getElementById("never-ask-switch").click()`,
		widths: [FIREFOX_MIN, FIREFOX_CLASSIC_MIN],
	},
	{
		name: "never-ask-on",
		state: base({
			neverAsk: true,
			pictures: true,
			tab: { ...shopTab(), control: controlView() },
		}),
	},
	{
		name: "never-ask-on-working",
		state: base({
			neverAsk: true,
			pictures: true,
			calling: true,
			tab: { ...shopTab(), control: controlView({ money: true }) },
			working: [
				{
					tabId: 7,
					app: "Claude (claude.ai)",
					origin: "https://shop.example",
					host: "shop.example",
				},
			],
		}),
		heights: [880],
	},
	{
		name: "never-ask-on-narrow",
		state: base({
			neverAsk: true,
			pictures: true,
			tab: { ...shopTab(), control: controlView() },
		}),
		widths: [FIREFOX_MIN, FIREFOX_CLASSIC_MIN],
	},
	{
		name: "never-ask-by-organization",
		state: base({ tab: shopTab(), controlOff: true }),
	},
];

// --- Rendering ----------------------------------------------------------------

await holdBrowserLock({ filter: "panel-gallery.ts" });
const binary = findChromeForTesting();
if (binary === undefined)
	throw new Error(
		"no Chrome for Testing: see the README's commands, or set CHROME_PATH",
	);

const dir = mkdtempSync(join(tmpdir(), "tab-mcp-gallery-"));
const outdir = join(dir, "dist");
await build({ outdir, store: true });
const panelHtml = (
	await Bun.file(join(outdir, "sidepanel/index.html")).text()
).replace("<script", '<script src="./gallery-stub.js"></script><script');
const signInHtml = (await Bun.file(join(outdir, "signin.html")).text()).replace(
	"<script",
	'<script src="./sidepanel/gallery-stub.js"></script><script',
);

async function serve(url: string) {
	const { origin, pathname } = new URL(url);
	if (origin !== ORIGIN) return { status: 404, body: "not found" };
	if (pathname === "/sidepanel/index.html")
		return {
			status: 200,
			headers: { "content-type": "text/html; charset=utf-8" },
			body: panelHtml,
		};
	if (pathname === "/signin.html")
		return {
			status: 200,
			headers: { "content-type": "text/html; charset=utf-8" },
			body: signInHtml,
		};
	if (pathname === "/sidepanel/gallery-stub.js")
		return {
			status: 200,
			headers: { "content-type": "text/javascript; charset=utf-8" },
			body: STUB,
		};
	const file = Bun.file(join(outdir, pathname.slice(1)));
	if (!(await file.exists())) return { status: 404, body: "not found" };
	const type = pathname.endsWith(".css")
		? "text/css"
		: pathname.endsWith(".js")
			? "text/javascript"
			: pathname.endsWith(".png")
				? "image/png"
				: "application/octet-stream";
	return {
		status: 200,
		headers: { "content-type": type },
		body: new Uint8Array(await file.arrayBuffer()),
	};
}

async function render(
	page: Page,
	shot: Shot,
	width: number,
	scheme: "light" | "dark",
	fixed?: number,
): Promise<Uint8Array> {
	const metrics = (height: number) =>
		page.send("Emulation.setDeviceMetricsOverride", {
			width,
			height,
			deviceScaleFactor: 2,
			mobile: false,
		});
	await metrics(fixed ?? 900);
	await page.send("Emulation.setEmulatedMedia", {
		features: [{ name: "prefers-color-scheme", value: scheme }],
	});
	await page.goto(`${ORIGIN}/sidepanel/index.html`);
	await page.waitFor("window.__gallery?.ready === true");
	for (const a of shot.args ?? [])
		await page.eval(
			`window.__gallery.post(${JSON.stringify({ type: "question-args", ...a })})`,
		);
	await page.eval(`window.__gallery.calls = ${JSON.stringify(CALLS)}`);
	// The panel asks for the list as it starts (iteration 61): sent again now.
	await page.eval(
		`window.__gallery.post(${JSON.stringify({ type: "calls", calls: CALLS })})`,
	);
	await page.eval(`window.__gallery.details = ${JSON.stringify(DETAILS)}`);
	// A question's time left as the worker would give it now: 55 s.
	const state = {
		...shot.state,
		questions: shot.state.questions.map((q) => ({
			...q,
			expiresAt: Date.now() + 55_000,
		})),
	};
	await page.eval(
		`window.__gallery.post(${JSON.stringify({ type: "state", state })})`,
	);
	// Past the panel's waits (750 ms): its buttons in the look they take clicks in.
	await Bun.sleep(900);
	if (shot.click !== undefined) {
		await page.eval(shot.click);
		await Bun.sleep(300);
	}
	if (fixed !== undefined) await metrics(fixed);
	else {
		const height = await page.eval<number>(
			"Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)",
		);
		await metrics(Math.min(Math.max(height, 400), 6000));
	}
	await Bun.sleep(200);
	const { data } = (await page.send("Page.captureScreenshot", {
		format: "png",
	})) as { data: string };
	return Buffer.from(data, "base64");
}

/** The sign-in page for `search`, once it shows the worker's answer. */
async function renderPage(
	page: Page,
	search: string,
	scheme: "light" | "dark",
): Promise<Uint8Array> {
	const metrics = (height: number) =>
		page.send("Emulation.setDeviceMetricsOverride", {
			width: PAGE_WIDTH,
			height,
			deviceScaleFactor: 2,
			mobile: false,
		});
	await metrics(700);
	await page.send("Emulation.setEmulatedMedia", {
		features: [{ name: "prefers-color-scheme", value: scheme }],
	});
	await page.goto(`${ORIGIN}/signin.html${search}`);
	await page.waitFor(
		`document.getElementById("signin-status").textContent !== "Finishing the sign-in…" || !document.getElementById("signin-choice").hidden`,
	);
	await Bun.sleep(200);
	const height = await page.eval<number>(
		"Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)",
	);
	await metrics(Math.min(Math.max(height, 500), 3000));
	await Bun.sleep(200);
	const { data } = (await page.send("Page.captureScreenshot", {
		format: "png",
	})) as { data: string };
	return Buffer.from(data, "base64");
}

mkdirSync(OUT, { recursive: true });
const browser = await Browser.launch(binary, { serve });
const written: string[] = [];
try {
	for (const [i, shot] of SHOTS.entries()) {
		if (values.only !== undefined && !shot.name.includes(values.only)) continue;
		const number = String(i + 1).padStart(2, "0");
		for (const width of shot.widths ?? [WIDTH])
			for (const height of shot.heights ?? [undefined])
				for (const scheme of ["light", "dark"] as const) {
					const page = await browser.newPage("about:blank");
					try {
						const png = await render(page, shot, width, scheme, height);
						const suffix = `${shot.widths ? `-${width}` : ""}${height === undefined ? "" : `-${height}`}`;
						const name = `${number}-${shot.name}${suffix}-${scheme}.png`;
						await Bun.write(join(OUT, name), png);
						written.push(name);
					} finally {
						await page.close();
					}
				}
	}
	for (const [i, shot] of PAGES.entries()) {
		if (values.only !== undefined && !shot.name.includes(values.only)) continue;
		const number = String(SHOTS.length + i + 1).padStart(2, "0");
		for (const scheme of ["light", "dark"] as const) {
			const page = await browser.newPage("about:blank");
			try {
				const png = await renderPage(page, shot.search, scheme);
				const name = `${number}-${shot.name}-${scheme}.png`;
				await Bun.write(join(OUT, name), png);
				written.push(name);
			} finally {
				await page.close();
			}
		}
	}
} finally {
	await browser.close();
	rmSync(dir, { recursive: true, force: true });
}
console.log(`${written.length} pictures in ${OUT}:\n${written.join("\n")}`);
