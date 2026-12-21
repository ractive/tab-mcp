/**
 * Lazy loading and the package layout: importing the library loads only the
 * core (DEC-035); `scripts/build.ts` produces a package whose declarations
 * type-check for a consumer.
 */
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PINNED_FILES } from "../../../scripts/pinned-files.ts";
import { WEBMCP_EVENT } from "../src/extension.ts";

const root = join(import.meta.dir, "..");

async function browserBuild() {
	const result = await Bun.build({
		entrypoints: [join(root, "src/index.ts")],
		target: "browser",
		format: "esm",
		splitting: true,
		minify: true,
		naming: { entry: "[name].js", chunk: "[name]-[hash].js" },
	});
	expect(result.success).toBe(true);
	const files = new Map<string, string>();
	for (const output of result.outputs)
		files.set(output.path.replace(/^.*\//, ""), await output.text());
	return files;
}

/** The files a page loads for `import "…/index.js"`: the entry and its static imports. */
function staticClosure(files: Map<string, string>, entry: string): Set<string> {
	const seen = new Set<string>();
	const stack = [entry];
	for (let name = stack.pop(); name !== undefined; name = stack.pop()) {
		if (seen.has(name)) continue;
		seen.add(name);
		const code = files.get(name) ?? "";
		for (const m of code.matchAll(
			/(?:^|[;}\s])(?:import|export)\s*[^("']*?from\s*["']\.\/([^"']+)["']|(?:^|[;}\s])import\s*["']\.\/([^"']+)["']/g,
		)) {
			stack.push((m[1] ?? m[2]) as string);
		}
	}
	return seen;
}

const gz = (text: string) =>
	Bun.gzipSync(new TextEncoder().encode(text)).length;

test("importing the library loads only the core; connect() loads the rest", async () => {
	const files = await browserBuild();
	const core = staticClosure(files, "index.js");
	const lazy = [...files.keys()].filter((name) => !core.has(name));
	expect(lazy.some((n) => n.startsWith("connection-"))).toBe(true);
	// The dialogs: the confirmation and the connect dialog load apart (CU 19).
	expect(lazy.some((n) => n.startsWith("confirm-"))).toBe(true);
	expect(lazy.some((n) => n.startsWith("connect-"))).toBe(true);
	// A confirmation alone (a page without a relay) loads no connect dialog.
	const confirmChunk = lazy.find((n) => n.startsWith("confirm-")) ?? "";
	const confirmCode = [...staticClosure(files, confirmChunk)]
		.map((n) => files.get(n) ?? "")
		.join("");
	expect(confirmCode).toContain("Allow until reload");
	// (The texts are one table, also the setup steps': the chunk of texts is shared.)
	expect(confirmCode).not.toContain("ractive.ch/tab-mcp/connect");
	// The allowances (DEC-200) are out of the core, with the confirmation.
	expect(confirmCode).toContain("#allowed");
	const entry = files.get("index.js") ?? "";
	expect(entry).toMatch(/import\("\.\/connection-[^"]+\.js"\)/);
	const coreCode = [...core].map((n) => files.get(n) ?? "").join("");
	expect(coreCode).not.toContain("cfworker");
	expect(coreCode).not.toContain("subscriptions/listen");
	// The setup steps (`./setup`, DEC-118) are in the UI chunk, not the core.
	expect(coreCode).not.toContain("codex mcp add");
	// The WebMCP mirror is a chunk of its own, loaded by a `TabMcp` that finds
	// native WebMCP (DEC-171); the core keeps only the getter's read (WM 10).
	expect(coreCode).not.toContain("is not offered through WebMCP");
	expect(coreCode).toContain('"modelContext"');
	const mirrorChunk = lazy.find((n) => n.startsWith("webmcp-")) ?? "";
	expect(files.get(mirrorChunk)).toContain("is not offered through WebMCP");
	// The handshake with the tab-mcp browser extension is in the mirror's
	// chunk, not the core (DEC-207): 2 KB since, 1 KB before.
	expect(files.get(mirrorChunk)).toContain("tab-mcp-extension");
	expect(coreCode).not.toContain("tab-mcp-extension");
	// The core listens for WebMCP that comes late (DEC-223), by the name of
	// `./extension`'s `WEBMCP_EVENT`, spelt out: it imports nothing of it.
	expect(coreCode).toContain(`"${WEBMCP_EVENT}"`);
	const mirrorGz = gz(files.get(mirrorChunk) ?? "");
	console.log(`mirror ${mirrorGz} B gzipped`);
	expect(mirrorGz).toBeLessThanOrEqual(2 * 1024);
	// No mark on <html> since iteration 37 (the attribute was for the extension).
	expect(coreCode).not.toContain("data-tab-mcp-webmcp");
	expect(coreCode).not.toContain("The user did not allow this call.");
	expect(coreCode).not.toContain("#allowed");

	const coreGz = [...core].reduce((sum, n) => sum + gz(files.get(n) ?? ""), 0);
	const connection = lazy
		.filter((n) => n.startsWith("connection-"))
		.reduce((s, n) => s + gz(files.get(n) ?? ""), 0);
	console.log(
		`core ${coreGz} B gzipped, connection ${(connection / 1024).toFixed(1)} KB gzipped`,
	);
	// 6.75 KB since `relayMessages` for the browser extension's sign-in
	// (DEC-233: 21 bytes, its checks and its sending in the lazy chunk);
	// 6.5 KB since registerTool checks as the WebMCP draft does (DEC-227);
	// 6.25 KB since `serve` and the optional relay (DEC-122); 6 KB since
	// client 0.8.0 (DEC-103); 5.5 KB since the fixes of iteration 13
	// (DEC-086); 5.25 KB since the per-page secret key (DEC-083); 5 KB before.
	expect(coreGz).toBeLessThanOrEqual(6.75 * 1024);
	// `serve` itself is in the lazy chunk, with the tunnel.
	expect(coreCode).not.toContain("bad_message");
	expect(connection).toBeLessThanOrEqual(100 * 1024);
	for (const code of files.values()) {
		expect(code).not.toMatch(/\bfrom\s*"node:|\bBun\./);
	}
});

/** Every text of `STRINGS` that a person reads, plural forms one by one. */
async function userTexts(): Promise<string[]> {
	const { STRINGS } = await import("../src/strings.ts");
	return Object.entries(STRINGS)
		.filter(([key]) => key !== "lang" && key !== "dir")
		.flatMap(([, value]) =>
			typeof value === "string" ? [value] : Object.values(value),
		);
}

/** `code` with its `\uXXXX`, `\u{…}` and `\xXX` escapes decoded. */
const unescaped = (code: string) =>
	code
		.replace(/\\u\{([0-9a-fA-F]+)\}/g, (_, h: string) =>
			String.fromCodePoint(Number.parseInt(h, 16)),
		)
		.replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) =>
			String.fromCharCode(Number.parseInt(h, 16)),
		)
		.replace(/\\x([0-9a-fA-F]{2})/g, (_, h: string) =>
			String.fromCharCode(Number.parseInt(h, 16)),
		);

test("English only: the core carries none of the texts, no built file another language's (DEC-208)", async () => {
	const result = await Bun.build({
		entrypoints: [
			join(root, "src/index.ts"),
			join(root, "src/allowed.ts"),
			join(root, "src/setup.ts"),
			join(root, "src/strings.ts"),
		],
		target: "browser",
		format: "esm",
		splitting: true,
		minify: true,
		naming: { entry: "[name].js", chunk: "[name]-[hash].js" },
	});
	expect(result.success).toBe(true);
	const files = new Map<string, string>();
	for (const output of result.outputs)
		files.set(output.path.replace(/^.*\//, ""), unescaped(await output.text()));
	const texts = await userTexts();
	expect(texts.length).toBeGreaterThan(100);
	// The core a page loads first: not one of the texts, whatever its length.
	const core = [...staticClosure(files, "index.js")]
		.map((n) => files.get(n) ?? "")
		.join("\n");
	expect(texts.filter((t) => core.includes(JSON.stringify(t)))).toEqual([]);
	expect(
		texts
			.flatMap((t) => t.split(/\{\w+\}/))
			.filter((part) => part.length >= 12 && core.includes(part)),
	).toEqual([]);
	// The lazily loaded dialogs carry them, once: in the strings chunk.
	const all = [...files.values()].join("\n");
	expect(texts.filter((t) => !all.includes(t))).toEqual([]);
	const holders = [...files].filter(([, code]) =>
		code.includes(JSON.stringify(STRING_PROBE)),
	);
	expect(holders.map(([name]) => name)).toHaveLength(1);
	expect(staticClosure(files, "index.js").has(holders[0]?.[0] ?? "")).toBe(
		false,
	);
	// No other language: the only text table's `lang` is "en", and nothing
	// but English typography (and a few regular expressions' ranges) is
	// outside ASCII. A table in another language, even one without its own
	// letters, comes with its `lang`.
	for (const code of files.values()) {
		for (const m of code.matchAll(/\blang:\s*"([^"]*)"/g))
			expect(m[1]).toBe("en");
		// English typography, then the ranges of `@cfworker/json-schema`'s
		// host pattern (U+00A1 to U+FFFF) and `visible.ts`'s blank U+2800.
		const foreign = [...code.matchAll(/\P{ASCII}/gu)]
			.map((m) => m[0])
			.filter(
				(c) =>
					!"–⌘…→“”’".includes(c) &&
					![0xa1, 0xffff, 0x2800].includes(c.codePointAt(0) ?? 0),
			);
		expect(foreign).toEqual([]);
	}
});

/** A text of `STRINGS` that is in no other place of the library. */
const STRING_PROBE = "Step by step, and what to do when it fails";

/**
 * What a React page loads first, gzipped: 13.0 KB before DEC-208, about 16 KB
 * while `./react` imported the whole table, 13.2 KB with the button's few
 * texts inline (review of PR 181), 13.6 KB with registerTool's checks as the
 * WebMCP draft has them (DEC-227), 13.8 KB with a tool's own `_meta`
 * (iteration 57: 57 bytes in the core). 14.25 KB since Bun 1.5.0: the built files
 * are byte for byte those of 1.4.5, but `Bun.gzipSync` compresses them about
 * 0.9% larger (14,291 B with 1.4.5, 14,418 B with 1.5.0).
 */
const REACT_CLOSURE_LIMIT = 14.25 * 1024;

test("the tunnel entry stands alone: no DOM, nothing of the page's library", async () => {
	const result = await Bun.build({
		entrypoints: [join(root, "src/tunnel.ts")],
		target: "browser",
		format: "esm",
		minify: true,
	});
	expect(result.success).toBe(true);
	expect(result.outputs).toHaveLength(1);
	const code = (await result.outputs[0]?.text()) ?? "";
	expect(code).not.toMatch(/\bfrom\s*"|\bimport\s*\(/);
	expect(code).not.toMatch(/\b(document|window|localStorage|Bun)\b/);
	console.log(`tunnel entry ${(gz(code) / 1024).toFixed(1)} KB gzipped`);
	expect(gz(code)).toBeLessThanOrEqual(2 * 1024);
});

test("the extension entry stands alone; a content script keeps only the page side", async () => {
	// Imported where there is no DOM (a service worker): nothing runs at load.
	const entry = await import("../src/extension.ts");
	expect(typeof entry.CodeFiller).toBe("function");
	const result = await Bun.build({
		entrypoints: [join(root, "src/extension.ts")],
		target: "browser",
		format: "esm",
		minify: true,
	});
	expect(result.success).toBe(true);
	expect(result.outputs).toHaveLength(1);
	const code = (await result.outputs[0]?.text()) ?? "";
	// Nothing of the rest of the library, and nothing of a page's.
	expect(code).not.toMatch(/\bfrom\s*"|\bimport\s*\(/);
	expect(code).not.toMatch(/\b(localStorage|Bun)\b/);
	// What a content script bundles: `runPairingPage` and what it uses.
	const content = join(consumer, "content-script.ts");
	await Bun.write(
		content,
		`import { type ContentPort, PAIRING_PORT, runPairingPage } from ${JSON.stringify(join(root, "src/extension.ts"))};
declare const chrome: { runtime: { connect(info: { name: string }): ContentPort } };
runPairingPage({ app: "my-app", connect: () => chrome.runtime.connect({ name: PAIRING_PORT }) });
`,
	);
	const script = await Bun.build({
		entrypoints: [content],
		target: "browser",
		format: "iife",
		minify: true,
	});
	expect(script.success).toBe(true);
	const scriptCode = (await script.outputs[0]?.text()) ?? "";
	expect(scriptCode).toContain("data-tab-mcp-pairing");
	// The worker's part stays out: the question, the codes, the patterns.
	expect(scriptCode).not.toContain("pairingcode");
	expect(scriptCode).not.toContain("wss:");
	expect(scriptCode).not.toContain("AbortSignal");
	console.log(
		`extension entry ${(gz(code) / 1024).toFixed(1)} KB gzipped, a content script of it ${gz(scriptCode)} B gzipped`,
	);
	expect(gz(code)).toBeLessThanOrEqual(3 * 1024);
	expect(gz(scriptCode)).toBeLessThanOrEqual(1024);
});

const consumer = mkdtempSync(join(tmpdir(), "tab-mcp-client-consumer-"));
afterAll(() => rmSync(consumer, { recursive: true, force: true }));

test("the build produces a package whose declarations type-check for a consumer", async () => {
	const build = Bun.spawnSync(["bun", join(root, "scripts/build.ts")], {
		cwd: root,
	});
	expect(build.exitCode).toBe(0);
	const dist = join(root, "dist");
	const pkg = (await Bun.file(join(dist, "package.json")).json()) as Record<
		string,
		unknown
	>;
	expect(pkg["exports"]).toEqual({
		".": { types: "./index.d.ts", default: "./index.js" },
		"./allowed": { types: "./allowed.d.ts", default: "./allowed.js" },
		"./extension": { types: "./extension.d.ts", default: "./extension.js" },
		"./react": { types: "./react.d.ts", default: "./react.js" },
		"./setup": { types: "./setup.d.ts", default: "./setup.js" },
		"./strings": { types: "./strings.d.ts", default: "./strings.js" },
		"./tunnel": { types: "./tunnel.d.ts", default: "./tunnel.js" },
		"./visible": { types: "./visible.d.ts", default: "./visible.js" },
		"./cdn": "./cdn/tab-mcp-client.min.js",
		"./cdn/allowed": "./cdn/allowed.min.js",
		"./cdn/strings": "./cdn/strings.min.js",
	});
	expect(pkg["peerDependencies"]).toEqual({ react: ">=18.3.0 <20" });
	expect(pkg["peerDependenciesMeta"]).toEqual({ react: { optional: true } });
	expect(pkg["dependencies"]).toEqual({
		"@cfworker/json-schema": expect.any(String),
	});
	for (const file of [
		"index.js",
		"index.d.ts",
		"allowed.js",
		"allowed.d.ts",
		"extension.js",
		"extension.d.ts",
		"react.js",
		"react.d.ts",
		"setup.js",
		"setup.d.ts",
		"strings.js",
		"strings.d.ts",
		"tunnel.js",
		"tunnel.d.ts",
		"visible.js",
		"visible.d.ts",
		"cdn/tab-mcp-client.min.js",
		"cdn/allowed.min.js",
		"cdn/strings.min.js",
		"LICENSE",
		"AI_NOTICE",
		"README.md",
		"CHANGELOG.md",
		"THIRD-PARTY-NOTICES.txt",
		// The agent skill (DEC-216).
		"skill/SKILL.md",
	]) {
		expect(await Bun.file(join(dist, file)).exists()).toBe(true);
	}
	// The CDN build bundles @cfworker/json-schema: the notice names the pinned version.
	const deps = pkg["dependencies"] as Record<string, string>;
	const notices = await Bun.file(join(dist, "THIRD-PARTY-NOTICES.txt")).text();
	expect(notices).toContain(
		`@cfworker/json-schema ${deps["@cfworker/json-schema"]}`,
	);
	expect(pkg["publishConfig"]).toEqual({ access: "public" });
	// The README's CDN example pins the version being published.
	const readme = await Bun.file(join(dist, "README.md")).text();
	expect(readme).toContain(
		`npm/@ractive-ch/tab-mcp-client@${pkg["version"]}/cdn/tab-mcp-client.min.js`,
	);
	expect(pkg["private"]).toBeUndefined();
	const declarations = await Bun.file(join(dist, "index.d.ts")).text();
	expect(declarations).not.toContain('.ts"');
	// The npm files carry no preload map naming their own chunk files: a
	// consumer's bundler renames them, and the map's links would 404.
	for (const file of new Bun.Glob("*.js").scanSync(dist))
		expect(await Bun.file(join(dist, file)).text()).not.toContain(
			"modulepreload",
		);
	// The React entry: "use client" first, the core entry, the allowances
	// (one store with the dialogs') and react as imports; not the table of
	// texts (`ConnectButton` has its few inline, DEC-208).
	const reactEntry = await Bun.file(join(dist, "react.js")).text();
	expect(reactEntry.startsWith('"use client";')).toBe(true);
	const imports = [
		...reactEntry.matchAll(/\bfrom\s*"([^"]+)"|\bimport\s*\(\s*"([^"]+)"/g),
	].map((m) => m[1] ?? m[2]);
	expect(new Set(imports)).toEqual(
		new Set(["react", "./index.js", "./allowed.js"]),
	);
	const cdnFiles = [...new Bun.Glob("cdn/*.js").scanSync(dist)];
	expect(cdnFiles.some((f) => f.includes("react"))).toBe(false);
	expect(
		await Bun.file(join(dist, "cdn/tab-mcp-client.min.js")).text(),
	).not.toContain("useSyncExternalStore");
	// `allowed.min.js` beside the CDN core (DEC-200): the core loads nothing
	// of it, and it shares the allowances' chunk with the confirmation, so the
	// page's switches and the dialogs see one store.
	const cdn = new Map<string, string>();
	for (const file of cdnFiles)
		cdn.set(
			file.replace(/^cdn\//, ""),
			await Bun.file(join(dist, file)).text(),
		);
	const cdnCore = staticClosure(cdn, "tab-mcp-client.min.js");
	expect([...cdnCore]).toEqual(["tab-mcp-client.min.js"]);
	expect(cdn.get("tab-mcp-client.min.js")).not.toContain("#allowed");
	const cdnAllowed = staticClosure(cdn, "allowed.min.js");
	expect(cdnAllowed.has("tab-mcp-client.min.js")).toBe(false);
	const store = [...cdnAllowed].find((n) => cdn.get(n)?.includes("#allowed"));
	expect(store).toBeDefined();
	const cdnConfirm = [...cdn.keys()].find((n) => n.startsWith("confirm-"));
	expect(staticClosure(cdn, cdnConfirm ?? "").has(store ?? "")).toBe(true);
	expect(cdn.get("allowed.min.js")).toContain("allowedTools");
	// `strings.min.js` (DEC-208): the core loads nothing of it, and it shares
	// the one table with the dialogs.
	const cdnStrings = staticClosure(cdn, "strings.min.js");
	expect(cdnStrings.has("tab-mcp-client.min.js")).toBe(false);
	const table = [...cdnStrings].find((n) =>
		cdn.get(n)?.includes("Step by step, and what to do when it fails"),
	);
	expect(table).toBeDefined();
	expect(staticClosure(cdn, cdnConfirm ?? "").has(table ?? "")).toBe(true);
	expect(cdn.get("strings.min.js")).toContain("pickStrings");
	const reactGz = Bun.gzipSync(new TextEncoder().encode(reactEntry)).length;
	console.log(`react entry ${(reactGz / 1024).toFixed(1)} KB gzipped`);
	// 3.25 KB since `ConnectButton`'s texts are inline and translatable
	// (DEC-208); 3 KB before.
	expect(reactGz).toBeLessThanOrEqual(3.25 * 1024);
	// What a React page loads with the entry (its static imports, with the
	// core and the allowances): not the table of texts (review of PR 181).
	const npmFiles = new Map<string, string>();
	for (const file of new Bun.Glob("*.js").scanSync(dist))
		npmFiles.set(file, await Bun.file(join(dist, file)).text());
	const reactClosure = [...staticClosure(npmFiles, "react.js")];
	const reactCode = reactClosure.map((n) => npmFiles.get(n) ?? "").join("\n");
	expect(reactCode).not.toContain(STRING_PROBE);
	expect(reactClosure).not.toContain("strings.js");
	const reactClosureGz = reactClosure.reduce(
		(sum, n) => sum + gz(npmFiles.get(n) ?? ""),
		0,
	);
	console.log(`react closure ${reactClosureGz} B gzipped`);
	expect(reactClosureGz).toBeLessThanOrEqual(REACT_CLOSURE_LIMIT);
	expect(await Bun.file(join(dist, "react.d.ts")).text()).not.toContain('.ts"');

	await Bun.write(
		join(consumer, "page.ts"),
		`import { TabMcp, type ModelContextTool, type SessionInfo, type ServeHandle, type TunnelPort, type DialogOptions, type DialogStrings } from "@ractive-ch/tab-mcp-client";
import { createTunnelFetch, type TunnelFetch, type TunnelRequestMessage, type TunnelCancelMessage } from "@ractive-ch/tab-mcp-client/tunnel";
import { SETUP_GUIDE, setupInstructions, type SetupInstruction } from "@ractive-ch/tab-mcp-client/setup";
import { allowedTools, type AllowedTool, type AllowedTools } from "@ractive-ch/tab-mcp-client/allowed";
import { pickStrings, type PluralText, STRINGS, withEnglish } from "@ractive-ch/tab-mcp-client/strings";
const mcp = new TabMcp({ relay: "https://relay.example", server: { name: "x", version: "1" }, appName: "demo", webmcp: true });
const tool: ModelContextTool = { name: "add", description: "Add", execute: ({ a, b }) => Number(a) + Number(b), annotations: { readOnlyHint: true } };
void mcp.registerTool(tool, { signal: new AbortController().signal, callers: ["relay", "webmcp"] });
mcp.addEventListener("toolcall", (e) => { const c = e.detail.client; console.log(c.kind === "relay" ? c.host : c.kind === "local" ? c.id : c.kind); });
// @ts-expect-error: the caller may be an agent in the browser, which has no host
mcp.addEventListener("toolcall", (e) => console.log(e.detail.client.host));
mcp.addEventListener("statechange", (e) => console.log(e.detail.state, e.detail.reason));
mcp.addEventListener("pairingcode", (e) => console.log(e.detail.pairingCode?.code));
export const revoked: Promise<void> = mcp.revoke("g_1");
const dialogs: DialogOptions = { strings: { lang: "de", allow: "Erlauben" }, setup: { guide: null, instructions: (name, address) => [{ app: name, text: address }] } };
export const strings: Partial<DialogStrings> | undefined = dialogs.strings;
export const session: Promise<SessionInfo> = mcp.connect({ resume: true });
const steps: SetupInstruction[] = setupInstructions("x", "https://relay.example/s/x/mcp");
export const help: string[] = steps.map((s) => \`\${s.app}: \${s.text} \${s.command ?? ""}\${(s.note ?? []).map((p) => ("code" in p ? p.code : p.text)).join("")}\`);
export const guide: string = SETUP_GUIDE;
// Translations (DEC-208): a partial table, checked key by key; a complete
// one names every key it lacks; plural forms by category.
const partial: Partial<DialogStrings> = { lang: "de", deny: "Nicht erlauben", waiting: { one: "{n} weiterer", other: "{n} weitere" } };
// @ts-expect-error: a misspelt key is a type error
const misspelt: Partial<DialogStrings> = { lang: "de", denny: "Nicht erlauben" };
// @ts-expect-error: a complete table lacks no key
const incomplete: DialogStrings = { ...STRINGS, deny: undefined };
// @ts-expect-error: a text with plural forms needs its other form
const formless: Partial<DialogStrings> = { waiting: { one: "{n} weiterer" } };
const plain: PluralText = STRINGS.waiting;
export const tables: unknown[] = [partial, misspelt, incomplete, formless, plain, withEnglish(partial).deny];
export const picked: Promise<Partial<DialogStrings> | undefined> = pickStrings({ de: async () => ({ default: partial }), fr: async () => ({ lang: "fr" }) });
export const translated: SetupInstruction[] = setupInstructions("x", "https://relay.example/s/x/mcp", partial);
export const german: TabMcp = new TabMcp({ relay: "https://relay.example", server: { name: "x", version: "1" }, ui: { strings: partial } });
// @ts-expect-error: unknown tool fields are type errors
mcp.registerTool({ name: "x", description: "y", execute: () => 1, nope: true });
// Without a relay: the tools over a port, a MessagePort or one of the page's own.
const own = new TabMcp({ server: { name: "x", version: "1" } });
const channel = new MessageChannel();
const tunnel: TunnelFetch = createTunnelFetch({ send: (m: TunnelRequestMessage | TunnelCancelMessage) => channel.port2.postMessage(m) });
channel.port2.onmessage = (e) => tunnel.receive(e.data);
export const served: Promise<ServeHandle> = own.serve(channel.port1, { client: { id: "chat", name: "Assistant" }, signal: new AbortController().signal, maxChunk: 1024 });
const port: TunnelPort = { postMessage: (m) => console.log(m), onmessage: null };
void own.serve(port, { client: { id: "chat" } });
export const listed: Promise<Response> = tunnel.fetch("https://tab.invalid/mcp", { method: "POST", body: "{}" });
export const relay: boolean = own.hasRelay;
// @ts-expect-error: serve needs to know who is on the other end
void own.serve(channel.port1, {});
// The tools that run without asking, for the page's own switches.
const allowed: AllowedTools = allowedTools(mcp);
export const switches: AllowedTool[] = allowed.tools().filter((t) => t.destructive || t.title !== undefined);
allowed.allow("g_1", "add");
allowed.ask("g_1", "add");
allowed.setEverything("g_1", !allowed.everything("g_1"));
allowed.forget("g_1");
export const stop: () => void = allowed.onChange(() => console.log(allowed.kept, allowed.list("g_1"), allowed.has("g_1", "add")));
export const memory: TabMcp = new TabMcp({ relay: "https://relay.example", server: { name: "x", version: "1" }, alwaysAllow: "until-reload" });
// @ts-expect-error: what the library's own entries share is not part of the API
void mcp._allowed;
`,
	);
	await Bun.write(
		join(consumer, "extension.ts"),
		`import { TabMcp } from "@ractive-ch/tab-mcp-client";
import { CodeFiller, type ContentPort, type FillAnswer, type FillHost, PAIRING_PORT, pagePort, pairingCodes, pairingPagePattern, relayPageOrigin, relaySitePattern, runPairingPage, takeCode, type WorkerPort } from "@ractive-ch/tab-mcp-client/extension";
// A browser extension's worker, without the browser's types.
declare const runtime: { id: string; connect(info: { name: string }): ContentPort; onConnect: { addListener(listener: (port: WorkerPort & { name: string }) => void): void } };
const mcp = new TabMcp({ relay: "https://relay.example", server: { name: "x", version: "1" }, appName: "my-app" });
const host: FillHost = {
	extensionId: runtime.id,
	app: "my-app",
	relayOrigin: () => relayPageOrigin("https://relay.example"),
	aiOn: () => mcp.state !== "disconnected",
	enabled: () => true,
	ask: async (_tabId, client, signal): Promise<FillAnswer> => (signal.aborted ? "deny" : client.host === "claude.ai" ? "allow" : "timeout"),
	code: (signal) => { mcp.startPairing(); return takeCode(pairingCodes(mcp), signal, { now: Date.now() }); },
	release: () => mcp.stopPairing(),
	failed: (why) => console.log(why === "busy" ? "busy" : "no code"),
	now: () => Date.now(),
};
const filler = new CodeFiller(host, { grants: mcp.grants.map((g) => g.grantId) });
runtime.onConnect.addListener((port) => { if (port.name === PAIRING_PORT) void filler.page(pagePort(port)); });
mcp.addEventListener("grantschange", () => filler.grantsChanged(mcp.grants.map((g) => ({ grantId: g.grantId, host: g.client.host }))));
filler.withdrawAll();
filler.reset();
export const patterns: (string | undefined)[] = [relaySitePattern("https://relay.example"), pairingPagePattern("https://relay.example")];
// The content script.
export const found: boolean = runPairingPage({ app: "my-app", connect: () => runtime.connect({ name: PAIRING_PORT }) });
// @ts-expect-error: the app's answer is one of four
const wrong: FillHost["ask"] = async () => "yes";
void wrong;
`,
	);
	await Bun.write(
		join(consumer, "app.ts"),
		`import { createElement, type ReactElement } from "react";
import { ConnectButton, TabMcpProvider, useAllowedTools, useTabMcp, useTabMcpState, useTool, useToolCalls, type AllowedToolsSnapshot, type TabMcpSnapshot } from "@ractive-ch/tab-mcp-client/react";
import type { TabMcp } from "@ractive-ch/tab-mcp-client";
function Tools(): ReactElement {
	useTool({ name: "add", description: "Add", execute: ({ a, b }) => Number(a) + Number(b) }, { callers: ["webmcp"] });
	const state: TabMcpSnapshot = useTabMcpState();
	const mcp: TabMcp = useTabMcp();
	const calls = useToolCalls({ limit: 5 });
	const allowed: AllowedToolsSnapshot = useAllowedTools("g_1");
	allowed.allowedTools.setEverything("g_1", !allowed.everything);
	return createElement("p", null, state.state, state.identity, state.reconnecting?.attempt, mcp.tools.length, calls[0]?.end?.outcome, allowed.tools[0]?.allowed);
}
export const app: ReactElement = createElement(
	TabMcpProvider,
	{ relay: "https://relay.example", server: { name: "x", version: "1" }, reconnect: false, ui: { strings: { lang: "de", copy: "Kopieren" }, setup: { guide: null } } },
	createElement(Tools),
	createElement(ConnectButton, { className: "ai", children: (s: TabMcpSnapshot) => s.state }),
);
// Without a relay: tools through serve and WebMCP only.
export const local: ReactElement = createElement(TabMcpProvider, { server: { name: "x", version: "1" }, webmcp: true });
// @ts-expect-error: the provider needs a server, or a client
export const broken: ReactElement = createElement(TabMcpProvider, { appName: "x" });
`,
	);
	await Bun.write(
		join(consumer, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				target: "ES2022",
				module: "ESNext",
				moduleResolution: "bundler",
				lib: ["ES2022", "DOM"],
				types: [],
				strict: true,
				noEmit: true,
				skipLibCheck: false,
				paths: {
					"@ractive-ch/tab-mcp-client": [join(dist, "index.d.ts")],
					"@ractive-ch/tab-mcp-client/react": [join(dist, "react.d.ts")],
					"@ractive-ch/tab-mcp-client/setup": [join(dist, "setup.d.ts")],
					"@ractive-ch/tab-mcp-client/strings": [join(dist, "strings.d.ts")],
					"@ractive-ch/tab-mcp-client/allowed": [join(dist, "allowed.d.ts")],
					"@ractive-ch/tab-mcp-client/extension": [
						join(dist, "extension.d.ts"),
					],
					"@ractive-ch/tab-mcp-client/tunnel": [join(dist, "tunnel.d.ts")],
					react: [join(root, "node_modules/@types/react")],
				},
			},
			files: ["page.ts", "app.ts", "extension.ts"],
		}),
	);
	const tsc = Bun.spawnSync(
		["bunx", "tsc", "-p", join(consumer, "tsconfig.json")],
		{ cwd: root },
	);
	expect(tsc.stdout.toString() + tsc.stderr.toString()).toBe("");
	expect(tsc.exitCode).toBe(0);
}, 60_000);

test("docs and plugin manifests name only the current package versions", async () => {
	const repo = join(root, "../..");
	const version = async (dir: string) =>
		(await Bun.file(join(repo, dir, "package.json")).json()).version as string;
	const client = await version("packages/tab-mcp-client");
	const relay = await version("packages/tab-mcp");
	// the tab-mcp browser extension (Chrome Web Store), named in SECURITY.md and the docs:
	// its version is accepted only where it follows the extension's name.
	const extension = await version("packages/tab-mcp-extension");
	const current = new Set([client, relay]);
	const wrong: string[] = [];
	for (const file of PINNED_FILES) {
		const text = await Bun.file(join(repo, file)).text();
		const check = (pattern: RegExp, allowed: (v: string) => boolean) => {
			for (const m of text.matchAll(pattern)) {
				const v = m[1] ?? "";
				if (!allowed(v)) wrong.push(`${file}: ${m[0]}`);
			}
		};
		// npm install specs, CDN links: `@ractive-ch/tab-mcp-client@<v>`.
		check(/@ractive-ch\/tab-mcp-client@([^\s/"'`)]*)/g, (v) => v === client);
		check(/@ractive-ch\/tab-mcp@([^\s/"'`)]*)/g, (v) => v === relay);
		// Images `ractive/tab-mcp:<tag>` and `ghcr.io/ractive/tab-mcp:<tag>`.
		check(/ractive\/tab-mcp:([A-Za-z0-9._-]+)/g, (v) => v === relay);
		// Any other 0.x version (not part of an IP address such as 127.0.0.1);
		// widen the pattern when a package reaches 1.0. The extension's version
		// only right after its name.
		const named = new Set(
			[
				...text.matchAll(/tab-mcp browser extension[^\n]{0,60}?(0\.\d+\.\d+)/g),
			].map((m) => m.index + m[0].length - (m[1] ?? "").length),
		);
		for (const m of text.matchAll(
			// A pre-release ends with an identifier, not with a dot: "0.2.0-rc.1." at
			// the end of a sentence is 0.2.0-rc.1.
			/(?<![\d.])(0\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)(?!\.?\d)/g,
		)) {
			const v = m[1] ?? "";
			const ok = current.has(v) || (named.has(m.index) && v === extension);
			if (!ok) wrong.push(`${file}: ${m[0]}`);
		}
		if (file.endsWith(".json")) {
			const json = JSON.parse(text) as {
				version?: string;
				plugins?: { version?: string }[];
			};
			for (const v of [
				json.version,
				...(json.plugins ?? []).map((p) => p.version),
			])
				if (v !== undefined && !current.has(v))
					wrong.push(`${file}: version ${v}`);
		}
	}
	expect(wrong).toEqual([]);
});

/**
 * Places where one of `versions` stands as a boundary of history ("after
 * 0.22.0", "0.22.0 and older", "from 0.22.0 on"), white space folded.
 */
function boundaries(text: string, versions: string[]): string[] {
	const v = versions.map((x) => x.replaceAll(".", "\\.")).join("|");
	const flat = text.replace(/\s+/g, " ");
	return [
		new RegExp(
			// The end of a version as the bump script reads it: a full stop that
			// ends the sentence belongs to the sentence, not to the version.
			`\\b(?:after|before|until|since|up to|from|older than|newer than|as of|through|below|above)\\s+(?:\\w+\\s+){0,2}?\`?(?:${v})(?!\\.?\\d|-[0-9A-Za-z])`,
			"gi",
		),
		new RegExp(
			`(?<![\\d.])(?:${v})\`?\\s+(?:and|or)\\s+(?:older|later|earlier|newer|above|below|up)\\b`,
			"gi",
		),
		new RegExp(`(?<![\\d.])(?:${v})\`?\\s+(?:on|onwards|did|does|do)\\b`, "gi"),
	].flatMap((pattern) => [...flat.matchAll(pattern)].map((m) => m[0]));
}

// `scripts/bump-version.ts` replaces every mention of the current version in
// these files with the next one. A sentence that names the release a
// behaviour came with ("libraries after 0.18.1 send it only when …") is
// true only while that version is the current one: the next bump rewrote
// it, release after release (found 2026-11-23, in the threat model, the
// protocol and the client's README). Such a sentence says it without a full
// version: "from 0.19 on", "before 0.19", "the first two 0.10 releases".
test("docs do not use a current version as a boundary of history, which the next bump would move", async () => {
	expect(
		boundaries(
			"Libraries after 0.18.1 send it; client 0.18.1 and\nolder do not. From `0.18.1` on it works. Relay 0.9.0 did. Not with a relay up to 0.9.0.",
			["0.18.1", "0.9.0"],
		),
	).toEqual([
		"after 0.18.1",
		"From `0.18.1",
		"up to 0.9.0",
		"0.18.1 and older",
		"0.18.1` on",
		"0.9.0 did",
	]);
	expect(
		boundaries(
			"Status: 0.18.1. Released: client 0.18.1, on the npm tag latest; from 0.19 on it works; 10.18.1 and older.",
			["0.18.1"],
		),
	).toEqual([]);
	const repo = join(root, "../..");
	const version = async (dir: string) =>
		(await Bun.file(join(repo, dir, "package.json")).json()).version as string;
	const versions = [
		await version("packages/tab-mcp-client"),
		await version("packages/tab-mcp"),
	];
	const wrong: string[] = [];
	for (const file of PINNED_FILES)
		for (const found of boundaries(
			await Bun.file(join(repo, file)).text(),
			versions,
		))
			wrong.push(`${file}: ${found}`);
	expect(wrong).toEqual([]);
});
