/** An address's or a group's AI apps as its pages are told of them, and their names. */

import { displayName } from "./oauth/cimd.ts";
import type { GrantInfo } from "./protocol.ts";
import type { GrantSummary, TokenStore } from "./store/types.ts";

/** The host of an AI app's client id (a URL), or `""`. */
export function clientHost(clientId: string): string {
	try {
		return new URL(clientId).host;
	} catch {
		return "";
	}
}

/** A grant as the store lists it, for a session that named `grant.names`. */
export function grantInfo(g: GrantSummary): GrantInfo {
	return {
		grantId: g.grantId,
		client: {
			id: g.clientId,
			name: g.clientName,
			host: clientHost(g.clientId),
		},
		createdAt: new Date(g.createdAt).toISOString(),
		...(g.label === undefined ? {} : { label: g.label }),
		...(g.browser === undefined ? {} : { browser: g.browser }),
	};
}

/** The same for a session that did not name `grant.names`: as before it. */
export function withoutNames(grant: GrantInfo): GrantInfo {
	const { label: _l, browser: _b, ...rest } = grant;
	return rest;
}

/**
 * A name a user gave, cleaned like an AI app's own (`displayName`): `""`
 * takes the name away, `undefined` is one without a visible character.
 */
export function cleanGrantLabel(raw: string): string | undefined {
	const cleaned = displayName(raw);
	return cleaned === "" && raw !== "" ? undefined : cleaned;
}

/**
 * Name a live grant of `addressId` (`""`: no name any more). The grant as
 * it is then, or `undefined` if the address has no such grant.
 */
export async function renameGrant(
	store: TokenStore,
	addressId: string,
	grantId: string,
	label: string,
	lifetimeMs: number,
): Promise<GrantSummary | undefined> {
	const now = Date.now();
	const grants = await store.listGrants(addressId, now);
	const grant = grants.find((g) => g.grantId === grantId);
	if (grant === undefined) return undefined;
	const renamed = await store.renameGrant?.(
		addressId,
		grantId,
		label === "" ? undefined : label,
		now,
		// An auto-connect grant has no refresh token: it ends with its access
		// token and comes back under the same id with the AI app's next one.
		grant.issuer === undefined ? now : now + lifetimeMs,
	);
	if (renamed !== true) return undefined;
	const { label: _, ...rest } = grant;
	return label === "" ? rest : { ...rest, label };
}
