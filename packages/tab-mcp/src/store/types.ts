/**
 * The token store (DEC-030, DEC-041): where the relay keeps grants and the
 * hashes of access and refresh tokens. Implementations: `MemoryTokenStore`,
 * `SqliteTokenStore`, or the library user's own (Prisma, Redis, libSQL, …),
 * checked with the conformance suite in `@ractive-ch/tab-mcp/testing`.
 *
 * Guarantees every implementation must give:
 * - Records are keyed by `hash`, the SHA-256 of the token; plain tokens never
 *   reach the store.
 * - `put` inserts or replaces the record with the same hash.
 * - `get` returns the record even when it is expired or used; the caller
 *   decides. It returns `undefined` after `revoke` or `deleteExpired` removed it.
 * - `markUsed` is atomic: for one hash, exactly one call ever returns `true`,
 *   even when several run at the same time; that call also cuts `expiresAt`
 *   to its `keepUntil` (never extends it).
 * - `revoke` leaves a tombstone at least until `keepUntil`: until then `put` refuses
 *   (returns `false`, stores nothing) a record of a revoked grant, or of a
 *   grant of a revoked address created at or before the revocation. Checking
 *   the tombstone and inserting must be atomic, so tokens minted by a refresh
 *   that raced a revocation can never outlive it.
 * - Times are milliseconds since the Unix epoch.
 */

export type TokenKind = "access" | "refresh";

export interface TokenRecord {
	/** SHA-256 of the token, base64url without padding. */
	hash: string;
	kind: TokenKind;
	grantId: string;
	/** The address the grant belongs to (DEC-027). */
	addressId: string;
	/**
	 * The app of that address: the `<app>` of `/s/<app>/mcp`, where the token
	 * is valid (DEC-196). Must be stored and returned unchanged: a store that
	 * drops it makes every token invalid.
	 */
	app: string;
	/** The OAuth client id (the CIMD URL). */
	clientId: string;
	/** The client's self-declared name, for display only. */
	clientName: string;
	scopes: string[];
	/** When the grant was created (the first token of the grant). */
	grantCreatedAt: number;
	issuedAt: number;
	expiresAt: number;
	/** Refresh tokens: when it was exchanged for a new one. */
	usedAt?: number;
	/**
	 * Identity binding (DEC-077): the hashed (provider, subject) the grant was
	 * made for. Must be stored and returned unchanged; a store that drops it
	 * makes every request of such a grant fail as a mismatch.
	 */
	subject?: string;
	/**
	 * Client authentication binding (DEC-106): `private_key_jwt` when the
	 * grant was made or refreshed with a client assertion; its refresh tokens
	 * then need one too. Must be stored and returned unchanged: a store that
	 * drops it lets such a grant's refresh tokens be redeemed without the
	 * client's key.
	 */
	clientAuth?: "private_key_jwt";
	/**
	 * A group grant (DEC-232): the group (a binding's `group`, the HMAC of a
	 * verified e-mail address, DEC-239, or an account's key for a grant made
	 * before) the grant was made for, instead of one browser. Its
	 * `addressId` is then the group's own (`groupAddress`), which no page
	 * has. Must be stored and returned unchanged: a store that drops it makes
	 * such a grant reach no browser (the relay answers that the page is not
	 * open).
	 */
	group?: string;
	/**
	 * An auto-connect grant (iteration 55): the issuer of the identity
	 * assertion (ID-JAG) it was made with; the grant is a group grant
	 * (`group`) through that group's trust of the issuer. A store that drops
	 * it shows the grant as a pairing-page group grant: removing the trust
	 * then does not find it, and its token (no refresh token) ends within
	 * its lifetime instead of at once.
	 */
	issuer?: string;
	/**
	 * The browser and system the user connected the app with ("Firefox on
	 * macOS"), as its User-Agent said: a hint for display, never checked. A
	 * store that drops it loses only that.
	 */
	browser?: string;
}

/** One connected AI app of an address. */
export interface GrantSummary {
	grantId: string;
	clientId: string;
	clientName: string;
	scopes: string[];
	createdAt: number;
	/** The grant's `subject`, if it has one (DEC-077). */
	subject?: string;
	/** The grant's `issuer`, if it is an auto-connect grant (iteration 55). */
	issuer?: string;
	/** The grant's `browser`, if it has one. */
	browser?: string;
	/** The name a user gave it (`renameGrant`), if any. */
	label?: string;
}

export type RevokeSelector = { grantId: string } | { addressId: string };

export interface RevokeOptions {
	/** When the revocation happens. */
	now: number;
	/** Keep the tombstone until then (the longest a token issued before could live). */
	keepUntil: number;
}

/**
 * A browser's sign-in (DEC-231): the address id of a signed-in browser
 * (its extension's page) bound to a verified e-mail address (DEC-239).
 * Every binding with the same `group` is a member of that address's group.
 */
export interface BindingRecord {
	/** The browser's address id; one binding per address. */
	addressId: string;
	/**
	 * The HMAC of the verified e-mail address with the relay's hash key
	 * (`TAB_MCP_HASH_KEY`), never the address itself. With `legacy`, the
	 * account's key of before (DEC-231: a hash of the provider and the
	 * account's id). `rekeyed.<memberId>` (`REKEYED_PREFIX`) for a binding
	 * made with another hash key: it is no group's, and the browser is told
	 * to sign in again when it connects.
	 */
	group: string;
	/**
	 * A binding made before groups were e-mail addresses (DEC-239): its
	 * `group` is its account's key. It works as before until it ends or its
	 * account signs in again, which moves it into the address's group
	 * (`mergeLegacyGroup`). The relay never makes one; it must be stored and
	 * returned unchanged (absent when false).
	 */
	legacy?: true;
	/** The member's id as the group sees it; it does not reveal the address id. */
	memberId: string;
	/** The provider signed in with (`google`, `microsoft`, `github`). */
	provider: string;
	/** The app of the address (the extension's app id). */
	app: string;
	/** The member's name in the group ("Chrome on macOS"), renamable by any member. */
	label: string;
	/** When the browser signed in. */
	createdAt: number;
	/** When the binding ends without a new sign-in (90 days after it). */
	expiresAt: number;
}

/**
 * The start of a rekeyed binding's `group` (DEC-239): `rekeyed.` and the
 * member id, so that it matches no group (a group key is base64url, without
 * dots) and no other rekeyed binding.
 */
export const REKEYED_PREFIX = "rekeyed.";

/**
 * A group's trust of an issuer of identity assertions (iteration 55): AI
 * apps of that issuer's organisation may auto-connect to the group. Added
 * by a member; one per `(group, issuer)`.
 */
export interface TrustRecord {
	/** The group (a binding's `group`). */
	group: string;
	/** The issuer URL, exactly. */
	issuer: string;
	/**
	 * Random per record: the ids of its grants are derived from it and the
	 * client id, so a trust removed and added again makes new grants, which
	 * the old ones' tombstones do not refuse.
	 */
	grantSeed: string;
	/** The member that added it. */
	memberId: string;
	createdAt: number;
}

/** What `checkHashKey` found: no check value yet, the same one, or another. */
export type HashKeyCheck = "first" | "same" | "changed";

/** What `mergeLegacyGroup` moved. */
export interface LegacyMerge {
	/** The bindings moved, with their new group and without `legacy`. */
	bindings: BindingRecord[];
	/** How many token records (of group grants) moved. */
	tokens: number;
}

/** One binding, by its address or by its member id in a group. */
export type BindingSelector =
	{ addressId: string } | { group: string; memberId: string };

export interface TokenStore {
	/**
	 * Insert or replace a token record. Returns `false`, and stores nothing,
	 * if its grant was revoked (see the tombstone rule above).
	 */
	put(record: TokenRecord): Promise<boolean>;
	/** The record for a token hash, or `undefined`. */
	get(hash: string): Promise<TokenRecord | undefined>;
	/**
	 * Mark a token as used at `now` and cut its `expiresAt` to `keepUntil`
	 * if that is earlier (never later), in one step. Returns `true` for the
	 * one call that marked it, `false` (changing nothing) if it was already
	 * used or does not exist. Must be atomic.
	 *
	 * The relay keeps a used refresh token only to detect its reuse, for a
	 * window (24 hours, DEC-091); the cut lets `deleteExpired` drop it then.
	 * A store that ignores `keepUntil` stays correct but keeps every used
	 * refresh token until its own expiry.
	 */
	markUsed(hash: string, now: number, keepUntil: number): Promise<boolean>;
	/**
	 * Delete every token of a grant or of an address and leave a tombstone
	 * until `options.keepUntil`. Returns how many tokens were deleted.
	 */
	revoke(selector: RevokeSelector, options: RevokeOptions): Promise<number>;
	/**
	 * The grants of an address that still have a usable token at `now` (an
	 * unexpired access token or an unexpired, unused refresh token), oldest
	 * first.
	 */
	listGrants(addressId: string, now: number): Promise<GrantSummary[]>;
	/**
	 * Optional: name a grant of an address, `undefined` taking its name away;
	 * `listGrants` then gives it as `label`. Returns `false`, changing
	 * nothing, unless `listGrants` lists the grant for that address at `now`.
	 * The name belongs to the grant, not to a token: it must survive new
	 * tokens and `mergeLegacyGroup`, also with a refresh running at the same
	 * time, and end with the grant's revocation. `deleteExpired` drops the
	 * name of a grant that has had no token for `keepMs`, counted from the
	 * call that found its last one: a grant that comes back under the same id
	 * before that (auto-connect) has its name again, however long ago it was
	 * given. Without it the relay offers no renaming.
	 */
	renameGrant?(
		addressId: string,
		grantId: string,
		label: string | undefined,
		now: number,
		keepMs: number,
	): Promise<boolean>;
	/**
	 * Delete every record with `expiresAt <= now` and tombstones past
	 * `keepUntil` (and expired bindings, where the store has them). Returns
	 * how many token records.
	 */
	deleteExpired(now: number): Promise<number>;
	/**
	 * Optional (DEC-106): remember a one-time value (the hash of a client
	 * assertion's client id and `jti`) until `expiresAt`. Returns `true` for
	 * the one call that recorded it, `false` while it is remembered; an entry
	 * with `expiresAt <= now` counts as absent. Must be atomic, like
	 * `markUsed`. `deleteExpired` should drop expired entries. Without it the
	 * relay remembers them in its own memory, which is per instance.
	 */
	claimNonce?(key: string, expiresAt: number, now: number): Promise<boolean>;
	/**
	 * Optional, all five or none (DEC-231): the bindings of signed-in
	 * browsers. A relay that lets browsers sign in (`signIn`) refuses to start
	 * with a store that lacks them. Bindings with `expiresAt <= now` count as
	 * absent everywhere; `deleteExpired` should drop them.
	 *
	 * `putBinding` inserts the binding of `record.addressId`, or replaces it
	 * (a browser that signs in again, also with another account). It returns
	 * `"full"`, and stores nothing, when the group already has `maxMembers`
	 * live bindings of other addresses. Counting and inserting must be atomic,
	 * so two browsers signing in at once cannot both take the last place.
	 * `memberId` is unique across groups.
	 */
	putBinding?(
		record: BindingRecord,
		maxMembers: number,
		now: number,
	): Promise<"ok" | "full">;
	/** The live binding of an address, or `undefined`. */
	getBinding?(
		addressId: string,
		now: number,
	): Promise<BindingRecord | undefined>;
	/** The live bindings of a group, oldest first. */
	listBindings?(group: string, now: number): Promise<BindingRecord[]>;
	/** Rename a live member of a group; `false` if there is none. */
	renameBinding?(
		group: string,
		memberId: string,
		label: string,
		now: number,
	): Promise<boolean>;
	/** Delete one binding; returns it (live or not), or `undefined` if there was none. */
	deleteBinding?(selector: BindingSelector): Promise<BindingRecord | undefined>;
	/**
	 * Optional, for a store with bindings (DEC-239): keep `check`, the check
	 * value of the relay's hash key (`TAB_MCP_HASH_KEY`), and compare it with
	 * the one kept before. If it differs, every binding and every group grant
	 * was made with another key and matches nothing any more: in one atomic
	 * step, every binding's `group` becomes `REKEYED_PREFIX` + its `memberId`,
	 * every token record with a `group` and every trust (where the store
	 * has trusts) is deleted, and `check` is kept.
	 * Returns `"changed"` then, `"same"` for the value kept, `"first"` when
	 * none was. Without it the relay cannot notice a new key: old bindings
	 * then stay until they expire, in groups of their own.
	 */
	checkHashKey?(check: string): Promise<HashKeyCheck>;
	/**
	 * Optional, all four or none (iteration 55): groups' trusts of issuers,
	 * for auto-connect. A relay with a `TAB_MCP_ID_JAG_*` setting refuses to
	 * start with a store that lacks them. `deleteExpired` should drop the
	 * trusts of groups without a live binding; `checkHashKey`, when it finds
	 * another key, deletes every trust.
	 *
	 * `putTrust` inserts the trust of `(record.group, record.issuer)` if there
	 * is none: `"exists"`, changing nothing, if there is; `"full"`, storing
	 * nothing, if the group already has `maxPerGroup` trusts. Counting and
	 * inserting must be atomic.
	 */
	putTrust?(
		record: TrustRecord,
		maxPerGroup: number,
	): Promise<"ok" | "exists" | "full">;
	/** The trust of `(group, issuer)`, or `undefined`. */
	getTrust?(group: string, issuer: string): Promise<TrustRecord | undefined>;
	/** The trusts of a group, oldest first. */
	listTrusts?(group: string): Promise<TrustRecord[]>;
	/** Delete one trust; returns it, or `undefined` if there was none. */
	deleteTrust?(group: string, issuer: string): Promise<TrustRecord | undefined>;
	/**
	 * Optional, for a store with bindings (DEC-239): an account signed in
	 * again, and its group of before (`from`, the account's key) joins the
	 * group of its e-mail address (`to`). In one atomic step: every live
	 * binding with `legacy` and group `from` gets group `to` and loses
	 * `legacy` (its member id, label and times stay), and every token record
	 * with group `from` gets group `to` and the address id `group:<to>`.
	 * Returns the bindings moved (as they are now) and how many token records
	 * moved. Returns `"full"`, changing nothing, when the live bindings of
	 * `to` and those moving together would be more than `maxMembers`.
	 * Without it, bindings of before stay in their groups until they end.
	 */
	mergeLegacyGroup?(
		from: string,
		to: string,
		maxMembers: number,
		now: number,
	): Promise<LegacyMerge | "full">;
	/** Release resources (database handles). Optional. */
	close?(): Promise<void>;
}
