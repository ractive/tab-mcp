/**
 * Builds the unpacked extension into `dist/` (or `--outdir`), after
 * Overmark's `scripts/build.ts`.
 *
 *   bun scripts/build.ts          development build with the store's public
 *                                 key, so it has the Chrome Web Store id
 *   bun scripts/build.ts --firefox [--all-sites]
 *                                 the Firefox build into `dist-firefox/`;
 *                                 `--all-sites` grants host access at install
 *                                 (`scripts/firefox-dev.ts`)
 *   bun scripts/build.ts --test   no key, host access to every http(s) site
 *                                 at install (end-to-end tests: no click on
 *                                 the icon), and the hooks the tests answer
 *                                 notifications with (only this build)
 *   bun scripts/build.ts --store  no key and no source maps, for the Chrome
 *                                 Web Store, into `dist-store/` (so it does
 *                                 not replace a development build in `dist/`)
 *   bun scripts/build.ts --firefox --store [--zip]
 *                                 the Firefox store package for
 *                                 addons.mozilla.org into `dist-firefox-store/`,
 *                                 without source maps; `--zip` packs
 *                                 tab-mcp-browser-extension-firefox-<version>-store.zip
 *   bun scripts/build.ts --store --zip
 *                                 also packs tab-mcp-browser-extension-<version>-store.zip
 *                                 (`--zip` only with `--store`: a zip of the
 *                                 development build would carry the key)
 *
 * The key is the Chrome Web Store item's public key, `manifest-key.txt`
 * (DEC-187): public, since the store ships it in every copy, so it is in the
 * repository and every development build has the store's id,
 * `jjhddplkjikmbpcobcnfebnglgjomfgh`, the one the hosted relay allows. Such a
 * build and the store's cannot be installed in the same Chrome profile.
 */

import { readdir, rm } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { SIGN_IN_DATA } from "../src/browser.ts";
import { CONTROL_SCRIPT } from "../src/control/protocol.ts";
import { PAIRING_SCRIPT } from "../src/fill.ts";
import { CONTENT_SCRIPT, WEBMCP_MAIN_SCRIPT } from "../src/messages.ts";
import { SIGN_IN_PAGE } from "../src/protocol.ts";
import { ALL_SITES_ORIGINS, SITE_MATCHES } from "../src/tabs.ts";
import { ICON_SIZES } from "./icons.ts";
import { writeZip, zipNames } from "./zip.ts";

const ROOT = join(import.meta.dir, "..");
const REPOSITORY = join(ROOT, "../..");

export interface BuildOptions {
	outdir?: string;
	/**
	 * The Firefox build (iteration 44, a spike): a sidebar for the side
	 * panel, an event page for the service worker, the content script at
	 * `document_start` with WebMCP of its own for the page; into
	 * `dist-firefox/`. No key: Firefox ids come from `browser_specific_settings`.
	 */
	firefox?: boolean;
	/** No key, for the Chrome Web Store. */
	store?: boolean;
	/** No key, host access to every http(s) site granted at install. */
	test?: boolean;
	/**
	 * The Firefox build with host access to every http(s) site granted at
	 * install, without the test hooks (`scripts/firefox-dev.ts`): a temporary
	 * add-on loses the user's grant whenever it goes.
	 */
	allSites?: boolean;
	minify?: boolean;
}

export interface BuildResult {
	outdir: string;
	manifest: Record<string, unknown>;
	/** The id the key gives; `undefined` without a key. */
	id: string | undefined;
}

/** The extension id Chrome derives from a public key (base64 DER). */
export function extensionId(base64Key: string): string {
	const der = Buffer.from(base64Key, "base64");
	const hex = new Bun.CryptoHasher("sha256").update(der).digest("hex");
	return [...hex.slice(0, 32)]
		.map((c) => String.fromCharCode(97 + Number.parseInt(c, 16)))
		.join("");
}

/** The Chrome Web Store item's public key (base64 DER), DEC-187. */
export const KEY_FILE = join(ROOT, "manifest-key.txt");

/** The id the store gave the tab-mcp browser extension: the one `KEY_FILE` gives. */
export const STORE_ID = "jjhddplkjikmbpcobcnfebnglgjomfgh";

/** The store's public key, for the development build. */
export async function readKey(): Promise<string> {
	return (await Bun.file(KEY_FILE).text()).trim();
}

/** The licences of all that a build contains, in the build. */
export const NOTICES_FILE = "LICENSES.txt";

const CLIENT = "packages/tab-mcp-client";

/** Where each bundled package's licence is, from the repository's root. */
const LICENCES: Readonly<Record<string, string>> = {
	"@cfworker/json-schema": `${CLIENT}/THIRD-PARTY-NOTICES.txt`,
	"dom-accessibility-api": "packages/tab-mcp-extension/THIRD-PARTY-NOTICES.txt",
};

/** The licence in a notice file; one without an MIT text stops the build. */
export function mitText(name: string, file: string): string {
	const start = file.indexOf("MIT License");
	if (start < 0) throw new Error(`no MIT licence text for ${name}`);
	return file.slice(start);
}

/** tab-mcp's licence and those of `packages`; a package without one stops the build. */
export async function notices(packages: Iterable<string>): Promise<string> {
	const text = (path: string) => Bun.file(join(REPOSITORY, path)).text();
	const parts = [
		`tab-mcp browser extension (with @ractive-ch/tab-mcp-client)\n\n${await text("LICENSE")}\n${await text("AI_NOTICE")}`,
	];
	for (const name of [...packages].sort()) {
		const path = LICENCES[name];
		if (path === undefined)
			throw new Error(`no licence known for the bundled package ${name}`);
		parts.push(`${name}\n\n${mitText(name, await text(path))}`);
	}
	return parts.join(`\n${"-".repeat(78)}\n\n`);
}

/**
 * The sign-in page, reachable from the web (DEC-233): the relay's last
 * redirect of a sign-in's tab goes to it. Chrome checks the navigation's
 * initiator against `matches` (the provider's page after the user's click
 * there, the relay's for its Cancel), Firefox also the address that
 * redirects (the relay's), so both the providers' origins (any, a relay
 * offers what it likes, behind them perhaps a company's own sign-in) and
 * the relay's (any the user sets) must match: every https origin, and the
 * loopback hosts a relay may use over plain http (`relay.ts`). No other
 * http site, no `file:` page. The page alone, at its static address (no
 * `use_dynamic_url`: the relay checks it against the extension's origin);
 * it takes nothing from a page that is not the tab of a sign-in under way.
 */
const SIGN_IN_RESOURCES = [
	{
		resources: [SIGN_IN_PAGE],
		matches: [
			"https://*/*",
			"http://localhost/*",
			"http://127.0.0.1/*",
			"http://[::1]/*",
		],
	},
];

/**
 * The schema of the extension's managed storage (DEC-238): its one setting,
 * `relay`, the relay address an organization sets by policy. Chrome and
 * Edge read the policy only for keys the schema has; at the build's root.
 */
export const MANAGED_SCHEMA = "managed-schema.json";

export function createManifest(
	version: string,
	options: { key?: string; test?: boolean },
): Record<string, unknown> {
	const icons = Object.fromEntries(
		ICON_SIZES.map((s) => [String(s), `icons/icon-${s}.png`]),
	);
	return {
		manifest_version: 3,
		name: "tab-mcp browser extension",
		version,
		description:
			"Lets AI apps outside the browser use your tabs: call a page's WebMCP tools, open pages, and read, click and type where you allow it.",
		minimum_chrome_version: "116",
		icons,
		action: { default_title: "tab-mcp browser extension", default_icon: icons },
		background: { service_worker: "background.js", type: "module" },
		side_panel: { default_path: "sidepanel/index.html" },
		permissions: [
			"activeTab",
			"alarms",
			"notifications",
			"scripting",
			"sidePanel",
			// `storage.session`: the pinned tab, for one browser session
			// (DEC-230); `storage.managed`, read only: the relay address an
			// organization set (DEC-238). Nothing goes into `storage.local` or
			// `sync`.
			"storage",
		],
		storage: { managed_schema: MANAGED_SCHEMA },
		// Asked for from a click in the panel, none at install: the sites
		// browser control is on for, and access to all sites as
		// `<all_urls>`, which pictures need (DEC-244); `http://*/*` with
		// `https://*/*` too, the grant of versions before it. The extension
		// acts on http(s) pages only, the ones "allowed" and the navigation
		// rules know (ES 9), not `file:` pages, whatever it holds.
		optional_host_permissions: ALL_SITES_ORIGINS,
		// The test build: access to all sites as the button gives it, as
		// headless Chrome cannot answer its prompt.
		...(options.test ? { host_permissions: ALL_SITES_ORIGINS } : {}),
		web_accessible_resources: SIGN_IN_RESOURCES,
		// Incognito tabs are not offered to the AI app, even where the user
		// allows the extension there.
		incognito: "not_allowed",
		...(options.key ? { key: options.key } : {}),
	};
}

/** The Firefox build's add-on id (`browser_specific_settings.gecko.id`). */
export const FIREFOX_ID = "tab-mcp@ractive.ch";

/**
 * The Firefox build's manifest (iteration 44): Manifest V3 as Firefox has it.
 * The background is an event page (`background.scripts`; Firefox has no
 * extension service workers), the side panel a sidebar (`sidebar_action`),
 * no `sidePanel` permission. Host access in Manifest V3 is asked for at
 * install since Firefox 127.
 */
export function createFirefoxManifest(
	version: string,
	options: { test?: boolean; allSites?: boolean },
): Record<string, unknown> {
	const icons = Object.fromEntries(
		ICON_SIZES.map((s) => [String(s), `icons/icon-${s}.png`]),
	);
	return {
		manifest_version: 3,
		name: "tab-mcp browser extension",
		version,
		description:
			"Gives pages the WebMCP Firefox lacks. Lets AI apps outside the browser call a page's tools, open pages, and read, click and type in them where you allow it.",
		browser_specific_settings: {
			gecko: {
				id: FIREFOX_ID,
				// data_collection_permissions needs Firefox 140 (web-ext lint
				// warns below it); 140 is also the current ESR.
				strict_min_version: "140.0",
				// Required for new add-ons on addons.mozilla.org since 2025-11:
				// the page's tools, their inputs and results go to the AI app.
				// Optional: what a sign-in at the relay sends, asked for when
				// the user starts one (`SIGN_IN_DATA`).
				data_collection_permissions: {
					required: ["websiteContent", "websiteActivity"],
					optional: [...SIGN_IN_DATA],
				},
			},
		},
		icons,
		action: { default_title: "tab-mcp browser extension", default_icon: icons },
		background: { scripts: ["background.js"], type: "module" },
		sidebar_action: {
			default_title: "tab-mcp browser extension",
			default_panel: "sidepanel/index.html",
			default_icon: icons,
			open_at_install: false,
		},
		// `storage` for `storage.session`: the pinned tab (DEC-230); and
		// `storage.managed`, read only: the relay address an organization set
		// by enterprise policy (`3rdparty`, DEC-238).
		permissions: [
			"activeTab",
			"alarms",
			"notifications",
			"scripting",
			"storage",
		],
		// No `storage.managed_schema`: Firefox takes the policy without a
		// schema (its `3rdparty` policy) and warns about the key when it
		// loads the extension (Firefox bug 1771731).
		// As in Chrome (DEC-244).
		optional_host_permissions: ALL_SITES_ORIGINS,
		web_accessible_resources: SIGN_IN_RESOURCES,
		// The test build: the old grant (`http://*/*` with `https://*/*`)
		// at install, so a test asks for `<all_urls>` through the panel and
		// Firefox's own prompt; `--all-sites`: what the button gives now.
		...(options.allSites
			? { host_permissions: ALL_SITES_ORIGINS }
			: options.test
				? { host_permissions: SITE_MATCHES }
				: {}),
		incognito: "not_allowed",
		// Chrome's default for Manifest V3. Firefox's adds
		// `upgrade-insecure-requests`, which turns a relay on the loopback
		// (ws://127.0.0.1, which the library allows) into wss: and fails.
		content_security_policy: {
			extension_pages: "script-src 'self'; object-src 'self'",
		},
	};
}

/** How every entry point is bundled. */
interface BundleOptions {
	minify: boolean;
	sourcemap: "none" | "linked";
	/** The test build: its hooks for the DevTools Protocol are in. */
	test: boolean;
	/** The Firefox build. */
	firefox: boolean;
}

/** Bundle one entry point; returns the npm packages it contains. */
async function bundle(
	entrypoint: string,
	outdir: string,
	format: "esm" | "iife",
	options: BundleOptions,
	naming?: string,
): Promise<string[]> {
	const result = await Bun.build({
		entrypoints: [join(ROOT, entrypoint)],
		outdir,
		target: "browser",
		format,
		...(naming ? { naming } : {}),
		minify: options.minify,
		splitting: format === "esm" && entrypoint.endsWith(".html"),
		sourcemap: options.sourcemap,
		metafile: true,
		// The test hooks are code only in the test build (ES 7).
		define: {
			TAB_MCP_TEST: String(options.test),
			TAB_MCP_FIREFOX: String(options.firefox),
		},
	});
	if (!result.success)
		throw new AggregateError(result.logs, `build of ${entrypoint} failed`);
	return Object.keys(result.metafile?.inputs ?? {}).flatMap(
		// The last `node_modules/`: Bun's isolated installs nest them in `.bun/`.
		(path) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1] ?? [],
	);
}

/**
 * Refuse to empty a directory that is not a build: the repository, one of its
 * parents, or a folder with other files in it and no `manifest.json`.
 */
export async function checkOutdir(outdir: string): Promise<void> {
	const target = resolve(outdir);
	if (`${ROOT}${sep}`.startsWith(`${target}${sep}`))
		throw new Error(`refusing to empty ${target}: it holds the package`);
	let names: string[];
	try {
		names = await readdir(target);
	} catch (error) {
		if ((error as { code?: string }).code === "ENOENT") return;
		throw new Error(`refusing to use ${target}: ${String(error)}`);
	}
	if (names.length > 0 && !names.includes("manifest.json"))
		throw new Error(
			`refusing to empty ${target}: not empty and not a build (no manifest.json)`,
		);
}

export async function build(options: BuildOptions = {}): Promise<BuildResult> {
	if (options.firefox && options.store && options.allSites)
		throw new Error("--all-sites is for development, not the store package");
	if (options.allSites && !options.firefox)
		throw new Error("--all-sites is for the Firefox build");
	const outdir = resolve(
		options.outdir ??
			join(
				ROOT,
				options.firefox
					? options.store
						? "dist-firefox-store"
						: "dist-firefox"
					: options.store
						? "dist-store"
						: "dist",
			),
	);
	await checkOutdir(outdir);
	const minify = options.minify ?? true;
	// The store package carries no source maps (iteration 23).
	const sourcemap = options.store ? "none" : "linked";
	const pkg = (await Bun.file(join(ROOT, "package.json")).json()) as {
		version: string;
	};
	await rm(outdir, { recursive: true, force: true });
	const how: BundleOptions = {
		minify,
		sourcemap,
		test: options.test === true,
		firefox: options.firefox === true,
	};
	const packages = new Set([
		...(await bundle("src/background.ts", outdir, "esm", how)),
		...(await bundle("src/content.ts", outdir, "iife", how, CONTENT_SCRIPT)),
		// Browser control, put into a page only when a call needs it (iteration 57).
		...(await bundle("src/control.ts", outdir, "iife", how, CONTROL_SCRIPT)),
		// The relay's pairing page, registered for it alone (DEC-203).
		...(await bundle(
			"src/pairing-page.ts",
			outdir,
			"iife",
			how,
			PAIRING_SCRIPT,
		)),
		// Chrome's page-world polyfill; Firefox's lives in the content script.
		...(how.firefox
			? []
			: await bundle(
					"src/chrome/webmcp-main.ts",
					outdir,
					"iife",
					how,
					WEBMCP_MAIN_SCRIPT,
				)),
		...(await bundle(
			"src/sidepanel/index.html",
			join(outdir, "sidepanel"),
			"esm",
			how,
		)),
		// The page the relay sends a sign-in's tab back to (DEC-233).
		...(await bundle(`src/${SIGN_IN_PAGE}`, outdir, "esm", how)),
	]);
	await Bun.write(join(outdir, NOTICES_FILE), await notices(packages));
	// The managed storage's schema, for Chrome and Edge only (DEC-238).
	if (!options.firefox)
		await Bun.write(
			join(outdir, MANAGED_SCHEMA),
			Bun.file(join(ROOT, "src", MANAGED_SCHEMA)),
		);
	for (const size of ICON_SIZES) {
		const name = `icon-${size}.png`;
		await Bun.write(
			join(outdir, "icons", name),
			Bun.file(join(ROOT, "assets/icons", name)),
		);
	}
	const key =
		options.store || options.test || options.firefox
			? undefined
			: await readKey();
	const manifest = options.firefox
		? createFirefoxManifest(pkg.version, {
				...(options.test ? { test: true } : {}),
				...(options.allSites ? { allSites: true } : {}),
			})
		: createManifest(pkg.version, {
				...(key ? { key } : {}),
				...(options.test ? { test: true } : {}),
			});
	await Bun.write(
		join(outdir, "manifest.json"),
		`${JSON.stringify(manifest, null, "\t")}\n`,
	);
	return { outdir, manifest, id: key ? extensionId(key) : undefined };
}

/** The store package's file name for `version` (the Firefox build's for addons.mozilla.org). */
export function storeZipName(version: string, firefox = false): string {
	return `tab-mcp-browser-extension-${firefox ? "firefox-" : ""}${version}-store.zip`;
}

/** What only the test build's scripts contain: its hooks for the DevTools Protocol. */
export const TEST_HOOK = "tabMcpNotification";

/**
 * What the Chrome Web Store must not get: a `key` (the store gives the item
 * its own), host access granted at install, source maps, or the test build's
 * hooks in a script (`scripts`: the text of each script by its name).
 * Returns the problems; none means the package may go to the store.
 */
export function storeProblems(
	manifest: Record<string, unknown>,
	names: readonly string[],
	scripts: Readonly<Record<string, string>> = {},
): string[] {
	const problems: string[] = [];
	if ("key" in manifest) problems.push("the manifest has a key");
	if ("host_permissions" in manifest)
		problems.push("the manifest has host_permissions");
	for (const name of names.filter((n) => n.endsWith(".map")))
		problems.push(`source map ${name}`);
	if (!names.includes("manifest.json")) problems.push("no manifest.json");
	for (const [name, text] of Object.entries(scripts))
		if (text.includes(TEST_HOOK)) problems.push(`test hooks in ${name}`);
	return problems;
}

async function filesOf(dir: string): Promise<string[]> {
	const entries = await readdir(dir, { recursive: true, withFileTypes: true });
	return entries
		.filter((e) => e.isFile())
		.map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join("/"))
		.sort();
}

/**
 * The time a reproducible zip carries: `SOURCE_DATE_EPOCH` (seconds), else
 * the time of the repository's last commit, else 1980-01-01. The same commit
 * then gives the same zip, byte for byte, so a release's zip can be rebuilt
 * and compared with the hash its workflow prints.
 */
export async function sourceDate(
	env: Record<string, string | undefined> = process.env,
): Promise<Date> {
	const epoch = env["SOURCE_DATE_EPOCH"];
	if (epoch !== undefined && /^\d+$/.test(epoch))
		return new Date(Number(epoch) * 1000);
	const git = Bun.spawnSync(["git", "log", "-1", "--format=%ct"], {
		cwd: REPOSITORY,
		stderr: "ignore",
	});
	const seconds = git.stdout.toString().trim();
	if (git.exitCode === 0 && /^\d+$/.test(seconds))
		return new Date(Number(seconds) * 1000);
	return new Date(Date.UTC(1980, 0, 1));
}

/**
 * Pack a store build into `target`. A build that fails `storeProblems`, or
 * a zip that does not list the build's files, stops it.
 */
export async function zipStoreBuild(
	outdir: string,
	target: string,
): Promise<string[]> {
	const names = await filesOf(outdir);
	const before: string[] = [];
	let manifest: Record<string, unknown> = {};
	if (names.includes("manifest.json")) {
		const parsed: unknown = await Bun.file(join(outdir, "manifest.json"))
			.json()
			.catch(() => undefined);
		if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed))
			manifest = parsed as Record<string, unknown>;
		else before.push("manifest.json is not a JSON object");
	}
	const scripts: Record<string, string> = {};
	for (const name of names.filter((n) => n.endsWith(".js")))
		scripts[name] = await Bun.file(join(outdir, name)).text();
	before.push(...storeProblems(manifest, names, scripts));
	if (before.length > 0)
		throw new Error(`not a store build: ${before.join("; ")}`);
	const entries = [];
	for (const name of names)
		entries.push({
			name,
			data: new Uint8Array(await Bun.file(join(outdir, name)).arrayBuffer()),
		});
	const zip = await writeZip(entries, { date: await sourceDate() });
	const packed = zipNames(zip);
	if (packed.join("\n") !== names.join("\n"))
		throw new Error("the zip does not list the build's files");
	await Bun.write(target, zip);
	return packed;
}

if (import.meta.main) {
	const { values } = parseArgs({
		options: {
			store: { type: "boolean" },
			test: { type: "boolean" },
			firefox: { type: "boolean" },
			"all-sites": { type: "boolean" },
			zip: { type: "boolean" },
			outdir: { type: "string" },
		},
	});
	if (values.zip && !values.store) {
		console.error("--zip packs only the store build: add --store");
		process.exit(2);
	}
	const result = await build({
		...(values.outdir ? { outdir: values.outdir } : {}),
		...(values.store ? { store: true } : {}),
		...(values.test ? { test: true } : {}),
		...(values.firefox ? { firefox: true } : {}),
		...(values["all-sites"] ? { allSites: true } : {}),
	});
	const where = relative(process.cwd(), result.outdir) || ".";
	console.log(
		result.id
			? `Built ${where} (extension ID ${result.id})`
			: values.firefox
				? `Built ${where} for Firefox (add-on id ${FIREFOX_ID})`
				: `Built ${where} (no key)`,
	);
	if (values.zip) {
		const target = join(
			ROOT,
			storeZipName(String(result.manifest["version"]), values.firefox === true),
		);
		await zipStoreBuild(result.outdir, target);
		console.log(`Packed ${relative(process.cwd(), target)}`);
	}
}
