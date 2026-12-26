/**
 * The browser and system a User-Agent names, for the hint that tells one
 * connected AI app from another. Only words of these lists come out: never a
 * version or anything else of the header.
 */

/** The first that matches: the browsers that also say "Chrome" or "Safari" first. */
const BROWSERS: readonly (readonly [RegExp, string])[] = [
	[/\bEdg(?:e|A|iOS)?\//, "Edge"],
	[/\b(?:OPR|OPiOS|OPT)\//, "Opera"],
	[/\bSamsungBrowser\//, "Samsung Internet"],
	[/\bVivaldi\//, "Vivaldi"],
	[/\b(?:Firefox|FxiOS)\//, "Firefox"],
	[/\b(?:Chrome|CriOS)\//, "Chrome"],
	[/\bVersion\/.*\bSafari\//, "Safari"],
];

/** The first that matches: Android also says "Linux", iOS "like Mac OS X". */
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
	[/\bAndroid\b/, "Android"],
	[/\biPad\b/, "iPadOS"],
	[/\b(?:iPhone|iPod)\b/, "iOS"],
	[/\bWindows\b/, "Windows"],
	[/\bCrOS\b/, "ChromeOS"],
	[/\bMacintosh\b/, "macOS"],
	[/\bLinux\b/, "Linux"],
];

/** A window inside an app: it names the engine's browser, which it is not. */
const EMBEDDED = /\bElectron\/|; wv\)/;

const named = (list: typeof BROWSERS, userAgent: string) =>
	list.find(([pattern]) => pattern.test(userAgent))?.[1];

/**
 * "Firefox on macOS", or "Firefox" where the system is not known;
 * `undefined` for a browser that is not known.
 */
export function browserOf(userAgent: string | null): string | undefined {
	if (userAgent === null || EMBEDDED.test(userAgent)) return undefined;
	const browser = named(BROWSERS, userAgent);
	if (browser === undefined) return undefined;
	const system = named(SYSTEMS, userAgent);
	return system === undefined ? browser : `${browser} on ${system}`;
}
