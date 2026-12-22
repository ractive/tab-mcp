/**
 * The convention that keeps browsers out of plain `bun test`: a test file
 * that can launch a browser is named `*.browser.test.ts`, imports
 * test/browser-gate.ts, and looks for its browser only behind the gate.
 * `bun run test:browser` (scripts/test-browser.ts) runs exactly these files.
 *
 * - The harnesses are the modules that define a `static async launch(`
 *   (found in the code, outside node_modules; the four known ones must be
 *   among them).
 * - A test file (every name `bun test` discovers) can launch a browser when it
 *   reaches a harness through its relative imports, at any depth, and it or a
 *   module on the way that is not a harness finds or starts one: a
 *   `find…()` of a harness, a `launch(`, a `startStack(`, or a read of
 *   `CHROME_PATH` or `FIREFOX_PATH`. A relative import that resolves to no
 *   file fails the test. A file that takes only a pure helper from a harness
 *   (`cdp.test.ts`, `profilePattern`) launches nothing and stays in the fast
 *   suite.
 * - Limits: imports by package name are not followed (no package exports a
 *   harness); a browser binary taken from somewhere else entirely (a fixed
 *   path, `Bun.which`) is not seen by the static check. The last test covers
 *   that at run time: every browser file under plain `bun test`, with
 *   `CHROME_PATH` and `FIREFOX_PATH` pointing at a stand-in that records any
 *   start, must start nothing.
 */
import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { TIMED_OUT } from "./browser-full-issue.ts";
import {
	browserTestFiles,
	changedPaths,
	chooseChanged,
	FLAGS,
	fullOnly,
	HIDDEN,
	importGraph,
	needs,
	onCi,
	PROOFS,
	passedPerFile,
	repoFiles,
	runGroups,
	SKIP,
	select,
} from "./test-browser.ts";

const ROOT = resolve(import.meta.dir, "..");
const GATE = join(ROOT, "test/browser-gate.ts");

const KNOWN_HARNESSES = [
	"packages/tab-mcp-client/test/cdp.ts",
	"packages/tab-mcp-extension/test/browser.ts",
	"packages/tab-mcp-extension/test/firefox.ts",
	"test/webmcp-spike/browser.ts",
].map((path) => join(ROOT, path));

const CODE = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];

async function scan(pattern: string): Promise<string[]> {
	const files: string[] = [];
	for await (const file of new Bun.Glob(pattern).scan({
		cwd: ROOT,
		onlyFiles: true,
	}))
		if (
			!file
				.split("/")
				.some((part) => part === "node_modules" || part === "dist")
		)
			files.push(file);
	return files.sort();
}

/** The modules that launch a browser: they define a `static async launch(`. */
async function harnesses(): Promise<string[]> {
	const found: string[] = [];
	for (const file of await scan("**/*.{ts,tsx,js,mjs}"))
		if (/\bstatic async launch\(/.test(await Bun.file(join(ROOT, file)).text()))
			found.push(join(ROOT, file));
	return found;
}

const HARNESSES = await harnesses();

const transpilers = {
	ts: new Bun.Transpiler({ loader: "ts" }),
	tsx: new Bun.Transpiler({ loader: "tsx" }),
	js: new Bun.Transpiler({ loader: "js" }),
};

function transpiler(file: string) {
	const ext = extname(file);
	return ext === ".tsx" || ext === ".jsx"
		? transpilers.tsx
		: ext === ".ts" || ext === ".mts" || ext === ".cts"
			? transpilers.ts
			: transpilers.js;
}

const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

/** A relative import of `from`, resolved to a script, `null` for a file that is no script (a page, a style sheet); throws when nothing is there. */
function resolveImport(from: string, specifier: string): string | null {
	const base = resolve(dirname(from), specifier.replace(/[?#].*$/, ""));
	if (isFile(base)) return CODE.includes(extname(base)) ? base : null;
	for (const candidate of [
		...CODE.map((ext) => base + ext),
		...CODE.map((ext) => join(base, `index${ext}`)),
	])
		if (isFile(candidate)) return candidate;
	throw new Error(`${from}: the import "${specifier}" resolves to no file`);
}

/** The scripts `file` imports with a relative path, resolved. */
async function imports(file: string): Promise<string[]> {
	const source = await Bun.file(file).text();
	return transpiler(file)
		.scanImports(source)
		.map((i) => i.path)
		.filter((path) => path.startsWith("."))
		.flatMap((path) => resolveImport(file, path) ?? []);
}

/** A harness's browser lookup or start, or a read of where a browser is. */
const STARTS =
	/\bfind(Chrome|ChromeForTesting|Firefox)\(|\blaunch\(|\bstartStack\(|\b(CHROME|FIREFOX)_PATH\b/;

/**
 * Whether `file` can launch a browser: it reaches a harness through its
 * relative imports, and it or a module it reaches that is not a harness
 * finds or starts a browser.
 */
async function launchesBrowser(file: string): Promise<boolean> {
	const seen = new Set<string>();
	const todo = [file];
	let harness = false;
	let starts = false;
	for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
		if (seen.has(next)) continue;
		seen.add(next);
		if (HARNESSES.includes(next)) {
			harness = true;
			continue;
		}
		if (STARTS.test(await Bun.file(next).text())) starts = true;
		todo.push(...(await imports(next)));
	}
	return harness && starts;
}

/** Every test file `bun test` discovers, relative to the root. */
const testFiles = () =>
	scan(
		`**/*{.test,_test,.spec,_spec}.{${CODE.map((e) => e.slice(1)).join(",")}}`,
	);

test("the harnesses are found in the code, the known ones among them", () => {
	for (const harness of KNOWN_HARNESSES) expect(HARNESSES).toContain(harness);
	expect(existsSync(GATE)).toBe(true);
});

test("a test file that can launch a browser is named *.browser.test.ts, and only such a file", async () => {
	const launching: string[] = [];
	for (const file of await testFiles())
		if (await launchesBrowser(join(ROOT, file))) launching.push(file);
	expect(launching.length).toBeGreaterThan(0);
	expect(launching).toEqual(await browserTestFiles(ROOT));
}, 30_000); // reads every test file: over 5 s on a machine under load

test("a test of a harness's pure helper launches nothing and stays in the fast suite", async () => {
	const cdp = join(ROOT, "packages/tab-mcp-client/test/cdp.test.ts");
	expect((await imports(cdp)).filter((i) => HARNESSES.includes(i))).toEqual([
		join(ROOT, "packages/tab-mcp-client/test/cdp.ts"),
	]);
	expect(await launchesBrowser(cdp)).toBe(false);
});

test("a relative import that resolves to no file fails the check", () => {
	expect(() =>
		resolveImport(join(ROOT, "scripts/x.test.ts"), "./nowhere"),
	).toThrow("resolves to no file");
	expect(resolveImport(join(ROOT, "scripts/x.test.ts"), "./test-browser")).toBe(
		join(ROOT, "scripts/test-browser.ts"),
	);
});

test("every browser test file imports the gate and looks for a browser only behind it", async () => {
	for (const file of await browserTestFiles(ROOT)) {
		const path = join(ROOT, file);
		expect({ file, gate: (await imports(path)).includes(GATE) }).toEqual({
			file,
			gate: true,
		});
		const ungated = (await Bun.file(path).text())
			.split("\n")
			.filter(
				(line) =>
					/\bfind(Chrome|ChromeForTesting|Firefox)\(|\b(CHROME|FIREFOX)_PATH\b/.test(
						line,
					) &&
					!line.includes("browserTests") &&
					!/^\s*(\*|\/\/)/.test(line),
			);
		expect({ file, ungated }).toEqual({ file, ungated: [] });
	}
});

test("plain bun test starts no browser from any browser file", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tab-mcp-no-browser-"));
	try {
		const marker = join(dir, "started");
		const standIn = join(dir, "browser");
		await Bun.write(standIn, `#!/bin/sh\necho "$0 $*" >> "${marker}"\n`);
		chmodSync(standIn, 0o755);
		const env: Record<string, string | undefined> = {
			...process.env,
			CHROME_PATH: standIn,
			FIREFOX_PATH: standIn,
		};
		delete env["TAB_MCP_BROWSER"];
		const files = await browserTestFiles(ROOT);
		const run = Bun.spawnSync(
			[process.execPath, "test", ...files.map((f) => `./${f}`)],
			{ cwd: ROOT, env, stdout: "pipe", stderr: "pipe" },
		);
		expect({
			exit: run.exitCode,
			started: existsSync(marker) ? await Bun.file(marker).text() : "",
		}).toEqual({ exit: 0, started: "" });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}, 60_000);

interface Workflow {
	on: Record<string, Record<string, unknown> | null>;
	permissions?: Record<string, string>;
	jobs: Record<
		string,
		{
			needs?: string[];
			if?: string;
			name?: string;
			strategy?: {
				"fail-fast"?: boolean;
				matrix: { include: Record<string, string | boolean>[] };
			};
			permissions?: Record<string, string>;
			"timeout-minutes"?: number;
			steps: {
				id?: string;
				run?: string;
				uses?: string;
				if?: string;
				shell?: string;
				env?: Record<string, string>;
			}[];
		}
	>;
}

const workflow = async (name: string): Promise<Workflow> =>
	Bun.YAML.parse(
		await Bun.file(join(ROOT, ".github/workflows", name)).text(),
	) as Workflow;

const runs = (wf: Workflow, job: string): string[] =>
	(wf.jobs[job]?.steps ?? []).flatMap((s) => (s.run ? [s.run.trim()] : []));

test("no browser test reads a Markdown file: CI lets the browser jobs off for kb/ and *.md alone", async () => {
	// What every browser file reaches through its relative imports, harnesses
	// and the pages they serve included (scripts/ci-changes.sh); the runner
	// the browser jobs start; and every product source a test may build
	// (the extension's build names its entry points as strings, not imports).
	// Limits as for the launch check above: imports by package name are not
	// followed, and a read of a path built at run time is not seen.
	const seen = new Set<string>();
	const todo = [
		...(await browserTestFiles(ROOT)),
		"scripts/test-browser.ts",
		...(await scan("{packages,examples}/*/src/**/*")),
		...(await scan("test/e2e/src/**/*")),
		// Every page in the repository, and the folders the harnesses serve
		// by path: the test pages, the other extension, the vendored scripts.
		...(await scan("**/*.html")),
		...(await scan("**/test/{pages,other-extension,vendor}/**/*.{ts,js,html}")),
		...(await scan("test/webmcp-spike/pages/**/*")),
	].map((f) => join(ROOT, f));
	const markdown: string[] = [];
	/**
	 * A Markdown file named in `source` as a path, a string or attribute that
	 * ends in `.md` (not a mention in a help text), outside a comment.
	 */
	const named = (file: string, source: string) => {
		for (const line of source.split("\n"))
			if (/\.md["'`]/i.test(line) && !/^\s*(\*|\/\/|\/\*|<!--)/.test(line))
				markdown.push(`${file}: ${line.trim()}`);
	};
	const local = (from: string, path: string) =>
		resolve(dirname(from), path.replace(/[?#].*$/, ""));
	for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
		if (seen.has(next)) continue;
		seen.add(next);
		const ext = extname(next);
		if (ext === ".html") {
			// A page Bun bundles: its scripts and style sheets.
			const page = await Bun.file(next).text();
			named(next, page);
			for (const m of page.matchAll(/\b(?:src|href)="(\.[^"]+)"/g))
				todo.push(local(next, m[1] as string));
			continue;
		}
		if (ext === ".css" || ext === ".svg")
			named(next, await Bun.file(next).text());
		if (!CODE.includes(ext)) continue;
		const source = await Bun.file(next).text();
		named(next, source);
		for (const { path } of transpiler(next).scanImports(
			source.replace(/^#!.*/, ""),
		)) {
			if (!path.startsWith(".")) continue;
			if (/\.md([?#]|$)/i.test(path)) markdown.push(`${next}: ${path}`);
			else todo.push(resolveImport(next, path) ?? local(next, path));
		}
	}
	// Some of what the walk must reach, so a reshuffle cannot shrink it unseen:
	// the extension's entry points (its build names them as strings), a
	// served test page and the runner.
	for (const reached of [
		"packages/tab-mcp-extension/src/background.ts",
		"packages/tab-mcp-extension/src/content.ts",
		"packages/tab-mcp-extension/src/sidepanel/index.html",
		"packages/tab-mcp-extension/src/sidepanel/main.ts",
		"packages/tab-mcp-extension/src/signin.html",
		"packages/tab-mcp-extension/test/pages/library.html",
		"packages/tab-mcp-extension/test/other-extension/panel.html",
		"test/webmcp-spike/pages/page.html",
		"scripts/test-browser.ts",
	])
		expect({ reached, seen: seen.has(join(ROOT, reached)) }).toEqual({
			reached,
			seen: true,
		});
	expect(markdown).toEqual([]);
});

test("CI: fast and browser run on every pull request, unfiltered, and verify (the required check) needs both", async () => {
	const ci = await workflow("ci.yml");
	expect(runs(ci, "fast")).toContain("bun run verify");
	// The browser files in the legs of a matrix (iteration 56).
	expect(runs(ci, "browser")).toContain(
		"bun run test:browser ${{ matrix.args }}",
	);
	const browser = ci.jobs["browser"];
	expect(browser?.name).toBe("browser (${{ matrix.name }})");
	expect(browser?.strategy?.["fail-fast"]).toBe(false);
	for (const job of ["fast", "browser"])
		expect(runs(ci, job)[0]).toBe("bash scripts/ci-changes.sh");
	// After the checkout and the check of the changes, every step of a test
	// job goes by its output (scripts/ci-changes.sh): code for the fast job,
	// browser (kb/ and Markdown files let them off) for the browser legs.
	for (const [job, output] of [
		["fast", "code"],
		["browser", "browser"],
	] as const) {
		const steps = ci.jobs[job]?.steps ?? [];
		expect(steps[0]?.uses).toStartWith("actions/checkout@");
		expect(steps[1]?.run).toBe("bash scripts/ci-changes.sh");
		// The id the conditions name: an unknown id reads as "", which would
		// skip every step and pass the job without a test.
		expect(steps[1]?.id).toBe("changes");
		expect(steps.length).toBeGreaterThan(2);
		for (const step of steps.slice(2))
			expect({ job, if: step.if }).toEqual({
				job,
				if: expect.stringMatching(
					new RegExp(`^steps\\.changes\\.outputs\\.${output} == 'true'( &&|$)`),
				),
			});
	}
	const verify = ci.jobs["verify"];
	expect(verify?.needs).toEqual(["fast", "browser"]);
	expect(verify?.if).toBe("always()");
	const check = verify?.steps.find((s) => s.run?.includes("test "));
	expect(Object.keys(check?.env ?? {})).toEqual(["FAST", "BROWSER"]);
	expect(check?.env?.["FAST"]).toMatch(/^\$\{\{ needs\.fast\.result \}\}$/);
	expect(check?.env?.["BROWSER"]).toMatch(
		/^\$\{\{ needs\.browser\.result \}\}$/,
	);
	expect(check?.run).toContain('test "$FAST" = success');
	expect(check?.run).toContain('test "$BROWSER" = success');
	for (const trigger of Object.values(ci.on)) {
		expect(trigger?.["paths"]).toBeUndefined();
		expect(trigger?.["paths-ignore"]).toBeUndefined();
	}
});

test("CI's browser legs run every file --no-full runs, each once, with only the browsers it needs", async () => {
	const ci = await workflow("ci.yml");
	const legs = ci.jobs["browser"]?.strategy?.matrix.include ?? [];
	expect(legs.length).toBe(3);
	const all = (await browserTestFiles(ROOT)).filter((f) => !fullOnly(f));
	const ran: string[] = [];
	for (const leg of legs) {
		const args = String(leg["args"]).split(" ");
		expect(args).toContain("--no-full");
		for (const a of args.filter((a) => a.startsWith("--")))
			expect(FLAGS.includes(a) || SKIP.test(a)).toBe(true);
		// What test:browser runs with these arguments.
		const { files, fileNeeds } = await select(ROOT, args);
		expect(files.length).toBeGreaterThan(0);
		const browsers = new Set(
			files.flatMap((f) =>
				(fileNeeds.get(f) ?? []).map((n) =>
					n === "firefox" ? "firefox" : "chrome",
				),
			),
		);
		// The leg installs exactly the browsers its files need.
		expect({
			leg: leg["name"],
			chrome: leg["chrome"] === true,
			firefox: leg["firefox"] === true,
		}).toEqual({
			leg: leg["name"],
			chrome: browsers.has("chrome"),
			firefox: browsers.has("firefox"),
		});
		ran.push(...files);
	}
	expect(ran.sort()).toEqual(all);
	// The extension's Chrome file has a leg to itself: the longest file.
	const first = legs.find((l) => l["name"] === "chrome-extension");
	expect(
		await browserTestFiles(
			ROOT,
			String(first?.["args"])
				.split(" ")
				.filter((a) => !a.startsWith("--")),
		),
	).toEqual(["packages/tab-mcp-extension/test/extension.browser.test.ts"]);
});

test("a release runs the browser tests too", async () => {
	const release = await workflow("release.yml");
	const extension = await workflow("extension-release.yml");
	for (const [wf, job] of [
		[release, "client-pack"],
		[release, "relay-pack"],
		[extension, "build"],
	] as const) {
		expect(runs(wf, job)).toContain("bun run verify:all");
		expect(runs(wf, job)).not.toContain("bun run verify");
	}
	// All of them, the full run's files too.
	const pkg = (await Bun.file(join(ROOT, "package.json")).json()) as {
		scripts: Record<string, string>;
	};
	expect(pkg.scripts["verify:all"]).toBe(
		"bun run verify && bun run test:browser",
	);
});

test("the full browser run: every browser file, nightly, on demand and on changes to main; required by nothing", async () => {
	const full = await workflow("browser-full.yml");
	const testStep = full.jobs["browser"]?.steps.find((s) =>
		s.run?.includes("test:browser"),
	);
	// Every file (no --no-full); a hang fails the step, with a line the
	// report reads, before the job's own limit; the exit code is the tests'.
	expect(testStep?.run).toContain(
		"timeout --kill-after=60s 25m bun run test:browser 2>&1 | tee browser-full.log || status=$?",
	);
	expect(testStep?.run).toContain("set -o pipefail");
	expect(testStep?.run).toContain(`echo "${TIMED_OUT} 25 minutes"`);
	expect(testStep?.run).toContain('exit "$status"');
	expect(full.jobs["browser"]?.["timeout-minutes"]).toBeGreaterThan(25 + 5);
	// Nothing left out: the opt-in idle test of the extension runs too.
	expect(testStep).toMatchObject({
		shell: "bash",
		env: { TAB_MCP_E2E_IDLE: "1" },
	});
	// A fork's Actions do not run the nightly, nor ever the report.
	expect(full.jobs["browser"]?.if).toBe(
		"github.event_name != 'schedule' || github.repository == 'ractive/tab-mcp'",
	);
	expect(full.jobs["report"]?.if).toContain(
		"github.repository == 'ractive/tab-mcp'",
	);
	expect(Object.keys(full.on).sort()).toEqual([
		"pull_request",
		"push",
		"schedule",
		"workflow_dispatch",
	]);
	expect(full.on["push"]?.["branches"]).toEqual(["main"]);
	const paths = full.on["push"]?.["paths"] as string[];
	for (const covered of [
		"packages/tab-mcp-extension/**",
		"packages/tab-mcp-client/src/**",
		"packages/tab-mcp/src/**",
		"**/package.json",
		"scripts/**",
		"test/**",
		"bun.lock",
		".github/workflows/ci.yml",
	])
		expect(paths).toContain(covered);
	// On a pull request only for the workflows (the Chrome pin): it is not
	// a check that most pull requests would wait for.
	expect(full.on["pull_request"]?.["paths"]).toEqual([
		".github/workflows/ci.yml",
		".github/workflows/browser-full.yml",
	]);
	const ci = await workflow("ci.yml");
	expect(ci.jobs["verify"]?.needs).not.toContain("browser-full");
	// Write access for the issue only, in the job that runs no test.
	expect(full.permissions).toEqual({ contents: "read" });
	expect(full.jobs["report"]?.permissions).toEqual({
		contents: "read",
		issues: "write",
	});
	expect(full.jobs["browser"]?.permissions).toBeUndefined();
	expect(full.jobs["report"]?.if).toContain("github.ref == 'refs/heads/main'");
	expect(runs(full, "report")).toEqual(["bun scripts/browser-full-issue.ts"]);
});

test("each Firefox browser file is the pull requests' smoke or the full run's, by its name", async () => {
	const firefox: string[] = [];
	for (const file of await browserTestFiles(ROOT))
		if (needs(await Bun.file(join(ROOT, file)).text()).includes("firefox"))
			firefox.push(file);
	expect(firefox.length).toBeGreaterThan(0);
	for (const file of firefox)
		expect({
			file,
			set: /-(smoke|full)\.browser\.test\.tsx?$/.exec(file)?.[1] ?? "neither",
		}).toEqual({ file, set: expect.stringMatching(/^(smoke|full)$/) });
	expect(firefox.filter(fullOnly)).not.toEqual([]);
	expect(firefox.filter((f) => !fullOnly(f))).not.toEqual([]);
	// The full run's files are the ones --no-full leaves out.
	expect((await browserTestFiles(ROOT)).filter(fullOnly).sort()).toEqual([
		"packages/tab-mcp-extension/test/extension-managed-full.browser.test.ts",
		"packages/tab-mcp-extension/test/firefox-control-full.browser.test.ts",
		"packages/tab-mcp-extension/test/firefox-fill-full.browser.test.ts",
		"packages/tab-mcp-extension/test/firefox-full.browser.test.ts",
		"packages/tab-mcp-extension/test/firefox-managed-full.browser.test.ts",
		"packages/tab-mcp-extension/test/firefox-signin-full.browser.test.ts",
	]);
	// The canary is in the pull requests' set: a pin bump meets it in the
	// required check.
	expect(
		(await browserTestFiles(ROOT, ["webmcp-canary"])).filter(
			(f) => !fullOnly(f),
		),
	).toEqual(["test/webmcp-spike/webmcp-canary-smoke.browser.test.ts"]);
});

test("test:browser --no-full leaves out the full run's files and says so; an unknown flag fails", () => {
	const run = (...args: string[]) => {
		const done = Bun.spawnSync(
			[process.execPath, join(ROOT, "scripts/test-browser.ts"), ...args],
			{ cwd: ROOT, env: { ...process.env }, stdout: "pipe", stderr: "pipe" },
		);
		return { code: done.exitCode, err: done.stderr.toString() };
	};
	const left = run("--no-full", "-full.browser");
	expect(left.code).toBe(1);
	expect(left.err).toContain(
		"NOT TESTED (the full run's *-full files left out on request):",
	);
	expect(left.err).toContain(
		"  packages/tab-mcp-extension/test/firefox-full.browser.test.ts",
	);
	expect(left.err).toContain("no browser test file left to run");
	const typo = run("--no-ful", "firefox");
	expect(typo.code).toBe(1);
	expect(typo.err).toContain("unknown --no-ful: test:browser takes");
	// With --sweep too: no quiet sweep.
	const sweepTypo = run("--sweep", "--dry-rn");
	expect(sweepTypo.code).toBe(1);
	expect(sweepTypo.err).toContain("unknown --dry-rn: test:browser takes");
	expect(sweepTypo.err).not.toContain("sweep:");
});

test("--skip leaves out the files whose name contains it and says so", async () => {
	expect(await browserTestFiles(ROOT, ["fill"], ["firefox"])).toEqual([
		"packages/tab-mcp-extension/test/fill.browser.test.ts",
	]);
	expect(
		(await browserTestFiles(ROOT, [], ["extension.browser"])).includes(
			"packages/tab-mcp-extension/test/extension.browser.test.ts",
		),
	).toBe(false);
	const done = Bun.spawnSync(
		[
			process.execPath,
			join(ROOT, "scripts/test-browser.ts"),
			"--no-full",
			"--skip=fill",
			"fill",
		],
		{ cwd: ROOT, env: { ...process.env }, stdout: "pipe", stderr: "pipe" },
	);
	expect(done.exitCode).toBe(1);
	expect(done.stderr.toString()).toContain(
		"no browser test file matches fill, with --skip=fill\n",
	);
	const none = Bun.spawnSync(
		[
			process.execPath,
			join(ROOT, "scripts/test-browser.ts"),
			"--skip=.browser",
		],
		{ cwd: ROOT, env: { ...process.env }, stdout: "pipe", stderr: "pipe" },
	);
	expect(none.exitCode).toBe(1);
	expect(none.stderr.toString()).toContain(
		"no browser test file is left with --skip=.browser\n",
	);
	// Said before anything runs (here nothing is left to run).
	const said = Bun.spawnSync(
		[
			process.execPath,
			join(ROOT, "scripts/test-browser.ts"),
			"--no-full",
			"--no-chrome",
			"--skip=firefox-fill-smoke",
			"fill",
		],
		{ cwd: ROOT, env: { ...process.env }, stdout: "pipe", stderr: "pipe" },
	);
	expect(said.exitCode).toBe(1);
	const err = said.stderr.toString();
	expect(err).toContain(
		"NOT TESTED (--skip=firefox-fill-smoke left out on request):\n  packages/tab-mcp-extension/test/firefox-fill-smoke.browser.test.ts\n",
	);
	expect(err).toContain("no browser test file left to run");
});

test("a filter narrows test:browser to the files whose name contains it", async () => {
	expect(await browserTestFiles(ROOT, ["fill"])).toEqual([
		"packages/tab-mcp-extension/test/fill.browser.test.ts",
		"packages/tab-mcp-extension/test/firefox-fill-full.browser.test.ts",
		"packages/tab-mcp-extension/test/firefox-fill-smoke.browser.test.ts",
	]);
	expect(await browserTestFiles(ROOT, ["extension"])).toEqual([
		"packages/tab-mcp-extension/test/extension-managed-full.browser.test.ts",
		"packages/tab-mcp-extension/test/extension-managed.browser.test.ts",
		"packages/tab-mcp-extension/test/extension-signin.browser.test.ts",
		"packages/tab-mcp-extension/test/extension.browser.test.ts",
	]);
});

test("test:browser knows which browsers a file needs", async () => {
	const need = async (file: string) =>
		needs(await Bun.file(join(ROOT, file)).text());
	expect(
		await need("packages/tab-mcp-extension/test/firefox-smoke.browser.test.ts"),
	).toEqual(["firefox"]);
	expect(
		await need("packages/tab-mcp-client/test/page.browser.test.ts"),
	).toEqual(["chrome"]);
	expect(
		await need("packages/tab-mcp-extension/test/extension.browser.test.ts"),
	).toEqual(["chrome-for-testing"]);
	for (const file of await browserTestFiles(ROOT))
		expect({ file, needs: (await need(file)).length > 0 }).toEqual({
			file,
			needs: true,
		});
});

test("test:browser counts the passed tests per file of bun's JUnit report", () => {
	const junit = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="5" assertions="5" failures="0" skipped="3" time="1">
  <testsuite name="a.browser.test.ts" file="a.browser.test.ts" tests="3" assertions="2" failures="0" skipped="1" time="1" hostname="h">
    <testsuite name="inner" file="a.browser.test.ts" line="3" tests="1" assertions="1" failures="0" skipped="0" time="0" hostname="h">
  </testsuite>
  <testsuite name="b.browser.test.ts" file="b.browser.test.ts" tests="2" assertions="0" failures="0" skipped="2" time="0" hostname="h">
</testsuites>`;
	expect(passedPerFile(junit)).toEqual(
		new Map([
			["a.browser.test.ts", 2],
			["b.browser.test.ts", 0],
		]),
	);
});

test("test:browser fails before any run when a browser is missing", () => {
	const run = Bun.spawnSync(
		[process.execPath, join(ROOT, "scripts/test-browser.ts"), "firefox-fill"],
		{
			cwd: ROOT,
			env: {
				...process.env,
				FIREFOX_PATH: "/nonexistent/firefox",
				CHROME_PATH: "/nonexistent/chrome",
			},
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	expect(run.exitCode).toBe(1);
	expect(run.stderr.toString()).toContain(
		"Firefox 140 or newer is needed, none was found",
	);
	expect(run.stdout.toString()).not.toContain("browser tests:");
});

const ALL_FILES = await browserTestFiles(ROOT);
const GRAPH = await importGraph(ROOT, ALL_FILES, repoFiles(ROOT));

test("--changed's hand rules name real paths; each browser file reaches itself and the gate", () => {
	const files = repoFiles(ROOT);
	const some = (glob: string) => files.some((f) => new Bun.Glob(glob).match(f));
	for (const { from, also } of HIDDEN)
		for (const glob of [from, ...also])
			expect({ glob, real: some(glob) }).toEqual({ glob, real: true });
	for (const [proof, own] of Object.entries(PROOFS)) {
		expect(ALL_FILES).toContain(proof);
		for (const glob of own)
			expect({ glob, real: some(glob) }).toEqual({ glob, real: true });
	}
	for (const file of ALL_FILES) {
		expect(GRAPH.get(file)?.has(file)).toBe(true);
		expect({
			file,
			gate: GRAPH.get(file)?.has("test/browser-gate.ts"),
		}).toEqual({ file, gate: true });
	}
});

test("--changed picks the browser files whose imports reach a change, and says why", () => {
	const pick = (...paths: string[]) => [
		...chooseChanged(paths, GRAPH).chosen.keys(),
	];
	const X = "packages/tab-mcp-extension/test";
	const EXTENSION = ALL_FILES.filter(
		(f) =>
			f.startsWith(`${X}/`) &&
			!f.endsWith("/harness.browser.test.ts") &&
			!f.endsWith("/notifications.browser.test.ts"),
	);
	// The engine in a page alone: neither the extension's build nor a relay.
	const ENGINE = [
		`${X}/engine.browser.test.ts`,
		`${X}/firefox-engine-smoke.browser.test.ts`,
	];
	const WITH_BUILD = EXTENSION.filter((f) => !ENGINE.includes(f));
	const proofs = Object.keys(PROOFS);
	// Knowledge, docs, unit tests, workflows: nothing.
	const none = chooseChanged(
		[
			"kb/iterations/x.md",
			"README.md",
			"docs/protocol.md",
			"packages/tab-mcp/test/relay.test.ts",
			".github/workflows/ci.yml",
		],
		GRAPH,
	);
	expect(none.chosen.size).toBe(0);
	expect([...none.reasons.keys()]).toEqual(["no browser test runs it"]);
	// Code no browser file imports: nothing, and it says so.
	expect(
		chooseChanged(["packages/tab-mcp/src/main.ts"], GRAPH).reasons,
	).toEqual(
		new Map([["no browser file imports it", ["packages/tab-mcp/src/main.ts"]]]),
	);
	// Neither code nor named: every file but the proofs.
	const unknown = chooseChanged(["somewhere/new.css"], GRAPH);
	expect([...unknown.chosen.keys()].sort()).toEqual(
		ALL_FILES.filter((f) => !proofs.includes(f)),
	);
	// Through imports (the review of PR 291): the calculator's Chrome comes
	// from cdp.ts by way of stack.ts; the relay's test helpers start the
	// extension files' relay; the managed files load both harnesses.
	expect(pick("packages/tab-mcp-client/test/cdp.ts")).toContain(
		"test/e2e/test/calculator.browser.test.ts",
	);
	const testing = pick("packages/tab-mcp/src/testing.ts");
	expect(testing).toContain(`${X}/extension.browser.test.ts`);
	expect(testing).toContain(`${X}/firefox-smoke.browser.test.ts`);
	expect(pick(`${X}/firefox-e2e.ts`)).toContain(
		`${X}/extension-managed.browser.test.ts`,
	);
	// The extension's build bundles its source, which imports the client.
	expect(
		pick("packages/tab-mcp-extension/src/worker/bridge.ts").sort(),
	).toEqual(WITH_BUILD);
	// The content script's own code: the engine's files too.
	for (const file of ["control.ts", "control/engine.ts", "control/frame.ts"])
		expect(pick(`packages/tab-mcp-extension/src/${file}`).sort()).toEqual(
			EXTENSION,
		);
	expect(pick("packages/tab-mcp-client/src/connection.ts")).toEqual(
		expect.arrayContaining([
			`${X}/extension.browser.test.ts`,
			"packages/tab-mcp-client/test/page.browser.test.ts",
			"examples/react-todo/test/react-todo.browser.test.ts",
		]),
	);
	// Test pages by URL, an HTML import's folder, the generated code field.
	expect(pick(`${X}/pages/plain.html`).sort()).toEqual(EXTENSION);
	expect(pick("examples/react-todo/src/style.css")).toEqual([
		"examples/react-todo/test/react-todo.browser.test.ts",
	]);
	expect(pick("packages/tab-mcp/src/oauth/code-field-page.ts")).toContain(
		"packages/tab-mcp/test/code-field.browser.test.ts",
	);
	// The proofs by their own code only, never by imports alone.
	expect(pick(`${X}/browser.ts`)).toContain(`${X}/harness.browser.test.ts`);
	expect(pick("test/browser-dirs.ts")).toContain(
		"scripts/sweep.browser.test.ts",
	);
	expect(pick("test/webmcp-spike/pages/page.html")).toContain(
		"test/webmcp-spike/webmcp-canary-smoke.browser.test.ts",
	);
	expect(pick("test/step.ts").filter((f) => proofs.includes(f))).toEqual([]);
	expect(pick("test/browsers.ts").sort()).toEqual(ALL_FILES);
	expect(pick("scripts/test-browser.ts").sort()).toEqual(
		ALL_FILES.filter((f) => !proofs.includes(f)),
	);
	// A browser file reaches itself; one removed reaches nothing.
	expect(chooseChanged([`${X}/fill.browser.test.ts`], GRAPH).chosen).toEqual(
		new Map([
			[
				`${X}/fill.browser.test.ts`,
				new Map([["changed itself", [`${X}/fill.browser.test.ts`]]]),
			],
		]),
	);
	expect(chooseChanged([`${X}/gone.browser.test.ts`], GRAPH).reasons).toEqual(
		new Map([["a browser file removed", [`${X}/gone.browser.test.ts`]]]),
	);
});

test("--changed with a filter that matches no file fails, as without it", () => {
	const run = Bun.spawnSync(
		[
			process.execPath,
			join(ROOT, "scripts/test-browser.ts"),
			"--changed",
			"extenion",
		],
		{ cwd: ROOT, stdout: "pipe", stderr: "pipe" },
	);
	expect(run.exitCode).toBe(1);
	expect(run.stderr.toString()).toContain(
		"no browser test file matches extenion",
	);
});

test("--changed reads the changes since the merge base with origin/main, the working tree and untracked files included", () => {
	const dir = mkdtempSync(join(tmpdir(), "tab-mcp-changed-"));
	const git = (...args: string[]) => {
		const run = Bun.spawnSync(
			[
				"git",
				"-c",
				"user.email=test@example.com",
				"-c",
				"user.name=test",
				"-c",
				"commit.gpgsign=false",
				...args,
			],
			{ cwd: dir, stderr: "pipe" },
		);
		if (!run.success) throw new Error(run.stderr.toString());
	};
	const write = (name: string, text: string) =>
		Bun.write(join(dir, name), text);
	try {
		git("init", "-q", "-b", "main");
		write("a.ts", "a");
		write("b.ts", "b");
		git("add", ".");
		git("commit", "-q", "-m", "base");
		git("switch", "-q", "-c", "work");
		// main moves on after the branch: not this branch's change.
		git("switch", "-q", "main");
		write("z.ts", "z");
		git("add", ".");
		git("commit", "-q", "-m", "later on main");
		git("update-ref", "refs/remotes/origin/main", "main");
		git("switch", "-q", "work");
		write("a.ts", "a2");
		git("commit", "-q", "-am", "committed");
		git("mv", "b.ts", "c.ts");
		write("d.ts", "untracked");
		// Unquoted, though git would quote it without -z.
		write("ü.ts", "untracked");
		expect(changedPaths(dir).paths).toEqual([
			"a.ts",
			"b.ts",
			"c.ts",
			"d.ts",
			"ü.ts",
		]);
		expect(repoFiles(dir)).toEqual(["a.ts", "c.ts", "d.ts", "ü.ts"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("test:browser runs the Chrome and the Firefox files in two processes at once; --serial or one kind alone in one", async () => {
	const all = await browserTestFiles(ROOT);
	const fileNeeds = new Map<string, ReturnType<typeof needs>>();
	for (const file of all)
		fileNeeds.set(file, needs(await Bun.file(join(ROOT, file)).text()));
	const needsOf = (f: string) => fileNeeds.get(f) ?? [];
	const [chrome, firefox, ...more] = runGroups(all, needsOf, false);
	expect(more).toEqual([]);
	expect(chrome?.label).toBe("Chrome");
	expect(firefox?.label).toBe("Firefox");
	// Every file in one of them, at most one browser of each kind at a time.
	expect([...(chrome?.files ?? []), ...(firefox?.files ?? [])].sort()).toEqual(
		all,
	);
	for (const f of firefox?.files ?? []) expect(needsOf(f)).toEqual(["firefox"]);
	for (const f of chrome?.files ?? [])
		expect(needsOf(f)).not.toContain("firefox");
	expect(runGroups(all, needsOf, true)).toEqual([
		{ label: "browser tests", files: all },
	]);
	const chromeOnly = all.filter((f) => !needsOf(f).includes("firefox"));
	expect(runGroups(chromeOnly, needsOf, false)).toEqual([
		{ label: "browser tests", files: chromeOnly },
	]);
});

test("on CI test:browser runs one process: the parallel run is for the owner's machine (DEC-242)", () => {
	expect(onCi({ CI: "true" })).toBe(true);
	expect(onCi({})).toBe(false);
	expect(onCi({ CI: "" })).toBe(false);
});
