/**
 * Sites browser control never works on (iteration 57, "Blocked sites"),
 * recognised by address and answered with why. A short list on purpose:
 * the sites where browser control would undo the extension's own
 * boundaries, not a guess at "dangerous" sites (decision 1). Checked for
 * the page in the tab at every call and for the page an action leads to,
 * and by the page itself for the frames of its own site it reads into
 * (`blockedFrame`): it has no address but its own to go by, so this module
 * is the worker's and the page's.
 */

import { mayList } from "../tabs.ts";

export interface BlockedContext {
	/** The relay the extension uses (its address). */
	relay: string;
	/** The verified hosts of every connected AI app (`GrantView.host`). */
	appHosts: readonly string[];
}

/** Second-level labels under a country code that are sold as one (co.uk, com.au). */
const SECOND_LEVEL = new Set([
	"co",
	"com",
	"net",
	"org",
	"gov",
	"ac",
	"edu",
	"ne",
	"or",
]);

/**
 * The registrable domain of `host`, approximately: its last two labels, or
 * three under a country code's `co`, `com`, … (`example.co.uk`). An IP
 * address or a single label is itself.
 */
export function registrableDomain(host: string): string {
	const name = host.toLowerCase().replace(/\.$/, "");
	if (/^[\d.]+$/.test(name) || name.includes(":") || !name.includes("."))
		return name;
	const labels = name.split(".");
	const last = labels[labels.length - 1] ?? "";
	const second = labels[labels.length - 2] ?? "";
	const count = last.length === 2 && SECOND_LEVEL.has(second) ? 3 : 2;
	return labels.slice(-count).join(".");
}

const onDomain = (host: string, domain: string) =>
	host === domain || host.endsWith(`.${domain}`);

/** The AI vendors' consoles where API keys are made. */
const CONSOLES = [
	"console.anthropic.com",
	"platform.claude.com",
	"platform.openai.com",
	"aistudio.google.com",
];

/** Identity providers' sign-in and consent hosts. */
const SIGN_IN_HOSTS = [
	"accounts.google.com",
	"login.microsoftonline.com",
	"login.live.com",
	"account.live.com",
	"appleid.apple.com",
];

/** The end of a path segment's name: anything but a letter, digit, `_` or `-` (`/login.html`, `/login;x`, `/login/`). */
const END = String.raw`(?![\w-])`;

/**
 * Sign-in and settings paths on hosts that are otherwise fine, matched on
 * the path as the server reads it (`serverPath`): GitHub's sign-in, the
 * account's, an organization's and a repository's settings; GitLab's
 * sign-in, OAuth, the user's settings and profile, a group's and a
 * project's settings, General settings (`/edit`) and members. A project's
 * `/edit` is the last segment after its namespace, no `-` segment before
 * it (an issue's or wiki page's is under `/-/`).
 */
const SIGN_IN_PATHS: readonly (readonly [string, RegExp])[] = [
	[
		"github.com",
		new RegExp(
			[
				`^/(login|session|sessions|password_reset|settings)${END}`,
				`^/(organizations|enterprises)/[^/]+/settings${END}`,
				`^/[^/]+/[^/]+/settings${END}`,
			].join("|"),
		),
	],
	[
		"gitlab.com",
		new RegExp(
			[
				`^/(oauth|profile|admin)${END}`,
				`^/users/(sign_in|password|auth|unlock|confirmation)${END}`,
				`^/-/(profile|user_settings)${END}`,
				`/-/(settings|edit|project_members|group_members)${END}`,
				`^/(?:[^/-][^/]*/){2,}edit${END}`,
			].join("|"),
		),
	],
];

/**
 * A path as a server reads it, for the path rules: escapes of ASCII
 * characters decoded (again while any is left: `%2573` is `s`), `\` as `/`,
 * `.` and `..` segments resolved, empty segments (repeated and trailing
 * slashes) dropped, lower case. More addresses match than a server takes
 * as the page, never fewer.
 */
export function serverPath(pathname: string): string {
	let path = pathname;
	for (let round = 0; round < 5; round++) {
		const decoded = path.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) =>
			String.fromCharCode(Number.parseInt(hex, 16)),
		);
		if (decoded === path) break;
		path = decoded;
	}
	const segments: string[] = [];
	for (const segment of path.replace(/\\/g, "/").split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") segments.pop();
		else segments.push(segment);
	}
	return `/${segments.join("/")}`.toLowerCase();
}

/** Password manager vaults: host, and a path where only part of the site is the vault. */
const VAULTS: readonly (readonly [string, RegExp | undefined])[] = [
	["vault.bitwarden.com", undefined],
	["vault.bitwarden.eu", undefined],
	["1password.com", undefined],
	["1password.eu", undefined],
	["1password.ca", undefined],
	["lastpass.com", /^\/vault/],
	["keepersecurity.com", /^\/vault/],
	["app.dashlane.com", undefined],
	["pass.proton.me", undefined],
];

const parse = (url: string): URL | undefined => {
	try {
		return new URL(url);
	} catch {
		return undefined;
	}
};

/** What kind of blocked site `url` is (`blockedKind`). */
export type BlockedKind =
	| { kind: "page" }
	| { kind: "relay" }
	/** A connected AI app's site: the app's host as its grant has it. */
	| { kind: "app"; host: string }
	| { kind: "console" }
	/** `settings`: a sign-in host's account settings pages. */
	| { kind: "sign-in"; settings?: true }
	| { kind: "vault" };

/** Which kind of blocked site `url` is; `undefined` if browser control may work there. */
export function blockedKind(
	url: string,
	context: BlockedContext,
): BlockedKind | undefined {
	const address = parse(url);
	if (!address || !mayList(url)) return { kind: "page" };
	// "github.com." is github.com.
	const host = address.hostname.toLowerCase().replace(/\.$/, "");
	const path = serverPath(address.pathname);
	const relay = parse(context.relay);
	if (relay && address.origin === relay.origin) return { kind: "relay" };
	for (const appHost of context.appHosts) {
		// A host may carry a port ("chat.example:8443"); the name alone counts.
		const app = parse(`https://${appHost}`)?.hostname.toLowerCase() ?? "";
		if (app === "") continue;
		if (onDomain(host, app) || onDomain(host, registrableDomain(app)))
			return { kind: "app", host: appHost };
	}
	if (CONSOLES.some((console) => onDomain(host, console)))
		return { kind: "console" };
	if (SIGN_IN_HOSTS.some((h) => host === h)) return { kind: "sign-in" };
	for (const [h, rule] of SIGN_IN_PATHS)
		if (onDomain(host, h) && rule.test(path))
			return { kind: "sign-in", settings: true };
	// An OAuth authorisation on any host (best effort: Okta, Auth0 and
	// Keycloak drop these after their first redirect).
	const query = address.searchParams;
	if (
		query.has("client_id") &&
		(query.has("redirect_uri") || query.has("response_type"))
	)
		return { kind: "sign-in" };
	for (const [h, rule] of VAULTS)
		if (onDomain(host, h) && (rule === undefined || rule.test(path)))
			return { kind: "vault" };
	return undefined;
}

/**
 * Why browser control may not work on `url`, for the AI app; `undefined`
 * if it may.
 */
export function blockedReason(
	url: string,
	context: BlockedContext,
): string | undefined {
	const blocked = blockedKind(url, context);
	switch (blocked?.kind) {
		case undefined:
			return undefined;
		case "page":
			return "Browser control works only on web pages (not the browser's own pages or add-on stores).";
		case "relay":
			return "Browser control never works on the relay's own pages: its pairing page would let an AI app connect another AI app.";
		case "app":
			return "Browser control never works on a connected AI app's own site: an AI app driving its own chat could answer its own questions.";
		case "console":
			return "Browser control never works on an AI vendor's console: it makes API keys in the user's name.";
		case "sign-in":
			return blocked.settings
				? "Browser control never works on sign-in and account settings pages: an “Allow” there grants another app access in the user's name."
				: "Browser control never works on sign-in and consent pages: an “Allow” there grants another app access in the user's name.";
		case "vault":
			return "Browser control never works on a password manager's vault: every password is in one page.";
	}
}

/**
 * Why browser control may not work in a frame of the page's own site whose
 * document is at `url`, for the AI app; `undefined` if it may. The worker
 * checked the page's address, and with it the host: the relay and the
 * connected AI apps' sites, which only it knows, are blocked for the page
 * already. What a frame can add is its own path and query (an account's
 * settings, an OAuth consent, a vault). `about:blank`, `srcdoc` and `blob:`
 * have no site of their own: they are judged as the page around them.
 */
export function blockedFrame(url: string): string | undefined {
	return /^https?:/i.test(url)
		? blockedReason(url, { relay: "", appHosts: [] })
		: undefined;
}
