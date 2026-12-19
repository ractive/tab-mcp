/**
 * The sites the user switched browser control on for (iteration 57), in
 * the worker's IndexedDB under one new key, `browserControlSites`: origin →
 * how it asks, whether the extension asked the browser for the origin's
 * access, since when. No other key changes; an older version ignores this
 * one, and fields it does not know are kept as they are.
 */

import type { AskMode } from "../control/protocol.ts";
import { allowable } from "./allowed.ts";
import type { Kv } from "./kv.ts";

export const CONTROL_SITES_KEY = "browserControlSites";

export interface ControlSite {
	/** Ask before risky actions only, or before every action. */
	ask: AskMode;
	/** The extension asked the browser for this origin's access at switch-on. */
	requested: boolean;
	/** When it was switched on (ms since the epoch). */
	since: number;
	/** Fields of a later version, kept. */
	[other: string]: unknown;
}

/** Origin → its setting. */
export type ControlSites = Record<string, ControlSite>;

function valid(origin: string, value: unknown): value is ControlSite {
	if (!allowable(origin) || typeof value !== "object" || value === null)
		return false;
	const site = value as Partial<ControlSite>;
	return (
		(site.ask === "risky" || site.ask === "every") &&
		typeof site.requested === "boolean" &&
		typeof site.since === "number"
	);
}

/** The sites as stored; anything that is not a valid entry is left out. */
export async function loadControlSites(kv: Kv): Promise<ControlSites> {
	const stored = await kv.get(CONTROL_SITES_KEY);
	if (typeof stored !== "object" || stored === null || Array.isArray(stored))
		return {};
	const sites: ControlSites = {};
	for (const [origin, value] of Object.entries(stored))
		if (valid(origin, value)) sites[origin] = value;
	return sites;
}

/** Whether browser control is on for exactly `origin`. */
export function controlOn(sites: ControlSites, origin: string): boolean {
	return allowable(origin) && Object.hasOwn(sites, origin);
}

/**
 * Switch browser control on for `origin` (or change how it asks); returns
 * the new state. An origin that cannot be one site changes nothing.
 */
export async function setControlSite(
	kv: Kv,
	origin: string,
	change: { ask?: AskMode; requested?: boolean },
	now = Date.now(),
): Promise<ControlSites> {
	const sites = await loadControlSites(kv);
	if (!allowable(origin)) return sites;
	const before = sites[origin];
	sites[origin] = {
		...before,
		ask: change.ask ?? before?.ask ?? "risky",
		requested: change.requested ?? before?.requested ?? false,
		since: before?.since ?? now,
	};
	await kv.set({ [CONTROL_SITES_KEY]: sites });
	return sites;
}

/** Switch browser control off for `origin`; returns the new state and what it was. */
export async function removeControlSite(
	kv: Kv,
	origin: string,
): Promise<{ sites: ControlSites; removed?: ControlSite }> {
	const sites = await loadControlSites(kv);
	const removed = sites[origin];
	if (removed === undefined) return { sites };
	delete sites[origin];
	await kv.set({ [CONTROL_SITES_KEY]: sites });
	return { sites, removed };
}
