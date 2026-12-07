/**
 * The page tools the user allowed to run without asking, per site: in the
 * side panel a tool's "Always allow" switch, on. Kept in the
 * worker's IndexedDB by exact origin and the page's tool name, so another
 * site's tool of the same name still asks.
 */

import type { Kv } from "./kv.ts";

const KEY = "allowedTools";

/** Origin → the page's tool names allowed there. */
export type AllowedTools = Record<string, string[]>;

export async function loadAllowed(kv: Kv): Promise<AllowedTools> {
	const stored = await kv.get(KEY);
	return typeof stored === "object" && stored !== null
		? (stored as AllowedTools)
		: {};
}

/**
 * Whether tools of `origin` may be allowed at all: only an http(s) origin
 * names one site. Every opaque origin (a sandboxed frame, a data: page) is
 * "null", and allowing a tool there would allow it on all of them.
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

export function isAllowed(
	allowed: AllowedTools,
	origin: string,
	name: string,
): boolean {
	return allowable(origin) && allowed[origin]?.includes(name) === true;
}

/**
 * Allow or stop allowing `name` on `origin`; returns the new state. An
 * origin that cannot be allowed (see `allowable`) changes nothing.
 */
export function setAllowed(
	kv: Kv,
	origin: string,
	name: string,
	on: boolean,
): Promise<AllowedTools> {
	return setAllowedMany(kv, origin, [name], on);
}

/** Allow or stop allowing all of `toolNames` on `origin`, in one write. */
export async function setAllowedMany(
	kv: Kv,
	origin: string,
	toolNames: readonly string[],
	on: boolean,
): Promise<AllowedTools> {
	const allowed = await loadAllowed(kv);
	if (!allowable(origin)) return allowed;
	const names = new Set(allowed[origin] ?? []);
	for (const name of toolNames)
		if (on) names.add(name);
		else names.delete(name);
	if (names.size > 0) allowed[origin] = [...names].sort();
	else delete allowed[origin];
	await kv.set({ [KEY]: allowed });
	return allowed;
}

const SITES_KEY = "allowedSites";

/**
 * The sites all of whose page tools run without asking, also the tools the
 * site offers later: in the side panel "Always allow all tools on <host>",
 * on (DEC-237). By exact origin, beside the tools allowed by name, which it
 * leaves as they are: turned off, those apply again.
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
