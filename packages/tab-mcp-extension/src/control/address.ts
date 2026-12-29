/**
 * Browser control's rules that read an address only (finding 14 of
 * iteration 59): no DOM, so the worker and the page's risk check share
 * them without the worker pulling in the outline. What an element's words
 * say about an address (`addressMatches`) stays in `words.ts`, beside the
 * word lists it reads; that module has no DOM either.
 */

/** `href` resolved against `base`; undefined where it is not an address. */
export function parseAddress(href: string, base?: string): URL | undefined {
	try {
		return new URL(href, base);
	} catch {
		return undefined;
	}
}

/**
 * The origin of `url` as the URL standard serialises it, "null" for one
 * that has none or does not parse: what browser control compares (the
 * site a call checked, the site a run is for).
 */
export function originOf(url: string): string {
	return parseAddress(url)?.origin ?? "null";
}

/**
 * The origin of `url` as an answer names it ("Page content of …"): the
 * address itself where it does not parse, so the reader still sees whose
 * text it is.
 */
export function shownOrigin(url: string): string {
	return parseAddress(url)?.origin ?? url;
}

/** An address without its fragment, which changes no check of the worker's (the checkout rule reads it in the page, at each step). */
export const withoutHash = (href: string): string => href.split("#")[0] ?? "";

/**
 * Where a link's `href` goes (resolved against `base`, its document's base
 * address, from the page at `page`): an http(s) address that is not this
 * document with another fragment.
 */
export function linkAddress(
	href: string,
	base: string,
	page: string,
): URL | undefined {
	// Resolved first, as the browser does: under a `<base>`, "#top" is another page.
	const url = parseAddress(href, base);
	if (!url || (url.protocol !== "http:" && url.protocol !== "https:"))
		return undefined;
	const here = parseAddress(page, page);
	const sameDocument =
		here !== undefined && withoutHash(url.href) === withoutHash(here.href);
	if (sameDocument && (url.hash !== "" || href.trim().startsWith("#")))
		return undefined;
	return url;
}

/** A new language: every list words.ts names. */
const CHECKOUT_WORDS = new Set([
	"cart",
	"checkout",
	"payment",
	"pay",
	"billing",
	"order",
	"kasse",
	"warenkorb",
	"panier",
	"carrello",
]);

/**
 * The route a single-page app keeps in the address's fragment, as a path;
 * "" where the fragment is none. A route starts with a slash (`#/checkout`)
 * or is a hashbang (`#!/cart`, `#!cart`): what routers write. Anything else
 * is an anchor, the id of an element in the page (`#payment-methods` in an
 * article, `#tag/Orders` in an API's reference), a text to scroll to
 * (`#:~:text=`) or a page's own state (`#tab=billing`). A router without
 * the slash (`#checkout`) reads the same as an anchor and is not told
 * apart. The route's own query and fragment are not its path.
 */
export function hashRoute(hash: string): string {
	const route = /^#(?:!\/?|\/)([^?#]*)/.exec(hash)?.[1];
	return route === undefined ? "" : `/${route}`;
}

/** Rule 4: the page's address says checkout or account settings, in its path or in the route in its fragment. */
export function checkoutPage(page: string): boolean {
	const url = parseAddress(page, page);
	return (
		url !== undefined &&
		(checkoutPath(url.pathname) || checkoutPath(hashRoute(url.hash)))
	);
}

function checkoutPath(pathname: string): boolean {
	const path = pathname.toLowerCase();
	if (path.includes("account/delete") || path.includes("settings/security"))
		return true;
	return path
		.split(/[/\-_.]+/)
		.some(
			(segment) =>
				CHECKOUT_WORDS.has(segment) ||
				(segment.endsWith("s") && CHECKOUT_WORDS.has(segment.slice(0, -1))),
		);
}

const DOWNLOADS =
	/\.(exe|dmg|pkg|msi|zip|apk|deb|rpm|appimage|iso|bat|cmd|scr|jar|7z|rar|tar|gz|xz)$/i;

/** Whether an address's path ends as a file to download does (an installer, an archive). */
export const downloadPath = (pathname: string): boolean =>
	DOWNLOADS.test(pathname);
