/**
 * Sites browser control never works on (iteration 57, "Blocked sites"),
 * recognised by address and answered with why. A short list on purpose:
 * the sites where browser control would undo the extension's own
 * boundaries, not a guess at "dangerous" sites (decision 1). Checked for
 * the page in the tab at every call and for the page an action leads to.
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

/** Sign-in and settings paths on hosts that are otherwise fine. */
const SIGN_IN_PATHS: readonly (readonly [string, RegExp])[] = [
	["github.com", /^\/(login|session|sessions)(\/|$)|^\/settings(\/|$)/],
	["gitlab.com", /^\/oauth(\/|$)|^\/users\/sign_in/],
];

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

/**
 * Why browser control may not work on `url`, for the AI app; `undefined`
 * if it may.
 */
export function blockedReason(
	url: string,
	context: BlockedContext,
): string | undefined {
	const address = parse(url);
	if (!address || !mayList(url))
		return "Browser control works only on web pages (not the browser's own pages or add-on stores).";
	const host = address.hostname.toLowerCase();
	const relay = parse(context.relay);
	if (relay && address.origin === relay.origin)
		return "Browser control never works on the relay's own pages: its pairing page would let an AI app connect another AI app.";
	for (const appHost of context.appHosts) {
		// A host may carry a port ("chat.example:8443"); the name alone counts.
		const app = parse(`https://${appHost}`)?.hostname.toLowerCase() ?? "";
		if (app === "") continue;
		if (onDomain(host, app) || onDomain(host, registrableDomain(app)))
			return "Browser control never works on a connected AI app's own site: an AI app driving its own chat could answer its own questions.";
	}
	if (CONSOLES.some((console) => onDomain(host, console)))
		return "Browser control never works on an AI vendor's console: it makes API keys in the user's name.";
	if (SIGN_IN_HOSTS.some((h) => host === h))
		return "Browser control never works on sign-in and consent pages: an “Allow” there grants another app access in the user's name.";
	for (const [h, path] of SIGN_IN_PATHS)
		if (onDomain(host, h) && path.test(address.pathname))
			return "Browser control never works on sign-in and account settings pages: an “Allow” there grants another app access in the user's name.";
	// An OAuth authorisation on any host (best effort: Okta, Auth0 and
	// Keycloak drop these after their first redirect).
	const query = address.searchParams;
	if (
		query.has("client_id") &&
		(query.has("redirect_uri") || query.has("response_type"))
	)
		return "Browser control never works on sign-in and consent pages: an “Allow” there grants another app access in the user's name.";
	for (const [h, path] of VAULTS)
		if (
			onDomain(host, h) &&
			(path === undefined || path.test(address.pathname))
		)
			return "Browser control never works on a password manager's vault: every password is in one page.";
	return undefined;
}
