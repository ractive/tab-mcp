/**
 * Firefox's sidebar left open and empty (worker/sidebar.ts): after a crash
 * of Firefox's process for extensions the worker starts again, the panel
 * does not.
 */

import { describe, expect, test } from "bun:test";
import {
	EMPTY_AFTER_MS,
	LOAD_WAIT_MS,
	type SidebarApi,
	Sidebars,
} from "../src/worker/sidebar.ts";

/** Sidebars open in `open`; `panels` connected; a load connects them after `comesAfter` ms, or never. */
function fake(open: number[], panels: number[], comesAfter?: number) {
	const connected = new Set(panels);
	const state = { loads: 0, now: 0, connected };
	let due = Number.POSITIVE_INFINITY;
	const api: SidebarApi = {
		isOpen: async (id) => {
			if (id === 99) throw new Error("no window");
			return open.includes(id);
		},
		windows: async () => [1, 2, 99],
		connected: (id) => connected.has(id),
		load: async () => {
			state.loads++;
			if (comesAfter !== undefined) due = state.now + comesAfter;
		},
	};
	const sidebars = new Sidebars(api, async (ms) => {
		state.now += ms;
		if (state.now < due) return;
		due = Number.POSITIVE_INFINITY;
		for (const id of open) connected.add(id);
		sidebars.panelConnected();
	});
	return { sidebars, state };
}

describe("an empty sidebar (Firefox)", () => {
	test("open, and no panel came: loaded again, once until a panel comes", async () => {
		const { sidebars, state } = fake([1], []);
		await Promise.all([sidebars.check(), sidebars.check()]);
		expect(state.loads).toBe(1);
		expect(state.now).toBe(EMPTY_AFTER_MS);
		await sidebars.check();
		expect(state.loads).toBe(1);
		sidebars.panelConnected();
		await sidebars.check();
		expect(state.loads).toBe(2);
	});

	test("each window's own: the empty ones are loaded, one that shows its panel is not", async () => {
		const { sidebars, state } = fake([1, 2], [2]);
		await sidebars.check();
		expect(state.loads).toBe(1);
		const both = fake([1, 2], []);
		await both.sidebars.check();
		expect(both.state.loads).toBe(2);
	});

	test("nothing to do: no sidebar open, a panel connected, one that connects within the wait", async () => {
		const closed = fake([], []);
		await closed.sidebars.check();
		expect(closed.state.loads).toBe(0);
		const works = fake([1], [1]);
		await works.sidebars.check();
		expect(works.state).toMatchObject({ loads: 0, now: 0 });
		const late = fake([1], []);
		const checked = late.sidebars.check();
		late.state.connected.add(1);
		await checked;
		expect(late.state.loads).toBe(0);
	});

	test("shows: the open sidebar with its panel; an empty one once it is back", async () => {
		const works = fake([1], [1]);
		expect(await works.sidebars.shows(1)).toBe(true);
		expect(await works.sidebars.shows(2)).toBe(false);
		expect(await works.sidebars.shows(99)).toBe(false);
		expect(works.state).toMatchObject({ loads: 0, now: 0 });
		const empty = fake([1], [], 500);
		expect(await empty.sidebars.shows(1)).toBe(true);
		expect(empty.state.loads).toBe(1);
	});

	test("shows: one that does not come back is not waited for longer than that", async () => {
		const { sidebars, state } = fake([1], []);
		expect(await sidebars.shows(1)).toBe(false);
		expect(state.loads).toBe(1);
		expect(state.now).toBeLessThanOrEqual(LOAD_WAIT_MS + 1_000);
	});
});
