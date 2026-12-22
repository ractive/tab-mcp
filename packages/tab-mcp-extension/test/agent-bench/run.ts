#!/usr/bin/env bun
/**
 * The agent benchmark (kb/research/browser-performance-2026-12.md, "Layer 2:
 * with a model"): the same tasks (tasks.ts) in three arms, counting turns,
 * tokens, wall time, errors and whether the task was done.
 *
 * - `control`: tab-mcp's browser control (`browser_snapshot`,
 *   `browser_screenshot`, `browser_act`), the page's own tools left out. It
 *   needs `browser_act` (iteration 57, PR 4): without it the arm refuses to
 *   start a model.
 * - `webmcp`: the page's own WebMCP tools through tab-mcp (`page_<name>`,
 *   `webmcp_tools`, `webmcp_call`), browser control left out. Only tasks
 *   whose page has tools, and only where the extension sees them.
 * - `chrome`: Claude in Chrome in the owner's own Chrome, a fresh
 *   `claude -p --chrome` a run (chrome.ts); `--manual` prints each task for
 *   a run by hand instead, and `record` takes its result.
 *
 * Commands, from the repository's root:
 *
 *   bun run bench:agent tasks
 *   bun run bench:agent claude --arm control|webmcp [--task <id>]… [--runs 3]
 *       [--model sonnet] [--effort <level>] [--out <dir>] [--opt-in] [--dry-run]
 *   bun run bench:agent chrome [--task <id>]… [--runs 3] [--model sonnet]
 *       [--effort <level>] [--browser <name>] [--allow-public] [--opt-in]
 *       [--bypass] [--out <dir>] [--dry-run]
 *   bun run bench:agent chrome --manual [--task <id>]… [--allow-public] [--opt-in] [--out <dir>]
 *   bun run bench:agent serve [--port 8765]
 *   bun run bench:agent record <filled-in file> [--out <dir>]
 *   bun run bench:agent report [--out <dir>]
 *
 * The `claude` arms build the extension's test build (host access to every
 * site at install, shorter question delays), start a local relay
 * (`startTestRelay`), launch the pinned Chrome for Testing with
 * `--enable-features=WebMCP` and the extension, and connect the extension to
 * the relay. Then for every run: a token for the extension's address, as an
 * AI app gets after pairing; the browser's cache and the site's data
 * cleared; the start page loaded; the arm's access given in the side panel
 * (the site's "Always allow" switch for `webmcp`, the browser control switch
 * for `control`, both set again before every run); and Claude Code started
 * in a new empty folder with a new session:
 *
 *   ENABLE_TOOL_SEARCH=false TABMCP_TOKEN=<token> \
 *   claude -p <prompt> --model sonnet --output-format stream-json --verbose
 *     --mcp-config <tmp>/mcp.json --strict-mcp-config --tools ""
 *     --allowedTools mcp__tab-mcp --disallowedTools <the other arm's tools>
 *     --setting-sources project --no-session-persistence --max-turns 80
 *
 * `--effort <level>` follows `--model` when given; the plan names none, so
 * Claude Code's default. The child's environment leaves out the variables
 * that would change the model, the effort, the tool loading or the endpoint
 * unseen (arms.ts, `childEnv`); the record names them. `mcp.json` names the
 * relay's address with `Authorization: Bearer ${TABMCP_TOKEN}`: the token is
 * in the child's environment only, never in a file, and every text of the
 * run is cleaned of it before it is kept. Questions the side panel asks are
 * answered "Allow" (once, so every run sees the same questions) with a real
 * click, and counted.
 *
 * A task the arm cannot run (no page tools, no `browser_act`, a page that
 * does not load) starts no model, counts no run, and is noted in
 * `<out>/<arm>/skipped.jsonl`; the next task follows.
 *
 * `--dry-run` does the setup but starts no model: it prints the tools, the
 * command line, and the task's page check on the start page (where it
 * fails: nothing is done yet), so a dry run proves the setup and the checks.
 *
 * At most 3 runs a task and arm in one `--out` folder (results.ts): a fourth
 * is refused. Results go to `--out` (default `~/.cache/tab-mcp/agent-bench`),
 * one JSON file a run with the stream beside it.
 *
 * The Claude in Chrome arm runs in the owner's own Chrome, so `chrome` takes
 * only the local tasks (served on 127.0.0.1 while it runs), as the plan
 * says; `--allow-public` adds ours and the public sites, a choice for the
 * owner. Each run is a new session in a new empty folder, with the prompt as
 * it is and the other arms' model, effort and environment, except that the
 * login stays Claude Code's own (`/login`: with an API key or a long-lived
 * token Claude in Chrome stays off; with one set, the arm warns that the
 * other arms keep it):
 *
 *   ENABLE_TOOL_SEARCH=false \
 *   claude -p <prompt> --model sonnet --output-format stream-json --verbose
 *     --chrome --mcp-config <tmp>/mcp.json (no servers) --strict-mcp-config
 *     --tools "" --allowedTools mcp__claude-in-chrome
 *     --disallowedTools <its tools that wait for a person or send files>
 *     --permission-prompts none --append-system-prompt <below>
 *     --setting-sources project --max-turns 80
 *
 * Nothing can answer a question in a `-p` session, so what would ask (a
 * site Claude in Chrome is not allowed on yet) is refused and counted as
 * refused, as in the other arms; the sites are the owner's to allow in the
 * extension. `--bypass` runs with `--permission-mode bypassPermissions`
 * instead, which acts on any site without asking: only if refusals show
 * that it is needed. The appended system prompt (`runInstructions`) says to
 * open a tab of its own for the task, to leave it open, and with `--browser
 * <name>` which connected browser to choose (needed when several are
 * connected: a `-p` session cannot ask). Its calls for its tabs and the
 * browser, and its first load of the start page, are counted apart
 * (`setupCalls`), as the harness makes them for the other arms; turns,
 * tokens and times include them. Scripts in the page (`javascript_tool`)
 * and navigation elsewhere are kinds of their own in `toolKinds`, since the
 * other arms have neither.
 *
 * After the run, the harness resumes its session to run the task's page
 * check with `javascript_tool` in the run's tab (the last one it acted in)
 * and to close the session's tabs, and reads the check's result from that
 * call's own output, not from the model's words; a call of anything but
 * setup before the check fails it. Then it removes the session's
 * transcript. A task whose state stays in the browser is reset first in a
 * session of its own (`Task.reset`: only that task's own state; allbirds:
 * the profile's allbirds cart, emptied). Both sessions get only the tools
 * they need and the browser chosen; neither is counted in the run, their
 * cost is in the record's `helpers`. The profile keeps its cache and
 * cookies otherwise, where the other arms start with the site's data
 * cleared (the report says so). Claude in Chrome reaches only its own
 * session's tab group: the owner's other tabs stay untouched. No browser
 * lock: it uses no test browser. `--dry-run` prints the command lines and
 * prompts and checks that the scripts compile, and starts no model.
 */

import { mkdirSync, mkdtempSync, rmSync, unlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
	startTestRelay,
	type TestRelay,
	tokenFor,
} from "@ractive-ch/tab-mcp/testing";
import { holdBrowserLock } from "../../../../test/browser-lock.ts";
import { findChromeForTesting, INSTALL } from "../../../../test/browsers.ts";
import { build } from "../../scripts/build.ts";
import { bridgedName } from "../../src/worker/bridge.ts";
import { Browser, type Page } from "../browser.ts";
import {
	childEnv,
	disallowedFor,
	isPageTool,
	LOGIN,
	missingFor,
	offArm,
	PINNED_ENV,
	redact,
	runError,
	SERVER,
	toolOf,
} from "./arms.ts";
import {
	browserInstruction,
	CHECK_TOOLS,
	checkCode,
	checkPrompt,
	checkResult,
	chromeArgv,
	chromeToolOf,
	closedTabs,
	compiles,
	countChrome,
	disallowedBut,
	preparePrompt,
	RESET_TOOLS,
	removeSessions,
	resetFailure,
	runInstructions,
	runTab,
} from "./chrome.ts";
import {
	chromeRecord,
	chromeTemplate,
	loadRecords,
	loadSkips,
	MAX_RUNS,
	nextRun,
	type PageCheck,
	type RunRecord,
	report,
	saveRecord,
	saveSkip,
	succeeded,
} from "./results.ts";
import { parseStream } from "./stream.ts";
import {
	type Arm,
	armsOf,
	missedIn,
	promptOf,
	startOf,
	TASKS,
	type Task,
	taskById,
} from "./tasks.ts";

const PAGES = join(import.meta.dir, "pages");
const DEFAULT_OUT = join(homedir(), ".cache", "tab-mcp", "agent-bench");
const RUN_TIMEOUT_MS = 15 * 60_000;
const MAX_TURNS = "80";
/** A token outlives the longest run and its setup. */
const TOKEN_TTL_MS = RUN_TIMEOUT_MS + 10 * 60_000;

const { positionals, values } = parseArgs({
	args: Bun.argv.slice(2),
	allowPositionals: true,
	options: {
		arm: { type: "string" },
		task: { type: "string", multiple: true },
		runs: { type: "string" },
		model: { type: "string", default: "sonnet" },
		effort: { type: "string" },
		out: { type: "string", default: DEFAULT_OUT },
		port: { type: "string", default: "8765" },
		"opt-in": { type: "boolean", default: false },
		"allow-public": { type: "boolean", default: false },
		"dry-run": { type: "boolean", default: false },
		browser: { type: "string" },
		manual: { type: "boolean", default: false },
		bypass: { type: "boolean", default: false },
	},
});
const [command, file] = positionals;
const port = Number(values.port);
const local = `http://127.0.0.1:${port}`;
const out = values.out;

const say = (line: string) => process.stdout.write(`${line}\n`);
const message = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

/**
 * Temporary folders of this process, removed on exit however it ends (the
 * browser lock's signal handler calls `process.exit`, past every `finally`).
 */
const temporary = new Set<string>();
function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	temporary.add(dir);
	return dir;
}
function removeDir(dir: string): void {
	rmSync(dir, { recursive: true, force: true });
	temporary.delete(dir);
}
process.on("exit", () => {
	for (const dir of temporary) rmSync(dir, { recursive: true, force: true });
});

/** The local pages, by path (`/todo.html`). */
async function localPage(url: string) {
	const name = new URL(url).pathname.replace(/^\/+/, "");
	if (!/^[a-z-]+\.html$/.test(name)) return undefined;
	const page = Bun.file(join(PAGES, name));
	if (!(await page.exists())) return undefined;
	return {
		status: 200,
		headers: { "content-type": "text/html; charset=utf-8" },
		body: await page.text(),
	};
}

function serveLocally() {
	return Bun.serve({
		hostname: "127.0.0.1",
		port,
		fetch: async (request) => {
			const page = await localPage(request.url);
			return page
				? new Response(page.body, page)
				: new Response("not found", { status: 404 });
		},
	});
}

function chosenTasks(arm: Arm): Task[] {
	const tasks = values.task?.length
		? values.task.map(taskById)
		: TASKS.filter((t) => armsOf(t).includes(arm));
	for (const task of tasks)
		if (!armsOf(task).includes(arm))
			throw new Error(`${task.id} has no page tools: not in the ${arm} arm`);
	return tasks.filter((task) => {
		if (task.optIn && !values["opt-in"]) {
			say(
				`skipped ${task.id}: opt-in only (${task.optIn}); --opt-in to include it`,
			);
			return false;
		}
		return true;
	});
}

/**
 * The Claude in Chrome arm's tasks: only the local ones without
 * `--allow-public` (it runs in the owner's own Chrome), opt-in ones only
 * with `--opt-in`.
 */
function chromeTasks(): Task[] {
	const tasks = values.task?.length ? values.task.map(taskById) : TASKS;
	return tasks.filter((task) => {
		if (task.kind !== "local" && !values["allow-public"]) {
			say(
				`skipped ${task.id}: not on 127.0.0.1, and the Claude in Chrome arm runs in the owner's own Chrome (--allow-public to include it)`,
			);
			return false;
		}
		if (task.optIn && !values["opt-in"]) {
			say(
				`skipped ${task.id}: opt-in only (${task.optIn}); --opt-in to include it`,
			);
			return false;
		}
		return true;
	});
}

/** `--runs`: 1 to MAX_RUNS, MAX_RUNS by default. */
function runsOption(): number {
	const runs = Number(values.runs ?? MAX_RUNS);
	if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS)
		throw new Error(`--runs is 1 to ${MAX_RUNS}`);
	return runs;
}

/** The Claude in Chrome arm by hand (`chrome --manual`): what to paste, what to check, a file to fill in. */
async function printChromeTasks(): Promise<void> {
	const pending = join(out, "chrome", "pending");
	mkdirSync(pending, { recursive: true });
	say(
		`Each task in a new Claude Code session on the model the other arms use, with Claude in Chrome and nothing before the prompt, for example in an empty folder:\n  claude --model ${values.model} --chrome\nTime from sending the prompt to the final answer; /cost at the end gives the tokens.`,
	);
	for (const task of chromeTasks()) {
		const run = nextRun(out, "chrome", task.id);
		if (run === undefined) {
			say(`skipped ${task.id}: ${MAX_RUNS} runs recorded already`);
			continue;
		}
		const template = join(pending, `${task.id}.json`);
		await Bun.write(
			template,
			`${JSON.stringify(chromeTemplate(task), null, "\t")}\n`,
		);
		say(`\n## ${task.id}: ${task.title} (run ${run} of at most ${MAX_RUNS})`);
		if (task.kind === "local")
			say(`Needs the local pages: bun run bench:agent serve --port ${port}`);
		say(`Start page: ${startOf(task, local)}`);
		say(`Prompt (as it is):\n${promptOf(task, local)}`);
		say(`Success: ${task.check.text}`);
		if (task.check.page)
			say(
				`Afterwards, in the task's tab (javascript_tool):\n${task.check.page}`,
			);
		if (task.check.answer)
			say(
				`The answer must match: ${task.check.answer.map(String).join(" and ")}`,
			);
		say(
			`Fill in ${template} (the model, whether the session was new, wall time, turns, tool calls, errors, tokens where known, the answer, the page check's result), then:\n  bun run bench:agent record ${template} --out ${out}`,
		);
	}
}

/** Click the icon on `tab` and attach to the side panel it opens. */
async function openPanel(browser: Browser, tab: Page): Promise<Page> {
	const url = `chrome-extension://${browser.extensionId}/sidepanel/index.html`;
	await browser.clickIcon(tab);
	const target = await browser.waitForTarget((t) => t.url === url);
	const panel = await browser.attach(target.targetId);
	await panel.waitFor(`document.getElementById("relay").value !== ""`);
	await panel.waitFor(`innerWidth > 0 && innerHeight > 0`);
	// Allow counts only once the panel has been focused a while.
	await panel.send("Emulation.setFocusEmulationEnabled", { enabled: true });
	return panel;
}

/** Point the extension at `relay`, connect, and return the address an app uses. */
async function connect(panel: Page, relay: string): Promise<string> {
	await panel.eval(`document.querySelector("details.settings").open = true`);
	await panel.eval(`(() => {
		document.getElementById("relay").value = ${JSON.stringify(relay)};
		document.getElementById("relay-form").requestSubmit();
		document.getElementById("relay").value = "";
	})()`);
	await panel.waitFor(
		`document.getElementById("relay").value === ${JSON.stringify(relay)}`,
	);
	await panel.click("#connect");
	const address = await panel.waitFor<string>(
		`document.getElementById("address").textContent`,
		15_000,
	);
	await panel.waitFor(
		`/^[A-Z]{4}-[A-Z]{4}$/.test(document.getElementById("code").textContent)`,
		15_000,
	);
	return address;
}

/** The tools an app sees now, through our own short MCP session. */
async function listTools(address: string, token: string): Promise<string[]> {
	const client = new Client(
		{ name: "agent-bench", version: "1.0.0" },
		{ versionNegotiation: { mode: { pin: "2026-07-28" } } },
	);
	await client.connect(
		new StreamableHTTPClientTransport(new URL(address), {
			requestInit: { headers: { authorization: `Bearer ${token}` } },
		}),
	);
	try {
		return (await client.listTools()).tools.map((t) => t.name);
	} finally {
		await client.close();
	}
}

/** An expression: the panel's element takes clicks now. */
const takesClicks = (selector: string) =>
	`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e !== null && !e.closest("[hidden]") && e.getAttribute("aria-disabled") !== "true" && !document.body.hasAttribute("data-quiet"); })()`;

/** Turn a switch of the panel on (a real click), if it is not on already. */
async function switchOn(panel: Page, selector: string): Promise<void> {
	const on = `document.querySelector(${JSON.stringify(selector)})?.checked === true`;
	if (await panel.eval<boolean>(on)) return;
	await panel.waitFor(takesClicks(selector), 10_000);
	await panel.click(selector);
	await panel.waitFor(on, 10_000);
}

/** Give the arm its access on the page now in the tab. */
async function giveAccess(panel: Page, arm: Arm): Promise<void> {
	if (arm === "webmcp") {
		// The switch shows once the panel knows the page's tools.
		await panel.waitFor(takesClicks("#allow-site"), 15_000);
		await switchOn(panel, "#allow-site");
		return;
	}
	// The fourth level, "Also click and type on their own" (iteration 61).
	if (
		!(await panel.eval<boolean>(`!!document.getElementById("control-level-4")`))
	)
		throw new Error(
			"this build has no levels per site (#control-level-4): the control arm needs browser control with levels (iteration 61)",
		);
	await switchOn(panel, "#control-level-4");
}

/**
 * Answer every question the panel asks until `stop()`, "Allow" with a real
 * click; resolves to how many questions there were (by their ids).
 */
function answerQuestions(panel: Page): { stop: () => Promise<number> } {
	let stopped = false;
	const answered = new Set<string>();
	const loop = (async () => {
		while (!stopped) {
			const id = await panel
				.eval<string | null>(`(() => {
					const button = [...document.querySelectorAll('[data-question] button[data-answer="allow"]')].find((b) => b.getAttribute("aria-disabled") !== "true");
					if (!button) return null;
					button.id = "bench-answer";
					return button.closest("[data-question]").dataset.question;
				})()`)
				.catch(() => null);
			if (id !== null) {
				const clicked = await panel.click("#bench-answer").then(
					() => true,
					() => false,
				);
				await panel
					.eval(
						`document.getElementById("bench-answer")?.removeAttribute("id")`,
					)
					.catch(() => {});
				if (clicked) answered.add(id);
			}
			await Bun.sleep(250);
		}
	})();
	return {
		stop: async () => {
			stopped = true;
			await loop;
			return answered.size;
		},
	};
}

/** The task's page check in the tab, at most 30 s. */
async function pageCheck(
	tab: Page,
	task: Task,
): Promise<PageCheck | undefined> {
	if (task.check.page === undefined) return undefined;
	return Promise.race([
		tab.eval<PageCheck>(task.check.page),
		Bun.sleep(30_000).then(() => ({
			ok: false,
			detail: "the check took over 30 s",
		})),
	]).catch((error: unknown) => ({
		ok: false,
		detail: `the check failed: ${error}`,
	}));
}

/**
 * A fresh start: the browser's cache and the site's data gone, the start
 * page loaded and the side panel on it, and the tools an app sees then.
 * They are the new page's only once the relay lists the page tools the
 * panel lists: right after a navigation the relay can still list the page
 * before's. A page's own WebMCP tools can come a moment after its load: up
 * to `waitMs` for them.
 */
async function freshStart(
	c: Pick<RunContext, "tab" | "panel" | "address" | "token">,
	url: string,
	waitMs: number,
): Promise<string[]> {
	await c.tab.goto("about:blank");
	await c.tab.send("Network.clearBrowserCache");
	await c.tab.send("Storage.clearDataForOrigin", {
		origin: new URL(url).origin,
		storageTypes: "all",
	});
	await c.tab.goto(url);
	// No entry to go back to (about:blank above, or the task before's page):
	// the page gets no user activation (a CDP load, synthetic clicks), so
	// Chrome's history intervention skips it on Back, and a `go_back` would
	// land on about:blank, which the extension cannot read. A new tab opened
	// at the start page would do too, but the side panel and the access given
	// belong to this tab.
	await c.tab.send("Page.resetNavigationHistory");
	const { entries } = (await c.tab.send("Page.getNavigationHistory")) as {
		entries: { url: string }[];
	};
	if (entries.length !== 1)
		throw new Error(
			`the tab's history is not the start page alone: ${entries.map((e) => e.url).join(", ")}`,
		);
	await c.tab.activate();
	const { hostname } = new URL(url);
	await c.panel.waitFor(
		`document.getElementById("tab-host").textContent.includes(${JSON.stringify(hostname)})`,
		15_000,
	);
	const end = Date.now() + waitMs;
	for (;;) {
		// The panel's list: the page's tools by name (in <code> after a
		// title), those "Not offered" left out, named as the bridge names
		// them for apps.
		const shown = (
			await c.panel.eval<string[]>(
				`[...document.querySelectorAll("#tools > li")].filter((li) => !li.querySelector(".why")).map((li) => (li.querySelector(".name code") ?? li.querySelector(".name")).textContent.trim())`,
			)
		)
			.flatMap((name) => bridgedName(name) ?? [])
			.sort();
		const tools = await listTools(c.address, c.token);
		const listed = tools.filter(isPageTool).sort();
		const same = JSON.stringify(listed) === JSON.stringify(shown);
		if ((same && listed.length > 0) || Date.now() > end) {
			if (!same)
				throw new Error(
					`the relay lists other page tools (${listed.join(", ")}) than the panel (${shown.join(", ")})`,
				);
			return tools;
		}
		await Bun.sleep(500);
	}
}

async function runClaudeArm(): Promise<void> {
	const arm = values.arm as Arm;
	if (arm !== "control" && arm !== "webmcp")
		throw new Error("--arm control or --arm webmcp (the chrome arm: `chrome`)");
	const runs = runsOption();
	const dry = values["dry-run"];
	const tasks = chosenTasks(arm);
	const chrome = process.env["CHROME_PATH"] ?? findChromeForTesting();
	if (chrome === undefined)
		throw new Error(
			`no Chrome for Testing; install it with: ${INSTALL.chrome}`,
		);
	const claude = process.env["CLAUDE"] ?? Bun.which("claude");
	if (!dry && !claude) throw new Error("no claude binary found; set CLAUDE");
	const claudeVersion = claude
		? (await Bun.$`${claude} --version`.quiet().nothrow().text()).trim()
		: undefined;

	// One browser run per machine (test/browser-lock.ts).
	await holdBrowserLock({ filter: "agent-bench" });
	let relay: TestRelay | undefined;
	let server: ReturnType<typeof serveLocally> | undefined;
	let browser: Browser | undefined;
	const extension = tempDir("tab-mcp-bench-extension-");
	try {
		const outdir = join(extension, "dist");
		await build({ outdir, test: true, minify: false });
		server = serveLocally();
		relay = startTestRelay();
		browser = await Browser.launch(chrome, {
			extension: outdir,
			args: ["--enable-features=WebMCP"],
			// The local pages through the DevTools Protocol too: a sandboxed
			// shell's Chrome cannot always reach 127.0.0.1.
			serve: async (url) =>
				(await localPage(url)) ?? { status: 404, body: "not found" },
			serveOnly: `${local}/*`,
		});
		const tab = await browser.newPage(`${local}/todo.html`);
		const panel = await openPanel(browser, tab);
		const address = await connect(panel, relay.url);
		say(
			`Chrome ${chrome}\nClaude Code ${claudeVersion ?? "(none)"}\nMCP address ${address}`,
		);
		for (const task of tasks)
			for (let i = 0; i < runs; i++) {
				const run = dry ? 0 : nextRun(out, arm, task.id);
				if (run === undefined) {
					say(`skipped ${task.id}: ${MAX_RUNS} ${arm} runs recorded already`);
					break;
				}
				// A token a run: a long batch outlives any one token.
				const token = await tokenFor(relay, address, {
					ttlMs: TOKEN_TTL_MS,
				});
				const context: RunContext = {
					browser,
					tab,
					panel,
					address,
					token,
					claude: claude ?? "claude",
					claudeVersion,
					task,
					arm,
					run,
					dry,
				};
				let done: "done" | "skip";
				try {
					done = await oneRun(context);
				} catch (error) {
					// The page or the panel, not the model: the task is left out,
					// the next one follows. A broken browser stops the batch.
					if (!browser.running) throw error;
					done = skip(context, `setup failed: ${message(error)}`);
				}
				if (done === "skip" || dry) break;
			}
	} finally {
		await browser?.close();
		await relay?.stop();
		server?.stop(true);
		removeDir(extension);
	}
}

interface RunContext {
	browser: Browser;
	tab: Page;
	panel: Page;
	address: string;
	token: string;
	claude: string;
	claudeVersion: string | undefined;
	task: Task;
	arm: Arm;
	run: number;
	dry: boolean;
}

/** Note that `c`'s task was not run, and why. */
function skip(c: RunContext, reason: string): "skip" {
	say(`${c.dry ? "would skip" : "skipped"} ${c.task.id}: ${reason}`);
	if (!c.dry)
		saveSkip(out, {
			task: c.task.id,
			arm: c.arm,
			at: new Date().toISOString(),
			reason,
		});
	return "skip";
}

async function oneRun(c: RunContext): Promise<"done" | "skip"> {
	const { task, arm } = c;
	const start = startOf(task, local);
	say(`\n${task.id} (${arm}) ${c.dry ? "dry run" : `run ${c.run}`}: ${start}`);
	const before = await freshStart(c, start, arm === "webmcp" ? 10_000 : 5_000);
	const noPageTools = arm === "webmcp" && !before.some(isPageTool);
	if (noPageTools) {
		skip(c, "the extension sees no page tools there");
		if (!c.dry) return "skip";
	}
	try {
		await giveAccess(c.panel, arm);
	} catch (error) {
		// A dry run goes on to the checks: they need no access.
		if (!c.dry) return skip(c, `no access: ${message(error)}`);
		say(`no access given: ${message(error)}`);
	}
	const tools = await listTools(c.address, c.token);
	const missing = missingFor(arm, tools);
	if (missing !== undefined) {
		if (!noPageTools) skip(c, missing);
		if (!c.dry) return "skip";
	}
	const disallowed = disallowedFor(arm, tools);
	const prompt = promptOf(task, local);
	const config = tempDir("tab-mcp-bench-config-");
	const cwd = tempDir("tab-mcp-bench-run-");
	const mcpConfig = join(config, "mcp.json");
	await Bun.write(
		mcpConfig,
		JSON.stringify({
			mcpServers: {
				[SERVER]: {
					type: "http",
					url: c.address,
					// biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code expands it, not JavaScript
					headers: { Authorization: "Bearer ${TABMCP_TOKEN}" },
				},
			},
		}),
	);
	const argv = [
		c.claude,
		"-p",
		prompt,
		"--model",
		values.model,
		...(values.effort ? ["--effort", values.effort] : []),
		"--output-format",
		"stream-json",
		"--verbose",
		"--mcp-config",
		mcpConfig,
		"--strict-mcp-config",
		"--tools",
		"",
		"--allowedTools",
		`mcp__${SERVER}`,
		"--disallowedTools",
		disallowed.join(","),
		"--setting-sources",
		"project",
		"--no-session-persistence",
		"--max-turns",
		MAX_TURNS,
	];
	const { env, dropped } = childEnv(process.env, c.token);
	let answering: { stop: () => Promise<number> } | undefined;
	try {
		if (c.dry) {
			say(`tools: ${tools.join(", ")}`);
			say(
				`command: ${Object.entries(PINNED_ENV)
					.map(([k, v]) => `${k}=${v} `)
					.join("")}${argv.map((a) => JSON.stringify(a)).join(" ")}`,
			);
			if (dropped.length > 0)
				say(`left out of its environment: ${dropped.join(", ")}`);
			const page = await pageCheck(c.tab, task);
			say(
				`page check on the start page: ${page === undefined ? "(none)" : `${page.ok ? "ok" : "not yet"} ${page.detail}`}`,
			);
			say(
				`answer patterns: ${(task.check.answer ?? []).map(String).join(" ") || "(none)"}`,
			);
			if (page?.detail.startsWith("the check failed")) {
				say(`FAILED: ${task.id}'s page check throws on its start page`);
				process.exitCode = 1;
			}
			return "done";
		}
		const at = new Date();
		answering = answerQuestions(c.panel);
		const began = performance.now();
		const proc = Bun.spawn(argv, {
			cwd,
			env,
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		});
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			proc.kill();
		}, RUN_TIMEOUT_MS);
		const [rawOut, rawErr, exitCode] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		clearTimeout(timer);
		const wallMs = Math.round(performance.now() - began);
		const questions = await answering.stop();
		answering = undefined;
		// Cleaned before anything reads it: no copy of the token is kept.
		const stdout = redact(rawOut, c.token);
		const stderr = redact(rawErr, c.token);
		const metrics = parseStream(stdout);
		const answer = metrics.answer ?? "";
		const page = await pageCheck(c.tab, task);
		const error = runError({
			arm,
			timedOut,
			timeoutMs: RUN_TIMEOUT_MS,
			exitCode,
			metrics,
			stderr,
		});
		const apiMs = metrics.apiMs ?? null;
		const durationMs = metrics.durationMs ?? null;
		const record: RunRecord = {
			task: task.id,
			arm,
			run: c.run,
			at: at.toISOString(),
			model: metrics.model ?? values.model,
			...(values.effort ? { effort: values.effort } : {}),
			command: argv,
			env: { pinned: PINNED_ENV, dropped },
			...(c.claudeVersion ? { claudeVersion: c.claudeVersion } : {}),
			exitCode,
			...(metrics.initTools
				? { initTools: metrics.initTools.flatMap((t) => toolOf(t) ?? []) }
				: {}),
			wallMs,
			durationMs,
			apiMs,
			outsideMs:
				apiMs === null || durationMs === null ? null : durationMs - apiMs,
			turns: metrics.turns ?? null,
			toolCalls: metrics.toolCalls.length,
			tools: metrics.toolCalls.map((t) => toolOf(t) ?? t),
			toolErrors: metrics.toolErrors.length,
			toolErrorTexts: metrics.toolErrors,
			denied: metrics.denied.length,
			offArm: metrics.toolCalls.filter((t) => offArm(arm, t)),
			questions,
			tokens: metrics.tokens ?? null,
			costUsd: metrics.costUsd ?? null,
			answer,
			...(page ? { page } : {}),
			missed: missedIn(task, answer),
			ok: false,
			...(error ? { error } : {}),
		};
		record.ok = succeeded(task, record);
		const saved = await saveRecord(out, record);
		await Bun.write(saved.replace(/\.json$/, ".stream.jsonl"), stdout);
		say(
			`${record.ok ? "right" : "wrong"}: ${Math.round(wallMs / 1000)} s, ${record.turns ?? "?"} turns, ${record.toolCalls} tool calls, ${record.toolErrors} errors${error ? `; ${error}` : ""}${page ? `; page: ${page.detail}` : ""}`,
		);
		say(`saved ${saved}`);
		return "done";
	} finally {
		await answering?.stop();
		removeDir(config);
		removeDir(cwd);
	}
}

/** A `claude` child to its end (or `timeoutMs`), its output as it came. */
async function spawnClaude(
	argv: string[],
	env: Record<string, string>,
	cwd: string,
	timeoutMs: number,
): Promise<{
	stdout: string;
	stderr: string;
	exitCode: number;
	timedOut: boolean;
	wallMs: number;
}> {
	const began = performance.now();
	const proc = Bun.spawn(argv, {
		cwd,
		env,
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		proc.kill();
	}, timeoutMs);
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	clearTimeout(timer);
	return {
		stdout,
		stderr,
		exitCode,
		timedOut,
		wallMs: Math.round(performance.now() - began),
	};
}

/** Where Claude Code keeps its sessions' transcripts. */
const PROJECTS = join(
	process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude"),
	"projects",
);

/** A Claude in Chrome session around a run (the reset, the check): not counted. */
const HELPER_TIMEOUT_MS = 5 * 60_000;
const HELPER_TURNS = "10";

interface ChromeContext {
	task: Task;
	run: number;
	dry: boolean;
	claude: string;
	claudeVersion: string | undefined;
	mcpConfig: string;
	env: Record<string, string>;
	dropped: string[];
}

/**
 * The Claude in Chrome arm, run by the harness (chrome.ts): a fresh
 * `claude -p --chrome` a run in the owner's own Chrome.
 */
async function runChromeArm(): Promise<void> {
	const runs = runsOption();
	const dry = values["dry-run"];
	const tasks = chromeTasks();
	const claude = process.env["CLAUDE"] ?? Bun.which("claude");
	if (!dry && !claude) throw new Error("no claude binary found; set CLAUDE");
	const claudeVersion = claude
		? (await Bun.$`${claude} --version`.quiet().nothrow().text()).trim()
		: undefined;
	// The owner's Chrome reaches 127.0.0.1 itself: the local pages served here.
	const server =
		!dry && tasks.some((t) => t.kind === "local") ? serveLocally() : undefined;
	const config = tempDir("tab-mcp-bench-config-");
	try {
		const mcpConfig = join(config, "mcp.json");
		await Bun.write(mcpConfig, JSON.stringify({ mcpServers: {} }));
		const { env, dropped } = childEnv(process.env);
		say(
			`Claude Code ${claudeVersion ?? "(none)"}\nClaude in Chrome in the owner's Chrome${values.browser ? `, the browser named "${values.browser}"` : " (the one connected or chosen)"}${values.bypass ? "; permissions bypassed" : ""}`,
		);
		const login = dropped.filter((name) => LOGIN.has(name));
		if (login.length > 0)
			say(
				`warning: ${login.join(", ")} set here: left out for Claude in Chrome (it needs the /login session), kept by the control and webmcp arms, which then run on another login`,
			);
		for (const task of tasks)
			for (let i = 0; i < runs; i++) {
				const run = dry ? 0 : nextRun(out, "chrome", task.id);
				if (run === undefined) {
					say(`skipped ${task.id}: ${MAX_RUNS} chrome runs recorded already`);
					break;
				}
				let done: "done" | "skip";
				try {
					done = await chromeRun({
						task,
						run,
						dry,
						claude: claude ?? "claude",
						claudeVersion,
						mcpConfig,
						env,
						dropped,
					});
				} catch (error) {
					const reason = `the run failed: ${error instanceof Error ? error.message : String(error)}`;
					say(`skipped ${task.id}: ${reason}`);
					saveSkip(out, {
						task: task.id,
						arm: "chrome",
						at: new Date().toISOString(),
						reason,
					});
					done = "skip";
				}
				if (done === "skip" || dry) break;
			}
	} finally {
		server?.stop(true);
		removeDir(config);
	}
}

async function chromeRun(c: ChromeContext): Promise<"done" | "skip"> {
	const { task } = c;
	const start = startOf(task, local);
	say(`\n${task.id} (chrome) ${c.dry ? "dry run" : `run ${c.run}`}: ${start}`);
	const common = {
		claude: c.claude,
		model: values.model,
		...(values.effort ? { effort: values.effort } : {}),
		mcpConfig: c.mcpConfig,
		...(values.bypass ? { bypass: true } : {}),
	};
	// The reset and the check: the browser chosen, only the tools they need.
	const browser = browserInstruction(values.browser);
	const helper = (allowed: readonly string[]) => ({
		...common,
		...(browser ? { append: browser } : {}),
		disallowed: disallowedBut(allowed),
		maxTurns: HELPER_TURNS,
	});
	const argv = chromeArgv({
		...common,
		prompt: promptOf(task, local),
		append: runInstructions(values.browser),
		maxTurns: MAX_TURNS,
		persist: true,
	});
	const code = checkCode(task);
	if (c.dry) {
		say(
			`command: ${Object.entries(PINNED_ENV)
				.map(([k, v]) => `${k}=${v} `)
				.join("")}${argv.map((a) => JSON.stringify(a)).join(" ")}`,
		);
		if (c.dropped.length > 0)
			say(`left out of its environment: ${c.dropped.join(", ")}`);
		if (task.reset)
			say(
				`first, in a session of its own:\n${preparePrompt(start, task.reset)}`,
			);
		say(
			`afterwards, resuming the run's session:\n${checkPrompt(code, undefined)}`,
		);
		say(
			`its command: ${chromeArgv({
				...helper(CHECK_TOOLS),
				prompt: "<the prompt above>",
				resume: "<the run's session>",
				persist: true,
			})
				.map((a) => JSON.stringify(a))
				.join(" ")}`,
		);
		say(
			`answer patterns: ${(task.check.answer ?? []).map(String).join(" ") || "(none)"}`,
		);
		for (const [what, script] of [
			["reset", task.reset],
			["page check", code],
		] as const) {
			const broken = script === undefined ? undefined : compiles(script);
			if (broken !== undefined) {
				say(`FAILED: ${task.id}'s ${what} is no valid script: ${broken}`);
				process.exitCode = 1;
			}
		}
		return "done";
	}
	const cwd = tempDir("tab-mcp-bench-run-");
	const costs: (number | undefined)[] = [];
	let sessionId: string | undefined;
	try {
		if (task.reset) {
			const prepared = await spawnClaude(
				chromeArgv({
					...helper(RESET_TOOLS),
					prompt: preparePrompt(start, task.reset),
					persist: false,
				}),
				c.env,
				cwd,
				HELPER_TIMEOUT_MS,
			);
			const metrics = parseStream(prepared.stdout);
			costs.push(metrics.costUsd);
			const failure = resetFailure(metrics.toolUses, task.reset, start);
			if (failure !== undefined) {
				const reason = `the reset before the run did not run: ${failure}${metrics.answer ? ` (it answered: ${metrics.answer.slice(0, 200)})` : prepared.stderr.trim() ? ` (${prepared.stderr.trim().slice(0, 200)})` : ""}`;
				say(`skipped ${task.id}: ${reason}`);
				saveSkip(out, {
					task: task.id,
					arm: "chrome",
					at: new Date().toISOString(),
					reason,
				});
				return "skip";
			}
		}
		const at = new Date();
		const ran = await spawnClaude(argv, c.env, cwd, RUN_TIMEOUT_MS);
		const metrics = parseStream(ran.stdout);
		sessionId = metrics.sessionId;
		const answer = metrics.answer ?? "";
		// The check and the closing of the tabs, in the run's own session: its
		// tab group is the only one with the run's tab.
		const { tab, closed: closedByRun } = runTab(metrics.toolUses);
		let page: PageCheck | undefined;
		let missing: string | undefined;
		let closed = closedByRun;
		let checkStream = "";
		// A run that closed its tab leaves nothing to check: the session
		// only closes the rest.
		const check = closedByRun ? undefined : code;
		if (closedByRun && code !== undefined)
			missing = `the run closed its tab ${tab} itself`;
		if (metrics.sessionId === undefined)
			missing ??= "the run gave no session to resume";
		else {
			const checked = await spawnClaude(
				chromeArgv({
					...helper(CHECK_TOOLS),
					prompt: checkPrompt(check, tab),
					resume: metrics.sessionId,
					persist: true,
				}),
				c.env,
				cwd,
				HELPER_TIMEOUT_MS,
			);
			checkStream = checked.stdout;
			const after = parseStream(checked.stdout);
			costs.push(after.costUsd);
			closed ||= closedTabs(after.toolUses, tab);
			if (check !== undefined) {
				const result = checkResult(after.toolUses, check, tab);
				if ("page" in result) page = result.page;
				else missing = result.missing;
			}
			if (after.sessionId === undefined)
				missing ??= `the check session did not start: ${checked.stderr.trim().slice(0, 200)}`;
		}
		const checkError =
			code !== undefined && page === undefined
				? `the page check did not run: ${missing}`
				: undefined;
		if (checkError !== undefined) page = { ok: false, detail: checkError };
		const error =
			runError({
				arm: "chrome",
				timedOut: ran.timedOut,
				timeoutMs: RUN_TIMEOUT_MS,
				exitCode: ran.exitCode,
				metrics,
				stderr: ran.stderr,
			}) ?? checkError;
		const count = countChrome(metrics.toolUses, start);
		const known = costs.filter((x): x is number => x !== undefined);
		const apiMs = metrics.apiMs ?? null;
		const durationMs = metrics.durationMs ?? null;
		const record: RunRecord = {
			task: task.id,
			arm: "chrome",
			run: c.run,
			at: at.toISOString(),
			model: metrics.model ?? values.model,
			...(values.effort ? { effort: values.effort } : {}),
			command: argv,
			env: { pinned: PINNED_ENV, dropped: c.dropped },
			...(c.claudeVersion ? { claudeVersion: c.claudeVersion } : {}),
			exitCode: ran.exitCode,
			...(metrics.initTools
				? {
						initTools: metrics.initTools.flatMap((t) => chromeToolOf(t) ?? []),
					}
				: {}),
			wallMs: ran.wallMs,
			durationMs,
			apiMs,
			outsideMs:
				apiMs === null || durationMs === null ? null : durationMs - apiMs,
			turns: metrics.turns ?? null,
			toolCalls: count.calls,
			tools: metrics.toolCalls.map((t) => chromeToolOf(t) ?? t),
			setupCalls: count.setupCalls,
			toolKinds: count.kinds,
			toolErrors: metrics.toolErrors.length,
			toolErrorTexts: metrics.toolErrors,
			denied: metrics.denied.length,
			offArm: metrics.toolCalls.filter((t) => offArm("chrome", t)),
			tokens: metrics.tokens ?? null,
			costUsd: metrics.costUsd ?? null,
			answer,
			...(page ? { page } : {}),
			missed: missedIn(task, answer),
			ok: false,
			...(error ? { error } : {}),
			freshSession: true,
			helpers: {
				costUsd:
					known.length === costs.length && known.length > 0
						? known.reduce((a, b) => a + b, 0)
						: null,
				reset: task.reset !== undefined,
				closed,
				...(missing && checkError === undefined ? { error: missing } : {}),
			},
		};
		record.ok = succeeded(task, record);
		const saved = await saveRecord(out, record);
		await Bun.write(saved.replace(/\.json$/, ".stream.jsonl"), ran.stdout);
		if (checkStream !== "")
			await Bun.write(
				saved.replace(/\.json$/, ".check.stream.jsonl"),
				checkStream,
			);
		say(
			`${record.ok ? "right" : "wrong"}: ${Math.round(ran.wallMs / 1000)} s, ${record.turns ?? "?"} turns, ${record.toolCalls} tool calls (and ${count.setupCalls} for its tabs), ${record.toolErrors} errors${error ? `; ${error}` : ""}${page ? `; page: ${page.detail}` : ""}${(record.denied ?? 0) > 0 && !values.bypass ? `; ${record.denied} calls refused (what would have asked: allow the sites in Claude in Chrome, or --bypass)` : ""}${closed ? "" : "; its tab may still be open"}`,
		);
		say(`saved ${saved}`);
		return "done";
	} finally {
		if (removeSessions(PROJECTS, cwd).length === 0 && sessionId !== undefined)
			say(
				`note: no transcript of ${cwd} found under ${PROJECTS} to remove (the run's session may be kept there)`,
			);
		removeDir(cwd);
	}
}

// Last: the functions and constants above are all defined by now.
switch (command) {
	case "tasks":
		for (const task of TASKS)
			say(
				`${task.id.padEnd(14)} ${task.kind.padEnd(7)} ${armsOf(task).join(",").padEnd(21)} ${task.title}${task.optIn ? ` (opt-in: ${task.optIn})` : ""}`,
			);
		break;
	case "serve": {
		const server = serveLocally();
		say(
			`The benchmark's local pages on ${local}/ (todo.html, form.html); Ctrl-C ends.`,
		);
		await new Promise(() => server);
		break;
	}
	case "chrome":
		if (values.manual) await printChromeTasks();
		else await runChromeArm();
		break;
	case "record": {
		if (file === undefined) throw new Error("record needs the filled-in file");
		const record = chromeRecord(await Bun.file(file).json(), out);
		const saved = await saveRecord(out, record);
		// Recorded once: the same file a second time would be a second run.
		unlinkSync(file);
		say(`${record.task} run ${record.run}: ${record.ok ? "right" : "wrong"}`);
		say(`saved ${saved} (and removed ${file})`);
		break;
	}
	case "report":
		say(report(await loadRecords(out), await loadSkips(out)));
		break;
	case "claude":
		await runClaudeArm();
		break;
	default:
		say(
			"Commands: tasks | claude --arm control|webmcp | chrome | serve | record <file> | report (see run.ts's header)",
		);
		process.exitCode = command === undefined ? 0 : 2;
}
