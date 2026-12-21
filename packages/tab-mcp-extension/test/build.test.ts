/**
 * The store build (`--store`): what goes to the Chrome Web Store carries no
 * key, no host access granted at install and no source maps (iteration 23).
 */

import { afterAll, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	build,
	MANAGED_SCHEMA,
	sourceDate,
	storeProblems,
	storeZipName,
	TEST_HOOK,
	zipStoreBuild,
} from "../scripts/build.ts";
import { DEV_PREFS, userPref, withDevPrefs } from "../scripts/firefox-dev.ts";
import { writeZip, zipNames } from "../scripts/zip.ts";

const dir = await mkdtemp(join(tmpdir(), "tab-mcp-extension-build-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

test("the store build has no key, no host_permissions and no source maps", async () => {
	const { outdir } = await build({ outdir: join(dir, "store"), store: true });
	const manifest = (await Bun.file(
		join(outdir, "manifest.json"),
	).json()) as Record<string, unknown>;
	expect(manifest["key"]).toBeUndefined();
	expect(manifest["host_permissions"]).toBeUndefined();
	const files = await readdir(outdir, { recursive: true });
	expect(files).toContain("background.js");
	expect(files.filter((name) => name.endsWith(".map"))).toEqual([]);
	for (const name of files.filter((name) => /\.(js|css|html)$/.test(name)))
		expect(await Bun.file(join(outdir, name)).text()).not.toContain(
			"sourceMappingURL",
		);
}, 60_000);

test("the managed storage's schema (DEC-238): in the manifest and the build, two string settings, relay and browserControl", async () => {
	const { outdir, manifest } = await build({
		outdir: join(dir, "managed"),
		store: true,
	});
	expect(manifest["storage"]).toEqual({ managed_schema: MANAGED_SCHEMA });
	expect(manifest["permissions"]).toContain("storage");
	const schema = (await Bun.file(join(outdir, MANAGED_SCHEMA)).json()) as {
		type: string;
		properties: Record<string, { type: string; description: string }>;
	};
	expect(schema.type).toBe("object");
	expect(Object.keys(schema.properties)).toEqual(["relay", "browserControl"]);
	expect(schema.properties["relay"]?.type).toBe("string");
	expect(schema.properties["relay"]?.description).toContain("https");
	// Iteration 57: "off" hides browser control; without it, it is there.
	expect(schema.properties["browserControl"]?.type).toBe("string");
	expect(schema.properties["browserControl"]?.description).toContain(
		"Without it browser control is available",
	);
}, 60_000);

test("the Chrome build carries none of the Firefox build's code (iteration 44)", async () => {
	const { outdir } = await build({ outdir: join(dir, "chrome"), store: true });
	for (const name of ["content.js", "background.js"]) {
		const text = await Bun.file(join(outdir, name)).text();
		expect(text).not.toContain("exportFunction");
		expect(text).not.toContain("sidebarAction");
	}
}, 60_000);

test("the Firefox build: an event page, a sidebar, the add-on id", async () => {
	const { outdir, manifest } = await build({
		outdir: join(dir, "firefox"),
		firefox: true,
	});
	expect(manifest["background"]).toEqual({
		scripts: ["background.js"],
		type: "module",
	});
	expect(manifest["sidebar_action"]).toMatchObject({
		// One name wherever the browser shows it (DEC-193).
		default_title: "tab-mcp browser extension",
		default_panel: "sidepanel/index.html",
	});
	expect(manifest["side_panel"]).toBeUndefined();
	expect(manifest["permissions"]).not.toContain("sidePanel");
	// No managed storage schema (DEC-238): Firefox warns about the key.
	expect(manifest["storage"]).toBeUndefined();
	expect(await Bun.file(join(outdir, MANAGED_SCHEMA)).exists()).toBe(false);
	// The sign-in runs in a tab (DEC-233): no `identity`, the page web accessible.
	expect(manifest["permissions"]).not.toContain("identity");
	expect(manifest["web_accessible_resources"]).toEqual([
		{
			resources: ["signin.html"],
			matches: [
				"https://*/*",
				"http://localhost/*",
				"http://127.0.0.1/*",
				"http://[::1]/*",
			],
		},
	]);
	// The page and what it loads are in the build.
	const page = await Bun.file(join(outdir, "signin.html")).text();
	const loaded = [...page.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map(
		(m) => m[1] as string,
	);
	expect(loaded.some((name) => name.endsWith(".js"))).toBe(true);
	expect(loaded.some((name) => name.endsWith(".css"))).toBe(true);
	for (const name of loaded)
		expect(await Bun.file(join(outdir, name)).exists()).toBe(true);
	expect(manifest["key"]).toBeUndefined();
	expect(manifest["host_permissions"]).toBeUndefined();
	expect(
		(manifest["browser_specific_settings"] as { gecko: { id: string } }).gecko
			.id,
	).toBe("tab-mcp@ractive.ch");
	// No upgrade-insecure-requests: a relay on the loopback stays ws:.
	expect(JSON.stringify(manifest["content_security_policy"])).not.toContain(
		"upgrade-insecure-requests",
	);
	expect(await Bun.file(join(outdir, "content.js")).text()).toContain(
		"exportFunction",
	);
}, 60_000);

test("the Firefox store package: no source maps, no host access at install, its own zip name", async () => {
	const { outdir, manifest } = await build({
		outdir: join(dir, "firefox-store"),
		firefox: true,
		store: true,
	});
	expect(
		(manifest["browser_specific_settings"] as { gecko: { id: string } }).gecko
			.id,
	).toBe("tab-mcp@ractive.ch");
	expect(storeZipName("0.2.0", true)).toBe(
		"tab-mcp-browser-extension-firefox-0.2.0-store.zip",
	);
	const target = join(dir, storeZipName(String(manifest["version"]), true));
	await zipStoreBuild(outdir, target);
	const names = zipNames(new Uint8Array(await Bun.file(target).arrayBuffer()));
	expect(names).toContain("manifest.json");
	expect(names).toContain("background.js");
	expect(names.filter((name) => name.endsWith(".map"))).toEqual([]);
	await expect(
		build({
			outdir: join(dir, "x"),
			firefox: true,
			store: true,
			allSites: true,
		}),
	).rejects.toThrow("--all-sites is for development");
}, 60_000);

test("the Firefox development build (--all-sites): host access at install, no test hooks", async () => {
	const { outdir, manifest } = await build({
		outdir: join(dir, "firefox-dev"),
		firefox: true,
		allSites: true,
	});
	expect(manifest["host_permissions"]).toEqual([
		"http://*/*",
		"https://*/*",
		"<all_urls>",
	]);
	expect(await Bun.file(join(outdir, "background.js")).text()).not.toContain(
		TEST_HOOK,
	);
	await expect(
		build({ outdir: join(dir, "y"), allSites: true }),
	).rejects.toThrow("for the Firefox build");
}, 60_000);

test("the development profile keeps the add-on's UUID and storage, and what user.js set", () => {
	const fresh = withDevPrefs("");
	for (const name of Object.keys(DEV_PREFS))
		expect(fresh).toContain(`user_pref(${JSON.stringify(name)}, true);`);
	expect(withDevPrefs(fresh)).toBe(fresh);
	const own =
		'user_pref("extensions.webextensions.keepUuidOnUninstall", false);\n';
	const kept = withDevPrefs(own);
	expect(kept.startsWith(own)).toBe(true);
	expect(kept).not.toContain('keepUuidOnUninstall", true');
	expect(kept).toContain("keepStorageOnUninstall");
	// A line commented out sets nothing; the last live one wins.
	const commented =
		'// user_pref("extensions.webextensions.keepUuidOnUninstall", true);\n';
	expect(withDevPrefs(commented)).toContain(
		'\nuser_pref("extensions.webextensions.keepUuidOnUninstall", true);',
	);
	const name = "extensions.webextensions.keepUuidOnUninstall";
	expect(userPref(commented, name)).toBeUndefined();
	expect(userPref(`${own}user_pref("${name}", true);\n`, name)).toBe("true");
	expect(userPref(own, name)).toBe("false");
});

test("the notification recorder is in the Firefox test build only (DEC-220)", async () => {
	const background = async (outdir: string) =>
		Bun.file(join(outdir, "background.js")).text();
	const firefoxTest = await build({
		outdir: join(dir, "firefox-test"),
		firefox: true,
		test: true,
		minify: false,
	});
	expect(await background(firefoxTest.outdir)).toContain(
		"tabMcpNotificationRecorder",
	);
	// No store or development build records, Chrome's or Firefox's. (Chrome's
	// test build carries the branch, never taken: FIREFOX is false there, and
	// its tests turn the desktop's notifications off with a switch.)
	const chromeDev = await build({
		outdir: join(dir, "chrome-dev-recorder"),
		minify: false,
	});
	const firefoxDev = await build({
		outdir: join(dir, "firefox-dev-recorder"),
		firefox: true,
		allSites: true,
	});
	const firefoxStore = await build({
		outdir: join(dir, "firefox-store-recorder"),
		firefox: true,
		store: true,
	});
	for (const outdir of [
		chromeDev.outdir,
		firefoxDev.outdir,
		firefoxStore.outdir,
		join(dir, "firefox"),
		join(dir, "store"),
	])
		expect({
			outdir,
			recorder: (await background(outdir)).includes("NotificationRecorder"),
		}).toEqual({ outdir, recorder: false });
}, 60_000);

test("the test build keeps its source maps", async () => {
	const { outdir } = await build({ outdir: join(dir, "test"), test: true });
	const files = await readdir(outdir, { recursive: true });
	expect(files.some((name) => name.endsWith(".map"))).toBe(true);
}, 60_000);

test("the test hooks are only in the test build, not in the store's or the development build (ES 7)", async () => {
	const hooks = async (outdir: string) =>
		(await Bun.file(join(outdir, "background.js")).text()).includes(TEST_HOOK);
	expect(await hooks(join(dir, "test"))).toBe(true);
	expect(await hooks(join(dir, "store"))).toBe(false);
	const dev = await build({ outdir: join(dir, "dev"), minify: false });
	expect(await hooks(dev.outdir)).toBe(false);
	// And the panel marks no relay for the tests any more.
	for (const name of await readdir(join(dir, "store", "sidepanel")))
		if (name.endsWith(".js"))
			expect(
				await Bun.file(join(dir, "store", "sidepanel", name)).text(),
			).not.toContain("dataset.relay");
	expect(
		storeProblems({}, ["manifest.json"], {
			"background.js": `globalThis.${TEST_HOOK}Button=1`,
		}),
	).toEqual(["test hooks in background.js"]);
}, 60_000);

test("the store zip lists the store build's files, without source maps", async () => {
	const { outdir, manifest } = await build({
		outdir: join(dir, "store-zip"),
		store: true,
	});
	const target = join(dir, storeZipName(String(manifest["version"])));
	expect(storeZipName("0.1.0")).toBe(
		"tab-mcp-browser-extension-0.1.0-store.zip",
	);
	await zipStoreBuild(outdir, target);
	const names = zipNames(new Uint8Array(await Bun.file(target).arrayBuffer()));
	expect(names).toContain("manifest.json");
	expect(names).toContain("background.js");
	expect(names).toContain("sidepanel/index.html");
	expect(names).toContain("signin.html");
	expect(names).toContain("LICENSES.txt");
	expect(names).toContain(MANAGED_SCHEMA);
	expect(names.filter((name) => name.endsWith(".map"))).toEqual([]);
	// The zipped manifest is the store build's: no key, no host access.
	// unzip (macOS and the CI runners have it) checks every entry's CRC.
	expect(Bun.spawnSync(["unzip", "-tq", target]).exitCode).toBe(0);
	const unzipped = Bun.spawnSync(["unzip", "-p", target, "manifest.json"]);
	expect(unzipped.exitCode).toBe(0);
	const zipped = JSON.parse(unzipped.stdout.toString()) as Record<
		string,
		unknown
	>;
	expect(zipped["key"]).toBeUndefined();
	expect(zipped["host_permissions"]).toBeUndefined();
	expect(zipped["version"]).toBe(manifest["version"]);
	// The same build packs to the same bytes (sourceDate, UTC times).
	const again = join(dir, "again.zip");
	await zipStoreBuild(outdir, again);
	expect(Bun.hash(await Bun.file(again).arrayBuffer())).toBe(
		Bun.hash(await Bun.file(target).arrayBuffer()),
	);
}, 60_000);

test("the zip's time is SOURCE_DATE_EPOCH, else the last commit's", async () => {
	expect(
		(await sourceDate({ SOURCE_DATE_EPOCH: "1700000000" })).toISOString(),
	).toBe("2023-11-14T22:13:20.000Z");
	const commit = await sourceDate({});
	expect(commit.getTime()).toBeGreaterThan(Date.UTC(2026, 0, 1));
});

test("a manifest that is not a JSON object is not packed", async () => {
	const broken = join(dir, "broken");
	await Bun.write(join(broken, "manifest.json"), "{ cut");
	await Bun.write(join(broken, "background.js"), "");
	await expect(zipStoreBuild(broken, join(dir, "broken.zip"))).rejects.toThrow(
		"not a store build: manifest.json is not a JSON object",
	);
	await Bun.write(join(broken, "manifest.json"), "[]");
	await expect(zipStoreBuild(broken, join(dir, "broken.zip"))).rejects.toThrow(
		"manifest.json is not a JSON object",
	);
});

test("a build with a key, host access or source maps is not packed for the store", async () => {
	expect(storeProblems({ key: "x" }, ["manifest.json"])).toEqual([
		"the manifest has a key",
	]);
	expect(
		storeProblems({ host_permissions: ["<all_urls>"] }, ["manifest.json"]),
	).toEqual(["the manifest has host_permissions"]);
	expect(storeProblems({}, ["manifest.json", "background.js.map"])).toEqual([
		"source map background.js.map",
	]);
	expect(storeProblems({}, ["background.js"])).toEqual(["no manifest.json"]);
	// The test build has host access and source maps: zipping it fails.
	const { outdir } = await build({ outdir: join(dir, "test-zip"), test: true });
	const target = join(dir, "refused.zip");
	await expect(zipStoreBuild(outdir, target)).rejects.toThrow(
		/not a store build: the manifest has host_permissions; source map.*; test hooks in background\.js/,
	);
	expect(await Bun.file(target).exists()).toBe(false);
}, 60_000);

test("the zip writer round-trips names and contents", async () => {
	const text = new TextEncoder().encode("a".repeat(1000));
	const zip = await writeZip([
		{ name: "a.txt", data: text },
		{ name: "dir/b.png", data: new Uint8Array([1, 2, 3]) },
	]);
	expect(zipNames(zip)).toEqual(["a.txt", "dir/b.png"]);
	await expect(
		writeZip([
			{ name: "a", data: text },
			{ name: "a", data: text },
		]),
	).rejects.toThrow("duplicate entry: a");
	const path = join(dir, "round.zip");
	await Bun.write(path, zip);
	const unzipped = Bun.spawnSync(["unzip", "-p", path, "a.txt"]);
	expect(unzipped.exitCode).toBe(0);
	expect(unzipped.stdout.toString()).toBe("a".repeat(1000));
	const png = Bun.spawnSync(["unzip", "-p", path, "dir/b.png"]);
	expect([...new Uint8Array(png.stdout)]).toEqual([1, 2, 3]);
});

test("--zip without --store is refused", () => {
	const run = Bun.spawnSync(
		[process.execPath, join(import.meta.dir, "../scripts/build.ts"), "--zip"],
		{ stderr: "pipe" },
	);
	expect(run.exitCode).toBe(2);
	expect(run.stderr.toString()).toContain("add --store");
});
