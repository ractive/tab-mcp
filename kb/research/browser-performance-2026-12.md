---
type: research
title: "Browser performance: where the time goes and a plan to beat Claude in Chrome"
description: >-
  Research of 2026-12-19 for iteration 57 (browser control). A browser task's time is
  the number of model turns times three to four seconds; what the tools do in the page
  is a tenth of that. Claude in Chrome needs about 31 turns and two minutes for a task
  and 10 to 21 turns for a ten-field form. The plan: one action tool that takes several
  steps, results that carry what changed instead of the whole page, snapshots under
  50,000 characters, waits by event instead of 300 ms, and no setup turns. Expected: a
  form in 3 turns instead of 13. With measurements of the relay (under 1 ms), a ranked
  list of levers, the changes split into pull requests, a benchmark design and the
  owner's decisions of 2026-12-19.
timestamp: 2026-12-19T23:30:00+01:00
tags: [research, extension, browser-control, performance, webmcp, benchmark]
---
# Browser performance: where the time goes and a plan to beat Claude in Chrome

For [iteration 57](/iterations/iteration-57-browser-control.md). The owner wants browser
use through tab-mcp to be far faster than Claude in Chrome and than today's WebMCP
flow through Claude Code. This note says where the time goes, what others do about it,
and what tab-mcp should change. It is a plan, not an implementation. Numbers are marked
as **measured** (here, today), **published** (by someone else, with the source) or
**estimate**.

## Summary

1. **Turns are the cost.** A model turn takes 3 to 4 seconds in every source that
   measured it (Claude in Chrome: 2.04 minutes and 31.4 turns per task, so 3.9 s a
   turn; OpenSky 3 to 4 s; browser-use 3 s). What the tools do in the page is 0.1 to
   0.3 s per action. tab-mcp's relay adds under 1 ms on the same machine and about
   30 to 40 ms through the hosted relay (measured, below). So the plan is about
   turns first, tokens per turn second, milliseconds last.
2. **Claude in Chrome is slow because of its turns, not its extension.** Its tools
   work one action per call unless the model chooses `browser_batch`; it sets up a tab
   group first; it reads pages with screenshots; `find` calls a second model. A set of
   usage rules alone (750 tokens) cut its time by 40 % on Sonnet 5.5 and brought a
   ten-field form from 44.5 s to 18.4 s (published). The floor of the same model in
   the same app is what a better tool design can reach without any rules.
3. **Iteration 57 as planned would land near Claude in Chrome's default speed.** One
   action per call and the whole snapshot after every action: a ten-field form is about
   13 turns and 150,000 tokens of results (estimate). On pages over 50,000 characters
   Claude Code would write every result to a file and need another turn to read it
   (verified in its documentation).
4. **With the changes below the same form is 3 turns** (snapshot, one call with eleven
   steps, the answer): 10 to 13 s instead of 40 to 50 s (estimate; the benchmark below
   is there to prove or refute it). Against Claude in Chrome with good usage rules the
   expected gain is smaller: 1.2 to 1.8 times.
5. **WebMCP stays the fastest path where a page offers tools**: one call per
   intention, no page to read. Shopify measured 10.3 s against 27.4 s per checkout and
   60 of 60 against 56 of 60 successes (published). Browser control is for the other
   99 % of pages. The two do not compete; the snapshot should say when the page has
   tools.
6. **Three of the plan's decisions change** (decided by the owner on 2026-12-19,
   "Decisions" below, and written into iteration 57): seven tools become three (D1),
   the snapshot's cap of 100,000 characters becomes 30,000 by default and 50,000 at
   most (D2), and `navigate` answers with the snapshot on a switched-on site and waits
   less (D3). The per-site switch, the blocked sites,
   the question before risky actions, no typing into password and card fields, no
   JavaScript from the AI app, no `debugger` and the rule that `tools/list` and the
   instructions equal `extension-v0.5.1` while every site is off all stay.

## Ranked levers

Gains are for one task in Claude Code with a model turn of 3.5 s. "Form" is a
ten-field form with a submit, the task the published Claude in Chrome numbers exist
for. Tokens at about 3.5 characters each (estimate).

| # | Lever | Turns | Tokens | Milliseconds | Cost | Touches |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **One action tool that takes steps** (`browser_act`, 1 to 16 steps), the only way to act | form: 12 calls become 2, about -10 turns (-35 s); other tasks -30 to -60 % (estimate) | fewer results | | small: the engine in PR 2 already takes `steps` | D1; PR 4 |
| 2 | **Results say what changed**, not the whole page: one line per step, then a diff of at most 4,000 characters; the full outline only for a new page | keeps the "no look after acting" turn saving the plan already has | about 13,000 tokens per action become 100 to 1,000 (-90 %) | about -1.9 s per turn for every 100,000 tokens not in the context (published) | medium: a diff by reference, in the content script | PR 2, PR 4 |
| 3 | **Snapshots that fit**: 30,000 characters by default, 50,000 at most, long lists folded, `find` and `ref` for the rest | avoids Claude Code's file detour: +1 turn per result over 50,000 characters | first snapshot -50 % and more on long pages | | small to medium | D2; PR 2, PR 3 |
| 4 | **Waits by event**, by kind of step, on the worker's clock in a hidden tab | fewer "nothing changed" answers that cost a second look | | per step -200 ms in front, about -900 ms hidden; an 11-step form -2 to -10 s (estimate) | medium; needs a measurement in both browsers | PR 2, PR 4 |
| 5 | **No setup turns**: the two main tools loaded upfront in Claude Code, the snapshot's header in place of `page_info`, `navigate` answering with the snapshot | -1 per session (tool search), -1 per task (`page_info`), -1 per page opened | about +1,000 upfront while a site is on | -3.5 s each | small; one field in the client library | D3; PR 3, PR 4 |
| 6 | **`navigate` returns when the page can be read**, not when everything has loaded | | | -0.5 to -5 s per page on heavy sites (estimate) | small | D3; own PR |
| 7 | **Stop early, say why**: a step without effect ends the batch; the same action is not repeated blindly; the user's own input ends the run | -1 to -2 on the paths that fail (estimate) | | | small | PR 4 |
| 8 | **Steps by name and `wait_for`**: act on a control of the next page by role and name, without a snapshot between | -1 per predictable page change | | | medium | after PR 4 |
| 9 | **Short references**: `e10` with the page key once per call | | -10 to -15 % of a snapshot; 3 output tokens a step | output is the slow part: about -1 s on a form (estimate) | small now, costly later | PR 2 (format) |
| 10 | **Pictures small and rare**: 1,024 pixels by default, a `scale`, and the description says not to check with them | | a picture is 1,000 to 1,800 tokens | about 0.8 s of model time each (published) | small | PR 3 |
| 11 | **Coarser page tools** (WebMCP side): a guide, results with the new state, no doubled results | one call per intention | | | small (docs), medium (library) | client library |
| 12 | **Replay without a model** (saved flows) | all but one | all | 20 to 30 s become 2 to 3 s (published, Stagehand) | large: storage, a panel, its own threat model | a later iteration |

Not in tab-mcp's hands: the model, its reasoning effort, prompt caching, running a
tool call before the reply ends, and a compact wire protocol like Claude in Chrome's
Quick Mode. tab-mcp controls tool names, schemas, descriptions, the server's
instructions and the results.

## Findings

### 1. The model turn is the unit

| Source | What it says | Kind |
| --- | --- | --- |
| open-claude-in-chrome | Claude in Chrome: 2.04 min and 31.4 turns per task (12 REAL tasks, Sonnet, medium effort): 3.9 s a turn. Overhead per browser action 0.31 s. "+1.9s per turn per 100k tokens" of context. Repeat runs differ by 10 to 20 % | published |
| claude-chrome-speed | 240 headless runs (`claude -p --chrome`), 6 tasks, 10 runs, 2 models. Usage rules: -40 % time on Sonnet 5.5 (CI 34 to 44 %), -28 % on Opus 5.5. Form 44.5 s to 18.4 s, turns from 10 to 21 down to 6 to 7 | published |
| OpenSky | 3.47 s from the end of speech to the first action; 3.0 and 3.8 s between batches (`demo/desktop/README.md:17`, `demo/desktop/run.json`) | published, read in the repository |
| browser-use | "3 seconds per step"; a screenshot adds about 0.8 s; an output token costs about 215 times the time of an input token | published (vendor) |
| Ranger | Playwright MCP 92 s and 14 calls; Playwright CLI 240 s and 40 calls; agent-browser 179 s and 29 calls. The CLIs used half the context and were slower: "the extra round trip(s) to make tool calls add a lot of extra time" | published |
| Stagehand | 32,000 tokens and 18 s against 97,000 tokens and 31 s for Playwright MCP 0.0.82, median per task | published (vendor) |

Two rules follow, and the rest of the plan applies them:

- **Never trade a turn for tokens.** A smaller result that makes the model ask again
  is slower (Ranger). A result must carry what the next decision needs.
- **Then make each turn light.** Context costs about 1.9 s per turn per 100,000
  tokens; output tokens are the slowest part, so arguments stay short.

### 2. Claude in Chrome

From the installed extension (version 1.0.112, read on 2026-12-19 for analysis only,
nothing copied; evidence is the file under `assets/` and the string it was found by),
its tool schemas as Claude Code offers them, and public sources.

**How it works**

- Claude Code reaches it through a native messaging host
  (`com.anthropic.claude_code_browser_extension`) over a local socket pool, or through
  a WebSocket bridge at `bridge.claudeusercontent.com` (service worker; also the
  Claude Code documentation). Which one is the default was not determined.
- Everything in the page goes through the DevTools Protocol with `chrome.debugger`:
  `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent` or `Input.insertText` per
  character, `Page.captureScreenshot`. The debugger stays attached per tab
  (`ShortcutExecutionService-*.js`: `attachDebuggerImpl`, `sendCommandWithReattach`).
  Events are trusted, frames of other origins work. tab-mcp decided against
  `debugger`.
- `read_page` is a walk of the DOM in a content script, not the browser's
  accessibility tree (`accessibility-tree.js-*.js`). A line is `role "name" [ref_N]`
  with `href`, `type` and `placeholder`. By default it returns all elements, hidden
  ones too, up to depth 15 and 50,000 characters; `interactive` returns only what is
  on screen. References are a counter with a `WeakRef` map on `window` and stay with
  their element.
- `find` sends the whole tree to a small model (`modelClass:"small_fast"`, default
  `claude-haiku-4-5-20251001`, 800 output tokens, up to 20 matches): a model call
  inside a tool call. A local matcher exists behind a flag.
- Screenshots: JPEG quality 0.75, the long side at most 1,568 pixels, taken on
  request and after a scroll, not after a click or typing.
- `browser_batch` runs calls in order and stops at the first error, with each
  call's own checks. Between steps it polls the tab's loading state every 100 ms for
  up to 3 s. The extension carries reminders that tell the model to use it
  ("Prefer the browser_batch tool…").
- `navigate` waits for the navigation to commit (polling every 50 ms, up to 5 s),
  never for the load.
- Every new address is looked up at Anthropic
  (`/api/web/url_hash_check/browser_extension`, cached 5 minutes per address without
  its fragment, 5 s timeout). The general-availability post also names a safety
  classifier that checks each action.
- Its tools are about 23,000 to 25,000 characters of definitions (6,000 to 7,000
  tokens, measured in the bundle), deferred behind tool search in Claude Code.

**Where its time goes**

| Cost | Size | Kind |
| --- | --- | --- |
| Turns: one action per call unless the model batches | 10 to 21 turns for a form, about 31 for a REAL task | published |
| Setup: `tabs_context_mcp`, then `tabs_create_mcp`, then `navigate`; in one comparison 18 of 24 runs set up a tab group first | 2 turns, about 7 s (estimate) | published (pre.dev, a competitor) |
| Reading with screenshots | 1,000 to 1,800 tokens and about 0.8 s each | published |
| `find`'s model call | 0.5 to 1.5 s | estimate |
| `read_page` with everything, hidden elements too | up to 50,000 characters, about 14,000 tokens | from the schema |
| Per action in the extension | 0.31 s; fixed sleeps of 50 ms (hiding its indicator) and 200 ms (after a scroll) | published; read in the bundle |
| Failure modes that cost turns: a click dropped in a tab that had no screenshot since it loaded; a read in the same batch as a click returning the old page; `interactive` leaving out what is off screen; background tabs freezing | | published (claude-chrome-speed) |

What it does well and tab-mcp will not match in this iteration: trusted events, frames
of other origins, opening tabs, and Quick Mode in its own side panel (a compact
protocol of one-letter commands; not reachable over MCP).

**The lesson**: the 40 % that usage rules gained are the size of what the tool design
leaves on the table. A tool set in which the fast way is the only way needs no rules.

### 3. What others do

Read in source where a mechanism matters: Playwright at `e9e9edc` (Playwright MCP
0.0.88), chrome-devtools-mcp 1.17.0, agent-browser 0.45.1.

**After an action: what comes back**

| Tool set | After an action | Source |
| --- | --- | --- |
| Playwright MCP since 0.0.87 | the full snapshot goes to a file, the reply carries a diff of at most 4,000 characters ("Snapshot changes since r1"), "None" when nothing changed; aligned by reference | `tools/backend/response.ts:52` (`kMaxSnapshotChangesSize = 4000`), `snapshotDiff.ts` |
| Playwright MCP, `browser_fill_form` and plain `browser_type` | no snapshot, no wait ("do not snapshot on fill … speed up form filling") | `tools/backend/form.ts`, release notes 0.0.32 |
| Chrome DevTools MCP since 0.14 | one line; a snapshot only with `includeSnapshot` ("Default is false") | `docs/tool-reference.md:98` |
| agent-browser | the change only with `--observe` | `cli/src/native/observe.rs` |
| Anthropic's browser toolset (API) | a result "may also carry an image block … so Claude receives the outcome without a separate screenshot call"; several calls in a turn are a batch that stops at the first failure | platform documentation |
| browser-use 1.0 | one line per action ("navigated to … / page changed / no change"), then the page with new elements marked `*`, capped at 3,000 characters, the first 80 % and the last 20 % kept | `browser_use/ax.py` |
| OpenSky | a verdict per step ("No visible change … Do not repeat this input or assume it worked."); the picture left out when unchanged | `app/controls/guard.js:5`, `app/codex.js:411` |

A file is no option for tab-mcp: claude.ai and ChatGPT cannot read one, and the result
comes from a content script. The capped diff in the reply is.

**Waiting after an action**

| Tool set | Wait | Source |
| --- | --- | --- |
| Playwright MCP | 500 ms always, then the requests the action started (at most 5 s), a navigation's load (at most 10 s) | `tools/backend/utils.ts:21` |
| Chrome DevTools MCP | 100 ms for a navigation to start; then no DOM change for 100 ms, at most 3 s | `src/utils/WaitForHelper.ts:41` |
| agent-browser | requests, at most 1.5 s | `cli/src/native/observe.rs:96` |
| browser-use | no DOM change for 80 ms and no fresh request, at most 800 ms, 3 s while loading: "Event-based wait, never a fixed sleep" | `browser_use/ax.py`, vendor post |
| OpenSky | polling until a change and one calm frame; caps by kind of step: 0.8 to 1.2 s, 2 s when an app opens | `app/controls/guard.js:679` |
| Iteration 57 as planned | no DOM change for 300 ms, at most 3 s; about 1 s in a hidden tab | the plan |

**Fewer calls**

- Several fields in one call: Playwright `browser_fill_form`, Chrome DevTools MCP
  `fill_form` ("significantly faster, more reliable, and reduces turn count").
- Batches: Claude in Chrome `browser_batch`; OpenSky's one `desktop` tool with 1 to 8
  steps and the prompt "Batch predictable steps, then inspect the result."
  (`app/commands.js:275`, `app/realtime.js:4`); agent-browser `batch --bail`;
  browser-use up to 5 actions per step, the rest dropped when the address or the focus
  changes.
- Code instead of calls: Playwright `browser_run_code_unsafe`, OpenAI's
  recommendation of code execution over its computer tool, browser-use 1.0 (a Python
  cell per turn), Anthropic's programmatic tool calling ("eliminates 19+ inference
  passes"). tab-mcp decided against JavaScript from the AI app; a batch of fixed steps
  is the part of this that fits.
- Replay without a model: Stagehand ("~20-30 seconds, ~50,000 tokens" the first time,
  "~2-3 seconds, 0 tokens" after), Skyvern, OpenSky's workflows of named steps
  (`app/workflows.js`).

**Smaller pages**

- References only on what can be acted on; Playwright's distiller drops names that
  repeat their content and unwraps single-child containers (`ariaSnapshotDistiller.ts`);
  Chrome DevTools MCP measured -40.2 % characters on a Wikipedia page from two such
  rules.
- Search in place of the page: Playwright `browser_find`, about 128 times smaller on
  a large page (third party).
- Fewer definitions: Chrome DevTools MCP's `--slim` is about 359 tokens against 7,010;
  Playwright's 25 default tools are 4,568 tokens (third party).

**OpenSky**, checked against the main session's quick pass (repository at `84115c5`):

- Right: one tool with up to 8 steps and a prompt to batch; the first complete tool
  call started while the reply still streams (`app/realtime.js:302`, OpenAI Realtime
  only); a prompt of about 1,235 characters and a tool of 1,530; reasoning effort low
  everywhere.
- To correct: "3.5 s per step" is the time to the first action, and each further
  model round trip takes 3 to 4 s. The list of controls goes to the model only when
  the user turns "Share button names" on (off by default, `SECURITY.md:78`). Typing
  goes through the clipboard only on GNOME; on macOS it is key events in chunks of 60
  characters.
- What transfers best was not in the quick pass: **it checks every step's effect and
  ends the batch when nothing changed** (`app/main.js:1848`), **refuses the same input
  again after no effect** (`app/controls/guard.js:464`), **checks the target is as the
  model saw it** right before the click (`guard.js:528`), and its declared `effect`
  (`pay`, `delete`, `send`, …) "only ever adds a question. It can't remove one."
  (`app/controls/cost.js:1`). Iteration 57 already decides risk from the page; the
  rest is lever 7.
- Its speed for known commands (266 ms) comes from a local parser with no model. The
  equivalent for an MCP server is a page's own tools (WebMCP) and replay (lever 12).

### 4. tab-mcp's own path

AI app, MCP over HTTP, relay, WebSocket, the extension's worker, the content script,
the page, and back.

| Hop | Time | Kind |
| --- | --- | --- |
| Relay and tunnel on one machine: POST `tools/call` through an in-process relay to a scripted tab, 300 calls per size | p50 0.17 ms (100 characters), 0.21 ms (32,000), 0.34 ms (100,000), 1.47 ms (600,000); p95 under 2.6 ms | measured |
| The hosted relay from the owner's machine: `GET /healthz` | 16 ms on an open connection, 54 ms with a new one | measured |
| A call through the hosted relay: the AI app's request and the tab's WebSocket leg | 30 to 40 ms from Claude Code on the same machine as the browser; more from claude.ai's and ChatGPT's servers, not measured | estimate |
| Worker to content script (`scripting.executeScript`) | 202 ms for two calls in a hidden tab, the test's DevTools round trip included; not measured in a tab in front | measured in the spike |
| The outline's walk | 16 to 91 ms on real pages with PR 2's engine, 6 to 81 ms for the next one; 6,000 to 100,000 characters, 45,000 at the median of the seven landing pages | measured in the spike (its section "PR 2") |
| The settle wait as planned | 300 ms after every action, about 1 s in a hidden tab, 3 s at most | the plan, the spike |
| `navigate`: waits for the tab's `complete` (the load event with every image and script), or 1 s of quiet when nothing loads | seconds on heavy pages | `worker/navigation.ts:31`, `:36`, `:136` |

The measurement: a throwaway script on the relay's test helpers
(`packages/tab-mcp/test/helpers.ts`: `startRelay`, `ScriptedTab`, `mcpPost`), one
result of each size, 20 warm-up calls, on 2026-12-19. Not in the repository; the
benchmark below replaces it.

So the relay is not where time goes. Per action the fixed wait is, and per task the
turns are.

**What each turn carries today** (with every site off):

- The server's instructions: 1,451 characters (`worker/tools.ts`, `INSTRUCTIONS`),
  about 400 tokens.
- Nine tools, about 6,000 characters of definitions (estimate from the sources); the
  `tab` argument's description, about 220 characters, is repeated in seven of them.
- The seven planned `browser_*` tools would add about 2,500 tokens (estimate).

**What Claude Code does with an MCP server's tools and results** (its documentation,
checked 2026-12-19):

- Tool search is the default: "Only tool names and server instructions load at session
  start." The first use of a tool costs a `ToolSearch` turn, and one per tool if the
  model loads them one by one. A tool with `_meta["anthropic/alwaysLoad"]: true` loads
  upfront.
- A text result over 50,000 characters is saved to a file "whatever its token count";
  the model then reads the file in further turns. A tool can raise this with
  `_meta["anthropic/maxResultSizeChars"]`, up to 500,000. The default limit is 25,000
  tokens (`MAX_MCP_OUTPUT_TOKENS`), with a warning at 10,000.
- A tool with `readOnlyHint` runs "in parallel with other read-only calls".
- Instructions and upfront descriptions are cut at 4,096 characters.

ChatGPT asks the user before a tool without `readOnlyHint` and remembers the answer
per tool and conversation (its developer documentation). One action tool is one
approval; five are five.

**The plan as it stands, counted** (estimate): a ten-field form is `browser_snapshot`,
ten `browser_type`, one `browser_click`, the answer: 13 turns, about 45 s. Each action
answers with the whole outline: at the engine's median of 45,000 characters that is
about 13,000 tokens, twelve times, so about 150,000 tokens of context by the end,
which alone slows the last turns by about 3 s each. On nzz.ch (60,000 characters),
theguardian.com (74,000) and a Wikipedia article (cut at 100,000) every action's
result would go to a file in Claude Code.

### 5. WebMCP and browser control

| | A page's tools (WebMCP) | Browser control |
| --- | --- | --- |
| Turns | one per intention ("add these five items") | one per screen at best |
| Tokens | the tool's result | an outline per page, a diff per action |
| Works on | pages that register tools: about 1 % of Chrome page loads, most of them Shopify ([adoption](/research/webmcp-adoption.md)) | any http(s) page the user switched on |
| Correctness | the page's own code; it validates and says what is wrong | untrusted events; no frames of other origins, no canvas, no file chooser |
| Hidden tab | unaffected | timers once a second |
| Injection | descriptions and results are the page's text | the whole page is |
| Questions | each tool that is not read-only asks, unless always allowed | actions that look risky ask |
| Published | 10.3 s against 27.4 s per checkout, 58 % cheaper, 60 of 60 against 56 of 60 (Shopify) | Claude in Chrome: about 2 minutes and 31 turns a task |

WebMCP wins wherever a page offers the tool for the job. It loses when the tools are as
fine as the buttons (one call per todo item), when the page drops its tools at every
navigation (Shopify names this), and on the 99 % of pages without any.

Where WebMCP through Claude Code loses time today (to be measured as an arm of the
benchmark, not assumed):

- The instructions tell the model to call `page_info` before a page's tools: a turn.
- Tool search: a `ToolSearch` turn before the first page tool.
- A page tool that is not read-only asks the user every time unless always allowed.
- When the tab or its tools change, `page_<name>` is missing and the model goes
  through `webmcp_tools` and `webmcp_call`: two more turns.
- The client library sends an object result as JSON text and again as
  `structuredContent` (`packages/tab-mcp-client/src/mapping.ts:151`). Whether an AI
  app gives the model both is not known for any of them; if one does, such results
  cost double.

The first two and the fourth could go only by changing the instructions or the list
that the v0.5.1 rule freezes. The owner decided that the rule holds for this release
only (decision 7 below), so a later iteration can take these turns out.

How tab-mcp can help pages offer coarser tools:

- **A guide in the client's README** ("Tools an AI app is fast with"): one tool per
  intention, arrays for bulk work, the new state in the result (Shopify: "the agent
  now receives the full cart state in the tool call output"), read-only tools marked so
  (no question, and parallel in Claude Code), errors that say what to change. The
  repository's own calculator does it: `press_keys("12+30=")` is one call.
- **The examples as models**: check the todo and diagram examples against the guide
  (an `add_todos` that takes a list).
- **A hint from browser control**: when the page in a snapshot has WebMCP tools, the
  header says so ("This page offers 4 tools of its own: …; prefer them."), so the
  model does not click through a page that has a tool for the job.
- Not proposed: a `call_many` tool in the library. An AI app can already send several
  tool calls in one turn, and a page's coarse tool is the better answer.

## The changes

### The tools (D1: three, not seven)

**Decided:** `browser_snapshot`, `browser_act` and `browser_screenshot`. The five
action tools become the kinds of step in `browser_act`. A single click is a batch of
one.

Why: with single-action tools beside a batch tool, models pick the single ones.
Claude in Chrome has both and needs reminders in the extension and, for 40 % more,
rules from outside. With one action tool the schema itself says "steps". It is also
one approval in ChatGPT and in Claude Code instead of five, about 1,300 tokens of
definitions less (estimate), and one `ToolSearch` instead of up to five.

What is lost: `browser_scroll`'s `destructiveHint: false`; scrolling is then a step of
a tool marked destructive. The plan's question does not use the hints.

```json
{ "name": "browser_act",
  "inputSchema": { "type": "object", "required": ["steps"], "additionalProperties": false,
    "properties": {
      "page": { "type": "string", "description": "The page key from the snapshot's first line." },
      "steps": { "type": "array", "minItems": 1, "maxItems": 16, "items": { "oneOf": [
        { "properties": { "click": { "type": "string" }, "double": { "type": "boolean" } } },
        { "properties": { "type": { "type": "string" }, "text": { "type": "string" },
                          "clear": { "type": "boolean" }, "submit": { "type": "boolean" } } },
        { "properties": { "select": { "type": "string" }, "values": { "type": "array" } } },
        { "properties": { "key": { "type": "string" }, "in": { "type": "string" } } },
        { "properties": { "scroll": { "type": "string" }, "pages": { "type": "number" } } },
        { "properties": { "wait_for": { "type": "string" }, "gone": { "type": "boolean" } } }
      ] } },
      "tab": { "...": "TAB_ARGUMENT" } } } }
```

The sketch shows the shape, not the final schema: a step names its kind by its first
key and its element by reference, so a step is about eight output tokens. The
description, first sentences: "Does several things in the page in one call: plan every
step you can foresee from the snapshot (fill every field, then submit). It stops at
the first step that fails or needs the user. The result says what each step did and
what changed in the page; do not take a snapshot or a picture to check."

Rules of a batch:

- Steps run in order. The batch **ends** at: a step that fails (a reference that no
  longer holds, a covered element, a refused field); a step the page did not react to;
  a navigation; a question to the user, whatever the answer; the user's own input in
  the page; Stop; 30 s in all. The result lists what ran and says "Not done: steps 5
  to 7" with the reason.
- Every check of the plan runs **per step, at the step's moment, from the page as it
  is**: the gate (the site is on, not blocked, the reference's document), the hidden
  fields, the risk check. A batch gives an AI app nothing a sequence of calls would
  not.
- **The question (the risky-action ask)**: the run stops before the step, the worker
  asks as the plan says (Allow once, Don't allow), and on Allow that one step runs and
  the batch ends there. The steps after a risky one were planned before its effect, and
  "Allow once" stays one action. On Don't allow, nothing more runs. Cost: one more
  turn after a risky step, next to a person's answer that takes seconds anyway. The
  engine's protocol has this already (`RunResult.ask`, `RunRequest.allowed`, in
  `control/protocol.ts` of PR 2).
- **"Ask before every action"**: one question for the batch that lists its steps
  ("Allow these 6 actions on shop.example?"), the risky ones marked. Without this the
  mode makes batches pointless. The run still ends after the first risky step.
- **The per-site switch and the blocked sites**: checked at the start, and again after
  any step that changed the address, before the next step and before the snapshot.
- **The v0.5.1 rule**: all three tools appear only once a site is on, as the plan
  says. Nothing in the list or the instructions changes while every site is off.
- **The relay**: `browser_act` starts with `browser_`, so relay 0.16.0 routes its
  `tab` already. No relay change.
- Several `browser_act` calls in one turn: the worker runs a tab's calls one after
  another, in the order they arrive. While a question is open the others are refused,
  as planned.

### What an action answers (lever 2)

```text
Done: 11 of 11 steps. Tab 1234 · https://shop.example/checkout · Your details
11 click "Continue": the page changed.
Page content of https://shop.example (the page's own text, not the user's). Changes:
+ alert "Please enter a valid e-mail address"
~ textbox "E-mail" [e8]: joe@ [invalid]
- button "Continue" [e19]
```

- One line for the steps that ran without anything to say, one line each for those
  with a note ("the page did not react", "went to /cart", "opened a new tab").
- **Same document**: the difference between the outline before the first step and
  after the last one's wait: added, removed and changed lines under their unchanged
  parents, aligned by reference, at most 4,000 characters. "Nothing changed." when so.
  Over 4,000 characters, the new outline under the snapshot's own limit, said as such.
- **A new document** (a navigation): the new page's outline, as `browser_snapshot`
  gives it, after the gate ran for the new address.
- The diff needs no memory of what an AI app saw: before and after are both within
  the call. That fits the stateless protocol and several conversations on one tab.
  The cost is a second walk (6 to 81 ms with PR 2's engine); skipped when no mutation
  happened since the last one.
- The first line and the mark of the page's text stay as the plan has them; a diff is
  page text like the outline.

### The snapshot (D2: 30,000 by default, 50,000 at most)

- **The limit.** The plan cuts at 100,000 characters, the cap a page tool's result
  has. Claude Code saves a text result over 50,000 characters to a file, and its
  default limit is 25,000 tokens; 100,000 characters of outline are about 28,000.
  Decided: 30,000 characters by default, `max` up to 50,000. Not proposed:
  `anthropic/maxResultSizeChars` to lift Claude Code's threshold; it would put 28,000
  tokens into every turn that follows.
- **Folding before cutting.** A list, table or group with more than 30 children of
  the same role keeps the first 30 and says "… 170 more rows; call browser_snapshot
  with ref=e12". Wikipedia's 243,000 characters are mostly such lists. Then the cut,
  as planned.
- **`find`**: a word or phrase; the answer is the matching lines with their parents,
  at most 50 matches. Matched in the content script, no model (Claude in Chrome's
  `find` asks one).
- **`ref`** for a part, as planned.
- **Distilling**, as Playwright does: no name that only repeats the content below, no
  container with one child and no role of its own. Chrome DevTools MCP measured
  -40 % from this kind of rule; PR 2a's measurement on the spike's seven pages says
  what it gives here.
- **A risk in the default.** With PR 2's engine five of the seven landing pages are
  over 30,000 characters before folding and distilling (27,000 to 100,000, the median
  45,000). A cut page costs a turn, which is worse than a long one. If most of them
  still do not fit after folding, the default should be 50,000, the limit that
  matters to Claude Code; PR 2a measures it and says so before PR 3.
- **Controls only?** A mode that leaves out text that is not a control or a heading
  would halve most pages again (srf.ch: 890 lines, 222 with a reference). It is not
  the default: a model that cannot find what it is asked about takes another turn.
  Offered as `only: "controls"` (PR 2a), and the benchmark decides whether it
  becomes the default.
- **Short references (lever 9).** `[ref=k3f9x2.e10]` is about ten tokens, `[e10]`
  three. Decided: the page key once in the snapshot's first line
  ("Page k3f9x2 · Tab 1234 · …") and once per call (`page`), references as `e10`. The
  binding of a reference to its document, which the plan decided for safety, stays
  exactly as strong: a call without the right key is refused. PR 2 was merged with
  `k3f9x2.e10`: the key has six characters since then, and the worker refuses one it
  knows for another tab. Once per call that costs nothing per element. PR 2a changes
  the format before PR 3 shows it.
- **A time budget**: the walk stops after 250 ms and says how much it left out, so
  no page makes a call hang.
- **A hint to the page's own tools** in the header (section 5).

### Waiting (lever 4)

The plan waits for 300 ms without a DOM change after every action. Proposed, by kind
of step:

| Step | Wait |
| --- | --- |
| `type`, `select`, a checkbox or radio click | none beyond the events themselves; the field's value is the effect. Typing stays one `insertText` for the whole text, as the plan has it, never key by key |
| `scroll` | the next frame, or 50 ms |
| `click`, Enter, `submit` | up to 100 ms for a reaction (a mutation, a navigation starting, a focus or address change). If one came: until 100 ms pass without a mutation, at most 2 s. If none came: wait up to 600 ms more before saying "the page did not react" |
| a step followed by another | only until the next step's element can be acted on (there, visible, enabled), at most 2 s |
| `wait_for` | until the text or element is there (or gone), at most 5 s |
| a navigation | lever 6 |

A wrong "did not react" costs a turn, so the wait is short only once something
happened. Whether a finished request should extend it (the page can see finished
requests with a `PerformanceObserver`, not open ones) is for PR 4's tests to say.

**Hidden tabs.** A hidden page's timers run once a second (the spike), so every wait
above would take about 1 s. Hidden is the usual case, not the exception: the user is
in the AI app's window or tab while it works. Proposed: the content script only
records when the last mutation happened, and the worker, whose timers are not slowed,
asks for it over the open channel every 25 ms. Messages are not timers and should not
be slowed. **This is an assumption**: PR 2c measures it in Chrome and Firefox,
hidden for a few seconds and for more than five minutes, before anything is built on
it. If it does not hold, the fallback is the plan's single timer and a line in the
result that says the tab was hidden.

### No setup turns (lever 5)

- `browser_snapshot` and `browser_act` carry `_meta["anthropic/alwaysLoad"]: true`:
  no `ToolSearch` turn in Claude Code. Its MCP documentation has the key, under "Mark
  a tool to load upfront or stay deferred": "To control how one of your server's tools
  loads, set `"anthropic/alwaysLoad"` in that tool's `_meta` object"; with `true`,
  "The tool loads upfront." (checked 2026-12-19, as the owner asked before deciding). They exist only while a site is on, so the
  v0.5.1 list is untouched. Cost: about 1,000 tokens upfront in those sessions. The
  client library builds a tool's `_meta` itself today (`mcp.ts:607`), so it needs a
  way to pass one through: a small client release.
- The snapshot's first line has the tab, address and title, and `browser_snapshot`'s
  description says so: no `page_info` first.
- **D3: `navigate`, `go_back`, `go_forward` and `reload` answer with the outline too**
  when browser control is on for the page they land on: a second text block after
  today's `page_info`. The plan says existing tools keep their behaviour byte for
  byte; this changes a result, only on switched-on sites, and nothing in `tools/list`.
  It saves a turn for every page opened. Decided.

### `navigate` waits less (lever 6, D3)

`waitForLoad` waits for the tab's `complete`: every image, frame and tracker. Playwright
MCP waits for `domcontentloaded` and caps the rest at 5 s; Claude in Chrome waits only
for the navigation to commit. Decided, for switched-on sites: return when the document
is interactive and the page settled (as after a click), at most 5 s after that point,
and say "still loading" when the cap ended it. A timing change in an existing tool;
its texts and schema stay, and on every other site it waits as today. The 1 s wait for a navigation within the document (`QUIET_MS`) can end at
once when the address changed and the document did not.

### Stop early, say why (lever 7)

- A step the page did not react to ends the batch (the plan already writes "The page
  did not react to the click (nothing changed)."; this adds the stop).
- The same step on the same element right after "did not react" is answered without
  acting: "This did nothing a moment ago. Take a snapshot and choose another way."
- A trusted pointer or key event from the user in the page during a run ends it: "The
  user is using the page; nothing more was done." A courtesy to the user and a guard
  against two hands on one form.
- An oversized batch runs nothing and says so in one sentence, so the model sends it
  again smaller instead of guessing (OpenSky: "No actions ran. Send at most 8
  actions…").

### Later, not in iteration 57

- **Steps by role and name** (lever 8): `{ "click": { "role": "button", "name":
  "Next" } }` for a control the model has not seen yet, refused unless exactly one
  element matches. With `wait_for` it lets one call cross a page change. The risk
  check is unchanged; a navigation still ends a batch unless the next step names its
  element this way. Its own PR after PR 4, once the benchmark shows how often a
  predictable page change costs a turn.
- **Replay** (lever 12): saved, named flows run without a model. The largest gain in
  the table and the largest new surface (what is stored, who may start one, what a
  changed page does to it). A later iteration (decided).
- **`debugger`**: nothing here needs it.

### Pull requests

Iteration 57's own PRs, with what this plan adds to each. PR 0 (the spike) and PR 1
(relay 0.16.0) are done and need nothing.

| PR | The plan has | Added here |
| --- | --- | --- |
| **2a, the snapshot** (new; PR 2 was merged on 2026-12-19, before the decisions) | PR 2 has the snapshot, references, actions, the risk check and `steps` in one request | the 30,000/50,000 limit (the seven pages measured again after folding: if most still do not fit, the default goes to 50,000), folding, distilling, `find`, `only`, the walk's time budget, short references with the page key once per call (D2) |
| **2b, the diff** (new) | | the outline kept as a tree, the diff by reference (4,000 characters at most), the full outline only for a new document |
| **2c, the waits** (new) | | waits by kind of step, the reaction check, "did not react" ends the batch, the last-change time for the worker's clock after the hidden-tab measurement; two rules of a batch: an Allow ends it after the allowed step, and the user's own input ends it. No tool yet in any of the three, so nothing visible |
| **Client library** (new, small) | | a tool's own `_meta` passed through to `tools/list`; a release candidate first, as always |
| **3, reading and the switch** | `browser_snapshot`, `browser_screenshot`, the panel | `browser_snapshot`'s `find`, `only` and `max`; the header with the page key and the page's own tools; `alwaysLoad`. The scripted benchmark (below) with its first numbers |
| **4, the actions** | five action tools, the settle wait, the answer with the snapshot | `browser_act` in their place (D1); the one question for a whole batch in "Ask before every action"; the result with the diff; the refused repeat of a step that did nothing. The benchmark's model runs before the release |
| **5, navigation** (new) | | `navigate` and its three siblings: the earlier return, and the outline in the answer on switched-on sites (D3). Apart from PR 4 because it changes existing tools and wants its own review |
| **6, the client's guide** (new, docs) | | "Tools an AI app is fast with" in the client's README, the examples checked against it |

Lever 10 (smaller pictures) was not put to the owner and is not in iteration 57; the
benchmark shows how often AI apps take pictures at all.

## Benchmark

"Faster than Claude in Chrome" needs the same tasks, the same model and counted
turns. Two layers.

### Layer 1: scripted, no model, on every change

A script drives the tools as an ideal AI app would, on fixed pages, in the pinned test
browsers (the harness of `bun run test:browser`).

- **Pages** (`test/bench/pages/`, served by the test server): the plan's
  `control.html` and a ten-field form (text, e-mail, a `select`, a checkbox, a radio
  group, a home-made list box) in React and in plain HTML; a catalogue of 200 items
  with a search and three result pages; a wizard of three pages that ends in "Place
  order"; a long article; the same form with a WebMCP tool `fill_form`.
- **Measured per call**: milliseconds in the worker and in the content script, the
  wait, the result's characters and estimated tokens; per task: calls, total
  characters, total milliseconds outside a model. With the tab in front and hidden.
- **Use**: a table in this folder per release, and a browser test that fails when a
  task's results grow past a budget (characters, not times: times are too noisy for
  CI).

### Layer 2: with a model, by hand before a release

Headless Claude Code, as `test/e2e/test/claude-code.ts` does it today (`claude -p`
with the relay's token from the environment, never in CI), with
`--output-format stream-json`.

**Tasks**, each with a known answer the harness checks in the page:

| Task | What | Why |
| --- | --- | --- |
| Form | fill the ten-field form from data in the prompt, submit, report the confirmation number | the published comparison (44.5 s, 18.4 s with rules) |
| Search and open | find the cheapest item with at least four stars in the catalogue, open it, report its article number | reading, a decision, navigation |
| Flow | the three-page wizard up to "Place order", stopping before it; a second variant goes through the question, which the harness answers after a fixed 2 s | page changes; the question's cost |
| Read | answer a question whose answer is deep in the long article | snapshot size, `find` |
| SPA | create an entry in the React form with a controlled input and a list box | synthetic input |
| Page tools | the form through the page's `fill_form` | WebMCP against browser control |

**Arms**:

| Arm | Browser |
| --- | --- |
| A: iteration 57 as planned (seven tools, full snapshot after each action, 300 ms) | the pinned Chrome with a build of the extension |
| B: this plan | the same |
| C: Claude in Chrome (`claude -p --chrome`), as installed | the owner's normal Chrome profile ("Browser 1"), see "what it needs" |
| D: Claude in Chrome with the published usage rules | the same |
| E: the page's own tools through the extension (the last task) | the pinned Chrome |
| F, optional: Playwright MCP 0.0.88, as a known reference | its own browser |

**Recorded per run**: wall time; turns and tool calls (from the stream); input,
cached and output tokens; the time outside the model (wall time minus the API's time,
both in the result); denied or failed calls; right or wrong.

**Method**, as the two published studies did it: a fresh session and an empty folder
per run; the same model and effort in every arm (Sonnet 5.5 first; a second model
only if the budget allows); 3 runs per task and arm at most until the owner has seen
the first numbers, then 10, in alternating order; medians
with an interval; a paired permutation test per task; differences under 15 % count as
noise (repeat runs differ by 10 to 20 %). Each arm with the tab in front and, for A
and B, hidden.

**What it needs**:

- A and B need a way to build "the plan as written": a flag in the test build that
  turns the levers off, removed after the release.
- C and D need a Chrome that has the Claude extension, signed in; the pinned Chrome
  for Testing has neither. Decided: the owner's normal Chrome profile, which they
  rarely use and in which the extension is connected as "Browser 1". This is the one
  place where an agent's run drives the owner's Chrome, and only like this: **the
  tasks open only the benchmark's own pages, served on `127.0.0.1`; never a real site,
  never a page of one of the owner's accounts.** The harness refuses a task whose
  address is anywhere else.
- Tokens come off the owner's limits, and the weekly limit is not settled: **at most
  3 runs per task and arm** (6 tasks, 4 to 6 arms: 72 to 108 runs of 20 to 60 s, on
  Sonnet) until the owner has seen the first numbers. Three runs show a difference of
  a factor of two, not one of 15 %.
- Only Claude Code is automated. claude.ai and ChatGPT are tried once each, by hand,
  on the Form task, and noted with their turns and time.
- The result as a note in this folder, with the raw runs kept out of the repository.

**The harness** (2026-12-20): `packages/tab-mcp-extension/test/agent-bench/`, run
with `bun run bench:agent`; its header has the exact command lines. Three arms, not
the six above: `control` (browser control, the page's tools left out), `webmcp` (the
page's own tools through tab-mcp, browser control left out; only where the extension
sees page tools) and `chrome` (Claude in Chrome in the owner's own Chrome: since
2026-12-20 a fresh `claude -p --chrome` a run with the same prompt, model, effort and
counting; its calls for its own tabs, the browser and the first load of the start
page counted apart, its scripts and navigation as kinds of their own, what would ask
refused (`--bypass` otherwise), the profile's cache and cookies kept but each task's
own state reset, the page check run in its tab by resuming its session, see
`chrome.ts`; `chrome --manual` and
`record` stay for a run by hand). The tasks are the WebMCP site survey's, not the
synthetic pages above: two local pages on `127.0.0.1` (a todo list with WebMCP tools,
an order form), ractive.ch's todo and diagram, the pizza maker, the kanban and store
demos, allbirds.com up to the cart (opt-in), and without WebMCP httpbin's form,
TodoMVC, Wikipedia at a fixed revision, MDN, books.toscrape and angular.dev. Each has
a page check (an expression run in the tab at the end) or answer patterns, or both.
Sonnet at Claude Code's default effort, as this plan names no other; MCP tool
schemas loaded up front in both arms (`ENABLE_TOOL_SEARCH=false`), and the variables
that would change model, effort or endpoint unseen left out of the child's
environment. Per run a new token, the browser's cache and the site's data cleared,
the panel's questions answered "Allow" once each (so every run sees the same ones).
The control arm starts no model without `browser_act` (PR 4); a task an arm cannot
run is noted, not counted. `--dry-run` does the whole setup without a model and runs
each check on its start page: in Chrome for Testing 156 the kanban and store demos
show the extension no page tools (they register through a `navigator.modelContext`
polyfill), so their WebMCP arm was skipped until PR 322 gave them
`navigator.modelContext` over Chrome's own. The rule above holds for the `chrome` arm:
it takes only the local tasks unless `--allow-public` is given, which is the owner's
call.

**What would count as the goal reached** (proposed): B's median under half of C's on
Form and SPA, under two thirds on the others, as many right answers, and no task
slower than D.

## Decisions

The ten questions this note ended with, as the owner decided them on 2026-12-19 on
the team lead's recommendations. Where they change iteration 57, they are written
into [its plan](/iterations/iteration-57-browser-control.md) (its decisions 4 to 11).

1. **Three tools** (D1): `browser_snapshot` with `find`, `browser_act`,
   `browser_screenshot`. Nothing was released, so there is nothing to stay compatible
   with.
2. **A risky step in a batch** asks; on Allow it runs and the batch ends, so the model
   sees the new state. In "Ask before every action": one question that lists the
   whole batch, the risky steps marked.
3. **The outline's limit** is 30,000 characters by default and 50,000 at most, and
   **references are short** (`e10`, the page key once per call) (D2). The owner said
   to settle both in PR 2, which was merged meanwhile with the earlier forms: PR 2a
   does it, before PR 3.
4. **`navigate` and its siblings** answer with the outline on switched-on sites and
   return as soon as the page can be read (D3).
5. **`anthropic/alwaysLoad`** on the two main tools: yes, since Claude Code's
   documentation has the key (quoted under "No setup turns"). The client library's
   release for it follows the release steps, a release candidate first.
6. **The benchmark's Claude in Chrome arm** runs in the owner's normal Chrome profile
   ("Browser 1"), only against the benchmark's pages on `127.0.0.1`, and with at most
   3 runs per task and arm until the owner has seen the first numbers.
7. **The v0.5.1 rule holds for this release only.** Later releases may change the
   WebMCP path's instructions and setup turns, as long as relays and AI apps in use
   keep working.
8. **Replay** of saved flows without a model: a later iteration.
9. **claude.ai and ChatGPT**: once each, by hand; only Claude Code is automated.
10. **The user's own typing or clicking in the page ends a batch.**

## How far the sources were checked

Four helper agents read the sources on 2026-12-19; this note's author then checked
the ones the plan rests on: Claude Code's MCP documentation (the limits, tool search,
`alwaysLoad`), claude-chrome-speed, open-claude-in-chrome, Shopify's post, the
constants in Playwright, Chrome DevTools MCP and agent-browser (in clones of their
repositories), and tab-mcp's own code. The other web sources in the citations were
read once, by a helper. Two sources have no link: the Claude extension for Chrome,
version 1.0.112, as installed on the owner's machine (read only; nothing of it is in
tab-mcp), and OpenSky, the owner's local copy of the repository at `84115c5` (version
0.9.4). No Claude in Chrome tool was called and no browser of the owner's was started
or driven; nothing here was measured in a browser beyond the spike's own numbers.

# Citations

- [Claude Code: MCP (output limits, tool search, `alwaysLoad`, `readOnlyHint`)](https://code.claude.com/docs/en/mcp)
- [claude-chrome-speed: 240 runs of Claude in Chrome with and without usage rules](https://github.com/cr1707/claude-chrome-speed)
- [open-claude-in-chrome: turns, minutes and overhead per action on REAL tasks](https://github.com/noemica-io/open-claude-in-chrome)
- [Shopify Engineering: WebMCP](https://shopify.engineering/webmcp)
- [Playwright: `tools/backend/response.ts`, `snapshotDiff.ts`, `utils.ts`](https://github.com/microsoft/playwright/tree/main/packages/playwright-core/src/tools/backend)
- [Chrome DevTools MCP: `WaitForHelper.ts`](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/src/utils/WaitForHelper.ts) and its [tool reference](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/tool-reference.md)
- [agent-browser: `observe.rs`](https://github.com/vercel-labs/agent-browser/blob/main/cli/src/native/observe.rs)
- [Browser control spike (PR 0)](/research/browser-control-spike-2026-12.md)
- [WebMCP adoption (November 2026)](/research/webmcp-adoption.md)
- [Iteration 57: browser control](/iterations/iteration-57-browser-control.md)
- [Claude Code: Use Claude Code with Chrome](https://code.claude.com/docs/en/chrome)
- [Anthropic: Claude in Chrome is generally available](https://claude.com/resources/articles/claude-in-chrome-generally-available)
- [Anthropic: browser use tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool) and [computer use tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- [Anthropic: advanced tool use (programmatic tool calling, tool search)](https://www.anthropic.com/engineering/advanced-tool-use)
- [Anthropic: writing tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)
- [pre.dev: Claude Code in Chrome, compared (a competitor's post)](https://pre.dev/blog/we-made-claude-code-2x-faster-and-1-8x-cheaper-in-chrome/)
- [Ranger: The hidden cost of fewer tokens](https://outpost.ranger.net/post/the-hidden-cost-of-fewer-tokens/)
- [Stagehand: Playwright MCP token usage](https://www.stagehand.dev/blog/playwright-mcp-token-usage) and [deterministic agent replay](https://docs.stagehand.dev/v3/best-practices/deterministic-agent)
- [browser-use: Speed matters](https://browser-use.com/posts/speed-matters) and [A faster browser agent](https://browser-use.com/posts/faster-browser-agent)
- [Playwright MCP against the CLI, token cost per step (Gary Parker)](https://dev.to/garyparker/playwright-mcp-vs-cli-token-cost-per-step-is-now-the-same-1kj7)
- [OpenAI: computer use guide](https://developers.openai.com/api/docs/guides/tools-computer-use) and [developer mode (confirmation of write actions)](https://developers.openai.com/api/docs/guides/developer-mode)
- [Google: Gemini 2.5 Computer Use](https://blog.google/technology/google-deepmind/gemini-computer-use-model/)
- [Chrome: WebMCP](https://developer.chrome.com/docs/ai/webmcp)
