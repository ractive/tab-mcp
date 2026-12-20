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
	get(keys: string): Promise<Record<string, unknown> | undefined>;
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
 * Managed storage could not be read for another reason than "no policy":
 * the policy is unknown, so nothing changes (the address seen last holds).
 */
export const UNREADABLE = "unreadable";

/**
 * What Firefox rejects `storage.managed.get` with where no policy and no
 * native manifest gives the extension managed storage
 * (`toolkit/components/extensions/parent/ext-storage.js`): no policy.
 */
export const FIREFOX_NO_POLICY = "Managed storage manifest not found";

/**
 * The relay the organization set, `undefined` where it set none, or
 * `UNREADABLE`. None: no `relay` (Chrome and Edge give `{}` without a
 * policy), Firefox's "no policy" rejection, a browser without managed
 * storage. Any other failure is `UNREADABLE`, not none: reading it as a
 * removed policy would switch to the user's relay and drop the
 * organization's relay's pairings on a passing error.
 */
export async function readManagedRelay(
	area: ManagedArea | undefined = managedArea(),
): Promise<ManagedRelay | undefined | typeof UNREADABLE> {
	if (area === undefined) return undefined;
	let items: Record<string, unknown> | undefined;
	try {
		items = await area.get(MANAGED_RELAY_KEY);
	} catch (error) {
		const text = error instanceof Error ? error.message : String(error);
		if (text.includes(FIREFOX_NO_POLICY)) return undefined;
		console.warn("tab-mcp: the organization's policy could not be read", error);
		return UNREADABLE;
	}
	const value = items?.[MANAGED_RELAY_KEY];
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string")
		return { relay: String(value), problem: "Not an address." };
	return managedRelay(value.trim());
}

/**
 * A managed value as kept in storage (`settings.ts`): the address as set
 * and, if it is not valid, why. Kept whole, not re-judged from the
 * address: a value that was not text (`["https://…"]`) stays not valid.
 */
export function storedManaged(value: unknown): ManagedRelay | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { relay, problem } = value as Record<string, unknown>;
	if (typeof relay !== "string") return undefined;
	if (problem === undefined) return managedRelay(relay);
	return typeof problem === "string" ? { relay, problem } : undefined;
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

/** The policy's key that turns browser control off (iteration 57). */
export const MANAGED_CONTROL_KEY = "browserControl";

/**
 * Whether the organization turned browser control off (`browserControl:
 * "off"`), or `UNREADABLE`. Any other value, or none, leaves it available:
 * each user still switches it on per site.
 */
export async function readControlPolicyOff(
	area: ManagedArea | undefined = managedArea(),
): Promise<boolean | typeof UNREADABLE> {
	if (area === undefined) return false;
	try {
		const items = await area.get(MANAGED_CONTROL_KEY);
		const value = items?.[MANAGED_CONTROL_KEY];
		// Firefox checks no schema: "Off" or " off" means off there too.
		return typeof value === "string" && value.trim().toLowerCase() === "off";
	} catch (error) {
		const text = error instanceof Error ? error.message : String(error);
		if (text.includes(FIREFOX_NO_POLICY)) return false;
		return UNREADABLE;
	}
}
