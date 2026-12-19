import { test } from "bun:test";

/**
 * `test`, but run only on CI (`CI` is set there): for a slow test of code that
 * seldom changes, a real process or a shell's cold start. A local run skips it.
 * `ciOnly.skipIf(condition)` also skips on CI when the condition holds.
 */
const onCi = Boolean(process.env["CI"]);
export const ciOnly = Object.assign(test.skipIf(!onCi), {
	skipIf: (condition: boolean) => test.skipIf(!onCi || condition),
});
