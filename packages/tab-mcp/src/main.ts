#!/usr/bin/env bun
import {
	ConfigError,
	configFromEnv,
	describeConfigError,
	unknownEnvNames,
} from "./config.ts";
import {
	createLogger,
	errorFields,
	installCrashLogging,
	type Logger,
} from "./log.ts";
import { createRelay, type Relay, VERSION } from "./relay.ts";

const HELP = `tab-mcp ${VERSION}: relay between AI apps (MCP clients) and tools offered by a web page in a browser tab.

Usage: tab-mcp [--help] [--version]

Configuration is read from environment variables:
  TAB_MCP_PUBLIC_URL          external origin, e.g. https://relay.example.com (required;
                              https unless NODE_ENV=development)
  TAB_MCP_PORT                listen port (8080)
  TAB_MCP_HOST                listen address (0.0.0.0)
  TAB_MCP_ALLOWED_ORIGINS     comma-separated page origins allowed to connect; empty = none;
                              * = any website (open relay, logs a warning);
                              moz-extension://* = any Firefox extension's pages (by code)
  TAB_MCP_SITES               JSON array of sites with their own app name or limits, e.g.
                              [{"origin":"https://ractive.ch","name":"saturnus",
                                "limits":{"maxConcurrentRequests":4}}]
                              (a site here needs no entry in TAB_MCP_ALLOWED_ORIGINS)
  TAB_MCP_CLIENT_ID_HOSTS     comma-separated hosts whose AI apps may connect
                              (client id metadata documents); empty = any
  TAB_MCP_TRUST_PROXY         none | x-real-ip | x-forwarded-for (none)
  TAB_MCP_CORS                on | off: CORS without credentials on the MCP, OAuth
                              metadata, token and revoke endpoints (on)
  TAB_MCP_STORE               sqlite | memory (sqlite)
  TAB_MCP_SQLITE_PATH         SQLite file for grants and token hashes (tab-mcp.db)
  TAB_MCP_MAX_SESSIONS        tab sessions in total (500)
  TAB_MCP_MAX_SESSIONS_PER_IP tab sessions per client IP (5)
  TAB_MCP_MAX_CONCURRENT_REQUESTS  MCP requests in flight per tab (8)
  TAB_MCP_REQUEST_TIMEOUT_S   per MCP request (300)
  TAB_MCP_KEEPALIVE_S         SSE keep-alive interval (20)
  TAB_MCP_IDLE_TIMEOUT_S      close a tab session without MCP requests (3600)
  TAB_MCP_UNPAIRED_IDLE_TIMEOUT_S  close a tab session sooner that never had a grant,
                              never started pairing, never signed in and never got
                              an MCP request (600)
  TAB_MCP_SESSION_LIFETIME_S  absolute tab session lifetime (43200)
  TAB_MCP_HEARTBEAT_S         protocol ping interval (25)
  TAB_MCP_BODY_TIMEOUT_S      deadline for receiving an MCP request body (10)
  TAB_MCP_PAGE_WAIT_S         how long an MCP request waits for its page to open or
                              reconnect before the relay answers "the page is not
                              open" (10; 0 = answer at once; at most 60)
  TAB_MCP_MAX_MESSAGE_BYTES   request body and WebSocket message limit (1048576;
                              at least 16384)
  TAB_MCP_ACCESS_TOKEN_TTL_S  access token lifetime (3600)
  TAB_MCP_REFRESH_TOKEN_TTL_S refresh token lifetime (2592000)
  TAB_MCP_GRANT_LIFETIME_S    absolute end of a connection after pairing; refreshes never
                              go beyond it (7776000 = 90 days)
  TAB_MCP_LOG_LEVEL           error | warn | info | debug (info); bodies are never logged

Identity binding (pairing by the same sign-in instead of a code; docs/configuration.md):
  TAB_MCP_IDENTITY            code | oidc: pairing of sites without their own (code)
  TAB_MCP_OIDC_ISSUER         the OpenID Connect provider's issuer (required for oidc)
  TAB_MCP_OIDC_CLIENT_ID      the relay's client at the provider (required for oidc);
                              register <public URL>/authorize/callback as redirect URI
  TAB_MCP_OIDC_CLIENT_SECRET  its secret (empty = public client, PKCE only)
  TAB_MCP_OIDC_SUBJECT_CLAIM  sub | oid: the ID token claim compared (sub; oid for Entra ID)
  TAB_MCP_TAB_ASSERTION_ISSUER    iss of the web app's tab assertions (required for oidc)
  TAB_MCP_TAB_ASSERTION_JWKS_URL  JWKS of the web app's assertion keys (required for oidc)

Browser sign-in (the tab-mcp browser extension signs in; docs/configuration.md):
  TAB_MCP_SIGN_IN_APPS        comma-separated app ids that may sign in, e.g.
                              tab-mcp-extension,tab-mcp-extension-firefox
  TAB_MCP_SIGN_IN_GOOGLE_CLIENT_ID      the relay's client at Google, and
  TAB_MCP_SIGN_IN_GOOGLE_CLIENT_SECRET  its secret (both or neither)
  TAB_MCP_SIGN_IN_MICROSOFT_CLIENT_ID   the same at Microsoft (multi-tenant,
  TAB_MCP_SIGN_IN_MICROSOFT_CLIENT_SECRET  personal and work accounts)
  TAB_MCP_SIGN_IN_GITHUB_CLIENT_ID      the same at GitHub (an OAuth App;
  TAB_MCP_SIGN_IN_GITHUB_CLIENT_SECRET  scope user:email)
                              Each registers <public URL>/authorize/callback.
  TAB_MCP_HASH_KEY            required with sign-in: at least 32 random bytes,
                              base64 (openssl rand -base64 32). A group is the
                              HMAC of a verified e-mail address with it. Set it
                              once: a new key signs every browser out.

Stops on SIGTERM or SIGINT: tabs get "bye" and close code 4004.
`;

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
	process.stdout.write(HELP);
	process.exit(0);
}
if (args.includes("--version")) {
	process.stdout.write(`${VERSION}\n`);
	process.exit(0);
}
if (args.length > 0) {
	process.stderr.write(`tab-mcp: unknown argument ${args[0]}\n\n${HELP}`);
	process.exit(2);
}

let relay: Relay;
let logger: Logger | undefined;
try {
	const config = configFromEnv(process.env);
	logger = createLogger(config.logLevel ?? "info");
	installCrashLogging(logger);
	for (const name of unknownEnvNames(process.env)) {
		logger.warn("relay.unknown_setting", {
			name: name.slice(0, 100),
			message: "this TAB_MCP_ variable is not a setting of this relay",
		});
	}
	relay = createRelay({ ...config, logger });
} catch (error) {
	if (error instanceof ConfigError) {
		process.stderr.write(
			`tab-mcp: configuration error: ${describeConfigError(error)}\n`,
		);
		process.exit(2);
	}
	// Nothing ran yet, so the message carries no request data: say what
	// failed (an unwritable store file, a port in use), not only its class
	// name (RQ 4, DEC-131).
	const fields = errorFields(error);
	logger?.error("relay.start_failed", fields);
	const message = error instanceof Error ? error.message : String(error);
	const code = fields.errorCode === undefined ? "" : ` (${fields.errorCode})`;
	process.stderr.write(`tab-mcp: could not start: ${message}${code}\n`);
	process.exit(1);
}

const shutdown = () => {
	relay.stop().then(
		() => process.exit(0),
		() => process.exit(1),
	);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
