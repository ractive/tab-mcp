import { Database } from "bun:sqlite";
import { groupAddress } from "../address.ts";
import { summarizeGrants } from "./memory.ts";
import {
	type BindingRecord,
	type BindingSelector,
	type GrantSummary,
	type HashKeyCheck,
	type LegacyMerge,
	REKEYED_PREFIX,
	type RevokeOptions,
	type RevokeSelector,
	type TokenKind,
	type TokenRecord,
	type TokenStore,
	type TrustRecord,
} from "./types.ts";

const SCHEMA_VERSION = 11;
/**
 * The oldest schema a relay must know to use a file of this version safely,
 * kept in the file's `meta` table (review of PR 65). A relay refuses a file
 * whose value is above its own `SCHEMA_VERSION`: a later release that adds
 * a column an older relay would drop raises it, and older relays from this
 * one on refuse to open that file rather than quietly lose the column.
 * Version 6 added `app` (DEC-196): an older relay would drop it, and it
 * serves addresses that no longer exist. Version 7 added the `bindings`
 * table (DEC-231), which an older relay leaves alone. Version 8 added the
 * tokens' `group_key` (DEC-232); it stays 6 (coordinator for the owner,
 * 2026-11-26): an older relay fails closed on a group grant (its address id
 * `group:<key>` is no page's, so "not open"), and one it refreshes loses
 * its group and then reaches no browser, so after a rollback group grants
 * stop until their AI apps sign in again, and nothing else is lost.
 * Version 9 (DEC-239) keys groups by a verified e-mail address: the
 * bindings of before keep working, marked `legacy` (owner, 2026-12-18:
 * existing sign-ins keep working), until their account signs in again;
 * the `hash_key` table holds the key's check value. It stays 6 too: an
 * older relay ignores the table and the column, its bindings get the
 * column's default (`legacy`), and its account-keyed sign-ins work for it
 * as before; a relay of version 9 started on the file again merges them at
 * their account's next sign-in.
 * Version 10 (iteration 55) adds the `trusts` table and the tokens'
 * `issuer` (auto-connect). It stays 6: an older relay ignores the table,
 * and reads an auto-connect grant as a pairing-page group grant, which it
 * never refreshes (it has no refresh token).
 * Version 11 adds the `grant_names` table and the tokens' `browser`. It
 * stays 6: an older relay ignores both, and a grant it refreshes loses only
 * the hint which browser it was made with.
 */
const MIN_READER_VERSION = 6;
/** The reuse window of used refresh tokens (DEC-091), for the version 4 step. */
const REUSE_WINDOW_MS = 86_400_000;

interface Row {
	hash: string;
	kind: string;
	grant_id: string;
	address_id: string;
	app: string;
	client_id: string;
	client_name: string;
	scopes: string;
	grant_created_at: number;
	issued_at: number;
	expires_at: number;
	used_at: number | null;
	subject: string | null;
	client_auth: string | null;
	group_key: string | null;
	issuer: string | null;
	browser: string | null;
}

function toRecord(row: Row): TokenRecord {
	const record: TokenRecord = {
		hash: row.hash,
		kind: row.kind as TokenKind,
		grantId: row.grant_id,
		addressId: row.address_id,
		app: row.app,
		clientId: row.client_id,
		clientName: row.client_name,
		scopes: JSON.parse(row.scopes) as string[],
		grantCreatedAt: row.grant_created_at,
		issuedAt: row.issued_at,
		expiresAt: row.expires_at,
	};
	if (row.used_at !== null) record.usedAt = row.used_at;
	if (row.subject !== null) record.subject = row.subject;
	if (row.client_auth === "private_key_jwt")
		record.clientAuth = "private_key_jwt";
	if (row.group_key !== null) record.group = row.group_key;
	if (row.issuer !== null) record.issuer = row.issuer;
	if (row.browser !== null) record.browser = row.browser;
	return record;
}

interface BindingRow {
	address_id: string;
	group_key: string;
	member_id: string;
	provider: string;
	app: string;
	label: string;
	created_at: number;
	expires_at: number;
	legacy: number;
}

interface TrustRow {
	group_key: string;
	issuer: string;
	grant_seed: string;
	member_id: string;
	created_at: number;
}

function toTrust(row: TrustRow): TrustRecord {
	return {
		group: row.group_key,
		issuer: row.issuer,
		grantSeed: row.grant_seed,
		memberId: row.member_id,
		createdAt: row.created_at,
	};
}

function toBinding(row: BindingRow): BindingRecord {
	return {
		addressId: row.address_id,
		group: row.group_key,
		memberId: row.member_id,
		provider: row.provider,
		app: row.app,
		label: row.label,
		createdAt: row.created_at,
		expiresAt: row.expires_at,
		...(row.legacy === 1 ? { legacy: true as const } : {}),
	};
}

/**
 * Tokens in a SQLite file via `bun:sqlite` (the default store, DEC-030). Uses
 * WAL mode so another process (or a test) can read and write the same file.
 */
export class SqliteTokenStore implements TokenStore {
	readonly #db: Database;

	/** `path` is a file path, or `:memory:`. */
	constructor(path: string) {
		this.#db = new Database(path, { create: true, strict: true });
		this.#db.run("PRAGMA busy_timeout = 5000");
		if (path !== ":memory:") this.#db.run("PRAGMA journal_mode = WAL");
		this.#checkReader();
		this.#migrate();
		this.#db.run(`CREATE TABLE IF NOT EXISTS meta (
			key TEXT PRIMARY KEY,
			value INTEGER NOT NULL
		) STRICT`);
		this.#db
			.query(
				`INSERT INTO meta (key, value) VALUES ('min_reader_version', $v)
				ON CONFLICT (key) DO UPDATE SET value = max(value, excluded.value)`,
			)
			.run({ v: MIN_READER_VERSION });
	}

	/** Refuse a file that a newer relay marked as needing at least its schema. */
	#checkReader(): void {
		const table = this.#db
			.query(
				"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'",
			)
			.get();
		if (table === null) return;
		const row = this.#db
			.query("SELECT value FROM meta WHERE key = 'min_reader_version'")
			.get() as { value: number } | null;
		if (row !== null && row.value > SCHEMA_VERSION) {
			this.#db.close();
			throw new Error(
				`the token store file needs a newer relay (schema ${row.value}; this relay knows ${SCHEMA_VERSION})`,
			);
		}
	}

	#migrate(): void {
		const row = this.#db.query("PRAGMA user_version").get() as {
			user_version: number;
		};
		if (row.user_version >= SCHEMA_VERSION) return;
		this.#db.transaction(() => {
			// Version 2: tombstones of revoked grants and addresses.
			this.#db.run(`CREATE TABLE IF NOT EXISTS revocations (
				kind TEXT NOT NULL CHECK (kind IN ('grant', 'address')),
				id TEXT NOT NULL,
				at INTEGER NOT NULL,
				keep_until INTEGER NOT NULL,
				PRIMARY KEY (kind, id)
			) STRICT`);
			this.#db.run(`CREATE TABLE IF NOT EXISTS tokens (
				hash TEXT PRIMARY KEY,
				kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
				grant_id TEXT NOT NULL,
				address_id TEXT NOT NULL,
				client_id TEXT NOT NULL,
				client_name TEXT NOT NULL,
				scopes TEXT NOT NULL,
				grant_created_at INTEGER NOT NULL,
				issued_at INTEGER NOT NULL,
				expires_at INTEGER NOT NULL,
				used_at INTEGER,
				subject TEXT,
				client_auth TEXT,
				app TEXT NOT NULL DEFAULT '',
				group_key TEXT,
				issuer TEXT,
				browser TEXT
			) STRICT`);
			// Version 3: the subject of identity-bound grants (DEC-077).
			const columns = this.#db.query("PRAGMA table_info(tokens)").all() as {
				name: string;
			}[];
			if (!columns.some((c) => c.name === "subject")) {
				this.#db.run("ALTER TABLE tokens ADD COLUMN subject TEXT");
			}
			// Version 5: the client authentication binding of a grant, and the
			// used client assertion ids (DEC-106).
			if (!columns.some((c) => c.name === "client_auth")) {
				this.#db.run("ALTER TABLE tokens ADD COLUMN client_auth TEXT");
			}
			// Version 6: the app of a grant's address (DEC-196). Tokens from
			// before it were for addresses that no longer exist, so they go:
			// none could be used, and a refresh would keep making more of them.
			if (!columns.some((c) => c.name === "app")) {
				this.#db.run("DELETE FROM tokens");
				this.#db.run(
					"ALTER TABLE tokens ADD COLUMN app TEXT NOT NULL DEFAULT ''",
				);
			}
			// Version 7: browsers' sign-ins (DEC-231). A table of its own, so
			// the rows of the tokens table stay as they are.
			this.#db.run(`CREATE TABLE IF NOT EXISTS bindings (
				address_id TEXT PRIMARY KEY,
				group_key TEXT NOT NULL,
				member_id TEXT NOT NULL UNIQUE,
				provider TEXT NOT NULL,
				app TEXT NOT NULL,
				label TEXT NOT NULL,
				created_at INTEGER NOT NULL,
				expires_at INTEGER NOT NULL
			) STRICT`);
			this.#db.run(
				"CREATE INDEX IF NOT EXISTS bindings_group ON bindings (group_key)",
			);
			// Version 8: group grants (DEC-232). Rows without a group stay
			// page grants, as before.
			if (!columns.some((c) => c.name === "group_key")) {
				this.#db.run("ALTER TABLE tokens ADD COLUMN group_key TEXT");
			}
			// Version 10: groups' trusts of issuers, and the issuer of an
			// auto-connect grant (iteration 55).
			this.#db.run(`CREATE TABLE IF NOT EXISTS trusts (
				group_key TEXT NOT NULL,
				issuer TEXT NOT NULL,
				grant_seed TEXT NOT NULL,
				member_id TEXT NOT NULL,
				created_at INTEGER NOT NULL,
				PRIMARY KEY (group_key, issuer)
			) STRICT`);
			if (!columns.some((c) => c.name === "issuer")) {
				this.#db.run("ALTER TABLE tokens ADD COLUMN issuer TEXT");
			}
			// Version 11: the browser a grant was made with, and the names
			// users gave grants. By grant, not by token: a refresh that runs
			// while a grant is renamed cannot bring the old name back.
			if (!columns.some((c) => c.name === "browser")) {
				this.#db.run("ALTER TABLE tokens ADD COLUMN browser TEXT");
			}
			this.#db.run(`CREATE TABLE IF NOT EXISTS grant_names (
				grant_id TEXT PRIMARY KEY,
				label TEXT NOT NULL,
				keep_ms INTEGER NOT NULL,
				keep_until INTEGER NOT NULL
			) STRICT`);
			// Version 9: groups are verified e-mail addresses (DEC-239). The
			// bindings of before are keyed by account and keep working: they
			// are marked `legacy`, and their account's next sign-in moves them
			// and the group's grants into the address's group
			// (`mergeLegacyGroup`). The column's default is 1, so a binding
			// that an older relay writes into this file (a rollback) is one
			// of them too; this relay always writes it.
			const bindingColumns = this.#db
				.query("PRAGMA table_info(bindings)")
				.all() as { name: string }[];
			if (!bindingColumns.some((c) => c.name === "legacy")) {
				this.#db.run(
					"ALTER TABLE bindings ADD COLUMN legacy INTEGER NOT NULL DEFAULT 1",
				);
			}
			this.#db.run(`CREATE TABLE IF NOT EXISTS hash_key (
				id INTEGER PRIMARY KEY CHECK (id = 1),
				check_value TEXT NOT NULL
			) STRICT`);
			this.#db.run(`CREATE TABLE IF NOT EXISTS nonces (
				key TEXT PRIMARY KEY,
				expires_at INTEGER NOT NULL
			) STRICT`);
			this.#db.run(
				"CREATE INDEX IF NOT EXISTS tokens_grant ON tokens (grant_id)",
			);
			this.#db.run(
				"CREATE INDEX IF NOT EXISTS tokens_address ON tokens (address_id)",
			);
			this.#db.run(
				"CREATE INDEX IF NOT EXISTS tokens_expires ON tokens (expires_at)",
			);
			// Version 4: refresh tokens used before the upgrade get the reuse
			// window that markUsed now gives (DEC-091), so they go too. Only
			// from files before it: a later step leaves the tokens alone.
			if (row.user_version < 4) {
				this.#db
					.query(
						`UPDATE tokens SET expires_at = min(expires_at, used_at + $window)
						WHERE kind = 'refresh' AND used_at IS NOT NULL`,
					)
					.run({ window: REUSE_WINDOW_MS });
			}
			this.#db.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
		})();
	}

	/** End every binding (`REKEYED_PREFIX`), delete every group grant and every trust. */
	#rekey(): void {
		this.#db
			.query("UPDATE bindings SET group_key = $prefix || member_id")
			.run({ prefix: REKEYED_PREFIX });
		this.#db.run("DELETE FROM tokens WHERE group_key IS NOT NULL");
		this.#db.run(`DELETE FROM grant_names WHERE NOT EXISTS
			(SELECT 1 FROM tokens WHERE tokens.grant_id = grant_names.grant_id)`);
		this.#db.run("DELETE FROM trusts");
	}

	/** Kept, compared and, if another, rekeyed in one transaction (DEC-239). */
	async checkHashKey(check: string): Promise<HashKeyCheck> {
		return this.#db.transaction((): HashKeyCheck => {
			const row = this.#db
				.query("SELECT check_value FROM hash_key WHERE id = 1")
				.get() as { check_value: string } | null;
			if (row?.check_value === check) return "same";
			this.#db
				.query(
					`INSERT INTO hash_key (id, check_value) VALUES (1, $check)
					ON CONFLICT (id) DO UPDATE SET check_value = excluded.check_value`,
				)
				.run({ check });
			if (row === null) return "first";
			this.#rekey();
			return "changed";
		})();
	}

	/** An account's group of before joins its address's group, in one transaction (DEC-239). */
	async mergeLegacyGroup(
		from: string,
		to: string,
		maxMembers: number,
		now: number,
	): Promise<LegacyMerge | "full"> {
		return this.#db.transaction((): LegacyMerge | "full" => {
			const moving = this.#db
				.query(
					`SELECT * FROM bindings WHERE group_key = $from AND legacy = 1
					AND expires_at > $now ORDER BY created_at, member_id`,
				)
				.all({ from, now }) as BindingRow[];
			const there = this.#db
				.query(
					`SELECT count(*) AS n FROM bindings WHERE group_key = $to
					AND expires_at > $now`,
				)
				.get({ to, now }) as { n: number };
			if (moving.length > 0 && moving.length + there.n > maxMembers) {
				return "full";
			}
			this.#db
				.query(
					`UPDATE bindings SET group_key = $to, legacy = 0
					WHERE group_key = $from AND legacy = 1 AND expires_at > $now`,
				)
				.run({ from, to, now });
			const tokens = this.#db
				.query(
					`UPDATE tokens SET group_key = $to, address_id = $address
					WHERE group_key = $from`,
				)
				.run({ from, to, address: groupAddress(to) }).changes;
			return {
				bindings: moving.map((row) =>
					toBinding({ ...row, group_key: to, legacy: 0 }),
				),
				tokens,
			};
		})();
	}

	async put(r: TokenRecord): Promise<boolean> {
		return this.#db.transaction(() => {
			const revoked = this.#db
				.query(
					`SELECT 1 FROM revocations WHERE (kind = 'grant' AND id = $grant_id)
					OR (kind = 'address' AND id = $address_id AND at >= $created)`,
				)
				.get({
					grant_id: r.grantId,
					address_id: r.addressId,
					created: r.grantCreatedAt,
				});
			if (revoked !== null) return false;
			this.#insert(r);
			return true;
		})();
	}

	#insert(r: TokenRecord): void {
		this.#db
			.query(
				`INSERT OR REPLACE INTO tokens (hash, kind, grant_id, address_id, client_id,
				client_name, scopes, grant_created_at, issued_at, expires_at, used_at, subject,
				client_auth, app, group_key, issuer, browser)
				VALUES ($hash, $kind, $grant_id, $address_id, $client_id, $client_name,
				$scopes, $grant_created_at, $issued_at, $expires_at, $used_at, $subject,
				$client_auth, $app, $group_key, $issuer, $browser)`,
			)
			.run({
				hash: r.hash,
				kind: r.kind,
				grant_id: r.grantId,
				address_id: r.addressId,
				client_id: r.clientId,
				client_name: r.clientName,
				scopes: JSON.stringify(r.scopes),
				grant_created_at: r.grantCreatedAt,
				issued_at: r.issuedAt,
				expires_at: r.expiresAt,
				used_at: r.usedAt ?? null,
				subject: r.subject ?? null,
				client_auth: r.clientAuth ?? null,
				app: r.app,
				group_key: r.group ?? null,
				issuer: r.issuer ?? null,
				browser: r.browser ?? null,
			});
	}

	async get(hash: string): Promise<TokenRecord | undefined> {
		const row = this.#db
			.query("SELECT * FROM tokens WHERE hash = $hash")
			.get({ hash }) as Row | null;
		return row === null ? undefined : toRecord(row);
	}

	async markUsed(
		hash: string,
		now: number,
		keepUntil: number,
	): Promise<boolean> {
		const result = this.#db
			.query(
				`UPDATE tokens SET used_at = $now, expires_at = min(expires_at, $keep_until)
				WHERE hash = $hash AND used_at IS NULL`,
			)
			.run({ hash, now, keep_until: keepUntil });
		return result.changes === 1;
	}

	async revoke(
		selector: RevokeSelector,
		options: RevokeOptions,
	): Promise<number> {
		return this.#db.transaction(() => {
			this.#db
				.query(
					`INSERT INTO revocations (kind, id, at, keep_until) VALUES ($kind, $id, $at, $until)
					ON CONFLICT (kind, id) DO UPDATE SET at = max(at, excluded.at),
					keep_until = max(keep_until, excluded.keep_until)`,
				)
				.run({
					kind: "grantId" in selector ? "grant" : "address",
					id: "grantId" in selector ? selector.grantId : selector.addressId,
					at: options.now,
					until: options.keepUntil,
				});
			return this.#delete(selector);
		})();
	}

	#delete(selector: RevokeSelector): number {
		if ("grantId" in selector) {
			this.#db
				.query("DELETE FROM grant_names WHERE grant_id = $id")
				.run({ id: selector.grantId });
		} else {
			this.#db
				.query(
					`DELETE FROM grant_names WHERE grant_id IN
					(SELECT grant_id FROM tokens WHERE address_id = $id)`,
				)
				.run({ id: selector.addressId });
		}
		const result =
			"grantId" in selector
				? this.#db
						.query("DELETE FROM tokens WHERE grant_id = $id")
						.run({ id: selector.grantId })
				: this.#db
						.query("DELETE FROM tokens WHERE address_id = $id")
						.run({ id: selector.addressId });
		return result.changes;
	}

	async listGrants(addressId: string, now: number): Promise<GrantSummary[]> {
		const rows = this.#db
			.query(
				`SELECT tokens.*, grant_names.label AS label FROM tokens
				LEFT JOIN grant_names ON grant_names.grant_id = tokens.grant_id
				WHERE address_id = $addressId AND expires_at > $now
				AND (kind = 'access' OR used_at IS NULL)`,
			)
			.all({ addressId, now }) as (Row & { label: string | null })[];
		const labels = new Map(rows.map((r) => [r.grant_id, r.label]));
		return summarizeGrants(
			rows.map(toRecord),
			now,
			(grantId) => labels.get(grantId) ?? undefined,
		);
	}

	async renameGrant(
		addressId: string,
		grantId: string,
		label: string | undefined,
		now: number,
		keepMs: number,
	): Promise<boolean> {
		return this.#db.transaction(() => {
			const live = this.#db
				.query(
					`SELECT 1 FROM tokens WHERE address_id = $address_id
					AND grant_id = $grant_id AND expires_at > $now
					AND (kind = 'access' OR used_at IS NULL)`,
				)
				.get({ address_id: addressId, grant_id: grantId, now });
			if (live === null) return false;
			if (label === undefined) {
				this.#db
					.query("DELETE FROM grant_names WHERE grant_id = $grant_id")
					.run({ grant_id: grantId });
			} else {
				this.#db
					.query(
						`INSERT OR REPLACE INTO grant_names (grant_id, label, keep_ms, keep_until)
						VALUES ($grant_id, $label, $keep_ms, $keep_until)`,
					)
					.run({
						grant_id: grantId,
						label,
						keep_ms: keepMs,
						keep_until: now + keepMs,
					});
			}
			return true;
		})();
	}

	async deleteExpired(now: number): Promise<number> {
		this.#db
			.query("DELETE FROM revocations WHERE keep_until <= $now")
			.run({ now });
		this.#db.query("DELETE FROM nonces WHERE expires_at <= $now").run({ now });
		this.#db
			.query("DELETE FROM bindings WHERE expires_at <= $now")
			.run({ now });
		this.#db
			.query(
				`DELETE FROM trusts WHERE NOT EXISTS (SELECT 1 FROM bindings
				WHERE bindings.group_key = trusts.group_key AND bindings.expires_at > $now)`,
			)
			.run({ now });
		// Before the expired tokens go: they too say the grant was in use.
		this.#db
			.query(
				`UPDATE grant_names SET keep_until = $now + keep_ms WHERE EXISTS
				(SELECT 1 FROM tokens WHERE tokens.grant_id = grant_names.grant_id)`,
			)
			.run({ now });
		const deleted = this.#db
			.query("DELETE FROM tokens WHERE expires_at <= $now")
			.run({ now }).changes;
		this.#db
			.query(
				`DELETE FROM grant_names WHERE keep_until <= $now AND NOT EXISTS
				(SELECT 1 FROM tokens WHERE tokens.grant_id = grant_names.grant_id)`,
			)
			.run({ now });
		return deleted;
	}

	/** One statement: inserted, or an expired entry replaced; a live one stays. */
	async claimNonce(
		key: string,
		expiresAt: number,
		now: number,
	): Promise<boolean> {
		const result = this.#db
			.query(
				`INSERT INTO nonces (key, expires_at) VALUES ($key, $expires_at)
				ON CONFLICT (key) DO UPDATE SET expires_at = excluded.expires_at
				WHERE nonces.expires_at <= $now`,
			)
			.run({ key, expires_at: expiresAt, now });
		return result.changes === 1;
	}

	/** Counted and written in one transaction, so the group's last place goes once. */
	async putBinding(
		record: BindingRecord,
		maxMembers: number,
		now: number,
	): Promise<"ok" | "full"> {
		return this.#db.transaction(() => {
			const row = this.#db
				.query(
					`SELECT count(*) AS n FROM bindings WHERE group_key = $group
					AND address_id != $address_id AND expires_at > $now`,
				)
				.get({
					group: record.group,
					address_id: record.addressId,
					now,
				}) as { n: number };
			if (row.n >= maxMembers) return "full" as const;
			this.#db
				.query(
					`INSERT OR REPLACE INTO bindings (address_id, group_key, member_id,
					provider, app, label, created_at, expires_at, legacy)
					VALUES ($address_id, $group, $member_id, $provider, $app, $label,
					$created_at, $expires_at, $legacy)`,
				)
				.run({
					address_id: record.addressId,
					group: record.group,
					member_id: record.memberId,
					provider: record.provider,
					app: record.app,
					label: record.label,
					created_at: record.createdAt,
					expires_at: record.expiresAt,
					legacy: record.legacy === true ? 1 : 0,
				});
			return "ok" as const;
		})();
	}

	async getBinding(
		addressId: string,
		now: number,
	): Promise<BindingRecord | undefined> {
		const row = this.#db
			.query(
				"SELECT * FROM bindings WHERE address_id = $id AND expires_at > $now",
			)
			.get({ id: addressId, now }) as BindingRow | null;
		return row === null ? undefined : toBinding(row);
	}

	async listBindings(group: string, now: number): Promise<BindingRecord[]> {
		const rows = this.#db
			.query(
				`SELECT * FROM bindings WHERE group_key = $group AND expires_at > $now
				ORDER BY created_at, member_id`,
			)
			.all({ group, now }) as BindingRow[];
		return rows.map(toBinding);
	}

	async renameBinding(
		group: string,
		memberId: string,
		label: string,
		now: number,
	): Promise<boolean> {
		const result = this.#db
			.query(
				`UPDATE bindings SET label = $label WHERE group_key = $group
				AND member_id = $member_id AND expires_at > $now`,
			)
			.run({ label, group, member_id: memberId, now });
		return result.changes === 1;
	}

	async deleteBinding(
		selector: BindingSelector,
	): Promise<BindingRecord | undefined> {
		const row = (
			"addressId" in selector
				? this.#db
						.query("DELETE FROM bindings WHERE address_id = $id RETURNING *")
						.get({ id: selector.addressId })
				: this.#db
						.query(
							`DELETE FROM bindings WHERE group_key = $group
							AND member_id = $member_id RETURNING *`,
						)
						.get({ group: selector.group, member_id: selector.memberId })
		) as BindingRow | null;
		return row === null ? undefined : toBinding(row);
	}

	/** Counted and inserted in one transaction, so a group's last place goes once. */
	async putTrust(
		record: TrustRecord,
		maxPerGroup: number,
	): Promise<"ok" | "exists" | "full"> {
		return this.#db.transaction(() => {
			const exists = this.#db
				.query(
					"SELECT 1 FROM trusts WHERE group_key = $group AND issuer = $issuer",
				)
				.get({ group: record.group, issuer: record.issuer });
			if (exists !== null) return "exists" as const;
			const row = this.#db
				.query("SELECT count(*) AS n FROM trusts WHERE group_key = $group")
				.get({ group: record.group }) as { n: number };
			if (row.n >= maxPerGroup) return "full" as const;
			this.#db
				.query(
					`INSERT INTO trusts (group_key, issuer, grant_seed, member_id, created_at)
					VALUES ($group, $issuer, $seed, $member, $created)`,
				)
				.run({
					group: record.group,
					issuer: record.issuer,
					seed: record.grantSeed,
					member: record.memberId,
					created: record.createdAt,
				});
			return "ok" as const;
		})();
	}

	async getTrust(
		group: string,
		issuer: string,
	): Promise<TrustRecord | undefined> {
		const row = this.#db
			.query(
				"SELECT * FROM trusts WHERE group_key = $group AND issuer = $issuer",
			)
			.get({ group, issuer }) as TrustRow | null;
		return row === null ? undefined : toTrust(row);
	}

	async listTrusts(group: string): Promise<TrustRecord[]> {
		const rows = this.#db
			.query(
				"SELECT * FROM trusts WHERE group_key = $group ORDER BY created_at, issuer",
			)
			.all({ group }) as TrustRow[];
		return rows.map(toTrust);
	}

	async deleteTrust(
		group: string,
		issuer: string,
	): Promise<TrustRecord | undefined> {
		const row = this.#db
			.query(
				"DELETE FROM trusts WHERE group_key = $group AND issuer = $issuer RETURNING *",
			)
			.get({ group, issuer }) as TrustRow | null;
		return row === null ? undefined : toTrust(row);
	}

	async close(): Promise<void> {
		this.#db.close();
	}
}
