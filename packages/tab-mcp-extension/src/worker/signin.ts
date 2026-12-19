/**
 * This browser signed in at the relay, and its group (iteration 53,
 * DEC-231 to DEC-233; iteration 55, DEC-239): every browser signed in with
 * the same verified e-mail address, at Google, Microsoft or GitHub, is a
 * member of one group, and an AI app connected to the group reaches all of
 * them. The relay's side is `docs/protocol.md`, "Browser sign-in" and
 * "Group grants"; it speaks of it only to a session whose `hello` named
 * `signin.v2` (a relay that knows only `signin.v1`, whose groups were
 * accounts, offers this extension no sign-in), and a relay that does not
 * offer it (an older or a self-hosted one) gets nothing new from here.
 *
 * The sign-in runs in a normal tab at the relay's own URL (not
 * `identity.launchWebAuthFlow`, whose window has no password manager, none
 * of the user's sessions at the provider and no address bar), the relay
 * being the only OAuth client at the providers. The relay ends it at the
 * extension's own page, `signin.html` (`signin-page.ts`), with the
 * completion code (`?signin=`) or why not (`?signin_error=`); the page hands
 * it to the worker, which takes it only from the tab it opened while that
 * sign-in is under way, and sends the code back over the WebSocket of the
 * session that started it. Only then is the browser bound. A GitHub account
 * with several verified addresses: the relay asks first which one
 * (`signin.choose`), the page shows the choice, and the worker sends the
 * one the user took (`signin.pick`); then the relay binds.
 *
 * What the extension keeps (in the worker's IndexedDB, `kv.ts`): the
 * provider and the e-mail address to show ("Signed in as <address> with
 * <provider>"), which the relay sends once and keeps nowhere (it keeps
 * only a keyed hash of it); and the ids of the group's members it has seen,
 * so that a browser that joins while this one was off is announced too.
 * None of it is sent anywhere. While signed in, the group's pin (the
 * relay's record) is where calls go (`TargetStore`), not the browser's own
 * pin.
 */

import type { GrantView } from "../protocol.ts";
import type { Kv } from "./kv.ts";
import type { TargetSetting, TargetStore } from "./targets.ts";

/**
 * What `hello.capabilities` names for this module's messages: the form in
 * which a group is a verified e-mail address (DEC-239). Not `signin.v1`
 * beside it: a relay that knows only that one keys groups by account, which
 * this extension's words would describe wrongly.
 */
export const SIGN_IN_CAPABILITY = "signin.v2";

/** A provider the relay offers, in the order to show them. */
export interface Provider {
	id: string;
	name: string;
}

/** What the extension keeps of its sign-in. */
export interface Account {
	provider: string;
	providerName: string;
	/**
	 * What "Signed in as …" shows: the verified e-mail address the group is
	 * keyed by (`address`), or, for a sign-in of before (an extension that
	 * named only `signin.v1`), the account's name the relay sent then.
	 */
	displayName: string;
	/** `displayName` is the verified e-mail address (a `signin.v2` sign-in). */
	address?: true;
}

/** A member of the group, as the relay lists it. */
export interface GroupMember {
	id: string;
	label: string;
	online: boolean;
	/** The provider the member signed in with (its id): members may have used different ones. */
	provider?: string;
}

/** The group's state, from the relay's `group` message. */
export interface GroupRecord {
	/** This browser's member id. */
	self: string;
	members: GroupMember[];
	maxMembers: number;
	/** The pinned tab, if one is: a member's, its own tab id (decimal). */
	pin?: { member: string; tab: string };
	/** Nothing pinned: the member calls without `tab` go to now. */
	focus?: string;
	/** The AI apps connected to the whole group. */
	grants: GrantView[];
	/** An account's group of before groups were e-mail addresses (DEC-239). */
	legacy?: true;
}

/** What the panel shows of it. */
export interface SignInView {
	/** The providers to sign in with, while connected to a relay that offers them. */
	providers: Provider[];
	/** Connected: sign-in, sign-out and the group's controls work. */
	connected: boolean;
	account?: Omit<Account, "provider">;
	/** The group's members, while connected and signed in, with their provider's name. */
	members?: (GroupMember & { self: boolean; providerName?: string })[];
	/**
	 * Signed in: the names of the providers the relay offers, any of which
	 * signs another browser into the group with the same address.
	 */
	ways?: string[];
	maxMembers?: number;
	/** The AI apps connected to every browser of the group. */
	grants?: GrantView[];
	/**
	 * Signed in before groups were e-mail addresses (DEC-239): the browser
	 * is in its account's group of before until it signs in again, with
	 * `provider` (the account's, its id), which moves that group into the
	 * address's.
	 */
	legacy?: { provider: string };
	/** A sign-in with this provider (its name) is under way. */
	pending?: string;
	problem?: string;
	/** A browser joined, or this one's sign-in ended. */
	notice?: string;
}

/** The tab a sign-in runs in, and where the user was when it started. */
export interface SignInTab {
	id: number;
	/** The tab in front of the window it opened in, before it opened. */
	from?: { tabId: number; windowId: number };
}

/** The sign-in's tab and the page the relay sends it back to. */
export interface SignInTabs {
	/** `runtime.getURL("signin.html")`: `chrome-extension://<id>/signin.html`, Firefox `moz-extension://<uuid>/signin.html`. */
	redirectUrl(): string;
	/** Open `url` in a new tab in front, in window `windowId` (the panel's) or the last focused one. */
	open(url: string, windowId?: number): Promise<SignInTab>;
	/** The sign-in finished: close its tab, and bring the user back to the tab it started from. */
	close(tab: SignInTab): void;
}

/**
 * The relay asks which of the account's verified addresses is the user's
 * (`signin.choose`, GitHub with several): the page shows them.
 */
export interface SignInChoice {
	/** The provider's name: "GitHub". */
	provider: string;
	/** The addresses, the provider's primary first. */
	emails: string[];
	/** Until when the relay takes the answer (ms since the epoch). */
	expiresAt: number;
}

/** What the sign-in page shows: done, why not, or a choice of addresses. */
export interface SignInPageAnswer {
	ok: boolean;
	text: string;
	choose?: SignInChoice;
}

/** What the sign-in page says when no sign-in of this tab is under way. */
export const NO_SIGN_IN_HERE =
	"There is no sign-in to finish in this tab. Start one in the tab-mcp panel.";

/** What the sign-in page says once this browser is signed in. */
export const SIGNED_IN_PAGE = "Signed in. You can close this tab.";

/** The session ended while the sign-in ran. */
const CONNECTION_LOST =
	"The connection was lost during the sign-in. Sign in again.";

/** The relay answered a code with neither `signin.done` nor `signin.failed` in time. */
export const NO_ANSWER_TEXT =
	"The tab-mcp server did not answer. Sign in again.";

/**
 * How long the page waits for the relay's answer to its code. The relay
 * answers at once; its code lives 2 minutes.
 */
export const ANSWER_WAIT_MS = 30_000;

/**
 * A completion code as the relay makes it (32 characters of base64url) and
 * takes it (at most 128 characters): anything else is not sent.
 */
const isCode = (v: string | null): v is string =>
	v !== null && /^[A-Za-z0-9_-]{1,128}$/.test(v);

/** The choice of an address was not made in time. */
export const CHOICE_EXPIRED =
	"The time to choose an e-mail address ran out. Sign in again.";

/** The longest e-mail address the relay sends or takes (`MAX_EMAIL`). */
const MAX_EMAIL = 254;
/** Most addresses in one choice (the relay's `MAX_CHOICES`). */
const MAX_CHOICES = 100;
/** How long a choice stays open here: the relay's own 2 minutes (`CHOICE_TTL_MS`). */
const CHOICE_MAX_MS = 120_000;

/** A sign-in whose tab was closed before the relay sent it back. */
export const TAB_CLOSED =
	"The sign-in tab was closed before the sign-in finished.";

/** What the sign-in needs from the connection and the browser. */
export interface SignInHost {
	/** Send a message on the session now; `false` when not connected. */
	send(message: { type: string } & Record<string, unknown>): boolean;
	tabs: SignInTabs;
	/** The label a new member gets: "Chrome on macOS". */
	label(): Promise<string>;
	/** The relay's own origin (`https://relay.example`), which the sign-in URL must have. */
	relayOrigin(): string | undefined;
	/** A notification of the system. */
	notify(id: string, title: string, message: string): void;
	/** Something the panel shows changed. */
	changed(): void;
	/** Where calls go may have changed: the pin, or which store holds it. */
	targetsChanged(): void;
	/** Only what the panel's target line names changed: the focus, a label. */
	targetShown(): void;
	/** Whether a window of this browser has the focus now. */
	focusedHere(): Promise<boolean>;
}

/** The prefix of a "browser joined" notification's id. */
export const JOINED_PREFIX = "joined:";

/** A Microsoft sign-in refused until the user's company approves the app. */
export const ADMIN_APPROVAL =
	"Your organisation's administrator has to approve the app “tab-mcp relay” first.";

/** Microsoft's codes for "an administrator has to consent" (Entra ID). */
const ADMIN_CODES = /\bAADSTS(65001|90094|90095)\b/;

/** What changing the group's setting says while not connected. */
export const SETTING_WHILE_DOWN =
	"Turn on AI access to pin or unpin: while signed in, all your browsers share one pin.";

/** How long a call waits for the group's state after the session came. */
const GROUP_WAIT_MS = 2_000;

const ACCOUNT = "signInAccount";
const KNOWN = "signInKnown";
/** A notice of browsers that joined, kept until it is dismissed. */
const NOTICE = "signInNotice";

/**
 * What a session says that names no member of this browser while a sign-in
 * is kept: the relay knows none (removed while this browser was off, or 90
 * days passed), so the sign-in is forgotten (review of PR 259).
 */
export const NO_LONGER_SIGNED_IN =
	"This browser was signed out: one of your other browsers removed it, or 90 days passed. Sign in again to use it with your other browsers.";

/**
 * `signin.ended` `rekeyed`: the relay ended every sign-in (its hash key
 * changed, DEC-239).
 */
export const REKEYED =
	"The tab-mcp server signed out all browsers. Sign in again to use this one with your other browsers.";

/** A sign-in refused because the provider vouched for no e-mail address. */
export function noVerifiedEmailText(provider: string): string {
	return `This account has no verified e-mail address, so tab-mcp cannot tell who you are. Verify one at ${provider}, or sign in with another provider.`;
}

const NAMES: Readonly<Record<string, string>> = {
	google: "Google",
	microsoft: "Microsoft",
	github: "GitHub",
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
	typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
/** A provider's id or a member's: short, plain characters only. */
const isId = (v: unknown): v is string =>
	str(v) && /^[A-Za-z0-9_-]{1,64}$/.test(v);
/** Text from the relay for the panel: cut, on one line. */
const text = (v: string, max: number) =>
	v.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, max);

/** `session.signIn`, checked: the providers and this browser's member id. */
export function parseSessionSignIn(
	v: unknown,
):
	| { providers: Provider[]; member?: string; unknown?: true; legacy?: true }
	| undefined {
	if (!isObject(v) || !Array.isArray(v["providers"])) return undefined;
	const providers = v["providers"]
		.filter(
			(p): p is { id: string; name: string } =>
				isObject(p) && isId(p["id"]) && str(p["name"]),
		)
		.slice(0, 8)
		.map((p) => ({ id: p.id, name: text(p.name, 32) || p.id }));
	if (isId(v["member"]))
		return v["legacy"] === true
			? { providers, member: v["member"], legacy: true }
			: { providers, member: v["member"] };
	// The relay could not read this browser's sign-in (a store failure).
	return v["unknown"] === true ? { providers, unknown: true } : { providers };
}

function parseGrant(v: unknown): GrantView | undefined {
	if (!isObject(v) || !str(v["grantId"]) || !isObject(v["client"]))
		return undefined;
	const { name, host } = v["client"];
	return str(host)
		? {
				grantId: v["grantId"],
				name: str(name) ? text(name, 64) : "",
				host: text(host, 253),
			}
		: undefined;
}

/** The relay's `group` message, checked; `undefined` if it is not one. */
export function parseGroup(m: Json): GroupRecord | undefined {
	const { self, members, pin, focus, grants, maxMembers } = m;
	if (!isId(self) || !Array.isArray(members)) return undefined;
	const listed = members
		.filter(
			(x): x is { id: string; label: string; online: boolean } =>
				isObject(x) &&
				isId(x["id"]) &&
				str(x["label"]) &&
				typeof x["online"] === "boolean",
		)
		.slice(0, 64)
		.map((x) => {
			const member: GroupMember = {
				id: x.id,
				label: text(x.label, 64) || "Browser",
				online: x.online,
			};
			const provider = (x as Json)["provider"];
			if (isId(provider)) member.provider = provider;
			return member;
		});
	const record: GroupRecord = {
		self,
		members: listed,
		maxMembers:
			typeof maxMembers === "number" && Number.isSafeInteger(maxMembers)
				? maxMembers
				: 16,
		grants: Array.isArray(grants)
			? grants.flatMap((g) => parseGrant(g) ?? [])
			: [],
	};
	if (
		isObject(pin) &&
		isId(pin["member"]) &&
		str(pin["tab"]) &&
		/^\d{1,15}$/.test(pin["tab"])
	)
		record.pin = { member: pin["member"], tab: pin["tab"] };
	if (record.pin === undefined && isId(focus)) record.focus = focus;
	if (m["legacy"] === true) record.legacy = true;
	return record;
}

/** A stored account, checked. */
function parseAccount(v: unknown): Account | undefined {
	if (
		!isObject(v) ||
		!isId(v["provider"]) ||
		!str(v["providerName"]) ||
		!str(v["displayName"])
	)
		return undefined;
	const account: Account = {
		provider: v["provider"],
		providerName: v["providerName"],
		displayName: v["displayName"],
	};
	if (v["address"] === true) account.address = true;
	return account;
}

/** `signin.choose`'s addresses, checked: strings of 1-254 characters, at most 100, each once. */
export function parseChoice(emails: unknown): string[] {
	if (!Array.isArray(emails)) return [];
	const listed: string[] = [];
	for (const e of emails) {
		if (listed.length === MAX_CHOICES) break;
		if (
			str(e) &&
			e.length > 0 &&
			e.length <= MAX_EMAIL &&
			!/[\p{Cc}\p{Cf}\s]/u.test(e) &&
			!listed.includes(e)
		)
			listed.push(e);
	}
	return listed;
}

/** Why a sign-in failed (`signin.failed`), in the panel's words. */
export function failedText(reason: string, provider: string): string {
	switch (reason) {
		case "not_offered":
			return `The tab-mcp server does not offer sign-in with ${provider}.`;
		case "bad_redirect":
			return "The tab-mcp server refused this browser's sign-in.";
		case "rate_limited":
			return "Too many sign-ins from here. Wait a minute, then try again.";
		case "busy":
			return "The tab-mcp server is busy. Try again in a minute.";
		case "provider_unavailable":
			return `${provider} cannot be reached right now. Try again later.`;
		case "code_refused":
			return "The sign-in took too long or was already used. Sign in again.";
		case "group_full":
			return "Your e-mail address has reached its limit of signed-in browsers. Remove one first, in the tab-mcp panel of another of your browsers.";
		case "store_unavailable":
			return "The sign-in could not be saved. Try again in a moment.";
		default:
			return "The sign-in did not work. Try again.";
	}
}

/**
 * Why a sign-in came back without a code (`?signin_error=`), in the
 * panel's words. A Microsoft work account whose company did not let its
 * users consent to the app: the provider's code says so (a relay may pass
 * it on), or the relay's `admin_approval`; without either, the panel says
 * that it may be the reason.
 */
export function redirectErrorText(
	reason: string,
	provider: Provider,
	params: URLSearchParams,
): string {
	const details = [...params.values()].join(" ");
	if (reason === "admin_approval" || ADMIN_CODES.test(details))
		return ADMIN_APPROVAL;
	switch (reason) {
		case "provider_error":
			return provider.id === "microsoft"
				? `${provider.name} did not sign you in: the sign-in was cancelled or refused. With a work or school account, your organisation's administrator may have to approve the app “tab-mcp relay” first.`
				: `${provider.name} did not sign you in: the sign-in was cancelled or refused.`;
		case "unchecked":
			return `The sign-in with ${provider.name} could not be checked. Try again.`;
		case "session_gone":
			return "The connection was restarted during the sign-in. Sign in again.";
		case "cancelled":
			return "The sign-in was cancelled.";
		case "no_verified_email":
			return noVerifiedEmailText(provider.name);
		default:
			return "The sign-in did not finish. Try again.";
	}
}

/** Why a message about the group was refused (`error` with `for`), in the panel's words. */
function refusedText(code: string, about: string): string | undefined {
	if (code === "store_unavailable")
		return "The change could not be saved. Try again in a moment.";
	if (code !== "unknown_id") return undefined;
	switch (about) {
		case "member.rename":
		case "member.remove":
			return "That browser is no longer signed in with your e-mail address.";
		case "group.grant.revoke":
			// Gone already: the next `group` lists the grants as they are.
			return undefined;
		default:
			return "This browser is no longer signed in. Sign in again.";
	}
}

/** The messages whose refusals are this module's (`error` with `for`). */
export const SIGN_IN_MESSAGES: ReadonlySet<string> = new Set([
	"signin.out",
	"member.rename",
	"member.remove",
	"group.pin",
	"group.unpin",
	"group.grant.revoke",
]);

const quoted = (label: string) => `“${label}”`;

/** What the worker keeps of the sign-in between its starts. */
export interface StoredSignIn {
	account?: Account;
	known?: { self: string; members: string[] };
	/** A notice of browsers that joined, not dismissed yet. */
	notice?: string;
}

export class SignIn {
	readonly #kv: Kv;
	readonly #host: SignInHost;
	#account: Account | undefined;
	/** The members seen last, for the announcement of new ones. */
	#known: { self: string; members: string[] } | undefined;
	/** This session's: the providers offered (none: not offered, or not connected). */
	#providers: Provider[] | undefined;
	/** This session's member id: signed in. */
	#member: string | undefined;
	/** This session's sign-in is one of before groups were e-mail addresses (DEC-239). */
	#legacy = false;
	#group: GroupRecord | undefined;
	#connected = false;
	#pending: Provider | undefined;
	#problem: string | undefined;
	#notice: string | undefined;
	/** Settles with the session's first `group`. */
	#groupWait: { promise: Promise<void>; resolve: () => void } | undefined;
	/** The flow that runs (a newer start makes the one before count for nothing). */
	#flow = 0;
	/** This start's `signin.url` came: one per start. */
	#urlTaken = false;
	/**
	 * The tab of the sign-in under way (of flow `flow`): `returned` once the
	 * relay sent it back to the extension's page, `answer` the page waiting
	 * for the relay's `signin.done`, `signin.failed` or `signin.choose`;
	 * `choice` the addresses the page offers, until the user took one.
	 */
	#tab:
		| {
				flow: number;
				tab: SignInTab;
				returned: boolean;
				answer?: (answer: SignInPageAnswer) => void;
				/**
				 * Ends the wait for the relay's answer (`ANSWER_WAIT_MS`), or the
				 * choice at its `expiresAt`.
				 */
				timer?: ReturnType<typeof setTimeout>;
				choice?: string[];
		  }
		| undefined;
	/**
	 * The tab of a sign-in the lost connection ended before the relay sent
	 * it back: its page, if it still comes, says so.
	 */
	#lostTab: number | undefined;
	readonly #answerWaitMs: number;
	readonly #choiceMs: number;
	/** The window of the panel the sign-in started from: its tab opens there. */
	#window: number | undefined;
	/** Messages to the relay, one after the other: the account's writes keep their order. */
	#queue: Promise<unknown> = Promise.resolve();

	/** `stored`: what `SignIn.stored()` read at the worker's start. */
	/** `answerWaitMs`, `choiceMs`: `ANSWER_WAIT_MS` and the relay's 2 minutes but in tests. */
	constructor(
		kv: Kv,
		host: SignInHost,
		stored: StoredSignIn = {},
		answerWaitMs = ANSWER_WAIT_MS,
		choiceMs = CHOICE_MAX_MS,
	) {
		this.#kv = kv;
		this.#host = host;
		this.#answerWaitMs = answerWaitMs;
		this.#choiceMs = choiceMs;
		this.#account = stored.account;
		this.#known = stored.known;
		this.#notice = stored.notice;
	}

	/** What the worker kept of the sign-in, read from `kv`. */
	static async stored(kv: Kv): Promise<StoredSignIn> {
		const [account, known, notice] = await Promise.all([
			kv.get(ACCOUNT),
			kv.get(KNOWN),
			kv.get(NOTICE),
		]);
		const stored: StoredSignIn = {};
		if (str(notice) && notice !== "") stored.notice = text(notice, 1000);
		const parsed = parseAccount(account);
		if (parsed !== undefined) stored.account = parsed;
		if (
			isObject(known) &&
			isId(known["self"]) &&
			Array.isArray(known["members"]) &&
			known["members"].every(isId)
		)
			stored.known = {
				self: known["self"],
				members: [...(known["members"] as string[])],
			};
		return stored;
	}

	/**
	 * Signed in: in this session (the relay said so), or, while not
	 * connected, as last known. The group's record is then where calls go.
	 */
	get active(): boolean {
		return this.#connected
			? this.#member !== undefined
			: this.#account !== undefined;
	}

	/** The group as last told, while signed in. */
	get group(): GroupRecord | undefined {
		return this.active ? this.#group : undefined;
	}

	/** A message from the relay (`relayMessages.receive`). */
	receive(m: Readonly<Json>): void {
		switch (m["type"]) {
			case "session":
				this.#session(m);
				return;
			case "signin.url":
				this.#url(m);
				return;
			case "signin.choose":
				this.#choose(m);
				return;
			case "signin.done":
				this.#run(() => this.#done(m));
				return;
			case "signin.failed": {
				const provider = this.#pending?.name ?? "the provider";
				this.#fail(failedText(str(m["reason"]) ? m["reason"] : "", provider));
				return;
			}
			case "signin.ended":
				this.#run(() => this.#ended(str(m["reason"]) ? m["reason"] : ""));
				return;
			case "group":
				this.#run(() => this.#groupMessage(m));
				return;
		}
	}

	/**
	 * The relay refused a message of this module (`error` with `for`):
	 * whether it was one, and the panel says why.
	 */
	refused(about: string, code: string): boolean {
		if (!SIGN_IN_MESSAGES.has(about)) return false;
		const why = refusedText(code, about);
		if (why !== undefined) {
			this.#problem = why;
			this.#host.changed();
		}
		return true;
	}

	/** The session ended (or is not there yet). */
	disconnected(): void {
		const was = this.active;
		this.#connected = false;
		this.#providers = undefined;
		this.#member = undefined;
		// A sign-in under way can no longer finish: the panel says so, and so
		// does the page, now if it waits, or when it comes (the tab stays:
		// the user may be on the provider's page).
		if (this.#pending !== undefined) this.#problem = CONNECTION_LOST;
		this.#pending = undefined;
		this.#flow++;
		this.#answer({ ok: false, text: CONNECTION_LOST });
		// Its page, if it still comes or still offers a choice of addresses.
		if (
			this.#tab !== undefined &&
			(!this.#tab.returned || this.#tab.choice !== undefined)
		)
			this.#lostTab = this.#tab.tab.id;
		this.#tab = undefined;
		this.#groupWait?.resolve();
		this.#groupWait = undefined;
		// A kept sign-in: the setting is loaded again from what is known.
		if (this.active !== was || this.#account !== undefined)
			this.#host.targetsChanged();
		this.#host.changed();
	}

	/** Another relay: its sign-in is its own, nothing of this one's counts there. */
	async reset(): Promise<void> {
		this.disconnected();
		this.#problem = undefined;
		this.#notice = undefined;
		await this.#forget();
		this.#host.targetsChanged();
	}

	#session(m: Readonly<Json>): void {
		const was = this.active;
		const signIn = parseSessionSignIn(m["signIn"]);
		this.#connected = true;
		// A new connection: a sign-in problem of the one before no longer applies.
		this.#problem = undefined;
		this.#providers = signIn?.providers;
		this.#member = signIn?.member;
		this.#legacy = signIn?.legacy === true;
		this.#group = undefined;
		if (this.#member !== undefined) {
			let resolve = () => {};
			const promise = new Promise<void>((r) => {
				resolve = r;
			});
			this.#groupWait = { promise, resolve };
		} else if (this.#account !== undefined && signIn?.unknown !== true) {
			// A relay that offers no sign-in: what was kept goes. One that
			// offers it and names no member of this browser knows none: it was
			// removed while this browser was off, or its 90 days passed, and
			// no `signin.ended` comes for that (review of PR 259); said so,
			// unless "Disconnect all AI apps" ended it. `unknown` (the relay
			// could not read it): kept, unused and not shown.
			const said = signIn !== undefined && !this.#replacing;
			this.#run(async () => {
				await this.#forget();
				if (said) this.#notice = NO_LONGER_SIGNED_IN;
				this.#host.changed();
			});
		}
		// Signed in: a setting loaded before this session (after a worker
		// restart, the default) is not used; the next call waits for `group`.
		if (this.#member !== undefined || this.active !== was)
			this.#host.targetsChanged();
		this.#host.changed();
	}

	// --- Signing in and out ---

	/**
	 * "Sign in with <provider>" (from the panel of window `windowId`): the
	 * relay's URL, then a tab there, in front of that window.
	 */
	async start(provider: string, windowId?: number): Promise<void> {
		const offered = this.#providers?.find((p) => p.id === provider);
		// Signed in, only a sign-in of before signs in again (DEC-239).
		if (offered === undefined || (this.#member !== undefined && !this.#legacy))
			return;
		this.#problem = undefined;
		// Signed out, a sign-in ends the notice of how the last one ended; a
		// sign-in of before signing in again keeps one that names browsers
		// that joined, until OK (review of PR 280).
		if (this.#member === undefined) {
			this.#notice = undefined;
			void this.#kv.remove(NOTICE).catch(() => {});
		}
		// One under way is replaced: its tab closes (the relay ends its
		// link at the new start).
		const old = this.#tab;
		this.#answer({ ok: false, text: NO_SIGN_IN_HERE });
		this.#tab = undefined;
		this.#lostTab = undefined;
		if (old !== undefined) this.#host.tabs.close({ id: old.tab.id });
		this.#pending = offered;
		this.#urlTaken = false;
		this.#flow++;
		this.#window = windowId;
		this.#host.changed();
		const sent = this.#host.send({
			type: "signin.start",
			provider,
			redirectUrl: this.#host.tabs.redirectUrl(),
			label: await this.#host.label(),
		});
		if (!sent) {
			this.#pending = undefined;
			this.#problem = "Turn on AI access to sign in.";
			this.#host.changed();
		}
	}

	#url(m: Readonly<Json>): void {
		const provider = this.#pending;
		// One per start; none without one.
		if (provider === undefined || this.#urlTaken) return;
		this.#urlTaken = true;
		const url = m["url"];
		let start: URL | undefined;
		try {
			start = str(url) ? new URL(url) : undefined;
		} catch {
			start = undefined;
		}
		if (start === undefined || m["provider"] !== provider.id) {
			this.#fail("The sign-in could not be started. Try again.");
			return;
		}
		// The relay's own page, nothing else.
		if (start.origin !== this.#host.relayOrigin()) {
			this.#fail(
				"The sign-in was stopped: the tab-mcp server sent a sign-in page that is not its own.",
			);
			return;
		}
		const flow = this.#flow;
		this.#host.tabs.open(start.href, this.#window).then(
			(tab) => {
				if (flow !== this.#flow) {
					// Replaced or ended meanwhile: its tab can do nothing.
					this.#host.tabs.close({ id: tab.id });
					return;
				}
				this.#tab = { flow, tab, returned: false };
			},
			() => {
				if (flow !== this.#flow) return;
				this.#fail("The sign-in tab could not be opened. Try again.");
			},
		);
	}

	/**
	 * The extension's sign-in page in tab `tabId` (its sender checked: this
	 * extension's `signin.html`) with its address's query: the code to
	 * complete with, or why not. Taken only from the tab of the sign-in under
	 * way, once; any other page (a web page can open it, with a code of its
	 * own) changes nothing. Resolves with what the page shows: for a code,
	 * once the relay answered it.
	 */
	pageReturned(tabId: number, search: string): Promise<SignInPageAnswer> {
		if (tabId === this.#lostTab) {
			this.#lostTab = undefined;
			return Promise.resolve({ ok: false, text: CONNECTION_LOST });
		}
		const current = this.#tab;
		const provider = this.#pending;
		if (
			current === undefined ||
			current.returned ||
			current.flow !== this.#flow ||
			current.tab.id !== tabId ||
			provider === undefined
		)
			return Promise.resolve({ ok: false, text: NO_SIGN_IN_HERE });
		current.returned = true;
		const params = new URLSearchParams(search);
		const code = params.get("signin");
		const error = params.get("signin_error");
		// A code the relay would refuse (it answers that with no `for`, and
		// the sign-in would wait for nothing) ends it here, as an error does.
		if (!isCode(code) || error !== null) {
			const text = redirectErrorText(error ?? "", provider, params);
			this.#fail(text);
			return Promise.resolve({ ok: false, text });
		}
		const answered = new Promise<SignInPageAnswer>((resolve) => {
			current.answer = resolve;
		});
		if (!this.#host.send({ type: "signin.complete", code })) {
			this.#fail(CONNECTION_LOST);
			return answered;
		}
		// A relay that answers nothing: the sign-in ends after a while. A
		// `signin.done` that still comes signs in.
		const flow = this.#flow;
		current.timer = setTimeout(() => {
			if (flow === this.#flow && this.#tab === current)
				this.#fail(NO_ANSWER_TEXT);
		}, this.#answerWaitMs);
		return answered;
	}

	/**
	 * `signin.choose`: the account has several verified addresses (GitHub),
	 * and the relay binds once the user chose one. Shown by the page that
	 * waits for the relay's answer to its code, and only by it; the choice
	 * ends at the relay's `expiresAt` (at most 2 minutes).
	 */
	#choose(m: Readonly<Json>): void {
		const current = this.#tab;
		const provider = this.#pending;
		if (
			current === undefined ||
			current.answer === undefined ||
			current.choice !== undefined ||
			provider === undefined ||
			m["provider"] !== provider.id
		)
			return;
		const emails = parseChoice(m["emails"]);
		if (emails.length === 0) {
			this.#fail("The sign-in did not finish. Try again.");
			return;
		}
		// The relay's own 2 minutes from now, on this browser's clock: its
		// `expiresAt` is the relay's clock, which this one may be ahead of (a
		// pick it finds late, it refuses: `code_refused`).
		const now = Date.now();
		const expiresAt = now + this.#choiceMs;
		this.#answer({
			ok: true,
			text: "",
			choose: { provider: provider.name, emails, expiresAt },
		});
		current.choice = emails;
		const flow = this.#flow;
		current.timer = setTimeout(
			() => {
				if (flow === this.#flow && this.#tab === current)
					this.#fail(CHOICE_EXPIRED);
			},
			Math.max(0, expiresAt - now),
		);
	}

	/**
	 * The sign-in page's choice of an address, from tab `tabId`: taken only
	 * from the tab of the sign-in under way, once, and only one of the
	 * addresses it was offered. Resolves with what the page shows once the
	 * relay answered.
	 */
	pagePicked(tabId: number, email: string): Promise<SignInPageAnswer> {
		if (tabId === this.#lostTab) {
			this.#lostTab = undefined;
			return Promise.resolve({ ok: false, text: CONNECTION_LOST });
		}
		const current = this.#tab;
		if (
			current === undefined ||
			current.flow !== this.#flow ||
			current.tab.id !== tabId ||
			current.choice === undefined ||
			!current.choice.includes(email)
		)
			return Promise.resolve({ ok: false, text: NO_SIGN_IN_HERE });
		delete current.choice;
		clearTimeout(current.timer);
		const answered = new Promise<SignInPageAnswer>((resolve) => {
			current.answer = resolve;
		});
		if (!this.#host.send({ type: "signin.pick", email })) {
			this.#fail(CONNECTION_LOST);
			return answered;
		}
		const flow = this.#flow;
		current.timer = setTimeout(() => {
			if (flow === this.#flow && this.#tab === current)
				this.#fail(NO_ANSWER_TEXT);
		}, this.#answerWaitMs);
		return answered;
	}

	/**
	 * A tab closed: the sign-in's own, before the relay answered, ends it
	 * (a `signin.done` that still comes signs in).
	 */
	tabClosed(tabId: number): void {
		if (tabId === this.#lostTab) this.#lostTab = undefined;
		const current = this.#tab;
		if (current === undefined || current.tab.id !== tabId) return;
		if (current.flow !== this.#flow) {
			this.#tab = undefined;
			return;
		}
		this.#fail(TAB_CLOSED);
	}

	/** The page waiting for the relay's answer to its code hears it. */
	#answer(answer: SignInPageAnswer): void {
		const current = this.#tab;
		if (current === undefined) return;
		clearTimeout(current.timer);
		delete current.timer;
		if (current.answer === undefined) return;
		current.answer(answer);
		delete current.answer;
	}

	/**
	 * The sign-in ended without signing in: the panel says why, and so does
	 * the page that waits for the relay's answer. Its tab stays open (the
	 * user reads it there) and counts for nothing any more.
	 */
	#fail(problem: string): void {
		this.#pending = undefined;
		this.#problem = problem;
		this.#answer({ ok: false, text: problem });
		this.#tab = undefined;
		this.#flow++;
		this.#host.changed();
	}

	async #done(m: Readonly<Json>): Promise<void> {
		const provider = m["provider"];
		const displayName = m["displayName"];
		const member = m["member"];
		if (!isId(provider) || !str(displayName) || !isId(member)) return;
		const was = this.active;
		const account: Account = {
			provider,
			providerName: this.#nameOf(provider),
			displayName: text(displayName, 256),
			address: true,
		};
		this.#account = account;
		this.#member = member;
		// Signed in by address now; the group that follows says so too.
		this.#legacy = false;
		this.#pending = undefined;
		this.#problem = undefined;
		// The tab it ran in closes, and the user is back where it started.
		const done = this.#tab;
		this.#answer({ ok: true, text: SIGNED_IN_PAGE });
		this.#tab = undefined;
		if (done !== undefined) this.#host.tabs.close(done.tab);
		// The members there now are not news: only those that come later.
		this.#known = undefined;
		this.#group = undefined;
		let resolve = () => {};
		const promise = new Promise<void>((r) => {
			resolve = r;
		});
		this.#groupWait = { promise, resolve };
		await this.#kv.set({ [ACCOUNT]: account });
		await this.#kv.remove(KNOWN);
		if (this.active !== was) this.#host.targetsChanged();
		this.#host.changed();
	}

	async #ended(reason: string): Promise<void> {
		const was = this.active;
		this.#member = undefined;
		this.#legacy = false;
		await this.#forget();
		this.#notice =
			reason === "removed"
				? "One of your other browsers removed this one. It is no longer signed in."
				: reason === "expired"
					? "This browser was signed out after 90 days. Sign in again to use it with your other browsers."
					: reason === "rekeyed"
						? REKEYED
						: undefined;
		if (this.active !== was) this.#host.targetsChanged();
		this.#host.changed();
	}

	async #forget(): Promise<void> {
		this.#account = undefined;
		this.#known = undefined;
		this.#group = undefined;
		await this.#kv.remove(ACCOUNT);
		await this.#kv.remove(KNOWN);
		await this.#kv.remove(NOTICE);
	}

	/** "Disconnect all AI apps" runs: its new secret's session names no member. */
	#replacing = false;

	/**
	 * "Disconnect all AI apps" (`run`): the page's secret is replaced, a new
	 * browser to the relay, which ends the old address's sign-in itself (at
	 * the `hello` that takes it back). The sign-in kept here goes with it,
	 * without a notice; also when only connecting with the new secret failed
	 * (`secretChanged`). Kept when the old secret could not be taken back:
	 * then nothing changed at the relay (review of PR 259).
	 */
	async secretReplaced(run: () => Promise<void>): Promise<void> {
		this.#replacing = true;
		try {
			await run();
			await this.#forgetHere();
		} catch (error) {
			if ((error as { secretChanged?: unknown }).secretChanged === true)
				await this.#forgetHere();
			throw error;
		} finally {
			this.#replacing = false;
		}
	}

	async #forgetHere(): Promise<void> {
		if (this.#account === undefined && this.#member === undefined) return;
		const was = this.active;
		this.#member = undefined;
		this.#problem = undefined;
		await this.#forget();
		if (this.active !== was) this.#host.targetsChanged();
		this.#host.changed();
	}

	/** "Sign out": the relay ends the binding and answers `signin.ended`. */
	signOut(): void {
		if (this.#member === undefined) return;
		this.#problem = undefined;
		if (!this.#host.send({ type: "signin.out" })) this.#notConnected();
	}

	/** A member's new label, any member's. */
	rename(member: string, label: string): void {
		const clean = text(label.trim(), 64);
		if (this.#member === undefined || clean === "") return;
		if (!this.#group?.members.some((m) => m.id === member)) return;
		this.#problem = undefined;
		if (!this.#host.send({ type: "member.rename", member, label: clean }))
			this.#notConnected();
	}

	/** Remove another member from the group; this browser's own is "Sign out". */
	remove(member: string): void {
		if (this.#member === undefined) return;
		if (member === this.#member) {
			this.signOut();
			return;
		}
		if (!this.#group?.members.some((m) => m.id === member)) return;
		this.#problem = undefined;
		if (!this.#host.send({ type: "member.remove", member }))
			this.#notConnected();
	}

	/** Disconnect an AI app from the whole group. */
	revokeGrant(grantId: string): void {
		if (this.#member === undefined) return;
		if (!this.#group?.grants.some((g) => g.grantId === grantId)) return;
		this.#problem = undefined;
		if (!this.#host.send({ type: "group.grant.revoke", grantId }))
			this.#notConnected();
	}

	/** The panel's OK under a notice. */
	dismissNotice(): void {
		this.#notice = undefined;
		void this.#kv.remove(NOTICE).catch(() => {});
		this.#host.changed();
	}

	#notConnected(): void {
		this.#problem = "Turn on AI access to change this.";
		this.#host.changed();
	}

	// --- The group ---

	async #groupMessage(m: Readonly<Json>): Promise<void> {
		const record = parseGroup(m);
		if (record === undefined || this.#member === undefined) return;
		// Another member's id than the session's: not this browser's group.
		if (record.self !== this.#member) return;
		const before = this.#group;
		this.#group = record;
		// A group without `legacy`: moved into the address's group (DEC-239).
		this.#legacy = record.legacy === true;
		this.#groupWait?.resolve();
		this.#groupWait = undefined;
		const where = (g: GroupRecord | undefined) =>
			JSON.stringify([g?.pin, g?.self]);
		const named = (g: GroupRecord | undefined) =>
			JSON.stringify([g?.focus, g?.members.map((x) => x.label)]);
		// Before the write below: a call meanwhile goes where the group says.
		const moved = where(before) !== where(record);
		if (moved) this.#host.targetsChanged();
		const ids = record.members.map((x) => x.id);
		const known = this.#known;
		const joined =
			known === undefined || known.self !== record.self
				? []
				: record.members.filter(
						(x) => x.id !== record.self && !known.members.includes(x.id),
					);
		// The notice is kept before the members it names: a worker that stops
		// in between still shows it at its next start (review of PR 259).
		if (joined.length > 0) await this.#announce(joined.map((x) => x.label));
		if (
			known === undefined ||
			known.self !== record.self ||
			ids.length !== known.members.length ||
			ids.some((id) => !known.members.includes(id))
		) {
			this.#known = { self: record.self, members: ids };
			await this.#kv.set({ [KNOWN]: this.#known });
		}
		if (!moved && named(before) !== named(record)) this.#host.targetShown();
		// The relay learns which browser is in use only while nothing is
		// pinned: once as the group comes after a connect, and as the pin goes.
		if (
			record.pin === undefined &&
			(before === undefined || before.pin !== undefined)
		)
			void this.#host.focusedHere().then(
				(focused) => {
					if (focused) this.windowFocused();
				},
				() => {},
			);
		this.#host.changed();
	}

	/**
	 * A notice, kept until it is dismissed, and a notification, for browsers
	 * that joined the group.
	 */
	async #announce(labels: string[]): Promise<void> {
		const names = labels.map(quoted).join(", ");
		const one = labels.length === 1;
		this.#notice = `${names} signed in with your e-mail address and ${one ? "is now one of" : "are now among"} your browsers. If this was not you, remove ${one ? "it" : "them"} below.`;
		await this.#kv.set({ [NOTICE]: this.#notice });
		this.#host.notify(
			`${JOINED_PREFIX}${crypto.randomUUID()}`,
			one
				? "A browser signed in with your e-mail address"
				: "Browsers signed in with your e-mail address",
			`${names} ${one ? "is now one of" : "are now among"} your browsers. If this was not you, remove ${one ? "it" : "them"} in the tab-mcp panel.`,
		);
	}

	/**
	 * A window of this browser gained the focus: the relay hears it only
	 * while nothing is pinned (no address, no title, no tab), so that calls
	 * go to the browser in use; while a tab is pinned it learns nothing of
	 * the user's switching.
	 */
	windowFocused(): void {
		const group = this.#group;
		if (
			this.#member === undefined ||
			group === undefined ||
			group.pin !== undefined
		)
			return;
		// Calls go here already: nothing to tell.
		if (group.focus === this.#member) return;
		this.#host.send({ type: "focus" });
	}

	// --- Where calls go, while signed in ---

	/**
	 * The group's pin as a `TargetStore`: loaded from the relay's last
	 * `group` (waiting a moment for the first one after a connect), saved by
	 * telling the relay (`group.pin`, `group.unpin`), which tells
	 * every member. Saved here at once too, so that the next call goes where
	 * this one pinned; the relay's `group` that follows confirms it.
	 */
	targetStore(): TargetStore {
		return {
			load: async () => {
				const wait = this.#groupWait;
				if (wait !== undefined)
					await Promise.race([
						wait.promise,
						new Promise((resolve) => setTimeout(resolve, GROUP_WAIT_MS)),
					]);
				return settingOf(this.group);
			},
			save: async ({ pin }) => {
				const group = this.#group;
				const sent =
					this.#member !== undefined &&
					group !== undefined &&
					this.#host.send(
						pin === undefined
							? { type: "group.unpin" }
							: { type: "group.pin", tab: String(pin) },
					);
				if (!sent || group === undefined) throw new Error(SETTING_WHILE_DOWN);
				if (pin !== undefined)
					group.pin = { member: group.self, tab: String(pin) };
				else delete group.pin;
				delete group.focus;
				// Unpinned from this browser's panel: it is the one in use (the
				// relay takes `focus` only while nothing is pinned).
				if (pin === undefined)
					void this.#host.focusedHere().then(
						(focused) => {
							if (focused) this.windowFocused();
						},
						() => {},
					);
			},
		};
	}

	/** What the panel shows; `undefined` where the relay offers no sign-in. */
	view(): SignInView | undefined {
		const account = this.#account;
		// A problem or a notice is shown while not connected too: a sign-in
		// the lost connection ended says so then, not at the next connect.
		if (
			this.#providers === undefined &&
			account === undefined &&
			this.#problem === undefined &&
			this.#notice === undefined
		)
			return undefined;
		const connected = this.#connected;
		const group = connected ? this.group : undefined;
		const view: SignInView = {
			providers:
				connected && this.#member === undefined ? (this.#providers ?? []) : [],
			connected,
		};
		if (
			connected &&
			this.#member !== undefined &&
			this.#legacy &&
			account !== undefined
		)
			view.legacy = { provider: account.provider };
		// Kept but not signed in at this session: not shown.
		if (account !== undefined && this.active) {
			const { provider: _, ...shown } = account;
			view.account = shown;
		}
		if (group !== undefined) {
			view.members = group.members.map((x) => ({
				...x,
				self: x.id === group.self,
				...(x.provider === undefined
					? {}
					: { providerName: this.#nameOf(x.provider) }),
			}));
			view.maxMembers = group.maxMembers;
			view.grants = group.grants;
			view.ways = (this.#providers ?? []).map((p) => p.name);
		}
		if (this.#pending !== undefined) view.pending = this.#pending.name;
		if (this.#problem !== undefined) view.problem = this.#problem;
		if (this.#notice !== undefined) view.notice = this.#notice;
		return view;
	}

	/** A provider's name: as the relay offers it, else the known one, else its id. */
	#nameOf(provider: string): string {
		return (
			this.#providers?.find((p) => p.id === provider)?.name ??
			NAMES[provider] ??
			provider
		);
	}

	/** The label of member `id` of the group, if it is in it. */
	labelOf(id: string): string | undefined {
		return this.#group?.members.find((x) => x.id === id)?.label;
	}

	#run(task: () => Promise<void>): void {
		const run = this.#queue.then(task);
		this.#queue = run.catch((error: unknown) => {
			console.warn("tab-mcp: sign-in", error);
		});
	}
}

/** The group's record as the targets' setting. */
export function settingOf(group: GroupRecord | undefined): TargetSetting {
	if (group?.pin === undefined) return {};
	return group.pin.member === group.self
		? { pin: Number(group.pin.tab) }
		: { elsewhere: true };
}

/** The operating system's name for a member's label (`runtime.getPlatformInfo().os`). */
export function osName(os: string): string {
	return (
		{
			mac: "macOS",
			win: "Windows",
			linux: "Linux",
			cros: "ChromeOS",
			android: "Android",
			openbsd: "OpenBSD",
			fuchsia: "Fuchsia",
		}[os] ?? os
	);
}

/** The browser's name for a member's label: Firefox, Edge, or Chrome for the rest of Chromium. */
export function browserName(firefox: boolean, userAgent: string): string {
	if (firefox) return "Firefox";
	return /\bEdg\//.test(userAgent) ? "Edge" : "Chrome";
}
