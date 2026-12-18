/**
 * The providers a browser signs in with (DEC-231), each reduced to two
 * steps: the URL that sends the browser there, and the verified e-mail
 * addresses behind the code that comes back (DEC-239). Google and Microsoft
 * are OpenID Connect providers (the ID token is checked as for identity
 * binding, `redeemIdToken`); GitHub has no OpenID Connect for OAuth Apps:
 * the code is exchanged for an access token, which reads the account's
 * verified addresses once and is dropped.
 *
 * Only an address the provider vouches for counts: Google's with
 * `email_verified`, a Microsoft personal account's sign-in name, a
 * Microsoft work account's only with `xms_edov` (the tenant verified the
 * address's domain), GitHub's marked `verified`. An account without one
 * cannot sign in (`no_verified_email`). The relay keys the group by the
 * address's HMAC (`emailGroupKey`); the address goes to the browser for
 * display only.
 */

import type { SignInClient, SignInProviderId } from "../config.ts";
import { sha256Base64url } from "../crypto.ts";
import { fetchJson, HttpJsonError, JwksCache } from "../jwt.ts";
import { OidcError, ProviderDiscovery, redeemIdToken } from "../oauth/oidc.ts";
import { MAX_CHOICES } from "../protocol.ts";
import { isEmailAddress, normaliseEmail } from "./email.ts";

/** Where the providers live; only tests point them elsewhere (loopback fakes). */
export interface SignInEndpoints {
	/** Google's issuer, `https://accounts.google.com`. */
	googleIssuer?: string;
	/** Microsoft's authority, `https://login.microsoftonline.com`. */
	microsoftAuthority?: string;
	/** GitHub's web origin, `https://github.com`. */
	githubOrigin?: string;
	/** GitHub's API, `https://api.github.com`. */
	githubApi?: string;
}

/** The account behind a finished sign-in. */
export interface SignInAccount {
	/**
	 * The account's verified e-mail addresses, at least one, each once
	 * (compared trimmed and lower-case). Google and Microsoft give one;
	 * GitHub every verified address, its primary first. Never stored.
	 */
	emails: string[];
	/**
	 * The address used when the user is not asked to choose (a `signin.v1`
	 * extension): the provider's primary address, if it is verified. Absent
	 * when it is not (GitHub only).
	 */
	primary?: string;
	/**
	 * Microsoft only: a personal account (the consumer tenant) or a work or
	 * school account. One address can name both, as two accounts with the
	 * same `preferred_username`, so the name alone does not tell them apart.
	 */
	kind?: "personal" | "work";
	/**
	 * The account's group key of before (DEC-231, `legacyAccountKey`): only
	 * to find this account's sign-ins and group grants made before groups
	 * were e-mail addresses, and move them into its address's group
	 * (DEC-239). Nothing new is keyed by it.
	 */
	legacyKey: string;
}

/**
 * The group key of an account before DEC-239 (DEC-231): a hash of a fixed
 * prefix, the provider and the account's stable id (Google: issuer and
 * `sub`; Microsoft: `tid` and `oid`; GitHub: the numeric user id). Bindings
 * and group grants of before carry it; it can go once the last of them has
 * ended (90 days after the release that keys groups by address).
 */
export function legacyAccountKey(
	provider: SignInProviderId,
	parts: string[],
): string {
	return sha256Base64url(["tab-mcp sign-in", provider, ...parts].join("\n"));
}

/** One flow's secrets, made by the relay when the browser starts. */
export interface FlowSecrets {
	state: string;
	nonce: string;
	verifier: string;
	redirectUri: string;
}

export interface SignInProvider {
	readonly id: SignInProviderId;
	/** The name on the button: "Google", "Microsoft", "GitHub". */
	readonly name: string;
	/** The provider's authorization URL for this flow (PKCE S256, state, nonce). */
	authorizationUrl(flow: FlowSecrets): Promise<string>;
	/**
	 * The origin of the provider's authorization endpoint, for a page whose
	 * form leads there (CSP `form-action`); throws if it cannot be known.
	 */
	authorizationOrigin(): Promise<string>;
	/** The account behind the callback's code; throws `OidcError` with a reason. */
	complete(code: string, flow: FlowSecrets): Promise<SignInAccount>;
}

/** Microsoft's tenant of personal accounts (`tid` of every consumer account). */
export const MICROSOFT_PERSONAL_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_ID = 255;
const MAX_API_RESPONSE_BYTES = 65_536;

/** The provider vouched for no address: the sign-in is refused. */
export function noVerifiedEmail(provider: string): OidcError {
	return new OidcError(
		"no_verified_email",
		`${provider} gave no verified e-mail address`,
	);
}

/** A claim's value is true: a JSON `true`, or the text "true" some providers send. */
function isTrue(value: unknown): boolean {
	return value === true || value === "true";
}

/** The account of one verified address, trimmed. */
function oneAddress(address: string, legacyKey: string): SignInAccount {
	const email = address.trim();
	return { emails: [email], primary: email, legacyKey };
}

function claim(payload: Record<string, unknown>, name: string): string {
	const v = payload[name];
	if (typeof v !== "string" || v === "" || v.length > MAX_ID) {
		throw new OidcError(`id_token_${name}`, `the ID token has no ${name}`);
	}
	return v;
}

function authorizeUrl(
	endpoint: string,
	params: Record<string, string>,
): string {
	const url = new URL(endpoint);
	for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
	return url.href;
}

/** An OpenID Connect provider through discovery: Google and Microsoft. */
class OidcSignIn implements SignInProvider {
	readonly id: SignInProviderId;
	readonly name: string;
	readonly #client: SignInClient;
	readonly #scope: string;
	readonly #discovery: ProviderDiscovery;
	readonly #jwks: JwksCache;
	readonly #issuerMatches: (payload: Record<string, unknown>) => boolean;
	readonly #account: (payload: Record<string, unknown>) => SignInAccount;

	constructor(options: {
		id: SignInProviderId;
		name: string;
		client: SignInClient;
		scope: string;
		discoveryAt: string;
		expectedIssuer: string;
		development: boolean;
		issuerMatches: (payload: Record<string, unknown>) => boolean;
		account: (payload: Record<string, unknown>) => SignInAccount;
	}) {
		this.id = options.id;
		this.name = options.name;
		this.#client = options.client;
		this.#scope = options.scope;
		this.#discovery = new ProviderDiscovery(
			options.discoveryAt,
			options.development,
			Date.now,
			options.expectedIssuer,
		);
		this.#jwks = new JwksCache(
			async () => (await this.#discovery.get()).jwksUri,
		);
		this.#issuerMatches = options.issuerMatches;
		this.#account = options.account;
	}

	async authorizationUrl(flow: FlowSecrets): Promise<string> {
		const metadata = await this.#discovery.get();
		return authorizeUrl(metadata.authorizationEndpoint, {
			response_type: "code",
			client_id: this.#client.clientId,
			redirect_uri: flow.redirectUri,
			scope: this.#scope,
			state: flow.state,
			nonce: flow.nonce,
			code_challenge: sha256Base64url(flow.verifier),
			code_challenge_method: "S256",
			// The account chooser, so a browser can sign in with another account.
			prompt: "select_account",
		});
	}

	async authorizationOrigin(): Promise<string> {
		return new URL((await this.#discovery.get()).authorizationEndpoint).origin;
	}

	async complete(code: string, flow: FlowSecrets): Promise<SignInAccount> {
		const payload = await redeemIdToken({
			metadata: await this.#discovery.get(),
			jwks: this.#jwks,
			client: this.#client,
			code,
			redirectUri: flow.redirectUri,
			verifier: flow.verifier,
			nonce: flow.nonce,
			issuerMatches: this.#issuerMatches,
		});
		return this.#account(payload);
	}
}

/** Google: the `email` claim, only with `email_verified`. */
function google(
	client: SignInClient,
	development: boolean,
	endpoints: SignInEndpoints,
): SignInProvider {
	const issuer = endpoints.googleIssuer ?? "https://accounts.google.com";
	// Google's ID tokens name the issuer with or without the scheme.
	const bare = issuer.replace(/^https?:\/\//, "");
	return new OidcSignIn({
		id: "google",
		name: "Google",
		client,
		scope: "openid email",
		discoveryAt: issuer,
		expectedIssuer: issuer,
		development,
		issuerMatches: (p) => p["iss"] === issuer || p["iss"] === bare,
		account: (p) => {
			const sub = claim(p, "sub");
			const email = p["email"];
			if (!isEmailAddress(email) || !isTrue(p["email_verified"])) {
				throw noVerifiedEmail("Google");
			}
			return oneAddress(email, legacyAccountKey("google", [issuer, sub]));
		},
	});
}

/**
 * Microsoft, multi-tenant (`/common`: personal and work accounts). The
 * issuer names the token's own tenant, so it is checked against the `tid`
 * inside it; an issuer of another tenant is refused. A personal account (the
 * consumer tenant): `email`, else `preferred_username` when it is an
 * address: the account's sign-in name, which Microsoft verified. A work or
 * school account: `email` only with `xms_edov: true` (the tenant verified the
 * address's domain); Microsoft's `email` alone "isn't guaranteed to be
 * correct", and `preferred_username` is any name the tenant chose.
 */
function microsoft(
	client: SignInClient,
	development: boolean,
	endpoints: SignInEndpoints,
): SignInProvider {
	const authority =
		endpoints.microsoftAuthority ?? "https://login.microsoftonline.com";
	return new OidcSignIn({
		id: "microsoft",
		name: "Microsoft",
		client,
		scope: "openid profile email",
		discoveryAt: `${authority}/common/v2.0`,
		expectedIssuer: `${authority}/{tenantid}/v2.0`,
		development,
		issuerMatches: (p) => {
			const tid = p["tid"];
			return (
				typeof tid === "string" &&
				GUID.test(tid) &&
				p["iss"] === `${authority}/${tid}/v2.0`
			);
		},
		account: (p) => {
			const oid = claim(p, "oid");
			if (!GUID.test(oid)) {
				throw new OidcError("id_token_oid", "the ID token's oid is no GUID");
			}
			const tid = claim(p, "tid");
			const personal = tid === MICROSOFT_PERSONAL_TENANT;
			const email = personal
				? isEmailAddress(p["email"])
					? p["email"]
					: p["preferred_username"]
				: isTrue(p["xms_edov"])
					? p["email"]
					: undefined;
			if (!isEmailAddress(email)) throw noVerifiedEmail("Microsoft");
			return {
				...oneAddress(email, legacyAccountKey("microsoft", [tid, oid])),
				kind: personal ? "personal" : "work",
			};
		},
	});
}

/**
 * GitHub, an OAuth App with the scope `user:email` (read-only access to the
 * account's addresses): the code (with PKCE, which GitHub supports with
 * S256) for an access token, then one `GET /user/emails` for the addresses
 * marked `verified`, the primary first, and one `GET /user` for the numeric
 * id (the account's key of before, `legacyAccountKey`). The token is not
 * kept.
 */
class GitHubSignIn implements SignInProvider {
	readonly id = "github" as const;
	readonly name = "GitHub";
	readonly #client: SignInClient;
	readonly #origin: string;
	readonly #api: string;

	constructor(client: SignInClient, endpoints: SignInEndpoints) {
		this.#client = client;
		this.#origin = endpoints.githubOrigin ?? "https://github.com";
		this.#api = endpoints.githubApi ?? "https://api.github.com";
	}

	async authorizationUrl(flow: FlowSecrets): Promise<string> {
		return authorizeUrl(`${this.#origin}/login/oauth/authorize`, {
			client_id: this.#client.clientId,
			redirect_uri: flow.redirectUri,
			scope: "user:email",
			state: flow.state,
			code_challenge: sha256Base64url(flow.verifier),
			code_challenge_method: "S256",
			allow_signup: "false",
			prompt: "select_account",
		});
	}

	async authorizationOrigin(): Promise<string> {
		return new URL(this.#origin).origin;
	}

	async complete(code: string, flow: FlowSecrets): Promise<SignInAccount> {
		let response: unknown;
		try {
			response = await fetchJson(
				`${this.#origin}/login/oauth/access_token`,
				{
					method: "POST",
					headers: { "content-type": "application/x-www-form-urlencoded" },
					body: new URLSearchParams({
						client_id: this.#client.clientId,
						client_secret: this.#client.clientSecret,
						code,
						redirect_uri: flow.redirectUri,
						code_verifier: flow.verifier,
					}),
				},
				MAX_API_RESPONSE_BYTES,
			);
		} catch (e) {
			if (e instanceof HttpJsonError) {
				throw new OidcError(`token_${e.error || e.status}`, e.message);
			}
			throw e;
		}
		const answer = (response ?? {}) as Record<string, unknown>;
		// GitHub answers a refused code with HTTP 200 and an `error`.
		if (typeof answer["error"] === "string") {
			throw new OidcError(
				`token_${answer["error"].slice(0, 32)}`,
				"GitHub refused the code",
			);
		}
		const token = answer["access_token"];
		if (typeof token !== "string" || token === "" || token.length > 4096) {
			throw new OidcError("no_access_token", "GitHub sent no access token");
		}
		// The addresses, and the user's numeric id for the account's key of
		// before (DEC-231; the login name can change).
		const [listed, user] = await Promise.all([
			this.#get(`/user/emails?per_page=${MAX_CHOICES}`, token),
			this.#get("/user", token),
		]);
		const id = ((user ?? {}) as Record<string, unknown>)["id"];
		if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
			throw new OidcError("user_id", "GitHub's user has no numeric id");
		}
		const legacyKey = legacyAccountKey("github", [String(id)]);
		if (!Array.isArray(listed)) {
			throw new OidcError("user_emails", "GitHub sent no list of addresses");
		}
		const emails: string[] = [];
		const seen = new Set<string>();
		let primary: string | undefined;
		for (const entry of listed.slice(0, MAX_CHOICES)) {
			const e = (entry ?? {}) as Record<string, unknown>;
			const email = e["email"];
			if (e["verified"] !== true || !isEmailAddress(email)) continue;
			const address = email.trim();
			const key = normaliseEmail(address);
			if (seen.has(key)) continue;
			seen.add(key);
			if (e["primary"] === true && primary === undefined) {
				primary = address;
				emails.unshift(address);
			} else {
				emails.push(address);
			}
		}
		if (emails.length === 0) throw noVerifiedEmail("GitHub");
		return primary === undefined
			? { emails, legacyKey }
			: { emails, primary, legacyKey };
	}

	/** One GET of GitHub's API with the sign-in's access token. */
	async #get(path: string, token: string): Promise<unknown> {
		try {
			return await fetchJson(
				`${this.#api}${path}`,
				{
					headers: {
						accept: "application/vnd.github+json",
						authorization: `Bearer ${token}`,
						"user-agent": "tab-mcp-relay",
						"x-github-api-version": "2022-11-28",
					},
				},
				MAX_API_RESPONSE_BYTES,
			);
		} catch (e) {
			if (e instanceof HttpJsonError) {
				throw new OidcError(`user_${e.status}`, e.message);
			}
			throw e;
		}
	}
}

/** The providers the configuration offers, in the order of the buttons. */
export function signInProviders(
	providers: Partial<Record<SignInProviderId, SignInClient>>,
	development: boolean,
	endpoints: SignInEndpoints = {},
): Map<SignInProviderId, SignInProvider> {
	const out = new Map<SignInProviderId, SignInProvider>();
	if (providers.google !== undefined) {
		out.set("google", google(providers.google, development, endpoints));
	}
	if (providers.microsoft !== undefined) {
		out.set(
			"microsoft",
			microsoft(providers.microsoft, development, endpoints),
		);
	}
	if (providers.github !== undefined) {
		out.set("github", new GitHubSignIn(providers.github, endpoints));
	}
	return out;
}
