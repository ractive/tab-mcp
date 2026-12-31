---
type: decision-log
title: "Decision log"
description: Decisions for tab-mcp with their reasons, newest last. Owner decisions are marked as such and are not reopened.
tags:
  - decisions
timestamp: 2026-11-10T14:30:00+01:00
---

# Decision log

Owner decisions (DEC-001 to DEC-012) were made with the owner on 2026-10-19 before the
research. DEC-013 to DEC-026 follow from the research and can be challenged. DEC-027 to
DEC-038 are the owner's answers to the open questions (2026-10-19, evening) and are not
reopened; DEC-039 onwards follow from them. An entry that a later one replaces carries a
"Superseded by" note; the later entry is the one that holds.

## DEC-001: Page tools over a public relay (owner)

A page offers functions as MCP tools; the browser library opens an outgoing WebSocket to a
relay and receives a public Streamable HTTP address; AI apps call tools through the relay.
No install on the user's computer.

## DEC-002: MCP logic in the tab, the relay is a dumb pipe (owner)

The relay knows nothing about tools; tool lists and calls are answered in the tab.

## DEC-003: Packages and names (owner)

`packages/tab-mcp` = relay, npm `@ractive-ch/tab-mcp`, Docker Hub `ractive/tab-mcp`
(amd64 + arm64); `packages/tab-mcp-client` = browser library, npm
`@ractive-ch/tab-mcp-client`; `examples/calculator` = minimal example. saturnus is the first
real user, integrated in a separate later project.

## DEC-004: Stack (owner)

Bun 1.4.3, TypeScript 7.0.2 (`bun check`), Biome 2.5.15; latest versions pinned exactly;
Bun built-ins before packages; no Node-only packages where Bun has a built-in.
The versions are those of 2026-10-19; the current pins are in `package.json`, the
workflows and the Dockerfile, which the dependency updates move together.

## DEC-005: Only MCP 2026-07-28 (owner)

Stateless revision only; no `initialize`, no sessions, no legacy support. Confirmed not to
lock out Claude or ChatGPT ([research](/research/ai-app-support.md)); it does lock out
VS Code/Copilot, Gemini CLI and default Codex today.

## DEC-006: OAuth 2.1 with CIMD only, relay is the authorization server (owner)

RFC 9728, RFC 8414, authorization code + PKCE S256, client registration only through Client
ID Metadata Documents, no dynamic client registration. Locks out Cursor (no CIMD yet).

## DEC-007: Consent with code comparison in the tab (owner)

`/authorize` and the tab show the same code; the user approves in the tab; the token is
bound to that tab session.

**Superseded by DEC-028** (the code is typed at `/authorize`, not compared) **and DEC-029**
(tokens are bound to the stable address, not to the tab session).

## DEC-008: Tokens are opaque, in memory, and die with the session (owner)

Random strings; end on tab close/disconnect, timeout or revoke.

**Superseded by DEC-029** (short access token plus rotating refresh token, bound to the
address) **and DEC-030** (stored as hashes in a `TokenStore`, SQLite by default).

## DEC-009: Safe defaults (owner)

Sessions start only by a user click; tab origins from an allow-list; limits on sessions per
IP, message size, idle and request time; logs never contain tool arguments or results; a
Disconnect in the page revokes.

## DEC-010: WebMCP-shaped registration and annotations (owner)

`registerTool(tool, { signal })` with name, description, inputSchema, execute, annotations;
aborting the signal unregisters. Consequential tools confirm in the page.

## DEC-011: Distribution (owner)

MIT + AI_NOTICE; npm with trusted publishing and provenance (first version uploaded by the
owner); Docker Hub with a token secret, possibly ghcr.io; protocol document, SECURITY.md,
threat model, configuration docs, CHANGELOG, compatibility matrix, Renovate or Dependabot,
health endpoint. Hosting on bunny.net Magic Containers is the last iteration.

ghcr.io and Dependabot confirmed in DEC-037.

## DEC-012: Developer skill (owner)

A small Agent Skill (SKILL.md) "add tab-mcp to your web app", packaged like hyalo's
(skill folder, plugin manifests) if cheap; part of the release iteration.

## DEC-013: The tab runs the MCP SDK's `createMcpHandler`; the link tunnels HTTP

The SDK v2 (2.3.1) serves 2026-07-28 only through `createMcpHandler(...).fetch(Request)`; a
hand-wired custom `Transport` stays on the 2025 behaviour (`server/discover` → `-32601`,
no `resultType`). So the tab-side library rebuilds the AI app's HTTP request from a
tunnelled message, calls the handler, and streams the `Response` back. This gives
discover, list, call, header/body validation, argument validation (JSON Schema via
`fromJsonSchema`), `subscriptions/listen`, cache hints and MRTR without our own protocol
code. Cost: about 82 KB gzipped in the page. Rejected: writing the MCP server ourselves
(more code to keep in step with the spec, for ~80 KB); a custom `Transport` (does not
work). Source: [SDK research](/research/mcp-typescript-sdk-v2.md).

**Amended by DEC-035:** the SDK part is loaded only on `connect()`, and iteration 2 first
measures the bundle; if it is mostly unused features and Zod, the tab-side stateless subset
is written by us and the SDK stays a test dependency.

**Replaced for the tab by DEC-049** after the measurement: the tab runs its own subset.

## DEC-014: The relay does not depend on the MCP SDK at runtime

The relay needs: per-address protected-resource metadata, AS metadata, a `WWW-Authenticate`
challenge, a protocol-version pre-check and the bearer check against its own token store —
about 150 lines. The SDK has no authorization server we can use (`server-legacy/auth` is
Express-only, frozen, without CIMD), and its resource-server helpers assume one static
resource URL. Keeping the relay dependency-free keeps the image small and the attack surface
plain. The SDK **client** is a dev dependency for tests.

## DEC-015: The authorization server is ours

Written for Bun: `/authorize`, `/authorize/wait`, `/token`, `/revoke`, CIMD fetching and
validation with SSRF guards, PKCE S256 (`Bun.CryptoHasher`), `iss` (RFC 9207), exact
redirect matching with RFC 8252 loopback port tolerance. AS metadata advertises
`token_endpoint_auth_methods_supported: ["none"]` because claude.ai uses CIMD only then.

**Confirmed by the owner in DEC-031**, with mandatory spec tests, conformance runs and a
security review. `/authorize/wait` is gone with the pairing code (DEC-028).

## DEC-016: No refresh tokens; access token lives as long as the session

A token is worthless after the session ends, so a refresh token adds nothing. `expires_in`
is the remaining session lifetime. Clients must not assume refresh tokens (spec).

**Superseded by DEC-029.**

## DEC-017: Stable addresses through a key kept in the page

Re-adding a connector in claude.ai or ChatGPT every visit would make the tool unusable. The
library keeps a random `addressKey` in `localStorage`; the relay derives the address id by
hashing it and stores nothing. Tokens still end with each session; on the next visit the AI
app gets 401/404, authorizes again, and the user approves in the tab. "New address" rotates
the key. A newer session for the same address replaces the older one. To be confirmed by
the owner ([open questions](/open-questions.md)).

**Superseded by DEC-027** (same idea, owner-confirmed, with the hash spelled out and tokens
that survive sessions).

## DEC-018: Relay checks the protocol version first

Order on the MCP endpoint: known address → `MCP-Protocol-Version` is `2026-07-28` (else 400
/ `-32022` with `supported: ["2026-07-28"]`, which also answers a legacy `initialize`) →
token → limits → forward. The tab's SDK handler does the full header/body validation.

**Superseded by DEC-040** (the order changes because addresses are no longer known to the
relay without a token).

## DEC-019: Tolerate one known Claude header bug

claude-code #93290: Claude Desktop and Claude Code via claude.ai connectors send
`MCP-Protocol-Version: 2025-11-25` with `_meta` protocol version `2026-07-28`, which a strict
server rejects. The relay rewrites the forwarded header to `2026-07-28` in exactly that case
(header `2025-11-25`, body `_meta` `2026-07-28`), counts it in a log line, and drops the
workaround once Claude fixes it. Not legacy support: the request is a 2026-07-28 request.

**Confirmed by the owner in DEC-033.**

## DEC-020: Streamed responses for tool calls, keep-alives from the relay

Bun's idle timer kills held requests (fix: `server.timeout(req, 0)` plus our own timers),
and bunny.net's CDN returns 504 when no response headers arrive within 60 s. The tab answers
`tools/call` with SSE at once (`responseMode: "sse"`), and the relay writes `: keep-alive`
comments every 20 s at event boundaries. Other requests may answer as single JSON.

**Extended by DEC-039:** the relay itself switches a request to SSE when the tab has not
answered within 20 s, so every held request gets keep-alives, whatever the tab does.

## DEC-021: Check every WebSocket send

`ws.send()` returns 0 and drops the message beyond the backpressure limit. The relay sets a
per-socket limit (4 MiB), checks every return value and fails the HTTP request with 503 when
a send is dropped.

## DEC-022: Annotation mapping

**Amended by DEC-214:** in the tab-mcp browser extension, a page tool's
`consequentialHint` becomes its `page_<name>` tool's `destructiveHint` (false when the
page says false), and the extension's own question does not depend on it.

WebMCP → MCP: `readOnlyHint` → `readOnlyHint: true`, `destructiveHint: false`;
`consequentialHint` → `destructiveHint: true` and page confirmation; `untrustedContentHint`
→ `openWorldHint: true`. All original WebMCP hints are also kept in the tool's `_meta`
under `ch.ractive.tab-mcp/annotations` (MCP has no trust annotation yet; SEP-1913 is a
draft). MCP-only hints (`idempotentHint`, `destructiveHint`, `openWorldHint`) may be set
directly and win.

## DEC-023: Tool results from `execute`

WebMCP leaves the mapping to the user agent. tab-mcp: a string → one text block; an object
with a `content` array → passed through as an MCP `CallToolResult`; any other JSON value →
a text block with its JSON plus `structuredContent`; a thrown error → `isError: true` with
the error message. Arguments are validated against `inputSchema` by the SDK before
`execute` runs.

## DEC-024: Declarations with TypeScript 7 `tsc`, publishing via `bun pm pack` + `npm publish`

`.d.ts` from `tsc -p tsconfig.build.json` (`emitDeclarationOnly`, `isolatedDeclarations`);
JavaScript from `bun build --target=browser --packages=external` (npm) and a minified
self-contained ESM file (CDN). `bun publish` cannot do provenance, so CI packs with
`bun pm pack` (rewrites `workspace:*`) and publishes the tarball with npm ≥ 11.5.1 through
OIDC trusted publishing. The relay's npm package ships `dist/` built with
`bun build --target=bun`; its `bin` runs on Bun only.

## DEC-025: Browser-level tests with headless Chrome over CDP, no Playwright

The library and the e2e need a real browser. CI runs headless Chrome driven over the
DevTools protocol with Bun's built-in `WebSocket` (a small helper, as saturnus does);
locally Firefox via `ff-rdp` for manual checks (Firefox needs `parsedBody`, see
DEC-013). Unit tests of the library run in Bun (which has `WebSocket`, `Request`,
`Response`).

## DEC-026: Docker image on `oven/bun:1.4.3-distroless`, Docker Hub and ghcr.io

Multi-arch amd64 + arm64 with provenance and SBOM attestations, pushed to Docker Hub
(`DOCKERHUB_TOKEN`) and ghcr.io (`GITHUB_TOKEN`) from one build. bunny.net pulls amd64.
Credentials: [release credentials](/operations/release-secrets.md).

## DEC-027: Stable address from a secret kept in the page (owner)

**Amended by DEC-196:** the secret and the address id stay as what a tab is, but the
address is `https://<relay>/s/<app>/mcp` and no longer contains the id.

The page keeps a random secret (32 bytes, base64url, 43 characters) in `localStorage`. The
address id is `base32(sha256(secret))`: SHA-256 over the secret's UTF-8 text, RFC 4648
base32, lower case, no padding (52 characters); the address is
`https://<relay>/a/<id>/mcp`. The tab sends the secret in `hello` over TLS on every
connect; the relay hashes it, so possession of the secret proves ownership of the address
and the relay stores nothing for that. The address does not reveal the secret. "New
address" in the page creates a new secret. Several tabs with the same secret: the newest
session wins, the older tab gets `bye` with reason `replaced` and close code 4005. Without
`localStorage` the library makes a secret that lives as long as the page. Supersedes
DEC-017.

## DEC-028: Pairing like a TV sign-in (owner)

**Amended by DEC-196:** the code has 8 letters and alone finds the page; no attempts per
code; the pairing page names the app, not the page's origin.

Replaces the code comparison (DEC-007). When the user clicks "Connect your AI tool", the tab
shows the MCP address to paste into the AI app and "When asked, enter the code 123456".
The relay's `/authorize` page asks for that code and names the connecting AI app (from its
verified Client ID Metadata Document) and the page's origin (the `Origin` of the tab's
WebSocket): "You're connecting Claude (claude.ai) to tools from `https://ractive.ch`"
(extended with the page's app name by DEC-045). The
code has 6 digits, is single-use, valid 2 minutes, and allows at most 5 attempts; while the
dialog is open the tab shows a fresh code automatically (after expiry, use or 5 failed
attempts). The relay makes the codes and sends them to the tab; the tab asks for them only
while the dialog is open. After success the tab shows "<client> connected" with a
Disconnect button. Someone who knows the address but cannot see the tab cannot pair.

## DEC-029: Access token plus rotating refresh token, bound to the address (owner)

Access tokens live 1 hour. Refresh tokens live 30 days; every refresh issues a new refresh
token (valid 30 days from then) and invalidates the old one; presenting an already used
refresh token revokes the whole grant (RFC 9700 reuse detection). Grants and tokens are
bound to the stable address (DEC-027), not to one WebSocket, so a connection survives page
reloads and relay restarts. While the tab is offline, MCP calls with a valid token fail with
a clear "the page is not open" error (HTTP 503, JSON-RPC error). Disconnect in the tab
revokes the grant at once. Tokens are stored only as SHA-256 hashes. Supersedes DEC-008 and
DEC-016.

## DEC-030: `TokenStore` interface with SQLite and memory built in (owner)

Tokens and grants go through a small, documented `TokenStore` interface with a reusable
conformance test suite that other implementations can run. Built in: `sqlite` via
`bun:sqlite` (the default; path configurable, e.g. `TAB_MCP_SQLITE_PATH=/data/tab-mcp.db`)
and `memory`. The relay binary and Docker image pick by configuration (`TAB_MCP_STORE`);
library users pass their own (`createRelay({ store })`), e.g. Prisma, Redis or libSQL. The
interface is asynchronous so such stores fit. Its exact shape is DEC-041.

## DEC-031: The OAuth authorization server is ours, without an OAuth library (owner)

Confirms DEC-015: bending a general OAuth library to CIMD-only, pairing codes and
address-bound grants gives no benefit. Mandatory: tests that follow the specifications
(RFC 6749, 7636, 8414, 9728, 9207, 7009, 8707, the CIMD draft and the MCP authorization
pages), conformance runs against panva's `oauth4webapi` and the MCP SDK client, and a
separate security review of the OAuth iteration before it merges.

## DEC-032: Tab origins are closed by default (owner)

The relay accepts tab WebSockets only from configured origins; the default list is empty,
which admits nobody. An open relay needs an explicit setting (`TAB_MCP_ALLOWED_ORIGINS=*`)
and logs a warning at start. The owner's hosted relay allows exactly `https://ractive.ch`
(browsers send only the origin, not the path, so a path cannot be allowed). The calculator
example runs against a local relay (`docker run ractive/tab-mcp`), not the hosted one.
Amended by DEC-080: live examples were published on ractive.ch (the calculator, removed again the same day).

## DEC-033: MCP 2026-07-28 only, CIMD only, one Claude header case (owner)

Confirms DEC-005, DEC-006 and DEC-019: only the stateless 2026-07-28 revision, no legacy
path, no dynamic client registration. VS Code/Copilot, Cursor, Gemini CLI and default Codex
are knowingly unsupported until they catch up; the compatibility matrix tracks them. The
relay accepts exactly Claude's mismatched header case (`MCP-Protocol-Version: 2025-11-25`
with a 2026-07-28 body) until Claude fixes it.

## DEC-034: Limits (owner)

300 s per MCP request with keep-alives throughout (DEC-039), 60 min idle (no MCP request)
per tab session, 12 h WebSocket session lifetime, 5 sessions per IP, 1 MiB per message and
request body. All configurable.

## DEC-035: Browser library loads the heavy part on demand (owner)

A small core is loaded eagerly (the `registerTool` registry, events, the pairing state);
the heavy part (MCP handler, connection) is loaded by `connect()` through a dynamic
`import()`, so pages pay nothing until the user connects. At the start of iteration 2,
measure what makes up the SDK's ~82 KB gzipped; if it is mostly unused features and Zod,
write the tab-side stateless subset ourselves (`server/discover`, `tools/list`,
`tools/call`, errors) and keep the SDK client only in tests for conformance. The SDK is
Apache-2.0, which is acceptable; its notice ships with any bundle that contains it. Amends
DEC-013.

## DEC-036: CORS without credentials (owner)

The metadata endpoints, `/token`, `/revoke` and the MCP endpoint answer CORS requests from
any origin without credentials (`Access-Control-Allow-Origin: *`, no cookies), so
browser-based MCP clients work. Configurable off (`TAB_MCP_CORS=off`). Tokens are never
ambient (bearer header only), so a foreign origin gains nothing it could not do from a
server.

## DEC-037: Distribution details (owner)

The image is also published to ghcr.io (confirms DEC-026). Dependency updates with
Dependabot. The Claude Code end-to-end run is local only (it needs a Claude login).

## DEC-038: Connecting your AI to a page means trusting the page (owner)

`SECURITY.md` and the threat model say plainly: connecting an AI app to a page means
trusting that page like any MCP server; a page can describe its tools in misleading ways.
The closed origin list (DEC-032) keeps other sites from using a hosted relay's domain to
look trustworthy.

## DEC-039: The relay starts the event stream itself after 20 s

DEC-034 wants keep-alives throughout a 300 s request, and CDNs drop requests without
response headers after 60 s. If the tab has not started its response within 20 s, the
relay answers the AI app with `200 text/event-stream` itself and writes `: keep-alive`
comments every 20 s. A later complete `http.response` from the tab is sent as one SSE
`message` event (its JSON-RPC body unchanged); a later streamed response continues on the
same stream. Notifications (no JSON-RPC `id`) are never switched. Allowed because every
client must accept `text/event-stream`. The tab's own SSE for `tools/call` (DEC-020) stays.

## DEC-040: Order of checks on the MCP endpoint

With stable, hash-derived addresses the relay cannot tell an unknown address from one whose
tab is offline. Order: method (405) → body size and JSON (413 / 400; the version check
needs the body for `initialize` and the DEC-033 exception) → `MCP-Protocol-Version`
pre-check (400 / `-32022`, `-32020` when the header is missing) → bearer token valid for
this address (401) → tab online (503 "the page is not open") → concurrency limit (429) →
forward. Implemented in iteration 1. No 404
for unknown addresses, so addresses cannot be probed. Supersedes DEC-018.

## DEC-041: Shape of the `TokenStore`

Asynchronous methods over token records (`hash`, `kind` access or refresh, `grantId`,
`addressId`, `clientId`, `clientName`, `scopes`, `issuedAt`, `expiresAt`, `usedAt`):
`put`, `get`, `revoke({ grantId } | { addressId })` (deletes all tokens of a grant or
address), `deleteExpired(now)` as the owner named them, plus `markUsed(hash, now)`, an
atomic "use once" that refresh rotation needs so two concurrent refreshes cannot both
succeed, and `listGrants(addressId, now)`, which lets the tab show the connected apps after
a reload. Times are milliseconds since the epoch. The conformance suite is exported as
`@ractive-ch/tab-mcp/testing` (`tokenStoreConformance(name, factory)`, `bun:test`).

## DEC-042: Pairing is a replaceable method; identity binding planned for 0.2+ (owner)

The step at `/authorize` that proves the browser belongs to the tab's user is a pairing
method behind a small interface in the authorization server. Version 0.1 has one method,
the 6-digit code (DEC-028). Planned for 0.2+: identity binding, where the relay connects an
AI app to a tab only if both are signed in as the same person at the same OpenID Connect
provider ([design](/design/identity-binding.md),
[iteration 7](/iterations/iteration-7-identity-binding.md),
[research needed](/research/identity-binding-research-needed.md)). Building pairing as an
interface in iteration 3 lets that extension fit without rebuilding the OAuth server.

## DEC-043: The hosted relay is infrastructure as code with OpenTofu (owner)

The owner's relay on bunny.net is managed with OpenTofu (preferred to Terraform for an
open-source project) and the official `BunnyWay/bunnynet` provider
(`bunnynet_compute_container_app`, `bunnynet_compute_container_imageregistry`, plus pull
zone and DNS records as needed). The bunny account is shared with other projects: OpenTofu
manages only its own state, every resource name starts with `tab-mcp-`, and shared
resources are never managed (single DNS records, not a shared zone). The bunny API key
lives only in the GitHub Actions secret `BUNNY_API_KEY`, set by the owner with
`gh secret set`, never on a developer machine. `plan` runs on pull requests, `apply` on main
or by manual dispatch. The remote state backend (HCP Terraform free tier, an S3-compatible
bucket, or encrypted state in GitHub) is chosen in
[iteration 6](/iterations/iteration-6-deployment-bunny.md); the state may contain secrets.

**Backend decided in DEC-044** (bunny storage zone over S3, encrypted on the client).

## DEC-044: OpenTofu state in a bunny storage zone, encrypted on the client (owner)

The state backend for DEC-043 is a bunny.net storage zone (e.g. `tab-mcp-tfstate`, region
`de`) through its S3-compatible API. S3 compatibility must be enabled when the zone is
created and cannot be added later; the owner creates the zone. Bunny's S3 API is a
preview/beta and its documentation disagrees on the URL style (path-style; virtual-hosted
per newer pages), so the backend needs a custom endpoint, path-style addressing and the
AWS-specific validations skipped. Whether bunny supports the S3 conditional writes that
OpenTofu's native locking (`use_lockfile`) needs is unknown and is tested with a throwaway
state; the fallback is that only the GitHub workflow runs `apply`, serialised by a workflow
`concurrency` group. OpenTofu's client-side state encryption (passphrase in a GitHub
secret) means the zone holds only ciphertext; this is one more reason for OpenTofu over
Terraform. Secrets, all GitHub Actions secrets set by the owner: `BUNNY_API_KEY`, the
storage zone's S3 access key and secret, `TOFU_STATE_PASSPHRASE`. Settles the backend
question left open in DEC-043.

## DEC-045: One relay serves several sites; configuration per origin (owner)

One hosted relay instance can serve several projects on ractive.ch.

1. **App name.** The tab sends an app name when connecting (e.g. `saturnus`, in `hello`).
   The relay's `/authorize` page shows "You're connecting <client> to <app name> on
   <origin>". The name is self-declared by the page and not verified; the origin is.
   Within one's own origin that is acceptable (the threat model says so).
2. **Sites.** Relay configuration becomes per origin, not only per instance: a list of
   sites `{ origin, name?, pairing: "code" | "oidc", limits overrides }` with
   instance-wide defaults. The origin allow-list is the list of configured sites; an empty
   list admits nobody (DEC-032 still holds; `*` stays the explicit open-relay setting).
   A configured `name` takes precedence over the name the page sends.

(2) is built in [iteration 3](/iterations/iteration-3-oauth.md), because the site's
`pairing` choice shapes the pairing-method interface (DEC-042); (1) is sent by the client
from [iteration 2](/iterations/iteration-2-client-library.md) and shown from iteration 3.
A project with stricter requirements (own limits it cannot share, own operator, separate
logs or store) gets its own relay instance instead ([iteration 6](/iterations/iteration-6-deployment-bunny.md)).

## DEC-046: Deployments live outside this repository (owner)

The open-source repository holds no deployment secrets and no owner
infrastructure. The owner's hosted relay for `https://ractive.ch` is deployed
from the private repository `ractive/ractive.ch` (`infra/relay/`, OpenTofu,
state in the bunny storage zone `ractive-ch-terraform-state`), which may later manage
more of ractive.ch on bunny.net. This project's release secrets (Docker Hub;
npm via OIDC) stay here. Supersedes the owner-instance parts of DEC-043 and
DEC-044; iteration 6 becomes generic, secret-free deployment docs and
examples. Reason: one operator's secrets and infrastructure do not belong in a
public, reusable project.

## DEC-047: Escaped errors are logged; rejections keep the relay running

The relay handles errors per tab message and per request (a bad tab response fails only
its request with 502 / `-31007`). As defence in depth, `installCrashLogging` in the
`tab-mcp` binary logs anything that still escapes, never silently: an unhandled promise
rejection is logged (`process.unhandled_rejection`) and the relay keeps running, so one
bad request or tab cannot end every other session; an uncaught exception is logged
(`process.uncaught_exception`) and the process exits with 1, because its state may be
inconsistent; the supervisor restarts it and AI apps keep their tokens (they live in the
store). Only the error's name is logged, since messages can carry request data. From the
review of PR #1.

## DEC-048: A deadline for reading MCP request bodies

Bun 1.4.3's `idleTimeout` does not fire while a handler waits for an unfinished request
body (checked with `arrayBuffer()` and a stream reader), so a client that stalls mid-body
would hold a socket forever. The relay reads bodies with its own deadline
(`TAB_MCP_BODY_TIMEOUT_S`, default 10 s) and answers 408 with `Connection: close`, which
makes Bun close the socket. `server.timeout(req, 0)` (switching Bun's idle timer off) runs
only right before an authenticated request is forwarded. From the review of PR #1.

## DEC-049: The tab runs its own stateless MCP subset; the SDK stays in tests

Measured at the start of iteration 2, as DEC-035 asks (`scripts/measure-sdk.ts` in the
client package repeats it): a browser bundle of `createMcpHandler` + `McpServer` +
`fromJsonSchema` from `@modelcontextprotocol/server` 2.3.1 is 309.5 KiB minified and
81.3 KiB gzipped. By package (minified): the server package 194 KiB (63 %), zod 4 99 KiB
(32 %), `@modelcontextprotocol/core` 16 KiB (5 %, OAuth metadata and error schemas the tab
never uses). Inside the server package: zod schemas for two protocol revisions (the
2025-11-25 legacy set is the larger), the `Protocol` engine, the era-classification ladder,
`McpServer`/`Server`, the web-standard transport and `createMcpHandler`, MRTR, completions,
bearer-auth and OAuth-metadata middleware, and an inlined `@cfworker/json-schema` (22 KiB
minified, 5.9 KiB gzipped). The tab needs `server/discover`, `tools/list`, `tools/call`,
`subscriptions/listen`, the request checks and argument validation: mostly unused features
and zod, the case DEC-035 names.

Decision: the tab-side subset is ours (`packages/tab-mcp-client/src/mcp.ts`), with
`@cfworker/json-schema` 4.1.1 (MIT, the validator the SDK itself uses in browsers) for
arguments. Sizes now: core 3.8 KiB gzipped (with the page), connection chunk 11.5 KiB
gzipped including the validator (on `connect()`), default UI 2.3 KiB gzipped (when a
dialog opens), instead of 81 KiB plus the core. No Apache-2.0 SDK code ships, so no NOTICE.
Conformance: a test sends 36 requests (every rung of the 2026-07-28 check ladder,
discover, list, call, errors, notifications, batches, posted responses, a base64 `Mcp-Name`)
to our handler and to the SDK's `createMcpHandler(…, { legacy: "reject" })` and requires
the same HTTP status, JSON-RPC error code and result shape; the SDK `Client` pinned to
2026-07-28 calls tools end to end through the relay. Re-run both when the SDK or the spec
changes. Kept from the SDK's behaviour: `ttlMs: 0` and `cacheScope: "private"` on
`server/discover` and `tools/list` (the research note's 60 s would leave AI apps without a
listen stream on a stale list), `ping` answered 404 / `-32601` (gone in 2026-07-28), an
unknown tool `-32602` in band, failed argument validation an `isError` result,
`tools/call` always as SSE and the rest as JSON. Tools must not use `x-mcp-header`
(registration refuses it). Replaces the tab half of DEC-013; the relay is unaffected
(DEC-014).

## DEC-050: No reconnect by the library; `connect({ resume: true })` for "Keep AI access on"

The library never reconnects by itself (plan, protocol). `connect()` refuses to run
without transient user activation where the browser tracks it
(`navigator.userActivation`), so a session starts from a click (DEC-009). Whether AI
access survives a reload or a dropped connection is the page's choice: a page that offers
something like "Keep AI access on" (turned on by the user with a click) calls
`connect({ resume: true })` on load or after `disconnected`, which skips the activation
check. The check is a guard against accidental connects, not a security boundary: a page
can always open a WebSocket itself. Events for the page: `statechange`, `connected`,
`disconnected` (with a reason from the bye or close code: `user`, `new_address`,
`replaced`, `expired`, `idle`, `shutdown`, `heartbeat`, `policy`, `too_large`,
`rate_limited`, `closed`, `network`), `replaced`, `error`, `pairingcode`, `grantschange`,
`toolschange`. `disconnect()` and `newAddress()` report `disconnected` at once and ignore
late callbacks of the old connection.

## DEC-051: Registration rules beyond WebMCP

`registerTool` returns a promise, as in the WebMCP draft: it rejects with a `TypeError`
for an invalid tool and an `InvalidStateError` for a duplicate name, and the tool is
registered before it resolves. `inputSchema` must have `"type": "object"` (MCP requires an
object schema; WebMCP does not say), is copied at registration, and may not use
`x-mcp-header` (DEC-049). Registration also refuses what the validator (loaded only on
`connect()`) would throw on later: a `pattern` that is not a regular expression and a
`$ref` that does not resolve inside the schema; should anything still fail outside the
tool, the call answers `-32603`, and a result that is not JSON becomes an `isError` result. Only boolean annotations are kept. `execute(input, { signal,
client })` gets the caller (grant id, client id, verified host, declared name when the
grant is known) besides WebMCP's signal. Several registrations in one task produce one
`notifications/tools/list_changed`.

## DEC-052: The address secret is kept per relay; plain-text relays only on loopback

The secret's storage key is `tab-mcp:secret:<relay origin>` (overridable with
`storageKey`), so a page that talks to two relays never sends one relay's secret to the
other, whose operator could otherwise take over the address there. The library refuses
`http:`/`ws:` relay URLs except for `localhost`, `127.0.0.1` and `[::1]`, because the
secret travels in `hello`. `storage: null` keeps the secret for the page's lifetime;
storage that throws (blocked, quota) falls back to that silently. The secret is read from
storage on every connect, so a rotation in another tab is seen.

## DEC-053: The npm package is built into `dist/` with its own `package.json`

The workspace keeps `exports` pointing at `src/` (tests, the example and type checks run
without a build). `bun run build` in the client package (`scripts/build.ts`) writes the
publishable directory `dist/`: ESM for bundlers with `@cfworker/json-schema` external and
the core, connection and UI as separate chunks; a minified, self-contained CDN build in
`dist/cdn/` (`exports["./cdn"]`); declarations from TypeScript 7 `tsc` with
`isolatedDeclarations` (their `.ts` specifiers rewritten to `.js`); and a generated
`package.json`, LICENSE and AI_NOTICE. Iteration 5 packs and publishes `dist/` (DEC-024).
A test builds it and type-checks a consumer file against the declarations.

## DEC-054: Default confirmation and dialogs

A consequential tool is confirmed after its arguments are validated, so the user is never
asked about a call that would fail. Without `onConfirm` and without a `document` the call
is declined. The default confirmation focuses "Don't allow", names the client by its
declared name and verified host, shows the arguments in full in a scrolling box (hidden
when there are none; if they could not be shown, Allow is not offered), keeps "Allow"
disabled for 750 ms after it opens (`confirmDelayMs`, never below 500 ms) so a click meant
for the page cannot approve, and closes itself when the call is cancelled. `revoke()`
returns `false` while not connected (only the relay can revoke); the connect dialog then
disables its Disconnect buttons and says to connect the page again first. Chunks of
streamed bodies are sized from the relay's `maxMessageBytes` (512 bytes of envelope, 6
bytes per UTF-16 unit at worst); below 896 bytes the library refuses the session. Both dialogs are `<dialog>` elements opened
with `showModal()` (Escape closes them), built with `textContent` only, styled through
CSSOM with `--tab-mcp-*` custom properties (no inline `style` attributes, so a strict CSP
needs no exception). The connect dialog shows `session.appName`, else the page's own
`appName`, until iteration 3 makes the relay send it; its code line stays hidden until the
relay sends a code. Tests pass a happy-dom `document` instead of registering DOM globals,
because the relay's tests share the process; the browser test needs Chrome (required when
`CI` is set, skipped otherwise).

## DEC-055: Release tags per package, dist-tags from the version, one release workflow

Each package is released on its own: a GitHub release with the tag `client-v<version>`
publishes `@ractive-ch/tab-mcp-client`; the relay will use `relay-v<version>` (npm and the
Docker image). The tag must equal the version in the package's `package.json`, and the
GitHub release must be marked as a pre-release exactly when the version is one. The npm
dist-tag comes from the version: `alpha`, `beta` or `rc` for a pre-release named so
(`0.1.0-alpha.0` → `alpha`; other pre-release names are refused), `latest` only for a stable
version. The first version is `0.1.0-alpha.0`. The source `package.json` is `private` so it
cannot be published by mistake; the build writes the published one into `dist/` (DEC-053).

One workflow, `.github/workflows/release.yml`, does the dry run on pull requests, the
bootstrap and the release, so they cannot drift apart (GitHub also only dispatches a
workflow it already knows). A job without an OIDC token builds, tests, packs and checks the
tarball (`scripts/npm-pack.ts`: file list, manifest, exact repository URL, exact dependency
versions), dry-runs the publication and installs the tarball into an empty project; only
the signing job (bootstrap) and the publishing job (environment `release`) get
`id-token: write`, and both use that same tarball. The bootstrap signs it with npm's own
provenance code (`scripts/npm-provenance.mjs`) for the owner's first manual upload; after
that, npm trusted publishing (repository `ractive/tab-mcp`, workflow `release.yml`,
environment `release`) publishes with `npm publish --provenance`. A version that is already
on npm is skipped when the downloaded tarball's own hash matches and fails the job
otherwise; a stable version below the current `latest` is refused. npm is pinned (12.2.0)
because the signing step loads npm's internal modules.

Bootstrap runs only on `main`; bootstrap and publish refuse a commit that is not on `main`.
These checks catch mistakes; the guard against a tag on an unreviewed commit (whose own
workflow file would run) is that only the owner may create release tags (tag ruleset) and
the `release` environment accepts release tags only and needs the owner's approval. The
owner's `verify` before the manual upload accepts only bundles signed by `release.yml` of
`ractive/tab-mcp` on `main` or on the version's tag. `latest` stays on `0.1.0-alpha.0`
(the registry sets it on a package's first publication and never removes it) until the
first stable version; the owner may move it by hand with `npm dist-tag add`. Steps:
[npm publishing](/operations/npm-publishing.md).

## DEC-056: Sites as JSON, allowed origins as shorthand, a floor for message sizes

Sites (DEC-045) are configured with `TAB_MCP_SITES`, a JSON array in the same shape as
`createRelay({ sites })`: `{ origin, name?, pairing?, limits? }`, where `limits` may set
`maxMessageBytes`, `maxConcurrentRequests`, `requestTimeoutMs`, `keepAliveMs`,
`idleTimeoutMs`, `sessionLifetimeMs` and `heartbeatMs` in the units of the
configuration (milliseconds, bytes). Unknown keys are refused at start, so a typo is not
silently ignored. `TAB_MCP_ALLOWED_ORIGINS` stays as the short form for sites without
overrides; an origin may appear in only one of the two. With `*`, configured sites keep
their settings and every other origin gets the instance defaults. `pairing: "oidc"` is
refused at start until identity binding exists (iteration 7), rather than accepted and
then failing at `/authorize`. A JSON variable was chosen over a config file: one more
environment variable fits Docker and bunny.net without a volume, and a file can be added
later. `maxMessageBytes` must be at least 16 KiB, for the instance and every site: MCP
requests need room, and the browser library refuses sessions below 896 bytes (found in
the review of PR #2). The page's `hello.app.name` must be 1-64 characters without
control characters, else the relay closes the session (`bad_message`); the library
refuses such a name in its constructor, so a page cannot trip over it.

## DEC-057: The /authorize form: a pending request, Bun.CSRF and a cookie, no scripts

**Amended by DEC-211:** a page with the code field has one script, the field's own,
inline and allowed by its hash in `script-src`; every other script stays forbidden, and
a page that pairs by sign-in only still has none.

A valid authorization request becomes a pending request kept in memory for 10 minutes;
the form posts only its random id, the pairing fields and a CSRF token. The token is
`Bun.CSRF.generate` bound (`sessionId`) to the pending request and to a random visit id
in a first-party cookie (`__Host-tab-mcp-authorize` on https; `HttpOnly`,
`SameSite=Lax`), so only the browser that opened the page can submit it. Posts with an
`Origin` other than the relay or `Sec-Fetch-Site` other than `same-origin` are refused
as well. This adds little against an attacker typing guesses (the attempt limits do
that) but closes cross-site form posts as a class. The page has no JavaScript:
`default-src 'none'; style-src 'self'` with the stylesheet at `/authorize.css`,
`frame-ancestors 'none'`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`
(not `no-referrer`: with it, Firefox and Chrome send `Origin: null` on the form post, found
in a headless Firefox run), `Cache-Control: no-store`, and `form-action 'self'` plus the client's redirect origin
(Chrome applies `form-action` to the redirect after the post). No
`Cross-Origin-Opener-Policy`: claude.ai opens `/authorize` in a popup and needs the
opener back on its callback page. Errors before the redirect URI is trusted (bad client
id, document or redirect URI) are shown on the page; all later errors go back to the
client with `error`, `state` and `iss`.

## DEC-058: Token endpoint rules

- Scope: the only scope is `tools`. A request without `scope`, or with `tools` among
  other values (e.g. `offline_access`), is granted `tools`, and the token response always
  names the granted scope; a request with none of the known scopes gets `invalid_scope`.
- An authorization code is burnt by its first presentation, even if a check then fails
  (wrong verifier, redirect URI, client), so the verifier cannot be guessed against one
  code. A code presented again revokes the grant made with it (RFC 6749 §4.1.2).
- A refresh token presented a second time revokes the whole grant (DEC-029). That includes
  the loser of two concurrent refreshes with the same token: `markUsed` lets exactly one
  win, and the other counts as reuse. A client that refreshes twice in parallel thus loses
  its connection; the alternative (a grace period) would also let a thief who races the
  victim keep a token.
- A refresh token presented with another `client_id` is refused without revoking (the
  presenter is not the client; the grant stays usable for its owner).
- `/revoke` with either token ends the whole grant: the grant is the connection the page
  lists. A token of another client is refused with `invalid_client` (RFC 7009 §2.1); an
  unknown token gets 200 (§2.2).
- Client authentication is `none` only: a `client_secret`, a client assertion or an
  `Authorization` header gets `invalid_client` (401 with `WWW-Authenticate` for the
  header, RFC 6749 §5.2).
- The rate limit (30 requests, then 1 per second per IP) answers 429 with
  `temporarily_unavailable` and `Retry-After`.

## DEC-059: Client ID Metadata Document details

The `client_id` must be its own canonical URL (`new URL(id).href === id`), which refuses
dot segments, upper-case hosts, an explicit default port and other aliases without
special cases; it needs `https:`, a path, the default port, no credentials or fragment.
IP literals and every address the host resolves to must be public. The document needs
`client_id` equal to the URL, `client_name` and 1-20 `redirect_uris` (absolute, no
fragment, not `javascript:`/`data:`); `token_endpoint_auth_method` absent or `none` (or, since DEC-104, `none` listed in
`token_endpoint_auth_methods_supported`; since DEC-106, `private_key_jwt` with a
`jwks_uri` on its own host); no
`client_secret`; `grant_types` and `response_types`, if present, allow the code flow.
Caching: `max-age` clamped to 5 minutes-24 hours, `no-store`/`no-cache` 5 minutes, no
header 1 hour; at most 1000 documents. Fetches per host: 5, then 1 every 5 s. The name
shown is cleaned (control and bidi characters become spaces, whitespace collapsed, at
most 64 characters). The test-only switch that lets the fetcher reach a local HTTPS
fixture (loopback hosts, any port, `http:`, an extra CA) is reachable only through
`createTestRelay`, which the package does not export (its `exports` map blocks deep
imports), refuses to run without `development: true` and logs `relay.test_hooks`; no
environment variable or `createRelay` option turns it on.

## DEC-060: Pairing attempt limits and code behaviour

Besides the 5 attempts per code (DEC-028), pairing attempts are limited per address (10,
then 1 every 30 s) and per IP (20, then 1 every 10 s); page loads per IP (30, then 1
every 2 s). With an attacker who can keep the dialog's codes coming, the per-address
limit bounds the chance of a guessed code to about 2 880 guesses a day out of a million
codes (0.3 % a day while the dialog stays open). Input that is not 6 digits (spaces and a
dash are allowed) is answered without counting an attempt. A code typed after it expired
gets "That code has expired" (it counts as an attempt on the new code). A second
`pairing.start` while codes are on repeats the current code instead of replacing it, so
two dialogs show the same code. Codes are compared in constant time and never logged.
Codes come only while the tab has sent `pairing.start`; `/authorize` explains that the
code is shown in the page's "Connect your AI tool" dialog.

**Limits replaced by DEC-061** (security review of PR #4: the per-address limit was
charged for every post, so anyone who knew an address could lock its owner out).

## DEC-061: Only real guesses count; per-IP limits by /64; open requests capped

From the security review of PR #4. Replaces the limits of DEC-060.

- A pairing method is given an `admit()` callback and calls it right before judging an
  answer that could be right: for the code method, a well-formed 6-digit code while a code
  is active. Malformed input, an empty field, junk and a closed dialog are answered
  without charging anything. `admit()` charges two buckets: per address and network (10
  guesses, then 1 a minute) and per address overall (30, then 1 every 30 s). One network
  can therefore never use up an address's allowance alone; the overall bucket keeps the
  brute-force bound (about 2 880 guesses a day per address against a million codes, and
  only while the page's dialog is open). An attacker with many networks can still exhaust
  the overall bucket and keep the owner waiting; the page then says so and points to
  "New address" in the page, which the attacker does not learn. Availability against a
  distributed attacker is traded for the brute-force bound on purpose.
- Every per-IP limit (tab sessions, `/authorize` page loads and posts, guesses, `/token`,
  `/revoke`) counts an IPv4 address as is (/32: many users already share one behind NAT
  or CGNAT, a /24 would group strangers) and an IPv6 address by its /64, which one
  subscriber usually gets whole.
- No pending authorization is kept for an address without a connected tab: the "Open
  the page first" page reloads the same request (Try again) or links back with
  `access_denied` (Cancel). At most 10 pending requests per network and 20 per address
  are open; more are refused with 429 instead of evicting others' requests. Requests all
  live 10 minutes, so the map's insertion order is expiry order and sweeps stop at the
  first live one. CIMD fetches are also limited all together (30, then 1 a second), so
  many attacker-owned hosts do not add up.

## DEC-062: A grant ends 90 days after pairing at the latest

From the security review of PR #4: with only the sliding 30 days of DEC-029, a stolen
refresh token that is used once a month never expires. Refreshes still slide by 30 days
as DEC-029 says, but no token outlives `grantCreatedAt + grantLifetimeMs`
(`TAB_MCP_GRANT_LIFETIME_S`, default 90 days); access tokens and `expires_in` are capped
the same way. 90 days rather than the 30 the review suggested: a 30-day absolute end
would turn DEC-029's "valid 30 days from then" into a fixed monthly re-pairing, which
changes an owner decision; 90 days bounds a theft to one quarter while a used connection
asks for the code at most four times a year. The owner can shorten it by configuration.

## DEC-063: Revocation leaves a tombstone; put refuses revoked grants

From the security review of PR #4: with an asynchronous store, a refresh or code
exchange could store new tokens after Disconnect had deleted the grant's tokens. Amends
DEC-041: `revoke(selector, { now, keepUntil })` deletes the tokens and records a tombstone
(for a grant, or for an address with the revocation time); `put` returns `false` and
stores nothing for a record of a tombstoned grant, or of a grant of a tombstoned address
created at or before the revocation. Check and insert are atomic (a SQLite transaction;
synchronous in memory), so whichever runs first, no token survives the revocation. The
relay keeps tombstones for the grant lifetime (DEC-062), the longest any earlier token
could live; `deleteExpired` drops them afterwards. A refused `put` ends the token
request with `invalid_grant`. The conformance suite checks all of this; custom stores
must implement it (`put` now returns a boolean, so they fail to type-check until they do).

## DEC-064: Invalid requests are shown, not redirected

From the security review of PR #4 (RFC 9700 §4.11.2): anyone can publish a client
document with their own redirect URI, so redirecting every invalid request there would
make the relay an open redirector. Amends DEC-057: after the redirect URI is trusted,
an invalid request (wrong response type, missing PKCE, wrong resource or scope, repeated
parameters) shows a relay page that names the client's host and links back with
`error`, `state` and `iss`. Only the user's own Cancel redirects at once
(`access_denied`). No allow-list exception: one rule is easier to reason about.

## DEC-065: Names without invisible characters; the verified host always beside them

From the security review of PR #4. Amends DEC-059: the shown client name drops all format
characters (`Cf`: zero-width, bidi, word joiner, BOM, soft hyphen) and other invisible
characters (Hangul fillers, braille blank), turns controls and line separators into
spaces, and is refused if it contains a web address in parentheses (e.g. "Claude
(claude.ai)", which would read like the verified host). The page's heading and title are
"Connect <name> from <verified host>".

## DEC-066: CIMD fetches are pinned to the vetted address

From the security review of PR #4 (DNS rebinding, threat model A3). Bun's `fetch`
accepts `tls.serverName`, so the relay connects to the address that passed the SSRF
check (IPv4 first) and sends the original `Host` and TLS server name; the certificate is
still checked against the host name. A second DNS answer is never used. All failures
from resolving to parsing (unresolvable, private address, redirect, status, type, size,
time-out, TLS, JSON) show one fixed message, "The AI app's details could not be loaded
from <host>.", with the reason only in the log; validation errors of a fetched (public)
document keep their specific messages.

## DEC-067: Redirect URIs: https, loopback http, reverse-domain native schemes

From the security review of PR #4. A client document's `redirect_uris` must be `https:`;
`http:` only on `localhost`, `127.0.0.1` or `[::1]` (RFC 8252 §7.3); or a private-use
scheme in reverse-domain form such as `com.example.app:/callback` (RFC 8252 §7.1), which
native apps need. One-word custom schemes, `file:`, `blob:`, `data:`, `javascript:`,
plain `http:` on other hosts and URIs with credentials or fragments are refused.

## DEC-068: The relay's npm package is `dist/` with three bundles and its own `package.json`

As DEC-053 for the client: the workspace keeps `bin` and `exports` on `src/`, and
`bun run build` in `packages/tab-mcp` (`scripts/build.ts`) writes the directory to pack.
`bun build --target=bun` makes `main.js` (the `tab-mcp` command, first line
`#!/usr/bin/env bun`), `index.js` and `testing.js`, one self-contained file each without
code splitting: the relay has no runtime dependencies and `bun:*` stays an import, so no
chunks and no hashed file names. Because `dist/` is the package root, the published `bin`
is `./main.js` (the plan's `dist/main.js` seen from the workspace). Declarations come from
`tsc` with `isolatedDeclarations` (a few defaulted parameters and fields got explicit
types for it); `main.d.ts` is dropped. The relay reads only `version` from its
`package.json` (a named JSON import), so the bundles do not carry the whole file. The
source `package.json` is now `private` with version `0.1.0-alpha.0`, the first relay
release (`relay-v0.1.0-alpha.0`, dist-tag `alpha`). There is no package README yet; the
documentation part of iteration 5 adds it and its entry in `scripts/npm-pack.ts`.

## DEC-069: The image is built on the build platform and pushed after npm

The Dockerfile's build stage runs on `$BUILDPLATFORM` (its output is JavaScript), the
runtime stage only copies files, so both architectures build without emulation. Base
images are pinned by tag and digest. The runtime runs as uid/gid 65532 with `/data`
(owned by 65532, a volume) holding the SQLite store; no `HEALTHCHECK` (the plan's choice:
platforms probe `GET /healthz`). Image tags: `X.Y.Z` always; a stable version gets
`latest` only when it is not below npm's `dist-tags.latest`, and `X.Y` only when it is the
highest stable `X.Y.*` on npm (`scripts/image-tags.mjs`, asked after the npm step, also
when that step skipped an identical version), so neither a pre-release nor a re-run of an
old release tag moves them. In `release.yml` the image job builds both architectures, with
provenance `mode=max` and SBOM, into one OCI archive on every pull request and dry run,
loads its amd64 image with `skopeo` (checking its layer diff IDs against the archive) and
runs `scripts/docker-smoke.ts` (health and version, non-root, store in `/data` surviving
a restart, a tab gets a session and its address answers 401 with resource metadata,
foreign origins refused, prompt stop on SIGTERM, and without `NODE_ENV=development` an
`http://` public URL is a configuration error), then uploads the archive with its
image-index digest. The npm publication of the relay waits for that job, and the push
(environment `release`, Docker Hub and ghcr.io) waits for the npm publication, so a
version npm refuses is never pushed as an image. The push does not rebuild: it copies the
archive with `skopeo copy --all --preserve-digests` (both platforms and the attestation
manifests, failing rather than re-encoding) and fails unless every pushed tag's index
digest equals the smoke-tested one, so the published bytes are the tested bytes,
attestations included. No build cache is used: the build takes seconds and a shared cache
could carry pull-request content into a release.

## DEC-070: The token-expiry check fails a monthly run; the release only warns (superseded by DEC-102)

`scripts/token-expiry.ts` reads `DOCKERHUB_TOKEN_EXPIRES` (the day the token stops
working). The monthly workflow `token-expiry.yml` fails when the date is 30 days away or
less, or missing or malformed; a failed scheduled run is GitHub's notification, so no issue
is opened. The release's image job runs the same check in warning mode: it must not block a
release for a token that still works, but fails once the token has expired, with the
renewal link, before the login fails with a less helpful message.

## DEC-071: Dependabot for bun, GitHub Actions and Docker; one Bun version everywhere

Weekly updates, minor and patch grouped per ecosystem, the two `oven/bun` stages grouped.
Exact pins stay exact (Dependabot replaces an exact version with the new exact version;
the `bun` ecosystem takes no `versioning-strategy`). A test (`scripts/docker.test.ts`)
requires the Dockerfile's base images and every Bun version in the workflows to equal
`@types/bun`, so a partial Bun update fails until all places follow.

## DEC-072: Leave alpha: 0.1.0 is the first stable release of both packages

Owner decision (2026-10-20). The release after `0.1.0-alpha.1` is the stable `0.1.0` of
the relay `@ractive-ch/tab-mcp` and the client `@ractive-ch/tab-mcp-client`, not an
`alpha.2`. Both GitHub releases (`relay-v0.1.0`, `client-v0.1.0`) are normal releases, not
pre-releases, so the release workflow publishes with `npm publish --tag latest`: that moves
npm's `latest` off `0.1.0-alpha.0` (the "Known issue: latest" of DEC-055 ends). The relay
image gets `0.1.0` and, because the version is stable and not below npm's `latest`, also
`0.1` and `latest` (DEC-069, `scripts/image-tags.mjs`); later stable versions move them the
same way, pre-releases never do. The docs drop `@alpha` and pin `0.1.0`; a test
(`packages/tab-mcp-client/test/build.test.ts`) fails when a doc or plugin manifest names
any other package version or image tag. Until 1.0, a minor version may still change
settings, the protocol or the API.

## DEC-073: A grant ends 90 days after pairing at the latest

Owner decision (2026-10-21). `TAB_MCP_GRANT_LIFETIME_S` keeps its default of 7776000
(90 days), also on the hosted relay <https://tab-mcp.ractive.ch>: an AI app pairs again at
most every 90 days. Access tokens last 1 hour and refresh tokens 30 days, renewed on each
use; Disconnect in the page ends a grant at any time. Shorter would limit leaked tokens
further at the cost of pairing more often; 90 days is the usual order for OAuth
connectors.

## DEC-074: "The page is not open" is an HTTP 200 answer after a short wait

Iteration 8. Evidence: the owner's test on 2026-10-20 (hosted relay, CDN log, UTC).
claude.ai paired with saturnus on Firefox Android (18:29:01 `/authorize` 303, `/token`
200, four MCP POSTs 200 from UA "Claude-User"). At 18:30:09 a POST got 503
`page_not_open`: the phone had paused the tab when the owner switched apps. From then on
every call came as POST 400 then GET 405 (18:30:09/10, 18:30:11/12, 18:30:27, 18:31:36,
18:31:41, 18:32:08, …), also after the page had reconnected (`/tab` 101 at 18:30:30,
18:31:25, 18:34:40) and in split screen. The version check runs before the token check, so
the 400s are refused `initialize` requests and the 405 is the GET of the old HTTP+SSE
transport: Claude had fallen back to the legacy protocol and never came back.

The spec explains it. A dual-era client detects a server's era by inspecting a failed
request: a 4xx "without a recognized modern error body" means a legacy server, and the
client falls back to `initialize` and possibly to HTTP+SSE; it caches the era and
"re-probes if the cached assumption later fails" (Versioning, Backward Compatibility;
Streamable HTTP, Backward Compatibility). On stdio the probe is `server/discover` and
"any error that is not a recognized modern error" means legacy. `-31001` is not a modern
error code, so an HTTP error with it reads as "legacy server". Headless Claude Code 2.1.296
shows the same (local relay, the calculator, `claude -p`): with the page closed before the
run, the `server/discover` probe got 503 and Claude Code sent `initialize` 2025-11-25 at
once and failed to connect; with the page closed after a first `tools/call`, every 503
counted as "HTTP connection dropped". After this change it stays on 2026-07-28 and the
model gets the text. Claude Code also gives up on the discover probe after 5 s and then
reconnects pinned to the legacy protocol.

Decision:

1. **Wait first.** A request with a valid token whose page is not open waits up to
   `TAB_MCP_PAGE_WAIT_S` (default 10 s, at most 60, 0 = off) for the page's session and
   is forwarded if it comes. The wait ends when the AI app closes the request or the relay
   stops. At most `maxConcurrentRequests` requests wait per address and `maxSessions` in
   all (a waiting request holds its body and a socket like a forwarded one); beyond that
   the relay answers at once. `server/discover` never waits, because of the probe timeout.
2. **Answer at HTTP 200.** Then the relay answers with HTTP 200 and a JSON-RPC message, by
   method:
   - `tools/call`: a tool result with `isError: true` and the text "The page is not open,
     or not in front. Ask the user to open *name* and keep it in front (on a phone, in
     split screen), then try again." (*name*: the site's or page's app name from the
     address's last session, else "the web page"). The Tools spec says tool execution
     errors are what clients SHOULD pass to the model; protocol errors only MAY be.
   - `server/discover`: a stand-in result (`supportedVersions: ["2026-07-28"]`,
     `capabilities: {tools: {listChanged: true}}`, the same text as `instructions`,
     `ttlMs: 0`, `cacheScope: "private"`, `serverInfo` `tab-mcp`). It is the era probe, so
     it must succeed; `ttlMs: 0` makes the result immediately stale, and the capabilities
     are what the client library declares.
   - everything else, `tools/list` and `subscriptions/listen` included: a JSON-RPC error
     `-31001` with the same text. Not an empty `tools/list`: per the Caching spec, clients
     "MAY serve stale responses if errors occur during re-fetching", so an error keeps the
     tools the app already knows, while an empty list would replace them, and a
     `list_changed` to undo it may never come. Claude Code logs "tools/list failed …
     keeping previous tool set".
   - a notification (no `id`): 503 as before. The spec requires an HTTP error status for a
     notification the server cannot accept; none are defined over HTTP in 2026-07-28.
3. **Page gone mid-request.** When the page's session ends while a request waits for the
   page's answer, `tools/list` waits for the page again (once) and is sent again. A
   `tools/call` is never sent twice: the page may have run it, so it gets a tool result
   with `isError: true` saying so ("…may or may not have finished … check the result
   before trying again"). `server/discover` gets the stand-in at once. Others get the
   error with code `-31003`. If the relay had already started an event stream, the answer
   is its last event.

The log line keeps `reason: "page_not_open"` (status 200). Other 503s stay: a
notification, a dropped send (`-31005`) and an unavailable token store (`-31008`). It is
not proven that claude.ai behaves like Claude Code; the next test on a phone shows it.

## DEC-075: Identity binding is variant 1 only: the relay signs in at the provider

Iteration 7, from the [research findings](/research/identity-binding-research-needed.md).
The relay stays the AI app's only authorization server and becomes an OpenID Connect
client of one configured provider: at `/authorize` the user signs in there, and the relay
issues its own code and tokens if that person is the page's user. Variant 2 (the
organisation's authorization server in the protected-resource metadata, the relay as a
plain resource server) is dropped: no hosted provider registers unknown MCP clients and
issues audiences per tab address (Keycloak's CIMD is experimental and it has no RFC 8707;
Auth0 and Okta need registered APIs; Entra and Google have neither), and tokens from
another server could not be listed in the page or revoked by Disconnect (DEC-029). The
MCP-native route for enterprise providers is the Enterprise-Managed Authorization
extension (ID-JAG presented at the relay's `/token` with the RFC 7523 JWT-bearer grant);
it fits the relay's own authorization server and is the candidate for a later iteration,
once more providers than Okta issue ID-JAGs. `code` stays the default and unchanged.

## DEC-076: The tab assertion: a typed JWT from the web app, sent in an `identity` message

The web app's backend signs a short JWT for the relay; the page hands it to the library
(`identityAssertion` hook) and the library sends it as `{ type: "identity", assertion }`
after `session` (the page learns its address from `session` and needs it for `aud`), and
again when the hook is asked again (`refreshIdentity()`). The relay checks, in this order
(RFC 7523 claim rules, RFC 8725):

- compact JWS, at most 8 KiB; header `typ` exactly `tab-mcp-identity+jwt` (explicit
  typing, so an ID token or access token signed with the same key is refused); no `crit`;
  `alg` one of RS256/384/512, PS256/384/512, ES256/384/512, EdDSA (Ed25519), never `none`
  or HMAC; the key from `TAB_MCP_TAB_ASSERTION_JWKS_URL`, chosen by `kid` (or the only key
  of a matching type), whose `kty`/`crv` (and `alg`, if given) must fit the header's
  `alg`; `jku`, `jwk`, `x5u` in the header are never used;
- `iss` equal to `TAB_MCP_TAB_ASSERTION_ISSUER`;
- `aud` exactly the session's MCP address (a string, or an array with that one value):
  the address names both the relay and the page, so an assertion cannot be used at
  another relay or for another address;
- `exp` required, in the future (5 s leeway) and at most 60 s ahead (+5 s); `iat`, if
  given, not in the future (+5 s); `nbf`, if given, passed;
- `sub` a non-empty string of at most 255 characters: the user's subject at the OIDC
  provider, in the claim the relay compares (DEC-079);
- `jti` required (at most 128 characters) and single-use per person: the relay remembers
  (binding key, `jti`) until the assertion's `exp`. In memory is enough: an assertion is useful only on a session
  for its address, which needs the address secret.

The relay answers `identity.bound` or an `error` with code `identity_refused` (the
session stays). Verification is written on WebCrypto, without a JOSE library: the relay
has no runtime dependencies (DEC-068), the rules above are short, and allow-listing the
algorithms per key type closes the known JWT pitfalls (`none`, HMAC with a public key,
embedded keys). JWKS documents are fetched with a 5 s timeout and a 64 KiB limit, cached
10 minutes, and fetched again for an unknown `kid` at most every 30 s. After a failed
fetch the last good keys are served for up to an hour and the next attempt waits 30 s
(review of PR #13: an outage must not sign every page out at once).

`identity` and `identity.logout` of one session are handled one after another, in order,
and every `identity` gets exactly one answer (also `identity_refused` when the store
fails), so a slow check can never bind a user after a later sign-out. An authorization
code made by identity binding is exchanged only while the page is still bound to the
same person. The library counts only the relay's answer to its newest assertion and
gives up after `identityTimeoutMs` (15 s). The page numbers its assertions (`round`) and
the relay echoes the number in its answer, so an answer that was lost (a frame dropped
under backpressure, which the relay logs as `identity.answer_dropped`) or came late can
never pass for the answer to a newer one (review of PR #13; an order-based match broke
for good after one lost answer).

The replay memory keeps at most 120 assertions per person (about two a second over its
one-minute window) besides its relay-wide cap, so one signed-in user cannot fill it and
get everyone else's refreshes refused; expired entries are swept from the whole map at
most once a second. A JWKS fetch already running is awaited by every caller that comes
meanwhile, so tabs reconnecting together after a restart, or a refresh during a key
rotation, all get the keys; and responses are counted while they arrive, so a body
without Content-Length is cut off at the 64 KiB limit (review of PR #13).

## DEC-077: The address is bound to (provider, subject); grants carry the subject

The binding key is SHA-256 of the provider's issuer and the subject (never stored in the
clear). The session holds the key for its lifetime; it is proved again on every
connection, since assertions live 60 s. A grant made by the OIDC pairing method records
the key (`TokenRecord.subject`, `GrantSummary.subject`; a new nullable column in the
SQLite store, added on open). Then:

- An MCP request on a grant with a subject, or on a site with `pairing: "oidc"`, is
  forwarded only to a page bound to the same key. A page bound to another person gets
  401 `invalid_token` with "This AI tool is logged in as someone other than the page."
  (the AI app signs in again and meets the same message at `/authorize`). A page that is
  open but not signed in counts as not ready: the request waits like one for a closed
  page (DEC-074) and is forwarded once the page proves its identity, else it gets the
  HTTP 200 answer with "The page is open, but nobody is signed in to it. Ask the user to
  sign in to *name*, then try again."
- When a page proves another identity than its grants were made for (a different user in
  the same browser), the relay revokes those grants at once, ends their requests in
  flight (`-31009`) and tells the page (`grant.removed`).
- Grants without a subject (code pairing) on a `code` site are unaffected. A site that
  switches from `code` to `oidc` thus refuses its old code grants, and revokes them when
  its page first proves its user.
- A custom token store that drops the new field fails closed (every request is refused
  as a mismatch); the conformance suite checks the round trip.

## DEC-078: Logout is a message from the page; no back-channel logout

`TabMcp.signOut()` sends `identity.logout`. The relay revokes every grant of the address
(tombstone, DEC-063), fails the address's requests in flight with 401 and tells the page
to cancel them, forgets the binding and answers `grant.removed` for each grant: the AI
connection ends at once. The message needs no signature: the session is authenticated by
the address secret, and the page could already revoke everything (`grants.revokeAll`).
OIDC back-channel, front-channel and RP-initiated logout are not built: they end the
provider's sessions, and the relay has none; a logout while no page is open needs nothing,
because a grant works only while a page signed in as the same person is open (DEC-077).
The web app must call `signOut()` in its open pages when its user logs out (it has to end
its own session there too).

## DEC-079: The OIDC pairing method and its settings

- `TAB_MCP_IDENTITY=oidc` makes `oidc` the pairing of every site without its own
  `pairing` (the `TAB_MCP_ALLOWED_ORIGINS` origins included); a site may set
  `pairing: "oidc"` or `"code"` itself. With any `oidc` site the relay needs
  `TAB_MCP_OIDC_ISSUER`, `TAB_MCP_OIDC_CLIENT_ID`, `TAB_MCP_TAB_ASSERTION_ISSUER` and
  `TAB_MCP_TAB_ASSERTION_JWKS_URL` (https outside development) and refuses to start
  without them; `TAB_MCP_OIDC_CLIENT_SECRET` (absent: a public client with PKCE only) and
  `TAB_MCP_OIDC_SUBJECT_CLAIM` (`sub`, default, or `oid` for Entra ID) are optional. `oidc`
  with the open relay (`*`) is refused: one provider cannot vouch for any website's users.
  One provider and one assertion signer per relay instance; sites that need others get
  their own instance (DEC-045).
- The page's "Connect your AI app" dialog must be open (`pairing.start`), as for codes:
  someone who knows the address cannot pair while the user is not connecting. The tab
  sees `pairing: "oidc"` in `session` and shows no code.
- Connect at `/authorize` redirects to the provider's authorization endpoint (from
  discovery, whose `issuer` must equal the setting) with `response_type=code`,
  `scope=openid`, PKCE S256, `state` and `nonce` (random, bound to the pending request and
  the browser's visit cookie, 10 minutes, single-use), and `prompt=login` when the user
  tries again after a mismatch. The callback is `<public URL>/authorize/callback` (to be
  registered at the provider). The code is exchanged with `client_secret_basic` (or
  `client_secret_post` when the provider lists only that); the ID token is validated as
  OIDC Core §3.1.3.7 says (signature by the provider's JWKS with the algorithms above,
  `iss`, `aud` containing the client id, `azp` if several audiences, `exp`, `iat`,
  `nonce`). The subject is compared with the page's binding at callback time, so a page
  that signed out meanwhile pairs nobody.
- Match: the relay issues its code (DEC-029) and the grant records the subject. Mismatch:
  a page says "This AI tool is logged in as someone other than the page." with Try again
  (sign in as someone else) and Cancel; nothing is issued. A page not signed in: "Sign in
  to the page first." Provider errors are shown on the page, the reason only in the log.
- The owner's wording "logged in as someone else than the page" became "someone other
  than the page" (English idiom); the meaning is unchanged.

## DEC-080: Live examples on ractive.ch use the hosted relay (owner)

The owner, 2026-10-23: the examples are also published as live pages on ractive.ch, so
people can try tab-mcp without running anything, starting with the calculator at
<https://ractive.ch/tab-mcp/calculator/>. They connect to the hosted relay
`tab-mcp.ractive.ch`, which already allows `https://ractive.ch` (DEC-032), so the relay
does not change. The pages live in the ractive.ch site repository (DEC-046: deployments
stay outside this repository) and use the npm release of `@ractive-ch/tab-mcp-client`,
not the workspace. `bun run example` in this repository still starts a local relay and
never uses the hosted one. A live page served from localhost uses only a relay named in
its localStorage, never the hosted one.

Amended the same day (owner): the live calculator is removed again. It only showed that
the plumbing works; the diagram editor at <https://ractive.ch/tab-mcp/diagram/> shows what
an AI app can do in a page, and <https://ractive.ch/tab-mcp/> lists the live examples.
`/tab-mcp/calculator/` redirects there. The calculator then left this repository's examples
too (owner): it lives on in `test/e2e` as the page the end-to-end tests drive, and the
README points to the live examples instead.

## DEC-081: React bindings: provider plus hooks, a second entry of the client

Iteration 9's open questions, decided while building it (can be challenged):

- Provider plus hooks, not hooks only: tools are registered in many components, and one
  `TabMcp` per tree needs a place to live. `<TabMcpProvider>` takes the `TabMcp` options
  (or `client`, an instance of the page's own, which it then neither replaces nor
  disconnects). The instance comes from the first render; a changed `relay` or
  `server.name` makes a new one and warns (always, not only in development: the library
  cannot see the page's build mode without a bundler), other changes are ignored, but
  `onConfirm` and `identityAssertion` are read through a ref, so the latest closures
  count. Both wrappers are installed whether or not the props are there on the first
  render (review of PR #20), so a handler added or removed later counts too: without
  `onConfirm` the wrapper calls the new public `confirmInPage()` (the library's own
  dialog, which an `onConfirm` may also hand calls to), without `identityAssertion` it
  answers `null`, which is what no hook means (on an `oidc` relay `identity` passes
  through `pending` to `none`). The provider disconnects its own instance when it unmounts.
- The plan said the instance is made on the client only. It is made on the server too
  (during render), because the constructor touches no browser API and no storage, and
  effects (registering, connecting) never run there; so `useTabMcp()` always returns a
  `TabMcp` instead of `TabMcp | null` in every SPA. `useTabMcpState()` gives the server
  and hydration a fixed `disconnected` snapshot; a test renders on the server with no
  `window`/`document` and checks that storage is never read.
- Next.js app router and Remix: only the `"use client"` note in the README, no example.
  Other frameworks (Vue, Svelte, Solid): on demand; the core API works today.
- The entry is `src/react.ts` without JSX (`createElement`), so it imports only `react`
  and the core entry. The build makes it a separate file whose core import stays
  external (`./index.js`): one `TabMcp` class for both entries, no copy of the core, no
  lazy chunk loaded early (`build.test.ts` checks the imports and a 3 KB gzip budget).
  `"use client"` is a build banner, because Bun moves a source directive below the
  imports. The React entry is not in the CDN build.
- `react` is an optional peer dependency `>=18.3.0 <20`. Peer dependencies are ranges by
  nature, so they are the one exception to exact pins (DEC-004): `npm-pack.ts` checks
  them against the expected range and requires `peerDependenciesMeta` to mark each
  optional; dependencies stay exact.
- `useTool` keys the registration on name, title, description, input schema and
  annotations (JSON) plus optional `deps`; `execute` goes through a ref updated in
  `useInsertionEffect` (no server warning in React 18, unlike `useLayoutEffect`). A
  rejected registration (a duplicate name, an invalid tool) is thrown from the next
  render, for an error boundary. `useToolCalls` lists calls since the component mounted
  (per component, newest first), not a page-wide history. `ConnectButton` is always
  `type="button"` and has `data-state` (`reconnecting` as a fourth value).
- Tests run against React 19 and, in a second `bun test` process, against React 18.3:
  the dev dependencies `react-18`/`react-dom-18` (npm aliases) and a preload that maps
  `react` and `react-dom` to them with `mock.module` (also react-dom's own `react`, which
  the isolated install links to 19).
- `examples/react-todo` is bundled by Bun's HTML import and `bun build`, not Vite as the
  plan said: the repository uses Bun's bundler (CLAUDE.md), and the example shows the
  library, not a build tool. Its end-to-end test gives the AI app a token through the
  relay's store instead of pairing in Chrome, which the end-to-end test in `test/e2e`
  already covers.

## DEC-082: Reconnecting in the core library

`TabMcp` connects again by itself after a connection that was up ended with reason
`network`, `heartbeat` or `shutdown`: after 5, 10, 20 and 40 s, then every 60 s, and at
once on `visibilitychange` to visible or `online`. Every connection is user-started
(`connect()` needs a user action or `resume`), so the option `reconnect` is on by default;
`false` keeps the old behaviour, `{ delaysMs }` sets the waits (the last repeats).

- No new `ConnectionState` value: pages switch exhaustively over `state`, and a new
  member would break them. The getter `reconnecting` (`{ reason, attempt, at }` or
  `undefined`) and the event `reconnecting` (that object, or `null` when it stops) say
  it; `state` goes `disconnected` → `connecting` per attempt, as for a manual connect.
- `connect()` while waiting makes the attempt at once (also without user activation:
  the user started this connection). `disconnect()` stops reconnecting; `newAddress()`
  while waiting connects with the new address. The attempt count starts over after a
  successful connection.
- The library schedules after emitting `disconnected`, and not when the page's own
  listener already connected (pages like saturnus that reconnect themselves are not
  doubled until they drop their copy), nor when a listener ended it all with
  `disconnect()` or `newAddress()` (review of PR #20: the generation changed).
- A failed attempt is retried only when it failed for a reason that may get better:
  `network` (no WebSocket at all, a timeout, a lost chunk), `heartbeat` or `shutdown`.
  `connection.ts` rejects `ready` with the reason (the close code while opening, the
  relay's `error` as `policy` or `rate_limited`, a `bye`'s reason); anything else stops
  reconnecting (review of PR #20). A page whose origin is no longer allowed is the one
  refusal it cannot see: the relay refuses the upgrade, and the browser reports that as
  1006 like an unreachable relay, so it keeps trying every 60 s. Bun reports a failed
  handshake as 1002; both count as `network`.
- Not after `replaced` (another tab owns the address), `expired`, `idle`, `closed` or a
  refusal (`policy`, `too_large`, `rate_limited`): these do not get better by retrying,
  or retrying would fight another tab.
- A reconnect is a connect: `session` triggers the identity assertion again
  (`identityAssertion`, relays that pair by `oidc`) and `pairing.start` when pairing is
  on, as after a fresh connect.
- Cost: the core grows by about 0.5 KB gzipped, to 5.0 KB with the review fixes (budget
  5 KB, with a few bytes left: the next core feature has to raise it or trim).

## DEC-083: The address secret is kept per relay and page (owner)

The owner, 2026-10-23. Until 0.4 the library kept the secret under
`tab-mcp:secret:<relay origin>`, so every page of one origin that did not set `storageKey`
shared one address: on ractive.ch the calculator and the diagram editor did, and an AI app
paired with one got the other's tools. From 0.5 the default key is
`tab-mcp:secret:<relay origin>:<server.name>`: `server.name` is required and names the
page's MCP server, so it is the natural per-page part. It is URI-encoded in the key, and
renaming it changes the address (the page's apps pair again).

A secret under the old key is copied once: read, written under the new key, and a marker
`<old key>#moved` set, so a site with one page, saturnus for example, keeps its address
without a change. The old key is not removed (review of PR #23): a page of the same site
still on 0.4, or a rollback to 0.4, keeps reading it. On a site with several pages the
first page to connect keeps the old address and the others, seeing the marker, get new
ones; two pages connecting at the same instant could both take it, which a reload of
either does not undo but "New address" does. "New address" before the first connect also
sets the marker, so the abandoned address is not picked up by another page. A secret that
was read is used even when the writes fail (storage full). An explicit `storageKey` is
used as given and never copied.

The copy costs about 80 bytes gzipped and takes the core to 5.1 KB; the budget in
`build.test.ts` goes from 5 to 5.25 KB (DEC-082 said the next core feature would have to
raise it).

**Amended by DEC-178 (owner, 2026-11-14):** the copy from the old key is removed. A
visitor whose last visit to a page was while it ran client 0.4 or older gets a new
address and pairs again. The per-relay-and-page key, `storageKey` and everything else
about the secret stay.

## DEC-084: The official MCP conformance suite in verify and CI

2026-10-24, the owner asked whether the implementation follows the 2026-07-28
specification, and for the suite in CI if it is cheap. It is: about 2 seconds.
`bun run conformance` (part of `bun run verify`, so of CI) runs
`@modelcontextprotocol/conformance` (pinned, 0.2.0-alpha.12) with
`--requirements 2026-07-28`, the frozen set of scenarios that revision requires. The target
is an in-process relay and this library in Bun with the suite's fixture tools (text, image,
audio, embedded resource, mixed content, error, JSON Schema 2020-12, a tool-list change),
behind a local proxy that adds the access token, since the suite has no option for one.

`packages/tab-mcp-client/test/conformance-baseline.yaml` lists the known failures, each
with its reason. A new failure, or a listed one that starts passing, fails the run. Known
failures:

- Features a page does not offer (DEC-049): resources, prompts, completion, progress and
  log notifications, input requests (MRTR) and required client capabilities.
- `Origin` on the MCP endpoint (DEC-036): the transport says a server MUST answer 403 to a
  present, invalid `Origin`. The relay accepts any, because tokens are bearer headers only
  and a public relay has no ambient authority to protect from DNS rebinding. It stays a
  documented deviation.

Not scored for 2026-07-28 and so not in the baseline: the tasks extension and the pending
scenarios (`x-mcp-header` validation, which DEC-033's research rules out for tab tools).

The first run found one real defect, fixed with this decision: the relay answered every
`initialize` with 400 and `-32022` before forwarding (DEC-040). An `initialize` in a
2026-07-28 envelope (header and `_meta` both 2026-07-28) is an ordinary request for a
method the server does not have, which the transport answers with 404 and `-32601`. The
relay now forwards it and the library answers that, as the MCP TypeScript SDK does. An
old-style `initialize` still gets 400 and `-32022`.

## DEC-085: Relay request path hardening

2026-10-24, iteration 11 (findings 1 to 9 of the review of the relay's request path). The
choices the plan left open:

- **Listen answers are event streams.** A streamed answer to `subscriptions/listen` with
  any other content type is a protocol error (`-31007`, `http.cancel`), whether the tab or
  the relay started the stream. Only a listen request's event stream is exempt from
  `maxBodyBytes`; a buffered (wrapped) body never is. A chunk before
  `http.response.start` on a relay-started stream is a protocol error too: it used to be
  written to the AI app as raw text. `exchange.ts` now has one state type instead of four
  flags, which is where the hole hid.
- **The idle timeout comes back on every exit.** Measured with Bun 1.4.3:
  `server.timeout(req, n)` applies while the response is in progress (before the handler
  returns, or before a streamed body is closed, also synchronously right after
  `controller.close()`), and is silently ignored once the response has finished (one
  microtask after the close is already too late). So the relay restores it before
  returning any answer that is not forwarded, and in the exchange's `onDone`, which runs
  synchronously when the exchange ends. The admission step (wait, identity, size,
  concurrency) is pulled out of `handleMcp` so there is one place for the restore.
- **`-31009` transient variant.** A refused assertion, a sign-out or another person: 401
  with `WWW-Authenticate` (`error="invalid_token"`). When the relay could not check
  (`jwks_unavailable`, `store_unavailable`, an unexpected `error`): 503 with
  `Retry-After`, same code, so clients keep their tokens. The binding still ends in both
  cases (fail closed). Review of PR #30: the session remembers that the last refusal was
  transient (`identityUnchecked`, cleared when an assertion is bound or the user signs
  out), and while nobody is bound new requests get the same 503 after the usual page wait
  instead of the signed-out answer, which would send the user to sign in for a relay-side
  outage. Nothing reaches the page meanwhile. A full relay-wide replay cache is its own
  reason, `relay_busy`, and transient; one person's full share stays `busy`, a refusal.
- **Waiting requests use the last seen site limit** of the address, kept in the bounded
  map that already held the app name; an address not seen since the start uses the
  instance's. No re-check on wake: the cap alone keeps more from waiting than can run.
- **Shutdown answers keep the page-not-open shape** (HTTP 200, a tool result for
  `tools/call`, a stand-in for `server/discover`), with the text "The relay is
  restarting" and a new code `-31010`, not 503: dual-era clients take an HTTP error as an
  old server (DEC-074). A notification, waiting or already sent to the page, gets 503 with
  `-31010` and `Retry-After`. `stop()` sets a flag before it ends the sessions, since
  their requests end synchronously inside it. A `tools/call` that was
  in flight says the result should be checked.
- **Listen streams: 2 per grant and session**, a constant, not a setting. A per-grant share
  of `maxConcurrentRequests` was the alternative; listen streams are the only requests
  without a request timer, so capping them is enough, and 2 lets a client open a new
  stream while its old one closes.
- **Store errors log `error` (the name) only**, for the built-in stores too, as
  `installCrashLogging` already does (`errorName` in `log.ts`).
- **Tab frames are refused by length before parsing**; the error's `id` comes from a
  match on the first 256 characters. The factor of 4 on `maxPayloadLength` stays, named
  `FRAME_HEADROOM` and documented: frames a little over the limit get `too_large` and the
  session stays, bigger ones close with 1009.
- Dead parameters: `ForwardInput.method` is gone (always `POST`), `SessionHost.ready` is
  required. `CloseCode.rateLimited` stays: 4008 is reserved in the protocol and the client
  library maps it.

Left for the owner: session-slot protection (finding 10) and the address id in the `/tab`
URL (architecture F9).

## DEC-086: Input schemas are compiled by the validator once it is loaded

2026-10-24, iteration 13 (finding 5 of the browser library review). The core checks a
schema at registration with its own walk (`schemaProblem`: patterns, `$ref`s by pointer or
anchor), because the validator, `@cfworker/json-schema`, is in the chunk that `connect()`
loads (DEC-035) and the core must stay small and free of it. That walk does not follow
`$id`: a `$ref` next to a nested `$id` resolves against the `$id`'s base, the walk accepts
it, and the validator throws `Unresolved $ref` at call time. That throw was outside every
`try`: each call answered `-32603`, the validator was never cached, and the `toolcall`
had no `toolcallend`.

The validator's own check runs where the validator is: `compileRegistry`, in the lazy
chunk, runs when `connect()` has loaded it. It dereferences each schema (which throws for
an `$id` that is not a URL or a duplicate one) and resolves every `$ref` in the lookup it
builds, which is what validation would do later, only for all of them at once. A
validator is kept per registered tool, so a call compiles nothing. From then on the
registry calls it in `registerTool`, which rejects such a schema with a `TypeError` like
any other bad schema; a tool registered before `connect()` whose schema it refuses is
unregistered and reported with the event `error`, before the session starts and so before
any AI app lists it. Compiling is linear in the schema's size and synchronous, so
`registerTool` stays as fast as before for normal schemas; it never waits for the chunk.
Loading the validator in `registerTool` would have made registration wait for the
network, and a tool that only fails after `connect()` is the price of a small core. The
handler still catches a compile failure (for a registry used without `TabMcp`) as an
`isError` result, and every `toolcall` has its `toolcallend`, also when something fails
outside the tool.

The fixes of iteration 13 (this one, the frozen `grants`, one connect dialog, the delay
options, the identity timeout) take the core from 5.1 to 5.4 KB gzipped; the budget in
`build.test.ts` goes from 5.25 to 5.5 KB.

## DEC-087: The confirmation counts its delay only while the user sees the page

2026-10-24, iteration 13 (findings 1 and 2 of the browser library review). Tools are
called while the user is in the AI app, so the confirmation of a consequential tool
usually opens in a tab or window in the background. The 750 ms of `confirmDelayMs` ran
from `showModal()`, so it was over by the time the user came back, and the click that
brought the window forward could land on "Allow". Now "Allow" and "Always allow" stay
disabled while `document.visibilityState` is `hidden` or `document.hasFocus()` is false,
and are enabled only after the page has been visible and focused for the full delay.
`visibilitychange` and the window's `focus` and `blur` start the wait again from zero
(a `blur` disables at once). Re-arming on every such event only ever delays "Allow",
which is the safe direction. A page embedded in a frame waits until the user is in the
frame. Tested in happy-dom with a fake clock and in headless Chrome, where a second
target hides the page and `Target.activateTarget` brings it back.

The arguments are shown as JSON in which every character that is invisible or changes the
direction of the text is written as `\uXXXX` (two for one beyond U+FFFF): `\p{Cf}` (bidi
controls and isolates, zero-width characters, tags), the other default-ignorable code
points (fillers, variation selectors), `\p{Co}`, `\p{Cn}`, the C1 controls and U+2028 and
U+2029, which `JSON.stringify` leaves as they are. These characters occur only inside JSON
strings, where the escape means the same character, so the text shown is still JSON for
exactly the arguments the tool gets; the arguments themselves are never changed. An emoji
sequence with a zero-width joiner or a variation selector is shown with escapes; that is
the honest view in a security dialog. The names of the AI app and the tool are in
`<bdi dir="ltr">`, so a right-to-left name cannot reorder the sentence around it, and the
client's name and host are escaped the same way, in case a relay does not strip them.

## DEC-088: Connection requests only while the page is connecting; evict at the caps

**Amended by DEC-196:** a request no longer names a page, so every valid request is kept
and the caps per address are gone; the caps per network and in all stay.

From the security audit of 2026-10-24 (finding 1), iteration 12. DEC-061 kept a pending
authorization for any address with a connected tab and refused with 429 past 20 per
address. Anyone who knew an address (A1) could therefore keep it full from two networks
and lock its owner out of `/authorize` for good. Now:

- `GET /authorize` opens a request only while the session's `pairingOpen` is true (the
  code method's codes are on, or the oidc page's dialog is open). Otherwise it keeps
  nothing and shows "Open “Connect your AI app” first" with Try again (the same URL) and
  Cancel, like the page for a tab that is not connected. Pairing needs the dialog open
  anyway, so this costs the owner nothing but a reload when the AI app opened the
  browser before the dialog.
- One network (IP prefix, DEC-061) holds at most 5 requests per address; a sixth drops
  that network's own oldest one. At 20 per address the next request drops the oldest
  request of the network holding the most, not the address's oldest overall. A tie goes
  to the network whose first request came last (review of PR 32: breaking it toward the
  first network evicted the owner, who usually comes first, with 2 requests against 9
  networks of 2). So the owner's request goes only if the owner's network holds more
  than every other, or ties with them and arrived last of all: a request that arrives
  into a full address is the next to go. An attacker who keeps the address full from
  many networks while the dialog is open can therefore still push out a request the
  owner opens after the flood began, though not one opened before it; this is the trade
  DEC-061 made for guesses too, and "New address" ends it.
- Per network overall (10) and in total (10 000) the caps still refuse: that only
  affects the network that fills them.

This replaces DEC-061's "refused with 429 instead of evicting others' requests" for the
per-address cap.

## DEC-089: Client metadata fetches limited per domain, the cache least recently used

From the audit (finding 2). The per-host limit keyed on `url.host`, so a wildcard DNS
entry gave every client id a fresh bucket, two networks kept the global bucket empty and
every uncached real client got "The relay is busy"; 1000 subdomains also pushed
claude.ai's document out of the first-in-first-out cache.

- The per-host limit is now keyed on the last two labels of the host name (an IP literal
  as is). We weighed the Public Suffix List: it is over 200 KB, changes every few days, and
  would need either a dependency or a vendored copy with an update routine. It is also
  not stricter here: under the PSL every `*.pages.dev` or `*.github.io` project is its
  own registrable domain, so an attacker with free subdomain hosting still gets one
  bucket per project, while the last two labels group them all. A heuristic such as
  "three labels when the TLD has two letters" was rejected: an attacker picks a domain
  that the heuristic splits.
- The cost is a denial-of-service risk for specific hosts, not only "stricter" limits
  (review of PR 32): every client under a multi-label public suffix (`co.uk`, `com.au`,
  `pages.dev`) shares one domain bucket, so an attacker with a wildcard under that
  suffix (`*.evil.co.uk`) can keep the uncached fetches of every other client under it
  refused. Cached documents keep working (at least 5 minutes, usually an hour). To make
  this need many hosts, each host also has its own bucket (5, then 1 every 5 s) and the
  domain bucket is three times larger (15, then 3 every 5 s): one host alone cannot
  empty its domain. None of the known AI apps (claude.ai, chatgpt.com, openai.com) is
  under such a suffix; an operator who expects one can list it in
  `TAB_MCP_CLIENT_ID_HOSTS`, which refuses other hosts before any limit is charged.
- The domain's token is taken only after the global limiter admits the fetch
  (`RateLimiter.available` checks without taking). The other order would let refusals
  of one domain drain the global bucket, which is the attack itself.
- The cache moves an entry to the end on a hit and evicts the least recently used
  entry. The plan also asked never to evict hosts in `TAB_MCP_CLIENT_ID_HOSTS`: with the
  list set, no other host is fetched or cached at all, so a stranger cannot evict a
  listed host's document; there is nothing to add. If the list ever stops being an
  allow-list (the owner's open question of finding 6), this needs revisiting.

## DEC-090: One OIDC sign-in per connection request, charged like a guess

From the audit (finding 3). Every Connect on an oidc site added a flow under a new
`state` and never dropped the earlier ones; the CSRF token is not bound to the IP, so a
signed-in user with an IPv6 /48 could post Connect for one pending request from many
/64s and fill all 10 000 flows, blocking identity pairing relay-wide.

- A pending request has at most one flow: a new Connect drops the earlier flow (its
  callback then says the sign-in expired), and a request that ends (paired, cancelled,
  expired, evicted) drops its flow through the new optional `PairingMethod.forget`.
  Flows are therefore bounded by pending requests, which are capped per network,
  per address and in total (DEC-088). A separate per-IP cap on flows would add nothing:
  the IP that posts Connect is not the one that opened the request, and one flow per
  request already ends the multiplication.
- `check` calls `admit()` before it starts a sign-in, so Connect clicks share the guess
  limits (10 per address and network, then 1 a minute; 30 per address): starting a
  sign-in is the oidc method's "answer that could be right" (DEC-061). It is called
  after the capacity check, so "Too many sign-ins are open" (now 429, like the other
  refusals for load) charges nothing (review of PR 32).

## DEC-091: A used refresh token is kept 24 hours; refreshes per grant are limited

From the audit (finding 4). Reuse detection kept every used refresh token until its own
expiry, 30 days: one grant refreshing at the `/token` rate added about 86 000 rows a day
per network.

- `TokenStore.markUsed(hash, now, keepUntil)` lowers `expiresAt` to `keepUntil` in the
  same atomic step (never raises it); the relay passes now + 24 hours, and
  `deleteExpired` drops the row after that. Inside the window a replay still revokes the
  grant (the theft signal of DEC-029). After it the token is unknown, refused as
  `invalid_grant` without revoking: a thief who waits a day with a token the client
  already rotated gets nothing, but the owner is not warned. A thief who races the
  client, the case detection is for, shows up within hours, not days.
- It is a contract change, not a new method: a store written for 0.3 still type-checks
  (fewer parameters), stays correct, and only keeps rows longer. The conformance suite
  checks the cut and that it never extends. The Redis sketch in the guide was updated
  and run against Redis 7.4.
- Rows used before the upgrade: the SQLite store's schema version 4 cuts every used
  refresh token to `used_at` + 24 hours once, when it opens an older file (review of
  PR 32). A custom store that keeps them only loses the space until they expire; the
  changelog says how to do the same.
- The plan's optional cap is in: 20 refreshes per grant, then 1 a minute, answered
  `429 temporarily_unavailable` before the token is marked used. A client refreshes
  about once an hour of use, so this binds only a misbehaving or hostile client, and it
  bounds the rows one grant can leave in the window to about 1 500.

## DEC-092: Client names with another domain are refused

From the audit (finding 5). DEC-065 refused only a web address in parentheses, so
"Claude [claude.ai]", "Claude · claude.ai" or "Claude from claude.ai" passed and the
heading read "Connect Claude · claude.ai from evil.example". Of the two fixes offered we
refuse such names rather than move the host first: the host is already in the heading
and title, and the look-alike name would still stand alone in the body text.

- A name is refused if, after NFKC, without combining marks, with the ideographic full
  stops (U+3002, U+FF0E, U+FF61) read as dots and in lower case, it contains a
  domain-shaped token (labels separated by dots, ending in a label of 2-63 letters)
  whose ASCII (punycode) form is not the verified host, a subdomain of it, or a parent
  of it. Marks are dropped because "claude.a̲i" or a variation selector after the
  `a` displays as "claude.ai" (review of PR 32); the parentheses check reads the same
  text, and the shown name loses variation selectors too, so what is shown is what was
  checked. The ASCII form lets "Bücher · bücher.example" name its own
  `xn--bcher-kva.example`.
- A domain spelled with words ("claude dot ai", "claude(dot)ai") passes. Normalising
  words would refuse ordinary names; the verified host in the heading is the defence
  there, as for any self-declared name. "Example AI from ai.example" from `ai.example`
  passes; so do "Claude", "Claude Code", "ChatGPT", "Codex" and versions like "v1.2".
- Risk: a real client whose name has a dotted product name ending in letters, such as
  "Next.js helper" or "Socket.IO tools", is refused, because `js` and `io` look like
  top-level domains and there is no list of real TLDs here. No known AI app is named
  like that. If one appears, a short exception list is the fix, not a looser pattern.
- The parentheses rule of DEC-065 stays as it is, also for the client's own domain.

## DEC-100: The pairing page does not mark unknown AI app hosts (owner)

The audit's architecture finding F6: any HTTPS host that serves a valid client metadata
document counts as "verified", so a host like `claude-connect.pages.dev` looks as
trustworthy as `claude.ai` on `/authorize`. The option was a built-in list of known AI
app hosts and a note on the pairing page for any other host. Owner, 2026-10-25: no.
People use many different AI tools, and a list would mostly warn about legitimate ones
and need constant upkeep. The verified host stays in the heading and title (DEC-065),
look-alike names are refused (DEC-092), and an operator who wants a closed set uses
`TAB_MCP_CLIENT_ID_HOSTS`, which `docs/self-hosting.md` lists under "Before you go live".

## DEC-101: CI and repository settings after the supply-chain review (owner)

From the review of 2026-10-24 (iteration 14). Owner, 2026-10-25:

- `main` is protected by the ruleset "main": no deletion, no force push, changes only
  through a pull request (merge commits only), and the `verify` check of `ci.yml` must
  pass. Repository admins can bypass it only when merging a pull request, not by
  pushing. This would have stopped PR #34, which was merged before its last CI run.
- Dependabot alerts and security updates are on; GitHub Actions must be pinned by full
  commit SHA (all of them already were).
- The `release` environment keeps no required reviewer for now; it admits only release
  tags. The header of `release.yml` says so.
- `DOCKERHUB_TOKEN` becomes a secret of the `release` environment: a secret cannot be
  read back, so the owner entered the token anew (done 2026-10-25,
  `kb/operations/release-secrets.md`).
- Chrome for Testing is pinned to one version in `ci.yml` and `release.yml`
  (`CHROME_VERSION`) and bumped on purpose; `client-pack` installs it like
  `relay-pack`, so the browser tests of a client release no longer depend on the
  runner image; every job has a time limit (20 minutes).
- The image keeps `main.js.map`: the source is public, and the map turns a stack trace
  in the log into file and line.

## DEC-102: No Docker Hub token expiry check (owner)

Owner, 2026-10-25: the Docker Hub token in the `release` environment has no expiry date,
so the expiry warning of DEC-070 goes: the workflow `token-expiry.yml`,
`scripts/token-expiry.ts` with its test, the warning step of the release's image job and
the repository variable `DOCKERHUB_TOKEN_EXPIRES`. A revoked token still shows as a
failed Docker login in the release (`kb/operations/release-secrets.md`).

## DEC-103: The core's size budget is 6 KB gzipped (owner)

Owner, 2026-10-25: the budget for the library's core (what a page loads on import, before
`connect()`) in `build.test.ts` goes from 5.5 to 6 KB gzipped. Client 0.8.0's core is
5.4 KB (5,486 B), 146 B under the old budget, so the next fix would have hit it; 6 KB
leaves about 500 B. The budget stays a tripwire, not a target: a change that crosses it
moves code into the connection or UI chunk, or raises the budget with a decision here.
Larger budgets (7 or 10 KB) were offered and declined as too loose to catch anything.

## DEC-104: An AI app that lists "none" among its methods is accepted (owner)

Owner, 2026-10-25. ChatGPT's own connectors (chatgpt.com, run on OpenAI's servers) failed
at `/authorize`: its Client ID Metadata Document at `https://chatgpt.com/oauth/client.json`
says `token_endpoint_auth_method: "private_key_jwt"` (with `jwks_uri`), and the relay
accepted only `none` (DEC-059). The same document lists
`token_endpoint_auth_methods_supported: ["none", "private_key_jwt"]`, a field RFC 7591
does not define for clients but which says the app can also do `none`.

- The relay accepts a document whose `token_endpoint_auth_method` is something else when
  that list (an array) contains `none`. The relay's metadata offers only `none`, so the
  app should use it at `/token`; `/token` still refuses `client_assertion` and
  `client_secret`, so an app that signs anyway fails there with `invalid_client`.
- Security is unchanged: such an app is a public client like the others (PKCE, the
  pairing code or the identity binding, exact redirect URIs).
- Not chosen for now: verifying `private_key_jwt` (fetching the app's JWKS, checking an
  RS256 `client_assertion` with `iss`, `sub`, `aud`, `exp` and a one-time `jti`). It
  would prove that a token request comes from OpenAI, at the cost of a new signature path
  at `/token`. Revisit if ChatGPT insists on signing.

**Amended by DEC-106:** the relay now verifies `private_key_jwt`; a document that lists
`none` still gets the public path described here.

## DEC-105: The page's icons go to the AI app; the default is its `<link rel="icon">` (owner)

Owner, 2026-10-25. AI apps showed a placeholder for tab-mcp connectors. The relay's
favicon (0.5.1) is one for every page; MCP's `serverInfo.icons` is per server, and in
tab-mcp the page is the server. `ServerInfo.icons` (MCP `Icon`) is sent in `server/discover`.
Without it the library reads the page's `<link rel="icon">` and
`<link rel="apple-touch-icon">` when it connects (`href` resolved, `type` as
`mimeType`, `sizes`, a `prefers-color-scheme` media query as `theme`); `[]` sends none.
Kept: at most 8 icons, `http(s):` URLs up to 2 KiB or raster `data:` URIs (PNG, JPEG,
GIF, WebP, ICO) up to 16 KiB; no inline SVG, which an AI app might put into its own page;
valid fields only; links with an empty `href` skipped; only in `server/discover` (every
result carries `serverInfo`); reading the document never fails a connection. URLs on
`localhost` are sent as they are: only a local AI app can load them, and a page could
name any URL anyway. The code is in the connection
chunk. Whether an AI app shows the icon is the app's choice: not yet seen in ChatGPT or
Claude.

## DEC-106: `private_key_jwt` client authentication, and grants bound to it

Iteration 15, 2026-10-31. Revisits the option DEC-104 deferred: ChatGPT's connectors
(`https://chatgpt.com/oauth/client.json`: `token_endpoint_auth_method: "private_key_jwt"`,
`token_endpoint_auth_signing_alg: "RS256"`, `jwks_uri: https://chatgpt.com/oauth/jwks.json`,
and `["none", "private_key_jwt"]`) prefer to sign their token requests. Written without a
JOSE library, on `jwt.ts` (DEC-031, DEC-076).

- **Metadata.** `token_endpoint_auth_methods_supported` and
  `revocation_endpoint_auth_methods_supported` are `["none", "private_key_jwt"]` (`none`
  stays first: claude.ai uses CIMD only with it); the `…_signing_alg_values_supported`
  lists are `jwt.ts`'s algorithms (RS, PS, ES 256/384/512, EdDSA), never `none` or HMAC.
- **Which documents.** `private_key_jwt` needs a `jwks_uri` with the client id's scheme
  and host (port included), canonical, no credentials or fragment, in the form the relay
  fetches (`http:` and other ports only in the test mode). Same host, because the
  host is the only verified thing about a client (A2) and it keeps the JWKS fetch on hosts
  the CIMD rules already admit (`TAB_MCP_CLIENT_ID_HOSTS` included). The JWKS is fetched
  with the CIMD fetch's SSRF rules (resolve, public addresses only, pinned address, no
  redirects, 5 s, 64 KiB, `application/json` or `application/jwk-set+json`) and charged
  to its rate limits, then cached like the identity JWKS (10 minutes, an unknown `kid`
  again after 30 s, the last good keys for an hour after a failure), at most 1000 sets.
  `token_endpoint_auth_signing_alg`, if present, must be one of those algorithms and is
  then the only one accepted. **An inline `jwks` is not accepted:** one key path, keys
  rotated through the JWKS cache rather than the CIMD cache (up to 24 hours), and `jwks`
  with `jwks_uri` is refused (RFC 7591 §2). A document whose keys the relay cannot use
  (no `jwks_uri`, one on another host or not canonical, `jwks` beside it, an algorithm it
  does not verify), or with any other method, is accepted as public when it lists `none`,
  as relay 0.5.1 did (DEC-104), and the fallback is logged (`oauth.cimd_auth_fallback`
  with the reason); otherwise it is refused at `/authorize` (review of PR 65: the first
  version refused these with `none` listed).
- **The checks** (RFC 7523 §3, OpenID Connect Core §9): `client_assertion_type`
  `urn:ietf:params:oauth:client-assertion-type:jwt-bearer` with `client_assertion`
  (one without the other is `invalid_request`); `client_id` may be left out (RFC 7521
  §4.2), the assertion's `sub` then names the client, whose metadata is fetched (cached)
  as at `/authorize`; signature with a key of that client's JWKS chosen by `kid` (without
  a `kid` only an unambiguous key), the algorithm tied to the key type, `jwk`/`jku`/`x5u`
  in the header ignored, no `crit`; `typ` absent, `JWT` or `client-authentication+jwt`
  (draft-ietf-oauth-rfc7523bis), so other typed tokens are refused; `iss` = `sub` = the
  client id; `aud` (a string or an array) contains the issuer or the endpoint's URL
  (`/token`; at `/revoke` also `/revoke`); `exp` required, not past and at most an hour
  ahead; `iat`, if given, not in the future and at most five minutes old, and without
  `iat` `exp` at most five minutes ahead; `nbf`, if given, passed; 30 s leeway on all;
  `jti` required (1-256 characters) and single-use while the assertion is usable: until
  `min(exp, iat + 5 min)` + leeway. An hour for `exp`: it is the ceiling Okta sets and a
  lifetime libraries default to, and ChatGPT's own is unknown, so a shorter `exp` limit
  could refuse it. Five minutes from `iat` (review of PR 65): a client signs just before
  it sends, so the window costs no client anything, and it bounds how long a `jti` is
  remembered (5 minutes plus leeway instead of an hour), whatever `exp` says.
  `aud` takes the token endpoint as well as the issuer for compatibility; the
  rfc7523bis "audience injection" concern is bounded by the single-use `jti` and by every
  grant still needing its code with PKCE or its single-use refresh token.
- **Failures** are `invalid_client`, HTTP 401 (with the `WWW-Authenticate` every 401 of
  the token endpoint carries), one text for every reason ("client authentication
  failed"); the reason goes to the log as `oauth.client_auth_failed` with the client's
  host. A client whose document says `none` and sends an assertion anyway is refused, not
  ignored. `client_secret` (body or HTTP Basic) stays refused.
- **Not the client's fault: 503** (review of PR 65). When the client's document cannot be
  fetched for a transient reason (`rate_limited`, `fetch_failed`, `unresolvable`,
  `too_large`; and at these two endpoints `private_address`, so they do not tell whether
  a name points to a private address), its JWKS cannot be loaded (`jwks_unavailable`,
  also for a `kid` the keys did not have and that could not be looked for again yet), or
  its share of the replay store is full, the answer is `temporarily_unavailable`, HTTP 503 with
  `Retry-After: 10`, logged as `oauth.client_auth_unavailable`. A 401 would tell the AI
  app its credentials are bad, and it would drop the connection; and the CIMD fetch
  limits are shared with unauthenticated requests, so a 401 there would let anyone cut
  off bound grants. A missing document (HTTP 404) is `fetch_failed` too, so it gets 503
  as well; the relay cannot tell an outage from a removal. In addition the token and
  revocation endpoints are served the last good document for up to an hour after its
  cache lifetime when a fresh fetch fails transiently or is rate-limited (as `JwksCache`
  does for keys; `oauth.cimd_stale`), so an AI app that already has grants is not cut off
  by a busy or briefly unreachable host. `/authorize` always wants a current document. A
  document the host now answers with something unacceptable is dropped, not served
  stale.
- **Keeping known clients' documents and keys** (second review of PR 65). Anyone can send
  token requests for made-up client ids, and each one used to cost the real host's
  fetch budget, so a rotation of ChatGPT's key could get 401 for every bound grant:
  - an unknown `kid` is looked for again 5 s after a good fetch (30 s after a failed
    one); when it could not be looked for (throttled, failed, rate-limited) the answer is
    `jwks_unavailable` (503), and only a `kid` missing from keys fetched for that very
    request is `key` (401). This applies to the identity JWKS too;
  - a failed fetch is answered again for 60 s per client id (at most 1000 remembered;
    fetches are rate-limited, so few are live), so made-up paths cost one fetch each per
    minute;
  - refreshing a document the relay holds (within its lifetime plus the grace hour) and
    fetching keys each have their own budget, with the same per-host and per-domain
    shares as new ids and a higher total (100, then 10 a second): requests for unknown
    ids cannot use them up, and key fetches (anyone can cause one per 5 s with a made-up
    `kid`) cannot use up document refreshes;
  - the document and key caches (1000 each) give one domain (the last two labels) at most
    100 places; when full, a new entry pushes out a dead one (a document past its grace)
    or else the least recently used of the domain that holds the most, so one party's
    documents push out their own instead of a live client's grace.

  What is left: a few attempts' delay before a rotated key is seen while made-up `kid`s
  keep a client's key budget low; about 17 registrable domains use up a known-client
  total; about 1000 push a rarely used client out of the caches (ties go by least recent
  use); and a freshly started relay knows no client, so its first fetch of a real host
  competes with made-up ids. All of these are 503s, not lost grants, unless they outlast
  the grace hour.
- **Binding.** The method a grant is made with binds it. A grant made or refreshed with a
  valid assertion is stored with `clientAuth: "private_key_jwt"`; its refresh tokens are
  refused without an assertion, checked right after the client id and before expiry and
  reuse detection, so a stolen refresh token alone can neither be redeemed as a public
  client nor revoke the grant. A client whose document does not list `none` needs an
  assertion for every code too. For every client, the code's client id is compared
  first, in constant time, before the code is marked used or its reuse revokes anything
  (review of PR 65: the first version compared it after, so another client with a valid
  assertion of its own could burn a leaked code or revoke its grant). A client that
  lists `none` (ChatGPT) may still exchange a code, and refresh such a grant, as a public
  client: the binding starts with the first request it signs, and never goes back. Chosen
  over "the document's method is required for every code", which is stricter, because an
  AI app that read the relay's metadata before this release (it said only `none`) and
  keeps it would then fail every new connection with `invalid_client`; and the downgrade
  it allows needs the code and its PKCE verifier, which only the AI app's own redirect
  receives. Grants made before this release have no `clientAuth` and stay public. A grant
  bound to a key whose client later drops `private_key_jwt` cannot be refreshed (its
  assertions are refused), so the user connects again. `/revoke` checks an assertion if
  one is sent; a public grant's tokens are revoked without one, a bound grant's only with
  one for that client (RFC 7009 §2.1; review of PR 65: the first version let a stolen
  refresh token and the public `client_id` end a bound grant).
- **Replay store and several instances.** `TokenStore` gains an optional
  `claimNonce(key, expiresAt, now)`: atomic insert-if-absent, an expired entry counting
  as absent, dropped by `deleteExpired`. The key is SHA-256 over the client id and the
  `jti`, recorded only after every other check passed, so only the holder of the client's
  key adds entries. The memory and SQLite stores implement it (SQLite schema version 5:
  a `nonces` table and the `client_auth` column); instances that share a store share the
  replay store. Anyone can be a client by publishing a document, so each instance lets
  one AI app host hold at most 10 000 live entries, 100 000 in all, whatever the store;
  past its share a host gets 503 and the others go on (review of PR 65: one global cap
  let one self-hosted client lock every `private_key_jwt` client out). The share is per
  full host name, an IPv4 literal as is and an IPv6 literal by its /64 (second review:
  keyed by the last two labels, every client under `github.io`, `pages.dev` or `co.uk`
  shared one share, while every IPv6 address got its own). What is left: a party with
  wildcard DNS gets a share per subdomain, so the total can be filled with ten hosts; but
  filling 100 000 entries within their five minutes takes about 300 IP addresses, given
  the token endpoint's per-IP limit, and it gives everyone 503, not a lost grant. With the
  five-minute window a host's share is about 30 token requests a second per instance.
  Expired entries are counted out at most once a second. A store without `claimNonce`
  falls back to the
  relay's memory, within the same shares, which is per instance: there a replay at
  another instance within the assertion's lifetime gets through the `jti` check, but still
  needs a valid code (per instance as well) or an unused refresh token (atomic
  `markUsed` in the shared store). Adding a required method would have broken every
  custom store. `clientAuth` must be stored and returned unchanged; a store that drops it
  lets the grant's refresh tokens be used without the key, so the conformance suite
  checks the round trip.
- **Rolling back, and mixed versions** (second review of PR 65). A relay before this
  release opens the version 5 SQLite file (it checks only for version 4 or newer), and
  its insert drops `client_auth`: every grant it refreshes comes back unbound. That
  cannot be changed in released versions, so the changelog and `docs/self-hosting.md` say
  it: rolling back unbinds `private_key_jwt` grants, and all instances on one store run
  the same version. From this release on, the file's `meta` table holds
  `min_reader_version` (5 now, never lowered), and a relay refuses a file whose value is
  above its own schema version, so a later release that adds such a column can make
  older relays refuse the file instead of losing data.
- **Compatibility, not yet tried against ChatGPT.** Two rules could refuse a real client:
  an assertion without `iat` whose `exp` is more than five minutes ahead, and a library
  that reuses one assertion for its whole lifetime (the single-use `jti`; RFC 7523 allows
  the server to refuse a reused `jti`, and OpenID Connect Core requires `jti` to be
  unique). If ChatGPT does either, its token requests get 401 `invalid_client` (reasons
  `lifetime` and `replayed` in the log).
- **Cost.** `/token` and `/revoke` now fetch a client's metadata and JWKS when a request
  carries an assertion; both are cached, rate-limited with the CIMD fetches, and the
  per-IP token limit applies first.

# Citations

- [MCP conformance suite](https://github.com/modelcontextprotocol/conformance)
- [MCP 2026-07-28 research](/research/mcp-2026-07-28-spec.md)
- [MCP versioning: backward compatibility](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning#backward-compatibility-with-initialization-based-versions)
- [MCP Streamable HTTP: backward compatibility](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http#backward-compatibility)
- [MCP tools: error handling](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#error-handling)
- [MCP caching](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching)
- [MCP TypeScript SDK v2 research](/research/mcp-typescript-sdk-v2.md)
- [AI app support research](/research/ai-app-support.md)
- [Bun runtime and publishing research](/research/bun-runtime-and-publishing.md)
- [bunny.net research](/research/bunny-magic-containers.md)
- [WebMCP registerTool](/research/webmcp-register-tool.md)

## DEC-093: The default dialogs are styled by a constructed stylesheet

The owner asked for nicer default dialogs. Inline CSSOM styles (DEC-054) cannot express
hover, `:focus-visible`, `::backdrop`, media queries (360 px, `prefers-reduced-motion`)
or "hidden stays hidden", and a page could change them only through the custom
properties.

- The look is one constructed stylesheet (`DIALOG_CSS` in `ui.ts`), adopted once per
  document into `document.adoptedStyleSheets` next to the page's own sheets. Constructed
  stylesheets are not subject to `style-src`, so a strict CSP still needs no exception
  (checked in headless Chrome with `style-src 'self'`: no violation, rules applied).
  Where they are not supported, the dialogs keep the browser's default look.
- Every selector has the specificity of one class (the rest in `:where()`), and the
  rules are not in a cascade layer. A layer was tried first and dropped: any unlayered
  rule of the page would win, so a common reset (`* { border-width: 0 }`,
  `button { background-color: transparent }`) or a page's own `button { … }` took the
  primary button's fill and every border. With one class, element rules of the page do
  not reach in, and a page rule with two classes (`.tab-mcp-dialog .tab-mcp-primary`)
  wins. A page that writes its overrides inside a layer loses to the dialogs' rules; the
  README says to write them outside layers.
- The rules for states (hover, focus, disabled) and for the primary and danger buttons
  add two elements (`html dialog.tab-mcp-dialog :where(…)`, `html button.tab-mcp-primary`):
  0,1,2. That beats the page's `button:hover { … }`, `button:focus { outline: none }` and
  `button:disabled { opacity: 1 }` (0,1,1), and a page rule with two classes (0,2,0)
  still wins (review of PR 34).
- The commands in the help name the server by a label that every shell reads as one
  plain word (NFKD without marks, lower case, runs of anything but `a-z0-9_-` as `-`,
  no `-` at either end, at most 40 characters, else `tools`), not by a quoted name.
  Quoting cannot be right for POSIX shells, PowerShell and cmd.exe at once (review of
  PR 34: a newline, `'$ & calc & '` in cmd.exe, `'\''` in PowerShell, typographic
  quotes, a leading `-`). The address goes into a command only if `new URL(...).href`
  has nothing but `[A-Za-z0-9.:[]/_~-]` after `http(s)://`; otherwise the help shows the
  steps without commands.
- `--tab-mcp-*` custom properties change single values; the library never declares them,
  only reads them with a default, so a value on `:root` reaches the dialog. Internal
  values are `--_tab-mcp-*`.
- Neutral defaults: system colours (`Canvas`, `CanvasText`) and mixes of the text
  colour, so the dialogs follow the page's `color-scheme`; the primary button is the
  text colour filled. One primary per state: Copy the address, Done, and in the
  confirmation "Don't allow" (the focused, safe choice), not Allow.
- Inline styles stay only where they matter without the stylesheet: the arguments wrap
  (also long words) and scroll, and the code is selected as a whole.
- The stylesheet lives in the lazily loaded UI chunk (3.8 KB to 6.0 KB gzipped, with the help's commands, Codex and the review fixes of PR 34); the
  core is unchanged.

## DEC-097: Session-slot protection is deferred

Owner decision of 2026-10-25, on iteration 11 finding 10 (architecture F4). `/tab`
admits any client that sends an allowed `Origin` and a well-formed secret. A browser
cannot forge `Origin`, any other program can. With 500 slots per instance and 5 per IPv4
address or IPv6 /64, a program on about 100 /64s holds every slot with idle WebSockets,
and real pages get `too_many_sessions`. It is a few hundred quiet connections, not a
flood, so a CDN in front does not see it.

- Not fixed now. The two candidate fixes, for when it is taken up:
  1. a quota per site (a share of `maxSessions` per configured site, so forged origins
     of one site cannot take the slots of another; it does not help a relay with one
     site);
  2. when the instance is full, evict the oldest session that never paired and has no
     grants, instead of refusing the newcomer (a real page that is paired or has grants
     is never evicted; an attacker's idle sockets are the first to go, but the attacker
     can keep reconnecting, so it turns a lockout into churn).
- Documented as a known limit in `docs/self-hosting.md` ("Known limit: session slots"),
  with what an operator can do meanwhile (watch `tab.refused` `max_sessions`, block
  networks at the proxy, lower the per-IP limit). Iteration 11 task 10 stays open.

## DEC-098: The address id in the `/tab` URL, for several instances

**Withdrawn by DEC-198.**

Owner decision of 2026-10-25 on the architecture note of iteration 11 (F9): carry the
address id (never the secret) in the tab's URL, so that others can run several relay
instances behind a load balancer that routes by address. The relay still does not
coordinate instances, and no distributed store is built.

- **URL shape: `/tab?a=<id>`**, not `/tab/<id>`. A query parameter is naturally optional
  (libraries up to 0.7 send none), keeps the one route `/tab` that every proxy rule, CDN
  path rule and the WebSocket docs name, and nginx (`$request_uri`), Caddy
  (`{query.a}`) and HAProxy (`url_param(a)`) read it without rewriting. A path segment
  would need a second route and would not have been optional for proxies matching
  `location = /tab`. The cost: a CDN that routes by path only cannot route `/tab`; the
  edge-function route works for those.
- **How the library gets the id:** the derivation (DEC-027, `base32(sha256(secret))`) is
  public, so the library computes it with `crypto.subtle.digest` before it opens the
  socket. It lives in the lazily loaded chunk (`address.ts`), so the core stays within its
  size budget. Without Web Crypto (a page on plain `http:` other than localhost) or if
  it fails, the URL has no id: a single relay accepts that, only a load balancer cannot
  route it.
- **Checks:** a malformed `a` (not literally 52 characters of `[a-z2-7]`; percent-encoding is refused so that the relay and a load balancer read the same id, review of PR 38) or a repeated one gets
  HTTP 400 `bad_address` before the upgrade. In `hello`, an id that is not the one of
  the secret gets `error` `address_mismatch` and close 4009 (new), before the address is
  claimed, so the address's open session is not replaced and no session opens. The
  check is routing integrity, not security: an id is not a credential. Without it a
  session for one address could sit on the instance of another, where its MCP requests
  never arrive. The library maps 4009 to `policy` (not retried): only a bug causes it.
- **Old clients:** the parameter stays optional at least until relay 1.0; the changelog
  will announce it a release ahead if it ever becomes required.
- **The id on every request that needs the address's instance**, where it was cheap:
  - `/a/<id>/mcp` and `GET /authorize` (`resource`) already had it;
  - the pairing form now posts to `/authorize?a=<id>` (the relay ignores the parameter;
    the pending request is found by `request_id` as before);
  - the OIDC `state` is `<id>.<random>`: the provider sends it back to the fixed
    `/authorize/callback`, whose redirect URI cannot vary. The provider sees the address
    id; that is acceptable, since the id is not secret (it is the MCP URL the user gives
    away) and the provider is the site's own sign-in;
  - the authorization code is `<id>.<random>`: codes live in memory for 60 s and the
    code grant reads the page's session (identity binding), so the exchange must reach
    the issuing instance. It is in the form body, so only a load balancer that reads the
    body (HAProxy `req.body_param`, an edge worker, OpenResty, Envoy) can route it; nginx
    and Caddy cannot. A code is single-use and bound to PKCE, so the prefix costs nothing.
  - Not carried: access and refresh tokens. A leaked token would then name its address;
    refreshes and revocations work on any instance with a shared store.
- **What is per process, and what routing does to it:** tab sessions, waiting requests,
  the last site seen per address, pending authorizations and the form's CSRF secret,
  pairing codes, OIDC flows and codes all belong to one address and work per instance
  once routed. The `jti` replay cache works too: an assertion's audience is one address,
  so a replay elsewhere is refused by `aud`. Per-address rate limits work; per-network and
  per-grant limits become per instance (up to N times the allowance). CIMD, provider and
  JWKS caches are per instance. Grants and token hashes need a shared `TokenStore`
  (embedding the relay; the SQLite file cannot be shared). A revocation on another
  instance (`/revoke`, refresh reuse) reaches the page's list of apps only on its next
  connect; the tokens stop at once.
- **Operations:** a consistent hash; no failover for routed requests (a tab that moved
  to a stand-in stays there when its instance returns, and its AI app's requests go to
  the original); after changing the set of instances, restart each once so open
  WebSockets follow the new hash. Examples for nginx, Caddy and HAProxy in
  `docs/self-hosting.md`, "Running several instances". Not tested against a real load
  balancer in this repository; the configurations are written from the products' docs.
- **Not done, for later:** routing `/token` by URL would need a per-address issuer
  (`https://<relay>/a/<id>` with its own `token_endpoint`), which changes the issuer of
  every grant and every client's stored metadata. Keeping codes in the token store would
  let any instance exchange them, but the identity check still reads the page's session
  and every custom store would need a new record kind.

## DEC-099: `/healthz` checks the token store

Owner decision of 2026-10-25 (iteration 11 architecture note): `/healthz` should say
whether the token store answers, not only that the process runs.

- One read of a key no token has (`hashToken("tab-mcp /healthz probe")`), with a
  one-second deadline. Failure is `503` with
  `{"status":"unhealthy","reason":"store_unavailable"|"store_timeout","version":…}` and
  `no-store`; never the error, whose message can carry a connection string. The log line
  `health.store` carries the error's name or `timeout`.
- `/healthz` needs no token, so a flood must not become store load: one probe at a time,
  and its answer is reused for a second. While a read that missed its deadline still
  hangs, a new one starts only every 30 seconds (the answer meanwhile is
  `store_timeout`): a store that lost one command, for example during a reconnect, is
  healthy again within 30 s, and one that hangs for good holds one more pending read per
  30 s (review of PR 38; the first version waited for the lost read forever). A store
  that throws synchronously counts as `store_unavailable`, like a rejected read.
- 503 rather than 200 with a flag, because platforms and load balancers read the status.
  The guide says to use it for readiness and alerts: restarting the relay rarely helps a
  store that is down and ends every tab session, so a liveness probe should allow several
  minutes of failures.

## DEC-094: No backend-signed address claim (owner)

Owner, 2026-10-25, on step 3 of iteration 10. The architecture review of 2026-10-24
suggested a "proof of page": the site's backend signs a short JWT for the address, the
relay accepts a claim of the address only with it, and `/authorize` shows the origin as
verified only then. Not built.

- Without a signed-in user it proves nothing. The backend cannot tell its own page from
  a program calling the same endpoint (CORS binds browsers only), so an endpoint that
  signs for anyone signs for an impostor too, and for an attacker's own address shown as
  "verified". It would not make the origin on `/authorize` trustworthy (architecture F2)
  either.
- With a signed-in user it can work (the backend keeps or derives the secret per user and
  signs a single-use claim per `hello`), but identity binding (DEC-075 onwards) already
  gives most of it: a bound session needs a fresh assertion from the backend, and a copied
  secret gets nothing. The only case left is "the AI app pairs with the code, yet the
  address is tied to the site's backend", for sites with accounts whose AI app users do
  not sign in. That does not justify a second signing flow next to identity binding.
- Instead, the docs name identity binding as the protection for pages with accounts, and
  say plainly what a copied secret gives (threat model, asset 4 and A4) and that the
  origin on `/authorize` is reported, not verified (threat model A11, `SECURITY.md`).

## DEC-095: A replaced tab tells a sibling tab from an impostor (owner)

Owner, 2026-10-25 (iteration 10). The newest session for an address wins, so a second tab
of the same page and a program with a copied secret both end the page's session with
`replaced`. The first is the usual, harmless cause; the second means every paired AI app
now talks to the impostor.

- Tabs that share the secret share a `BroadcastChannel` named after the secret's storage
  key (`<key>#tabs`: relay origin and server name, or `storageKey`). A connection posts
  `{ type: "claimed" }` once the relay's `session` arrived, and listens while it is open.
  Nothing else goes on the channel: never the secret or the address. With
  `storage: null` every tab has its own address, so there is no channel. The first
  version posted a `claim` at the WebSocket open, before the relay accepted anything, so
  a sibling whose `hello` then failed (rate limited, a dead socket) made a takeover in the
  next 10 seconds look harmless (review of PR 39); a sibling now speaks only once it holds
  the address.
- A replaced connection that heard `claimed` within 10 seconds reports `replaced` with
  `detail: { sibling: true }`, else `{ sibling: false }`. Without `BroadcastChannel`
  nothing is heard: unknown counts as `false`, so the page warns. The sibling's `session`
  and this tab's `bye` leave the relay together, so the message usually comes after the
  `bye`: a connection that heard none yet waits up to 1 second for it. Only the event
  waits: the session ends at the `bye` itself, `disconnected` comes at once and
  `newAddress()` sees the takeover from then on, so nothing in that second talks to a dead
  socket (review of PR 39). `replaced` therefore comes after `disconnected`. The detail
  used to be `null`; listeners that ignore it work as before.
- The default UI, once the page has opened the connect dialog, closes that dialog and
  shows a notice: "Opened in another tab" for a sibling, otherwise "Another tab or
  program took over this page" with "New address". A page that never opened the dialog
  (its own UI, or `connect({ resume: true })` only) gets no notice from the library; it
  has the event.
- `newAddress()` after a takeover (whenever the last session ended `replaced` and none
  started since, whatever the state) first takes the address back with the old secret and
  the new `hello.revokeAll`: the relay revokes every grant of the address in the same
  step as it hands the address over, before it lists the grants for `session`, which
  then lists none. Only that confirmation lets the page rotate the secret. The first
  version sent `grants.revokeAll` after the `session`; an impostor that claims the
  address again the moment it gets `bye` won that race whenever it was nearer the relay,
  the frame was dropped with the ended session, and the page rotated and reported success
  with the hijacked grants alive (review of PR 39). Taken over again before the
  confirmation, `newAddress()` rejects with `reason: "replaced"`, keeps the secret, and
  the next call takes it back again; the notice says so. A relay of 0.4 or older ignores
  the field and lists the grants: the page then sends `grants.revokeAll` and resolves only
  once a `grant.removed` came for each, rejecting if the session ends first. Its
  reconnect is `connect({ resume: true })`, since it runs after round trips, when the
  user activation may have expired.
- What it does not protect: script on the page's origin can post `claimed` and make a
  takeover look harmless. Such script can read the secret and change the page anyway, so
  the channel gives it nothing new. A page with a `storage` that tabs do not share (say
  `sessionStorage`) shares the channel without sharing the address, so a sibling that
  connects within 10 seconds of an unrelated takeover makes it look harmless.
- Size: the channel code is in the lazily loaded connection chunk, the notice in the UI
  chunk. To make room in the core, the tools allowed with "Always allow" moved to the UI
  chunk too (only its dialog adds them; it prunes them on `grantschange` and
  `toolschange`). Against main with DEC-098 (core 5 556, connection 12 580, UI 6 178
  bytes gzipped): core 5 486 of 5 632, connection 12 974, UI 6 989.

## DEC-096: "Always allow" is opt-in (owner)

Owner, 2026-10-25, on finding 3 of iteration 13 (architecture F5). "Always allow" in the
default confirmation let a consequential tool run without asking for one AI app until a
reload or a disconnect. It lifts the only brake at run time, which is what a prompt
injection needs, and the relay cannot add one: its single OAuth scope `tools` covers
every tool of the page, so consent per tool is the page's.

- New option `alwaysAllow` on `TabMcp` (and so on `TabMcpProvider`), default `false`. The
  confirmation then shows only "Don't allow" and "Allow"; with `true` it shows "Always
  allow" and its note as before (same scope: per AI app and tool, until a reload or a
  disconnect).
- A narrower scope instead of opt-in (a time limit, a number of calls) was not chosen: it
  would still be on for every page by default, and a page that wants it can turn it on.
- A visible change for pages that relied on it; the changelog says so. The test page of
  `test/e2e` turns it on, so its end-to-end test still covers it.

**Amended by DEC-200:** still opt-in, but `alwaysAllow: true` keeps an allowance until
the app is disconnected (in `storage`), `"until-reload"` is the old scope, the connect
dialog adds "Allow everything, no questions asked", and pages get the allowances as an
API (`./allowed`).

## DEC-107: No development pairing endpoint; tests pair in-process (owner)

Owner, 2026-10-31, on item 5 of the comparis game feedback
([research/feedback-comparis-game.md](research/feedback-comparis-game.md)): a page's
end-to-end tests wanted a token for its address without a person typing the pairing code.

- No endpoint that turns an address and a pairing code into a token, not even behind a
  development setting. The token would belong to no AI app (no CIMD client id), and it
  would skip the consent page, PKCE and the binding that refresh, revocation and
  `private_key_jwt` (DEC-106) rely on: a second way to issue tokens in the production
  image, one setting away from being on.
- Tests run the relay in their own process instead: `@ractive-ch/tab-mcp/testing`
  exports `startTestRelay()` and `tokenFor()`, which writes a token into the relay's
  store as if an AI app had paired (iteration 16).
- A command that pairs against a running relay through the real OAuth flow (a published
  client metadata document with a loopback redirect, the code read from the page) needs
  no relay change; it is built only if someone needs it.

## DEC-108: Chrome and Edge extensions are pages (`chrome-extension://<id>`)

2026-11-04, iteration 17. Overmark, an annotation extension in its own repository, offers
its tools through tab-mcp from its side panel. The relay accepted only `http:` and
`https:` origins in its lists, so an extension could connect only to an open relay
(`TAB_MCP_ALLOWED_ORIGINS=*`).

- `TAB_MCP_ALLOWED_ORIGINS` and `TAB_MCP_SITES` accept `chrome-extension://<id>`, the id
  being 32 letters a to p, stored in lower case without a trailing slash: what Chrome
  sends in `Origin` from an extension page. The header is compared exactly, as for
  websites. The public URL stays `http:`/`https:`.
- Websites cannot send that origin, so listing an extension admits its pages and no
  website, the same protection a website's origin gives. The id is no proof of the
  publisher: an unpacked extension keeps a stable id only through a public `key` in its
  manifest, which anyone can reuse in their own browser.
- `moz-extension://` and `safari-web-extension://` are refused with the reason: Firefox
  and Safari give every installation its own id, so a list cannot name them. A relay
  that wants them anyway is an open relay (`*`).
- A content script is not an extension page: its requests carry the website's origin.
  Extensions connect from a side panel or another page of their own; the docs say so.
- Each store gives an extension its own id (Chrome Web Store, Edge Add-ons): an
  extension in both is two sites with the same name.
- The pairing page calls such a page "the browser extension `chrome-extension://<id>`"
  (after the site's name when one is configured), since the id alone means nothing to a
  user; on an open relay the same wording names `moz-extension://` and
  `safari-web-extension://` pages.
- Identity binding stays allowed for an extension's site; it needs a backend that signs
  tab assertions for the extension's user, so `code` is the usual choice.

## DEC-109: The browser extension "tab-mcp for Chrome" lives in this repository (owner)

2026-11-08. A Chrome extension brings tab-mcp to sites that do not build it in
([design](/design/extension.md)): it bridges a page's WebMCP tools and runs tools an AI
app builds for a site.

- Name: **tab-mcp for Chrome**. It is the other half of tab-mcp (the library for sites
  that build it in), so it carries the same name; "for Chrome" keeps it apart from the
  library and from the unrelated "Tabs MCP" extension in the store.
- No domain of its own: the docs are at `ractive.ch/tab-mcp`.
- Package `packages/tab-mcp-extension` in this workspace, private on npm, using
  `tab-mcp-client` from the workspace, so a change to the client and the extension is one
  pull request tested together.
- Its own version and tags (`extension-v<version>`), published to the Chrome Web Store;
  relay and client releases stay as they are. Its end-to-end tests run in CI only when
  the extension or the client changed.

**Partly superseded by DEC-114**: the extension is the WebMCP bridge only; it does not run
tools an AI app builds.

## DEC-110: Overmark's element matcher is copied, not shared, for now (owner)

2026-11-08. Recipes find elements again after a site changes, as Overmark's marks do.
The matcher (`match.ts`, `candidates.ts`, `element.ts`, `classes.ts`, `shadow.ts`, the
element types and their tests) is copied from `ractive/overmark` into the extension,
each file naming its source and commit. The copy is published here under MIT. The two
copies will drift; a shared package can replace them later if keeping them in step
costs more than it saves.

**Superseded by DEC-114** (recipes dropped; no matcher is copied).

## DEC-111: Tools an AI app builds are recipes, never code

2026-11-08. A tool the AI app builds for a site is a JSON recipe: inputs and steps from a
fixed list (`fill`, `select`, `check`, `click`, `press`, `wait`, `read`, `scroll`,
`navigate` on the same origin), with element targets found by the matcher. The extension
runs it; nothing the AI app writes is ever run as JavaScript.

- The Chrome Web Store forbids remotely hosted code in Manifest V3 extensions; code an
  AI app writes at run time would be exactly that.
- A recipe runs with the user's session on the site. Steps from a fixed list can be shown
  in words before the user saves a recipe or runs a consequential one; generated code
  could not be judged that way.
- Generic acting tools (`click`, `fill`) are not offered on their own: every action on a
  page is a step of a recipe the user can read first.

**Superseded by DEC-114** (recipes dropped). Its reasons are the bar for user scripts
(iteration 24).

## DEC-112: WebMCP access from an extension is tested first (owner)

2026-11-08. Whether an extension can list and call a page's WebMCP tools
(`document.modelContext.getTools()` and `executeTool()`), from its content script or
from the page's own world, and register tools for a page, is not settled by the draft.
Iteration 18 tests it before the extension is built, and its decision (DEC-113) shapes
the bridge (iteration 20) and whether recipes are also registered through WebMCP
(iteration 22).

Recipes and iteration 22 were dropped later (DEC-114).

## DEC-113: The WebMCP bridge runs in the content script; recipes are not registered through WebMCP

2026-11-08. Iteration 18's spike ([research](/research/webmcp-from-extension.md)) found
that in Chrome 156 a content script reaches a page's tools on the native
`document.modelContext` (`getTools()`, `executeTool()`, `toolchange`), also when the page
turns WebMCP on with an origin trial token, and that a tool it registers is the page's.

- **The bridge (iteration 20) uses the content script only**: no main-world script and
  no message channel through the page. A page that replaces `document.modelContext` in
  its own world cannot forge the object or the answers the bridge sees.
- **What Chrome leaves out, the bridge brings**: `page.<name>` tools are registered with
  the page's `inputSchema`, so `tab-mcp-client` validates arguments (Chrome does not);
  each call has a timeout (none of Chrome's own showed in 30 s) and passes the AI app's
  cancel on as the abort signal. The string `executeTool()` returns becomes one text
  block, marked untrusted; a string that is the JSON of an MCP result (`{"content":
  [...]}`, what `@mcp-b/global` pages return) is unwrapped into its content blocks. No
  `structuredContent`: Chrome 156 drops `outputSchema`.
- **Top frame first.** Tools of a cross-origin frame are in that frame's own list only
  (when the page gives it `allow="tools"`), so reaching them needs the content script in
  every frame; that waits until a page needs it.
- **Pages with only the polyfill** (`@mcp-b/global` without native WebMCP) are not
  bridged: their tools exist only in the page's world, on an object the page controls.
  With native WebMCP on, the polyfill registers on the native object and works.
- **Recipes are not registered through WebMCP, for now (owner).** The content script
  could register them (they would run there), but then the page itself can run them
  with inputs of its choosing, and its scripts see their names, descriptions and inputs:
  that the user has the extension, and which tools they built for the site. The gain is
  small: only agents inside the browser would use them, and the AI app gets recipes
  through the relay anyway. If in-browser agents become common, it can come back as an
  option per site. Names are one list per document and the first to register keeps a
  name (both ways fail with `InvalidStateError`), which such an option would have to
  handle.
- **Tests**: Chrome for Testing has WebMCP behind `--enable-features=WebMCP`, headless
  included; `test/webmcp-spike/webmcp-canary.browser.test.ts` keeps the findings as a canary, so a
  Chrome change shows.

Recipes were dropped altogether later (DEC-114).

## DEC-114: The extension is a small WebMCP bridge; recipes are dropped (owner)

2026-11-08. Tools an AI app builds for a site (recipes, iterations 21 and 22) are dropped,
with the reading and acting tools they needed. A recipe only pays off for tasks that come
back on the same site, or for AI apps other than Claude: for everything else, an agent in
the browser does the job (Claude in Chrome), and guides for it, such as SiteSkills'
per-site `SKILL.md` files of selectors and flows, give most of a recipe's benefit without
an extension.

- The extension is the WebMCP bridge only: the skeleton with `page_info` (iteration 19),
  the bridge (iteration 20), the release (iteration 23). It matters only on sites that
  turn WebMCP on; it is an early entry for when WebMCP spreads.
- DEC-110 (Overmark's matcher copied) and DEC-111 (recipes, never code) lapse with the
  recipes. The iteration files 21 and 22 are removed; git history keeps them.
- Whether an AI app may give a site tools through user scripts (`chrome.userScripts`),
  code the extension did not ship, is an experiment of its own (iteration 24); DEC-111's
  reasons (the Chrome Web Store's rule on remote code, steps the user can judge) are the
  bar it has to clear.

## DEC-115: The client library can also register its tools with WebMCP (owner)

**Amended by DEC-222:** the mirror is on by default; a page turns it off with
`webmcp: false`. "Off by default" below no longer holds.

**Amended by DEC-209 and DEC-215:** consequential tools are mirrored too, and the page's
dialog that this entry calls weaker against an agent in the browser is not shown for any
WebMCP call the tab-mcp browser extension did not vouch for; the page's `onConfirm`
decides such a call in code.

2026-11-08. When a page asks for it (`webmcp: true`), `tab-mcp-client` registers its tools
also with `document.modelContext.registerTool()` where the browser has native WebMCP
(iteration 25), so agents in the browser can use them. MCP Apps' SDK does the same for
the tools of its views since ext-apps#829; agents that read `document.modelContext` are
arriving ([adoption](/research/webmcp-adoption.md)).

- **Off by default.** Mirroring makes the page's read-only tools answer every in-browser
  caller without pairing; a page should choose that. The owner asked for the feature; the
  default follows the review of the plan and is open to the owner.
- **Consequential tools only when named.** An agent in the browser often drives the tab
  it calls into and can click Allow in the page's own dialog, so that confirmation is
  weaker against it than against a remote AI app. A consequential tool is mirrored only
  when its registration says `webmcp: true`. "Always allow" never applies to WebMCP
  callers.
- WebMCP calls get the same argument check as AI app calls, and the caller type says
  which of the two it is.
- Only the native object is used (through `Document.prototype`'s getter, not a
  polyfill's own property); a name already taken keeps its owner.

## DEC-116: The extension's connection lives outside the side panel (owner)

2026-11-09. The connection to the AI app (`TabMcp`, the bridge) moves out of the side
panel, so it stays while the panel is closed (iteration 26). The side panel becomes a view
and the place for settings, pairing and questions.

- Where: the service worker if a WebSocket keeps it alive (Chrome 116+) and the library
  runs there without a document; else an offscreen document. The iteration's spike
  decides.
- Decided by the spike (2026-11-09): **the service worker**, no offscreen document. The
  library runs there: its address secret in a write-through cache over
  `chrome.storage.local` (`storage` option), `connect({ resume: true })`, no `document`
  needed; the bundle, built without splitting, has no dynamic `import()` left, which a
  service worker would refuse (a unit test checks it). The relay's heartbeat (a ping
  every 25 s, answered) keeps the worker running on a quiet connection: with nothing
  attached to it, Chrome 156 kept it 70 s and more while connected and stopped it within
  70 s once AI access was off (`TAB_MCP_E2E_IDLE=1` in the end-to-end tests). An alarm
  wakes it once a minute while AI access is on, should the connection be down after a
  sleep. So no `offscreen` permission and no review question about its reason.
- A tool that asks first asks in the side panel of the tab's window when it is open and
  focused, else in a Chrome notification; no answer in time is Don't allow. Read-only and
  "allowed" tools run as before. The extension asks itself: the library's dialog draws
  into a page nobody would see.
- Commands and the state go only over the side panel's own port, never from content
  scripts. AI access turns on only on the panel's command, or at a start when the user
  left it on.

## DEC-117: Pre-release review fixes of the relay

2026-11-09, branch relay/review-fixes, on the pre-release review of the relay before every
user of the Chrome extension (one session held open while AI access is on) uses it.

- **A revoked grant reaches nothing more.** A revocation (the page's Disconnect, "revoke
  all", "New address", `/revoke`, refresh-token reuse, identity binding) ends the grant's
  requests in flight and listen streams on the page's instance (401 / an error event with
  `-31009`, `http.cancel` to the page). A request that waited for its page checks its
  token in the store again before it is forwarded, and the instance remembers its own
  revocations for two minutes and checks them right before every forward, so a request
  authenticated a moment before the revocation does not slip through. Every exchange
  carries its grant id.
- **A grant dates from its authorization code.** `grantCreatedAt` is the code's issue time,
  so the address tombstone of a later "New address" or "revoke all" refuses the code, also
  when the revocation happened on another instance; those two also drop the address's
  pending `/authorize` requests and codes. A sign-out leaves the pending requests, so the
  browser is told that nobody is signed in.
- **Pairing by whoever holds the secret is documented, not fixed.** The session holding an
  address is the page to the relay, gets its pairing codes and can pair an AI app of its
  own, which later reaches the real page. No relay mechanism; identity binding prevents
  it (threat model A4).
- **Session slots.** IPv6 sessions count per /64 and per /56 against the same
  `maxSessionsPerIp`: one subscriber often has a /56, and the /64 count let it open 256
  times the limit. A /56 shared by many users (some mobile networks) is treated like one
  IPv4 address behind NAT. A session that never had a grant, never sent `pairing.start`,
  never had its user signed in and never got a request is closed after
  `unpairedIdleTimeoutMs` (10 minutes, `TAB_MCP_UNPAIRED_IDLE_TIMEOUT_S`) with `bye idle`
  / 4002. Chosen over closing every unpaired session: a page waiting with its pairing
  dialog open, or with a grant, is never closed early. A page with AI access on and
  nothing paired that never opened the dialog is closed; the extension's alarm connects it
  again within a minute, a web page shows it is disconnected (the library does not
  reconnect after `idle`). It raises the cost of holding slots; a program that sends
  `pairing.start` still holds them (DEC-097 stays open).
- **The per-address guess cap fails closed.** Only wrong guesses are charged (a right
  code is refunded). The per-address limiter drops only buckets that have refilled when
  full (100 000 keys) and refuses new keys otherwise, so churning keys cannot reset a
  drained bucket; its keys are addresses with a live code and an open request. The
  per-address-and-network share keeps evict-oldest (review of PR 94): keyed by address
  and /64, a single /48 could fill it, and failing closed there would refuse everyone's
  first guess, while an evicted bucket only lets one network use more of an allowance
  the per-address cap still limits. A full limiter sweeps again only once its earliest
  bucket can be full.
- **`/token` and `/revoke`: failures per IP, and a ceiling.** Failed requests (client
  errors, not 503) per IP: 30, then 1/s; past that a failing request is answered 429, a
  succeeding one never (review of PR 94: refunding successes still let stale tokens of a
  shared egress block everyone's refreshes). Every request per IP, never refunded: 600,
  then 20/s. Access tokens live an hour, so 20/s covers about 72 000 connected users of
  one AI app per egress address; it bounds work and store writes, also a holder of many
  grants rotating through them (`#refreshesPerGrant` keeps only 10 000 keys). Not keyed
  by `client_id`: any request can name a well-known client's id and would use up its
  allowance.
- No defaults changed besides the new unpaired timeout; `maxSessionsPerIp` stays 5, and
  `docs/self-hosting.md` says how to size the session limits for always-on users.

## DEC-118: The setup steps per AI app are public, in an entry of their own

2026-11-10, branch client/setup-instructions. The connect dialog's "How do I add it?"
(the steps for Claude, ChatGPT, Claude Code and Codex, with commands to copy) were
internal to the UI chunk; tab-mcp for Chrome's pairing box only linked to the guide, and
Overmark wants the same steps in its own UI.

- **`@ractive-ch/tab-mcp-client/setup`**, beside `./visible`, not the core:
  `setupInstructions(serverName, address)` returns `SetupInstruction[]` (`id`, `app`,
  `text`, optional `command` and `note`, the note's parts `{ text }` or `{ code }`), and
  `SETUP_GUIDE` is the guide's address. Exported from `.` it took the core from 5,489 to
  6,304 B gzipped (the module itself and a shared chunk the UI imports too), over the
  6 KB budget (DEC-103). As its own entry the core is unchanged; the UI chunk grows by
  about 60 B gzipped (object keys instead of a tuple). Not in the CDN build, like
  `./visible`.
- **Objects, not the dialog's tuple**: readable for consumers, and `id` (`claude`,
  `chatgpt`, `claude-code`, `codex`) is stable while `app`, the name as shown, may change.
  `command` is absent, not `undefined`, when there is none.
- **The shell rules stay** (review of PR 34): `commandName` and `commandAddress` move to
  an internal module (`command.ts`), not exported; a command exists only when the
  address is shell-plain, so every command is safe to show and run.
- The dialog renders from `setupInstructions` and looks and behaves as before.

## DEC-119: How the client library mirrors its tools into WebMCP

**Amended by DEC-215:** a WebMCP call gets no confirmation from the library at all (only
the page's `onConfirm` decides), so the dialog described below for WebMCP callers ("An
agent in this browser", Don't allow and Allow, the delay) is gone, and with it
`ui.strings.clientWebMcp`.

2026-11-12, branch client/webmcp-mirror (iteration 25, DEC-115). Choices the plan left
open, and what Chrome 156 showed (`--enable-features=WebMCP`): `registerTool()` returns
a promise and rejects a taken name with `InvalidStateError`, a frame without
`allow="tools"` with `NotAllowedError`, an already aborted signal with `AbortError`;
an abort unregisters at once; `execute` gets `(input, { signal })`; `ModelContext` is a
global and `Document.prototype.modelContext` a getter; `@mcp-b/global` 6.0.3 installs an
own `document.modelContext` and leaves the getter alone.

- **The per-tool option overrides in both directions, under the switch.**
  `RegisterToolOptions.webmcp`: `true` mirrors a consequential tool, `false` keeps any
  tool out, absent mirrors what is not consequential. Without `TabMcpOptions.webmcp` it
  does nothing. `useTool` takes it as a third argument; a change registers again.
- **Rejections as the plan says, though Chrome hides them.** A WebMCP call rejects with
  `TypeError` (arguments), `NotAllowedError` (declined), `AbortError` (cancelled),
  `InvalidStateError` (gone), what `execute` threw, or an `Error` with the text of an
  `isError` result. Chrome 156's `executeTool()` turns every rejection into
  `UnknownError: Tool was executed but the invocation failed`, so the agent learns
  neither why nor what to change (saturnus resolves with `{ error }` instead for this
  reason). Left as planned: the names are the WebMCP way, and other agents or a later
  Chrome may pass them on; the browser test keeps Chrome's behaviour as a canary. Open to
  the owner. Replaced in client 0.13.1 by error results (DEC-120).
- **Any failed registration is tried once more, a task later**, not only a duplicate
  right after an abort: Chrome unregisters at once, so the retry is for implementations
  that do it later, and telling those cases apart costs core bytes. A failure after the
  retry warns once per tool name per `TabMcp` and stays: the tool is not tried again
  until it is registered anew.
- **Signals.** Each mirror's `AbortController` withdraws its registration only. A call
  gets the browser's own `signal` as `execute`'s `signal` (a fresh one if the browser
  gives none); a running call is not aborted when its tool is unmirrored, as through the
  relay.
- **Calls that never start.** A call of a tool that left the registry before it started
  (for example refused by the validator the call itself loaded) rejects with
  `InvalidStateError`, and input that is not an object with `TypeError`, both without
  `toolcall`/`toolcallend`, as an unknown tool through the relay gets none.
- **The confirmation** names the caller "An agent in this browser", offers only Don't
  allow and Allow (also with `alwaysAllow: true`) and keeps the delay before Allow; an
  `onConfirm` sees `client.kind === "webmcp"`.
- **The attribute** lists the names of every `TabMcp` of the page (module-level), set
  before the native registration and cleared after the abort or a failure, so tab-mcp
  for Chrome never sees a mirrored tool as the page's own. Once mirroring is on it is
  always there, empty when nothing is mirrored.
- **Size: the mirror is in the core.** The core went from 5,490 to 6,121 B gzipped, 23 B
  under the 6 KB budget (DEC-103); the call path (check, confirm, run) is one function in
  the lazy chunk that the MCP handler uses too (`runCall` in `mcp.ts`). The next feature
  in the core will need the mirror in a lazy chunk (loaded when `webmcp: true` finds
  native WebMCP) or a new budget.
- **tab-mcp for Chrome** keeps `webmcp` off; its confirmation declines any caller that is
  not an AI app through the relay, which cannot happen there today.
- **Tests**: unit tests against a fake `ModelContext` behind a `Document.prototype`
  getter (`capture()`, internal to `webmcp.ts`, takes the getter again for them), and a
  browser test in Chrome for Testing 156 (`test/webmcp.browser.test.ts`).

## DEC-120: WebMCP calls resolve with an error the agent can read (owner)

2026-11-12, branch client/webmcp-error-results, for client 0.13.1. Replaces DEC-119's
rejections. Chrome 156's `executeTool()` hands the agent every rejection of `execute` as
`UnknownError: Tool was executed but the invocation failed`, without its name or
message, so an agent could not tell bad arguments from "Don't allow" or a failed tool,
nor what to change. saturnus' `web/ai-webmcp.js` resolves with `{ error }` for the same
reason.

- **Every failure the agent should read resolves** with `{ error: "<message>" }`, which
  the agent gets as JSON text: invalid arguments (the validator's message, as an AI app
  gets it), "Don't allow" (`The user did not allow <tool> to run.`), a tool that is gone
  before or during the call (`The tool <name> is no longer available.`), input that is not
  an object, an error thrown by `execute` (its message) and an MCP result with
  `isError: true` (its text). A tool's own successful result is passed through as before,
  so a tool that returns an object with an `error` key looks the same to the agent; that
  is the tool's choice.
- **A call the browser cancelled still rejects** (`AbortError`): the browser cancelled it
  for its caller (Chrome rejects that caller with its own `AbortError` at once), so
  nobody reads an answer, and a rejection keeps it from looking like a result.
- **A call when the lazy chunk cannot be loaded still rejects** (review of PR 107): a new
  deploy with other chunk names while the page stays open, the network, a Content
  Security Policy. The agent then gets Chrome's bare `UnknownError`; reloading the page
  fixes it. Turning it into an error result belongs in the core (the `import()` there
  failed), and the smallest such fallback took the core from 6,131 to 6,148 B gzipped,
  over the 6 KB budget (DEC-103).
- `toolcallend` keeps the outcomes (`error`, `declined`, `cancelled`) and the MCP result;
  calls through the relay are unchanged. The change is in the lazy chunk only
  (`webMcpCall` in `mcp.ts`); the core is unchanged.

## DEC-121: Navigation tools: the page's origin runs, another origin asks

2026-11-12, branch ext/navigation, iteration 27. tab-mcp for Chrome gets `navigate`,
`go_back`, `go_forward` and `reload` for the tab in front.

- **Only a tab the extension may read now.** Without access the tools answer with
  `page_info`'s access message and do nothing: the AI app cannot steer a tab the user never
  clicked on (or allowed with "Allow on all sites"), and the rule below needs the page's
  origin.
- **Within the page's origin (scheme, host, port) they run; to another origin they ask
  the user first**, through the questions page tools use (side panel of the tab's focused
  window, else a notification), with Allow and Don't allow only: a page's result could
  tell the AI app to open another site, and one click must not become a standing
  permission. The same origin runs because a link on the page could do the same, and the
  extension keeps its access there (Chrome keeps the `activeTab` grant across same-origin
  navigations).
- **Only `http:` and `https:`** addresses, without a user name or password, at most 8192
  characters; relative ones resolved against the page.
- **Back and forward**: a target on the page's origin is known from the content script's
  Navigation API (`navigation.entries()` holds only same-origin entries) and runs at once.
  Any other target is another origin or none, which the extension cannot tell apart
  without history access: it asks as for another origin, saying the address is not known.
  Reload never asks.
- **Access to the new page is not checked up front.** After a navigation to another
  origin without "Allow on all sites" the extension may not read the new page; the
  result says so (`readable: false`, click the icon or allow all sites) instead of the
  tool refusing. The user has just allowed the navigation by hand; refusing would make
  another origin useless without "Allow on all sites".
- **No new permission**: `tabs.update`, `goBack`, `goForward`, `reload` and the tab's
  loading status need none. An open redirect on the page's own origin can still lead to
  another origin without a question (seeing it before it happens would need
  `webNavigation` or `declarativeNetRequest`); the result then shows where the tab
  landed, or that the extension may not read it.

## DEC-122: `serve` is a method of `TabMcp`; the core budget is 6.25 KB (owner)

2026-11-13, branch plan/iteration-28, iteration 28, for client 0.15.0. The owner chose
`mcp.serve(port, options)` over an entry of its own (`serve(mcp, port, options)`) and over
moving the WebMCP mirror into a lazy chunk first.

- The core holds only a stub: `serve` loads the lazy chunk (`#load()`, as `connect()` and
  the first WebMCP call do) and calls `servePort` there (`src/serve.ts`).
- The stub, the optional relay (`noRelay()`, the `hasRelay` getter, the secret store made
  only with a relay) cost 97 B gzipped: 6241 B against the 6144 B of DEC-103. The budget in
  `test/build.test.ts` is now 6.25 KB (6400 B). DEC-119's remark stands: the next thing
  that does not fit moves the WebMCP mirror into a lazy chunk.

## DEC-123: The caller of a served port is `kind: "local"`, "this site's assistant" (owner)

2026-11-13, iteration 28. `ToolCallClient` gets `LocalClient`
(`{ kind: "local", id, name? }`, from `ServeOptions.client`). The owner chose `"local"`
over `"port"` and `"site"`, and the wording "this site's assistant" for the library's
confirmation: `<name or id> (this site's assistant) wants to run <tool>.`, with the
description in the place where a relay's AI app shows its verified host. The name is the
page's own claim; invisible characters in it are shown as escapes like any other name.

## DEC-124: No "Always allow" for a served port (owner)

2026-11-13, iteration 28. As for WebMCP callers (DEC-115): never offered, never applied,
also with `alwaysAllow: true`. A page that trusts its own assistant answers `onConfirm`
itself for `client.kind === "local"`. Offering it later is no breaking change.
Amended by DEC-164: a port gets its own `onConfirm`, and the README advises against
answering `true` for `kind === "local"`.

## DEC-125: `createTunnelFetch` answers with the relay's JSON-RPC errors, as an entry of the client package (owner)

2026-11-13, iteration 28. `@ractive-ch/tab-mcp-client/tunnel` (`src/tunnel.ts`), not a
package of its own: one version and one release process, and it imports nothing from the
page's library (the build test checks that it stands alone, without DOM, under 2 KB
gzipped). A timeout, a closed tunnel, a failed send and an invalid answer become JSON-RPC
errors with the relay's codes (`-31002`, `-31003`, `-31005`, `-31007`) at HTTP 200, or the
last event of a stream that had started, so an MCP client shows the agent an error and
does not send a `tools/call` again. Only an aborted `signal` rejects (`AbortError`).

## DEC-126: How `serve` and the tunnel are built

2026-11-13, iteration 28. What the plan left open or what changed while building it:

- **Files.** The page's end of the tunnel (`createTunnel`, out of `connection.ts`
  unchanged) and `servePort` are in `src/serve.ts`; `src/tunnel.ts` is the public entry
  with `createTunnelFetch`. The plan had the page's end in `src/tunnel.ts`, which the
  entry's name needs.
- **The handler is the caller's.** `createTunnel` takes the `McpHandler`, `send`,
  `maxChunk()` and `error`; the relay connection and each served port make their own
  handler (a port's handler names its one client).
- **Objects, not text.** A port carries the messages as objects (a `MessagePort` clones
  them); `serve` and `createTunnelFetch.receive` do not parse JSON. Whoever bridges to a
  text channel encodes.
- **No `grant` from the caller.** `createTunnelFetch` sends none (its message types have
  no such field), and `serve` builds each request from the fields it checked plus its own
  grant `local:<n>`, so a `grant` on the port never reaches the handler.
- **The timeout runs until the response has ended**, as the relay's `requestTimeoutMs`
  does, not until its first byte as the plan said: `tools/call` answers with a stream
  that starts at once, so a timeout to the first byte would never end a call that hangs.
  `subscriptions/listen` (by its `mcp-method` header) is not limited. On a stream the
  error is the last event when the stream stands between two events, else the stream
  breaks.
- **`error` is never answered** by `serve`, so two ends cannot answer each other for
  ever; `createTunnelFetch` ends the request a `bad_message` names with `-31007`.
- **`mcp.hasRelay`** is public because `ConnectButton` has to know that there is nothing
  to connect, also for a `client` it was handed.
- **`serve` validates in the lazy chunk** (`client.id`, `maxChunk` of at least 64, a port
  with `postMessage` and `onmessage`) and rejects with a `TypeError`.
- **`TunnelPort.onmessage`** is typed as a method (`TunnelPortHandler`), so that a
  `MessagePort`, whose handler takes a `MessageEvent`, is assignable under
  `strictFunctionTypes`; the consumer type check covers it.
- The MCP SDK client 2.4.0's `StreamableHTTPClientTransport` takes `fetch` and works
  pinned to 2026-07-28 through the tunnel (`test/serve.test.ts`).
- **Review of PR 114** (claude 6, glm 1; all fixed). `serve` says `bye` when it closes,
  the protocol's existing message, so the caller's requests end at once with `-31003`
  instead of waiting for their timeout (a listen stream has none); `createTunnelFetch`
  closes itself on it and stays closed. An `http.request` whose id is still in flight
  ends the earlier request, and each `createTunnelFetch` has a random id prefix, so a
  backend's new tunnel over the old port cannot orphan a call. A port is served once at
  a time (`InvalidStateError` otherwise). `requestTimeoutMs` must be below 2^31
  (`Infinity` would fire at once). A failure on a streamed body that is not an event
  stream is the JSON error as the body, not an SSE event.

## DEC-127: A refresh stores the new pair before it marks the old token used

2026-11-13, iteration 29 (review finding RQ 1). A token store failure between
`markUsed` and the new pair answered 503 "try again", and the retry with the same
refresh token was then taken for reuse and revoked the grant: the user paired again
because the disk was full for a moment.

- **Refresh:** `issueTokenPair` first, `markUsed` last. A store failure at any point
  leaves the old token unused, so the retry the 503 asks for succeeds. Tokens a failed
  attempt did store belong to the grant and expire with it or go with its revocation.
- **Race:** of two refreshes with one token both may store a pair now, but only one
  marks the token; the other still ends in reuse detection, which revokes the grant and
  so deletes both new pairs, as before.
- **Code exchange:** when `issueTokenPair` throws, the code becomes usable again
  (`used = false`) and keeps its grant id, so the retry makes the same grant and a token
  the failed attempt stored is not a second grant in the page's list. When the store
  refuses the pair (a tombstone, `undefined`), the code stays burnt.

## DEC-128: Every request body has a deadline; timer settings stop at 2^31-1 ms

2026-11-13, iteration 29 (review findings RS 4 = RQ 2, RQ 3).

- **One body reader** (`src/body.ts`, `readBodyWithDeadline`) for the MCP endpoint,
  `/token`, `/revoke` and the pairing form: `TAB_MCP_BODY_TIMEOUT_S`, then 408 with
  `Connection: close` (an OAuth error at the token endpoints, the error page at
  `/authorize`). It counts bytes while they arrive, so a chunked body is refused at the
  limit, not buffered up to Bun's `maxRequestBodySize` first. DEC-048's deadline existed for MCP bodies only; a stalled form body held
  its socket for as long as the client kept it open.
- **Timer settings** (`requestTimeoutMs`, `keepAliveMs`, `sessionLifetimeMs`,
  `heartbeatMs`, `helloTimeoutMs`, `bodyTimeoutMs`, `sweepIntervalMs`, and the same site
  limits) are refused above 2 147 483 647 ms (about 24.8 days) by `resolveConfig`: Bun's
  timers fire at once beyond that, so a 30-day session lifetime closed every session
  right after it opened. `idleTimeoutMs` and `unpairedIdleTimeoutMs` are compared with
  timestamps, not timers, and stay unbounded.

## DEC-129: Limits on what an unauthenticated party can make the relay do

2026-11-13, iteration 29 (review findings RS 1, 2, 3, 5, 8). Amends DEC-088 and DEC-117.

- **Open authorization requests (RS 1).** DEC-088 said the instance-wide cap of 10 000
  "only affects the network that fills them"; one party with a /48 could fill it and
  stop all pairing. Now a full instance evicts instead of refusing: first the oldest
  request whose page is gone or whose dialog is closed, else the oldest of the network
  holding the most. The per-network caps (10 per instance, 5 per address) count an IPv6
  /56, as sessions do. Not done: dropping an address's requests 60 s after its session
  ended (the reviewer's other suggestion); eviction takes those first anyway, and a
  request kept while the page reconnects still lets "Try again" continue.
- **New client ids (RS 2).** A fetch for a client id the relay has not cached is charged
  to the requesting network (IPv4 address, IPv6 /56) first: 5, then one a minute, at
  `/authorize`, `/token` and `/revoke`, before the overall budget; a fetch the overall
  budget refuses gives the network its token back. `/authorize` answers 429, the token
  endpoints 429 `temporarily_unavailable`, answered like the per-IP ceiling (not counted
  as a failure). Refreshing a document the relay already holds is not charged. Keeping
  the overall budget empty now takes about 60 networks instead of one; the self-hosting
  guide recommends `TAB_MCP_CLIENT_ID_HOSTS`, with which none of this is reachable.
- **Tab control messages (RS 3).** Each session has a budget for every frame except
  `pong` and `http.response*`: 30, then 2 a second. Past it the relay sends
  `rate_limited` and closes with 4008, both reserved in the protocol until now; the
  library already treats 4008 as a reason not to reconnect. A `grants.revokeAll` frame
  within a second of a finished revocation of its address is a no-op, and one that
  arrives while a revocation is under way waits for it (tracked apart from sign-outs,
  which also remember the address, so "New address" right after a sign-out still drops
  the address's open requests). A `hello` with `revokeAll` always revokes, after any
  revocation under way: its `session` message must list only what is left (DEC-095).
- **Client assertions (RS 5).** The reviewer proposed checking `#tokenFailuresPerIp`
  before client authentication; that bucket also counts stale refresh tokens of a hosted
  AI app's users, and checking it first would refuse that app's good refreshes too
  (against DEC-117). Instead, assertions that fail verification count in a bucket of
  their own per network (IPv4 address, IPv6 /56; 30, then one every 2 seconds), checked before the metadata and keys
  are loaded; a client with a working key never fails there. A JWKS is read up to its
  first 20 keys, and at most 3 keys that fit the token's `kid` and algorithm are tried.
- **The MCP endpoint (RS 8).** The token is looked up before the body is read. Only a
  valid token reads up to the page's limit; otherwise the limit is 16 KiB, and a larger
  body is answered with the 401 (or 503) it would get after the version check, without
  parsing it. DEC-040's order holds for every body that is parsed, and version probes are
  small.

## DEC-133: A hint that is not a boolean is refused; the schema check skips data

2026-11-13, iteration 31 (review 2026-11-13, CC 2 and CC 13). Amends DEC-051 ("Only
boolean annotations are kept").

- `registerTool` rejects with a `TypeError` an annotation whose key ends in `Hint`, or
  is `debugging`, when its value is neither a boolean nor `undefined`. Dropping it, as
  before, turned `consequentialHint: "true"` (plain JavaScript, the CDN build, a JSON
  config) into a tool that runs without asking: the one brake at run time failed open.
  Matching by suffix rather than by a list keeps the core small and covers hints a
  later draft adds. Other keys that are not booleans are still ignored. The
  `webmcp` option of `registerTool` must be a boolean too.
- The core's schema check (`schemaProblem`, DEC-051 and DEC-086) walks schema objects
  only: the values of `default`, `examples`, `const` and `enum` are data, and the keys
  under `properties`, `patternProperties`, `$defs`, `definitions` and
  `dependentSchemas` are names. `examples: [{ pattern: "*.ts" }]` was refused as a bad
  regular expression, and a property named `x-mcp-header` as a header annotation. The
  `x-mcp-header` check runs in the same walk. A `$ref` with a malformed `%` escape no
  longer throws a `URIError`; it does not resolve, which is a `TypeError`.
- Cost: the core grew by about 100 B gzipped (6346 of 6400 B). Moving `schemaProblem`
  into the lazy chunk (the review's simplification list) was not done: it changes when
  a bad schema is refused and is for the owner to decide.

## DEC-134: Only an MCP result passes through; its `_meta` is kept

2026-11-13, iteration 31 (review 2026-11-13, CC 3 = WM 12). Amends DEC-023.

- `isCallToolResult` (in `mapping.ts`, exported for the WebMCP mapping of iteration F)
  is true for an object whose `content` is an array of MCP content blocks with the
  fields their type requires (`text` a string `text`; `image` and `audio` string `data`
  and `mimeType`; `resource_link` string `uri` and `name`; `resource` a `resource`
  object with a string `uri`), with `isError` a boolean and `structuredContent` and
  `_meta` objects where present. Only such a value passes through. A ProseMirror or
  TipTap document (`{ type: "doc", content: [{ type: "paragraph" }] }`),
  `{ title, content: ["…"] }` or a chat message whose image block has a `source` goes
  the JSON way. Checking only "every item has a string `type`", as the review proposed,
  would still pass the ProseMirror document. Other keys next to blocks are allowed, as
  MCP allows them on a result; with an empty `content` only a result's own keys are, so
  `{ title, content: [] }` is data (review of PR 118).
- A passed-through result's own `_meta` is merged with the server info
  (`{ ...result._meta, "io.modelcontextprotocol/serverInfo": … }`); it was overwritten.
- `structuredContent` is the JSON text parsed again, set when that is an object. So it
  always says what the text says: a `Date` or `URL` (JSON: a string) has none, `toJSON`
  is applied inside objects, and class instances arrive as their JSON.
- `resultText` (the text blocks of a result, one per line) moved from `mcp.ts` to
  `mapping.ts`, next to it.

## DEC-135: The confirmation: one at a time, arguments seen, no stray keys

2026-11-13, iteration 31 (review 2026-11-13, CU 1, CU 2, CU 3, CU 8, CU 13, CU 14, CC 1,
CC 8). Extends DEC-054, DEC-087 and DEC-093.

- **One at a time.** `confirmDialog` keeps a queue per document: one dialog is shown,
  the others wait in order and are shown as each closes, so each starts its Allow delay
  when it is shown. Two parallel calls could otherwise be approved with one double
  click, both timers having run out together. A call cancelled while it waits leaves
  the queue without being shown. The shown dialog says how many wait
  (`.tab-mcp-waiting`, last in the dialog so that the "X wants to run Y" paragraph stays
  the first `p`). The queue is per document, not per `TabMcp`, since all dialogs share
  the top layer. Two calls made before the dialogs' chunk has loaded may reach the
  queue in either order. A waiting call whose tool the user allowed always on the call
  before it is answered "allow" when its turn comes, without being shown; a dialog
  whose `showModal()` throws is removed and the queue goes on (review of PR 118).
- **Re-armed by another dialog.** The delay also starts again when any other dialog of
  the document closes (a capture listener for `close`, which does not bubble): the
  connect dialog or the page's own dialog over a confirmation could otherwise hand the
  click that closed it to Allow.
- **Arguments seen.** The box grows to `min(50vh, 24rem)` (`--tab-mcp-arguments-height`,
  was 12rem). When it still overflows, Allow and Always allow stay disabled until it
  has been scrolled to its end, once (a later scroll up does not take it back); the
  dialog says "Scroll to the end of the arguments to allow this call." and the box gets
  `tabindex="0"` for keyboard scrolling. The caller chooses the order of the keys, so
  the field that matters (`bcc`) can come last. Without layout (no scroll height) the
  arguments count as seen. Rejected: a count of hidden lines ("N more lines"), which
  changes while scrolling and with wrapping.
- **No stray keys.** Until the delay has run out, Enter and Space on a button and
  Escape (`keydown`, `keyup`, and `cancel`) are ignored. Typing meant for the page
  focused "Don't allow" and told the AI app the user declined. Rejected: treating an
  early dismissal as `"unanswered"`, which closes the question the user has not read.
  Mouse and programmatic clicks on "Don't allow" still answer at once: refusing is the
  safe direction, and an agent driving the tab clicks programmatically.
- **For screen readers.** `aria-describedby` names the "X wants to run Y" paragraph,
  and the arguments when they are at most 500 characters. Each Disconnect button in the
  connect dialog has `aria-label="Disconnect <app>"`. An announcement when Allow becomes
  enabled was not added.
- **Page rules kept out.** `.tab-mcp-dialog :where(*)` sets `color: inherit`, buttons
  reset `width`, `text-transform` and `letter-spacing`, and the dialog sets
  `pointer-events: auto`, so a page's `p { color: #ccc }` on a light dialog, a classless
  framework's buttons, or Radix's `body { pointer-events: none }` no longer make the
  dialogs unreadable or unclickable. A shadow root (the review's simplification list)
  would fix this class of problem for good but changes the styling contract (class
  names from page CSS) that iteration J revisits; the targeted rules are the smaller
  change. Checked in headless Chrome.
- **A served port that closes.** `serve` listens for the port's `close` event where the
  port has `addEventListener`, and closes itself then: calls, listen streams and an open
  confirmation end. Bun fires the event; Chrome 151 only with the Blink feature
  `MessagePortCloseEvent` (the browser test turns it on), so the README still tells the
  page to close a dead serve itself.
- **No limits on a port (CC 8).** No cap was added to `serve`: threat model A15 says a
  port has none of the relay's limits and why, and the README now says it too. The
  queue above turns a burst of consequential calls into one question at a time.

## DEC-139: One way not to be asked again in tab-mcp for Chrome: "Don't ask again on <host>" (owner)

2026-11-13, iteration 35 (review finding EQ 10). The owner: "Almost no-one will have
more than one AI app connected." The extension's ephemeral "Always allow" (per AI app,
origin, page load and tool, in the worker's memory: `always.ts`, its key logic in
`decide`, the `keepGrants`/`keepTools` wiring) is gone. A question's third button,
"Don't ask again on <host>", writes the per-site "allowed" entry (exact origin and the
page's tool name, any AI app, kept in IndexedDB until taken back in the panel's tool
list), the same entry the panel's "asks first" switch writes, through the same command
queue. Offered only for a page tool of an http(s) origin, never for a navigation
(DEC-121). The notification keeps Allow as its only button: it may show the arguments
cut, and a standing permission should rest on the whole question, which a click on the
notification's body opens. EQ 5 (Always allow lost on a tab switch) is moot with this.
Lost: per-AI-app scoping and expiry on reload.

## DEC-140: tab-mcp for Chrome no longer leaves out a page's mirrored tools

2026-11-13, iteration 35 (review finding WM 1). The extension dropped every name listed
in `<html data-tab-mcp-webmcp>`, assuming the AI app reaches those tools through the
page's own address. It cannot know that: an AI app connected only to the extension saw
`page_info` count the tools, `webmcp_tools` list none and `webmcp_call` refuse them, and
the panel said they came from a connection that did not exist; the attribute was also
read from the top document only. The extension now offers mirrored tools like any page
tool. An AI app connected to both the page and the extension sees such a tool twice,
under two connectors, and a consequential one asks in the extension and again in the
page. The client still writes the attribute (ractive.ch's examples read it to show that
mirroring is on); whether it stays is for iteration F and EX 11.

## DEC-141: Page tools ask in the bridge, not through the library's confirmation

**Superseded by DEC-245:** the bridge asks only before a tool the page marks
`consequentialHint` (the WebMCP draft); a tool that is merely not read-only runs
without a question, and the AI app decides.

**Amended by DEC-214:** `destructiveHint` is no longer "not read-only" but what the page
says with `consequentialHint`; the bridge still asks before every call of a tool that is
not read-only.

2026-11-13, iteration 35 (review finding EQ 4). `page_<name>` tools were
`consequentialHint` when not read-only, so the library asked through `onConfirm`, and a
throwing `onConfirm` became "The user declined", also for a question that timed out and
one that was never asked (too many waiting). Now `page_<name>` carries MCP's
`destructiveHint` instead (the same MCP annotation the AI app saw before) and its
`execute` asks through the bridge's `confirm`, as `webmcp_call` and the navigation tools
already did; a refusal rejects with what the AI app is told (did not allow, did not
answer within 60 s, not asked because 5 calls wait). After the answer the bridge runs
the tool only if it is still the same tool of the same page in the same tab (what the
library's own check after a confirmation gave before). The extension's `onConfirm`
declines: no tool of the extension is consequential any more.

## DEC-142: tab-mcp for Chrome reads only http(s) pages, never Incognito, and takes a page's origin from Chrome

2026-11-13, iteration 35 (review findings ES 9, ES 4, ES 8).
- **Host access**: `optional_host_permissions` (and the test build's `host_permissions`
  and the registered content script's `matches`) are `http://*/*` and `https://*/*`,
  not `<all_urls>`: "allowed", "Don't ask again" and the navigation rules know only
  http(s) origins, and `<all_urls>` also put the content script on `file:` pages.
- **Incognito**: `"incognito": "not_allowed"`, so a user who allows the extension in
  Incognito does not have those tabs offered through the same connection.
- **Origin**: the bridge compares the origin in the content script's answer with the
  origin of the address Chrome reports for the tab, and offers no tools when they
  differ, so a compromised renderer cannot borrow another site's origin (and the tools
  the user allowed there).
- **The address**: `page_info` and the navigation results keep the page's query and
  fragment (single-page apps route with the fragment); PRIVACY.md, the store listing and
  the threat model say that a token in the address goes with it.

## DEC-136: `newAddress()` always takes the old address back

Iteration 32 (review of 2026-11-13, CC 4, CC 12, CC 14). Amends DEC-095.

- `newAddress()` first connects with the old secret and `hello.revokeAll`, whenever the
  page has a secret: connected or not, taken over or not. Before, it sent
  `grants.revokeAll` only while connected and took the address back only after a
  `replaced` it had seen in memory, so a page with its own UI, the documented "call
  `newAddress()` on logout" and a reload after a takeover left the old grants at the
  relay for up to 90 days.
- The old secret is the stored one, read when `newAddress()` is called. The review's case
  of a rotation in another tab (the take-back then used the new secret and left the
  hijacked address alone) is gone with the first point: that tab's `newAddress()` took
  the hijacked address back itself. Remembering the secret this tab last connected with
  was built and dropped in review: 23 B of the core for a case without harm.
- The take-back connection is never the page's session: its `session`, grants and close
  stay unseen (`#open` gives it a host whose callbacks are never current), `state` goes
  `connecting` once, and `disconnect()` cancels it. Only then does the page rotate, clear
  `grants` (`grantschange`) and connect with the new secret if it was on, or if a takeover
  (or a failed `newAddress()`) ended a session that was on.
- If the take-back fails (relay unreachable, refused, taken over again before `session`),
  `newAddress()` rejects and keeps the old secret. Offline, a page cannot get a new
  address any more; a new secret with the old grants alive is what "New address" exists
  to prevent.
- The fallback for relays of 0.4 and older (`grants.revokeAll`, then waiting for a
  `grant.removed` per grant, without a timeout) is deleted. A relay that lists grants in
  the `session` of a take-back did not revoke them: the connection fails with `policy`.
  The hosted relay is 0.9.0; `hello.revokeAll` exists since 0.5.
- A `newAddress()` with a stored secret opens a WebSocket also when the page is off. It
  takes no user activation (as before); the connection only revokes and closes.
- One `newAddress()` at a time: a second call returns the running one, and `connect()`
  meanwhile waits for it and then connects with the new address (review of PR 119:
  without that, a `connect()` opened a second connection with the old secret).

## DEC-137: A sibling's `claimed` carries the address id

Iteration 32 (review of 2026-11-13, CC 5). Amends DEC-095, which kept the address off the
channel.

- `claimed` is `{ type: "claimed", address }`, the address id of the `/tab` URL. A tab
  counts a claim only of its own address and only after its own `session` arrived. A
  claim heard while it was still connecting, or from a tab on another address (after
  `newAddress()` there, blocked storage, `sessionStorage`), cannot have caused its
  replacement and no longer makes a takeover read as "Opened in another tab".
- The address id is part of the MCP address, which is no secret; script that can post on
  the channel can read the secret anyway.
- A claim without an address, from a tab still on a library up to 0.15, counts as
  before, so that a deploy does not show "someone may have copied its address" for a
  harmless older tab (review of PR 119). It can go once 0.15 is gone.

## DEC-138: Connection edge cases of the client

Iteration 32 (review of 2026-11-13, CC 6, CC 7, CC 10, CC 11, CC 15). Amends DEC-082.

- Close codes 1001, 1011, 1012 and 1013 mean `shutdown` and reconnect: a proxy or platform
  sends them when the relay behind it restarts without its own `bye`. Every wait varies
  by up to 20 % either way; `reconnect.delaysMs` entries must stay below 2^31 / 1.2 ms.
- A failed attempt schedules the next one only when no other attempt runs, reading
  `reconnecting` when it settles; a `connect()` from a listener no longer leaves
  `reconnecting` set without a timer. `#pageWaits` is gone: a refusal that stops
  reconnecting always emits `error`, also when the page's `connect()` rejects with it.
- A `tools/call` result whose event exceeds the session's `maxBodyBytes` is answered as
  an error result giving both sizes, decided before `toolcallend`, so the event and the AI
  app agree and the AI app does not read `-31006` for a tool that ran. A result that is
  not JSON goes the same way (it used to report `ok`).
- `hello` sends `page: { title: "" }`: the relay never read the title. The relay accepts
  `hello` without `page` and ignores it; the field can go from the client once relays up
  to 0.9 are gone.
- The tab drops a relay frame it cannot parse without answering. The relay only
  debug-logged the tab's `error`, which it still accepts from older libraries.

## DEC-143: The client follows the WebMCP draft of 2026-11-12

**Amended by DEC-224:** "Results through WebMCP" below holds for every WebMCP call
except one the tab-mcp browser extension announced with `result: "mcp"` (its vouch or
claim): that one resolves with the whole MCP result, images included, which the
extension passes on to an AI app outside the browser.

**Amended by DEC-215** (after DEC-209): `consequentialHint ?? destructiveHint` still sets
the native `consequentialHint`, but no longer decides a question of the library for a
WebMCP call: an unvouched WebMCP call gets none, only the page's `onConfirm`.

2026-11-13, iteration 34 (review of 2026-11-13, WM 3, 4, 5, 6, 9, 10, 11). Amends
DEC-119 and DEC-120; keeps DEC-115.

- **`outputSchema`.** `Tool` takes it, as the draft's `ModelContextTool` does: an object
  schema with `"type": "object"` (what MCP wants), copied as JSON and checked like
  `inputSchema` (patterns, `$ref`s; an AI app's MCP SDK compiles every output schema when
  it lists the tools, and one that does not compile fails the whole list; review of PR
  123); anything else is a `TypeError`. It is listed in `tools/list` and passed to the
  native registration. The
  library does not check results against it; the README tells authors to return a plain
  object, since an AI app expects `structuredContent` from every result of such a tool.
- **`exposedTo`** (owner) is kept on the registered tool and passed to the native
  `registerTool` options of a mirrored tool. The browser checks it; a list it refuses is
  a failed registration like any other (a warning). Not checked by the library.
- **An already aborted signal** rejects with the signal's reason, as the draft does; it
  resolved without registering. `useTool` ignores a rejection after its own abort.
- **Kept as deviations**, documented in the README's Tools section: an invalid name or
  empty description is a `TypeError`, as every other invalid tool is (the draft says
  `InvalidStateError`); both schemas need `"type": "object"`; the arguments are checked
  before `execute`; `execute` may return an MCP result.
- **`destructiveHint` counts as consequential for the mirror.** A tool with
  `consequentialHint ?? destructiveHint` true is left out of WebMCP unless registered
  with `{ webmcp: true }`, and the native registration gets that value as
  `consequentialHint` (so `destructiveHint: false` gives `consequentialHint: false`, and
  an explicit `consequentialHint` wins). The library's own confirmation still asks only
  for `consequentialHint` (DEC-022).
- **Results through WebMCP** (`webMcpValue`, lazy chunk): `undefined`, which the draft
  cannot serialize (the call failed with `OperationError`), and an empty MCP result
  resolve as `"Done."`. Not `null`: tab-mcp for Chrome reads `null` from
  `executeTool()` as "the tool navigated". An MCP result goes out as its
  `structuredContent` if it has one, else as its text blocks, each other block a line
  "[<type> content left out: WebMCP results are text.]", instead of the JSON of the
  whole result with base64 images. Other values go out as before.
- **No retry** (WM 9, owner). A failed native registration warns at once. The draft
  unregisters synchronously on abort and so does Chrome (DEC-119); a browser that
  unregisters later loses that mirror until the tool is registered again.
- **The getter read when a `TabMcp` is made** (WM 10, owner):
  `Object.getOwnPropertyDescriptor(Document.prototype, "modelContext")?.get?.call(document)`.
  An own `document.modelContext` (a polyfill) is still passed by (DEC-115). `capture()`,
  the `instanceof ModelContext` check and the tests' re-capture are gone: they only
  defended against a page script that changes the prototype after the library loads,
  which owns the tools anyway (threat model A14), and they missed WebMCP that an
  origin-trial token added by script turns on later.
- Core size: 6397 B gzipped before; WM 9 and WM 10 alone 6313 B; with the rest 6385 B of
  6400 B.

## DEC-144: What a page tool keeps through tab-mcp for Chrome

2026-11-13, iteration 34 (review of 2026-11-13, WM 3, 7, 8). Amends DEC-113 and DEC-141.

- **`outputSchema` is shown, not declared.** The content script sends a page tool's
  `outputSchema` (where the browser gives one; Chrome 156 does not) when it is at most
  16 KB; `webmcp_tools` lists it (patterns noted as below, within the listing's budget,
  dropped first). The `page_<name>` tool does not declare it: an AI app expects every
  result of a tool with an output schema to carry matching `structuredContent` (the MCP
  SDK's client refuses a result without), and a page's string result has none, nor can
  the extension vouch for the page's object matching it.
- **Results.** A result that is the JSON of a string (the draft JSON-encodes every
  result; Chrome 156 passes strings on as they are) is that string. The JSON of a plain
  object without a `content` key, within 100,000 characters, goes to the library as that
  object, which sends it as text and as `structuredContent` (MCP needs no output schema
  for that). An object with a `content` key that is not an MCP result within the budget
  stays text, so that the library cannot pass it through as a result past the budget.
  Arrays stay text.
- **Patterns.** The schema the AI app gets has no `pattern` (DEC-113's guard); each one
  is added to its schema's `description`, "(Must match the regular expression …)", cut to
  200 characters, so the app still knows the format. `patternProperties` are only
  dropped.
- **`debugging`.** A tool marked `debugging: true` (WebMCP's hint for tools meant for the
  page's developers) is listed with that reason, not offered and not callable through
  `webmcp_call`.
- `PageTool` carries `readOnlyHint` and `debugging` only; `consequentialHint` and
  `untrustedContentHint` were sent and never used (the bridge asks for every tool not
  marked read-only, DEC-141, and marks every result untrusted).

## DEC-146: The connect dialog says why it is not connected, and how to go on

Iteration 33 (review of 2026-11-13, CU 4, CU 7). Amends DEC-028.

- A failure is shown in the user's words, by `reason`: `network` "Could not connect. Check
  your internet connection.", `rate_limited` "Too many attempts…", any other refusal
  "The connection was refused.", no reason (no user action, cancelled) "Not connected.".
  The relay's message names the relay and the origin, which mean nothing to an end user;
  it goes to `console.warn`. A disconnect says why (`expired`/`idle`: "The session
  ended.").
- "Connect again" is shown while the page is not connected, also while it reconnects by
  itself (then it makes the next attempt at once). It calls `connect()` from its own
  click, so the user activation check (DEC-009) is met where the page's first call was
  not.
- When reconnecting stops, the dialog reads the `error` that comes just before
  `reconnecting: null` and shows its `reason` the same way; without one (the page called
  `disconnect()` while it waited) it says "Disconnected.".
- With identity binding (`oidc`), the address is shown only once `identity` is `bound`:
  before, an address without a signed-in page could not pair, and the dialog invited the
  user on regardless. The status says what is missing; a refusal shows `identityMessage`
  in brackets, as the relay worded it.

## DEC-147: Help between the address and the code, closed; New address at the end

Iteration 33 (review of 2026-11-13, CU 23).

- "How do I add it?" comes right after the address, before the code. It stays closed:
  the review suggested opening it while no app is connected, but its four entries (two
  with commands) push the code below the fold on a 1000 px tall desktop window and about
  1500 px down at 320 px, and the code is what the user needs when the AI app asks.
- "New address" leaves the address row, where it sat as a full button next to the
  primary Copy without a word on what it does. It goes to the end of the setup, with
  "Someone else may have this address, or is guessing codes? A new address disconnects
  every AI app from this one." Not under the Connected list (the review's other option):
  the relay's lockout page sends users to "New address" when someone may be guessing
  codes, which is when no app is connected.

## DEC-148: Where the confirmation waits, a failed Copy, the dialogs' language

Iteration 33 (review of 2026-11-13, CU 5 in part, CU 9, CU 12).

- While a confirmation is open in a hidden tab, the document title starts with
  "Allow? – ", put back when the tab is shown or the dialog closes, unless the page
  changed the title meanwhile (then the page's title stays).
- `tools/list` appends "The page may ask the user to allow
  each call, usually in the page's browser tab." to the description of a consequential
  tool, so the AI app can tell the user where to look. "May" and "usually": a page with
  `onConfirm` may answer without asking or ask elsewhere, and "Always allow" skips the
  question; a flag for that would cost bytes in the core (review of PR 121). Only there: the WebMCP registration and the registry keep the page's
  description.
- A refused Copy says on the button what to do ("Press Ctrl+C", "Press ⌘C" where
  `navigator.platform` starts with `Mac` or `iP`, "Selected" on a coarse pointer) for 8 s,
  and screen readers hear the same, without keys on a touch screen; "Copied" lasts 2 s.
- Every dialog carries `lang="en"` and `dir="ltr"` until iteration J lets a page pass
  its own strings.

## DEC-130: What the pairing page shows and when pairing may finish

2026-11-13, iteration 30 (review 2026-11-13, RS 6, 7, 9, 10, 11, 12, 17, 18). Amends
DEC-061 and DEC-065.

- **Page origin (RS 6).** On an open relay any `Origin` header was kept as sent, so a
  program could put free text (`https://ractive.ch (verified by the relay)`) or 8 KB into
  the pairing page's origin slot and the log. Now a session on an open relay keeps only
  a serialised web origin (`new URL(o).origin === o`, http or https) or a browser
  extension's origin of at most 255 characters; anything else is no origin (`""`), which
  the page shows as "a page that did not say where it runs". A listed origin matched the
  list exactly and is kept as before.
- **App name (RS 7).** `hello.app.name` goes through `displayName` (DEC-065: bidi,
  zero-width and other invisible characters removed) and is dropped when it is empty
  then or names a domain that is not the page origin's host, a parent or a subdomain of
  it (`foreignDomain`, DEC-092). The session is not refused for it: the name is the
  page's claim and only decoration; `tab.session` logs `appNameDropped`. A configured
  site name is not checked. The pairing page's `strong` and `.origin` are
  `unicode-bidi: isolate`.
- **One offline page (RS 10).** `/authorize` answered "Open the page first" without a
  session and "Open “Connect your AI app” first" with one whose dialog was closed, which
  told whoever knew an address whether its page was open. Both cases now get one text;
  the retry is the same. Left over, in A1: an open dialog shows the pairing page with
  the origin and app name.
- **Code guesses per network (RS 9).** The share of an address's guesses per network
  counts an IPv4 address or an IPv6 /56 (`networkKey`), as sessions and open requests do.
  Three networks still drain the per-address allowance (30, then one every 30 s); the
  threat model says so instead of "many networks".
- **OIDC callback (RS 11).** The callback fails with `inactive` when the page's dialog
  is closed by then, before the identity comparison: a sign-in started while the dialog
  was open no longer pairs up to 10 minutes after the user closed it, as a code is void
  once the dialog closes.
- **`identity_refused` (RS 12).** `JwtError` messages are fixed texts; the JWKS failure's
  inner error (the configured URL and HTTP status, or Bun's fetch error) is its `cause`,
  logged by name in `identity.refused` and in full only in `oidc.sign_in_failed`, an
  operator's line about the provider.
- **Visit cookie (RS 17).** Every pairing page, and the redirect to the provider, sends
  the visit cookie again with the same id and a fresh `Max-Age` of 10 minutes. It was
  set only when absent, so a request opened late in an earlier visit outlived the cookie
  its form was checked against and failed with "your browser may block cookies".
- **`[::1]` in `form-action` (RS 18).** Checked in Chrome 151 (headless, pages served
  through the DevTools protocol): `form-action 'self' http://[::1]:5000` is parsed as
  `form-action 'self'` and the redirect after Connect is blocked; `http:` lets it
  through. A loopback redirect to an IPv6 literal therefore gets the scheme source
  `http:`. The pairing page has no script and its one form posts to the relay, so a
  wider `form-action` for that case allows nothing an attacker controls: the redirect
  target is the registered URI the relay chose. Dropping `[::1]` from the loopback
  hosts, the other option, would refuse clients that register it (RFC 8252 §7.3).

## DEC-131: What the logs say about failures, refusals and load

2026-11-13, iteration 30 (review 2026-11-13, RQ 4, 5, 6). Amends DEC-047.

- **Error codes (RQ 4).** Error lines carry `errorCode` next to `error` when the error
  has a `code` of the form `^[A-Z0-9_]{1,40}$` (`SQLITE_FULL`, `SQLITE_BUSY`,
  `EADDRINUSE`). Such a code cannot carry request data; messages are still never logged
  while the relay runs. A separate field, not `"SQLiteError (SQLITE_FULL)"` in `error`,
  so a filter on `error` keeps working.
- **Failures at start (RQ 4).** The `tab-mcp` command catches an error of `createRelay`
  that is not a `ConfigError`, logs `relay.start_failed`, prints the message and code on
  stderr and exits with 1. Nothing has run yet, so the message holds no request data;
  before, an unwritable volume was `process.uncaught_exception` with `SQLiteError` only.
- **Store failures (RQ 5).** The relay wraps its token store (`guardStore`): every
  failure of a store method, a rejection or a synchronous throw, is a `StoreFailure`
  with the store's error as `cause`. That tells a store failure from a bug wherever it
  surfaces. `/token` and `/revoke` log it as `store.error` (`op` `token`, `revoke`)
  instead of `oauth.error`; a tab's `grant.revoke` and `grants.revokeAll` log
  `store.error` (`op` `revokeGrant`, `revokeAll`) and answer the new error code
  `store_unavailable` instead of `bad_message`, which blamed the page's message. The
  fields called `message` in `oauth.error` and `tab.handler_error` are `error` now.
- **Refusals and limits (RQ 6).** `oauth.token_refused` (info) for every 4xx answer of
  `/token` and `/revoke` except a per-network limit: endpoint, grant type (known ones by
  name, else `other`), status, OAuth error, the fixed reason text, the client host. Each
  per-network limiter of the authorization server (`/authorize` views and posts, code
  guesses, `/token` requests and failures, client assertions) warns once
  (`oauth.rate_limited` with `limit` and the shortened network) when a network is first
  refused, and again only after its bucket was full again, so a steady flood is one
  line. `relay.stats` (info) every sweep: sessions and `maxSessions`, waiting requests,
  open authorizations. A successful refresh stays at debug (one per hour per connected
  app).

## DEC-132: Configuration checks, the body limit while a page is away, provider discovery

2026-11-13, iteration 30 (review 2026-11-13, RQ 11, 12, 13).

- **Configuration (RQ 11).** `resolveConfig` checks `store`, `trustProxy`, `logLevel` and
  `cors` against their values: through the API, `store: "sqlLite"` ran the memory store.
  `ConfigError` has a `key` (the setting), and `describeConfigError` puts its
  environment variable in front (`TAB_MCP_MAX_SESSIONS: maxSessions must be a positive
  number`; `TAB_MCP_ALLOWED_ORIGINS: not an origin: x`). At start the command logs
  `relay.unknown_setting` for each `TAB_MCP_*` variable it does not read; a warning, not
  a refusal, so a variable an older or newer release reads does not stop a rollout.
- **Body limit (RQ 12).** The last session of an address also remembers its site's
  `maxMessageBytes`; an authenticated request while the page is away is read up to that
  limit, not the instance's. A site with a raised limit then answers a large request
  with "the page is not open" (it does not wait: only bodies up to 16 KiB wait) instead
  of 413.
- **Provider discovery (RQ 13).** As the provider's keys (`JwksCache`): after a failed
  refresh the last good metadata serves for another hour, and no new fetch starts for
  30 seconds. Before, a discovery outage after the hour stopped pairing on every `oidc`
  site, and every `/authorize` waited for a fetch that failed.
- **Not done (RQ 7).** A revocation on another instance does not end requests already
  forwarded on the page's instance, nor its listen streams (up to the session lifetime).
  The self-hosting guide states it. Closing it would take a store read per listen stream
  per keep-alive, for setups with several instances only.

## DEC-154: tab-mcp for Chrome's panel names its controls by what they act on

2026-11-13, iteration 36 (review findings EQ 9, EQ 11). After DEC-139 the panel still had
"Allow all", "Allow on all sites", an "allowed" pill and the question's "Allow", near
alike with different scopes. Now:
- Host access: "Read all sites without a click", and, granted, "Reads all sites without a
  click. Stop reading all sites". A line before the button says that without it the
  extension reads a tab only after a click on its icon, and what Chrome will ask ("Read
  and change all your data on all websites").
- Per tool on an http(s) site: an "Ask first" switch (a native checkbox with
  `role="switch"`, labelled "Ask first: <tool>"), on by default; off is the site's
  "allowed" entry. It replaces the pill that changed its text and `aria-pressed` and
  looked like the static "reads" and "asks first" badges.
- Over the list: "Don't ask for these tools" / "Ask first for these tools".
- A question (panel, question window, notification): "Allow once" beside "Don't allow"
  and "Don't ask again on <host>".
The worker's protocol and storage do not change (`set-allowed`, `set-allowed-all`,
`allowedTools`). The waits after the layout moved use `aria-disabled`, not `disabled`, so
a focused control keeps its focus and its place in the tab order.

## DEC-155: tab-mcp for Chrome keeps the relay's last list of paired apps for the panel

2026-11-13, iteration 36 (review finding EQ 8). The library learns the grants only from
the relay; a new worker (the old one stops within a minute while AI access is off) knew
none, so the list under "paired apps stay paired" emptied itself. The worker now stores
the list (grant id, the app's declared name, its host) in IndexedDB at every
`grantschange` and shows it while off, connecting or retrying; a new relay empties it.
Disconnect is offered only while connected, since only the relay can revoke a grant; off,
the panel says "Turn on AI access to disconnect an app." A revoke the library refuses
sets the panel's problem instead of doing nothing. The stored list can be out of date
while off (an app the relay revoked meanwhile); the first connection replaces it.

## DEC-156: tab-mcp for Chrome does not skip the AI app's own tab

2026-11-13, iteration 36 (review finding EQ 2). An AI app whose chat runs in a tab of the
same Chrome profile becomes the tab in front while the user types in it. The review
suggested skipping tabs whose host is a paired app's host. Not done: without host access
Chrome hides the address of every tab the extension may not read, so the skip would work
only for users who granted host access, and the host of an AI app's client id need not
be the host its chat runs on. The pairing box says instead to use the AI app outside this
Chrome profile (its desktop app, another browser or another profile), and why.

## DEC-157: When a tool is consequential: what the user cannot undo in the page

2026-11-13, iteration 37 (review finding EX 2, EX 5). The README and the skill said every
tool that changes data gets `consequentialHint`; the live examples asked only before
deleting, and the three `add_note` snippets disagreed. The written rule is now the one the
examples follow: a tool gets `consequentialHint` when the user cannot undo its effect in
the page, or when it acts outside the page (deletes for good, sends, buys, books,
publishes, changes data on the server). A change the user sees and can take back gets no
question, since a question on every call teaches users to click Allow without reading.
README, skill, the overview's snippet on ractive.ch and `examples/react-todo` say so; the
three `add_note` snippets are one (typed, `title`, `maxLength`, no cast, no hint), and the
overview's snippet shows `delete_note` as the consequential one.

The diagram editor's `clear_diagram` stays consequential although Undo takes it back: it
is the page's demonstration of the question (and of `{ webmcp: true }` for a consequential
tool). The page now says that, instead of presenting the question as a safeguard while
`delete_elements` with every id does the same without asking.

`examples/react-todo`, the copy readers take over, leaves `alwaysAllow` off (DEC-096); the
live pages on ractive.ch keep it.

## DEC-158: The client no longer marks `<html>` with the mirrored tools

2026-11-13, iteration 37 (review finding EX 11, the WebMCP report's list). Amends
iteration 25's mirror (DEC-115) and DEC-140. `<html data-tab-mcp-webmcp="…">` was made for
tab-mcp for Chrome, which stopped reading it in iteration 35 (DEC-140); the only other
reader was ractive.ch's "your browser's own AI" status line (about 185 lines with its test
and CSS), which repeated what the pages already show: the diagram's status line names the
browser's AI as the author of a change, the todo's activity list names it per call. Both
the line and the attribute are gone. A page that wants to know whether its tools reach the
browser's agent reads `toolcall` with `client.kind === "webmcp"`. Lost: a pulsing dot and
one sentence on the examples, and a way for a page to see before the first call that the
browser took its tools.

## DEC-159: "Keep AI access on" starts with the first paired app

2026-11-13, iteration 37 (review finding EX 16). Amends the examples' reading of DEC-050.
The examples (diagram, todo, sign-in) and the client README's snippet set their "keep on"
flag as soon as the page was connected, so a visitor who opened the connect dialog,
paired nothing and closed it opened a WebSocket to the relay at every later visit until
they found "Turn off AI access". The flag is now set when the page is connected with at
least one grant (`grantschange`, and `statechange` for a connection whose grants arrived
first); Turn off still clears it. A page whose apps were all disconnected keeps the flag:
the user may add another app.

## DEC-149: One connection event: `statechange` with the reason; object details

2026-11-14, iteration 38 (review finding CU 10). Owner: breaking changes before 1.0, no
compatibility shims.

- `ConnectionState` is `disconnected`, `connecting`, `connected` or `reconnecting`.
  `reconnecting` covers the waits and the attempts of reconnecting by itself (an attempt
  was `connecting` before, so a UI flipped between "Reconnecting…" and "Connecting…").
  The `reconnecting` property stays for the attempt's number and time; `statechange`
  fires for each attempt scheduled, so a label such as "Connection lost, retrying…" after
  three attempts follows without a separate event. The `reconnecting` event is gone.
- `statechange` stays and `connected`/`disconnected` go, not the other way round: the
  pair covered two of four states, so a UI that shows `connecting` or `reconnecting`
  listened to `statechange` anyway, and dropping `statechange` would have needed two
  new events. What the pair carried moves: the session is `mcp.session`, and the reason a
  session ended is `statechange`'s `reason`, set only on the change from `connected` (to
  `disconnected`, or to `reconnecting` when it broke). The WebSocket close code is not
  reported any more; nobody read it.
- Reconnecting is decided before the page hears of the end: the `statechange` already
  says `reconnecting`, and a `connect()` from its listener makes the first attempt at
  once instead of opening a second connection.
- A refusal that stops reconnecting: `error` is emitted with `state` already
  `disconnected` (set without an event), then the `statechange` to `disconnected`, unless
  the `error`'s listener connected again meanwhile. A `connect()` from that listener starts
  afresh with the user-activation check, as DEC-138 intended, and is not undone.
- Every event detail is an object. A change event names its new values like the
  properties it changes (`grantschange` `{ grants }`, `pairingcode` `{ pairingCode }`,
  `identitychange` `{ identity, identityMessage }`), and a value that is gone is
  `undefined`, never `null`.
- Cost in the core: none; the event and the three getters that went (DEC-151) pay for
  the promises of DEC-150.

## DEC-150: Methods that ask the relay settle on its answer

2026-11-14, iteration 38 (review finding CU 10). Amends DEC-095 (`newAddress()`'s result)
and the identity methods of iteration 7.

- `revoke(grantId)` resolves once the grant is gone from `grants` (the relay's
  `grant.removed`), at once for a grant that is not listed. It rejects with an
  `InvalidStateError` while not connected (only the relay can revoke) and when the
  session ends first, and with the relay's error when the relay sends one meanwhile: a
  relay `error` now carries its `code` in the `error` event, `store_unavailable` (iteration
  B: the store failed, try again) or `unknown_id`. The connect dialog shows "The relay could
  not save this. Try again." for the first and "Could not disconnect the app. Try again."
  for the rest.
- `signOut()` clears `identity` at once, as before, and resolves once the relay removed
  the grants (it sends `grant.removed` for each). It rejects with an `InvalidStateError`
  unless connected to a relay that pairs by `oidc`: a code relay answers
  `identity.logout` with an error and removes nothing, so a promise would never settle. A
  relay whose store fails during the sign-out answers `store_unavailable` (since this
  iteration), and the promise rejects with it; one that answers nothing at all, or a grant
  that expired and so never gets a `grant.removed`, ends in a `TimeoutError` after 15 s
  (`revoke()` the same). Only `store_unavailable` and `unknown_id` count as the relay's
  answer: an error about another message does not settle the promise. A logout that
  should not wait calls `signOut().catch(() => {})`.
- `refreshIdentity()` resolves with the new `identity` (`bound`, `refused` or `none`):
  a refusal is an outcome, not an error. It rejects with an `InvalidStateError` while
  not connected and with a `TypeError` without `identityAssertion`, where it resolved `false`; the library's
  own call after `session` happens only with a hook.
- `newAddress()` resolves with nothing; the new session is `mcp.session`. `connect()`
  keeps resolving with the session: it is what the caller asked for.
- The rule: a method whose effect happens at the relay returns a promise that settles on
  the relay's answer, and rejects with an `InvalidStateError` where it cannot ask.
- `registerTool` stays as DEC-010 has it (synchronous work, a programming error as a
  rejection); the class's doc example awaits it. A throw would be the one exception to
  the rule above, and the owner chose the rejection.

## DEC-151: The waits are constants; three getters and `useTool`'s `deps` go

2026-11-14, iteration 38 (review findings CU 17, CU 18). Amends DEC-081 and DEC-087.

- `confirmDelayMs` (750 ms), `identityTimeoutMs` (15 s) and `reconnect.delaysMs` (5, 10,
  20, 40, then 60 s, each ±20 %) are no longer options: only the library's own tests set
  them. The connection waits are an exported object `timing` of `tab-mcp.ts`
  (`reconnectDelaysMs`, and `answerTimeoutMs`, which also bounds the wait for the relay's
  answer to `revoke()` and `signOut()`, DEC-150), which the
  entry does not export and tests change (`setTiming` in the helpers); the confirmation's
  delay is `ALLOW_DELAY_MS`, and tests pass `allowDelayMs` to the internal `confirmDialog`.
  The validation code and the 500 ms floor (it guarded a page's value) are gone.
  `reconnect` is a boolean.
- The getters `address` (it was `session.address`), `appName` (the relay echoes the page's
  name in `session.appName` unless it configures one) and `pairing` (the page called
  `startPairing()` itself) go. `exposedTo` stays (owner: it is passed on to WebMCP since
  iteration 34).
- `useTool(tool, options?)`: `deps` re-registered the same tool, which costs a
  `list_changed`, drops "Allow until reload" and ends a pending confirmation with "The
  tool is no longer available". DEC-081 said it could be challenged; no example used it.
- `connectLabel` is no longer exported (undocumented; a page that wants its own label
  passes `children`). `useToolCalls` stays: the todo examples use it.

## DEC-152: The dialogs' texts in one table; the help's guide and steps an option

2026-11-14, iteration 38 (review findings CU 5, CU 20, CU 19, CU 16). Extends DEC-148 and
DEC-118.

- Every text of the dialogs is a key of `STRINGS` (`src/strings.ts`, type
  `DialogStrings`). `ui: { strings }` replaces keys; the rest stay English. Placeholders
  are `{name}` in plain strings, not functions: the table can come from a JSON file, and
  a name is put in as an isolated `<bdi dir="ltr">`, which a function returning a string
  could not keep. Where English needs a plural there are two keys (`…One`, `…Many`);
  languages with more forms get the closest two. `lang` and `dir` are keys of the table,
  set on every dialog, so a page that translates sets them with the texts (DEC-148's
  `lang="en"`/`dir="ltr"` are the defaults).
- The text that goes to the AI app (`CONFIRMED_IN_TAB` in `tools/list`) is not a dialog
  text and stays English.
- A Copy button's accessible name is its label key (`copyAddress`, "Copy address") until
  it is pressed; while it says "Copied" or "Press Ctrl+C", the name is what it shows and
  that is what is announced. Before, the announcements named the noun ("Address copied",
  "Press ⌘C: address selected"), which multiplied the keys; the user has just pressed the
  button that names it.
- `ui: { setup: { guide, instructions } }`: the help's link (default the guide on
  ractive.ch, `null` for none, for a self-hosted relay) and the steps per AI app
  (`instructions(serverName, address)`, default `setupInstructions`). The default steps
  are the minimum: ChatGPT's Mac app and turning Codex's feature off are left to the
  guide, which follows the apps' menus without a library release.
- `ui.ts` is split into `dialog.ts` (the stylesheet, elements, texts and Copy, a shared
  chunk), `confirm.ts` and `connect.ts` (with the takeover notice), so a confirmation
  alone (a page without a relay) loads no connect dialog or setup steps. The connect
  dialog derives everything from `mcp` and a few flags in one `render()`, which also
  keeps the focus; the bookkeeping of which apps paired while it was open is gone and the
  confirmation names every connected app. The check mark is drawn by the stylesheet.
- Styling: the README documents the dialog classes (`.tab-mcp-dialog`, `.tab-mcp-connect`,
  `.tab-mcp-confirm`, `.tab-mcp-replaced`) and the button kinds (`.tab-mcp-primary`,
  `.tab-mcp-danger`, `.tab-mcp-copy`) and says in one sentence how to override (two
  classes, outside cascade layers). The other class names stay in the code but may change.
  A shadow root (DEC-135) was again not taken: it would end styling by class name.

## DEC-153: "Allow until reload", listed and kept across re-registration

2026-11-14, iteration 38 (review finding CU 11). Amends DEC-096 (its label) and the
removal rule of the tools allowed always.

- The button is "Allow until reload", left of Allow (most platforms put the default
  rightmost), with the note "Allow until reload: X will run for <app> without asking,
  with any arguments, until you reload this page or disconnect <app>." The option is
  still `alwaysAllow`.
- The connect dialog lists under each connected app "Runs without asking: …" (titles)
  with "Ask again", which forgets that app's entries.
- An entry is kept while its tool is registered again unchanged: a tool's absence counts
  only after the current task (the `toolschange` is read in a microtask), which is when
  React's `useTool` has registered it again, and an entry remembers the title and
  description the user saw; a tool registered with other ones is asked again (and leaves
  the list then). Before, any re-registration dropped the entry silently.

## DEC-160: tab-mcp for Chrome takes Overmark's look: paper and ink, every colour a token (owner)

The owner, 2026-11-13: "Overmark did a redesign of the Chrome extension. Apply the same
design language and best practices to tab-mcp-extension as well." Iteration 39, designed
in [tab-mcp for Chrome: the look](design/extension-look.md). Measured before: the text
was fine, the boundaries were not (a button's, a field's and a card's border 1.24:1 on
its surface in light, 1.28:1 in dark), as in Overmark before its redesign.

- The side panel and the question window are paper (`--paper`) with sheets on it
  (the pairing step, a question). The sections ("AI app", "Tab in front", Settings) stand
  on the paper with a rule between them; no cards, no shadows.
- Overmark's tokens with its names and values for surfaces, text, lines, actions and
  messages, so the two style sheets can be compared; one type scale, one spacing scale,
  radii 6, 10 and 999; system fonts.
- Buttons, fields and switches have an edge (`--edge`) that reaches 3:1. A control that
  takes no click (`disabled`, or `aria-disabled` during the wait after the layout moved)
  is flat in colours of its own, never dimmed by opacity.
  **Amended 2026-12-22 for switches (owner):** a switch says on or off and nothing else,
  as grey read as off. During a wait only the words beside it are muted; one not to be
  had for longer is paler in its state's own colour, with the reason beside it.
- One `:focus-visible` ring for every control; `prefers-reduced-motion` stops the
  transitions; in forced colours every filled control keeps an edge and each rule names
  the hover and unavailable states that would outweigh it.
- Nothing is said in a tooltip alone: the pairing address is shown whole, on as many
  lines as it takes; what a tool's "Ask first" does is one line over the tool list.
- The second click of Disconnect and of New address (with apps paired) is on a button
  filled in red (`data-armed`).
- The toolbar icon's badge colours are one constant (`src/look.ts`), the light tokens'
  values with white text.

Not taken from Overmark: its top bar, margin rail, chips, banners, the warning sign and
the page overlay's rules (they are for its views and marks), and any of its code as a
dependency.

## DEC-161: No button of tab-mcp for Chrome is amber (owner)

2026-11-13, iteration 39; the owner confirmed the design's proposal. In Overmark amber
marks the one action of a view that starts drawing; its copy of this extension's AI app
card uses the ink "strong" button for "Turn on AI access" and "Allow". This panel has
no drawing action, and an amber "Allow once" would push the answer to a question. "Turn
on AI access", "Done", "Save" and "Allow once" are strong (ink); amber is the dot of a
connection that is connecting, retrying or waiting for an app, with a ring
(`--accent-edge`), since amber alone is 1.67:1 on paper. The AI app card then looks the
same in both extensions.

Amended by DEC-180 (iteration 43): "Allow once" is no longer strong; the question card's
answers are all default buttons. No button is amber still holds.

## DEC-162: What a colour says in tab-mcp for Chrome's panel

2026-11-13, iteration 39. Overmark's status colours are a mark's status; here a colour
says one of these, and a word says it too:

- The connection's dot: grey (`--ink-2`) off, amber with a ring while connecting,
  retrying or waiting, green (`--ok`) on. A paired app's dot is green only while
  connected.
- Pills: plain (`--wash`) for what only reads, is left out or cannot be read; the
  warning's tint for a tool that asks first and has no switch; green for a page that
  offers tools ("WebMCP · n tools").
- Switches (AI access, a tool's "Ask first"): the track is the edge colour off and ink
  on, the knob the ink's counter colour. Knob on track and track on paper are at least
  3:1 in both positions and both schemes (light 16.07 and 14.61 on, 3.86 and 3.51 off;
  dark 15.89 and 15.89 on, 4.39 and 4.39 off); this replaces the two tokens iteration 36
  added for EQ 17. A tool's "Ask first" is drawn as a switch, smaller: it was a native
  checkbox with `role="switch"`.
- Red is a failure (a problem's notice, its text in ink) or the second click of a
  disconnecting action; the warning's tint is the notice that the address is in use
  elsewhere.

## DEC-163: Tests hold tab-mcp for Chrome's look

2026-11-13, iteration 39, as in Overmark (its DEC-024).

- `test/contrast.test.ts` reads the two token blocks from `style.css` and asserts every
  pair the design's tables list, in light and dark: the exact ratio, and text at least
  4.5:1, boundaries, dots and a switch's parts at least 3:1 (WCAG 2.2, 1.4.3 and
  1.4.11). It also parses the style sheet and holds: no colour literal outside the two
  blocks; no token unused or undefined; no `opacity`, `filter` or blurred shadow; no
  hover rule that reaches a button that takes no click; amber on the waiting dot only;
  one focus rule; the reduced-motion block names every selector with a transition; the
  forced-colours block names the states that outweigh it. A new colour or pair fails
  the test until the table has it.
- `test/extension.browser.test.ts` in Chrome for Testing: nothing reaches past the panel's edge at
  345, 360 and 420 px in its widest states; no button is amber; the tokens arrive as
  computed under an emulated light and dark scheme; both switches' contrast is measured
  from the computed colours.

## DEC-164: A served port can ask its own question; it never goes over the port (owner)

2026-11-14, iteration 40 (feedback from an integrator: a site's own assistant, whose chat
in an iframe forwards the port over its WebSocket to the backend). Scope approved by the
owner on 2026-11-13. Amends DEC-124's advice.

- `serve(port, { client, onConfirm? })`: with it, the consequential calls of that port
  ask `onConfirm` instead of `TabMcpOptions.onConfirm` and the library's dialog. Calls
  through the relay and WebMCP keep the page's. Same signature and answers (`true`,
  `false`, `"unanswered"`; anything else and a throw are a refusal, normalised in the
  lazy chunk as the core does for the page's). `request.signal` is the request's: it
  aborts on `http.cancel`, on the time limit (DEC-167) and when the serve closes.
- Why: the integrator auto-allowed its own assistant (DEC-124 told pages to answer
  `onConfirm` themselves for `kind: "local"`), because the library's dialog in the page
  is the wrong place and language for a chat. With a question per port the site asks
  in its chat, in the user's language, and keeps the check.
- The question is not sent over the port, and the library has no message for it. The
  other end of the port is the caller that wants the tool to run; a model that follows
  injected text would answer yes there. The README says the answer must come from the
  user's click in UI that the assistant's backend cannot answer for, and no longer
  suggests `return true` for `kind === "local"` (tool results carry third-party text into
  the model, and the question is the one check between that text and the tool).
- In the lazy chunk; no change to the core.

## DEC-165: `callers` per tool replaces the `webmcp` registration option (owner)

**Amended by DEC-222:** `TabMcpOptions.webmcp` is on by default; `webmcp: false` turns
WebMCP off for the page.

**Amended by DEC-215** (after DEC-209): every tool is mirrored by default, and a
mirrored tool that asks gets no question from the library for an unvouched WebMCP
call (an agent in the browser, another extension, an `exposedTo` origin); `callers`
without `"webmcp"` is how a page keeps such a tool from them.

2026-11-14, iteration 40. The owner ruled out reusing `exposedTo`: in the WebMCP draft it
is a list of origins and is passed through to the native registration (DEC-143).

- `RegisterToolOptions.callers?: ("relay" | "local" | "webmcp")[]` (type `ToolCaller`,
  `ToolCallClient["kind"]`). Without it a tool is for every caller, and WebMCP gets a
  consequential (or only `destructiveHint`) tool only when `callers` lists `"webmcp"`:
  the rule of DEC-115 and DEC-143, unchanged.
- The boolean `webmcp` is folded in, not kept beside it: two options would have states
  that contradict each other (`webmcp: false` with `callers: ["webmcp"]`), and `webmcp`
  said only half of what `callers` says. `{ webmcp: true }` is `callers` with
  `"webmcp"` listed, `{ webmcp: false }` is `callers` without it. A breaking change in
  the same client minor as iteration 38; the CHANGELOG has the migration.
  `TabMcpOptions.webmcp` stays: it turns WebMCP on for the page.
- For a caller that is not listed the tool does not exist: `tools/list` leaves it out,
  `notifications/tools/list_changed` fires only when that caller's own list changed
  (`watchTools` compares the visible list before and after each change of the
  registry), and a call is answered exactly as for an unknown tool
  (`Tool <name> not found`, -32602), so a caller cannot learn of hidden tools.
- Built without splitting the core: the relay and a port filter in the lazy chunk
  (`toolsFor` in `serve.ts`: `callers?.includes(kind) ?? true`), the WebMCP rule stays in
  the core's mirror, and a WebMCP call comes only for a mirrored tool. A shared helper
  imported by both would have made the bundler move `registry.ts` into a chunk of its
  own (6.8 KB core in two files). The list is copied at registration and checked
  (`TypeError`); `[]` is allowed (a tool for nobody, for now). An options object that
  still has `webmcp` is refused with a `TypeError` instead of being ignored (review of
  PR 129): an ignored `webmcp: false` would put the tool into WebMCP. The core is then
  6399 B of 6400.
- React's `useTool` registers again when `callers` changes by value.

## DEC-166: Every result of an `untrustedContentHint` tool carries a marker

2026-11-14, iteration 40. Extends DEC-022 and DEC-134.

- MCP has no `untrustedContentHint`. `tools/list` keeps the mapping of DEC-022
  (`openWorldHint: true` plus the originals in `_meta["ch.ractive.tab-mcp/annotations"]`),
  and now every result of such a tool has
  `_meta["ch.ractive.tab-mcp/annotations"]: { untrustedContentHint: true }` as well, next
  to the tool's own `_meta` (an own entry under the same key is merged, the marker wins).
- Why per result: the consumer that decides how to show a result to its model often
  does not hold the tool list at that point (an agent framework's tool wrapper), and
  `openWorldHint` means something else in MCP (the tool reaches outside), so a consumer
  could not tell from it that the text is not the page's.
- Every path: set in `runCall`, before the size check and `toolcallend`, so the relay, a
  port and the page's own event see the same result; also on error results of such a
  tool, which is harmless and keeps the rule simple. A WebMCP caller gets `execute`'s
  value as before (WebMCP results are text; the native registration carries the hint).
- Tested end to end through `createTunnelFetch` and the MCP SDK client pinned to
  2026-07-28, and through the relay.

## DEC-167: A page-side time limit per served request; a cancelled call ends at once

2026-11-14, iteration 40.

- `serve(port, { requestTimeoutMs })`, 300 s by default as `createTunnelFetch` and the
  relay, a number above 0 and below 2^31 (DEC-128's rule; `Infinity` would fire at once),
  else a `TypeError`. Per request until its answer has ended, as the relay's and
  `createTunnelFetch`'s; `subscriptions/listen` (by its `mcp-method` header) is not
  limited. The relay's session has no such limit on the page's side: its relay has one.
- On expiry the page aborts the request (`execute`'s signal and the question's), sends
  nothing more for it and answers `-31002` "The page did not answer in time." itself, as
  `createTunnelFetch` would: as `http.response` with status 200 when no response had
  started, else as a last event of the stream (between two events) and
  `http.response.end`. Same code and text, so a consumer sees one error whichever end's
  limit runs out first. `docs/protocol.md` describes it.
- A call ends when its signal aborts, also when a question (an own `onConfirm`) or
  `execute` does not heed it: `decideAndRun` races both against the abort, so
  `toolcallend` says `cancelled` at that moment and a later answer is dropped. Before,
  a call that was cancelled ended only when they settled, which the time limit could not
  then promise ("end the call"). This holds for relay and WebMCP calls too; a tool that
  ignores the signal still runs on in the page, and its result goes nowhere. The
  library's dialog closes on its `close` event, a task after the call ended.

## DEC-168: A relay error names the message it answers; expired grants are announced

2026-11-14, iteration 41 (Overmark's migration review of client 0.16.0). Amends DEC-150.

- The relay's `error` `unknown_id` or `store_unavailable` that answers a `grant.revoke`,
  `grants.revokeAll` or `identity.logout` carries `for` (that message's type) and, for
  `grant.revoke`, `grantId`. The client settles a pending `revoke()` or `signOut()` on
  an error only when it names that message and grant; an error without `for` (relay
  0.10.1) settles every pending one, as 0.16.0 did. Chosen over a request id on every
  control message: the page's message already carries what identifies it (the grant;
  a sign-out is one per page), and old relays and old clients need no change.
- `unknown_id` for a grant the page lists means the relay has no usable token of it (it
  expired, or another instance revoked it): the client drops it from `grants`, with
  `grantschange`, before the `error` is emitted, so the `revoke()` of it resolves. The
  outcome the caller asked for holds; a rejection would show "Could not disconnect" for
  an app that is gone. Only with `grantId` (relay 0.10.2): with an older relay two
  pending revocations could not be told apart.
- The relay's sweep (every `sweepIntervalMs`) sends `grant.removed` `expired` to each
  connected page for the grants it told the page of (`session`, `grant.added`) that
  `listGrants` no longer lists. `deleteExpired` does not say which grants it deleted,
  and changing the public `TokenStore` interface for it would break custom stores. Cost:
  one `listGrants` per connected page with a grant per sweep, one sweep run at a time;
  only grants known before the read count, so one added meanwhile is never reported.
  Its requests in flight end as for a revocation (review of PR 131): with several
  instances the sweep cannot tell a grant that ran out from one revoked through another
  instance, whose listen streams would otherwise stay open until the session's end.
  "Revoke all" and a sign-out also remove every grant the page still lists after the
  revocation (expired since the last sweep), so `signOut()`, which waits for an empty
  list, settles.

## DEC-169: The `tools/list` sentence about the page's tab only with the library's dialog

2026-11-14, iteration 41. Amends iteration 33's `CONFIRMED_IN_TAB` (CU 9).

- A consequential tool's description in `tools/list` ends with "The page may ask the
  user to allow each call, usually in the page's browser tab." only when the library's
  dialog asks: not with the page's `onConfirm` (relay and served ports) nor, for a
  served port, with that port's own `onConfirm`. Such a question may be anywhere
  (Overmark's side panel, a site's chat).
- Not a `ui.strings` entry that can be set to empty: that is more API (a key that is not
  a dialog text, DEC-152 kept it out of the table) and every page with an `onConfirm`
  would have to know to set it, while the flag is right by default. A page that wants
  the AI app to know where it asks says so in the tool's description. An `onConfirm` that
  hands some calls to `confirmInPage` loses the sentence too; it said "may" anyway.
- Cost in the core: one closure (`ownConfirm`) on the call host.

## DEC-170: What a rejection of `revoke()`, `signOut()` and `newAddress()` tells

2026-11-14, iteration 41. Amends DEC-150.

- `revoke()` and `signOut()`: `InvalidStateError` when nothing was sent (not connected),
  `NetworkError` when the message was sent and the session ended before the answer, and
  `TimeoutError` as before. The last two leave open whether the relay did it; `grants`
  says so after the next connect. A distinct name, not a `code` property:
  `DOMException.code` is a read-only number.
- `newAddress()`: every rejection carries `addressChanged`, `false` when the old address
  could not be taken back (kept with its grants: call `newAddress()` again), `true` when
  the address changed and only connecting with the new one failed (call `connect()`).
  A property on the error that caused it, so `reason` (`network`, `replaced`, `policy`)
  stays as documented.
- `statechange`'s `reason` keeps DEC-149's rule, now documented exactly: on the change
  from `connected` and when `disconnect()`/`newAddress()` ends connecting or
  reconnecting; not on later reconnect attempts (`reconnecting.reason`), a failed
  `connect()` or the `disconnected` after a refusal. Setting it on every attempt would
  make `reason !== undefined`, the migration for the old `disconnected` event, fire per
  attempt.

## DEC-171: The WebMCP mirror is a chunk of its own

**Amended by DEC-222:** the chunk loads whenever the constructor finds native WebMCP,
unless the page set `webmcp: false`.

2026-11-14, iteration 41. Carries out DEC-119's plan; keeps DEC-115 and DEC-143.

- The constructor still reads `Document.prototype`'s `modelContext` getter
  (`nativeContext`, now in `tab-mcp.ts`); only when it finds native WebMCP and the page
  set `webmcp: true` does it import `webmcp.ts` (`mirror`), a chunk of about 0.6 KB gzipped. The
  call path stays in the connection chunk. Not the connection chunk itself: it is 16 KB
  with the validator, which a page needs only at the first call.
- The tools reach `registerTool` once the chunk has loaded, a little later than a
  microtask; nothing waited for that before either (registration was already async).
  Builds without splitting (tab-mcp for Chrome's service worker) inline it.
- Core: 6400 B before, 6082 B with the mirror out, 6216 B with iteration 41's fixes;
  the budget stays 6400 B.

## DEC-172: The store package's e2e tests wait out the extension's tool reads before leaving an origin

2026-11-14, `ci/chrome-sigill` ([chrome-webmcp-crash](operations/chrome-webmcp-crash.md)).

- Chrome's browser process crashes (a libc++ assertion; SIGILL on Linux x64, SIGTRAP on
  macOS arm64) when a content script on `activeTab` alone has
  `document.modelContext.getTools()` pending while its tab goes to another origin. Chrome
  for Testing 156 and 157 and Chromium 160 (trunk) all crash this way.
- The tests in "the store package (no host access)" call `readsSettled(tab)` before each
  such navigation: no `getTools()` of the content script pending or started for 1 s,
  watched from its isolated world over the DevTools Protocol. The tests check what they
  checked before; the build has no hook (ES 7).
- Not a retry: the trigger is known, and a retry would rebuild the whole block and hide
  a new crash. Not a Chrome bump: no version fixes it yet; CI stays on 156.0.8078.80.
- The extension does not change. Users of the store package with WebMCP on can hit the
  crash too; a report to Chromium is the remedy. Waiting in the extension before a
  navigation would cover only its own navigation tools, not the user's clicks.
- Corrected the same day, after a standalone repro: the trigger is broader. Any document
  with a WebMCP tool registered that has `getTools()` pending when it goes into the
  back/forward cache crashes the browser (page world or extension, `activeTab` or host
  access, same-origin or cross-origin); with the back/forward cache off it never crashes.
  The browser-process frames point at `ModelContextUserData::GetScriptTools`. Reported to
  Chromium as [issue 585631961](https://issues.chromium.org/issues/585631961). The test's
  wait stays: it removes the pending call, which is what the crash needs.

## DEC-176: The button over the tool list reads "Turn off Ask first" / "Turn on Ask first" (owner)

2026-11-14, `extension/ask-first-button`; amends the button of DEC-154.

- tab-mcp for Chrome's button over the tab's tool list was "Don't ask for these tools" /
  "Ask first for these tools". It is now "Turn off Ask first" / "Turn on Ask first": the
  same word as each tool's "Ask first" switch, so the button reads as all the switches at
  once. The line under it already names the site and "every paired AI app".
- Its accessible name says the same with the count, the site and every paired AI app,
  both ways: "Turn off Ask first for the 2 tools listed on https://shop.example, for every
  paired AI app" (one tool: "the 1 tool"). Before, the "Ask first" way left out "for every
  paired AI app".
- Behaviour, protocol (`set-allowed-all`) and storage do not change. The constants are
  `TURN_OFF_ASK_FIRST` / `TURN_ON_ASK_FIRST` in `src/sidepanel/card.ts`. No change to
  the privacy notice (owner).

## DEC-177: tab-mcp for Chrome reads a page's tools as rarely as its answers allow

2026-11-14, `extension/fewer-tool-reads` (owner: "try it";
[chrome-webmcp-crash](operations/chrome-webmcp-crash.md)).

- Every `document.modelContext.getTools()` pending while the tab navigates can crash
  Chrome's browser process (Chromium issue 585631961). Only Chrome can fix it; the
  extension makes the window smaller.
- The content script shares one read (`ToolReads` in `src/content.ts`): a read that
  started less than 1 s ago (`SHARE_READ_MS`) answers `page-info` and `webmcp-list`, in
  flight or done, unless the page fired `toolchange` since. A call to a tool shares only
  a read still in flight, so it never runs against a list older than the call. A read in
  flight at a `toolchange` is not shared after it.
- The worker reads the page only while someone needs it: an open side panel, or a
  connection to the relay that is not `disconnected`. A tab switch, a load or a
  `toolchange` with AI access off and no panel reads nothing; a panel that opens reads the
  page then, and a connection reads it at `connecting` (so the tools offered once it is
  up are the tab's in front) and again at `connected`. The sharing window uses a
  monotonic clock (`performance.now()`).
- Per page load in the test build (host access), counted in the content script:
  4 calls before, 1 after with the panel or the connection; 2.1 before, 0 after with
  neither. Navigating 0 to 400 ms after the load crashed Chrome for Testing 157 in 16 of
  600 rounds before and 0 of 600 after (connected); within 50 ms, where the remaining
  read is, 26 of 300 before and 2 of 300 after. Rarer, not gone.
- Not done: a debounce in the worker (the shared read already takes the burst, and a
  debounce delays every answer); skipping hidden tabs (the bridge reads only the tab in
  front). `readsSettled` in the e2e tests stays: it removes the pending call itself.
- What the AI app and the panel see does not change: lists follow `toolchange` (a new
  read), the 5 s give-up (ES 1) and the navigation handling (WM 2) are as before.

## DEC-178: The review's simplification table decided; the hosted relay stays open to any client host (owner)

The owner, 2026-11-14, on the table "Simplification, for the owner to decide" of the
[review of 2026-11-13](research/review-2026-11-13.md) and its open point on
`TAB_MCP_CLIENT_ID_HOSTS`. Built in [iteration 42](iterations/iteration-42-simplification.md)
(`simplify/relay-client`) except where a row says otherwise.

- **`TAB_MCP_CLIENT_ID_HOSTS` stays unset on `tab-mcp.ractive.ch`.** Pairing stays open
  to any AI app that publishes a client metadata document; DEC-006 and DEC-100 stand.
  The residual of RS 2 (unknown client ids can use up the shared "new client" budget,
  bounded by iteration 29's per-network charge, DEC-129) is accepted. The log shows such
  attempts: `oauth.rate_limited` for the per-network limits, `oauth.client_refused`
  with `rate_limited` or `requester_limited` for the metadata budget, `oauth.cimd_failed`
  for documents that did not load. Setting the host list is the remedy if they show up.
- **Done in iteration 42:**
  - The relay's duplicated small helpers (RQ 14): random values, SHA-256 and the
    constant-time comparison in `crypto.ts`; one bounded reader (`readCapped` in
    `body.ts`) for request bodies, the JWKS fetch and the CIMD fetch; `checkTimes` in
    `jwt.ts` for the tab assertion and the client assertion; `clientHost` once. No change
    in behaviour. The ID token's checks stay where they are: they throw `OidcError` with
    reasons of their own (`id_token_exp`, `id_token_iat`) and require `iat`.
  - The hung-read bookkeeping of `/healthz` (RQ 17): the single probe, the one-second
    deadline and the one-second reuse stay (DEC-099); while a read hangs, each probe
    after the reused second reads again instead of every 30 seconds.
  - Test hooks and unused options out of the production code (RQ 18): the CIMD fetch
    takes a `UrlPolicy` (`PUBLIC_HTTPS` in the relay; the loopback policy lives in the
    tests) instead of a test-mode flag checked in eight places; the token helper for
    tests moved out of `tokens.ts`; `PairingCodes`' `maxAttempts` and the fetcher's
    `maxBytes` are gone. `createTestRelay` stays the one seam for the remaining hooks
    (code lifetimes, caps, clocks), unexported and refused outside development.
  - The "Already connected" / "Already sent" page and its map of up to 10 000 paired
    requests (RQ 16, RS list): a second submit of a pairing form gets "This connection
    request has expired or was already used."
  - The 0.4 secret key migration (CC list): DEC-083 amended. A visitor whose last visit
    to a page was while it ran client 0.4 or older pairs again.
- **Kept:** `private_key_jwt` (RS 19, DEC-106); the CIMD defences against strangers'
  documents (RS 20; follows from the open host list above); `page_<name>` registration
  in tab-mcp for Chrome (WM 15); the shadow-root question for the dialogs stays with the
  specificity scheme (CU); the user-activation check in `connect()` and `resume`
  (DEC-009, DEC-050); the extension's switch (EQ 20) and its "Turn off Ask first" button
  (the review's "Allow all", DEC-176).
- **In a separate extension PR:** the extension's question window (EQ 18) and
  `Starter` / `attachWhenStarted` (EQ 19).
- **Done before:** the rows the review's Outcome lists for iterations 32 to 38.
- **Kept (owner, 2026-11-15, [DEC-183](#dec-183-each-npm-package-ships-its-own-changelog-owner)):**
  the hand-written zip writer and reader (EQ 21), and `schemaProblem` /
  `resolvePointer` in the core (CC).

## DEC-182: The store zip gets build provenance in the release job, and only a zip that verifies is uploaded

The owner, 2026-11-14, asked for build provenance for tab-mcp for Chrome's store zip, as
the npm packages (trusted publishing) and the relay image (BuildKit) have it. Built in
`ci/extension-attestation`; how to check it: [chrome-web-store](operations/chrome-web-store.md#build-provenance).

- **Where:** the release job of `extension-release.yml` signs the attestation, not the build
  job. The build job runs third-party code (bun install, the tests, Chrome) and keeps its
  read-only token; the release job runs none and gets `id-token: write` and
  `attestations: write` next to `contents: write`. It attests the zip it downloaded from the
  build job, verifies the attestation (`gh attestation verify`, pinned to
  `extension-release.yml` and the tag), and only then creates the release; afterwards it
  compares the release asset's SHA-256, as GitHub recorded it, with the attested zip's. The
  certificate names the workflow run, not the job, so signing in the release job attests
  the same workflow, repository, tag and commit. The attestation says where the zip was
  built, not that the build was clean: code that subverted the build job would get its
  zip attested too.
- **`actions/attest`, not `actions/attest-build-provenance`:** from v4 the latter is a
  wrapper on top of `actions/attest`, and its release notes say new workflows should use
  `actions/attest`. With only `subject-path` it signs the same SLSA build provenance
  (`https://slsa.dev/provenance/v1`). v4.2.2, pinned by commit. No `artifact-metadata`
  permission: that is for storage records of registry images (`push-to-registry`).
- **Upload:** `extension-publish.yml` verifies the release's zip the same way (job
  permission `attestations: read`) before the upload action sees it; an unattested zip
  stops the run. There is no extension release yet, so no earlier zip is left out.
- **What it does not cover:** the installed extension. The Chrome Web Store serves a CRX it
  builds and signs itself, so the attestation covers the GitHub release's zip and the
  upload only.

## DEC-180: The question card's answers are buttons of one kind (owner)

The owner, 2026-11-14: the question card in tab-mcp for Chrome's side panel must not nudge
towards allowing. Until now "Allow once" was the filled ink `strong` button (DEC-161,
iteration 39) beside the default "Don't allow". Built in
[iteration 43](iterations/iteration-43-extension-simplification.md).

- "Don't allow", "Allow once" and "Don't ask again on <host>" are all default buttons
  (sheet, `--edge`, ink text); none carries a class.
- The 750 ms guard stays: "Allow once" and "Don't ask again" take no click until the
  panel has been in front that long (`aria-disabled`, drawn flat), so for that moment
  they look waiting, not stronger.
- DEC-161 is amended to match; no button is amber still holds. "Turn on AI access",
  "Done" and "Save" stay strong.

## DEC-181: tab-mcp for Chrome without the question window and without `Starter`

The owner, 2026-11-14, on the two extension rows DEC-178 left to a separate PR (review of
2026-11-13, EQ 18 and EQ 19). Built in
[iteration 43](iterations/iteration-43-extension-simplification.md).

- **The question window is gone (EQ 18).** A click on a notification's body opens the side
  panel of the tab's window and brings the window to the front. Where Chrome refuses
  the panel (or the tab is gone), a new notification asks again, with "Allow once", its
  own 500 ms guard, and closing it is Don't allow; the panel's card (the icon's "?"
  opens the panel with a real click) is the other way to answer. Lost: the full
  arguments one click sooner in that case. The extension has one answering channel
  besides notifications: the side panel's port.
- **`Starter` and `attachWhenStarted` are gone (EQ 19).** The worker keeps one start
  promise, dropped when it rejects so the next event or panel message tries again. A
  panel's messages wait on that port's attachment as callbacks of one promise, which
  keeps their order with no buffer. The cap of 64 early messages is not kept: nothing
  is buffered by hand, the callbacks live only while one start runs, and only the
  extension's own panel page can send them. Messages that waited on a failed start are
  dropped (before, they were replayed once a start succeeded), and such a panel is
  attached at its next message. What a panel says once on connecting (its window,
  whether it is on screen, whether it pairs) is kept, the last of each of the three, and
  said again to the connection that attaches it after a failed start
  (`src/panel-port.ts`).

## DEC-183: Each npm package ships its own changelog (owner)

The owner, 2026-11-15: a developer who installs `@ractive-ch/tab-mcp-client` or
`@ractive-ch/tab-mcp` reads what changed from the package itself. No release and no
version bump with it; the next release of each package is the first to carry the file.
Branch `release/per-package-changelog`.

- Each package has its own `packages/<package>/CHANGELOG.md` with its full history and
  its link references, moved from the root `CHANGELOG.md` with the wording unchanged.
  Headings move up one level (versions `## [x.y.z][tag] - date`, kinds `### Added`),
  as Keep a Changelog has them in a file of one package.
- The build scripts copy it into `dist/`, it is in the workspace `files`, and
  `scripts/npm-pack.ts` expects it in the tarball (the pack fails without it).
- tab-mcp for Chrome, not on npm, gets `packages/tab-mcp-extension/CHANGELOG.md` the same
  way, so every package keeps its history beside its code and the root holds none.
- The root `CHANGELOG.md` is an index of the three.
- `scripts/bump-version.ts` dates `## Unreleased` in the package's own changelog; the
  release skill takes the release notes from there. A test checks that each npm
  package's changelog names its current version first and has a link for every version.
- On DEC-178's two open rows: both stay as they are. The extension build keeps its
  hand-written zip writer (EQ 21, reproducible store zips), and `schemaProblem` /
  `resolvePointer` stay in the client's core (CC).

## DEC-184: A tool's switch in tab-mcp for Chrome is "Always allow", off by default (owner)

**Superseded by DEC-245 for the switch:** a tool's switch is "Offer", on by default (off
leaves the tool out), and the "select all" over the list went. The colour rule below
stays.

2026-11-15, before the first store release; amends DEC-154 and DEC-176.

**Added 2026-11-24 (owner):** the AI access switch is green (`--ok`) while on too, as
these switches are; its ink track (`--strong`) "doesn't tell you if it's on or off".
One rule colours every switch that is on.

- Each tool's switch in the side panel's tool list was "Ask first", on by default: the
  switch that is on asked, and turning it off allowed. A permission switch that is on
  grants, in Chrome's site settings, macOS and iOS; a list of switches that are all on
  read as "all enabled"; and "Turn off Ask first" read as a double negative (owner).
- Now the switch is "Always allow", off by default, labelled "Always allow: <tool>";
  on, the tool runs without asking on that site for every paired AI app. Only the tools
  the user allowed show a switch that is on. The line over the list: "Always allow, on:
  the tool runs without asking on <origin>, for every paired AI app. Off: it asks you
  before each call."
- Over the list, "Always allow all" is a switch too (owner; it was a button "Always allow
  all" / "Ask again for all"), as a "select all": on once every listed tool that asks
  is allowed, off while one asks (a click then allows the rest), turned off every one
  asks again; `set-allowed-all` as before. Its accessible name starts with its label:
  "Always allow all: the 2 tools listed on <origin>, for every paired AI app". It waits
  750 ms when the page changes which tools it is for, not after the user's own click.
- The question's third button, "Don't ask again on <host>", is "Always allow on <host>"
  (owner): the same words as the switch it turns on. Its note: "Always allow on <host>:
  this tool runs without asking there, for every paired AI app, until you turn off its
  'Always allow' in the tool list."
- A tool's switch that is on has the green track `--ok` (the connected dots' colour; the
  knob `--on-strong` on it is above 3:1 in both schemes); off it keeps the neutral
  `--edge` track. Not red when off (owner, after the question): off is the safe default,
  and a list of red switches would read as an error. The AI access switch keeps ink.
- Behaviour, protocol (`set-allowed`, `set-allowed-all`) and storage do not change: the
  switch on is the site's "allowed" entry, as the switch off was before. The library's
  "Always allow" (now "Allow until reload", DEC-096) is a different thing and keeps its
  history. PRIVACY.md and the ractive.ch privacy page no longer name the controls, only
  the data: the tools allowed to run without asking, per site (owner).

## DEC-185: tab-mcp for Chrome shows questions in a modal dialog (owner)

2026-11-15, before the first store release.

- The questions were cards at the panel's top. In a panel scrolled down to the tool list,
  or opened from a notification while it was scrolled down there, a new one was out of
  sight; with the panel in front no notification is sent, so it ran out unseen (seen by
  the owner twice). Scrolling the card into view did not help when the panel was shown
  from a notification.
- Now the cards are in a native `<dialog>` opened with `showModal()`: in the top layer,
  over the panel wherever it is scrolled to, the rest inert, the backdrop the token
  `--scrim`. It opens with the first question and closes with the last; Escape does not
  close it (the `cancel` event is prevented): a question ends with an answer or its
  60 s. The first focusable element takes the focus (the arguments); Allow waits as
  before (DEC-180's buttons, iteration 35's wait).
- "Not answered in time" takes its card's place in the dialog while other questions
  wait, else it floats over the panel's top (`position: fixed`), wherever the panel is
  scrolled to: in the warning's tint, bold, for 15 s or until its OK (owner: at 6 s in
  `--wash` it was gone before it was seen). Floating, it moves nothing.
- A page Chrome shows again from its back/forward cache loads nothing, so the
  extension did not read its tools again after Back ("changed while its tools were
  read" for good). The content script reports `pageshow` with `persisted` as a change,
  and a read that caught the tab between two pages reads once more after 1 s.
- The controls under the dialog ignore a click for 750 ms after it goes (ES 5): a double
  click on its last Allow must not land on an "Always allow" switch below. This wait is
  not shown (no `aria-disabled`, no disabled look; `data-quiet` on the body for the
  tests): nothing moved, and the switches flickered grey after every answer (owner). The
  shown wait stays where the panel moves: the notice at the top, the button's new label.

## DEC-186: tab-mcp for Chrome's access to all sites in plain words (owner)

2026-11-15, before the first store release; amends DEC-154's host-access wording.

- The button "Read all sites without a click" read like a search phrase, and the
  paragraph before it (the click on the icon, then Chrome's prompt quoted) was longer
  than what it explains (owner). Now the button is "Give access to all sites", with one
  line under it: "Then tab-mcp reads every tab without a click on its icon. Chrome asks
  you first." Granted: "tab-mcp has access to all sites." with "Remove access to all
  sites". Not "Allow on all sites" (Overmark's), which would mix with "Always allow".
- Not pushed (owner asked; declined after the question): no "for the best experience".
  With it every site in front is visible to the paired AI apps while AI access is on,
  not only the tabs clicked; the panel states the option, the user chooses.
- The notice for a tab it may not read says only "Click the tab-mcp icon in Chrome's
  toolbar to let it read this tab." (the sentence on Chrome's own pages goes); it is a
  notice in the warning's tint, and a readable tab whose tools could not be read says
  why there instead of an empty list. The AI app's texts name the new button.

## DEC-187: The development build has the Chrome Web Store id (owner)

2026-11-16. The Chrome Web Store gave tab-mcp for Chrome the id
`jjhddplkjikmbpcobcnfebnglgjomfgh`. The development build had its own id,
`handeaggdjdkpniflkjlknlcfbjifkng`, from a key outside the repository
(`~/.config/tab-mcp/extension-key.txt`), and the hosted relay allowed both.

- The development build's manifest carries the store item's public key,
  `packages/tab-mcp-extension/manifest-key.txt` (dashboard: Package → "View public key"),
  so every development build has the store id, on every machine and in CI. A test checks
  that the key gives that id.
- The key is public: the store ships it in every copy of the extension. Anyone can load
  an unpacked extension with this id, as with any store extension; the relay's origin
  list limits abuse and is no security boundary (DEC-108).
- A development build and the store's cannot be installed in the same Chrome profile;
  the store's is tried in another profile.
- The store build still has no `key` (the store adds it), and `--zip` still refuses one.
- The old development id leaves the relay's allowed origins once the store build works
  from the store. `TAB_MCP_EXTENSION_KEY_FILE` and the key file in `~/.config` are gone.

## DEC-188: tab-mcp for Firefox gives pages WebMCP from its content script (spike)

2026-11-16, iteration 44 ([research](/research/firefox-webmcp.md)). Firefox has no
WebMCP; the owner's idea: the extension supplies it.

- **One codebase, a build flag.** `bun scripts/build.ts --firefox` builds tab-mcp for
  Firefox from `packages/tab-mcp-extension` (`dist-firefox/`, add-on id
  `tab-mcp@ractive.ch`). What differs is in `src/browser.ts` and the manifest: the
  sidebar for the side panel, an event page (`background.scripts`) for the service
  worker, notifications without buttons, Chrome's extension CSP (Firefox's default
  `upgrade-insecure-requests` turned a relay on the loopback into `wss:`), and Firefox's
  words in the panel. The Chrome build carries none of it (a build test).
- **The polyfill runs in the content script, with `exportFunction`** (`src/firefox/webmcp.ts`),
  registered at `document_start`: it defines `document.modelContext` and
  `navigator.modelContext` on the page's prototypes, an `EventTarget` of the page's realm
  whose methods run in the content script, which keeps the tools. No main-world script
  and no channel through the page: the page sees that the API exists and can use its own
  tools, nothing else. `content.ts` gets an object with what it reads from Chrome's
  native WebMCP, so the bridge is unchanged. Where Firefox has WebMCP of its own (a
  native attribute is visible through the Xrays) the polyfill steps aside.
- **What must outlast the content script lives in the page** (added the same day, after
  the owner found open pages without tools after a reload of the add-on): an extension
  reload or update ends the content script, Firefox makes every function it exported a
  dead object, and the page registered its tools once, while loading. So the page's
  `modelContext` object, its tools (each with its signal) and its `on…` handlers are kept
  in a `Map` of the page's realm, and the prototypes' getters are the page's own
  `Map.prototype.get` bound to it, which outlives the script. The next content script
  (put into every open page at the install or update) finds the map through the getter,
  registers the tools again and puts its methods on the same object: references the page
  or its polyfill hold work on. The page can reach the map too (the getter with its key):
  what it finds there is its own tools, which it can change anyway.
- **Why not the others**: a main-world script exposes its code, data and channel to the
  page (MDN: "the web page can detect and interfere"); `userScripts` is for user script
  managers only on AMO; MCP-B's `postMessage` channel can be read and forged by the page.
- **Host access is needed for it to matter.** Pages look for the API once, while
  loading (Shopify, Hydrogen, the polyfills, Mintlify, GitBook, ReadMe): the script must
  be there at `document_start`, which only the registered content script is; a click on
  the icon injects it too late for them.
- **The event page is kept up while AI access is on**: Firefox stops an idle event page
  after 30 s, WebSocket or not; a port from a content script does not keep it, Manifest
  V3 ignores `persistent`. An extension API call every 20 s resets Firefox's timer.
- **The cost no mechanism avoids**: in Firefox a `document.modelContext` tells every
  page the polyfill runs on that the user has the extension (DEC-113 counted this
  against registering recipes). Open for the owner, with whether the build goes on.
- **Tests**: `test/firefox.ts` drives Firefox over WebDriver BiDi (built in, no driver):
  the test build installed as a temporary add-on, the panel opened by the test build in
  a tab (BiDi reaches neither the sidebar nor an extension page by navigation).
  `test/firefox.browser.test.ts` runs Chrome's test page through a relay and an MCP client.
  `test/firefox-sites.ts` checks real sites by hand. ff-rdp's `launch --temporary-addon`
  (ff-rdp#371) works with the build too.

## DEC-189: A relay can admit any Firefox extension (`moz-extension://*`) (owner)

2026-11-16, iteration 44, question 5; amends DEC-108. The owner asked for the hosted
relay to admit tab-mcp for Firefox.

- Firefox sends `Origin: moz-extension://<UUID>` from an extension's pages (checked:
  the background's WebSocket), and the UUID is made up for each installation, not the
  add-on id. No list can name one Firefox extension; it is all or none.
- `TAB_MCP_ALLOWED_ORIGINS` takes the entry `moz-extension://*`: an `Origin` of
  `moz-extension://` and a lower-case UUID, nothing else (not the entry itself sent as
  a header, not Safari's scheme). The session keeps the real origin, which the pairing
  page shows as "the browser extension moz-extension://…". It pairs by code always: no
  identity provider can vouch for any extension's users. The relay logs
  `relay.firefox_extensions` at start.
- Not in `TAB_MCP_SITES`: a site's name would be given to every Firefox extension.
- What it admits beyond tab-mcp for Firefox: any Firefox extension's pages, never a
  website. DEC-108 already holds that a Chrome id is no proof of the publisher; the
  pairing code, read in the extension's panel, ties an AI app to it.
- Released in relay 0.11.0; the hosted relay has `moz-extension://*` since 2026-11-16
  (ractive.ch#123, applied with tofu after the deploy of 0.11.0).

## DEC-190: A release publishes itself to the Chrome Web Store, as a CRX we sign (owner)

2026-11-16, after 0.1.0 went public. The owner asked for the extensions (tab-mcp for
Chrome, Sitegloss) to deploy automatically, with Verified CRX uploads, through
ractive/release-workflows, keeping the GitHub attestation.

- `extension-release.yml` runs the job `publish` after it creates the release:
  `chrome-extension-publish.yml` of ractive/release-workflows, pinned to a commit, in the
  environment `chrome-web-store` (the owner approves each run). It replaces
  mnao305/chrome-extension-upload; `extension-publish.yml` runs the same job by hand.
- The zip's build provenance (DEC-182) is verified before anything is signed, and the
  CRX wraps exactly the verified bytes: the attestation stays the record of what the
  store got.
- Verified CRX uploads: the item takes only uploads signed with our RSA key (CRX id
  `jbpcbkngalkckpjgonfkhhcipjmnnofh`), so the Google account alone cannot publish an
  update. The key lives on the owner's machine, in the password manager and as an
  environment secret; never in the Google account. A secret with another key fails
  before the upload (`signing-key-id`).
- No third-party code where the keys are: the CRX is packed by inline Python (standard
  library, `openssl`), byte for byte Chrome's `--pack-extension` (release-workflows'
  selftest compares the two on every change); the API is called with `curl`.

## DEC-191: Pages may tell that the extension is installed (owner)

2026-11-16, iteration 44. Where the browser has no WebMCP of its own (Firefox, and
Chrome without its flag or a site's origin trial), the extension gives the pages it may
read `document.modelContext` as they start loading (DEC-188). A page's script can see
that the API is there and, from how it behaves, that it is this extension's.

- Accepted by the owner: the page learns that it is installed, nothing else (not the
  user, the relay or the AI app), and only on pages the user gave it.
- PRIVACY.md and the README say so; the published policy on ractive.ch has to say it
  before a release with the polyfill.

## DEC-192: Page tool descriptions up to 8000 characters (owner)

2026-11-16. WebMCP has no server instructions, so a page explains its tools in their
descriptions; 1000 characters cut saturnus's (5.1 KB) off.

- `MAX_DESCRIPTION` is 8000; a page's error and why a tool is not offered keep 1000
  (`MAX_ERROR`).
- All of a page's descriptions together keep at most 65536 bytes (UTF-8, after the origin;
  `MAX_DESCRIPTIONS_BYTES`, the owner's number): past it the longest are cut to one
  common length and the shorter stay whole. Without it 64 tools of 8000 characters were
  about 512 KB in ASCII and up to about 1.5 MB in scripts of 3 bytes a character, past the
  relay's 1 MiB message, and far past what an AI app's context should carry. A total budget across a page's descriptions would prevent it; not decided.

## DEC-193: The extension is called "tab-mcp browser extension" (owner)

2026-11-16, before the Edge Add-ons listing. "tab-mcp for Chrome" read wrong in the Edge
store and may not pass Microsoft's certification, and the Firefox build (DEC-188) was
"tab-mcp for Firefox". The owner chose one name for every store and every build.

- The manifest name, the toolbar button, the side panel's title, the notifications and
  what AI apps get (`PRODUCT`, the server's title and instructions); in prose "the
  tab-mcp browser extension". The store zip is
  `tab-mcp-browser-extension-<version>-store.zip` from 0.2.0.
- The MCP server name is `tab-mcp-browser-extension`, and
  `tab-mcp-browser-extension-firefox` in the Firefox build, so one AI app can pair with
  both (one name in every build since DEC-249). The library derives the address secret's storage key from the server name, so
  the update gives the extension a new address and AI apps pair again: accepted by the
  owner, no compatibility code.
- The Chrome Web Store item keeps its id; the listing takes the name from the manifest
  with 0.2.0. Any slug in a store URL redirects to the item.
- History keeps the old name: the decision log, iterations, research and the changelog's
  0.1.0 entry.

## DEC-194: A release publishes itself to Microsoft Edge Add-ons too (owner)

2026-11-17, after the Edge Add-ons item was created by hand with 0.2.1. The owner asked
for the Edge upload to be automated as well.

- `extension-release.yml` runs the job `publish-edge` after it creates the release:
  `edge-extension-publish.yml` of ractive/release-workflows (v0.7.0, pinned to a commit), in
  the environment `edge-add-ons` (required reviewer, tags `extension-v*` only), with the
  Publish API's `EDGE_CLIENT_ID` and `EDGE_API_KEY`. `extension-publish.yml` runs it by hand
  (store `edge` or `both`).
- Beside the Chrome Web Store job, not after it: one store's failure or rejection does not
  hold back the other, and each waits for its own approval.
- The same verified zip: its build provenance (DEC-182) is checked before the upload, so the
  attestation is the record of what Edge got too. Edge has no signed uploads, so whoever
  holds the API key could upload another zip; the key lives only in the environment and
  in the owner's password manager, and it expires.
- No third-party code in the job: the API is called with `curl`, as for Chrome (DEC-190).

## DEC-195: A release publishes itself to addons.mozilla.org, with its source (owner)

2026-11-17. The Firefox build (DEC-188) went to addons.mozilla.org by hand with 0.2.0;
the owner asked for the next items in order, this one after the privacy text.

- `extension-release.yml` builds the Firefox store zip (minified, no source maps) beside the Chrome
  one, and the source archive `tab-mcp-<version>-source.zip`: `git archive` of the built
  commit plus a `SOURCE_DATE_EPOCH` file. It builds the Firefox zip from that archive
  again, as AMO's reviewers are told to, and stops when the bytes differ; then it attests
  all three and attaches them to the release.
- The job `publish-firefox`, beside the Chrome and Edge jobs: `firefox-extension-publish.yml`
  of ractive/release-workflows (v0.8.1, pinned to a commit), in the environment
  `firefox-add-ons` (required reviewer, tags `extension-v*` only), with
  `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`. It uploads the Firefox zip as a new listed
  version with the source archive and the reviewers' notes. `extension-publish.yml` runs it
  by hand (store `firefox` or `all`, which replaces `both`).
- The Firefox build needs Firefox 140 or later (was 128): `data_collection_permissions`,
  which AMO requires of new add-ons, is read from 140 on, and 140 is the current ESR.
  The Firefox tests' minimum moves with it (2026-11-23, after DEC-220): `test:browser`
  and the Firefox harnesses (`test/firefox-e2e.ts`, `test/firefox-fill.ts`) need 140.
- No third-party code in the job: AMO's API is called with `curl`, each request with a JWT
  made by Python's standard library (release-workflows).

## DEC-196: One fixed address per app; the code alone finds the page (owner)

2026-11-19, [iteration 45](/iterations/iteration-45-fixed-address.md). The owner gave
Sitegloss to a colleague whose company does not let members add custom connectors to
Claude. An Owner can add one for the organisation, by one exact URL without a pattern;
every member then signs in to it by themselves
([add a custom connector](https://claude.com/docs/connectors/custom/add-unlisted), read
2026-11-19). An address that names the tab (DEC-027) cannot be allowed that way. Request
headers exist there (beta) only as one credential for the whole organisation, so what
differs per user has to come from the OAuth sign-in. Owner: "Let's do it. No backwards
compatibility. We can start fresh."

- **Address** `https://<relay>/s/<app>/mcp`, the same for every page of an app. `<app>`
  is the app id: 1 to 32 characters of `a-z`, `0-9` and `-`, not starting or ending with
  `-`. `/a/{id}/mcp` is gone.
- **The page names its app** in `hello.app.id` (required). The library takes the `app`
  option, or derives the id from `server.name` (lower case, letters without their marks,
  each run of other characters one `-`, at most 32), which already decides the storage
  key of the secret. The relay's site list cannot name it: Firefox gives every
  installation of an extension its own origin, and one origin can run several apps (the
  examples on ractive.ch). The tab-mcp browser extension sets `tab-mcp-extension` and
  `tab-mcp-extension-firefox`.
- **The secret stays, and the address id is of the app and the secret together**:
  `base32(sha256(app + "\n" + secret))` (amends DEC-027). Sessions, grants and tokens
  are keyed by it as before; it is no longer part of a URL. The same secret under
  another app is another page, with its own session and no grant of the first: a token
  never reaches a page that names another app than the one it was made for, and an
  origin with a copied secret cannot take over the page of an app it may not serve
  (DEC-197). Found by the reviews of the first version, where the id was the secret's
  alone and the token's app was only compared with the URL.
- **Pairing**: `/authorize` takes the app's address as `resource` and always shows the
  form; it no longer looks whether a page is open, so it tells nothing about that. The
  typed code finds the session among the app's pages (one index of the relay's live
  codes; a code counts only at the address of its page's app and is not used up
  elsewhere). The authorization code, and then the grant, are for that session's address
  id.
- **Tool calls**: the bearer token's record gives the address id and with it the
  session. `TokenRecord` carries the app (RFC 8707): a token is refused at another app's
  address, and a refresh naming another `resource` is `invalid_target`. The SQLite store
  is at schema 6; the step to it deletes the tokens from before, which were for
  addresses that no longer exist.
- **The code** is 8 letters of `BCDFGHJKLMNPQRSTVWXZ` (RFC 8628 §6.1; 2.56 × 10¹⁰
  values), sent to the page as `XXXX-XXXX`, typed in any case with or without the dash,
  unique among the relay's live codes, 2 minutes, single use. No attempts per code and
  no `locked` (amends DEC-028, DEC-060): a wrong guess does not belong to a code any
  more. One text for a wrong and an expired code.
- **Guess limits per network** (an IPv6 /56): 10, then one a minute; a right code is
  given back, malformed input is not a guess (DEC-061 kept). A sign-in is charged when
  it starts and given back when it pairs, so the people of one office signing in one
  after another are no guesses. No limit per address
  (there is none to charge) and none across networks: a limit anyone can use up locks
  the owners out (the lesson of DEC-061). One network's 1 450 guesses a day hit one of
  N open dialogs with probability N × 5.7 × 10⁻⁸ a day; a party with M networks has M
  times that, and nothing but the code's length stands against it.
- **Open requests** are capped per network (10: the eleventh pushes out that network's
  own oldest, so nobody is refused for loading the page again) and in all (10 000,
  evicting the oldest request among those of the networks that hold the most). The caps
  per address, and "no request while the page's dialog is closed", are gone (amends
  DEC-088): a request no longer names a page.
- **What the pairing page says**: the AI app's name and verified host, and the app id
  from the address. Not the page's origin or its own name for itself: the relay does not
  know the page before the code, and after it the browser goes back to the AI app. The
  code is the proof that the user sees the page they mean.
- **Identity binding** (`oidc`, DEC-079): the sign-in comes first. The grant is for the
  app's page whose user is the signed-in person, whose dialog is open and whose session
  was open already when the sign-in started (of several, the one that connected last).
  So a sign-in under way does not pair with the page that "Disconnect all apps" just
  made new (review of PR 164). No such page, a closed dialog, a signed-out page and another
  person are one answer, as the relay cannot tell them apart. An app whose pages can pair
  both ways gets both on one page: the code field, and "Sign in instead".
- **A tab assertion's audience** (DEC-076) is the app's address, so it no longer names
  one page. Its single use (`jti`), its 60 seconds and its issuer still bind it; whoever
  holds a person's assertion could bind any page of the app as that person, which before
  took the page's address too.
- **"New address"** still makes a new secret and revokes every grant (DEC-095), but the
  address people see stays: the library's dialog and the extension's panel call it
  "Disconnect all apps". The method is still `newAddress()`; renaming it is open.

What gets weaker, recorded in the threat model:

- The code is the only thing that selects a page.
- A user who reads their code out to someone gives that person's AI app access. Before,
  the address was needed too. Identity binding is the cure where a site has it.
- A tab assertion is not bound to one page.
- With identity binding, anyone can open `/authorize` for an app with a client of their
  own. If a user follows such a link and clicks Connect while their page's dialog is
  open, a single sign-on that asks nothing pairs that client with their page. Before,
  it took the page's address to get that far. The page names the client's verified
  host, and the dialog must be open, which for `oidc` has no time limit. Open: a time
  limit on the open dialog, or a confirmation in the page.
- Everyone behind one address shares its guess limit and its ten open requests, as
  they already shared the limits on page loads and form posts: someone on the same
  network can keep it out of pairing. Before, that took the victim's address for the
  guess limit.

## DEC-197: Sites may reserve apps

Iteration 45. The app id in an address is the page's own word (DEC-196), so on a relay
that serves several origins any of them could serve `/s/sitegloss/mcp`. An organisation
that allows that URL allows an app, not a relay.

- `sites[].apps` lists the app ids an origin serves. Its pages may name only these, and
  no origin that does not list an app may serve it: not another site, not an origin of
  `TAB_MCP_ALLOWED_ORIGINS`, not a Firefox extension, not anyone on an open relay.
- An app no site lists is open to every origin the relay allows, as an app name was
  before (DEC-045).
- A page whose origin may not serve the app it names gets `error` `app_not_allowed` and
  close 1008, before anything is claimed, so it cannot end the session of a page that
  may.
- **Firefox**: no list can name one Firefox extension (DEC-189), so an app reserved for
  a Chrome extension's origin cannot also be served by its Firefox build. That build
  needs an app id of its own, which the operator leaves unreserved.
- Which pairing methods the page for an app offers comes from this configuration alone
  (`pairingKindsOf`): the methods of the sites that list the app, or, for an unreserved
  app, of every origin that could serve it.

## DEC-198: One relay instance; DEC-098 is withdrawn

Iteration 45. DEC-098 let a load balancer send every request of one address to the
instance that holds its tab, by the address id in the URL. With DEC-196 the request that
matters carries no address: a typed code must reach the instance whose page shows it, and
a form post cannot be routed by its body's code.

- `/tab?a=`, `bad_address`, close code 4009 and `address_mismatch` are gone, and the
  address id no longer leads the authorization code or the OIDC `state`.
- "Running several instances" leaves `docs/self-hosting.md`. One process serves 500
  sessions by default and far more when asked; the token store may still be shared.
- If it is ever needed again: a shared index of live codes and sessions, and tokens
  that name their instance. Not built.

## DEC-199: The pairing form has hooks for an extension in the same browser (owner)

Iteration 45; the owner, 2026-11-19: "That would be cool", and "the 'type in the code
manually' flow still needs to work. I also had the case, where I did the pairing in
another browser".

- An extension that is the page (Sitegloss, the tab-mcp browser extension) can see the
  relay's `/authorize` page when it opens in its own browser, ask its user ("Connect
  Claude (claude.ai)?"), and on Allow write its own code into the form and submit it.
  The relay still checks a real code; nothing about the relay's checks changes.
- The page cannot call the extension (no scripts, DEC-057), so the extension reads the
  page. The hooks, version 1: on the form `data-tab-mcp-pairing="1"`, `data-app`,
  `data-client-name`, `data-client-host`; on the field `data-tab-mcp-field="code"`; on
  the button `data-tab-mcp-action="connect"`. They say what the page says and never hold
  a code. A relay test pins them.
- An extension must act only on a top-level page of its relay's origin, only for its own
  `data-app`, and only after its user said yes: one click is less than opening the
  dialog and typing, and any site can be a client with a name of its choice, so the
  question must show the verified host.
- Typing the code stays the way that always works: another browser, another profile,
  another device, or a user who ignores the question.
- Built in Sitegloss, after this release; the tab-mcp browser extension may follow.

## DEC-200: Allowed tools last until the app is disconnected; pages get them as an API (owner)

Iteration 46; amends DEC-096. The owner, 2026-11-19: "The goal is that we have in every
demo app (page) a way to select which tools to allow always plus a switch to 'allow
everything always, no questions asked'." The shape below is the library's, not the
owner's.

- **Per grant, as the user saw it.** An allowance is per AI app (grant) and tool, with
  the title and description the user saw; a tool registered with another one asks again
  and leaves the list. "Allow everything, no questions asked" is a switch of its own per
  grant: it covers every tool, also later, changed and destructive ones, so a change
  does not end it. A tool that is not registered keeps its allowance (DEC-096's
  "unregistered is forgotten" cannot survive a reload, which registers every tool
  again).
- **Kept until the grant ends.** `alwaysAllow: true` keeps them in `storage` under the
  secret's key with `#allowed` (grant ids, tool names, what the user saw, a 32-bit
  fingerprint of the secret; no arguments or results); `"until-reload"` keeps them in
  memory, DEC-096's scope; `storage: null` is memory too. They are pruned only on what
  the relay says (a session's grants, `grant.removed`, `newAddress()`), never on a
  dropped connection or before the first session, or a reload would wipe them. The
  fingerprint ends them when the secret changes, also in a tab that was not listening.
  Storage is read on every question, so a change in another tab of the address counts
  at once.
- **Honoured wherever a call is confirmed.** The check runs before the page's own
  `onConfirm` too: a page with its own UI otherwise could not use the switches, and
  React's provider always installs one. Only relay AI apps: WebMCP agents and served
  ports have no grant.
- **The dialogs.** The confirmation's third button says how long it lasts ("Always
  allow", or "Allow until reload" when nothing is kept) and never offers "everything":
  that is a deliberate act, not an answer to one question. The connect dialog shows,
  under each connected app, a switch per tool that asks and "Allow everything" with one
  sentence on what it means. With `alwaysAllow` unset it shows only what is allowed for
  that app, as switches that can only be turned off ("everything" only while it is on):
  the user can see and end it where apps are disconnected, and is never offered more
  than the page chose (review of PR 167). Tools allowed but not registered right now are
  listed by name, to turn off.
- **Reads do not write.** `list` and `has` follow one rule (allowed, and registered
  unchanged or not registered); the clean-up of changed tools runs when the registry
  changes or another tab's write arrives, not in a query. `ask` under "everything"
  turns "everything" off. A failed write keeps the allowance in memory for the page's
  lifetime. If the confirmation's chunk does not load, the page's own `onConfirm` asks;
  without one the call is refused.
- **An API.** `@ractive-ch/tab-mcp-client/allowed` (`allowedTools(mcp)`), an entry of its
  own like `./setup`; `useAllowedTools(grantId)` in `./react`. With `alwaysAllow` unset
  the API still works and keeps in `storage`: a page with its own switches has decided.
- **Out of the core.** The core asks the confirmation's chunk for every consequential
  call (`confirmCall`), which loads the allowances with it; a chunk of their own cost the
  core more than it had left. The core exposes `_allowed` (registry, secret store,
  option) for the library's own entries, stripped from the declarations.
- **The risk is the page's to offer.** An allowance outlives the user's attention for up
  to the grant's 90 days, and an AI app can be steered by what it reads. The README says
  to offer it for tools one would not check each time, and that "everything" covers
  tools the user has not seen.

## DEC-201: `newAddress()` is `disconnectAll()`

2026-11-20, [iteration 47](/iterations/iteration-47-follow-ups.md); amends DEC-095 and
DEC-136, which named it "New address" / `newAddress()`, and closes the rename DEC-196
left open. Since DEC-196 the address names the app and never changes; the method
disconnects every AI app and makes a new secret, which the dialogs and the extension's
panel already called "Disconnect all apps". The owner's rule: no backwards
compatibility, so a rename is a rename, with no alias.

- `TabMcp.newAddress()` is `disconnectAll()`.
- Its rejection's `addressChanged` is `secretChanged`: `true` when the apps were
  disconnected and the secret is new (only connecting with it failed), `false` when the
  old secret could not be taken back.
- `DisconnectReason` `new_address` is `disconnect_all`.
- The `ui.strings` keys `newAddress…` and `gettingNewAddress` are `disconnectAll…` and
  `disconnectingAll`; the CSS classes `tab-mcp-new-address…` are
  `tab-mcp-disconnect-all…`.
- The extension's panel command `new-address` and its element ids are `disconnect-all`.
- The wire protocol does not change (`hello.revokeAll`, `grants.revokeAll`), and the
  relay's code keeps the address id, which is still what grants are keyed by.
- History keeps the old words: released changelog sections, this log, iteration files.

## DEC-202: An open sign-in dialog counts for ten minutes

2026-11-20, [iteration 47](/iterations/iteration-47-follow-ups.md); closes DEC-196's open
point. With identity binding anyone can open `/authorize` for an app with a client of
their own; a user who follows such a link and clicks Connect while their page's dialog
is open is paired with that client if the provider's single sign-on asks nothing. A code
limits that to its 2 minutes; the open `oidc` dialog had no limit, so a dialog left open
for hours kept the page pairable. Of the two options DEC-196 named, a time limit and a
confirmation in the page, the time limit: it needs no second step from the user who
meant to connect.

- **The relay counts 10 minutes** (`PAIRING_WINDOW_MS`, next to the code's lifetime;
  `pairingWindowMs` shortens it in tests) after each `pairing.start` on an `oidc` site.
  `pairingOpen` is true while `now < start + 10 minutes`, so not at the end's
  millisecond. `pairing.stop` and the end of the session end it at once. A sign-in that
  comes back after it gets the one no-page answer (`NO_PAGE_TEXT`), as for a closed
  dialog. Each `pairing.start` counts 10 minutes from then; it never adds to what is
  left.
- **No automatic renewal.** The library sends `pairing.start` when its user opens the
  dialog, clicks Continue or connects with a click (the dialog opening, Connect again,
  also while it reconnects, Disconnect all apps), never by a timer. On an `oidc`
  session a reconnect the library makes by itself does not send it again once the
  user's start was sent, whether or not `pairing.open` arrived: a relay restart would
  otherwise start the 10 minutes again for every open dialog, which is the case the
  limit is for. A session that pairs by code gets it after every reconnect, as before,
  so that codes come back.
- **Old libraries renew it on every reconnect.** Libraries up to 0.18.1 send
  `pairing.start` after every reconnect, and the relay cannot tell that from the user
  opening the dialog. For their pages each reconnect (a relay restart, a network drop, a
  laptop waking up) starts another 10 minutes, so a forgotten dialog stays pairable in
  windows that reconnects renew. The relay is not changed for this (review of PR 175):
  the limit is complete only with a library after 0.18.1, one reason to move the pages
  to it. The docs and the threat model say so.
- **The protocol addition** is one relay → tab message, `pairing.open { expiresAt,
  expiresInMs }`, the answer to each `pairing.start` on an `oidc` site.
  `expiresAt` is on the relay's clock, as in `pairing.code`; `expiresInMs` is the
  duration, which the library counts on the page's clock from the message's arrival, so
  a page clock that is off by minutes does not show the wrong state (review of PR 175).
  The library takes `expiresAt` only when `expiresInMs` is missing or not a number
  from 0 to 2 147 483 647. Nothing comes when the time is up: the page knows the end.
  Libraries up to 0.18.1 ignore unknown messages; a new library with an old relay gets
  no `pairing.open`, and its dialog counts as long as it is open, as before, except
  that after a reconnect it shows Continue.
- **The library** keeps the end in `pairingUntil` (event `pairinguntil`, also in the
  React snapshot), on the page's clock: the relay's duration counted from its answer,
  the time of a reconnect after which it did not ask again, or `undefined` (pairing
  off, from each `startPairing()` until the answer, after the session ended, an old
  relay). `startPairing()` sends `pairing.start` on every call while connected, so
  Continue is `startPairing()`. The dialog shows "Your AI app can connect until
  {time}." under the sign-in line and, once the time is up, "The time to connect your
  AI app is up. To connect it now, continue." with a Continue button; with an app
  connected, "Connect another app" shows that sentence next to Continue. It looks again
  at least once a minute and when the tab comes back to the front, as a background
  tab's timers are throttled.
- **Size.** The core had 31 bytes left; the getter, the event and the reconnect rules
  cost about 120. The visibility and `online` listeners of reconnecting and the wait
  for the relay's answer to `revoke()` and `signOut()` moved to the lazy chunk
  (loaded by any session), so the limit stays where it is.
- **The residual risk** in the threat model: with a library after 0.18.1 the window is
  the 10 minutes after the user opened the dialog or continued, while it is open; with
  an older one, each reconnect of the page starts another 10 minutes.

## DEC-203: The tab-mcp browser extension fills in its own code on the relay's page

2026-11-20; amends DEC-199 ("built in Sitegloss first; the tab-mcp browser extension may
follow"). The owner: "Didn't we say the extension could fill the code if the page is
opened in the same browser?" The extension's side of DEC-199's hooks, with no change to
the relay. The review of PR 177 bound the unasked fill to the relay's request and made
the feature a setting of its own.

- **A setting of its own, off by default.** "Fill in the code for me" under the pairing
  code turns it on for the relay in use, also for a user who gave access to all sites
  (that grant was for the tab tools, not for this); "Stop filling in the code" turns it
  off, offered while it is on. Off, no script is registered and no question is ever
  raised. Another relay starts off, until turned on there. Kept in the worker's IndexedDB
  as the relay it is on for.
- **Access to the page.** The relay's `/authorize` page is opened by the AI app, not by
  a click on the icon, so `activeTab` never covers it, and the extension may not depend
  on "access to all sites". Turning it on asks for one origin of the existing optional
  host permissions, the relay's (`<scheme>://<host>/*`: the host in lower case without a
  trailing dot, no port, as Firefox's patterns take none), when the extension does not
  have it yet; the browser asks the user. An address that gives no pattern (an IPv6
  literal) gets one plain sentence and no button. Not when AI access is turned on: that
  click is about the connection, and a prompt to "read and change your data on
  tab-mcp.ractive.ch" there would be a surprise. No new install-time permission, so
  installed copies are not disabled by an update. While it is on and the site granted, a
  content script is registered for `<scheme>://<host>/authorize*` only
  (`scripting.registerContentScripts`) and put into such a page that is open already.
  Stop, and a change of the relay, give the relay's site back, unless the user has access
  to all sites, which is not this feature's.
- **What the page tells the worker.** The content script reads the form's
  `data-tab-mcp-*` hooks and its hidden `request_id` (the relay's id of this
  authorization request), nothing else of the page: it acts only in the top frame, at
  `/authorize`, on exactly one form for its own `APP_ID` with a code field, a Connect
  button and a request id (a page that pairs by sign-in only has no code field). It
  opens a port and says the app, the AI app's name and host, the request id, and a nonce
  of that page load. The worker takes the port only from this extension's content
  script, in a tab, frame 0, at exactly the configured relay's origin (port included;
  Chrome's `sender.origin` where given, the address otherwise) and path: any site can
  copy the markup. The code goes back only on that port, after Allow, with the nonce;
  the content script writes it into the field and clicks Connect with `requestSubmit`,
  the page's own post. The relay checks it like a typed code. The worker closes the
  port 5 s after a fill.
- **Only while AI access is on** (connected, connecting or retrying). Off, the port is
  closed and nothing is asked; turning it off withdraws a question that waits.
- **The question** uses the tools' questions (the side panel when it is open and in
  front in the tab's window, else a notification; the same 60 s, guard and dialog):
  "Connect <name> (<host>) to the tab-mcp browser extension?", the verified host on a
  line of its own ("AI app at (verified)"), the AI app's own name for itself apart and
  labelled as its own, Don't allow and Allow. No "Always allow": each pairing page asks.
  The notification is titled "Connect an AI app?", with "AI app at <host>" whole in its
  context line. All pairing questions together count as one AI app for the cap of 5; a
  page beyond it is not dropped unseen: the panel says that another request waits and
  that this one can be typed or reloaded.
- **On Allow** the worker holds pairing on (codes come only while it is) for 30 s after
  the fill, so the relay can still check the code when no panel shows it. It takes the
  current code if it has 5 s left by the extension's clock (or an expiry it cannot
  read), else the next one the relay sends; if none comes within 10 s, the current one
  after all: with the computer's clock ahead every code would look expired, and a code
  the relay refuses is what the one more fill covers. Only without any code does the
  panel say to type it. Pairing stops when the hold ends or the AI app connects, unless
  a panel's pairing view is open.
- **Nothing is filled** on Don't allow, a timeout, the tab closing or navigating (the
  port ends with its document, which withdraws the question), another relay being set,
  AI access or the setting going off, or the AI app connecting meanwhile (a new grant
  for its host, typed by hand, withdraws its question).
- **No loops.** One question per page load: one port per document, one hello per port.
  A wrong code comes back as the same form, with the same `request_id` (the relay
  renders it from the same pending request), in the same tab, as a new document. The
  rule: that tab's page of the same request within 30 s of a fill the user allowed,
  with no grant for that host since, is the relay's answer to the fill: it is filled
  once more with the code of then, without asking (the code had just rotated); the next
  time within the window, nothing (no question, no fill), so the user types. Any other
  request asks, also from the same AI app in the same tab right after a fill: a client
  that sent the tab back to `/authorize` with a new request would otherwise get a second
  code, and a second grant, without a question (review of PR 177). After the window a
  page load asks again. The content script does not read the page's error to decide
  this.
- **Firefox.** The same code: `scripting.registerContentScripts` and optional host
  permissions work there; its port senders carry no `origin`, so the address decides.
  Its notifications have no buttons (as for tools): a click opens the sidebar, where
  Allow is. The Firefox build answers only forms for `tab-mcp-extension-firefox`.
- **What stays as it was.** Typing the code works everywhere, also with the question
  open. The relay, its page and DEC-199's hooks do not change. The panel's hint to use
  the AI app outside this browser profile stays, for the tools.
- **Tested** with unit tests and end to end in Chrome for Testing and Firefox, against
  a relay with an OAuth client: off by default with access to all sites (no script, no
  question), turned on with a real click, a look-alike on another port of the relay's
  host gets the script (its pattern has no port) and no question, Don't allow fills
  nothing and typing still pairs, the page closing and AI access going off withdraw the
  question, Allow pairs the AI app with the pairing view closed, Stop leaves the page
  without the script. Not tested end to end: the browsers' prompt for the relay's site
  (the test builds have access to all sites at install), giving the site back (the same
  reason), and a code that rotates between the fill and the check (unit tests).

## DEC-204: `examples/react-todo` turns on `alwaysAllow` and shows the switches

2026-11-20; amends DEC-157's last paragraph ("`examples/react-todo`, the copy readers
take over, leaves `alwaysAllow` off (DEC-096)"). Owner decision: "Bump all examples to
offer the switches", the React todo included.

- **On, with switches of the page's own.** The provider sets `alwaysAllow`, so the
  confirmation offers "Always allow" and the connect dialog has the switches; the page
  also lists each connected AI app with a switch per tool that asks (`delete_todos`) and
  "Allow everything, no questions asked", drawn with `useAllowedTools`, which no example
  used before.
- **The library's default stays off** (DEC-096, DEC-200): the example's comment and README
  send readers to "The risk" in the client's README before they copy it, and say that the
  one switchable tool, `delete_todos`, is the kind "The risk" advises against: a switch
  is offered for every tool that asks; acceptable for a list in memory only.
- **Each app is labelled as the library's dialogs do**: its name with the verified host,
  invisible and direction characters escaped (`escapeInvisible`), so an app cannot pass
  for another where the user allows it.
- **Tested end to end**: the confirmation offers "Always allow"; after the page connects
  again it lists the app, and with the switch on `delete_todos` runs without the question.

## DEC-206: The code fill-in is a client library entry for browser extensions (owner)

2026-11-20. The owner: "Let's build the precondition for the library here." Two
extensions that are a tab-mcp page fill in their code on the relay's page (DEC-199):
the tab-mcp browser extension (DEC-203, reviewed and fixed in nine points in PR 177) and
Sitegloss, which wrote its own. Two copies of security logic drift, so what is the same
for every such extension moves into the client library, and the tab-mcp browser
extension is its first user. The shape below is the library's, not the owner's.

- **`@ractive-ch/tab-mcp-client/extension`**, an entry of its own that a web page never
  loads (not in the core, no CDN file: extensions bundle from npm). It imports nothing
  of the rest of the library at run time and touches no `window` or `document` until
  called, so a service worker and a content script can import it; a content script that
  takes `runPairingPage` bundles less than 1 KB gzipped. No `chrome` types: the
  browser's ports and senders are structural types (`ContentPort`, `WorkerPort`,
  `PageSender`) that `chrome.runtime.Port` fits.
- **Shared:** the content script's part (`runPairingPage`, with `findPairingForm`,
  `fillIn`, `helloFor`): DEC-199's hooks, version 1, the request id, a nonce per page
  load, one fill, `requestSubmit` with Connect. The sender check (`isPairingSender`).
  The rules as one state machine (`CodeFiller`, with `pagePort`): one question per page
  load; the one unasked fill for the same tab and request id within 30 s, never a third;
  a waiting question withdrawn by the page going, AI access or the setting going off
  (`withdrawAll`), another relay (`reset`) or the AI app connecting (`grantsChanged`);
  a page that cannot be asked about reported, not dropped; the filled page's port closed
  5 s after. Which code (`takeCode`, `pairingCodes`). The relay's origin and patterns
  (`relayPageOrigin`, `relaySitePattern`, `pairingPagePattern`). The messages.
- **Each extension's own**, given as callbacks of `FillHost` or kept outside: how the
  user is asked (`ask`, answering `allow`, `deny`, `timeout` or `busy`) and every text;
  where the setting lives (`enabled`); which relay it fills in for (`relayOrigin`,
  Sitegloss only the hosted one); the permission prompt; registering or injecting the
  content script; holding pairing on (`code`, `release`); what it says when nothing was
  filled in (`failed("busy" | "no-code")`, no texts in the library).
- **Sitegloss's shape fits without bending:** its single question in its own panel or a
  notification is an `ask` that resolves when answered (a newer page's question can
  answer the older one `deny`); its executeScript on a tab's load can put the library's
  content script in with `scripting.executeScript({ files })` instead of reading and
  filling the form with functions of its own, so the code goes over the port with the
  nonce like the tab-mcp browser extension's.
- **The review of PR 179 tightened the contract**, with four gaps that were already in
  the extension's own code. A fill that waits for its code is withdrawn like a question
  (turned off, AI access off, another relay, the AI app connected), and once the code is
  there the filler checks again that filling in is on, AI access is on and the page is
  still the configured relay's; if not, nothing is sent and no one more fill is left.
  A fill is marked before the wait, so two overlapping pages of the same request cannot
  both get the one more fill. `page()` never rejects: a host callback that throws closes
  the port, fills nothing and is logged. Without `grants` to start with, the first list
  of grants is the baseline (also after `reset()`), so a worker that starts before its
  connection does not take the existing grants as AI apps that just connected.
- **Otherwise no change in behaviour** for the tab-mcp browser extension: its unit tests
  of the moved logic are the library's now (`test/extension.test.ts`), its tests of its
  wiring and its end-to-end tests of the fill-in in Chrome and Firefox pass unchanged.
- **Found by Sitegloss on 0.19.0-rc.1** (2026-11-21), its first use outside this
  repository; changed before 0.19.0:
  - *`takeCode` took the same code sent again as the next one.* Since 0.19
    `startPairing()` sends `pairing.start` at every call and the relay answers with the
    code it shows, so "`startPairing()` before `takeCode`" (the README's pattern and the
    tab-mcp browser extension's) filled in a code with under 5 s left whenever pairing
    was on already. Now only a different code, or one whose expiry leaves `minLeftMs`,
    is the next one.
  - *The unasked second fill can be turned off* (`retry: false` on `CodeFiller`):
    Sitegloss's audit decided that nothing is filled in without a yes. Off, the same
    request's page back after a fill is asked about like any other page, one question
    per page load; each Allow fills once. No loop runs without the user, as each fill
    needs its own yes. The default stays DEC-203's (one more fill, never a third), and
    the tab-mcp browser extension keeps it.
  - *`code` and `failed` say which page*: a second argument `{ tabId, client }`, the
    `client` that `ask` gets, so a host can name the AI app in "could not fill in"
    without remembering the last yes.
  - *The sender is checked again after the hello and after the answer*, so a relay
    change during the wait for the hello (up to 5 s) shows no question; a code was never
    sent then, as the check before sending caught it.
  - *`release()` also when a fill ended without sending its code* and no other fill is
    under way or waits for the relay's check: a host that held pairing on for the fill
    can end the hold at once. The smallest change: the callback was there, and only the
    filler knows whether another fill still needs pairing.
  - *A test's page carries its own run mark* (`runPairingPage` with `page` marks that
    document, not the global); a real content script still marks its isolated world's
    global, once per document.
- **Sitegloss uses this entry** in place of its own filler (owner, 2026-11-21), after
  its trial of 0.19.0-rc.2 passed: both extensions now run the same rules.

## DEC-207: The page and the tab-mcp browser extension know of each other (owner)

**Amended by DEC-224:** the extension also announces an AI app's call of a read-only
tool, as a `claim`, which names the AI app and allows nothing (only a vouch skips
`onConfirm`); vouch and claim carry `result: "mcp"`, and the matching call resolves
with the whole MCP result, pictures included. "Read-only tools ... get none" below
holds for the vouch only.

**Amended by DEC-222:** every page that mirrors takes part, which is every client page
where the tab has WebMCP unless it sets `webmcp: false` (not only pages with
`webmcp: true`).

**Amended by DEC-221:** the extension says nothing to a page while AI access is off
(a page it told "on" hears "off" once), reads nothing a page sends before it told it
"on", sends no vouch to a page it did not tell "on", and no longer tells its version.

**Amended by DEC-215:** a WebMCP call that matches no vouch is no longer "asked as
before" by the page: the page's `onConfirm` decides it in code, and without one it
runs. `trustExtension: false` no longer "asks every call": it hands a vouched call to
`onConfirm` like any other WebMCP call. An extension's call that lost its vouch to
another caller is treated the same way.

2026-11-20, [iteration 48](/iterations/iteration-48-page-extension-handshake.md); amends
DEC-141 and DEC-191.
The owner: "When the tab-mcp-extension sets 'Allow always all' or allows single tools the
website must not ask again." A page with the client library (`webmcp: true`) and the
extension knew nothing of each other: the extension reaches the page's tools through
WebMCP, so to the library its calls were "An agent in this browser", and one call was
asked up to three times (by the AI app, by the extension, by the page); and the page said
"Off" and offered "Connect your AI app" while an AI app was connected through the
extension. Decided with the owner: a plain handshake over DOM events, no proof of the
extension's identity; the extension vouches per call and the library then does not ask,
on by default with an opt-out; the page shows the AI app's name; only pages with
`webmcp: true` take part; the page tells the extension which AI apps are connected to it
directly. The shapes below are this iteration's.

- **The channel.** `CustomEvent`s on `document` with a JSON string as `detail` (objects
  do not cross between a content script's world and the page's in every browser):
  `tab-mcp-page` from the page, `tab-mcp-extension` from the extension. Each message has
  `v: 1` and a `type`; another version, an unknown type or a malformed message is
  ignored, unknown fields too. Top frame only, as the bridge is. The page's side is in
  the WebMCP mirror's chunk (`handshake.ts`), the extension's in the content script
  (`src/page-handshake.ts`). It works with Chrome's own WebMCP, with the extension's
  stand-in `document.modelContext` in Chrome and in the Firefox build (tested end to end
  in all three).
- **Either may start first.** The page says `hello` (`library`: its version, `app`: the
  app id, `apps`: the AI apps connected to it directly, `{ name, host }` from `grants`)
  when its mirror starts, `update` on each `grantschange`, and marks
  `<html data-tab-mcp-handshake>`. The extension speaks first only when that mark is
  there: its content script runs at `document_idle` in Chrome or after a click, often
  after the page's `hello`, and must not knock on every page to find out. Each side
  answers the other's `hello` with an `update`. A page of several `TabMcp`s announces
  each app id; the extension keeps them together.
- **What the extension tells, and to whom.** Only to a page that announced the library:
  `name`, `version`, `on` (AI access on and connected), `apps` (the AI apps connected now,
  their own name and the host the relay verified; none while not `on`) and
  `whileInFront: true` (it serves only the tab in front of a window, so the page can say
  "while this tab is in front"). Nothing else: not the relay, the address or other tabs.
  The worker sends it, whenever it changes, to the content script of every tab of a site
  it may read (`extension-state`; a tab whose address is hidden from it is left out),
  and the content script passes it on only to a page that announced; a content script
  asks for it (`handshake`), accepted only from a tab's top frame. Also "off" goes to a
  page that announced, so its state does not stay "on".
- **The vouch.** Right before the bridge runs a page tool the user allowed (asked and
  allowed, or covered by "Always allow" for that tool or "Always allow all"), it sends
  the page `vouch`: `tool`, the exact `arguments`, a `nonce` and `app` (`name`, `host`).
  It is made in one place, `#allowedThenRun`, after the user's answer and the existing
  same-tool check (one rule: what the bridge runs is what it vouches for), only for a
  tool that is not read-only and an AI app through the relay; it travels with the
  `webmcp-call` message, and the content script dispatches it only after its own checks
  (listed from this document, the same read-only claim), synchronously before
  `executeTool`. Read-only tools are asked by neither side and get none. Once
  `executeTool` settled, whatever the outcome, the content script sends `withdraw` with
  the vouch's `nonce` (review of PR 180), and the library drops a vouch with that nonce
  if it is still there: a call that failed or was cancelled before it reached the page
  (`executeTool` rejected, `webmcp-cancel`, the tool unregistered) does not leave its
  vouch for another caller. Sent after a call that ran too: its vouch is gone already,
  but of two vouches for equal calls the page may have used the other one for it.
- **The library takes it** for the tool registered under that name when the vouch
  arrives (a tool registered anew since does not get it; none registered, it is
  dropped), by a `TabMcp` that takes vouches, for at most 2 s (a monotonic clock), at
  most 16 at once, a `nonce` heard twice once. The next WebMCP call of that tool whose
  arguments are equal (canonical JSON, keys sorted) uses it up as it arrives: no
  question, no `onConfirm`; the argument check, the events and the check that the tool
  is still registered stay. Its caller is `{ kind: "webmcp", via: "tab-mcp-extension",
  name, host }` in `execute`, `toolcall` and `toolcallend`. Any call that matches no
  vouch is asked as before. Two calls at once each take their own; equal calls take one
  vouch each; a page that reloads has none.
- **The library's API.** `TabMcp.extension` (`{ name, version, apps, whileInFront }`
  while the extension serves the page, else `undefined`), the event `extensionchange`,
  the React snapshot's `extension`; `trustExtension: false` asks every call (the state
  is still reported). The connect dialog says first "Claude (claude.ai) is connected
  through the tab-mcp browser extension, while this tab is in front." and keeps
  everything else (a phone or another browser still connects directly).
- **Size.** In the mirror's chunk (1.7 KB gzipped, its test limit raised from 1 KB to
  2 KB); the core grows by 9 bytes (6255 B of 6400 B after the review of PR 180). `extension` is only declared in
  the core and defined on the instance by the chunk, and the version is passed to it: an
  import of `version.ts` there made a chunk shared with the core that cost it 88 B.
- **The panel**, for the tab in front with the library: "This page has tab-mcp built
  in.", and when an AI app paired with the extension is also connected to the page
  directly (the same name and host as the page announced), that it sees the page's tools
  twice, once through each, and to disconnect it in one of the two.
- **No proof, on purpose.** Anything that could fake the extension runs in the page
  already, where it could call a tool's `execute` or skip the page's question itself.
  The handshake is a convenience between two parts the user trusts, not a security
  boundary. A proof would cost Chrome's `externally_connectable` (every site that takes
  part listed in the extension's manifest) or an attestation signed by the relay (a
  round trip and keys for every call), and script in the page could still answer for
  the library before it hears anything. What is left: an agent in the browser that calls
  the same tool with equal arguments between the vouch and the moment the extension's
  call reaches the page uses the vouch (exactly the call the user allowed), and the
  extension's call is then asked by the page. A withdrawal cannot shorten that window,
  as it comes only once `executeTool` settled; until it comes the vouch stays usable for
  such a call: for one turn of the content script after a failure, and up to the 2 s
  when `executeTool` neither runs the tool nor settles, or on a page that takes vouches
  with its own code and ignores `withdraw` (an unknown type is ignored). And any page the extension may read can
  learn the names of the AI apps connected to it by announcing the library.
- **Bounded on both sides** (review of PR 180). Each side cuts the other's list of AI
  apps to 64 (a longer list is cut, not refused) and sends at most 64. The content
  script asks the worker for the state at the page's first `hello` only and answers
  later ones from the last state the worker sent, which sends every change: a page
  saying `hello` in a loop costs the one worker of all tabs nothing. A worker that
  does not answer (starting, failing) is asked again after 1 s and 5 s, one ask at a
  time, then not until the page's next `hello`; a change from the worker ends the
  retries, and so does the page going away (`pagehide`). The panel shows the library
  version of the app id the page announced first.
- **Amends DEC-191**: a page that announces the library now also learns, from the
  extension, its name and version, whether AI access is on and the names and verified
  hosts of the AI apps connected through it, and of each call it runs for one of them,
  which. `PRIVACY.md` and the store listing say so; the published policy on ractive.ch
  has to say it before the release.
- **Amends DEC-141**: the bridge asks, as before, and a call it allowed is now also not
  asked by a page with the library; the extension's own `onConfirm` still declines.
- **Old and new mix**: an old extension says nothing, an old library announces nothing;
  either way every call is asked as before and nothing is told.

## DEC-208: One wording for one thing; English only in the library, Intl for plurals and lists, translated texts in one step (owner)

2026-11-21, [iteration 49](/iterations/iteration-49-texts.md). The owner: "Make it
coherent", and for translations "make it very simple". An audit of every text a person
or an AI app reads in the client library, the tab-mcp browser extension and the relay
found 23 of 29 concepts written more than one way. Decided with the owner: "Always allow
everything", "Allow once", "type the code", the extension card's heading "AI access",
"The user did not allow this call." for the AI app, the relay's "page not open" text
unchanged; the audit's recommendation for the rest.

- **The glossary** is [`kb/design/wording.md`](/design/wording.md): one term per concept
  on every surface, checked by new texts. In short: "AI app" in full (only "Disconnect all
  apps" keeps "apps"); "connect", not "pair", in user texts (the extension's card is
  “Connect your AI app” like the library's dialog and the relay's help that points to it);
  "address", "code", "sign-in page"; "type the code"; "Allow once" beside "Always allow";
  the switches under "Always allow" (or "Allow until reload") like the button that turns
  them on, "Always allow everything" in the library and "Always allow all" in the
  extension, because they cover different things; "Connection lost. Reconnecting…";
  "Connected AI apps"; a confirmation repeats its button; a refused call reads "The user
  did not allow this call." and a cancelled one "The call was cancelled.".
- **English only in the package.** The client library ships one table, English
  (`STRINGS`, entry `./strings`, outside the core; `test/build.test.ts` proves the core
  carries none of its texts and no built file another language's). The extension and the
  relay are not translated and keep their texts in their files; only their wording
  changed.
- **No grammar by hand.** The `and` key and the `…One`/`…Many` pairs are gone, without
  aliases (no backwards compatibility): a text that depends on a count is one form per
  plural category of the language (`Intl.PluralRules`, `{ one, other }` in English, `{n}`
  the count), lists are joined by `Intl.ListFormat`, both in the table's `lang`. `dir`
  has no default any more: the direction of `lang` where the browser tells it
  (`Intl.Locale` text info), else left to right. Every browser the library runs in has
  both (`Intl.ListFormat` since Chrome 72, Firefox 78, Safari 14.1).
- **The translation hook.** One table plus its `lang`, given once as `ui.strings` (on
  `TabMcp` or `<TabMcpProvider>`), partial allowed, English for every missing key; every
  part reads it: the dialogs, the setup steps (their texts moved into the table;
  `setupInstructions` takes it as a third argument) and `ConnectButton` (through an
  internal `_ui` getter: about 10 bytes of core). `./strings` also has `pickStrings(tables,
  languages?)`, which loads the page's own table for `navigator.languages` (exact tag,
  then the same script, the same region, the language alone, by name; English built in,
  so a user who prefers it keeps it; it never rejects: a table that fails to load gives
  English) and `withEnglish(strings)`; `cdn/strings.min.js` is the same for pages
  without a bundler. `ConnectButton` keeps its five English texts inline, so a React
  page does not load the table. A table with texts but no `lang` counts as English and
  the console says so once (`lang` is not required by the type: a page that changes one
  English text would need it). Names in plural texts are isolated one by one.
  A translation typed as `DialogStrings` makes the type check name every missing or
  misspelt key, also after an upgrade. Texts an AI app reads stay English on purpose.
- **Kept as it was:** `ui.strings` as the place (one place already), `ui.setup` for the
  help's link and steps, the extension's and relay's texts in their own files.

## DEC-209: Tools that ask go to WebMCP too; `callers` is for privacy and identity (owner)

**Amended by DEC-215:** a WebMCP call that the tab-mcp browser extension did not vouch
for no longer gets the library's dialog: a tool that asks runs for it unless the page's
own `onConfirm` refuses it. "What asks now" below is the rule of 0.20 only.

2026-11-21. Replaces the rule "consequential tools only when named" of DEC-115 (kept in
DEC-143 and DEC-165): with `webmcp: true` every tool is mirrored, those marked
`consequentialHint` or `destructiveHint` included, unless its `callers` leave
`"webmcp"` out.

- **What happened.** ractive.ch's todo example registered `delete_todos`
  (`destructiveHint`) without `callers`; since client 0.16 that kept it from WebMCP.
  Claude desktop, connected through the tab-mcp browser extension, found only add,
  complete and list, opened the page in another tab, clicked each todo's Delete button
  there and closed the tab. No question, no entry in the page's calls, no undo.
- **Why the old rule did not protect.** It held tools back from an agent that drives the
  tab because it can click Allow in the page's dialog. That agent can click the page's
  own controls too, which ask nothing. Hiding the tool removed only the path with the
  argument check, the question and the record. And it hid the tool from the caller the
  reason does not fit: an AI app through the extension does not drive the tab, and the
  extension asks the user in its own side panel before it vouches for a call (DEC-207).
  It also failed silently: the page's own upgrade dropped the tool without a word.
- **What asks now.** A WebMCP call asks by `consequentialHint ?? destructiveHint`, the
  rule that already set the native `consequentialHint`: a tool marked only
  `destructiveHint` asks there too (review of PR 191), while for an AI app it still asks
  only with `consequentialHint` (DEC-022; its own client sees `destructiveHint`). A
  mirrored tool that asks asks every WebMCP call: a call the
  extension vouched for was asked in the extension (or allowed by its switch), any other
  gets the page's question (`onConfirm` or the library's dialog). "Always allow" is still
  never offered or applied for WebMCP calls.
- **`callers`** stays as it is, a list of the callers that see a tool, default all. Its
  uses are privacy and identity, not whether a tool deletes: `["local"]` for data the
  site's own assistant may read but an AI app through the relay may not, `["relay"]` for
  a tool that needs to know which AI app calls, `["relay", "webmcp"]` to keep a tool from
  a port served to another origin's frame. A page that wants the old behaviour for a tool
  sets `callers: ["relay", "local"]` on it.
- A breaking change in behaviour (a type check does not see it): client 0.20.0, in the
  changelog under Breaking.

## DEC-210: The code fill-in setting is a switch (owner)

2026-11-21; amends DEC-203's "A setting of its own, off by default". The owner: "'Fill in
the code for me' should then be a toggle and not a button." It is a setting that stays
on, and each connection is still asked about ("Connect <AI app>?" with Allow); as a
button it read like an action that fills in the code now.

- **One switch** in the panel's existing pattern (`allow-switch`, `role="switch"`,
  `aria-checked` kept in step), labelled "Fill in the code for me", in place of the
  buttons "Fill in the code for me" and "Stop filling in the code". The line under it
  (`aria-describedby`) reads right in both states: "While this is on, tab-mcp asks you
  and fills in the code when an AI app opens the sign-in page of <host> in this <browser>
  profile.", and, while the browser would ask for the relay's site, "<browser> asks you
  for access to that site when you turn it on."
- **On** still asks for the relay's site from the click, before any await; declined or
  not asked, the switch goes back to off (the panel's problem text when it could not
  ask). **Off** is what "Stop filling in the code" did: the worker gives the relay's site
  back, never access to all sites.
- **It shows what is in effect:** on only while the setting is on and the relay's site
  is granted.
- **On, but the site was taken away** (in the browser's settings): the worker turns the
  setting off when it finds the site gone (at each start and after each permission
  change, where it registers the pairing page's script) and keeps the relay it went off
  for (`fillCodeLost` in IndexedDB). So no state shows off while filling in could come
  back by itself, for example when the site returns with access to all sites: the
  setting itself is off. While the site is still missing, the line starts with "tab-mcp
  no longer has access to <host>, so this went off."; turning the switch on asks for the
  site again. The note goes when the user turns the switch on or off or picks another
  relay. Rejected: keeping the setting on and showing the switch off, which resumes
  filling in unseen once the site comes back.
- **The worker's own permission changes are not a loss.** "On" turns the setting on
  only if the site is granted when the worker handles it; otherwise (the worker gave the
  site back for an "off" just before, the user having clicked off and straight back on)
  it stays off, without the note. The setting and its note are one small class,
  `FillSetting` (`src/worker/fill.ts`), with storage and `permissions.contains` passed
  in, unit-tested.
- **A click is the switch's state until the worker answers it.** Each "set-fill" carries
  an id that comes back in the state (`fillAnswered`); until then the switch shows the
  click and its line has no "no longer has access" (the site given back for an "off"
  reaches the panel before the worker's state). A browser's Allow that comes after the
  user turned the switch off again (Firefox's prompt does not block the sidebar) does
  not turn it on; the panel sends another "off", so the site granted late goes back.
- **No pattern for the relay's address:** the sentence alone, no switch; the switch only
  while the setting is somehow on there, to turn it off.

## DEC-211: The code field is one input drawn as boxes, with one script allowed by its hash

2026-11-22. The owner, 2026-11-21: "The entry field for the code is too small. The text
of the code is too long to be completely shown", and "we anyway should show a form like
▢▢▢▢-▢▢▢▢ … smart enough that you can type and the next form field is then selected,
when deleting you jump to the last one etc. cmd-v should work". Amends DEC-057.

- **One input, not eight.** The field on `/authorize` stays one `<input>` and is drawn
  as four boxes, a dash and four boxes: a monospace font with a letter spacing of 1.5ch
  puts each character in a cell of 2.5ch (boxes of 2.1ch, set wider on 2026-11-22 at the
  owner's wish; the font size follows the width of the page's column, `main` being a
  size container, so the row of 23.25ch fits down to 263 px), and decorative boxes behind the input (hidden
  from assistive technology) mark the cells. The pages where such fields are hard to use
  are mostly the ones with one input per letter: paste, selection, deleting, input
  methods, screen readers, mobile keyboards and autofill all have to be rebuilt there.
  With one input the browser keeps doing these, and the label, `aria-describedby` and
  DEC-199's hooks stay on the one field. Undo is the exception (below).
- **The script.** After each edit the browser made, a small script tidies the text to
  `XXXX-XXXX` (upper case, nothing but letters, at most eight; the dash with the fifth
  letter, so Backspace never stops at it) and puts the caret back after the same letters.
  Backspace right behind the dash takes the letter in front of it, Delete in front of it
  the letter after it. Nothing happens while an input method composes, and nothing
  submits by itself. It removes `maxlength`, which would cut a paste with spaces around
  it before the script could tidy it, and marks the field as enhanced, which draws the
  boxes and marks the box the caret is in (`.at`, a 2px accent border). The input's own
  caret is hidden only while a box is marked (`:has(.at)`); a drawn caret takes its
  place (owner, 2026-11-22: the first stand-in, a 3px border with a bar along the box's
  bottom edge, read as an odd double shape; "thin border and the blinking line"). The
  caret is a pseudo-element of the marked box: a border-left of `max(2px, 0.08em)` in
  the field's text colour (`CanvasText` in forced colours, so it shows there too), 1.1em
  tall, blinking in 1.1 s with `steps(1)`, visible first, and steady under
  `prefers-reduced-motion`. It stands in front of the box's letter, centred in a box
  without a letter, and behind the last letter at the end of a full code (`caretSide`
  in `code-field.ts`: the caret before the letter's index in the text is "before", after
  it "after"; in front of the dash it is the box after it, "before"), midway between
  the box's border and the letter's advance box so it touches neither. The script takes
  the classes `at`, `caret-after` and `caret-empty` off and puts them back after a
  reflow on every paint, which restarts the blink visible, as a native caret does. No
  box is marked, so the native caret shows, with a selection, while an input method
  composes and when the field or its window is not focused (`document.hasFocus()`,
  repainted on the window's `blur` and `focus`). Known limits, accepted by the owner: the
  drawn caret ignores the operating system's caret settings (thickness, blink rate, the
  text-cursor indicator) and never stops blinking except under reduced motion; once a
  second is no flash hazard. The rules are pure functions in
  `src/oauth/code-field.ts` with unit tests; `src/oauth/code-field-page.ts` (type-checked
  with the DOM in `tsconfig.browser.json`) wires them to the field.
- **Undo is not kept** (review of PR 194). Setting the field's `value` clears the
  browser's undo history for it, so once the script rewrote the text (upper case, the
  dash, dropped characters) undo does nothing or stops at that point. It never throws
  or loops: setting `value` fires no `input` event, and a browser test presses undo after
  typing and after a paste and types on. Keeping undo would take the deprecated
  `document.execCommand`; for a field of eight letters that is not worth it.
- **How the policy allows it.** The script is inline, and `script-src` names its SHA-256
  hash, which the relay computes from the script's text when it starts; no `'self'`, no
  nonce, no other script. A hash fits because the text never changes between pages, and an
  inline script runs while the page is parsed, without a second request, so the field
  does not first show plain; a file at the relay with `script-src 'self'` would have allowed every script the
  relay could ever serve. `scripts/code-field.ts` bundles the page file into
  `src/oauth/code-field-script.ts` (generated and committed, like `src/icons.ts`), so the
  npm build and the container image need no extra step; a test fails while that file is
  out of date. Only the code method has a script: a page that pairs by sign-in only has
  no script and no `script-src`.
- **Without the script** (blocked or not yet run) the field is a plain input wide enough
  for twelve characters, with `pattern` and `maxlength="12"` as before, and the relay
  accepts what it accepted (`normalizeCode` drops spaces and dashes).
- **For extensions** nothing changes: the field keeps `id="code"`, `name="code"` and
  `data-tab-mcp-field="code"`, the form and the Connect button keep theirs, the hooks stay
  version 1. An extension that writes the code and fires `input` gets it tidied; one that
  submits right away is submitted as before.

## DEC-212: nosniff on every response; every page with the sign-in page's headers (owner)

2026-11-22. The owner: "Send nosniff, yes", and "Also protect the homepage".
`X-Content-Type-Options: nosniff` was on
the pages, the stylesheet and the icons only; `/healthz`, the OAuth metadata, the 404
answer and the MCP address's answers went without it (checked on the hosted relay).

- Every answer gets it from `src/headers.ts`: `commonHeaderRoutes` wraps each route's
  handler and fixed response, and the fallback and the error handler pass their answer
  through `withCommonHeaders` too. Error answers, redirects, 405s and the answers built
  from a tab's response are covered without each naming the header; the per-response
  copies are gone. A WebSocket upgrade (no response) passes through unchanged.
- A test asks one path of each kind (pages, stylesheet, icons, `/healthz`, the metadata,
  `/authorize` with and without a request, a redirect, `/token`, `/revoke`, an MCP
  address with GET and POST, a tab's answer, unknown paths) and names every answer
  without the header.
- **The home page** sent only `default-src 'none'; style-src 'self'; img-src 'self';
  frame-ancestors 'none'`. Every HTML page of the relay (the home page and every
  `/authorize` answer, error pages included; there are no others) now takes its headers
  from one function, `pageHeaders` in `src/oauth/html.ts`, so they cannot drift:
  `default-src 'none'`, `style-src 'self'`, `img-src 'self'`, `base-uri 'none'`,
  `frame-ancestors 'none'`, a `form-action`, `X-Frame-Options: DENY` and
  `Referrer-Policy: same-origin`. What differs is passed in: the home page has no form
  (`form-action 'none'`), no script and keeps `Cache-Control: public, max-age=3600`;
  the sign-in page keeps `form-action 'self' <redirect origin>`, its one script
  (DEC-211) and `no-store`. A test checks every HTML answer for these.
- HSTS stays the job of whatever terminates TLS (bunny's edge for the hosted relay).

## DEC-213: "Always allow" for the sign-in question of the code fill-in, per verified host (owner)

2026-11-21; amends DEC-203's "No 'Always allow': each pairing page asks". The owner:
with "Fill in the code for me" on, every sign-in page still needs a click on Allow; that
click should go where it is safe, and the address stays the one fixed address per app
(DEC-196), so nothing per person can go into it.

- **Why DEC-203 said no.** (1) A drive-by site could open the sign-in page and get the
  code filled in. (2) Someone with their own account at the same AI app could start a
  sign-in and get the user to open its link: the verified host would be the same
  (claude.ai), and the access would land in the other person's account.
- **What changed.** The owner tested (2) against Claude on 2026-11-21: a sign-in started
  in one Claude account (from Claude Desktop), whose link (Claude's own start page, then
  the relay's sign-in page) was opened in a browser signed in to another Claude account,
  ended at claude.ai with "Account mismatch" both times. Claude ties a sign-in to the
  account of the browser that started it, at the start and on the return. (1) does not
  apply to a host the user chose: a sign-in page whose verified host is claude.ai can
  only send its result to claude.ai. Not tested: a sign-in started on claude.ai in the
  browser (expected to end at the same check), and any other AI app.
- **What the safety rests on:** the AI app's own check that a sign-in belongs to the
  browser's account. The extension cannot see whether an AI app makes it; the user opts
  in per host after a first question, and the threat model lists the rest as a residual
  risk.
- **The question** gets a third answer where offered: "Don't allow", "Allow once",
  "Always allow" (the tool question's labels and order, DEC-208), with one sentence:
  "Always allow: from now on tab-mcp fills in the code for <host> without asking, until
  you remove it under “Fill in the code for me”." Its notification offers "Allow once"
  only, as a tool's does; a click on it opens the panel, where "Always allow" is. Where
  it is not offered, the question is as before ("Don't allow", "Allow"; notification
  "Allow").
- **Only for a public DNS name.** The pairing form's hooks (version 1) carry the host but
  not how the relay verified it, so the extension decides by its shape and the hooks
  stay unchanged: not an IP address, not `localhost`, not a single label, not a
  special-use, test or private name (`.localhost`, `.local`, `.internal`, `.test`,
  `.example`, `.invalid`, all of `.arpa`, `.onion`, `.alt`, and the private suffixes in
  common use: `.corp`, `.lan`, `.home`, `.localdomain`, `.intranet`, `.private`). An
  answer "Always allow" to a question that did not offer it counts as Don't allow
  (`pairingAnswer`). The relay's host is the client id's,
  fetched over https from a public address (`PUBLIC_HTTPS`); a port appears only with a
  test relay and does not change the name. `alwaysAllowable` in `src/fill.ts`.
- **Remembered per host and relay**, with the setting (`fillCodeAlways` in the worker's
  IndexedDB, never synced), and forgotten when the switch goes off (by the user, or
  because the relay's site was taken away) and when the relay changes. Under the switch
  the panel lists them ("Filled in without asking for:"), each with Remove; removed, its
  next sign-in page asks again, and a fill of it that still waits for its code is
  withdrawn, as with the switch off. Forgetting is durable: the setting, its note and its
  hosts are written in one transaction; a stored list that is not the current setting's
  is deleted at load; a forget whose write fails forgets every host in memory and tries
  again to store none (the next write of the list is the list in memory in any case).
- **Everything else the filler checks stays** (AI access on, the setting on, the site
  granted, the sender, one question per page load, the one more fill of the same
  request, the checks again before sending): the extension's `ask` answers `allow` at
  once for a remembered host, so the library (`CodeFiller`) is unchanged.
- **Never silent.** Each fill without a question shows a notification ("Code filled in",
  "Filled in the code for <name> (<host>).") and the same line in the panel; nothing to
  answer. The line holds the last such fill and is shown for 10 minutes in any case;
  the extension cannot tell whether the system showed the notification (notifications
  turned off in the system are no error to it). The notice is raised when the code is
  there, right before the library sends it; the library's last checks (the page went,
  AI access or the setting off) can still stop the fill, so the notice errs on the side
  of saying too much and is no proof that the code was sent. The library has no "sent"
  callback; adding one was left for a later client release.
- **The brake.** At most 3 fills without a question per host in 10 minutes (kept in
  storage, so a worker restart does not reset it; a time after now, from a clock moved
  back, counts as now, so it does not reset either); beyond that the question is asked
  again with all three answers, where "Always allow" changes nothing. A page that loops
  through sign-in requests cannot burn codes unseen.
- **Unchanged:** the client library, which leaves how to ask to the extension (its
  README now says what an `ask` that answers without the user needs), and Sitegloss,
  which keeps "nothing is filled in without a yes".
- **Tests:** the relay's test mode gets `cimdLookup` (a client id host resolved without
  DNS), so the end-to-end tests have an AI app under a public-looking name; not in a
  production relay (`createTestRelay` needs `development: true`).

## DEC-214: A page tool's `destructiveHint` is what the page says with `consequentialHint`

**Superseded by DEC-245:** a tool without hints is an ordinary tool (the WebMCP draft's
defaults are false), not a consequential one; `destructiveHint` is still
`consequentialHint`, and only such a tool asks.

2026-11-22; amends DEC-141 and DEC-022 for page tools. The extension told the AI app
that every page tool that is not read-only is destructive (`destructiveHint: !readOnly`,
"the user confirms every call"). That used MCP's hint for "the extension asks", which is
not what it means: the hint should say what the page says about the tool. WebMCP has a
hint for that, `consequentialHint`, which ractive.ch's todo page sets on `delete_todos`
and not on `add_todo` (DEC-143, DEC-209). Claude sorts a connector's tools by these
hints in its settings: "Read-only tools", "Write/delete tools" (destructive) and "Other
tools" (neither). With the old hint `page_add_todo` was among "Write/delete tools"
through the extension; now it is among "Other tools", as on a direct connection to the
page. There the library sends no `destructiveHint` for `add_todo`, and Claude lists it
under "Other tools" all the same (seen by the owner on 2026-11-22): Claude does not take
a missing hint as destructive, so the library's `mapAnnotations` stays as it is.

What it does not change: Claude's "Allow once" without "Always allow" for a page tool.
The owner's test showed the cause: Claude keeps a saved list of a connector's tools, and
a tool that is not in it (page tools are there only while their page is in front) gets
"requires your approval" with "Allow once" only, until the user reloads the connector's
tools. The hint has nothing to do with it.

- **The mapping** for `page_<name>`, always given (MCP's default for a missing
  `destructiveHint` is true):
  - read-only: `readOnlyHint: true`, `destructiveHint: false`, as before;
  - not read-only and `consequentialHint: true`: `destructiveHint: true`;
  - not read-only and `consequentialHint: false`: `destructiveHint: false`;
  - not read-only and no annotations at all: `destructiveHint: true`, the worst case,
    as nothing is known. That is a page that registered the tool with WebMCP itself and
    gave no annotations.
- **A page built with the client library always says something.** Its WebMCP mirror
  registers every tool with annotations, `consequentialHint` set from
  `consequentialHint ?? destructiveHint` (DEC-143, DEC-209). A tool without hints is
  registered as not consequential, which is what the library means by it: it does not
  ask before such a tool on a direct connection either. Through the extension it gets
  `destructiveHint: false`; the worst case never applies to such a page.
- **A known difference between the two paths:** a library tool with `destructiveHint:
  true` and an explicit `consequentialHint: false` is destructive on a direct
  connection (MCP's hint wins there, DEC-022) and not destructive through the extension.
  WebMCP has only the one hint, and the page set it to false itself. Not changed.
- **What Chrome tells apart** (checked in the WebMCP canary,
  `test/webmcp-spike/webmcp-canary.browser.test.ts`): a tool registered without annotations has none in
  `getTools()`; a tool with any annotations, `{}`, `null` or only `readOnlyHint: false`
  included, has all four hints as booleans, missing ones false (`"yes"` becomes true,
  a string in place of the object is refused). So `{}` reads as `consequentialHint:
  false`; only a tool without annotations is "nothing known". The content script sends
  `consequentialHint` only when it is a boolean; the bridge takes a missing one as true.
- **Firefox and Chrome without WebMCP** (the polyfill, DEC-188) list annotations the same
  way: none without, otherwise all four as booleans, a non-object refused with a
  `TypeError`. Before, the polyfill passed on what the page gave as it was.
- **`webmcp_tools`** lists `destructive` next to `readOnly` for each tool, the same
  value as the `page_<name>` tool's hint. Its own annotations and those of `webmcp_call`
  stay as they are.
- **When the extension asks does not change:** before every call of a page tool that is
  not read-only (DEC-141), "Always allow" on a host as before. The hint only describes
  the tool; `consequentialHint` never skips the extension's question.
- **A change of the hint is a new tool:** the bridge re-registers a tool when anything
  the content script sends for it changes, the hint included, so the AI app gets a
  tools-changed notice when a page registers a tool again with another hint.

## DEC-215: No question from the library for a WebMCP call nobody vouched for (owner)

2026-11-22. "Yes, stop asking. It makes no sense." (the owner, about the page's
question for an agent in the browser). Amends DEC-209, DEC-207 (unvouched calls and
`trustExtension: false`), DEC-119 (the dialog for WebMCP callers), and what DEC-115,
DEC-143 and DEC-165 say about the question for WebMCP callers: for a WebMCP call that
the tab-mcp browser extension did not vouch for, the library never shows its own
confirmation dialog. A tool that asks runs, unless the page's own `onConfirm` refuses
it.

An unvouched WebMCP call is whatever calls the page's tools through the browser's
WebMCP without the tab-mcp browser extension's vouch. The page cannot tell its kinds
apart: each arrives as `client: { kind: "webmcp" }`. The decision was made for the
first kind; the review of PR 202 named the other two, and they lose the dialog too:

| Caller | Can it click in the tab? | What checked a tool that asks in 0.20 | What checks it now |
|---|---|---|---|
| An AI app through the relay | no | the page: `onConfirm`, else the library's dialog | unchanged |
| An AI app through the tab-mcp browser extension (a call it vouched for, DEC-207) | no | the extension, in its side panel | unchanged |
| An agent in the browser that drives the tab (unvouched) | yes | the agent's own question in its chat; the library's dialog, which the agent can answer itself | the agent's own question in its chat (`consequentialHint`); the page's `onConfirm` in code |
| Another extension that passes on calls of an AI app outside the browser (unvouched; MCP-B, say) | no, unless that extension lets it | the library's dialog, which only the user could answer; the extension's own question, if it has one | only the extension's own question, if it has one (as the tab-mcp browser extension asks in its side panel); the page's `onConfirm` in code |
| A document of another origin that the page named in `exposedTo` (unvouched) | no, not in the page | the library's dialog, which only the user could answer | nothing but the page's `onConfirm` in code |

For the last two the dialog was a real check, and now nothing of the library's asks:
whether the user is asked depends on the calling extension or the other origin's
script, which the page does not know. Chrome 156 lets a frame of an `exposedTo` origin
list and run such a tool (`kb/research/webmcp-register-tool.md`, checked for this
review). `callers` without `"webmcp"`, or not using `exposedTo` for such a tool,
keeps a tool from all three kinds.

- **What was seen.** ChatGPT's built-in browser on ractive.ch's todo example (client
  0.20.0, `delete_todos` marked destructive), three runs. Run 1: ChatGPT asked the user
  in its chat, then did not call the tool at all and clicked each todo's Delete button
  instead, because the tool's description said the page asks and it expected a second
  confirmation. Runs 2 and 3: it asked the user in its chat, called `delete_todos`, the
  call waited on the library's dialog until ChatGPT's own timeout (about 40 to 50 s), and
  then the agent clicked "Allow once" itself. The owner never saw the dialog; the agent's
  own screenshot shows it, "Allow once" greyed until its 750 ms delay ran out in a page
  the automation keeps focused and visible.
- **Why.** For an agent that drives the tab the question is answered by the party it is meant to check,
  costs most of a minute, and looks like protection without being any. What protected
  the user was the agent asking in its own chat, which is what WebMCP's
  `consequentialHint` is for. The native registration keeps `consequentialHint: true`
  for such a tool (`consequentialHint ?? destructiveHint`, DEC-143), so the agent is told
  to ask.
- **What an author can still do.** `onConfirm` (`TabMcpOptions.onConfirm`, or the
  provider's in React) is still called for such a call, with `client.kind` `"webmcp"` and
  no `via`: it is the page's own code and can decide without showing anything, such as
  refusing every WebMCP caller or applying a rule. Anything it shows an agent that drives
  the tab can click too, so it decides in code. `callers` without `"webmcp"` keeps a tool from WebMCP
  altogether, and a tool that asks gets no `exposedTo` unless those origins may run it
  unasked. `TabMcp.confirmInPage()` (and the confirmation chunk's `confirmInPage`)
  resolves `true` for a WebMCP call without showing anything: an `onConfirm` that hands
  such a call to it, as React's provider does without a handler of the page, does what
  the library does without `onConfirm`. With `trustExtension: false` a vouched call is
  treated like any other WebMCP call.
- **What does not change.** Calls the extension vouched for and calls of AI apps through
  the relay or a port; "Always allow" and the switches (never offered for WebMCP calls).
  The page's record of calls (`toolcall`, `toolcallend`) still lists the call, with
  `client: { kind: "webmcp" }`.
- **What went.** The confirmation's chunk is not loaded for such a call; the text
  `ui.strings.clientWebMcp` ("An agent in this browser"), which only the dialog used for
  this caller, is removed without an alias.
- **Texts that promise a question.** A tool description that says "the page asks"
  pushed ChatGPT away from the tool. Descriptions say what a tool does and that it
  cannot be undone, not that a question follows ("Delete one or more todos by their ids
  from list_todos, in one call. Deleted todos cannot be restored.").
- **Residual risk**, for a page without an `onConfirm` that refuses unvouched WebMCP
  calls and with such a tool offered to WebMCP:
  - an agent in the browser that ignores `consequentialHint` runs a consequential tool
    without its user's word (it could already click the page's own controls, or the
    library's dialog);
  - an extension that passes on an AI app's calls and asks nothing runs it on that AI
    app's say, a prompt injection included; before, the library's dialog stopped it
    until the user answered;
  - script of an origin named in `exposedTo` runs it unasked; before, the dialog
    stopped it.
- A breaking change in behaviour (a type check does not see it), in the client's
  changelog under Breaking.
- **Added later (after 0.21.0-rc.1):** a console warning, once per tool, from the
  WebMCP mirror for a tool that asks whose `exposedTo` names other origins, on a page
  without `onConfirm` (React's provider counts only the page's own handler), given once
  the browser accepted the registration and decided then: a page
  that set `exposedTo` lost a real check with the upgrade, and nothing said so at run
  time. No warning for a tool that asks and is mirrored without `exposedTo`, though
  another extension can call it too: it would be noise on almost every page with
  `webmcp: true` and such a tool, for the behaviour this entry chose; the remedy there
  is the same (`onConfirm` in code, or `callers`).

## DEC-216: The agent skill ships inside the client's npm package (owner)

2026-11-22, the owner: a developer with a coding agent should need only
`npm install @ractive-ch/tab-mcp-client` and one line to the agent, "Read
node_modules/@ractive-ch/tab-mcp-client/skill/SKILL.md and add tab-mcp to this app."
The READMEs say it that way, the client README in its own section near the top ("With a
coding agent"), the root README's "Agent skill" first, before the plugin.

- **What ships, where:** `skill/SKILL.md` and `skill/references/*.md` in
  `@ractive-ch/tab-mcp-client`, from the next client release on. The plugin's
  `agents/openai.yaml` (Codex's display name) stays out; the skill does not need it.
- **Why in the package:** the files in `node_modules` describe the version that is
  installed. A web page describes the newest release, the plugin the `main` branch
  (which can be ahead of the last release), and the library still
  has breaking changes between minor versions. The plugin stays, as the second way, for
  agents that load skills from a marketplace (Claude Code, Codex, claude.ai).
- **One source:** `plugins/tab-mcp/skills/tab-mcp/`. No copy is checked in: the client's
  build (`packages/tab-mcp-client/scripts/skill.ts`, called by `scripts/build.ts`) writes
  it to `dist/skill/`. The only change is in links: the plugin links the client's README,
  CHANGELOG and sources on GitHub at `client-v<version>`, the copy links the README,
  CHANGELOG and `.d.ts` files beside it. Every other link stays absolute, at
  `relay-v<version>` or `client-v<version>` where the content is version-bound, at
  `main` for the compatibility list and the security policy.
- **Drift:** the tarball check (`scripts/npm-pack.ts`) expects the skill's files and
  compares each with what `skill.ts` makes from the source, so a stale or missing copy
  fails the release. `packages/tab-mcp-client/test/skill.test.ts` checks that every
  relative link of the copy names a file of the package (headings included), that none
  leaves the package, that the plugin's copy links by a relative path only into its own
  folder, and that the links into the repository name files and headings that exist at
  the ref they name, `main` or a current release's tag: read with `git show <tag>:<file>`,
  from the working tree for `main` and for the tag of a version not released yet (its
  release pull request). CI's checkout fetches the tags for it; without tags the test is
  skipped with a warning, and fails in CI. The references joined `scripts/pinned-files.ts`, so
  `bump-version.ts` keeps their versions current. The release's install test checks the
  path the READMEs give.
- **The skill's content:** it now says near the top which version it describes and that
  the package's README is the full reference, adds the relay address for development, a
  section of common mistakes, React's `useState` pitfall, and what a call through the
  tab-mcp browser extension looks like (`via`, `name`, `host`; `trustExtension`;
  `extension`); old version notes left the sign-in reference.
- **Before the release:** the READMEs on `main` describe `main`, as for every unreleased
  change; the client README ships in the same package as the skill, so there it always
  holds. Each place that gives the line says that a missing file means an older version
  to update. The plugin comes from `main` and can be ahead of the last release.
- The website (ractive.ch, another repository) is not changed here.

## DEC-217: After the review of 2026-11-22: answers, schemas without patterns, quoted addresses

2026-11-22, from the outside review of that day (findings 1, 2 and 4,
[review](/research/review-2026-11-22.md); CR-05, CR-06 and CR-08 of the code review
of the same day, `research/code-review-2026-11-22.md`, found them again). Three rules of the
bridge and the setup commands change.

**1. An answer to a tool's question holds for the tool as it was offered.** After the
user's answer the bridge checked that the tool was still the same one (tab, origin,
document, name, read-only claim), but not its title, description, schemas or
`consequentialHint`. A page could register the tool again while the question waited, as
"Publish the draft publicly" in place of "Save a draft only", and "Allow" ran the changed
tool.

- **The rule:** the check after the answer compares the tool as it was offered when the
  call started with the tool offered now: the bridge's `keyOf` (tab, document and
  everything the content script sent for the tool: name, title, description, input and
  output schema, annotations) and the origin. Anything else is a tool that changed while
  the user was asked: it does not run, and the AI app hears so, in the words the bridge
  already used for a navigation. Both ways of calling it (`page_<name>`, `webmcp_call`).
- **And where the call is made:** the bridge's list can be behind the page (a
  `toolchange` whose read has not finished when the user answers). So each call carries
  the tool's definition as offered (`CallTarget.definition`), and the content script,
  which reads the page's tools again right before it calls one, runs it only if that
  read gives the same definition; otherwise the call is "gone" and the AI app is told
  that the tool changed since it was offered.
- **One spelling:** both compare `canonicalJson` (`src/canonical.ts`): JSON with every
  object's keys sorted, so the same tool registered again with its fields in another
  order is the same tool (not offered anew, not refused).
- **The same key as for re-registration:** a page that registers the same tool again
  unchanged (a `toolchange` with new objects) keeps its key and runs; the bridge offers a
  changed tool anew by the same key, so the AI app gets a tools-changed notice for it too.
  The arguments were checked against that same schema.
- The question itself is not withdrawn when the tool changes: the user still answers it,
  and the answer is refused. That keeps the questions' code as it is.
- **"Always allow on <host>" is not tied to a definition**, and stays so: it is the
  user's standing word for a site's tool by name, kept until taken back (DEC-139,
  DEC-184), and it covers the tool when the page changes its title, description, schema
  or hints. A page decides what its tool does and can change that without changing a
  word of its description, so tying the switch to the definition would promise more than
  it can hold. A question that waits is different: it shows one definition, and the
  answer is for what was shown. A tool that is read-only gets no switch (the panel shows
  none, and "Always allow all" takes only tools that ask), so one that becomes
  consequential asks; an entry the user set while it asked stays while it is read-only
  and applies again when it asks again.

**2. A page tool's schema without its regular expressions is never stricter.** The
bridge leaves out `pattern` and `patternProperties` so that a page's catastrophic regular
expression cannot freeze the extension (ES 2, WM 8). Taking a keyword away loosens a
schema only where nothing around it turns that around: without `patternProperties`, its
keys fell to `additionalProperties: false`, and `{"x-name": "Alice"}` was refused for a
schema that takes it.

- **The rule:** the schema the bridge checks and offers may let through more than the
  page's, never less. A stricter one costs a call the AI app cannot make at all.
- **What the check is, and what looser means:** for a page built with the client
  library it is a first check; the library checks the arguments again with the page's
  full schema. For a page that registers with the browser's WebMCP itself, or with the
  extension's own (`src/webmcp/registry.ts`), it is the only one: neither the browser nor
  the extension's WebMCP checks arguments. There an argument the page's regular
  expressions would have refused reaches its `execute`, as it always did, since the
  extension never ran a page's patterns; such a page has to check its own input. The
  extension does not run them because a page's catastrophic pattern would freeze the
  service worker, and with it the connection for every tab.
- **What goes with a regular expression:** a restricting `additionalProperties` beside a
  `patternProperties` that went; `unevaluatedProperties` and `unevaluatedItems` of every
  schema something below went from (fewer keys and items count as evaluated); a `not`
  something below went from; an `if` likewise, with its `then` and `else`; `maxContains`
  when its `contains` lost something. A `oneOf` that lost something becomes an `anyOf`
  (two branches that both match now would fail it), or goes when the schema has an
  `anyOf` already. A `$ref` counts as below a schema that lost something when what it
  points to lost something, itself or through its own `$ref`s to any depth (a second
  pass, `lostRefs`: a fixed point over the distinct pointers, so cycles end). Only `#`
  and `#/…` pointers into the schema are followed; any other `$ref`, every `$dynamicRef`
  and `$recursiveRef`, and every `$ref` of a schema with an `$id` below its root (which
  moves where a pointer resolves) count as leading to one that did. So one harmless
  pattern elsewhere leaves a `not` or `oneOf` around a clean `$ref` as it is.
  `propertyNames`, `properties`, `items`, `allOf`, `anyOf`, `then`, `else` and the like
  only get looser and stay.
- **Chosen over** leaving the schema unchecked whenever it has a regular expression: the
  schema is also what the AI app is shown, and a page with one pattern would lose the
  first check altogether. The names `patternProperties` allowed are noted in the
  schema's description ("Properties whose names match the regular expression … are
  allowed too."), as a `pattern` is.
- Tests (`packages/tab-mcp-extension/test/bridge.test.ts`): for each such case, an
  argument the page's schema takes (validated in full) is taken by the offered schema
  too; a schema without regular expressions is offered unchanged.

**3. A setup command's address with `[`, `]` or `~` is in double quotes**; amends
DEC-093's shell rule for addresses. `commandAddress` let `[`, `]` and `~` through bare,
and zsh refused `claude mcp add --transport http test http://[::1]:8080/s/test/mcp` ("no
matches found"; `~` is a pattern with `extendedglob`).

- **The rule:** an address goes into a command only with nothing but http or https,
  letters, digits and `. : [ ] / _ ~ -`, as before; one with `[`, `]` or `~` goes in
  double quotes. DEC-093's "quoting cannot be right for every shell at once" is about
  arbitrary text (the server's name, which stays a plain word); for these characters
  double quotes are: nothing else inside is special to POSIX shells, zsh, fish,
  PowerShell or cmd.exe. Single quotes are not, as cmd.exe passes them on to the program.
- **Chosen over** the steps without a command for such an address: an IPv6 relay on the
  developer's computer is where a command helps most.
- `packages/tab-mcp-client/test/setup.test.ts` runs the words through each shell found
  on the computer (sh, dash, bash, zsh with and without `extendedglob`, fish, PowerShell),
  each printing its arguments with its own builtin (`printf`, PowerShell's
  `Write-Output`), and expects every address back as it is. cmd.exe is not run (no
  Windows in CI): for it the rule rests on how it reads double quotes. Inside `"…"` only
  `%`, `!` (with delayed expansion) and `"` itself are special to it, none of which the
  address may have, and it leaves the quotes in the command line, where the program's
  own argument parsing (the Windows convention Node and Rust follow) takes them off.

## DEC-218: Browser tests run on their own, `verify` starts no browser

2026-11-22, the owner: the local browser tests "got completely out of hand" (many
browsers at once, notifications, a machine at load 96). One `bun run verify`, the rule
before every commit, started 27 browsers and built the extension 12 times, and several
agents ran it at once ([the audit](/research/browser-test-audit-2026-11-22.md),
iteration 50).

- **The split:** a test file that launches a browser is named `*.browser.test.ts` and
  looks for its browser only behind `test/browser-gate.ts` (`TAB_MCP_BROWSER=1`). Plain
  `bun test`, and so `bun run verify`, loads it and starts nothing. `bun run
  test:browser [filter…]` runs those files (a filter matches the file's name); `bun run
  verify:all` runs both. `scripts/test-browser.test.ts` fails for a file that can launch
  a browser (it reaches a harness and finds or starts a browser) and is not named so, for
  a file named so that cannot, and for one that does not import the gate; and it runs
  every browser file under plain `bun test` with a stand-in browser that records any
  start. A test of a harness's pure helper (`cdp.test.ts`) stays in the fast suite. An
  environment gate, not a `bun test` ignore flag: a file with a browser test that is
  loaded by mistake still starts nothing.
- **`test:browser` does not pass without having tested:** it finds the browsers the
  chosen files need first (Chrome for Testing 156, Firefox 128) and fails without them,
  unless `--no-chrome` or `--no-firefox` leaves those files out, which it reports; a file
  without a passed test fails the run. In CI the Firefox files fail without Firefox, as
  the Chrome files do without Chrome.
- **The rule (`CLAUDE.md`):** `bun run verify` before every commit, docs included (no
  browser, about a minute and a half: 85 s here and 1 min 41 s for the CI job, against
  4 min 14 s before); nothing for a change to `kb/` alone; `bun run test:browser` with
  the filters for the part touched before a commit that changes code a browser test runs
  (the extension, the client library's browser code, the relay's pages, server and
  protocol, the test pages and harnesses); never several browser runs at once on one
  machine.
- **CI:** `ci.yml` runs the jobs `fast` (`bun run verify`) and `browser` (`bun run
  test:browser`) in parallel. The job `verify`, the required check of `main` (name
  unchanged, so no ruleset change), needs both, runs always and passes only when both
  passed: a red browser test blocks a merge as before the split. No `paths` or
  `paths-ignore`: a required check that never reports leaves a pull request
  unmergeable. A pull request that changes only `kb/` passes both test jobs at once
  (`scripts/ci-changes.sh`: the merge commit's diff against its base, without rename
  detection, so a file moved into `kb/` counts where it was); nothing that is built or
  tested reads `kb/`. The release workflows' pack jobs run `verify:all`, so a release
  still runs every browser test.
- **Later, in the audit's order:** the machine-wide lock and the sweep of orphaned
  browsers, the notification recorder, the fast suite's timers, logic moved to unit
  tests, shared browsers, Firefox smoke and full, `browser-full.yml`.

## DEC-219: One browser run per machine; a sweep of what killed runs left

**Partly superseded by DEC-242**: within one run, its Chrome and its Firefox files run at
once; one run per machine, the lock, the sweep and the rest hold.

2026-11-22, iteration 50's second pull request (the audit's section 6, with the team
lead's decisions). Several agents ran the browser tests at once, and a run killed with
`kill -9` or a closed terminal left its Chromes and profiles behind (about 120 old
folders in the temp folder that day).

- **Where:** `~/.cache/tab-mcp/browser-tests/` (`TAB_MCP_BROWSER_DIR` overrides it).
  Not under `TMPDIR`, which a sandboxed agent can have of its own; the home is the
  same for every session of the owner. Checked from this agent's shell with and
  without the sandbox: `/tmp`, `~/.cache` and the temp folder were writable both ways,
  and `TMPDIR` was the same; other sessions could not be checked from here.
- **The lock** (`test/browser-lock.ts`): the folder `lock/`, made with one `mkdir`,
  `owner.json` in it (PID and start, worktree, filter, since). `bun run test:browser`
  takes it before it starts anything, and so does `test/browser-gate.ts`, so a browser
  file run with `TAB_MCP_BROWSER=1 bun test <file>` cannot get past it. The run's own
  processes hold it on (`TAB_MCP_BROWSER_LOCK`, inherited; each leaves a
  `<pid>-<start>.holder` file, so a `kill -9` of `test:browser` alone does not free
  the lock while its `bun test` still runs). A second run says whose run holds it and
  waits, polling, up to 15 minutes, then fails; `--no-wait` (or
  `TAB_MCP_BROWSER_NO_WAIT=1`) fails at once. Released at exit and on SIGINT, SIGTERM
  and SIGHUP. Waiting, not failing, so agents do not retry in a loop. Also taken by
  `test:browser --sweep` (without waiting) and by every script that starts a browser
  by hand (`hosted.ts`, `firefox-sites.ts`, `screenshots.ts`, `promo.ts`, the spike's
  `spike.ts`, `claude-code.ts`; `hold-chrome.ts` holds it through its test run).
- **The principle (review of PR 209):** this code kills and deletes on the owner's
  machine, so when anything is uncertain it keeps, and it acts only on what it can
  prove is this project's and dead.
  - A lock is taken over only when its holder and every process of its run are gone
    by `runState` ("unknown" keeps), or its `owner.json` is missing or of the wrong
    shape for longer than 10 s. A takeover holds `lock.takeover` (one `mkdir`) and
    looks again inside it, so of two takers one removes the stale lock and a fresh one
    is never removed. Every retry sleeps and keeps to the time limit and `--no-wait`;
    a bad `TAB_MCP_BROWSER_WAIT_MS` is the default; the messages say how to clear a
    lock by hand as a last resort.
  - A process is known by `<pid>-<start>`, the start from `ps -o lstart` read in UTC
    (`bun test` runs in UTC, other processes in local time: a start read as local time
    differed by an hour). A run without a readable start of its own does not start.
    "Gone" needs evidence: `process.kill(pid, 0)` says ESRCH, or `ps` reads another
    start for the PID.
- **One parent folder:** every profile and build of the browser tests is
  `runs/<pid>-<start>/<kind>-XXXXXX` (`test/browser-dirs.ts`; the four harnesses, the
  browser test files, `hosted.ts`), in place of nine `tab-mcp-*-` and `webmcp-spike-`
  prefixes in the temp folder. An empty run folder goes at exit. `TAB_MCP_BROWSER_DIR`
  must be absolute, two levels deep at least, without white space, and not a home or
  temp folder itself.
- **The sweep** (`test/browser-sweep.ts`), under the lock, before and after a run. It
  touches nothing outside its own parent folder. It stops a process only when a browser
  profile flag of it, as a whole argument, has a run folder of a gone run as its value
  (`--user-data-dir=<runs>/<id>/…`, `--profile`/`-profile <runs>/<id>/…`), given or
  resolved path; never by a program's name, never an editor or a shell that names the
  folder. It removes run folders of gone runs. "Gone" is read from a listing parsed
  whole that contains the sweeper itself with its start, and asked again before acting;
  a failing, empty, partial or unparsable listing keeps everything. Folders are listed
  before processes. No transition rules for the old temp folders (the first run removed
  this machine's 120; CI machines are fresh). The harnesses' own reap (PR 204) stays;
  the sweep is for what it cannot do. `bun run test:browser --sweep --dry-run` lists
  what it would do.
- **The rule (`CLAUDE.md`):** "never several at once" became "a second run waits".

## DEC-220: The test browsers are pinned test builds, and their notifications stay off the desktop

2026-11-22, iteration 50's third pull request. The extension's browser tests put about
16 real notifications per run on the owner's macOS desktop, each with
`requireInteraction: true`. Without `CHROME_PATH` or `FIREFOX_PATH`, the tests also
started his own Chrome and Firefox.

- **Chrome: a switch, not a recorder.** Tried first
  ([research](/research/test-browser-notifications.md)). Chrome for Testing 156 with
  `--disable-features=NativeNotifications` delivers nothing to macOS (usernoted's log),
  while `chrome.notifications.create`, `getAll` and `clear` answer as before. Every test
  Chrome gets the switch (`test/browsers.ts`; `chromeSwitches` merges it with a caller's
  `--disable-features`). The tests answer notifications through the worker's own handlers,
  so no assertion changed, and Chrome's tests keep the real API.
- **Firefox: a recorder in its test build only.** Firefox 160's `alerts.useSystemBackend:
  false` also kept notifications off the desktop, but its alert windows took the focus
  from the panel, and a Firefox test failed. Firefox keeps its system backend, and its
  test build records its notifications (`src/worker/notifications.ts`, installed in
  `background.ts` under `TAB_MCP_TEST && FIREFOX`, read with
  `tabMcpNotificationRecorder()`). `build.test.ts` checks that no store or development
  build of either browser has the recorder. `firefox.browser.test.ts` reads it: a
  question's notification with its text, without buttons or `requireInteraction`, answered
  through the hook; and one call of Firefox's real API with those options, cleared at
  once (the one Firefox notification of a run that could reach a desktop).
- **The guard:** `notifications.browser.test.ts`: on every platform the real API works
  with the switch; on macOS it fails if usernoted's log names the notification (15 s at
  most, else "could not check"). It has no positive control (that would put a
  notification on the desktop at every run), so a macOS that hides the id or never
  showed Chrome for Testing's notifications passes it. `scripts/browsers.test.ts` carries
  the weight: every Chrome launch list in the code must spread `chromeSwitches(…)`.
- **Pinned test browsers only:** Chrome for Testing in CI's version (`CHROME_VERSION`,
  `156.0.8078.80`, checked against the workflows) and a test Firefox (`stable_160.0.1`),
  from `CHROME_PATH` / `FIREFOX_PATH` or Puppeteer's cache (`~/.cache/puppeteer`, installed
  once with `bunx @puppeteer/browsers@3.2.7 install …`, as the README's commands say).
  Never an installed Chrome. An installed Firefox only on request (`--system-firefox`,
  `TAB_MCP_SYSTEM_FIREFOX=1`), and then over the cached one, with a line saying so.
  `test:browser` prints the install line when one is missing. Playwright's cache is no
  longer looked at. CI and the release jobs install the same pinned Firefox with the same
  line.

## DEC-221: The extension tells a page nothing while AI access is off, and not its version (owner)

2026-11-22; amends DEC-207. The extension answered every page that announced the client
library, also while AI access was off, and any page can send that announcement: any
page it may read could tell that it is installed, and learned its version. The owner
decided:

- **Nothing while AI access is off.** The extension answers no page and sends it
  nothing. The content script (the narrowest place: it decides what reaches the page)
  speaks only while the worker's state is `on` (AI access on and connected; connecting
  counts as off): no answer to the page's `hello`, no `update`, no `hello` for a page
  that only marked itself, no `vouch`, no `withdraw` of a vouch it did not send, no
  mark, nothing in the call of the page's event.
- **Nothing read before "on"** (review of the pull request). In Chrome and Edge, reading
  an object `detail` from another world copies it and runs the page's getters: a page
  that sent `{ get x() { … } }` saw its getter run and knew that someone listened. A
  browser test showed it for the store and the test build. Until a document was told
  "on", the content script notes only that the page spoke (a boolean): no read of
  `detail`, no parse, no message to the worker with the page's content. Once on, it
  says `hello`; the page's answer, an `update` per app id with everything its `hello`
  had (library version, app id, AI apps), is read then. Told "on", it reads `detail`
  and takes only a string. The panel says "This page has tab-mcp built in." from the
  boolean, also while off; its "sees the page's tools twice" line needs the page's
  AI apps and comes once AI access is on, a moment after connecting, which is when it
  matters.
- **"Off" once to a document told "on".** The content script remembers, per document,
  that it told it "on"; when the state goes off it sends `{ v: 1, type: "update",
  on: false }` once, so that the page's display does not stay on, and then nothing
  until it is on again. A vouch it sent before is still withdrawn after that. Where the
  page could stay "on": back from the back/forward cache the content script asks the
  worker again; when host access is withdrawn (Chrome then gives the worker no address
  for the tab) the worker sends the tabs it can no longer read only "off", also at the
  permission change; once the extension is disabled, removed or updated
  (`chrome.runtime.id` gone) the content script says "off" at the page's next event or
  `pageshow`, then nothing. Left: a page left behind that neither speaks nor is shown
  again keeps showing "on".
- **A vouch never waits for the state.** A call with a vouch carries the worker's
  state; a document not told "on" yet (the call came first, or the content script's ask
  gave up) is told it first, then the vouch.
- **No version.** `ExtensionState` and the message lose `version`; the content script
  builds the message field by field (`name`, `on`, `apps`, `whileInFront`), so
  nothing else the worker might send gets through. The client's `BrowserExtension`
  loses `version` (breaking for the client's next version).
- **Kept:** the AI apps' names and verified hosts while on (the page says "Claude is
  connected through the tab-mcp browser extension"), and the vouch with the AI app's
  name and host.
- **A page that only marked itself** (`<html data-tab-mcp-handshake>`, it said `hello`
  before the content script listened), or that spoke before it was told "on", is
  greeted with `hello` once AI access is on, so that it answers with what it announces.
- **Not covered:** the extension's own `document.modelContext` where the browser has
  none (Firefox, Chrome without WebMCP, after "Give access to all sites") still shows
  any page that it is installed, as accepted on 2026-11-16 (`PRIVACY.md`). And a page
  could try to time its own events: before "on" the content script's listener only
  checks a few booleans and, once per round, asks the worker for the state (no page
  content in it), but it runs in the page's thread, and the page's first event makes
  the panel's tab view be read again while the panel is open. Told "on", the content
  script parses what it hears (at most 64 KB) and keeps it, which takes time a page can
  measure; it answers then anyway. One wording in the docs: "While AI access is off, the
  extension answers no page and sends it nothing. A page can still see that the
  extension is installed where it provides WebMCP itself (in browsers without their
  own), and could try to time its own events, which the extension still listens to."
- **Old and new mix** (no shim).
  - Client 0.21.0 and older with an extension after 0.3.2: the library takes the
    extension's `hello` and `update` only with a version, so it ignores them and does
    not answer the `hello`. The page never shows the AI apps connected through the
    extension (`extension` stays `undefined`; the card has no "connected through the
    tab-mcp browser extension" line, the connect dialog offers to connect as if there
    were none). The panel says "This page has tab-mcp built in." (the page spoke), but it
    never learns the page's own AI apps, so the "sees the page's tools twice" warning is
    missing until those apps change (the page's `update` is read, as the page was told
    "on"). The vouch does not depend on any of it: the content script told the page "on"
    whether it took it or not, and 0.21.0 takes a vouch without the state, so a call the
    user allowed in the extension is still not asked again.
  - A newer client with extension 0.3.2 and older: everything works; the version is an
    unknown field and ignored, "off" is no extension as before. Such an extension still
    answers while off and reads every page's `detail`, so the gains of this decision
    need the new extension.
  - Release order: the client first (release candidate, then stable), then the apps on
    it (the ractive.ch examples, sign-in, saturnus, Sitegloss), then the extension. A
    page still on 0.21.0 when the extension ships loses, until it updates, the
    "connected through the extension" line and the connect dialog's sentence about it,
    and the panel's "sees the page's tools twice" warning; it keeps the vouch and the
    panel's "This page has tab-mcp built in."

## DEC-222: The WebMCP mirror is on by default (owner)

2026-11-23; amends DEC-115 ("Off by default"), DEC-165 (`TabMcpOptions.webmcp` "turns
WebMCP on"), DEC-171 and DEC-207 ("only pages with `webmcp: true` take part"). The
client library's `TabMcpOptions.webmcp` was off unless a page set `webmcp: true`; now it
is on unless the page sets `webmcp: false` (`options.webmcp !== false` in the
constructor, also through React's `TabMcpProvider`). Nothing else about the mirror
changes: which tools go there (`callers`, DEC-209), the hints (DEC-143), the handshake
with the tab-mcp browser extension (DEC-207), `trustExtension`, and no question from the
library for an unvouched WebMCP call (DEC-215). The owner's reasons (from the ractive.ch
session):

- **The extension saw nothing.** The tab-mcp browser extension sees a client page's
  tools only when the page mirrors them into WebMCP, so a page with a "Connect your AI
  app" button was invisible to the extension's users unless its site had set
  `webmcp: true`.
- **The browser's own AI.** A page that mirrors also offers its tools to the browser's
  own AI, once the browser has WebMCP.
- **It did not fit DEC-209.** Since client 0.20 every tool's `callers` include
  `"webmcp"` by default; a mirror that is off by default did not fit that. A site keeps
  a tool out with `callers: ["relay", "local"]`, or the whole page with
  `webmcp: false`. DEC-209 also found that hiding a tool from an agent that drives the
  tab protects nothing: the agent clicks the page's own controls instead.

What it costs:

- **The site no longer chooses to face WebMCP callers; it faces them unless it opts
  out.** DEC-115 kept the mirror off so that a page would choose to answer every
  in-browser caller without pairing. Now a page that upgrades, where the tab has WebMCP
  (Chrome's origin trial or flag, or the tab-mcp browser extension's own
  `document.modelContext` where the browser has none, which the library takes for the
  browser's because it sits on `Document.prototype`), offers every tool whose `callers`
  do not leave `"webmcp"` out to every WebMCP caller, without a change of its own.
- **Unasked consequential calls by default.** Against an extension that passes on an AI
  app's calls and asks nothing itself, and against script of an origin in a tool's
  `exposedTo`, a consequential tool on a page without `onConfirm` runs unasked
  (DEC-215). Before, only a site that set `webmcp: true` took that on.
- **Names.** A page that registers tools with `document.modelContext` itself under the
  same names now collides with the mirror (the first registration keeps the name, the
  other fails and warns); it sets `webmcp: false`.
- **The extension's own `TabMcp`** (its worker's connection, `src/worker/connection.ts`)
  sets `webmcp: false`: Firefox's event page has a document, and the extension's tools
  are for its AI apps, not for WebMCP callers.

The ways out, in the client's CHANGELOG (Breaking), README, the threat models (A14) and
the agent skill: `webmcp: false` for the page, `callers: ["relay", "local"]` for one
tool, or an `onConfirm` that refuses `client.kind === "webmcp"` (the tools are still
listed). A page that set `webmcp: true` needs no change.

Rejected:

- **A console warning for a page that did not set the option.** It would be noise on
  every page that is fine with the default, the same reasoning as DEC-215's for mirrored
  tools that ask. The CHANGELOG's Breaking entry is where an upgrading site learns it.
- **A compatibility shim** (the old default for pages built against an older version):
  no shims (owner).

## DEC-223: WebMCP on a click: the extension gives the tab its own late, the library mirrors then (owner: the approach, only while AI access is on)

2026-11-23, [iteration 51](/iterations/iteration-51-webmcp-on-click.md). A page built
with the client library offered the tab-mcp browser extension nothing in plain Chrome
on a site outside the origin trial, or in Firefox, without access to all sites: the
library looks for WebMCP when its `TabMcp` is made, and a click on the icon comes long
after.

- **The approach (owner, 2026-11-23: "try the way with registering the webmcp
  tools").** The extension gives the tab its own `document.modelContext` late and
  says so with a DOM event, `tab-mcp-webmcp` on `document`; a `TabMcp` that found no
  WebMCP when it was made reads `Document.prototype`'s getter again then and starts its
  mirror. Everything after that is the existing path: `callers` (DEC-209), the hints
  (DEC-143), the handshake and the vouch (DEC-207, DEC-221), `onConfirm` (DEC-215).
- **The library** (from the release after 0.23 on): one listener in the core, only in a
  `TabMcp` that found none and not with `webmcp: false`; removed the first time the
  getter gives an object, kept after an event without one (a forged or early event does
  not use it up). The name is `WEBMCP_EVENT` of `./extension`, spelt out in the core,
  which imports nothing of that entry. The core grows by 44 B gzipped (6314 to 6358 B of
  6400 B).
- **The extension.** Where the worker reads a page without WebMCP (the bridge's
  `list`) that can take it (https, or the loopback host's http, as the polyfill
  requires), it gives it the extension's own, once per document
  (`worker/late-webmcp.ts`). In Chrome: the page-world polyfill with
  `scripting.executeScript` (`world: "MAIN"`) into the very document that was read
  (`documentIds`: Chrome's id of the document whose content script has the read's id,
  found by a probe in the content script's world), then `webmcp-install` to that
  document, whose content script connects to the polyfill on a port. In Firefox: the
  content script installs it on `webmcp-install`. The message carries the read
  page's id, and another page's content script ignores it. The polyfill dispatches
  the event right after defining the getters. The panel says nothing about missing
  WebMCP while the extension's is on its way, and "tab-mcp gave this page WebMCP after
  it had loaded…" for a page that then registered nothing (`late`), with a note in
  `page_info`.
- **The content script knows whether a click put it in** (review of PR 234). Before
  it puts the content script in without host access for the page (`permissions.contains`
  for its site; a click's grant is no permission), the worker sets `tabMcpByClick` in the
  script's own world. With that flag the content script sends nothing into the page and
  installs nothing at its start (no port, no WebMCP, no takeover of a state that a page
  could fake), only on `webmcp-install`, which comes only while AI access is on.
  Without it (the registered script, the revive after an update, a page put in with host
  access) it does what it did before this decision, whatever AI access: Chrome posts
  its port at its start, Firefox installs at once, also on a page that had loaded,
  taking over an earlier script's state, read once. `document.readyState` is no sign of
  the registered script: a click on a page still loading would pass it. So "with access
  to all sites nothing changes" holds. The flag is set by the first injection, started
  before anything is awaited, and taken away again where host access says so: from the
  click it runs in the click's gesture, which Chrome passes to the page as a user
  activation; with the host check awaited first, Chrome's history intervention made
  `go_back` skip the page's later entries (the navigation test landed on
  `about:blank`).
- **Shown in a browser** (iteration 51's spike, then the tests): Chrome lets
  `executeScript` into the main world under `activeTab` alone, after the click, after a
  same-origin navigation and after a reload; Firefox ends the click's grant at every
  navigation, a reload included, so there each new page needs a click.
- **Only while AI access is on (owner, 2026-11-23: "ok, only while AI access is
  on").** The late install at a click happens only while the handshake's state is
  `on` (AI access on and connected, DEC-221's "on"), in Chrome and Firefox:
  `mayGiveLate` in `worker/late-webmcp.ts`. While off, a page learns nothing of a
  click. With access to all sites the install at page load stays as it is, whatever AI
  access is (DEC-191).
- **Open for the owner, built as the plan recommends, each in one place:**
  - The texts (iteration 51 lists them, old and new).
  - Firefox's click per page, said in the panel, `page_info`'s refusal, the navigation
    tools and PRIVACY.md.
- **What a page learns.** A page that gets the extension's WebMCP late learns that the
  extension is installed and that the user gave it the tab, and when. A script of the
  page that defines a getter later and dispatches the event gets the mirrored tools of a
  `TabMcp` that found none; it runs with the page's powers already (A14).
- **Rejected: the extension lists and calls the library's tools over the page events,
  past WebMCP.** A second tool transport with its own list, call, result and cancel, its
  own `callers` value and its own tests in two browsers.
- **Old and new mix.** An old library ignores the event: the page gets WebMCP and
  registers nothing, and the panel says so (`late-webmcp`), whose remedy (all sites, a
  reload) works. An old extension gives no event: as before. Either release may come
  first.

## DEC-224: Pictures through the extension: it announces every call it makes for an AI app, the library gives it the whole MCP result (owner)

2026-11-23, [iteration 52](/iterations/iteration-52-pictures-through-extension.md). An AI
app connected to a page through the relay got a tool's pictures (saturnus's
`read_display`, the diagram editor's `get_image`); one connected through the tab-mcp
browser extension got none: the client library reduced every WebMCP result to its
`structuredContent` or its text, each image a line "[image content left out: WebMCP
results are text.]" (DEC-143), and the library could tell the extension's call from the
browser's AI only by the vouch, which the extension sent only for calls it asked about.

- **The owner's approval (2026-11-23: "ok, plan it and implement it"),** after the
  explanation that the extension says "the next call is mine" before every call and the
  library then gives it the picture.
- **The extension** announces every page-tool call it makes for an AI app through the
  relay, right before `executeTool`, as the vouch was: a `vouch` for a call the user
  allowed (as before), a `claim` for a read-only tool (new), the same fields, withdrawn
  the same way. Both carry `result: "mcp"`. It passes the answer on with `resultOf`
  (`src/result.ts`): text, and the text of an embedded text resource after its uri, cut
  to 100,000 characters together with the notes, PNG, JPEG, GIF and WebP images up to
  640 KiB of base64 together, `isError`, and now `structuredContent` where its JSON
  fits in what the text left, and a line for everything left out (an image beyond the
  budget, of another type or not base64, audio, a link, a binary resource,
  `structuredContent` that does not fit, the blocks past 32, or 31 with
  `structuredContent`); before, such a result went out as its whole JSON as text.
- **A result too long to send is shrunk in the page, not refused** (review of PR 236,
  team lead's decision: degrade in the extension, the library does not know its
  budgets). The content script refuses a result over 2 MiB; a whole result with a
  picture of 2 MiB of base64 would have failed a call whose tool had run. Now an MCP
  result over 2 MiB is first made what the AI app would get (`shrunk`, the same
  function as the worker's), which always fits, and the worker's pass over it changes
  nothing (notes counted first, the text cut to what they leave). Done in the content
  script, not by letting such results through to the worker: the 2 MiB keep the one
  service worker of all tabs, and Chrome's message limit of 64 MiB, out of a page's
  reach, and the content script already holds the string, in the page's own process.
- **The library** keeps claims with the vouches (the same 16, the same 2 s). A call
  that matches either is named as the AI app's (`via`, `name`, `host`); only a vouch
  skips `onConfirm`. `client.allowed` tells them apart (review of PR 236): `true` for
  a vouch, `false` for a claim, in `execute`, `toolcall`, `toolcallend` and
  `onConfirm`'s request alike, as `via` alone no longer means the user allowed the call. With `result: "mcp"` such a call resolves with the whole MCP result
  (`content` with images, `structuredContent`, `isError`, no `_meta`; every failure as
  an `isError` result with its message), any other value as before. Any other WebMCP
  call, a vouch without `result`, and every call with `trustExtension: false` resolve as
  before (DEC-143 holds for them). The mirror's chunk grows from 1967 to 1995 B gzipped
  (2048 B allowed); the core does not change.
- **A claim, not a vouch for every call** (settled from the code; the approved design
  said "the extension vouches for every call", for read-only ones too). A vouch
  skips `onConfirm`. A tool marked both `readOnlyHint` and `consequentialHint` (or
  `destructiveHint`) is read-only for the extension, which runs it without asking; with
  a vouch the page's `onConfirm` would be skipped for a call nobody allowed. A library of
  0.23 or older takes any vouch, so with a new extension the same would happen there; it
  ignores an unknown type, so a claim leaves such a page as it is today.
- **`result: "mcp"`, not the vouch alone**, so that a vouch of an older extension (which
  passes on only text and images, drops `structuredContent` and sends any other block as
  the whole JSON) gets the value as before.
- **What a page newly learns:** while AI access is on, the AI app (name, verified host)
  and the tool of every call the extension makes there, read-only ones included, with
  the arguments it gets anyway. Nothing while AI access is off (DEC-221).
- **Kept: 16 and 2 s.** The relay lets at most 8 requests per tab run at once by default
  (`maxConcurrentRequests`), and the extension is one tab of it, so vouches and claims
  in flight stay at 8 or fewer; a seventeenth drops the oldest, whose call runs
  unannounced (text, and `onConfirm` for a tool that asks). Shown in the client's unit
  test.
- **Known residual (A14):** an agent in the browser that calls the same tool with equal
  arguments in the moment before the extension's call reaches the page takes the vouch
  or claim, and with it the whole result and the AI app's name; the extension's call
  then gets text. Equal concurrent calls of two AI apps can swap names the same way.
- **Old and new mix:** an old extension with a new library: text as today. A new
  extension with an old library: the claim is ignored, read-only calls give text as
  today; a vouched call is as today (`result` ignored). Either release may come first.
- **Rejected: the library detects the extension's call another way** (a property on the
  call, the caller's origin): WebMCP gives the page nothing that tells callers apart.
  **Rejected: images through WebMCP to every caller** (DEC-143's reason holds: the
  browser's AI gets base64 as JSON text, tokens for nothing).

## DEC-225: The AI access switch glows while an AI app calls (owner)

2026-11-23. The owner: "One feature I would like to see is a glowing AI button. The
Sitegloss extension has a button that shows whether the AI is on or off, and it glows
when it's receiving WebMCP calls or calls from the connected AI. It would be really nice
to have something similar in tab-mcp." For the next extension release.

- **When:** while a tool call of a connected AI app runs through the extension, any of
  its tools (`page_info`, `webmcp_tools`, `webmcp_call`, the `page_<name>` tools, the
  navigation tools), a call that waits for the user's answer included, and for 5 s
  after the last one ended: most calls take a blink, and the glow has to be seen
  (Sitegloss's `TALKING_AFTER_MS`). Only while the connection is up (status `on`, or
  `waiting`: connected with no app listed); off, connecting, retrying or taken over, it
  goes at once, a hold included, and does not come back with the connection. The same
  when the panel's port to the worker goes (an update, a reload, the worker stopping):
  no state may come any more, and a restarted worker's first state puts the glow back
  if a call really runs (review of PR 241).
- **Where:** the AI access switch beside the section's heading, the one control that
  shows AI access on or off. The ring (Sitegloss's six colours, 2 px round the track)
  and the halo (the ring blurred 3 px, its opacity breathing between 0.2 and 0.95 every
  0.6 s) are `::before` and `::after` of the switch's label, behind the track, in a
  stacking context of their own (`isolation`): the switch keeps its size, nothing moves,
  the panel at 345 px is as before, and the halo stays within the section's 16 px
  padding. The colours are tokens, the same in light and dark (the gradient reads on
  both papers). With the keyboard's focus on the switch the halo goes and the focus ring
  moves out to 4 px, so paper lies between it and the ring. Reduced motion: the ring and
  a steady halo (0.6). Forced colours: a Highlight ring with Canvas between it and the
  track (which is Highlight while on), no halo, the focus ring at 6 px.
- **How the panel knows:** the worker counts the calls running from the library's
  `toolcall` and `toolcallend` events of its `TabMcp` (`src/worker/calls.ts`; the
  library sends every start its end, also on an error, a decline or a cancel). The
  panel's state carries `calling`; the worker tells the panels only when it flips (the
  first call starts, the last ends), so calls that overlap cost two states however many
  there are. A new connection (another relay) forgets the old one's calls. The hold
  lives in the panel (`src/sidepanel/glow.ts`), from the first state that says no call
  runs; a call within the hold keeps it on and the hold starts again after it. The test
  build holds 1.5 s.
- **A style alone** (Sitegloss's reason): an attribute on the label, no text, name,
  `role` or `aria-*` value changes, no live region speaks. Calls come in bursts, and the
  panel's question already says the calls that wait for the user.
- **The toolbar badge does not change** (the owner decides later). It would be cheap:
  `#showBadge` already runs on every change and could read the same count (for example
  the "on" badge in another colour while a call runs, with the same hold in the worker),
  but a badge that changes every few seconds is noise with the panel closed.
- **Rejected: the dot of the state line or the AI app's row** (Sitegloss glows its AI
  button, the control that turns it on or off; the state line is hidden while an app is
  listed). **Rejected: a box shadow** as Sitegloss first had (DEC-063 there): the
  style sheet allows no shadow with a blur, and one colour says less than the ring that
  AI buttons have come to wear.

## DEC-226: "Recent calls" in the side panel, in the worker's memory only (owner)

2026-11-23. The owner asked: "Should we have an expandable section that shows the last n
AI app calls?", and chose the arguments shortened ("short args"), the last 100 calls, for
the next extension release (0.4.0). No line in the privacy policy for it: "i would not.
it's such a detail".

- **Why:** read-only calls run without a question, so until now nobody saw them; after
  something odd the user can see which AI app called which tool on which site; and it
  puts the glow (DEC-225), which is a style alone, into words.
- **Memory only:** the record is a plain array in the service worker
  (`src/worker/recent.ts`), never IndexedDB or `chrome.storage` (neither `local` nor
  `session`). It is gone when the worker stops, which with AI access on does not happen
  (the relay connection keeps it running); that is accepted. Nothing is stored, which is
  why the privacy policy needs no line: its "What it stores" stays true, and no sentence
  of it, the README or the threat model says the extension keeps nothing of a call.
- **What each entry holds:** when the call started, the AI app (its own name and its
  verified host), the tool as the AI app named it, for a page tool or a navigation the
  site (the tab's origin), the arguments as one line of JSON, and how it is going or
  went: running, waiting for the user's answer, ran, failed (the error's first line),
  declined by the user, not answered in time, cancelled by the AI app, the page did not
  answer in time; "Allowed by you" (in the question) or "Always allowed" ("Always allow
  on <host>" in the question, the tool allowed on the site before, or "Always allow
  all") before it. No results.
- **Where the facts come from:** the library's `toolcall` and `toolcallend` events of the
  worker's `TabMcp` (every call of every tool of the extension's, its own and the page's,
  both ways of calling a page tool, with its AI app, tool name, arguments and outcome;
  the same source as the glow), and the tools' `execute`, wrapped where the worker
  registers them: its signal binds the call (the library calls `execute` right after
  `toolcall`, so the newest unbound running call of that tool by that AI app is it), and
  the bridge, the questions and the navigation tools add to the call by that signal:
  the site, waiting, the answer, allowed before, the page out of time. A declined or
  unanswered call is an error to the library (the extension asks, not the library), so
  only the noted answer tells it apart from a failure. The ends of a connection that
  went (another relay) are still heard, so no call stays "running".
- **Lengths, other people's text:** the arguments cut to 150 characters (as a
  notification's), names to 80, an error to 120; invisible and direction characters
  escaped, every run of white space one space, cut in the worker, so it never holds a
  long value. Only a bounded prefix of a value is read (four times the length kept, in
  code points; the arguments' JSON is written only that far), and a cut falls on a code
  point, never inside a `\uXXXX` escape. A host, the AI app's or the site's, keeps its
  end (`hostEnd`, 48 characters, as a question's title): the end names the site, the
  start of a long host can say anything (`accounts.google.com.aaaa….evil.example`); a
  site keeps its scheme and port around its cut host. The panel sets every text as text,
  never HTML. One line of arguments shows at 345 px (about 40 columns of the
  monospace), with an ellipsis. A line wider than 36 columns (an East Asian wide or
  fullwidth character or an emoji counts two) is the summary of a `<details>` of its
  own, with a chevron that turns when open, which unfolds to the whole cut line, wrapped
  (a click, Enter or Space). Not a `title`: the panel says nothing in a tooltip alone
  (`kb/design/extension-look.md`). A screen reader reads the whole line either way.
- **The AI app** as the AI access card lists it: its name, then its verified host; the
  name the library gives the call, else the one the relay's list of connected apps
  gives its grant.
- **The panel:** a `<details>` "Recent calls (<count>)" at the foot of the AI access
  card, closed by default, an `<ol>` newest first, times as the user's locale writes
  them (hours, minutes, seconds), an empty line ("No AI app has called a tool since the
  extension started."), no live region. The state carries only the count; the panel asks
  for the list when the section opens (`{ type: "calls", open }`) and gets each change
  while it is open (`call` messages), so the repeated state never carries the entries.
  One row per call, by its id, updated in place (a new one in at the top, the 101st
  out), the changes of an animation frame drawn together: the other rows' nodes stay,
  so an unfolded line stays unfolded and the focus stays where the user left it. The
  glow's `calling` flag stays as it was.
- **Rejected:** the list in every state (up to 100 entries on each state change);
  `chrome.storage.session` (survives a worker restart, but is storage, and would want a
  line in the policy); the results (other people's data, and large).

## DEC-227: `registerTool` is the WebMCP draft's where it costs nothing (owner)

2026-11-25. The owner asked whether the library should keep its own way of offering
tools or become a WebMCP polyfill. The answer was to keep `TabMcp.registerTool` (a
polyfill would put every relay tool into WebMCP, where the library asks no caller,
DEC-215; Chrome's `getTools()`/`executeTool()` drop `outputSchema` and turn results
into strings; and three parties already compete for `document.modelContext`), and
instead to remove the differences from the draft that cost nothing. The owner: "Do that.
Maybe also adapt the naming etc. Don't be backwards compatible."

Against the draft of 24 November 2026 (`registerTool` steps, WebIDL of
`ModelContextTool` and `ModelContextRegisterToolOptions`):

- **Names:** the types are `ModelContextTool`, `ModelContextRegisterToolOptions` and
  `ToolExecuteCallbackOptions` (`ToolAnnotations` already was); the event `toolschange`
  is `toolchange`, as the draft's. No aliases (no backwards compatibility).
- **Errors and order:** WebIDL's conversion first (`TypeError`: no object, no `name`,
  `description` or `execute`, a schema or `annotations` no object, a `signal` no
  `AbortSignal`, `exposedTo` or `callers` no list; `null` options are none), then a
  duplicate, a bad name, an empty description (each an `InvalidStateError`), the
  schemas (with the validator's check once `connect()` loaded it), a duplicate again (a
  schema's `toJSON` may have registered one), an aborted signal, then `exposedTo`
  (`SecurityError`).
- **Conversions:** `name`, `title`, `description` become strings as WebIDL makes them
  (a `Symbol` is a `TypeError`); only the empty description is refused, not one of
  spaces; `annotations: null` is no hints.
- **`exposedTo`:** each entry must parse as a URL whose origin is potentially
  trustworthy: `https:` or `wss:`, or a host `127.x.x.x`, `[::1]`, `localhost` or
  `*.localhost`, each with a trailing dot too (opaque origins, `file:` among them, are
  refused, as the draft's "is origin potentially trustworthy?" refuses them; a
  `blob:https://…` URL has the origin inside it). The registry keeps the origins and
  the mirror passes them on, so its warning about a tool that asks compares origins
  directly.
- **Kept, because they cost something:** `"type": "object"` schemas (MCP), refusing a
  hint that is not a boolean (WebIDL would make `readOnlyHint: "false"` true and a tool
  that asks would run unasked, CC 2), checking the arguments, `client` and MCP results in
  `execute`, `callers`, a promise that settles at once, `mcp.tools` rather than an async
  `getTools()`, and `toolcall`/`toolcallend` rather than `toolactivated`/`toolcancel`
  (they fire before the question, for every caller, with the caller and the outcome:
  the draft's names would promise its meaning).
- **Kept although it is old:** the refusal of `webmcp` in `registerTool`'s options
  (the option of 0.15, DEC-165). It is a safety check, not compatibility: ignored, a
  `webmcp: false` would put the tool into WebMCP, where the library asks no caller
  (review of PR 249).
- **Not converted:** a `title` with lone surrogates is kept as it is (the draft's
  `USVString` would replace them); a title is shown, and JSON carries it either way.
- **Size:** the checks cost about 280 bytes gzipped: the core's limit is 6.5 KB (was
  6.25 KB), the React closure's 13.75 KB (was 13.5 KB).
- **Not here:** the tab-mcp browser extension's own `document.modelContext` (Firefox,
  Chrome without WebMCP) copies Chrome 156, not the draft; moving it to the draft is its
  own change.

## DEC-228: after a switch to another tab the panel's switches wait unseen (owner)

2026-11-25. The owner asked why the "Always allow" switches took about a second to show
"on" again after switching back to a tab. The wait after the layout moved (ES 5, review
of 2026-11-13) started whenever the tool list changed, so also when the panel moved to
another tab; for 750 ms the switches were flat and grey (DEC-160), which reads as off.

- The wait stays: a page can time a switch too. A tab it opened by script closes itself
  when it likes and Chrome brings its opener to the front; `window.open` under a click's
  activation opens a tab later; and the page in the new tab can hold back the first
  read of its tools (its `page-info` and `getTools()` answers run on its main thread,
  up to 5 s). A first version of this change let the list that came with a switch take
  clicks at once (within a second of the panel seeing the tab) and its review showed
  each of these paths; the premise "a page cannot switch the active tab" was wrong.
- The worker sends Chrome's tab id with the tab (`TabView.tabId`). The first list of a
  tab whose tools were read (`origin` given) since it came to the front, opening the
  panel included, waits as the panel does after the questions' dialog closed
  (`quietUntil`): a click does nothing for 750 ms, and nothing looks disabled, so each
  switch shows at once whether its tool is allowed.
- A later change of the same tab's tools (`toolchange`, a navigation, a reload) waits in
  the disabled look as before (DEC-160: flat, no opacity), so a click that did nothing
  there is explained.
- **Added 2026-12-22 (owner: "the toggles go off and on again").** The user's own click on
  a tool's "Details" moves the rows under it: the tools' switches and the controls under
  the list wait unseen too (`rowsQuietUntil`), and only that tool's row is drawn. A
  description the page changes by itself still waits in the disabled look. A fold the user
  opens or closes is no move either: the places the panel compares are taken anew
  (`settlePositions`), else the next click greyed the switches for the unfolding.
  The rule for the tools' switches: moved within 1.5 s of the user's own click in the
  panel, they wait unseen; the disabled look is for a move the user did not make. Buttons
  ("Allow", "Sign out") always show their wait: one that looks ready and drops the click
  is worse.
- **Added 2026-12-22 (owner: "the content jumps").** "Always allow all tools on <host>"
  moves nothing: "Those it marks to confirm ask you first" is gone from level 1 (the
  tools fold's line says how many ask), and a row says "won't ask", as wide as "always
  asks", where DEC-245 had "runs without asking: Allow all is on".
  Every control of the panel was then clicked in nine states at 310 and 420 px. A click
  moves only what it opens, closes or takes away. So: an armed Disconnect or Remove says
  "Sure?", as wide as before (its second click missed the button, up to 31 px away); the
  sentence beside Pin keeps room for the one after it; Rename keeps the row's height; and
  "What you should know" is set once per panel, no longer opened and closed by a level.

## DEC-229: signed-in browsers form one group per account (owner)

2026-11-26, [iteration 53](/iterations/iteration-53-signed-in-browsers.md) (built: DEC-230
to DEC-233). The
owner runs eight copies of the extension (Chrome and Firefox, a personal and a work
profile each, under two macOS users) and pairs each with every AI app, again every 90
days. Decided in the conversation:

- The extension can sign in at the relay with Google, GitHub or Microsoft (personal and
  Entra ID work accounts); every browser signed in with the same account is one group,
  and an AI app that signs in on the pairing page gets one grant for the group. Chosen
  over linking codes between browsers: "a nicer design".
- Codes stay for people who do not want to sign in; such a browser is on its own.
- No linking of accounts across providers for now.
- Backwards compatible where it matters: older extensions keep working with the new
  relay, and existing addresses and grants stay. The new extension need not work with
  an older relay; the hosted relay is deployed first.
- One mode per group, "the tab in front" (default) or "a pinned tab"; the target changes
  on purpose (`use_tab`, "Work here"), never as a side effect of switching tabs or
  browsers. `list_tabs`, `use_tab` and an optional `tab` argument.
- The owner registers the OAuth apps at the three providers.

## DEC-230: Where a call goes in one browser: a pinned tab, or with nothing pinned the tab in front; list_tabs only names tabs the extension may read

2026-11-26, iteration 53, its first pull request: the extension alone, a browser without
sign-in (the owner decided a mode, `list_tabs`, `use_tab` and the `tab` argument in
DEC-229; the rest here follows from it). 2026-11-28, the owner, after trying the build:
the mode goes. "AI apps work in: a pinned tab" under Settings next to "Work here" in the
card was confusing (two names for one thing, and a mode that pinned by itself at the
next call); the panel speaks of pinning only, with one toggle.

- **No mode, a pin or none:** either a tab is pinned, and calls without `tab` go there
  wherever the user is, or nothing is pinned, and they go to the tab in front (exactly
  the behaviour before). Nothing pins by itself: no call and no `page_<name>` call pins
  a tab. The user pins with "Pin this tab" or "Pin this tab instead" in the panel and
  unpins with "Unpin"; an AI app pins with `use_tab` (DEC-229) and cannot unpin. A `page_<name>`
  tool offered from a tab that is not the pinned one does not run (another tab was
  pinned after it was offered).
- **A pinned tab that was closed** (or moved out of a normal window) fails every call
  without `tab` with that reason and the hint to call `list_tabs`; the pin stays until a
  tab is pinned again or the user unpins, so a second call does not land in the tab in
  front either. `webmcp_tools` without `tab` answers empty with that reason, as for any
  tab it cannot read.
- **The `tab` argument** (a string, an id from `list_tabs`; the browser's tab id in
  decimal now, `<member>:<tab>` for a group later) on `page_info`, `webmcp_tools`,
  `webmcp_call`, `navigate`, `go_back`, `go_forward` and `reload` always wins and never
  moves the pin. `webmcp_tools` and `webmcp_call` for a tab whose tools are not offered
  read that tab for the one call and keep the offered `page_<name>` tools those of the
  target. Every rule of a call holds for the tab it goes to: the questions, "Always
  allow" per site, the vouch and the claim, the navigation questions, the limits. A
  navigation checks after its question that the tab is still the call's (the target, or
  the one `tab` named), as it checked the tab in front before (DEC-121). `webmcp_tools`
  names its tab as `tab`, the string `list_tabs` gives and `tab` takes, not as a
  number `tabId` (found in the owner's testing, 2026-11-28).
- **What `list_tabs` gives (privacy):** only tabs of normal windows the extension may
  read, the rule of `page_info`: the browser shows the extension an address only for a
  tab it has host access to or the user clicked its icon on (no `tabs` permission), and
  of those only http(s) pages that are not the add-on store's (`mayList`, the one place
  of the rule). For each, the id, title, address (cut to 200 and 2048 characters, at
  most 100 tabs), whether it is in front and whether it is pinned; and a note: "Calls
  without a tab argument go to the pinned tab (pinned), wherever the user is." or
  "Nothing is pinned: calls without a tab argument go to the tab in front (inFront)."
  (no `mode` field). Of every other tab only the count, without title or address: an
  AI app learns no more about the user's other tabs than that they exist. With access
  to all sites `list_tabs` gives the titles and addresses of every http(s) tab; that is
  what access to all sites means, and the privacy policy says it.
- **A guessed id says nothing:** a `tab` argument or `use_tab` naming a tab that
  `list_tabs` would not list gets word for word the answer to an id of no open tab
  ("No tab 2 is open: it was closed, or the id is not one list_tabs gave. …"). Before,
  `page_info` with the id of a Firefox browser page answered "Firefox does not let
  extensions read this tab (a browser page)", which told an AI app that the tab exists
  and what it is, against the promise of `list_tabs` (found in the owner's testing,
  2026-11-28). A call without `tab` to the user's own tab in front keeps its specific
  message (why the extension may not read it, what to do).
- **Where it is kept:** behind a `TargetStore` that the relay's group record can
  replace later: the pin (a tab id, nothing of its page) in `chrome.storage.session`
  (`pinnedTab`), which the browser empties with every browser session (Chrome; Firefox
  from 115, the extension needs 140), so after a browser start nothing is pinned. The
  browser's tab ids start anew then, and an old pin could name another tab;
  `runtime.onStartup` would not do (it does not come when the extension was off at the
  start, and a call could come before it). Nothing of it is in IndexedDB. This takes
  the `storage` permission, which the extension did not have before (ext/review-fixes):
  only for `session`, at its default access level (no content script), and nothing is
  read from `local` or `sync`. A unit test holds it to `worker/targets.ts`. (Review of
  PR 255; the owner accepted the permission, 2026-11-26: Chrome and Firefox show no
  install warning for it, so updates stay silent.)
- **A named tab stays the call's:** `webmcp_call` with a `tab` argument looks its tool
  up again after the question in that tab (in the offered tools only while they are
  still that tab's), so another tab coming to the front or being pinned meanwhile does
  not stop it; without `tab` the call stays for the target, and a change stops it, as
  before (review of PR 255).
- **No reads for a pinned tab on a tab switch:** with a tab pinned, a tab switch, a
  window's focus or a load in the tab in front reads the pinned tab's tools no more
  (each read is a moment for Chromium issue 585631961, DEC-177); its own load and
  toolchange do. The panels show the pinned tab then, so they read no tools of the tab
  in front either, only its address and title for the line naming it (review of PR 255;
  the owner, 2026-11-28).
- **The question names the tab:** a question (a page tool's or a navigation's) for a
  tab that is not the tab in front says "In another tab: <its title>", with "(pinned)"
  for the pinned tab; its notification says "in another tab", and the short line for
  screen readers too. Two tabs of one site are so not taken for each other (review of
  PR 255).
- **The panel shows the tab AI apps work in** (the owner, 2026-11-28, after trying it:
  with Hobby Shop pinned and allbirds.ch in front, the card "Tab in front" listed
  allbirds.ch's 12 tools and their "Always allow" switches, while the line saying calls
  go to Hobby Shop sat far below; a user could allow a tool thinking it was for the tab
  the AI works in). The second card is the target's: the tab in front while nothing is
  pinned, the pinned tab while one is (the tab `Targets.forCall()` gives, whose tools the
  bridge already offers as `page_<name>`), with its title, host, badges, the notices
  (cannot read the tab, no WebMCP, no tools) and its tools and switches. Its heading is
  "AI apps work in" (the owner kept it over "connected", which the panel uses for an AI
  app's pairing), the pin toggle before the title. A pinned tab that was closed:
  "<title> (closed)" (the title the worker last showed; "The pinned tab (closed)" after
  the worker stopped), no tools, no badge. With a tab pinned and another in front, the
  card ends with "You are on <host, else title>." and, where `list_tabs` would list that
  tab, "Pin this tab instead". The waits of DEC-228 are keyed on the tab the card shows:
  unseen after it changed (a pin, an unpin, a tab switch with nothing pinned), the
  unavailable look after the same tab's list changed; a tab switch while a tab is
  pinned changes nothing in them.
- **The toggle** (owner, 2026-11-28 night, after trying it: "Pin" / "Pinned" beside the
  heading read as a state and sat apart from the tab it pins): an icon button before the
  card's title (a pin as inline SVG in the text's colour, crossed out while
  nothing is pinned, filled while the tab is: `data-pinned`; no `aria-pressed`, since a
  toggle's name must stay and "Unpin, pressed" says the opposite, review 2026-12-07),
  named for the action, not the state, as
  VS Code's and Chrome's extensions menu's pins are: "Pin this tab" or "Unpin", as its
  accessible name and its tooltip (`title`, the panel's one tooltip). No words on it;
  the line under the title says what the state means, "Follows the tab in front." or
  "Stays when you switch tabs.", so nothing is said in the tooltip alone and the state
  is never a colour alone. "Pin this tab" is unavailable (`aria-disabled`, the panel's unavailable
  look, no opacity, DEC-160) while the extension may not read the tab shown, whose
  reason the card already gives. What the toggle does is a line at the card's end
  (`role="status"`, so a screen reader hears a pin or an unpin). "Pin this tab" and "Pin
  this tab instead" pin only the tab the panel offers (the worker checks the id against its own
  view), and like the switches they take no click for 750 ms after they came, the tab
  they would pin changed or they moved (ES 5); not after the user's own click turned
  the toggle on the same tab, which would flicker. The panel's commands are
  `pin {tabId}`, `unpin` and `show-pinned`, checked as the others are. Settings has no
  such setting any more.
- **Which tab the notices mean** (owner, 2026-11-28 night): while the card shows a
  pinned tab that is not in front, its notices say "The pinned tab …" ("The pinned tab
  offers no WebMCP tools.", no WebMCP, WebMCP given late, built-in library), and where
  the extension may not read it: "Go to the pinned tab and click the tab-mcp icon there,
  …", since a click on the icon in the tab in front would not help; otherwise "This
  page …" as before. One function (`cardSubject`) decides it.
- **The title goes to the pinned tab** (owner, 2026-11-28 night): while a tab is pinned
  and another is in front, the card's title is a button styled as a link (the title is
  its text and its accessible name, "Go to the pinned tab" its description: a label
  over it hid the title from a screen reader and from voice control, review
  2026-12-07; once it goes, the focus it had goes to the pin). The panel sends `show-pinned`;
  the worker brings the tab pinned then to the front and focuses its window
  (`tabs.update`, `windows.update`, no permission, also in Firefox). Not a link while
  nothing is pinned, while the pinned tab is closed, or with the pin in another
  browser (DEC-233). No wait: it grants nothing.
- **Pages with the client library** are told `whileInFront: false`: an AI app can reach
  a tab that is not in front whether or not one is pinned (a `tab` argument), so "while
  this tab is in front" would no longer be true. The client library is unchanged (it
  reads the flag).
- **Not here:** sign-in and groups (the relay's part of iteration 53).

## DEC-231: a browser's sign-in and its group at the relay

2026-11-26, iteration 53, second pull request (the relay; DEC-229 decided the feature).
What the plan left open or did not say, decided here; the conservative choice where the
owner had not decided, marked (open) where the owner may want otherwise.

- **Settings.** `TAB_MCP_SIGN_IN_APPS` (app ids, for the extension
  `tab-mcp-extension,tab-mcp-extension-firefox`) and, per provider,
  `TAB_MCP_SIGN_IN_{GOOGLE,MICROSOFT,GITHUB}_CLIENT_ID` and `_CLIENT_SECRET`, both or
  neither. Apps without a provider, providers without an app, a client id without its
  secret, all stop the relay at start (as every wrong setting does). Per app, not per
  site: Firefox's extension origins cannot be listed (DEC-189). Identity binding's
  `TAB_MCP_OIDC_*` stay as they are; the hosted relay sets Google's client in both.
- **Who may sign in.** A session of a listed app, whose `hello` names `signin.v1` in the
  new `capabilities` list, from an extension origin: the redirect URL must be the
  extension's own sign-in page, exactly `<origin>/signin.html` (see "In a normal tab"
  below). Every other session gets
  today's protocol byte for byte, and the relay does not read its binding (owner,
  2026-11-26: older extensions must work as today). A capability name is versioned
  (`signin.v1`); an incompatible change gets a new name.
- **The flow.** `signin.start` → `signin.url`: the relay's own single-use URL
  (`/signin?flow=`, 10 minutes), which sets a cookie of its own per flow and redirects
  to the provider; the callback is `/authorize/callback`, a browser flow's `state`
  starts with `browser.<provider>.` (identity binding's states have no dot; PR 3's AI
  app sign-in will take another prefix). Callback: the cookie must match (else an error
  page, not the redirect: the browser that comes back may be a victim's), the session
  must still hold its address (else nothing is redeemed), then the code is redeemed and
  the account checked, but nothing is bound and nothing goes to the session. The browser
  goes to `redirectUrl?signin=<completion code>` (random, single use, 2 minutes, for
  that flow and session) or `redirectUrl?signin_error=<reason>` (`provider_error`,
  `unchecked`, `session_gone`).
- **Bound only when the extension completes it** (coordinator for the owner,
  2026-11-26; this replaces the open "confirmation page" item of the first version).
  The extension sends `signin.complete {code}` over its WebSocket; the relay binds only
  if the code belongs to a flow that same session started, is unused (any use spends
  it) and in time, then sends `signin.done` (display name, and for Microsoft `kind`).
  Else `signin.failed` `code_refused`. A user who finishes a stranger's link lands on
  the stranger's installation's page: with the same store's build installed their own
  extension's, which ignores a sign-in it did not start; otherwise (the other store's
  build, none, Firefox) a page that does not load. The
  stranger's session never gets the code, nothing is bound, and the display name never
  leaves the relay. The cookie check stays as well.
  The stranger gets nothing unless the user also hands over the code (the address
  they land on); then the stranger's session completes it within the 2 minutes and
  joins the group.
- **A page where the networks differ** (review of PR 257, coordinator's decision). The
  relay compares the network of the request that opens `/signin?flow=` with the
  session's (`networkKey`, as the limits use: an IPv4 address, an IPv6 /56). The same:
  straight to the provider. Different: a relay page (no script, the pages' CSP) that
  names the browser's label and the app, says "Only continue if you started this
  yourself in the tab-mcp panel of that browser." and warns never to paste or send the
  address one lands on afterwards to anyone. Continue is `POST /signin` with the page's
  single-use token, the flow's cookie and this origin (a link alone cannot pass it);
  Cancel ends the flow and goes to `redirectUrl?signin_error=cancelled`. The callback's
  network is logged too (`signin.checked` `network`); `signin.done` and `group` carry
  nothing more. Remaining risk, plainly: a user who continues past the page and sends
  the code lets the stranger in; on the same network (one office, one household) there
  is no page.
- **Providers.** Google and Microsoft share identity binding's ID token checks (`redeemIdToken`, factored out of
  `oidc.ts`); `prompt=select_account` everywhere, so a browser can choose another
  account. Google's issuer is accepted with or without `https://`, as Google documents.
  GitHub supports PKCE S256 for OAuth Apps (its docs, read 2026-11-26), so the flow uses
  it; `allow_signup=false`; the token is used for one `GET /user` and dropped (not
  revoked at GitHub).
- **The key.** SHA-256 over `tab-mcp sign-in`, the provider and the stable id, one per
  line: Google `iss` (the configured issuer) and `sub`, Microsoft `tid` and `oid` (both
  GUIDs; the issuer must be `…/{tid}/v2.0` with the token's `tid`), GitHub the numeric
  `id`. Not keyed, accepted (owner, 2026-11-26): the relay has no secret of its own, and
  no new required secret is added for this. Consequence, in the threat model (A16):
  whoever has a copy of the store can check it against GitHub's public user ids and so
  learn which public GitHub accounts signed in (not which browser: the address id is a
  hash too); Google's and Microsoft's ids are not public. An optional key setting can
  come later; changing the hash then ends every binding, which no backwards
  compatibility needs to save.
- **The group.** Every live binding with the same key; at most 16 (the plan's proposal,
  adopted), checked atomically in the store's `putBinding`, the 17th refused with
  `group_full`. Member ids are random (`m_…`), labels come from `signin.start` (default
  "Browser"), cleaned like AI app names. Any member renames or removes any member
  (`member.rename`, `member.remove`); removing oneself is signing out. A browser that
  signs in again with the same account keeps its member id and label and gets 90 days
  from then; with another account it moves to that group. The group's state (`group`:
  members with label, online, sign-in time; `self`; `expiresAt`; `maxMembers`) goes to
  every online member on every change, a member's connect and disconnect included. No
  mode, pin or tabs yet (PR 3 adds fields; tabs ignore unknown ones).
- **Lifetime.** 90 days from the sign-in, the plan's proposal adopted, for DEC-062's
  reason: it bounds a lost or forgotten browser to a quarter. Not a setting (a test hook
  shortens it). The relay's sweep tells an online member whose 90 days are over
  (`signin.ended` `expired`) and drops its binding. A signed-in session counts as used: it is not closed as unpaired after 10
  minutes (DEC-097), since its group needs it online.
- **The display name** is sent once, in `signin.done`, and neither stored nor logged; on
  a reconnect the extension shows what it kept. No e-mail address is ever stored.
- **Microsoft's kind** (owner's setup, plan commit d3668b1): one address can name a
  personal account (an alias on outlook.com) and a work account of an Entra tenant with
  that domain: two accounts (`tid`+`oid`), two groups, the same `preferred_username`.
  `signin.done` carries `kind`: `personal` when the token's `tid` is the consumer tenant
  `9188040d-6c67-4c5b-b112-36a304b66dad`, else `work` (work or school). Only there, like
  the name: the store keeps no kind, and the group state has none (the extension keeps
  it with the name).
- **Limits** (A8's style): starts per session 5, then one per 30 s; per network 20,
  then one per 30 s; one open flow per session (a new start replaces it), at most 3 not
  yet opened per network, and a flow nobody opened ends with its session (review of PR
  257: filling the 10 000 in all takes opening each link), 10 000 in all;
  views of the sign-in URL and its callback per network 60, then one a second (two per
  sign-in); 16 members; the session's control budget as for every message.
- **Store.** Optional binding methods on `TokenStore` (all five or none, conformance
  tests); a relay with sign-in refuses to start with a store without them rather than
  keeping bindings in memory. SQLite schema 7 adds a `bindings` table; `min_reader_version`
  stays 6, since an older relay leaves the table alone. The step to 4 (cutting used
  refresh tokens) now runs only for files before 4, so this step touches no token row.
- **Store failures.** A binding that cannot be read at `hello` leaves the session signed
  out until it connects again (logged); one that cannot be written fails the sign-in
  (`store_unavailable`); a sign-out, rename or removal that cannot be written is refused
  with `store_unavailable` and changes nothing.
- **Rename and remove check the store** (review of PR 257): each first reads the
  sender's own binding, which must still be the member the session holds (else the
  session is told `signin.ended` `removed` and the message gets `unknown_id`); and a
  session's binding is read again once it is connected, so a browser removed while its
  `hello` was answered is told so and is not counted online.

- **In a normal tab, not `launchWebAuthFlow`** (owner, 2026-11-29, after the first sign-ins
  on 0.14.0-rc.1): Chrome's `launchWebAuthFlow` window is a container of its own
  (Chromium issues 40081593, 41427764): the user's password manager extension does not
  run there, their sessions at Google, Microsoft and GitHub do not count, and it has no
  address bar; Firefox's first loads the URL in a request of its own, which spent the
  single-use link. The extension now opens the relay's URL in a normal tab, and the
  relay sends the tab back to the extension's own page, exactly `<origin>/signin.html`
  (also stricter on Firefox: the installation's own, no longer any extension's). The
  page is web-accessible, so a web page can open it with a code: the extension accepts
  one only while a sign-in it started is open and only from the tab it opened for it,
  takes it out of the address bar, and a code works only for its own session. Its cost
  (review of PR 263): a web-accessible page at a store build's fixed id lets websites
  detect the extension; its `matches` are as narrow as the redirect allows. The
  interstitial's `form-action` names the extension's origin, so Cancel's redirect back
  is allowed. The extension needs no `identity` permission.

## DEC-232: AI apps connected to a group, and where their calls go

2026-11-26, iteration 53, third pull request (the relay; DEC-229 decided the feature,
DEC-230 the extension's tab ids, DEC-231 the groups). What the plan left open or did not
say, decided here; the conservative choice where the owner had not decided, marked
(open) where the owner may want otherwise.

- **Pairing by sign-in.** The pairing page of an app in `TAB_MCP_SIGN_IN_APPS` (the
  plan's proposal: only the extension's app ids) offers one "Sign in with …" button per
  provider beside the code field; providers whose discovery fails are left out of the
  page. The flow's `state` starts with `account.<provider>.`; it shares the callback,
  the visit cookie, the CSRF token and the guess limit (charged, given back when it
  pairs) with identity binding's sign-in. It pairs when the group has at least one live
  binding, online or not (proposed in the brief, adopted): the page says so beside the
  buttons ("also those that are not open now"); without one it says how to sign in a
  browser first (403). A code still pairs with one browser.
- **The grant.** The token record gets `group` (the binding's group key) and the address
  id `group:<key>`, which no page can have (base32 has no colon). So `listGrants`,
  `revoke`, tombstones, reuse detection and `/revoke` need nothing new, and a store that
  drops `group` fails closed (no page at that address). SQLite schema 8: `tokens.group_key`.
  `min_reader_version` stays 6 (coordinator for the owner,
  2026-11-26, review of PR 258; the first version raised it to 8): an older relay reading
  a group token sees the address id `group:<key>`, which no page has, and answers "not
  open"; a group grant it refreshes loses its group and then reaches no browser, also
  after the upgrade again. So a rollback works without the backup; group grants just stop
  until their AI apps sign in again.
- **Only the extension's own tools' `tab`** (review of PR 258). The relay reads and
  rewrites the `tab` argument only of `page_info`, `webmcp_tools`, `webmcp_call`,
  `navigate`, `go_back`, `go_forward`, `reload` and `use_tab`; any other tool's arguments,
  a `page_<name>` tool's (the web page's own schema) above all, pass unread and the call
  goes by the pin and focus rules.
- **Text, not a parsed copy** (review of PR 258). The `tab` value is spliced into the
  request text where it stands; the answered-by item and the `_meta` key are inserted
  into the response text before the closing brackets. No body passes through
  JSON.parse and JSON.stringify, which would round integers above 2^53 and turn 1e400
  into null. A body of an unexpected shape passes unchanged.
- **A grant listing that fails** (review of PR 258) does not hold back the `group`
  message: it goes with the grants of the last announcement, or none; only a failed
  `listBindings` suppresses it.
- **Microsoft's admin approval** (coordinator, for the extension's PR 4). A Microsoft
  refusal whose `error_description` (on the callback or from the token endpoint) or
  `error_codes` names AADSTS65001, AADSTS90094 or AADSTS90095 is a reason of its own:
  a browser's sign-in redirects with `signin_error=admin_approval` (else
  `provider_error` or `unchecked`, as before), and the pairing page says "This
  account's organisation requires an administrator to approve tab-mcp relay first."
  (403). Only the codes are read; the provider's text is never sent on or logged.
- **Where a call goes.** `tab` `<member>:<tab>` first (the member taken off, also in an
  `mcp-param-tab` header); else the pin's member; else the member whose window had the
  focus last, else the one that came online last, and the result says so. Nothing pins
  by itself. Tool name, `tab` and the result are all the relay reads.
- **Who holds the pin** (the brief's preference). The relay tells the members the pin in
  `group` (`pin: {member, tab}`) and does not add `tab` to calls: the pinned member sends
  calls without `tab`, `page_<name>` tools included, to its pinned tab, and answers a
  closed pinned tab itself.
- **`use_tab`** with `<member>:<tab>` pins for the group only once the member's result is
  no error (the extension pins only a tab it may read), replacing a pin in another
  member.
- **Pinned or not, no mode** (owner, 2026-11-28, after trying PR 255: the mode "the
  tab in front" / "a pinned tab" next to "Work here" was confusing). The first version
  had a group mode `front`/`pinned` kept in the store (`getGroupMode`/`setGroupMode`, a
  `groups` table) and a `group.mode` message; they are gone, unreleased. A tab is
  pinned, in one browser of the group, or nothing is and calls go to the tab in front of
  the browser used last. `group.pin {tab}` pins a tab of the sending member (the panel's
  "Pin" and "Pin this tab instead"), `group.unpin` (a message of its own rather than a
  `group.pin` without a tab, so each message has one meaning) unpins for the whole
  group, from any member. One pin per group stays (owner, 2026-11-28): one default for
  calls without `tab`; working in a particular browser is per conversation, the AI app
  passing a `tab` id from `list_tabs` with every call, which the joined list's note
  says. The pin is in memory only (the brief: "in memory is fine for the pin"): after
  a restart nothing is pinned and calls go to the tab in front; nothing of it is in the
  token store, so the store's binding methods stay DEC-231's five.
- **No silent fallback.** A `tab` or pin naming an offline member fails with the reason
  and the `list_tabs` hint after the usual wait for that member (`TAB_MCP_PAGE_WAIT_S`);
  a pin to a member removed from the group fails too (the pin is kept, not dropped:
  dropping it would move calls without anyone choosing it). Only a call with nothing
  pinned falls back.
- **Who answered.** A last text in a tool result's `content`, "Answered by the browser
  “<label>” (its tabs are <member>:<id> in list_tabs).", plus `_meta
  ["ch.ractive.tab-mcp/answeredBy"]` on every result (`tools/list` and `server/discover`
  get only `_meta`: they have no content the model reads). `structuredContent` stays the
  member's, so an output schema holds. JSON-RPC errors pass unchanged. In a stream only
  the response's event is rewritten.
- **`list_tabs`.** Fanned out to every online member with the AI app's grant, 15 s each
  (below the keep-alive interval), joined as `{tabs, browsers, more?, note}` with
  every member listed (offline, busy, no answer: `error`); the members' own `pinned`
  flags are replaced by the relay's pin, their `inFront` kept per browser; 100 tabs per
  member, 256 KiB of tabs in all. Fan-out is bounded by the group's 16 members.
- **`focus`.** No fields, only from a signed-in member, ignored while a tab is pinned; stamped
  with a strictly increasing relay clock. Not counted against the control budget (a
  user switching windows fast must not get 4008): a budget of its own, 20, then two a
  second, dropped past it. `group.focus` names the member calls go to now, the fallback
  included, and is announced when it changes.
- **The group's grants** ride in `group.grants` (as `session.grants`); there is no
  `grant.added`/`grant.removed` for them. `group.grant.revoke` (a new message rather
  than a second meaning for `grant.revoke`) revokes for the whole group and ends the
  requests in flight on every member. Signing out or removing members leaves the group's
  grants: the group lives while one browser is signed in.
- **Protocol gating.** No new capability name: every new field and message is for
  `signin.v1` sessions only, and the extension of this iteration may require this relay
  (owner, 2026-11-26). Page grants, also of signed-in browsers, pass byte for byte.
- **Second review of PR 258 and PR 259** (2026-11-28). A revoked group grant ends its
  requests on every session that has one, also on a browser that left the group since
  (signed out, removed, expired), whose listen stream would otherwise run on. `list_tabs`
  skips a member whose message limit its body exceeds, listed with "The request is too
  large for it.". The event stream splitter scans only what is new in each piece. The
  expiry sweep of group grants goes on past a group whose grants cannot be listed,
  skips grants no longer the group's after its read, and reports each once. A member
  that left the group is no longer the browser used last. A `hello` with `revokeAll`
  ("Disconnect all apps", after which the page replaces its secret) deletes the
  address's binding, and its group hears of it: else the group kept a member that never
  came back, for up to 90 days, one of its 16 places. `session.signIn.unknown` says the
  relay could not read the binding (a store failure): without `member` and `unknown`,
  the browser is not signed in, and the extension forgets a kept sign-in (DEC-233).
- **Known limits** (open). A listen stream stays on the member it was opened on; when
  the target moves to another member the AI app's tool list is stale until it lists
  again (no `notifications/tools/list_changed` from the relay). Labels come from the
  last announcement; a member that just joined may be named "Browser" for one call.
  At most 64 requests per group wait for a member.

## DEC-233: the extension signed in at the relay, and its group

2026-11-26, iteration 53, fourth pull request (the extension; the relay's side is DEC-231
and DEC-232, the extension's pin DEC-230). What the plan and the relay's
protocol left to the extension, decided here; the conservative choice where the owner
had not decided, marked (open) where the owner may want otherwise.

- **The client library carries it** (`relayMessages`): `capabilities` go into `hello`,
  and `receive(message, send)` gets each session's `session` message as it came, then
  every message of a type the library does not know, with a `send` for that session
  (`false` once it is over, a `TypeError` for one of the library's own types). The
  checks and the sending live in the lazy connection chunk; the core keeps the option
  and passes it on, 21 bytes gzipped, which took it past its 6.5 KB budget: now 6.75 KB
  (open: the owner may prefer to keep 6.5 and golf elsewhere). Pages have no use for it.
- **Pinned or not, one pin per group** (owner, 2026-11-28, after trying PR 255; the first
  version had the group's mode "the tab in front" / "a pinned tab", `group.mode`, "Work
  here" and a first call that pinned): a tab of one browser of the group is pinned, or
  nothing is and calls go to the tab in front of the browser used last. One pin for the
  group, a default for calls without `tab`; working in a particular browser is per
  conversation, the AI app passing a `tab` id from `list_tabs` with every call.
- **When the group's pin is where calls go**: while the session says this browser is
  signed in (`session.signIn.member`, or after `signin.done`); while not connected, when
  a sign-in is kept. The browser's own pin (DEC-230) is left as it was and is back after
  a sign-out. A pin or unpin while not connected is refused with "Turn on AI access to pin
  or unpin: …": the pin is the same in every browser of the group, and only the relay can
  change it. A call waits up to 2 s for the session's first `group` before it reads the
  pin.
- **Saved at once, confirmed by the relay**: "Pin this tab", "Pin this tab instead" and
  `use_tab` send `group.pin`, "Unpin" sends `group.unpin` (also for a pin in another browser: it
  unpins for the whole group), and the local record changes with them, so the next call
  goes where this one pinned; the relay's `group` that follows confirms it, or puts what
  it holds in its place.
- **A pin in another browser fails closed**: a call without `tab` that still reaches this
  browser runs nothing ("The pinned tab is in another of the user's browsers; nothing was
  done in a tab of this one." and the `list_tabs` hint), a `page_<name>` call does not
  run. Calls with `tab` run as before. `list_tabs` here says calls go to a tab pinned in
  another browser.
- **The card while the pin is in another browser** (owner-approved, 2026-11-28): headed
  "AI apps work in"; "A tab in <label>" ("A tab in Chrome · work") in place of the
  pinned tab's title, the pin button before it filled and pressed ("Unpin" unpins for
  the whole group), no link to the tab (DEC-230's title link is for a tab of this
  browser), and no notices about the tab (no tools are shown). There is no title (coordinator, 2026-11-28, no
  protocol change): the relay names the pinned tab by its id only, and by DEC-232 it
  carries no titles or addresses of tabs in its group messages, so none of another
  browser's tab reaches this one; carrying them would make the relay learn and keep the
  titles of pinned tabs. No tools, switches,
  badges or access buttons (only the browser that holds the tab shows them); then "You
  are on <host>." with "Pin this tab instead" where the tab may be pinned, which moves
  the group's pin here. Otherwise, signed in, the line under the card's title names the
  browser (owner's review of the panel, 2026-11-29; the first version had a line of its
  own, "This browser"): nothing pinned, "Follows the tab in front, in this browser." or,
  another browser used last, "Follows the tab in front, in <label>." (open: the card
  still shows this browser's tab in front then); pinned in this browser, "Stays when
  you switch tabs, in this browser."; and the card's note adds "The pin is the same in
  all your browsers."
- **Focus**: only while nothing is pinned: on `windows.onFocusChanged` with a window
  (not `WINDOW_ID_NONE`), once per session after the first `group` if a window of this
  browser has the focus, and when the pin goes (from this panel's "Unpin" or another
  browser's) if one has it then (the brief named only the first two). Never while a tab
  is pinned.
- **A browser that joined**: announced with a notice in the panel (OK dismisses it) and a
  notification, against the member ids the extension saw last, which it keeps in
  IndexedDB so that one that joined while this browser was off is announced at the next
  connect. The members there at this browser's own sign-in are not news; one that left
  and signs in again is announced again. The notice is kept in IndexedDB before the
  member ids it names, until OK, so that a worker that stops in between still shows it;
  a worker's start clears the notifications of questions, not this one. A click on it
  opens the panel in the window that had the focus last (the worker keeps that window's
  id from the focus events, so the call needs no `await` and keeps the click's gesture;
  second review of PR 259; the first version only closed it).
- **Microsoft's administrator's approval**: the relay sends
  `signin_error=admin_approval` for it (PR 258, commit 54bbb8c; before, only
  `provider_error`). The extension says "Your organisation's administrator has to approve
  tab-mcp relay first." for `signin_error=admin_approval` or an `AADSTS65001`,
  `AADSTS90094` or `AADSTS90095` anywhere in the query the sign-in page came back with; for a
  Microsoft `provider_error` without either it adds that this may be the reason.
- **What it says** is its own text for every reason of `signin.failed` and of the
  redirect, never the relay's or the provider's code. "Signed in as <name> with
  <provider>", for Microsoft with "(personal account)" or "(work or school account)"
  (open: the brief had "Signed in as <name>" alone; the provider tells a GitHub login
  from an address).
- **Where it is in the panel** (owner, 2026-11-29; the first version had a card "Your
  browsers" below "AI apps work in" with the buttons in it): signing in and the code
  answer one question, how the AI app gets in, so where the relay offers sign-in,
  "Connect your AI app" has the two ways under a heading each, after the address:
  "All your browsers" ("Sign in here, then sign in with the same account on your AI
  app's sign-in page.", the buttons, the line while it runs, its problem; signed in,
  "Signed in with <provider> as <name>. On your AI app's sign-in page, choose
  <provider>." in their place), then "Only this browser" ("Type this code on your AI
  app's sign-in page:", the code, the fill-in switch). Changed the same day (owner, 2026-11-29: "Either
  you want to log in or you want to connect manually, but this is now a complete mix
  and match"): the ways are kept apart. Signed out, the sign-in is a box of its own,
  "Sign in for all your browsers" ("Optional. Sign in with the same account in each of your browsers. Your AI
  app then connects once and works in all of them, without a code.", the buttons, the line
  while it runs, its problem), before "Connect your AI app", which shows the code as
  without sign-in; the box shows only with "Connect your AI app". Signed in, the box
  is gone and "Connect your AI app" shows "On your AI app's sign-in page, choose
  <provider> and sign in as <name>." in place of the code, and a link "Connect an AI
  app to only this browser" brings the code back, both then under the two headings,
  until "Connect your AI app" closes; without the link, an AI app for one browser
  alone would need a sign-out first. Signed in, "Disconnect all apps" reads
  "Disconnect all apps and sign out" (owner: "I pressed disconnect all AI apps, and
  then I was also signed out"): it replaces the browser's secret, which is the only
  way to cut the group's AI apps off from this browser alone. Without sign-in at the relay it is
  as before, without the headings. "Your browsers" keeps the rest (who is signed in,
  the members, the join notice, the group's AI apps, Sign out), shows only signed in or
  with a notice, and is the card right under "AI access", above "AI apps work in"; its
  intro went. With an AI app connected by code and "Connect your AI app" closed, the
  sign-in is behind "+ Connect another AI app", which opens it: no line of its own, as
  connecting the browsers is connecting an AI app once more (coordinator's call; open:
  the owner may want it more visible).
- **The panel after the owner's review of its pictures** (2026-11-29,
  `scripts/panel-gallery.ts`):
  - "Connect your AI app": the address right after "Add this address to your AI app:",
    the note on using the AI app outside this profile after "How do I add it?"; a
    line with nothing to say takes no space (what a Copy said, the host, badges and
    access line of a tab in another browser; a live region is kept out of the flow
    instead of hidden). What a Copy did is said by its button ("Copied", in the
    width it keeps) and, for screen readers, by a status line that takes no room: a
    line that came and went moved what was under the pointer. Changed the same day
    (owner, 2026-11-29: "Instead of the 'Copy' links (why not buttons?), use buttons
    with just the copy icon in it and a tooltip"): every Copy is a bordered button
    with the copy icon alone, as the pin; its name and its tooltip say what it copies
    ("Copy address", "Copy code", "Copy Codex command"), and copied, a check takes
    the icon's place in the same square while the name says "Copied …". The two headings
    have a rule above each, in small capitals, a level below "Connect your AI app".
    The provider buttons are one row of equal buttons named by the provider alone
    ("Google"; their accessible name "Sign in with Google"), wrapping where three do
    not fit. Signed in, the line in their place is the instruction "On your AI app's
    sign-in page, choose <provider> and sign in as <name>." (Microsoft with the
    account's kind); "Signed in as …" is said only in "Your browsers".
  - One list of the AI apps that reach this browser: the group's AI apps are in the
    AI access card's list, after this browser's, each with "· all your browsers";
    their Disconnect ends it for all the browsers and asks "Disconnect from all? Click
    again". They count as connected for the state line ("Connected · Claude,
    ChatGPT"), the first look and "+ Connect another AI app". "Your browsers" holds who
    is signed in, the notices, the members, their note and Sign out.
  - Every row of AI apps and members alike: the dot and the name, under them the
    host (with "· all your browsers") or the state small ("this browser · online", "online", "not online"), the buttons at the
    end, under the name where both do not fit; rows of AI apps and tools wrap the same
    way instead of cutting names into letters.
  - "Unpin" dropped a click while it looked ready (the owner saw it once; the
    browser test, once in about nine runs): the tool list of a tab that came to the
    card (use_tab pinned it) starts the tools' switches' unseen wait (DEC-228), which
    held every click that checked the dialog's quiet, the pin's too, while the pin
    shows no wait for it. That wait now holds only the tools' switches; the dialog's
    quiet still holds them all.
  - Review of the panel's changes (2026-11-29): "Disconnect all apps" asks first
    whenever it disconnects something: an AI app of this browser's, or, signed in
    (also with no AI app at all), this browser's place in the group, which it leaves
    with the old secret; the note says so ("This signs this browser out of the group
    of your browsers: …"). With "Your browsers" above "AI apps work in", its changes
    of height (a browser joined, a notice, a rename) move the tools' switches: they
    wait when their list moved with the same tab shown, looked at after every state
    and after the panel's own changes (an armed button, a rename, "+ Connect another
    AI app"), as the pin and "Pin this tab instead" do for their places (looked at
    then too). "Sign out" acts on one click and sits under the members: it waits
    after it came or moved (since 2026-12-25, owner: it is a button in this browser's
    row, asked first as Remove, and waits no more). The two-click buttons (Remove, Disconnect) keep their
    armed state by browser or app, not by row: a row that takes an armed one's place
    is not armed. A sign-in's problem that cannot be shown by the buttons (not
    connected, or "Connect your AI app" closed) shows in "Your browsers", which shows
    for it; the worker says it while not connected too, and forgets it at the next
    connection.
  - "AI apps work in": the browser is said in the line under the title (above); the
    note at the card's end says only what that line does not: nothing pinned, "Pin it
    with the icon before the title to keep AI apps in this tab."; pinned, "Until you
    unpin it or pin another tab. An AI app can pin a tab too."; pinned in another
    browser, "Until you unpin it or pin another tab. Unpin unpins it in all your
    browsers."
  - The narrowest widths, from the browsers' sources and measured: Chrome's and Edge's
    side panel are never narrower than 360 px (Chromium's
    `SidePanelEntry::kSidePanelDefaultContentWidth`, the minimum in `side_panel.cc`;
    Edge's own figure not found, its PWA sidebar's is 376); Firefox's sidebar shows
    the extension in 194 px at its narrowest (Firefox 160, the new sidebar, `min-width:
    var(--size-layout-small)`, 200 px) and in 162 px with the classic one (`min-width:
    14em` at 12 px, `sidebar.revamp` off and older versions). Below 240 px the cards
    have less space at their edges; at 162 px only an address that has no place to
    break (an e-mail address) breaks inside, and the relay's field takes a row of its
    own, Save under it.
- **The label**: "<browser> on <system>" (Chrome, Edge by its user agent's `Edg/`, the
  rest of Chromium as Chrome, Firefox; `runtime.getPlatformInfo().os`), sent with
  `signin.start`. Rename in the row (a field, Save, Cancel), any member. Remove only
  for the others (this browser's own is Sign out), asked first ("Remove? Click again",
  no double click), as the group's Disconnect is.
- **A new session drops the setting loaded before it** whenever it names this
  browser's member, and so does a lost connection while a sign-in is kept: the next call
  waits for the session's `group` (up to 2 s) instead of going by what an earlier worker
  or session knew (after a restart, nothing pinned); a `group` that moves the target
  drops it before anything is written (review of PR 259). One `signin.url` is taken per
  start; a malformed one or another provider's ends the sign-in with a reason. No `focus`
  is sent while the group's focus is this browser already.
- **The sign-in buttons wait** 750 ms after they came or moved, in the disabled look,
  and ignore a click in the quiet after the questions' dialog (ES 5, DEC-228): a sign-in
  lets the group's AI apps reach this browser. The sign-in's tab opens only an address
  of the relay's own origin; another `signin.url` is refused and said so.
- **The sign-in runs in a normal tab** (owner, 2026-11-29; the first version used
  `identity.launchWebAuthFlow`): that window is a container of its own in Chrome, where
  the user's password manager does not run, their sessions at Google, Microsoft or
  GitHub do not count and there is no address bar, and Firefox's loads the address
  first in a hidden request, which spent the relay's single-use link. Now `signin.start`
  names `runtime.getURL("signin.html")` as `redirectUrl` (`chrome-extension://<id>/signin.html`,
  `moz-extension://<uuid>/signin.html`; the relay takes only `<session origin>/signin.html`),
  and the relay's URL opens in a new tab in front, in the window of the panel the user
  clicked in. The relay ends the sign-in there with `?signin=` or `?signin_error=`. The
  page takes the query out of its address at once (`history.replaceState`: out of the
  address bar and the tab's back and forward entry, not necessarily out of the browser's
  own history, review of PR 259; the code works once, only for this session, is used
  within seconds and expires after 2 minutes) and hands it
  to the worker, which takes it only while a sign-in it started waits for its tab, only
  from that tab (`sender.tab.id`) and only from the extension's own `signin.html` in the
  top frame; once. Any other page (a web page can open it, with a code of its own) says
  "There is no sign-in to finish here. Start it in the tab-mcp panel." and changes
  nothing. With a code, the page shows "Finishing the sign-in…" until the relay answers:
  "Signed in. You can close this tab.", then the worker closes the tab and brings the
  tab and window the sign-in started from to the front; refused, the reason in the
  panel's words, in the page and the panel, and the tab stays open. Closed before the
  relay answered (also after the page handed over the code), the sign-in ends as "The
  sign-in tab was closed before the sign-in finished."; a `signin.done` that still
  comes signs in. A code the relay would refuse (not 1 to 128 characters of base64url;
  the relay's are 32) is not sent and ends the sign-in as an error does: the relay
  answers a malformed one with an `error` without `for`, and the sign-in would wait for
  nothing. Without an answer to the code in 30 s the sign-in ends with "The relay did
  not answer the sign-in. Sign in again." (review of PR 259). A new sign-in while one
  waits closes the old one's tab (the relay ends its link at the new `signin.start`)
  rather than reusing it: the old tab may be on the provider's page with a half-filled
  form, and a new tab gives the new tab id one check. A lost connection leaves the tab
  open; the panel says "The connection to the relay was lost during the sign-in. Sign
  in again.", and so does the tab's page, now if it waits, or once when it comes (the
  worker keeps that tab's id in memory; review of PR 259).
  `signin.html` is the extension's only web-accessible resource, at its static address
  (no `use_dynamic_url`), for `https://*/*` and the loopback hosts a relay may use over
  plain http (`http://localhost/*`, `http://127.0.0.1/*`, `http://[::1]/*`); no other
  http site, no `file:` page (review of PR 263, 2026-11-29: narrowed from `<all_urls>`).
  Tried in Chrome for Testing 156 and Firefox 160 with the chains of a sign-in (the
  provider's page navigating or posting, then the relay's 302; the relay's Cancel form
  posting, then its 303; a chain of 302s from the tab's first load): Chrome checks the
  navigation's initiator against `matches` (with none, the address that redirects),
  Firefox the initiator and the address that redirects. Only the relay's origin in
  `matches` fails the provider's chain in both (Chrome's error page, Firefox's
  about:blank); only the provider's fails the relay's Cancel in both, and everything in
  Firefox. A static list of the hosted relay and the three providers' sign-in origins
  would work for the hosted relay alone: not for a self-hosted or loopback relay (the
  user's setting), and, not tried, perhaps not behind a company's own sign-in that posts
  back to the provider. So any https site can still tell the Chrome build is installed
  by loading the page (its id is the store's); Firefox's address has the installation's
  random UUID. Only `use_dynamic_url` would end that, which needs a relay that takes a
  redirect address other than its session's origin (open).
- **What is kept**: the provider, the name and the kind in IndexedDB, forgotten at
  sign-out, at `signin.ended`, at a session of a relay that offers no sign-in, and when
  the relay changes. A session that offers sign-in but names no member for this browser
  forgets them and says "This browser is no longer signed in: another of your browsers
  removed it, or 90 days passed. …": the relay sends no `signin.ended` to a browser that
  was off when it was removed or expired (second review of PR 259). Only with
  `signIn.unknown` (the relay could not read the binding, a store failure) are they
  kept, unused and not shown, until the next session says otherwise. "Disconnect all
  apps" forgets them here, without a notice (also when only connecting with the new
  secret failed; kept when the old secret could not be taken back), and the relay ends
  the old address's binding at the `hello` that takes it back (DEC-232): its new secret
  is a new browser, and the old one would stay a member that never comes back. The
  first version sent `signin.out` first, which did nothing while not connected and was
  cut off by the take-back's close while connected.
- **The group's AI apps count as connected**: for the state line and the icon ("on"),
  the names pages with the tab-mcp library are told (they reach those pages too), the
  names in "Recent calls", and in the panel the first look and "+ Connect another AI
  app" (they are listed with this browser's AI apps).
- **Permissions and stores**: no new permission: tabs are opened and closed without the
  `tabs` permission, and `identity` (the first version's, for `launchWebAuthFlow`) is
  gone; `signin.html` is web accessible. The Chrome Web Store's data usage declares personally identifiable
  and authentication information for the sign-in (the name the extension keeps, the
  one-time code), conservatively (open: the owner decides the boxes; the developer keeps
  neither). The ractive.ch privacy page and the store texts follow PRIVACY.md.
- **No end-to-end test in the repository yet**: the browser tests run the workspace's
  relay, which has no sign-in until PR 257 and 258 are merged. A manual run of the
  extension's worker against the relay of `relay/group-grants` with its fake providers
  (real WebSockets and HTTP, the flow followed with a cookie jar) passed: the three
  providers offered, two browsers signed in with one GitHub account in one group, the
  second announced in the first, the mode set in one shown in the other (before the
  pin-or-not change, which the unit tests cover), a rename, a
  removal, a sign-out. The unit tests cover the rest; a browser test follows once the
  relay is on main.

## DEC-234: "This page offers no WebMCP tools" is a framed note (owner)

2026-11-26. The owner asked for the hint to be more prominent. It was one muted 12 px
line under the tab's badges, the same as the lines around it, and was easy to miss on a
page that can be read but offers nothing.

- `#no-tools` is now a note (`.tab-note`): a `--wash` fill with a 1 px `--edge` and the
  notice's radius, its first sentence in bold `--ink`, then "page_info and the
  navigation tools still work." muted and small. Every pair is in the contrast tables
  already (`--ink`, `--ink-2` and `--edge` on `--wash`).
- Not the warning notice of `#tab-access`: that one says the tab cannot be read and
  gives the way out. A page without tools is not a fault, and the warning colours stay
  for what needs doing.
- `#no-webmcp` and `#late-webmcp` stay muted lines: they are longer explanations and
  come with their own conditions.
- 2026-11-29: the owner found much of the panel hard to understand and asked for every
  user-facing text of the extension in simple language, short and concise. The panel's,
  the worker's and the sign-in page's texts were written again for someone who has never
  heard of MCP, relays or WebMCP; behaviour, layout and ids are as before. The note here
  reads "This page offers no tools." and "AI apps can still see its address and title,
  and navigate the tab."; the texts say "the tab-mcp server" where they said "the
  relay" (the Settings field keeps "Relay"), "Recent calls" is "Recent activity", the
  state with no AI app connected is "Ready · no AI app connected yet", and the note
  under the address says which tab AI apps work in and what to do when that is the AI
  app's own website. `#no-webmcp` no longer names Chrome's flag and origin trial (the
  README does), so it and the note under the address are the same in Firefox.
- 2026-11-30: the owner asked why the note under the address named the case of the AI
  app's own website to everyone. It is gone from "Connect your AI app"; the card "AI
  apps work in" says it where it applies: with nothing pinned and the tab in front on
  the host of a connected AI app (the app's verified host, "www." aside; no list of AI
  apps to keep), a `.tab-note` under the badges reads "This is your AI app's own
  website." and "Here it sees only its own chat. Go to the tab it should work in and
  click the pin next to its title.". The notes about a page without tools and the line
  at the card's end "To keep AI apps in this tab, click the pin …" are left out then
  (the second would say the opposite). No button in the note: "Pin this tab" would pin
  the AI app's own tab, and a list of the other tabs would be empty without access to
  all sites. Not shown where the extension may not see the tab's address, while a tab
  is pinned, or while another browser of the account has the tab AI apps work in.
  Not for Claude Code either (the owner's Firefox showed it with only Claude Code
  connected): its client id is on claude.ai, and it runs in a terminal. It is left out
  by its own name, the one exception (`NOT_A_WEBSITE`): an app of the account comes
  with name and host only. A rule without names would need the relay to say whether
  the app returns to its own site or to this computer (its redirect address).

## DEC-235: a tool's "Details" in the panel (owner)

2026-11-30. The owner asked for an info button at the right of each tool row that shows
the tool's details: its description, and its arguments. The panel listed a tool by its
title and name alone; what it does and takes was only the AI app's to read
(`webmcp_tools`).

- Every row of the tool list ends with a button with an "i" alone, after the badge or the
  "Always allow" switch, named "Details: <tool>" with the tooltip "Details", as the Copy
  buttons are (an icon alone has its words in its name and tooltip, DEC-230). It is a
  disclosure (`aria-expanded`, `aria-controls`): a click opens a block under the row, a
  second closes it. Several can be open.
- The block: the page's description with its line breaks (no more than 14 lines high,
  then it scrolls), then "Input" and a field each: its name, its type in plain words
  ("text", "whole number", "true or false", "list (text)", "one of …"), "required" or
  "optional", and the page's description of it; the needed fields first. "Takes no
  input." for a tool without fields, "The page gives no description." without one;
  nothing about the input of a tool that is not offered.
- Nested fields (owner, 2026-12-06: "object" alone says nothing; a shop's tools take
  `ask.query` or `cart.line_items[].item.id`). The fields of an object, or of the
  objects a list holds, are a list of their own under its field, indented with a rule;
  "required" there says what that object needs. Five levels deep (`MAX_NESTING`), below
  that "object" alone. The 40 fields (`MAX_FIELDS`) count for the whole tree; a level is
  listed whole before what is under its fields, so the top level never gives way to a
  deep first field, and "And N more." counts every field that found no room. Not
  followed: `$ref`, and the forms of `anyOf`/`oneOf` (the type names them).
- Under the row, not in a dialog: the block pushes what is below it down, and what comes
  under the pointer is then the block's text, which takes no click. The buttons below
  that moved wait as they do after any move (DEC-228).
- The details come when asked for, not with the state: a description can be 8000
  characters and a schema 16 KB, per tool, and the state goes to every panel on every
  change. The panel sends `tool-details` (tab id, name), the worker answers the panel
  that asked from the bridge's read of that tab (`worker/tool-details.ts`), without
  details when it has none. The texts are the page's: cut, invisible characters escaped
  as in a question, set through `textContent`. The description is the one the AI app
  gets, without the "From <origin>: " its listing puts first.
- Another tab or site closes the open blocks; a tool closed and opened is asked again; a
  worker that restarted before it answered is asked again.

## DEC-236: the panel against a list of "LLM UI smells" (owner)

2026-12-06. The owner had the panel checked against a published list of marks of
machine-made interfaces (uppercase "eyebrow" labels, copy that explains the machinery,
badges for the normal state, gradients, boxes in boxes, emoji, slogans, hints that
repeat their button), and said: keep the halo, try the rest.

- **The halo stays** (DEC-225): it is there on purpose, to show that an AI app is
  working. It is the one gradient and the one animation of the panel.
- The tab's badge is "4 tools", in the neutral `--wash` (was "WebMCP · 4 tools" in
  green): the name of a browser API says nothing to who wants to know whether the page
  has tools, and green marked the normal state. "Not readable" is as before.
- `#no-webmcp` and `#late-webmcp` are a first paragraph and a closed `details.why`
  ("Why?"). The paragraph: what is ("This page cannot offer tools.", "This page offered
  no tools. If it should have some, give access to all sites, then reload this page.")
  and what still works. Behind "Why?": https and localhost while AI access is on; that
  tab-mcp was ready only after the page had loaded. No "(it has no WebMCP)".
- No line on how to pin at the card's end ("To keep AI apps in this tab, click the pin
  next to its title."): the pin's name and tooltip say it, and the line under the title
  says the state. Signed in, "All your browsers share one pin." stays there; signed out
  the card's end is not there. "You can pin this tab once tab-mcp may read it." stays:
  it says why the pin does nothing.
- Sub-headings are plain: `h3` 13 px in ink ("Tools", with a rule above; "Connect your
  AI app"), `.pairing h4` 12 px in ink, no capitals or letter-spacing ("All your
  browsers", "Only this browser").
- "Recent activity": "Not saved anywhere." (was "the list is gone when the extension
  stops") and "No AI app has done anything yet." (was "since the extension started").
  The Settings field is "Server (relay)".
- Kept: "This page has tab-mcp built in." (DEC-207), the one sign in the panel that the
  page talks to the extension; the paper colour, shared with Sitegloss; the boxes of
  "Connect your AI app" and "How do I add it?".

## DEC-237: "Always allow all tools on <host>", a site's switch (owner)

**Amended by DEC-245:** the switch is the only thing that lets a consequential tool run
without asking, and its note says so; the tools' own switches are "Offer" now.

2026-12-06. The owner: "Always allow all" allows the tools loaded now; a tool that
appears on another page of the site is not allowed, which can be explained but is
unexpected. Advised against making that switch mean the whole site (it would allow
tools nobody has seen, and the tools that come later in a shop are the ones that place
an order), the owner chose a separate, explicit switch and named both: "Always allow all
tools on allbirds.ch" and "Always allow the tools listed below".

- Kept apart from the tools allowed by name: `allowedSites` in the worker's store, a
  list of exact origins (`worker/allowed.ts`), only http(s) origins (`allowable`). A
  call is let through when its site is in the list or its tool is allowed by name
  (`#decide`). On leaves the tools allowed by name as they are; off, those apply again.
- The panel's command is `set-allowed-site` with the origin. On is taken only for the
  site whose tools the panels list now, as `set-allowed-all`; off for any origin.
  `TabView.siteAllowed` tells the panels.
- In the card, under the heading "Tools" and the line that says what "Always allow"
  does: the site's switch with the tab's host in its label and "Also the tools this site
  offers later." under it, then "Always allow the tools listed below" (the "select all"
  of DEC-184, renamed), then the list.
- While the site's switch is on, the one for the listed tools and every tool's own are
  on and take no click (`aria-disabled`, `data-covered`): one place turns it off. A tool
  the site adds then is covered, and nothing goes off.
- Where it shows: where the page's tools can be allowed and it lists any, read-only
  ones too (the site may offer others later), and on any page of a site it is on for,
  so that it can be turned off there. "Tools" now heads the list wherever one is shown,
  also where no switch is (an opaque origin).
- No second step before it turns on: it is a switch like the others, it says what it
  adds, and it is one click to take back. Not offered in a question: there "Always allow
  on <host>" stays for the one tool asked about.
- Per browser, as the tools allowed by name: a signed-in group shares the pin, not what
  runs without asking.
- Review of 2026-12-07 (the eleven commits since the sign-in box; nine findings, one
  medium, all fixed):
  - The wait of the switches over the list is also for a change of site: the tab's
    origin is part of what they are shown for. The same tab on another site whose tools
    have the same names would else put that site's switch under the pointer, ready.
  - A covered switch is described by the site's label too (`aria-describedby`), so a
    screen reader says what turns it off.
  - DEC-235: the panel asks again for the open blocks with every state, as a page can
    give a tool another description or input under the same name, and draws anew only
    when the answer differs. A block that opens, closes or changes moves the rows under
    it: their switches wait 750 ms (DEC-228; the decision said so, the code did not).
    A schema without named fields that still takes input (`additionalProperties`,
    `patternProperties`, `anyOf`, `oneOf`, `allOf`, `$ref`) says "Takes input that
    tab-mcp cannot list here.", not "Takes no input." (`ToolDetails.unlisted`).
  - DEC-236: the card's end is hidden while it has nothing to say, so its note is said
    by `#pin-status`, a live region outside it that is always there; `#pin-note` has no
    role. A region that comes into being with its text is not read out.
  - Texts: `PRIVACY.md` says "Disconnect all AI apps"; the fill-in problem names
    "Server (relay)" in Settings; the README says the site's switch shows with
    read-only tools too.

## DEC-238: the relay address by policy (owner)

2026-12-16. The owner: a company's IT department runs its own relay and wants to set
the browser extension's relay address by policy when it allows the extension through
Intune (Edge, Chrome, Firefox; Windows and macOS). One setting for now, `relay`, the
relay's https address; nothing else. Iteration 54.

- The extension's managed storage (`storage.managed`), described by
  `managed-schema.json` (`storage.managed_schema` in the Chrome/Edge manifest; Firefox
  needs no schema and warns about the key, so its manifest has none). Chrome and Edge read it from their `3rdparty` extension policy, Firefox from
  `3rdparty` → `Extensions` → `tab-mcp@ractive.ch`. The extension reads it, writes
  nothing there.
- Set and valid (`relayProblem` finds nothing): the relay, whatever the user chose. The
  panel shows it fixed with "Set by your organization."; the worker refuses `set-relay`
  while any address is set by policy, not only the panel. The user's own address stays
  stored and applies again once the policy is taken away.
- Set and not valid (not an address, `http:` for a host other than the loopback, empty,
  not a string): the extension does not connect, to that relay or any other, and the
  panel says why with the address as set ("The server address set by your organization
  does not work: “…”. <why> AI access stays off until your organization corrects it.");
  the AI access switch is disabled and the worker refuses `connect`, the keep-up alarm's
  connect and "Disconnect all AI apps" (it connects). No silent fallback to the user's
  address: the organization asked for its relay, and the user's would send the user's
  pages through a relay the organization did not choose. As the brief of 2026-12-16
  preferred.
- Not set, or managed storage that cannot be read (no policy: Firefox rejects then;
  managed storage missing): as without policy.
- A change (`storage.onChanged` with area `managed`; at a start, the address the worker
  saw last, kept as `managedRelay`, against the one now) changes the relay the way the
  user's change in Settings does: AI access goes off for the relay before, its grants
  and sign-in go, and the user turns AI access on (pairing is per relay anyway). Not an
  automatic reconnect: the user's change does not reconnect either, and the AI apps
  must pair with the new relay in any case.
- No browser test: setting a policy in the pinned test browsers would change their
  installations (Chrome reads platform policy locations, Firefox a `distribution`
  folder next to its binary). Unit tests cover the worker and the panel.
- Review of PR 276: managed storage that fails to read for another reason than
  Firefox's "Managed storage manifest not found" is unknown, not none: the address seen
  last holds (a passing error must not switch to the user's relay and drop the
  organization's relay's pairings). The relay the stored per-relay settings belong to
  is kept (`relayInUse`) and taken up at a start; the policy counts as applied only
  once the switch is done; the address seen last is kept whole, its validity with it.
- Second review of PR 276: a switch ends the connection to the relay before first,
  before any write; until a policy is applied or a switch is done, nothing connects,
  and the alarm or the user's "connect" does it again; `relayInUse` is the switch's
  last write; a policy that cannot be read is read again by the alarm (rather than
  holding the user's relay off until a read succeeds).

## DEC-239: a sign-in group is a verified e-mail address; auto-connect reaches it from an issuer it trusts (owner)

2026-12-18, [iteration 55](/iterations/iteration-55-auto-connect.md). **Accepted**: the
owner approved the updated plan on 2026-12-18 ("implement the auto connect etc."), with
the answers to its last three questions: accounts without a verified address cannot sign
in; the relay keeps a check value of `TAB_MCP_HASH_KEY` in the store and, when the key
changed, ends every binding with `rekeyed`; an operator's identity-provider issuer
without `domains` stops the relay from starting. Later the same day the owner asked that
existing sign-ins keep working: they are merged at the account's next sign-in (below).
**Supersedes DEC-231's account key.**

Claude (Team, Enterprise) and ChatGPT (Business, Enterprise, beta) sign a short ID-JAG
per member (MCP Enterprise-Managed Authorization, 2026-07-28;
draft-ietf-oauth-identity-assertion-authz-grant-06) and present it at `/token` as a
JWT-bearer grant. The ID-JAG names the member by `email`; the draft (§9.8) and Claude's
guide allow matching by e-mail only where the server trusts the issuer for that address
and has verified it itself.

- **The user is a verified e-mail address** (owner). A sign-in group's key is
  `HMAC-SHA256(TAB_MCP_HASH_KEY, normalised address)` (trim, lower-case, nothing
  else), not DEC-231's hash of provider and account id: every browser signed in with the
  same verified address, with Google, Microsoft or GitHub, is one group, and an AI app's
  sign-in on the pairing page uses the same key. This also ends the owner's concern that
  another provider in another browser splits the group. `TAB_MCP_HASH_KEY` is required
  with sign-in and set once (a new key splits every group). The relay stores only the
  HMAC; the address goes to the extension for display ("Signed in as <address> with
  <provider>"). **Existing sign-ins keep working** (owner, 2026-12-18, replacing "no
  migration": "is this backwards compatible? Existing logins should still work"):
  schema 9 keeps the account-keyed bindings (marked `legacy`) and their group grants,
  which work as before; the next sign-in with that account (a browser's, or an AI app's
  on the pairing page) moves the account's group into its address's group in one
  transaction (`mergeLegacyGroup`), member ids, labels and group grants included, so no
  AI app pairs again. The providers still compute the account's old key, only to find
  those rows. A legacy group cannot be reached by an ID-JAG and cannot hold trusts.
- **Verified**: Google `email_verified`; GitHub a verified address from `user:email`, the
  user choosing when there are several (`signin.choose` / `signin.pick`); Microsoft
  personal accounts always (to confirm in the spike), work accounts only with
  `xms_edov: true`. An account without one cannot sign in; codes stay. No safeguard
  beyond that (owner: whoever owns someone's mailbox has won anyway).
- **Auto-connect.** An ID-JAG from issuer `I` for address `E` gives a group grant
  (DEC-232) for the group `HMAC(E)` only if a member added a trust for `I` and a member
  signed in within the last 30 days (owner). Company relay: `TAB_MCP_ID_JAG_ISSUERS`
  (exact issuers, `domains`, `clients`), one click per user (owner); an identity
  provider's issuer without `domains` refused at start (owner).
  Hosted relay: `TAB_MCP_ID_JAG_USER_ISSUERS`, only Anthropic's and OpenAI's own issuer
  forms (owner).
- **The grant.** `private_key_jwt` required (draft -06 §4.4; Claude then uses
  `https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client`, ES256);
  Claude's checks (issuer exact before any fetch, keys from
  `<iss>/.well-known/openid-configuration`, ES256/RS256, `typ` `oauth-id-jag+jwt`, `aud`
  the relay's issuer, `client_id` the authenticated client, `sub`, times with 60 s skew,
  `jti` once per issuer, `resource` required and the relay's (owner)); an access token of
  one hour, no refresh token. One grant per trust and client; removing the trust (the
  panel's "Stop auto-connect") revokes it and is the only lasting stop.
- **Store and protocol.** A `trusts` table, `TokenRecord.issuer`, SQLite schema 9
  (`min_reader_version` 6); capability `signin.v2` with `signin.choose`, `signin.pick`,
  `trust.add`, `trust.remove`, `group.autoConnect`, `group.members[].provider`, reasons
  `no_verified_email` and `rekeyed`.
- **Not confirmed** (PR 0, a spike against the owner's Claude Team organisation): the
  Auto-connect row for a custom connector in Claude; Microsoft personal accounts'
  `email`; ChatGPT at all (its beta does not support custom plugins), its issuer's keys
  and claims.
- **Later**: Claude's express admin setup (`ema_issuer:manage`) for company relays; it
  needs an administrator login at the relay and does not fit the hosted relay (owner).
- **Not planned:** issuer trust by browser policy (iteration 54), the connection-model
  change the owner proposed separately.

## DEC-240: a pull request that changes only kb/ and Markdown files runs no browser job (owner)

2026-12-19, [iteration 56](/iterations/iteration-56-faster-tests.md), measure A2.
**Accepted**: the owner said yes to A2 on 2026-12-19. It changes what the required
check `verify` covers before a merge, so it was the owner's call.

- **What:** `scripts/ci-changes.sh` writes a second output, `browser`. It is `false`
  when every file a pull request changes is under `kb/` or ends in `.md`, and the three
  browser legs of `ci.yml` skip their steps on it, so they report success and `verify`
  passes without a browser run. `code` (the fast job's) stays as it was: only a change
  to `kb/` alone skips it, since unit tests read the docs. A push to `main` runs
  everything, and so does a rename from a code file to `.md` (no rename detection: the
  old path counts).
- **Why it is safe:** no browser test reads a Markdown file. `scripts/test-browser.test.ts`
  walks, through their relative imports, every browser file (harnesses, served pages and
  their scripts and style sheets included), the runner `scripts/test-browser.ts`, and
  every product source a test may build (`packages/*/src`, `examples/*/src`,
  `test/e2e/src`: the extension's build names its entry points as strings, which an
  import walk alone would miss), every HTML page, and the folders the harnesses serve by
  path (the test pages, the other extension, the vendored scripts). It checks that the
  extension's entry points and a served test page are among what it reached, and fails
  on an imported `.md` and on a string ending in `.md` outside a comment. Its limits are those of the launch check (DEC-218): imports by
  package name are not followed, and a path built at run time is not seen.
- **Saves:** a docs-only pull request's checks from about 1 min 40 s (the browser legs
  after [tab-mcp#290](https://github.com/ractive/tab-mcp/pull/290)) to the fast job's
  time. 5 of the last 100 merged pull requests were docs only.
- `browser-full.yml` is unchanged: it runs nightly, on demand, and on pushes to `main`
  that touch the browser-tested packages, Markdown inside them included (more runs,
  never fewer).

## DEC-242: Chrome and Firefox files at once within one browser run

2026-12-19, [iteration 56](/iterations/iteration-56-faster-tests.md), its fifth pull
request. The owner: "try it. If it puts too much load on my machine, let's discuss
again." **Partly supersedes DEC-219**: "one browser run per machine" stays; inside that
run, at most one browser of each kind at a time instead of one browser.

- **What:** `bun run test:browser` starts two `bun test` processes at once, one with the
  files that need only Firefox, one with the rest (Chrome), and prints each one's output
  as a block when it ends (stdout and stderr in one file each, in order, in the run's
  folder, so the sweep removes them after a killed run; the paths are printed at the
  start for watching). It fails if
  either fails; the "no test passed" check reads both JUnit reports. A run with files of
  one kind only is one process, as before. `--serial` is the switch back: one process,
  one file after another, output as it comes.
- **What stays (DEC-219, DEC-220):** the lock is taken once, before either process
  starts; both inherit `TAB_MCP_BROWSER_LOCK` and each leaves its `.holder` file, so a
  second run still waits for the whole run and a `kill -9` of `test:browser` alone does
  not free it. The sweep runs before and after, when both have ended; each process has
  its own run folder (`runs/<pid>-<start>/`), and builds go to temporary folders, so
  nothing is shared between the two. Only the pinned test browsers; no notification on
  the desktop.
- **Not on CI:** with `CI` set (GitHub Actions sets it) the run is one process, one file
  after another, as before: the owner's yes and the measurements are for the owner's
  machine, not for a shared 4-core runner behind the required check.
- **Measured** on the owner's M1 Pro (10 cores, 32 GB), `test:browser extension fill
  firefox` (13 files), with other agents working on the machine; sampled every 2 s from
  after the lock to the end (`uptime`, `top`, `memory_pressure`, `ps` of the test
  browsers):

  | Run | Wall | Peak load (1 min) | CPU busy, average / peak | Test browsers' RSS, peak | Memory free, lowest |
  | --- | --- | --- | --- | --- | --- |
  | idle machine, 30 s, before | | 15.8 | 31 % / 51 % | (another agent's run) | 66 % |
  | one after the other, quiet | 184 s | 14.7 | 40 % / 74 % | 6.3 GB | 66 % |
  | at once, quiet | 98 s | 19.1 | 45 % / 85 % | 8.4 GB | 66 % |
  | at once, while other agents loaded the machine | 133 s | 108 | 79 % / 100 % | 7.9 GB | 65 % |
  | one after the other, the same | 227 s | 141 | 85 % / 100 % | 5.5 GB | 64 % |

  At once takes the longer of the two (Chrome 98 s, Firefox 89 s) instead of their sum:
  about 45 % less wall time. The added load is small beside the machine's own: 5 points
  of average CPU, a few points of load, about 2 GB more resident memory (RSS summed over
  processes, shared pages counted twice), no memory pressure.
- **If it is too much:** `--serial` per run; making it the default is one line.

## DEC-243: the mirror registers with the browser's toolManager first; the extension gives pages one

**Amended by DEC-245:** the extension's `toolManager` registers a tool without
`naturalLanguageProperties` (the draft does) and does not give it to the AI app.

2026-12-20, [iteration 58](/iterations/iteration-58-webmcp-tool-manager.md). The WebMCP
draft moved registration to `window.toolManager` with the tool's description nested in
`naturalLanguageProperties` (webmcp#416) and `executeTool()` to `Tool.execute()`
(webmcp#420); Chrome 159 still has only the older API. Keeps DEC-115 (only the browser's
own object) and DEC-188.

- **Client mirror:** the browser's own `toolManager` (an accessor on the window itself
  with a native getter, as WebIDL puts a `Window` attribute), nested, with
  `outputSchema: {}` for a tool without one; else `document.modelContext` through
  `Document.prototype`'s getter; else `navigator.modelContext` through
  `Navigator.prototype`'s; both flat. A page's or polyfill's own `toolManager` is passed by.
- **Extension, reading:** `Tool.execute()` where the tool has it, else `executeTool()`,
  the value as `executeTool()`'s string; tools from `document.modelContext` while it has
  `getTools()`. An empty output schema is not offered.
- **Extension, for pages:** `window.toolManager` on `Window.prototype` wherever the window
  has none: over the extension's registry (Firefox, Chrome without WebMCP) and over
  Chrome's older `document.modelContext`. It checks a tool as the draft does and refuses one
  without `naturalLanguageProperties`, which the draft would not expose to an agent.

## DEC-244: pictures need access to all sites; "Allow pictures" asks for `<all_urls>`, optional, from a click

2026-12-21, [iteration 60](/iterations/iteration-60-pictures-without-click.md). The owner:
"Clicking the icon will not be understood by users." Tried in the pinned test browsers:
Chrome 156 and Firefox 160 take a picture of a tab (`tabs.captureVisibleTab`) only with
`<all_urls>` or a click's `activeTab`; a site's own access, `http://*/*` with `https://*/*`
(what "Give access to all sites" asked for) and `*://*/*` are all refused.

- **What:** `<all_urls>` joins `http://*/*` and `https://*/*` in
  `optional_host_permissions` (Chrome and Firefox); nothing new is required at install, so
  an update asks for nothing and the Chrome extension is not disabled. "Allow pictures",
  shown in the browser control section while a site is on and `<all_urls>` is not held,
  asks for it through the browser's own prompt from the click. "Give access to all sites"
  asks for `<all_urls>` too (the browsers' prompt text is the same as before); "Remove
  access to all sites" removes every one of the three patterns held. The refusal points
  the AI app to Allow pictures in the panel, not to the icon.
- **Not the switch:** the per-site browser control switch still asks for the site alone.
  Asking it for `<all_urls>` would make every switch access to all sites (every tab
  readable without a click, WebMCP for every page), against what the switch promises.
- **What stays:** the icon click (`activeTab`) still gives a picture of that tab, as a
  fallback nobody is told about. Browser control's gate is unchanged: a picture only of a
  tab in front, on a site switched on with its own access held, while AI access is on. The
  extension acts on http(s) pages only, though `<all_urls>` would allow `file:` pages.
- **Supersedes** iteration 35's choice of `http://*/*` with `https://*/*` over
  `<all_urls>` for access to all sites (kept out `file:` pages; the code still does).

## DEC-245: the extension follows the WebMCP draft's hints for page tools: only consequential tools ask (owner)

2026-12-21. The owner: the tab-mcp extension plays the browser's part for WebMCP (the AI
app outside the browser is the MCP host), so it follows the WebMCP draft
(<https://webmachinelearning.github.io/webmcp/>, W3C Community Group draft) for a page's
own tools. **Supersedes DEC-141** ("the bridge asks before every call of a tool that is
not read-only") **and DEC-214** (a tool without hints counts as consequential, MCP's
`destructiveHint` default), **and DEC-184's** "Always allow" switch per tool and its
"select all"; **amends DEC-237** (the site's switch now also covers consequential tools,
and says so) and **DEC-243** (a `toolManager` tool without `naturalLanguageProperties`
is registered, not refused). Closes decision D of [iteration
59](/iterations/iteration-59-browser-control-round-2.md).

What the draft says, and what the extension does with it (`src/hints.ts`):

| The page's hints | The draft | tab-mcp asks | The AI app's `page_<name>` tool |
|---|---|---|---|
| none, or all false | every hint defaults to false (§3 "annotations", §4.3.1 `ToolAnnotations`) | no: the AI app decides | `readOnlyHint: false`, `destructiveHint: false` |
| `readOnlyHint` | "does not modify any state and only reads data" (§4.3.1) | no | `readOnlyHint: true`, `destructiveHint: false` |
| `consequentialHint` | "significant, real-world, or non-reversible" (§4.3.1); the signal to "enforce mandatory user confirmation prompts before executing high-stakes tools" (§6.4.5) | before every call, unless "Always allow all tools on <host>" is on | `readOnlyHint: false`, `destructiveHint: true` |
| both | contradictory | as `consequentialHint`: the reading that asks | as `consequentialHint` |
| `untrustedContentHint` | the output "requires heightened security handling" (§4.3.1, §6.4.4) | no change | every page tool is `untrustedContentHint: true` and every result is marked untrusted (DEC-166), whatever the page says |
| `debugging` | "for debugging and developer tooling rather than end-user interactions" (§4.3.1) | not offered | none; no setting offers it (a setting was left out: nobody asked for one) |

Every `page_<name>` tool also carries `openWorldHint: true` (it acts on a web site the
AI app does not control; MCP's default, said). §6.4.6 says agents "cannot rely solely on
site-asserted tool descriptions or annotations": the AI app gets the hints, and the
extension's other guards stay (the origin in each description, the tool checked again
before it runs, the arguments checked, results cut and marked).

- **Questions:** only a consequential tool asks, every time, in the panel or a
  notification as before. The question has no "Always allow on <host>": nothing allows
  such a tool on its own. Under its buttons a line: "<host> marks this tool as one to
  confirm. Only “Always allow all tools on <host>” lets such tools run without asking."
  An answer `site` that comes anyway counts as Allow once.
- **"Always allow all tools on <host>"** (DEC-237, kept, owner): on, every tool of the
  site runs without asking, the consequential ones too. Its note says it plainly: "Also
  the tools this site marks to confirm, such as an order or a payment, and the tools it
  offers later." No step before it turns on (DEC-237).
- **The tools' switches** are "Offer" now, on by default: off leaves the tool out on that
  site (exact origin), for every AI app: no `page_<name>` tool, `webmcp_tools` lists it
  with "the user left it out in the tab-mcp panel", `webmcp_call` refuses it. Stored as
  `leftOutTools` (origin → names). The old `allowedTools` ("Always allow" by tool) is
  dropped at the next start, not carried over: it meant "do not ask", which ordinary
  tools no longer do, and a consequential tool must not run unasked by it. The "select
  all" over the list went (owner). A row shows "only reads", "always asks" or, with the
  site's switch on, "runs without asking: Allow all is on", then its switch and
  "Details". The panel's command `set-allowed` became `set-offered`; `set-allowed-all`
  went.
- **Exposure** (§3, §4.3.3, §4.7, §5.2): the draft's observation for the browser agent
  takes every tool whose natural language properties are not null, of every frame, with
  its origin; `exposedTo` decides which *documents* discover a tool through
  `getTools()` (§4.3.3, §4.4), not what the browser agent sees. So the extension honours
  no `exposedTo` for itself (decision D): it reads the top document's tools, as before.
  - A tool registered with `toolManager` without `naturalLanguageProperties` "is not
    exposed to the browser agent" (§3, §4.3.1): `getTools()` lists it with an empty
    description and a `null` input schema (§4.4), and the content script leaves such a
    tool out (`forAgent`), from the list and from `page_info`'s count. The extension's
    own `toolManager` (DEC-243) now registers such a tool (the draft resolves) instead of
    refusing it; over Chrome's older registration it registers nothing, as that one would
    give the tool to Chrome's own agent.
  - Permissions Policy `tools` (§4.7, §6.4.1): a document not allowed the feature cannot
    register or discover tools; where the browser has WebMCP it enforces this itself. The
    extension's own WebMCP runs only in the top frame, so frames have none to register
    with, and the extension reads no frame's tools on its own. A top document served with
    `Permissions-Policy: tools=()` in a browser without WebMCP still gets the extension's
    `toolManager`: the extension cannot read the header there (it has no `webRequest`).
    Not done; an open point.
- **What a page author notices:** a tool without hints runs without a question through
  the extension (it asked before); set `consequentialHint: true` on every tool that
  orders, pays, sends or deletes. A page built with the client library is unchanged for
  its own tools: its mirror registers `consequentialHint` from `consequentialHint ??
  destructiveHint` (DEC-209), so a tool that asks there asks through the extension.
- **Backwards compatibility:** none beyond the draft. The older flat registration is read
  as before; its hints mean what the draft says.

## DEC-246: the side panel in the order of use, "the tab first" (owner)

2026-12-21, [iteration 61](/iterations/iteration-61-side-panel-redesign.md), PR 1. The
owner on extension 0.6.0's panel: its order is the order of setting up, not of use, and
rare actions hold the first screen (the control switch sat 1113 px from the top). Of three
designs the owner chose direction A, "the tab first". **Supersedes DEC-234** (the framed
note "This page offers no tools."), **amends DEC-226** ("Recent activity" is no longer a
fold of the AI access card) **and DEC-230** (how the panel says where AI apps work).

- **The bar**, sticky at the top: "AI access", its switch, and the connection's sentence,
  always shown, naming the AI apps ("Connected · Claude, ChatGPT"). Before, the sentence
  hid once the list of apps showed it.
- **First, only until done:** what tab-mcp is, "Turn on AI access", "Connect your AI app",
  and the problems. "AI access stays on when you close this panel…" shows only there.
- **The tab:** a sentence, "AI apps work in this tab, the one in front." (pinned: "…, also
  when you switch to another."), with the button "Pin" or "Unpin", a word with its icon
  (its name stays "Pin this tab" / "Unpin"). The sentence never names one AI app. Then
  the tab's title, the card's heading, and its host. The note "Pinned until you unpin
  it…" and the icon crossed out went: the sentence says it.
- **Browser control** under the tab, a sheet without its own heading; its explanation is
  behind "What does this allow?", open until a site is on, closed from then on.
- **The page's tools fold:** "This page's tools (5)", its line "1 asks first · 1 left out"
  or "all run without asking"; opened, the list as before. The badge "5 tools" went. A
  page without tools is one muted line, "This page offers no tools of its own.": with
  browser control it is no dead end, and no frame points at it.
- **Recent activity** under the tab: the last three calls one line each, "All N" for the
  whole list (up to 100, as before). The panel asks the worker for the list as it opens.
- **Folds at the end:** "AI apps" (its line names them, or "None yet"), "Your browsers"
  ("2 · <address>"), "Settings". At the end, so opening one moves nothing above it; a
  fold with a notice or a problem opens by itself. *Amended 2026-12-22 (owner):* they
  follow the content instead of sitting at the window's lower edge, where they opened
  upwards and the title just clicked jumped. A click never scrolls the panel back
  either: it keeps the height it is scrolled to. Only the dock stays at the edge.
  *Amended again 2026-12-22 (owner):* the panel is built from top to bottom, each part as
  high as what is in it; nothing fills the window. "Recent activity" is a fold too, the
  first one, open until the user closes it (only that is kept, in the panel's
  `localStorage`; its line is the number of calls). A fold's title is a bar of its own
  from edge to edge, shaded, bold, with an edge above and below: a chevron alone did not
  set it apart from the text.
- **Access to all sites** (`<all_urls>`, DEC-244) has its one place in Settings, with what
  it is for ("To take screenshots, and to read every tab without a click on tab-mcp's
  icon."); in the tab's part only where it is the way out (a tab tab-mcp may not read,
  tools that did not come or came too late).
- **The dock** at the lower edge while an AI app runs browser control in a page, as long
  as the page's frame shows (between calls too, `FRAME_HOLD_MS`): "<AI app> is working
  in this tab" (or "on <host>"), "Stop also turns off browser control for this site.",
  and Stop, which does what the page's frame's Stop does and takes the frame away
  (panel command `stop-tab`). Announced once per run (`role="status"`), after Stop
  "Stopped. Browser control is off for <host>."; the focus moves to the tab part. Its
  line in the glow's colours does not move; the sticky bar and dock keep the focused
  element in sight (`scroll-padding` from their measured heights).
- **"Screenshot", not "picture"** (owner): "Allow screenshots", the tool's title
  "Screenshot of the tab", its description and refusals, the docs. Names in the code
  (`picture.ts`, `pictures` in the state) stay.

## DEC-247: four levels per site, and a call asks on a site below its level (owner)

2026-12-22, [iteration 61](/iterations/iteration-61-side-panel-redesign.md), PR 2. The
owner's model 1 (2026-12-21). **Supersedes** the switch "Let AI apps control <host>" and
"Ask before every action" of [iteration 57](/iterations/iteration-57-browser-control.md)
and the panel's screenshot row of DEC-244; **amends DEC-244** (screenshots are asked for in
the call's question) **and DEC-246** (the levels replace browser control's section).

- **One setting per site (origin):** "On <host>, AI apps may" 1 *Use this page's tools*
  (the default), 2 *Also read the page* (`browser_snapshot`, `browser_screenshot`), 3 *Also
  click and type, with your OK* (a question before every step), 4 *Also click and type on
  their own* (a question only before steps that look risky). Radio buttons in the panel;
  Settings lists the sites above level 1 with Remove (back to level 1).
- **Stored without a migration:** `browserControlSites` keeps its entries' `ask`, with a
  new value `"read"` for level 2; `"every"` stays level 3, `"risky"` level 4, no entry is
  level 1. What 0.6 stored keeps its meaning. An older version drops a `"read"` entry, the
  safe side.
- **Ask on a new site:** a `browser_*` call on a site below the level it needs (2 to
  read, 3 to click and type) asks at its first check, in the panel and, when the panel is
  not in front, as a notification: "Let AI apps read / click and type on <host>?" with
  Don't allow, Allow once (this call only) and "Allow on <host>" (the site moves up to that
  level). Don't allow and no answer refuse with what the AI app is told. A call that moves
  to another site below its level is refused there, not asked again.
- **One question for the site and the steps** (owner, 2026-12-22): for `browser_act` below
  level 3 the question also lists the call's steps with why they look risky, as level 3's
  question does. "Allow on <host>" raises the site to level 3 and is the OK for those
  steps; Allow once runs them and leaves the level alone. The Allow binds what a step's
  Allow binds (address, element, form values, the reasons shown): when the page changed, or
  a reason comes up that was not shown, tab-mcp asks again. A step a hard rule refuses is refused
  before the question; at level 1 with a text that names all the rules, not which one held.
  That refusal tells the AI app that a field it named is there and is such a field; a key
  pressed where the focus is gets no such refusal at level 1, but the site's question.
  Nothing else found in the page reaches the AI app before the Allow. **Where the browser
  has not given the site's access yet** (or the page does not answer, or a reference is
  stale), the steps cannot be described: the site's question comes alone, then the step's.
- **The browser's access in the moment:** where the extension lacks the site's access, or
  for a screenshot the access to all sites (`<all_urls>`), the panel asks the browser from
  the answer's click (a user gesture). A notification cannot, so it then has no buttons and
  a click opens the panel. An access asked for Allow once goes back when the call ends.
  "Allow screenshots" stays only in that question and in Settings.
- **The `browser_*` tools are offered whenever AI access is on and the policy allows
  browser control**, not only once a site is on: a call is what asks. This supersedes the
  `tools/list` criterion of
  [iteration 59](/iterations/iteration-59-browser-control-round-2.md) (owner, 2026-12-22).
- **Access to all sites stays** once given, until it is removed in Settings: no Allow once
  where the answer would ask the browser for it (owner, 2026-12-22). A site's access that
  the browser gave after the user went back to level 1, its prompt still open, is removed.
- **`decide()`** takes the real level; "Never ask (YOLO)" (PR 3) lifts every level, 1 and
  2 too, and keeps the hard rules; until PR 3 it is always off.
- **The owner approved the decision table** (2026-12-22, with the one question above);
  `test/decision-table.test.ts` holds it row for row, each cell computed from `gate()`,
  `decide()` and the risk check.

## DEC-248: "Never ask (YOLO)", one switch without questions, for one browser session (owner)

2026-12-22, [iteration 61](/iterations/iteration-61-side-panel-redesign.md), PR 3. The
owner's decisions 8, 9 and 11 (2026-12-21) and the YOLO column of the approved table.
**Replaces** the switch "Let AI apps control every site" that was drawn but never built.
Risks and limits: [threat model, A19](/design/threat-model.md).

- **What it lifts:** the question of a consequential page tool, of a site below its level, of
  a step that looks risky, of a navigation to another site. **What it does not:** the hard
  rules (password and card fields, a form that puts one into the address, files), tools left out,
  browser control on the sites never controlled, the policy. `decide()` and `gate()` look at
  those first. The table's YOLO column is tested through the code calls take
  (`test/decision-table.test.ts`).
- **The table's row "a secret into an address" is narrower than its words**, at every
  level: the hard rule knows a form's filled password or card field, nothing else. So that
  the row holds for `navigate` while nobody is asked, an address on another site with a
  parameter named as a password or a card is refused while it is on (the levels ask, and
  hide the value). Any other secret in an address is not recognised.
- **On only from the panel**, through a warning whose "Turn on" takes no click for 3 s in
  sight, in every build; that click asks the browser for `<all_urls>`. The worker checks
  the access, AI access and the policy itself.
- **`storage.session` alone** (`worker/never-ask.ts`): not `local`, not `sync`, not
  IndexedDB. Unreadable means off. It survives the worker, not the browser, nor an update
  or reload of the extension.
- **It goes off** with "Turn off", Stop (panel and page; the site back to level 1 as
  before), AI access off or taken over, the access to all sites removed, the policy. **Calls
  that run under it end then**, with a text that says so, rather than being weighed again
  in the middle: an AI app's next call is decided by the site's level. A step on its way is
  not recalled; a page's tool is asked to cancel.
- **A question already open when it goes on keeps waiting for its answer.** Answering it by
  the switch would allow something the user may have left open on purpose; it runs out in 60 s.
- **Levels are not touched:** the panel shows the fourth as held, with the reason and the
  user's own choice.
- **The badge:** "?" of a waiting question goes before "YOLO", as it wants the user.
- **Not lifted: pairing.** "Fill in the code for me" asks while it is on, also for a host on
  "Always allow" (DEC-213): a connection made unseen would have the whole browser.
- **Where the switch is** (owner, 2026-12-22, after trying it): right under the site's
  levels, not in Settings. It counts for every site, as its line says, and shows where no
  level can be chosen too. Why the levels are held comes under the switch, so that it stays
  where it was clicked.
- **Left as is, for the owner to decide:** the access to all sites stays after it goes off;
  "Disconnect all AI apps" does not turn it off; the AI app is not told that it is on.
  (Decided by DEC-254: the access stays; the other two changed.)

## DEC-254: "Disconnect all AI apps" ends "Never ask", AI apps are told of it, the checkout and risk words see hash routes, and a same-origin frame is judged by its own address (owner)

2026-12-26. Settles what DEC-248 left open and two open points of
[iteration 59](/iterations/iteration-59-browser-control-round-2.md). Risks and limits:
[threat model, A19](/design/threat-model.md).

- **"Disconnect all AI apps" turns "Never ask (YOLO)" off**, as the command arrives,
  before any grant is ended. Who disconnects everything wants it to stop; the next AI app
  should not find the switch on. Its note before the second click says so only while the
  switch is on. The same button in the notice of a taken-over address needs no such words:
  the takeover itself turned the switch off (DEC-248), and it cannot go on while the notice
  stands. Disconnecting one AI app leaves it on.
- **AI apps are told**, in one line: "The user turned tab-mcp's questions off: while
  browser_snapshot says so, actions run at once and nobody is asked first." Facts, no advice.
  It names where to look, so that an old answer in the conversation does not count after the
  switch went off. `browser_snapshot` says it each time, as an AI app reads the page before
  it acts; `page_info` and `list_tabs` in their `note`; `browser_act` once per AI app after
  the switch went on, for one that acts on with an older snapshot. What `list_tabs` said
  does not count as told: in a sign-in group the relay joins the lists without their notes. Not in the tools'
  descriptions: a client reads them once, so they would be wrong after a change. It costs
  119 characters per answer that has it, none while the switch is off.
- **A route in the hash counts as a path, for the checkout rule and for the acting words
  of a link's address** (`#/account/delete` as `/account/delete`), and for nothing else: what
  begins with `#/`, `#!/` or `#!`, up to a `?`. Anything else is a jump within the page
  (`#payment-methods`, `#tag/Orders`, `#:~:text=`). **Accepted:** a router without a slash
  (`#checkout`) is missed, as it looks like an anchor; a route whose words only sound like it
  (`#/docs/payment-methods`) asks, as the same path does. **The blocked addresses do not see
  hash routes**: they are told by host, path and query, as the server gets them.
- **A same-origin frame is judged by its own address too**, beside the page's and those
  between: a checkout or settings page in it asks; a blocked address is a hard rule. A link
  in it is compared with the frame's address, so `href="#"` there weighs as in the page. The
  outline has one line for such a frame, and no step works in it, "Never ask" on or not.
  Only the kinds of blocked address that a path can tell are looked for: the host is the
  page's, which the worker checked. `about:blank`, `srcdoc` and `blob:` count as the page
  around them.
- **Unchanged:** pairing asks while "Never ask" is on; the access to all sites stays after
  it goes off; every other risk rule.

## DEC-253: Allow in the side panel counts from the mouse over it, not only from the focus (owner)

2026-12-25. Owner: "Having to click inside the extension, then having to wait and click
again is always confusing." **Amends DEC-087** for the extension's side panel; the client
library's dialog in a page is unchanged.

- **What it was:** Allow worked once the panel had the focus for 750 ms with the question
  shown. A user in the page had to click once only for the focus.
- **Now:** once the pointer has been over the panel, or the focus in it, for 500 ms with
  the question shown (Chrome's own permission questions ignore clicks for as long). The
  mouse takes about that long to the button.
- **What the wait is for stays covered.** A click under way as the question comes: the 500 ms
  run from the question. A page's window over the panel that closes at the first click of a
  double click: the pointer comes to the panel only then. If it rested there before the
  window opened, `windows.onFocusChanged` starts the wait again, and only a real
  `pointermove` begins it (browsers send `pointerover` to a pointer at rest when the layout
  changes).
- **The press that brings the panel's own window to the front** starts nothing again: Allow
  looked ready, and its click counts (review; background windows get mouse moves on Windows
  and Linux).
- **Accepted (review):** a page covers the panel with its window, takes it away on a timer,
  and the user clicks at that place 500 ms or more later: one click allows, before it took
  two. The question is in sight by then, and the page must hit Allow's place. Something
  drawn over the panel that takes no window's focus (a video's picture-in-picture) starts
  the wait again only once the mouse moves, and not at all if that first move is within
  64 px of the panel's edge and not on an Allow.
- **No wait for a mouse that comes in** (owner, the same day): "Do you really need to wait
  when the mouse enters the extension?" No: a mouse on its way in is on no button, and the
  question was there before it. The 500 ms run from the question alone when the first move
  in the panel is within 64 px of its edge. They run from the pointer when the first move is
  in the middle or on an Allow (a fast mouse, or one that rested under a page's window that
  closed), and from the last change of the front window, for a page that has the user
  click a moving target in its window and closes it between two clicks. While another
  window is in front, the edge does not count: a page can move its window off the panel
  without a focus event (review). A question that came while the panel was not on screen
  counts from when it is (review).
- **Unchanged:** the 750 ms after something moved under the pointer (a question that moves
  up in the dialog too), the second click of Remove, Sign out and Disconnect, and the 3 s
  of "Never ask (YOLO)".
- A browser window in the background may get no mouse moves: a click into the panel still
  starts the wait, and the hint under the question says both.

## DEC-249: The extension has one address in every browser (owner)

2026-12-22. The owner asked whether Firefox needs `/s/tab-mcp-extension-firefox/mcp`. It
does not. **Amends DEC-189, DEC-196 and DEC-197** for the extension.

- `APP_ID` is `tab-mcp-extension` in every build. The Firefox build had its own only
  because the hosted relay reserved `tab-mcp-extension` for the Chrome and Edge ids, and a
  reserved app refuses Firefox, whose origin no list can name.
- **The app is left unreserved** instead, as Sitegloss's is. No relay code changes. The
  hosted relay's websites all have an `apps` list, so none can serve it; what is left are
  the other extensions the relay admits, which could already serve the Firefox id. The
  codes and sign-ins they could show are their own (A10, A11).
- Not built: a site entry `moz-extension://*` with `apps`. It would admit the same
  extensions and cost a relay release.
- **One server name too** (owner, the same day): `tab-mcp-browser-extension` in every
  build's setup commands. Firefox's had `-firefox`, so that one AI app could add both
  addresses.
- **What the change costs:** the address id is made of the app and the secret (DEC-196),
  so a Firefox installation is a new page to the relay: its sign-in and the AI apps paired
  by code are gone. Before the Chrome and Edge releases, while few have it.
- **The old address stays** in `TAB_MCP_SIGN_IN_APPS` and `EXTENSION_APPS`, for Firefox
  0.7.0 and older, and for AI apps signed in there: the group is the e-mail address, not
  the app.
- Two browsers paired by code have the same address now, as Chrome and Edge had: an AI app
  that takes an address only once needs the sign-in to reach both.

## DEC-252: Frames in shadow roots are found: by the browser's word in Firefox, by the page's in Chrome

2026-12-22, after iteration 62; the owner asked whether frames in web components (MDN's live
examples) can be reached. **Amends DEC-251**, whose names counted `window[i]`, which leaves
them out.

- **A name of their own:** `fs0`, `fs1`, the place among the page's frames in open shadow
  roots, in the page's order; `f0` still is `window[0]`. Not one count over all: it would have
  renamed the others, and differed from the browser's.
- **Firefox** says which frame an element is (`runtime.getFrameId`).
- **Chrome** has nothing like it. The extension's script in the page says a random word to
  the frame's window, its script in the frame hears it, and the worker knows both. Until
  the frame is found: the page's script marks the element, and the worker remembers which
  frame the mark is. No message in a tab without frames in shadow roots. The word goes down, not up (review): said
  by the frame, the page around it saw it, and could have it repeated by another frame to
  hide itself from the check of the pages around.
  **Not chosen:** `webNavigation.getAllFrames`, a new permission that names the parent, not
  the element; telling frames apart by address or size, which a page can make equal.
- **In doubt none:** a word heard in two frames, or from another origin, finds no frame.
- **Closed shadow roots** stay unread, as everywhere in browser control.

## DEC-251: Browser control works in a frame of another site, with permission for both sites (owner)

2026-12-22, [iteration 62](/iterations/iteration-62-frames.md). The owner wanted a sum
entered in an Excel workbook on OneDrive, whose app is a frame of another site: browser
control showed it as one line. **Amends DEC-247** (levels per site) for frames.

- **One frame at a time, by its name.** `browser_snapshot` takes `frame` ("f0", "f0.1", the
  path as `window[i]` counts frames), and its answer has the frame's own page key.
  `browser_act` needs no new argument. Not one outline over all frames: another site's
  text would be read without its own yes.
- **A name, never a number.** With "0" an MCP client whose tool list is older sends the
  number 0, and "0.10" as 0.1, another frame.
- **Both sites count**: the lower level of the tab's site and the frame's; every page
  around it may not be blocked. Each site below the level is asked about by itself, the
  frame's as "a, inside b", the page's as "b, for its frame of a". The other way, the frame's site alone, would let an allowed
  site act for a page the user never allowed.
- **Stop and the overlay stay in the tab's own page**; Stop ends both sites.
- **`type` at a point types key by key**, with the key codes of a US keyboard, a tab as
  Tab and a line break as Enter (which asks). Excel takes neither text set in one piece
  nor a paste event an extension makes: the event is taken and nothing is inserted (tried
  in Firefox). At most 1,000 characters.
- No new permission: a frame is read with the access its own site has, or access to all
  sites.

## DEC-250: A group grant's listen stream follows the browser that answers

2026-12-22. Seen by the owner: two browsers in the group, one with the `browser_*` tools and
an older one without. The first was reloaded, the AI app's list became the other's, and
stayed so after the first came back and answered every call, until the AI app was
connected again by hand. **Amends iteration 57's "accepted"** for group grants.

- **Cause:** the relay sent `subscriptions/listen` to one member and left it there. When
  that one went, the AI app opened the stream again on the member that answered then; when
  the first came back into use, nothing told the AI app.
- **The relay holds the AI app's stream** (`signin/follow.ts`) and keeps one of its own on
  the member that answers `tools/list` now. On a change it opens the next one first and says
  `list_changed` once that member acknowledged it, so that no change falls between; a
  member that does not take it is tried again, and the AI app hears of the change anyway.
- **It stays open while no member is online**, and speaks when one is back. The MCP client
  SDK does not open an ended stream again.
- **It can outlast the access token**, as before, and now a session too: the grant is looked
  up in the store before another member gets the stream.
- **Bounded, because no browser's slots bound it** (review of PR 360): 32 held streams per
  group and `maxSessions` in all, those not yet answered counted; a stream is opened on
  another member only if a slot stays free for calls; a listen request over 16 KiB is not
  followed (the relay would keep it for as long as the stream). The sweep looks up the
  grants of held streams too, also of a group with no member online; a store that fails
  ends none.
- Not chosen: ending the stream at each change (Claude Code opens it again and lists the
  tools, a client on the SDK does not); comparing the members' lists to say less (a page's
  tools differ nearly always).
- **Relay only.** Members see ordinary listen requests and `http.cancel`; every extension
  since groups exist works with it. One page's address is unchanged: its stream ends with it.

## DEC-260: A step by name reads only what has that name, and a call ends with its result

2026-12-31. Browser control felt slow. In a long session a `browser_act` call took 3.4 s (median,
the user's own Allow clicks included) and the AI app's turn before it 4.6 s, so tab-mcp can only speed up its half; fewer
calls (batches, waits after a step) do the rest. Three causes, measured on a page with a menu per row:

| 16 steps (8 menus opened, an entry clicked) | before | after |
|---|---|---|
| Firefox, 34 rows | 4.3 s | 0.9 s |
| Firefox, 400 rows | 23.7 s | 1.5 s |
| Chrome, 34 rows | 1.5 s | 0.9 s |
| Chrome, 400 rows | 8.2 s | 1.2 s |

One click: 0.8 s to 0.4 s with 34 rows (Firefox and Chrome alike), 2.0 s to 1.0 s in Firefox with
400. The size of the page's stylesheets hardly matters.

- **A role and name is looked up with a selector** (`linesNamed`), and only the matches are read.
  Before, the whole page was read up to three times for each such step. Only for roles that an
  attribute or a tag gives away; for anything else (a field, a drawn box, an element in another
  control or a picture, over eight of that name, over 1,000 of that role) the whole page is read
  as before. That something is **gone** is still proved by a whole read. After each lookup there
  is a pause three times as long as it took, so a wait never keeps a page busy.
- **Names of plain content are worked out in `names.ts`**, not by `dom-accessibility-api`, which
  took half of each read in Firefox. It follows the library's steps and leaves what has rules of
  its own to it (fields, `aria-labelledby`, labels, slots).
- **Both must give what the slow way gives**: `test/same-as-before.ts` compares them on every
  test page, in both browsers.
- **The last step's wait ends once the page brought something** outside the step's own element
  and is quiet for 300 ms. Before, each call waited 0.7 s for a dialog that might still come.
  It still does after a stand-in (skeleton, spinner, "Saving…"), an empty box, something the
  user does not see (a tracking pixel), the same words drawn again, or a change that adds no
  element. The words for "loading" are in English, German, French and Italian. **The price**: a dialog that comes over 0.3 s after another visible result is
  no longer in the answer; the next call, or a `wait_for`, sees it.
- Ideas from freefall (a voice agent: end a wait when the page is quiet, press by name without
  reading everything); no code was taken.

## DEC-259: A wait may look in one element, and still runs after an allowed step

2026-12-31. From using browser control on a page with many alike rows: a wait for a text passed
because another row showed it, and after "Allow once" the call ended before the waits that would
have told what the step led to. Both are general, for any page. **Amends decision 5 of
iteration 57** ("one Allow, one step").

- **`wait_for` takes `in`**, a reference or a role and name, as `key` does. Only what shows in
  that element counts.
- **By role and name it is looked up on every read**, so it may come up during the wait, or be
  drawn again. Several of that name: neither shown nor gone, and the error lists them. None,
  with `gone`: done, with a note that no such element shows (a closed dialog, or a wrong name).
- **By reference it is that element, whatever its words are by now**: they are what is waited
  for, so the check that a click makes (still the name the snapshot had) would refuse the usual
  case. That holds when its role or the row around it changed too (`Refs.given`; a click still
  refuses then). If its name or its row is another one afterwards, a note says which. **If the page took it
  away, the wait fails**, also with `gone`: drawn again elsewhere it may still show the same words.
- **By reference only the element is read** (`partTree`), not the page: the end of a page too
  long to read in time is reached too. Hidden, itself or by what it is in, it shows nothing (but a control that shows on
  hover does, as in the outline). In a
  frame that went to an address browser control never reads, the wait is refused.
- **Nothing of the page's words is told where the address moved during the wait** (a note's name,
  the error's list): the worker has not checked that address yet.
- **After an allowed step only the waits right after it run.** They do nothing in the page, so
  they need no question. The first other step ends the call, as before; a wait after that is not
  done either.
- **The rule goes with the call when the address changes** (`RunResult.waitsOnly`, given back as
  `RunRequest.waitsOnly`): the worker sends the steps left in a new run, which would otherwise
  not know that a step was allowed, and would do harmless-looking clicks too. The worker keeps it
  to the end of the call, also when a run finds yet another document and does nothing.
- Not chosen: letting an Allow hold for the same button for some minutes. It changes when
  tab-mcp asks; the owner decides.

## DEC-258: Browser control types as a keyboard does, and weighs a Yes by its question

2026-12-29. A sweep of common component libraries (CKEditor 5, Slate, Lexical, Quill, Tiptap,
TinyMCE, MUI, Ant Design, Radix, cmdk, react-select, Fluent UI, Shoelace, Material Web,
Bootstrap, jQuery UI) found ten defects. The fixes are general ones, none names a library;
`test/pages/components.html` has each case in a few lines.

- **`beforeinput` first, then the browser's command.** `execCommand` fires no `beforeinput`,
  from which editors with a model of their own take their text. The page may cancel the event:
  then the edit is its own. Firefox fires the event itself for an extension's command; that
  second one is stopped. A line break is an `insertParagraph`, not an Enter key, which would
  send a chat's message.
- **The page's handler of that event runs before the edit**, and may move the focus, to a
  password field too (review of PR 399). So each edit checks before and after the event that the
  field still has the focus; if not, the step fails and says how far it came. Whether it is a password or
  card field is checked again there too: some become one with the focus.
- **A cancelled event does not say whether the page took the text or refused it**, so it is never
  typed again (a try in one piece, then by character, typed it twice in pages that keep it to
  themselves). The note names a key step for a field that checks each key.
- **`new-password` alone no longer refuses a field with suggestions or a `textarea`.** Neither
  hides what is typed, and pages set it to turn autofill off. **This loosens a safety rule**,
  only there, and not where the page has dots drawn (`-webkit-text-security`): `type="password"`, `current-password`, the field's words, name and id still refuse.
  **Of a `textarea`'s labels, `aria-label` and `title` only the first twelve words may say
  password** (added the same day): the Chrome Web Store's "Additional instructions" was refused
  for the "username and password" at the end of its help text. This loosens it too: a label that
  gets to the password later no longer refuses. Name, id and placeholder count whole, so do words
  about cards and codes, a field with dots drawn and a field of one line.
- **An answer ("Yes", "OK", "Continue") counts as what its dialog asks**, if that is to delete,
  pay or send. Not with a single button (a message), nor in a dialog of over 600 characters (a
  form). "Confirm" and "post" in the question do not count: they are titles and nouns.
  The reason tells the words of the sentence with the question mark from those of the rest
  ("Delete this?" about the note "Buy milk": "delete", in a dialog that also says "buy"). None
  is left out: a fee beside a deletion is worth knowing, and a step the user allowed asks again
  when a word was added.
- **Transparent controls show** if they themselves are transparent, over something the page
  draws; not with `aria-hidden` or `tabindex="-1"` (a form's copy, a trap for robots), nor in a
  faded-out panel. A user sees nothing of what they hold, and that is where an injected
  instruction would be: a value, a placeholder or a list's options are left out unless the
  value is a number or is drawn beside it, and the name, also one from a placeholder, is marked `(label)`.
- **A page or a frame that is one editor** has a line as a text field and, unlike other
  editors, all its text, links and buttons in it.
- **Left as they are:** closed shadow roots and pages that ignore simulated events (they need
  Chrome's debugger access), typing a whole date into MUI's date field (its parts take it; the
  step now says that the text was not taken).

## DEC-257: The stores' data types say what tab-mcp collects, not what a page may show (owner)

2026-12-29. The forms of the Chrome Web Store and Edge Add-ons ask "What user data do you plan
to collect from users now or in the future?". **The owner decided:** tab-mcp collects no
health, financial or communication data, it passes on what a page shows, so those are not
ticked. Ticked in both: personally identifiable information (the sign-in's e-mail address),
web history, website content. Replaces decision 2 of iteration 57 (health, financial and
communications ticked, to be on the safe side) and DEC-233's tick for authentication
information.

- Neither store defines "collect". Microsoft's policy 1.5.6 names "collect, store, or
  transmit" side by side and restricts all three for health and financial data to what the
  extension's function needs.
- **The risk that stays:** Google's user data FAQ counts transmitting as handling user data,
  so a Chrome reviewer may ask. The answer: such data is only ever part of a page the user lets
  their AI app read, "Website content" declares that, and the relay does not store it. The
  privacy policy says that what is read is whatever the page shows, personal or not.
- Firefox's manifest is unchanged: its data types are a permission the browser asks for.

## DEC-256: "Turn on" of "Never ask" waits as Allow does, and no wait holds for a mouse that comes into the panel (owner)

2026-12-29. Owner: "The yolo mode (and maybe others buttons?) also have the delay. This you
could also remove when the mouse hovers into the extension as we did it with other buttons."
**Amends DEC-248** (the 3 s) and extends DEC-253 to the panel's other waits.

- **"Turn on" loses its 3 s.** They were there so that the warning is read; nothing else
  needed them. Now it waits as a question's Allow: 500 ms from the warning's opening (a
  double click on the switch), and the user at the panel, by the pointer over it or the
  focus. Two clicks at two places and, the first time, the browser's own question for all
  sites are still between the switch and "on".
- **A mouse that comes in ends every wait that began before.** The panel's controls that
  allow something wait 750 ms after something moved them (ES 5, DEC-228): a click under way
  to what was there before must not land on them. A mouse that was not in the panel then has
  no such click under way. It counts as coming in by DEC-253's rule (first move within
  64 px of the edge, the panel's own window in front, no change of the front window in the
  last 500 ms), which is stricter now, for Allow too: the first move on no control at all, by
  a mouse (a finger scrolls near the edge), and here only after it left (review).
- **A move less than 500 ms old still waits** (review): the user aims before the mouse is in
  the panel, and a page that sees it leave can change its tools just then. 500 ms is what a
  question has to have shown before its Allow.
- **What moves while the mouse is in the panel waits as before**, the question's own 500 ms
  on screen too, and the second click of Remove, Sign out and Disconnect (a double click).
- **The user's own scrolling is no move** for "Turn on": it is compared by its place in the
  panel, as the other controls are. When the panel's height changed too, its place on the
  screen counts as well: a page that takes its tools away makes the panel shorter, and the
  browser scrolls it back under a mouse at rest (review).

## DEC-255: AI apps can be renamed, and say which browser they were connected with (owner)

2026-12-26. The owner had "Claude Code" three times under "AI apps" and could not tell them
apart. The relay knows an AI app's client id, name, host, a grant id and a date, nothing of
the computer or the person's account. **The owner chose** a rename as for the browsers and a
default hint, and **rejected every date** ("connected on", "last used").

- **The name belongs to the grant**, not to its tokens: a table of its own (SQLite schema
  11), so a refresh that runs during a rename cannot bring the old name back. An auto-connect
  grant has no refresh token and comes back under the same id; its name waits for it, for a
  grant's lifetime from its last token on, not from the rename: an app in use never loses it.
- **Who may rename:** whoever may disconnect. A page its own, any browser of a group the
  group's, and all of them see the name at once. An empty name takes it away.
- **The app's row shows its own name and verified host** under the user's name, since one
  browser of a group can name an app for all. Questions show only those two, "Recent activity"
  the app's own name. The "AI access" bar and the line beside "AI apps" are short lists and
  show the user's name alone; who an app is, its row says.
- **The hint is the browser that finished the sign-in**, family and system from fixed lists
  ("Firefox on macOS"): no version, no header, no address. Unknown browsers, app windows
  (Electron, Android's WebView) and auto-connect give none. It is noted only where it can be
  shown: for a group, or a connected page that named `grant.names`; other pages' AI apps have
  none in the store. Brave and others that call
  themselves Chrome are "Chrome", and an iPad's Safari says macOS.
- **Its words are "connected using Firefox on macOS"**, last in the small line: "signed in
  with" stands in the same panel for the provider ("Signed in as … with Google").
- **Compatibility:** a capability `grant.names`; without it a tab gets the grants as before,
  and the messages are unknown types. `session.grantNames` tells the extension to show
  "Rename"; an older relay does not send it. The token store's `renameGrant` is optional.
- The client library offers no renaming: a page has few AI apps, and no one asked.
