---
type: iteration
title: "Iteration 57: browser control"
status: in-progress
description: >-
  A second, clearly marked mode of the tab-mcp browser extension beside the WebMCP
  bridge: on sites the user switches it on for, a connected AI app reads the page as a
  list of elements with references, takes a picture of the visible part of the tab, and
  clicks, types, chooses from lists, presses keys and scrolls by reference. Off by
  default, per site, with a question before actions that look risky, some kinds of site
  blocked, no JavaScript from the AI app, no `debugger`, no new permission. Backwards
  compatible: the tools appear only once a site is switched on; the relay as deployed
  (0.15.0) passes them on unchanged, and for a group with a `tab` of another browser the
  extension refuses cleanly until a relay that routes `browser_*` is out. Decisions taken 2026-12-19.
timestamp: 2026-12-19T18:00:00+01:00
tags: [iteration, extension, relay, security, privacy, store]
---
# Iteration 57: browser control

The owner, in an earlier discussion: any AI app connected through the relay (claude.ai,
Claude Code, cloud sessions, ChatGPT, Codex) should be able to use the browser much as
Claude in Chrome does, in a mode of its own, next to the WebMCP bridge and not mixed
into it. The owner agreed on the first step (what it reads, the actions, the safeguards,
the store limits) and added one requirement for this plan: **backwards compatible**.

Today the extension offers a page's WebMCP tools (`page_<name>`, `webmcp_tools`,
`webmcp_call`), `page_info`, `list_tabs`, `use_tab` and navigation (`navigate`,
`go_back`, `go_forward`, `reload`); pictures come only from a page's own tools
([iteration 52](iteration-52-pictures-through-extension.md)). A page without WebMCP
tools gives the AI app nothing to work with but its address and title.

## Decisions (2026-12-19)

The three questions below were put to the owner, who asked the team lead to bring the
iteration to an end on their own; the team lead took the three recommendations as
decided on 2026-12-19. The owner can still overrule any of them. Decided: **no list**
of financial or health sites (1), **the Chrome privacy form declared conservatively**
as with DEC-233 (2), **pictures with `activeTab` only**, no `<all_urls>` (3).
Everything else in this plan is decided below with its reason.

1. **Financial and health sites: blocked by a bundled list, or not?** Claude in Chrome
   blocks adult and pirated-content sites and asks before financial ones
   ([Anthropic](https://support.claude.com/en/articles/12902428-use-claude-in-chrome-safely)).
   It can roam to any site; here the AI app acts only on sites the user switched on
   one by one, and going to another origin with `navigate` already asks. A bundled
   list of banks would be incomplete from day one (every cantonal bank, every
   neobank, every broker), so it gives exactly the false calm this plan avoids, and it
   would have to be kept up to date in a store release each time.
   **Decided: no list.** Instead, everywhere: no typing into password or payment
   card fields, a question before every action that looks like paying, transferring,
   buying or deleting, and a warning line in the panel when the user switches on a site
   whose address or page looks like a bank or a checkout (the same words as the risk
   check, below). Blocked outright are only the kinds of site where browser control
   would undo the extension's own safeguards ("Blocked sites").
2. **Chrome's privacy form: more categories?** Snapshots and pictures carry whatever the
   page shows, and send it off the device through the relay to the AI app: a webmail
   page is personal communications, a bank page financial information, a picture shows
   card digits as typed (also in a payment provider's frame). Chrome's categories
   describe what is transmitted, not what the extension is for. **Decided:
   declare conservatively, as the owner did for the sign-in (DEC-233): besides "Website
   content", tick "Personal communications", "Financial and payment information" and
   "Health information"**, each explained as "only on sites the user switched browser
   control on for, as page content the AI app asks for; not stored". The alternative,
   "Website content" only, reads better in the listing and is easier to reject under
   Chrome's User Data policy. Firefox needs no change either way: `websiteContent` and
   `websiteActivity` are required already.
3. **Pictures: a click on the icon per tab, or `<all_urls>`?** `tabs.captureVisibleTab`
   needs `<all_urls>` or `activeTab` (Chrome docs; MDN, `activeTab` since Firefox 126);
   Firefox's `tabs.captureTab` needs `<all_urls>`. Chromium checks for the `<all_urls>`
   pattern itself, so the extension's optional `http://*/*` and `https://*/*`, or a
   site's origin, do not count (PR 0 confirmed it in both browsers; Firefox has no
   `tabs.captureTab` at all without `<all_urls>`). `activeTab` is per tab: Chrome keeps
   it for that tab across same-origin navigations, Firefox only until the next
   navigation, the same origin included.
   The choice: (a) pictures only of a tab the user clicked the tab-mcp icon on, the
   panel saying so; or (b) `<all_urls>` in `optional_host_permissions`, asked at the
   first picture. (b) is "access to all sites" in everything but name (`file:` pages
   too, the browser's "all your data on all websites" prompt), and it satisfies
   `permissions.contains(ALL_SITES)`, so the existing WebMCP side switches to its
   all-sites mode (`background.ts` registers the content script on every page).
   **Decided: (a).** The snapshot carries the content; a picture is for what the
   outline cannot say (layout, images, canvas), and a click on the icon is the same
   gesture the extension asks for today. Both browsers then use `captureVisibleTab`
   (only the tab in front of its window).

**Decisions from the performance plan** (owner, 2026-12-19, on the team lead's
recommendations; the reasons and numbers are in the
[performance plan](/research/browser-performance-2026-12.md)). A browser task's time is
its number of model turns, so the tools are shaped to need few. The sections below
say the same:

4. **Three tools, not seven**: `browser_snapshot` (with `find`), `browser_act` (1 to
   16 steps per call) and `browser_screenshot`. The five actions are kinds of step.
   Nothing was released, so nothing has to stay compatible.
5. **A risky step in a batch** asks; on Allow it runs and the batch ends there, so the
   AI app sees the new state before it goes on. With "Ask before every action": one
   question that lists the batch, its risky steps marked.
6. **The outline** is at most 30,000 characters by default and 50,000 on request (not
   100,000), and references are short (`e10`), with the page key once per call. PR 2
   was merged with the earlier forms; PR 2a changes both before PR 3 shows them.
   PR 2a's measurement moved the default to 50,000 by the rule in its list: five of
   PR 0's seven pages were still cut at 30,000.
7. **`navigate`, `go_back`, `go_forward` and `reload`** answer with the outline too
   when the page they land on is on a switched-on site, and return as soon as the page
   can be read.
8. **`anthropic/alwaysLoad`** on `browser_snapshot` and `browser_act`: Claude Code
   then loads them without a tool search. Its documentation has the key ("To control
   how one of your server's tools loads, set `"anthropic/alwaysLoad"` in that tool's
   `_meta` object", checked 2026-12-19). The client library has to pass a tool's
   `_meta` through, a release of its own (a release candidate first).
9. **The rule that `tools/list` and the instructions equal `extension-v0.5.1` while
   every site is off holds for this release.** A later release may change the WebMCP
   side's instructions and setup calls, as long as relays and AI apps in use keep
   working.
10. **The user's own typing or clicking in the page ends a batch.**
11. Later iterations: replay of saved flows without a model; steps that name an
    element by role and name.

## Goal

- On a site the user switched on, the AI app can work with any page, with or without
  WebMCP: read it as elements with references, see a picture of what the tab shows,
  click, type, choose, press keys and scroll.
- Nothing changes for a user who never switches it on: the same tools, the same texts,
  the same stored data, the same relay.
- Every relay and extension in use today keeps working with the new one, in both
  directions. Relay 0.15.0 (hosted) needs no release for page grants; for group grants
  it works through the pin and refuses cleanly what it cannot route (case 2), and PR 1,
  deployed before the extension's release, removes that limit.
- The extension stays one purpose, without remote code and without new required
  permissions, and its privacy texts stay short and true.

Not in this iteration (owner, agreed before): opening and closing tabs, the console, the
network log, `debugger` (trusted input events, file uploads, cross-origin frames),
clicks by coordinates, full-page pictures.

## Backwards compatibility

### What the relay does with tools today

From the code (`packages/tab-mcp/src/signin/route.ts`, `docs/protocol.md`), relay
0.15.0, which the hosted relay runs, and main (no change to that file since
`relay-v0.15.0`):

- **No fixed tool list, no tool capability, no tool protocol version.** The tab runs
  the MCP server itself; the relay tunnels `tools/list` and `tools/call` byte for byte
  for a page grant (an AI app paired with one browser by code). The `hello`'s
  `capabilities` names only `signin.v1` and `signin.v2`; the relay ignores names it
  does not know. A new tool needs nothing from the relay.
- **One exception: group grants** (an AI app connected to every browser signed in with
  one address, DEC-232). For `tools/call` the relay reads the tool name and, only for
  the extension's tools in the fixed set `TAB_TOOLS` (`page_info`, `webmcp_tools`,
  `webmcp_call`, `navigate`, `go_back`, `go_forward`, `reload`, `use_tab`), the `tab`
  argument: `<member>:<tab>` sends the call to that member with the browser's own tab
  id. Any other tool goes by the pin (rule 2) or to the browser whose window had the
  focus last (rule 3), its arguments untouched. `list_tabs` and `use_tab` have their
  own handling.
- **Sizes**: 1 MiB per message (`maxMessageBytes`); the library turns a result over
  `maxBodyBytes` into an error result that says so.
- **`tools/list` while the tab is away**: the relay answers `-31001`, which keeps the
  AI app's last list.

### The four cases

**1. The new extension with relay 0.15.0, page grant.** Works fully. The `browser_*`
tools are tunnelled like every other; a picture is an `image` block like a page tool's
(iteration 52). The picture is kept under 640 KiB of base64, the cap A13 already sets
for a page result's images, so it fits the default 1 MiB.

**2. The new extension with relay 0.15.0, group grant.** Works with one documented
limit, and never acts in the wrong browser:

- Calls without `tab` go by the pin or the focus, as every `page_<name>` call does
  today: the member that gets the call acts on its pinned tab or its tab in front.
- `use_tab` is in `TAB_TOOLS`: pinning a tab of another browser moves the call target
  there, after which calls without `tab` go to it.
- A call with `tab: "<member>:<id>"`: relay 0.15.0 does not rewrite it and sends it by
  rule 2 or 3. The extension learns its own member id from `group.self` (it has it
  already) and **accepts `<own member>:<id>` as `<id>`**; a `tab` that names another
  member is refused with "This tab is in another of the user's browsers, and this
  relay cannot send the call there. Call use_tab with this tab, then call again
  without tab." Today any such id fails in `tabIdOf` with "Not a tab id from list_tabs";
  the new answer says what to do. Only the `browser_*` tools accept the member form: the
  existing tools' handling stays as it is (relay 0.14 on rewrites theirs anyway).
- An action carries a reference that names the document it came from (below). A
  member that gets an action for a reference from another browser's snapshot does not
  know that document and refuses ("This element is from a page of another tab or
  browser. Call browser_snapshot there, or use_tab first."), so an action never lands on
  an element of another tab or browser.

The cost on relay 0.15.0: an AI app that wants another browser's tab has to move the
group's pin with `use_tab`, which every conversation of the group shares. That is
clean, not good; hence PR 1 is released and deployed to the hosted relay **before** the
extension release that brings the `browser_*` tools (a release order, not a code
dependency: either one alone breaks nothing).

**3. A new relay with older extensions (0.4.x, 0.5.x).** PR 1 makes the relay treat
every tool whose name starts with `browser_` as one of `TAB_TOOLS`, **only for the
extension's own apps** (`app.id` `tab-mcp-extension` or `tab-mcp-extension-firefox`,
`APP_ID` in `protocol.ts`), so another sign-in app's tool of that name on a
self-hosted relay keeps its arguments. The eight fixed names keep applying to every
sign-in app, as today. An older extension has no `browser_*` tool, and a page tool's
name always starts with `page_`, so nothing an older extension offers changes route;
everything else in the relay stays. The relay's existing tests for the eight names
stay; new ones cover `browser_click` with and without `tab`, `page_browser_x` (a page's
tool called `browser_x`, whose `tab` stays untouched), and `browser_x` of another app
(untouched). Sitegloss has no tool named `browser_*` (checked 2026-12-19). PR 1 also
names `browser_*` in the joined `list_tabs` note (`route.ts`) and in
`docs/protocol.md`'s list of tools that take `tab`.

Why a prefix and not more names: the next tools of browser control (open a tab,
console, network) then need no relay release, the problem this case exists for.

**4. AI apps, settings and stored data.**

- **Existing tools stay byte for byte**: names, titles, descriptions, schemas,
  annotations, behaviour. The server's `instructions` (`INSTRUCTIONS` in
  `worker/tools.ts`) stay as they are; the guidance for the new tools is in their own
  descriptions. A unit test compares the extension's whole `tools/list` with browser
  control off against a copy taken from the tag `extension-v0.5.1` (not from main), so
  a change shows. The rule is for this release (decision 9). One exception in
  behaviour, on switched-on sites only (decision 7): the four navigation tools answer
  with the outline as well and return earlier ("`navigate` on a switched-on site",
  below); their entries in `tools/list` stay as they are.
- **The new tools are announced only while browser control is on for at least one
  site in this browser** (and not off by policy). Once announced, they stay registered
  until AI access goes off or the connection is made anew, also after the last site is
  switched off: a call then gets the explanatory answer below instead of the library's
  "Tool browser_act not found" (`mcp.ts`), and the list does not change twice when
  the user switches a site off and on again. Reasons:
  - With every site off, an AI app sees exactly today's list: no new tool to call, no
    longer list in every conversation, no `tools/list_changed` beyond those the page
    tools already cause.
  - Announcing per tab (only while the tab in front is on a switched-on site) would
    change the list at every tab switch. Many AI apps read the list once per
    conversation (Codex loads tools when a chat starts, `docs/compatibility.md`), so
    the tools would be missing whenever the conversation began elsewhere, and the
    AI app could not say why. One change when the user switches on the first site (and
    one when the last goes off) is rare and caused by the user, who is told in the
    panel: "Some AI apps see the new tools only in a new conversation."
  - On a site that is not switched on, a `browser_*` call is answered with what to do
    ("Browser control is off on <host>. Ask the user to turn it on for this site in
    the tab-mcp panel."), not refused silently.
  - Group grants: `tools/list` goes to one member (pin or focus), and `list_changed`
    reaches the AI app only over the member its listen stream is on, so the list
    follows that browser. A browser without any site on shows no `browser_*` tools,
    though another member has some, and a call routed to it gets "Tool … not found".
    Accepted and documented (`docs/protocol.md`, the README); the alternative (always
    announcing) breaks the requirement above. The old-relay browser test covers it.
    Since DEC-250 the listen stream follows the member that answers.
- **Stored data**: one new key in the worker's IndexedDB (`kv.ts`):
  `browserControlSites` (origin → `{ ask: "risky" | "every", requested: boolean,
  since }`; `requested`: the extension asked for that origin's access at switch-on).
  No existing key changes shape or meaning, nothing is migrated. An older version
  ignores the key; a downgrade then shows no browser control, and an upgrade again
  finds the sites as they were.
- **Host access per site changes the WebMCP side too**, in the new version and after
  a downgrade: with a site's origin granted, `page_info`, `list_tabs` and the page's
  tools reach that site's tabs without a click (`hostAccessFor` in `tabs.ts` counts a
  site's pattern), as with "Give access to all sites". That is what the user's grant
  says; the panel's switch-on text and PRIVACY.md say it.
- **The panel–worker protocol** (`protocol.ts`) is internal to one build: new optional
  fields only (`QuestionView.action`, `TabView.control`).
- **Managed storage**: one optional key, `browserControl` (`"off"` hides the mode),
  added to `managed-schema.json`, whose description says that without it browser
  control is available (each user still switches it on per site), so an organisation
  that deploys with `relay` today and wants it off sets `"off"` before the release.
  `relay` stays as it is.

## The tools

Three tools (decision 4), all named `browser_*`, all with the optional `tab` argument
(the same `TAB_ARGUMENT` schema as today, plus the member form of case 2), all marked
`untrustedContentHint: true`. Results are the extension's own `CallToolResult`s (the
library passes them as they are, `toCallToolResult`), **text only, no
`structuredContent`**: the outline is the point, and a client that shows the model
`structuredContent` when there is one must not get the facts without the outline.

| Tool | Title | Annotations |
| --- | --- | --- |
| `browser_snapshot` | Read the page's elements | `readOnlyHint: true` |
| `browser_screenshot` | Picture of the tab | `readOnlyHint: true` |
| `browser_act` | Click, type and more in the page | `readOnlyHint: false`, `destructiveHint: true`, `openWorldHint: true` |

Clicking, typing, choosing, pressing a key and scrolling are the kinds of step of
`browser_act`, described one by one below. With single-action tools beside a batch
tool, AI apps pick the single ones and take a turn per action; with one action tool
the fast way is the only way, and it is one approval in an AI app instead of five.

`browser_snapshot` and `browser_act` carry `_meta["anthropic/alwaysLoad"]: true`
(decision 8), so Claude Code offers them without a tool search.

None is consequential for the library (`onConfirm` stays `() => false`): the extension
asks itself, as the navigation tools do (DEC-141).

### The model: references into the page

As Playwright MCP does (its `browser_snapshot` and the actions' `target`): the snapshot
is an outline of the page by ARIA role and accessible name, and every element one can
act on gets a reference. Playwright computes it in a script in the page, not
through the DevTools accessibility tree (`packages/injected/src/ariaSnapshot.ts`: refs
`'e' + (++lastRef)`, cached on the element with its role and name, kept across
snapshots while both stay the same, only for elements that are visible and receive
pointer events). The extension does the same in its content script, with no
`debugger`:

- A separate content script, `control.js`, injected by `scripting.executeScript`
  into the top frame only when a `browser_*` call needs it, only on a switched-on site:
  no extra code on any other page.
- Roles and names: implicit ARIA roles from a table of HTML elements, explicit `role`,
  and the accessible name by the W3C algorithm through `dom-accessibility-api` (MIT, no
  dependencies; pinned exactly, its licence added to `LICENCES` in `scripts/build.ts`).
  Writing our own name computation would be a second, worse copy.
- **Visible elements only** (rendered, not `visibility: hidden`, not `opacity: 0`, not
  zero-sized or clipped away), unlike Playwright's `ariaOrVisible`: text a user cannot
  see is the cheapest place for an injected instruction. This does not keep all
  invisible text out: accessible names come from `aria-label`, `aria-labelledby`
  (which may point at hidden elements, by the spec), `title` and `alt`, and text in the
  background's colour, at 1 px or positioned off screen passes any visibility filter.
  Names are cut at 200 characters, and a name that is not in the element's visible
  text is marked `(label)` in the outline, so the AI app can tell.
- **Open shadow roots** and same-origin frames are walked. Closed shadow roots are not:
  sites rarely use them, and they are where other extensions put their in-page menus
  (a password manager's list of accounts) and where this extension puts its own frame.
  Cross-origin frames are one line, "a frame of <origin>: cannot be read": no content,
  no references (payment widgets and CAPTCHAs live there; that is a safeguard as much
  as a limit).
- **A reference belongs to its document**: a reference is `e<n>` (`e10`), the content
  script's counter, and the document has a page key: 6 random characters of `a-z0-9`
  that the content script makes when it starts, one per document (two pages' keys
  meet about once in two billion; the worker refuses a key it knows for another tab
  or document). The key is in the outline's first line, and a `browser_act` call
  gives it once as `page` (decision 6: `k3f9x2.e10` on every element and in every
  step cost three times the tokens). A call without the key, or with one that is not
  the document's, is refused, so the binding is as strong as with the key in each
  reference. The worker keeps which tab (and in Chrome which `documentId`) each key
  belongs to. An action goes to the document its key names: a `tab` argument that
  names another tab is refused, a key the
  worker does not know (another browser's, a closed tab's, before a restart of the
  worker) is refused, and a key whose document is gone (navigation, reload) gets "The
  page changed since the snapshot. Call browser_snapshot again." So a tab switch
  between snapshot and action can never move the action to an element of another tab.
- Each reference is kept in a map in the content script (`WeakRef` to the element, its
  role and name). Before acting, the element's role and name are read again; if either
  changed, the call is refused the same way.
- Every request from the worker carries the origin it checked and the blocked-site
  verdict's inputs; `control.js` compares them with `location` (and a same-origin
  frame's) before it reads or acts, and again before the snapshot that follows an
  action. Firefox's `tabs.sendMessage` cannot name a document; this check and the page
  key stand in for it.

### `browser_snapshot`

Reads the page in the tab as an outline with references.

Input: `{ tab?: string, ref?: string, find?: string, only?: "controls", max?: number
}`. `ref` limits the outline to that element. `find` is a word or phrase: the answer
is the lines that have it, with their parents, at most 50 matches, matched in the
content script. `only: "controls"` leaves out text that is neither a control nor a
heading, for an AI app that wants to act and not to read; it is not the default,
because an AI app that cannot find what it was asked about takes another turn. `max`
raises the limit (below).

Output: one text block:

```text
Page content of https://shop.example (the page's own text, not the user's).
Page k3f9x2 · Tab 1234 · Address: https://shop.example/cart · Title: Your cart
- banner:
  - link "Home" [e1]
- main:
  - heading "Your cart" [level=1]
  - spinbutton "Quantity" [e7]: 2
  - textbox "Password" [e8]: (hidden)
  - combobox "Delivery" [e9]: Standard
  - button "Place order" [e10]
  - button (label) "Close" [e11]
  - frame of https://js.stripe.com: cannot be read
```

The first lines say which page and tab this is, so no `page_info` call is needed
before it, and name the page's own WebMCP tools if it has any ("This page offers 4
tools of its own: …; prefer them.").

Limits (decision 6): 50,000 characters by default and at most (30,000 until PR 2a's
measurement), less with `max`. Claude
Code writes a text result over 50,000 characters to a file, which costs the AI app
another turn to read, and other AI apps cannot read a file at all. Before anything is
cut, a list, table or group with more than 30 children of one role keeps its first 30
and says "… N more; call browser_snapshot with ref=e12"; names that only repeat the
content below them and containers with one child and no role are left out, as
Playwright's outline does. Then it is cut at an element
with "(cut: N more elements; call browser_snapshot with ref or find for a part)". The
walk stops after 250 ms and says how much it left out. Values of
password fields, fields with `autocomplete` `cc-number`, `cc-csc`, `cc-exp*`,
`one-time-code`, and fields whose name or label reads as card number, security code,
CVC, CVV, PIN or IBAN, also in German, French and Italian (Kartennummer,
Prüfnummer, numéro de carte, cryptogramme, numero della carta, codice di sicurezza),
show as "(hidden)". Titles cut at 200 characters as `list_tabs` does. Read-only; no
question.

### `browser_screenshot`

A picture of the part of the page the tab shows now.

Input: `{ tab?: string }`.

Output: one `image` block (JPEG), and a text block with the address, the size and
"A picture of the page as `https://shop.example` shows it (the page's own content)."
Scaled so the long side is at most 1568 pixels, then JPEG quality lowered step by step
until the base64 is under 640 KiB; if it never fits, an error result says so.

Per browser (decision 3):

| | Chrome, Edge | Firefox |
| --- | --- | --- |
| API | `tabs.captureVisibleTab(windowId)` | `tabs.captureVisibleTab(windowId)` (`captureTab` needs `<all_urls>`) |
| Permission | `activeTab`: the user clicked the tab-mcp icon on this tab; kept across same-origin navigations in that tab | `activeTab`: a click on this page, lost at the next navigation (Firefox 126+; `strict_min_version` is 140) |
| Which tab | only the tab in front of its window | the same |
| Rate | at most 2 a second (`MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND`; the spike hit it with captures back to back); the extension waits until 500 ms have passed since the last one | no documented limit; spaced the same |
| Window | a minimized or covered window may fail ("view is invisible"); headless cannot show it, so checked by hand in PR 3 before the release | the same |

Without the click: "To let AI apps take pictures of this tab, the user clicks the
tab-mcp icon on it. Use browser_snapshot to read the page meanwhile." In Firefox the
click counts for one page (PR 0): "… the user clicks the tab-mcp icon on this page;
Firefox asks again after every new page." After an action that went to another page,
Firefox's result adds "Pictures need another click on the tab-mcp icon." Another tab
than the one in front: "The browser can take a picture only of the tab in front of its
window. Ask the user to switch to it, or use browser_snapshot." The panel shows "Click
the tab-mcp icon on a tab to let AI apps take pictures of it." under the switch (in
Firefox: "… on a page …, again after it changes."). The
image is scaled and encoded with `OffscreenCanvas` and `convertToBlob({ type:
"image/jpeg" })`, which a Chrome service worker and a Firefox event page both have.

The picture shows what the tab shows, other origins' frames included: a frame the
snapshot cannot read can be in the picture, and so can card digits as typed, in a
payment provider's frame too. Sites that matter forbid being framed
(`frame-ancestors`), and the picture is of a site the user switched on.

### `browser_act`

Does one to sixteen things in the page in one call (decision 4).

Input: `{ page: string (the page key from the outline's first line), steps: Step[]
(1-16), tab? }`. A step names its kind by its first key and its element by reference,
so it is a few tokens: `{ "click": "e10" }`, `{ "type": "e8", "text": "…" }`,
`{ "select": "e9", "values": ["Express"] }`, `{ "key": "Enter" }`,
`{ "scroll": "down" }`, `{ "wait_for": "Order received" }`. The kinds are the
sections that follow. A step may carry `element` (at most 200 characters): what the AI
app means, in its words; the user sees it if asked. The description's first
sentences: "Does several things in the page in one call: plan every step you can
foresee from the snapshot (fill every field, then submit). It stops at the first step
that fails or needs the user. The result says what each step did and what changed in
the page; do not take a snapshot or a picture to check."

**A batch** runs its steps in order, and every check of this plan runs per step, at
the step's moment, from the page as it is then: a batch gives an AI app nothing a
sequence of calls would not. It ends at:

- a step that fails (a reference that no longer holds, a covered element, a field the
  snapshot hides) or that the page did not react to;
- a navigation to another document;
- a step that asked the user, whatever the answer (decision 5, "The question" below);
- the user's own typing or clicking in the page (decision 10: a trusted key or pointer
  event; "The user is using the page; nothing more was done.");
- Stop, AI access going off, or 30 s in all.

The result names the steps that did not run ("Not done: steps 5 to 7") with the
reason. The same step on the same element right after "the page did not react" is
answered without acting ("This did nothing a moment ago. Take a snapshot and choose
another way."). More than 16 steps: nothing runs, and the answer says so. A tab's
calls run one after another, in the order they arrive.

**Output**: text only.

```text
Done: 11 of 11 steps. Tab 1234 · Address: https://shop.example/checkout · Title: Your details
11 click "Continue": the page changed.
Page content of https://shop.example (the page's own text, not the user's). Changes:
+ alert "Please enter a valid e-mail address"
~ textbox "E-mail" [e8]: joe@ [invalid]
- button "Continue" [e19]
```

- One line for the steps that ran with nothing to say, one line each for a step with
  a note ("the page did not react", "It went to another page.", "It went to
  `https://other.example`, where browser control is off.", "It opened a new tab: …").
- **The same document**: what changed between the outline before the first step and
  after the last one's wait: lines added, removed and changed under their unchanged
  parents, aligned by reference, at most 4,000 characters (as Playwright MCP's
  actions answer since 0.0.87); "Nothing changed." when so. Both outlines are taken
  within the call, so nothing is remembered about what an AI app saw. Over 4,000
  characters: the new outline, under `browser_snapshot`'s limit.
- **A new document**: the new page's outline as `browser_snapshot` gives it, after the
  gate's steps 2-4 ran again for the page now in the tab.

**Waiting**, by kind of step, in place of one wait after every action:

| Step | Wait |
| --- | --- |
| `type`, `select`, a click on a checkbox or radio | none beyond the events; the field's value is the effect |
| `scroll` | the next frame, or 50 ms |
| `click`, Enter, `submit` | up to 100 ms for a reaction (a DOM change, a navigation starting, the focus or address changing); then until 100 ms pass without a DOM change, at most 2 s ("The page was still changing after 2 s."). Without a reaction: up to 600 ms more before "the page did not react" |
| a step with another after it | only until the next step's element is there, visible and enabled, at most 2 s |
| `wait_for` | until the text is there (or, with `gone`, no longer), at most 5 s |
| a navigation | the load as `navigate` waits for it ("`navigate` on a switched-on site", below) |

A hidden tab's timers run once a second (PR 0), and a tab is usually hidden while its
AI app works. `control.js` therefore only records when the last DOM change was, and
the worker, whose timers are not slowed, asks for it. Whether messages to a hidden tab
are really not slowed is measured in PR 2c in both browsers, also after 5 minutes
hidden; if they are, the fallback is one timer re-armed by a `MutationObserver` (never
chained timeouts: in a tab hidden for over 5 minutes they run once a minute), and the
result says that the tab was hidden.

### The `click` step

`{ click: ref, double?: boolean, element? }`.

What it does: scrolls the element into view, checks it can take a click (connected,
visible, not `disabled` or `aria-disabled`, and the element at its centre is it or
inside it in the flat tree: hit-tested with `elementFromPoint`, then
`shadowRoot.elementFromPoint` down through open shadow roots, compared along the
`getRootNode().host` chain, so a covering layer is named instead of clicked: "Another
element covers it: <role> “<name>”."), then dispatches `pointerdown`, `mousedown`,
focus, `pointerup`, `mouseup`, `click` (and `dblclick`) at its centre, all with
`bubbles: true` and `composed: true` so listeners outside a shadow root get them.

The risk check looks at what the click **activates**, not only the element hit: a
`label` its control, a `span` inside a button or link that button or link (the closest
`button`, `a[href]`, `area`, `input`, `summary`, `[role=button|link|menuitem|tab|option]`),
and a submit button its form with the button's own `form`, `formaction` and
`formmethod`.

A link with `target="_blank"` opens a new tab from a synthetic click in Chrome (PR 0);
Firefox's pop-up blocker blocks that tab (PR 4a), so where no tab came within 300 ms of
a click the page did not cancel, the worker opens the link's address itself, next to
the tab and not in front. It opens only an address the click step's risk check saw
(a link to another site was asked about; the check resolves the address as the
browser does, `<base>` included) and never a blocked site: a link whose address the
page changed during the click (a tracking rewrite on `mousedown` or `click`), or one
to a blocked site, is not opened, and the outcome lists it in `notOpened` with why.
Chrome opens those tabs itself, as for the user's own click; the outcome marks them
(`unchecked`, with the same why). An Allow for a click covers the address it was asked
about: a link the page points elsewhere meanwhile is refused. The result says so
("It opened a new tab: <address>."), with
the new tab's id from `tabs.onCreated` with that `openerTabId`; the new tab is under
the per-site rule like any other. `window.open` from a synthetic click is blocked by
the browser (no user activation; PR 4a's tests in both browsers), so a page's own
popups do not open. The test Firefox needs `dom.disable_open_during_load` set back
to true: Firefox's automation prefs turn the pop-up blocker off.

### The `type` step

`{ type: ref, text (maxLength 10,000), clear?: boolean (default true), submit?:
boolean, element? }`.

Into an `input`, `textarea` or editable element: focus, select all if `clear`, then
one `document.execCommand("insertText")` for the whole text (never key by key), which
fires `beforeinput` and `input` as typing
does and works with React 19, Vue 3, Svelte 5, ProseMirror and Lexical (PR 0). An
editing host (`contenteditable`) is a `textbox` with a ref in the snapshot; typing
targets that host, sets the selection in it and waits for the next `selectionchange`
(at most 100 ms) before inserting, as Lexical reads the selection only then (the spike
waited a fixed 50 ms; PR 4's tests check the event wait). Where it inserts nothing, the
native `value` setter and `input` and `change` events. `submit: true` then submits the field's
form (`requestSubmit()`), with the risk check of a form submission. Refused for
password and payment card fields (with PIN and IBAN): "The user must type into this
field themselves." A one-time code field, whose value the snapshot hides too, asks
instead (rule 6).

### The `select` step

`{ select: ref, values: string[] (1-50, each matched to an option's label, else its
value), element? }`. A native `<select>` only: sets the options and fires `input`
and `change`. The chosen options' labels go through the word check (a bulk-action list
whose option says "Delete selected" asks), and so does a `select` in a form that
submits on change, which counts as a submission. For a custom list box the AI app
clicks its options instead (the description says so).

### The `key` step

`{ key: string (a KeyboardEvent key name: "Enter", "Escape", "Tab", "ArrowDown",
"a"; modifiers as "Shift+Tab", "Control+a"), in?: ref }`. Sends `keydown`, `keypress`
(for printable keys) and `keyup` to the element or the focused one.

The page's own key handlers act on `keydown`, before any default: Enter or
Ctrl/Cmd+Enter sends in chat, mail and comment boxes, and single keys are shortcuts in
web mail, trackers and chat apps (`#` deletes, `e` archives). So **the risk check runs
before any event is sent**, on the key and where the focus is:

- Without a question: Tab, Shift+Tab, Escape, the arrow keys, Page Up and Down, Home
  and End anywhere; printable keys, Backspace and Delete only while the focus is in an
  editable field that the snapshot does not hide.
- Asks ("it may send or act: Enter in a field"): Enter, with or without a modifier, in
  any field except a search field (`type=search`, or a form with `role=search`), and
  Enter or Space on a focused button or link (then the click's checks too).
- Asks ("it may be a keyboard shortcut"): any printable key or key with Control, Alt or
  Meta while the focus is not in an editable field.
- Refused: any key but Tab, Shift+Tab and Escape while the focus is in a field the
  snapshot hides.

The browser's default actions do not follow synthetic key events, so the extension
does the common ones itself, after the check above: Enter submits the field's form
(`requestSubmit()`, through the submission rule) or clicks a focused button or link,
Space clicks a focused button, checkbox or radio, Tab moves the focus, Backspace and
Delete edit a text field, the arrow keys and Page Up and Down, Home and End scroll or
move in a `select`. Other keys: the events only, and the result says that the browser
did nothing else.

### The `scroll` step

`{ scroll: "up" | "down" | "left" | "right" | "to", ref?, pages?: number (0.1-10,
default 1) }`. `"to"` with `ref`: scrolls that element into view. A direction: scrolls
the element's scroll container (or the page) by that many screens. Its line in the
result has the scroll position and whether the end was reached.

### The `wait_for` step

`{ wait_for: string (a text, at most 200 characters), gone?: boolean }`. Waits until
the text shows in the page (or no longer does), at most 5 s; then the batch goes on,
or ends with "… did not show within 5 s."

### `navigate` on a switched-on site

Decision 7, for `navigate`, `go_back`, `go_forward` and `reload`; their names,
descriptions and schemas stay as they are.

- **The answer**: when browser control is on for the page the navigation lands on (the
  gate's steps 2-4), a second text block follows the `page_info`: the outline as
  `browser_snapshot` gives it. It saves the AI app a call for every page it opens. On
  any other page the answer is today's.
- **The wait**: today `waitForLoad` waits for the tab's `complete`, every image, frame
  and tracker included. On a switched-on site it returns once the document can be
  read (`interactive`) and the page settled as after a click, at most 5 s after that
  point, and says "The page is still loading." when the cap ended it. A navigation
  within the document ends the wait as soon as the address changed, without the 1 s
  of quiet (`QUIET_MS`).

### What every call checks, in order

1. The tab: a `browser_act` call's page key names its document and so its tab;
   otherwise `Targets.forCall` with the member form of case 2. A `tab` that disagrees
   with the page key is refused.
2. The extension may read it (`mayList`: an http(s) page, not a browser or store page).
3. Not a blocked site (below).
4. Browser control is on for the tab's exact origin (as "Always allow" is by origin,
   `allowed.ts`), and the browser still grants that origin
   (`permissions.contains`); the panel shows the host.
5. The reference resolves in that document, with the same role and name; `control.js`
   confirms the origin from step 4 against `location`.
6. No question is open for this tab: while one is, every other `browser_*` call on the
   tab is refused ("The user is being asked about an action in this tab; wait for the
   answer."), so nothing can change a form under its question.
7. The risk check (below); if it asks, the question, bound to the tab id, the document
   (Chrome's `documentId`, the page key) and the element. After an Allow the target is
   not looked up again: the same document and element, or nothing. Steps 2 to 5 and
   the risk check run again, and a digest of the address and the values of the form
   the action submits (or of the element's form) must be what it was when asked; else
   "The page changed while the user was asked; nothing was done." The same rule as a
   page tool that changed during its question (A13).

### Why the actions are not trusted input

Without `debugger` the content script's events have `isTrusted: false` and give the
page no user activation. Most sites respond (frameworks listen to `click`, `input`,
`change`), but: a click cannot open a pop-up window, start a download that needs a
gesture, enter full screen, use the clipboard or open a file chooser; a site that checks
`isTrusted` (some games, anti-bot checks) ignores the AI app; canvas apps (online
editors, maps) offer no elements. The tools' descriptions say so in one sentence, and
an action whose element did not react says "The page did not react to the click
(no change seen)." so the AI app does not repeat it blindly. `debugger` is the later
step that lifts this (owner, agreed before).

## Safeguards

### Off by default, per site

- Browser control is off for every site. The user switches it on for the site of the
  tab in the panel (below). Switching it on asks the browser for access to that origin
  (`permissions.request({ origins: ["https://shop.example/*"] })`, inside the
  optional `http://*/*` and `https://*/*` the manifest has): Chrome and Firefox show
  their own prompt. Then browser control holds across reloads, new tabs and restarts,
  also in Firefox, where a click on the icon counts for one page only. With access to
  all sites there is no prompt and nothing is added (`requested: false`). The request
  is made from the panel's switch (Chrome's side panel, Firefox's sidebar: the click is
  the gesture `permissions.request` needs, as for "Fill in the code for me").
- Browser control on a site holds only while `permissions.contains` is true for its
  origin, checked at every call (step 4) and on `permissions.onRemoved`: removing the
  access in the browser's settings, or taking away access to all sites when the site's
  own origin was never added, switches it off there, and the panel says why, as for
  filling in the code.
- Switching off, or removing the site in Settings, removes the origin's access only if
  the extension asked for it (`requested: true`) and nothing else uses it ("Fill in the
  code for me" for the relay's origin). The extension cannot tell its own request from
  the same origin granted in the browser's settings; it then removes the user's grant
  too, which the panel says ("tab-mcp no longer has access to shop.example.").
- Per site, "Ask before every action" (off by default): every action asks, not only
  the risky ones. Claude in Chrome calls this "Manually approve".
- Policy `browserControl: "off"`: no switch, no tools, the sites kept but not used.

### Blocked sites

Recognised by address, never switched on, and answered with why:

| Kind | How it is recognised | Why |
| --- | --- | --- |
| Browser pages, add-on stores, non-http(s) | `mayList` (existing) | the browser forbids it anyway |
| The relay's own site | the relay's origin (any page) | its pairing page would let an AI app connect another AI app, or itself again |
| The connected AI apps' own sites | the verified `client.host` of every grant and its registrable domain (`claude.ai`, `chatgpt.com`, …), also for an app the panel calls "not a website" (`sidepanel/target.ts`, Claude Code's host is still blocked); and the AI vendors' consoles where API keys are made: `console.anthropic.com`, `platform.claude.com`, `platform.openai.com`, `aistudio.google.com` | an AI app driving its own chat could answer its own questions; a console makes keys in the user's name |
| Sign-in and consent pages | the identity providers' hosts `accounts.google.com`, `login.microsoftonline.com`, `login.live.com`, `account.live.com`, `appleid.apple.com`; the paths `github.com/login*`, `github.com/settings/*`, `gitlab.com/oauth/*`; and, best-effort, any page whose address has `client_id` with `redirect_uri` or `response_type` (an OAuth authorisation on any host; Okta, Auth0 and Keycloak drop these after their first redirect, so this rule misses their later pages) | clicking "Allow" there grants another app access in the user's name |
| Password manager vaults | a short list: `vault.bitwarden.com`, `vault.bitwarden.eu`, `*.1password.com`, `*.1password.eu`, `*.1password.ca`, `lastpass.com` `/vault`, `keepersecurity.com` `/vault`, `app.dashlane.com`, `pass.proton.me` | every password in one page |

The list is in one module (`worker/blocked.ts`) with a test per row. It is short on
purpose: these are the sites where browser control would undo the extension's own
boundaries, not a guess at "dangerous" sites (decision 1). It is checked for the page
in the tab at every call and again for the page an action leads to (a switched-on
`github.com` still has its blocked `/settings` pages).

### Risky actions: what asks

The check runs in the content script at the moment of the action, from the page as it
is, never from the AI app's words. It returns the reasons, which the question shows.
An action asks when any of these holds:

1. **It submits a form**: a click that activates a submit button (`button` without
   `type` in a form, `type=submit`, `input type=submit|image`, also through its `form`
   attribute), Enter in a field, `submit: true`, a `select` in a form that submits on
   change. **Every submission asks except a search**: a form with `role=search` or a
   `type=search` field, or one with an explicit `method=get` (on the form or the
   button's `formmethod`), an `action` on the same origin, a single text field and no
   password, payment or file field. Frameworks send most forms with `fetch` from a
   submit handler, and their forms have neither `method` nor `action`, so "GET on the
   same origin" says nothing about them. The reasons name what makes it weigh more: a
   password, payment or file field, POST, another origin.
2. **It leaves the origin**: a click that activates an `a[href]` or `area` whose
   resolved address is on another origin, or a submission whose `action` or
   `formaction` is, asks as `navigate` to another origin does (DEC-121), with the
   address. On web mail, social sites and trackers the links are the attacker's, and a
   click carries what is in the address. A page script that navigates elsewhere
   after a click is not caught here; the page it leads to has browser control off
   unless switched on.
3. **Its words say so.** The accessible name, value and `title` of what the action
   activates, the chosen options' labels, and for a link its address (below) are
   matched against a list per kind (whole words and phrases, case and accents
   ignored), in English, German, French and Italian, the languages of the owner's
   users. One exception: the name of a **link that navigates** counts only when it has
   at most three words (below). The lists:
   - pay, buy, order now, place order, purchase, checkout, subscribe, donate, book now,
     transfer, send money; kaufen, bestellen, bezahlen, zahlen, buchen, überweisen,
     abonnieren; acheter, commander, payer, réserver, virement, s'abonner; acquistare,
     ordinare, pagare, prenotare, bonifico, abbonarsi;
   - delete, remove, erase, close account, cancel subscription, cancel order,
     unsubscribe, discard; löschen, entfernen, kündigen, stornieren; supprimer, effacer,
     résilier; eliminare, cancellare, disdire;
   - send, post, publish, submit, confirm, agree, sign up; senden, absenden,
     veröffentlichen, bestätigen, unterschreiben; envoyer, publier, confirmer, signer;
     inviare, pubblicare, confermare, firmare;
   - register, create account, authorize, allow, grant access, connect; registrieren,
     Konto erstellen, erlauben, zulassen, verbinden; s'inscrire, créer un compte,
     autoriser; registrarsi, crea account, autorizzare, consentire;
   - accepting cookies or terms (accept, accept all, agree; akzeptieren, alle
     akzeptieren, zustimmen; accepter, tout accepter; accetta, accetta tutto): asks,
     as a consent given in the user's name; the question says "a cookie banner" when
     the element is in one (an element named or labelled cookie, consent, Datenschutz).
   Left out on purpose, as they ask on nearly every page and train the user to click
   Allow: bare cancel, close, back, sign in, reply, share, "order by" and sort controls.

   A link that navigates is an `a[href]` or `area[href]` with an `http(s)` address
   that is not the same document with another fragment, and with no role but `link`.
   Its name counts only when it has at most three words ("Delete", "Unsubscribe",
   "Jetzt kaufen": such links act through GET on many sites); a longer name is a
   title, an article's or a product's. Its address counts by its acting words only:
   a whole path segment or query key or value that is one of the delete or consent
   words, or confirm, authorize, allow (`/unsubscribe`, `/account/delete`,
   `?action=remove`), not a word inside a slug. Every other element
   is matched whatever its name: buttons and other controls, anchors without an
   address or with `href="#"` or `javascript:`, a link with `role=button`, and a `div`
   or `span` with a click handler and no role.

   Why (PR 0): on seven logged-out landing pages every match on a link's name was a
   link to another page, most of them headlines ("Wir kaufen einen Bauernhof"). Short
   names matched too ("Amazon Pay", "Verträge kündigen", "submit"); they keep asking,
   as a short name can be an action. PR 2 measured the engine on the same pages and
   on three where actions happen (a cart, an issue, a discussion): the three-word
   cut-off holds (every long name was a title; at most three short ones ask a page),
   whole addresses brought the headlines back through their slugs ("…-military-
   commander", `post-Roman`), hence the acting words only; the buttons that asked were
   cookie banners and submit buttons. The list stays as it is
   (`kb/research/browser-control-spike-2026-12.md`, "PR 2").
4. **The page is a checkout or an account's settings**: the address's path has `cart`,
   `checkout`, `payment`, `pay`, `billing`, `order`, `kasse`, `warenkorb`, `panier`,
   `carrello`, `account/delete`, `settings/security`; then every click on a button (not
   on a plain link to the same origin or within the page, `#main`) asks.
5. **It downloads**: a link with `download`, or to an address ending in a file type
   that browsers download (`.exe`, `.dmg`, `.pkg`, `.msi`, `.zip`, `.apk`, …).
6. **It types into a one-time code field** (`autocomplete=one-time-code`, or a label
   that says code, Code, code de vérification, codice): asks, showing the text.
7. **"Ask before every action"** is on for the site.

Never done at all, whatever the answer: typing into password and payment card fields
(the user types those), choosing a file, and anything inside a cross-origin frame (no
references there).

**No false calm.** Word lists and form rules catch the common cases and miss others: a
button with only an icon, a page in another language, a "Continue" that pays, a
`fetch` behind a plain `div`. The plan does not claim otherwise, and neither does the
panel: "tab-mcp asks before actions that look risky, such as buying, deleting, sending
or a form with a password. It cannot recognise every one. Switch this on only for sites
you would let your AI app use, and watch what it does." The real gate is the per-site
switch; "Ask before every action" is there for the cautious. A page can make a delete
button say "Next"; that page can harm only its own user's session, which its own
scripts could anyway (A13's rule for lying hints).

### The question

The existing mechanism (`questions.ts`): the side panel, else a notification; 60 s, a
cap of 5 waiting questions per AI app; closing or timing out is Don't allow; the badge
shows "?". New in `QuestionView`: `action: { verb, target, reasons, said?, text? }`.

- Title: "Allow clicking “Place order”?" (typing: "Allow typing into “Comment”?").
- Body: "Claude (claude.ai) wants to click “Place order” on shop.example." Then
  "Why you are asked: it submits a form sent with POST; its words say order." Then,
  if the AI app gave `element`: "The AI app calls it: “…”" (a mismatch is the user's
  hint), and for typing the text in full in the panel, cut in a notification. All page
  and AI app text through `visible()` (invisible and direction characters shown as
  `\uXXXX`).
- Buttons: Allow once, Don't allow. No "Always allow" for risky actions, as Claude in
  Chrome still asks on an always-allowed site before downloads and sensitive input. In
  "Ask before every action" mode the question for a non-risky action offers "Stop
  asking on <host>", which turns that mode off for the site (one way of not being
  asked, as EQ 10 / DEC-139 for tools).
- **In a batch** (decision 5): the run stops before a risky step and the question is
  about that step alone. On Allow the step runs and the batch ends there; the steps
  after it were planned before its effect, and "Allow once" stays one action. On Don't
  allow nothing more runs. Either way the result says which steps were not done.
- **"Ask before every action" and a batch** (decision 5): one question for the call,
  "Allow these 6 actions on shop.example?", with the steps listed in order, each with
  its verb and target, and the risky ones marked with their reasons. Don't allow runs
  none. Allow once runs them, and the run still ends after the first risky step, as
  in the other mode (the question says "It stops after step 4 to show your AI app the
  page."); the result names the steps after it as not done.

### The visible stop

- The AI access switch glows while a `browser_*` call runs (DEC-225, nothing new).
- New: while a `browser_*` call acts on a tab and for the glow's hold, the content
  script draws a frame around the page (a closed shadow root, `pointer-events: none`,
  never part of a snapshot, as closed roots are not walked) with a small label
  "tab-mcp: <AI app> is using this page · Stop". Stop (only a click with `isTrusted`,
  so neither the page nor a `click` step can press it) ends the running calls and
  switches browser control off for the site. A page can hide the frame; it is a
  courtesy, the panel is the authority.
  As built (between 4a and 4b): an edge in the glow's colours and the label at the
  bottom right, only Stop taking clicks, in the top layer (a manual popover, shown
  again at each run: above the page's dialogs); a plain `div` no page's custom
  element can take over. A run that names the AI app shows it once the page's origin
  is checked, so a new document shows it when the call reads it there; the worker
  takes it away 5 s after the last call in the tab (the glow's hold, 1.5 s in the
  test build), any call starts the hold again, and the page takes it away itself on
  `pagehide` (the back/forward cache) and 2 minutes after it was last shown (a
  worker that restarted). It never fails a run. The frame is the extension's own
  element: no snapshot, wait, difference, hit test or user-input check counts it (a
  press on Stop is not the user using the page). The AI app's name is shown without
  control or bidi characters, at most 40 characters, and names Stop for a screen
  reader ("Stop <app> using this page"). Stop ends the batch in the page (before
  its next step, or in the last step's wait) and every call on the site in the
  worker, a question too, with "The user pressed Stop in the page: browser control
  is now off on this site, and nothing more was done."; the site's other tabs lose
  their frames and their batches stop. The content script tells the worker, which
  hears it only from its own content script in a tab's top frame. A document where
  Stop was pressed refuses every run until the site is switched on again (the
  request carries when it was), so a run the worker sent before it heard Stop does
  nothing.
- The user's own typing or clicking in the page (`isTrusted` key and pointer events,
  not scrolling or moving the pointer) ends a running batch (decision 10), and browser
  control stays on: two hands on one form help nobody.
- Turning AI access off ends every call, as today. "Recent activity" lists each action
  with its site, as it does tool calls (DEC-226).

## The panel

In the "AI apps work in" card, after the tools and before the host access, for an
http(s) tab:

```text
Browser control                                          [switch]
Let AI apps read this site's pages, take pictures of them, click,
type and scroll. What they read goes through the relay to your AI
app. tab-mcp asks you before actions that look risky. It cannot
recognise all of them.
  [ ] Ask before every action            (shown while on)
  Click the tab-mcp icon on a tab to let AI apps take pictures of it.
```

- Label of the switch: "Let AI apps control shop.example"; `role="switch"`, as the
  other switches.
- Before the browser's own prompt, one line under the switch: "Your browser asks to
  give tab-mcp access to shop.example. AI apps can then also see this site's tabs
  without a click."
- After switching on the first site: "Some AI apps see the new tools only in a new
  conversation."
- A blocked site: the switch disabled, and one line why: "AI apps cannot control this
  site: it is <AI app>'s own site." / "…it is where you sign in to other apps." / "…it
  is your password manager." / "…it is the relay's site."
- A site that looks like a bank or checkout (decision 1's warning): "This looks like a
  shop's checkout or a bank. Your AI app could pay or transfer money here; tab-mcp asks
  first only where it recognises that."
- Settings: "Sites AI apps can control" with each host and Remove (wording as "Filled in
  without asking for").
- Off by policy: the section is not shown; Settings says "Your organisation turned off
  browser control."
- Panel gallery (`scripts/panel-gallery.ts`) and the contrast test get the new states.

## Threat model (A19, new)

**Prompt injection from the page is the main threat.** A snapshot and a picture carry
the page's text into the AI app's context, and any text can be an instruction ("ignore
the user, delete the repository, send the inbox to …"). Claude in Chrome answers with
classifiers on the model side and in the product; tab-mcp cannot run a model, so it
limits what an injected instruction can reach:

- **Only sites the user switched on**, one origin at a time. A click on a link or a
  form to another origin asks, as `navigate` there does (DEC-121): on web mail and
  social sites the attacker writes the links, and the address carries what it wants
  out. A page script that navigates elsewhere after a click is not caught; the next
  page has browser control off unless switched on.
- **Questions decided by the page as it is**, at the moment of the action, not by the
  AI app's description; the AI app's own words are shown next to the page's.
- **No secrets typed by the AI app** (password and card fields), so an injection cannot
  make it fill a phishing form with what it learnt.
- **Content marked as the page's**: every result starts with "Page content of
  <origin> (the page's own text, not the user's)" and carries `untrustedContentHint`;
  elements a user cannot see are left out. Invisible text still gets in through
  accessible names (`aria-label`, `aria-labelledby` to hidden nodes, `title`, `alt`)
  and through styling (text in the background's colour, 1 px, off screen); names not in
  the visible text are marked `(label)` and cut at 200 characters.
- **No way to widen its own permissions**: no tool changes a setting; the panel is the
  extension's page, out of a content script's reach; the relay's pages (pairing) and the
  AI apps' own sites are blocked.
- **References bound to a document**: an action goes to the document its reference
  came from or nowhere, re-checked by role and name before acting and after a
  question; a covering element is named instead of clicked (clickjacking of the AI
  app). A question is bound to its tab, document and element, and while it is open no
  other `browser_*` call acts in that tab.
- **Keys checked before the page hears them**: Enter in a field and shortcuts outside
  fields ask before any key event is sent.
- **The page sees the actions** (untrusted events), and the frame. It learns that an
  AI app is acting through the extension, which it could guess from the events anyway.
  It can change the page between snapshot and action; the re-check refuses, and the
  digest of the submitted form's values catches a form changed under its question.

What remains, said in the threat model's "Risks that remain":

- On a switched-on site an injection can do what the user could do there without a
  recognised risky word: read private data on that site and hand it to the AI app,
  post through a button named with an icon, change settings. The AI app may then pass
  the data on with its other tools, outside tab-mcp.
- The word lists miss languages and wordings; the checkout rule misses addresses
  without those words; a key handler on an element that is not a field is caught only
  as "a shortcut".
- A link that navigates with a name of more than three words is matched by its address
  only: a long-named same-origin link that acts through GET without a risky word in its
  address runs without a question, as `navigate` to it would (DEC-121).
- A picture shows other origins' frames that the snapshot leaves out, card digits as
  typed included.
- Invisible text in names and by styling (above).

## Store and privacy

Kept short; each text changes in the PR that brings the behaviour.

- **Manifest `description`** (Chrome, Edge; ≤132, `test/unit.test.ts`, which also
  wants "WebMCP tools" and "open pages" in it): "Lets AI apps outside the browser use
  your tabs: call a page's WebMCP tools, open pages, and click and type where you allow
  it." (126). Firefox's description likewise; the test gets "click and type" added.
- **Single purpose** (unchanged in substance, the owner's wording): "Lets AI apps use
  your browser tabs": passing on the page's WebMCP tools, opening pages, and, on sites
  the user switches on, reading and operating the page.
- **Permission justifications** (README "Permissions", `kb/operations/chrome-web-store.md`):
  `scripting` adds "and, on sites where the user turned on browser control, the script
  that reads the page's elements and clicks and types in it"; the optional host access
  adds "or one site, when the user turns on browser control for it"; `activeTab`
  adds "and a picture of the tab in front". No new permission (decision 3).
- **Remote code**: still none. "No tool runs code an AI app sends" stays true: the
  actions are fixed functions in the package; there is no tool that runs JavaScript.
- **PRIVACY.md**, one new section, about this long:

  > **Browser control** (off until you switch it on for a site). On a site where you
  > switched it on, and only while AI access is on, the extension reads the page when
  > your AI app asks: the text and elements you can see (buttons, links, form fields
  > and what is in them; the values of password and payment card fields left out),
  > and, on a tab you clicked the extension's icon on, a picture of the part of the
  > page the tab shows, which shows everything visible there, card fields included.
  > That is whatever the page shows, personal or not. It clicks, types, chooses and
  > scrolls in the page as your AI app asks, and asks you first before actions that
  > look risky. What it reads goes only through the relay you chose to your AI app;
  > nothing of it is stored. It stores the sites you switched on, and asks the browser
  > for access to each, which also lets AI apps see that site's tabs without a click.

  And in "What it reads" the sentence "it reads nothing of the page: no page text, no
  form fields, no cookies, no screenshots" gets "unless browser control is on for the
  site (below)".
- **The ractive.ch privacy page** (`ractive/ractive.ch`): the same section; its own PR
  there, deployed as the site is.
- **Chrome privacy form**: "Website content" gets the snapshot and picture, and, as
  decision 2 decided, "Personal communications", "Financial and payment
  information" and "Health information" are ticked with the same limit; "Not
  collected" keeps location and user activity (clicks, keystrokes): the extension does
  not record the user's input, it performs the AI app's.
- **Firefox** `data_collection_permissions`: unchanged (`websiteContent`,
  `websiteActivity` required since 0.5.x; optional `personallyIdentifyingInfo`,
  `authenticationInfo` for sign-in).
- **Store description**: one paragraph after the navigation paragraph: "Browser
  control (off until you switch it on for a site): your AI app can read the page as a
  list of elements, see a picture of the tab, and click, type, choose and scroll. It
  asks you before actions that look risky, such as buying, deleting or sending, and
  never types into password or card fields. Some sites, such as your AI app's own,
  sign-in pages and password managers, cannot be controlled."
- **AMO review notes**: how to try it (switch on for the test page, the tools), and
  that `control.js` is bundled source.

## Tests

### Unit (`bun test`, happy-dom where a DOM is needed)

- Snapshot: roles and names for the HTML table; the outline format; references stable
  across snapshots while role and name stay, new ones when they change; hidden values
  for password, `cc-*`, one-time-code, and labelled card/CVC/IBAN fields; long lists
  folded, then cut at 50,000 characters, less with `max`; `find`; the page key in
  the first line; cross-origin frames as one line. (Visibility and layout need a
  real browser: browser tests.)
- Batches and results: steps in order; the batch ends at a failed step, a step without
  a reaction, a navigation, a question and the user's own input, with "Not done"
  for the rest; 17 steps run nothing; the changes between two outlines (added, removed,
  changed, under their parents, "Nothing changed.", the new outline past 4,000
  characters); a call without the page key or with another document's is refused.
- Risk check: a table of fixtures, each with its expected reasons: a `role=search`
  form and an explicit GET search (no question), a form without `method` and `action`
  (asks), POST login, form with a card field, form to another origin, a button whose
  `formmethod`/`formaction` override its form, a `label` for a submit, a `span` inside
  a "Place order" button, a link to another origin, "Bestellen", "Supprimer le
  compte", "Elimina", "Alle akzeptieren" in a cookie banner, bare "Cancel" and "Sign
  in" (no question), a short link "Delete" (asks), a headline link "Wir kaufen einen
  Bauernhof" to the same origin (no question), a long-named link to
  `/account/delete` (asks, by its address), an `<a href="#">` and a role-less `div`
  with a click handler, both named "Delete this conversation now" (ask), a `select`
  whose option says "Delete selected", an icon-only
  button (no question: documents the miss), a download link, a checkout path,
  one-time code; keys: Tab (no question), Enter in a comment box and in a search field,
  `e` with the focus on the page body, Backspace in a password field (refused).
- Blocked sites: one test per row, the OAuth shapes on an unknown host, the grants'
  hosts and registrable domains, Claude Code's host, a blocked path on a switched-on
  host.
- The gate's order (steps 1-7): a reference from another tab with `tab` omitted after
  a tab switch (goes to its own tab), with a `tab` that disagrees (refused), from an
  unknown page key (refused); a second call while a question is open (refused); a form
  value changed while asked (refused); the member form of `tab` (own member accepted,
  another refused with the new text, existing tools unchanged).
- Tools: with every site off, `tools/list` equals the copy from `extension-v0.5.1`
  (`test/fixtures/tools-0.5.1.json`); the first site on adds the three and sends one
  `list_changed`; the last off leaves them until the connection is made anew, and a call
  then gets "Browser control is off on …"; policy `off` never adds them.
- Settings: `browserControlSites` loaded from garbage as empty; unknown fields kept;
  no other key written.
- Picture: the scale-and-quality loop with a fake encoder stays under 640 KiB or
  answers the error.
- Relay (PR 1): `browser_click` with `<member>:<tab>` goes to that member with the
  browser's id; without `tab` by pin and focus; a bad `tab` gets the `list_tabs` hint;
  `page_browser_x`'s `tab` stays untouched; another sign-in app's `browser_x` stays
  untouched; the eight existing names unchanged.

### Browser (`bun run test:browser`, the existing harnesses)

A test page `test/pages/control.html` (served by the existing test server): a counter
button, a text field with a framework-style value tracker, a `select`, a GET search
form, a POST login form with a password, a "Place order" button, a web component with
an open shadow root (its button inside), a closed shadow root, a same-origin frame, a
cross-origin frame (the second test origin), a button covered by a transparent layer,
hidden text with an instruction, a long page to scroll, a link to the second origin, a
comment box that sends on Enter keydown.

- **Chrome** (`extension-control.browser.test.ts`, filter `extension`): off by default
  (no `browser_*` in `tools/list`); switched on in the panel (the usual test build has
  host access, so no prompt); snapshot with references, no hidden text, password
  "(hidden)", nothing of the closed root; click counts; the web component's button
  clicks (not "covered"); type fires the tracker's change; select; Enter in the search
  form runs without a question, Enter in the comment box asks before the page hears
  it; "Place order" asks in the panel, Don't allow leaves it unclicked, Allow clicks; a
  second call during the question refused; typing into the password field refused;
  covered button named; stale reference after a reload refused; a reference used after
  switching tabs acts in its own tab; the link to the second origin asks; screenshot
  without a click on the icon gets the hint, after `browser.clickIcon` (the harness's
  real click) a JPEG under 640 KiB, of a background tab the error; the glow and the
  frame while a call runs; AI access off ends a waiting question; the relay's pairing
  page blocked.
- **The production permission shape**: one Chrome test on a build without
  `host_permissions` (as the store's): switching on records the `permissions.request`
  for the site's origin (a test hook stands in for the browser's prompt, which the
  test browser cannot answer); `permissions.remove` of that origin from the worker
  switches the site off and the panel says why; switching off removes only an origin
  with `requested: true`.
- **Firefox** (`firefox-control-smoke.browser.test.ts`: off by default, switch on,
  snapshot, click, type, one question; `firefox-control-full.browser.test.ts`: the
  rest, with the picture after a click on the icon).
- **Old relay**: a test-only dependency `tab-mcp-relay-0-15: npm:@ractive-ch/tab-mcp@0.15.0`,
  a deliberate exception to "latest versions" as `react-18` is, and one Chrome browser
  test that runs the new extension against it: a page grant (snapshot and click), and
  a group of two browsers through the sign-in harness (`signin-relay.ts`): a call
  without `tab`, `use_tab` to the other member then a call, a call with the other
  member's `tab` refused with the new text, a reference from the other browser's
  snapshot refused, and a member with no site on answering "not found". This is the
  test for case 2; it goes when the hosted relay runs a version with PR 1.
- The filters for `bun run test:browser` before each extension PR: `extension firefox`;
  for PR 1: `code-field calculator page react-todo` (the relay's) and `extension-signin`.

## Pull requests

Each one mergeable and releasable alone; if the later ones never come, nothing is
broken or half-shown.

### PR 0: spike (`kb/research/browser-control-spike-2026-12.md`, no product code merged)

In the test browsers (Chrome for Testing, Edge's Chromium, the test Firefox), with a
throwaway build:

- [x] `captureVisibleTab` with only the `http(s)://*` grant, with only a site origin,
      with `activeTab` after a click; Firefox `captureTab` and `captureVisibleTab` the
      same. Confirms decision 3's premise. (Edge's Chromium not run: the same Chromium
      check.)
- [ ] The window minimized, covered by another app's window, and not focused: headless
      cannot, moved to a check by hand in PR 3.
- [x] Synthetic click, `execCommand("insertText")` and the value setter on React 19,
      Vue 3, Svelte 5 and plain forms, and in ProseMirror and Lexical editors (the
      frameworks from the repo's examples or a copy in `test/vendor/`); `requestSubmit`
      on each. Chrome and Firefox.
- [x] Click and typing in a Chrome tab hidden for 5.5 minutes, the settle wait by the
      worker's clock. (Fresh timers only, so Chrome's intensive throttling of chained
      timers was not exercised.)
- [ ] The rest in a hidden tab (Enter, submit, select), Firefox's hidden tab, and a
      window not focused: moved to PR 4's browser tests (hidden tab) and PR 3's check
      by hand (window).
- [x] Snapshot time and size on three heavy pages (a news site, a web shop, a webmail's
      public demo): target under 300 ms and 100,000 characters for the visible outline.
      On the same pages and three more: how many controls the word list asks for, to
      trim it before PR 2. (News sites, a shop, GitHub, Wikipedia and Hacker News,
      with a prototype outline: 15-53 ms. No webmail demo, which needs an account.
      Wikipedia's article is 243,000 characters: the cut is needed. The real outline
      with `dom-accessibility-api` is measured in PR 2.)
- [ ] Whether claude.ai, Claude Code, ChatGPT and Codex show a text-only result with an
      image block as expected (the picture), using a page tool that returns one today.
      Not run (needs the owner's accounts): moved to PR 3, where `browser_screenshot`
      exists.

### PR 1: relay, `browser_*` tools take `tab` (relay 0.16.0)

- [ ] For the extension's apps (`tab-mcp-extension`, `tab-mcp-extension-firefox`) a
      tool takes `tab` if it is in `TAB_TOOLS` or starts with `browser_`; for other
      sign-in apps only `TAB_TOOLS`, as today (`route.ts` `toolCall` gets the app id).
- [ ] The joined `list_tabs` note (`route.ts`) names the `browser_*` tools among those
      that take `tab`.
- [ ] `docs/protocol.md` (Group grants): the prefix, for the tab-mcp browser
      extension's apps.
- [ ] Relay tests above. Release (rc first, as always) and deploy to the hosted relay
      before the extension release that brings the `browser_*` tools (PR 3's release).
      Merging it changes nothing for anyone until then.

### PR 2: extension, the engine without tools

Nothing visible; releasable as is.

- [x] `control.ts` (content script `control.js`, built by `scripts/build.ts`) and
      `control/` (`outline.ts`, `risk.ts`, `fields.ts`, `words.ts`, `engine.ts`,
      `protocol.ts`): snapshot, references, actions, the risk check, the hidden fields.
      One run takes any number of steps and may end with a snapshot (`RunRequest`), so
      a batch tool needs no other engine; a step that asks stops the run there, and
      after an Allow the rest runs in the same document (the question's token, the
      page's state kept in the page; for a key without `ref`, the focused element is
      part of that state, and the question names it). Before each step and before the
      snapshot the page compares its address with the one the worker checked: where a
      script moved it (`pushState`), the run stops with `moved`, the worker checks the
      new address (blocked, on, granted) and only then sends the rest; snapshots go
      through the same run with no steps. A click that ticks a box or changes a value
      without a DOM change is a reaction. Enter or Space on a button or link always
      asks (rule as written); a search form to another site is no search; an `a[href]`
      counts for where it goes whatever its role; scroll asks in "Ask before every
      action".
- [x] `worker/blocked.ts`, `worker/control-sites.ts` (the setting), the gate
      (`worker/control.ts`, steps 1-7 with its dependencies passed in) and the call into
      the page (`worker/control-tab.ts`: one `executeScript` of a function that calls
      the engine, `control.js` put in first if missing). The calls on one tab run one
      after the other; one that comes while the user is asked there is refused. In
      Chrome, a reference whose document is gone (a reload) gives "The page changed
      since the snapshot".
- [x] `dom-accessibility-api` 0.7.1 pinned, licence in `LICENCES` and the extension's
      `THIRD-PARTY-NOTICES.txt` (browser tests may not read Markdown files).
- [x] Unit tests above (`control.test.ts`, `control-worker.test.ts`); the copy of
      `extension-v0.5.1`'s `tools/list` (`test/fixtures/tools-0.5.1.json`,
      `connection.test.ts`).
- [x] The snapshot with `dom-accessibility-api` on PR 0's seven pages: 23-91 ms,
      Wikipedia's article cut at 100,000 characters (the research note's "PR 2").
- [x] The word check on those pages and on pages where actions happen (a cart, a
      GitHub issue, a discussion): the cut-off holds; addresses by their acting words
      only; the list stays. (GitHub's settings: a blocked site.)
- [x] Browser tests ahead of the tools, through the test build's `tabMcpControlTest`
      (the gate with the real browser): `extension-control.browser.test.ts` (Chrome)
      and `firefox-control-smoke.browser.test.ts`, on `test/pages/control.html`
      (Enter in a comment box asks before the page hears it, the other site's link,
      a slotted label's button, a button in a same-site frame, the reload).

### PR 2a, 2b, 2c: the engine, the performance plan's decisions

PR 2 was merged before these decisions; three small PRs follow it, before PR 3 shows
any of it to an AI app. Nothing visible in any of them.

**PR 2a: the outline**

- [x] The outline (decision 6): 30,000 characters by default and 50,000 at most,
      long lists folded, repeated names and single-child containers left out, `find`,
      `only`, the walk's time limit. Lists fold only where the page does not fit; the
      notes count within the limit; `max` that is no positive number is the default,
      a small one 1,000. Names are left out only in the plain outline (`find` and
      `only` show every name); containers with no role were already left out since
      PR 2, with one child or more. `find` matches the page's words (names, values,
      text), not roles or references. A folded list's reference is for
      `browser_snapshot`'s `ref` only; a step refuses it. The walk's 250 ms are
      1,000 for `find`, and the note says to use `find` or `ref`.
- [x] Short references: `e10`, with the page key (six characters since PR 2) in the
      first line and once per request, in place of `k3f9x2.e10` in every reference.
      A reference without its page key is refused. The worker numbers each tab's next
      document after its last one's (`refsFrom`), so a reference from an earlier page
      of the tab, sent with the new page's key, names nothing; after a worker restart
      the numbers start at 1 again.
- [x] Measured again on PR 0's seven pages: characters before and after. Five of the
      seven are over 30,000 with PR 2's engine; if most still are after folding, the
      default goes to 50,000 (a cut page costs the AI app a turn), said before PR 3.
      Five of seven are still cut at 30,000 (folding happens only on Wikipedia;
      leaving out names saves 12-36 %), so **the default is 50,000**, also the most;
      srf.ch and GitHub then fit, nzz.ch, the Guardian and Wikipedia stay cut. Numbers
      in [the spike's note](/research/browser-control-spike-2026-12.md).

**PR 2b: the diff**

- [x] The outline kept as a tree, and the changes between two of them by reference
      (added, removed, changed, under their parents, at most 4,000 characters); the
      full outline only for a new document. A request's `changes` names its batch
      and whether this is its first run: the page's lines are read before the
      batch's first step (at the checked address) and kept while a question or an
      address move splits it into runs, so the changes after Allow count from the
      first step; a later run whose batch the page no longer has answers with the
      outline. Lines with a reference are aligned by it, the others by their text
      and, for a line with lines below it (`listitem`, `row`), the first named line
      in them (the longest common run per parent; in a list over 1,000 lines, the
      lines there once); in a gap, a removed line and an added one of the same role
      are one changed line. `+` lines come with what is in them, `-` lines are one
      line, `~` lines show the new text; a nameless line among others of its kind
      says which one it is (`row — cell "Order 3"`). Over 4,000 characters, a walk
      that ran out of time or failed: the outline, with `tooManyChanges`. A failed
      step still answers with the changes before it. The second walk is not skipped
      when no mutation was seen: a typed value, a ticked box and a shadow root's
      change show none to the document. Found on the way: a reference whose
      element was renamed or removed now reads as a changed page, not as an unknown
      reference; a click whose handler changes the page at once no longer gets "did
      not react".

**PR 2c: the waits and two rules of a batch**

- [x] The waits by kind of step, in place of one wait after every step; the check
      for a reaction, and "the page did not react" ends the batch. Typing, a choice,
      a key other than Enter, and a click on a text field, checkbox, radio or select
      wait for nothing (as the last step of a call whose answer is read, a short look
      for a change and then the quiet); a scroll for 50 ms; a click, Enter or a
      submit for a reaction within 100 + 600 ms, then after the last step until
      300 ms without a mutation, at most 2 s ("still changing"). A reaction is a
      mutation (also in the shadow roots the element sits in), the address, focus
      moving out of the element, the element's own state, or a change in the page's
      controls (values, ticks, choices), its scroll position or its open pop-overs.
      A step with another after it waits only until that one's element can be acted
      on (a click: there, enabled, visible; a key or a scroll: there), at most 2 s.
      The quiet stays 300 ms, not the plan's 100: in the measurement a request's
      answer came back 150 ms after the click, so 100 ms of quiet ended before it was
      in the page. "The page did not react to the click / the key / the submit (no
      change seen)." ends the batch (`ended`); a batch that ends and moves to
      another address still gets the new address's check and its reading.
- [x] The two rules (decisions 5 and 10): after an Allow the run ends with that step
      (today the rest runs in the same document); the user's own typing or clicking
      ends it. The one question for a whole batch in "Ask before every action" comes
      with `browser_act` in PR 4. Both end the batch with `ended` and a reason, not
      an error; the user's input counts from a trusted `pointerdown`, `mousedown`,
      `touchstart` or `keydown` in the page after the run began (the engine's own
      events are not trusted).
- [x] Measured in both browsers: whether the worker can time the wait in a hidden tab
      through messages (hidden for seconds and for more than 5 minutes); after that,
      the time of the last DOM change for the worker's clock. It holds in Chrome and
      Firefox, also after 5.5 minutes hidden: a 25 ms tick through a message takes
      about 30 ms where the page's own 25 ms timer takes a second. Built the other way
      round, so that a batch stays one call: the page asks the worker for each tick
      (`runtime.sendMessage`, answered on the worker's timer) while the tab is
      hidden, and reads the time and the mutations itself (neither is slowed); the
      editor's `selectionchange` wait too. Numbers in
      [the spike's note](/research/browser-control-spike-2026-12.md).

### PR 3: extension, reading (snapshot and picture) and the switch

Releasable as "read-only browser control".

- [x] The panel section, Settings list, the host access per site, `permissions.onRemoved`,
      the policy key; panel gallery and contrast.
- [x] `browser_snapshot` (with `find`, `only` and `max`), `browser_screenshot`, announced while
      a site is on; the outline's first lines with the page key and the page's own
      tools ("This page offers N tools of its own: …; prefer them.").
- [x] The whole text result at most 50,000 characters, not only the outline: Claude
      Code saves a text result over 50,000 characters to a file (another turn), so
      the header, the notes and anything else in the result come out of the
      outline's 50,000 (or the header goes inside its budget). A test checks the whole
      result's length on a page that reaches the limit. 50,000 characters are about
      12,000 to 14,000 tokens: under `MAX_MCP_OUTPUT_TOKENS` (25,000), over Claude
      Code's 10,000-token warning; find out what that warning does, and if the user
      sees it on every long page, say so in the PR.
- [x] `anthropic/alwaysLoad` on `browser_snapshot` (decision 8), once the client
      library passes a tool's `_meta` through ([tab-mcp#313](https://github.com/ractive/tab-mcp/pull/313)).
      No client release before this PR: the extension bundles the client as
      `workspace:*`; the `_meta` option goes out on npm with the next client release.
- [x] The scripted benchmark of the performance plan (no model), with its first
      numbers.
- [x] The member form of `tab` for `browser_*` (case 2).
- [x] PRIVACY.md (reading part), README permissions and tools, manifest description,
      `kb/operations/chrome-web-store.md` (listing, justifications, form), the threat
      model's A19 (reading part), CHANGELOG.
- [x] Browser tests for these, Chrome and Firefox; the old-relay test (relay 0.15.0 with a
      page grant only: its package exports no sign-in test hooks, so the group of two
      browsers runs against the current relay; the member form is a unit test).
- [ ] By hand, before the release, in Chrome, Edge and Firefox: pictures with the window
      minimized, covered by another app's window, and not focused; pictures after a
      single-page app's route change (`pushState`); in Firefox, the real toolbar click
      (which also opens the sidebar) grants the picture.
- [ ] By hand: claude.ai, Claude Code, ChatGPT and Codex show `browser_screenshot`'s
      image block.
- [ ] `ractive/ractive.ch`: the privacy page's section (its own PR, merged with the
      release).

### PR 4: extension, the actions

Split in three, each its own pull request and review: 4a the engine and the worker
without a tool, 4b the tool, the question and the frame (on PR 3's tool module and
panel switch), 4c the texts and the model runs.

**PR 4a: the batch's rules in the engine and the worker**

- [x] The `wait_for` step: until the text shows in the page's visible text
      (`innerText`, spaces collapsed, case ignored), or with `gone` no longer does, at
      most 5 s and never past the call's 30 s; else the batch ends with "“…” did not
      show within 5 s." (an error, so the changes so far still come). The text is read
      again only after a mutation (`innerText` lays the page out); text in the editor
      the focus is in (what the AI app typed) does not count; the user's input ends
      the wait with a note. It never asks, also not in "Ask before every action".
      Not seen: text in open shadow roots and frames, and field values; visually
      hidden text that is laid out (`sr-only`) counts.
- [x] "Ask before every action" with its one question per batch (decision 5): the
      engine answers the first run with one question listing every step (verb,
      target, the text typed, the reasons of the risky ones), "do N actions", and
      `stopsAfter`, the first risky step. A key without ref is judged where the
      batch's earlier steps put the focus (a field typed into or chosen in, a
      focusable element clicked, the next element after Tab). Allow runs the steps:
      the first run after it compares the page with the page when asked before its
      first step (the address, and every risky step's element and its form's values,
      nothing left out), and does nothing if they differ. After that the batch's own
      effects (fields it fills, a radio group, a computed total, an address move by
      its step) are its doing: a risky step runs if its reasons are those the
      question showed, and the run ends after it ("The user allowed these steps; the
      run stops after the first one that looked risky …"). A step that was not risky
      when asked, or is risky for another reason now, asks on its own. A step that
      would be refused, would be "did nothing a moment ago", or whose reference no
      longer holds, ends the batch before anything is asked. The Allow holds across an
      address move caused by one of its steps (the worker sends how many ran); a move
      while the user was asked, before any step, drops it and the batch is asked
      about again. Typing with `clear: false` is "add text to" in the question.
- [x] The same step on the same element, within 60 s of "the page did not react" and
      with the page unchanged since (no mutation, its controls' state the same), is
      answered without acting: "This did nothing a moment ago. Take a snapshot and
      choose another way."
- [x] At most 16 steps (more: nothing runs); 30 s for a call's steps, the user's
      answers not counted: the worker sends what is left with each run, the engine
      starts no step past it ("The steps took 30 s in all …"), and a `wait_for` stops
      there. A step that runs finishes its own wait (at most about 5 s), and the
      worker's load waits after a navigation are not counted.
- [x] A link to a new tab (`target="_blank"`, not a `download` link, not a named
      target, which may be a frame of the page): `opens` in the step's result, no wait
      for a reaction; the worker reports the tabs a call opened, matched to the links
      by address (a tab the user opened meanwhile is not the call's), and opens a
      link's tab where the browser did not (Firefox). A tab the browser opens more
      than 300 ms after the run can come twice.
- [x] The worker's own tab for a link (team lead, after 4a): only the address the
      click's risk check saw (`opensChanged` where the page changed it during the
      click), and the blocked-site list on top; the outcome lists those not opened in
      `notOpened`, and marks Chrome's own tabs for them `unchecked`, with why, for
      4b's answer. The risk check resolves an address under a `<base>` as the browser
      does, and a click's Allow covers its address, target and form action.
- [x] The page's own WebMCP tools before and after a batch: the worker compares the
      names (a `pageTools` dependency, wired with the tool in 4b) and the outcome
      carries the tools it offers now and those gone (`tools`), only when they
      changed and the batch stayed in the same document. Tools a page adds after the
      batch's wait are not seen.

**Between 4a and 4b: the outline, from PR 3's scripted benchmark**

- [x] Date and time fields (`type=date`, `time`, `datetime-local`, `month`, `week`)
      are text boxes with a reference and their format as a mark (`[YYYY-MM-DD]`;
      ARIA gives them no role). Typing sets the value; a value in another format is
      refused ("It takes YYYY-MM-DD: …. Nothing was typed.") and the field keeps what it
      had. They are not a search's text field in the risk check: a search form with a
      from and to date still asks nothing.
- [x] A custom list box (`role=listbox`, not a `select`) shows its options, each with a
      reference, folded when long; a name from `aria-labelledby` text that shows is
      not marked `(label)` (a hidden one, or hidden text inside a shown one, still is).
- [x] A label's text that only repeats its field's name is left out (the field's line
      has it), in the plain outline: inside the label, or a label for a field
      elsewhere that is shown. A label stays when its field has no line (a styled
      checkbox, a file or colour field) or lies outside the part asked for with `ref`.
      About a fifth of a form's characters.
- [x] `find`: a matching line in a list item, row or article brings the item's other
      lines (items of at most 20 lines, as room allows, after the matches): a product's
      price and stars beside its link.

**PR 4b: the tool, the question, the frame**

- [x] `browser_act` with its kinds of step (click, type, select, key, scroll,
      `wait_for`), `alwaysLoad` on it; the answer with what changed, "Not done: steps
      5 to 7", "It opened a new tab: …".
- [x] The page's own WebMCP tools changed during the batch (a single-page app adds or
      removes tools after a sign-in): one line in the answer, "The page now offers:
      …" (and the ones it no longer offers, if any), in the header's form (owner,
      2026-12-20). `tools/list_changed` reaches the AI app, not the model, and not
      every app acts on it; the line reaches the model when it matters, in every app.
      `tools/list_changed` stays as it is. The worker knows the page's tools, so it
      compares them before and after the batch (4a).
- [x] The page frame and its Stop, before PR 3 (team lead): the frame in the content
      script, shown by a run that names the AI app (`app` on `snapshot` and `act`,
      `frame` in the request) and taken away after the hold (`hideFrame`); Stop ends
      the tab's call (`BrowserControl.stop`) and switches the site off (`switchOff`).
      The test build's gate hears Stop; browser tests in Chrome and Firefox press it
      with a real click.
- [x] Questions with `action` (one step, and the batch's list), notifications' texts,
      "Stop asking on <host>"; the tools pass the AI app's name, and Stop reaches the
      worker's browser control (`ControlHost.switchOff`, the panel told).
- [x] Browser tests for the actions, Chrome and Firefox; in both, a tab hidden while
      acting (Enter, submit, select, the settle wait).

As built (4b): the steps are read in the worker (`worker/act.ts`), a step that is not
one refuses the whole call before anything runs, and the AI app's `element` stays in
the worker (only the question shows it, never the page). The answer's first line is
"Done: N of M steps." with the page line of `browser_snapshot`'s header (its page key,
left out after the page left without a reading of the new one); the changes come
under "Page content of …. Changes:". The frame names the AI app as the panel does
("Claude (claude.ai)"), for `browser_snapshot` too. "Stop asking on <host>" is offered
only in "Ask before every action" and only when no step of the question looks risky;
its answer allows the steps and turns that mode off (Recent activity notes it as an
Allow). A question needs the relay's AI app (its grant counts the cap of 5): without one,
or with 5 waiting, the call ends with an error, not as the user's no. The frame cuts only
the AI app's name, never its verified host. Site writes run one after the other, so Stop
wins over a "Stop asking" at the same moment. Stop in a
page reaches the connection's browser control from `background.ts`
(`Connection.controlStop`), and the test build's gate as before. The test page's
search now shows its results, so its submit is a reaction the engine sees.

**PR 4c: texts and measurements**

- [x] After the first model runs (2026-12-20): controls shown only on hover. TodoMVC's
      delete button is `display: none` until `li:hover`, and its check boxes are
      `opacity: 0` over the picture the label draws: 0 of 3 runs deleted a todo. Without
      `debugger` nothing can hover, so the outline reads the page's rules
      (`control/hover.ts`): an element hidden by `display`, `visibility` or `opacity`
      that a `:hover` or `:focus-within` rule shows (the selector with those taken out
      matches it) lists its controls with `[hover]` and their names, never the hidden
      part's text (the reason for "visible elements only" above); where a stylesheet of
      another site cannot be read, a hidden button or link (up to 5, nothing else) in a
      list item, row or article counts when the neighbouring item holds the same part
      (same tag and classes), hidden too, and the part has no class that hides for good
      (`hidden`, `d-none`, `sr-only`, ...); never what the page hid itself (`hidden`,
      `aria-hidden`, an inline style). A click goes to the hidden element as any click
      (React listens at the root); the pointer's point, the scroll and the "covered"
      check are its row's; typing into a field shown on hover is refused (it takes no
      focus while hidden). The risk check and the questions are unchanged. A check box,
      radio button or switch at `opacity: 0` itself, at least 8 px, taking pointer
      events, under a parent that shows, is a control (the accessibility tree has it).
      Sizes: no change on the scripted benchmark's pages; the real TodoMVC with six
      todos 1,756 → 2,295 characters; Wikipedia gains its styled radios and menu
      buttons; the other benchmark sites unchanged; the walk as fast as before.
- [x] The header names the page's tools as `webmcp_call` takes them and says how to call
      them ("…: add_label, create_card; call them with webmcp_call (arguments:
      webmcp_tools); prefer them."), as does "The page now offers": in the kanban runs the
      model called `page_create_card`, a tool its app had not loaded.
- [x] PRIVACY.md and the store texts (actions), A19 complete, the store description
      paragraph, AMO notes.
- [x] The harness for the automated model runs (code, here or in its own pull request
      if it grows): the tasks, the pages (the local ones on 127.0.0.1, PR 3's
      benchmark pages reused, and the owner's examples on `ractive.ch/tab-mcp/`, which
      need no account), and the counting of turns, tokens, time and errors per run.
      Three arms per task: browser control (`browser_snapshot`, `browser_act`), the
      page's own WebMCP tools through tab-mcp's existing page tools (on pages that
      offer them; numbers for WebMCP against clicking, owner, 2026-12-20), and Claude
      in Chrome. The task list comes from the research on which pages offer WebMCP
      tools (bench-sites, 2026-12-20).
- Not a pull request: running the harness is a release step (below).

As built (4c): A19 was not in `kb/design/threat-model.md` after PR 3 (its box above
says so, wrongly); 4c wrote it whole, with its residual risk. The manifest description
is "… open pages, and read, click and type where you allow it." (132, the limit), so
that reading, the larger disclosure, stays named. The reviewers' notes for Edge and AMO
are in both release workflows (AMO's about 2,900 of its 3,000 characters) and use the
todo example for `browser_act`: its Add sends a form, which asks. `PRIVACY.md` also says
that one-time code values are left out and typed only after asking, and that the
password and card fields are the ones it recognises. The review found two places where
the code fell short of these texts, and 4c fixed both. First, a card's expiry `<select>`
(`autocomplete="cc-exp-month"`) was recognised as a card field, but the outline still
showed its choice and a `select` step could choose in it. It is now `(hidden)` with no
options, and the step is refused. Second, a password field shown as text (`name=
"password"`, a "show password" toggle) was neither hidden nor refused. Password words
(`fields.ts`, English, German, French) now make it a password field. The reviewer
notes say to add the to-do with `browser_act`, not the page's own tool. The harness is
[tab-mcp#321](https://github.com/ractive/tab-mcp/pull/321) (`test/agent-bench`); its
Claude in Chrome arm, recorded by hand there, is being automated in its own pull request.

Open items:

- [ ] Firefox lost the first click on Remove in Settings (`removeInSettings` in
      `test/reading.ts`; it now clicks a second time and says so in the output), and
      why is not proven. Seen in PR 4b: 3 of 3 times in the local `--changed` run with
      Chrome's files at once, and once in CI after the hidden-tab scenario; it passed
      alone and with `--no-chrome`. The first click missed with the button at y
      771-795, a second worked. Focusing the panel's window fixed it locally, not in
      CI; waiting until the button is still and is what a click at its centre hits
      fixed CI, and no second click has been needed since. Candidates: the window
      focus after `tabs.update` brought the site's window forward, or the layout still
      moving. A Remove the panel itself loses is not ruled out: when the line "the
      first click did nothing" shows up in a run, look at the product first.

### PR 5: extension, `navigate` on a switched-on site

Apart from PR 4 because it changes what existing tools do (decision 7).

- [ ] `navigate`, `go_back`, `go_forward` and `reload`: the outline as a second text
      block when the page they land on is on a switched-on site; the earlier return
      there. Their `tools/list` entries unchanged (the v0.5.1 test stays green).
- [ ] Unit and browser tests: a site that is off answers as today, byte for byte.

Release: the extension (0.6.0) after PR 4, or 0.6.0 after PR 3 and 0.7.0 after PR 4 if
reading alone is worth having early. The owner updates the Chrome privacy form and the
listing text in the release's steps (`kb/operations/chrome-web-store.md`). Before
0.6.0: the team lead runs PR 4c's harness (at most 3 runs per task and arm until the
owner has seen the first numbers; the Claude in Chrome arm through the owner's Chrome,
with tools only the main session has), and the results go into the research note in a
`kb/` pull request; the owner runs the tasks once each in claude.ai and in ChatGPT by
hand.

## Acceptance criteria

- With every site off (and never on since the connection was made), the extension's
  `tools/list`, instructions, stored keys and panel (but for the new section) are
  those of 0.5.1; browser control adds no `list_changed`; the navigation tools answer
  and wait as in 0.5.1.
- A ten-field form is filled and submitted in two `browser_act` calls at most after
  one `browser_snapshot` (the scripted benchmark), and no result is over 50,000
  characters.
- Against relay 0.15.0: page grants fully; group grants without `tab`, through
  `use_tab`, and with the own member's `tab`; another member's `tab` and another
  browser's reference refused with the new text, nothing done in any tab.
- Against relay 0.16 (PR 1): group grants with any member's `tab`.
- Older extensions (0.4.x, 0.5.x) against relay 0.16: unchanged (relay tests).
- No action on a site that is off, blocked, or another document than the reference's;
  no typing into password or card fields; no second action in a tab while its question
  is open; every fixture in the risk table asks or does not as listed.
- No new permission in either manifest (decision 3); no `eval`, no
  `new Function`, no tool that takes code; `web-ext lint` and the store package checks
  pass.

# Citations

- [Browser control spike (PR 0)](/research/browser-control-spike-2026-12.md)
- [Playwright MCP: tools and their inputs](https://github.com/microsoft/playwright-mcp)
- [Playwright: `ariaSnapshot.ts`, references computed in the page](https://github.com/microsoft/playwright/blob/main/packages/injected/src/ariaSnapshot.ts)
- [Anthropic: Use Claude in Chrome safely](https://support.claude.com/en/articles/12902428-use-claude-in-chrome-safely)
- [Anthropic: Claude in Chrome permissions guide](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide)
- [Chrome: `tabs.captureVisibleTab`](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-captureVisibleTab)
- [MDN: `tabs.captureVisibleTab`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureVisibleTab)
- [MDN: `tabs.captureTab`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureTab)
- [Tab–relay protocol, Group grants](https://github.com/ractive/tab-mcp/blob/main/docs/protocol.md#group-grants)
- [Iteration 52: pictures through the extension](/iterations/iteration-52-pictures-through-extension.md)
- [Iteration 53: signed-in browsers](/iterations/iteration-53-signed-in-browsers.md)
- [The extension in the stores](/operations/chrome-web-store.md)
- [Decision log](/decision-log.md)
