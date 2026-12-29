/**
 * "Never ask (YOLO)" itself (iteration 61, DEC-248): what turns it on, what
 * keeps it on across a worker's restart, and everything that ends it. What
 * a call does under it: `control-host.test.ts`, `decision-table.test.ts`;
 * the panel's command and the badge: `connection.test.ts`.
 */

import { describe, expect, spyOn, test } from "bun:test";
import type { ToolCallClient } from "@ractive-ch/tab-mcp-client";
import {
	NEVER_ASK_KEY,
	NEVER_ASK_NOW,
	NEVER_ASK_OFF,
	NeverAsk,
	neverAskLine,
} from "../src/worker/never-ask.ts";
import { memorySession } from "../src/worker/targets.ts";

function setup(session = memorySession()) {
	const s = {
		session,
		may: true,
		held: true as boolean | Error,
		went: 0,
		changed: 0,
	};
	const make = () =>
		new NeverAsk({
			session,
			may: () => s.may,
			held: async () => {
				if (s.held instanceof Error) throw s.held;
				return s.held;
			},
			wentOff: () => void s.went++,
			changed: () => void s.changed++,
		});
	return { ...s, s, make, it: make() };
}

const stored = (session: { data: Map<string, unknown> }) =>
	session.data.get(NEVER_ASK_KEY);

describe("Never ask (DEC-248)", () => {
	test("off at first; on, it is stored in the session's storage and a worker that starts again in the session finds it on", async () => {
		const { it, make, session, s } = setup();
		expect(await it.active()).toBeUndefined();
		await it.load();
		expect(it.since).toBeUndefined();
		expect(await it.turnOn()).toBe(true);
		expect(it.since).toBeNumber();
		expect(await it.active()).toBe(it.since as number);
		expect(stored(session)).toEqual({ since: it.since });
		expect(s.changed).toBe(1);
		const next = make();
		expect(next.since).toBeUndefined();
		await next.load();
		expect(next.since).toBe(it.since as number);
	});

	test("what runs because of it runs until `ended` aborts: at once as it goes off, a new one each time it goes on", async () => {
		const { it, make } = setup();
		expect(it.ended).toBeUndefined();
		await it.turnOn();
		const first = it.ended as AbortSignal;
		expect(first.aborted).toBe(false);
		it.off();
		expect(first.aborted).toBe(true);
		expect((first.reason as Error).message).toBe(NEVER_ASK_OFF);
		expect(it.ended).toBeUndefined();
		await it.turnOn();
		expect(it.ended).not.toBe(first);
		expect(it.ended?.aborted).toBe(false);
		// Read back after a restart too.
		const next = make();
		await next.load();
		expect(next.ended?.aborted).toBe(false);
	});

	test("a browser start (the session's storage empty) finds it off", async () => {
		const { it } = setup();
		await it.turnOn();
		const after = setup(memorySession());
		await after.it.load();
		expect(after.it.since).toBeUndefined();
	});

	test("a storage that cannot be read, or holds anything else, means off, and what is stored goes", async () => {
		const { make, session } = setup();
		const get = session.get;
		session.data.set(NEVER_ASK_KEY, { since: 1 });
		session.get = async () => {
			throw new Error("no storage");
		};
		const one = make();
		await one.load();
		expect(one.since).toBeUndefined();
		await Bun.sleep(1);
		expect(session.data.has(NEVER_ASK_KEY)).toBe(false);
		session.get = get;
		for (const odd of [
			true,
			1,
			null,
			{},
			{ since: "1" },
			{ since: Number.NaN },
			{ since: Date.now() + 60_000 },
		]) {
			session.data.set(NEVER_ASK_KEY, odd);
			const it = make();
			await it.load();
			expect(it.since).toBeUndefined();
			await Bun.sleep(1);
			expect(session.data.has(NEVER_ASK_KEY)).toBe(false);
		}
	});

	test("not without AI access (or by policy), nor without the access to all sites; also at a start", async () => {
		const { it, make, session, s } = setup();
		s.may = false;
		expect(await it.turnOn()).toBe(false);
		s.may = true;
		for (const held of [false, new Error("no answer")]) {
			s.held = held;
			expect(await it.turnOn()).toBe(false);
		}
		expect(session.data.has(NEVER_ASK_KEY)).toBe(false);
		s.held = true;
		for (const end of [
			() => {
				s.may = false;
			},
			() => {
				s.held = false;
			},
		]) {
			s.may = true;
			s.held = true;
			session.data.set(NEVER_ASK_KEY, { since: 1 });
			end();
			const next = make();
			await next.load();
			expect(next.since).toBeUndefined();
			await Bun.sleep(1);
			expect(session.data.has(NEVER_ASK_KEY)).toBe(false);
		}
	});

	test("off: at once, its calls ended, forgotten; a second off ends nothing more", async () => {
		const { it, session, s } = setup();
		await it.turnOn();
		it.off();
		expect(it.since).toBeUndefined();
		expect([s.went, s.changed]).toEqual([1, 2]);
		await Bun.sleep(1);
		expect(session.data.has(NEVER_ASK_KEY)).toBe(false);
		it.off();
		expect([s.went, s.changed]).toEqual([1, 2]);
	});

	test("off while it is being turned on wins, before and during the write", async () => {
		const { it, session } = setup();
		const early = it.turnOn();
		it.off();
		expect(await early).toBe(false);
		const set = session.set.bind(session);
		const write = Promise.withResolvers<void>();
		const writing = Promise.withResolvers<void>();
		session.set = async (items) => {
			writing.resolve();
			await write.promise;
			await set(items);
		};
		const late = it.turnOn();
		await writing.promise;
		it.off();
		write.resolve();
		expect(await late).toBe(false);
		expect(it.since).toBeUndefined();
		await Bun.sleep(1);
		// The removal came after the write it was too late for.
		expect(session.data.has(NEVER_ASK_KEY)).toBe(false);
	});

	test("a write that fails leaves it off", async () => {
		const { it, session } = setup();
		session.set = async () => {
			throw new Error("full");
		};
		expect(await it.turnOn()).toBe(false);
		expect(it.since).toBeUndefined();
	});

	test("the access taken away: off with the browser's event, and at the next call without one", async () => {
		const { it, s } = setup();
		await it.turnOn();
		await it.accessChanged();
		expect(it.since).toBeNumber();
		s.held = false;
		await it.accessChanged();
		expect(it.since).toBeUndefined();
		s.held = true;
		await it.turnOn();
		s.held = new Error("no answer");
		expect(await it.active()).toBeUndefined();
		expect(it.since).toBeUndefined();
	});

	test("what could not be forgotten is forgotten by the alarm; one on again is left alone", async () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			const { it, session } = setup();
			await it.turnOn();
			const remove = session.remove.bind(session);
			session.remove = async () => {
				throw new Error("no storage");
			};
			it.off();
			await Bun.sleep(1);
			expect(session.data.has(NEVER_ASK_KEY)).toBe(true);
			session.remove = remove;
			it.retry();
			await Bun.sleep(1);
			expect(session.data.has(NEVER_ASK_KEY)).toBe(false);
			await it.turnOn();
			it.retry();
			await Bun.sleep(1);
			expect(session.data.has(NEVER_ASK_KEY)).toBe(true);
		} finally {
			warn.mockRestore();
		}
	});

	test("what AI apps are told (DEC-254): facts, only while it is on; where it is said once, once per AI app each time it goes on", async () => {
		const { it, s } = setup();
		const line = neverAskLine(it);
		const app = (grantId: string) =>
			({ kind: "relay", grantId, host: "claude.ai" }) as ToolCallClient;
		expect(await line(app("a"))).toBeUndefined();
		expect(await line(app("a"), "once")).toBeUndefined();
		await it.turnOn();
		// Where it may not arrive (a group's joined list_tabs) it does not count as told.
		expect(await line(app("c"), "may-be-lost")).toBe(NEVER_ASK_NOW);
		expect(await line(app("c"), "once")).toBe(NEVER_ASK_NOW);
		expect(await line(app("c"), "once")).toBeUndefined();
		// Told where it is always said: not again where it is said once.
		expect(await line(app("a"))).toBe(NEVER_ASK_NOW);
		expect(await line(app("a"))).toBe(NEVER_ASK_NOW);
		expect(await line(app("a"), "once")).toBeUndefined();
		// Another AI app has not had it.
		expect(await line(app("b"), "once")).toBe(NEVER_ASK_NOW);
		expect(await line(app("b"), "once")).toBeUndefined();
		it.off();
		expect(await line(app("a"))).toBeUndefined();
		await Bun.sleep(2);
		await it.turnOn();
		expect(await line(app("a"), "once")).toBe(NEVER_ASK_NOW);
		// The access gone without an event: not said, and off.
		s.held = false;
		expect(await line(app("a"))).toBeUndefined();
		expect(it.since).toBeUndefined();
		// It invites nothing, and names where to see whether it still holds.
		expect(NEVER_ASK_NOW).toContain("while browser_snapshot says so");
		expect(NEVER_ASK_NOW).not.toMatch(/free|safe|allowed|may|please|YOLO/i);
		expect(NEVER_ASK_NOW.length).toBeLessThan(130);
	});

	test("content scripts cannot reach the session's storage: nothing in the extension opens it to them, and nothing keeps the switch anywhere else", async () => {
		const src = `${import.meta.dir}/../src`;
		const keys: string[] = [];
		for await (const file of new Bun.Glob("**/*.ts").scan(src)) {
			const text = await Bun.file(`${src}/${file}`).text();
			expect(text.includes("setAccessLevel")).toBe(false);
			if (text.includes("NEVER_ASK_KEY")) keys.push(file);
		}
		expect(keys).toEqual(["worker/never-ask.ts"]);
	});
});
