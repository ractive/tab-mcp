# Token store

The relay keeps grants (connected AI apps) and the hashes of their access and refresh
tokens in a token store. Two stores are built in:

| Store | Setting | Keeps data across restarts |
|---|---|---|
| `SqliteTokenStore` | `TAB_MCP_STORE=sqlite` (default), file `TAB_MCP_SQLITE_PATH` | yes |
| `MemoryTokenStore` | `TAB_MCP_STORE=memory` | no |

If you embed the relay in your own Bun program, you can pass any object that implements
the `TokenStore` interface, for example one backed by Redis, PostgreSQL or Prisma. This
page describes the interface, the guarantees a store must give, and how to check a store
with the conformance suite.

A shared store does not let you run several relay instances behind one public URL: tab
sessions and the pairing codes their pages show live in one relay's memory, and a relay
is one instance ([self-hosting](self-hosting.md#one-instance)).

## Using your own store

```ts
import { createRelay } from "@ractive-ch/tab-mcp";
import { RedisClient } from "bun";
import { RedisTokenStore } from "./redis-token-store.ts";

const relay = createRelay({
  publicUrl: "https://relay.example.com",
  allowedOrigins: ["https://app.example.com"],
  store: new RedisTokenStore(new RedisClient(process.env.REDIS_URL)),
});
```

`createRelay` takes the same settings as the [environment variables](configuration.md),
in milliseconds and bytes. `store` is either a `TokenStore` object or the name of a
built-in store (`"sqlite"` or `"memory"`). The relay does not call `close()` on a store
you pass in; close it yourself after `relay.stop()`.

## The interface

```ts
type TokenKind = "access" | "refresh";

interface TokenRecord {
  hash: string;           // SHA-256 of the token, base64url without padding
  kind: TokenKind;
  grantId: string;
  addressId: string;      // the address id of the page the grant belongs to
  app: string;            // the app of the address the token is valid at: /s/<app>/mcp
  clientId: string;       // the AI app's client id (its metadata document URL)
  clientName: string;     // the AI app's declared name, for display only
  scopes: string[];
  grantCreatedAt: number; // when the grant was created
  issuedAt: number;
  expiresAt: number;
  usedAt?: number;        // refresh tokens: when it was exchanged
  subject?: string;       // identity binding: hash of the person the grant was made for
  clientAuth?: "private_key_jwt"; // the grant needs the AI app's client assertion
  group?: string;         // a group grant: the group it was made for (DEC-232)
  issuer?: string;        // an auto-connect grant: the issuer of its identity assertion
  browser?: string;       // what the app was connected with, "Firefox on macOS": a hint
}

interface GrantSummary {
  grantId: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  createdAt: number;
  subject?: string;       // the grant's subject, if it has one
  browser?: string;       // the grant's browser, if it has one
  label?: string;         // the name a user gave it (renameGrant), if any
}

type RevokeSelector = { grantId: string } | { addressId: string };
```

`addressId` names one page: the id the relay derives from the page's app id and secret
([protocol](protocol.md#session)). It is not part of any URL. `app` is the app id of the
MCP address the page serves, `https://<relay>/s/<app>/mcp`, and is set on every record.
Store it and return it unchanged. A store that drops or changes it does not break
anything open: the relay accepts a token only at the address of its record's `app`, so
every token of that store is then refused. The conformance suite checks the round trip.

`subject` is set only on grants made by identity binding. Store it and return it
unchanged (and leave the key out when it was not set). A store that drops it does not
break anything open: the relay then refuses every request of such a grant as a
mismatch. The conformance suite checks the round trip.

`clientAuth` is set on grants made or refreshed with a `private_key_jwt` client
assertion (DEC-106): their refresh tokens are refused without one. Store it and return
it unchanged too, including on used refresh tokens. Here a store that drops it **does**
break something open: the grant's refresh tokens then work without the AI app's key. The
conformance suite checks the round trip.

`group` is set only on group grants (DEC-232): an AI app connected to every browser
signed in with one verified e-mail address (DEC-239). Its `addressId` is then the group's own, `group:<group>`,
which no page has, so `listGrants`, `revoke` and the tombstones work for the group as
for a page and need nothing new. Store `group` and return it unchanged, including on
used refresh tokens. A store that drops it does not break anything open: the relay then
finds no page at `group:<group>` and answers that the page is not open. The conformance
suite checks the round trip.

`browser` is the browser and system the user connected the AI app with (DEC-255), for
display only; the relay sets it only for a group's grants and for pages that can show it. Store it and return it unchanged (and leave the key out when it was not
set); a store that drops it loses only that line in the list of AI apps.

```ts
interface RevokeOptions {
  now: number;
  keepUntil: number;      // keep the tombstone at least until then
}

interface TokenStore {
  put(record: TokenRecord): Promise<boolean>;
  get(hash: string): Promise<TokenRecord | undefined>;
  markUsed(hash: string, now: number, keepUntil: number): Promise<boolean>;
  revoke(selector: RevokeSelector, options: RevokeOptions): Promise<number>;
  listGrants(addressId: string, now: number): Promise<GrantSummary[]>;
  renameGrant?(addressId: string, grantId: string, label: string | undefined, now: number, keepMs: number): Promise<boolean>;
  deleteExpired(now: number): Promise<number>;
  claimNonce?(key: string, expiresAt: number, now: number): Promise<boolean>;
  // Browser sign-in (DEC-231): all five or none.
  putBinding?(record: BindingRecord, maxMembers: number, now: number): Promise<"ok" | "full">;
  getBinding?(addressId: string, now: number): Promise<BindingRecord | undefined>;
  listBindings?(group: string, now: number): Promise<BindingRecord[]>;
  renameBinding?(group: string, memberId: string, label: string, now: number): Promise<boolean>;
  deleteBinding?(selector: BindingSelector): Promise<BindingRecord | undefined>;
  checkHashKey?(check: string): Promise<HashKeyCheck>; // "first" | "same" | "changed"
  mergeLegacyGroup?(from: string, to: string, maxMembers: number, now: number): Promise<LegacyMerge | "full">;
  // Auto-connect (iteration 55): all four or none.
  putTrust?(record: TrustRecord, maxPerGroup: number): Promise<"ok" | "exists" | "full">;
  getTrust?(group: string, issuer: string): Promise<TrustRecord | undefined>;
  listTrusts?(group: string): Promise<TrustRecord[]>;
  deleteTrust?(group: string, issuer: string): Promise<TrustRecord | undefined>;
  close?(): Promise<void>;
}
```

`TokenStore`, `TokenRecord`, `GrantSummary`, `RevokeSelector`, `RevokeOptions`,
`BindingRecord`, `BindingSelector`, `HashKeyCheck`, `LegacyMerge`, `TrustRecord` and
`TokenKind` are exported as types from `@ractive-ch/tab-mcp`. All times are milliseconds since the Unix
epoch.

| Method | What it must do |
|---|---|
| `put` | Insert the record, or replace the record with the same `hash`. Return `false` and store nothing if the grant was revoked (see tombstones below). |
| `get` | Return the record for a hash, also when it is expired or used: the relay decides what that means. Return `undefined` once `revoke` or `deleteExpired` removed it. Changing the returned object must not change the store. |
| `markUsed` | Set `usedAt` to `now` if it is not set yet, and in the same step lower `expiresAt` to `keepUntil` if that is earlier (never raise it). Return `true` only for the call that set it; `false`, changing nothing, if it was already used or does not exist. |
| `revoke` | Delete every token of the grant, or of the address id (every grant of one page), leave a tombstone until `keepUntil`, and return how many tokens were deleted. |
| `listGrants` | The grants of an address id that still have a usable token at `now` (an unexpired access token, or an unexpired and unused refresh token), oldest grant first. The page uses it to list connected apps. |
| `renameGrant` | Optional (DEC-255): name a grant, `undefined` taking its name away; `listGrants` then gives it as `label`. Return `false`, changing nothing, unless `listGrants` lists the grant for that address id at `now`. The name belongs to the grant, not to a token: keep it apart from the token records, so that it survives new tokens (also of a refresh that runs at the same time) and `mergeLegacyGroup`, and delete it with the grant in `revoke` and in `checkHashKey`'s `"changed"`. `deleteExpired` drops the name of a grant that has had no token record for `keepMs`, counted from the `deleteExpired` that found its last one (keep the duration, and move the end on while there is a record): a grant that comes back under the same id before that (auto-connect) has its name again, however long ago it was given. With `keepMs` 0 the name goes with the last token. Without it the relay offers no renaming. |
| `deleteExpired` | Delete every record with `expiresAt <= now` and every tombstone whose `keepUntil` has passed. Return how many records were deleted. The relay calls it every 10 minutes. It should also drop `claimNonce` entries whose `expiresAt` has passed. |
| `claimNonce` | Optional (DEC-106): remember `key` (a hash of an AI app's client id and the `jti` of its client assertion) until `expiresAt`. Return `true` for the one call that recorded it, `false` while it is remembered; an entry with `expiresAt <= now` counts as absent. Atomic like `markUsed` (Redis `SET key 1 PXAT expiresAt NX`, SQL `INSERT … ON CONFLICT DO UPDATE … WHERE expires_at <= now`). Without it the relay keeps used `jti`s in its own memory, until it restarts. `expiresAt` is at most about six minutes ahead, and the relay writes at most 10 000 live entries per AI app host, so the table stays small. |
| `putBinding`, `getBinding`, `listBindings`, `renameBinding`, `deleteBinding` | Optional, all five or none (DEC-231): the sign-ins of browsers, one `BindingRecord` per address id (`group`, an HMAC of the verified e-mail address with the relay's hash key, DEC-239, or with `legacy: true` the account's key of a sign-in made before; `memberId`, unique; `provider`, `app`, `label`, `createdAt`, `expiresAt`, `legacy?`). Store `legacy` and return it unchanged, absent when false; the relay never writes `true`, but a store that keeps bindings from before DEC-239 sets it on them. A binding with `expiresAt <= now` counts as absent in every method, and `deleteExpired` should drop it. `putBinding` inserts or replaces the binding of the record's address id and returns `"full"`, storing nothing, when the group already has `maxMembers` live bindings of other addresses; counting and writing are one atomic step (a transaction), so two browsers cannot both take a group's last place. `listBindings` returns a group's live bindings oldest first (`createdAt`, then `memberId`). `renameBinding` changes the label of a live member of the group and returns whether there was one. `deleteBinding` deletes the binding of an address id or of a member id in a group and returns it. `revoke` leaves bindings alone. A group's pin (DEC-232) is not stored: the relay keeps it in memory. A relay with `TAB_MCP_SIGN_IN_APPS` refuses to start with a store that lacks them. |
| `checkHashKey` | Optional (DEC-239), for a store with the binding methods: keep `check` (a check value of `TAB_MCP_HASH_KEY`, never the key) and say how it compares with the kept one: `"first"` when none was kept, `"same"`, or `"changed"`. On `"changed"`, in one atomic step with keeping the new value, set every binding's `group` to `REKEYED_PREFIX` (`rekeyed.`, exported) followed by its `memberId`, and delete every token record that has a `group`. The relay calls it once at start; it deletes a rekeyed binding when its browser connects and tells the browser to sign in again. Without it the relay cannot notice a new key: the old bindings then stay, each in a group no address matches, until they end. |
| `mergeLegacyGroup` | Optional (DEC-239), for a store with the binding methods: an account signed in again, and its group of before (`from`, the account's key) joins its address's group (`to`). In one atomic step: every live binding with `legacy` and group `from` gets group `to` and loses `legacy` (member id, label and times stay), and every token record with group `from` gets group `to` and the address id `group:<to>`. Return `{bindings, tokens}`: the bindings moved, as they are now, and how many token records moved. Return `"full"`, changing nothing, when the live bindings of `to` and those moving would together be more than `maxMembers`. Without it, sign-ins of before stay in their groups until they end. |
| `putTrust`, `getTrust`, `listTrusts`, `deleteTrust` | Optional, all four or none (iteration 55): the issuers a group trusts for auto-connect, one `TrustRecord` (`group`, `issuer`, `grantSeed`, `memberId` of the member that added it, `createdAt`) per group and issuer, the issuer compared exactly. `putTrust` stores a new record and returns `"ok"`; `"exists"`, changing nothing, when the group has that issuer already (the old `grantSeed` stays); `"full"`, storing nothing, when the group has `maxPerGroup` trusts. Counting and writing are one atomic step. `listTrusts` returns a group's trusts oldest first (`createdAt`, then `issuer`); `deleteTrust` deletes one and returns it. `deleteExpired` should drop the trusts of a group without a live binding, and `checkHashKey`'s `"changed"` deletes every trust. `TokenRecord.issuer` marks the tokens of an auto-connect grant; `listGrants` copies it into the summary. A relay with `TAB_MCP_ID_JAG_ISSUERS` or `TAB_MCP_ID_JAG_USER_ISSUERS` refuses to start with a store that lacks them. |
| `close` | Optional: release connections or file handles. |

## Guarantees

Every store must give these guarantees. The relay's security depends on them.

- **Hashes only.** Records are keyed by `hash`, the SHA-256 of the token. The plain token
  never reaches the store, so a copy of the store contains no usable token. Do not add a
  field that stores it.
- **`markUsed` is atomic.** For one hash, exactly one call ever returns `true`, even when
  several run at the same time, in several processes. Refresh-token rotation relies on
  this: of two refreshes with the same token, one wins and the other counts as reuse,
  which revokes the grant. Use a conditional update ("set `usedAt` where it is null") or
  a script, never a read followed by a write.
- **Used refresh tokens are kept for a day, not a month.** The relay keeps a used refresh
  token only to notice if it comes back, and passes `keepUntil` = now + 24 hours to
  `markUsed`. Lowering `expiresAt` to it lets `deleteExpired` remove the row after that
  window, so a client that refreshes often does not leave 30 days of rows behind. A replay
  inside the window still revokes the grant; after it, the token is unknown and refused
  without ending the grant. A store that ignores `keepUntil` stays correct, but grows.
  Tokens used before the relay passed `keepUntil` (0.3 and earlier) keep their full
  expiry; cut them once to `usedAt` + 24 hours, as the SQLite store does when it opens
  an older file, or let them expire.
- **Revocation is final.** `revoke` leaves a tombstone at least until `keepUntil`. Until
  then `put` refuses a record of a revoked grant, and a record of a grant of a revoked
  address id if the grant was created at or before the revocation (`grantCreatedAt <=` the
  revocation's `now`). Checking the tombstone and inserting must be atomic, so tokens
  minted by a refresh that raced a Disconnect never outlive it. The relay sets
  `keepUntil` to the grant lifetime (90 days by default), the longest any earlier token
  could live.
- **No shared objects.** `get` and `listGrants` return copies.

If the store throws, MCP requests that need it fail with HTTP 503 and JSON-RPC error
`-31008`, with `Retry-After`, so AI apps keep their tokens and try again.

## Running the conformance suite

The package exports a test suite for `bun test` as `@ractive-ch/tab-mcp/testing`. It
checks every rule above, including concurrent `markUsed` calls and a `put` racing a
`revoke`. Call it with a name and a factory that returns a fresh, empty store:

```ts
// redis-token-store.test.ts
import { tokenStoreConformance } from "@ractive-ch/tab-mcp/testing";
import { RedisClient } from "bun";
import { RedisTokenStore } from "./redis-token-store.ts";

const redis = new RedisClient(process.env.REDIS_URL ?? "redis://localhost:6379");

tokenStoreConformance("RedisTokenStore", () =>
  new RedisTokenStore(redis, `test:${crypto.randomUUID()}:`),
);
```

```sh
bun add --dev @ractive-ch/tab-mcp
bun test redis-token-store.test.ts
```

The suite calls `close()` after each test if the store has it. Give every store from the
factory its own empty space (a key prefix, a schema or a fresh database), because the
tests expect to start empty.

## Sketch: a Redis store

This store uses Bun's built-in Redis client. Every write runs as one Lua script, which
Redis executes atomically, so the guarantees hold across processes. It passed the
conformance suite with Redis 7.0 when it was written, and again with Redis 7.4 after
`markUsed` gained `keepUntil`. It is a starting point, not
a supported package: it assumes a single Redis node (the scripts touch keys they do not
declare, which Redis Cluster does not allow), and `listGrants` reads tokens one by one.
It keeps records as JSON, so `app`, `subject` and `clientAuth` round-trip. It has no
`claimNonce`; to add one: `(await this.redis.send("SET", [this.prefix + "nonce:" + key,
"1", "PXAT", String(expiresAt), "NX"])) === "OK"` (Redis expires the key by itself).

```ts
// redis-token-store.ts
import type {
	GrantSummary,
	RevokeOptions,
	RevokeSelector,
	TokenRecord,
	TokenStore,
} from "@ractive-ch/tab-mcp";
import { RedisClient } from "bun";

// Keys, under a prefix:
//   tok:<hash>      the record as JSON
//   grant:<id>      set of token hashes of a grant
//   addr:<id>       set of token hashes of an address id
//   exp             sorted set: token hash by expiresAt
//   rev:grant:<id>  tombstone of a grant: keepUntil
//   rev:addr:<id>   tombstone of an address id: JSON {at, until}
//   revs            sorted set: tombstone key by keepUntil
// Each write runs as one Lua script, so it is atomic.

const DROP = `
local function drop(p, hash)
  local raw = redis.call('GET', p .. 'tok:' .. hash)
  if not raw then return 0 end
  local r = cjson.decode(raw)
  redis.call('DEL', p .. 'tok:' .. hash)
  redis.call('SREM', p .. 'grant:' .. r.grantId, hash)
  redis.call('SREM', p .. 'addr:' .. r.addressId, hash)
  redis.call('ZREM', p .. 'exp', hash)
  return 1
end
`;

const PUT = `${DROP}
local p, json = ARGV[1], ARGV[2]
local r = cjson.decode(json)
if redis.call('EXISTS', p .. 'rev:grant:' .. r.grantId) == 1 then return 0 end
local addr = redis.call('GET', p .. 'rev:addr:' .. r.addressId)
if addr and cjson.decode(addr).at >= r.grantCreatedAt then return 0 end
drop(p, r.hash)
redis.call('SET', p .. 'tok:' .. r.hash, json)
redis.call('SADD', p .. 'grant:' .. r.grantId, r.hash)
redis.call('SADD', p .. 'addr:' .. r.addressId, r.hash)
redis.call('ZADD', p .. 'exp', r.expiresAt, r.hash)
return 1`;

const MARK_USED = `
local key = ARGV[1] .. 'tok:' .. ARGV[2]
local raw = redis.call('GET', key)
if not raw then return 0 end
local r = cjson.decode(raw)
if r.usedAt then return 0 end
local exp = math.min(r.expiresAt, tonumber(ARGV[4]))
-- Patch the JSON text instead of re-encoding it: cjson would turn an
-- empty scopes array into an object.
local text = string.gsub(raw, '"expiresAt":%d+', '"expiresAt":' .. string.format('%d', exp), 1)
redis.call('SET', key, string.sub(text, 1, -2) .. ',"usedAt":' .. ARGV[3] .. '}')
redis.call('ZADD', ARGV[1] .. 'exp', exp, ARGV[2])
return 1`;

const REVOKE = `${DROP}
local p, kind, id = ARGV[1], ARGV[2], ARGV[3]
local now, keep = tonumber(ARGV[4]), tonumber(ARGV[5])
local tomb
if kind == 'grant' then
  tomb = p .. 'rev:grant:' .. id
  local old = tonumber(redis.call('GET', tomb) or '0')
  keep = math.max(old, keep)
  redis.call('SET', tomb, keep)
else
  tomb = p .. 'rev:addr:' .. id
  local old = redis.call('GET', tomb)
  if old then
    local o = cjson.decode(old)
    now, keep = math.max(o.at, now), math.max(o['until'], keep)
  end
  redis.call('SET', tomb, string.format('{"at":%d,"until":%d}', now, keep))
end
redis.call('ZADD', p .. 'revs', keep, tomb)
local n = 0
for _, hash in ipairs(redis.call('SMEMBERS', p .. kind .. ':' .. id)) do
  n = n + drop(p, hash)
end
return n`;

const DELETE_EXPIRED = `${DROP}
local p, now = ARGV[1], ARGV[2]
local n = 0
for _, hash in ipairs(redis.call('ZRANGEBYSCORE', p .. 'exp', '-inf', now)) do
  n = n + drop(p, hash)
end
for _, tomb in ipairs(redis.call('ZRANGEBYSCORE', p .. 'revs', '-inf', now)) do
  redis.call('DEL', tomb)
  redis.call('ZREM', p .. 'revs', tomb)
end
return n`;

export class RedisTokenStore implements TokenStore {
	constructor(
		private readonly redis: RedisClient,
		private readonly prefix = "tab-mcp:",
	) {}

	#eval(script: string, ...args: (string | number)[]): Promise<number> {
		return this.redis.send("EVAL", [
			script,
			"0",
			this.prefix,
			...args.map(String),
		]);
	}

	async put(record: TokenRecord): Promise<boolean> {
		return (await this.#eval(PUT, JSON.stringify(record))) === 1;
	}

	async get(hash: string): Promise<TokenRecord | undefined> {
		const raw = await this.redis.get(`${this.prefix}tok:${hash}`);
		return raw === null ? undefined : JSON.parse(raw);
	}

	async markUsed(
		hash: string,
		now: number,
		keepUntil: number,
	): Promise<boolean> {
		return (await this.#eval(MARK_USED, hash, now, keepUntil)) === 1;
	}

	async revoke(
		selector: RevokeSelector,
		options: RevokeOptions,
	): Promise<number> {
		const [kind, id] =
			"grantId" in selector
				? ["grant", selector.grantId]
				: ["addr", selector.addressId];
		return this.#eval(REVOKE, kind, id, options.now, options.keepUntil);
	}

	async listGrants(addressId: string, now: number): Promise<GrantSummary[]> {
		const hashes = await this.redis.smembers(`${this.prefix}addr:${addressId}`);
		const grants = new Map<string, GrantSummary>();
		for (const hash of hashes) {
			const r = await this.get(hash);
			const live =
				r !== undefined &&
				r.expiresAt > now &&
				(r.kind === "access" || r.usedAt === undefined);
			if (!live || grants.has(r.grantId)) continue;
			grants.set(r.grantId, {
				grantId: r.grantId,
				clientId: r.clientId,
				clientName: r.clientName,
				scopes: r.scopes,
				createdAt: r.grantCreatedAt,
				...(r.subject === undefined ? {} : { subject: r.subject }),
			});
		}
		return [...grants.values()].sort(
			(a, b) => a.createdAt - b.createdAt || a.grantId.localeCompare(b.grantId),
		);
	}

	async deleteExpired(now: number): Promise<number> {
		return this.#eval(DELETE_EXPIRED, now);
	}

	async close(): Promise<void> {}
}
```

## Sketch: SQL and Prisma

A relational store needs two tables:

- `tokens`: one row per record, primary key `hash`, indexes on `grant_id`, `address_id`
  and `expires_at`;
- `revocations`: tombstones with `kind` (`grant` or `address`), `id`, `at` and
  `keep_until`, primary key (`kind`, `id`).

Map the methods like this:

- `put`: in one transaction, look for a tombstone of the grant, or of the address id with
  `at >= grantCreatedAt`. If there is one, return `false`; else insert or replace the
  row. Use a transaction level that keeps a concurrent `revoke` from slipping in between
  (SQLite's write lock does it; in PostgreSQL use `SERIALIZABLE`, or lock the
  tombstone row).
- `markUsed`: `UPDATE tokens SET used_at = $now, expires_at = min(expires_at, $keep_until)
  WHERE hash = $hash AND used_at IS NULL` (`least` in PostgreSQL), and return whether one
  row changed. With Prisma, which cannot take the minimum in `updateMany`, run that
  statement with `$executeRaw` and check that it returns 1.
- `revoke`: in one transaction, upsert the tombstone (keep the later `at` and
  `keep_until`) and delete the matching tokens.
- `deleteExpired`: delete tokens with `expires_at <= now` and tombstones with
  `keep_until <= now` (and nonces with `expires_at <= now`).
- `claimNonce`, if the store should keep the used assertion ids: a third table `nonces`
  (`key` primary key, `expires_at`) and `INSERT INTO nonces VALUES ($key, $expires_at)
  ON CONFLICT (key) DO UPDATE SET expires_at = excluded.expires_at WHERE
  nonces.expires_at <= $now`; return whether one row changed.
- `app`: a text column on `tokens`, not null, for `app`.
- `subject`, `client_auth`, `group_key` and `issuer`: nullable text columns on `tokens`
  for `subject`, `clientAuth`, `group` and `issuer`.
- The binding methods, if the relay lets browsers sign in: a table `bindings` (one row
  per address id, `member_id` unique, an index on the group).
- `legacy`: an integer column on `bindings`, not null, default 1 (so a row written by
  an older relay that does not know it is one of before); write it on every insert.
- `checkHashKey`: a one-row table `hash_key` for the check value; compare, rekey and
  write it in one transaction (`UPDATE bindings SET group_key = 'rekeyed.' ||
  member_id`, `DELETE FROM tokens WHERE group_key IS NOT NULL`, `DELETE FROM trusts`).
- `mergeLegacyGroup`: in one transaction, count, then `UPDATE bindings SET group_key =
  $to, legacy = 0 WHERE group_key = $from AND legacy = 1 AND expires_at > $now` and
  `UPDATE tokens SET group_key = $to, address_id = 'group:' || $to WHERE group_key =
  $from`.
- The trust methods, for auto-connect: a table `trusts` (primary key `(group_key,
  issuer)`); `putTrust` counts and inserts in one transaction.

The built-in `SqliteTokenStore` in the
[relay's source](../packages/tab-mcp/src/store/sqlite.ts) follows exactly this plan and
is a complete example. Its schema is at version 10: 6 added the `app` column, 7 the
`bindings` table (DEC-231), 8 the tokens' `group_key` (DEC-232), 9 the bindings' `legacy`
column and the `hash_key` table (DEC-239), 10 the `trusts` table and the tokens'
`issuer` (iteration 55).
A file from before 6 is migrated when it is opened, and that step deletes every token in
it: they were made for addresses that no longer exist, so every AI app pairs again. The
steps to 7, 8 and 9 keep every token and every binding: at 9 the bindings of before are
marked `legacy` and keep working in their accounts' groups, with their group grants,
until their account signs in again (`mergeLegacyGroup`) or they end. A file at 9 stays
readable for relays from schema 6 on: one before 8 answers a group grant's requests as
for a page that is not open (no page has the address id `group:<group>`), and one it
refreshes loses its `group` and then reaches no browser, also after the upgrade again. A
relay at 8 ignores the `legacy` column and signs browsers in by account, as before; the
bindings it writes get the column's default, so the relay at 9 started again treats them
as sign-ins of before. After a rollback to a relay before 8, group grants therefore stop
until their AI apps sign in again; nothing else is lost (see
[Upgrading](self-hosting.md#upgrading)). Run the conformance suite
against your store before you use it.
