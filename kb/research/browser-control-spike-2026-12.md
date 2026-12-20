---
type: research
title: "Browser control spike: pictures, synthetic input, hidden tabs, real pages"
description: >-
  PR 0 of iteration 57, run 2026-12-19 in the pinned test browsers (Chrome for Testing
  156, the test Firefox 160) with throwaway extensions. Pictures need a click on the
  icon (activeTab) or <all_urls>; as the plan expected, the http(s) and per-site grants
  do not count. Synthetic clicks, execCommand("insertText"), Enter key handlers, submit
  buttons, requestSubmit, select and checkbox work on plain DOM, React 19, Vue 3,
  Svelte 5, ProseMirror and Lexical in both browsers; a click and typing also in a
  Chrome tab hidden for 5.5 minutes. Real pages: a prototype outline takes 15-53 ms
  and 8,000-243,000 characters; the word list matched link names that were nearly all
  headlines, so a long link name no longer counts. No premise of the plan is
  overturned.
timestamp: 2026-12-19T21:00:00+01:00
tags: [research, extension, browser-control, spike, performance]
---
# Browser control spike: pictures, synthetic input, hidden tabs, real pages

For [iteration 57](/iterations/iteration-57-browser-control.md), PR 0. Run on
2026-12-19 in the pinned test browsers: Chrome for Testing 156 (headless, the
repository's harness, `packages/tab-mcp-extension/test/browser.ts`, pages served
through the DevTools Protocol's Fetch domain on made-up origins `https://a.example` and
`https://b.example`) and the test Firefox 160 (WebDriver BiDi, `test/firefox.ts`, pages
on `http://localhost` and `http://127.0.0.1` as two origins). Each case used a minimal
MV3 extension written for the spike (`activeTab`, `scripting`, the host access named
per case); the actions ran as one function injected with `scripting.executeScript({
func })` into the extension's isolated world, as `control.js` will. Framework pages
were built from React 19.3, Vue 3.5, Svelte 5 (compiled with `svelte/compiler`),
ProseMirror and Lexical 0.54, each with a text field, a counter button, a form without
`method` or `action` whose submit handler calls `preventDefault`, an Enter `keydown`
handler, a `select` and a checkbox, and a `<pre>` with the framework's state. The
spike's scripts are not in the repository (throwaway, as the plan says).

## Pictures (decision 3)

`tabs.captureVisibleTab(windowId, { format: "jpeg" })` from the worker (Chrome) or an
extension page (Firefox), the site tab in front:

| Host access in the manifest | Chrome, before a click | Chrome, after a click on the icon | Chrome, same origin after navigating | Chrome, other origin | Firefox, before | Firefox, after the grant | Firefox, same origin after navigating |
| --- | --- | --- | --- | --- | --- | --- | --- |
| none (the store's shape: optional `http(s)://*`) | refused | works | works | refused | refused | works | refused |
| `http://*/*`, `https://*/*` granted | refused | works | works | refused | refused | works | refused |
| one origin granted (`https://a.example/*`) | refused | works | works | refused | not run | not run | not run |
| `<all_urls>` | works | works | works | works | works | works | works |

- Chrome's error without a grant: "Either the '<all_urls>' or 'activeTab' permission is
  required." Firefox's: "Missing activeTab permission". As the plan expected, **the
  http(s) grant and a site's origin do not count in either browser** (decision 3
  stands).
- Chrome keeps the click's grant for that tab across same-origin navigations; Firefox
  drops it at any navigation, the same origin included. The Firefox grant was made by
  calling `tabManager.addActiveTabPermission` from Firefox's own window over BiDi,
  which BiDi can do and a click on the toolbar button presumably does too; BiDi cannot
  click it. PR 3 checks the real click by hand, and route changes by `pushState`.
- **Firefox has no `tabs.captureTab` at all without `<all_urls>`** (`browser.tabs.captureTab
  is not a function`); with it, it works. So Firefox also uses `captureVisibleTab`.
- A tab not in front cannot be captured: `captureVisibleTab` takes the window's tab in
  front, and fails if the extension has no grant there (as in the hidden-tab case
  below).
- Chrome's quota: the spike's first runs, with captures back to back, failed with "This
  request exceeds the MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND quota." (not recorded in
  the outputs); with 600 ms between captures none failed. Chrome's constant is 2 a
  second, so the extension waits 500 ms after the last capture.
- Encoding: a PNG capture decoded with `createImageBitmap` and drawn into an
  `OffscreenCanvas` at half size, `convertToBlob({ type: "image/jpeg", quality: 0.7 })`
  works in Chrome's service worker (the ProseMirror page, 1280×657: PNG 8.7 KB, JPEG at
  half size 5.8 KB) and in a Firefox extension page (the React page, 1366×683: 15.3 KB,
  7.1 KB). A direct JPEG capture is a data URL of 24,239 characters in Chrome (the
  plain page, quality 80) and 35,151 in Firefox. All of them near-empty test pages.
- Not run (headless cannot): a minimized, covered or unfocused window. PR 3 checks it
  by hand before the release.

## Synthetic input

The same sequence in each page, in both browsers: click the counter, type "hello" into
the text field (focus, `select()`, `document.execCommand("insertText")`), type into the
form's field, Enter (`keydown`, `keypress`, `keyup`), click the submit button,
`form.requestSubmit()`, set the `select` to "b" with `input` and `change`, click the
checkbox; then the value setter path alone (`HTMLInputElement.prototype` value setter,
`input`, `change`).

| Page | Chrome | Firefox |
| --- | --- | --- |
| plain DOM | all worked | all worked |
| React 19 | all worked | all worked |
| Vue 3 | all worked | all worked |
| Svelte 5 | all worked | all worked |
| ProseMirror (typing) | worked | worked |
| Lexical (typing) | worked | worked |

For the editors both browsers ran the final script: it targets the editing host itself
(`#pm .ProseMirror`, chosen by hand, not the wrapper) and waits a fixed 50 ms after
setting the selection, as Lexical reads it on `selectionchange`, which comes later. The
first tries in Chrome, against the wrapper and without the wait, inserted nothing in
Lexical; they are not in the outputs. Finding the host from a wrapper and waiting for
the event itself (as the plan now says) were not tried.

In every framework the state showed `count: 1`, `name: "hello"`, `submits: 2` (the
synthetic click on the submit button submits the form, as `requestSubmit` does),
`keys: 1` (the page's own Enter handler ran), `choice: "b"`, `check: true` (a synthetic
click toggles a checkbox), and the value setter path also reached the framework's
state. `execCommand("insertText")` returned `true` everywhere, in the isolated world.

Limits seen:

- Every event has `isTrusted: false`, and `navigator.userActivation.isActive` stays
  `false`.
- In Chrome a click on a button that calls `window.open` gets `null` (blocked), and a
  synthetic click on a link with `target="_blank"` **did open a new tab** (one new
  target): links follow their activation behaviour without a user gesture. Firefox was
  not tried for either; PR 4's browser tests check it. Browser control does not handle
  new tabs in this iteration, so the result says a new tab opened, and the new tab is
  under the per-site rule like any other.

## A tab not in front, hidden for 5 minutes (Chrome)

A React page given a click's grant, then another tab put in front; only a click and
typing were run there, and Firefox had no hidden-tab case:

| | at once | after 5.5 minutes hidden |
| --- | --- | --- |
| `setTimeout(300)` took | 327 and 526 ms (two runs) | 972 ms |
| "no DOM change for 300 ms" took | 993 and 998 ms | 1000 ms |
| click and type (two `executeScript` calls from the worker over CDP) | | 202 ms together, both reached React's state |
| `captureVisibleTab` | refused (the window's tab in front has no grant) | |

The tab was already hidden in the "at once" column too. A hidden page's timers run on
a one-second beat, so the plan's quiet wait of 300 ms takes about 1 s in a hidden tab
and the 3 s cap holds. These were fresh timers and a `MutationObserver`, so Chrome's
intensive throttling (chained timers aligned to one minute after 5 minutes hidden) did
not apply; chained timeouts would get it, so `control.js` must not wait with them.
Actions themselves are not slowed. No timer was measured in a tab in front.

## Real pages: outline size and time, and the word list

A prototype outline (`checkVisibility` with opacity and visibility, implicit roles from
a small table, names from `aria-label`, `aria-labelledby`, labels, `alt`, `value`, the
visible text, `title`; open shadow roots walked) run in the main world of real pages in
Chrome for Testing, 3 s after load, on 2026-12-19. It is not the product's code: it has
no header lines, no values, no `(label)` marks or levels, and a name function far
cheaper than the full accessible-name algorithm, so its figures are lower bounds.

| Page | Elements visited | Outline lines | Characters | Interactive elements (refs) | Time |
| --- | --- | --- | --- | --- | --- |
| srf.ch/news | 2,506 | 890 | 73,998 | 222 | 28 ms |
| nzz.ch | 3,945 | 796 | 61,614 | 407 | 26 ms |
| theguardian.com/international | 1,093 | 347 | 32,153 | 73 | 15 ms |
| amazon.de | 1,231 | 378 | 21,760 | 156 | 17 ms |
| github.com/microsoft/playwright | 2,092 | 464 | 21,517 | 264 | 16 ms |
| en.wikipedia.org/wiki/Switzerland | 10,547 | 3,883 | 242,931 | 3,030 | 53 ms |
| news.ycombinator.com | 776 | 202 | 7,932 | 199 | 16 ms |
| digitec.ch | 16 | 2 | 202 | 0 | 1 ms (a bot check page in headless Chrome) |
| zalando.ch | | | | | did not load within 30 s |

- **Size**: most pages fit the plan's 100,000 characters; a long article (Wikipedia) is
  2.4 times over and needs the cut (or `ref` for a part). A compact form (no
  indentation for structural roles, links without the `link` word) might save much of
  it; an estimate, not measured.
- **Time**: tens of milliseconds for the walk; the outline with `dom-accessibility-api`
  will cost more, measured in PR 2 on the same pages.

The plan's word list, matched against the names of interactive elements (not against
addresses). The count is of matches per kind: one element can match two kinds.

| Page | Matches | Which |
| --- | --- | --- |
| srf.ch | 1 | a headline link ("Wir kaufen einen Bauernhof") |
| nzz.ch | 3 | the cookie banner's "Alle Anbieter akzeptieren" (button), a newsletter link "…abonnieren…", the link "NZZ Connect" |
| theguardian.com | 1 | link "Sign up for our email" |
| amazon.de | 6 | links "Jetzt kaufen" (a product teaser), "Amazon Pay", "Verträge kündigen", "…veröffentlichen" |
| github.com | 2 | commit-message links ("publish", "remove") |
| wikipedia | 9 (8 elements) | "Donate", "Create account", and headlines and references with "commander", "agree", "steigt", "Zahlen"; "EU and Switzerland agree on free movement" matched send and consent |
| news.ycombinator.com | 4 | the "submit" link and headlines |

Every match on a link's name was a link to another page, most of them headlines; the
one match on a button was the cookie banner, a real one. Short link names matched too
("Amazon Pay", "Verträge kündigen", "submit", "Donate"), and they were navigation as
well. These were logged-out landing pages, not the pages where actions happen (a cart,
account settings, web mail), so buttons' false positives are not measured: one sample.

What the plan takes from it: the name of a link that navigates (an `http(s)` address,
not a fragment of the same document, no other role) counts only when it has at most
three words, because "Delete" or "Unsubscribe" links act through GET on many sites; its
address still counts. Everything else is matched whatever its name: buttons and other
controls, anchors that run script, role-less clickable elements. The three-word cut-off
is a guess; PR 2 measures it, how often addresses match, and buttons on pages where
actions happen, before trimming the list. The consent group stays: it matched the
cookie banner, and once a headline link, which the link rule now leaves out.

## Numbers for the performance plan

For `kb/research/browser-performance-2026-12.md` (written in parallel):

- Outline walk (prototype, lower bounds): 15-53 ms on real pages; 8,000-243,000
  characters, median about 32,000; 73-3,030 interactive elements.
- Two actions through `scripting.executeScript` from the worker, in a hidden tab: 202 ms
  together, including the test's DevTools round trip. Not measured in a tab in front.
- Settle wait in a hidden tab: about 1 s whatever the quiet time asked for (timers on a
  one-second beat).
- Pictures: Chrome allows two a second; a near-empty page's JPEG is a data URL of about
  24,000 characters (Chrome) to 35,000 (Firefox).

## What changes in the plan

Nothing in its premises. Written into the plan with this note: the word check's
exception for links that navigate, with fixtures, a remaining risk and PR 2's
measurements; 500 ms between pictures; Firefox's grant per page and its texts; the
editing host as a `textbox` and the `selectionchange` wait; the new tab a
`target=_blank` link opens; the one-second beat of a hidden tab and no chained timers;
the checks moved to PR 3 (windows, the real Firefox click, the AI apps' image blocks)
and PR 4 (Firefox's new tabs and popups, the rest of the hidden-tab sequence).

## PR 2: the real engine on the same pages

Measured 2026-12-19 with the engine of PR 2 (`src/control/engine.ts`: the outline with
`dom-accessibility-api`'s roles and names, references, the risk check), bundled and run
in the main world of the pages in Chrome for Testing 156, 3 s after load. "Again" is a
second snapshot right after (the references kept, the same outline each time). The
risk check ran `clickRisk` on every element with a reference but text fields.

| Page | Snapshot | Again | Characters | Interactive (refs) | Elements visited |
| --- | --- | --- | --- | --- | --- |
| srf.ch/news | 48 ms | 26 ms | 45,399 | 208 | 2,545 |
| nzz.ch | 29 ms | 18 ms | 59,668 | 504 | 3,434 |
| theguardian.com/international | 36 ms | 26 ms | 74,071 | 376 | 4,496 |
| amazon.de | 29 ms | 13 ms | 26,546 | 217 | 1,423 |
| github.com/microsoft/playwright | 28 ms | 14 ms | 36,605 | 269 | 2,326 |
| en.wikipedia.org/wiki/Switzerland | 91 ms | 81 ms | 100,032 (cut: 4,473 more lines) | 3,031 | 10,098 |
| news.ycombinator.com | 23 ms | 14 ms | 28,677 | 199 | 775 |
| amazon.de cart (logged out) | 18 ms | 10 ms | 11,493 | 128 | 591 |
| github.com/oven-sh/bun/issues/1 | 16 ms | 10 ms | 20,478 | 221 | 1,564 |
| news.ycombinator.com/item?id=1 | 16 ms | 6 ms | 6,360 | 43 | 174 |

Every page is well under the 300 ms target, the longest article too, which the cap cuts
at 100,000 characters. The real outline is longer than the prototype's on most pages
(text lines, structure, values): the Guardian's 74,000 against 32,000.

**The word check.** With the plan's first rule (a link's whole address word-checked),
the addresses brought headlines back: "Ukraine … military commander" ("commander" in
the slug), "The wastefulness of tech" ("buy"), "Gitlab … post-quantum SSH keys",
Wikipedia's "patricians" (`Patrician_(post-Roman_Europe)`), and on the Guardian seven
newsletter links. So a link's address now counts only by a whole path segment or
query key or value that acts when followed: the delete and consent words, confirm,
authorize, allow (`/unsubscribe`, `/account/delete`, `?action=remove`). With that, what
asks on these pages:

- buttons: the cookie banners ("Alle Anbieter akzeptieren" on nzz.ch; "Akzeptieren" and
  "Ablehnen" on amazon.de, both POST forms), two "Submit" buttons on the cart;
- links, all with names of at most three words: "NZZ Connect", "Amazon Pay",
  "Verträge kündigen", "Vodafone-Verträge kündigen", "Sign up" (GitHub, twice),
  "Donate", "Create account", "submit" (Hacker News, twice), "Jetzt registrieren";
- no headline, no article link.

The three-word cut-off holds on these pages: every long name was a title, and the
short ones that ask are few (at most three a page) and plausible. On the cart page the
checkout rule asked for 48 of 128 controls (every button, as planned); in-page links
(`#main`) no longer count as checkout actions. The list stays as it is. Not measured: a
logged-in account's settings (GitHub's are a blocked site anyway) and web mail.

## PR 2a: the snapshot's size on the same pages

Measured 2026-12-20 with the engine of PR 2a, the same way: Chrome for Testing 156, the
main world, 3 s after load, on this one machine (the times are for it, not a promise).
The changes, as the [performance plan](/research/browser-performance-2026-12.md) decided
them: references `[e12]` with the page key once per call (they were `[ref=k3f9x2.e12]`);
where the page does not fit, a list, table or group with more than 30 children of one
role folded to its first 30, with a line naming the reference that shows the rest; a
name left out where it only repeats the content below; `find` and `only`. "Whole" is
the page with no limit (so nothing folded); "PR 2" is the same page with PR 2's engine
(its 100,000 limit). `find` counts the lines whose page words have the word (names,
values, text; not roles or references).

| Page | Snapshot | 30,000 | 50,000 (the default now) | Whole | PR 2 | Only controls (30,000) | `find` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| srf.ch/news | 45 ms | 29,990, cut 34 lines | 30,812 | 30,812 | 45,399 | 29,939, cut 252 | "Schweiz": 15 lines, 1,757 characters, 33 ms |
| nzz.ch | 52 ms | 29,938, cut 580 | 49,994, cut 104 | 52,422 | 59,668 | 29,982, cut 441 | "Schweiz": 15, 2,180, 30 ms |
| theguardian.com/international | 52 ms | 29,905, cut 650 | 49,975, cut 291 | 62,654 | 74,071 | 29,889, cut 420 | "Ukraine": 13, 1,516, 35 ms |
| amazon.de | 36 ms | 19,881 | 19,881 | 19,881 | 26,546 | 17,794 | "Konto": 3, 236, 12 ms |
| github.com/microsoft/playwright | 49 ms | 29,957, cut 41 | 31,044 | 31,044 | 36,605 | 29,990, cut 140 | "Issues": 4, 656, 24 ms |
| en.wikipedia.org/wiki/Switzerland | 176 ms | 29,991, cut 3,881, 2 folded | 49,897, cut 3,470, 2 folded | 300,447 | 100,032 (cut) | 29,982, cut 2,003 | "population": 52 (50 shown), 8,384, 124 ms |
| news.ycombinator.com | 30 ms | 18,310 | 18,310 | 18,310 | 28,677 | 20,645 | "comments": 82 (50 shown), 3,698, 17 ms |

- **The default is 50,000.** Five of the seven pages are still cut at 30,000
  characters, so by the plan's rule (a cut page costs the AI app a turn) the default
  goes to 50,000, which is also the most. At 50,000, srf.ch and GitHub fit whole; nzz.ch
  (104 lines), the Guardian (291) and Wikipedia stay cut. `max` asks for less, down to
  1,000.
- **Smaller by leaving out names.** The whole page is 12-36 % smaller than PR 2's
  outline: Hacker News the most (its table rows and cells had names that repeated their
  whole content), nzz.ch the least.
- **Folding happens on one page.** Only Wikipedia is over the limit with lists long
  enough to fold, and only two of them; the bulk of its 300,000 characters is paragraphs
  and the navigation boxes' link tables, whose rows are few and long. The other cut
  pages have no list of over 30 items of one role. For such pages `find` and `ref` are
  the way in; `find` answers in under 130 ms.
- **"Only controls" barely helps on news pages.** Their links are the content. It helps
  on a shop (amazon.de 17,794 against 19,881), and on Hacker News it is longer than the
  plain outline, because with `only` (and `find`) every name is shown: the lines below
  that a name repeats are not.
- **Time.** The snapshot takes 30-176 ms, Wikipedia's the longest, under the 250 ms the
  walk may take; a second snapshot of the same page is quicker (17-141 ms).

## PR 2c: waiting in a hidden tab

Measured 2026-12-20 in Chrome for Testing 156 and the test Firefox, both headless. The
setup: a test extension, and a page whose button changes the page at once and again
when a request comes back (the server answers after 150 ms). The tab was measured in
front, hidden at once (another tab in front in its window), and after 5.5 minutes
hidden. The perf plan's question was whether the worker can time a wait through
messages while the page's timers are slowed. Two ways were measured:

- (A) the worker asks the page for the time of its last mutation every 25 ms;
- (B) the page asks the worker for each 25 ms tick (`runtime.sendMessage`, answered
  on the worker's `setTimeout`).

| | Chrome: front | hidden | after 5.5 min | Firefox: front | hidden | after 5.5 min |
| --- | --- | --- | --- | --- | --- | --- |
| The page's own `setTimeout(25)` (B) | 28 ms | 996 ms | 997 ms | 25 ms | 1,000 ms | 1,000 ms |
| A tick from the worker (B, median, max) | 32, 36 ms | 34, 44 ms | 34, 53 ms | 28, 76 ms | 26, 26 ms | 28, 41 ms |
| A worker's poll of the page (A, median, max) | 35, 37 ms | 35, 59 ms | 35, 58 ms | 26, 38 ms | 27, 64 ms | 27, 33 ms |
| `executeScript` / `tabs.sendMessage` round trip (A, median) | 0 / 0 ms | 0 / 0 ms | 0 / 1 ms | 4 / 13 ms | 1 / 0 ms | 1 / 1 ms |
| 300 ms of quiet on the page's timers (today) | 459 ms | 705 ms | 960 ms | 468 ms | 1,007 ms | 978 ms |
| 300 ms of quiet on the worker's ticks (B) | 456 ms | 486 ms | 492 ms | 462 ms | 475 ms | 474 ms |
| 100 ms of quiet on the worker's ticks (B) | 130 ms | 111 ms | 109 ms | 104 ms | 117 ms | 119 ms |
| The mutations, after the click (B) | 1, 154 ms | 4, 161 ms | 4, 162 ms | 1, 157 ms | 4, 161 ms | 2, 166 ms |

- **The assumption holds in both browsers, also after 5.5 minutes hidden.** Messages
  are not slowed: a tick from the worker takes about 30 ms, where the page's own
  25 ms timer takes a second. Mutation observers and `Date.now` are not slowed
  either: the request's mutation was seen 154-166 ms after the click in every case.
- **Built as B**, so a batch stays one call into the page. The engine uses the
  worker's ticks while the tab is hidden and its own timers while it is in front,
  for every wait and for the editor's `selectionchange` wait. If the worker does not
  answer, it falls back to the page's timers.
- **The quiet stays 300 ms, not the plan's 100.** With 100 ms of quiet, the wait ended
  (104-130 ms) before the request's answer was in the page (154-166 ms). A click's
  answer then shows the page before the server answered. 300 ms costs about 350 ms
  more per final click, but it ends after the answer in every case. A step with
  another after it does not wait for quiet; it waits until the next step's element can
  be acted on.
- In (A), Firefox reported `document.hidden` false at the first look right after the switch.
  The page's timers were already slowed then (1,007 ms for 300 ms of quiet).

## PR 4a: a link to another tab, and pop-ups

In Chrome for Testing and in the test Firefox (160), on the test page, with the
engine's synthetic click:

| | Chrome | Firefox, pop-up blocker on | Firefox, automation's prefs |
| --- | --- | --- | --- |
| `<a target="_blank">` | opens the tab | blocked | opens the tab |
| `window.open` in a click handler | blocked (`null`) | blocked (`null`) | opens the tab |

- Firefox's automation prefs (applied when Firefox starts for remote control) set
  `dom.disable_open_during_load` to false, so the test Firefox opened both at first.
  Users have the blocker on; the test profiles now set it back to true.
- So the worker opens a link's tab itself where no tab came within 300 ms of a click
  the page did not cancel: Firefox then behaves as Chrome, except that the tab opens
  behind the current one. A page's own pop-ups stay blocked in both.

# Citations

- [Iteration 57: browser control](/iterations/iteration-57-browser-control.md)
- [Browser performance plan](/research/browser-performance-2026-12.md)
- [Chrome: `tabs.captureVisibleTab`](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-captureVisibleTab)
- [MDN: `tabs.captureVisibleTab`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureVisibleTab)
- [MDN: `tabs.captureTab`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureTab)
- [Chrome: timer throttling of hidden pages](https://developer.chrome.com/blog/timer-throttling-in-chrome-88)
