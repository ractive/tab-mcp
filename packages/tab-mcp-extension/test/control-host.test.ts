/** Browser control's place in the worker: the sites, their access, what the panel is shown (iteration 57). */

import { describe, expect, test } from "bun:test";
import {
	ControlHost,
	type ControlHostDeps,
	looksLikeMoney,
	patternOf,
} from "../src/worker/control-host.ts";
import type { ControlSites } from "../src/worker/control-sites.ts";
import { memoryKv } from "../src/worker/kv.ts";

const SHOP = "https://shop.example";
const RELAY = "https://relay.example";

function setup(
	options: {
		granted?: string[];
		sites?: ControlSites;
		policyOff?: boolean;
		uses?: (pattern: string) => boolean;
		appHosts?: string[];
	} = {},
) {
	const granted = new Set(options.granted ?? []);
	const removed: string[] = [];
	const changed = { count: 0 };
	const kv = memoryKv(
		options.sites ? { browserControlSites: options.sites } : {},
	);
	const permissions = {
		contains: async ({ origins }: chrome.permissions.Permissions) =>
			(origins ?? []).every((o) => granted.has(o)),
		remove: async ({ origins }: chrome.permissions.Permissions) => {
			for (const o of origins ?? []) {
				granted.delete(o);
				removed.push(o);
			}
			return true;
		},
	} as NonNullable<ControlHostDeps["permissions"]>;
	const host = new ControlHost(
		kv,
		options.sites ?? {},
		options.policyOff ?? false,
		{
			forCall: async () => ({ id: 1, url: SHOP, title: "" }),
			ownMember: () => undefined,
			blocked: () => ({ relay: RELAY, appHosts: options.appHosts ?? [] }),
			appName: (h) => (h === "claude.ai" ? "Claude" : undefined),
			usesPattern: options.uses ?? (() => false),
			changed: () => void changed.count++,
			permissions,
		},
	);
	const tab = (url: string) => ({ id: 1, url, title: "" });
	return { host, kv, granted, removed, changed, tab };
}

const site = (requested: boolean, ask: "risky" | "every" = "risky") => ({
	ask,
	requested,
	since: 1,
});

describe("browser control's sites", () => {
	test("switching on stores the site, asking only before risky actions", async () => {
		const { host, kv, changed } = setup();
		await host.switchOn(SHOP, true);
		expect(host.sites).toEqual([SHOP]);
		expect(host.announced).toBe(true);
		const stored = (await kv.get("browserControlSites")) as ControlSites;
		expect(stored[SHOP]).toMatchObject({ ask: "risky", requested: true });
		expect(changed.count).toBe(1);
	});

	test("switching on does nothing for a page that is no site, or by policy", async () => {
		const { host, changed } = setup();
		await host.switchOn("null", false);
		expect(host.sites).toEqual([]);
		const off = setup({ policyOff: true });
		await off.host.switchOn(SHOP, false);
		expect(off.host.sites).toEqual([]);
		expect(changed.count + off.changed.count).toBe(0);
	});

	test("asking before every action is kept, and only for a site that is on", async () => {
		const { host, kv } = setup({ sites: { [SHOP]: site(false) } });
		await host.setAsk(SHOP, "every");
		await host.setAsk("https://other.example", "every");
		const stored = (await kv.get("browserControlSites")) as ControlSites;
		expect(stored[SHOP]?.ask).toBe("every");
		expect(Object.keys(stored)).toEqual([SHOP]);
	});

	test("switching off gives the access back when the extension asked for it", async () => {
		const { host, removed, granted, changed } = setup({
			granted: [patternOf(SHOP)],
			sites: { [SHOP]: site(true) },
		});
		await host.switchOff(SHOP);
		expect(host.sites).toEqual([]);
		expect(removed).toEqual([patternOf(SHOP)]);
		expect(granted.size).toBe(0);
		expect(changed.count).toBe(1);
	});

	test("switching off keeps access the extension did not ask for", async () => {
		const { host, removed } = setup({
			granted: [patternOf(SHOP)],
			sites: { [SHOP]: site(false) },
		});
		await host.switchOff(SHOP);
		expect(host.sites).toEqual([]);
		expect(removed).toEqual([]);
	});

	test("switching off keeps access another setting uses", async () => {
		const { host, removed } = setup({
			granted: [patternOf(SHOP)],
			sites: { [SHOP]: site(true) },
			uses: (pattern) => pattern === patternOf(SHOP),
		});
		await host.switchOff(SHOP);
		expect(host.sites).toEqual([]);
		expect(removed).toEqual([]);
	});

	test("a site whose access was taken away goes off and its host is listed", async () => {
		const other = "https://other.example";
		const { host, kv, changed } = setup({
			granted: [patternOf(other)],
			sites: { [SHOP]: site(true), [other]: site(true) },
		});
		await host.accessChanged();
		expect(host.sites).toEqual([other]);
		expect(host.lost).toEqual(["shop.example"]);
		expect(
			Object.keys((await kv.get("browserControlSites")) as object),
		).toEqual([other]);
		expect(changed.count).toBe(1);
		await host.accessChanged();
		expect(changed.count).toBe(1);
	});

	test("switching a lost site on again clears it from the list", async () => {
		const { host, granted } = setup({ sites: { [SHOP]: site(true) } });
		await host.accessChanged();
		expect(host.lost).toEqual(["shop.example"]);
		granted.add(patternOf(SHOP));
		await host.switchOn(SHOP, false);
		expect(host.lost).toEqual([]);
	});
});

describe("browser control's policy", () => {
	test("while off by policy no tools are announced and the panel shows nothing, the sites stay", async () => {
		const { host, tab, changed } = setup({ sites: { [SHOP]: site(false) } });
		expect(host.announced).toBe(true);
		host.setPolicy(true);
		expect(host.policyOff).toBe(true);
		expect(host.announced).toBe(false);
		expect(host.sites).toEqual([SHOP]);
		expect(await host.view(tab(`${SHOP}/`))).toBeUndefined();
		host.setPolicy(true);
		expect(changed.count).toBe(1);
		host.setPolicy(false);
		expect(host.announced).toBe(true);
		expect(changed.count).toBe(2);
	});
});

describe("what the panel is shown for a tab", () => {
	test("a site that is off, with its access", async () => {
		const { host, tab } = setup({ granted: [patternOf(SHOP)] });
		expect(await host.view(tab(`${SHOP}/list`))).toEqual({
			origin: SHOP,
			host: "shop.example",
			on: false,
			ask: "risky",
			granted: true,
		});
	});

	test("a site that is on shows how it asks, and no access if the browser has none", async () => {
		const { host, tab } = setup({ sites: { [SHOP]: site(true, "every") } });
		expect(await host.view(tab(`${SHOP}/`))).toMatchObject({
			on: true,
			ask: "every",
			granted: false,
		});
	});

	test("nothing for a page that is no http(s) site", async () => {
		const { host, tab } = setup();
		expect(await host.view(tab("about:blank"))).toBeUndefined();
		expect(await host.view(tab("chrome://extensions"))).toBeUndefined();
		expect(await host.view(tab("not a url"))).toBeUndefined();
	});

	test.each([
		[`${RELAY}/`, { kind: "relay" }],
		["https://claude.ai/chats", { kind: "app", name: "Claude" }],
		["https://console.anthropic.com/settings/keys", { kind: "console" }],
		["https://accounts.google.com/signin", { kind: "sign-in" }],
		["https://vault.bitwarden.com/#/vault", { kind: "vault" }],
	])("%s is blocked", async (url, blocked) => {
		const { host, tab } = setup({ appHosts: ["claude.ai"] });
		expect((await host.view(tab(url)))?.blocked).toEqual(
			blocked as { kind: "relay" },
		);
	});

	test("an app without a known name is shown by its host", async () => {
		const { host, tab } = setup({ appHosts: ["chat.example"] });
		expect((await host.view(tab("https://chat.example/")))?.blocked).toEqual({
			kind: "app",
			name: "chat.example",
		});
	});

	test("a checkout page or a bank is marked", async () => {
		const { host, tab } = setup();
		expect((await host.view(tab(`${SHOP}/checkout`)))?.money).toBe(true);
		expect((await host.view(tab("https://my-bank.example/")))?.money).toBe(
			true,
		);
		expect((await host.view(tab(`${SHOP}/list`)))?.money).toBeUndefined();
	});

	test("looksLikeMoney finds checkouts and banks", () => {
		expect(looksLikeMoney(`${SHOP}/cart/payment`)).toBe(true);
		expect(looksLikeMoney("https://onlinebank.example/")).toBe(true);
		expect(looksLikeMoney(`${SHOP}/`)).toBe(false);
		expect(looksLikeMoney("nonsense")).toBe(false);
	});
});
