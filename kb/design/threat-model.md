---
type: design
title: "Security model and threat model"
description: Assets, attackers, what the relay sees, the mitigations and safe defaults, and the risks that remain.
tags:
  - security
  - design
timestamp: 2026-11-12T16:30:00+01:00
---

# Security model and threat model

Becomes `SECURITY.md` (reporting, supported versions) and `docs/threat-model.md` in
[iteration 5](/iterations/iteration-5-packaging-release.md).

## Assets

1. **The page's capabilities**: whatever the tools can read or do in the user's tab
   (calculator state; in saturnus, the emulated calculator's memory and files).
2. **Tool arguments and results** in transit through the relay.
3. **Tokens**: anyone holding an access token can call the tab's tools while the tab is
   open, for up to an hour; a refresh token yields new access tokens for up to 30 days.
4. **The address secret** in the page's `localStorage`: it is what a page is to the relay
   (sessions, grants and tokens are keyed by the address id,
   `base32(sha256(app + "\n" + secret))`, which is in no URL, DEC-196; the same secret
   under another app is another page). Whoever has it can take the page's place under
   the page's own app (but not existing grants' tokens).
   A **pairing code** while it is valid: the address is the app's, so the code alone
   selects the page.
5. **The token store** (SQLite file): token hashes and grant metadata, with the name a user
   gave the AI app and, for groups and tabs that named `grant.names`, the browser and system
   it was connected with ("Firefox on macOS", DEC-255).
6. **The user's attention**: pairing dialogs and confirmations must not be spammed or
   confusing.
7. **The relay's availability and its operator's bill.**

## Trust boundaries and what each party sees

| Party | Sees | Trusted for |
|---|---|---|
| Page (and its author) | its own tools, pairing codes | defining tools honestly; it already runs in the user's browser (see A10) |
| Relay operator | **every tool argument and result in clear text** (TLS ends at the relay), client ids, IP addresses, timing | not logging or altering traffic |
| AI app | the tools it is allowed to call, their results | following the user's intent (it is driven by a model) |
| Model provider behind the AI app | the same as the AI app | — |
| WebMCP caller: agent in the browser, another extension, an `exposedTo` origin (unless the page sets `webmcp: false`, A14) | the tools the page mirrors into WebMCP, their results | — |
| Network | nothing (TLS everywhere; `wss:` and `https:` only outside development) | — |

The relay cannot be made blind: the AI app speaks HTTPS to the relay and the MCP payload
must be readable to be forwarded. Users who do not trust a public relay self-host it.

## Attackers and mitigations

### A1: Someone who knows the address

The address names an app, not a page, and is the same for every user of the app
(DEC-196): treat it as public.

- The address alone grants nothing: every MCP request needs a token, and a token needs the
  pairing code that only a page shows (DEC-028), or with identity binding a sign-in as the
  page's user.
- **Pairing code typed at `/authorize`**: the only thing that selects a page. 8 letters of
  `BCDFGHJKLMNPQRSTVWXZ` (RFC 8628 §6.1; 2.56 × 10¹⁰ values), single-use, valid 2 minutes,
  unique among the relay's live codes, issued only while the page's dialog is open, and
  counted only at the address of its page's app. No attempts per code and no `locked`: a
  wrong guess does not belong to a code or a page, so a stranger's guesses neither end a
  user's code nor make the user wait (amends DEC-028, DEC-060).
- Guesses are limited per network only (an IPv4 address or an IPv6 /56): 10, then 1 a
  minute, 1 450 a day; a right code is given back, a sign-in is charged when it starts
  and given back when it pairs, malformed input is no guess (DEC-061 kept). With N dialogs of an app open, one network's day of guessing hits one with
  probability N × 5.7 × 10⁻⁸. No limit per page (there is none to charge) and none across
  networks: a limit anyone can use up locks the owners out. An attacker with M networks
  has M times the chance. A hit pairs the attacker's AI app with the page of a user they
  did not choose; the page lists it among its connected apps.
- Everyone behind one address shares its guess limit and its 10 open requests, as they
  already shared the limits on page loads and form posts: someone on the same network
  can keep it out of pairing. Before, that took the victim's address for the guess limit.
- `/authorize` always shows the form and keeps a request (10 per network: the eleventh
  pushes out that network's own oldest, nobody is refused; 10 000 in all, evicting the
  oldest among those of the networks that hold the most; amends DEC-088). It does
  not look whether a page is open, and the MCP endpoint answers every well-formed address
  alike without a token (DEC-040): neither tells which pages are open.
- "Disconnect all apps" (`disconnectAll()`) in the page revokes the page's grants and
  replaces the secret; the address stays.
- Residual: a user who reads the code out to someone else (social engineering), or types it
  into a pairing started by an attacker's AI app. The code is all it takes; when the
  address named the tab (DEC-027), the other party needed that too. The pairing page
  names the AI app and its verified host, not the page, which the relay does not know
  before the code. Identity binding is the cure where a site has it.

### A2: A malicious or impersonating OAuth client

- Client registration only through Client ID Metadata Documents: the `client_id` is an HTTPS
  URL the relay fetches; the document's `client_id` must equal the URL and `redirect_uri`
  must be listed. Exact match, except loopback redirects where the port is ignored
  (RFC 8252).
- The pairing page shows the declared name **and** the verified client id host and redirect
  host; a client calling itself "Claude" from `evil.example` shows `evil.example`.
- PKCE S256 required; codes are single-use, 60 s, bound to client id, redirect URI and
  resource, and burnt by their first presentation even if a check fails; a code presented
  twice revokes the grant made with it. `iss` in every response (RFC 9207) defeats mix-up.
- The `client_id` must be its own canonical URL, so look-alike spellings of one client id
  (case, dot segments, explicit ports) are refused rather than treated as other clients.
- Redirect URIs must be `https:`, loopback `http:` or a reverse-domain native scheme
  (DEC-067). Invalid requests are shown on a relay page with a link back instead of being
  redirected, so a self-published client cannot use the relay as an open redirector
  (DEC-064); only the user's own Cancel redirects at once.
- Shown names lose invisible and format characters, names with a web address in
  parentheses are refused, and the heading reads "Connect <name> from <verified host>"
  (DEC-065).
- Optional operator allow-list of client id hosts (`TAB_MCP_CLIENT_ID_HOSTS`).

### A3: SSRF through CIMD fetches

The relay fetches a URL chosen by an unauthenticated party. Guards: `https:` only, default
port only, no credentials in the URL, resolve the host first and refuse private, loopback,
link-local, CGNAT and multicast ranges (IPv4 and IPv6), no redirects, 5 s timeout, 64 KiB
limit, `application/json` only, response cached per `Cache-Control` (max 24 h, min 5 min),
per-host fetch rate limit (5, then 1 every 5 s) and one for all fetches (30, then 1 a second).
IP literals are judged directly; host names are refused if any resolved address is not
public. The fetch connects to the vetted address itself, with the original `Host` and TLS
server name (DEC-066), so DNS rebinding between check and connect does not reach another
address. Every failure from resolving to parsing shows the same message without upstream
status, so the page cannot be used to probe what answers where. The test-only switch that lets the
fetcher reach a loopback fixture exists only behind `createTestRelay`, which the package
does not export and which refuses to run outside development (DEC-059).

### A4: Token theft and replay

- Tokens are 256-bit random, opaque, stored only as SHA-256 hashes (a stolen store file
  yields no usable token), accepted only in the `Authorization` header and only at the
  address of their app (`TokenRecord.app`, RFC 8707; a refresh naming another `resource`
  is `invalid_target`). The record's address id says which page a request is for.
- Access tokens live 1 hour. Refresh tokens live 30 days (at most until 90 days after
  pairing) and rotate on every use; reusing
  an old one revokes the whole grant (RFC 9700), which cuts off a thief and the victim
  alike and shows the theft. `markUsed` is atomic, so two racing refreshes cannot both win;
  the loser counts as reuse (DEC-058). A refresh token presented by another client id is
  refused without revoking.
- Refreshes slide by 30 days, but no token outlives the grant's absolute end, 90 days after
  pairing (DEC-062): a stolen refresh token cannot be kept alive forever.
- Revocation leaves a tombstone in the store and `put` refuses tokens of a revoked grant
  atomically, so a refresh that races Disconnect cannot bring the grant back (DEC-063).
- Disconnect in the page revokes at once; "Disconnect all apps" revokes all grants of
  the old address id. A revocation also ends the grant's requests in flight and listen
  streams (401 / an error event, `http.cancel` to the page), and a request authenticated
  before but still waiting for its page re-checks its token before it is forwarded; the
  relay also remembers its own revocations for two minutes and refuses such a request
  right before the forward. A grant dates from its authorization code, so a code issued
  before "Disconnect all apps" or "revoke all" is refused by the address tombstone, and
  those two also drop the authorization codes issued for the page; an open request names
  no page (DEC-196) and can only pair through a code typed afterwards.
- Tokens are useless while the tab is closed ("the page is not open", HTTP 200 with a
  JSON-RPC error or tool error after a bounded wait; DEC-074).
- The relay never forwards the `Authorization` header to the tab.

### A5: A hostile page or another site using someone's relay

- Tab WebSockets only from allowed origins (default: none; DEC-032). An open relay needs
  `TAB_MCP_ALLOWED_ORIGINS=*` and logs a warning. The owner's hosted relay allows only
  the owner's own pages and extensions. This stops other websites in a browser; a
  non-browser client can forge `Origin`, so it is abuse control, not a security boundary
  for users.
- Limits: sessions per IP (5; IPv6 per /64 and per /56) and in total (500), message and
  body size (1 MiB), concurrent requests per session (8), request timeout (300 s), idle
  timeout (10 minutes for a session that never had a grant, started pairing, signed in or
  got a request; else 1 hour), session lifetime.

### A6: The AI app (or a prompt injection) misuses the tools

- Read-only and harmless tools run directly; tools marked `consequentialHint` ask in the
  page before each run, showing the client and a summary of the arguments.
- Annotations reach the AI app as MCP hints (`readOnlyHint`, `destructiveHint`) so it can
  ask too, but the page's confirmation does not depend on the AI app.
- `untrustedContentHint` tools mark their results so AI apps can treat them as untrusted
  data (mapping in the decision log).
- The user sees connected apps in the page and can revoke them or disconnect at any time.
- Tools that run without asking (DEC-096, DEC-200) are off unless the page turns them on
  (`alwaysAllow`): "Always allow" in the confirmation, a switch per tool and "Always
  allow everything" in the connect dialog, or the page's own switches
  (`./allowed`). Kept per grant in the page's `storage` until the relay reports the grant
  gone, so an allowance outlives the user's attention for up to the grant's 90 days;
  "everything" also covers tools the user has not seen. A tool whose title or
  description changed asks again; the page's own `onConfirm` is not asked for an
  allowed call. Only relay AI apps can be allowed, never WebMCP agents or served ports
  (an unvouched WebMCP call is not asked by the library at all; only the page's
  `onConfirm` decides, A14).

### A7: Cross-site attacks on the relay's pages

- `/authorize` sends `Content-Security-Policy: default-src 'none'; script-src 'sha256-<code field script>'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' <redirect origin>`,
  `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, `Cache-Control: no-store`.
  The only JavaScript is the code field's own small inline script (DEC-211): it tidies
  the typed text to `XXXX-XXXX` and draws the field as boxes, touches nothing else, loads
  nothing and posts nothing. `script-src` allows exactly its text by the hash the relay
  computes at start-up; no other script, inline handler or `eval` runs. A page that
  pairs by sign-in only has no script and no `script-src`. Framing is refused so the
  code field cannot be overlaid.
- Every response of the relay, not only its pages, carries `X-Content-Type-Options:
  nosniff`, set in one place every answer passes through (DEC-212): no answer is taken
  as a script or style sheet by a browser that guesses types.
- The home page (`/`) has the same protection from the same function (`pageHeaders`,
  DEC-212): `default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
  `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`; it has no script and no form.
- The form posts only a pending-request id; its `Bun.CSRF` token is bound to that request
  and to a first-party `HttpOnly`, `SameSite=Lax` cookie, and posts with a foreign `Origin`
  or `Sec-Fetch-Site` are refused (DEC-057). No `Cross-Origin-Opener-Policy`, because
  claude.ai's popup flow needs its opener back.
- All values shown on the page (client name, verified client host, the app id from the
  address) are HTML-escaped and length-capped; nothing a page sent is shown (DEC-196).
  The form's `data-tab-mcp-*` hooks for an extension in the same browser repeat these
  values and never hold a code (DEC-199).
- CORS without credentials on the metadata, token, revoke and MCP endpoints (DEC-036):
  `Access-Control-Allow-Origin: *`, never `Allow-Credentials`; the relay uses no cookies
  there and tokens are only bearer headers, so a foreign origin can do nothing it could not
  do from a server. The MCP spec's `Origin` check protects local servers from DNS
  rebinding; a public relay with bearer tokens has no ambient authority to protect.
  `TAB_MCP_CORS=off` turns it off.

### A8: Denial of service

In-memory token buckets: `/authorize` page loads and posts per IP, guesses per network,
`/token` and `/revoke` per IP, CIMD fetches per host and in
total (DEC-059, DEC-061); IPv4 counts per address, IPv6 per /64 (guesses and open
requests per /56). Only wrong guesses
are charged (a right code is refunded, and a sign-in when it pairs). The guess limit keeps
100 000 networks and drops its oldest bucket when full: failing closed would let a party
with that many networks refuse everyone's first guess, and dropping only gives it its
networks' first ten guesses again. There is no cap per
address any more (DEC-196): none exists that a stranger could use up for a page's owner.
`/token` and `/revoke`: failures per IP (30, then 1/s) turn a further failure into 429
but never refuse a success, so one hosted AI app's users behind shared egress do not
block each other; a ceiling on all requests per IP (600, then 20/s, not refunded) bounds
work and store writes, also grant rotation; keying by `client_id` was rejected because
any request can name a well-known one (DEC-117).
Session limits per IP for `/tab` count IPv6 per /64 and per /56; concurrent requests per
session for the MCP endpoint; pending
authorizations (10 per network, the eleventh pushing out that network's own oldest; 10 000
in all, the oldest among those of the networks that hold the most evicted) and codes are bounded maps with expiry; WebSocket backpressure checked on every send (a dropped send fails the
request instead of hanging); bounded maps with expiry sweeps. The relay is one instance
(DEC-198) and can
still be flooded; the CDN in front absorbs volumetric attacks.

### A9: Logs and privacy

Logs are JSON lines with event, the app id, a shortened address id, session id, MCP method, HTTP
status, duration, client id host and coarse error codes. Never bodies, tool names,
arguments, results, tokens, codes or secrets. Client IPs appear only in rate-limit warnings,
truncated (/24, /48). The hosted instance's privacy notice states this.

### A11: Several sites on one relay (DEC-045)

- One relay may serve several sites, each configured by origin. The relay checks the
  origin (the browser's `Origin` header) against its list; a program can claim any.
- The app id of an address is the page's own word (`hello.app.id`, DEC-196): the site
  list cannot derive it, as one origin can run several apps and Firefox gives every
  installation its own origin. Sites may reserve apps (`sites[].apps`, DEC-197): a
  site's pages may name only its apps, and no origin that does not list an app may
  serve it (`app_not_allowed`, close 1008, before anything is claimed). An app no site
  lists is open to every allowed origin. No list can name one Firefox extension
  (DEC-189), so a Firefox build needs an app id of its own, left unreserved.
- The app name a page sends is self-declared and unverified. The pairing page no longer
  shows it or the origin (DEC-196); the relay uses the name in "the page is not open"
  answers. Pages on the same origin can claim each other's names and apps; within one's
  own origin that is acceptable, because they share a trust domain anyway (same-origin
  pages can read each other's `localStorage` and secrets).
- A configured site `name` overrides the page's claim.
- Sites share one operator, one store and one log; a project that needs separation gets
  its own instance.

### A10: A page that misleads (phishing)

Connecting an AI app to a page means trusting that page like any MCP server (DEC-038): its
tool descriptions and results reach the model, and it can describe a tool in misleading
ways or return text that steers the model. tab-mcp cannot judge a page's honesty. The
pairing page names the AI app and the app id, not the page: the relay does not know the
page before the code (DEC-196), so the user knows whom they trust by where they read the
code. A user who types a code from a look-alike page connects their AI app to it, also
with the right address. The closed origin list (DEC-032) and reserved apps (DEC-197) keep
other sites in a browser from serving an app's address. `SECURITY.md` says this plainly.

### A13: The browser extension and the pages it bridges (iterations 19, 20 and 26)

The tab-mcp browser extension ([design](/design/extension.md)) offers the WebMCP tools of the page
in front to the user's AI app. That page did not choose the relay or the AI app: the user
did, by connecting the extension.

- **The page is untrusted, all of it.** Tool names, titles, descriptions and schemas
  reach the AI app's tool list, where no hint can mark them; a description can carry
  instructions. Descriptions start with the page's origin (`From https://…:`) and are cut
  to 1000 characters, titles to 100; schemas over 16 KB and more than 64 tools are left
  out, as is a tool whose `page_<name>` equals one of the extension's own tools (`info`
  as `page_info`): not offered and not callable through `webmcp_call`; a tool the
  library refuses to register is not callable through `webmcp_call` either. Every
  result is marked untrusted (`untrustedContentHint`, mapped to MCP's
  `openWorldHint`); its text, all blocks together, is cut to 100,000 characters, with at
  most 32 blocks and the images of one result up to 640 KiB of base64 together (an image
  beyond is replaced by a note), so a result stays within the relay's default 1 MiB per
  response; a result over 2 MiB is refused in the page, and the page's title and
  language are cut to 300 and 64 characters (iteration 35). `webmcp_tools` lists names
  cut to 128 characters, descriptions with the same origin prefix, and each offered
  tool's input schema as offered.
- **The origin is Chrome's (iteration 35).** The origin that prefixes descriptions, keys
  the site's switches and is shown as "Site (verified)" comes from the content script's answer, so
  the bridge compares it with the origin of the address Chrome reports for the tab and
  offers no tools when they differ. A page with a compromised renderer can therefore not
  borrow another site's origin, and with it the tools the user allowed there.
- **Hints can lie (DEC-245).** The extension follows the WebMCP draft's hints, whose
  defaults are false (§4.3.1): only a tool the page marks `consequentialHint` asks the
  user, every time (see "Questions" below), naming the page's origin, as the draft's
  "mandatory user confirmation prompts before executing high-stakes tools" (§6.4.5). A
  tool without hints, or read-only, runs without the extension asking; the AI app gets
  the hints (`readOnlyHint`, `destructiveHint` from `consequentialHint`) and decides. So
  a page that leaves the hint out of a tool that orders or pays gets it run unasked
  through the extension, as it would through the browser's own agent; the draft says an
  agent "cannot rely solely on site-asserted … annotations" (§6.4.6), and the AI app's own
  question is the defence there. A page can only mark its own tools, so a missing hint
  harms that page's own user session, which its scripts could reach anyway; it is the
  residual risk the owner accepted (DEC-245). Nothing allows a consequential tool on its
  own: only "Always allow all tools on <host>" (DEC-237) lets every tool of one exact
  http(s) origin run without asking, the consequential ones and later ones included, for
  every connected AI app and kept until taken back; its note says so. A tool's "Offer"
  switch, off, leaves the tool out on that origin. A tool that changed while the
  question was open (a navigation, another tab in front with a tool of the same name,
  the tool registered again with another title, description, schema or hint) does not
  run (DEC-217): the bridge checks after the answer, and the content script checks the
  definition the call carries against its own read right before the call. The site's
  switch is not tied to a definition: it covers a tool when the page changes its
  description, as the page can change what a tool does without changing a word
  (DEC-217). An allowed tool runs whatever the AI app (or a prompt injection steering
  it) asks of it.
- **A call runs only where its tool was listed.** Each page's content script has its
  own id; a call carries it and the read-only claim its tool was offered with, and the
  content script refuses if the tab navigated since or the claim changed. So a page
  cannot offer a "read-only" tool and then navigate the tab to a site whose tool of that
  name changes things.
- **Arguments are checked by the library** against the page's schema before the call;
  Chrome does not check them. The schema's `pattern` and `patternProperties` are left
  out in keyword position only (a parameter called `pattern` stays), so a page's
  catastrophic regular expression cannot freeze the connection. What goes with them
  keeps the check from getting stricter than the page's (DEC-217): it can only let
  through more than the page's schema. A page with the client library checks the
  arguments again with its full schema; for a page that registers with WebMCP itself,
  or with the extension's own WebMCP, which checks nothing, this check is the only one,
  and an argument its patterns would refuse reaches its tool: such a page checks its own
  input. Calls end for the AI app
  after 60 s or on its cancellation even if the page never answers; a page that does not
  answer the list, `page_info` or history in 5 s is given up, so a stuck page cannot hold
  the bridge for every other tab (iteration 35).
- **Flooding.** The content script reports `toolchange` at most every 250 ms, sends at
  most 256 tools with names cut to 256 and texts to 4000 characters, and drops schemas
  over 16 KB; the bridge reads one list at a time and lists at most 64 tools.
- **A forged `document.modelContext`** in the page's world does not reach the content
  script, which sees only the browser's own object (iteration 18). Only the extension's
  own pages talk to the content script.
- **A page with the client library (DEC-207).** The content script speaks only to a page
  that announced the library (its `hello` on `document`, or
  `<html data-tab-mcp-handshake>`), and only while AI access is on and connected
  (DEC-221): the extension's name and the names and verified hosts of the AI apps
  connected now (the worker sends changes to every content script of a site it may
  read; each passes them on only to such a page, field by field). Any page script can
  announce the library, so any page the extension may read can learn those names by
  pretending while AI access is on; not the version, the relay, the address or other
  tabs. While AI access is off, the extension answers no page and sends it nothing, of
  any type, and marks nothing; until a document was told "on" the content script does
  not read its events either (not `detail`: Chrome copies an object `detail` into the
  reading world and runs the page's getters, which a browser test checks for the store
  and the test build). A page can still see that the extension is installed where it
  gives the page WebMCP as the page loads (in browsers without their own, with access to
  all sites), and could try to time its own events, which the extension still listens
  to. While AI access is on, a page it reads without WebMCP (that can take it: https or
  the loopback host) gets the extension's own late, with the event `tab-mcp-webmcp`
  (DEC-223): such a page learns that the extension is installed and that the user gave
  it this tab, and when. Before that, a content script a click put in (no host access
  for the page; the worker says so in the script's own world) sends nothing into the
  page and installs nothing: in Chrome no port, in Firefox no WebMCP and no takeover of
  an earlier script's state, which a page could fake (review of PR 234). With host
  access it behaves as before, whatever AI access. The give is pinned to the document
  that was read (Chrome's document id, and the content script's id in the message). A document the content script told
  "on" hears `on: false` once when it goes off, also after the back/forward cache
  (asked again), after host access was withdrawn (the worker sends "off" to the tabs it
  can no longer read), and after the extension was disabled or updated (at the page's
  next event or `pageshow`). Right before a tool runs that the user allowed, a vouch goes to such a page,
  only to a document told "on": made only in `#allowedThenRun` after the user's answer (or the site's
  switch) and the same-tool check, only for a consequential tool (DEC-245), sent by the content
  script only after its own checks (listed from this document, the same read-only
  claim), synchronously before `executeTool`, and withdrawn (`withdraw`, its nonce) once
  `executeTool` settled. An AI app's call of any other tool goes with a `claim`
  instead (DEC-224, DEC-245), made in the same place and sent and withdrawn the same way; it
  allows nothing in the page. Both carry `result: "mcp"`, for the whole MCP result
  with its pictures. So such a page learns the AI app and the tool of every call the
  extension makes there for an AI app, while AI access is on. A worker message with a vouch comes only
  from the extension (the content script checks the sender). What the page announces
  (library version, app id, at most 64 directly connected AI apps) is the page's word
  and only feeds the panel's two lines. The worker answers the content script's request
  for the state only from this extension's content script in a tab's top frame, and is
  asked only at the page's first `hello` (later ones are answered from the last state
  it sent; no answer: asked again after 1 s and 5 s, then not until the next `hello`),
  so a page saying `hello` in a loop does not keep the one worker busy.
- **Which page.** Without host access the extension reads a tab only after a click on its
  icon there, and only on that origin (in Firefox only that page: its grant ends at every
  navigation, iteration 51's spike). With "Give access to all sites" it reads every page in
  front: the AI app then gets the tools of whatever site the user looks at, each call to
  a tool the page marks consequential still confirmed (DEC-245). Only http(s) pages (the optional host
  access is `http://*/*` and `https://*/*`, no `file:` pages) and no Incognito tabs
  (`"incognito": "not_allowed"`, DEC-142). `page_info` and every navigation result give
  the page's address with its query and fragment, without a question: a paired AI app
  (and the relay) can read the address of the tab in front, including a token in a
  magic link or an OAuth callback; PRIVACY.md and the store listing say so (the
  fragment is kept, as single-page apps route with it).
- **Navigation (iteration 27, DEC-121).** `navigate`, `go_back`, `go_forward` and `reload`
  act only on the tab in front while the extension may read it, so the AI app cannot
  steer a tab the user never gave it. A page's text (a tool result, a description) can
  tell the AI app to open another site: within the page's origin a navigation runs
  without asking (a link on the page could do the same), to another origin it asks the
  user, with the tab's origin ("From", verified) and the address ("To", invisible
  characters escaped); "Allow once" and Don't allow only, so one click is no standing
  permission, and a tab that changed origin while the question was open is not
  navigated, nor one that is no longer the tab in front. Back or forward to an entry the Navigation API does not list (it lists only
  the page's origin) asks as well, the address not being known. Only `http:` and
  `https:` addresses, without user name or password (`https://shop.example@evil.example`
  is evil.example), at most 8192 characters. Residual: a GET on the page's own origin
  runs without a question and can change things there (`/logout`, a link with an
  action), as a click by the page's own script could; an open redirect on the page's
  origin leads to another origin without a question (seeing it before it happens would
  need `webNavigation` or `declarativeNetRequest`), and the answer then shows where the
  tab landed, or that the extension may not read it there.
- **The extension's id** is the relay origin `chrome-extension://<id>`. The development
  build's key is kept out of the public repository, so nobody else can load an extension
  with the id the hosted relay allows; the Chrome Web Store keeps its own key.
- **Signing in at the relay (DEC-233; the relay's side: DEC-231, DEC-232).** The
  sign-in's tab (a normal tab, not `identity.launchWebAuthFlow`) opens only an address of
  the relay in use; the one-time code at its end comes to the extension's own
  `signin.html` and goes back only over the extension's own connection, taken only from
  the tab of a sign-in the extension started. The page is web accessible (https sites and loopback hosts), so such a site can
  open it with a code of its own: from another tab, or with no sign-in under way, it
  changes nothing.
  Signing in grants (the group's AI apps reach this browser from then on), so its
  buttons wait 750 ms after they came or moved (ES 5; like every such wait in the panel, not
  for a mouse that comes in over its edge 500 ms or more after the move, DEC-256). A browser that joins the group is
  announced in every panel and with a notification, also one that joined while this
  browser was off (the member ids it saw are kept): the user's way to notice an account
  taken over at the provider or a code handed to a stranger, and to remove that browser;
  the extension cannot prevent either. A member is a man in the middle of the group's
  calls (it can pin a tab or claim the focus, see the arguments, answer falsely); a call
  without `tab` that reaches this browser while the pin is in another runs nothing, and
  the panel names the browser calls go to. While nothing is pinned the relay learns when
  a window of this browser gains the focus (nothing of the page); while a tab is pinned
  nothing. The account's name and Microsoft's kind stay in the extension's IndexedDB.
- **Who may send what (iteration 26).** The connection lives in the service worker,
  which content scripts in every granted tab can message too. Commands (connect, turn
  off, pairing, disconnect an app, disconnect all apps, the relay, the tools' "Offer" switches,
  the site's "Always allow all tools on <host>",
  answers to questions) come only over the side panel's named port, whose sender Chrome reports: an
  extension page of this extension at the panel's path, not in a tab; any other port is
  closed at once, and a command that does not parse is dropped. There is no other port
  (the question's own window went in iteration 43, DEC-181). A tool's
  "Offer" switch carries the site and one name; off, it only leaves that tool out
  there, so a name from the panel allows nothing (DEC-245). The site's switch carries
  the site only. When the page changes what the switches are for (its tools, so also
  on or off, or they just appeared), they take no click for 750 ms. The one message a
  content script may send is `webmcp-changed`, which only makes the bridge read the
  tools again. A compromised page can therefore not turn AI access on, allow a tool or
  answer a question; a compromised extension page could, but then the extension is
  lost anyway.
- **Questions (iteration 26).** With the panel open and on screen in the focused window
  of the tab the call acts on (not covered by another extension's panel for the tab,
  which the panel reports as it changes; a covered panel hands its questions to
  notifications), the question is there, and Allow arms only once the question has
  been on screen for 500 ms and the pointer has come in over the panel's edge, or has been over it,
  or the focus in it, for 500 ms, so a click under way cannot approve (DEC-253, before it
  750 ms of the focus alone); a pointer that turns up in the panel's middle or on an Allow,
  or while another window is in front or within 500 ms of it, may have been under a page's window;
  the page's scripts cannot reach the panel at all. Otherwise a Chrome notification asks.
  It names the AI app by its verified host beside its declared name, the tool (the
  page's title cut to 60 characters on its own) and, on a line of its own, its site, so
  a long title cannot push the site out, and the arguments cut to 150 characters,
  saying so ("Arguments cut: click to see them in full."). Invisible, blank and
  direction characters are written as `\uXXXX`, with the client library's set
  (`escapeInvisible`, shared since ext/review-fixes): controls (C0 and C1 but tab and
  line feed), format and other default-ignorable characters (variation selectors
  U+FE00 to U+FE0F and U+E0100 to U+E01EF, U+034F, the Hangul fillers), private-use,
  unassigned and lone surrogate code points, line and paragraph separators, every space
  but U+0020 and U+2800.
  Its one button is "Allow once", also when the arguments are cut: the owner's decision, as the
  AI app's own chat shows the call and the full arguments are a click away. "Don't ask
  again" is not on the notification (iteration 35), nor in the panel's question: only
  the panel's site switch lets a consequential tool run without asking (DEC-245). A click on its body opens the side panel of the tab's window
  (`sidePanel.open` from `notifications.onClicked`, which Chrome dispatches with a user
  gesture; called before any `await`) and brings that window to the front; the whole
  question waits there, the arguments in full (scrollable), with Don't allow and "Allow
  once", its 60 s running. The notification is
  cleared, and its closing after the click answers nothing. Where Chrome refuses the
  panel, or the tab is gone, a new notification asks again (with its own 500 ms
  guard); with the panel's card and the icon's "?" it stays the way to answer
  (iteration 43, DEC-181: the popup window that showed the whole question in that case
  is gone). Closing the notification or letting the 60 s run out is Don't allow. The
  end-to-end tests cannot give the gesture (the DevTools Protocol's `userGesture` does
  not reach the worker's `sidePanel.open`), so they cover the refused path; the side
  panel path rests on Chromium dispatching `onClicked` with the gesture. In the panel,
  the site is on a line of its own ("Site (verified)") and the page's title for the
  tool apart, labelled as the page's, and the answers are buttons of one kind, so
  the card does not lean towards allowing (DEC-180). Each question's arguments go to a panel once, in a message of their own, not in
  every state (several large ones in one state could pass Chrome's message limit and
  leave the panel without any state); at most 5 questions of one AI app wait at once,
  a further call of that app is declined without asking. A click on Allow within 500 ms of showing does not count (it
  shows again), so a click meant for something that was there before cannot allow. Each notification
  carries its call: a click answers only that call, and one on a call already answered,
  timed out or cancelled is dropped, never taken for another. A notification is outside
  any page, so a page cannot cover or click it; another program on the computer could
  click it, as it could click the panel. Disconnect asks first, and the second click of
  a double click (within 750 ms) does not confirm it. No answer in 60 s is Don't allow; with
  notifications off (Focus, Do Not Disturb) the icon shows "?" and the panel asks.
- **A connection with no panel on screen (iteration 26).** AI access stays on with the
  panel closed and comes back after a browser start, an update or a reload when the
  user left it on; it starts only from the panel's button. The icon's badge says "on"
  while connected, so the user sees it without opening the panel. The tools
  that do not ask (all but the consequential ones, and those too on a site whose switch
  is on) run with nothing on screen, as they did with the panel open but not looked at.
  The site's switch exists only for http(s) origins: every opaque origin is `null`, and
  one entry would cover them all. Panel commands run one after another, so a stop is
  never overtaken by the connect before it, nor two writes of the stored switches by
  each other.
  The questions are a modal dialog over the panel (DEC-185). When one goes and others
  move up in it, their "Allow once" buttons take no click for 750 ms; when the dialog
  closes, the site's switch and the "Offer" switches under it ignore a click for
  750 ms, and when a notice at the panel's top moves it, they wait the same time, so a
  click lands on nothing that allows (iteration 35). While AI access is on and the
  relay cannot be reached, the panel says "reconnecting…" (the alarm, also set at every
  start, connects again each minute), not "off" (iteration 35).
- **The extension's settings are out of web pages' reach.** The address secret, the sites
  allowed and the tools left out per site, the relay, whether AI access is on and the takeover flag are in
  IndexedDB in the extension's own origin, opened by the service worker only (the side
  panel asks the worker). A content script runs in the page's origin and cannot open
  that database, in any Chrome version and from the first moment of a browser start, so
  a page's compromised renderer, running code in the content script's world, can neither
  read the secret (and take the extension's place from anywhere) nor allow its own tools.
  Up to iteration 53 the extension asked for no `storage` permission (ext/review-fixes),
  so there was no `chrome.storage` area at all. Since DEC-230 it has the permission for
  `storage.session` alone, the pinned tab's id (and since DEC-248 whether "Never ask" is
  on) for one browser session, kept at the
  default access level (trusted contexts: not a content script's world). It reads
  nothing from `storage.local` or `sync`, the areas a content script could write, so
  nothing written there (where the owner's development builds once kept the settings)
  is picked up; a unit test checks that no code but `worker/targets.ts` uses
  `chrome.storage`, and that only through `session`. A compromised renderer that got
  past the access level could set the pin, to a tab the extension may read, and
  "Never ask" for the next start of the worker (A19); no page or content script gets there
  without breaking out of its process's limits. A one-off
  import from that area was never kept: its "migrated" marker would live in the
  database it guards. The worker's connection to the database is opened again when
  Chrome closes it under the worker (a deletion, a version change), instead of being
  used dead. A worker whose start fails (the database refused, say) keeps the error,
  shows it in a panel that connects and tries the start again at the next event or
  panel message, instead of leaving the panel silently dead. A panel's messages wait
  on the start in their order (the callbacks of one promise, no buffer of their own);
  what waited on a start that failed is dropped, apart from the last of what the panel
  says on connecting (its window, on screen, pairing), which the connection hears when
  the panel's next message attaches it (iteration 43, DEC-181).
- **Notifications cleared once made.** A notification is cleared (answered, timed out,
  cancelled, shown again) only after its `create` has finished, so none stays on screen
  with buttons that answer nothing.
- **A takeover is kept (iteration 26).** After `replaced` the worker stores the fact and
  connects again neither at its next start nor on its alarm, so it does not trade places
  back and forth with whoever has the secret; the panel shows the notice until
  the user connects (taking its place back) or clicks "Disconnect all apps", which first
  takes the old address id back and revokes its grants while connected.
- **Filling in the code on the sign-in page (DEC-203, DEC-210, DEC-213).** Off by
  default; on, the extension fills in its code only on the configured relay's exact
  origin, for its own app, and only after the user's yes to a question that names the
  AI app's verified host (the client id's host). Two attacks kept "Always allow" out at
  first: a drive-by site that opens the sign-in page, and someone with their own account
  at the same AI app who starts a sign-in and gets the user to open its link (same
  verified host, access in the other person's account). The first does not apply to a
  host the user chose: a sign-in whose verified host is the AI app's can only send its
  result there. The second rests on the AI app: Claude ties a sign-in to the account of
  the browser that started it (the owner's test, 2026-11-21, "Account mismatch" both
  times). So "Always allow" is offered only for a public DNS name, remembered per host
  and relay, at most 3 fills without a question per host in 10 minutes, each told in a
  notification and the panel, and forgotten when the switch goes off or the relay
  changes.

### Identity binding

With [identity binding](/design/identity-binding.md) the AI app acts with exactly the
rights of the tab's user, because both must be signed in as the same person at the same
OpenID Connect provider. A taken-over provider account then also gives the AI connection.
The web app's assertion signing key and the relay's OIDC client secret become operator
secrets. At pairing the sign-in comes first, and the relay looks for the app's page whose
user is that person and whose dialog is open; none found is one answer ("No page is
connecting with the account you signed in with. …", DEC-196). A request whose grant is
for another person than the page's is refused with "This AI app is signed in as someone
other than the page's user." A tab assertion's audience is the app's address, so it names no
single page: whoever holds a person's unused assertion can bind a session of their own as
that person (DEC-196). The threats and mitigations are in `docs/threat-model.md` (A12)
and DEC-076 to DEC-079.

### A16: Signed-in browsers and their groups (iteration 53)

The extension can sign in at the relay with Google, Microsoft or GitHub; the relay binds
its address id to a hash of the account, and every browser of one account is a member of
that account's group (DEC-229, DEC-231). The relay is the only OAuth client: one callback,
the flow told apart by its `browser.<provider>.` state, PKCE S256, `nonce` for OpenID
Connect, Microsoft's issuer checked against the token's own `tid`, GitHub's access token
used once for `GET /user` and dropped. Only a session that names `signin.v1` in `hello`,
of an app in `TAB_MCP_SIGN_IN_APPS`, from an extension origin whose redirect URL fits,
gets any of it.

- An account taken over at the provider puts a browser of its own into the group; once
  AI apps connect to groups (PR 3), it can receive their calls. Every member sees it and
  can remove it.
- The relay's sign-in URL is single use, 10 minutes, cookie-bound to the browser that
  opened it, and bound to the session that asked for it. The relay binds only when the
  extension hands back the completion code of the redirect URL (`signin.complete`, 2
  minutes, once, that session only); the redirect URL is the extension's own sign-in
  page (`<origin>/signin.html`, the sign-in runs in a normal tab), which accepts a code
  only for a sign-in it started in the tab it opened for it. A user who finishes someone else's link
  therefore binds nothing and tells that session nothing, their display name included,
  unless they also hand over the address they land on (ConsentFix): then the stranger's
  session can complete it within 2 minutes and join the user's group. A link opened from
  another network than the session's first shows a relay page that names the browser
  and the app, says "Only continue if you started this yourself in the tab-mcp panel of
  that browser." and warns never to send that address; Continue is a form post with a
  single-use token and the cookie. No page on the same network (review of PR 257,
  DEC-231).
- A member sees labels, member ids, sign-in times and who is online, never address ids,
  tabs or display names; any member can rename or remove any other.
- Any member can rename the group's AI apps too, so the app's row shows its own name and
  verified host under the user's name, and questions use only those two; the "AI access" bar
  and the line beside "AI apps" show the user's name alone. The browser an
  app was connected with comes from the `User-Agent`: a hint, from fixed lists, that decides
  nothing (DEC-255).
- The store keeps an unkeyed SHA-256 of prefix, provider and stable id (the relay has no
  secret to key it with): a copy of the store reveals which public GitHub accounts
  signed in. No e-mail address or name is stored or logged.
- Sign-in lasts 90 days; limits per session, per network, flows in all, page views per
  network, 16 members per group. The full analysis is A16 in `docs/threat-model.md`.

### A17: AI apps connected to a group (iteration 53, PR 3)

An AI app pairs with a group by signing in on the pairing page with the account
(`account.<provider>.` state, the same providers, PKCE); the grant is the group's
(`group` on the token record, its address id `group:<key>`), allowed when the group has
a binding, online or not (DEC-232).

- A member is a man in the middle of the calls the relay sends it: it sees their
  arguments, answers as it likes, and can steer calls to itself (`group.pin`,
  `group.unpin`, `focus`, which is its own word stamped with the relay's clock); never a
  caller, never another member's tabs or calls. Every result names the member that
  answered; every panel shows the pin and focus.
- Whoever can sign in to the account (A16) connects an AI app without asking any browser;
  members see the grant and any member revokes it for the whole group.
- The relay reads method, tool name, `tab` argument and the result of a group grant's
  requests (rewrites `tab`, adds the answered-by line); page grants pass byte for byte.
  It learns focus changes only while nothing is pinned.
- A `tab` or pin naming an offline or removed member fails with the reason and the
  `list_tabs` hint; only a call with nothing pinned falls back to the member online last, and says so.
- Limits: fan-out to at most 16 members, 15 s each; 256 KiB of joined tabs; 64 waiting
  requests per group; `focus` 20, then 2/s per session, dropped past it.

### A19: Browser control (iteration 57)

On a site the user lets it, the extension reads the page for the
AI app (`browser_snapshot`, an outline of the visible elements; `browser_screenshot`, a
screenshot of the tab once the browser gave access to all sites, or after a click on the icon)
and acts in it (`browser_act`: click, type, select, key, scroll, wait, hover, drag, up to
16 steps a call; click, type, hover and drag also at a point of the viewport), signed in as the
user is there
([plan](/iterations/iteration-57-browser-control.md)). Off by default; no new permission
at install (the site's optional host access, `scripting`; for the screenshot `<all_urls>`,
optional, or a click's `activeTab`).

**Levels per site (DEC-247, [iteration 61](/iterations/iteration-61-side-panel-redesign.md)).**
Each site (origin) is at one of four levels: 1 only the page's own tools (the default), 2
also read it (snapshot, screenshot), 3 also click and type with a question before every
step, 4 also click and type with a question before risky steps only. A call on a site
below the level it needs asks the user at its first check (the panel, or a notification
when the panel is not in front): Don't allow or no answer refuses, Allow once lifts the
site for that call alone, "Allow on <host>" moves it up. The question is the new surface:
an injected instruction can make the AI app call on any site and so ask the user there;
the question names the site and what the call wants (read, or click and type), and the
user's yes is what lets it in. For a clicking call it also lists the steps with why they
look risky, as the step question does (the page's words quoted and isolated), so the page
is read for the user before the yes. Of that reading the AI app gets nothing: a stale
reference, an element not found or a page that does not answer only makes the site's
question come alone. The one exception is a step a hard rule refuses (a password or card
field, a file, a secret into an address): it is refused without asking, so nobody raises
a site for it, and at level 1 the refusal names all the rules and neither the step nor
the rule. That leaves one bit, seen by nobody: an element a step names is there and is
such a field. It needs a page key, so an earlier read of that page the user allowed; the
other steps do not change it, and a key pressed where the focus is does not get it (the
question comes, and the refusal after it). Stop, or the site put lower, closes the
question. Either Allow
is bound to what was shown as a step's Allow is (address, element, form values, reasons);
a change asks again. A call that moves to
another site below its level is refused there, not asked again, so one yes does not
carry a call across sites. The `browser_*` tools are offered at level 1 too, so every AI
app sees them; what stops a call is the level and the question, not the tool list.

**"Never ask (YOLO)" (DEC-248, iteration 61, PR 3).** One switch, off by default, that
takes the user out of the loop: every page tool runs, consequential ones too, browser
control works on every site at every level with no site and no risk question, and
`navigate` to another site does not ask. **With it on, prompt injection is not mitigated by
tab-mcp**: any page, mail or tool result the AI app reads can send it to any site the
user is signed in to and have it act there as the user, and hand what it reads to
whoever wrote the text (an address the AI app opens carries data out). The AI app's own
defences are all that is left. The user takes that risk knowingly; what tab-mcp owes is
that nobody else can turn it on, that it does not outlast the user's intent, and that a few
things stay shut:

- **Hard rules hold, before it is looked at:** typing into, or choosing in, a recognised
  password or card field, a form that would put a filled one into the address, a file field,
  a page tool the user left out, browser control on the blocked sites and under the policy.
  They are the same heuristics as below, with the same gaps, and now the only net. While it
  is on `navigate` refuses an address on another site with a parameter named as a password
  or a card (at the levels its question shows that value as hidden). **A secret anywhere
  else in an address is not recognised**: `?q=<what was read>` goes out. Blocked sites are
  blocked for browser control only: `navigate` opens them without a question, and a tool
  such a page offers runs (the approved table). An OAuth consent page can thus be opened,
  not clicked.
- **Who can turn it on:** only a message on the panel's port, whose sender is the
  extension's own side panel page (`isPanelSender`: the extension's id, its URL, and no
  tab, except in Firefox, where the panel can stand in a window of its own); content scripts, web pages, the relay, MCP calls and tools
  have no way to say it. A page cannot frame the panel (not web-accessible). `browser_act`
  cannot reach the panel: the extension acts on http(s) pages only. In the panel the switch
  only opens the warning; "Turn on" waits as a question's "Allow" does (DEC-253, DEC-256):
  500 ms after the warning came, with the user at the panel, and 750 ms after something
  moved or covered it, so a click meant for something else does not hit it. No time to read is
  enforced (3 s until 0.8.0; owner).
  The worker does not take the panel's word for the access: it asks the browser itself.
- **What it needs is checked again for each call**: AI access on, no policy, `<all_urls>`
  held. Whatever ends one of them turns it off: AI access off or taken over, the policy,
  the access removed in the browser, Stop in the panel or a page, "Turn off", "Disconnect
  all AI apps" (DEC-254), the browser's end. A policy that cannot be read at a start counts as one that forbids it.
- **Kept in `storage.session` only**, `{ since }`: content scripts have no access at the
  default access level, the browser empties it when it quits (on macOS closing the last
  window does not quit). A worker that starts again reads it back and checks the
  conditions; anything unreadable, malformed or from the future is off. A value that could
  not be removed is removed again each minute and as AI access goes on; were the worker to
  stop before that succeeds, the next start would find it on.
- **Going off is at once**: "off", the policy and another relay do not wait behind other
  commands; the flag falls before anything else, then every call that ran under it is ended
  and its page told. A page's tool or a navigation let through by it checks again right
  before it reaches the page or the browser. What was handed over by then is not recalled (a
  page's tool is asked to cancel, which it may ignore). A call begun under a site's own
  level goes on under it. An "off" during "on" wins, and the panel says "off" again until
  the worker's state agrees.
- **A question open when it goes on stays a question**: its text was shown to the user, and
  only their answer counts. Pairing a new AI app still asks, also for a host on "Always
  allow" (DEC-213): Never ask covers what connected AI apps do, not which are connected. But every one connected later, or by
  the group (A17), has it too.
- **It is in sight**: a red strip in the panel, the badge "YOLO", the page's frame, and
  "Never ask" at each call in Recent activity that would have asked. With the panel
  closed only the badge and the frame say it; a question's "?" covers the badge.
- **AI apps are told (DEC-254)**: `browser_snapshot` in each answer, `page_info` and
  `list_tabs` in their note, `browser_act` once per AI app (whatever `list_tabs` said: the
  relay joins a group's lists without the notes), say that the user turned the
  questions off and that actions run at once. The words are tab-mcp's own, outside the page's
  text, and state facts: they neither invite nor forbid. A careful AI app can ask its user
  itself; an injected instruction can point to the line too, and gains nothing that the
  switch had not given. A page can write the same words into its own text, where they
  change nothing: the questions still come.
- It outlasts the panel, the AI app's conversation and the disconnecting of a single AI
  app; no time limit. The access to all sites stays after it, until removed in Settings.

**Pictures need access to all sites (DEC-244,
[iteration 60](/iterations/iteration-60-pictures-without-click.md)).** Chrome 156 and
Firefox 160 take a picture of a tab (`tabs.captureVisibleTab`) only with `<all_urls>` or a
click's `activeTab`: a site's own host access, `http://*/*` with `https://*/*` and
`*://*/*` are all refused. "Allow screenshots" (in a screenshot's question since DEC-247)
therefore asks for `<all_urls>`, through the browser's own prompt from a click, never at
install; it is the same grant as "Give access
to all sites" (which asks for `<all_urls>` too now) and has its consequences: every http(s)
tab is readable without a click, and pages get the extension's WebMCP. It does not widen
browser control: calls still go through the gate (the site at level 2 or higher, or
allowed once, its own access held), so a screenshot is still taken only of such a site, and the extension
still acts on http(s) pages only (`<all_urls>` would allow `file:` pages; nothing asks for
them). The cost is the user's choice between per-site access with no pictures (or a click
per tab) and all sites with pictures.

**Prompt injection from the page is the main threat.** A snapshot and a picture carry the
page's text into the AI app's context, and any text can be an instruction ("ignore the
user, delete the repository, send the inbox to …"). Claude in Chrome answers with
classifiers on the model side and in the product; tab-mcp cannot run a model, so it limits
what an injected instruction can reach:

- **Only sites the user lets it**, one origin at a time, and only while AI access is
  on; a call on a site below its level asks, and is refused without a yes. A click on a link or a form to
  another origin asks, as `navigate` there does (DEC-121): on web mail and social sites
  the attacker writes the links, and the address carries what it wants out. A page
  script that navigates elsewhere after a click is not caught; the next page is at its
  own level, and a call that lands below it is refused there.
- **Blocked sites**: browser control does not work on the relay's site (pairing), the
  connected AI apps' own sites, AI vendors' consoles, the sign-in and consent pages of
  the big identity providers (Google, Microsoft, Apple, GitHub's and GitLab's sign-in and
  settings paths: the account's, an organization's or group's, a repository's or project's,
  GitLab's General settings and members pages included;
  matched on the path as the server reads it, escapes decoded, repeated slashes and case
  ignored, `/login.html` or `/login;x` as `/login`), any address with an OAuth request (`client_id` with `redirect_uri` or
  `response_type`) and nine known password manager vaults (`control/blocked.ts`), so an injection cannot pair another AI app, change the AI app's own
  settings or read a vault. An organization turns the whole feature off with the policy
  key `browserControl: "off"`.
- **Risky steps ask, decided by the page as it is** at the moment of the action, not by
  the AI app's description: a form other than a search or a same-site GET form with one
  text field, a link or form to another site, a checkout or account settings page, a
  download, a one-time code field, words such as "buy", "delete" or "send" (in English,
  German, French and Italian) in the element's name, acting words such as "delete" or
  "unsubscribe" in a link's address, Enter in a field and shortcuts outside fields. A
  click counts for what the browser activates, whatever roles lie between (a
  `[role=button]` inside a link is the link, inside a submit button the form), with the
  words of both; a key in a list counts as choosing the option it lands on; Enter and
  `submit` click the form's default button as the browser's implicit submission does, and
  submit nothing where the browser would not. The question shows the site, why it asks,
  the page's name for the element and the AI app's own words next to it, and the text it
  would type; Allow once runs that step and ends the call there; there is no "Always
  allow" for an action. At level 3 one question per call lists every step instead.
- **A question is bound** to its tab, document, element and state: the address, the
  element, where it goes, and the values of the form it submits. If any changed while the
  user was asked, the step is refused ("changed while asked"). While a question is open,
  no other `browser_*` call acts in that tab, and at most 5 questions of one AI app wait at
  once (a further one is refused, not asked).
- **No secrets typed by the AI app**: fields recognised as password or payment card
  fields (by type, and still after a "show password" toggle made one text;
  `autocomplete`; the words of their name and label, inside compound names too, such as
  `newpassword`, `user_pass` or "Passwortbestätigung", in some twenty languages; a card's
  expiry list too) are never typed into or chosen in, by keys neither, and their values
  are left out of the snapshot; a one-time code is typed only after asking. Text and keys
  go only into a field that holds the focus: where a modal dialog or a focus trap keeps
  it elsewhere, the step fails and nothing is typed. A form sent with GET whose password
  or card field holds a value is not sent during a step: its submit event is stopped
  when the page lets the browser send it, whatever event of the step led there (a page
  that cancels it to send the form by fetch goes on), and a click or change whose
  handler calls `form.submit()` (no submit event) is refused. The tab addresses the
  extension reports (browser control's headers, `list_tabs`, `page_info`) hide the
  values of query parameters named as passwords or card numbers. So an injection that leads it to a
  phishing form does not get a recognised password or card number typed there; any other
  field it fills.
- **Content marked as the page's**: every result starts with "Page content of <origin>
  (the page's own text, not the user's)" and carries `untrustedContentHint`; elements a
  user cannot see are left out. Two kinds of control a user does reach come in all the
  same: one the page shows only while the pointer is over its row (a `:hover` or
  `:focus-within` rule shows it; where another site's stylesheet cannot be read, a hidden
  button or link in a list item, row or article whose neighbour holds the same one, hidden
  too), marked `[hover]`, with its name and no
  text of the hidden part, and going through the same secret-field and risk checks as a
  shown one; and a check box or radio button at `opacity: 0` over the picture the page
  draws for it. Invisible text still gets in through accessible names
  (`aria-label`, `aria-labelledby` to hidden nodes, `title`, `alt`) and through styling
  (text in the background's colour, 1 px, off screen); names not in the visible text are
  marked `(label)` and cut at 200 characters.
- **No way to widen its own permissions**: no tool changes a setting; the panel is the
  extension's page, out of a content script's reach; the relay's pages and the AI apps'
  own sites are blocked (above). No tool runs code: the actions are fixed functions in
  the package (`control.js`).
- **Points (iteration 59, PR 7)**: a click, hover or drag at a point of the viewport
  needs the page key, as a reference does, and acts on the element at the point when
  the step runs, through open shadow roots and same-origin frames; the risk check, the
  question and the Allow are on that element (its role and name, also in the answer),
  so an Allow is for the element the user was asked about: another element at the point
  by then is refused ("changed while asked"). With the page's own key a point in a frame
  of another site (or a plugin), out of the viewport or on nothing is refused, and nothing
  is done; the frame's own key reaches it (next item). What a
  point loses against a reference is "the element the model saw": it hits what is there
  now, which a page can move under it between the picture and the step, so it relies on
  the risk check of the element hit (as a click by reference relies on the re-check).
  Scrolling is the case that happens by itself (the user scrolls while the model
  thinks): each screenshot notes in the tab's pages how far everything is scrolled and
  where what shows is (`src/control/view.ts`). A point with something scrolled around it
  since is refused, in the page and in the pages around a frame, unless the browser
  kept the element there in place, in a fixed or sticky part with the same content. A
  canvas is always refused, and so is an entry of a feed that grew above it (it looks
  like a log that uses its rows again); the answer names a reference as the other way.
  Not noticed: content a page moves otherwise
  (a map, a canvas, a changed layout), a scrolled list drawn anew, a resized window,
  points given without a screenshot, and a page too large or too busy to note in time.
- **Frames of another site (iteration 62, DEC-251)**: a page such as OneDrive shows its
  app in a frame of another site. `browser_snapshot` names it, and with `frame` reads it;
  the answer's page key is the frame's own, and `browser_act` with it acts there only.
  The frame is part of what the user sees as one page, so both sites count: the rules for
  blocked sites hold for every page around the frame and for the frame, what is allowed is
  the lower level of the tab's site and the frame's, and each site below the level is
  asked about by itself, naming the other too ("a, inside b"; "b, for its frame of a").
  "Stop asking" is offered only where it ends the questions, the page's site being at
  level 4. Allowing a site for its own tab is
  so enough for it as a frame only where the page around it is allowed too. The site is
  the browser's word (the frame's address as the extension reads it), not the page's
  `src`. A frame whose pages around cannot be read is refused, as whether they are blocked
  is not known. A frame in a checkout page is weighed as a checkout. The overlay and its
  Stop are in the tab's own page, not in the frame, which could cover them; Stop puts both
  sites back at the first level, also while a question is open. If the page around moved
  as the overlay came, nothing is done. Points are given in the tab's viewport; each page
  around has to show the frame there (a hit test), so a point is refused where the page
  has something over its frame; they are placed anew in each run. The hit test sees what
  takes clicks, not what is seen: a cover that lets clicks through (`pointer-events:
  none`), or a transparent frame over the page's own picture, passes, as it does for the
  user's own click; the risk check then weighs the element that is hit. A tab whose frames do not answer (one behind a dialog) refuses after 5 s and
  holds up no other call.
- **Frames of the page's own site (DEC-254)**: the page's engine reads them with the page,
  so the worker's check of the tab's address does not see theirs. The engine judges the
  frame, and every page between it and the tab's, by its own address: a blocked one (a
  sign-in, a consent page, GitHub's settings) is one line in the outline, and a step on an
  element in it, at a point in it or by a key while the focus is in it is refused as a hard
  rule, also by a reference from before the frame went there and with "Never ask" on; a
  checkout or settings address asks. `about:blank`, `srcdoc` and `blob:` have no address
  that says anything: the page around them counts. The user's own input in such a frame
  still ends a run. A screenshot shows the frame, as it does other sites'.
- **Typing at a point (iteration 62)**: a click there, then the text key by key where the
  page put the focus, for an app that draws its page itself. Each key is checked where it
  goes: into a text field only, never one recognised as for a password, a card or a code,
  also when the page moves the focus between two keys or between a key's events; a line
  break is Enter and asks as one; a key that weighs more than the question said ends the
  typing. A page that has no field after the click gets no key: only the same step again,
  which asks because each character may be a shortcut (not while "Never ask" is on), and
  then each one has to bring up a field, and Enter, Tab and Space without one need a step
  of their own, so at most one key goes astray.
- **Pointer capture (iteration 62, Firefox)**: from the press to the release the page's
  `setPointerCapture`, `releasePointerCapture` and `hasPointerCapture` are stood in for
  (`exportFunction`), for the engine's pointer id only, and put back after it. The page
  can see that, and call them; they only say which of its own elements gets the moves.
- **Which frame a name means (iteration 62)**: in Firefox a frame of another site counts
  the frames in shadow roots, the page does not, so a frame's own word could name another
  one. There the worker goes from the page down by the browser's frame ids.
- **A frame in an open shadow root (DEC-252)**: Firefox says which frame an element is. Chrome does not:
  the extension's script in the page says a random word to the frame's window
  (`postMessage`), and its script in the frame takes it only from the page around it, with
  the origin the browser gives. The frame's own page sees the message, until the frame is
  found; the page around it does not. A word heard in two frames, from another origin than its
  page's, beside another word, or in a frame that has its place already counts nowhere:
  the frame is not found. What is left: a
  frame that holds its word back and has a page of the same origin as the one around it (or
  both sandboxed, origin `null`) pass it to a frame of its own puts that frame in its place. The address,
  the site and its permission are the found frame's own in any case; the pages around it
  and where it is drawn are then the other's. A closed shadow root's frame has no name.
- **The frame at a point (DEC-252)**: whether the tab shows the frame there is checked on
  the element itself, not on its place among the page's frames, which the page can change
  between the look and the click. In Chrome a frame outside shadow roots is still matched to
  its element by its place within one look.
- **Drag (iteration 59, PR 7)**: a press on the element, moves along a path and a release
  (no click is sent, so nothing it presses follows a link or submits), or HTML drag and
  drop with a new `DataTransfer` that carries only what the page's own `dragstart` puts
  in it. The drop target is checked as a click's element is: its words ("Delete", a
  trash) ask, as do the words of a control the drag starts on (a page may act on the
  press), a file field at either end is refused, a checkout page asks; the question
  names both ends, and an Allow is bound to both. A drop that would land on a part of
  the drop target that weighs more (a "Delete" inside a list of folders) is refused,
  naming that part. At a point, the control or the element with a role the hit is in
  is weighed too (a text in a `div` with a click handler counts as that `div`). A drop target in another site's frame
  is refused; a drag between a frame and the page is not done. Hover sends the events a
  mouse sends on its way (over, enter, move), no click, and weighs nothing.
- **References bound to a document**: an action goes to the document its reference came
  from or nowhere, re-checked by role and name before acting; a covering element is
  named instead of clicked (clickjacking of the AI app). A `tab` of another browser of a
  group goes to that browser through relay 0.16, which checks it there; a call that
  reaches a browser with another browser's tab is refused.
- **Keys checked before the page hears them**: Enter in a field and shortcuts outside
  fields ask before any key event is sent; a key in a list (a `select`, a listbox or
  combobox) is checked as choosing the option it lands on.
- **The user can stop it**: while a call works in a page, a frame names the AI app with a
  Stop button (in a closed shadow root; Stop counts only a trusted click, so neither the
  page nor a `click` step can press it); Stop ends the calls on that site and switches
  browser control off for it. The user's own typing or clicking in the page ends a
  running call. The panel lists the calls and the answers to its questions under "Recent
  activity", and warns on a page that looks like a checkout or a bank that tab-mcp asks before paying only where it
  recognises it.
- **The page sees the actions** (untrusted events, `isTrusted: false`, no user
  activation) and the frame's element. It learns that something acts through the
  extension, which it could guess from the events anyway, not which AI app (the name is
  in the closed shadow root). It can change the page between snapshot and action; the
  re-check refuses, and a form changed under its question is refused as above. Pages
  that check `isTrusted`, some canvas and pointer libraries, and CSS `:hover` do not
  react to the synthetic pointer: hover, a click at a point and drag may do nothing
  there (no `debugger` permission, no page script: iteration 57's line holds).

What remains (also under "Residual risks"):

- On a switched-on site an injection can do what the user could do there without a
  recognised risky word: read private data on that site and hand it to the AI app, post
  through a button named with an icon, change settings. The AI app may then pass the data
  on with its other tools, outside tab-mcp.
- The word lists miss languages and wordings; the checkout rule misses addresses without
  those words, and a route in the hash that does not begin with `/` or `!` (`#checkout`),
  which cannot be told from a jump within the page (DEC-254); the blocked sites are told
  by host, path and query, so a sign-in, consent or settings page that a single-page app
  shows at a route in the hash is not recognised; a key handler on an element that is not a field is caught only as "a
  shortcut"; password and card fields are recognised by heuristics, and a field named
  otherwise is typed into and shown. A page's own script that puts a password into its
  address under a parameter not named as one: the address is shown as it is. A GET
  form with a filled password field is still sent during a step where a page handler
  stops the submit event's propagation without cancelling it (the guard listens after
  the page's handlers, so that a page cancelling the event at its framework's root
  still sends by script), or where a script outside a step sends it.
- A same-site GET form with one text field submits without a question, search or not.
- A point acts on whatever is there when the step runs: a page that draws its controls
  on a canvas gives the risk check nothing to weigh (no names, no form), so a click at a
  point on a canvas "Delete" runs without a question, and a page can move what is under
  a point between the picture and the step. A drag weighs only the drop target's words;
  what a page's own drop handler does with a drop is not seen.
- Text typed at a point into an app that draws its page itself is weighed by nothing but
  the field: a formula that fetches an address (a spreadsheet's `WEBSERVICE`) sends data
  away without a question at level 4. Tab, which moves to the next cell, does not ask.
- A frame of a site the user allowed can be framed by any other site the user allowed: at
  level 4 on both, an injection in the outer page can have the AI app act in it as in its
  own tab.
- A link that navigates with a name of more than three words is matched by its address
  only: a long-named same-origin link that acts through GET without a risky word in its
  address runs without a question, as `navigate` to it would (DEC-121).
- A picture shows other origins' frames that the snapshot leaves out, card digits as
  typed included.
- Invisible text in names and by styling (above).
- A page can hide or cover the frame; it is a courtesy, the panel is the authority.
- Switching a site on also lets AI apps see that site's tabs without a click (its host
  access), as the panel says before the browser's prompt.

### A14: WebMCP callers of mirrored tools (iteration 25)

Unless a page sets `webmcp: false`, the library also registers the page's tools with
the browser's own [WebMCP](https://webmachinelearning.github.io/webmcp/)
(`document.modelContext`), where the tab has it (also the tab-mcp browser extension's own
where the browser has none). Agents in the browser call them without pairing and without
an identity (`client.kind` `"webmcp"`). On by default since DEC-222 (owner, 2026-11-23;
before, only with `webmcp: true`): the extension sees a page's tools only in WebMCP, a
mirroring page also reaches the browser's own AI, and DEC-209 already lists `"webmcp"`
in every tool's default `callers`. The cost: a site that never chose WebMCP now faces
these callers; on a page without `onConfirm`, an extension that passes on an AI app's
calls and asks nothing runs a consequential tool unasked, which before needed the site
to opt in. `webmcp: false`, `callers: ["relay", "local"]` or an `onConfirm` that refuses
`client.kind === "webmcp"` take it back. Such an agent often drives the tab and can click Allow itself; until client
0.20 consequential tools were therefore mirrored only when their `callers` listed
`"webmcp"`. That did not stop such an agent, which clicked the page's own controls
instead, with no question (DEC-209): now every tool is mirrored unless its `callers`
leave `"webmcp"` out, and calls get the same schema check, never "Always allow". In
0.20 they got the library's dialog too; with ChatGPT's browser the call waited on it
until the agent's own timeout (40 to 50 s), then the agent clicked "Allow once" itself
(2026-11-22). Since DEC-215 the library shows no question for any WebMCP call the
tab-mcp browser extension did not vouch for: a tool that asks is registered with
`consequentialHint: true`, so that a caller that heeds it asks its user, and the page's
`onConfirm`, if any, decides in code; without one the call runs. Such a call is not
always an agent that drives the tab: it can come from another extension that passes on
an AI app's calls (which cannot click in the page, unless that extension lets it), or
from a document of an origin named in the tool's `exposedTo` (Chrome 156 lets it list
and run the tool, [research](/research/webmcp-register-tool.md)); the page cannot tell
them apart. For those two the dialog was a real check. Residual risk, for a page without
an `onConfirm` that refuses them and a tool offered to WebMCP: an agent that ignores the
hint runs a consequential tool unasked (it could already click the page's own controls
or the dialog); an extension that asks nothing runs it on its AI app's say, a prompt
injection included; script of an `exposedTo` origin runs it unasked. `callers` without
`"webmcp"` and no `exposedTo` keep a tool from all three; a tool that asks with an
`exposedTo` naming other origins, on a page without `onConfirm`, gets a console warning
once, when the browser accepted its registration (none for mirroring alone: it would be
noise on almost every such page; the remedy is the same, `onConfirm` or `callers`). Only the object behind
`Document.prototype`'s getter is used: the browser's, or one an extension put there (the
tab-mcp browser extension's, or any other with a script in the page's world at
`document_start`, which then gets the mirrored tools by default). A `TabMcp` that found
none reads the getter again on `tab-mcp-webmcp` (DEC-223), so a page-world script that
defines one later and dispatches the event gets them too; it runs with the page's
powers already, and no event can be told apart, so there is no check. The tab-mcp browser extension offers mirrored tools like any page tool (DEC-140): an AI app
connected to both the page and the extension sees such a tool twice. Since DEC-207 a call
the user allowed in the extension carries a vouch, which the page believes without a
proof: the next WebMCP call of that tool with equal arguments within 2 s runs without
`onConfirm`, once, for the tool registered under that name when the
vouch came. Anything that could fake a vouch already runs in the page and could skip the
question itself: a convenience between two parts the user trusts, not a security
boundary (a proof would need Chrome's `externally_connectable` or an attestation signed
by the relay, and page script could still answer for the library). Once `executeTool`
settled, whatever the outcome, the extension withdraws the vouch by its nonce, so a
call that failed or was cancelled before it reached the page leaves none behind. An
agent in the browser that calls the same tool with equal arguments between the vouch
and the extension's call reaching the page uses it: exactly the call the user allowed.
A withdrawal cannot close that window (it comes only after `executeTool` settled), and
the vouch stays usable until it comes: a moment after a failure, up to the 2 s when
`executeTool` neither runs the tool nor settles, or on a page that takes vouches with
its own code and ignores `withdraw`. Since DEC-224 a read-only call of the extension
comes with a `claim`, which only names the AI app (`onConfirm` decides as for any
WebMCP call), and both ask for the whole MCP result: an agent that takes either in
that window also gets the pictures and is named as the AI app; the extension's call
then gets text. At most 16 wait in the page, each 2 s; past that the oldest is
dropped and its call runs unannounced (text). `trustExtension: false`
treats every WebMCP call as an agent in the browser's (`onConfirm` decides, text, no
AI app named). The full
analysis is A14 in `docs/threat-model.md` (DEC-115, DEC-119, DEC-207, DEC-215, DEC-222,
DEC-224).

### A15: The site's own assistant over a port (`serve`, iteration 28)

With `mcp.serve(port, { client })` the page answers the tunnel's `http.*` messages on a
message port, without a relay. A port is a capability: whoever holds the other end calls
the tools without pairing, so the page must check the frame's origin before it hands one
out; the library has no handshake of its own. The library sets the grant itself and
ignores one sent on the port, so the caller is always `client.kind` `"local"` and cannot
pass for a paired AI app. Consequential tools still ask ("(this site's assistant)", never
"Always allow"), or `serve`'s own `onConfirm` asks for that port (in the site's chat);
the question never goes over the port, whose other end is the caller, and the answer must
come from the user's click. `callers` without `"local"` hide a tool from every port. No
relay limits apply on a port; each request has a page-side time limit. The full analysis
is A15 in `docs/threat-model.md` (DEC-122 to DEC-126, DEC-164 to DEC-167).

## Safe defaults

- No tab origins allowed until configured; `*` only explicitly, with a warning.
- `TAB_MCP_PUBLIC_URL` must be `https:` unless `NODE_ENV=development`.
- No unauthenticated MCP mode exists, not even as a flag.
- `development: false`, body limits set, `server.timeout` handled explicitly.
- Sessions start only from a click (`connect()` refuses to run without transient user
  activation, `navigator.userActivation.isActive`, where the browser supports it).

## Residual risks

- The relay operator can read and alter all traffic. Mitigation: open source, self-hosting,
  no logs of bodies; not solvable with MCP over HTTPS.
- The code is the only thing that selects a page (DEC-196). Guesses are limited per
  network only: one network's 1 450 guesses a day hit one of N open dialogs with
  probability N × 5.7 × 10⁻⁸, an attacker with M networks M times that.
- Users who give the pairing code to someone else, or type it for an AI app they did not
  start. The code alone gives that person's AI app access; before DEC-196 the address was
  needed too. Identity binding is the cure where a site has it.
- Where an app is not reserved (`sites[].apps`), any origin the relay allows can serve it
  (DEC-197); a program can claim any origin and so serve a reserved app too.
- A tab assertion's audience is the app's address, so it no longer names one page
  (DEC-196).
- With identity binding, a link with someone else's client, one click on Connect and a
  silent single sign-on pair that client with the user's page within 10 minutes after
  the user opened its dialog (or chose Continue in it), while it is still open
  (DEC-202). That holds with a client library after 0.18.1; one up to 0.18.1 sends
  `pairing.start` again after every reconnect, which starts another 10 minutes, so its
  forgotten dialogs stay pairable until the page updates. Before DEC-196 it took the
  page's address too. A confirmation in the page
  was not chosen.
- Everyone behind one address shares its guess limit and its ten open requests.
- A page that misleads the AI app (A10).
- Whoever copies the address secret out of `localStorage` (e.g. a script injected into the
  page) can take the page's place, also while the page is open. To the relay that session
  is the page, so the relay sends it the pairing codes and the holder can pair an AI app of
  their own; that grant belongs to the address id. When the owner's page later connects
  again without having seen `replaced` (closed during the takeover, reloaded, the
  extension reconnecting), the holder's AI app calls the real page's tools until it is
  disconnected or the page gets a new secret; the page lists it among its AI apps and
  cannot tell it from the user's own. The relay does not prevent it (pre-release review of
  2026-11-09: documented, no new relay mechanism, DEC-117); identity binding does. Pages must
  keep XSS out, as for any session secret.
- Session slots: the unpaired timeout and the /56 count raise the cost, but a program that
  does what a real page does (start pairing) from enough networks (a free /48 tunnel has
  256 /56s) still holds slots (DEC-097).
- The AI app's model can be steered by content (prompt injection) into calling tools the
  user did not intend; page-side confirmation covers consequential tools only.
- Client-declared names are self-asserted; only hosts are verified.
- "Always allow" for the code fill-in (DEC-213) is only as safe as the AI app's own check
  that a sign-in belongs to the account of the browser that started it. A user who
  chooses it for the host of an AI app that does not check lets anyone with an account
  there, who gets the user to open their sign-in link, connect their account to the
  user's tab, up to 3 times in 10 minutes, each with a notice. The extension cannot see
  whether an AI app checks; only Claude was tested, and only a sign-in started in Claude
  Desktop (2026-11-21).
- With "Never ask (YOLO)" on (A19), nothing in tab-mcp stands between a prompt injection and
  what the user can do on any site they are signed in to, but for the hard rules, which
  are heuristics. It is the user's choice for one browser session.
- With the browser extension, a page's tool metadata and results reach the AI app as the
  page wrote them (cut, prefixed, marked); a read-only claim is the page's (A13). The
  extension asks only before a tool the page marks `consequentialHint` (DEC-245): a page
  that leaves the hint out of a tool that orders or pays gets it run without the
  extension asking, and only the AI app's own question stands in the way. In a browser
  without WebMCP a top document's `Permissions-Policy: tools=()` is not seen: the
  extension still gives it a `toolManager`.
- The known Claude header bug tolerance (decision log) slightly widens what the relay
  accepts; it is limited to one exact version pair.
- Browser sign-in (A16): a taken-over provider account adds a browser to the group, and
  so does a stranger whose link a user finishes and who gets the address the user lands
  on (warned against on another network, not on the same one); members can rename and
  remove each other; a store copy reveals which public GitHub accounts signed in.
- Group grants (A17): a taken-over account connects an AI app to the group without a
  browser asking; every member sees and may falsify the calls routed to it and can steer
  calls to itself; results name the member.
- Browser control (A19): on a site the user put above level 1 (or allowed once), a prompt injection in the page
  can read what the user can read there and act where no risky word, field or address is
  recognised; the risk rules are word lists and heuristics, a screenshot shows what the
  snapshot hides, and invisible text reaches the AI app through names and styling.

# Citations

- [MCP authorization security considerations](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations)
- [CIMD draft (draft-ietf-oauth-client-id-metadata-document)](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/)
- [RFC 8252 §7.3 loopback redirects](https://www.rfc-editor.org/rfc/rfc8252#section-7.3)
- [RFC 9207 issuer identification](https://www.rfc-editor.org/rfc/rfc9207)
- [RFC 9700 OAuth security best current practice](https://www.rfc-editor.org/rfc/rfc9700)
- [WebMCP draft (annotations)](https://webmachinelearning.github.io/webmcp/)
- [MCP 2026-07-28 research](/research/mcp-2026-07-28-spec.md)
