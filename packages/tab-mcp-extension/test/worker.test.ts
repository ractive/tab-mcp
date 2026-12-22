/**
 * The connection's pieces in the service worker: who may send what, the
 * questions of tools that ask first, the address secret's storage, deciding
 * whether a page tool may run, the panel's status, and a background bundle a
 * service worker can run.
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConfirmRequest } from "@ractive-ch/tab-mcp-client";
import { build } from "../scripts/build.ts";
import { attachPanel } from "../src/panel-port.ts";
import {
	type Answer,
	isContentEvent,
	isPanelSender,
	type PanelCommand,
	parseCommand,
	signInPageTab,
	startProblem,
} from "../src/protocol.ts";
import {
	allowable,
	isLeftOut,
	isSiteAllowed,
	loadAllowedSites,
	loadLeftOut,
	setAllowedSite,
	setLeftOut,
} from "../src/worker/allowed.ts";
import type { LookedUp } from "../src/worker/bridge.ts";
import { RunningCalls } from "../src/worker/calls.ts";
import { panelStatus } from "../src/worker/connection.ts";
import { decide } from "../src/worker/decide.ts";
import { memoryKv } from "../src/worker/kv.ts";
import {
	type AppRequest,
	ARGS_CUT_NOTE,
	argsToSend,
	EXPIRED_KEEP_MS,
	MAX_ARGS_NOTIFICATION,
	MAX_QUESTIONS_PER_APP,
	NOTIFICATION_GUARD_MS,
	type NotificationText,
	notificationGuardMs,
	notificationText,
	QUESTION_TIMEOUT_MS,
	Questions,
	type QuestionsHost,
	TEST_NOTIFICATION_GUARD_MS,
	visible,
} from "../src/worker/questions.ts";
import { CachedSecretStorage } from "../src/worker/secret.ts";
import { loadGrants, saveGrants } from "../src/worker/settings.ts";

const ID = "abcdefghijklmnopabcdefghijklmnop";
const PANEL = `chrome-extension://${ID}/sidepanel/index.html`;
const contentScript = { id: ID, url: "https://site.test/page", tab: { id: 1 } };

/** Every command there is, valid. */
const COMMANDS: PanelCommand[] = [
	{ type: "hello", windowId: 1 },
	{ type: "visible", visible: false },
	{ type: "sync" },
	{ type: "connect" },
	{ type: "stop" },
	{ type: "stop-tab", tabId: 7 },
	{ type: "never-ask", on: true },
	{ type: "never-ask", on: false },
	{ type: "pair", on: true },
	{ type: "revoke", grantId: "g" },
	{ type: "disconnect-all" },
	{ type: "set-relay", relay: "https://relay.example" },
	{ type: "set-offered", origin: "https://site.test", name: "t", on: false },
	{ type: "set-allowed-site", origin: "https://site.test", on: true },
	{ type: "answer", id: "q", answer: "allow" },
	{ type: "tool-details", tabId: 5, name: "search_docs" },
];

describe("who may send what", () => {
	test("a port is the panel's only from the panel's page of this extension", () => {
		expect(isPanelSender({ id: ID, url: PANEL }, ID)).toBe(true);
		expect(isPanelSender({ id: ID, url: `${PANEL}#x` }, ID)).toBe(true);
		// A content script: in a tab, at the page's address.
		expect(isPanelSender(contentScript, ID)).toBe(false);
		// Even one claiming the panel's address from a tab (a panel page opened as a tab).
		expect(isPanelSender({ id: ID, url: PANEL, tab: { id: 2 } }, ID)).toBe(
			false,
		);
		// Another extension, another page of this one, no address.
		expect(isPanelSender({ id: "other", url: PANEL }, ID)).toBe(false);
		expect(
			isPanelSender({ id: ID, url: `chrome-extension://${ID}/other.html` }, ID),
		).toBe(false);
		expect(
			isPanelSender(
				{ id: ID, url: `chrome-extension://other/sidepanel/index.html` },
				ID,
			),
		).toBe(false);
		expect(isPanelSender({ id: ID }, ID)).toBe(false);
	});

	test("the sign-in page's message only from this extension's signin.html, in a tab's top frame (DEC-233)", () => {
		const origin = `chrome-extension://${ID}`;
		const page = `${origin}/signin.html`;
		const message = { type: "signin-return", search: "?signin=c" };
		const from = (sender: Record<string, unknown>, m: unknown = message) =>
			signInPageTab(m, sender, ID, origin);
		expect(from({ id: ID, url: page, tab: { id: 7 }, frameId: 0 })).toBe(7);
		// The query already taken out, or still there.
		expect(
			from({ id: ID, url: `${page}?signin=c`, tab: { id: 7 }, frameId: 0 }),
		).toBe(7);
		// A content script of a web page, even one at a lookalike path.
		expect(
			from({
				id: ID,
				url: "https://evil.example/signin.html",
				tab: { id: 7 },
				frameId: 0,
			}),
		).toBeUndefined();
		// Another page of this extension, another extension, in a frame, not in a tab.
		expect(
			from({
				id: ID,
				url: `${origin}/sidepanel/index.html`,
				tab: { id: 7 },
				frameId: 0,
			}),
		).toBeUndefined();
		expect(
			from({ id: "other", url: page, tab: { id: 7 }, frameId: 0 }),
		).toBeUndefined();
		expect(
			from({ id: ID, url: page, tab: { id: 7 }, frameId: 3 }),
		).toBeUndefined();
		expect(from({ id: ID, url: page, frameId: 0 })).toBeUndefined();
		// Another message, or no query.
		expect(
			from(
				{ id: ID, url: page, tab: { id: 7 }, frameId: 0 },
				{ type: "handshake" },
			),
		).toBeUndefined();
		expect(
			from(
				{ id: ID, url: page, tab: { id: 7 }, frameId: 0 },
				{ type: "signin-return" },
			),
		).toBeUndefined();
		// The address chosen on the page (DEC-239): the same sender, an address.
		const pick = { type: "signin-pick", email: "ada@example.ch" };
		expect(from({ id: ID, url: page, tab: { id: 7 }, frameId: 0 }, pick)).toBe(
			7,
		);
		expect(
			from(
				{
					id: ID,
					url: "https://evil.example/signin.html",
					tab: { id: 7 },
					frameId: 0,
				},
				pick,
			),
		).toBeUndefined();
		expect(
			from(
				{ id: ID, url: page, tab: { id: 7 }, frameId: 0 },
				{ type: "signin-pick" },
			),
		).toBeUndefined();
		// Firefox: the installation's UUID is the origin.
		const firefox = "moz-extension://3f9a6c2e-1b7d-4e8a-9c5f-2d4b6a8e0c1f";
		expect(
			signInPageTab(
				message,
				{
					id: "tab-mcp@ractive.ch",
					url: `${firefox}/signin.html`,
					tab: { id: 2 },
					frameId: 0,
				},
				"tab-mcp@ractive.ch",
				firefox,
			),
		).toBe(2);
	});

	test("in Firefox the panel's origin is the installation's moz-extension:// UUID, not the id", () => {
		const id = "tab-mcp@ractive.ch";
		const origin = "moz-extension://3f9a6c2e-1b7d-4e8a-9c5f-2d4b6a8e0c1f";
		const panel = `${origin}/sidepanel/index.html`;
		expect(isPanelSender({ id, url: panel }, id, { origin })).toBe(true);
		// The id is not the host there.
		expect(
			isPanelSender(
				{ id, url: `moz-extension://${id}/sidepanel/index.html` },
				id,
				{ origin },
			),
		).toBe(false);
		expect(
			isPanelSender({ id, url: `${origin}/other.html` }, id, { origin }),
		).toBe(false);
		// From a tab only where the build allows it (the Firefox test build).
		expect(
			isPanelSender({ id, url: panel, tab: { id: 2 } }, id, { origin }),
		).toBe(false);
		expect(
			isPanelSender({ id, url: panel, tab: { id: 2 } }, id, {
				origin,
				inTab: true,
			}),
		).toBe(true);
		// A content script in a tab is at the page's address, not the panel's.
		expect(
			isPanelSender({ id, url: "https://site.test/", tab: { id: 2 } }, id, {
				origin,
				inTab: true,
			}),
		).toBe(false);
	});

	test("a content script's message counts only as webmcp-changed; no command does anything", () => {
		expect(isContentEvent({ type: "webmcp-changed" }, contentScript, ID)).toBe(
			true,
		);
		for (const command of COMMANDS)
			expect(isContentEvent(command, contentScript, ID)).toBe(false);
		// Not from a tab (an extension page), or from another extension.
		expect(
			isContentEvent({ type: "webmcp-changed" }, { id: ID, url: PANEL }, ID),
		).toBe(false);
		expect(
			isContentEvent(
				{ type: "webmcp-changed" },
				{ ...contentScript, id: "other" },
				ID,
			),
		).toBe(false);
		expect(isContentEvent(null, contentScript, ID)).toBe(false);
	});

	test("commands are checked: only well-formed ones pass, as they are", () => {
		for (const command of COMMANDS)
			expect(parseCommand(command)).toEqual(command);
		// Extra fields go.
		expect(parseCommand({ type: "connect", relay: "x" })).toEqual({
			type: "connect",
		});
		for (const bad of [
			null,
			"connect",
			{},
			{ type: "webmcp-changed" },
			{ type: "hello", windowId: "1" },
			{ type: "pair" },
			{ type: "visible", visible: "no" },
			{ type: "stop-tab", tabId: "7" },
			{ type: "stop-tab" },
			{ type: "never-ask" },
			{ type: "never-ask", on: 1 },
			{ type: "never-ask", on: "true" },
			{ type: "revoke", grantId: 1 },
			{ type: "set-relay" },
			{ type: "set-offered", origin: "o", name: "n" },
			// Gone with DEC-245.
			{ type: "set-allowed", origin: "o", name: "n", on: true },
			{ type: "set-allowed-all", origin: "o", names: ["a"], on: true },
			{ type: "set-allowed-site", origin: "o" },
			{ type: "set-allowed-site", origin: 1, on: true },
			{ type: "tool-details", tabId: "5", name: "t" },
			{ type: "tool-details", tabId: 5 },
			{ type: "answer", id: "q", answer: "yes" },
			// The ephemeral Always allow is gone (EQ 10).
			{ type: "answer", id: "q", answer: "always" },
		])
			expect(parseCommand(bad)).toBeUndefined();
	});
});

/**
 * A host whose notifications and panels the test controls. `opens`: whether
 * a click on a notification's body opens the side panel (Chrome may refuse).
 */
function fakeHost(options: { panel?: boolean; opens?: boolean } = {}) {
	const shown = new Map<string, NotificationText>();
	const cleared: string[] = [];
	let now = 1_000_000;
	const host: QuestionsHost & {
		shown: typeof shown;
		cleared: string[];
		showQuestions: Parameters<QuestionsHost["showQuestion"]>[0][];
		advance(ms: number): void;
		changes: number;
	} = {
		shown,
		cleared,
		changes: 0,
		advance(ms) {
			now += ms;
		},
		windowOf: async (tabId) => (tabId === 7 ? 3 : undefined),
		panelInFocus: async (windowId) => options.panel === true && windowId === 3,
		notify: async (id, text) => {
			shown.set(id, text);
		},
		clear: (id) => {
			shown.delete(id);
			cleared.push(id);
		},
		showQuestion: async (where) => {
			host.showQuestions.push(where);
			return options.opens !== false && where.tabId !== undefined;
		},
		showQuestions: [],
		changed: () => {
			host.changes++;
		},
		now: () => now,
	};
	return host;
}

function request(
	args: Record<string, unknown> = { item: "tea" },
	signal = new AbortController().signal,
): AppRequest {
	return {
		tool: { name: "page_place_order", title: "Place order", description: "" },
		arguments: args,
		client: {
			kind: "relay",
			grantId: "g1",
			id: "https://claude.ai/oauth",
			name: "Claude",
			host: "claude.ai",
		},
		signal,
	};
}

const settle = () => Bun.sleep(5);

describe("questions", () => {
	test("without a panel in front, a notification asks: Allow only (allowing for the site needs the whole question)", async () => {
		const host = fakeHost();
		const questions = new Questions(host);
		const where = { tabId: 7, origin: "https://site.test" };
		const answer = questions.ask(request(), where);
		await settle();
		expect(questions.list).toHaveLength(1);
		// The panel counts down to its end (EQ 13).
		expect(questions.list[0]?.expiresAt).toBe(1_000_000 + QUESTION_TIMEOUT_MS);
		const [[id, text]] = [...host.shown] as [[string, NotificationText]];
		expect(text.title).toBe("Allow Place order?");
		expect(text.contextMessage).toBe(
			"On site.test · Closing this means Don't allow",
		);
		expect(text.message).toBe(
			'Claude (claude.ai) wants to run page_place_order: {"item":"tea"}',
		);
		expect(text.buttons).toEqual(["Allow once"]);
		host.advance(NOTIFICATION_GUARD_MS);
		// Any other button counts as nothing.
		questions.notificationButton(id, 1);
		await settle();
		expect(questions.list).toHaveLength(1);
		questions.notificationButton(id, 0);
		expect(await answer).toBe("allow");
		expect(questions.list).toEqual([]);
		expect(host.shown.size).toBe(0);
	});

	test("Don't allow is closing it", async () => {
		const host = fakeHost();
		const questions = new Questions(host);
		const answer = questions.ask(request(), { tabId: 7 });
		await settle();
		questions.notificationDismissed([...host.shown.keys()][0] as string);
		expect(await answer).toBe("deny");
	});

	test("a click on the body opens the panel of its tab's window; the question waits on there", async () => {
		const host = fakeHost();
		const questions = new Questions(host, 200);
		let settled: Answer | "timeout" | "busy" | undefined;
		const long = { text: "x".repeat(10_000) };
		const answer = questions.ask(request(long), {
			tabId: 7,
			origin: "https://site.test",
		});
		void answer.then((a) => {
			settled = a;
		});
		await settle();
		const [id] = [...host.shown.keys()] as [string];
		questions.notificationClicked(id);
		// At once (the user gesture), with the tab and its window.
		expect(host.showQuestions).toEqual([{ tabId: 7, windowId: 3 }]);
		await settle();
		// The notification went; its closing now answers nothing.
		expect(host.shown.size).toBe(0);
		questions.notificationDismissed(id);
		questions.notificationClicked(id);
		await settle();
		expect(settled).toBeUndefined();
		expect(host.showQuestions).toHaveLength(1);
		// The arguments in full, for the panel.
		expect(JSON.parse(questions.list[0]?.args as string)).toEqual(long);
		// The time limit still runs.
		expect(await answer).toBe("timeout");
		// A panel answer would have counted: see "an answer from a panel".
	});

	test("after the click, a panel closing hands the question to a new notification", async () => {
		const host = fakeHost({ panel: false });
		const questions = new Questions(host);
		const answer = questions.ask(request(), { tabId: 7 });
		await settle();
		questions.notificationClicked([...host.shown.keys()][0] as string);
		await settle();
		expect(host.shown.size).toBe(0);
		questions.panelClosed(3);
		expect(host.shown.size).toBe(1);
		questions.answer(questions.list[0]?.id as string, "allow");
		expect(await answer).toBe("allow");
	});

	test("where the panel does not open, a new notification asks again: Allow once from it, or closing it (EQ 18)", async () => {
		for (const [where, options] of [
			// Chrome refused the panel.
			[{ tabId: 7 }, { opens: false }],
			// The tab is not known: no panel to open.
			[{}, {}],
		] as const) {
			const host = fakeHost(options);
			const questions = new Questions(host);
			const answer = questions.ask(request(), where);
			await settle();
			const [first] = [...host.shown.keys()] as [string];
			questions.notificationClicked(first);
			await settle();
			expect(host.showQuestions).toHaveLength(1);
			const [second] = [...host.shown.keys()] as [string];
			expect(second).toBeDefined();
			expect(second).not.toBe(first);
			expect(host.cleared).toEqual([first]);
			// The first one answers nothing now; the new one's guard runs again.
			questions.notificationDismissed(first);
			questions.notificationButton(second, 0);
			await settle();
			expect(questions.list).toHaveLength(1);
			const [third] = [...host.shown.keys()] as [string];
			host.advance(NOTIFICATION_GUARD_MS);
			questions.notificationButton(third, 0);
			expect(await answer).toBe("allow");
			// Closing the one that came back is Don't allow.
			const denied = questions.ask(request(), where);
			await settle();
			questions.notificationClicked([...host.shown.keys()][0] as string);
			await settle();
			questions.notificationDismissed([...host.shown.keys()][0] as string);
			expect(await denied).toBe("deny");
		}
	});

	test("arguments cut in a notification: it says so, Allow stays", async () => {
		const host = fakeHost();
		const questions = new Questions(host);
		const answer = questions.ask(request({ text: "y".repeat(400) }), {
			tabId: 7,
			origin: "https://site.test",
		});
		await settle();
		const [[id, text]] = [...host.shown] as [[string, NotificationText]];
		expect(text.buttons).toEqual(["Allow once"]);
		expect(text.message.endsWith(`\n${ARGS_CUT_NOTE}`)).toBe(true);
		expect(text.message.length).toBeLessThanOrEqual(300);
		expect(text.message).toContain("y".repeat(MAX_ARGS_NOTIFICATION - 20));
		questions.notificationDismissed(id);
		expect(await answer).toBe("deny");
		// Not cut: no note.
		const short = questions.ask(request(), { tabId: 7 });
		await settle();
		const [, shortText] = [...host.shown].at(-1) as [string, NotificationText];
		expect(shortText.message).not.toContain(ARGS_CUT_NOTE);
		questions.answer(questions.list[0]?.id as string, "deny");
		await short;
	});

	test("the guard is 500 ms in the extension, 50 ms in the test build only", () => {
		expect(NOTIFICATION_GUARD_MS).toBe(500);
		expect(TEST_NOTIFICATION_GUARD_MS).toBe(50);
		// No `define` here, as in the store build: the test below runs the
		// shipped guard.
		expect(notificationGuardMs).toBe(NOTIFICATION_GUARD_MS);
	});

	test("an Allow within the guard does not count: the notification shows again", async () => {
		for (const index of [0]) {
			const host = fakeHost();
			const questions = new Questions(host);
			let settled = false;
			const answer = questions.ask(request(), {
				tabId: 7,
				origin: "https://site.test",
			});
			void answer.then(() => {
				settled = true;
			});
			await settle();
			const first = [...host.shown.keys()][0] as string;
			host.advance(NOTIFICATION_GUARD_MS - 1);
			questions.notificationButton(first, index);
			await settle();
			expect(settled).toBe(false);
			const second = [...host.shown.keys()][0] as string;
			expect(second).not.toBe(first);
			expect(host.cleared).toContain(first);
			// The old one closing (as it was cleared) answers nothing.
			questions.notificationDismissed(first);
			await settle();
			expect(settled).toBe(false);
			host.advance(NOTIFICATION_GUARD_MS);
			questions.notificationButton(second, index);
			expect(await answer).toBe("allow");
		}
	});

	test("a click answers only its own call; one on a settled call is dropped", async () => {
		const host = fakeHost();
		const questions = new Questions(host);
		const a = questions.ask(request({ n: 1 }), { tabId: 7 });
		const b = questions.ask(request({ n: 2 }), { tabId: 7 });
		await settle();
		const [idA, idB] = [...host.shown.keys()] as [string, string];
		host.advance(NOTIFICATION_GUARD_MS);
		questions.notificationDismissed(idB);
		expect(await b).toBe("deny");
		// A late Allow on b's notification does not go to a.
		questions.notificationButton(idB, 0);
		await settle();
		expect(questions.list.map((q) => q.args)).toEqual(['{\n  "n": 1\n}']);
		questions.notificationButton(idA, 0);
		expect(await a).toBe("allow");
	});

	test("a notification is cleared only once Chrome has made it (a slow create)", async () => {
		const host = fakeHost();
		const events: string[] = [];
		let finish = () => {};
		host.notify = (id) => {
			events.push(`create ${id}`);
			return new Promise((resolve) => {
				finish = () => {
					events.push(`created ${id}`);
					resolve();
				};
			});
		};
		host.clear = (id) => events.push(`clear ${id}`);
		const questions = new Questions(host);
		const controller = new AbortController();
		const answer = questions.ask(request({}, controller.signal), { tabId: 7 });
		await settle();
		// The AI app cancels while create still runs.
		controller.abort();
		expect(await answer).toBe("deny");
		await settle();
		const id = events[0]?.slice("create ".length);
		expect(events).toEqual([`create ${id}`]);
		finish();
		await settle();
		expect(events).toEqual([`create ${id}`, `created ${id}`, `clear ${id}`]);
	});

	test("a panel that goes away while a question is routed sends one notification, not two", async () => {
		const host = fakeHost();
		let inFocus: (focused: boolean) => void = () => {};
		host.panelInFocus = () =>
			new Promise((resolve) => {
				inFocus = resolve;
			});
		const questions = new Questions(host);
		const answer = questions.ask(request(), { tabId: 7 });
		await settle();
		// Routing waits on the window; meanwhile the panel is covered.
		questions.panelClosed(3);
		expect(host.shown.size).toBe(1);
		inFocus(false);
		await settle();
		expect(host.shown.size).toBe(1);
		host.advance(NOTIFICATION_GUARD_MS);
		questions.notificationButton([...host.shown.keys()][0] as string, 0);
		expect(await answer).toBe("allow");
	});

	test("with the panel of the tab's focused window open, no notification; it goes out once the panel closes", async () => {
		const host = fakeHost({ panel: true });
		const questions = new Questions(host);
		const answer = questions.ask(request(), { tabId: 7 });
		await settle();
		expect(host.shown.size).toBe(0);
		expect(questions.list).toHaveLength(1);
		questions.panelClosed(3);
		expect(host.shown.size).toBe(1);
		questions.answer(questions.list[0]?.id as string, "site");
		expect(await answer).toBe("site");
		// Cleared once its create is done.
		await settle();
		expect(host.shown.size).toBe(0);
	});

	test("an answer from a panel counts, also while a notification shows", async () => {
		const host = fakeHost();
		const questions = new Questions(host);
		const answer = questions.ask(request(), { tabId: 7 });
		await settle();
		expect(host.shown.size).toBe(1);
		questions.answer("not-a-question", "allow");
		questions.answer(questions.list[0]?.id as string, "deny");
		expect(await answer).toBe("deny");
		expect(host.shown.size).toBe(0);
	});

	test("nobody answering is a timeout; the AI app cancelling is Don't allow", async () => {
		const host = fakeHost();
		const questions = new Questions(host, 20);
		const timedOut = questions.ask(request(), { tabId: 7 });
		await settle();
		const id = questions.list[0]?.id as string;
		expect(await timedOut).toBe("timeout");
		expect(host.shown.size).toBe(0);
		// The panels hear that it ran out, for a while (EQ 13).
		expect(questions.expired).toEqual([id]);
		const controller = new AbortController();
		const cancelled = questions.ask(request({}, controller.signal), {});
		await settle();
		const cancelledId = questions.list[0]?.id as string;
		controller.abort();
		expect(await cancelled).toBe("deny");
		expect(questions.list).toEqual([]);
		// Cancelled or answered: not among the ones that ran out.
		expect(questions.expired).not.toContain(cancelledId);
		host.advance(EXPIRED_KEEP_MS + 1);
		expect(questions.expired).toEqual([]);
		const gone = new AbortController();
		gone.abort();
		expect(await questions.ask(request({}, gone.signal), {})).toBe("deny");
	});

	test("arguments and names show invisible, blank and direction characters as \\u escapes", () => {
		expect(visible("pay\u202Eevil\u200B")).toBe("pay\\u202Eevil\\u200B");
		// As JSON writes them: a pair beyond U+FFFF.
		expect(visible("tag\u{E0041}")).toBe("tag\\uDB40\\uDC41");
		// Every space but the plain one, and the blank letters.
		expect(visible("a\u00A0b\u2007c\u3000d")).toBe("a\\u00A0b\\u2007c\\u3000d");
		expect(visible("\u2800\u3164\u115F\u1160\uFFA0")).toBe(
			"\\u2800\\u3164\\u115F\\u1160\\uFFA0",
		);
		// Default-ignorable, private-use, unassigned and C1 characters: the
		// client library's set.
		expect(
			visible("ok\uFE0F\uFE00\u034F\u{E0100}\u{E01EF}\uE000\u0378\u0085"),
		).toBe(
			"ok\\uFE0F\\uFE00\\u034F\\uDB40\\uDD00\\uDB40\\uDDEF\\uE000\\u0378\\u0085",
		);
		expect(visible("plain text, äöü 😀")).toBe("plain text, äöü 😀");
		// JSON's layout stays; a carriage return does not.
		expect(visible('{\n\t"a": 1\r}')).toBe('{\n\t"a": 1\\u000D}');
	});

	test("every character of the extension's own set before the client library's is still escaped", () => {
		// The old INVISIBLE: controls but tab and line feed, format characters,
		// line and paragraph separators, every space but U+0020, U+2800 and the
		// Hangul fillers.
		for (const code of [
			0x0000, 0x000d, 0x001f, 0x007f, 0x0085, 0x00ad, 0x200b, 0x202e, 0x2066,
			0xfeff, 0x2028, 0x2029, 0x00a0, 0x1680, 0x2000, 0x2007, 0x200a, 0x202f,
			0x205f, 0x3000, 0x2800, 0x3164, 0x115f, 0x1160, 0xffa0, 0xe0041,
		]) {
			const ch = String.fromCodePoint(code);
			const out = visible(`a${ch}b`);
			expect(out).not.toContain(ch);
			expect(out).toMatch(/^a(\\u[0-9A-F]{4})+b$/);
		}
	});

	test("an AI app has at most MAX_QUESTIONS_PER_APP waiting; more are busy, not asked", async () => {
		const host = fakeHost();
		const questions = new Questions(host);
		const asked = Array.from({ length: MAX_QUESTIONS_PER_APP }, (_, n) =>
			questions.ask(request({ n }), { tabId: 7 }),
		);
		await settle();
		expect(questions.list).toHaveLength(MAX_QUESTIONS_PER_APP);
		expect(await questions.ask(request({ n: 99 }), { tabId: 7 })).toBe("busy");
		expect(questions.list).toHaveLength(MAX_QUESTIONS_PER_APP);
		// Another AI app still asks.
		const other = questions.ask(
			{ ...request(), client: { ...request().client, grantId: "g2" } },
			{ tabId: 7 },
		);
		await settle();
		expect(questions.list).toHaveLength(MAX_QUESTIONS_PER_APP + 1);
		// One answered: room again.
		questions.answer(questions.list[0]?.id as string, "deny");
		await asked[0];
		const again = questions.ask(request({ n: 100 }), { tabId: 7 });
		await settle();
		expect(questions.list).toHaveLength(MAX_QUESTIONS_PER_APP + 1);
		for (const q of questions.list) questions.answer(q.id, "deny");
		await Promise.all([...asked, other, again]);
	});

	test("a panel gets each question's arguments once, before the state; not again", () => {
		const view = (id: string) => ({
			id,
			app: "Claude (claude.ai)",
			host: "claude.ai",
			tool: "page_x",
			args: `{"big": "${id.repeat(1000)}"}`,
			site: true,
			expiresAt: 0,
		});
		const sent = new Set<string>();
		expect(argsToSend([view("a"), view("b")], sent).map((m) => m.id)).toEqual([
			"a",
			"b",
		]);
		expect(argsToSend([view("a"), view("b")], sent)).toEqual([]);
		// a settled, c came: only c; a forgotten.
		const next = argsToSend([view("b"), view("c")], sent);
		expect(next).toEqual([
			{ type: "question-args", id: "c", args: view("c").args },
		]);
		expect([...sent].sort()).toEqual(["b", "c"]);
	});

	test("a question's arguments: those characters escaped, still JSON for the same value", async () => {
		const host = fakeHost();
		const questions = new Questions(host);
		const args = { v: "a\uFE0Fb\u{E0100}c\u034Fd\uE000e\u0085" };
		const answer = questions.ask(request(args), { tabId: 7 });
		await settle();
		const shown = questions.list[0]?.args as string;
		expect(shown).not.toMatch(/[\uFE0F\u034F\uE000\u0085]|\u{E0100}/u);
		expect(JSON.parse(shown)).toEqual(args);
		const [, text] = [...host.shown][0] as [string, NotificationText];
		expect(text.message).toContain("\\uFE0F");
		questions.answer(questions.list[0]?.id as string, "deny");
		await answer;
	});

	test("a notification's title cuts the page's title on its own; the site stays whole", () => {
		const view = {
			id: "q",
			app: "Claude (claude.ai)",
			host: "claude.ai",
			tool: "page_x",
			title: "A".repeat(200),
			origin: "https://shop.example",
			args: "{}",
			site: true,
			expiresAt: 0,
		};
		const text = notificationText(view, "{}");
		expect(text.title).toBe(`Allow ${"A".repeat(59)}…?`);
		expect(text.contextMessage).toBe(
			"On shop.example · Closing this means Don't allow",
		);
		expect(notificationText({ ...view, title: "Order" }, "{}").title).toBe(
			"Allow Order?",
		);
		const { origin: _, title: __, ...bare } = view;
		expect(notificationText({ ...bare, site: false }, "{}")).toEqual({
			title: "Allow page_x?",
			message: "Claude (claude.ai) wants to run page_x.",
			contextMessage: "Closing this means Don't allow",
			buttons: ["Allow once"],
		});
		// Not the tab in front (DEC-230): said in the message.
		const inTab = { title: "Shop", pinned: true };
		expect(notificationText({ ...view, inTab }, "{}").message).toBe(
			"Claude (claude.ai) wants to run page_x in another tab.",
		);
		expect(
			notificationText(
				{ ...view, inTab, navigation: { to: "https://other.example/" } },
				"{}",
			).message,
		).toBe(
			"Claude (claude.ai) wants to take another tab to https://other.example/",
		);
	});

	test("a question for a tab not in front carries its title, invisible characters shown and cut, and whether it is pinned (DEC-230)", async () => {
		const questions = new Questions(fakeHost());
		const asked = questions.ask(request(), {
			tabId: 7,
			origin: "https://site.test",
			inTab: { title: `a‮b${"x".repeat(300)}`, pinned: true },
		});
		await settle();
		const view = questions.list.at(-1);
		expect(view?.inTab?.pinned).toBe(true);
		expect(view?.inTab?.title.startsWith("a\\u202Eb")).toBe(true);
		expect(view?.inTab?.title.length).toBe(200);
		questions.answer(view?.id as string, "deny");
		await asked;
	});

	test("the site's switch is named only for a page tool of an http(s) site, never for a navigation", async () => {
		const host = fakeHost();
		const questions = new Questions(host);
		const navigation = questions.ask(request(), {
			tabId: 7,
			origin: "https://site.test",
			navigation: { to: "https://other.test/" },
		});
		await settle();
		expect(questions.list.at(-1)?.site).toBe(false);
		questions.answer(questions.list.at(-1)?.id as string, "deny");
		await navigation;
		for (const [origin, site] of [
			["https://site.test", true],
			["http://localhost:8080", true],
			["null", false],
			["file://", false],
			["chrome-extension://abc", false],
		] as const) {
			const answer = questions.ask(request(), { tabId: 7, origin });
			await settle();
			const q = questions.list.at(-1);
			expect(q?.site).toBe(site);
			questions.answer(q?.id as string, "deny");
			await answer;
		}
	});
});

describe("tools left out (DEC-245)", () => {
	test("only for http(s) origins: an opaque origin (null) is never chosen for", () => {
		expect(allowable("https://site.test")).toBe(true);
		expect(allowable("http://127.0.0.1:3000")).toBe(true);
		for (const origin of [
			"null",
			"",
			"file://",
			"data:text/html,x",
			"chrome-extension://abc",
			"https://site.test/path",
		])
			expect(allowable(origin)).toBe(false);
		const leftOut = { null: ["t"], "https://site.test": ["t"] };
		expect(isLeftOut(leftOut, "null", "t")).toBe(false);
		expect(isLeftOut(leftOut, "https://site.test", "t")).toBe(true);
		expect(isLeftOut(leftOut, "https://site.test", "u")).toBe(false);
	});

	test("kept by origin and name; off and on again; an opaque origin changes nothing; the old allowedTools goes", async () => {
		const kv = memoryKv({ allowedTools: { "https://site.test": ["c"] } });
		expect(await setLeftOut(kv, "https://site.test", "b", true)).toEqual({
			"https://site.test": ["b"],
		});
		expect(await setLeftOut(kv, "https://site.test", "a", true)).toEqual({
			"https://site.test": ["a", "b"],
		});
		expect(await setLeftOut(kv, "null", "a", true)).toEqual({
			"https://site.test": ["a", "b"],
		});
		expect(await setLeftOut(kv, "https://site.test", "a", false)).toEqual({
			"https://site.test": ["b"],
		});
		expect(await setLeftOut(kv, "https://site.test", "b", false)).toEqual({});
		expect(await loadLeftOut(kv)).toEqual({});
		expect(kv.data.has("allowedTools")).toBe(false);
	});
});

describe("the settings in IndexedDB", () => {
	test("a write is all or nothing: a value that cannot be cloned stores none", async () => {
		const kv = memoryKv({ relay: "https://relay" });
		await expect(
			kv.set({ aiOn: true, allowedTools: {}, bad: () => {} }),
		).rejects.toThrow();
		expect(await kv.all()).toEqual({ relay: "https://relay" });
	});

	test("the address secret: loaded once, read from memory, written through", async () => {
		const kv = memoryKv({
			"tab-mcp:secret:https://relay:tab-mcp-for-chrome": "s1",
			relay: "https://relay",
		});
		const storage = await CachedSecretStorage.load(kv);
		expect(
			storage.getItem("tab-mcp:secret:https://relay:tab-mcp-for-chrome"),
		).toBe("s1");
		// Only the library's keys.
		expect(storage.getItem("relay")).toBeNull();
		storage.setItem("tab-mcp:secret:https://other:tab-mcp-for-chrome", "s2");
		expect(
			storage.getItem("tab-mcp:secret:https://other:tab-mcp-for-chrome"),
		).toBe("s2");
		await storage.written;
		expect(kv.data.get("tab-mcp:secret:https://other:tab-mcp-for-chrome")).toBe(
			"s2",
		);
	});

	test("the paired apps as last listed: kept for a panel while off, anything else dropped (EQ 8)", async () => {
		const kv = memoryKv();
		expect(await loadGrants(kv)).toEqual([]);
		const claude = { grantId: "g1", name: "Claude", host: "claude.ai" };
		await saveGrants(kv, [claude]);
		expect(await loadGrants(kv)).toEqual([claude]);
		await kv.set({
			grants: [
				{ ...claude, extra: 1 },
				{ grantId: 2, name: "", host: "x" },
				null,
				"g3",
			],
		});
		expect(await loadGrants(kv)).toEqual([claude]);
		await kv.set({ grants: "nope" });
		expect(await loadGrants(kv)).toEqual([]);
	});
});

describe("allowing every tool of a site, also its later ones (DEC-237)", () => {
	test("kept by origin beside the tools left out, only for an http(s) origin", async () => {
		const kv = memoryKv({ leftOutTools: { "https://site.test": ["c"] } });
		expect(await loadAllowedSites(kv)).toEqual([]);
		expect(await setAllowedSite(kv, "https://site.test", true)).toEqual([
			"https://site.test",
		]);
		expect(await setAllowedSite(kv, "https://a.test", true)).toEqual([
			"https://a.test",
			"https://site.test",
		]);
		// An opaque origin would be every sandboxed page at once.
		expect(await setAllowedSite(kv, "null", true)).toEqual([
			"https://a.test",
			"https://site.test",
		]);
		const sites = await loadAllowedSites(kv);
		expect(isSiteAllowed(sites, "https://site.test")).toBe(true);
		// The exact origin: not another scheme, port or host under it.
		expect(isSiteAllowed(sites, "http://site.test")).toBe(false);
		expect(isSiteAllowed(sites, "https://site.test:8443")).toBe(false);
		expect(isSiteAllowed(sites, "https://shop.site.test")).toBe(false);
		expect(isSiteAllowed(["null"], "null")).toBe(false);
		// Off: gone; the tools left out were never touched.
		expect(await setAllowedSite(kv, "https://site.test", false)).toEqual([
			"https://a.test",
		]);
		expect(await loadLeftOut(kv)).toEqual({ "https://site.test": ["c"] });
		// What is stored is read as a list of texts, whatever is there.
		expect(await loadAllowedSites(memoryKv({ allowedSites: "x" }))).toEqual([]);
		expect(
			await loadAllowedSites(memoryKv({ allowedSites: ["https://a.test", 1] })),
		).toEqual(["https://a.test"]);
	});
});

describe("deciding whether a consequential page tool may run (DEC-245)", () => {
	/** A decider with the allowed sites. */
	function decider(reply: Answer | "timeout" | "busy" = "allow") {
		const sites: string[] = [];
		const asked: unknown[] = [];
		const t = {
			sites,
			asked,
			reply,
			/** "Never ask" is on, until this aborts. */
			neverAsk: undefined as AbortSignal | undefined,
			d: {
				siteAllowed: (origin: string) => isSiteAllowed(sites, origin),
				neverAsk: async () => t.neverAsk,
				ask: async (_r: ConfirmRequest, where: unknown) => {
					asked.push(where);
					return t.reply;
				},
			},
		};
		return t;
	}
	const page1: LookedUp = {
		tabId: 7,
		origin: "https://site.test",
		documentId: "doc-1",
		name: "place_order",
		readOnly: false,
	};

	test("Allow runs this call; the next one asks again", async () => {
		const t = decider("allow");
		await decide(t.d, request(), page1);
		await decide(t.d, request(), page1);
		expect(t.asked).toEqual([
			{ tabId: 7, origin: "https://site.test" },
			{ tabId: 7, origin: "https://site.test" },
		]);
	});

	test("Never ask on: it runs without a question, on every site; but only for an AI app through the relay (DEC-248)", async () => {
		const t = decider("deny");
		t.neverAsk = new AbortController().signal;
		// It may run until "Never ask" goes off.
		expect(await decide(t.d, request(), page1)).toBe(t.neverAsk);
		await decide(t.d, request(), { ...page1, origin: "null" });
		expect(t.asked).toEqual([]);
		await expect(
			decide(t.d, { ...request(), client: { kind: "webmcp" } }, page1),
		).rejects.toThrow("did not allow");
		t.neverAsk = undefined;
		await expect(decide(t.d, request(), page1)).rejects.toThrow(
			"did not allow",
		);
		expect(t.asked).toHaveLength(1);
	});

	test("nothing allows the tool on its own: an answer the question no longer offers (site) counts as once", async () => {
		const t = decider("site");
		await decide(t.d, request(), page1);
		t.reply = "deny";
		await expect(decide(t.d, request(), page1)).rejects.toThrow(
			"did not allow",
		);
		expect(t.asked).toHaveLength(2);
	});

	test("Always allow all tools on <host>: no question there, for every AI app and page; another site still asks", async () => {
		const t = decider("deny");
		t.sites.push("https://site.test");
		await decide(t.d, request(), page1);
		await decide(t.d, request(), { ...page1, documentId: "doc-2" });
		await decide(
			t.d,
			{ ...request(), client: { ...request().client, grantId: "g2" } },
			page1,
		);
		expect(t.asked).toEqual([]);
		await expect(
			decide(t.d, request(), { ...page1, origin: "https://other.test" }),
		).rejects.toThrow("did not allow");
		expect(t.asked).toHaveLength(1);
	});

	test("never for an opaque origin; a refusal, a timeout or too many waiting say so", async () => {
		const t = decider("deny");
		t.sites.push("null");
		await expect(
			decide(t.d, request(), { ...page1, origin: "null" }),
		).rejects.toThrow("did not allow");
		t.reply = "timeout";
		await expect(decide(t.d, request(), page1)).rejects.toThrow(
			"did not answer within 60 s",
		);
		// Too many waiting already: not asked, said so.
		t.reply = "busy";
		await expect(decide(t.d, request(), page1)).rejects.toThrow(
			"this one was not asked",
		);
	});

	test("only AI apps through the relay", async () => {
		const t = decider("allow");
		t.sites.push("https://site.test");
		await expect(
			decide(t.d, { ...request(), client: { kind: "webmcp" } }, page1),
		).rejects.toThrow("did not allow");
		expect(t.asked).toEqual([]);
	});
});

describe("the panel's status", () => {
	const down = {
		state: "disconnected" as const,
		grants: 0,
		aiOn: false,
		replaced: false,
	};

	test("down with AI access left on is retrying, not off (EQ 3)", () => {
		expect(panelStatus(down)).toBe("off");
		expect(panelStatus({ ...down, aiOn: true })).toBe("retrying");
		expect(panelStatus({ ...down, state: "reconnecting" })).toBe("retrying");
		// Taken over: nothing connects by itself.
		expect(panelStatus({ ...down, aiOn: true, replaced: true })).toBe("off");
		expect(panelStatus({ ...down, state: "connecting", aiOn: true })).toBe(
			"connecting",
		);
		expect(panelStatus({ ...down, state: "connected", aiOn: true })).toBe(
			"waiting",
		);
		expect(
			panelStatus({ ...down, state: "connected", aiOn: true, grants: 1 }),
		).toBe("on");
	});
});

describe("the AI apps' calls running, for the panel's glow (DEC-225)", () => {
	const start = (mcp: EventTarget, id: number) =>
		mcp.dispatchEvent(new CustomEvent("toolcall", { detail: { id } }));
	const end = (mcp: EventTarget, id: number) =>
		mcp.dispatchEvent(new CustomEvent("toolcallend", { detail: { id } }));

	function watched() {
		let told = 0;
		const calls = new RunningCalls(() => told++);
		const mcp = new EventTarget();
		const listening = new AbortController();
		calls.watch(mcp, listening.signal);
		return { calls, mcp, listening, told: () => told };
	}

	test("calls that overlap: the panels are told when the first starts and the last ends, not for each", () => {
		const t = watched();
		expect(t.calls.any).toBe(false);
		start(t.mcp, 1);
		expect([t.calls.any, t.told()]).toEqual([true, 1]);
		for (const id of [2, 3, 4]) start(t.mcp, id);
		for (const id of [1, 3, 2]) end(t.mcp, id);
		expect([t.calls.any, t.told()]).toEqual([true, 1]);
		end(t.mcp, 4);
		expect([t.calls.any, t.told()]).toEqual([false, 2]);
	});

	test("one call after the other: told at each start and end", () => {
		const t = watched();
		for (const id of [1, 2]) {
			start(t.mcp, id);
			end(t.mcp, id);
		}
		expect([t.calls.any, t.told()]).toEqual([false, 4]);
	});

	test("an end with no start counts for nothing", () => {
		const t = watched();
		start(t.mcp, 1);
		end(t.mcp, 7);
		expect([t.calls.any, t.told()]).toEqual([true, 1]);
	});

	test("a new connection (another relay): the old one's calls in flight are cleared, and its events, which still fire, are no longer heard", () => {
		const t = watched();
		start(t.mcp, 1);
		t.listening.abort();
		const next = new EventTarget();
		t.calls.watch(next, new AbortController().signal);
		expect([t.calls.any, t.told()]).toEqual([false, 2]);
		// The old connection's end of call 1, and a start, after its signal.
		start(t.mcp, 2);
		end(t.mcp, 1);
		expect([t.calls.any, t.told()]).toEqual([false, 2]);
		// The ids go on across connections (unique in the worker).
		start(next, 3);
		expect([t.calls.any, t.told()]).toEqual([true, 3]);
	});
});

describe("the worker's start", () => {
	test("the panel's state for a failed start carries the problem and nothing to act on", () => {
		const state = startProblem(new Error("IndexedDB refused"));
		expect(state.problem).toContain("IndexedDB refused");
		expect(state).toMatchObject({
			status: "off",
			grants: [],
			questions: [],
			expired: [],
			pairing: false,
			calling: false,
			recentCalls: 0,
		});
	});

	/** A panel's port the test drives. */
	function fakePort() {
		const posted: unknown[] = [];
		let listener: (m: unknown) => void = () => {};
		let disconnect = () => {};
		return {
			posted,
			say: (message: unknown) => listener(message),
			close: () => disconnect(),
			port: {
				postMessage: (m: unknown) => void posted.push(m),
				onMessage: (l: (m: unknown) => void) => {
					listener = l;
				},
				onDisconnect: (l: () => void) => {
					disconnect = l;
				},
			},
		};
	}

	/** A start the test settles by hand, one per call. */
	function starts() {
		const pending: {
			resolve: (c: string) => void;
			reject: (e: unknown) => void;
		}[] = [];
		const ready = () =>
			new Promise<string>((resolve, reject) =>
				pending.push({ resolve, reject }),
			);
		return { pending, ready };
	}

	test("a panel's messages wait on the start and arrive in their order (EQ 19)", async () => {
		const { pending, ready } = starts();
		const shared = ready();
		const panel = fakePort();
		const received: unknown[] = [];
		attachPanel(
			() => shared,
			panel.port,
			() => (m) => received.push(m),
		);
		for (let i = 0; i < 100; i++) panel.say({ type: "visible", visible: i });
		pending[0]?.resolve("connection");
		await settle();
		expect(received).toHaveLength(100);
		expect(received.map((m) => (m as { visible: number }).visible)).toEqual(
			Array.from({ length: 100 }, (_, i) => i),
		);
		// Attached: further messages go straight on, in order.
		panel.say({ type: "stop" });
		await settle();
		expect(received.at(-1)).toEqual({ type: "stop" });
	});

	test("a failed start shows the problem; the next message attaches the panel with what it said on connecting", async () => {
		const { pending, ready } = starts();
		const panel = fakePort();
		const attached: string[] = [];
		const received: unknown[] = [];
		attachPanel(ready, panel.port, (c) => {
			attached.push(c);
			return (m) => received.push(m);
		});
		panel.say({ type: "hello", windowId: 4 });
		panel.say({ type: "pair", on: true });
		panel.say({ type: "visible", visible: true });
		pending[0]?.reject(new Error("IndexedDB refused"));
		await settle();
		expect(panel.posted).toHaveLength(1);
		expect(JSON.stringify(panel.posted[0])).toContain("IndexedDB refused");
		expect(received).toEqual([]);
		// The panel's next message tries again; once attached, the
		// connection hears the panel's window and pairing first.
		panel.say({ type: "connect" });
		expect(pending).toHaveLength(2);
		pending[1]?.resolve("connection");
		await settle();
		expect(attached).toEqual(["connection"]);
		expect(received).toEqual([
			{ type: "hello", windowId: 4 },
			{ type: "pair", on: true },
			{ type: "visible", visible: true },
			{ type: "connect" },
		]);
	});

	test("a panel gone before the start is never attached", async () => {
		const { pending, ready } = starts();
		const panel = fakePort();
		const attached: string[] = [];
		attachPanel(ready, panel.port, (c) => {
			attached.push(c);
			return () => {};
		});
		panel.close();
		pending[0]?.resolve("connection");
		await settle();
		expect(attached).toEqual([]);
		expect(panel.posted).toEqual([]);
	});
});

describe("the service worker's bundle", () => {
	test("has no dynamic import(), which a service worker refuses", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tab-mcp-worker-bundle-"));
		try {
			const { outdir } = await build({ outdir: join(dir, "dist"), test: true });
			const code = await Bun.file(join(outdir, "background.js")).text();
			expect(code).not.toMatch(/\bimport\s*\(/);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
