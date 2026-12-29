import { groupAddress } from "../address.ts";
import {
	type BindingRecord,
	type BindingSelector,
	type GrantSummary,
	type HashKeyCheck,
	type LegacyMerge,
	REKEYED_PREFIX,
	type RevokeOptions,
	type RevokeSelector,
	type TokenRecord,
	type TokenStore,
	type TrustRecord,
} from "./types.ts";

/** A trust's key in the map: group and issuer, which holds no newline. */
function trustKey(group: string, issuer: string): string {
	return `${group}\n${issuer}`;
}

function copy(record: TokenRecord): TokenRecord {
	return { ...record, scopes: [...record.scopes] };
}

function matches(record: TokenRecord, selector: RevokeSelector): boolean {
	return "grantId" in selector
		? record.grantId === selector.grantId
		: record.addressId === selector.addressId;
}

/** Usable at `now`: unexpired, and for refresh tokens not yet used. */
export function isLive(record: TokenRecord, now: number): boolean {
	return (
		record.expiresAt > now &&
		(record.kind === "access" || record.usedAt === undefined)
	);
}

/** Group live records into grant summaries, oldest grant first. */
export function summarizeGrants(
	records: Iterable<TokenRecord>,
	now: number,
	labelOf: (grantId: string) => string | undefined,
): GrantSummary[] {
	const grants = new Map<string, GrantSummary>();
	for (const r of records) {
		if (!isLive(r, now) || grants.has(r.grantId)) continue;
		const summary: GrantSummary = {
			grantId: r.grantId,
			clientId: r.clientId,
			clientName: r.clientName,
			scopes: [...r.scopes],
			createdAt: r.grantCreatedAt,
		};
		if (r.subject !== undefined) summary.subject = r.subject;
		if (r.issuer !== undefined) summary.issuer = r.issuer;
		if (r.browser !== undefined) summary.browser = r.browser;
		const label = labelOf(r.grantId);
		if (label !== undefined) summary.label = label;
		grants.set(r.grantId, summary);
	}
	return [...grants.values()].sort(
		(a, b) => a.createdAt - b.createdAt || a.grantId.localeCompare(b.grantId),
	);
}

/**
 * One-time values (client assertion `jti`s, DEC-106) until their expiry, in
 * process memory: `TokenStore.claimNonce` for the memory store, and the
 * relay's own fallback for stores without it.
 */
export class NonceSet {
	readonly #until = new Map<string, number>();

	get size(): number {
		return this.#until.size;
	}

	claim(key: string, expiresAt: number, now: number): boolean {
		const until = this.#until.get(key);
		if (until !== undefined && until > now) return false;
		this.#until.set(key, expiresAt);
		return true;
	}

	sweep(now: number): number {
		let n = 0;
		for (const [key, until] of this.#until) {
			if (until <= now) {
				this.#until.delete(key);
				n++;
			}
		}
		return n;
	}

	clear(): void {
		this.#until.clear();
	}
}

/** Tokens in process memory; everything is lost on restart. */
export class MemoryTokenStore implements TokenStore {
	readonly #records = new Map<string, TokenRecord>();
	readonly #nonces = new NonceSet();
	/** Revoked grants: grant id → keep until. */
	readonly #revokedGrants = new Map<string, number>();
	/** Revoked addresses: address id → { at, keep until }. */
	readonly #revokedAddresses = new Map<string, { at: number; until: number }>();
	/** The names users gave grants, by grant id; `until` moves on while it has a token. */
	readonly #grantNames = new Map<
		string,
		{ label: string; keepMs: number; until: number }
	>();
	/** Browsers' sign-ins by address id (DEC-231). */
	readonly #bindings = new Map<string, BindingRecord>();
	/** The check value of the relay's hash key (DEC-239). */
	#hashKeyCheck: string | undefined;
	/** Groups' trusts of issuers (iteration 55), by `trustKey`. */
	readonly #trusts = new Map<string, TrustRecord>();

	async put(record: TokenRecord): Promise<boolean> {
		if (this.#revokedGrants.has(record.grantId)) return false;
		const address = this.#revokedAddresses.get(record.addressId);
		if (address !== undefined && record.grantCreatedAt <= address.at) {
			return false;
		}
		this.#records.set(record.hash, copy(record));
		return true;
	}

	async get(hash: string): Promise<TokenRecord | undefined> {
		const r = this.#records.get(hash);
		return r === undefined ? undefined : copy(r);
	}

	async markUsed(
		hash: string,
		now: number,
		keepUntil: number,
	): Promise<boolean> {
		const r = this.#records.get(hash);
		if (r === undefined || r.usedAt !== undefined) return false;
		r.usedAt = now;
		r.expiresAt = Math.min(r.expiresAt, keepUntil);
		return true;
	}

	async revoke(
		selector: RevokeSelector,
		options: RevokeOptions,
	): Promise<number> {
		if ("grantId" in selector) {
			this.#revokedGrants.set(selector.grantId, options.keepUntil);
			this.#grantNames.delete(selector.grantId);
		} else {
			const old = this.#revokedAddresses.get(selector.addressId);
			this.#revokedAddresses.set(selector.addressId, {
				at: Math.max(old?.at ?? 0, options.now),
				until: Math.max(old?.until ?? 0, options.keepUntil),
			});
		}
		let n = 0;
		for (const [hash, r] of this.#records) {
			if (matches(r, selector)) {
				this.#grantNames.delete(r.grantId);
				this.#records.delete(hash);
				n++;
			}
		}
		return n;
	}

	async listGrants(addressId: string, now: number): Promise<GrantSummary[]> {
		const own = [...this.#records.values()].filter(
			(r) => r.addressId === addressId,
		);
		return summarizeGrants(
			own,
			now,
			(grantId) => this.#grantNames.get(grantId)?.label,
		);
	}

	async renameGrant(
		addressId: string,
		grantId: string,
		label: string | undefined,
		now: number,
		keepMs: number,
	): Promise<boolean> {
		const live = [...this.#records.values()].some(
			(r) =>
				r.addressId === addressId && r.grantId === grantId && isLive(r, now),
		);
		if (!live) return false;
		if (label === undefined) this.#grantNames.delete(grantId);
		else this.#grantNames.set(grantId, { label, keepMs, until: now + keepMs });
		return true;
	}

	/** Drop the names of grants without a token, except those kept past `now`. */
	#dropNames(now: number): void {
		const grants = new Set([...this.#records.values()].map((r) => r.grantId));
		for (const [id, name] of this.#grantNames) {
			if (name.until <= now && !grants.has(id)) this.#grantNames.delete(id);
		}
	}

	async deleteExpired(now: number): Promise<number> {
		for (const [id, until] of this.#revokedGrants) {
			if (until <= now) this.#revokedGrants.delete(id);
		}
		for (const [id, t] of this.#revokedAddresses) {
			if (t.until <= now) this.#revokedAddresses.delete(id);
		}
		this.#nonces.sweep(now);
		for (const [id, b] of this.#bindings) {
			if (b.expiresAt <= now) this.#bindings.delete(id);
		}
		const live = new Set([...this.#bindings.values()].map((b) => b.group));
		for (const [key, t] of this.#trusts) {
			if (!live.has(t.group)) this.#trusts.delete(key);
		}
		// Before the expired tokens go: they too say the grant was in use.
		for (const r of this.#records.values()) {
			const name = this.#grantNames.get(r.grantId);
			if (name !== undefined) name.until = now + name.keepMs;
		}
		let n = 0;
		for (const [hash, r] of this.#records) {
			if (r.expiresAt <= now) {
				this.#records.delete(hash);
				n++;
			}
		}
		this.#dropNames(now);
		return n;
	}

	async claimNonce(
		key: string,
		expiresAt: number,
		now: number,
	): Promise<boolean> {
		return this.#nonces.claim(key, expiresAt, now);
	}

	async putBinding(
		record: BindingRecord,
		maxMembers: number,
		now: number,
	): Promise<"ok" | "full"> {
		let others = 0;
		for (const b of this.#bindings.values()) {
			if (
				b.group === record.group &&
				b.addressId !== record.addressId &&
				b.expiresAt > now
			) {
				others++;
			}
		}
		if (others >= maxMembers) return "full";
		this.#bindings.set(record.addressId, { ...record });
		return "ok";
	}

	async getBinding(
		addressId: string,
		now: number,
	): Promise<BindingRecord | undefined> {
		const b = this.#bindings.get(addressId);
		return b === undefined || b.expiresAt <= now ? undefined : { ...b };
	}

	async listBindings(group: string, now: number): Promise<BindingRecord[]> {
		return [...this.#bindings.values()]
			.filter((b) => b.group === group && b.expiresAt > now)
			.sort(
				(a, b) =>
					a.createdAt - b.createdAt || a.memberId.localeCompare(b.memberId),
			)
			.map((b) => ({ ...b }));
	}

	async renameBinding(
		group: string,
		memberId: string,
		label: string,
		now: number,
	): Promise<boolean> {
		for (const b of this.#bindings.values()) {
			if (b.group === group && b.memberId === memberId && b.expiresAt > now) {
				b.label = label;
				return true;
			}
		}
		return false;
	}

	async deleteBinding(
		selector: BindingSelector,
	): Promise<BindingRecord | undefined> {
		for (const [id, b] of this.#bindings) {
			const match =
				"addressId" in selector
					? id === selector.addressId
					: b.group === selector.group && b.memberId === selector.memberId;
			if (match) {
				this.#bindings.delete(id);
				return { ...b };
			}
		}
		return undefined;
	}

	async checkHashKey(check: string): Promise<HashKeyCheck> {
		const kept = this.#hashKeyCheck;
		this.#hashKeyCheck = check;
		if (kept === undefined) return "first";
		if (kept === check) return "same";
		for (const b of this.#bindings.values()) {
			b.group = `${REKEYED_PREFIX}${b.memberId}`;
		}
		for (const [hash, r] of this.#records) {
			if (r.group !== undefined) this.#records.delete(hash);
		}
		this.#dropNames(Number.POSITIVE_INFINITY);
		this.#trusts.clear();
		return "changed";
	}

	async putTrust(
		record: TrustRecord,
		maxPerGroup: number,
	): Promise<"ok" | "exists" | "full"> {
		const key = trustKey(record.group, record.issuer);
		if (this.#trusts.has(key)) return "exists";
		let n = 0;
		for (const t of this.#trusts.values()) if (t.group === record.group) n++;
		if (n >= maxPerGroup) return "full";
		this.#trusts.set(key, { ...record });
		return "ok";
	}

	async getTrust(
		group: string,
		issuer: string,
	): Promise<TrustRecord | undefined> {
		const t = this.#trusts.get(trustKey(group, issuer));
		return t === undefined ? undefined : { ...t };
	}

	async listTrusts(group: string): Promise<TrustRecord[]> {
		return [...this.#trusts.values()]
			.filter((t) => t.group === group)
			.sort(
				(a, b) => a.createdAt - b.createdAt || a.issuer.localeCompare(b.issuer),
			)
			.map((t) => ({ ...t }));
	}

	async deleteTrust(
		group: string,
		issuer: string,
	): Promise<TrustRecord | undefined> {
		const key = trustKey(group, issuer);
		const t = this.#trusts.get(key);
		this.#trusts.delete(key);
		return t === undefined ? undefined : { ...t };
	}

	async mergeLegacyGroup(
		from: string,
		to: string,
		maxMembers: number,
		now: number,
	): Promise<LegacyMerge | "full"> {
		const live = [...this.#bindings.values()].filter((b) => b.expiresAt > now);
		const moving = live.filter((b) => b.group === from && b.legacy === true);
		const there = live.filter((b) => b.group === to).length;
		if (moving.length > 0 && moving.length + there > maxMembers) return "full";
		for (const b of moving) {
			b.group = to;
			delete b.legacy;
		}
		let tokens = 0;
		for (const r of this.#records.values()) {
			if (r.group === from) {
				r.group = to;
				r.addressId = groupAddress(to);
				tokens++;
			}
		}
		return { bindings: moving.map((b) => ({ ...b })), tokens };
	}

	async close(): Promise<void> {
		this.#trusts.clear();
		this.#grantNames.clear();
		this.#bindings.clear();
		this.#nonces.clear();
		this.#records.clear();
		this.#revokedGrants.clear();
		this.#revokedAddresses.clear();
	}
}
