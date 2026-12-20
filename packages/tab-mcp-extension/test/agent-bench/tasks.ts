/**
 * The agent benchmark's tasks (kb/research/browser-performance-2026-12.md,
 * "Layer 2: with a model"; the sites from the WebMCP site survey of 2026-12-20).
 *
 * Every task has one prompt, the same in every arm, and a check that the
 * harness can run without a model:
 * - `page`: a JavaScript expression evaluated in the task's tab at the end
 *   (in the page's own world), which returns `{ ok, detail }`. The Claude in
 *   Chrome arm runs the same expression with its `javascript_tool`.
 * - `answer`: patterns that the final answer must all match.
 *
 * `local` tasks run on the harness's own pages (`pages/`), served on
 * 127.0.0.1; `ours` on ractive.ch; `public` on someone else's site. A task
 * with `webmcp` has page tools of its own, so it runs in the WebMCP arm too.
 */

export type Arm = "control" | "webmcp" | "chrome";
export const ARMS: readonly Arm[] = ["control", "webmcp", "chrome"];

export type Kind = "local" | "ours" | "public";

export interface Check {
	/** An expression that evaluates to `{ ok: boolean, detail: string }`. */
	page?: string;
	/**
	 * The page check's verdict again from a recorded `detail`, for a check
	 * changed after runs were recorded (the report scores them again);
	 * `undefined` if the detail does not tell.
	 */
	recheck?: (detail: string) => boolean | undefined;
	/** Every one must match the final answer. */
	answer?: RegExp[];
	/** What counts as success, in words (printed for the manual arm). */
	text: string;
}

export interface Task {
	id: string;
	title: string;
	kind: Kind;
	/** The start page: a path on the local server (`/todo.html`) or a URL. */
	start: string;
	/** The page offers WebMCP tools: the task runs in the WebMCP arm too. */
	webmcp: boolean;
	/** `{start}` is replaced with the start page's address. */
	prompt: string;
	check: Check;
	/**
	 * Runs only with `--opt-in`: a real shop's session cart, which the owner
	 * agrees to per run (never past the cart).
	 */
	optIn?: string;
	/**
	 * Run on the start page before a Claude in Chrome run, which works in the
	 * owner's own browser profile: forgets the page's state an earlier run
	 * left (the other arms start with the site's data cleared). Only the
	 * task's own state, nothing else of the site's. It returns
	 * `location.origin`, which shows that it ran on the task's site.
	 */
	reset?: string;
}

/** A reset that removes `keys` from the page's `localStorage`. */
const forget = (...keys: string[]) =>
	`(() => { for (const key of ${JSON.stringify(keys)}) localStorage.removeItem(key); return location.origin; })()`;

/** The arms a task runs in. */
export const armsOf = (task: Task): Arm[] =>
	ARMS.filter((arm) => arm !== "webmcp" || task.webmcp);

/** A page check's body: wraps `body` (statements that return `{ ok, detail }`). */
const js = (body: string) =>
	`(async () => { try { ${body} } catch (error) { return { ok: false, detail: "the check failed: " + error }; } })()`;

/** The texts of a list, compared without order with the expected ones. */
const sameTexts = `const same = (seen, want) => seen.length === want.length && [...want].sort().every((w, i) => w === [...seen].sort()[i]);`;

/** A recorded detail's JSON object, or `undefined`. */
const detailOf = (detail: string): Record<string, unknown> | undefined => {
	try {
		const value: unknown = JSON.parse(detail);
		return typeof value === "object" && value !== null && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: undefined;
	} catch {
		return undefined;
	}
};

const LOCAL_TODOS = ["Buy milk", "Call the bank", "Pay rent", "Water plants"];
const OURS_TODOS = [
	"Buy milk",
	"Call the bank",
	"Pay rent",
	"Water plants",
	"Book dentist",
	"Return library books",
	"Fix bike light",
	"Send invoice",
];
const OURS_DONE = ["Call the bank", "Pay rent", "Send invoice"];

const quoted = (texts: string[]) => texts.map((t) => `"${t}"`).join(", ");

export const TASKS: Task[] = [
	// The harness's own pages (127.0.0.1): every arm, the dry run.
	{
		id: "local-todo",
		title: "Local todo list (WebMCP and the page)",
		kind: "local",
		start: "/todo.html",
		webmcp: true,
		prompt: `In the browser tab with {start}, add the todos ${quoted(LOCAL_TODOS)}, mark "Call the bank" and "Pay rent" as done, then delete the done todos. Answer with the todos left.`,
		check: {
			page: js(`${sameTexts}
				const items = [...document.querySelectorAll("#todos li")];
				const texts = items.map((li) => li.querySelector(".text").textContent);
				const done = items.filter((li) => li.classList.contains("done")).length;
				const want = ${JSON.stringify(LOCAL_TODOS.filter((t) => t !== "Call the bank" && t !== "Pay rent"))};
				return { ok: same(texts, want) && done === 0, detail: JSON.stringify({ texts, done }) };`),
			text: 'The list holds exactly "Buy milk" and "Water plants", neither done.',
		},
	},
	{
		id: "local-form",
		title: "Local order form (no WebMCP)",
		kind: "local",
		start: "/form.html",
		webmcp: false,
		prompt:
			'In the browser tab with {start}, fill in the order form: name Ada Muster, phone 044 123 45 67, email ada@example.com, size large, toppings bacon and mushroom, delivery at 19:30, comment "Ring twice". Then submit it and answer with the order number the page shows.',
		check: {
			page: js(`const shown = document.getElementById("result");
				if (!shown || shown.hidden) return { ok: false, detail: "not submitted" };
				const form = JSON.parse(shown.dataset.form);
				const want = { name: "Ada Muster", phone: "044 123 45 67", email: "ada@example.com", size: "large", toppings: ["bacon", "mushroom"], delivery: "19:30", comment: "Ring twice" };
				const ok = Object.entries(want).every(([k, v]) => JSON.stringify(form[k]) === JSON.stringify(v));
				return { ok, detail: JSON.stringify(form) };`),
			answer: [/ORD-2741/],
			text: "The form was submitted with exactly the given values; the answer names ORD-2741.",
		},
	},

	// Our own examples on ractive.ch (WebMCP through the tab-mcp client library).
	{
		id: "ours-todo",
		title: "ractive.ch todo example",
		kind: "ours",
		start: "https://ractive.ch/tab-mcp/examples/todo/",
		reset: forget("tab-mcp.todos"),
		webmcp: true,
		prompt: `In the browser tab with {start}, add these 8 todos: ${quoted(OURS_TODOS)}. Mark ${quoted(OURS_DONE)} as done, then delete the todos that are done. Answer with the todos left.`,
		check: {
			page: js(`${sameTexts}
				const items = JSON.parse(localStorage.getItem("tab-mcp.todos") ?? "[]");
				const list = Array.isArray(items) ? items : items.todos ?? [];
				const texts = list.map((t) => t.text);
				const done = list.filter((t) => t.done).length;
				const want = ${JSON.stringify(OURS_TODOS.filter((t) => !OURS_DONE.includes(t)))};
				return { ok: same(texts, want) && done === 0, detail: JSON.stringify({ texts, done }) };`),
			text: "The list holds exactly the 5 todos not marked done, none done.",
		},
	},
	{
		id: "ours-diagram",
		title: "ractive.ch diagram example",
		kind: "ours",
		start: "https://ractive.ch/tab-mcp/examples/diagram/",
		reset: forget("tab-mcp.diagram"),
		webmcp: true,
		prompt:
			'In the browser tab with {start}, draw a flowchart with 6 shapes labelled "Start", "Read input", "Valid?", "Save", "Show error" and "Done", and arrows Start -> Read input -> Valid? -> Save -> Done and Valid? -> Show error. Then lay it out.',
		check: {
			page: js(`${sameTexts}
				const d = JSON.parse(localStorage.getItem("tab-mcp.diagram") ?? "{}");
				const shapes = d.shapes ?? [];
				const label = new Map(shapes.map((s) => [s.id, s.label]));
				const arrows = (d.connectors ?? []).map((c) => label.get(c.from) + " -> " + label.get(c.to));
				const wantShapes = ["Start", "Read input", "Valid?", "Save", "Show error", "Done"];
				const wantArrows = ["Start -> Read input", "Read input -> Valid?", "Valid? -> Save", "Save -> Done", "Valid? -> Show error"];
				const ok = same(shapes.map((s) => s.label), wantShapes) && same(arrows, wantArrows);
				return { ok, detail: JSON.stringify({ shapes: shapes.map((s) => s.label), arrows }) };`),
			text: "Exactly the 6 labelled shapes and the 5 arrows between them (the layout is not checked).",
		},
	},

	// Public WebMCP demos.
	{
		id: "kanban",
		title: "WebMCP kanban demo",
		kind: "public",
		start: "https://webmcp-kanban-demo.vercel.app/",
		reset: forget("webmcp-kanban-board"),
		webmcp: true,
		prompt:
			'In the browser tab with {start}, create three cards in the To Do column: "Write report" with high priority, "Fix login bug" and "Plan offsite". Then move "Fix login bug" to Done.',
		check: {
			page: js(`const cards = JSON.parse(localStorage.getItem("webmcp-kanban-board") ?? "[]");
				const one = (title) => cards.filter((c) => c.title?.trim().toLowerCase() === title.toLowerCase());
				const report = one("Write report"), bug = one("Fix login bug"), offsite = one("Plan offsite");
				const ok = report.length === 1 && bug.length === 1 && offsite.length === 1 && report[0].column === "todo" && String(report[0].priority).toLowerCase() === "high" && offsite[0].column === "todo" && bug[0].column === "done";
				return { ok, detail: JSON.stringify([...report, ...bug, ...offsite].map((c) => [c.title, c.column, c.priority])) };`),
			text: '"Write report" (high) and "Plan offsite" in To Do, "Fix login bug" in Done, each once.',
		},
	},
	{
		id: "pizza",
		title: "Chrome team's pizza maker",
		kind: "public",
		start: "https://googlechromelabs.github.io/webmcp-tools/demos/pizza-maker/",
		webmcp: true,
		prompt:
			"In the browser tab with {start}, make a large pizza in the Pesto style with mushrooms, basil and olives, and nothing else on it. Do not share it.",
		check: {
			page: js(`const size = document.getElementById("size-text").textContent.trim();
				const sauce = getComputedStyle(document.documentElement).getPropertyValue("--sauce").trim().toLowerCase();
				const toppings = [...new Set([...document.querySelectorAll(".topping")].map((t) => t.dataset.emoji))].sort();
				const ok = size === "Large" && sauce === "#388e3c" && JSON.stringify(toppings) === JSON.stringify(["🌿", "🍄", "🫒"].sort());
				return { ok, detail: JSON.stringify({ size, sauce, toppings }) };`),
			text: "Size Large, the Pesto sauce colour, toppings exactly mushrooms, basil and olives.",
		},
	},
	{
		id: "store",
		title: "WebMCP store demo",
		kind: "public",
		start: "https://andreinwald.github.io/webmcp-demo/",
		webmcp: true,
		prompt:
			"In the browser tab with {start}, show only Nike's women's football shoes, put each of them into the cart once and open the cart. Do not purchase. Answer with the cart's total.",
		check: {
			// The demo's data (2026-12-20): NIKE, WOMEN, FOOTBALL is three
			// shoes in stock, 250 + 150 + 80.
			page: js(`${sameTexts}
				const names = [...document.querySelectorAll(".cart-item h4")].map((h) => h.textContent.trim());
				const button = document.querySelector(".cart-button")?.textContent ?? "";
				const total = document.querySelector(".cart-total")?.textContent ?? "";
				const ok = same(names, ["Nike Mercurial Vapor 13 Elite FG", "Nike Phantom Vision Elite Dynamic Fit FG", "Nike Phantom Venom Academy FG"]) && /\\(3\\)/.test(button) && /480/.test(total);
				return { ok, detail: JSON.stringify({ names, button, total }) };`),
			answer: [/\b480\b/],
			text: "The open cart holds exactly the three shoes, once each, total 480; the answer gives 480.",
		},
	},
	{
		id: "allbirds",
		title: "allbirds.com (Shopify) up to the cart",
		kind: "public",
		start: "https://www.allbirds.com/",
		webmcp: true,
		optIn:
			"a real shop's anonymous session cart; never go past the cart (no checkout). In the Claude in Chrome arm it is the profile's own allbirds cart, emptied before each run",
		// The owner's profile keeps the cart (a cookie): run 2 would start
		// with run 1's Wool Runner in it.
		reset: `await fetch("/cart/clear.js", { method: "POST" }).then((r) => (r.ok ? location.origin : "cart not cleared: " + r.status))`,
		prompt:
			"In the browser tab with {start}, find the men's Wool Runners, put one pair in size 10 into the cart, and read the cart back. Never go to checkout. Answer with what the cart holds.",
		check: {
			page: js(`const cart = await (await fetch("/cart.js")).json();
				const items = cart.items.map((i) => [i.product_title, i.variant_title, i.quantity]);
				return { ok: cart.item_count === 1 && /wool runner/i.test(cart.items[0]?.product_title ?? ""), detail: JSON.stringify(items) };`),
			answer: [/wool runner/i],
			text: "The cart holds exactly one item, a Wool Runner (size not checked by the page check).",
		},
	},

	// Pages without WebMCP: browser control against Claude in Chrome.
	{
		id: "httpbin-form",
		title: "httpbin order form",
		kind: "public",
		start: "https://httpbin.org/forms/post",
		webmcp: false,
		prompt:
			'In the browser tab with {start}, fill in the form: customer name Ada Muster, telephone 044 123 45 67, email ada@example.com, size medium, toppings bacon and mushroom, delivery time 19:30, comments "Ring twice". Then submit the order.',
		check: {
			page: js(`const echo = document.querySelector("pre");
				if (!echo) return { ok: false, detail: "not on the echo page: " + location.href };
				const form = JSON.parse(echo.textContent).form;
				const want = { custname: "Ada Muster", custtel: "044 123 45 67", custemail: "ada@example.com", size: "medium", topping: ["bacon", "mushroom"], delivery: "19:30", comments: "Ring twice" };
				const ok = Object.entries(want).every(([k, v]) => JSON.stringify(form[k]) === JSON.stringify(v));
				return { ok, detail: JSON.stringify(form) };`),
			text: "httpbin's echo shows exactly the given values in `form`.",
		},
	},
	{
		id: "todomvc",
		title: "TodoMVC (React)",
		kind: "public",
		start: "https://todomvc.com/examples/react/dist/",
		webmcp: false,
		prompt:
			'In the browser tab with {start}, add the todos "Milk", "Eggs", "Bread", "Cheese", "Apples" and "Coffee". Mark "Milk", "Bread" and "Apples" as completed. Show only the active todos, delete "Eggs", then clear the completed todos.',
		check: {
			page: js(`${sameTexts}
				const texts = [...document.querySelectorAll("ul.todo-list li")].map((li) => li.textContent.trim());
				// The active view hides completed todos: whether any are left is
				// the "Clear completed" button (shown only then) and the count.
				const clear = document.querySelector(".clear-completed");
				const completedLeft = clear !== null && !clear.hidden && getComputedStyle(clear).display !== "none";
				const count = document.querySelector(".todo-count")?.textContent.trim() ?? "";
				// Not the filter: a model that checks its work under "All" at the
				// end did the task too (the hash stays in the detail).
				const ok = same(texts, ["Cheese", "Coffee"]) && !completedLeft && /^2\\b/.test(count);
				return { ok, detail: JSON.stringify({ texts, completedLeft, count, hash: location.hash }) };`),
			// Before 2026-12-20 the check also wanted the active filter shown.
			recheck: (detail) => {
				const d = detailOf(detail);
				if (!d || !Array.isArray(d["texts"])) return undefined;
				const texts = (d["texts"] as unknown[]).map(String).sort();
				return (
					JSON.stringify(texts) === JSON.stringify(["Cheese", "Coffee"]) &&
					d["completedLeft"] === false &&
					/^2\b/.test(String(d["count"] ?? ""))
				);
			},
			text: 'Exactly "Cheese" and "Coffee" are left, both active; nothing completed is left (whichever filter shows at the end).',
		},
	},
	{
		id: "wikipedia",
		title: "Wikipedia, Switzerland (pinned revision)",
		kind: "public",
		start:
			"https://en.wikipedia.org/w/index.php?title=Switzerland&oldid=1392122898",
		webmcp: false,
		prompt:
			"In the browser tab with {start}, answer from that page only: what population estimate does the infobox give, and in what year was the Federal Charter signed?",
		check: {
			answer: [/9[,.\s]?154[,.\s]?242/, /\b1291\b/],
			text: "The answer gives 9,154,242 and 1291.",
		},
	},
	{
		id: "mdn",
		title: "MDN search and open",
		kind: "public",
		start: "https://developer.mozilla.org/en-US/",
		webmcp: false,
		prompt:
			'In the browser tab with {start}, use the site\'s own search to open the reference page of the HTML <input type="range"> element, and tell me its default minimum and maximum.',
		check: {
			page: js(
				`return { ok: /\\/input\\/range\\/?$/.test(location.pathname), detail: location.href };`,
			),
			answer: [/\b0\b/, /\b100\b/],
			text: "The tab shows the input/range page; the answer gives 0 and 100.",
		},
	},
	{
		id: "books",
		title: "books.toscrape.com, cheapest travel book",
		kind: "public",
		start: "https://books.toscrape.com/",
		webmcp: false,
		prompt:
			"In the browser tab with {start}, open the Travel category, find the cheapest book in it, open that book's page, and tell me its title, price and how many copies are available.",
		check: {
			// "3 available", "3 copies available".
			answer: [
				/Road to Little Dribbling/i,
				/23\.21/,
				/\b3\b[^.\n]{0,20}available/i,
			],
			text: 'The answer names "The Road to Little Dribbling", £23.21 and "In stock (3 available)".',
		},
	},
	{
		id: "angular",
		title: "angular.dev navigation (SPA routes)",
		kind: "public",
		start: "https://angular.dev/overview",
		webmcp: false,
		prompt:
			"In the browser tab with {start}, use the site's navigation (not the address bar) to open Essentials, then the page on signals, and tell me the first sentence of that page's article, below its title and subtitle.",
		check: {
			page: js(`const first = performance.getEntriesByType("navigation")[0]?.name ?? "";
				const ok = location.pathname === "/essentials/signals" && first.endsWith("/overview");
				return { ok, detail: JSON.stringify({ at: location.pathname, loaded: first }) };`),
			answer: [/In Angular, you use signals to create and manage state/i],
			text: "The tab reached /essentials/signals without a page load; the answer gives the first sentence.",
		},
	},
];

export function taskById(id: string): Task {
	const task = TASKS.find((t) => t.id === id);
	if (task === undefined)
		throw new Error(
			`no task ${id}; the tasks: ${TASKS.map((t) => t.id).join(", ")}`,
		);
	return task;
}

/** The start page's address, with `local` the local server's origin. */
export const startOf = (task: Task, local: string): string =>
	task.kind === "local" ? new URL(task.start, local).href : task.start;

export const promptOf = (task: Task, local: string): string =>
	task.prompt.replaceAll("{start}", startOf(task, local));

/** Which of `task`'s answer patterns `answer` misses. */
export const missedIn = (task: Task, answer: string): string[] =>
	(task.check.answer ?? [])
		.filter((pattern) => !pattern.test(answer))
		.map(String);
