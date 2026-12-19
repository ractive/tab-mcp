---
type: iteration
title: "Iteration 57: browser control"
status: proposed
description: >-
  A second, clearly marked mode of the tab-mcp browser extension beside the WebMCP
  bridge: on sites the user switches it on for, a connected AI app reads the page as a
  list of elements with references, takes a picture of the visible part of the tab, and
  clicks, types, chooses from lists, presses keys and scrolls by reference. Off by
  default, per site, with a question before actions that look risky, some kinds of site
  blocked, no JavaScript from the AI app, no `debugger`, no new permission. Backwards
  compatible: the tools appear only once a site is switched on; the relay as deployed
  (0.15.0) passes them on unchanged, and for a group with a `tab` of another browser the
  extension refuses cleanly until a relay that routes `browser_*` is out. Plan only.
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

## Owner decisions needed

Three. Everything else in this plan is decided below with its reason; say so where you
disagree.

1. **Financial and health sites: blocked by a bundled list, or not?** Claude in Chrome
   blocks adult and pirated-content sites and asks before financial ones
   ([Anthropic](https://support.claude.com/en/articles/12902428-use-claude-in-chrome-safely)).
   It can roam to any site; here the AI app acts only on sites the user switched on
   one by one, and going to another origin with `navigate` already asks. A bundled
   list of banks would be incomplete from day one (every cantonal bank, every
   neobank, every broker), so it gives exactly the false calm this plan avoids, and it
   would have to be kept up to date in a store release each time.
   **Recommendation: no list.** Instead, everywhere: no typing into password or payment
   card fields, a question before every action that looks like paying, transferring,
   buying or deleting, and a warning line in the panel when the user switches on a site
   whose address or page looks like a bank or a checkout (the same words as the risk
   check, below). Blocked outright are only the kinds of site where browser control
   would undo the extension's own safeguards ("Blocked sites").
2. **Chrome's privacy form: more categories?** Snapshots and pictures carry whatever the
   page shows: a webmail page shows personal communications, a bank page financial
   information. The extension does not look for such data or keep it; it passes the
   page's content to the AI app the user connected, on sites the user switched on.
   **Recommendation: declare "Website content" only (as today), and say in PRIVACY.md
   and the form's text that this content is whatever the page shows**, password and card
   fields left out. The conservative alternative (also ticking personal
   communications, financial and health information, as DEC-233 did for the sign-in)
   is defensible; it makes the listing look like the extension collects such data
   by design, which it does not. Firefox needs no change either way: `websiteContent`
   and `websiteActivity` are required already.
3. **Only if PR 0 finds it necessary: `<all_urls>` as an optional host permission.**
   `tabs.captureVisibleTab` needs `<all_urls>` or `activeTab` (Chrome and Firefox
   docs); Firefox's `tabs.captureTab` names `<all_urls>`. The extension asks for
   `http://*/*` and `https://*/*` (optional) and per-site origins. Whether Chrome and
   Firefox accept those for a picture is not documented; PR 0 tries it. If they do not,
   the choice is between pictures only on a tab the user clicked the icon on (Chrome
   keeps that for the origin; Firefox for one page only), and adding `<all_urls>` to
   `optional_host_permissions` (no install warning; asked once, at the first switch-on
   of a site, in place of the per-site origin). **Recommendation: pictures on clicked
   tabs only in Chrome and Edge, where the grant holds for the origin; `<all_urls>`
   optional in Firefox only if its per-page click makes pictures unusable** — decided
   after PR 0 with its numbers.

## Goal

- On a site the user switched on, the AI app can work with any page, with or without
  WebMCP: read it as elements with references, see a picture of what the tab shows,
  click, type, choose, press keys and scroll.
- Nothing changes for a user who never switches it on: the same tools, the same texts,
  the same stored data, the same relay.
- Every relay and extension in use today keeps working with the new one, in both
  directions; no relay release is needed for any of it to work.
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

**3. A new relay with older extensions (0.4.x, 0.5.x).** PR 1 makes the relay treat
every tool whose name starts with `browser_` as one of `TAB_TOOLS`. An older extension
has no such tool, and a page tool's name always starts with `page_`, so nothing an older
extension offers changes route; everything else in the relay stays. The relay's
existing tests for the eight names stay; new ones cover `browser_click` with and
without `tab`, and `page_browser_x` (a page's tool called `browser_x`), which must keep
its `tab` untouched. Sitegloss, the other extension on the relay, has no tool named
`browser_*` (checked 2026-12-19); `docs/protocol.md` reserves the prefix for the tab-mcp
browser extension's tools that take a `tab`.

Why a prefix and not seven more names: the next tools of browser control (open a tab,
console, network) then need no relay release, the problem this case exists for.

**4. AI apps, settings and stored data.**

- **Existing tools stay byte for byte**: names, titles, descriptions, schemas,
  annotations, behaviour. The server's `instructions` (`INSTRUCTIONS` in
  `worker/tools.ts`) stay as they are; the guidance for the new tools is in their own
  descriptions. A unit test compares the extension's whole `tools/list` with browser
  control off against a stored copy of today's, so a change shows.
- **The new tools are announced only while browser control is on for at least one
  site in this browser** (and not off by policy). Reasons:
  - With every site off, an AI app sees exactly today's list: no new tool to call, no
    longer list in every conversation, no `tools/list_changed`.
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
  - Group grants: `tools/list` goes to one member (pin or focus), so the list follows
    that browser's setting. A browser without any site on then shows no `browser_*`
    tools, though another member has some. Accepted and documented; the alternative
    (always announcing) breaks the requirement above.
- **Stored data**: two new keys in the worker's IndexedDB (`kv.ts`):
  `browserControlSites` (origin → `{ ask: "risky" | "every", since }`) and nothing
  else. No existing key changes shape or meaning, nothing is migrated. An older
  version ignores the key; a downgrade then shows no browser control, and an upgrade
  again finds the sites as they were. Host access granted for a site at switch-on is
  the browser's and stays after a downgrade: the older version may then read that
  site's tabs without a click, which is what the user's grant says.
- **The panel–worker protocol** (`protocol.ts`) is internal to one build: new optional
  fields only (`QuestionView.action`, `TabView.control`).
- **Managed storage**: one optional key, `browserControl` (`"off"` hides the mode),
  added to `managed-schema.json`. Without it, nothing changes; `relay` stays as it is.

## The tools

Seven tools, all named `browser_*`, all with the optional `tab` argument (the same
`TAB_ARGUMENT` schema as today, plus the member form of case 2), all marked
`untrustedContentHint: true`. Results are the extension's own `CallToolResult`s (the
library passes them as they are, `toCallToolResult`), so a snapshot is not sent twice
as text and `structuredContent`.

### The model: references into the page

As Playwright MCP does (its `browser_snapshot` and the actions' `target`): the snapshot
is an outline of the page by ARIA role and accessible name, and every element one can
act on gets a reference, `e<n>`. Playwright computes it in a script in the page, not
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
  see is the cheapest place for an injected instruction.
- Open and closed shadow roots (`chrome.dom.openOrClosedShadowRoot` in Chrome and Edge,
  `element.openOrClosedShadowRoot` in Firefox) and same-origin frames are walked.
  Cross-origin frames are one line, "a frame of <origin>: cannot be read": no content,
  no references (payment widgets and CAPTCHAs live there; that is a safeguard as much
  as a limit).
- Each reference is kept in a map in the content script (`WeakRef` to the element, its
  role and name). The content script lives as long as the document: a reference from
  before a navigation or reload finds nothing and the call says "The page changed
  since the snapshot. Call browser_snapshot again." Before acting, the element's role
  and name are read again; if either changed, the call is refused the same way.

### `browser_snapshot`

Reads the page in the tab as an outline with references.

Input: `{ tab?: string, ref?: string }`. `ref` limits the outline to that element.

Output: one text block, then `structuredContent` with the facts only:

```text
Page content of https://shop.example (the page's own text, not the user's).
Address: https://shop.example/cart · Title: Your cart
- banner:
  - link "Home" [ref=e1]
- main:
  - heading "Your cart" [level=1]
  - spinbutton "Quantity" [ref=e7]: 2
  - textbox "Password" [ref=e8]: (hidden)
  - combobox "Delivery" [ref=e9]: Standard
  - button "Place order" [ref=e10]
  - frame of https://js.stripe.com: cannot be read
```

```json
{ "tab": "1234", "url": "https://shop.example/cart", "title": "Your cart",
  "origin": "https://shop.example", "references": 10, "cut": false }
```

Limits: at most 100,000 characters (A13's cap for a page result), cut at an element
with "(cut: N more elements; call browser_snapshot with ref for a part)". Values of
password fields, fields with `autocomplete` `cc-number`, `cc-csc`, `cc-exp*`,
`one-time-code`, and fields whose name or label reads as card number, security code,
CVC, CVV, PIN or IBAN show as "(hidden)". Titles cut at 200 characters as `list_tabs`
does. Read-only; no question.

### `browser_screenshot`

A picture of the part of the page the tab shows now.

Input: `{ tab?: string }`.

Output: one `image` block (JPEG), and a text block with the address, the size and
"A picture of the page as `https://shop.example` shows it (the page's own content)."
Scaled so the long side is at most 1568 pixels, then JPEG quality lowered step by step
until the base64 is under 640 KiB; if it never fits, an error result says so.

Per browser:

| | Chrome, Edge | Firefox |
| --- | --- | --- |
| API | `tabs.captureVisibleTab(windowId)` | `tabs.captureTab(tabId)` |
| Which tab | only the tab in front of its window; another tab: "Chrome can take a picture only of the tab in front of its window. Ask the user to switch to it, or use browser_snapshot." | any tab of a normal window (to confirm in PR 0; else as Chrome) |
| Rate | at most 2 a second (`MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND`); the extension spaces calls | no documented limit |
| Permission | `<all_urls>` or `activeTab` (docs); whether the `http(s)://*` grant or a site's origin counts: PR 0 | `<all_urls>` (docs for `captureTab`); `captureVisibleTab` also takes `activeTab` since Firefox 126 (`strict_min_version` is 140) |

The picture shows what the tab shows, other origins' frames included: a frame the
snapshot cannot read can be in the picture. Sites that matter forbid being framed
(`frame-ancestors`), and the picture is of a site the user switched on.

### `browser_click`

Input:

```json
{ "type": "object", "properties": {
    "ref": { "type": "string", "pattern": "^e[0-9]{1,6}$",
             "description": "The element's ref from browser_snapshot." },
    "element": { "type": "string", "maxLength": 200,
                 "description": "What you want to click, in your words; the user sees it if asked." },
    "double": { "type": "boolean" },
    "tab": { "...": "TAB_ARGUMENT" } },
  "required": ["ref"], "additionalProperties": false }
```

What it does: scrolls the element into view, checks it can take a click (connected,
visible, not `disabled` or `aria-disabled`, and the element at its centre
(`elementFromPoint`) is it or inside it, so a covering layer is named instead of
clicked: "Another element covers it: <role> “<name>”."), then dispatches `pointerdown`,
`mousedown`, focus, `pointerup`, `mouseup`, `click` (and `dblclick`) at its centre.

Output (every action): `{ done: true, url, title, navigated?: true, origin? }` as text
and `structuredContent`, then the new snapshot as a second text block (Playwright MCP's
actions answer with the page's state too; it saves the AI app a call), after the page
settles: no DOM change for 300 ms, at most 3 s; a navigation waits for the load as
`navigate` does (`waitForLoad`, 30 s). A click that took the tab to another origin says
so; the next call there needs that origin switched on.

### `browser_type`

Input: `{ ref, text (maxLength 10,000), element?, clear?: boolean (default true),
submit?: boolean, tab? }`.

Into an `input`, `textarea` or editable element: focus, select all if `clear`, then
`document.execCommand("insertText")`, which fires `beforeinput` and `input` as typing
does and works with React, Vue and most editors; where it inserts nothing, the native
`value` setter and `input` and `change` events. `submit: true` then submits the field's
form (`requestSubmit()`), with the risk check of a form submission. Refused for the
fields the snapshot hides (above): "The user must type into this field themselves."

### `browser_select`

Input: `{ ref, values: string[] (1-50, each matched to an option's label, else its
value), element?, tab? }`. A native `<select>` only: sets the options and fires `input`
and `change`. For a custom list box the AI app clicks its options instead (the
description says so).

### `browser_press_key`

Input: `{ key: string (a KeyboardEvent key name: "Enter", "Escape", "Tab", "ArrowDown",
"a"; modifiers as "Shift+Tab", "Control+a"), ref?, tab? }`. Sends `keydown`, `keypress`
(for printable keys) and `keyup` to the element or the focused one. A page's own key
handlers run; the browser's default actions do not follow synthetic key events, so the
extension does the common ones itself, each through the same checks as a click or a
submission: Enter (submits the field's form, or clicks a focused button or link), Space
(clicks a focused button, checkbox or radio), Tab and Shift+Tab (moves the focus),
Backspace and Delete (in a text field), the arrow keys, Page Up and Down, Home and End
(scroll, or move in a `select`). Other keys: the events only, and the result says that
the browser did nothing else.

### `browser_scroll`

Input: `{ ref?, direction?: "up" | "down" | "left" | "right", pages?: number (0.1-10,
default 1), tab? }`. With `ref` only: scrolls that element into view. With `direction`:
scrolls the element's scroll container (or the page) by that many screens. Output: the
scroll position and whether the end was reached, then the snapshot.

### What every call checks, in order

1. The tab (`Targets.forCall`, with the member form of case 2).
2. The extension may read it (`mayList`: an http(s) page, not a browser or store page).
3. Not a blocked site (below).
4. Browser control is on for the tab's exact origin (as "Always allow" is by origin,
   `allowed.ts`); the panel shows the host.
5. The reference resolves in the current document, with the same role and name.
6. The risk check (below); if it asks, the question; after an Allow, steps 1 to 5 and
   the risk check again: an element, page or address that changed while the user was
   asked is refused ("The page changed while the user was asked; nothing was done.").
   The same rule as a page tool that changed during its question (A13).

### Why the actions are not trusted input

Without `debugger` the content script's events have `isTrusted: false` and give the
page no user activation. Most sites respond (frameworks listen to `click`, `input`,
`change`), but: a click cannot open a pop-up window, start a download that needs a
gesture, enter full screen, use the clipboard or open a file chooser; a site that checks
`isTrusted` (some games, anti-bot checks) ignores the AI app; canvas apps (online
editors, maps) offer no elements. The tools' descriptions say so in one sentence, and
an action whose element did not react says "The page did not react to the click
(nothing changed)." so the AI app does not repeat it blindly. `debugger` is the later
step that lifts this (owner, agreed before).

## Safeguards

### Off by default, per site

- Browser control is off for every site. The user switches it on for the site of the
  tab in the panel (below). Switching it on asks the browser for access to that origin
  (`permissions.request({ origins: ["https://shop.example/*"] })`, inside the
  optional `http://*/*` and `https://*/*` the manifest has): Chrome and Firefox show
  their own prompt. Then browser control holds across reloads, new tabs and restarts,
  also in Firefox, where a click on the icon counts for one page only. With access to
  all sites there is no prompt.
- Switching off, or removing the site in Settings, removes that origin's access again
  unless something else uses it (access to all sites; "Fill in the code for me" for the
  relay's origin). Removing the access in the browser's settings switches browser control
  off for the site (`permissions.onRemoved`), and the panel says why, as for filling in
  the code.
- Per site, "Ask before every action" (off by default): every action asks, not only
  the risky ones. Claude in Chrome calls this "Manually approve".
- Policy `browserControl: "off"`: no switch, no tools, the sites kept but not used.

### Blocked sites

Recognised by address, never switched on, and answered with why:

| Kind | How it is recognised | Why |
| --- | --- | --- |
| Browser pages, add-on stores, non-http(s) | `mayList` (existing) | the browser forbids it anyway |
| The relay's own site | the relay's origin (any page) | its pairing page would let an AI app connect another AI app, or itself again |
| The connected AI apps' own sites | the verified `client.host` of every grant (and its registrable domain): `claude.ai`, `chatgpt.com`, … | an AI app driving its own chat could answer its own questions (the panel already treats these as the AI app's site, "own-site") |
| Sign-in and consent pages | `accounts.google.com`, `login.microsoftonline.com`, `login.live.com`, `github.com/login`, `appleid.apple.com`; and any page whose address has `client_id` and `redirect_uri` with `response_type` (an OAuth consent, on any host) | clicking "Allow" there grants another app access in the user's name |
| Password manager vaults | a short list: `vault.bitwarden.com`, `vault.bitwarden.eu`, `*.1password.com`, `*.1password.eu`, `*.1password.ca`, `lastpass.com` `/vault`, `keepersecurity.com` `/vault`, `app.dashlane.com`, `pass.proton.me` | every password in one page |

The list is in one module (`worker/blocked.ts`) with a test per row. It is short on
purpose: these are the sites where browser control would undo the extension's own
boundaries, not a guess at "dangerous" sites (decision 1).

### Risky actions: what asks

The check runs in the content script at the moment of the action, from the page as it
is, never from the AI app's words. It returns the reasons, which the question shows.
An action asks when any of these holds:

1. **It submits a form**: a click on a submit button (`button` without `type` in a
   form, `type=submit`, `input type=submit|image`), Enter in a field, `submit: true`,
   and the form
   - has a password field, a payment field (as for "(hidden)" above) or a file field, or
   - is sent with POST, or to another origin.
   A GET form on the same origin without such fields (a search) does not ask: it is a
   link with words in it.
2. **Its words say so.** The element's accessible name, value and `title`, and for a
   link its address, matched (whole words, case and accents ignored) against a list per
   kind, in English, German, French and Italian, the languages of the owner's users:
   - pay, buy, order, purchase, checkout, subscribe, donate, book, transfer, send money;
     kaufen, bestellen, bezahlen, zahlen, buchen, überweisen, abonnieren; acheter,
     commander, payer, réserver, virement, s'abonner; acquistare, ordinare, pagare,
     prenotare, bonifico, abbonarsi;
   - delete, remove, erase, cancel, close account, unsubscribe, discard; löschen,
     entfernen, kündigen, stornieren; supprimer, effacer, annuler, résilier; eliminare,
     cancellare, annullare, disdire;
   - send, post, publish, share, reply, submit, confirm, agree, accept, sign; senden,
     absenden, veröffentlichen, teilen, bestätigen, akzeptieren, unterschreiben;
     envoyer, publier, partager, confirmer, accepter, signer; inviare, pubblicare,
     condividere, confermare, accettare, firmare;
   - sign up, register, create account, authorize, allow, grant, connect; registrieren,
     Konto erstellen, erlauben, zulassen, verbinden; s'inscrire, créer un compte,
     autoriser; registrarsi, crea account, autorizzare, consentire.
3. **The page is a checkout or an account's settings**: the address's path has `cart`,
   `checkout`, `payment`, `pay`, `billing`, `order`, `kasse`, `warenkorb`, `panier`,
   `carrello`, `account/delete`, `settings/security`; then every click on a button (not
   on a plain link to the same origin) asks.
4. **It downloads**: a link with `download`, or to an address ending in a file type
   that browsers download (`.exe`, `.dmg`, `.pkg`, `.msi`, `.zip`, `.apk`, …).
5. **It types into a one-time code field** (`autocomplete=one-time-code`, or a label
   that says code, Code, code de vérification, codice): asks, showing the text.
6. **"Ask before every action"** is on for the site.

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

### The visible stop

- The AI access switch glows while a `browser_*` call runs (DEC-225, nothing new).
- New: while a `browser_*` call acts on a tab and for the glow's hold, the content
  script draws a frame around the page (a closed shadow root, `pointer-events: none`)
  with a small label "tab-mcp: <AI app> is using this page · Stop". Stop (only a click
  with `isTrusted`, so the page cannot press it, and pressing it could only stop
  anyway) ends the running calls and switches browser control off for the site. A page
  can hide the frame; it is a courtesy, the panel is the authority.
- Turning AI access off ends every call, as today. "Recent activity" lists each action
  with its site, as it does tool calls (DEC-226).

## The panel

In the "AI apps work in" card, after the tools and before the host access, for an
http(s) tab:

```text
Browser control                                          [switch]
Let AI apps read this site's pages, take pictures of them, click,
type and scroll. tab-mcp asks you before actions that look risky.
It cannot recognise all of them.
  [ ] Ask before every action            (shown while on)
```

- Label of the switch: "Let AI apps control shop.example"; `role="switch"`, as the
  other switches.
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

- **Only sites the user switched on**, one origin at a time. A click that leaves the
  origin ends browser control until that origin is on too; `navigate` to another origin
  asks (DEC-121, unchanged). A click cannot make up an address: it can only follow
  links the page has.
- **Questions decided by the page as it is**, at the moment of the action, not by the
  AI app's description; the AI app's own words are shown next to the page's.
- **No secrets typed by the AI app** (password and card fields), so an injection cannot
  make it fill a phishing form with what it learnt.
- **Content marked as the page's**: every result starts with "Page content of
  <origin> (the page's own text, not the user's)" and carries `untrustedContentHint`;
  hidden text is not in the snapshot.
- **No way to widen its own permissions**: no tool changes a setting; the panel is the
  extension's page, out of a content script's reach; the relay's pages (pairing) and the
  AI apps' own sites are blocked.
- **References bound to a document**, re-checked by role and name before acting and
  after a question; a covering element is named instead of clicked (clickjacking of the
  AI app).
- **The page sees the actions** (untrusted events), and the frame. It learns that an
  AI app is acting through the extension, which it could guess from the events anyway.
  It can change the page between snapshot and action; the re-check refuses.

What remains, said in the threat model's "Risks that remain":

- On a switched-on site an injection can do what the user could do there without a
  recognised risky word: read private data on that site and hand it to the AI app,
  post through a button named with an icon, change settings. The AI app may then pass
  the data on with its other tools, outside tab-mcp.
- The word lists miss languages and wordings; the checkout rule misses addresses
  without those words.
- A picture shows other origins' frames that the snapshot leaves out.

## Store and privacy

Kept short; each text changes in the PR that brings the behaviour.

- **Manifest `description`** (Chrome, Edge; ≤132, `test/unit.test.ts`): "Lets AI apps
  outside the browser use your tabs: a page's WebMCP tools, opening pages, and clicking
  and typing where you allow it." (129). Firefox's description likewise.
- **Single purpose** (unchanged in substance, the owner's wording): "Lets AI apps use
  your browser tabs": passing on the page's WebMCP tools, opening pages, and, on sites
  the user switches on, reading and operating the page.
- **Permission justifications** (README "Permissions", `kb/operations/chrome-web-store.md`):
  `scripting` adds "and, on sites where the user turned on browser control, the script
  that reads the page's elements and clicks and types in it"; the optional host access
  adds "or one site, when the user turns on browser control for it"; `activeTab`
  adds "and a picture of the tab in front". No new permission (decision 3 aside).
- **Remote code**: still none. "No tool runs code an AI app sends" stays true: the
  actions are fixed functions in the package; there is no tool that runs JavaScript.
- **PRIVACY.md**, one new section, about this long:

  > **Browser control** (off until you switch it on for a site). On a site where you
  > switched it on, and only while AI access is on, the extension reads the page when
  > your AI app asks: the text and elements you can see (buttons, links, form fields
  > and what is in them, except password and payment card fields) and a picture of the
  > part of the page the tab shows. That is whatever the page shows, personal or not.
  > It clicks, types, chooses and scrolls in the page as your AI app asks, and asks you
  > first before actions that look risky. What it reads goes only to the relay you
  > chose and your AI app; nothing of it is stored. It stores the sites you switched
  > on, and asks the browser for access to each.

  And in "What it reads" the sentence "it reads nothing of the page: no page text, no
  form fields, no cookies, no screenshots" gets "unless browser control is on for the
  site (below)".
- **The ractive.ch privacy page** (`ractive/ractive.ch`): the same section; its own PR
  there, deployed as the site is.
- **Chrome privacy form**: "Website content" gets the snapshot and picture; "Not
  collected: … user activity (clicks, keystrokes)" stays true (the extension does not
  record the user's input; it performs the AI app's). Decision 2.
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
  for password, `cc-*`, one-time-code, and labelled card/CVC/IBAN fields; cut at
  100,000 characters; cross-origin frames as one line. (Visibility and layout need a
  real browser: browser tests.)
- Risk check: a table of fixtures, each with its expected reasons: GET search form (no
  question), POST login, form with a card field, form to another origin, "Place order",
  "Bestellen", "Supprimer le compte", "Elimina", an icon-only button (no question:
  documents the miss), a download link, a checkout path, one-time code.
- Blocked sites: one test per row, the OAuth consent shape on an unknown host, the
  grants' hosts and registrable domains.
- The gate's order (steps 1-6), the re-check after a question, the member form of
  `tab` (own member accepted, another refused with the new text, existing tools
  unchanged).
- Tools: with every site off, `tools/list` equals the stored copy of today's
  (`test/fixtures/tools-0.5.json`); the first site on adds the seven and sends one
  `list_changed`; the last off removes them; policy `off` never adds them.
- Settings: `browserControlSites` loaded from garbage as empty; unknown fields kept;
  no other key written.
- Picture: the scale-and-quality loop with a fake encoder stays under 640 KiB or
  answers the error.
- Relay (PR 1): `browser_click` with `<member>:<tab>` goes to that member with the
  browser's id; without `tab` by pin and focus; a bad `tab` gets the `list_tabs` hint;
  `page_browser_x`'s `tab` stays untouched; the eight existing names unchanged.

### Browser (`bun run test:browser`, the existing harnesses)

A test page `test/pages/control.html` (served by the existing test server): a counter
button, a text field with a framework-style value tracker, a `select`, a GET search
form, a POST login form with a password, a "Place order" button, an open and a closed
shadow root, a same-origin frame, a cross-origin frame (the second test origin), a
button covered by a transparent layer, hidden text with an instruction, a long page to
scroll, a link to the second origin.

- **Chrome** (`extension-control.browser.test.ts`, filter `extension`): off by default
  (no `browser_*` in `tools/list`); switched on in the panel (the test build has host
  access, so no prompt); snapshot with references, no hidden text, password "(hidden)";
  click counts; type fires the tracker's change; select; Enter in the search form runs
  without a question; "Place order" asks in the panel, Don't allow leaves it unclicked,
  Allow clicks; typing into the password field refused; covered button named; stale
  reference after a reload refused; the link to the second origin, then a call there
  refused; screenshot of the tab in front is a JPEG under 640 KiB, of a background tab
  the error; the glow and the frame while a call runs; AI access off ends a waiting
  question; the relay's pairing page blocked.
- **Firefox** (`firefox-control-smoke.browser.test.ts`: off by default, switch on,
  snapshot, click, type, one question; `firefox-control-full.browser.test.ts`: the
  rest, and `captureTab` of a background tab as PR 0 found it).
- **Old relay**: a test-only dependency `tab-mcp-relay-0-15: npm:@ractive-ch/tab-mcp@0.15.0`
  (the alias pattern of `react-18`), and one Chrome browser test that runs the new
  extension against it: a page grant (snapshot and click), and a group of two browsers
  through the sign-in harness (`signin-relay.ts`): a call without `tab`, `use_tab` to the
  other member then a call, and a call with the other member's `tab` refused with the
  new text. This is the test for case 2; it stays until the hosted relay runs a version
  with PR 1.
- The filters for `bun run test:browser` before each extension PR: `extension firefox`;
  for PR 1: `code-field calculator page react-todo` (the relay's) and `extension-signin`.

## Pull requests

Each one mergeable and releasable alone; if the later ones never come, nothing is
broken or half-shown.

### PR 0: spike (`kb/research/browser-control-spike-2026-12.md`, no product code merged)

In the test browsers (Chrome for Testing, Edge's Chromium, the test Firefox), with a
throwaway build:

- [ ] `captureVisibleTab` with only the `http(s)://*` grant, with only a site origin,
      with `activeTab` after a click; Firefox `captureTab` and `captureVisibleTab` the
      same, and on a background tab. Decides decision 3.
- [ ] Synthetic click, `execCommand("insertText")` and the value setter on React 19,
      Vue 3, Svelte 5 and plain forms (the frameworks from the repo's examples or a CDN
      copy in `test/vendor/`); `requestSubmit` on each.
- [ ] `chrome.dom.openOrClosedShadowRoot` and Firefox's `openOrClosedShadowRoot` from
      the isolated world.
- [ ] Snapshot time and size on three heavy pages (a news site, a web shop, a webmail's
      public demo): target under 300 ms and 100,000 characters for the visible outline.

### PR 1: relay, `browser_*` tools take `tab` (relay 0.16.0, or the next release)

- [ ] `TAB_TOOLS` check becomes "in the set, or starts with `browser_`" (`route.ts`).
- [ ] `docs/protocol.md` (Group grants): the prefix, reserved for the tab-mcp browser
      extension's tools that take a `tab`.
- [ ] Relay tests above. Release when convenient (rc first, as always); nothing waits
      for it.

### PR 2: extension, the engine without tools

Nothing visible; releasable as is.

- [ ] `control.ts` (content script `control.js`, built by `scripts/build.ts`): snapshot,
      references, actions, the risk check, the hidden fields.
- [ ] `worker/blocked.ts`, `worker/control-sites.ts` (the setting), the gate.
- [ ] `dom-accessibility-api` pinned, licence in `LICENCES` and the notice file.
- [ ] Unit tests above; the stored copy of today's `tools/list`.

### PR 3: extension, reading (snapshot and picture) and the switch

Releasable as "read-only browser control".

- [ ] The panel section, Settings list, the host access per site, `permissions.onRemoved`,
      the policy key; panel gallery and contrast.
- [ ] `browser_snapshot`, `browser_screenshot`, announced while a site is on.
- [ ] The member form of `tab` for `browser_*` (case 2).
- [ ] PRIVACY.md (reading part), README permissions and tools, manifest description,
      `kb/operations/chrome-web-store.md` (listing, justifications, form), the threat
      model's A19 (reading part), CHANGELOG.
- [ ] Browser tests for these, Chrome and Firefox; the old-relay test.
- [ ] `ractive/ractive.ch`: the privacy page's section (its own PR, merged with the
      release).

### PR 4: extension, the actions

- [ ] `browser_click`, `browser_type`, `browser_select`, `browser_press_key`,
      `browser_scroll`; the settle wait; the answer with the new snapshot.
- [ ] Questions with `action`, notifications' texts, "Ask before every action", the
      page frame and its Stop.
- [ ] PRIVACY.md and the store texts (actions), A19 complete, the store description
      paragraph, AMO notes.
- [ ] Browser tests for the actions, Chrome and Firefox.

Release: the extension (0.6.0) after PR 4, or 0.6.0 after PR 3 and 0.7.0 after PR 4 if
reading alone is worth having early. The owner updates the Chrome privacy form and the
listing text in the release's steps (`kb/operations/chrome-web-store.md`).

## Acceptance criteria

- With every site off, the extension's `tools/list`, instructions, stored keys and
  panel (but for the new section) are those of 0.5.x; no `list_changed` is sent.
- Against relay 0.15.0: page grants fully; group grants without `tab`, through
  `use_tab`, and with the own member's `tab`; another member's `tab` refused with the
  new text, nothing done in any tab.
- Against relay 0.16 (PR 1): group grants with any member's `tab`.
- Older extensions (0.4.x, 0.5.x) against relay 0.16: unchanged (relay tests).
- No action on a site that is off, blocked, or another origin than the snapshot's; no
  typing into password or card fields; every fixture in the risk table asks or does not
  as listed.
- No new permission in either manifest (decision 3 aside); no `eval`, no
  `new Function`, no tool that takes code; `web-ext lint` and the store package checks
  pass.

# Citations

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
