---
type: iteration
title: "Iteration 56: faster tests"
status: completed
description: >-
  An agent's cycle (`bun run verify`, then `bun run test:browser` for the part touched)
  takes about 4.4 minutes for a change to the extension, and CI 3 minutes. Measured
  2026-12-19: the unit suite spends 69 % of its 76 s waiting, one file after another;
  `bun test --parallel` runs it in 10 s with every test green. The browser run is the
  rest: the extension's Chrome file alone is a third of it, much of that fixed waits for
  product delays. A value audit of every slow unit test and every browser test, and a
  plan in seven pull requests, the biggest saving first; all built but A3.
timestamp: 2026-12-19T14:00:00+01:00
tags: [iteration, tests, browser, ci]
---
# Iteration 56: faster tests

The owner, 2026-12-19: agent cycles take too long; optimise the tests, some may run only
on CI, and "check which tests that take long still make sense, or if they have been
added to just prove something and are now more or less given. Very often tests just pile
up and you never touch them anymore, and they are not testing something that you would
change, but they test just the basic setup which is given now."

[Iteration 50](iteration-50-browser-tests.md) took the browsers out of `verify`, audited
every browser test ([research](/research/browser-test-audit-2026-11-22.md)), moved 25 of
them to unit tests, merged the rest into scenarios and cut the fast suite's waits from
103 s to 60 s. Since then (4 weeks) the unit tests grew from 2,024 to 2,579, and seven browser files
with 27 tests came with sign-in (iteration 53), the relay address by policy (54) and
e-mail groups and auto-connect (55); 127 browser tests in 24 files today, 109 of them
on every pull request. This plan does not redo that audit; it
measures again, looks at what came since, and at what the measurements say is worth
changing.

## Measurements, 2026-12-19

Main at `bedfe57` (local runs). The owner's MacBook Pro (10 cores), load average 5 to 7
at the start; during the first browser run something else on the machine drove it to 112 (5-minute
126), so that run's numbers are an upper bound; the second run's are cleaner.

### `bun run verify`, locally

| Step | Time |
| --- | --- |
| `biome ci .` | 1.9 s |
| `bun run typecheck` (9 `bun check -p`, TypeScript 7) | 0.46 s together, 0.03 to 0.09 s each |
| `bun test` (2,579 tests, 123 files, 152 skipped: the browser files' tests) | **76.2 s** |
| `bun run conformance` | 0.4 s |
| Together | about 79 s |

The unit tests are 96 % of `verify`. `bun test` ran at 31 % CPU: the tests sum to 74.1 s
and the run takes 76.2 s, one file after another, mostly waiting on timers and sockets.

Slowest files (serial): `relay.test.ts` 6.0 s, `signin.test.ts` 5.3 s,
`hardening.test.ts` 4.9 s, `ui.test.ts` 3.7 s, `request-path.test.ts` (its idle-timeout
`beforeAll`) about 4 to 5 s, `identity.test.ts` 3.0 s, `page-not-open.test.ts` 2.9 s,
`dos-hardening.test.ts` 2.8 s, `group.test.ts` 2.6 s, `oauth.test.ts` 2.6 s,
`scripts/test-browser.test.ts` 2.5 s, `scripts/browser-run.test.ts` 2.5 s. By package:
the relay 45.3 s for 963 tests (each starts a relay on real sockets), the client 12.3 s
(672), the extension 9.6 s (808), `scripts/` 6 s.

51 tests take 0.3 s or more, together 32.3 s; 24 take 0.5 s or more. The tests named
after a review ("review of PR …", `review-fixes.test.ts`, CR-, RQ-) are 138 tests and
6.4 s together: cheap; the pile-up the owner suspects is not where the time goes.

**`bun test --parallel`** (Bun 1.4.5, files across worker processes, each file isolated;
`docs/test/parallel.mdx` in `bun-types`, also for `--timings` and `--shard`):

| Workers | Wall | Result |
| --- | --- | --- |
| 1 (today) | 76.2 s | green |
| 2 | 39.9 s | green |
| 4 (as on a CI runner) | 19.2 s | green |
| 10 (default, this Mac), four runs | 10.3 s, 10.3 s, 10.1 s, 10.7 s | green every time, 2,427 pass, 0 fail |

No test needed a change. The floor is the slowest file (about 6 s); `--timings` (Bun
starts the slowest files first and cuts the workers' chunks by time) brings the run
closer to it.

### Browser tests, locally (`TAB_MCP_BROWSER=1 bun test`, all 24 files)

Run 1 (load rising to 112): 235 s wall, 126 pass, 1 skip (the opt-in idle test); per
test 196.7 s, the rest (38 s) in the files' hooks (browser launches before the first
test). Run 2 (load 7 to 27, falling): 217 s wall, 126 pass, 1 skip; per test 179.9 s,
hooks 37.2 s. Extension builds are not a cost: a test build takes 20 to 40 ms (Bun's
bundler, warm). A Chrome launch costs about 0.6 s, a Firefox launch 2 to 3 s;
`firefox-smoke` launches four Firefoxes, one per block (11.6 s of hooks).

| File | Tests | Run 1 | Run 2 | Hooks (run 1) | On PRs |
| --- | --- | --- | --- | --- | --- |
| extension (Chrome) | 33 | 82.1 s | 67.1 s | 0.3 s (launches inside the tests) | yes |
| firefox-smoke | 14 | 23.4 s | 23.5 s | 11.5 s | yes |
| firefox-full | 2 | 23.0 s | 22.8 s | 2.9 s | no |
| extension-signin | 10 | 16.0 s | 16.0 s | 1.3 s | yes |
| firefox-signin-full | 5 | 12.7 s | 12.6 s | 3.4 s | no |
| firefox-managed-full | 4 | 10.2 s | 9.6 s | 0.3 s | no |
| fill (Chrome) | 3 | 8.5 s | 7.9 s | 0.1 s | yes |
| firefox-fill-smoke | 2 | 5.9 s | 5.9 s | 2.6 s | yes |
| notifications (macOS only) | 2 | 5.7 s | 5.5 s | 0.7 s | runs, skips on Linux |
| firefox-signin-smoke | 2 | 4.8 s | 4.7 s | 2.9 s | yes |
| extension harness | 6 | 4.7 s | 4.6 s | 0 | yes |
| client page | 3 | 4.7 s | 4.6 s | 0.5 s | yes |
| firefox-fill-full | 1 | 4.7 s | 4.5 s | 2.8 s | no |
| extension-managed-full | 4 | 4.6 s | 4.6 s | 1.0 s | no |
| webmcp-canary-smoke | 5 | 4.1 s | 4.1 s | 1.7 s | yes |
| webmcp-spike harness | 5 | 3.6 s | 3.5 s | 0 | yes |
| code-field (relay) | 15 | 3.2 s | 2.8 s | 0.5 s | yes |
| calculator | 1 | 2.4 s | 2.4 s | 0.5 s | yes |
| client webmcp | 3 | 2.4 s | 2.3 s | 0.5 s | yes |
| firefox-managed-smoke | 1 | 2.3 s | 2.1 s | 2.2 s | yes |
| react-todo | 1 | 2.2 s | 2.5 s | 0.7 s | yes |
| client serve | 3 | 1.5 s | 1.5 s | 0.5 s | yes |
| extension-managed | 1 | 1.3 s | 1.4 s | 0.9 s | yes |
| sweep | 1 | 0.8 s | 0.7 s | 0 | yes |

What an agent runs for a change to the extension (`test:browser extension fill firefox`,
CLAUDE.md's filters): 13 files, 183 s in run 2, of which the full run's five files
(`*-full`) are 54 s; Chrome files 97 s, Firefox files 86 s. With `verify` (79 s) the
cycle is about 4.4 minutes before any rerun. For a change to the relay (`code-field
calculator page react-todo`): about 12 s of browser tests, so `verify` is most of it.

**Fixed waits.** The files a pull request runs hold about 23 s of `Bun.sleep` that is
not a poll: in `extension.browser.test.ts` about 11.6 s (the panel's Allow guard,
600 ms, three times; the Disconnect button's arming, 800 ms, twice; a worker restart,
1 s, three times; "nobody reads the page", 1.5 s; several 300 to 500 ms), `fill` 3.1 s,
`extension-signin` about 3.5 s (the confirmation delay plus 100 ms, three times; 1 s),
`firefox-smoke` 3 s, `firefox-fill-smoke` 2 s. Most wait out a delay the product has on
purpose (against a click that comes too soon), the rest prove that something does
not happen.

### CI (run [50490378080](https://github.com/ractive/tab-mcp/actions/runs/50490378080), main, green)

| Job | Wall | Of it |
| --- | --- | --- |
| fast | 1 min 36 s | `bun run verify` 88 s (tests sum 78.7 s, 2,303 tests), the rest set-up 4 s |
| browser | 3 min 4 s | `test:browser --no-full` 162 s; set-up 17 s (Firefox 5 s, Chrome 7 s, Bun 2 s, install 1 s) |
| verify (the required check) | 2 s | waits for both |

The browser job is the critical path: a pull request's checks take about 3 min 10 s.
Its files: `extension` 68.2 s, `firefox-smoke` 25.4 s, `extension-signin` 15.7 s,
`fill` 7.9 s, `firefox-fill-smoke` 6.6 s, `page` 4.9 s, `firefox-signin-smoke` 4.8 s,
`calculator` 4.2 s, `webmcp-canary-smoke` 4.0 s, `harness` 3.7 s, `react-todo` 3.2 s,
the spike's `harness` 3.2 s, `code-field` 2.8 s, the rest under 2.2 s each. Chrome files
together about 122 s, Firefox files about 40 s. 109 tests sum to 134.6 s; 48 take 1 s or
more (111 s together), 35 of them in the extension's files.

The fast job's slowest tests on CI: PowerShell's command test 5.3 s (cold start; 0.8 s
here), the tunnel's idle timeout 2.5 s, the forwarded request past the idle timeout
2.2 s, a schema 8 file under schema 9 2.0 s (0.2 s here), the nested `bun test` 1.9 s,
the late hello 1.5 s, the confirm dialog's unshowable arguments 1.4 s, `/healthz`'s
store deadline 1.0 s twice, the sibling grace 1.0 s.

The kb-only short cut (`scripts/ci-changes.sh`) already makes both test jobs pass at
once for a pull request that changes only `kb/`.

## What the numbers say

1. **The unit suite is waiting, not working.** `--parallel` takes `verify` from 79 s to
   about 13 s here and the fast job from 96 s to about 35 s, with no test changed. The
   other steps of `verify` take 2.8 s together, so running them in parallel (B5 as
   asked) saves about 2 s; `bun test --parallel` is the B5 worth doing.
2. **After `--parallel`, a slow unit test no longer costs wall time** unless it is in
   the slowest file. Fake clocks and shorter timeouts (B4) and a `ciOnly` tier for unit
   tests (C7) save CPU and some flakiness, not minutes. They stay in the plan only
   where they are cheap or fix a flake.
3. **The browser run is the agent's cycle.** For a change to the extension it is 183 s of
   262 s. The biggest parts: the extension's Chrome file (67 s), the full run's files
   (54 s, which pull requests already leave out but a local run does not), Firefox's
   launches (2 to 3 s each, four in `firefox-smoke` alone) and fixed waits for product
   delays (23 s). Builds are not: 20 to 40 ms each.
4. **The pile-up is real in the browser files, not in the unit tests.** Tests added to
   prove something once and never touched again: the two copies of the CDP harness's
   own tests (8 s per browser run), the macOS notification check (5 s, never on CI),
   the WebMCP canary (4 s, matters only when the Chrome pin moves), the lock's
   real-process tests and the sweep's SIGKILL check. Most of the rest test code that
   still changes every week: 76 commits to the extension's source since 2026-11-22,
   24 to the relay's, 13 to the client's.

## Audit

Every unit test of 0.5 s or more (locally or on CI), and every browser test, near
duplicates grouped. "Failed" counts the failed CI runs (ci.yml, 59 since 2026-11-01) in
which the test failed, and what the failure was. Of the 59, the slow unit tests below failed in two
(PowerShell's cold start, the lock's own pull request); the rest were browser tests
(mostly before iteration 50's fixes), `docker.test.ts` catching a Dependabot bump three
times (its job), a download of the test Firefox, and `connection.test.ts` twice on
2026-12-18 because another file left `console.warn` replaced (fixed the same night;
`--parallel` isolates every file, so this kind of failure goes away). Verdicts:
**keep**, **faster** (how), **CI-only** (local runs skip it, CI always runs it),
**on change** (runs locally only when the paths it covers change: A1), **merge**,
**delete**.

### Unit tests

| Test | Local / CI | What breaks without it | Failed | Verdict |
| --- | --- | --- | --- | --- |
| `relay.test.ts:1010` a tool answering after Bun's HTTP idle timeout (tunnel) | 2.6 / 2.5 s | a tool call cut off at Bun's idle timeout | 0 | **merge** into `hardening.test.ts:248`: the same branch (an authenticated MCP request switches the idle timeout off, `relay.ts` near line 1500), once through the SDK client, once through `mcpPost`; keep one, with the SDK client |
| `hardening.test.ts:248` a forwarded request outlives the idle timeout | 2.2 / 2.2 s | as above | 0 | **keep** (takes the merged case) |
| `hardening.test.ts:212`, `:232` a stalled POST is closed | 0.5 / 0.5 s each | a stalled client holds a socket (iteration 11, DoS) | 0 | **keep**: security; the body deadline is already 500 ms |
| `request-path.test.ts` "2: Bun's idle timeout comes back" (three probes in one `beforeAll`) | 4 to 5 / 5.1 s | the idle timeout never coming back after an authenticated request (iteration 11, DoS) | 0 on CI; one local hang of 235 s under load | **keep, made robust**: Bun closes idle sockets on a coarse tick, so no shorter setting helps (iteration 50). It once hung 235 s under load: every probe gets a deadline that ends its socket, so a hang fails in seconds with a reason |
| `setup.test.ts:129` PowerShell passes the address on as it is | 0.8 / 5.3 s | a copyable setup command PowerShell would change or run differently | 1 (2026-11-22, cold start; then 30 s) | **CI-only**: the cost is PowerShell's cold start; `setup.ts` unchanged since 2026-11-22; sh, bash, zsh and fish stay local; CI's runner has PowerShell |
| `scripts/test-browser.test.ts:198` plain `bun test` starts no browser (a nested `bun test` of every browser file) | 1.9 / 1.9 s | a browser file that launches without the gate: iteration 50's incident (load 96) | 0 | **keep**: six browser files came since, each through this guard |
| `scripts/test-browser.test.ts:152` the naming convention | 0.5 / 0.8 s | as above, statically | 0 | **keep** |
| `scripts/browser-run.test.ts:85`, `:219`, `:237` the lock with real processes | 0.65 to 0.73 s each, the file 2.5 s | two browser runs at once (DEC-219) | 1, on its own pull request (2026-11-22) | **CI-only**: `test/browser-lock.ts` unchanged since 2026-11-22; its pure parts' tests stay local |
| `unit.test.ts:997` (extension) a hello that comes late still counts | 1.5 / 1.5 s | a time limit added to `connectPolyfill` | 0 | **faster**: fake timers, advance 60 s. The code has no limit; a real 1.5 s proves less than a 60 s jump |
| `healthz.test.ts:85` a store that hangs: 503 within about a second | 1.0 / 1.0 s | `/healthz` hanging with the store | 0 | **keep**: the shipped deadline is the subject |
| `healthz.test.ts:114` one read that never settles (review of PR 38) | 1.0 / 1.0 s | one lost read making the instance unhealthy for good | 0 | **faster**: a test-only `healthStoreTimeoutMs` of 50 ms; `:85` keeps the shipped second |
| `protocol.test.ts:1033` (client) a sibling whose hello was never answered | 1.0 / 1.0 s | the replaced tab not waiting the shipped grace | 0 | **keep**: the one test of the shipped value (iteration 50) |
| `ui.test.ts:667` the Allow delay is 750 ms, a constant | 0.75 / 0.76 s | the click-jacking guard shortened | 0 | **keep**: security, as shipped |
| `ui.test.ts:417` Allow disabled for a moment; a click does nothing | 0.6 / 0.6 s | a click on Allow too early counting | 0 | **faster**: 100 ms instead of 600 (it tests the disable and enable; `:667` tests the value) |
| `ui.test.ts:405` arguments that cannot be shown offer no Allow | 0.5 / 1.4 s | a dialog allowing what it cannot show (review of PR 2) | 0 | **keep**: no wait in it, happy-dom's time |
| `build.test.ts:16` (relay), `build.test.ts:277` (client) the package and its declarations | 1.0 / 0.75 s, 0.5 / 0.84 s | a source change breaking the published declarations | 0 | **keep** |
| `integration.test.ts:110` SDK client, relay process, scripted tab | 0.8 / 0.8 s | the relay as a process (bin, env, SQLite) | 0 | **keep**: the only one |
| `group.test.ts:1575` a schema 8 file opens under 9 | 0.2 / 2.0 s | sign-ins of before e-mail groups lost (DEC-239) | 0 | **keep**: a migration contract |
| `group.test.ts:1060`, `pairing-logs.test.ts:787`, `signin.test.ts:1655` sweeps and unpaired idle | 0.6 to 0.7 s each | expired grants and idle sessions | 0 | **keep**: already on 50 to 600 ms timers |
| `react-18.test.ts` the React bindings under React 18.3 | 0.4 / 0.6 s | React 18 support | 0 | **keep** |
| the two `harness.browser.test.ts` "an attach that fails otherwise" (run in plain `bun test`) | 0.5 s each | see the browser table | see below | see below |

### Browser tests

The browser tests were audited one by one in iteration 50, four weeks ago; the files
added since belong to iterations 53 to 55 and test code that changed last week. So the
rows below group by file and name single tests only where the verdict differs from the
file's.

| Tests | Run 2 / CI | What breaks without them | Code still changing? | Failed | Verdict |
| --- | --- | --- | --- | --- | --- |
| `extension.browser.test.ts`, 33 tests in scenarios | 67 / 68 s | the extension in a real Chrome: the panel, questions, notifications, the store package's clicks, navigation, the page's WebMCP and the client library | yes: the extension's source 76 commits since 2026-11-22, this file about 20 | 7 runs since 2026-11-22: 1 regression caught, 6 flakes (`:2374` twice and the full run's issue 265 until a test fix on 2026-12-07; `:3145`, see below; `:1528`; `:2343`, the harness's reinstall) | **keep, faster**: about 11.6 s are fixed waits. The panel's Allow guard (600 ms, three times), the Disconnect button's arming (800 ms, twice) and the confirmation delay become settings of the test build, as `confirmTiming` is in the client, with one test keeping each shipped value; the worker restarts' 1 s sleeps wait for the new worker instead; "nobody reads the page" (`:2530`) waits 500 ms past the content script's 250 ms, not 1.5 s. Expected 7 to 9 s |
| `extension.browser.test.ts:3145` the library's tools come after the click (DEC-223) | 6.5 / 6.1 s | WebMCP given to a page by a click, across reloads | yes | 3 runs (2026-11-25, 11-26, 12-15), each a hang to the test's 20.6 s timeout: the file's most frequent flake now | **keep, fix the flake first**: find which step hangs (the steps name it) and wait for its event instead; part of pull request 4 |
| `extension.browser.test.ts:1779` a takeover kept across a restart | 6.8 / 6.8 s | the address taken back after a restart | yes | 0 since 2026-11-22 (2 before) | **keep**: a restart with a profile kept is real only here |
| `extension.browser.test.ts:854` the look at 345, 360, 420 px | 1.7 (8.4 under load) / 1.7 s | the panel's layout and tokens (DEC-160 to 163) | yes | 0 since 2026-11-22 (2 before) | **keep** |
| `extension-signin.browser.test.ts`, 10 | 16 / 15.7 s | sign-in at the relay, two browsers in one group, auto-connect (iterations 53, 55) | yes, last week | 0 | **keep, faster**: the confirmation delay plus 100 ms three times and a 1 s wait (about 3.5 s) go with the test build's settings |
| `fill.browser.test.ts`, 3 | 7.9 / 7.9 s | filling in the relay's code: look-alike origins, the gesture (security) | yes | 4 runs on 2026-11-21 and 22 (Always allow, a race fixed then); 0 since | **keep, faster**: 3.1 s of sleeps, the same way |
| `extension-managed.browser.test.ts`, 1, and `extension-managed-full`, 4 | 1.4 + 4.6 / 1.3 s | the relay address by policy (iteration 54) | yes, merged 2026-12-19 | 0 (new) | **keep**; the full file's 1 s and 1.5 s sleeps wait for the panel instead. The pull request file repeats the full file's `:71`: revisit once iteration 54 is settled |
| `firefox-smoke.browser.test.ts`, 14 | 23.5 / 25.4 s | what is Firefox's own: the polyfill, its worlds, the panel's focus, notifications, `provideContext`'s errors | yes | 0 since 2026-11-22 (3 start-up failures on main before) | **keep, faster**: four Firefox launches, one per block (11.6 s of hooks). One Firefox for the file, the add-on installed anew per block (as Chrome's `Browser.reinstall`): about 7 s |
| `firefox-full.browser.test.ts`, 2 | 22.8 s / not on PRs | the event page against Firefox's idle timeout | yes | 0 | **keep, full run only** (as now): the 10 s waits are the subject |
| `firefox-signin-smoke` 2, `firefox-signin-full` 5, `firefox-fill-smoke` 2, `firefox-fill-full` 1, `firefox-managed-full` 4 | 4.7, 12.6, 5.9, 4.5, 9.6 s | the same flows in Firefox | yes | 0 | **keep**; the managed and fill files' sleeps (2 to 2.5 s each) like Chrome's |
| `firefox-managed-smoke.browser.test.ts`, 1 | 2.1 s, of which 0.1 s the test | the policy file read by Firefox | yes | 0 | **keep for now**: a launch for a 0.1 s test; move it to the full run once iteration 54 is settled |
| `notifications.browser.test.ts:134` a notification never reaches macOS | 4.7 s / skipped on Linux | DEC-220: the switch that keeps Chrome's notifications off the owner's desktop | no: `test/browsers.ts` changed last on 2026-12-07; a Chrome pin bump is what could change it | 1, on its own pull request (2026-11-22) | **on change** (`test/browsers.ts`, the harnesses' launch, the Chrome pin): a one-time proof; it has no positive control (iteration 50 says so), CI never runs it, and `scripts/browsers.test.ts` already fails when a launch lacks the switch. Or delete, if the owner prefers |
| the two `harness.browser.test.ts` (extension 6, spike 5, the same five cases) | 4.6 + 3.5 / 3.7 + 3.2 s | the CDP harness leaving a rejection unhandled when a frame goes away | no: the spike's copy unchanged since 2026-11-22, the extension's since 2026-11-29 | 0 | **on change** (each copy's `browser.ts`), and CI. **Merge** later: two copies of one harness, each with its tests; one harness would halve them (not in this iteration) |
| `scripts/sweep.browser.test.ts`, 1 | 0.7 s | a killed run's Chrome left running | no (2026-11-22) | 0 | **on change** (`test/browser-sweep.ts`), and CI |
| `webmcp-canary-smoke.browser.test.ts`, 5 | 4.1 / 4.0 s | Chrome's own WebMCP changing under the extension | only with the Chrome pin | 0 | **on change** (the Chrome pin, `test/webmcp-spike/`), and CI on every pull request, so a pin bump meets it (iteration 50) |
| `code-field.browser.test.ts`, 15 | 2.8 / 2.8 s | the relay's code field: typing, paste, caret, layout | no: `src/oauth/code-field.ts` unchanged since 2026-11-22 | 0 | **keep, on change** (`packages/tab-mcp/src/oauth/`): settled but cheap, and the pairing page |
| client `page` 3, `serve` 3, `webmcp` 3; `calculator` 1; `react-todo` 1 | 4.6, 1.5, 2.3, 2.4, 2.5 s | the client library in a real Chrome, the examples end to end | the client's source 13 commits since 2026-11-22 | 0 | **keep**: trimmed in iteration 50 (18 tests to 6) |

**Nothing to delete outright among the browser tests**, against the owner's suspicion:
the tests that are a one-time proof (harness, sweep, notifications, canary) are 18 s of a
local full run and move out of the default local run (on change) instead; everything
else tests code that changed in the last four weeks. The one unit test to delete is the
tunnel's idle-timeout case, merged into its twin.

## Measures

Savings from the numbers above: local is run 2 and the `--parallel` runs on this Mac,
CI is run 50490378080. "Required check" marks the measures that change what the
required check `verify` covers before a merge: **the owner decides those** (A2, A3, and
the local rules in A1 and B6).

| Measure | What | Saves locally | Saves on CI | Required check |
| --- | --- | --- | --- | --- |
| **B5** `bun test --parallel` | `verify`'s `bun test` across worker processes (Bun 1.4.5, each file isolated). Running Biome, the type check and conformance in parallel as well is not worth a script: 2.8 s together | 79 s to about 13 s per `verify` (green four times, no test changed) | the fast job 96 s to about 35 s (19 s at 4 workers here; the runner is slower). Not the critical path until the browser job is shorter | no |
| **B6** CI's browser job split | three jobs: Chrome A (`extension.browser.test.ts`, 68 s), Chrome B (the other Chrome files, about 54 s), Firefox (about 40 s); each with its own set-up (15 to 17 s). `verify` needs all of them, its name unchanged. Building the extension once per run is dropped: a build takes 20 to 40 ms | nothing | a pull request's checks 3 min 10 s to about 1 min 35 s (Chrome A with set-up). More runner minutes (free for a public repository) | no: `verify` stays the one required check; `needs:` changes |
| **B6** fixed waits (browser) | the extension's test build gets settings for its own delays (the panel's Allow guard, the Disconnect arming, the confirmation delay), one test keeps each shipped value; restarts wait for the new worker; negative waits get a barrier or a shorter margin | 8 to 10 s on an extension cycle (Chrome), 3 to 5 s (Firefox) | Chrome A 68 s to about 60 s, so the checks about 1 min 25 s | no |
| **B6** one Firefox per file | `firefox-smoke` launches one Firefox and installs the add-on anew per block | about 7 s | Firefox job about 7 s (not the critical path) | no |
| **B6** Chrome and Firefox at once, locally | `test:browser` runs its Chrome files and its Firefox files in two `bun test` processes under the one lock: one Chrome and one Firefox at a time, never more | an extension cycle's browser part from 129 s (without the full files) to about 92 s (the Chrome files) | nothing | no; amends DEC-219's "one browser run" to "one run, at most one browser of each kind"; the owner decides, since it adds load to the machine |
| **A1** `test:browser --changed` | the browser files chosen from `git diff --name-only` against `origin/main` plus the working tree. CLAUDE.md's mapping, plus: the relay's sign-in and OAuth code also runs the sign-in and fill files; the client's source also runs the extension's library scenarios (`extension.browser.test.ts` builds the client); `test/`, `scripts/`, a `package.json`, `bun.lock`, the pins and any path no rule names run everything. The one-time proofs (both harnesses, sweep, notifications, the canary) run locally only when their own paths change | about 18 s on a run without filters (the proofs); for a relay change 217 s to 12 s against an agent that runs everything. Its real value: the agent no longer picks filters | nothing (CI runs everything) | no |
| **A1** the inner loop without the full files | the rule: while iterating, `test:browser --changed --no-full`; once before opening the pull request, the same without `--no-full` | 54 s per extension cycle | nothing | no, but the rule is the owner's: the full files then run once per pull request locally, and after the merge on main (browser-full.yml) |
| **B4** test clocks (unit) | merge the two idle-timeout cases; fake timers for the late hello; a test-only `/healthz` deadline; 100 ms in `ui.test.ts:417` | about 5.5 s of CPU, under a second of wall after B5 | about 5.5 s of the fast job's CPU | no |
| **C7** `ciOnly` | a helper (`test/ci-only.ts`, `test.skipIf(!process.env.CI)`), used for PowerShell's command and the lock's real-process cases; `verify` prints how many it left out ("3 tests run on CI only"). CI sets `CI=true` and runs them | 3 to 4 s of CPU and two real-process tests less on a loaded machine; no wall after B5 | nothing | no |
| **A2** no browser jobs for docs | `scripts/ci-changes.sh` writes a second output: `browser=false` when a pull request changes only `kb/` and Markdown files (no browser test reads a `.md`; the fast job still runs, since unit tests read the docs) | nothing | a docs pull request's checks 3 min to about 35 s. 5 of the last 100 merged pull requests were docs only (another 5 kb only, already skipped) | yes: a docs-only pull request merges without a browser run |
| **A3** Chrome smoke and full tiers | `*-full` files for Chrome as for Firefox, run nightly and on main: candidates whose code has been quiet, e.g. the restart scenario (6.8 s), the notification handovers (`:1608` to `:1731`, about 9 s), the store package's navigation (about 4 s) | nothing (local runs everything, or with A1 the inner loop) | Chrome A 60 s to about 40 s | yes: those tests no longer run before a merge. **Recommended: not now**: after B6 the checks take about 1.5 minutes, and the extension's code changes weekly |

**Expected, after pull requests 1 to 5:**

| Cycle | Today | After |
| --- | --- | --- |
| an agent's cycle for a change to the extension (`verify` plus the browser files for it) | 79 + 183 = 262 s, about 4.4 min | 13 + about 87 s (Chrome and Firefox at once, without the full files, shorter waits) = about 1.7 min; about 2 min with one browser at a time |
| the same, once before the pull request (with the full files) | 262 s | about 1.8 min with both browsers at once, 3 min with one at a time |
| an agent's cycle for a change to the relay | 79 + 12 = 91 s | about 25 s |
| a pull request's CI checks | about 3 min 10 s (the browser job) | about 1 min 25 s (Chrome A) |
| the fast job | 1 min 36 s | about 35 s |

## Pull requests, in order of value

Each pull request stands alone and can be merged in any order after the first; the
order is the saving per hour of work. Each states its before and after with the same
measurement as above.

1. **`bun test --parallel`** (B5). `verify` runs `bun test --parallel`; nothing else in
   the script changes. Before the merge: ten local runs and five CI runs green, also
   with `--randomize`; any test that shares a port, a file or an environment variable
   across files gets its own (`BUN_TEST_WORKER_ID`). The idle-timeout probes of
   `request-path.test.ts` get their deadline here, since a loaded machine is where they
   hung. Saves 66 s of every local `verify`, about 60 s of the fast job. No required
   check changes.
2. **CI's browser job in three** (B6): Chrome A, Chrome B, Firefox; `verify` needs all
   four test jobs and still passes only when all passed; the kb-only short cut in each.
   `scripts/test-browser.ts` gets the selection (`--only-firefox`, or a file list) and
   its tests. A pull request's checks: about 3 min 10 s to about 1 min 35 s. The
   required check keeps its name, so no ruleset change.
3. **`test:browser --changed`** (A1): the mapping as a table in `scripts/test-browser.ts`
   with its unit tests (every browser file is reached by some path; an unknown path runs
   everything), the one-time proofs on change, and the rule in CLAUDE.md: the inner loop
   with `--changed --no-full`, everything once before the pull request. The rule's text
   is the owner's to approve.
4. **The browser files' fixed waits** (B6): the extension's test build gets settings for
   its delays, one test per delay keeps the shipped value (shown to fail when the
   shipped value changes); restarts wait for the new worker; negative waits get a
   barrier. `firefox-smoke` launches one Firefox. First the recurring hang of
   `extension.browser.test.ts:3145` (three times to its 20.6 s timeout). Every test name and `expect()` stays;
   the PR lists each wait it removed with its seconds. About 10 s on Chrome, 10 s on
   Firefox.
5. **Chrome and Firefox at once, locally** (B6): only with the owner's yes (DEC-219
   amended, a new DEC). `test:browser` starts two `bun test` processes under its one
   lock, prints each one's output as a block, and fails if either fails. About 36 s per
   extension cycle.
6. **The unit suite's small items** (B4, C7): merge the idle-timeout twins (delete
   `relay.test.ts:1010`), fake timers for the late hello, `healthStoreTimeoutMs`,
   `ui.test.ts:417` at 100 ms; `ciOnly` for PowerShell and the lock's real-process
   cases, with the count printed by `verify`. CPU more than wall.
7. **Owner's decisions, if wanted:** A2 (no browser jobs for a docs-only pull request)
   and A3 (Chrome smoke and full tiers; recommended not now).

## Tasks

- [x] 1. `verify` with `bun test --parallel`; ten local and five CI runs green, also
  randomized; deadlines for the idle-timeout probes of `request-path.test.ts`
  (pull request 287: 12 local and 3 CI runs green, not randomized, see below)
  - Open (2026-12-19): `bun test --parallel --randomize` fails 2 to 3 tests that
    change from run to run (seen: the Firefox recorder and test-hooks build tests,
    the GitHub sign-in PKCE test); the same seed fails them without `--parallel`, so
    the order dependence is in the tests. Not fixed in PR 1; `verify` does not randomize.
- [x] 2. CI's browser job split into Chrome A, Chrome B and Firefox; `verify` over all
  test jobs; `test:browser` selects a browser's files
- [x] 3. `test:browser --changed` with its mapping and tests; the one-time proofs on
  change; the inner-loop rule in CLAUDE.md (the owner approves its text)
- [x] 4. The browser files' fixed waits: the test build's delay settings, one test per
  shipped value, restarts and negative waits; one Firefox in `firefox-smoke`.
  The hang of `:3145` (the panel's "no WebMCP" after a click with AI access off)
  did not come back in 218 runs made to find it (168 on CI's runners, 50 here
  under load): its wait now waits for the click's content script first and, if
  either does not come, says which and what the panel and the worker saw
- [x] 5. Chrome and Firefox files at once in a local run (only with the owner's yes, a
  new DEC amending DEC-219)
- [x] 6. The unit suite's small items: the idle-timeout twins merged, fake timers for
  the late hello, the `/healthz` deadline, `ui.test.ts:417`; `ciOnly` with its count
  (pull request 289: the relay's idle-timeout test kept, it streams and the hardening
  test does not; the `/healthz` deadline and the `ciOnly` count left out)
- [x] 7. The owner's decisions on A2 (docs-only pull requests without browser jobs) and
  A3 (Chrome tiers): A2 built (pull request 292, DEC-240); A3 not built, see below

## Outcome, 2026-12-19

All in main: pull requests 287 (`--parallel`), 289 (unit items), 290 (CI's browser job in
three legs), 291 (`test:browser --changed`), 292 (docs-only without browser jobs), 294
(Chrome and Firefox at once locally, DEC-242) and 296 (the browser files' waits).

| | Before | After |
|---|---|---|
| `bun run verify`, local | 79 s | 11 to 15 s |
| CI's fast job | 1 min 36 s | 35 to 41 s |
| CI, a whole pull request | about 3 min 10 s | about 1 min 40 s; docs only about 45 s |
| `test:browser extension fill firefox`, quiet machine | 184 s | 98 s (parallel; `--serial` 185 s) |

The parallel run's cost on the M1 Pro, quiet: peak load 19.2 against 14.7, CPU 47 % against
34 % on average, the test browsers' memory 8.6 GB against 6.2 GB (summed per process), no
memory pressure. With several agents running at once the machine sat at a load of 90 to 140
whichever mode; that load comes from the agents, not from the parallel browsers.

Open:

- `bun test --parallel --randomize` fails 2 to 3 tests that vary per seed (order
  dependence in the tests, task 1's note).
- Two handshake unit tests wait a fixed 30 ms (raised from 5 ms and `sleep(0)` in pull
  request 287 after failing once under load): `packages/tab-mcp-client/test/handshake.test.ts`
  ("a page that mirrors … says hello") and `packages/tab-mcp-extension/test/handshake.test.ts`
  ("the extension's state reaches TabMcp.extension; …"). They should wait for their event.
- The DEC-223 hang (`extension.browser.test.ts`, "the library's tools come after the click")
  did not come back in 218 runs; its cause is unknown, and its wait now reports which step
  failed and what the panel and the worker saw.
- A3 (Chrome smoke and full tiers) would take about 19 s of extension tests out of the
  required check to save 7 to 12 s per pull request: not built. Measure again before
  reconsidering.
- The nightly `*-full` Firefox files still start one Firefox per test.

# Citations

- [Iteration 50: browser tests out of the default run](iteration-50-browser-tests.md)
- [The audit of the browser tests, 2026-11-22](/research/browser-test-audit-2026-11-22.md)
- [Decision log: DEC-218, DEC-219, DEC-220](/decision-log.md)
- [CI of main at 7bbb972 (pull request 284), run 50490378080](https://github.com/ractive/tab-mcp/actions/runs/50490378080)
- [CI of main at 525dfb1 (pull request 281), run 50486186344](https://github.com/ractive/tab-mcp/actions/runs/50486186344)
