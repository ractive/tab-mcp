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
	report,
	saveRecord,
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
});

describe("the results", () => {
	const filled = (task: string, answer: string, page?: boolean) => ({
		...chromeTemplate(taskById(task), "sonnet"),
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
				"| books | chrome | 1 | 1 | 60 | 20 | 12 | 11 | 1 |",
			);
			expect(table).toContain("| local-todo | chrome | 3 | 1 |");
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
		} finally {
			rmSync(out, { recursive: true, force: true });
		}
	});
});
