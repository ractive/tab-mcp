---
type: research
title: "Browser control spike: pictures, synthetic input, hidden tabs, real pages"
description: >-
  PR 0 of iteration 57, run 2026-12-19 in the pinned test browsers (Chrome for Testing,
  the test Firefox) with throwaway extensions. Pictures need a click on the icon
  (activeTab) or <all_urls>: the http(s) and per-site grants do not count, as the plan
  assumed. Synthetic clicks, execCommand("insertText"), Enter key handlers, submit
  buttons, requestSubmit, select and checkbox work on plain DOM, React 19, Vue 3,
  Svelte 5, ProseMirror and Lexical in both browsers, also in a tab hidden for 5
  minutes. Real pages: a prototype outline takes 15-53 ms and 8,000-243,000
  characters; the word list is noisy on links (headlines), so it applies to links with
  short names only. No premise of the plan is overturned.
timestamp: 2026-12-19T19:30:00+01:00
tags: [research, extension, browser-control, spike, performance]
---
# Browser control spike: pictures, synthetic input, hidden tabs, real pages

For [iteration 57](/iterations/iteration-57-browser-control.md), PR 0. Run on
2026-12-19 in the pinned test browsers: Chrome for Testing (headless, the repository's
harness, `packages/tab-mcp-extension/test/browser.ts`, pages served through the
DevTools Protocol's Fetch domain on made-up origins `https://a.example` and
`https://b.example`) and the test Firefox 160 (WebDriver BiDi, `test/firefox.ts`, pages
on `http://localhost` and `http://127.0.0.1` as two origins). Each case used a minimal
MV3 extension written for the spike (`activeTab`, `scripting`, the host access named per
case); the actions ran as one function injected with `scripting.executeScript({ func
})` into the extension's isolated world, as `control.js` will. Framework pages were
built from React 19.3, Vue 3.5, Svelte 5 (compiled with `svelte/compiler`), ProseMirror
and Lexical 0.54, each with a text field, a counter button, a form without `method` or
`action` whose submit handler calls `preventDefault`, an Enter `keydown` handler, a
`select` and a checkbox, and a `<pre>` with the framework's state. The spike's scripts
are not in the repository (throwaway, as the plan says).

## Pictures (decision 3)

`tabs.captureVisibleTab(windowId, { format: "jpeg" })` from the worker (Chrome) or an
extension page (Firefox), the site tab in front:

| Host access in the manifest | Chrome, before a click | Chrome, after a click on the icon | Chrome, same origin after navigating | Chrome, other origin | Firefox, before | Firefox, after the grant | Firefox, same origin after navigating |
| --- | --- | --- | --- | --- | --- | --- | --- |
| none (the store's shape: optional `http(s)://*`) | refused | works | works | refused | refused | works | refused |
| `http://*/*`, `https://*/*` granted | refused | works | works | refused | refused | works | refused |
| one origin granted (`https://a.example/*`) | refused | works | works | refused | not tried | not tried | not tried |
| `<all_urls>` | works | works | works | works | works | works | works |

- Chrome's error without a grant: "Either the '<all_urls>' or 'activeTab' permission is
  required." Firefox's: "Missing activeTab permission". **The http(s) grant and a site's
  origin do not count in either browser**, as the plan assumed (decision 3 stands).
- Chrome keeps the click's grant for that tab across same-origin navigations; Firefox
  drops it at any navigation, the same origin included (the Firefox grant was made by
  calling `tabManager.addActiveTabPermission` from Firefox's own window over BiDi,
  which is what a click on the toolbar button does; BiDi cannot click it).
- **Firefox has no `tabs.captureTab` at all without `<all_urls>`** (`browser.tabs.captureTab
  is not a function`); with it, it works. So Firefox also uses `captureVisibleTab`.
- A tab not in front cannot be captured: `captureVisibleTab` takes the window's tab in
  front, and fails if the extension has no grant there (as in the hidden-tab case below).
- Chrome's quota is real: a second capture within about half a second fails with "This
  request exceeds the MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND quota." The extension
  must space captures by at least 500 ms (and wait, not fail).
- Encoding: a PNG capture decoded with `createImageBitmap` and drawn into an
  `OffscreenCanvas` at half size, `convertToBlob({ type: "image/jpeg", quality: 0.7 })`
  works in Chrome's service worker (1280×657: PNG 8.7 KB, JPEG at half size 5.8 KB, of
  a near-empty page) and in a Firefox extension page (1366×683: 15.3 KB, 7.1 KB). The
  JPEG capture of the same near-empty page was 24 KB as base64.
- Not tried (headless cannot): a minimized, covered or unfocused window. To check by
  hand in PR 3 before the release.

## Synthetic input

The same sequence in each page, in both browsers: click the counter, `type` "hello"
into the text field (focus, `select()`, `document.execCommand("insertText")`), type into
the form's field, Enter (`keydown`, `keypress`, `keyup`), click the submit button,
`form.requestSubmit()`, set the `select` to "b" with `input` and `change`, click the
checkbox; then the value setter path alone (`HTMLInputElement.prototype` value setter,
`input`, `change`).

| Page | Chrome | Firefox |
| --- | --- | --- |
| plain DOM | all worked | all worked |
| React 19 | all worked | all worked |
| Vue 3 | all worked | all worked |
| Svelte 5 | all worked | all worked |
| ProseMirror (typing) | worked once the selection was in the editor's own element (`.ProseMirror` inside the host) | worked |
| Lexical (typing) | worked once the code waited 50 ms after setting the selection (editors read it on `selectionchange`, which comes later) | worked |

In every framework the state showed `count: 1`, `name: "hello"`, `submits: 2` (the
synthetic click on the submit button submits the form, as `requestSubmit` does),
`keys: 1` (the page's own Enter handler ran), `choice: "b"`, `check: true` (a synthetic
click toggles a checkbox), and the value setter path also reached the framework's
state. `execCommand("insertText")` returned `true` everywhere, in the isolated world.

Limits seen:

- Every event has `isTrusted: false`, and `navigator.userActivation.isActive` stays
  `false`: a click on a button that calls `window.open` gets `null` (blocked).
- A synthetic click on a link with `target="_blank"` **did open a new tab** in Chrome
  (one new target): links follow their activation behaviour without a user gesture.
  Browser control does not handle new tabs in this iteration, so PR 4 must say in the
  result that a new tab opened (and the new tab is subject to the per-site rule like
  any other), or treat such a link as a navigation in the same tab. Recorded for PR 4.
- For contenteditable editors the engine must target the element that is editable
  (`isContentEditable` and the closest editing host), not a wrapper, and wait for
  `selectionchange` before inserting.

## A tab not in front, hidden for 5 minutes (Chrome)

A React page given a click's grant, then another tab put in front:

| | at once | after 5.5 minutes hidden |
| --- | --- | --- |
| `setTimeout(300)` took | 327-655 ms | 972 ms |
| "no DOM change for 300 ms" took | 993-998 ms | 1000 ms |
| click and type (two `executeScript` calls from the worker over CDP) | | 202 ms together, both reached React's state |
| `captureVisibleTab` | refused (the window's tab in front has no grant) | |

A hidden page's timers run on a one-second beat (Chrome's throttling of hidden
pages; the intensive one-minute throttling did not apply to these fresh timers), so the
plan's quiet wait of 300 ms takes about 1 s in a hidden tab and the 3 s cap holds.
Actions themselves are not slowed. The settle wait should be measured by the worker's
clock, as the plan says.

## Real pages: outline size and time, and the word list

A prototype outline (`checkVisibility` with opacity and visibility, implicit roles from a
small table, names from `aria-label`, `aria-labelledby`, labels, `alt`, `value`, the
visible text, `title`; open shadow roots walked; not the product's code and cheaper than
the full accessible-name algorithm) run in the main world of real pages in Chrome for
Testing, 3 s after load, on 2026-12-19:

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
  2.4 times over and needs the cut (or `ref` for a part). A compact form (no indentation
  for structural roles, links without the `link` word) would roughly halve it; that is
  for the performance plan.
- **Time**: tens of milliseconds for the walk; the full accessible-name algorithm
  (`dom-accessibility-api`) will cost more, to be measured in PR 2 on the same pages.

The plan's word list, matched against the names of interactive elements:

| Page | Matches | Which |
| --- | --- | --- |
| srf.ch | 1 | a headline link ("Wir kaufen einen Bauernhof") |
| nzz.ch | 3 | the cookie banner's "Alle Anbieter akzeptieren" (button), a newsletter link "…abonnieren…", the link "NZZ Connect" |
| theguardian.com | 1 | link "Sign up for our email" |
| amazon.de | 6 | links "Jetzt kaufen", "Amazon Pay", "Verträge kündigen", "…veröffentlichen" |
| github.com | 2 | commit-message links ("publish", "remove") |
| wikipedia | 9 | "Donate", "Create account", and headlines and references with "commander", "agree", "steigt", "Zahlen" |
| news.ycombinator.com | 4 | "submit" and headlines |

**Every match on a button was a real one** (the cookie banner); nearly every match on a
link was a headline or a menu link to another page. Links navigate (same origin: as
`navigate` there, which runs at once, DEC-121); their long names are articles' titles.
Change for PR 2: **the word check applies to buttons and other controls (`button`,
`input` buttons, `menuitem`, `option`, `tab`, `switch`, `[role=button]`), and to a link
only when its name has at most three words** ("Donate", "Create account", "Jetzt
kaufen", "Delete"); a longer link name is a title. The cookie group stays (a consent in
the user's name); it matched once in seven pages. The rule on whole words also needs
word boundaries that ignore digits and punctuation inside names ("Zahlen" in "Die
Armee in Zahlen" matched "zahlen": in German nouns are capitalised, but the check
ignores case; acceptable for buttons, which is where it now applies).

## Numbers for the performance plan

- Outline walk: 15-53 ms on real pages (prototype); characters 8,000-243,000, median
  about 32,000; interactive elements 73-3,030.
- One action through `scripting.executeScript` from the worker: about 100 ms including
  the DevTools round trip of the test (two actions 202 ms), in a hidden tab too.
- Settle wait: about 1 s in a hidden tab whatever the quiet time asked for (timers on
  a one-second beat), 300-650 ms in front.
- Pictures: Chrome allows two a second; a near-empty page is 24 KB of base64 JPEG.

## What changes in the plan

Nothing in its premises. Written into the plan with this note: the word check's scope
(buttons and controls, links with short names), the 500 ms spacing between pictures,
the editing host and `selectionchange` wait for editors, the new tab a `target=_blank`
link opens, the one-second beat of a hidden tab, and the windows to check by hand.

# Citations

- [Iteration 57: browser control](/iterations/iteration-57-browser-control.md)
- [Chrome: `tabs.captureVisibleTab`](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-captureVisibleTab)
- [MDN: `tabs.captureVisibleTab`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureVisibleTab)
- [MDN: `tabs.captureTab`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureTab)
- [Chrome: timer throttling of hidden pages](https://developer.chrome.com/blog/timer-throttling-in-chrome-88)
