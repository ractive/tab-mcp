---
type: iteration
title: "Iteration 55: auto-connect, AI apps of an organisation without pairing"
status: planned
description: >-
  Claude (Team, Enterprise) and ChatGPT (Business, Enterprise, beta) can sign a short
  identity assertion (ID-JAG) for each member of an organisation and present it at an MCP
  server's token endpoint: MCP's Enterprise-Managed Authorization. The relay accepts it as
  a JWT-bearer grant and connects the AI app to the group of browsers signed in with an
  account whose verified e-mail is the one asserted, but only from an issuer that group
  trusts: set by the operator on a company relay, added by the user in the extension on
  the hosted relay. Plan only (DEC-239, proposed); nothing built.
timestamp: 2026-12-18T12:00:00+01:00
tags: [iteration, relay, extension, oauth, pairing, security]
---
# Iteration 55: auto-connect, AI apps of an organisation without pairing

The owner, 2026-12-18: an AI app should connect to a user's browsers without the pairing
page when the user's organisation already vouches for them. Claude calls it
**auto-connect**, ChatGPT **managed authorization**; both implement MCP's stable
**Enterprise-Managed Authorization** extension (protocol revision 2026-07-28). The AI app
gets a short JWT (an *ID-JAG*) signed for the member, presents it at the relay's `/token`,
and gets an access token: no pairing page, no consent.

The relay must turn "the AI vendor says this member is alex@example.com" into "these
browsers". That is safe only where the relay trusts the issuer for that address, and
only for browsers whose account has that address verified. This plan works out how.

Not in this iteration: the owner's separate proposal to change the connection model
(codes always, sign-in only in the extension). It is not planned here; where they touch,
see "Interactions" below.

## Goal

- An AI app of a Claude organisation (and, once OpenAI allows it, a ChatGPT workspace)
  whose admin set up the relay as a connector with auto-connect reaches the member's own
  browsers with no pairing step, as a group grant exactly like today's sign-in on the
  pairing page (DEC-232): `list_tabs`, `use_tab`, `tab`, routing and the panels' grant
  list unchanged.
- **Company relay** (self-hosted): the operator names the trusted issuers in a setting.
- **Hosted relay** (`tab-mcp.ractive.ch`): each signed-in user trusts their own
  organisation's issuer in the extension; nobody can make the relay trust an issuer for
  someone else.
- The relay learns, at the browser's sign-in, whether the account has a verified e-mail
  address, and keeps a hash of it.
- Revocation is the user's: removing the trusted issuer in the panel ends every token it
  gave, at once.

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

`resource` and `scope` are optional (Claude sends them; draft and MCP leave them
optional). Claude sends a form `POST` and does not follow redirects.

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

**Matching by e-mail** (confirmed, and the reason for this design). Draft §9.8: a server
that resolves the subject by `email` "relies on the administrators of the issuer tenant
for those values. It SHOULD do so only when it trusts that issuer tenant as
authoritative for them". Claude's guide: find a Claude-issued user "by `email`, not by
`sub`", compare the whole address ignoring letter case, keeping dots and plus tags; and,
as a warning: "Sign a user in by `email` only when your service has verified that user's
email address ... An issuer URL isn't a secret, and whoever runs an identity provider can
put any address in `email`, so someone can register another customer's issuer URL, or an
identity provider of their own, in a workspace they control."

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
- **Express admin setup** (Claude's `ema_issuer:manage` scope, a setup endpoint): built
  for products with workspaces and administrators. Not planned (see open questions).

### Verified e-mail per provider

What the relay must get at the browser's sign-in (it gets none today: DEC-231 keeps a
hash of the account id only):

| Provider | What proves the address | Change |
|---|---|---|
| Google | `email` with `email_verified: true` in the ID token | none: the scope is already `openid email` |
| Microsoft, work (Entra) | `email`, accepted only with the optional claim `xms_edov: true` ("the user's email domain owner has been verified"; Microsoft: `email` "isn't guaranteed to be correct ... never use it for authorization") | scope `openid profile email`; the app registration gets the optional ID token claims `email` and `xms_edov`, and `removeUnverifiedEmailClaim: true` (Graph `authenticationBehaviors`) |
| Microsoft, personal | `email` of the consumer account | as above; whether consumer tokens carry `xms_edov`, and whether their `email` is always verified: **not confirmed**; proposal: only with `xms_edov: true`, else no auto-connect for that account |
| GitHub | the address with `primary: true` and `verified: true` from `GET /user/emails` | scope `user:email` (a new consent line at GitHub, "read-only access to email addresses"), one more API call with the same token, then the token is dropped as now |

Users signed in before this release have no verified address at the relay; they must
sign in once more to use auto-connect (the panel says so).

## Design

### The trust rule

An ID-JAG from issuer `I` naming `email` `E`, presented by an authenticated client `C`,
gives a grant for group `G` only when all of these hold:

1. `G` trusts `I`: a **trust record** `(G, I)` exists, added by a member of `G` (both
   relays), and `I` is one the relay allows (an operator issuer, or one matching a user
   issuer pattern).
2. `G` has at least one live binding (a signed-in browser, online or not, as DEC-232).
3. The **verified e-mail of `G`'s account**, taken at the latest sign-in of any member,
   hashes to the same value as `E` (lower-cased, whole address).
4. `C` is a client allowed for `I` (the setting's `clients`, else any client that
   authenticates with `private_key_jwt` and equals the `client_id` claim).
5. For an operator issuer with `domains`, `E`'s domain is one of them.

The trust record is always the user's own act, also on a company relay (proposal; see
open question 3 for zero-touch): the operator's setting makes an issuer known and
offered with one click, the user allows it. So no browser is reached by an organisation
its user did not allow, and the user has one place to stop it.

At most one group per `(I, E)`: adding a trust for `I` in a group whose address is `E`
replaces another group's trust for `I` with the same address (the latest wins: the same
person's other account, or the address's new owner), and that group's panels say
"Auto-connect from <name> moved to another sign-in with this e-mail address." Claude's
guide asks to refuse an ambiguous match; the relay never has one.

### Why per-user trust is safe enough on the hosted relay

- **A hostile organisation cannot reach a stranger.** Its issuer is in no stranger's
  group unless a member of that group added it. Registering an issuer is not possible
  from outside: only a signed-in browser of the group adds one.
- **Only AI vendors' issuers on the hosted relay.** The hosted relay's patterns admit only
  `https://identity.anthropic.com/issuers/<id>` and `https://auth.openai.com/issuers/<id>`:
  issuers where the vendor, not an organisation's identity provider, puts the account's
  own address in `email`. An identity provider's issuer (Okta, Entra) can assert any
  address its admin types, and the relay cannot know which domains that admin owns; on
  the hosted relay a user who pasted their company's Okta issuer would let its admin
  reach their personal browsers. Company relays may list identity providers as operator
  issuers, with `domains`.
- **The address is verified twice**: by the AI vendor for the member's account there,
  and by Google, Microsoft or GitHub for the browser's account here. An ID-JAG for `E`
  reaches `G` only if both say `E`.

### Threats (new: A18 in the threat model)

| Who | What they can do | What stops it, or what is left |
|---|---|---|
| An admin of the trusted organisation | Every member's ID-JAG is signed by the vendor for that member's own account; an admin cannot get one for another member. With SSO, the organisation's identity provider decides who signs in to Claude as an address on its verified domains. | Left: an organisation that controls the mail domain of `E` can sign in to the AI app as `E`. It controls that mailbox too, so it could already take over a Google or Microsoft account on that address (A16). The user trusted this organisation by name. |
| The AI vendor (Anthropic, OpenAI) | Can sign an ID-JAG for any address under any of its issuers, and so reach every group that trusts one of them. | Inherent: the user chose to trust that vendor's organisation; the vendor already holds the AI app's tokens and sees its calls. Documented. |
| A member of the trusted organisation with the same address | Not possible within one organisation (one account per address at the vendor). In another organisation: another issuer, which the group does not trust. | Issuer matched exactly, path included. |
| Someone who talks the user into trusting their issuer ("paste this to set up auto-connect") | The attacker's organisation now signs for its members. It reaches the user's browsers only with an ID-JAG for the user's address, which the vendor signs only for the user's own account in that organisation. | Left: if the attacker invites the user into their organisation and the user then uses the connector there, the organisation's admins see what that Claude does (Enterprise audit), as with any organisation's AI app. The panel names the organisation and says it can reach this browser without asking. |
| A former owner of the address | The user's account changed its address, or left the company, and the address went to someone else in the same organisation, whose ID-JAG then names `E`. | The trust holds the address of the latest sign-in; a binding lasts 90 days (DEC-231). Proposal: auto-connect works only while that sign-in is at most 30 days old (open question 4), after which the panel asks to sign in again. Left: up to that age. Claude's own advice is the same ("remove them ... before their email address is reused"). |
| A member removed from the organisation | Claude stops signing for them. | Their last access token lives up to one hour (no refresh token). |
| A stolen ID-JAG | Replay at the relay. | `private_key_jwt` required: useless without the client's key; `jti` once per issuer; lifetime capped (Claude's is 45 s; the relay refuses one longer than 10 minutes). |
| A rogue server relaying an ID-JAG meant for it (draft §9.5) | The ID-JAG's `aud` is the rogue server's. | `aud` must be the relay's issuer exactly; `resource` must be one of the relay's. |
| Anyone, against the relay | Arbitrary issuer URLs to make the relay fetch discovery documents (SSRF, load). | A user can store only issuers matching the patterns; the relay fetches keys only after `iss` matched a trust record exactly; fetched with the CIMD fetch's rules (public addresses, no redirects, 5 s, 64 KiB) and cached; a cap on key sets. |
| Anyone with the ID-JAG's answer | Learns from `access_denied` that this address has no group trusting this issuer. | Only an authenticated client with a valid ID-JAG for that address gets the answer; one text for every such refusal. |
| Someone with a copy of the store | Hashes of addresses, beside issuer URLs (which name an organisation's Claude). An unkeyed hash of an address can be checked against a list of addresses. | Open question 6: a key for the hashes (`TAB_MCP_HASH_KEY`), set on the hosted relay. |
| A member of the group (any signed-in browser of the account) | Adds or removes a trust. | As for every other group change (A16): every panel shows it, a new trust is announced with a notification. |

### Settings

Both optional; without either the relay offers no auto-connect, answers
`unsupported_grant_type` as today, and its metadata does not change.

- `TAB_MCP_ID_JAG_ISSUERS`: the operator's issuers, a JSON array:

  ```json
  [{"issuer": "https://identity.anthropic.com/issuers/abc123",
    "name": "Acme's Claude",
    "domains": ["acme.com"],
    "clients": ["https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client"]}]
  ```

  `issuer` exact (`https`, no query, fragment or trailing slash added); `name` shown in
  the panel; `domains` the e-mail domains it may assert (proposal: required for an
  issuer that is not a vendor's, the relay refusing to start without it; open question
  7); `clients` optional.
- `TAB_MCP_ID_JAG_USER_ISSUERS`: patterns of issuers a user may trust, a JSON array:

  ```json
  [{"pattern": "https://identity.anthropic.com/issuers/*", "name": "Claude",
    "clients": ["https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client"]},
   {"pattern": "https://auth.openai.com/issuers/*", "name": "ChatGPT",
    "clients": ["https://chatgpt.com/oauth/client.json"]}]
  ```

  `*` matches exactly one path segment of `A-Z a-z 0-9 - _` (at most 128). Anything else
  in a pattern is literal. The hosted relay sets these two.
- Auto-connect needs browser sign-in (`TAB_MCP_SIGN_IN_APPS` and a provider) and a store
  with the new methods; otherwise the relay refuses to start with either setting.
- The access token's lifetime is `TAB_MCP_ACCESS_TOKEN_TTL_S` (default one hour), as for
  every grant. No refresh token.

### Store

- `BindingRecord.emailKey?`: the hash of the verified address of this sign-in (absent:
  the provider gave none, or the browser signed in before this release).
- New `TrustRecord { group, issuer, emailKey?, emailVerifiedAt?, salt, memberId, createdAt }`:
  `emailKey` and `emailVerifiedAt` copied from the latest sign-in of any member of the
  group (every sign-in updates all of the group's trusts); `salt` random per record
  (grant ids, below); `memberId` the member that added it.
- Optional methods, all or none, conformance tests (as DEC-231's five):
  `putTrust(record, maxPerGroup)` (atomic: also deletes another group's trust with the
  same `issuer` and `emailKey`, and returns it), `listTrusts(group)`,
  `deleteTrust(group, issuer)`, `findTrust(issuer, emailKey, now)` (the one trust whose
  group has a live binding), `setTrustEmail(group, emailKey, verifiedAt)`.
  `deleteExpired` drops trusts of groups without a live binding.
- `TokenRecord.issuer?`: the ID-JAG's issuer, marking an auto-connect grant. A store that
  drops it shows the grant as a pairing-page group grant; removing the trust then does
  not find it, but its token ends within the hour (no refresh token).
- SQLite schema 9: `bindings.email_key`, a `trusts` table (unique `(group, issuer)`,
  index `(issuer, email_key)`), `tokens.issuer`. `min_reader_version` stays 6: an older
  relay ignores the table and columns; an auto-connect token read by it is a group token
  as today.
- At most 8 trusts per group.

### Grants

- One grant per `(trust, client)`: its id is derived from the trust's `salt` and the
  client id, so every access token minted for Claude in that organisation joins one
  grant, and `group.grants` lists it once ("Claude, auto-connect from <name>"). Each new
  token is a new record of that grant with its own `issuedAt`. A trust removed and added
  again gets a new salt, so the revoked grant's tombstone does not refuse the new one.
- The record: `group`, `addressId` `group:<key>`, `app` from the resource
  (`/s/<app>/mcp`, an app in `TAB_MCP_SIGN_IN_APPS`), `clientId`, `clientName` from the
  client's metadata, `scopes: ["tools"]`, `clientAuth: "private_key_jwt"`, `issuer`.
- Routing, `list_tabs`, `use_tab`, `tab`, "Answered by", limits: unchanged (DEC-232).
- **Stopping it**: "Disconnect" on an auto-connect grant in the panel is "Stop
  auto-connect from <name>": it removes the trust and revokes all its grants (tokens
  end at once, calls in flight end with `-31009`). A plain revocation would not last:
  the AI app presents a new ID-JAG at its next call. Removing the trust in Settings does
  the same. Signing out the last browser ends the group, its trusts and so auto-connect.

### The token endpoint

`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`, only when auto-connect is
configured, in this order:

1. Client authentication: `private_key_jwt` required (DEC-106's checks); none, or `none`,
   is `invalid_client` (401). `assertion` exactly once, at most 8 KiB.
2. Decode without trusting: header `typ` `oauth-id-jag+jwt` (case-insensitive), `alg`
   `ES256` or `RS256`, no `crit`; `iss` a string. `iss` must equal a trust record's
   issuer or an operator issuer exactly, and be allowed by the settings now (a pattern
   removed from the setting ends its trusts' use). Else `invalid_grant`, **before** any
   fetch.
3. Keys: the issuer's discovery document (`<iss>/.well-known/openid-configuration`, then
   the RFC 8414 form), its `issuer` equal to `iss`, its `jwks_uri` `https`; fetched and
   cached like the identity JWKS (`JwksCache`: 10 minutes, unknown `kid` again after 30 s,
   last good keys for an hour on failure), with the CIMD fetch's SSRF rules; at most 1000
   issuers cached. A fetch failure is `temporarily_unavailable` (503), not
   `invalid_grant`, so the AI app does not give up.
4. Signature; then `aud` (the relay's issuer, string or one-element array), `client_id`
   claim equal to the authenticated client, the client allowed for this issuer, `sub`
   present, `iat` not in the future and `exp` not past (60 s skew), `exp - iat` at most 10
   minutes, `jti` 1-256 characters, `email` present.
5. `resource`: each value of the claim one of the relay's `/s/<app>/mcp` for an app in
   `TAB_MCP_SIGN_IN_APPS` (trailing slash, host case and default port ignored); the
   parameter, if sent, one the claim names (or any of them without a claim):
   `invalid_target`. Neither: `invalid_grant` (the relay needs the app; open question 8).
   `scope`: absent or containing `tools`; the grant is `tools`.
6. Replay: `claimNonce(hash(iss, jti), exp + 60 s)`; taken already, or the store cannot
   say, `invalid_grant`.
7. The group: `findTrust(iss, hash(email))` (or for an operator issuer with `domains`,
   the domain first). None, or the trust's verified e-mail older than the limit:
   `access_denied`, one text: "No browser signed in with this e-mail address allows
   auto-connect from this organisation. Its user can allow it in the tab-mcp extension's
   panel." The same text for every reason, so a test tells nothing more.
8. Issue the access token (no refresh token): `{access_token, token_type: "Bearer",
   expires_in, scope: "tools"}`. Log `oauth.id_jag_granted` / `oauth.id_jag_refused` with
   the reason, the issuer's host and a short hash of the issuer (not its id), the client's
   host; never the address or `sub`.

Limits: the `/token` limits per network as now (DEC-117); ID-JAG failures counted like
client assertion failures (DEC-129); replay entries per issuer capped like the client
assertions' (`MAX_NONCES_PER_HOST`).

Metadata (`/.well-known/oauth-authorization-server`) when configured:
`grant_types_supported` gains `urn:ietf:params:oauth:grant-type:jwt-bearer`;
`authorization_grant_profiles_supported: ["urn:ietf:params:oauth:grant-profile:id-jag"]`.
No issuer is named anywhere public.

### Protocol (extension and relay)

A new capability `autoconnect.v1` in `hello` (on top of `signin.v1`); every new field and
message is for such sessions only. Older extensions are answered byte for byte as
today.

| Type | Dir | Fields | Meaning |
|---|---|---|---|
| `session` | R→T | `signIn.autoConnect: {operator: [{issuer, name}], user: [{name, example}]}` | What this relay accepts: issuers its operator lists (offered with one click), and the kinds of issuer a user may paste (`example` shows the form, `https://identity.anthropic.com/issuers/…`). Absent: no auto-connect here. |
| `signin.done` | R→T | `email?` | The verified address of this sign-in, sent once and never stored (as `displayName`), so the panel can say which AI-app account will match. Absent: the provider gave no verified address. |
| `group` | R→T | `autoConnect: {email: "verified" \| "none" \| "stale", trusts: [{issuer, name, addedAt, addedBy}], maxTrusts}` | The group's trusts and whether its address can match (`stale`: older than the limit, sign in again). |
| `trust.add` | T→R | `issuer` | Allow auto-connect from this issuer. Answered by `group` to every member (and a notice there), or `trust.failed` with `reason`: `not_allowed` (no pattern or operator issuer matches), `no_email`, `full` (8), `store_unavailable`. |
| `trust.remove` | T→R | `issuer` | Stop it: the trust and its grants end. Answered by `group`. |
| `trust.moved` | R→T | `issuer`, `name` | Another sign-in with the same address took this trust (latest wins). |

`group.grants` entries of an auto-connect grant gain `autoConnect: {issuer, name}`; the
grant's existing revoke message stays valid and means removing the trust.

### The extension

- Settings, while signed in and the relay offers it: "Auto-connect". It says what it is
  in one line ("Your organisation's Claude or ChatGPT can reach this browser without
  pairing."), shows "Works for the account with the e-mail <email>" (from `signin.done`),
  or why not ("Your GitHub account has no verified primary e-mail address." / "Sign in
  again to use auto-connect."), lists the trusts with "Remove", and "Add organisation":
  a field for the issuer URL, checked by the relay, then a confirmation naming the kind
  ("Claude organisation") and the full URL. An operator's issuers are listed with
  "Allow".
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
4. "Test connection" passes only for the Owner's own account, and only if a browser of
   theirs trusts the issuer with the same address (else `access_denied` with the text
   above). Choose roles, scopes (`tools`), "Save & turn on".

**ChatGPT's admin**: the same in Workspace settings > Plugins > Managed Authorization,
identity source **OpenAI**, once OpenAI allows it for custom plugins (not today).

**The user**:

1. Installs the extension, signs in with Google, Microsoft or GitHub with the account
   whose verified address is their Claude account's address.
2. Panel > Settings > Auto-connect > "Add organisation", pastes the Issuer URL, confirms.
3. Uses the connector in Claude: no pairing page. Each panel announces "Claude is
   connected through auto-connect from <organisation>".

**A company's IT** (company relay): sets `TAB_MCP_ID_JAG_ISSUERS` with its Claude
issuer (and `domains`), browser sign-in with its Microsoft tenant, the relay address by
policy (iteration 54); the Owner sets up the connector at the company relay's address.
Users click "Allow" next to the organisation in the panel.

### Interactions

- **Iteration 54 (DEC-238, managed relay address)**: a company that sets the relay by
  policy may want to set the trusted issuer by policy too (a second managed setting).
  Not in this iteration.
- **The proposed connection-model change** (codes always, sign-in only in the
  extension): auto-connect depends only on the browser's sign-in, not on the AI app's
  sign-in on the pairing page, so it is unaffected; Claude's fallback when auto-connect
  fails is the pairing page, whatever it then offers.
- **Pages with the client library**: none. Auto-connect is for the extension's apps
  (`TAB_MCP_SIGN_IN_APPS`).

## Open questions for the owner

1. **Claude organisation for testing**: does the owner have, or want, a Claude Team
   organisation (needed for any end-to-end test; Claude-issued needs no SSO)? ChatGPT
   cannot be tested until it supports custom plugins.
2. **Hosted relay: vendors' issuers only** (Claude-issued, OpenAI-issued), no identity
   provider issuers pasted by users? Proposal: yes.
3. **Company relay: one click per user, or zero-touch** (the operator's issuer trusted
   for every group whose address is in its `domains`, without the user's act)?
   Proposal: one click; zero-touch as a later option.
4. **How fresh must the verified address be**? Proposal: auto-connect only while the
   latest sign-in is at most 30 days old (a binding lasts 90).
5. **The address itself**: send it once to the extension for display (proposal), never
   store it; keep only its hash.
6. **A key for the hashes** (`TAB_MCP_HASH_KEY`, optional, set on the hosted relay): the
   address hash beside an organisation's issuer is easier to guess than an account id.
   Adding it changes the account hash too (DEC-231 said a key ends every binding);
   proposal: key only the new address hashes.
7. **Operator identity-provider issuers without `domains`**: refuse at start
   (proposal), or allow with a warning in the log?
8. **An ID-JAG without `resource`** (allowed by the draft): refuse (proposal), or take
   the first app of `TAB_MCP_SIGN_IN_APPS`?
9. **GitHub**: primary verified address only (proposal), or any verified address?
10. **Microsoft personal accounts** without `xms_edov`: no auto-connect (proposal) until
    a test shows what consumer tokens carry.
11. **Express admin setup** (Claude's `ema_issuer:manage`): not planned, as the hosted
    relay has no organisation administrators. Agreed?
12. **Privacy texts**: the relay will keep a hash of the account's verified e-mail
    address and the issuer URLs a user trusted; ractive.ch's policy and `PRIVACY.md`
    change, and the Microsoft and GitHub consent screens ask for the address.

## Tasks

### PR 0: a spike (optional, proposed first)

- [ ] On a test relay: `TAB_MCP_ID_JAG_ISSUERS` for the owner's Claude organisation, the
      grant and checks of PR 2 with a hard-coded group; confirm the unknowns: the
      Auto-connect row for a custom connector, the discovery document, `alg`, the
      `client_id` Claude presents, `resource`, lifetime, the connection test's texts
- [ ] Record the findings in this file before PR 1

### PR 1: relay, the verified e-mail and trusts

- [ ] Providers: Google `email_verified`; Microsoft scope `email`, `xms_edov`; GitHub
      `user:email` and `GET /user/emails`; `SignInAccount.email?`
- [ ] Store: `BindingRecord.emailKey`, `TrustRecord` and its five methods, memory and
      SQLite (schema 9), conformance tests, `deleteExpired`
- [ ] Settings `TAB_MCP_ID_JAG_ISSUERS`, `TAB_MCP_ID_JAG_USER_ISSUERS` (parsing, the
      pattern rule, refusals at start)
- [ ] Protocol: `autoconnect.v1`, `session.signIn.autoConnect`, `signin.done.email`,
      `group.autoConnect`, `trust.add`, `trust.remove`, `trust.moved`; every sign-in
      updates the group's trusts' address
- [ ] `docs/protocol.md`, `docs/configuration.md`

### PR 2: relay, the JWT-bearer grant

- [ ] `/token` `jwt-bearer` with the steps above; `assertion` and `resource` parsing;
      `invalid_client`, `invalid_grant`, `invalid_target`, `access_denied`, 503
- [ ] Issuer discovery and JWKS cache (`JwksCache`, CIMD fetch rules), per-issuer
      replay store through `claimNonce`
- [ ] Grants: id from the trust's salt and the client, `TokenRecord.issuer`,
      `group.grants` entries with `autoConnect`; removing a trust revokes its grants
- [ ] Metadata: `grant_types_supported`, `authorization_grant_profiles_supported`
- [ ] Logs: `oauth.id_jag_granted`, `oauth.id_jag_refused` (no address, no `sub`)
- [ ] `docs/threat-model.md` A18, `docs/protocol.md`, `docs/self-hosting.md`

### PR 3: extension

- [ ] `autoconnect.v1`; Settings "Auto-connect": the address, trusts, add, remove,
      operator issuers' "Allow"; the grant list's "Stop auto-connect"
- [ ] Notices and notifications for a new trust, the first grant of a trust, a moved
      trust
- [ ] `PRIVACY.md`, README, store texts; panel gallery states

### PR 4: ractive.ch (hosted relay, owner's steps marked)

- [ ] tofu: `TAB_MCP_ID_JAG_USER_ISSUERS` with the Claude and OpenAI patterns (and
      `TAB_MCP_HASH_KEY` if decided, through the keychain)
- [ ] The owner: Microsoft app registration, optional ID token claims `email` and
      `xms_edov`, `removeUnverifiedEmailClaim: true`
- [ ] Privacy policy at `https://ractive.ch/tab-mcp/privacy/`: the address hash, the
      trusted issuers, the AI vendor as a party that signs for the user
- [ ] A page for organisation Owners: the connector URL and the steps above

## Acceptance criteria

- With neither setting, the relay's metadata and `/token` answers are byte for byte
  today's; older extensions get today's protocol.
- An ID-JAG from a trusted issuer, for the address of a group that trusts it, presented
  with Claude's `private_key_jwt`, gives a one-hour access token without a refresh token,
  whose calls go where a pairing-page group grant's go.
- Refused, with the right error: no client authentication; `typ`, `alg`, `aud`,
  `client_id`, `exp`, `iat`, lifetime, `jti` replay; an issuer differing only in its path;
  an issuer the setting no longer allows; a `resource` not the relay's; an address of no
  trusting group; an address whose sign-in is too old; an operator issuer's address
  outside its `domains`.
- No key or discovery fetch happens for an issuer that no trust or operator entry names.
- Removing a trust ends its tokens at once and the next ID-JAG gets `access_denied`;
  adding it again works.
- Two groups with the same address: the latest trust wins, the other is told.
- The store keeps no address, only its hash; logs carry neither.
- One end-to-end run from a Claude Team organisation against a test relay (manual).

## Test plan

- Unit: ID-JAG checks one by one (a test issuer with ES256 and RS256 keys on a loopback
  discovery document), the order (no fetch before the issuer matched), the replay store,
  `exp - iat`, skew; the patterns; the providers' address extraction (Google
  `email_verified: false`, Microsoft without `xms_edov`, GitHub without a verified
  primary); grant ids from salt and client.
- Store conformance: trusts (the latest wins atomically, `findTrust` only with a live
  binding, `deleteExpired`), `emailKey`, `TokenRecord.issuer`; SQLite 8 to 9 and an
  older relay reading 9.
- Relay integration: `/token` with a fake client (CIMD + JWKS on loopback, as the
  `private_key_jwt` tests do) and a fake issuer; the group grant's calls reach a test
  extension session; revocation by `trust.remove` mid-call (`-31009`).
- Extension: panel states in the gallery; `trust.*` messages in `sidepanel.test.ts` and
  `connection.test.ts`; a browser test of the Settings flow against a relay with a fake
  issuer (`extension` filter, Chrome and Firefox).
- Manual: the owner's Claude organisation, Claude-issued, the connector's "Test
  connection" with and without a trusting browser; a Microsoft work and a personal
  account and a GitHub account signing in with the new scopes.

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
