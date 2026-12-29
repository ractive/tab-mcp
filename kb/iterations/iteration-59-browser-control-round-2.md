---
type: iteration
title: "Iteration 59: browser control, round 2"
status: planned
description: >-
  What two reviews of the extension's browser control (0.6.0, 2026-12-20) found that the
  0.6.1 fixes do not cover, ordered by value: steps that name an element by role and
  name, errors that carry the current outline, navigation answers with the outline, the
  diff cliff, one table per step kind with a pointer primitive, the Allow decision as one
  pure function, a middle test tier, and the remaining lows. Ends with the decisions the
  owner has to take (hover, click at a point and drag).
timestamp: 2026-12-20T19:00:00+01:00
tags: [iteration, extension, browser-control, performance, security, tests]
---
# Iteration 59: browser control, round 2

Two fresh-context reviews of browser control (extension 0.6.0, main at `2a01b19`) were
done on 2026-12-20: an architecture review (19 findings, "arch N" below) and a code
review (2 high, 12 medium, 14 low, "H", "M", "L" below). Both are read-only and not in
the repo; they cite the sources under Citations. The agent benchmark ([agent-benchmark-2026-12](/research/agent-benchmark-2026-12.md))
says what costs turns today and what Claude in Chrome reaches that browser control
does not. This plan covers what the reviews found and the 0.6.1 fixes do not.

**Already going into 0.6.1, left out here:** code review H1 and H2, M1 to M12, the lows
each fix agent takes along, and architecture findings 2 (multi-document engine), 5 (run
deadline and abort) and 9 (page text before the "Page content of" line, the
`browser_select` error text). Before the first PR here, compare the merged 0.6.1 with
this list and strike what it did take.

A browser task's time is its number of model turns (iteration 57, decision 4). The
measure for the first group is turns saved; for the second, a bug class closed.

## Goal

- Fewer turns per task on pages with menus, dialogs, lists and navigation: the todo
  pages need 14 to 20 turns with browser control against 3 to 4 on plain forms.
- Fewer tokens per turn: no 50,000-character outline after a 4,001-character change.
- The ask/allow decision, the one place that enforces "risky steps ask", is one
  function with a table test.
- A new step kind (if the owner wants one) is one table row, not ten edits.
- Nothing changes for a user with every site off: `tools/list` and the instructions
  stay as in 0.5.1 (iteration 57, decision 9).

Not in this iteration: cross-origin frames (arch 18; keep `PageTarget` the only thing
that names where a run goes, start per-frame engines only for a concrete site),
`debugger`, page scripts from the AI app.

## Findings, ordered by value

Effort S is under a day, M a few days, L more. "Saves" is the expected effect.

### 1. Targets by role and name (arch 1)

- **Problem.** A step names an element by a reference from the last snapshot
  (`src/control/engine.ts:885-914` `#resolve`, `src/worker/act.ts:75-81`,
  `src/control/protocol.ts:88-113`). What a step of the same batch brings up (a menu's
  items, a dialog's buttons, suggestions, a custom list's options, the next wizard
  step) has no reference, so each UI stage costs a turn. This is why the todo pages
  take 14 to 20 turns.
- **Proposal.** A target is a reference or `{role, name}`:
  `{"click": {"role": "menuitem", "name": "Delete"}}`. Resolved when the step runs, on
  the same walk the outline uses (visible elements only), exact role, name compared
  as the outline does. None or several: the step fails and lists the candidates with
  their references, so the retry is one call. Never pick the first match. The risk
  check already runs on the resolved element at the action's moment
  (`engine.ts:575`), so the safeguards stay. The `#ready` wait
  (`engine.ts:848-873`) becomes "until the target resolves". Phase 1 stays in one
  document with the page key required; across a navigation (phase 2) is a separate
  decision. Also lets `wait_for` take a role and name (arch 14).
- **Effort.** M (phase 1), L with phase 2. **Risk.** Medium: an ambiguous name must
  fail.
- **Saves.** One turn per UI stage; likely 3 to 6 turns on a todo-style page. Closes
  the "no reference for what the batch just made" class. Iteration 57's decision 11
  deferred this; this plan takes it up.
- **Done in PR 4 (2026-12-21), phase 1 (decision B).** A step's `ref` (and `key`'s
  `in`, `scroll`'s `ref`) is a reference or `{role, name}` (`Named`, `Target` in
  `protocol.ts`; the schema an `anyOf`, the parser lower-cases the role). The engine
  turns the step into one with its element's reference when the step starts
  (`#concrete`, on `outlineTree`'s walk with 4× the budget, folding off), so the risk
  check, the question, the state an Allow binds and the action all use the element
  that was found. The name is compared by `sameName` (`outline.ts`: the outline's
  `squash`, so case, accents, spaces and punctuation aside; a name of signs only as it
  is, so "×" does not match every unnamed button). None: "No menuitem "X" shows in the
  page now." with the elements of that role and those with that name, each with its
  reference and row. Several: each match, and none is clicked. A walk cut short: only a
  reference will do. The batch question keeps the element it named (` @<id>` after the
  step's JSON in `Asked.steps`, so another element with the same name is not covered),
  or ` @?` where none showed yet: such a step is listed by its role and name and runs
  as listed only when it weighs nothing once it shows. Several matches fail the
  question at once; after a step listed as ` @?` that may move the focus, a key without
  `in` is listed as acting where the focus is by then, unweighed (` @?` too), so it
  asks again at run time if it weighs anything (review of PR 345: else it was judged
  and allowed for the field focused before). A question and its check after the Allow
  walk the page once for all their lookups. A role and name that shows on no control (a
  dialog, a row) says so and lists the controls in it. Names compare with their numbers
  as written ("Pay $1.00" is not "Pay $100"). `consent.ts` is unchanged. The ready wait for a next step by role
  and name lasts until exactly one element matches and can be acted on. `wait_for`
  takes `{role, name}` (until one shows; `gone`: none). The page key stays required
  (`NAMED_NEEDS_PAGE` in the worker). Tests: `control.test.ts` (one, none, several, case
  and spacing, the ready wait, the question and the Allow on the resolved element, the
  batch question, `wait_for`, the page key, `sameName`), `act.test.ts`, and
  `dogfood.ts` in Chrome and Firefox (the late, fading-in dialog's button by role and
  name in the call that opens it).
  Agent benchmark (control arm, Sonnet, 3 runs each, 2026-12-21, main at `c73bf8e`
  against the branch): local todo 13/14/14 → 12/13/12 turns (median 14 → 12, 21 → 19 s),
  ractive.ch todo 23/19/22 → 19/19/20 (median 22 → 19, 32 → 35 s), all right. On the local page
  the model named 3 to 4 elements by role and name a run (the check boxes and the
  delete buttons of the new rows); on ractive.ch it used the references from the change
  lists. **The 10-turn criterion is not met, and this finding cannot meet it alone:**
  each run had the same number of questions before and after (7 on the local page, 13
  on ractive.ch: each `type` with `submit`, each delete). The benchmark answers Allow
  once, and Allow once ends the batch after its step (`ALLOWED_ONE`, decision 5 of
  iteration 57), so a run needs about one call per question, plus the snapshot and the
  answer. After a few such stops the model also sent steps that ask nothing (check
  boxes) one per call. Fewer turns there now depend on the question rules (the levels
  and "Never ask" in work, or an Allow that covers the rest of the batch), not on
  targeting.

### 2. A stale page key or reference carries the current outline (arch 3)

- **Problem.** `src/worker/control.ts:344-345`, `353-354`, `702-706` and
  `engine.ts:451-452`, `889-895`, `908-912` answer with one line: "The page changed
  since the snapshot. Call browser_snapshot again." Two turns (snapshot, then act),
  about 7 s. Normal after a navigation the model did not see, a reload, a redrawn list
  and a worker restart (the key map is memory only, `control.ts:254`).
- **Proposal.** When the tab's page passes the gate, attach its outline to the error,
  as a new page's outline is attached after a navigation (`control.ts:828-852`): "Step 1
  failed: the page changed since the snapshot. Nothing was done. The page now: ...".
  For a reference whose name changed, its subtree is enough. For `OTHER_PAGE` with no
  `tab`, read the tab calls go to. The read goes through `#read`, so the gate runs.
- **Effort.** S. **Risk.** Low.
- **Saves.** One turn per stale call. Closes "error without the means to retry".

### 3. PR 5, and one event-based `waitForLoad` (arch 4)

- **Problem.** PR 5 of iteration 57 is not built: `navigate`, `go_back`, `go_forward`
  and `reload` answer without the outline, so each is followed by a snapshot turn
  (decision 7 wanted to save it; the benchmark's navigation tasks are 4 to 5 turns).
  `loaded` in `src/worker/control-host.ts:150-156` polls `tab.status === "complete"`
  every 100 ms (a copy in `control-test.ts:46-51`), waits for every image and tracker,
  and returns at once when the status is still `complete`. The engine reports `left`
  on `beforeunload` too (`engine.ts:387-392`, `656-659`), though a download or a
  cancelled navigation fires it and stays: the batch ends and the answer says "It went
  to another page" with the unchanged page's outline. `navigation.ts:95-102` handles
  this race; the gate does not use it.
- **Proposal.** One `waitForLoad`, the event-based one from `navigation.ts:103`, with a
  "readable" mode (`interactive`, then the engine's quiet wait, capped at 5 s). Build
  PR 5 on it. In the engine, `beforeunload` means "may leave"; report `left` only on
  `pagehide` or after the worker saw the tab start loading. With every site off the
  behaviour stays 0.5.1's byte for byte.
- **Effort.** S to M. **Risk.** Low.
- **Saves.** One turn per navigation; seconds per page that has slow images. Closes
  the false "went to another page" answer.

### 4. The diff cliff (arch 6)

- **Problem.** `src/control/diff.ts:216-272` returns no diff past `MAX_CHANGES = 4_000`
  (`protocol.ts:60`) and `engine.ts:714-748` then sends the whole outline, up to
  50,000 characters (about 14,000 tokens). Opening a dialog with a long form is
  enough. A walk past 250 ms gives no diff at all (`engine.ts:719-726`), so every
  action there costs three walks and the whole outline. The control arm used 139,000
  and 248,000 input tokens on the two todo pages against 47,000 and 59,000 with page
  tools; how much is this fallback is not measured. About 1.9 s a turn per 100,000
  tokens of context (performance plan).
- **Proposal.** A middle step: the outline of the smallest element that holds all the
  changes (the diff already walks parent by parent), or the diff cut at the limit with
  "N more changed lines; browser_snapshot with ref=e12 for the rest". The whole outline
  only when the top level changed (a route change). First measure how often the
  fallback fires in the agent benchmark. Add a scripted-benchmark task with a dialog of
  about 6,000 characters and a budget on it.
- **Effort.** S to M. **Risk.** Low.
- **Saves.** Up to 10,000 tokens a turn after a larger change; about 0.2 s a turn per
  turn at 100,000 context. Closes the cliff.
- **Done in PR 2 (2026-12-21).** Measured on the agent benchmark's recorded control
  runs of 2026-12-20 (14 tasks, 3 runs each, TodoMVC with the hover controls): the
  fallback fired in 6 of 227 `browser_act` answers (2.6 %), all on angular.dev (every
  act there, two a run: another view of the single-page app), and those 6 were 62,805 of
  the 285,322 characters of every act answer (22 %, 9,000 to 11,700 each). The todo
  pages' cost is not this fallback: none fired there. Now, past 4,000 characters, the
  answer is the smallest part of the page after that holds every change (an added or
  changed line, or the parent of a removed one), as it is now, up to `MAX_PART` = 7,000
  characters, its first line with a reference (a `view` one, as a folded list's, when
  it has none); past that, the change list cut at 4,000 with "(cut: N more changed
  lines; call browser_snapshot with ref=eN for the part they are in)", the reference of
  the smallest part that holds the rest, or "for the rest of the page (with find for a
  part of it)". The whole outline only when no line at the top level stayed, when the
  rest are spread over a page that fits in `MAX_PART` (one answer, not two calls;
  review of PR 340), or when the walk ran out of time (left as it was). Scripted benchmark (Chrome): a dialog of about 5,600 characters 11,574 →
  5,828 characters (budget 8,000), another view of a single-page app's menu (as on
  Partner Center) 7,217 → 5,952 (budget 6,500); no text result over 50,000. With it,
  a follow-up of PR 339's folding: a clickable part with an action of its own (an
  `onclick` other than the control's, a "Remove"/"Close" label, a cross) keeps its line
  in a control, so a chip's × can be clicked; not when it is all the control shows (an
  icon-only button's glyph).

### 5. A refused `browser_screenshot` costs a turn (arch 13)

- **Problem.** `src/worker/control-tools.ts:249-253`, `512-522`: the tool is listed as
  soon as one site is on and works only after a click on the icon (in Firefox per
  page). A model that wants to look pays a turn to learn it cannot.
- **Proposal.** Remember per tab (Firefox: per document) how the last capture ended and
  whether the user clicked the icon (`action.onClicked` is handled already). Say in the
  snapshot header, only when pictures are known not to work: "Pictures: not until the
  user clicks the tab-mcp icon on this tab." About 15 tokens against a turn.
- **Effort.** S. **Risk.** None.
- **Saves.** One turn each time a model tries a picture; the model also stops trying.

### 6. `wait_for`: fixed 5 s, text only (arch 14)

- **Problem.** `src/control/wait.ts:72`, `engine.ts:1322-1325`, schema
  `control-tools.ts:429-438`. A search that takes 6 s fails the step and costs a turn,
  though the call's budget is 30 s.
- **Proposal.** `timeout` in seconds on the step, up to what is left of the budget;
  with finding 1, a role and name too. `wait_for` text should search the words of the
  rendered tree (what the snapshot shows) instead of `innerText`, which leaves shadow
  trees out (the part of arch 2 that the 0.6.1 multi-document fix may not reach: check
  after it merges).
- **Effort.** S. **Risk.** None.
- **Saves.** One turn per slow wait.

### 7. One table per step kind, a pointer primitive, the picture's viewport (arch 7)

- **Problem.** A step kind is spread over about ten sites: `Step` in
  `protocol.ts:88-113`, the schema `control-tools.ts:357-448`, the parser
  `act.ts:40-58`, `118-219`, `stepName` `act.ts:249-268`, and in the engine `waitKind`
  `187-220`, `unanswered` `271-276`, `#risk` `916-956`, `#focusAfter` `1053-1075`, the
  question's verb `1124-1135`, `#do` `1252-1286`, plus a risk function per kind in
  `risk.ts`. `act.ts` and `control-tools.ts` import each other (`act.ts:17-25`,
  `control-tools.ts:27-33`). Limits are checked in different places (`MAX_STEPS` twice,
  `MAX_WAIT_TEXT` twice, `MAX_TYPE_TEXT` once). The click's event sequence is inline in
  `#click` (`engine.ts:1418-1457`) and `pointerInit` takes the element's centre
  (`engine.ts:142-153`). The picture's text block gives only the scaled size
  (`control-tools.ts:545-548`): no viewport size and no scale.
- **Proposal.** (a) One table per kind (`parse`, `schema`, `risk`, `run`, `wait`,
  `verb`, `name`), page half and worker half in two files sharing the protocol type;
  the JSON schema generated from it. (b) `pointer.ts` in the page: `press(element |
  point)`, `move(path)`, `release()` on the engine's `tick`, with the hit test of
  `#clickable` (`engine.ts:1367-1408`) as its guard; `#click` becomes its first user.
  (c) `actText` and the header helpers in a `control-text.ts`, which ends the import
  cycle. (d) The picture's text block states the page's viewport size next to the
  picture's. A refactor with the existing tests green first.
- **Effort.** M. **Risk.** Low.
- **Saves.** No turns by itself. It is the base for hover, click at a point and drag
  (decision A below) and closes the "forgot one of ten sites" bug class.
- **Done in PR 3 (2026-12-21).** (a) The worker's rows in `worker/act.ts`
  (`WORKER_KINDS`: the key's schema, the options' schemas, the description's example,
  `parse`, `name`); `stepSchema()`, the `steps` description and the examples are made
  from them, `tools/list` byte for byte as before. The page's rows in
  `control/steps.ts` (`PAGE_KINDS`: `risk`, `run`, `wait`, `unanswered`, `ready`,
  `verb`, `named`, `text`, `focusAfter`, `fills`, `acts`, `atFocus`), run by the engine
  through `StepPage`, its own lookups and actions; `StepKind` and `StepOf` in
  `protocol.ts`. A test checks both tables hold the same kinds. The per-kind risk
  functions stay in `risk.ts` (the rows call them). (b) `control/pointer.ts`: `Pointer`
  (`press`, `move` on `tick`, `release`, `click`), `reach` (the hit test that was in
  `#clickable`), `elementAt`, `centre`; `#click` is a press and a release, the events
  in the same order, `buttons` now 1 while pressed as a mouse sends it. (c)
  `worker/control-text.ts` holds the header helpers, `snapshotText`, `actText` and
  `pictureText`; `act.ts` and `control-tools.ts` no longer import each other. (d) The
  picture's text block: "…; the page's viewport is W×H CSS pixels", from the tab's
  `width`, `height` and `tabs.getZoom` (no page access); left out where the browser does
  not say. `MAX_STEPS` stays checked twice (the parser, and the gate for callers that
  are not the tool); `MAX_WAIT_TEXT` in the parser and the engine's run of `wait_for`.
  The existing tests changed only in their import lines where a name moved, and in the
  browser tests' check of the picture's text (`test/reading.ts`), which now has the
  viewport.

### 8. The Allow logic as one pure function (arch 8)

- **Problem.** `engine.ts:575-607`, state at `337-339`, `526-548`, `1015-1046`,
  `1078-1096`, `1098-1108`, `1151-1215`. Whether a risky step runs without a new
  question is decided by four values (`listed`, `only`, `single`, `riskyInBatch`) inside
  a 300-line method, and the two modes compare differently: an Allow for one step
  compares the state string only; for a batch the reasons now must also be among those
  shown (`engine.ts:588-593`). The review found no path that skips a question (an
  unknown token fails closed), but the cases are tested through whole runs only.
- **Proposal.** One representation: a single question is a batch of one. A pure
  `decide(risk, asked, position) -> run | run-then-stop | ask | changed | refuse` with a
  table test of every combination (mode, listed or not, reasons grown, unknown token,
  offset after an address move). The table test is written first against today's
  behaviour. The rule "reasons now are a subset of reasons shown" applies to both modes.
- **Effort.** M. **Risk.** Medium: the security core. The owner reviews this PR.
- **Saves.** No turns. Closes the bug class "the two Allow modes drift apart".
- **Done in PR 5 (2026-12-21).** Three commits. (1) `test/control-consent.test.ts`, 50
  rows run through the engine on happy-dom against the engine as it was: the setting for
  the run, the Allow (none, one step's, one asked inside an allowed batch, the batch's, a
  token the page does not know), the step's risk when asked and now (none, the same
  reasons, more, other, refused), the form changed while asked, other steps, a used
  Allow, the offset after the batch's own move and a wrong one. (2) `control/consent.ts`
  (no DOM): `Level` 1 to 4 (owner decisions 2026-12-21; today 3 is "Ask before every
  action", 4 the risk check alone, `levelOf`), `asksFirst`, `Asked` (one step's question
  is a batch of one, `one: true`, in the engine's one map of questions), `coverOf` (what
  the run's Allow says about a step) and `decide(level, yolo, acts, risk, cover)`. The
  risk check no longer knows the setting: the level's own reason (`EVERY`) is added by
  `decide` at level 3 for an action with no other reason. YOLO and levels 1 and 2 are
  inputs and rows, not reachable (the engine passes `yolo: false`); a level 1 or 2 site
  stays refused with YOLO too (owner to confirm). The engine table passed unchanged; a
  table of `decide` itself, 84 rows (level 3 and 4 × 6 findings × 7 covers) with a check
  that it holds each combination once. (3) The subset rule for one step's Allow too: a
  step risky now for a reason its question did not show asks again (4 engine rows and 10
  `decide` rows changed, from "run, then stop" to "ask"). Not changed: one step's Allow
  is still checked at its step (state), a batch's before its first step; the batches'
  own map of 4 questions is now the one map of 8.

### 9. Test architecture (arch 10)

- **Problem.** `test/control.test.ts` (2,691 lines, 104 tests), `hover.test.ts` and
  `control-frame.test.ts` run on happy-dom with `layout: false`, a path that production
  uses only for parts shown on hover (`outline.ts:769-771`). What decides what a user
  sees and what a click hits (`checkVisibility`, rectangles, `elementsFromPoint`,
  `innerText`, `execCommand`) runs only in the browser tests. The Chrome and Firefox
  gate tests use `tabMcpControlTest`, a second `BrowserControl` wiring
  (`src/worker/control-test.ts:16-61`) with its own sites and `waitForLoad`; 23 tests
  check a wiring production does not run. `firefox-control-full.browser.test.ts` does
  not exist, so the changes diff, `find`/`only`/`ref`, the user's click ending a batch,
  the password refusal, the batch question, `wait_for` and stale references after a
  reload are not checked in Firefox. Nothing guards the turn count.
- **Proposal.** (a) A middle tier: the engine's suite in a real page without the
  extension (a bundle of engine and fixtures, one page load in Chrome for Testing and
  the test Firefox, table-driven, near unit speed); move visibility, covering, typing,
  frames, shadow roots and `wait_for` there. (b) Retire the test gate: its cases go to
  (a) or through the tools. (c) Split `control.test.ts` by module with the engine
  split. (d) In the scripted benchmark, record the calls an ideal run needs per task
  and fail when it grows. (e) The Firefox full file.
- **Built (PR 6, first pull request).** (a) `test/engine-cases.ts` on `engine-page.ts`:
  `control.js` in an isolated world (Chrome) or a sandbox (Firefox) of the page, 14 cases,
  the same in both browsers, on every pull request. (b) `worker/control-test.ts` is gone; its
  cases are in (a), and what needs the worker or the panel goes through the tools
  (`test/acting.ts`). That found a bug the gate hid: in Firefox a link to a new tab was not
  opened when another window was the current one, and the answer did not say so. (c)
  `control.test.ts` (3,753 lines by now) is nine files, its `describe` blocks unchanged.
  (e) `firefox-control-full.browser.test.ts`: the frame, a reload, M10, M11, a hover and a
  drag in the add-on's own content script.
- **Built (PR 6, second pull request).** (d) `test/bench/tasks.ts`: eight tasks played as
  an ideal AI app would, which knows the page only from the answers it got and calls
  browser_snapshot where an answer lacks what the next step needs. The Chrome run fails
  when one needs more calls than recorded, or fewer. Recorded: a ten-field form 3 (two
  questions: "I accept the terms" and the submit), a wizard's two steps 2, a dialog filled
  in by role and name 2, by its answer's references 3, a single-page app's view 3, a click
  after a reload 2, after navigate 2, a text that takes 7 s 1.
- **Effort.** M. **Risk.** Low.
- **Saves.** Closes the bug class "works in happy-dom, not in a browser" (the arch 2
  and M7 frame cases were in that gap) and guards the turn count.

### 10. Code review: missing tests and the lows

The tests listed missing by the code review for 0.6.1's fixes are written by those fix
agents. Here are the ones for what this iteration touches and the lows not taken:

- [x] Browser test: Stop with an open modal `<dialog>` and with a capture-phase click
      stopper (M11); typing into a field behind a modal (M3). Nothing mentions
      `showModal` or `inert` today. (Written for 0.6.1 in Chrome only; since PR 6 M3 runs in
      both browsers and M11 in Chrome on every pull request, in Firefox in the full run.)
- [x] `BrowserControl` with the site switched off or the call aborted while a run is in
      the page (M10), and with `deps.run` rejecting after a navigation with several
      steps pending, also to the same address (M12). (Done before PR 6, in
      `control-worker.test.ts` and `control-flow.test.ts`; PR 6 runs M10 through the tools.)
- [x] The lows (PR 6, second pull request; "0.6.1" where it had it already):
  - L1 lone surrogates: 0.6.1 cut the outline and the questions right; the rest (a wrong
    step quoted, a result without a line to cut at, page tools' and tabs' titles) now uses
    the same `cutText`.
  - L2 an unanswered question reported as declined: 0.6.1 (`act.test.ts`).
  - L3 hidden text in a `clickable`'s name: left out of the outline; the risk check still
    reads it (`namesForRisk`), so nothing asks less.
  - L4, L9 same-origin frames: the user's input is heard there since 0.6.1 (now with a real
    click in both browsers); a cover in the page over the frame is now noticed (`reach`).
    **Not built: the blocked-address check of a same-origin frame's own address, and the
    checkout rule on it.** Both would change what is refused or asked: the owner decides.
    (Built 2026-12-26, DEC-254.)
  - L5 Stop marks the origin at once: 0.6.1 (`siteOff`, `control-worker.test.ts`).
  - L6 `window.find`: it holds, in Chrome and Firefox: it finds text in the frame's closed
    shadow root, so a page could try the AI apps' names. The name is now generated content,
    which it does not find; PRIVACY.md's sentence stands.
  - L7 blur on click: a press moves the focus as a mouse's (`focusOfPress`). That move is
    not the page's reaction, and neither is the note naming what was at a point: a click
    at a point that does nothing ends the batch too, except on a canvas, whose drawing
    no mutation shows.
  - L8 the second value: what a field makes of the typed text stays, one `input` event.
  - L10 Enter on `input[type=submit]` and a `target=_blank` link: 0.6.1 did it; a test now.
  - L11 Tab: `tab-order.ts`, one function for the question, the risk check and the key:
    positive `tabindex`, open shadow roots, slots, `tabindex="-1"` hosts, inert parts, a
    modal dialog; checked against the browser's own Tab in both browsers. Not followed: a
    closed shadow root (cannot be seen into), a radio group as one stop, an area that
    scrolls. At level 3 an Allow covers a key only on the element the question named
    (`#bound`): if the page put the focus elsewhere, it is asked about again.
  - L12 style sheets once per walk: 0.6.1 (`HoverRules`).
  - L13 `pageState()` builds no long string any more, it compares item by item.
  - L14 two runs at once: 0.6.1 (`control-flow.test.ts`, "a newer run ends an older one").
- [ ] Hash-routed checkout (`/#/checkout`) never triggers the checkout rule, because
      the rule reads `pathname` (`checkoutPage`, `control/address.ts`): match the
      fragment's path too, or name it in the threat model. **Not built in PR 6:** it
      changes what is asked, and the approved decision table stays. The owner decides.
- **Effort.** M in all, each item S. **Risk.** Low.
- **Saves.** Bug classes closed; a few turns where L7 and L10 make a step do nothing.

### 11. `engine.ts` and `outline.ts` along their seams (arch 11)

- **Problem.** `engine.ts` is 1,851 lines holding the run loop, the waits, questions,
  the actions and five pieces of state; `outline.ts` is 1,342 lines; `risk.ts` imports
  `outline.ts` for `roleOf` and `nameOf` (`risk.ts:9`).
- **Proposal.** `refs.ts`, `a11y.ts`, `visible.ts`, `walk.ts`, `render.ts`; `actions.ts`
  (on `pointer.ts`), `consent.ts` (finding 8), `run.ts`, `flat.ts` (finding 12).
  Done with findings 7 and 8, not before: they define the seams.
- **Effort.** M, mechanical. **Risk.** Low. **Saves.** Nothing directly.

### 12. Shadow DOM in the risk check and the digest (arch 12)

- **Problem.** Three flat-tree helpers with different rules (`risk.ts:35-57`,
  `outline.ts:446-454`, `engine.ts:110-114`), and parts that are not flat at all:
  `inCookieBanner` (`risk.ts:203-214`), a question's form and values
  (`engine.ts:1028-1042`), `pageState` (`engine.ts:229`), `fieldWords`'
  `ownerDocument.getElementById` (`fields.ts:91-94`). When a submit button and its
  fields are in different roots, the digest "the form's values must be what they were
  when asked" covers no values, and a field labelled inside its own root is not seen
  as a card or password field. All fail toward fewer questions or refusals.
- **Proposal.** One `flat.ts` (parent, closest, contains, query through open roots)
  used by outline, risk and engine; the digest takes the fields of the nearest form in
  the flat tree, with no form those of the nearest dialog or `main`. Fixtures with a
  form split over two roots in the risk table.
- **Effort.** S to M. **Risk.** Low; more questions on such sites.
- **Saves.** Closes "the question did not bind the values" in design systems.
- **Done in PR 3 (2026-12-21).** `control/flat.ts` (`flatParent`,
  `flatParentElement`, `closestFlat`, `inFlat`, `queryFlat`, `byId`, `formFields`,
  `fieldsIn`), slot-aware everywhere: used by `risk.ts`, `engine.ts`, `outline.ts`
  (the box parts, `contextOf`) and `hover.ts`. `shows()` in the outline still walks
  hosts but not slots (a slot has no box of its own, so it would hide every slotted
  element). The digest takes `formFields` (the form's own and those in shadow roots
  inside it that no form owns) of the form in the flat tree, else the fields of the
  nearest dialog or `main`. A submit button inside a shadow root counts the form it is
  in in the flat tree; a form's password, card and file fields weigh from every root,
  but its text count and search field only from what the browser sends (`elements`),
  so a component's field never makes a form a search that asks nothing (review of PR
  341); `inCookieBanner` walks the flat tree; `fieldWords` finds a label by `for` in the
  field's own root, the page's `label` around a component, and `aria-labelledby` in the
  field's own root, and those words may make a field a card or password field, never
  only a code field. `hoverRow` takes no element without a box (a slot) as the row. Not changed: `leaksSecret` and
  `implicitSubmission` (the browser's own submission sends `form.elements` only), and
  `pageState`, which covers the roots the last walk went into (walking every shadow
  root every 25 ms would cost more than it finds). Fixtures: a form split over five
  components and a dialog in `control-risk.test.ts`; six of its eight cases fail on
  main.

### 13. The user's typing does not hold back a call's first step (arch 15)

- **Problem.** `engine.ts:553` counts input only after the run started and never before
  step 1, so a model working in one-step calls keeps taking the focus from a user who
  is typing (`focus()` in `#click` and `#type`).
- **Proposal.** Refuse a run whose page saw the user's input in the last second or two,
  with the same sentence, and say so in the answer.
- **Effort.** S. **Risk.** Low: a user who clicked into the page and asks the AI app to
  go on waits a second.

### 14. The worker imports the page-side risk module for a URL rule (arch 16)

- **Problem.** `src/worker/control-host.ts:14` imports `checkoutPage` from `risk.ts`,
  which pulls in `outline.ts` and `dom-accessibility-api`.
- **Proposal.** The address-only rules (`checkoutPage`, download endings, `linkTarget`'s
  parsing, `addressMatches`) in a DOM-free `control/address.ts` both sides import;
  `originOf`, which means two things (`control.ts:228`, `control-tools.ts:97`), gets
  one meaning.
- **Effort.** S. **Risk.** None.
- **Done in PR 3 (2026-12-21).** `control/address.ts`: `parseAddress`, `originOf` (the
  URL standard's origin, "null" where there is none: what the gate compares),
  `shownOrigin` (the address itself where it does not parse: what an answer names),
  `withoutHash`, `linkAddress` (`linkTarget`'s address part), `checkoutPage`,
  `downloadPath`. `addressMatches` stays in `words.ts`, beside the lists it reads (no
  DOM there either). The worker's `control-host.ts` imports `address.ts`, no longer
  `risk.ts`.

### 15. Chrome and Firefox told apart by error text (arch 17)

- **Problem.** `/no document with id/i` (`control.ts:702-706`) and
  `/activeTab|all_urls|permission/i` (`control-tools.ts:256-257`): a reworded browser
  message turns "the page changed" or "click the icon" into a raw error.
- **Proposal.** A browser test per browser that pins each message, so a browser update
  that rewords one fails a test and not a user's call. One table in the README for the
  difference that is by design (a link to a new tab whose address the page rewrote:
  Chrome opens and reports it, Firefox does not open it).
- **Built (PR 6, second pull request).** The three messages (a third was in
  `navigation.ts`: no access to the page) are in `worker/browser-errors.ts`; Chrome's and
  Firefox's own errors are provoked and checked on every pull request (Firefox names no
  documents, so "no document with id" is Chrome's alone). The table is in the extension's
  README, "In Firefox".
- **Effort.** S. **Risk.** None.

### 16. Small (arch 19)

- [x] A second call that arrives before a question opens waits behind it up to 60 s;
      one that arrives after is refused at once (`control.ts:368`): check `#asking`
      again when the call's turn comes, or refuse both. (Both refused, at once: when a
      question opens in the tab, the calls queued there end with the same answer and never
      run; behind a call that asks nothing they wait as before.)
- [x] `RunRequest.settle` (`protocol.ts:140`) and `ActOptions.snapshot`
      (`control.ts:197`) are set by tests only: remove them or make the tests use what
      production sends. (Both removed.)
- [x] `ownToolsOf`, `pageToolNames` and `actionAnswerFact` leave `connection.ts`
      (`321-372`) for `control-host.ts`; `test/act.test.ts:34` no longer imports the
      2,462-line module.
- Risk rules, word lists and field words are three lists in three files, plus the
  panel's bank warning as a fourth (`control-host.ts:136-147`). A new language has to be
  added in three places: say so in one comment, or merge the lists when finding 11 is
  done. (The comment is in `control/words.ts`, PR 6.)

### 17. `window.toolManager` (arch, "Extensibility")

The WebMCP draft of 2026-12-18 moves registration to
`window.toolManager.registerTool(tool, { exposedTo, signal })`. Browser control reads a
page's tools in one place (`ownToolsOf`, `pageToolNames`), so the change lands in the
WebMCP side and browser control needs nothing while `bridge.state.tools` keeps its
shape. One decision below (D). Not a task here.

### 18. Check boxes drawn by the page (found on Partner Center, fixed)

Found 2026-12-21 on Microsoft Partner Center (Fluent UI): its check boxes came out as
nested `clickable` lines with no role and no `[checked]`, though a screenshot showed some
ticked, so an AI app could not tell which were on. The outline knew a native box only
where the box itself showed: a page that hides it (`opacity: 0`, `display: none`,
`sr-only`) under a label or wrapper that draws it lost the role and the state, and the
wrappers' text ran label and description together ("informationFor example"). Fixed in
`fix/snapshot-checkbox-state`: such a label or wrapper is one `checkbox` or `radio` line
(`boxOf` in `outline.ts`), state from the hidden input, else `aria-checked`, its click
toggling the box; a box under its own label is not "covered"; block parts of a name are
spaced. Fixture `test/pages/checkboxes.html` (Fluent UI 8 and 9, MUI, sr-only, a
`display: none` row), unit tests and a browser test in Chrome and Firefox.

### 19. Dogfooding on a single-page app (found on Partner Center, fixed in PR 1)

Found 2026-12-21 by the owner with the Firefox extension on Microsoft Partner Center
(an SPA) and the Chrome Web Store dashboard. Fixed with PR 1; fixture
`test/pages/dogfood.html`, scenario `test/dogfood.ts` in Chrome and Firefox.

- [x] a. Stale page after an SPA move: the address changed without a load
      (`pushState`), the act answer said only `+ progressbar`, and the next act failed
      three times with "The page changed since the snapshot". Now the answer says
      "The address changed to … (the page showed another view; no new page loaded)",
      it waits while a busy indicator the click brought shows, and a stale key or
      reference answers with the page as it is now (finding 2).
- [x] b. A dialog a click opened was not reported ("Nothing changed"), and the next
      click failed with "Another element covers it: div". The last step's answer now
      waits for a busy indicator the step brought, for a transition it started (a
      fade-in), and for a page change up to 700 ms after the step (a portal mounted
      after a request). A covered click names the dialog it is behind or the one open
      over the page, else the covering element's role, name or text, else "an
      invisible layer over the page". `find "ancel"` missed "Cancel" because find
      matches whole words; with no whole-word match it now matches inside words and
      says so.
- [x] c. A doubtful `[disabled]` on the Chrome Web Store's "Submit for review": the
      mark came from the element's own `disabled` property or `aria-disabled="true"`
      (or a drawn box's input). A disabled `fieldset` around a native control was
      missed: one `isDisabled` (outline.ts) now decides it for the mark, the click,
      typing and the ready wait. A change from disabled to enabled is in the change
      list as `~` (tested). The Web Store's own case was not reproduced: most likely
      the button was enabled after the answer was read; the owner may check it again.
- [x] d. Nested wrapper noise: each menu entry was four lines and four references. A
      clickable wrapper around one control, with no text or state of its own, is now
      the control's line; clickable parts inside a control whose children are
      presentational (button, tab, option, check box…) are the control's, their name
      kept as text where the control's name lacks it; in a link or a menu or tree
      item only parts whose name is in the control's. The fixture's menu: 28 lines and
      797 characters before, 7 lines and about 360 after (happy-dom and both browsers).

## Decisions to take (owner)

- **A. Hover step, click at a point, drag: add them at all?** The benchmark says what
  they would buy: Claude in Chrome alone solved the canvas diagram (87 clicks at points
  in one run), kanban drag-and-drop and the pizza page whose buttons hide when WebMCP
  is present, and tab-mcp is fastest on those pages anyway when the page has WebMCP
  tools. Against: iteration 57 decided no `debugger` and no arbitrary JavaScript, so
  these would be synthetic events (not trusted input): pointer libraries that check
  `isTrusted` and native HTML drag and drop may not react, the "element the model saw,
  or nothing" binding is gone for a point, and a point can hit another origin's frame.
  A hover step is the cheapest and the most useful (script-driven menus), a click at a
  point needs the viewport size from finding 7 and a risk rule on the element hit, a
  drag needs a rule for the drop target. Recommended: build finding 7 first, then a
  hover step; decide click at a point and drag after a real page needs them, and only
  with the risk check on the hit element.
- **B. Role and name: phase 2 across a navigation?** Phase 1 (one document) is
  recommended; phase 2 lets a batch continue after a step that navigates, and needs
  the batch to go on in `#after`.
- **C. Refuse a run right after the user's typing (finding 13)?** It slows a user who
  clicked into the page and then asked the AI app to go on, by a second or two.
- **D. Does the extension honour `exposedTo` of `window.toolManager`?** If not, the
  snapshot's "This page offers N tools" line can name tools the page did not mean for
  it. **Closed by DEC-245:** `exposedTo` decides which documents discover a tool, not
  what the browser agent sees (WebMCP draft §4.3.3, §5.2), so the extension honours none
  for itself; it leaves out what the draft keeps from the agent, a tool registered
  without `naturalLanguageProperties`, from the list and from that line's count.
- **E. Does the Allow refactor (finding 8) go ahead before any new step kind?**
  Recommended yes, with the table test first; it touches the one place that enforces
  "risky steps ask", so the owner reviews that PR in person.

## Pull requests

Order by value: PR 1 and 2 first (turns), PR 3 for the base, PR 4 and 5 for safety
and tests, PR 6 only after decision A. Each PR: `bun run verify`, and
`bun run test:browser --changed` before opening.

### PR 1: fewer turns, small (findings 2, 3, 5, 6)

- [x] Stale key or reference: the answer carries the page's outline (finding 2).
- [x] One event-based `waitForLoad` with a readable mode; `left` only on `pagehide`;
      the test gate's copy goes (finding 3).
- [x] PR 5 of iteration 57: `navigate`, `go_back`, `go_forward`, `reload` answer with
      the outline on a switched-on site; a site that is off answers as today, byte for
      byte (finding 3).
- [x] The snapshot header says when pictures cannot work (finding 5).
- [x] `wait_for` takes `timeout`; its text search reads the rendered tree (finding 6).
- [x] Scripted benchmark: calls per task for these cases.

### PR 2: the diff cliff (finding 4)

- [x] Measure how often the fallback fires in the agent benchmark's runs.
- [x] The smallest changed element's outline, or the capped diff with a pointer.
- [x] A scripted-benchmark task with a dialog of about 6,000 characters and a budget.

### PR 3: refactor base (findings 7, 11 first part, 12, 14)

- [x] `address.ts`, `control-text.ts`, `flat.ts`; the import cycle ends.
- [x] One table per step kind, the JSON schema generated from it; the existing tests
      stay green and unchanged.
- [x] `pointer.ts` with `#click` as its first user; the picture's text block states
      the viewport size.
- [x] Fixtures with a form split over two shadow roots in the risk table.

Also in PR 3 (from PR 2's report): `aria-current` (any token but `false`) is the mark
`[current]`, so after a menu click the change list says which entry is current now (a
referenced line whose marks change is a `~` line), as `[selected]` does for a tab.

### PR 4: targets by role and name (finding 1, phase 1; decision B)

- [x] Resolver on the outline's walk; schema, parser, errors with candidates.
- [x] `wait_for` by role and name.
- [x] Tests: none, one and several matches; a name that differs by case and spacing;
      the risk check and the question on the resolved element.
- [x] Agent benchmark on the todo pages: turns before and after.
- [x] Update the tool descriptions and, with it, nothing in `tools/list` while every
      site is off.

### PR 5: the Allow decision (finding 8)

- [x] Table test of every combination against today's behaviour first, merged green.
- [x] `decide()` and the batch-of-one representation; the subset rule in both modes.
- [ ] Owner review.

### PR 6: tests (findings 9, 10, 15, 16)

- [x] The middle tier in a real page; the first moved cases (visibility, covering,
      typing, frames, shadow roots, `wait_for`).
- [x] The test gate retired; `control.test.ts` split by module.
- [x] `firefox-control-full.browser.test.ts`; the message-pinning tests per browser.
- [x] The missing tests and lows of finding 10; the small items of finding 16. (Hash-routed
      checkout and a same-origin frame's own address: built 2026-12-26, DEC-254.)
- [x] The scripted benchmark records and guards the ideal call count per task.

### PR 7: hover, click at a point, drag (only after decision A)

- [x] Hover step on `pointer.ts`, with the `[hover]` outline marks that exist.
- [x] If decided: click at a point (page key, risk check on the element hit, its role
      and name in the answer, refusal on a cross-origin frame) and drag (pointer
      sequence on `tick`, HTML drag and drop with a `DataTransfer`, a rule for the drop
      target).
- [x] Agent benchmark: the diagram and kanban on the control arm.

Done in PR 7 (decision A taken by the owner: all of it). `hover` and `drag` are new
step kinds; `click`, `hover` and `drag` take a point `{"x", "y"}` in CSS pixels of the
viewport `browser_screenshot`'s text states. A point needs the page key; the step acts
on the element at the point when it runs (through same-origin frames and open shadow
roots), the risk check, the question ("button “Delete” at (10, 20)") and the Allow are
on that element, and the answer names it ("The point was on img “Diagram”."). Refused:
a point in another site's frame or a plugin, out of the viewport, on nothing; a drag
between a frame and the page. The drop target has its own rule (`dragRisk`: its words
ask, a file field at either end is refused, a checkout page asks), and an Allow binds
both ends. A draggable element without a role is `clickable [draggable]` with a
reference in the outline. Chrome ignores `effectAllowed`/`dropEffect` on a
`DataTransfer` the page did not get from a real drag, so there a drop counts as taken
when `dragover` was cancelled.

Agent benchmark, control arm, Sonnet, 3 runs each (before: main at PR 345):

| Task | Before | After |
|---|---|---|
| Diagram (canvas) | 0/3 right; 18 s, 9 turns (median): "can't click by position" | 3/3 right; 55 s, 27 turns |
| Kanban | 0/3 right; 26 s, 15 turns: cards made, not moved | 3/3 right; 23 s, 13 turns |

The diagram now takes about 25 tool calls (a click at a point per shape and arrow end,
a screenshot to look); the kanban one `drag` by reference to `{"role": "heading",
"name": "Done"}`.

"No step kind is added by editing more than its table row": `hover` and `drag` are a
row in `WORKER_KINDS` and in `PAGE_KINDS`, plus their member of the `Step` union. Not
met for this PR alone: points as a kind of target and a step's second element
(`PageKind.also`, the drop target) were new to the engine, so `#resolve`, `#target`,
`#state`, `#asking` and `#coverJson` learned them once, generically, as did
`StepPage` (`reach`, `pointer`, a click at a point), the worker's page-key check for a
point, and the outline's `[draggable]`. A later kind that targets a point or a second
element needs only its rows. `consent.ts` is unchanged.

Also, once PR 3 and 5 are in: the rest of finding 11 (the engine and outline files
split along their seams).

## Acceptance criteria

- With every site off, `tools/list` and the instructions equal `extension-v0.5.1`.
  **Superseded** by [DEC-247](/decision-log.md) (iteration 61, PR 2; the owner accepted it
  on 2026-12-22): the `browser_*` tools are offered at every level whenever AI access is on
  and the policy allows browser control, because a call is what asks.
- The todo pages of the agent benchmark need at most 10 turns on the control arm (14
  and 20 today); no run's result is over 50,000 characters, and a 6,000-character
  dialog costs under 8,000 characters in the answer.
- A stale call and a navigation each cost one turn, not two.
- `decide()` has a table test of every combination; no step kind is added by editing
  more than its table row.
- The engine's frame and shadow-root cases run in Chrome and Firefox in the middle tier.
- No new permission, no `eval`, no tool that takes code.

# Citations

- [Agent benchmark: tab-mcp against Claude in Chrome](/research/agent-benchmark-2026-12.md)
- [Iteration 57: browser control](/iterations/iteration-57-browser-control.md)
- [Playwright MCP README](https://github.com/microsoft/playwright-mcp/blob/main/README.md)
- [Claude Code: Use Claude Code with Chrome](https://code.claude.com/docs/en/chrome)
- [WebMCP, Draft Community Group Report](https://webmachinelearning.github.io/webmcp/)
- [Anthropic: Use Claude in Chrome safely](https://support.claude.com/en/articles/12902428-use-claude-in-chrome-safely)
