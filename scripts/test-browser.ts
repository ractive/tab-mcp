/**
 * `bun run test:browser [--changed] [--no-chrome] [--no-firefox] [--no-full]
 * [--system-firefox] [--no-wait] [filter…]`: the browser
 * tests, the files named `*.browser.test.ts`, which plain `bun test` loads and
 * skips (test/browser-gate.ts). A filter narrows the run to the files whose
 * name contains it: `bun run test:browser extension` runs
 * `extension.browser.test.ts`, `bun run test:browser fill` the extension's two
 * fill files. One `bun test` process, `TAB_MCP_BROWSER=1`.
 *
 * `--changed` picks the files the changes reach: the paths changed since the
 * merge base with origin/main, the working tree and untracked files included,
 * each matched against CHANGED (the first rule that matches), and prints
 * which files it chose and why. A path no rule names runs every file but the
 * one-time proofs (PROOFS), which run only when their own code changes.
 * Nothing reached is not a failure. Filters narrow the choice further.
 *
 * It does not pass without having tested. Before the run it finds the
 * browsers the chosen files need, with the harnesses' own lookup, and prints
 * each one's path and version; a missing or too old browser fails the run,
 * with the command that installs the pinned test browser (test/browsers.ts:
 * never the owner's own Chrome or Firefox; an installed Firefox only with
 * `--system-firefox`).
 * `--no-chrome` or `--no-firefox` leaves out the files that need that browser
 * instead, and says which were not tested. `--no-full` leaves out the files
 * of the full run only, `*-full.browser.test.ts` (iteration 50: the pull
 * requests' browser job; `.github/workflows/browser-full.yml` runs them),
 * and says so too. After the run, a file with no
 * passed test fails it too. SIGINT, SIGTERM and SIGHUP go on to the test run.
 *
 * One browser run per machine: it takes the machine-wide lock
 * (test/browser-lock.ts) before it starts anything, and waits while another
 * run holds it, saying whose (`--no-wait` fails at once instead). Then it
 * sweeps the browsers and folders of runs that are gone
 * (test/browser-sweep.ts), and again after the run. `--sweep` only sweeps,
 * `--sweep --dry-run` only
 * says what it would stop and remove.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { holdBrowserLock } from "../test/browser-lock.ts";
import { sweep } from "../test/browser-sweep.ts";
import { INSTALL } from "../test/browsers.ts";

const ROOT = resolve(import.meta.dir, "..");

/** The browser test files under `root`, relative to it and sorted; with filters, those whose name contains one. */
export async function browserTestFiles(
	root: string,
	filters: readonly string[] = [],
): Promise<string[]> {
	const files: string[] = [];
	for await (const file of new Bun.Glob("**/*.browser.test.{ts,tsx}").scan({
		cwd: root,
		onlyFiles: true,
	})) {
		if (file.split("/").includes("node_modules")) continue;
		const name = basename(file);
		if (filters.length > 0 && !filters.some((f) => name.includes(f))) continue;
		files.push(file);
	}
	return files.sort();
}

/**
 * A file of the full browser run only (`*-full.browser.test.ts`): left out
 * of pull requests' browser job with `--no-full` (ci.yml), run nightly and
 * on changes to main by browser-full.yml, and locally like any other file.
 */
export const fullOnly = (file: string): boolean =>
	/-full\.browser\.test\.tsx?$/.test(basename(file));

const X = "packages/tab-mcp-extension/test";
const C = "packages/tab-mcp-client/test";
const EXTENSION_CHROME = [
	`${X}/extension.browser.test.ts`,
	`${X}/extension-managed.browser.test.ts`,
	`${X}/extension-managed-full.browser.test.ts`,
	`${X}/extension-signin.browser.test.ts`,
	`${X}/fill.browser.test.ts`,
];
const EXTENSION_FIREFOX = [
	`${X}/firefox-smoke.browser.test.ts`,
	`${X}/firefox-full.browser.test.ts`,
	`${X}/firefox-fill-smoke.browser.test.ts`,
	`${X}/firefox-fill-full.browser.test.ts`,
	`${X}/firefox-signin-smoke.browser.test.ts`,
	`${X}/firefox-signin-full.browser.test.ts`,
	`${X}/firefox-managed-smoke.browser.test.ts`,
	`${X}/firefox-managed-full.browser.test.ts`,
];
const EXTENSION = [...EXTENSION_CHROME, ...EXTENSION_FIREFOX];
const SIGN_IN_AND_FILL = [
	`${X}/extension-signin.browser.test.ts`,
	`${X}/firefox-signin-smoke.browser.test.ts`,
	`${X}/firefox-signin-full.browser.test.ts`,
	`${X}/fill.browser.test.ts`,
	`${X}/firefox-fill-smoke.browser.test.ts`,
	`${X}/firefox-fill-full.browser.test.ts`,
];
const CLIENT = [
	`${C}/page.browser.test.ts`,
	`${C}/serve.browser.test.ts`,
	`${C}/webmcp.browser.test.ts`,
];
const REACT_TODO = "examples/react-todo/test/react-todo.browser.test.ts";
const CALCULATOR = "test/e2e/test/calculator.browser.test.ts";
const CODE_FIELD = "packages/tab-mcp/test/code-field.browser.test.ts";
const RELAY = [CODE_FIELD, CALCULATOR, `${C}/page.browser.test.ts`, REACT_TODO];
const HARNESS = `${X}/harness.browser.test.ts`;
const NOTIFICATIONS = `${X}/notifications.browser.test.ts`;
const SPIKE_HARNESS = "test/webmcp-spike/harness.browser.test.ts";
const CANARY = "test/webmcp-spike/webmcp-canary-smoke.browser.test.ts";
const SWEEP = "scripts/sweep.browser.test.ts";

/**
 * The one-time proofs (iteration 56): settled code, proved once. `--changed`
 * runs them only when a rule names them, for their own code; the full run
 * and CI run them always.
 */
export const PROOFS = [HARNESS, NOTIFICATIONS, SPIKE_HARNESS, CANARY, SWEEP];

/** In a rule's files: every browser file but the one-time proofs. */
export const ALL = "*";

/** A rule of `--changed`: the paths it matches (globs) and the files they reach. */
export type Rule = { why: string; paths: string[]; files: string[] };

/**
 * `--changed`'s mapping, the first rule that matches a path wins; a browser
 * file reaches itself before any rule. A path none matches runs ALL.
 */
export const CHANGED: readonly Rule[] = [
	{ why: "this runner", paths: ["scripts/test-browser.ts"], files: [ALL] },
	{
		why: "the sweep of killed runs",
		paths: ["test/browser-sweep.ts", "scripts/hold-chrome.ts"],
		files: [ALL, SWEEP],
	},
	{
		why: "no browser test runs it",
		paths: [
			"kb/**",
			"docs/**",
			"**/*.md",
			"**/*.test.{ts,tsx}",
			".github/**",
			".claude/**",
			".agents/**",
			".claude-plugin/**",
			"plugins/**",
			"tools/**",
			"scripts/**",
			"**/THIRD-PARTY-NOTICES.txt",
			"{LICENSE,AI_NOTICE,Dockerfile,.dockerignore,.gitignore,.gitattributes,.hyalo.toml,biome.json}",
		],
		files: [],
	},
	{
		why: "the dependencies and the build settings",
		paths: ["**/package.json", "bun.lock", "**/tsconfig*.json"],
		files: [ALL],
	},
	{
		why: "the browser pins and launch",
		paths: ["test/browsers.ts"],
		files: [ALL, ...PROOFS],
	},
	{
		why: "the extension's Chrome harness",
		paths: [`${X}/browser.ts`],
		files: [...EXTENSION_CHROME, HARNESS, NOTIFICATIONS],
	},
	{
		why: "the WebMCP spike's harness",
		paths: ["test/webmcp-spike/browser.ts"],
		files: [SPIKE_HARNESS, CANARY, ...CLIENT],
	},
	{
		why: "the WebMCP spike",
		paths: ["test/webmcp-spike/**"],
		files: [CANARY],
	},
	{
		why: "the client's Chrome harness",
		paths: [`${C}/cdp.ts`],
		files: [`${C}/page.browser.test.ts`, REACT_TODO, CODE_FIELD, SWEEP],
	},
	{ why: "the test page", paths: ["test/e2e/**"], files: [CALCULATOR] },
	{ why: "the browser tests' shared code", paths: ["test/**"], files: [ALL] },
	{
		why: "the React example",
		paths: ["examples/react-todo/**"],
		files: [REACT_TODO],
	},
	{
		why: "the extension's Firefox harness",
		paths: [`${X}/firefox*.ts`],
		files: EXTENSION_FIREFOX,
	},
	{
		why: "the extension",
		paths: ["packages/tab-mcp-extension/**"],
		files: EXTENSION,
	},
	{
		why: "the client's test helpers",
		paths: [`${C}/**`],
		files: [...CLIENT, REACT_TODO],
	},
	{
		// The extension bundles the client: its source imports it.
		why: "the client library",
		paths: ["packages/tab-mcp-client/**"],
		files: [...CLIENT, ...EXTENSION, REACT_TODO, CALCULATOR],
	},
	{
		why: "the relay's sign-in and OAuth",
		paths: [
			"packages/tab-mcp/src/{oauth,signin}/**",
			"packages/tab-mcp/test/**",
		],
		files: [...RELAY, ...SIGN_IN_AND_FILL],
	},
	{ why: "the relay", paths: ["packages/tab-mcp/**"], files: RELAY },
];

/** The files `paths` reach among `all` (every browser file), each with why; and the paths per reason. */
export function chooseChanged(
	paths: readonly string[],
	all: readonly string[],
	rules: readonly Rule[] = CHANGED,
): { chosen: Map<string, Set<string>>; reasons: Map<string, string[]> } {
	const chosen = new Map<string, Set<string>>();
	const reasons = new Map<string, string[]>();
	const add = (file: string, why: string) => {
		if (!chosen.has(file)) chosen.set(file, new Set());
		chosen.get(file)?.add(why);
	};
	const globs = rules.map((r) => r.paths.map((p) => new Bun.Glob(p)));
	for (const path of paths) {
		let why: string;
		let files: string[];
		if (all.includes(path)) {
			why = "changed itself";
			files = [path];
		} else {
			const i = globs.findIndex((g) => g.some((glob) => glob.match(path)));
			const rule = rules[i];
			why = rule?.why ?? "no rule names it";
			files = rule?.files ?? [ALL];
			// A browser file that is gone reaches nothing.
			if (rule === undefined && /\.browser\.test\.tsx?$/.test(path)) {
				why = "a browser file removed";
				files = [];
			}
		}
		reasons.set(why, [...(reasons.get(why) ?? []), path]);
		for (const file of files)
			if (file === ALL) {
				for (const f of all) if (!PROOFS.includes(f)) add(f, why);
			} else if (all.includes(file)) add(file, why);
	}
	return { chosen, reasons };
}

/** The paths changed since the merge base with origin/main, the working tree and untracked files included. */
export function changedPaths(root: string): { base: string; paths: string[] } {
	const git = (...args: string[]) => {
		const run = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "pipe" });
		if (!run.success)
			throw new Error(
				`git ${args.join(" ")}: ${run.stderr.toString().trim() || `exit ${run.exitCode}`}`,
			);
		return run.stdout.toString();
	};
	const base = git("merge-base", "origin/main", "HEAD").trim();
	const lines = (out: string) => out.split("\n").filter((l) => l !== "");
	const paths = new Set([
		// Both sides of a rename.
		...lines(git("diff", "--name-only", "--no-renames", base)),
		...lines(git("ls-files", "--others", "--exclude-standard")),
	]);
	return { base, paths: [...paths].sort() };
}

const some = (paths: readonly string[]) =>
	paths.length <= 3
		? paths.join(", ")
		: `${paths.slice(0, 3).join(", ")} and ${paths.length - 3} more`;

/** The flags test:browser takes; any other `--` argument fails the run. */
export const FLAGS = [
	"--changed",
	"--no-chrome",
	"--no-firefox",
	"--no-full",
	"--system-firefox",
	"--no-wait",
	"--sweep",
	"--dry-run",
];

export type Need = "chrome" | "chrome-for-testing" | "firefox";

/** The browsers `source`, a browser test file, looks for. */
export function needs(source: string): Need[] {
	const found: Need[] = [];
	if (/\bfindChromeForTesting\(/.test(source)) found.push("chrome-for-testing");
	if (/\bfindChrome\(/.test(source)) found.push("chrome");
	if (/\bfindFirefox\(/.test(source)) found.push("firefox");
	return found;
}

const module = (path: string) => JSON.stringify(join(ROOT, path));

const LOOKUP: Record<Need, { label: string; min: number; code: string }> = {
	"chrome-for-testing": {
		label: "Chrome for Testing",
		min: 156,
		code: `import { findChromeForTesting as find, chromeMajor as major } from ${module(`${X}/browser.ts`)};`,
	},
	chrome: {
		label: "Chrome for Testing (cdp.ts)",
		min: 1,
		code: `import { findChrome as find } from ${module("packages/tab-mcp-client/test/cdp.ts")}; import { chromeMajor as major } from ${module(`${X}/browser.ts`)};`,
	},
	firefox: {
		label: "Firefox",
		min: 140,
		code: `import { findFirefox as find, firefoxMajor as major } from ${module(`${X}/firefox.ts`)};`,
	},
};

/** The browser the harnesses would use for `need`, and its major version (0 if it does not say). */
function lookUp(need: Need): { path?: string; major: number } {
	// In a process of its own: the harnesses are test modules, outside this
	// script's type check.
	const script = `${LOOKUP[need].code} const path = find(); console.log(JSON.stringify({ path, major: path === undefined ? 0 : major(path) }));`;
	const { stdout, success } = Bun.spawnSync([process.execPath, "-e", script], {
		cwd: ROOT,
		// The current environment: `--system-firefox` sets a variable in it.
		env: { ...process.env },
		stderr: "inherit",
	});
	if (!success) return { major: 0 };
	return JSON.parse(stdout.toString()) as { path?: string; major: number };
}

/** Passed tests per file of a JUnit report from `bun test`. */
export function passedPerFile(junit: string): Map<string, number> {
	const passed = new Map<string, number>();
	for (const m of junit.matchAll(
		/^ {2}<testsuite name="[^"]*" file="([^"]+)" tests="(\d+)" assertions="\d+" failures="(\d+)" skipped="(\d+)"/gm,
	)) {
		const file = (m[1] as string).replace(/^\.\//, "");
		passed.set(
			file,
			(passed.get(file) ?? 0) + Number(m[2]) - Number(m[3]) - Number(m[4]),
		);
	}
	return passed;
}

async function main(): Promise<number> {
	const args = process.argv.slice(2);
	// Before anything, `--sweep` too: a typo never runs or sweeps quietly.
	const unknown = args.filter((a) => a.startsWith("--") && !FLAGS.includes(a));
	if (unknown.length > 0) {
		console.error(
			`unknown ${unknown.join(" ")}: test:browser takes ${FLAGS.join(" ")}`,
		);
		return 1;
	}
	if (args.includes("--sweep")) {
		// Under the lock, without waiting: a running run's own sweep is enough.
		try {
			await holdBrowserLock({ wait: false, filter: "--sweep" });
		} catch (error) {
			console.error(`not sweeping: ${(error as Error).message}`);
			return 1;
		}
		const plan = sweep({ dryRun: args.includes("--dry-run") });
		console.error(
			`sweep: ${plan.kill.length} process${plan.kill.length === 1 ? "" : "es"}, ${plan.remove.length} folder${plan.remove.length === 1 ? "" : "s"}${args.includes("--dry-run") ? " (dry run)" : ""}${plan.kept ? ", kept everything" : ""}`,
		);
		return plan.kept ? 1 : 0;
	}
	const without = new Set<Need>();
	if (args.includes("--no-chrome")) {
		without.add("chrome");
		without.add("chrome-for-testing");
	}
	if (args.includes("--no-firefox")) without.add("firefox");
	// The installed Firefox, asked for: the lookup and the run see it (test/browsers.ts).
	if (args.includes("--system-firefox"))
		process.env["TAB_MCP_SYSTEM_FIREFOX"] = "1";
	const filters = args.filter((a) => !a.startsWith("--"));
	const changed = args.includes("--changed");
	let chosen = await browserTestFiles(ROOT, filters);
	if (changed) {
		let base: string;
		let paths: string[];
		try {
			({ base, paths } = changedPaths(ROOT));
		} catch (error) {
			console.error(`--changed: ${(error as Error).message}`);
			return 1;
		}
		const all = await browserTestFiles(ROOT);
		const picked = chooseChanged(paths, all);
		console.log(
			`--changed: ${paths.length} path${paths.length === 1 ? "" : "s"} changed since origin/main (merge base ${base.slice(0, 7)}), the working tree included`,
		);
		for (const [why, matched] of picked.reasons)
			console.log(`  ${why}: ${some(matched)}`);
		chosen = chosen.filter((f) => picked.chosen.has(f));
		console.log(
			`chosen: ${chosen.length} of ${all.length} browser files${filters.length > 0 ? ` (filtered by ${filters.join(" ")})` : ""}`,
		);
		for (const f of chosen)
			console.log(`  ${f}: ${[...(picked.chosen.get(f) ?? [])].join("; ")}`);
		const proofs = PROOFS.filter((f) => !picked.chosen.has(f));
		if (proofs.length > 0)
			console.log(
				`not chosen, the one-time proofs (their own code unchanged): ${proofs.join(", ")}`,
			);
		if (chosen.length === 0) {
			console.log("no browser test file to run");
			return 0;
		}
	} else if (chosen.length === 0) {
		console.error(`no browser test file matches ${filters.join(" ")}`);
		return 1;
	}

	const fileNeeds = new Map<string, Need[]>();
	for (const file of chosen)
		fileNeeds.set(file, needs(await Bun.file(join(ROOT, file)).text()));
	const noFull = args.includes("--no-full");
	const files = chosen.filter(
		(f) =>
			!(fileNeeds.get(f) ?? []).some((n) => without.has(n)) &&
			!(noFull && fullOnly(f)),
	);
	const left = chosen.filter((f) => !files.includes(f));
	const reasons = [
		...without,
		...(noFull ? ["the full run's *-full files"] : []),
	];
	if (left.length > 0)
		console.error(
			`\nNOT TESTED (${reasons.join(", ")} left out on request):\n${left.map((f) => `  ${f}`).join("\n")}\n`,
		);
	if (files.length === 0) {
		console.error("no browser test file left to run");
		return changed ? 0 : 1;
	}

	let missing = false;
	for (const need of new Set(files.flatMap((f) => fileNeeds.get(f) ?? []))) {
		const { label, min } = LOOKUP[need];
		const { path, major } = lookUp(need);
		if (path !== undefined && major >= min) {
			console.log(`${label}: ${path} (${major})`);
			continue;
		}
		missing = true;
		const firefox = need === "firefox";
		console.error(
			[
				`${label} ${min} or newer is needed, ${path === undefined ? "none was found" : `${path} is ${major}`}. Never the installed one; once:`,
				`  ${firefox ? INSTALL.firefox : INSTALL.chrome}`,
				`or set ${firefox ? "FIREFOX_PATH" : "CHROME_PATH"}, or leave its files out with ${firefox ? "--no-firefox" : "--no-chrome"}${firefox ? " (an installed Firefox only with --system-firefox)" : ""}.`,
			].join("\n"),
		);
	}
	if (missing) return 1;

	// One browser run on this machine at a time; then what killed runs left.
	// The run's bun test inherits TAB_MCP_BROWSER_LOCK and holds it on.
	let run: ReturnType<typeof Bun.spawn> | undefined;
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
		process.on(signal, () => {
			if (run === undefined) process.exit(128 + constants.signals[signal]);
			run.kill(signal);
		});
	try {
		await holdBrowserLock({
			wait: !args.includes("--no-wait"),
			filter: [...(changed ? ["--changed"] : []), ...filters].join(" "),
			signals: false,
		});
	} catch (error) {
		console.error((error as Error).message);
		return 1;
	}
	sweep();

	console.log(
		`browser tests: ${files.length} file${files.length === 1 ? "" : "s"}`,
	);
	const dir = mkdtempSync(join(tmpdir(), "tab-mcp-test-browser-"));
	const report = join(dir, "junit.xml");
	try {
		run = Bun.spawn(
			[
				process.execPath,
				"test",
				"--reporter=junit",
				`--reporter-outfile=${report}`,
				...files.map((f) => `./${f}`),
			],
			{
				cwd: ROOT,
				env: { ...process.env, TAB_MCP_BROWSER: "1" },
				stdio: ["inherit", "inherit", "inherit"],
			},
		);
		const code = await run.exited;
		// Its run folder (a harness's reap empties it at exit, after the
		// folder's own exit hook has run) and anything a crash left.
		sweep();
		const signal = run.signalCode;
		if (signal !== null)
			return (
				128 + (typeof signal === "number" ? signal : constants.signals[signal])
			);
		if (code !== 0) return code;
		const passed = passedPerFile(await Bun.file(report).text());
		const none = files.filter((f) => (passed.get(f) ?? 0) === 0);
		if (none.length > 0) {
			console.error(
				`no test passed in:\n${none.map((f) => `  ${f}`).join("\n")}\nevery test there was skipped: nothing was tested`,
			);
			return 1;
		}
		return 0;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) process.exit(await main());
