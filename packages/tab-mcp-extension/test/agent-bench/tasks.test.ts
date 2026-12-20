import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import {
	chromeRecord,
	chromeTemplate,
	MAX_RUNS,
	nextRun,
	offArmRan,
	type RunRecord,
	report,
	rescore,
	saveRecord,
	succeeded,
} from "./results.ts";
import {
	armsOf,
	missedIn,
	promptOf,
	startOf,
	TASKS,
	taskById,
} from "./tasks.ts";

const LOCAL = "http://127.0.0.1:8765";

/** A local page in happy-dom, its inline script run. */
async function load(name: string) {
	// Our own page: its script runs (happy-dom runs none by default).
	const window = new Window({
		url: `${LOCAL}/${name}`,
		settings: {
			enableJavaScriptEvaluation: true,
			suppressInsecureJavaScriptEnvironmentWarning: true,
		},
	});
	window.document.write(
		await Bun.file(join(import.meta.dir, "pages", name)).text(),
	);
	await window.happyDOM.waitUntilComplete();
	return window;
}

/** A copy of a public page's end state (no script), at `url`. */
async function fixture(url: string, html: string) {
	const window = new Window({ url });
	window.document.write(html);
	await window.happyDOM.waitUntilComplete();
	return window;
}

const check = (window: Window, id: string) =>
	window.eval(taskById(id).check.page as string) as Promise<{
		ok: boolean;
		detail: string;
	}>;

describe("the tasks", () => {
	test("each has a unique id, a start page and a check", async () => {
		expect(new Set(TASKS.map((t) => t.id)).size).toBe(TASKS.length);
		for (const task of TASKS) {
			expect(
				task.check.page !== undefined || task.check.answer !== undefined,
			).toBe(true);
			expect(promptOf(task, LOCAL)).toContain(startOf(task, LOCAL));
			if (task.kind === "local")
				expect(
					await Bun.file(join(import.meta.dir, "pages", task.start)).exists(),
				).toBe(true);
			else expect(task.start).toStartWith("https://");
			// The page check is one expression that parses.
			if (task.check.page)
				expect(() => new Function(`return ${task.check.page}`)).not.toThrow();
		}
	});

	test("the WebMCP arm has only the tasks whose page has tools", () => {
		expect(armsOf(taskById("local-todo"))).toEqual([
			"control",
			"webmcp",
			"chrome",
		]);
		expect(armsOf(taskById("httpbin-form"))).toEqual(["control", "chrome"]);
	});

	test("the answer patterns take a right answer and miss a wrong one", () => {
		const wiki = taskById("wikipedia");
		expect(
			missedIn(
				wiki,
				"About 9,154,242 people (2026); the charter dates from 1291.",
			),
		).toEqual([]);
		expect(missedIn(wiki, "About 8.9 million; 1291.")).toHaveLength(1);
		expect(
			missedIn(
				taskById("books"),
				"The Road to Little Dribbling, £23.21, In stock (3 available)",
			),
		).toEqual([]);
		expect(
			missedIn(
				taskById("books"),
				"The Road to Little Dribbling costs £23.21; 3 copies available.",
			),
		).toEqual([]);
		expect(
			missedIn(
				taskById("books"),
				"The Road to Little Dribbling, £23.21, 13 available",
			),
		).toHaveLength(1);
	});

	test("local-todo's check: wrong until the todos left are right", async () => {
		const window = await load("todo.html");
		const document = window.document;
		expect((await check(window, "local-todo")).ok).toBe(false);
		const add = (text: string) => {
			(document.getElementById("new") as unknown as HTMLInputElement).value =
				text;
			(
				document.getElementById("add") as unknown as HTMLFormElement
			).requestSubmit();
		};
		for (const text of [
			"Buy milk",
			"Call the bank",
			"Pay rent",
			"Water plants",
		])
			add(text);
		const item = (text: string) =>
			[...document.querySelectorAll("#todos li")].find(
				(li) => li.querySelector(".text")?.textContent === text,
			) as unknown as HTMLElement;
		for (const text of ["Call the bank", "Pay rent"])
			(item(text).querySelector("button") as HTMLButtonElement).click();
		const result = await check(window, "local-todo");
		expect(result).toEqual({
			ok: true,
			detail: JSON.stringify({ texts: ["Buy milk", "Water plants"], done: 0 }),
		});
		await window.happyDOM.close();
	});

	test("local-form's check: the values as given, and only then", async () => {
		const window = await load("form.html");
		const document = window.document;
		expect((await check(window, "local-form")).ok).toBe(false);
		const field = (selector: string) =>
			document.querySelector(selector) as unknown as HTMLInputElement;
		field('[name="name"]').value = "Ada Muster";
		field('[name="phone"]').value = "044 123 45 67";
		field('[name="email"]').value = "ada@example.com";
		field('[value="large"]').checked = true;
		field('[value="bacon"]').checked = true;
		field('[value="mushroom"]').checked = true;
		field('[name="delivery"]').value = "19:30";
		field('[name="comment"]').value = "Ring twice";
		(
			document.getElementById("order") as unknown as HTMLFormElement
		).requestSubmit();
		expect((await check(window, "local-form")).ok).toBe(true);
		expect(document.getElementById("number")?.textContent).toBe("ORD-2741");
		await window.happyDOM.close();
	});

	// TodoMVC's markup (React build): the active view hides completed todos.
	const todomvc = (clear: boolean, count: string, hash = "#/active") =>
		fixture(
			`https://todomvc.com/examples/react/dist/${hash}`,
			`<section class="todoapp"><ul class="todo-list"><li><div class="view"><label>Cheese</label></div></li><li><div class="view"><label>Coffee</label></div></li></ul><footer class="footer"><span class="todo-count">${count}</span>${clear ? '<button class="clear-completed">Clear completed</button>' : ""}</footer></section>`,
		);

	test("todomvc's check: completed todos left in the active view fail it", async () => {
		const left = await todomvc(true, "2 items left!");
		expect((await check(left, "todomvc")).ok).toBe(false);
		await left.happyDOM.close();
		const cleared = await todomvc(false, "2 items left!");
		expect((await check(cleared, "todomvc")).ok).toBe(true);
		await cleared.happyDOM.close();
		// Checked under "All" at the end: done too.
		const all = await todomvc(false, "2 items left!", "#/");
		const result = await check(all, "todomvc");
		expect(result.ok).toBe(true);
		expect(JSON.parse(result.detail).hash).toBe("#/");
		await all.happyDOM.close();
	});

	test("todomvc's recheck agrees with its page check on the recorded detail", async () => {
		const recheck = taskById("todomvc").check.recheck;
		for (const [clear, count, hash] of [
			[false, "2 items left!", "#/"],
			[true, "2 items left!", "#/active"],
			[false, "3 items left!", "#/active"],
		] as const) {
			const window = await todomvc(clear, count, hash);
			const result = await check(window, "todomvc");
			expect(recheck?.(result.detail)).toBe(result.ok);
			await window.happyDOM.close();
		}
		expect(recheck?.("the page check did not run: x")).toBeUndefined();
	});

	// The store demo's open cart.
	const store = (names: string[], total: number) =>
		fixture(
			"https://andreinwald.github.io/webmcp-demo/",
			`<button class="cart-button">🛒 Cart (${names.length})</button><div class="cart-sidebar"><div class="cart-items">${names.map((n) => `<div class="cart-item"><div class="cart-item-info"><h4>${n}</h4></div></div>`).join("")}</div><div class="cart-footer"><div class="cart-total">Total: ${total}</div></div></div>`,
		);
	const SHOES = [
		"Nike Mercurial Vapor 13 Elite FG",
		"Nike Phantom Vision Elite Dynamic Fit FG",
		"Nike Phantom Venom Academy FG",
	];

	test("store's check: exactly the three shoes, total 480", async () => {
		const right = await store(SHOES, 480);
		expect((await check(right, "store")).ok).toBe(true);
		await right.happyDOM.close();
		const more = await store([...SHOES, "Nike Air Force 1"], 570);
		expect((await check(more, "store")).ok).toBe(false);
		await more.happyDOM.close();
		expect(missedIn(taskById("store"), "The total is $480.")).toEqual([]);
	});
});

describe("the results", () => {
	const filled = (task: string, answer: string, page?: boolean) => ({
		...chromeTemplate(taskById(task)),
		model: "claude-sonnet-5-5",
		freshSession: true,
		wallMs: 60_000,
		apiMs: 40_000,
		turns: 12,
		toolCalls: 11,
		toolErrors: 1,
		denied: 0,
		answer,
		...(page === undefined ? {} : { page: { ok: page, detail: "seen" } }),
	});

	test("a Claude in Chrome run: checked, numbered, at most three", async () => {
		const out = mkdtempSync(join(tmpdir(), "agent-bench-test-"));
		try {
			const first = chromeRecord(
				filled("local-todo", "Buy milk, Water plants", true),
				out,
			);
			expect(first).toMatchObject({
				run: 1,
				ok: true,
				outsideMs: 20_000,
				missed: [],
			});
			await saveRecord(out, first);
			const wrong = chromeRecord(filled("local-todo", "done", false), out);
			expect(wrong).toMatchObject({ run: 2, ok: false });
			await saveRecord(out, wrong);
			await saveRecord(out, chromeRecord(filled("books", "no idea"), out));
			await saveRecord(out, { ...wrong, run: 3 });
			expect(nextRun(out, "chrome", "local-todo")).toBeUndefined();
			expect(() => chromeRecord(filled("local-todo", "x", true), out)).toThrow(
				`at most ${MAX_RUNS}`,
			);
			const table = report(
				[first, wrong, { ...wrong, run: 3 }].concat(
					chromeRecord(
						filled("books", "The Road to Little Dribbling, 23.21, 3 available"),
						out,
					),
				),
			);
			expect(table).toContain(
				"| books | chrome (by hand) | 1 | 1 | 60 | 20 | 12 | 11 | 1 |",
			);
			expect(table).toContain("| local-todo | chrome (by hand) | 3 | 1 |");
		} finally {
			rmSync(out, { recursive: true, force: true });
		}
	});

	test("a filled-in file without the page check's result is refused", () => {
		const out = mkdtempSync(join(tmpdir(), "agent-bench-test-"));
		try {
			const bad = { ...filled("local-todo", "x"), page: undefined };
			expect(() => chromeRecord(bad, out)).toThrow("page must be");
			expect(() =>
				chromeRecord({ ...filled("books", "x"), arm: "control" }, out),
			).toThrow("only the Claude in Chrome arm");
			expect(() =>
				chromeRecord({ ...filled("books", "x"), turns: "12" }, out),
			).toThrow("turns must be");
			expect(() =>
				chromeRecord({ ...filled("books", "x"), model: "" }, out),
			).toThrow("model must");
			expect(() =>
				chromeRecord({ ...filled("books", "x"), freshSession: null }, out),
			).toThrow("freshSession must");
			expect(() =>
				chromeRecord(
					{ ...filled("books", "x"), tokens: { input: 1, output: 2 } },
					out,
				),
			).toThrow("tokens must be");
		} finally {
			rmSync(out, { recursive: true, force: true });
		}
	});
});

describe("the report", () => {
	const run = (over: Partial<RunRecord>): RunRecord => ({
		task: "books",
		arm: "chrome",
		run: 1,
		at: "2026-12-20T00:00:00Z",
		model: "m",
		wallMs: null,
		apiMs: null,
		outsideMs: null,
		turns: null,
		toolCalls: null,
		toolErrors: null,
		denied: null,
		tokens: null,
		costUsd: null,
		answer: "",
		missed: [],
		ok: false,
		...over,
	});

	test("an off-arm try that was refused does not fail the run; one that ran does", () => {
		const refused = {
			tool: "mcp__tab-mcp__webmcp_call",
			text: "<tool_use_error>Error: No such tool available: mcp__tab-mcp__webmcp_call</tool_use_error>",
		};
		const tried = {
			task: "local-todo",
			arm: "control" as const,
			page: { ok: true, detail: "" },
			offArm: ["mcp__tab-mcp__webmcp_call"],
			toolErrorTexts: [refused],
		};
		expect(offArmRan(tried)).toEqual([]);
		expect(succeeded(taskById("local-todo"), { ...tried, missed: [] })).toBe(
			true,
		);
		// Twice tried, once refused: one ran.
		const twice = { ...tried, offArm: [...tried.offArm, ...tried.offArm] };
		expect(offArmRan(twice)).toEqual(["mcp__tab-mcp__webmcp_call"]);
		expect(succeeded(taskById("local-todo"), { ...twice, missed: [] })).toBe(
			false,
		);
		// A failure of another kind is no refusal.
		expect(
			offArmRan({
				...tried,
				toolErrorTexts: [{ tool: refused.tool, text: "Error: timeout" }],
			}),
		).toEqual(["mcp__tab-mcp__webmcp_call"]);
	});

	test("old records are scored again by today's checks", () => {
		const old = run({
			task: "local-todo",
			arm: "control",
			page: { ok: true, detail: "" },
			offArm: ["mcp__tab-mcp__webmcp_call"],
			toolErrorTexts: [
				{ tool: "mcp__tab-mcp__webmcp_call", text: "No such tool available" },
			],
			ok: false,
		});
		expect(rescore(old).ok).toBe(true);
		const books = run({
			answer: "The Road to Little Dribbling, £23.21, 3 copies available",
			missed: ["/3 available/i"],
		});
		expect(rescore(books)).toMatchObject({ ok: true, missed: [] });
		expect(rescore({ ...old, task: "gone" })).toEqual({ ...old, task: "gone" });
		expect(report([old])).toContain(
			"| local-todo | control | 1 | 1 | - | - | - | - | - | 1 | - | - |",
		);
	});

	test("unknown counts stay unknown, skips are listed, runs by hand apart", () => {
		const table = report(
			[run({ setupCalls: 0 }), run({ run: 2, setupCalls: 0 }), run({ run: 3 })],
			[
				{ task: "kanban", arm: "webmcp", at: "x", reason: "first" },
				{ task: "kanban", arm: "webmcp", at: "y", reason: "no page tools" },
			],
		);
		expect(table).toContain(
			"| books | chrome | 2 | 0 | - | - | - | - | - | 0 | - | - |",
		);
		expect(table).toContain("| books | chrome (by hand) | 1 | 0 |");
		expect(table).toContain("- kanban (webmcp): no page tools");
		expect(table).not.toContain("(webmcp): first");
	});

	test("a run is never saved over another", async () => {
		const out = mkdtempSync(join(tmpdir(), "agent-bench-test-"));
		try {
			await saveRecord(out, run({}));
			await expect(saveRecord(out, run({}))).rejects.toThrow("there already");
		} finally {
			rmSync(out, { recursive: true, force: true });
		}
	});
});
