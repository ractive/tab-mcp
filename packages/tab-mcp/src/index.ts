/**
 * `@ractive-ch/tab-mcp`: the relay that lets AI apps call MCP tools offered by
 * a web page open in a browser tab.
 */

export { addressIdFromSecret, newSecret } from "./address.ts";
export {
	ConfigError,
	configFromEnv,
	DEFAULT_CONFIG,
	describeConfigError,
	type LogLevel,
	type OidcConfig,
	type PairingKind,
	type RelayConfig,
	resolveConfig,
	type SignInClient,
	type SignInConfig,
	type SignInProviderId,
	type StoreKind,
	type SubjectClaim,
	type TrustProxy,
	unknownEnvNames,
} from "./config.ts";
export { TAB_ASSERTION_TYP } from "./identity.ts";
export {
	createLogger,
	installCrashLogging,
	type LogFields,
	type Logger,
} from "./log.ts";
export { SIGN_IN_CAPABILITY, SUBPROTOCOL } from "./protocol.ts";
export {
	type CreateRelayOptions,
	createRelay,
	type Relay,
	VERSION,
} from "./relay.ts";
export { MemoryTokenStore } from "./store/memory.ts";
export { SqliteTokenStore } from "./store/sqlite.ts";
export type {
	BindingRecord,
	BindingSelector,
	GrantSummary,
	HashKeyCheck,
	LegacyMerge,
	RevokeOptions,
	RevokeSelector,
	TokenKind,
	TokenRecord,
	TokenStore,
	TrustRecord,
} from "./store/types.ts";
export { REKEYED_PREFIX } from "./store/types.ts";
