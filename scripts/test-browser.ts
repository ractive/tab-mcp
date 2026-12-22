/**
 * `bun run test:browser [--changed] [--no-chrome] [--no-firefox] [--no-full]
 * [--system-firefox] [--no-wait] [--serial] [--skip=part…] [filter…]`: the
 * browser
 * tests, the files named `*.browser.test.ts`, which plain `bun test` loads and
 * skips (test/browser-gate.ts). A filter narrows the run to the files whose
 * name contains it: `bun run test:browser extension` runs
 * `extension.browser.test.ts`, `bun run test:browser fill` the extension's two
 * fill files. `--skip=part` leaves out the files whose name contains it:
 * CI splits the run into jobs with it (ci.yml). Two `bun test` processes at
 * once, `TAB_MCP_BROWSER=1`: the Firefox files in one, the Chrome files in
 * the other (DEC-242), so at most one browser of each kind runs; each one's
 * output is printed as a block when it ends. `--serial` runs them in one
 * process, one file after another, and so does CI (`CI` set).
 *
 * `--changed` picks the files the changes reach: the paths changed since the
 * merge base with origin/main, the working tree and untracked files included,
 * and the browser files that reach one through their imports, at any depth
 * (importGraph), or through what they build, serve or start (HIDDEN); it
 * prints which files it chose and why. When in doubt, more: the runner and
 * the dependencies (EVERYTHING) and a path that is neither code nor named
 * (NOTHING) run every file but the one-time proofs (PROOFS), which run only
 * when their own code changes. Nothing reached is not a failure. Filters
 * narrow the choice further.
 *
 * It does not pass without having tested. Before the run it finds the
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
 * One browser run per machine (DEC-219): it takes the machine-wide lock
 * (test/browser-lock.ts) before it starts anything, and waits while another
 * run holds it, saying whose (`--no-wait` fails at once instead). Then it
 * sweeps the browsers and folders of runs that are gone
 * (test/browser-sweep.ts), and again after the run. `--sweep` only sweeps,
 * `--sweep --dry-run` only
 * says what it would stop and remove.
 */
import {
	closeSync,
	existsSync,
	openSync,
	realpathSync,
	rmSync,
	writeSync,
} from "node:fs";
import { constants } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { browserTempDir } from "../test/browser-dirs.ts";
import { holdBrowserLock } from "../test/browser-lock.ts";
import { sweep } from "../test/browser-sweep.ts";
import { INSTALL } from "../test/browsers.ts";

const ROOT = resolve(import.meta.dir, "..");

/**
 * The browser test files under `root`, relative to it and sorted; with
 * filters, those whose name contains one; without those whose name contains
 * one of `skips`.
 */
export async function browserTestFiles(
	root: string,
	filters: readonly string[] = [],
	skips: readonly string[] = [],
): Promise<string[]> {
	const files: string[] = [];
	for await (const file of new Bun.Glob("**/*.browser.test.{ts,tsx}").scan({
		cwd: root,
		onlyFiles: true,
	})) {
		if (file.split("/").includes("node_modules")) continue;
		const name = basename(file);
		if (filters.length > 0 && !filters.some((f) => name.includes(f))) continue;
		if (skips.some((s) => name.includes(s))) continue;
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

/**
 * The one-time proofs (iteration 56): settled code, proved once. `--changed`
 * runs one only when its own code changes, the paths here, not by its
 * imports; the full run and CI run them always.
 */
export const PROOFS: Readonly<Record<string, readonly string[]>> = {
	[`${X}/harness.browser.test.ts`]: [`${X}/browser.ts`, "test/browsers.ts"],
	[`${X}/notifications.browser.test.ts`]: [
		`${X}/browser.ts`,
		"test/browsers.ts",
	],
	"test/webmcp-spike/harness.browser.test.ts": [
		"test/webmcp-spike/browser.ts",
		"test/browsers.ts",
	],
	"test/webmcp-spike/webmcp-canary-smoke.browser.test.ts": [
		"test/webmcp-spike/**",
		"test/browsers.ts",
	],
	"scripts/sweep.browser.test.ts": [
		"test/browser-sweep.ts",
		"test/browser-dirs.ts",
		"scripts/hold-chrome.ts",
		"packages/tab-mcp-client/test/cdp.ts",
		"test/browsers.ts",
	],
};

/** Paths that reach every browser file but the proofs. */
export const EVERYTHING: readonly { why: string; paths: string[] }[] = [
	{ why: "this runner", paths: ["scripts/test-browser.ts"] },
	{
		why: "the dependencies and the build settings",
		paths: ["**/package.json", "bun.lock", "**/tsconfig*.json"],
	},
];

/** Paths no browser test runs (unless a file's imports reach one). */
export const NOTHING = [
	"kb/**",
	"docs/**",
	"**/*.{md,mdx}",
	"**/*.test.{ts,tsx}",
	".github/**",
	".claude/**",
	".agents/**",
	".claude-plugin/**",
	"plugins/**",
	"tools/**",
	"scripts/*.sh",
	"**/THIRD-PARTY-NOTICES.txt",
	"{LICENSE,AI_NOTICE,Dockerfile,.dockerignore,.gitignore,.gitattributes,.hyalo.toml,biome.json}",
];

/**
 * What a file reaches besides its imports: what it builds, serves or starts
 * by path. An imported `.html` reaches its whole folder (Bun bundles what it
 * names).
 */
export const HIDDEN: readonly { from: string; also: string[] }[] = [
	{
		// The extension's build bundles its source.
		from: "packages/tab-mcp-extension/scripts/build.ts",
		also: [
			"packages/tab-mcp-extension/{src,assets}/**",
			"packages/tab-mcp-extension/manifest-key.txt",
		],
	},
	{
		// It builds browser control's content script alone, no extension.
		from: `${X}/engine-page.ts`,
		also: ["packages/tab-mcp-extension/src/{control.ts,control/**}"],
	},
	{
		// Test pages, the library page script, the other extension.
		from: `${X}/*.ts`,
		also: [`${X}/{pages,other-extension}/**`],
	},
	{
		// They build the client library for their pages.
		from: "packages/tab-mcp-client/test/*.browser.test.ts",
		also: [
			"packages/tab-mcp-client/src/**",
			"packages/tab-mcp-client/test/vendor/**",
		],
	},
	{
		from: "test/webmcp-spike/*.ts",
		also: ["test/webmcp-spike/{pages,extension}/**"],
	},
	{ from: "scripts/sweep.browser.test.ts", also: ["scripts/hold-chrome.ts"] },
	{
		// Generated from the page script by scripts/code-field.ts.
		from: "packages/tab-mcp/src/oauth/code-field-script.ts",
		also: [
			"packages/tab-mcp/src/oauth/code-field-page.ts",
			"packages/tab-mcp/scripts/code-field.ts",
		],
	},
];

const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const transpilers = {
	ts: new Bun.Transpiler({ loader: "ts" }),
	tsx: new Bun.Transpiler({ loader: "tsx" }),
	js: new Bun.Transpiler({ loader: "js" }),
};

/**
 * For each of `browserFiles`, every file of `repoFiles` it reaches: its
 * imports at any depth (relative, workspace packages, dynamic with a string),
 * and HIDDEN's paths. Paths relative to `root`.
 */
export async function importGraph(
	root: string,
	browserFiles: readonly string[],
	repoFiles: readonly string[],
): Promise<Map<string, Set<string>>> {
	const real = realpathSync(root);
	const hidden = HIDDEN.map((h) => ({
		from: new Bun.Glob(h.from),
		also: h.also.map((g) => new Bun.Glob(g)),
	}));
	const edges = new Map<string, string[]>();
	const reach = async (file: string): Promise<string[]> => {
		const known = edges.get(file);
		if (known !== undefined) return known;
		const out: string[] = [];
		edges.set(file, out);
		const path = join(root, file);
		if (CODE.test(file) && existsSync(path)) {
			const transpiler = /x$/.test(file)
				? transpilers.tsx
				: /\.[mc]?ts$/.test(file)
					? transpilers.ts
					: transpilers.js;
			let imports: { path: string }[] = [];
			try {
				imports = transpiler.scanImports(await Bun.file(path).text());
			} catch {
				// Unparsable: its HIDDEN paths still count.
			}
			for (const { path: specifier } of imports) {
				let resolved: string;
				try {
					resolved = relative(
						real,
						realpathSync(Bun.resolveSync(specifier, dirname(path))),
					);
				} catch {
					continue; // a built-in, a URL in a page, or nothing there
				}
				if (
					!resolved.startsWith("..") &&
					!resolved.split("/").includes("node_modules")
				)
					out.push(resolved);
			}
		}
		if (file.endsWith(".html")) {
			const folder = `${dirname(file)}/`;
			out.push(...repoFiles.filter((f) => f.startsWith(folder)));
		}
		for (const h of hidden)
			if (h.from.match(file))
				out.push(...repoFiles.filter((f) => h.also.some((g) => g.match(f))));
		return out;
	};
	const graph = new Map<string, Set<string>>();
	for (const start of browserFiles) {
		const seen = new Set<string>([start]);
		const queue = [start];
		for (let file = queue.pop(); file !== undefined; file = queue.pop())
			for (const next of await reach(file))
				if (!seen.has(next)) {
					seen.add(next);
					queue.push(next);
				}
		graph.set(start, seen);
	}
	return graph;
}

/** How `--changed` sorted the changed paths, and why each file was chosen. */
export type Choice = {
	/** Each chosen browser file, with the changed paths that reached it per reason. */
	chosen: Map<string, Map<string, string[]>>;
	/** The changed paths per reason. */
	reasons: Map<string, string[]>;
};

/**
 * The browser files `paths` reach, `graph` holding what each browser file
 * reaches (importGraph). When in doubt, more files: a path that no rule
 * names and no file imports runs every file but the proofs.
 */
export function chooseChanged(
	paths: readonly string[],
	graph: ReadonlyMap<string, ReadonlySet<string>>,
): Choice {
	const all = [...graph.keys()];
	const proofs = Object.keys(PROOFS);
	const chosen = new Map<string, Map<string, string[]>>();
	const reasons = new Map<string, string[]>();
	const add = (file: string, why: string, path: string) => {
		const whys = chosen.get(file) ?? new Map<string, string[]>();
		chosen.set(file, whys);
		const list = whys.get(why) ?? [];
		if (!list.includes(path)) list.push(path);
		whys.set(why, list);
	};
	const note = (why: string, path: string) =>
		reasons.set(why, [...(reasons.get(why) ?? []), path]);
	const matches = (globs: readonly string[], path: string) =>
		globs.some((g) => new Bun.Glob(g).match(path));
	for (const path of paths) {
		let proofHit = false;
		for (const proof of proofs)
			if (matches(PROOFS[proof] ?? [], path) && all.includes(proof)) {
				add(proof, "its own code", path);
				if (!proofHit) note("a one-time proof's own code", path);
				proofHit = true;
			}
		if (all.includes(path)) {
			add(path, "changed itself", path);
			note("browser files", path);
			continue;
		}
		if (/\.browser\.test\.tsx?$/.test(path)) {
			note("a browser file removed", path);
			continue;
		}
		const everything = EVERYTHING.find((e) => matches(e.paths, path));
		if (everything !== undefined) {
			for (const f of all)
				if (!proofs.includes(f)) add(f, everything.why, path);
			note(everything.why, path);
			continue;
		}
		const importers = all.filter(
			(f) => !proofs.includes(f) && graph.get(f)?.has(path),
		);
		if (importers.length > 0) {
			for (const f of importers) add(f, "imports", path);
			note("reached through imports", path);
			continue;
		}
		if (matches(NOTHING, path)) note("no browser test runs it", path);
		else if (proofHit) continue;
		else if ([...graph.values()].some((s) => s.has(path)))
			note("only the one-time proofs import it", path);
		else if (CODE.test(path)) note("no browser file imports it", path);
		else {
			for (const f of all)
				if (!proofs.includes(f)) add(f, "no rule names", path);
			note("no rule names it: every file", path);
		}
	}
	return { chosen, reasons };
}

function git(root: string, ...args: string[]): string {
	const run = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "pipe" });
	if (!run.success)
		throw new Error(
			`git ${args.join(" ")}: ${run.stderr.toString().trim() || `exit ${run.exitCode}`}`,
		);
	return run.stdout.toString();
}

/** NUL-separated (`-z`): no quoting of unusual names. */
const nulList = (out: string) => out.split("\0").filter((l) => l !== "");

/** The paths changed since the merge base with origin/main, the working tree and untracked files included. */
export function changedPaths(root: string): { base: string; paths: string[] } {
	const base = git(root, "merge-base", "origin/main", "HEAD").trim();
	const paths = new Set([
		// Both sides of a rename.
		...nulList(git(root, "diff", "-z", "--name-only", "--no-renames", base)),
		...nulList(git(root, "ls-files", "-z", "--others", "--exclude-standard")),
	]);
	return { base, paths: [...paths].sort() };
}

/** The repository's files, tracked and untracked (not ignored). */
export function repoFiles(root: string): string[] {
	return nulList(
		git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"),
	).sort();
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
	"--serial",
	"--sweep",
	"--dry-run",
];

/** `--skip=part`: leaves out the files whose name contains `part`. */
export const SKIP = /^--skip=(.+)$/;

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

/**
 * The run's `bun test` processes (DEC-242): the files that need only Firefox
 * in one, the rest (Chrome) in the other, started at once; one process, the
 * files one after another, with `serial` or when only one kind is left.
 */
export function runGroups(
	files: readonly string[],
	needsOf: (file: string) => readonly Need[],
	serial: boolean,
): { label: string; files: string[] }[] {
	const firefox = files.filter((f) => {
		const n = needsOf(f);
		return n.length > 0 && n.every((x) => x === "firefox");
	});
	const chrome = files.filter((f) => !firefox.includes(f));
	if (serial || firefox.length === 0 || chrome.length === 0)
		return [{ label: "browser tests", files: [...files] }];
	return [
		{ label: "Chrome", files: chrome },
		{ label: "Firefox", files: firefox },
	];
}

/** On CI (`CI` set), one process: DEC-242 was measured and approved for the owner's machine. */
export const onCi = (env: Record<string, string | undefined>): boolean =>
	(env["CI"] ?? "") !== "";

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

/**
 * The files a run with `args` tests, under `root`: those the filters match
 * (`matching`), without the skipped ones (`chosen`), without those that need
 * a browser left out or are the full run's with `--no-full` (`files`).
 * CI's browser legs are checked against it (scripts/test-browser.test.ts).
 */
export async function select(root: string, args: readonly string[]) {
	const filters = args.filter((a) => !a.startsWith("--"));
	const skips = args.flatMap((a) => SKIP.exec(a)?.[1] ?? []);
	const without = new Set<Need>();
	if (args.includes("--no-chrome")) {
		without.add("chrome");
		without.add("chrome-for-testing");
	}
	if (args.includes("--no-firefox")) without.add("firefox");
	const noFull = args.includes("--no-full");
	const matching = await browserTestFiles(root, filters);
	const chosen = await browserTestFiles(root, filters, skips);
	const fileNeeds = new Map<string, Need[]>();
	for (const file of chosen)
		fileNeeds.set(file, needs(await Bun.file(join(root, file)).text()));
	const files = chosen.filter(
		(f) =>
			!(fileNeeds.get(f) ?? []).some((n) => without.has(n)) &&
			!(noFull && fullOnly(f)),
	);
	return {
		filters,
		skips,
		without,
		noFull,
		matching,
		chosen,
		fileNeeds,
		files,
	};
}

async function main(): Promise<number> {
	const args = process.argv.slice(2);
	// Before anything, `--sweep` too: a typo never runs or sweeps quietly.
	const unknown = args.filter(
		(a) => a.startsWith("--") && !FLAGS.includes(a) && !SKIP.test(a),
	);
	if (unknown.length > 0) {
		console.error(
			`unknown ${unknown.join(" ")}: test:browser takes ${FLAGS.join(" ")} --skip=part`,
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
	// The installed Firefox, asked for: the lookup and the run see it (test/browsers.ts).
	if (args.includes("--system-firefox"))
		process.env["TAB_MCP_SYSTEM_FIREFOX"] = "1";
	const {
		filters,
		skips,
		without,
		noFull,
		matching,
		chosen: selected,
		fileNeeds,
		files: runnable,
	} = await select(ROOT, args);
	if (selected.length === 0) {
		console.error(
			`no browser test file ${filters.length > 0 ? `matches ${filters.join(" ")}` : "is left"}${skips.length > 0 ? `${filters.length > 0 ? "," : ""} with --skip=${skips.join(" --skip=")}` : ""}`,
		);
		return 1;
	}
	let chosen = selected;
	let files = runnable;
	const changed = args.includes("--changed");
	if (changed) {
		let found: ReturnType<typeof changedPaths>;
		let tracked: string[];
		try {
			found = changedPaths(ROOT);
			tracked = repoFiles(ROOT);
		} catch (error) {
			console.error(`--changed: ${(error as Error).message}`);
			return 1;
		}
		const { base, paths } = found;
		const all = await browserTestFiles(ROOT);
		const picked = chooseChanged(paths, await importGraph(ROOT, all, tracked));
		console.log(
			`--changed: ${paths.length} path${paths.length === 1 ? "" : "s"} changed since origin/main (merge base ${base.slice(0, 7)}), the working tree included`,
		);
		for (const [why, matched] of picked.reasons)
			console.log(`  ${why}: ${some(matched)}`);
		chosen = selected.filter((f) => picked.chosen.has(f));
		files = runnable.filter((f) => picked.chosen.has(f));
		console.log(
			`chosen: ${chosen.length} of ${all.length} browser files${filters.length + skips.length > 0 ? " (with the filters and skips given)" : ""}`,
		);
		for (const f of chosen)
			console.log(
				`  ${f}: ${[...(picked.chosen.get(f) ?? [])].map(([why, p]) => `${why} (${some(p)})`).join("; ")}`,
			);
		const proofs = Object.keys(PROOFS).filter((f) => !picked.chosen.has(f));
		if (proofs.length > 0)
			console.log(
				`not chosen, the one-time proofs (their own code unchanged): ${proofs.join(", ")}`,
			);
		if (chosen.length === 0) {
			console.log("no browser test file to run");
			return 0;
		}
	}
	const skipped = matching.filter((f) => !selected.includes(f));
	if (skipped.length > 0)
		console.error(
			`\nNOT TESTED (--skip=${skips.join(" --skip=")} left out on request):\n${skipped.map((f) => `  ${f}`).join("\n")}\n`,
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
	// The run's bun tests inherit TAB_MCP_BROWSER_LOCK and hold it on.
	const runs: ReturnType<typeof Bun.spawn>[] = [];
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
		process.on(signal, () => {
			if (runs.length === 0) process.exit(128 + constants.signals[signal]);
			for (const run of runs) run.kill(signal);
		});
	try {
		await holdBrowserLock({
			wait: !args.includes("--no-wait"),
			filter: [
				...(changed ? ["--changed"] : []),
				...filters,
				...skips.map((s) => `--skip=${s}`),
			].join(" "),
			signals: false,
		});
	} catch (error) {
		console.error((error as Error).message);
		return 1;
	}
	sweep();

	const ci = onCi(process.env);
	const groups = runGroups(
		files,
		(f) => fileNeeds.get(f) ?? [],
		args.includes("--serial") || ci,
	);
	const count = (n: number) => `${n} file${n === 1 ? "" : "s"}`;
	console.log(
		groups.length === 1
			? `browser tests: ${count(files.length)}${ci ? " (CI: one after the other)" : ""}`
			: `browser tests: ${groups.map((g) => `${g.label} ${count(g.files.length)}`).join(", ")}, at once (--serial: one after the other); each one's output when it ends`,
	);
	// In the run folder: the sweep removes it should this process be killed.
	const dir = browserTempDir("test-browser-");
	if (groups.length > 1)
		console.log(
			`  as it comes: ${groups.map((g, i) => `${g.label} ${join(dir, `output-${i}.txt`)}`).join(", ")}`,
		);
	try {
		const ended = await Promise.all(
			groups.map(async (group, i) => {
				const report = join(dir, `junit-${i}.xml`);
				const log = join(dir, `output-${i}.txt`);
				// Alone, its output as it comes; at once, each into a file of its
				// own (stdout and stderr in order) and printed as a block.
				const fd = groups.length === 1 ? undefined : openSync(log, "w");
				const started = performance.now();
				const run = Bun.spawn(
					[
						process.execPath,
						"test",
						"--reporter=junit",
						`--reporter-outfile=${report}`,
						...group.files.map((f) => `./${f}`),
					],
					{
						cwd: ROOT,
						env: { ...process.env, TAB_MCP_BROWSER: "1" },
						stdio: ["inherit", fd ?? "inherit", fd ?? "inherit"],
					},
				);
				runs.push(run);
				const code = await run.exited;
				if (fd !== undefined) {
					closeSync(fd);
					const seconds = Math.round((performance.now() - started) / 1000);
					// Written whole before exit: a pipe would lose what is buffered.
					writeSync(
						1,
						`\n── ${group.label}: ${count(group.files.length)}, ${code === 0 ? "passed" : "FAILED"} in ${seconds} s ──\n${await Bun.file(log).text()}── end of ${group.label} ──\n`,
					);
				}
				return { run, code, report };
			}),
		);
		// Their run folders (a harness's reap empties them at exit, after the
		// folder's own exit hook has run) and anything a crash left.
		sweep();
		for (const { run } of ended) {
			const signal = run.signalCode;
			if (signal !== null)
				return (
					128 +
					(typeof signal === "number" ? signal : constants.signals[signal])
				);
		}
		const failed = ended.find((e) => e.code !== 0);
		if (failed !== undefined) return failed.code;
		const passed = new Map<string, number>();
		for (const { report } of ended)
			for (const [file, n] of passedPerFile(await Bun.file(report).text()))
				passed.set(file, (passed.get(file) ?? 0) + n);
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
