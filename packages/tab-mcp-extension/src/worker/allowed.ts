/**
 * What the user chose for a site's page tools, kept in the worker's
 * IndexedDB by exact origin (DEC-245):
 *
 * - The tools left out: in the side panel a tool's "Offer" switch, off. Such
 *   a tool is not offered to AI apps. By the page's tool name, so another
 *   site's tool of the same name is still offered.
 * - The sites all of whose tools run without asking, consequential ones and
 *   those the site offers later too: "Always allow all tools on <host>"
 *   (DEC-237).
 *
 * Before DEC-245 a tool's switch was "Always allow" (`allowedTools`): it let
 * a tool that is not read-only run without asking. Only consequential tools
 * ask now, and those never on their own, so that list is dropped, not
 * carried over.
 */

import type { Kv } from "./kv.ts";

const KEY = "leftOutTools";
/** DEC-184's "Always allow" by tool, dropped (DEC-245). */
const OLD_KEY = "allowedTools";

/** Origin → the page's tool names left out there. */
export type LeftOutTools = Record<string, string[]>;

export async function loadLeftOut(kv: Kv): Promise<LeftOutTools> {
	const [stored, old] = await Promise.all([kv.get(KEY), kv.get(OLD_KEY)]);
	if (old !== undefined) await kv.remove(OLD_KEY);
	return typeof stored === "object" && stored !== null
		? (stored as LeftOutTools)
		: {};
}

/**
 * Whether tools of `origin` may be chosen for at all: only an http(s) origin
 * names one site. Every opaque origin (a sandboxed frame, a data: page) is
 * "null", and a choice there would hold for all of them.
 */
export function allowable(origin: string): boolean {
	try {
		const url = new URL(origin);
		return (
			(url.protocol === "https:" || url.protocol === "http:") &&
			url.origin === origin
		);
	} catch {
		return false;
	}
}

export function isLeftOut(
	leftOut: LeftOutTools,
	origin: string,
	name: string,
): boolean {
	return allowable(origin) && leftOut[origin]?.includes(name) === true;
}

/**
 * Leave `name` out on `origin` (`out`), or offer it again; returns the new
 * state. An origin that cannot be chosen for (see `allowable`) changes
 * nothing.
 */
export async function setLeftOut(
	kv: Kv,
	origin: string,
	name: string,
	out: boolean,
): Promise<LeftOutTools> {
	const leftOut = await loadLeftOut(kv);
	if (!allowable(origin)) return leftOut;
	const names = new Set(leftOut[origin] ?? []);
	if (out) names.add(name);
	else names.delete(name);
	if (names.size > 0) leftOut[origin] = [...names].sort();
	else delete leftOut[origin];
	await kv.set({ [KEY]: leftOut });
	return leftOut;
}

const SITES_KEY = "allowedSites";

/**
 * The sites all of whose page tools run without asking, also the
 * consequential ones and the tools the site offers later: in the side panel
 * "Always allow all tools on <host>", on (DEC-237, DEC-245). By exact origin.
 */
export type AllowedSites = readonly string[];

export async function loadAllowedSites(kv: Kv): Promise<AllowedSites> {
	const stored = await kv.get(SITES_KEY);
	return Array.isArray(stored)
		? stored.filter((s): s is string => typeof s === "string")
		: [];
}

export function isSiteAllowed(sites: AllowedSites, origin: string): boolean {
	return allowable(origin) && sites.includes(origin);
}

/**
 * Allow or stop allowing every tool of `origin`; returns the new state. An
 * origin that cannot be allowed (see `allowable`) changes nothing.
 */
export async function setAllowedSite(
	kv: Kv,
	origin: string,
	on: boolean,
): Promise<AllowedSites> {
	const sites = await loadAllowedSites(kv);
	if (!allowable(origin)) return sites;
	const next = new Set(sites);
	if (on) next.add(origin);
	else next.delete(origin);
	const list = [...next].sort();
	await kv.set({ [SITES_KEY]: list });
	return list;
}
