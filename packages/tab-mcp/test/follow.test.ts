/**
 * A followed listen stream on its own (signin/follow.ts): what needs a clock
 * or a look-up answered at a chosen moment. The rest, over the relay, is in
 * group.test.ts.
 */

import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { Exchange, sseEvent } from "../src/exchange.ts";
import type { TabSession } from "../src/session.ts";
import {
	FollowedListen,
	type FollowHost,
	RETRY_MS,
	STEADY_MS,
} from "../src/signin/follow.ts";

beforeEach(() => {
	jest.useFakeTimers();
});
afterEach(() => {
	jest.useRealTimers();
});

const ACK = sseEvent(
	JSON.stringify({
		jsonrpc: "2.0",
		method: "notifications/subscriptions/acknowledged",
	}),
);

const exchange = (id: string) =>
	new Exchange({
		id,
		rpcId: 1,
		isListen: true,
		requestTimeoutMs: 1_000,
		keepAliveMs: 10_000_000,
		maxBodyBytes: 100_000,
		extraHeaders: {},
		cancel: () => {},
		onDone: () => {},
	});

/** Let what was written be read: no timer is needed for it. */
async function settle() {
	for (let i = 0; i < 50; i++) await Promise.resolve();
}

/** A stream on browser "A"; each one opened later is in `opened`. */
async function followed(granted: FollowHost["granted"] = async () => true) {
	const browser = (name: string) => ({ name }) as unknown as TabSession;
	const a = browser("A");
	const b = browser("B");
	const state = {
		a,
		b,
		target: a,
		opened: [] as Exchange[],
		refused: 0,
	};
	const begin = async (e: Exchange) => {
		e.onStart({
			type: "http.response.start",
			id: e.id,
			status: 200,
			headers: { "content-type": "text/event-stream" },
		});
		e.onChunk(ACK);
		await settle();
	};
	const first = exchange("first");
	const begun = begin(first);
	const listen = new FollowedListen(
		{ grantId: "g", group: "old", rpcId: 1, listedBy: undefined },
		exchange("client"),
		{ session: a, exchange: first, response: await first.response },
		{
			target: () => state.target,
			open: () => {
				const e = exchange(`next${state.opened.length}`);
				state.opened.push(e);
				return e;
			},
			granted,
			refuse: () => state.refused++,
			maxEventBytes: 100_000,
		},
	);
	await begun;
	await settle();
	return { listen, state, first, begin };
}

test("a stream that lasted a while and ended is tried again soon, one that ends at once later and later", async () => {
	const { state, first, begin } = await followed();
	/** End `e`; the ms until the next one is opened, tried in steps of the shortest wait. */
	const next = async (e: Exchange) => {
		const before = state.opened.length;
		e.onEnd();
		await settle();
		for (let waited = RETRY_MS; ; waited += RETRY_MS) {
			jest.advanceTimersByTime(RETRY_MS);
			await settle();
			const opened = state.opened[before];
			if (opened !== undefined) {
				await begin(opened);
				return { waited, opened };
			}
			if (waited > 100 * RETRY_MS) throw new Error("never opened again");
		}
	};
	const one = await next(first);
	const two = await next(one.opened);
	const three = await next(two.opened);
	expect([one.waited, two.waited, three.waited]).toEqual([
		RETRY_MS,
		2 * RETRY_MS,
		4 * RETRY_MS,
	]);
	jest.advanceTimersByTime(STEADY_MS);
	expect((await next(three.opened)).waited).toBe(RETRY_MS);
});

test("a merge while the grant is looked up: looked up again in the new group, not refused", async () => {
	const asked: string[] = [];
	const { listen, state } = await followed(async (group) => {
		asked.push(group);
		listen.group = "new";
		return group === "new";
	});
	state.target = state.b;
	listen.check();
	await settle();
	expect(asked).toEqual(["old", "new"]);
	expect(state.refused).toBe(0);
	expect(state.opened).toHaveLength(1);
});

test("a grant gone from the group it is in: refused", async () => {
	const { listen, state } = await followed(async () => false);
	state.target = state.b;
	listen.check();
	await settle();
	expect(state.refused).toBe(1);
	expect(state.opened).toHaveLength(0);
});
