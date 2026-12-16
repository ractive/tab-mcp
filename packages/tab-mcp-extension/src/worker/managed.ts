/**
 * The relay address an organization sets by policy (DEC-238): the
 * extension's managed storage (`storage.managed`, the manifest's
 * `managed_schema`, `managed-schema.json`), read by the worker. Set and
 * valid, it is the relay, whatever the user chose; set and not valid, the
 * extension does not connect and the panel says why; not set, the user's
 * choice holds.
 */

import { relayProblem } from "../relay.ts";

/** The policy's one setting: the relay's address. */
export const MANAGED_RELAY_KEY = "relay";

/** `storage.managed`, the part the worker uses. */
export interface ManagedArea {
	get(keys: string): Promise<Record<string, unknown>>;
}

/**
 * The address the organization set, as set (trimmed), and why it is no
 * relay address the extension can use, if it is not.
 */
export interface ManagedRelay {
	relay: string;
	problem?: string;
}

/** The browser's managed storage, if it has one. */
export function managedArea(): ManagedArea | undefined {
	return (
		globalThis as {
			chrome?: { storage?: { managed?: ManagedArea } };
		}
	).chrome?.storage?.managed;
}

/**
 * The relay the organization set, or `undefined` where it set none. Managed
 * storage that fails to read counts as none: no policy (Firefox rejects
 * then), a browser without managed storage.
 */
export async function readManagedRelay(
	area: ManagedArea | undefined = managedArea(),
): Promise<ManagedRelay | undefined> {
	if (area === undefined) return undefined;
	let items: Record<string, unknown>;
	try {
		items = await area.get(MANAGED_RELAY_KEY);
	} catch {
		return undefined;
	}
	const value = items?.[MANAGED_RELAY_KEY];
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string")
		return { relay: String(value), problem: "Not an address." };
	return managedRelay(value.trim());
}

/** The organization's address `relay`, with why it is not valid if it is not. */
export function managedRelay(relay: string): ManagedRelay {
	const problem = relayProblem(relay);
	return problem === undefined ? { relay } : { relay, problem };
}

/**
 * What the panel says while the organization's address is not valid: the
 * address as set, why, and that AI access stays off.
 */
export function managedProblemText(managed: ManagedRelay): string {
	return `The server address set by your organization does not work: “${managed.relay}”. ${managed.problem ?? ""} AI access stays off until your organization corrects it.`.replace(
		/ {2,}/g,
		" ",
	);
}

/** The two managed values are the same setting. */
export function sameManaged(
	a: ManagedRelay | undefined,
	b: ManagedRelay | undefined,
): boolean {
	return a?.relay === b?.relay && a?.problem === b?.problem;
}

/**
 * The relay to use: the organization's if it set a valid one; none
 * (`undefined`) if it set one that is not valid; else the user's.
 */
export function relayToUse(
	managed: ManagedRelay | undefined,
	user: string,
): string | undefined {
	if (managed === undefined) return user;
	return managed.problem === undefined ? managed.relay : undefined;
}
