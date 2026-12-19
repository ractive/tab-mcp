---
type: iteration
title: "Iteration 55: one group per verified e-mail address, and auto-connect"
status: in-progress
description: "Two steps. First, a browser's sign-in is keyed by a verified e-mail address, not by the provider's account: every browser signed in with the same verified address, with Google, Microsoft or GitHub, is one group (an HMAC of the address with a relay secret; the relay keeps nothing else of it). Second, auto-connect: Claude (Team, Enterprise) and ChatGPT (Business, Enterprise, beta) sign a short identity assertion (ID-JAG) for each member of an organisation; the relay accepts it at /token as a JWT-bearer grant and connects the AI app to the group of the asserted address, if that group trusts the issuer (the operator lists it on a company relay; the user adds it in the extension on the hosted relay). Approved by the owner 2026-12-18 (DEC-239)."
timestamp: 2026-12-18T12:00:00+01:00
tags: [iteration, relay, extension, oauth, pairing, security]
---
# Iteration 55: one group per verified e-mail address, and auto-connect

The owner, 2026-12-18: an AI app should connect to a user's browsers without the pairing
page when the user's organisation already vouches for them. Claude calls it
**auto-connect**, ChatGPT **managed authorization**; both implement MCP's stable
**Enterprise-Managed Authorization** extension (protocol revision 2026-07-28). The AI app
gets a short JWT (an *ID-JAG*) signed for the member, presents it at the relay's `/token`,
and gets an access token: no pairing page, no consent.

The ID-JAG names the member by e-mail address. The owner's answer to "how does the relay
find the browsers": the user **is** a verified e-mail address. Not only for auto-connect:
a browser's sign-in (DEC-231) is keyed by the verified address instead of the provider's
account, so a browser signed in with Google and one signed in with GitHub under the same
address are one group. That also ends the owner's earlier concern that choosing another
provider in another browser splits the browsers into two groups.

Not in this iteration: the owner's separate proposal to change the connection model
(codes always, sign-in only in the extension). Where they touch, see "Interactions".

## Owner decisions (2026-12-18)

On the first version of this plan (PR 277):

- **The group key is a keyed hash of a verified e-mail address, from any provider**
  (HMAC with a relay secret, `TAB_MCP_HASH_KEY`). It replaces DEC-231's account key for
  every sign-in group. Normalisation: trim and lower-case, nothing else (no folding of
  Gmail dots or `+` tags). A random salt per record was considered (the owner asked) and
  cannot work: matching an ID-JAG's address to a group needs the same hash every time.
- **What counts as verified**: Google `email_verified`; GitHub a verified address
  (`user:email`); Microsoft personal accounts (consumer tenant
  `9188040d-6c67-4c5b-b112-36a304b66dad`) always, their address being the sign-in name
  Microsoft verified (to confirm in the spike); Microsoft work accounts only with
  `xms_edov: true`.
- **GitHub with several verified addresses**: the user chooses one. The extension says
  that the address is what identifies the user and must match their other browsers'.
- **The address goes to the extension for display** ("Signed in as <address> with
  <provider>"); the relay stores only the HMAC.
- **Existing sign-ins keep working** (owner, 2026-12-18, replacing "no migration": "is
  this backwards compatible? Existing logins should still work"): bindings and group
  grants of before stay in their account's group and work as before; they are merged
  into the address's group at the next sign-in with that account (a browser's, or an AI
  app's on the pairing page), member ids, labels and group grants included. A
  `signin.v2` extension is told (`legacy`) and may offer to sign in again.
- **Risk**: "Don't be over-concerned. If someone owns an e-mail address of someone else,
  it's game over anyway." No safeguards beyond "verified only" (and the 30 days below).
- Answers to the open questions:
  1. A Claude Team organisation for testing exists: the spike (PR 0) runs against it.
  2. Hosted relay: only Anthropic's and OpenAI's own issuers.
  3. Company relay: one click per user.
  4. Auto-connect only while the group's latest sign-in is at most 30 days old.
  5. The relay stores only the HMAC; the address goes to the extension for display.
  6. Keyed hash with a relay secret (above).
  7. An operator's identity-provider issuer must name `domains`, else the relay refuses
     to start (decided with the updated plan, below).
  8. An ID-JAG without `resource` is refused.
  9. GitHub: every verified address is offered, the user chooses.
  10. Microsoft personal accounts can auto-connect.
  11. Claude's express admin setup: not in the first version; a later step for company
      relays (below, "Later").
  12. Privacy texts and consent screens change.

On the updated plan (2026-12-18, "implement the auto connect etc."), the three questions
it still asked:

1. **Accounts without a verified address cannot sign in** (an Entra tenant that has not
   verified its domain, or until the relay's Microsoft app registration emits
   `xms_edov`): accepted. They use another provider or codes.
2. **A new `TAB_MCP_HASH_KEY`**: the relay keeps a check value of the key in the store
   and, when the key changed, ends every binding with `rekeyed`: yes.
3. **An operator's identity-provider issuer without `domains`** (one that is not a
   Claude or OpenAI issuer) stops the relay from starting: yes (PR 3).

## Goal

- **One group per verified address**: every browser signed in with the same verified
  e-mail address, at Google, Microsoft or GitHub, is a member of one group. The panel
  says "Signed in as <address> with <provider>".
- **Auto-connect**: an AI app of a Claude organisation (and, once OpenAI allows it, a
  ChatGPT workspace) whose admin set up the relay as a connector with auto-connect
  reaches the member's own browsers without pairing, as a group grant exactly like
  today's sign-in on the pairing page (DEC-232): `list_tabs`, `use_tab`, `tab`, routing
  and the panels' grant list unchanged.
- **Company relay** (self-hosted): the operator names the trusted issuers; users allow
  one with a click.
- **Hosted relay** (`tab-mcp.ractive.ch`): each signed-in user adds their own
  organisation's Claude or ChatGPT issuer in the extension.
- Revocation is the user's: removing the trusted issuer in the panel ends every token
  it gave, at once.

## Background

### What the specifications say (read 2026-12-18)

Sources: the MCP extension (stable, 2026-07-28), the ID-JAG draft
**draft-ietf-oauth-identity-assertion-authz-grant-06** (October 2026; the MCP text links
-04), RFC 7523, Claude's developer guide "Enterprise Managed Auth for connectors", and
the client metadata documents fetched from claude.ai and chatgpt.com. "Confirmed" below
means read in those sources; "not confirmed" means nobody documents it and only a test
will tell.

**The token request** (MCP §5, draft §4.4; confirmed):

```http
POST /token
Content-Type: application/x-www-form-urlencoded

grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer
&assertion=<ID-JAG>
&client_id=https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client
&client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer
&client_assertion=<the client's own private_key_jwt>
&resource=https://tab-mcp.ractive.ch/s/tab-mcp-extension/mcp
&scope=tools
```

`resource` and `scope` are optional in the draft and the MCP text; Claude sends them.
Claude sends a form `POST` and does not follow redirects.

**Client authentication** (confirmed). Draft -06 §4.4: the authorization server "SHOULD
require client authentication" and "MUST reject a request that has neither client
authentication nor a sender-constrained ID-JAG ... with `invalid_client`"; if the client
authenticates, the `client_id` claim must name it, else `invalid_grant`. A public client
with `none` is therefore not enough. The clients:

- Claude: "if you use Claude's Client ID Metadata Document and list `private_key_jwt` in
  `token_endpoint_auth_methods_supported`, Claude uses the client ID
  `https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client`". That document
  (fetched 2026-12-18): `token_endpoint_auth_method: "private_key_jwt"`,
  `token_endpoint_auth_signing_alg: "ES256"`, `jwks_uri: "https://claude.ai/v1/mcp/jwks"`,
  `grant_types` including `urn:ietf:params:oauth:grant-type:jwt-bearer`. The public
  document `https://claude.ai/oauth/mcp-oauth-client-metadata` is `none`. The relay
  already lists `["none", "private_key_jwt"]` (DEC-106) and accepts a `jwks_uri` on the
  client id's host, so it can authenticate Claude's confidential client today.
- ChatGPT: `https://chatgpt.com/oauth/client.json` (fetched 2026-12-18):
  `private_key_jwt`, `RS256`, `jwks_uri: "https://chatgpt.com/oauth/jwks.json"`,
  `grant_types` including `jwt-bearer`. That ChatGPT presents this client id with an
  ID-JAG, and that its ID-JAG's `client_id` claim is this URL: **not confirmed**.

**The ID-JAG** (draft §3.1, Claude's guide; confirmed for Claude):

- Header `typ: oauth-id-jag+jwt` (MUST). Algorithms: RS256 mandatory to implement, ES256
  recommended; Claude: "Accept ES256 and RS256, and reject every other `alg`".
- Required: `iss`, `sub`, `aud` (the relay's `issuer` exactly, a string or an array of
  exactly one), `client_id`, `jti`, `exp`, `iat`. Optional: `resource`, `scope`,
  `email`, `tenant`, `aud_tenant`, `aud_sub`, `auth_time`, `amr`, `acr`, `act`, `cnf`,
  `authorization_details`.
- Claude's example: `iss` `https://identity.anthropic.com/issuers/<issuer-id>`, an
  opaque `sub`, `email`, `aud: ["https://auth.example.com"]`, `client_id`, `resource`,
  `scope`, `aud_tenant` (only if the admin typed a tenant ID; "Claude doesn't check the
  value"), and `exp` 45 seconds after `iat`.
- `resource` in a Claude-issued ID-JAG is the `resource` of the server's protected
  resource metadata; if Claude cannot fetch it, the server's origin (which the relay then
  refuses: it publishes no such resource).

**The issuer and its keys** (confirmed for Claude, not for ChatGPT):

- Claude-issued: `https://identity.anthropic.com/issuers/<issuer-id>`, one per Claude
  organisation, "isn't the organization's ID". Keys: "fetch
  `<iss>/.well-known/openid-configuration`, confirm that its `issuer` equals `iss`, and
  fetch the key set from its `jwks_uri`"; the document "isn't a full OpenID Connect
  configuration". Match `iss` exactly, path included, before fetching any key ("Claude
  issuer URLs differ only in the path, so a prefix or host match admits other customers'
  users"). Do not pin keys; fetch again on an unknown `kid`.
- OpenAI-issued: `https://auth.openai.com/issuers/<workspace id>` (Supabase's and
  Firecrawl's guides). Where its keys are: **not confirmed**; the draft (§7.1) says
  RFC 8414 metadata at the issuer, falling back to OpenID discovery, so the relay tries
  `<iss>/.well-known/openid-configuration`, then
  `https://auth.openai.com/.well-known/oauth-authorization-server/issuers/<id>`.

**Checks the relay must run** (Claude's list, which is draft §4.4.1 made concrete):
issuer exact match against a trusted one, keys from its discovery document (issuer
equal), signature (ES256, RS256 only), `typ`, `aud`, `client_id` claim equals the
request's authenticated client, `sub` present, `exp` not passed and `iat` not in the
future (at most 60 s skew), **`jti` accepted once per issuer** and remembered until
`exp` plus skew (refuse if `jti` is missing or cannot be checked), `resource` (claim and
parameter) each a resource the relay publishes. Errors: `invalid_target` for the
`resource` parameter, `invalid_grant` for any failed check, `access_denied` for a valid
ID-JAG whose user the server has no place for (a re-issued ID-JAG will not help); its
`error_description` is shown to the admin in Claude's connection test.

**Metadata** (confirmed): `grant_types_supported` must include
`urn:ietf:params:oauth:grant-type:jwt-bearer`; `authorization_grant_profiles_supported`
SHOULD include `urn:ietf:params:oauth:grant-profile:id-jag` (and then MUST list
jwt-bearer); it MUST NOT disclose which issuers are trusted (draft §9.7). The `issuer`
must never change, "even by a trailing slash", or Claude-issued sign-ins stop.

**Tokens** (confirmed): no refresh token for this grant (draft §4.4.4 "SHOULD NOT";
Claude: "don't issue a refresh token for this grant"). When the access token expires the
client presents a new ID-JAG, without the user; "a short lifetime such as one hour
works". Tokens already issued stay valid after the member is removed from the
organisation, "so the lifetime bounds how long that user keeps access".

**Matching by e-mail** (confirmed). Draft §9.8: a server that resolves the subject by
`email` "relies on the administrators of the issuer tenant for those values. It SHOULD
do so only when it trusts that issuer tenant as authoritative for them". Claude's guide:
find a Claude-issued user "by `email`, not by `sub`", compare the whole address ignoring
letter case, keeping dots and plus tags; and: "Sign a user in by `email` only when your
service has verified that user's email address ... An issuer URL isn't a secret, and
whoever runs an identity provider can put any address in `email`".

**What the AI apps offer** (confirmed unless marked):

- **Claude**: Team and Enterprise. An Owner adds the custom connector (Organization
  settings > Connectors), then Auto-connect > Set up > Identity source "Claude-issued",
  copies the Issuer URL, optionally a Tenant ID, runs "Test connection", chooses roles and
  scopes, "Save & turn on". Claude tries auto-connect first and falls back to the normal
  sign-in when it fails. Claude checks organisation membership only, not SSO or MFA. Not
  through MCP tunnels. Custom connectors are supported. **Not confirmed**: that the
  Auto-connect row shows for a custom connector at a URL Anthropic has not marked (the
  guide implies it does: it tells developers to test at a URL other than their listing's);
  whether setup can be saved when the admin's own connection test fails.
- **ChatGPT**: Business and Enterprise, beta. Workspace settings > Plugins > the plugin >
  Managed Authorization > Set up > identity source "OpenAI" > copy the Issuer URL.
  **"The beta doesn't support custom plugins owned by the workspace"** (OpenAI help
  20001751): ChatGPT cannot auto-connect to the relay until that changes or tab-mcp is a
  listed plugin. The ID-JAG's claims are not documented by OpenAI; Supabase requires
  `email` and accepts ChatGPT's, so it carries one (indirect).

### Spike findings (PR 0, 2026-12-18)

In the owner's Claude Team organisation: a throwaway capture server (metadata like the
relay's, `/token` always `access_denied`) behind an ngrok address, added by the owner as
a custom connector; "Test connection" in the Auto-connect setup. Results:

- **Custom connectors get Auto-connect**: "Add custom connector" detected OAuth from the
  metadata and offered "Sign-in method: Auto-connect" for an arbitrary URL. Identity
  source "Claude (Claude-issued)"; "Your identity provider" needs SSO. Claude's consent
  text: it sends "each member's email address, a unique identifier, and sign-in details,
  such as how and when they last signed in", and "checks organization membership only".
- **Issuer and keys**: `https://identity.anthropic.com/issuers/iss_…` (one per
  organisation). `<iss>/.well-known/openid-configuration` answers, `issuer` equals `iss`,
  `jwks_uri` `<iss>/jwks.json`, `id_token_signing_alg_values_supported: ["ES256"]`,
  `claims_supported` iss, sub, aud, exp, iat, jti, client_id, email, scope, aud_tenant
  (no `resource` listed, but it is sent). The key set has one EC P-256 ES256 key and two
  RSA RS256 keys, each with `kid`.
- **Requests before the token**: `POST /mcp` (401), `GET
  /.well-known/oauth-protected-resource/mcp`, `GET /.well-known/oauth-authorization-server`,
  user agent `python-httpx`.
- **The token request**: form `POST /token`, `grant_type` jwt-bearer, `client_id`
  `https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client`, `resource` =
  the protected resource metadata's `resource` (the `/mcp` URL), `scope=tools`,
  `client_assertion_type` jwt-bearer, no other fields.
- **The ID-JAG**: header `alg: ES256`, `typ: oauth-id-jag+jwt`, `kid`. Claims: `iss`,
  `sub` (opaque), `aud` an array of one, the authorization server's `issuer` (origin, no
  path), `client_id` (the confidential client), `email` (the member's Claude address),
  `resource` (as the parameter), `scope: "tools"`, `jti`, `iat`, `exp` = `iat` + 45 s,
  **`nbf` = `iat` − 15 s** (not in the plan before: checked with the skew, token
  endpoint step 4), and also `acr`, `amr`, `auth_time` (the member's last Claude
  sign-in; ignored). No `aud_tenant` with Tenant ID empty.
- **The client assertion** (private_key_jwt): header **`typ: client-authentication+jwt`**,
  `alg: ES256`, `kid`; claims `iss` = `sub` = the client id, `aud` the authorization
  server's `issuer` as a string, `jti`, `iat`, `nbf`, `exp` = `iat` + 150 s. The relay's
  private_key_jwt check must accept this `typ` (and a missing one, for other clients).
- **Errors**: Claude shows the JSON answer to the admin verbatim (`http_status`,
  `error`, `error_description`), so `error_description` texts must be written for an
  admin.
- **The member's address is the organisation's**: the owner's Claude Team organisation
  is the work one, so the ID-JAG carries the work address. Auto-connect reaches the
  owner's browsers only if they sign in with that address, here a Microsoft work
  account: that needs `xms_edov` in the relay's Microsoft app registration, and a work
  tenant may refuse user consent to a third-party app (then IT must consent or the user
  signs in with Google under the same address).
- Not checked: the Microsoft personal and work account claims (after PR 1, with the app
  registration's optional claims), ChatGPT.

### Verified e-mail per provider

| Provider | What proves the address | Change at sign-in |
|---|---|---|
| Google | `email` with `email_verified: true` in the ID token | none: the scope is already `openid email` |
| Microsoft, personal (`tid` the consumer tenant) | `email` (else `preferred_username` when it is an address): the account's sign-in name, which Microsoft verified when the account was made. **To confirm in the spike**: that consumer ID tokens carry `email` with the `email` scope, and that it is the sign-in name. | scope `openid profile email` |
| Microsoft, work or school (Entra) | `email`, only with the optional claim `xms_edov: true` ("the user's email domain owner has been verified"; Microsoft: `email` "isn't guaranteed to be correct ... never use it for authorization") | scope `email`; the app registration gets the optional ID token claims `email` and `xms_edov`, and `removeUnverifiedEmailClaim: true` (Graph `authenticationBehaviors`) |
| GitHub | the addresses with `verified: true` from `GET /user/emails`; one, chosen by the user when there are several | scope `user:email` (a new consent line at GitHub, read-only access to e-mail addresses), one more API call with the same token, which is then dropped as now |

**An account without a verified address cannot sign in any more** (`signin_error=
no_verified_email`): a Google account whose address is unverified, a work account whose
tenant has not verified its domain, a GitHub account without a verified address. Codes
stay for them.

## Design

### Part 1: one group per verified e-mail address

- **The key.** `group = base64url(HMAC-SHA256(TAB_MCP_HASH_KEY, "tab-mcp e-mail\n" +
  normalise(address)))`, `normalise` = trim, then lower-case. It replaces DEC-231's
  `accountKey` (provider and account id) everywhere a sign-in group is keyed: a
  browser's sign-in, and an AI app's sign-in on the pairing page (DEC-232). Identity
  binding (DEC-077, `TAB_MCP_OIDC_*`) is not touched.
- **`TAB_MCP_HASH_KEY`**: at least 32 random bytes, base64 or base64url (for example
  `openssl rand -base64 32`). Required when sign-in is configured: the relay refuses to
  start without it (no unkeyed fallback). **Set it once**: a new key makes every group
  key new, so every browser is in a group of its own again and must sign in again, and
  every group grant reaches no browser. The configuration docs and the self-hosting
  guide say so; the hosted relay keeps it in the Keychain and passes it through tofu, as
  the providers' secrets.
- **What one group now spans**: every provider. A Microsoft personal and a work account
  with the same address, which were two groups (DEC-231's `kind`), are now one. The
  group still holds at most 16 browsers.
- **What the relay keeps**: the HMAC, which provider each browser signed in with (for
  display in the group), the browser's label, when it signed in. No address, no account
  id. A copy of the store without the key tells nothing about the address; with the key,
  a guessed address can be checked.
- **What the extension gets**: `signin.done` carries the address as `displayName`;
  every panel says "Signed in as <address> with <provider>". The relay sends it once and
  keeps it nowhere, as the display name today.
- **GitHub with several verified addresses**: the relay does not bind yet. After
  `signin.complete` it sends `signin.choose {provider, emails, expiresAt}` (2 minutes,
  this session only, kept in memory); the extension shows the choice in its sign-in tab
  (`signin.html`, still open) and answers `signin.pick {email}`, which must be one of
  them; then the relay binds and sends `signin.done`. A session without the new
  capability (an older extension) gets the primary address if it is verified, else
  `signin.failed` `no_verified_email`. On the pairing page (an AI app's sign-in), the
  relay's own page asks the same question before it pairs.
- **The texts** (draft):
  - The choice, heading: "Which e-mail address is yours here?" Body: "tab-mcp knows you
    by your e-mail address. All your browsers signed in with the same address work
    together, whether you signed in with Google, Microsoft or GitHub, and your
    organisation's Claude or ChatGPT finds you by it. Choose the address you use in your
    other browsers." Button: "Use this address".
  - In the panel under "Signed in as <address> with <provider>": "Your e-mail address
    connects your browsers. Sign in with the same address in your other browsers, with
    any of the three."
  - The sign-in refused: "This account has no verified e-mail address, so tab-mcp cannot
    tell who you are. Verify one at <provider>, or sign in with another provider."
- **Existing sign-ins keep working** (owner, 2026-12-18; this replaced "no migration").
  SQLite schema 9 keeps every binding and group grant and marks the bindings `legacy`
  (a column with default 1, so a rollback relay's rows are legacy too); their groups
  keep their account keys (DEC-231 `accountKey`, now `legacyAccountKey`). They work as
  before: a `signin.v1` extension sees no difference, a `signin.v2` one gets `legacy:
  true` in `session.signIn` and `group`. The providers still compute the account's old
  key at every sign-in (GitHub reads `GET /user` for the id again), only to find legacy
  rows: once the address's group key `E` is known (after the GitHub pick), the store's
  `mergeLegacyGroup(old key, E)` moves, in one transaction, every live legacy binding of
  the old key into `E` (member ids and labels kept, `legacy` dropped) and every group
  grant of the old key to `E` (`group_key` and address id `group:E`). Same account, same
  person. The moved members get a `group` without `legacy`; AI apps paired with the old
  group keep working without pairing again. The pairing page's sign-in merges too. More
  than 16 together: nothing moves (`signin.merge_full`), the sign-in goes on. A new
  `TAB_MCP_HASH_KEY` still ends every binding, legacy included (`rekeyed`).

### Part 2: auto-connect

#### The trust rule

An ID-JAG from issuer `I` naming `email` `E`, presented by an authenticated client `C`,
gives a grant for the group `G = HMAC(E)` only when:

1. `G` trusts `I`: a trust record `(G, I)` exists, added by a member of `G`, and `I` is
   allowed by the settings now (an operator issuer, or one matching a user pattern).
2. A member of `G` signed in at most 30 days ago (owner): the address was verified
   recently. Membership itself still lasts 90 days.
3. `C` is a client allowed for `I` (the setting's `clients`, else any client that
   authenticates with `private_key_jwt` and equals the `client_id` claim).
4. For an operator issuer with `domains`, `E`'s domain is one of them.

The trust is always the user's own act, also on a company relay (owner, one click): the
operator's setting makes an issuer known and offered; the user allows it.

The hosted relay's patterns admit only the AI vendors' own issuers,
`https://identity.anthropic.com/issuers/<id>` and `https://auth.openai.com/issuers/<id>`
(owner): there the vendor puts the account's own address in `email`. An identity
provider's issuer (Okta, Entra) asserts whatever address its admin types; company relays
may list one as an operator issuer, with `domains`.

#### Settings

Both optional; without either the relay offers no auto-connect, answers
`unsupported_grant_type` as today, and its metadata does not change. Either needs
browser sign-in and `TAB_MCP_HASH_KEY`.

- `TAB_MCP_ID_JAG_ISSUERS`: the operator's issuers, a JSON array:

  ```json
  [{"issuer": "https://identity.anthropic.com/issuers/abc123",
    "name": "Acme's Claude",
    "domains": ["acme.com"],
    "clients": ["https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client"]}]
  ```

  `issuer` exact; `name` shown in the panel; `domains` the e-mail domains it may assert;
  `clients` optional. An issuer that is not a vendor's (not matching a built-in Claude or
  OpenAI form) must name `domains`, else the relay refuses to start (owner, 2026-12-18).
- `TAB_MCP_ID_JAG_USER_ISSUERS`: patterns of issuers a user may add, a JSON array:

  ```json
  [{"pattern": "https://identity.anthropic.com/issuers/*", "name": "Claude",
    "clients": ["https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client"]},
   {"pattern": "https://auth.openai.com/issuers/*", "name": "ChatGPT",
    "clients": ["https://chatgpt.com/oauth/client.json"]}]
  ```

  `*` matches exactly one path segment of `A-Z a-z 0-9 - _` (at most 128). Anything else
  in a pattern is literal. The hosted relay sets these two.
- The access token's lifetime is `TAB_MCP_ACCESS_TOKEN_TTL_S` (default one hour), as for
  every grant. No refresh token.

#### Store

- Bindings: as DEC-231's, `group` now the address HMAC; `createdAt` (the sign-in) also
  decides the 30 days.
- New `TrustRecord { group, issuer, grantSeed, memberId, createdAt }`: `grantSeed`
  random per record, for the grant ids below (it has nothing to do with the address
  hash); `memberId` the member that added it.
- Optional methods, all or none, with conformance tests: `putTrust(record, maxPerGroup)`,
  `getTrust(group, issuer)`, `listTrusts(group)`, `deleteTrust(group, issuer)`.
  `deleteExpired` drops trusts of groups without a live binding. At most 8 per group.
- `TokenRecord.issuer?`: the ID-JAG's issuer, marking an auto-connect grant. A store that
  drops it shows the grant as a pairing-page group grant; removing the trust then does
  not find it, but its token ends within the hour (no refresh token).
- SQLite, after Part 1's schema 9 (the bindings' `legacy` column, `hash_key`): a
  `trusts` table (key `(group_key, issuer)`), `tokens.issuer`. `min_reader_version` stays
  6: an older relay ignores the table and the column. Trusts are only ever keyed by an
  address's group: a session whose binding is `legacy` cannot add one (below), and a
  merge has none to move.

#### Grants

- One grant per `(trust, client)`: its id is derived from the trust's `grantSeed` and the
  client id, so every access token minted for Claude in that organisation joins one
  grant, and `group.grants` lists it once ("Claude, auto-connect from <name>"). A trust
  removed and added again gets a new seed, so the revoked grant's tombstone does not
  refuse the new one.
- The record: `group`, `addressId` `group:<key>`, `app` from the resource
  (`/s/<app>/mcp`, an app in `TAB_MCP_SIGN_IN_APPS`), `clientId`, `clientName` from the
  client's metadata, `scopes: ["tools"]`, `clientAuth: "private_key_jwt"`, `issuer`.
- Routing, `list_tabs`, `use_tab`, `tab`, "Answered by", limits: unchanged (DEC-232).
- **Stopping it**: "Disconnect" on an auto-connect grant in the panel is "Stop
  auto-connect from <name>": it removes the trust and revokes its grants (tokens end at
  once, calls in flight end with `-31009`). A plain revocation would not last: the AI app
  presents a new ID-JAG at its next call. Signing out the last browser ends the group,
  its trusts and so auto-connect.

#### The token endpoint

`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`, only when auto-connect is
configured, in this order:

1. Client authentication: `private_key_jwt` required (DEC-106's checks); none, or `none`,
   is `invalid_client` (401). The client assertion's header `typ` may be
   `client-authentication+jwt` (Claude's, spike) or absent; any other `typ` is refused as
   today. `assertion` exactly once, at most 8 KiB.
2. Decode without trusting: header `typ` `oauth-id-jag+jwt` (case-insensitive), `alg`
   `ES256` or `RS256`, no `crit`; `iss` a string that some trust record or operator
   entry names exactly and the settings allow now. Else `invalid_grant`, **before** any
   fetch.
3. Keys: the issuer's discovery document (`<iss>/.well-known/openid-configuration`, then
   the RFC 8414 form), its `issuer` equal to `iss`, its `jwks_uri` `https`; fetched and
   cached like the identity JWKS (`JwksCache`: 10 minutes, unknown `kid` again after 30 s,
   last good keys for an hour on failure), with the CIMD fetch's SSRF rules; at most 1000
   issuers cached. A fetch failure is `temporarily_unavailable` (503).
4. Signature; then `aud` (the relay's issuer, string or one-element array), `client_id`
   claim equal to the authenticated client and allowed for this issuer, `sub` present,
   `iat` not in the future, `nbf` (if present; Claude sends `iat` − 15 s) not in the
   future and `exp` not past (60 s skew), `exp - iat` at most 10 minutes, `jti` 1-256
   characters, `email` present.
5. `resource`: the claim is required (owner); each value one of the relay's
   `/s/<app>/mcp` for an app in `TAB_MCP_SIGN_IN_APPS` (trailing slash, host case and
   default port ignored), else `invalid_grant`; the parameter, if sent, one the claim
   names, else `invalid_target`. `scope`: absent or containing `tools`; the grant is
   `tools`.
6. Replay: `claimNonce(hash(iss, jti), exp + 60 s)`; taken already, or the store cannot
   say, `invalid_grant`.
7. The group: `G = HMAC(email)`; `getTrust(G, iss)`, a live binding of `G` at most 30
   days old, the operator's `domains`. Any of them missing: `access_denied`, one text:
   "No browser signed in with this e-mail address allows auto-connect from this
   organisation, or none signed in during the last 30 days. Its user can allow it in the
   tab-mcp extension's panel."
8. Issue the access token (no refresh token): `{access_token, token_type: "Bearer",
   expires_in, scope: "tools"}`. Log `oauth.id_jag_granted` / `oauth.id_jag_refused` with
   the reason, the issuer's host and a short hash of the issuer, the client's host;
   never the address or `sub`.

Every refusal's `error_description` is shown verbatim to the Claude admin in the
connection test (spike): each says, for an admin, what is wrong and what to do, and
names no address, `sub` or key.

Limits: the `/token` limits per network as now (DEC-117); ID-JAG failures counted like
client assertion failures (DEC-129); replay entries per issuer capped like the client
assertions' (`MAX_NONCES_PER_HOST`).

Metadata (`/.well-known/oauth-authorization-server`) when configured:
`grant_types_supported` gains `urn:ietf:params:oauth:grant-type:jwt-bearer`;
`authorization_grant_profiles_supported: ["urn:ietf:params:oauth:grant-profile:id-jag"]`.
No issuer is named anywhere public.

### Protocol (extension and relay)

A new capability `signin.v2` in `hello` (the address as the key, the GitHub choice,
auto-connect); every new field and message is for such sessions only. A `signin.v1`
session signs in as before, keyed by the address (primary GitHub address only); a session
with neither is answered byte for byte as today.

| Type | Dir | Fields | Meaning |
|---|---|---|---|
| `session` | R→T | `signIn.autoConnect?: {operator: [{issuer, name}], user: [{name, example}]}` | What this relay accepts: its operator's issuers (offered with "Allow"), and the kinds a user may paste (`example`: `https://identity.anthropic.com/issuers/…`). Absent: no auto-connect here. |
| `signin.choose` | R→T | `provider`, `emails`, `expiresAt` | After `signin.complete`, GitHub only, several verified addresses: choose one. Nothing is bound yet. |
| `signin.pick` | T→R | `email` | The choice; must be one of `emails`, in time. Answered with `signin.done` or `signin.failed` (`code_refused`). |
| `signin.done` | R→T | `displayName` | Now the verified address. |
| `signin.failed`, `signin_error=` | R→T | reason `no_verified_email` | The provider gave no verified address. |
| `signin.ended` | R→T | reason `rekeyed` | The relay's groups were rekeyed (a new `TAB_MCP_HASH_KEY`): sign in again. |
| `session`, `group` | R→T | `signIn.legacy?`, `legacy?` | `signin.v2` only (PR 1): the browser's sign-in is from before groups were addresses (its account's group); it works, and signing in again joins the address's group. |
| `group` | R→T | `members[].provider`, `autoConnect?: {fresh, trusts: [{issuer, name, addedAt, addedBy}], maxTrusts}` | Which provider each browser signed in with; the group's trusts, and `fresh`: a member signed in during the last 30 days. A `legacy` group gets no `autoConnect` (an ID-JAG names an address and never reaches it). |
| `trust.add` | T→R | `issuer` | Allow auto-connect from this issuer. Answered by `group` to every member (with a notice there), or `trust.failed` with `reason`: `not_allowed` (no pattern or operator issuer matches), `full` (8), `legacy` (this browser's sign-in is from before groups were addresses: the panel says "Sign in again first"), `store_unavailable`. |
| `trust.remove` | T→R | `issuer` | Stop it: the trust and its grants end. Answered by `group`. |

`group.grants` entries of an auto-connect grant gain `autoConnect: {issuer, name}`; the
existing `group.grant.revoke` for it means removing the trust.

### The extension

- **Sign-in**: "Signed in as <address> with <provider>" and the line about the address
  connecting the browsers; the GitHub choice in `signin.html`; the refusal text for an
  account without a verified address. Each member in the group list shows its provider.
- **Settings > Auto-connect**, while signed in and the relay offers it: one line on what
  it is ("Your organisation's Claude or ChatGPT can reach this browser without
  pairing."), "Works for the Claude or ChatGPT account with the address <address>", or
  "Sign in again to use auto-connect" after 30 days; the trusts with "Remove"; "Add
  organisation": a field for the issuer URL, checked by the relay, then a confirmation
  naming the kind ("Claude organisation") and the full URL. An operator's issuers are
  listed with "Allow".
- A new trust and the first grant of each trust are announced in every panel (notice and
  notification), as a new member is.
- The grant list shows auto-connect grants with the organisation's name and "Stop
  auto-connect" instead of "Disconnect".

### Steps, as each person does them

**The Claude organisation's Owner** (hosted relay):

1. Organization settings > Connectors > add a custom connector:
   `https://tab-mcp.ractive.ch/s/tab-mcp-extension/mcp` (one connector reaches Chrome,
   Edge and Firefox members alike: the group spans them).
2. The connector > Auto-connect > Set up > Identity source **Claude-issued**. Copy the
   **Issuer URL**. Leave **Tenant ID** empty.
3. Give the Issuer URL to the members who use tab-mcp (it is not a secret).
4. "Test connection" passes only if a browser of the Owner's, signed in with the
   Owner's Claude address, trusts the issuer. Choose roles, scopes (`tools`), "Save &
   turn on".

**ChatGPT's admin**: the same in Workspace settings > Plugins > Managed Authorization,
identity source **OpenAI**, once OpenAI allows it for custom plugins (not today).

**The user**:

1. Signs in in the extension (Google, Microsoft or GitHub) with the address of their
   Claude account.
2. Panel > Settings > Auto-connect > "Add organisation", pastes the Issuer URL, confirms.
3. Uses the connector in Claude: no pairing page. Each panel announces "Claude is
   connected through auto-connect from <organisation>".

**A company's IT** (company relay): sets `TAB_MCP_HASH_KEY`, browser sign-in,
`TAB_MCP_ID_JAG_ISSUERS` with its Claude issuer (and `domains`), the relay address by
policy (iteration 54); the Owner sets up the connector at the company relay's address.
Users click "Allow" next to the organisation in the panel.

### Threats (A16 changes, A18 new)

Short, as the owner asked: whoever controls someone's mailbox has won anyway.

- **A16, the group is an address.** Whoever gets a verified address `E` at Google,
  Microsoft or GitHub joins `E`'s group. Verified means: that provider checked the
  mailbox once, at some time; an address someone lost (a former employer's) may still
  count as verified at a provider. No safeguard beyond "verified only" (owner). Microsoft
  work accounts count only where the tenant verified the domain (`xms_edov`), so a
  tenant cannot claim an address on a domain it does not own.
- **A18, auto-connect.**
  - A group is reached only from an issuer one of its members added, so a hostile
    organisation reaches nobody who did not add it. On the hosted relay only the AI
    vendors' issuers can be added, where the vendor signs the member's own account
    address; an organisation that controls the address's mail domain controls the
    mailbox too (above).
  - The AI vendor can sign any address under its issuers, so it reaches every group that
    trusts one of them: inherent, documented.
  - A member removed from the organisation keeps access until the last access token
    ends (one hour, no refresh token). An address reassigned to someone else counts
    only while a member of the group signed in within 30 days.
  - A stolen ID-JAG is useless without the client's key (`private_key_jwt`), works once
    (`jti`), and lives at most 10 minutes (Claude's: 45 s). `aud` and `resource` must be
    the relay's, so an ID-JAG meant for another server is refused.
  - The relay fetches an issuer's keys only after `iss` matched a trust or an operator
    entry exactly, with the CIMD fetch's rules, so arbitrary URLs make it fetch nothing.
  - `access_denied` has one text, given only to an authenticated client with a valid
    ID-JAG for that address.

### Interactions

- **Iteration 54 (DEC-238, managed relay address)**: a company that sets the relay by
  policy may want to set the trusted issuer by policy too (a second managed setting).
  Not in this iteration.
- **The proposed connection-model change** (codes always, sign-in only in the
  extension): auto-connect depends only on the browser's sign-in, so it is unaffected;
  Part 1 changes the AI app's sign-in on the pairing page as long as it exists.
  Claude's fallback when auto-connect fails is the pairing page, whatever it offers.
- **Pages with the client library**: none. Their `oidc` pairing (identity binding) is
  unchanged; sign-in groups are for the extension's apps (`TAB_MCP_SIGN_IN_APPS`).

### Later: Claude's express admin setup (company relays)

Not in the first version (owner). What it is (Claude's developer guide, 2026-12-18):
the admin clicks "Connect" in Claude's auto-connect setup and approves one consent
screen at the server; Claude then hands the server its issuer URL. The server would:

- support the scope `ema_issuer:manage` and list it in `scopes_supported` (the
  "Connect" button shows only then, and only with `none` in
  `token_endpoint_auth_methods_supported`, which the relay has);
- grant it only to Claude (`https://claude.ai/oauth/mcp-oauth-client-metadata`, or its
  `/confidential_client` form), redirect URI exactly
  `https://claude.ai/api/mcp/auth_callback`, never unasked, and only to an administrator
  of the "workspace", on a consent screen that names it and says approval replaces its
  issuers;
- put `iss` in every redirect back (RFC 9207; the relay does);
- answer that token request with `ema_setup_endpoint` (same origin) and no refresh
  token; accept a `PUT {"ema_issuer": …}` with that token, store it as the workspace's
  trusted issuer, return `aud_tenant` if it uses tenants; refuse with `access_denied`
  (not an admin) or `issuer_in_use`; accept only Claude issuer URLs (and the workspace's
  own SSO issuer).

For the relay this needs what it lacks: an administrator who signs in at the relay (for
example addresses named in a setting, signed in through Part 1), and operator issuers
kept in the store rather than in an environment variable. It does not fit the hosted
relay, where each user trusts their own organisation and there is no administrator.
Not confirmed: whether the "Connect" button shows for a custom connector, and whether
ChatGPT has an equivalent.

## Tasks

### PR 0: the spike (Claude Team organisation)

- [x] On a test relay: `TAB_MCP_ID_JAG_ISSUERS` for the owner's Claude organisation, the
      grant and checks of PR 3 with a hard-coded group; confirm the unknowns: the
      Auto-connect row for a custom connector, the discovery document, `alg`, the
      `client_id` Claude presents, `resource`, lifetime, the connection test's texts
- [ ] Microsoft personal account: `email` with the `email` scope, equal to the sign-in
      name; a work account with and without `xms_edov`
- [x] Record the findings in this file before PR 1

### PR 1: relay, groups by verified e-mail address

- [x] `TAB_MCP_HASH_KEY` (required with sign-in, at least 32 bytes), the HMAC key
      replacing `accountKey`, also for the pairing page's sign-in
- [x] Providers: Google `email_verified`; Microsoft scope `email`, personal accounts,
      `xms_edov` for work accounts; GitHub `user:email`, `GET /user/emails`;
      `no_verified_email`
- [x] `signin.v2`; `signin.choose` / `signin.pick`; the pairing page's choice;
      `signin.done.displayName` the address; `group.members[].provider`;
      `signin.ended` `rekeyed`
- [x] SQLite schema 9 (bindings of before kept, `legacy`; merged with their group grants
      at the account's next sign-in, `mergeLegacyGroup`); memory store the same
- [x] `docs/protocol.md`, `docs/configuration.md`, `docs/self-hosting.md` ("set the key
      once"), threat model A16

### PR 2: extension, the address as the user

- [x] `signin.v2`; "Signed in as <address> with <provider>", the line about the
      address, each member's provider; the GitHub choice in `signin.html`; the
      refusal text
- [x] `PRIVACY.md`, README, store texts; panel gallery states

### PR 3: relay, auto-connect

- [x] Settings `TAB_MCP_ID_JAG_ISSUERS`, `TAB_MCP_ID_JAG_USER_ISSUERS` (parsing,
      patterns, refusals at start)
- [x] Trust store methods (memory, SQLite), conformance tests; `trust.add`,
      `trust.remove`, `session.signIn.autoConnect`, `group.autoConnect`
- [x] `/token` `jwt-bearer` with the steps above; issuer discovery and JWKS cache;
      replay store; grants with `TokenRecord.issuer`; removing a trust revokes them
- [x] The ID-JAG's `nbf` checked with the skew; the `private_key_jwt` check accepts a
      client assertion with `typ: client-authentication+jwt` (and without `typ`)
- [x] Every `error_description` of the `jwt-bearer` grant written for the Claude admin,
      who sees it verbatim in the connection test
- [x] Metadata; logs `oauth.id_jag_granted` / `oauth.id_jag_refused`
- [x] Threat model A18, `docs/protocol.md`, `docs/self-hosting.md`

PR 3 as built (where it differs from the design above):

- The checks run in the developer guide's order: issuer, keys, signature, `typ`, `aud`,
  `client_id`, `sub`, times, replay, resource. `typ` and `alg` are checked with the
  signature, `nbf` too (Claude sends `iat` − 15 s), all with the 60 s skew.
- Before any fetch, a user pattern's issuer must be trusted by the group of the
  (unverified) `email` claim, not just by some group: the guide's "find the workspace
  first". So an issuer no group of that address trusts, also after `trust.remove`, gets
  `invalid_grant` with the same text as a bad signature, not `access_denied`, and the
  answer tells no one which issuers a group trusts. An operator issuer passes the first
  step on the setting and gets `access_denied` at the group step.
- A store failure in the replay check is `temporarily_unavailable` (503), not
  `invalid_grant`. An unknown `kid` fetches the keys again after 5 s (the identity
  JWKS's interval), not 30 s.
- `putTrust` also answers `"exists"` (the seed stays). A group's trusts end when its last
  binding ends (sign-out, removal), at once, besides `deleteExpired`.
- SQLite schema 10 (PR 1 took 9).
- Review of #279:
  - For a user's issuer every failure before the signature verified, keys that cannot be
    loaded or an unknown `kid` in the refetch wait included, answers as an untrusted
    issuer (400 `invalid_grant`, the same text) and is charged to the network's
    assertion failures; the cause is logged. An operator's issuer keeps the 503.
  - Issuers' key cache and fetch limits are per issuer (1000 slots; 6 fetches, then one
    per 5 s, per issuer), with a host share for the AI vendors' issuer hosts (200, 10/s);
    other hosts keep the CIMD fetch's. A failed issuer waits 30 s, doubling to 15 min; a
    refusal by the limits is no failure and does not try the second discovery address.
  - `trust.add` reads the issuer's discovery document and keys before it stores a new
    trust (they are then cached): `trust.failed` gains `not_found`, `unavailable` and
    `rate_limited` (10 new issuers per group, then one a minute). An issuer that fails
    keeps no cache slot.
  - A client's `/revoke` of an auto-connect token tombstones that grant id; the next
    assertion takes the next of 32 grant ids of the trust and client, so the revocation
    ends the tokens, not auto-connect. Past 32 within the tombstones' 90 days:
    `access_denied` with its own text (stop and allow auto-connect again).
- Sign-ins of before (merge of #278's DEC-239 change): trusts are keyed by address
  groups only. A member whose group is an account's group of before gets no
  `group.autoConnect` (the session keeps the relay's offer, as for a browser not signed
  in); `trust.add` answers `trust.failed` `legacy`, `trust.remove` `unknown_id`. A merge
  into an address's group leaves its trusts and auto-connect grants as they are; the
  members of before see them in their next `group`. No code path of PR 3 moves tokens
  or ends a group of before: ending a group's trusts touches only its own.

### PR 4: extension, auto-connect

- [x] Settings "Auto-connect": trusts, add, remove, operator issuers' "Allow"; the grant
      list's "Stop auto-connect"
- [x] Notices and notifications for a new trust and the first grant of a trust
- [x] `PRIVACY.md`, README, store texts; panel gallery states

### PR 5: ractive.ch (hosted relay; owner's steps marked)

- [ ] The owner: `TAB_MCP_HASH_KEY` into the Keychain; tofu passes it (before PR 1's
      relay is deployed)
- [ ] The owner: Microsoft app registration: optional ID token claims `email` and
      `xms_edov`, `removeUnverifiedEmailClaim: true`
- [ ] tofu: `TAB_MCP_ID_JAG_USER_ISSUERS` with the Claude and OpenAI patterns (with PR 3)
- [ ] Privacy policy at `https://ractive.ch/tab-mcp/privacy/`: the keyed hash of the
      verified address instead of the account id, the trusted issuers, the AI vendor as
      a party that signs for the user, the new consent lines at Microsoft and GitHub
- [ ] A page for organisation Owners: the connector URL and the steps above

## Acceptance criteria

- Browsers signed in with Google, Microsoft and GitHub under one verified address are one
  group; under two addresses, two. A GitHub account with two verified addresses joins
  the group of the one chosen. An account without a verified address is refused.
- The relay stores the address only as its HMAC; logs carry neither.
- The relay refuses to start with sign-in and no `TAB_MCP_HASH_KEY`.
- With no auto-connect setting, the relay's metadata and `/token` answers are byte for
  byte today's.
- An ID-JAG from a trusted issuer, for the address of a group that trusts it and signed
  in within 30 days, presented with Claude's `private_key_jwt` (client assertion with
  `typ: client-authentication+jwt`; ID-JAG with `nbf` 15 s before `iat`, as the spike
  saw), gives a one-hour access token without a refresh token, whose calls go where a
  pairing-page group grant's go.
- Refused, with the right error and an `error_description` an admin can act on: no
  client authentication; `typ`, `alg`, `aud`, `client_id`, `exp`, `iat`, `nbf` in the
  future beyond the skew, lifetime, `jti` replay; no `resource`, or one not the
  relay's; an issuer differing only in its path; an issuer the setting no longer allows;
  an address of no trusting group; a group whose latest sign-in is older than 30 days;
  an operator issuer's address outside its `domains`.
- No key or discovery fetch happens for an issuer that no trust or operator entry names.
- Removing a trust ends its tokens at once and the next ID-JAG gets `access_denied`;
  adding it again works.
- The spike's end-to-end run from the owner's Claude Team organisation, and one again
  against the finished relay (manual).

## Test plan

- Unit: the HMAC and normalisation (trim, lower-case, nothing else); the providers'
  verified address (Google `email_verified: false`, Microsoft work without `xms_edov`,
  personal, GitHub none, one, several verified); ID-JAG checks one by one (a test issuer
  with ES256 and RS256 keys on a loopback discovery document), their order (no fetch
  before the issuer matched), replay, `exp - iat`, skew, the 30 days; the patterns;
  grant ids from seed and client.
- Store conformance: trusts, `deleteExpired`, `TokenRecord.issuer`; SQLite 8 to 9
  (bindings and group grants gone, page grants kept) and an older relay reading 9.
- Relay integration: sign-in with fake providers (two providers, one address, one
  group; the GitHub choice; `signin.v1` getting the primary address); `/token` with a
  fake client (CIMD and JWKS on loopback, as the `private_key_jwt` tests do) and a fake
  issuer; the group grant's calls reach a test extension session; revocation by
  `trust.remove` mid-call (`-31009`).
- Extension: panel states in the gallery; the new messages in `sidepanel.test.ts` and
  `connection.test.ts`; browser tests (`extension` filter, Chrome and Firefox) of the
  GitHub choice and of Settings > Auto-connect against a relay with fake providers and a
  fake issuer.
- Manual: Okta's ID-JAG sandbox (<https://xaa.dev>) can issue test assertions for a
  relay on a public address; no test depends on it. The owner's Claude organisation,
  Claude-issued, "Test connection" with and without a trusting browser; a Microsoft work and a personal account and a GitHub
  account with two addresses signing in with the new scopes.

# Citations

- [MCP: Enterprise-Managed Authorization (2026-07-28)](https://modelcontextprotocol.io/extensions/auth/enterprise-managed-authorization)
- [The specification's source](https://github.com/modelcontextprotocol/ext-auth/blob/main/specification/stable/enterprise-managed-authorization/2026-07-28/enterprise-managed-authorization.mdx)
- [draft-ietf-oauth-identity-assertion-authz-grant-06](https://www.ietf.org/archive/id/draft-ietf-oauth-identity-assertion-authz-grant-06.txt)
- [RFC 7523: JWT profile for OAuth client authentication and authorization grants](https://datatracker.ietf.org/doc/html/rfc7523)
- [Claude: Enterprise Managed Auth for connectors (developers)](https://claude.com/docs/connectors/building/enterprise-managed-auth)
- [Claude: Auto-connect your organization's apps to Claude (admins)](https://support.claude.com/en/articles/15537633-auto-connect-your-organization-s-apps-to-claude)
- [Claude's confidential client metadata](https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client)
- [ChatGPT's client metadata](https://chatgpt.com/oauth/client.json)
- [OpenAI: Managed authorization for ChatGPT plugins](https://help.openai.com/en/articles/20001751)
- [Supabase: Enterprise-Managed Authorization for MCP](https://supabase.com/docs/guides/platform/sso/enterprise-mcp-authorization)
- [Firecrawl: ChatGPT managed access](https://docs.firecrawl.dev/mcp-server/chatgpt-managed-access)
- [Microsoft: optional claims reference (`email`, `xms_edov`)](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference)
- [Microsoft Graph: authenticationBehaviors (`removeUnverifiedEmailClaim`)](https://learn.microsoft.com/en-us/graph/applications-authenticationbehaviors)
- [GitHub: list email addresses for the authenticated user](https://docs.github.com/en/rest/users/emails#list-email-addresses-for-the-authenticated-user)
- [Iteration 53: signed-in browsers](/iterations/iteration-53-signed-in-browsers.md)
- [Identity binding](/design/identity-binding.md)
- [Decision log](/decision-log.md)
