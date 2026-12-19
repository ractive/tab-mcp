/**
 * Whether this is the test build (`scripts/build.ts --test`, a `define`).
 * The extension's own delays against a click that comes too soon take a
 * shorter value there, so that the browser tests need not sit them out
 * (iteration 56); the store and development builds, and the unit tests
 * (no `define`), have the shipped values. The store package's browser tests
 * run with the shipped ones.
 */

declare const TAB_MCP_TEST: boolean | undefined;

export const TEST_BUILD = typeof TAB_MCP_TEST !== "undefined" && TAB_MCP_TEST;
