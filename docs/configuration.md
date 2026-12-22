# Configuration

The relay (`tab-mcp` command, Docker image `ractive/tab-mcp` and
`ghcr.io/ractive/tab-mcp`) reads its settings from environment variables. `tab-mcp --help`
prints the same list. A value the relay cannot use stops it at start with
`tab-mcp: configuration error: …` and exit code 2, naming the variable
(`TAB_MCP_MAX_SESSIONS: maxSessions must be a positive number`), so a wrong value never
runs with a silent default. A `TAB_MCP_*` variable the relay does not read (a
misspelled or removed setting) is ignored, and logged at start as
`relay.unknown_setting` with its name. Any other failure at start (a store file it
cannot open, a port in use) prints `tab-mcp: could not start: …` with the error's
message and code, logs `relay.start_failed`, and exits with 1.

If you embed the relay with `createRelay()` from `@ractive-ch/tab-mcp`, pass the same
settings as options (`publicUrl`, `allowedOrigins`, `sites`, `maxSessionsPerIp`, …, in
milliseconds and bytes instead of seconds) and, if you like, your own token store
(see [token store](token-store.md)).

## The two settings you must set

```sh
TAB_MCP_PUBLIC_URL=https://relay.example.com
TAB_MCP_ALLOWED_ORIGINS=https://app.example.com
```

- `TAB_MCP_PUBLIC_URL` is the address AI apps and browsers use to reach the relay. The
  relay builds the MCP addresses (`https://relay.example.com/s/<app>/mcp`, one per app)
  and its OAuth issuer from it. It must be `https:` unless `NODE_ENV=development`.
- `TAB_MCP_ALLOWED_ORIGINS` lists the web pages that may connect, and browser extensions
  (see [Browser extensions](#browser-extensions)). Without it the relay starts, logs
  `relay.no_origins` and refuses every page.

## All variables

Times are in seconds, sizes in bytes. Every number except the port must be greater
than 0.

| Variable | Default | What it does |
|---|---|---|
| `TAB_MCP_PUBLIC_URL` | required | External origin of the relay, e.g. `https://relay.example.com`. Only the origin counts: no path, query or credentials. `https:` unless `NODE_ENV=development`. |
| `TAB_MCP_PORT` | `8080` | Port to listen on. |
| `TAB_MCP_HOST` | `0.0.0.0` | Address to listen on. |
| `TAB_MCP_ALLOWED_ORIGINS` | empty: no page may connect | Comma-separated page origins (`https://app.example.com`, or a Chrome or Edge extension's `chrome-extension://<id>`, or `moz-extension://*` for any Firefox extension, see [Browser extensions](#browser-extensions)) allowed to open tab sessions with the default limits. `*` admits any website and any extension (an open relay, see below). |
| `TAB_MCP_SITES` | empty | JSON array of sites with their own app name, apps, pairing method or limits (see [Sites](#sites)). A site listed here needs no entry in `TAB_MCP_ALLOWED_ORIGINS`; an origin may appear in only one of the two. |
| `TAB_MCP_CLIENT_ID_HOSTS` | empty: any AI app | Comma-separated hosts whose AI apps may connect, compared exactly with the host of the app's client id URL. For example `claude.ai` admits Claude Code, whose client id is `https://claude.ai/oauth/claude-code-client-metadata`. An app that authenticates with `private_key_jwt` (ChatGPT) publishes its keys on the same host, so the list covers them too (DEC-106). |
| `TAB_MCP_TRUST_PROXY` | `none` | Where the client IP for rate limits comes from: `none` (the TCP peer), `x-real-ip`, or `x-forwarded-for` (its last entry, the one your proxy added). Set it only behind a proxy that sets the header; otherwise clients can choose their own IP. A value with a port (`203.0.113.7:51234`, `[2001:db8::1]:443`) counts as its address; a value that is not an address is ignored for the TCP peer, logged once as `relay.bad_forwarded_ip`. |
| `TAB_MCP_CORS` | `on` | `on` answers cross-origin requests to the MCP, OAuth metadata, token and revoke endpoints without credentials, so browser-based MCP clients work. `off` drops the CORS headers. |
| `TAB_MCP_STORE` | `sqlite` | Where grants and token hashes are kept: `sqlite` or `memory` (lost on restart). |
| `TAB_MCP_SQLITE_PATH` | `tab-mcp.db` | The SQLite file. The Docker image sets `/data/tab-mcp.db`. |
| `TAB_MCP_MAX_SESSIONS` | `500` | Tab sessions in total. |
| `TAB_MCP_MAX_SESSIONS_PER_IP` | `5` | Tab sessions per client IP (IPv6: per /64). |
| `TAB_MCP_MAX_CONCURRENT_REQUESTS` | `8` | MCP requests in flight per tab session; more get HTTP 429. |
| `TAB_MCP_REQUEST_TIMEOUT_S` | `300` | Longest time one MCP request may take; then HTTP 504 and the tab is told to stop. |
| `TAB_MCP_KEEPALIVE_S` | `20` | Interval of the `: keep-alive` comments on event streams. It is also how long the relay waits for the tab before it starts the event stream itself. |
| `TAB_MCP_IDLE_TIMEOUT_S` | `3600` | A tab session that gets no MCP request for this long is closed (close code 4002). |
| `TAB_MCP_UNPAIRED_IDLE_TIMEOUT_S` | `600` | A tab session that never had a grant, never started pairing, never had its user signed in and never got an MCP request is closed after this long instead (close code 4002, `bye` `idle`). A page with its pairing dialog open or an AI app paired is not affected. The browser extension connects again by itself; a web page shows that it is disconnected. See [self-hosting](self-hosting.md#sizing-the-session-limits). |
| `TAB_MCP_SESSION_LIFETIME_S` | `43200` | Longest life of one tab session (12 hours; close code 4001). |
| `TAB_MCP_HEARTBEAT_S` | `25` | Interval of the protocol `ping` to the tab. |
| `TAB_MCP_BODY_TIMEOUT_S` | `10` | Deadline for receiving a request body (the MCP endpoint, `/token`, `/revoke`, the pairing form); a slower client gets HTTP 408 and the connection closes. |
| `TAB_MCP_PAGE_WAIT_S` | `10` | How long an MCP request waits for its page to open or reconnect (a phone pauses a tab in the background) before the relay answers "the page is not open". `0` answers at once; at most `60`. Waiting requests count against `TAB_MCP_MAX_CONCURRENT_REQUESTS` per page and `TAB_MCP_MAX_SESSIONS` in total; beyond that the relay answers at once. |
| `TAB_MCP_MAX_MESSAGE_BYTES` | `1048576` | Largest MCP request body and largest WebSocket message from the tab (1 MiB). At least `16384`. |
| `TAB_MCP_ACCESS_TOKEN_TTL_S` | `3600` | Access token lifetime (1 hour). |
| `TAB_MCP_REFRESH_TOKEN_TTL_S` | `2592000` | Refresh token lifetime (30 days). Every refresh issues a new refresh token. |
| `TAB_MCP_GRANT_LIFETIME_S` | `7776000` | Absolute end of a connection, counted from pairing (90 days). Refreshes never go beyond it; then the user pairs again. |
| `TAB_MCP_LOG_LEVEL` | `info` | `error`, `warn`, `info` or `debug`. Logs are JSON lines on stdout and never contain request or response bodies. |
| `TAB_MCP_IDENTITY` | `code` | How AI apps pair with pages of sites that do not set their own `pairing`: `code` (the code shown on the page) or `oidc` (the same sign-in, see [Identity binding](#identity-binding)). |
| `TAB_MCP_OIDC_ISSUER` | none | The OpenID Connect provider's issuer, e.g. `https://login.example.com`. Required when any site uses `oidc`. |
| `TAB_MCP_OIDC_CLIENT_ID` | none | The relay's client at that provider. Required for `oidc`. |
| `TAB_MCP_OIDC_CLIENT_SECRET` | none | Its client secret. Without it the relay is a public client (PKCE only). Keep it in your platform's secret store. |
| `TAB_MCP_OIDC_SUBJECT_CLAIM` | `sub` | The ID token claim compared with the page's user: `sub`, or `oid` for Microsoft Entra ID (whose `sub` differs per application). |
| `TAB_MCP_TAB_ASSERTION_ISSUER` | none | The `iss` of the tab assertions your web app's backend signs. Required for `oidc`. |
| `TAB_MCP_TAB_ASSERTION_JWKS_URL` | none | The URL of the public keys (JWKS) that sign those assertions. Required for `oidc`. |
| `TAB_MCP_SIGN_IN_APPS` | empty: no browser signs in | Comma-separated app ids whose pages may sign in at the relay (see [Browser sign-in](#browser-sign-in)), e.g. `tab-mcp-extension,tab-mcp-extension-firefox`. Needs at least one provider below, and `TAB_MCP_HASH_KEY`. |
| `TAB_MCP_HASH_KEY` | none | Required with browser sign-in: at least 32 random bytes, base64 or base64url, e.g. from `openssl rand -base64 32`. A sign-in group's key is the HMAC of a verified e-mail address with it (DEC-239). **Set it once**: a new key ends every browser's sign-in and every AI app's connection to a group. Keep it in your platform's secret store; it is never logged. The relay refuses to start with sign-in and without it, or with a shorter one. |
| `TAB_MCP_SIGN_IN_GOOGLE_CLIENT_ID`, `TAB_MCP_SIGN_IN_GOOGLE_CLIENT_SECRET` | none | The relay's client at Google (a web application) and its secret: both or neither. |
| `TAB_MCP_SIGN_IN_MICROSOFT_CLIENT_ID`, `TAB_MCP_SIGN_IN_MICROSOFT_CLIENT_SECRET` | none | The relay's app registration at Microsoft (multi-tenant, personal and work accounts) and its client secret: both or neither. |
| `TAB_MCP_SIGN_IN_GITHUB_CLIENT_ID`, `TAB_MCP_SIGN_IN_GITHUB_CLIENT_SECRET` | none | The relay's OAuth App at GitHub and its client secret: both or neither. |
| `TAB_MCP_ID_JAG_ISSUERS` | none | Auto-connect: the issuers of identity assertions this relay offers its users, a JSON array of `{issuer, name, domains?, clients?}` (see [Auto-connect](#auto-connect)). Needs browser sign-in. An issuer that is not a Claude or OpenAI issuer must name `domains`, else the relay refuses to start. |
| `TAB_MCP_ID_JAG_USER_ISSUERS` | none | Auto-connect: patterns of issuers a user may allow, a JSON array of `{pattern, name, clients?}`, e.g. `[{"pattern": "https://identity.anthropic.com/issuers/*", "name": "Claude"}]`. Needs browser sign-in. |

Settings that run a timer (`TAB_MCP_REQUEST_TIMEOUT_S`, `TAB_MCP_KEEPALIVE_S`,
`TAB_MCP_SESSION_LIFETIME_S`, `TAB_MCP_HEARTBEAT_S`, `TAB_MCP_BODY_TIMEOUT_S`, and the same
limits of a site) are at most 2147483 seconds (about 24.8 days): a timer fires at once
beyond that, so the relay refuses to start with a larger value.

`NODE_ENV=development` is for local testing only. It allows an `http:` public URL and,
without `TAB_MCP_PUBLIC_URL`, uses `http://localhost:<port>`, or
`http://127.0.0.1:<port>` or `http://[::1]:<port>` when `TAB_MCP_HOST` is that address. The Docker image sets
`NODE_ENV=production`.

The browser library refuses `http:` relays except on `localhost`, `127.0.0.1` and
`[::1]`, because the page sends its address secret to the relay.

## Sites

One relay can serve several pages. `TAB_MCP_SITES` gives a page origin its own settings:

```sh
TAB_MCP_SITES='[{"origin":"https://ractive.ch","name":"saturnus","apps":["saturnus"],"limits":{"maxConcurrentRequests":4}}]'
```

Each site is an object with these keys:

| Key | Meaning |
|---|---|
| `origin` | The page origin: `https://…`, `http://…`, or `chrome-extension://<id>` for an extension. Required. |
| `name` | The app name the relay uses for the site's pages (1-64 characters), in its "the page is not open" answers to AI apps. Without it the relay uses the page's own `appName`, which the page declares itself. |
| `apps` | The apps this origin serves: a list of app ids, at least one. Without it the origin's pages may name any app that no site lists. See below. |
| `pairing` | `code` (the code shown on the page) or `oidc` (identity binding). Without it the site uses `TAB_MCP_IDENTITY`. |
| `limits` | Overrides of the instance limits, in milliseconds and bytes: `maxMessageBytes`, `maxConcurrentRequests`, `requestTimeoutMs`, `keepAliveMs`, `idleTimeoutMs`, `sessionLifetimeMs`, `heartbeatMs`. |

Unknown keys stop the relay at start. With `TAB_MCP_ALLOWED_ORIGINS=*`, configured sites
keep their settings and every other origin gets the defaults.

**Apps.** An MCP address names an app, not a page: `https://relay.example.com/s/<app>/mcp`
is the address of every page that names `<app>` as its app id when it connects (the
library's `app` option, by default derived from the server name). An app id is 1 to 32
characters of `a-z`, `0-9` and `-`, not starting or ending with `-`. The id is the page's
own word, so on a relay that serves several origins any of them can serve an app that
nobody reserved. `apps` reserves app ids for an origin:

- The pages of a site with `apps` may name only the apps on its list.
- An app that some site lists is served only by the sites that list it: not by another
  site, not by an origin of `TAB_MCP_ALLOWED_ORIGINS`, not by a Firefox extension, and
  not by any other origin of an open relay.
- An app that no site lists is open to every origin the relay allows, except to sites
  that have a list of their own.
- Several sites may list the same app (an extension with one id per store, for example).

A page whose origin may not serve the app it names is refused when it connects
(`app_not_allowed`, logged as `tab.refused`), and a session that is open for that app
stays. Reserve the app of every address that an organisation allows by its URL: whoever
allows `https://relay.example.com/s/<app>/mcp` allows that app on your relay, whichever
origin serves it.

The pairing page for an address is built from this configuration alone, before the relay
knows which page is meant: it offers the pairing methods of the sites that list the app
or, for an app that no site lists, of every origin that could serve it. Where that is
both `code` and `oidc`, the page has the code field and a "Sign in instead" button.

## Browser extensions

A Chrome or Edge extension can offer tools too: the library runs in the extension's
service worker or one of its own pages (such as its side panel), and the relay sees the
extension's origin, `chrome-extension://` followed by its 32-letter id (DEC-108). A
service worker stays alive while it is connected: the relay's heartbeat (`ping` every
25 s by default, `heartbeatMs`) is WebSocket traffic, which keeps a service worker
running in Chrome 116 and later, as long as `heartbeatMs` stays under 30 s (Chrome
stops a worker after 30 s without events). A service worker has no `localStorage` and
no document, so pass two options there: `storage`, a synchronous `SecretStorage` kept
somewhere persistent (otherwise the extension is a new page to the relay each time the
worker starts, and its AI apps have to pair again), and
`onConfirm`, a question of your own (otherwise every tool marked `consequentialHint` is
refused). The tab-mcp browser extension keeps the secret in IndexedDB behind a cache and asks in
its side panel or a notification. List it like a
website, best as a site with a name and its app, so that no other origin of the relay can
serve the extension's address ([Sites](#sites)):

```sh
TAB_MCP_SITES='[{"origin":"chrome-extension://abcdefghijklmnopabcdefghijklmnop","name":"Sitegloss","apps":["sitegloss"]}]'
```

- **Use a stable id, one per store.** An extension from a store has the same id on every
  installation from that store, but each store gives its own: the Chrome Web Store one,
  Microsoft Edge Add-ons another. An extension published in both needs both origins
  listed, one site per id with the same name and the same `apps` (Edge users who install
  from the Chrome Web Store get its id). An unpacked extension gets an id from its folder path, unless its
  `manifest.json` has a `key`: set one, or every installation has another id and the
  relay refuses it.
- **Connect from an extension page, not a content script.** A content script's requests
  carry the origin of the website it runs in, so the relay would see that website.
- **Firefox: all extensions or none.** Firefox (`moz-extension://`) and Safari
  (`safari-web-extension://`) give every installation of an extension its own id, so no
  list can name one; the relay refuses such an origin at start. The entry
  `moz-extension://*` in `TAB_MCP_ALLOWED_ORIGINS` admits the pages of any Firefox
  extension (an `Origin` of `moz-extension://` and a UUID, which websites cannot send),
  always paired by code, and is not allowed in `TAB_MCP_SITES` (its name would go to
  every Firefox extension). Such a page can serve only apps that no site lists: an app
  reserved for the Chrome extension's origin cannot also be served by the extension's
  Firefox build. For an extension with one address in every browser (the tab-mcp browser
  extension's `tab-mcp-extension`), put its Chrome and Edge origins in
  `TAB_MCP_ALLOWED_ORIGINS` too, or in a site without `apps`, and give each website on the
  relay its own `apps` list: such a site cannot serve any other app.
  `TAB_MCP_ALLOWED_ORIGINS=*` admits Safari's too (see [Open relay](#open-relay)).
- **Pairing.** Pair by code. Identity binding (`pairing: "oidc"`) works only if a backend
  signs tab assertions for the extension's user (see [Identity binding](#identity-binding)),
  which an extension usually does not have.

## Why the defaults are safe

- **No page can connect until you list it.** The origin list is empty by default. This
  keeps other websites from using your relay's address to look trustworthy. A non-browser
  program can fake the `Origin` header, so the list controls abuse; it does not protect
  users on its own.
- **Every MCP request needs a token,** and a token needs the pairing code shown only in
  the page, or, with identity binding, a sign-in as the page's own user. There is no
  setting that turns this off.
- **HTTPS is required** outside development, for the public URL and in the browser
  library.
- **Tokens are short-lived and stored as hashes.** Access tokens last 1 hour, refresh
  tokens rotate on every use, and a connection ends 90 days after pairing at the latest.
  The store keeps only SHA-256 hashes, so a copy of the database file contains no usable
  token.
- **Limits are on.** Sessions per IP and in total, message size, concurrent requests,
  request time, idle time and session lifetime all have limits, so one page or one client
  cannot hold the relay.
- **Logs contain no content.** Tool names, arguments, results, tokens, codes and secrets
  are never logged. Client IPs appear only in rate-limit warnings, shortened to /24
  (IPv4) or /48 (IPv6).
- **CORS has no credentials.** The relay sets no cookies on its API endpoints, and tokens
  travel only in the `Authorization` header, so another website gains nothing a server
  could not do. Set `TAB_MCP_CORS=off` if no browser-based MCP client needs the relay.

## Identity binding

With identity binding, an AI app connects to a page without a code: the person who adds
the app's address to the AI app signs in at an OpenID Connect provider (your
organisation's login, Google, Keycloak, Auth0, Okta, Microsoft Entra ID), and the relay
pairs the AI app with the app's page whose user is that person and whose "Connect your
AI app" dialog was opened less than 10 minutes ago, and which was connected already when the sign-in started; of
several such pages, the one that connected last. If there is
none, the pairing page says "No page is connecting with the account you signed in with.
…" and nothing is connected. The relay cannot tell apart a page that is not open, one
whose dialog is closed, one that is signed out and one that is signed in as someone
else, and gives this one answer for all four. Logging out of the page ends the AI
connection at once.

It needs three things:

1. **The relay as a client of your provider.** Register a web application (confidential
   client) with the redirect URI `<TAB_MCP_PUBLIC_URL>/authorize/callback` and the scope
   `openid`. Set its issuer, client id and secret.
2. **Tab assertions from your web app's backend.** For the signed-in user, the backend
   signs a short JWT that the page hands to the library (see the client README):

   | Part | Value |
   |---|---|
   | header `typ` | `tab-mcp-identity+jwt` (required, so no other token of yours can be used instead) |
   | header `alg` | RS256/384/512, PS256/384/512, ES256/384/512 or EdDSA (Ed25519), with a `kid` from your JWKS |
   | `iss` | `TAB_MCP_TAB_ASSERTION_ISSUER` |
   | `sub` | the user's subject **at the provider**: the same value the provider puts in the claim `TAB_MCP_OIDC_SUBJECT_CLAIM` |
   | `aud` | the page's MCP address, `https://relay.example.com/s/<app>/mcp` (the library passes it to your code). It names the app, not one page |
   | `exp` | at most 60 seconds ahead |
   | `jti` | a unique id; the relay accepts each one once |

   Publish the public keys at `TAB_MCP_TAB_ASSERTION_JWKS_URL`. Only your backend may hold
   the private key, and it must sign only for its own signed-in user.
3. **A subject that is the same for both clients.** Your web app and the relay are two
   clients of the provider. Providers with pairwise subjects give each client its own
   `sub`: use the same sector identifier for both, or compare a claim that is the same
   across clients (`oid` with Entra ID). Never compare an e-mail address or a user name:
   they can change or be given to someone else.

```sh
TAB_MCP_IDENTITY=oidc
TAB_MCP_OIDC_ISSUER=https://login.example.com
TAB_MCP_OIDC_CLIENT_ID=tab-mcp-relay
TAB_MCP_OIDC_CLIENT_SECRET=…            # from your secret store
TAB_MCP_TAB_ASSERTION_ISSUER=https://app.example.com
TAB_MCP_TAB_ASSERTION_JWKS_URL=https://app.example.com/.well-known/tab-mcp-jwks.json
```

The relay checks these settings at start (`https:` URLs outside development, a client id,
`sub` or `oid`) and refuses `oidc` together with `TAB_MCP_ALLOWED_ORIGINS=*`. It loads the
provider's discovery document and keys when the first pairing page opens. One relay has
one provider and one assertion signer; a site with another needs its own relay. With
`TAB_MCP_SITES` a single site can use `oidc` while the others keep `code`; an app that
sites of both kinds can serve gets both on its pairing page ([Sites](#sites)).

The page's "Connect your AI app" dialog must be open when the sign-in comes back to the
relay, as it must be for a code, and it counts for 10 minutes after the user opened it
(DEC-202): a sign-in that comes back later gets the same answer as for a closed dialog.
The dialog shows until when, and then a Continue button that counts 10 minutes from
then; with a client library after 0.18.1 nothing starts them again by itself, a
reconnect of the page included. Pages with a library up to 0.18.1 start them again on
every reconnect: the limit is complete once your pages run a newer one. The 10
minutes are fixed, not a setting. Grants made this way remember (a hash of) the person:
they work only while the page they were made for is open and signed in as that person,
and a page that signs in as someone else ends them.
See the [threat model](threat-model.md) for what this does and does not protect.

## Browser sign-in

The tab-mcp browser extension can sign in at the relay with Google, Microsoft or GitHub
(DEC-231). Every browser signed in with one verified e-mail address, with any of the
three, is a member of that address's group (DEC-239): the members see each other in
their panels, and any member can rename or remove any other. This is separate from identity binding above, which pairs AI apps with a web
app's signed-in user; both can be set on one relay, and they share the callback.

```sh
TAB_MCP_SIGN_IN_APPS=tab-mcp-extension,tab-mcp-extension-firefox
TAB_MCP_SIGN_IN_GOOGLE_CLIENT_ID=…apps.googleusercontent.com
TAB_MCP_SIGN_IN_GOOGLE_CLIENT_SECRET=…        # from your secret store
TAB_MCP_SIGN_IN_MICROSOFT_CLIENT_ID=aae32a2a-bef7-4fdb-9422-9d5df62b78e5
TAB_MCP_SIGN_IN_MICROSOFT_CLIENT_SECRET=…
TAB_MCP_SIGN_IN_GITHUB_CLIENT_ID=Ov23litK0ROOKaHzH01W
TAB_MCP_SIGN_IN_GITHUB_CLIENT_SECRET=…
TAB_MCP_HASH_KEY=…                             # openssl rand -base64 32, set once
```

(The two client ids are the hosted relay's; yours are your own.)

- **Which pages may sign in.** Only sessions of the apps in `TAB_MCP_SIGN_IN_APPS`, and
  only from a browser extension's page, which the relay recognises by its origin
  (`chrome-extension://…`, `moz-extension://…`); the sign-in ends on that extension's
  own page `<origin>/signin.html`.
  A session must also ask for it in its `hello` ([protocol](protocol.md#browser-sign-in));
  older extensions do not, and get exactly what they got before. Reserve the Chrome
  extension's app for its origins with `TAB_MCP_SITES` (`apps`), as for any app. A
  Firefox extension's app cannot be reserved (any Firefox extension may name it), so
  any Firefox extension that a user signs in with joins that user's group.
- **Providers.** Register the relay at each provider you offer, with the redirect URI
  `<TAB_MCP_PUBLIC_URL>/authorize/callback`, the one callback of every sign-in:
  - Google: a web application (OAuth client) with the scopes `openid` and `email`. Its
    consent screen must be published ("In production"), or only its test users can sign
    in. A relay that also uses Google for identity binding can use the same client.
  - Microsoft: an app registration for "accounts in any organizational directory and
    personal Microsoft accounts" (the relay uses the `common` endpoint, so no tenant is
    configured), with a client secret and the scopes `openid`, `profile` and `email`.
    For work and school accounts add the optional ID token claims `email` and
    `xms_edov` (Token configuration), and set `removeUnverifiedEmailClaim: true` in the
    application's `authenticationBehaviors` (Microsoft Graph): the relay takes a work
    account's address only with `xms_edov: true`, and refuses the sign-in without it.
    Work accounts can sign in only where their organisation lets its users consent to
    the app: by default that needs a verified publisher, otherwise an administrator
    consents once for the organisation. Client secrets expire (at most 24 months): renew
    yours in time.
  - GitHub: an OAuth App; the relay asks for the scope `user:email` (read-only access to
    the account's e-mail addresses) and reads the verified ones once. An account with
    several verified addresses chooses one.
  A provider is offered when both its client id and its secret are set. The secrets are
  never logged.
- **Who is in a group** (DEC-239). A verified e-mail address: Google's with
  `email_verified`, a Microsoft personal account's sign-in name, a Microsoft work
  account's with `xms_edov`, GitHub's marked verified. Browsers signed in with Google,
  Microsoft and GitHub under one address are one group. An account without a verified
  address cannot sign in; its user signs in with another provider or pairs with codes.
  The address is compared trimmed and lower-cased, nothing else.
- **What the relay keeps.** The HMAC of the verified address with `TAB_MCP_HASH_KEY`,
  the provider each browser signed in with, the browser's label and when it signed in,
  in the token store (the SQLite store's `bindings` table; a store of your own needs the
  binding methods, see [token store](token-store.md), or the relay refuses to start), and
  a check value of the key. Not the e-mail address, the account id or the user name:
  the extension is told the address once and keeps it itself. A copy of the store
  without the key tells nothing about the addresses; with the key, a guessed address can
  be checked. A sign-in lasts 90 days, then the browser signs in again. A group has at
  most 16 browsers.
- **The hash key.** Set `TAB_MCP_HASH_KEY` once and keep it. A relay that starts with
  another key than the store was used with notices it (the check value) and ends every
  browser's sign-in (`rekeyed`) and every group grant; the browsers sign in again, the
  AI apps connected to a group pair again.
- **Sign-ins of before.** The upgrade to groups by address (SQLite schema 9) keeps every
  browser's sign-in and every AI app's connection to a group: they stay in their
  account's group of before and work as before. The next sign-in with that account (a
  browser's, or an AI app's on the pairing page) moves the whole group of before, its
  browsers and its AI apps, into the group of the account's e-mail address. Nothing new
  is keyed by account.
- **AI apps connected to the group** (DEC-232). The pairing page of these apps also
  offers "Sign in with …" for the same providers beside the code field: an AI app whose
  user signs in there is connected to every browser signed in with that verified address
  (a group grant), and the relay sends each of its calls to one of them: the tab the AI app
  names, the pinned tab, or the tab in front of the browser used last
  ([protocol](protocol.md#group-grants)). It needs nothing more to configure. A group
  grant is kept in the token store (the SQLite store's tokens' `group_key`, schema 8; an
  older relay still opens the file, and the group grants then stop until their AI apps
  sign in again); the group's pin is kept in memory and is lost when the relay restarts
  (calls then go to the tab in front until a tab is pinned again).

## Auto-connect

An AI app's organisation can connect its members' AI apps to their browsers without the
pairing page (iteration 55, DEC-239): MCP's Enterprise-Managed Authorization. The AI app
(Claude: an organisation's connector with "Auto-connect" set up) presents at the relay's
`/token` an identity assertion (an ID-JAG, a JWT signed by the organisation's issuer) that
names the user's e-mail address, and gets an access token for the group of browsers
signed in with that address, if one of them allowed that issuer. It needs browser
sign-in above.

```sh
# Issuers a user may allow in the extension (the hosted relay sets neither of these, so it offers no auto-connect):
TAB_MCP_ID_JAG_USER_ISSUERS='[
  {"pattern": "https://identity.anthropic.com/issuers/*", "name": "Claude"},
  {"pattern": "https://auth.openai.com/issuers/*", "name": "ChatGPT"}]'
# Issuers this relay's operator offers ("Allow" in the extension), e.g. a company's:
TAB_MCP_ID_JAG_ISSUERS='[
  {"issuer": "https://identity.anthropic.com/issuers/acme", "name": "Acme's Claude",
   "domains": ["acme.com"]}]'
```

- **Who allows it.** Always a user: in the extension (Settings > Auto-connect) a
  signed-in browser adds the issuer URL its organisation's admin gives them, or allows an
  issuer of `TAB_MCP_ID_JAG_ISSUERS`. The relay checks that the issuer publishes its
  discovery document and keys before it keeps the trust with the group (at most 8 per
  group). The relay grants a token only when the asserted address's group trusts the
  issuer, the settings still allow it, and a browser of the group signed in during the
  last 30 days.
- **`TAB_MCP_ID_JAG_USER_ISSUERS`.** `pattern` is an `https:` URL in which `*` stands for
  exactly one path segment of `A-Z a-z 0-9 - _` (at most 128 characters); anything else
  is literal. `name` (1-64 characters) is shown in the extension. `clients` (optional): the
  client ids (client metadata document URLs) that may present an assertion of these
  issuers; without it, any AI app that authenticates with `private_key_jwt` as the
  assertion's `client_id`. List only issuers whose assertions carry the user's own
  account address, such as the AI vendors' (Claude's
  `https://identity.anthropic.com/issuers/<organisation>`, OpenAI's
  `https://auth.openai.com/issuers/<workspace>`).
- **`TAB_MCP_ID_JAG_ISSUERS`.** `issuer` exact. An identity provider's issuer (Okta,
  Microsoft Entra) asserts whatever address its admin enters, so it must name the e-mail
  `domains` it may assert (`["acme.com"]`); the relay refuses to start without them. The
  AI vendors' issuers need none.
- **What it needs from the AI app.** Client authentication with `private_key_jwt`
  (a client metadata document with `jwks_uri`, DEC-106); the assertion's `aud` is the
  relay's issuer (`TAB_MCP_PUBLIC_URL`), its `resource` the connector's address
  `<TAB_MCP_PUBLIC_URL>/s/<app>/mcp` for an app in `TAB_MCP_SIGN_IN_APPS`. The issuer
  publishes its keys through `<issuer>/.well-known/openid-configuration` (or RFC 8414's
  `/.well-known/oauth-authorization-server<path>`), ES256 or RS256. The access token lasts
  `TAB_MCP_ACCESS_TOKEN_TTL_S`; there is no refresh token: the AI app presents a new
  assertion.
- **Without either setting** nothing changes: the metadata does not name the grant, and
  `/token` answers it `unsupported_grant_type` as before. The metadata never names an
  issuer.
- **Stopping it.** A member removes the trust in the extension ("Stop auto-connect"):
  its tokens end at once. Signing out the group's last browser ends its trusts too. The
  AI app revoking its own token ends that connection's tokens; its next assertion
  connects again.
  Removing an issuer from the settings refuses its next assertion; tokens already issued
  run out within `TAB_MCP_ACCESS_TOKEN_TTL_S`.
- **Store.** A store of your own needs the trust methods ([token store](token-store.md)),
  or the relay refuses to start with these settings. The SQLite store keeps them in its
  `trusts` table (schema 10).

## Open relay

> **Warning:** `TAB_MCP_ALLOWED_ORIGINS=*` lets any website open tab sessions on your
> relay. Its pages can then show your relay's address to their users and send their
> users' tool traffic through your server. The relay logs `relay.open_relay` at start.
> Use it only on a relay that you run for yourself, for development, or when you accept
> that any website can use it.

Users still have to pair each AI app with a code, and all limits still apply. Any origin
can then serve any app that no site reserves with `apps` ([Sites](#sites)). The page
origin the relay logs and sends to the page is whatever the page's client sent: a browser
sends its page's true origin, a program any origin it likes. The relay keeps it only if
it is a serialised origin (`https://host[:port]`) or a browser extension's origin of at
most 255 characters, and otherwise keeps none. Prefer a list of origins or
`TAB_MCP_SITES`.

## Examples

A relay for one site behind a reverse proxy, with the SQLite store:

```sh
TAB_MCP_PUBLIC_URL=https://relay.example.com
TAB_MCP_ALLOWED_ORIGINS=https://app.example.com
TAB_MCP_TRUST_PROXY=x-forwarded-for
TAB_MCP_SQLITE_PATH=/var/lib/tab-mcp/tab-mcp.db
```

A local relay for development, with tokens in memory:

```sh
NODE_ENV=development TAB_MCP_PUBLIC_URL=http://localhost:8080 \
  TAB_MCP_ALLOWED_ORIGINS=http://localhost:3000 TAB_MCP_STORE=memory tab-mcp
```

A local relay for an extension under development, whose `manifest.json` has a `key`:

```sh
NODE_ENV=development TAB_MCP_PUBLIC_URL=http://localhost:8080 TAB_MCP_STORE=memory \
  TAB_MCP_SITES='[{"origin":"chrome-extension://abcdefghijklmnopabcdefghijklmnop","name":"Sitegloss"}]' \
  tab-mcp
```

See [self-hosting](self-hosting.md) for Docker and reverse proxies.
