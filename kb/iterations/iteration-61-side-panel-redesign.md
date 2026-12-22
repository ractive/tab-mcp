---
type: iteration
title: "Iteration 61: the side panel redesigned"
status: in-progress
description: >-
  The side panel in the order of use (direction A, "the tab first"): a bar with AI access
  and the connection's sentence, the tab AI apps work in as a sentence with Pin, one choice
  per site of what AI apps may do there (four levels, model 1), the page's tools folded,
  the last three calls, a dock with Stop while an AI app works, and the apps, browsers
  and Settings folded at the end. A browser-control call on a site below the level it
  needs asks in the panel and moves the site up. One switch "Never ask (YOLO)", for this
  browser's session only, behind a warning. "Pictures" become "screenshots".
timestamp: 2026-12-21T23:45:00+01:00
tags: [iteration, extension, side-panel, browser-control, consent, accessibility]
---
# Iteration 61: the side panel redesigned

The owner, 2026-12-21, on the panel of extension 0.6.0: the order is the order of setting
up, not of use, and rare actions hold the first screen. Measured on the real panel: the
control switch sits 1113 px from the top, below the lower edge of an 880 px panel. Three
directions were drawn (`scratchpad/panel-design/design.md`, not in the repo); the owner
chose **direction A, "the tab first"** with **model 1, "levels"**, and replaced the
designed switch "Let AI apps control every site" by a single **"Never ask (YOLO)"**.

## Goal

- The daily panel fits in 700 px: the tab, what AI apps may do on its site, the last
  calls. What is set up once (AI apps, browsers, Settings) folds at the end, each fold's
  line saying what it holds.
- One model for what AI apps may do on a site, in four levels, instead of five kinds of
  control (a heading, tool switches, the control switch, the asking switch, the picture
  button).
- A browser-control call on a site that is not far enough up asks the user in the
  moment, instead of being refused with what to do.
- One opt-out of every question, named for what it is, that ends by itself.
- One word for a picture of the page: "screenshot". One name for the browser's one
  permission: "access to all sites", asked for once.

## The owner's decisions (2026-12-21)

1. **Direction A + model 1.** Levels per *site* (origin), not per page. Words as in the
   m1 mockups unless a clearer one is found.
2. **Where is a sentence:** "AI apps work in this tab, the one in front." with "Pin";
   pinned: "AI apps work in this tab, also when you switch to another." with "Unpin". It
   never names one AI app ("AI apps"); an app's own name stands only for one event (a
   running call, a question, Recent activity, Stop).
3. **Levels**, "On <host>, AI apps may":
   1. **Use this page's tools** (the default; today's "browser control off")
   2. **Also read the page**: its text and controls, and screenshots. *New:*
      `browser_snapshot` and `browser_screenshot` run, `browser_act` does not.
   3. **Also click and type, with your OK**: a question before every step (today's "Ask
      before every action").
   4. **Also click and type on their own**: a question only before steps that look risky
      (today's default once on).
4. **Ask on a new site:** a browser-control call on a site below the level it needs asks
   in the panel ("Let AI apps … on shop.example?"); Allow moves the site up. Replaces
   today's refusal.
5. **"Take screenshots"**, not "pictures", everywhere (panel, tool descriptions,
   refusals, docs). Screenshots belong to level 2 and up. The browser's access to all
   sites (`<all_urls>`, DEC-244) is asked for when first needed, from a click in the panel,
   or in Settings; "Give access to all sites" and "Allow screenshots" are one permission,
   said once.
6. **Page tools** keep DEC-245's rules: the row switch offers a tool; "Always allow all
   tools on <host>" stays; a consequential tool asks unless it is on. The tools are one
   folded line, "This page's tools (5) · …".
7. **No inverted switch:** "Ask before every action" goes; levels 3 and 4 replace it.
8. **One global switch "Never ask (YOLO)"**, line "AI apps may do anything on every site,
   without asking." Like Claude Code's `--dangerously-skip-permissions`. It lets every
   page tool run (consequential ones too), browser control on every site with no risk
   check, going to another site without a question, screenshots (the access to all sites
   is asked for once). **Hard rules stay:** never typing into password or payment card
   fields; Stop and the switch go off in one click. **Guards:** a warning before it goes
   on (what it opens, the risk of prompt injection to mail or bank, what stays), the
   browser's own prompt; it ends with the browser's session and with AI access off, never
   stored; this browser only; a strip in the panel with "Turn off", the badge "YOLO", a
   hint in the page's bar.
9. **YOLO lifts every site to "anything"**, levels 1 and 2 included (PR #344's
   `decide()` refuses levels 1 and 2 even with YOLO: changed here).
10. **Risk check:** the structural signals are the promise (a form's submission or Enter,
    a form with a password or card field, another site, typing a password or card number
    refused); the word lists stay best effort; no text promises more; no more tuning of
    the word lists.
11. **Stop in the panel** stops the run, turns YOLO off and puts the site back to level 1
    (design decision 2, "yes" as recommended).
12. **"What you should know"** (the explanation) is closed by default once any site is
    above level 1.
13. **The owner reviews this iteration's decision table** (run / ask / refuse by level ×
    YOLO × kind of call) before the pull request that changes behaviour is merged; PR #344
    (`decide()`) was merged without it.

## The decision table (levels approved by the owner, 2026-12-22; YOLO in PR 3)

What happens to each kind of call. "Asks (site)" is the question of decision 4: Allow
moves the site up to the level named, then the call goes on. "Asks once (site → 3 + steps)"
is one question with the call's steps, whose Allow is for both; where the browser has not
given the site's access yet, the site's question comes first, then the step question.
"Refused" is final for that call.

| Kind of call | Level 1 | Level 2 | Level 3 | Level 4 | YOLO (any level) |
|---|---|---|---|---|---|
| Page tool, read-only (`readOnlyHint`) | runs | runs | runs | runs | runs |
| Page tool, no hints | runs | runs | runs | runs | runs |
| Page tool, consequential | asks (unless "Always allow all tools") | asks (same) | asks (same) | asks (same) | runs |
| Page tool the user left out ("Offer" off) | refused | refused | refused | refused | refused |
| `browser_snapshot` | asks (site → 2) | runs | runs | runs | runs |
| `browser_screenshot`, access to all sites held | asks (site → 2) | runs | runs | runs | runs |
| `browser_screenshot`, access not held | asks (site → 2, and the browser asks for the access) | asks for the access ("Allow screenshots") | same | same | runs (YOLO holds the access) |
| `browser_act`, ordinary steps (click, type, key, select, scroll) | asks once (site → 3 + steps) | asks once (site → 3 + steps) | asks (one question for the call's steps) | runs | runs |
| `browser_act`, a step that looks risky (submit, Enter in a form, a form with a password or card field, a link to another site, a risky word) | asks once (site → 3 + steps, with why) | same | asks | asks | runs |
| Typing into a password or payment card field, a secret into an address, a file chooser | refused | refused | refused | refused | refused |
| `navigate` and friends to another site | asks | asks | asks | asks | runs |
| `navigate` within the site, back, forward, reload | runs | runs | runs | runs | runs |
| A site tab-mcp never controls (the relay's, an AI app's own, API key consoles, sign-in pages, password managers) | refused | refused | refused | refused | refused |
| Browser control turned off by the organisation's policy | refused | refused | refused | refused | YOLO cannot be turned on |

`decide()` (`control/consent.ts`) holds the `browser_act` rows; the worker the rows
before it (site question, access, navigation); `test/decision-table.test.ts` holds the
table row for row.

## Pull requests

### PR 1: the layout of direction A (no change in what is allowed)

- **The bar** (sticky, top): "AI access", its switch, and the connection's sentence always
  shown ("Connected · Claude Code, Claude").
- **First open and pairing** keep the first place under the bar until an app is
  connected (as today: intro, "Turn on AI access", "Connect your AI app").
- **The tab:** the sentence and Pin/Unpin (a button with its word), the title, the host.
  The pin's long notes go.
- **Browser control** stays today's section (switch, "Ask before every action",
  screenshots) under the tab, without its `h3`; PR 2 replaces it by the levels.
- **The page's tools fold:** "This page's tools (5)" with a summary value ("2 ask first",
  "run without asking"), opened: today's list. "This page offers no tools." is one muted
  line.
- **Recent activity** under the tab (since 2026-12-22 the last fold, under Settings; owner):
  the last three calls, and "All N" which opens the
  whole list (today's).
- **Folds at the end:** "AI apps · Claude Code, Claude", "Your browsers · 2 ·
  <address>", "Settings".
- **The dock** at the lower edge while an AI app runs a browser-control call: "<app> is
  working in this tab" (or "on <host>"), "Stop also turns off browser control for this
  site.", **Stop** (the frame's Stop: the run ends, browser control off for the site).
  `role="status"`.
- **"Take screenshots"** replaces "pictures" in every text (the panel, the tool
  descriptions, refusals, README, PRIVACY, store texts, changelog). Names in the code
  (`picture.ts`, `pictures` in the state) stay.
- Browser tests and unit tests that pin texts or layout follow.

### PR 2: levels per site, ask on a new site, level 2 (the owner reviews the table)

- "On <host>, AI apps may" with four radio buttons (one Tab stop, arrows choose, each
  line its description). Under it "What you should know", open until a site is above
  level 1.
- Stored: the entry of `browserControlSites` keeps its field `ask`, with a third value
  `"read"` for level 2: `"every"` is level 3, `"risky"` level 4, no entry level 1. Every
  stored site keeps its meaning; nothing is migrated. An older version drops a `"read"`
  entry (its check fails): going back a version turns such a site off, the safe side.
- Level 2 in the worker: `browser_snapshot` and `browser_screenshot` pass, `browser_act`
  asks to go to level 3.
- **Ask on a new site:** the worker asks in the panel (not in a notification: the
  browser's prompt for the site's access needs the click there; a notification opens the
  panel). Allow: the panel asks the browser for the site's access (and for access to all
  sites for a screenshot), then tells the worker the new level. The `browser_*` tools are
  announced whenever AI access is on and the policy allows browser control, not only
  once a site is on.
- A screenshot without access to all sites asks "Allow screenshots" in the panel.
- `decide()` takes level 1 to 4 for real; table test rows follow the table above.
- Settings' "Sites AI apps can control" lists each site with its level.

**As built (DEC-247).** The question is asked once per call, at its first check;
a call that then moves to a site below its level is refused there. Answers: Don't allow
(and no answer in time) refuses; Allow once lifts the site for that call alone (a site
access the browser gave just for it goes back at the call's end); "Allow on <host>" moves
the site up to the level the call needs. The question also comes as a notification when
the panel is not in front; with a browser access to ask for, the notification has no
buttons and a click on it opens the panel. Settings' list is "Sites AI apps can do more
on". `test/decision-table.test.ts` holds the pull request's table row for row, each cell
computed from `gate()`, `decide()` and the risk check.

Decided by the owner (2026-12-22, PR 2's review):

- A `browser_act` call on a level 1 or 2 site asks once: the site's question lists the
  steps too, and its Allow is for both. Without the browser's access to the site, still
  two questions: the page cannot be read before the first.
- Allow once is not offered where the answer would ask the browser for access to all
  sites (a screenshot without it): that access stays until removed in Settings.
- Hover, a click at a point and drag (iteration 59, PR 7) are clicking and typing: level
  3 and up, as the table's row says.
- The `browser_*` tools are offered at level 1 too, so an AI app sees them on every site
  (supersedes iteration 59's `tools/list` criterion).

### PR 3: "Never ask (YOLO)"

- The switch in Settings (since 2026-12-22 right under the levels; owner); a click opens the warning, "Turn on" (no click for its first
  3 s) asks the browser for access to all sites, then turns it on. Kept in
  `chrome.storage.session`: gone when the browser closes; off with AI access off, Stop in
  the panel or a page, and "Turn off" in the strip.
- `decide()` with `yolo: true` runs every step at every level but the hard rules; the
  worker skips the site question, the navigation question to another site and the
  consequential tool's question.
- The strip under the bar (`role="status"`, "Turn off"), the badge "YOLO", the page's bar
  "tab-mcp: <app> is using this page · Never ask (YOLO) is on · Stop", the levels held with the
  reason.
- Threat model, PRIVACY, README, store texts, changelog.

**As built (DEC-248).** `worker/never-ask.ts` holds the switch, in `chrome.storage.session`
alone; `ControlHost` owns it, and what ends AI access, the access to all sites or the
policy's leave turns it off. The panel's port is the only way to turn it on. Calls that run
under it end as it goes off; the next call is decided by the site's level. A question open
when it goes on waits for its answer. Pairing still asks, also with "Always allow". While it
is on `navigate` refuses an address with a parameter named as a password or a card. The strip, the warning, the
held levels and the badge as in the mockups, with the owner's words. "3 s" is real in every
build, the tests' too.

Tested in Chrome 156 and Firefox 160: on through the warning, a level 1 site read and acted
on without a question, a password field refused, still on after the worker stopped and
started, off after Stop in the page and after AI access off. Off after a browser restart:
Chrome started again with the same profile. Firefox drops a temporary add-on when it
quits, so there the add-on is started anew instead, which empties `storage.session` too.
Chrome's own prompt for the access to all sites is not tested (its test build holds the
access; headless Chrome shows no prompt); Firefox's is.

## Acceptance criteria

- [x] PR 1: the daily panel (on, two apps, a site on, a page without tools) fits in
  700 px at 360 px wide; at 200 px nothing overflows; dark mode; keyboard and screen
  reader as before; every browser test green.
- [x] PR 1: no "picture" left in a user or AI-app text.
- [x] PR 2: the owner approved the decision table; the table test holds it row for row.
- [x] PR 2: a call on a level 1 site asks, and the site is at the level asked for after
  Allow; Don't allow refuses with the answer the AI app reads.
- [x] PR 3: YOLO is off after a browser restart, after AI access off, after Stop.
- [x] PR 3: typing into a password field is refused with YOLO on.

# Citations

- [Iteration 57: browser control](/iterations/iteration-57-browser-control.md)
- [Iteration 59: browser control, round 2](/iterations/iteration-59-browser-control-round-2.md)
- [Iteration 60: pictures without a click on the icon](/iterations/iteration-60-pictures-without-click.md)
- [Wording: one term for one thing](/design/wording.md)
- [Threat model](/design/threat-model.md)
