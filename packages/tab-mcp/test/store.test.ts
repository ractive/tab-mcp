import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryTokenStore } from "../src/store/memory.ts";
import { SqliteTokenStore } from "../src/store/sqlite.ts";
import { tokenStoreConformance } from "../src/testing.ts";

const dir = mkdtempSync(join(tmpdir(), "tab-mcp-store-"));
let n = 0;
afterAll(() => rmSync(dir, { recursive: true, force: true }));

tokenStoreConformance("MemoryTokenStore", () => new MemoryTokenStore());
tokenStoreConformance(
	"SqliteTokenStore (:memory:)",
	() => new SqliteTokenStore(":memory:"),
);
tokenStoreConformance(
	"SqliteTokenStore (file)",
	() => new SqliteTokenStore(join(dir, `t${++n}.db`)),
);

test("review of PR 32: opening a version 3 file cuts used refresh tokens to the 24-hour window", async () => {
	const path = join(dir, "v3.db");
	const day = 86_400_000;
	const used = 1_800_000_000_000;
	const store = new SqliteTokenStore(path);
	const base = {
		grantId: "g1",
		addressId: "a1",
		app: "app",
		clientId: "c",
		clientName: "C",
		scopes: ["tools"],
		grantCreatedAt: 1,
		issuedAt: 1,
	};
	await store.put({
		...base,
		hash: "used",
		kind: "refresh",
		expiresAt: used + 30 * day,
		usedAt: used,
	});
	await store.put({
		...base,
		hash: "live",
		kind: "refresh",
		expiresAt: used + 30 * day,
	});
	await store.put({
		...base,
		hash: "soon",
		kind: "refresh",
		expiresAt: used + 1000,
		usedAt: used,
	});
	await store.close();
	const db = new Database(path, { strict: true });
	db.run("PRAGMA user_version = 3");
	db.close();
	const reopened = new SqliteTokenStore(path);
	expect((await reopened.get("used"))?.expiresAt).toBe(used + day);
	expect((await reopened.get("live"))?.expiresAt).toBe(used + 30 * day);
	expect((await reopened.get("soon"))?.expiresAt).toBe(used + 1000);
	await reopened.close();
});

test("review of PR 65: the file records the oldest relay schema that may open it, and a newer value is refused", async () => {
	const path = join(dir, "min-reader.db");
	const store = new SqliteTokenStore(path);
	await store.close();
	const db = new Database(path, { strict: true });
	expect(
		db.query("SELECT value FROM meta WHERE key = 'min_reader_version'").get(),
	).toEqual({ value: 6 });
	expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 11 });
	// A later release marks the file as needing schema 12.
	db.run("UPDATE meta SET value = 12 WHERE key = 'min_reader_version'");
	db.close();
	expect(() => new SqliteTokenStore(path)).toThrow(/needs a newer relay/);
	// Opening never lowers it.
	const again = new Database(path, { strict: true });
	expect(
		again
			.query("SELECT value FROM meta WHERE key = 'min_reader_version'")
			.get(),
	).toEqual({ value: 12 });
	again.close();
});

/** The tables as a relay of schema 5 made them: no `app` column (before DEC-196). */
function schema5File(path: string): Database {
	const old = new Database(path, { create: true, strict: true });
	old.run(`CREATE TABLE revocations (
		kind TEXT NOT NULL CHECK (kind IN ('grant', 'address')),
		id TEXT NOT NULL, at INTEGER NOT NULL, keep_until INTEGER NOT NULL,
		PRIMARY KEY (kind, id)) STRICT`);
	old.run(`CREATE TABLE tokens (hash TEXT PRIMARY KEY,
		kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
		grant_id TEXT NOT NULL, address_id TEXT NOT NULL, client_id TEXT NOT NULL,
		client_name TEXT NOT NULL, scopes TEXT NOT NULL, grant_created_at INTEGER NOT NULL,
		issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER,
		subject TEXT, client_auth TEXT) STRICT`);
	old.run(`CREATE TABLE nonces (key TEXT PRIMARY KEY,
		expires_at INTEGER NOT NULL) STRICT`);
	old.run("CREATE INDEX tokens_grant ON tokens (grant_id)");
	old.run("CREATE INDEX tokens_address ON tokens (address_id)");
	old.run("CREATE INDEX tokens_expires ON tokens (expires_at)");
	old.run(`CREATE TABLE meta (key TEXT PRIMARY KEY,
		value INTEGER NOT NULL) STRICT`);
	old.run("INSERT INTO meta (key, value) VALUES ('min_reader_version', 5)");
	old.run("PRAGMA user_version = 5");
	return old;
}

test("a schema 5 file opens and gains the app column; its tokens go, as they were for addresses that no longer exist (DEC-196)", async () => {
	const path = join(dir, "v5.db");
	const old = schema5File(path);
	old.run(
		`INSERT INTO tokens VALUES ('h1', 'access', 'g1', 'a1', 'c', 'C', '["tools"]', 1, 1, 9999999999999, NULL, 'who', 'private_key_jwt')`,
	);
	old.run(
		`INSERT INTO tokens VALUES ('h2', 'refresh', 'g1', 'a1', 'c', 'C', '["tools"]', 1, 1, 9999999999999, NULL, NULL, NULL)`,
	);
	old.close();

	const store = new SqliteTokenStore(path);
	// Neither could be used at any address, and the refresh token would keep
	// making more of them: none is left to list as a connected AI app.
	expect(await store.get("h1")).toBeUndefined();
	expect(await store.get("h2")).toBeUndefined();
	expect(await store.listGrants("a1", Date.now())).toEqual([]);
	// New tokens in the same file keep their app.
	const fresh = {
		hash: "h3",
		kind: "access" as const,
		grantId: "g2",
		addressId: "a1",
		app: "my-app",
		clientId: "c",
		clientName: "C",
		scopes: ["tools"],
		grantCreatedAt: 1,
		issuedAt: 1,
		expiresAt: 9999999999999,
	};
	expect(await store.put(fresh)).toBe(true);
	expect(await store.get("h3")).toEqual(fresh);
	await store.close();

	const db = new Database(path, { strict: true });
	expect(
		(db.query("PRAGMA table_info(tokens)").all() as { name: string }[]).map(
			(c) => c.name,
		),
	).toContain("app");
	expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 11 });
	// A relay of schema 5 would drop the column on write: it must refuse the file.
	expect(
		db.query("SELECT value FROM meta WHERE key = 'min_reader_version'").get(),
	).toEqual({ value: 6 });
	db.close();

	// Opening again changes nothing: the step runs once, and deletes nothing more.
	const again = new SqliteTokenStore(path);
	expect((await again.get("h3"))?.app).toBe("my-app");
	await again.close();
});

test("the app is stored in the file: it survives closing and opening, and replacing a record replaces it", async () => {
	const path = join(dir, "app.db");
	const record = {
		hash: "h",
		kind: "access" as const,
		grantId: "g",
		addressId: "a",
		app: "calc-2",
		clientId: "c",
		clientName: "C",
		scopes: ["tools"],
		grantCreatedAt: 1,
		issuedAt: 1,
		expiresAt: 9999999999999,
	};
	const store = new SqliteTokenStore(path);
	await store.put(record);
	await store.put({ ...record, hash: "longest", app: "a".repeat(32) });
	await store.close();
	const reopened = new SqliteTokenStore(path);
	expect(await reopened.get("h")).toEqual(record);
	expect((await reopened.get("longest"))?.app).toBe("a".repeat(32));
	await reopened.put({ ...record, app: "other" });
	expect((await reopened.get("h"))?.app).toBe("other");
	await reopened.close();
});

test("a version 2 SQLite file gains the subject, client_auth and app columns; its tokens go with the step to 6", async () => {
	const path = join(dir, "v2.db");
	const old = new Database(path, { create: true, strict: true });
	old.run(`CREATE TABLE revocations (
		kind TEXT NOT NULL CHECK (kind IN ('grant', 'address')),
		id TEXT NOT NULL, at INTEGER NOT NULL, keep_until INTEGER NOT NULL,
		PRIMARY KEY (kind, id)) STRICT`);
	old.run(`CREATE TABLE tokens (hash TEXT PRIMARY KEY,
		kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
		grant_id TEXT NOT NULL, address_id TEXT NOT NULL, client_id TEXT NOT NULL,
		client_name TEXT NOT NULL, scopes TEXT NOT NULL, grant_created_at INTEGER NOT NULL,
		issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER) STRICT`);
	old.run(
		`INSERT INTO tokens VALUES ('h1', 'access', 'g1', 'a1', 'c', 'C', '["tools"]', 1, 1, 9999999999999, NULL)`,
	);
	old.run("PRAGMA user_version = 2");
	old.close();
	const store = new SqliteTokenStore(path);
	// Its tokens were for addresses that no longer exist (DEC-196).
	expect(await store.get("h1")).toBeUndefined();
	const got = {
		hash: "h1",
		kind: "access" as const,
		grantId: "g1",
		addressId: "a1",
		app: "my-app",
		clientId: "c",
		clientName: "C",
		scopes: ["tools"],
		grantCreatedAt: 1,
		issuedAt: 1,
		expiresAt: 9999999999999,
	};
	await store.put({
		...got,
		hash: "h2",
		subject: "k",
	});
	expect((await store.get("h2"))?.subject).toBe("k");
	// Version 5 (DEC-106): the binding and the nonce table.
	await store.put({
		...(got as NonNullable<typeof got>),
		hash: "h3",
		clientAuth: "private_key_jwt",
	});
	expect((await store.get("h3"))?.clientAuth).toBe("private_key_jwt");
	expect(await store.claimNonce("n", 2000, 1000)).toBe(true);
	expect(await store.claimNonce("n", 2000, 1001)).toBe(false);
	await store.close();
});

test("DEC-231: a schema 6 file opens with a bindings table; its tokens stay as they were", async () => {
	const path = join(dir, "v6.db");
	const record = {
		hash: "h6",
		kind: "refresh" as const,
		grantId: "g6",
		addressId: "a6",
		app: "my-app",
		clientId: "c",
		clientName: "C",
		scopes: ["tools"],
		grantCreatedAt: 1,
		issuedAt: 1,
		expiresAt: 9_999_999_999_999,
		usedAt: 5,
	};
	const v6 = new SqliteTokenStore(path);
	await v6.put(record);
	await v6.close();
	// As a relay of schema 6 left it: no bindings table, user_version 6.
	const old = new Database(path, { strict: true });
	old.run("DROP TABLE bindings");
	old.run("PRAGMA user_version = 6");
	old.close();

	const store = new SqliteTokenStore(path);
	// Untouched, the used refresh token's expiry too (the step to 4 is not run again).
	expect(await store.get("h6")).toEqual(record);
	const binding = {
		addressId: "a6",
		group: "grp",
		memberId: "m_1",
		provider: "github",
		app: "my-app",
		label: "Chrome on macOS",
		createdAt: 10,
		expiresAt: 9_999_999_999_999,
	};
	expect(await store.putBinding(binding, 16, 10)).toBe("ok");
	await store.close();
	const db = new Database(path, { strict: true });
	expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 11 });
	expect(
		db.query("SELECT value FROM meta WHERE key = 'min_reader_version'").get(),
	).toEqual({ value: 6 });
	db.close();
	const again = new SqliteTokenStore(path);
	expect(await again.getBinding("a6", 10)).toEqual(binding);
	await again.close();
});

test("DEC-232: a schema 7 file gains the tokens' group; its tokens stay page grants, and older relays may still open it", async () => {
	const path = join(dir, "v7.db");
	const page = {
		hash: "h7",
		kind: "access" as const,
		grantId: "g7",
		addressId: "a7",
		app: "my-app",
		clientId: "c",
		clientName: "C",
		scopes: ["tools"],
		grantCreatedAt: 1,
		issuedAt: 1,
		expiresAt: 9_999_999_999_999,
	};
	const v7 = new Database(path, { create: true, strict: true });
	v7.run(`CREATE TABLE tokens (hash TEXT PRIMARY KEY,
		kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
		grant_id TEXT NOT NULL, address_id TEXT NOT NULL, client_id TEXT NOT NULL,
		client_name TEXT NOT NULL, scopes TEXT NOT NULL, grant_created_at INTEGER NOT NULL,
		issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER,
		subject TEXT, client_auth TEXT, app TEXT NOT NULL DEFAULT '') STRICT`);
	v7.run(
		`INSERT INTO tokens VALUES ('h7', 'access', 'g7', 'a7', 'c', 'C', '["tools"]', 1, 1, 9999999999999, NULL, NULL, NULL, 'my-app')`,
	);
	v7.run("PRAGMA user_version = 7");
	v7.close();

	const store = new SqliteTokenStore(path);
	expect(await store.get("h7")).toEqual(page);
	const grant = {
		...page,
		hash: "hg",
		grantId: "gg",
		addressId: "group:grp",
		group: "grp",
	};
	expect(await store.put(grant)).toBe(true);
	expect(await store.get("hg")).toEqual(grant);
	await store.close();
	const db = new Database(path, { strict: true });
	expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 11 });
	// Readable by relays from schema 6 on (coordinator for the owner,
	// 2026-11-26): an older relay fails closed on a group grant.
	expect(
		db.query("SELECT value FROM meta WHERE key = 'min_reader_version'").get(),
	).toEqual({ value: 6 });
	// A group grant refreshed by a relay of schema 7 is written without the
	// group: it keeps the group's address id, which no page has.
	db.run(
		`INSERT INTO tokens (hash, kind, grant_id, address_id, client_id, client_name, scopes,
		grant_created_at, issued_at, expires_at, app)
		VALUES ('hold', 'access', 'gg', 'group:grp', 'c', 'C', '["tools"]', 1, 1, 9999999999999, 'my-app')`,
	);
	db.close();
	const again = new SqliteTokenStore(path);
	const old = await again.get("hold");
	expect(old?.addressId).toBe("group:grp");
	expect(old !== undefined && "group" in old).toBe(false);
	await again.close();
});

test("DEC-239: a schema 8 file goes to 9: its bindings keep working, marked legacy, and its grants stay; a merge moves them; older relays may still open it, and what they write is legacy", async () => {
	const path = join(dir, "v8.db");
	const first = new SqliteTokenStore(path);
	await first.close();
	// A file as a relay of schema 8 left it: account-keyed bindings and a group grant.
	const v8 = new Database(path, { strict: true });
	v8.run("ALTER TABLE bindings DROP COLUMN legacy");
	v8.run("DROP TABLE hash_key");
	v8.run("PRAGMA user_version = 8");
	v8.run(
		`INSERT INTO bindings VALUES ('addr-1', 'account-key', 'm_1', 'github', 'tab-mcp-extension', 'Chrome', 1, 9999999999999)`,
	);
	v8.run(
		`INSERT INTO tokens (hash, kind, grant_id, address_id, client_id, client_name, scopes,
		grant_created_at, issued_at, expires_at, app, group_key)
		VALUES ('hg', 'access', 'gg', 'group:account-key', 'c', 'C', '["tools"]', 1, 1, 9999999999999, 'tab-mcp-extension', 'account-key'),
		('hp', 'access', 'gp', 'a1', 'c', 'C', '["tools"]', 1, 1, 9999999999999, 'my-app', NULL)`,
	);
	v8.close();

	const store = new SqliteTokenStore(path);
	const before = {
		addressId: "addr-1",
		group: "account-key",
		memberId: "m_1",
		provider: "github",
		app: "tab-mcp-extension",
		label: "Chrome",
		createdAt: 1,
		expiresAt: 9_999_999_999_999,
		legacy: true as const,
	};
	expect(await store.getBinding("addr-1", 2)).toEqual(before);
	expect(await store.listBindings("account-key", 2)).toEqual([before]);
	expect((await store.get("hg"))?.group).toBe("account-key");
	expect((await store.get("hp"))?.grantId).toBe("gp");
	// The key's check value: first kept, then the same; nothing is ended.
	expect(await store.checkHashKey("check")).toBe("first");
	expect(await store.checkHashKey("check")).toBe("same");
	expect((await store.getBinding("addr-1", 2))?.group).toBe("account-key");
	await store.close();
	const db = new Database(path, { strict: true });
	expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 11 });
	expect(
		db.query("SELECT value FROM meta WHERE key = 'min_reader_version'").get(),
	).toEqual({ value: 6 });
	// A relay of schema 8 started on the file (a rollback) signs a browser
	// in by account, without the column: the binding is legacy.
	db.run(
		`INSERT OR REPLACE INTO bindings (address_id, group_key, member_id, provider, app, label, created_at, expires_at)
		VALUES ('addr-3', 'account-key', 'm_3', 'github', 'tab-mcp-extension', 'Edge', 2, 9999999999999)`,
	);
	db.close();
	const again = new SqliteTokenStore(path);
	expect((await again.getBinding("addr-3", 4))?.legacy).toBe(true);
	// A binding this relay makes is not.
	await again.putBinding(
		{
			addressId: "addr-2",
			group: "email-key",
			memberId: "m_2",
			provider: "google",
			app: "tab-mcp-extension",
			label: "Firefox",
			createdAt: 3,
			expiresAt: 9_999_999_999_999,
		},
		16,
		3,
	);
	await again.close();
	const third = new SqliteTokenStore(path);
	const made = await third.getBinding("addr-2", 4);
	expect(made?.group).toBe("email-key");
	expect(made !== undefined && "legacy" in made).toBe(false);
	// The account signs in again: its group of before joins the address's.
	const merged = await third.mergeLegacyGroup(
		"account-key",
		"email-key",
		16,
		4,
	);
	if (merged === "full") throw new Error("not full");
	expect(merged.tokens).toBe(1);
	const { legacy: _legacy, ...moved } = before;
	expect(merged.bindings[0]).toEqual({ ...moved, group: "email-key" });
	expect(
		merged.bindings.map((b) => [b.addressId, b.group, "legacy" in b]),
	).toEqual([
		["addr-1", "email-key", false],
		["addr-3", "email-key", false],
	]);
	expect(
		(await third.listBindings("email-key", 4)).map((b) => b.addressId),
	).toEqual(["addr-1", "addr-3", "addr-2"]);
	expect(
		(await third.listBindings("email-key", 4)).some((b) => "legacy" in b),
	).toBe(false);
	const grant = await third.get("hg");
	expect(grant?.group).toBe("email-key");
	expect(grant?.addressId).toBe("group:email-key");
	expect(
		(await third.listGrants("group:email-key", 4)).map((g) => g.grantId),
	).toEqual(["gg"]);
	expect((await third.get("hp"))?.addressId).toBe("a1");
	expect(await third.checkHashKey("check")).toBe("same");
	await third.close();
});

test("iteration 55: a schema 9 file goes to 10: a trusts table and the tokens' issuer; its bindings and group grants stay; older relays may still open it", async () => {
	const path = join(dir, "v9.db");
	const first = new SqliteTokenStore(path);
	await first.close();
	// A file as a relay of schema 9 left it: no trusts, no issuer column.
	const v9 = new Database(path, { strict: true });
	v9.run("DROP TABLE trusts");
	v9.run("ALTER TABLE tokens DROP COLUMN issuer");
	v9.run("PRAGMA user_version = 9");
	v9.run(
		`INSERT INTO bindings VALUES ('addr-1', 'email-key', 'm_1', 'google', 'tab-mcp-extension', 'Chrome', 1, 9999999999999, 0)`,
	);
	v9.run(
		`INSERT INTO tokens (hash, kind, grant_id, address_id, client_id, client_name, scopes,
		grant_created_at, issued_at, expires_at, app, group_key)
		VALUES ('hg', 'access', 'gg', 'group:email-key', 'c', 'C', '["tools"]', 1, 1, 9999999999999, 'tab-mcp-extension', 'email-key')`,
	);
	v9.close();

	const store = new SqliteTokenStore(path);
	expect((await store.getBinding("addr-1", 2))?.group).toBe("email-key");
	const kept = await store.get("hg");
	expect(kept?.group).toBe("email-key");
	expect(kept?.issuer).toBeUndefined();
	const trust = {
		group: "email-key",
		issuer: "https://identity.anthropic.com/issuers/abc",
		grantSeed: "seed",
		memberId: "m_1",
		createdAt: 2,
	};
	expect(await store.putTrust(trust, 8)).toBe("ok");
	expect(await store.getTrust("email-key", trust.issuer)).toEqual(trust);
	await store.put({
		...(kept as NonNullable<typeof kept>),
		hash: "hi",
		grantId: "gi",
		issuer: trust.issuer,
	});
	await store.close();
	const db = new Database(path, { strict: true });
	expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 11 });
	expect(
		db.query("SELECT value FROM meta WHERE key = 'min_reader_version'").get(),
	).toEqual({ value: 6 });
	db.close();
	const again = new SqliteTokenStore(path);
	expect((await again.get("hi"))?.issuer).toBe(trust.issuer);
	expect(await again.listTrusts("email-key")).toEqual([trust]);
	await again.close();
});

test("a schema 10 file goes to 11: the tokens' browser and the grants' names; its grants stay; names and browsers survive a restart; older relays may still open it", async () => {
	const path = join(dir, "v10.db");
	await new SqliteTokenStore(path).close();
	// A file as a relay of schema 10 left it.
	const v10 = new Database(path, { strict: true });
	v10.run("DROP TABLE grant_names");
	v10.run("ALTER TABLE tokens DROP COLUMN browser");
	v10.run("PRAGMA user_version = 10");
	v10.run(
		`INSERT INTO tokens (hash, kind, grant_id, address_id, client_id, client_name, scopes,
		grant_created_at, issued_at, expires_at, app)
		VALUES ('h1', 'access', 'g1', 'a1', 'c', 'C', '["tools"]', 1, 1, 9999999999999, 'tab-mcp-extension')`,
	);
	v10.close();

	const store = new SqliteTokenStore(path);
	const kept = await store.get("h1");
	expect(kept?.grantId).toBe("g1");
	expect(kept?.browser).toBeUndefined();
	expect(await store.renameGrant("a1", "g1", "Work", 2, 0)).toBe(true);
	await store.put({
		...(kept as NonNullable<typeof kept>),
		hash: "h2",
		grantId: "g2",
		grantCreatedAt: 2,
		browser: "Firefox on macOS",
	});
	await store.close();
	const db = new Database(path, { strict: true });
	expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 11 });
	expect(
		db.query("SELECT value FROM meta WHERE key = 'min_reader_version'").get(),
	).toEqual({ value: 6 });
	db.close();
	const again = new SqliteTokenStore(path);
	const [first, second] = await again.listGrants("a1", 3);
	expect([first?.label, first?.browser]).toEqual(["Work", undefined]);
	expect([second?.label, second?.browser]).toEqual([
		undefined,
		"Firefox on macOS",
	]);
	await again.close();
});

test("another hash key ends the names of group grants with them, not those of page grants", async () => {
	for (const store of [
		new MemoryTokenStore(),
		new SqliteTokenStore(":memory:"),
	]) {
		const token = {
			kind: "access" as const,
			app: "tab-mcp-extension",
			clientId: "c",
			clientName: "C",
			scopes: ["tools"],
			grantCreatedAt: 1,
			issuedAt: 1,
			expiresAt: 100,
		};
		const page = { ...token, hash: "p", grantId: "gp", addressId: "a" };
		const group = {
			...token,
			hash: "g",
			grantId: "gg",
			addressId: "group:k",
			group: "k",
		};
		await store.checkHashKey("one");
		await store.put(page);
		await store.put(group);
		await store.renameGrant("a", "gp", "page", 2, 100);
		await store.renameGrant("group:k", "gg", "group", 2, 100);
		await store.checkHashKey("two");
		await store.put(group);
		expect((await store.listGrants("a", 3))[0]?.label).toBe("page");
		expect((await store.listGrants("group:k", 3))[0]?.label).toBeUndefined();
		await store.close();
	}
});
