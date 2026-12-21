---
type: iteration
title: "Iteration 60: pictures without a click on the icon"
status: in-progress
description: >-
  browser_screenshot worked only after a click on the extension's icon on the tab (in
  Firefox again on every new page), and users do not understand that click. Tried in the
  pinned test browsers which permission tabs.captureVisibleTab needs: only <all_urls>
  (or the click's activeTab), in Chrome 156 and Firefox 160; a site's own access and
  http/https for all sites are refused. "Allow pictures" in the panel's browser control
  section and "Give access to all sites" now ask for <all_urls>, optional, from a click.
timestamp: 2026-12-21T10:30:00+01:00
tags: [iteration, extension, browser-control, permissions, pictures]
---
# Iteration 60: pictures without a click on the icon

`browser_screenshot` (iteration 57) took a picture only after the user clicked the
tab-mcp icon on the tab (`activeTab`), in Firefox again after every new page; the refusal
and the panel's hint said "Click the tab-mcp icon on a page to let AI apps take pictures
of it, again after it changes." The owner: "Clicking the icon will not be understood by
users." The extension should hold the access pictures need, so that no click is needed.

A data point from the owner's Firefox (0.6/0.7): the panel said "tab-mcp has access to
all sites" (the optional `http://*/*` and `https://*/*` granted), browser control was on
for the site, and the picture was still refused. Was it the browser or our code? The
code only tried the capture and turned a permission error into the hint, so it was the
browser.

## Goal

- Pictures work without the icon click wherever the extension holds the access they need,
  also on a new page in Firefox.
- Every permission stays optional and is asked for through the browser's own prompt from
  a click in the panel; nothing new at install (a required host permission added in an
  update disables the Chrome extension until the user accepts it, and the store listings
  and threat model promise no access to all sites up front).
- The refusal and the panel's hint point to something a user understands, and the hint
  does not show when pictures work.

## The experiment

Run on 2026-12-21 with the pinned test browsers (Chrome for Testing 156.0.8078.80 and
Firefox 160.0.1, both headless), through the repository's browser harness and lock
(`TAB_MCP_BROWSER=1 bun test`). One minimal Manifest V3 extension per variant
(`activeTab` and `tabs`, the variant's host permissions, a background that does nothing,
an extension page with a button that calls `permissions.request`), the test page in a
window of its own and in front, then `tabs.captureVisibleTab(windowId)` from the
extension. Chrome's page served through the DevTools Protocol at `https://site.test`,
Firefox's by a local server at `http://localhost:<port>`. The test file was not committed.

| Host permissions held | Chrome 156 | Firefox 160 |
|---|---|---|
| none (`activeTab` only, no click) | refused: "Either the '<all_urls>' or 'activeTab' permission is required." | refused: "Missing activeTab permission" |
| the site's own (`https://site.test/*`, `http://localhost/*`) | refused | refused |
| `http://*/*` and `https://*/*` (what "Give access to all sites" asked for) | refused | refused |
| `*://*/*` | refused | refused |
| `<all_urls>` at install | picture | picture, also after a new page in the tab |
| `<all_urls>` optional, granted at runtime | not testable headless (below) | picture, also after a new page; through the real click, Firefox's doorhanger ("Access your data for all websites") and Allow, and through Firefox's own `ExtensionPermissions.add` |
| `http://*/*` and `https://*/*` granted, then `<all_urls>` asked for | the prompt stays open (asked again) | Firefox asks again, same text; then a picture |

Further findings:

- **Only `<all_urls>` counts.** Chrome checks for a host pattern that matches all URLs
  (`<all_urls>` alone; `*://*/*` is not one) or the tab's `activeTab`; Firefox checks
  `<all_urls>` or `activeTab`. Neither looks at the tab's site. The owner's Firefox was
  refused for exactly this reason: the old grant of all sites is not `<all_urls>`.
- **`<all_urls>` includes the old grant.** With `<all_urls>` held, both browsers answer
  `permissions.contains` true for `http://*/*` with `https://*/*`, for one site, and for
  `file:///*`. So the extension's "access to all sites" (registered content scripts, every
  tab readable) follows from `<all_urls>` without asking for both.
- **Removing.** In Firefox, removing `http://*/*` and `https://*/*` while `<all_urls>` is
  held leaves `<all_urls>`, and `permissions.contains` for all sites stays true; removing
  the three together while only some are held removes those and answers true. So "Remove
  access to all sites" must take away `<all_urls>` too. Chrome's removal of an optional
  grant could not be tried headless; the code removes only the patterns `getAll()` lists.
- **Chrome's prompt cannot be answered headless.** `permissions.request` from a real
  click (CDP input with a user gesture) opens Chrome's dialog, which nothing in the
  DevTools Protocol can answer; the request stays pending. There is no switch to accept
  it, and `developerPrivate` (chrome://extensions) changes withheld permissions only, not
  optional ones. Chrome's runtime grant is therefore covered by the install-time grant
  (both end up in the extension's active permissions, which is what the check reads) and
  by Firefox's test of the real prompt.
- **Firefox's per-page loss of `activeTab` does not matter** once `<all_urls>` is held:
  the picture works on the next page of the tab without any click.

## Design (DEC-244)

Pictures need `<all_urls>`, and a per-site grant can never give them. Making the
browser-control switch ask for `<all_urls>` would turn every per-site switch into access
to all sites (every tab readable without a click, WebMCP for every page), which is the
opposite of what the switch promises. So:

- **Manifest:** `optional_host_permissions` is `http://*/*`, `https://*/*` and
  `<all_urls>` in Chrome and Firefox. Nothing new in the required permissions: an update
  asks for nothing and is not disabled. The old patterns stay so that the old grant can be
  removed and the per-site and relay-site grants stay inside the optional set.
- **"Allow pictures"** in the browser control section, under "Ask before every action",
  shown while the site is on and `<all_urls>` is not held: "To take pictures of pages,
  tab-mcp needs access to all sites. Chrome asks you first." (Firefox in Firefox) and the
  button "Allow pictures", which calls `permissions.request({ origins: ["<all_urls>"] })`
  in the click. Once granted, the worker's state (`pictures`) hides both. The button is
  also how users who gave access to all sites before (the old grant) get pictures.
- **"Give access to all sites"** asks for `<all_urls>` too: the same browser prompt text
  as before ("Read and change all your data on all websites", "Access your data for all
  websites"), and pictures work after it with no second prompt. **"Remove access to all
  sites"** removes every one of the three patterns `permissions.getAll()` lists.
- **The refusal** (no `<all_urls>`, no click): "Pictures are not allowed yet. The user can
  allow them under Browser control in the tab-mcp side panel: Allow pictures, which gives
  tab-mcp access to all sites. Use browser_snapshot to read the page meanwhile." The tool
  description says the same in short. The icon is no longer mentioned to users or AI apps.
- **Fallback:** the click on the icon still grants `activeTab`, and a picture after it
  works as before (for that page in Firefox). It is not advertised.
- **The tab is checked right before the capture** (review of the pull request): with
  `<all_urls>` the browser captures whatever tab is in front of the window, where the
  click's `activeTab` held only for the clicked tab. The camera waits up to 600 ms between
  captures (1 s more on Chrome's quota), so the check that the tab is in front, in the
  same window and on the same page now runs after those waits, right before each
  `captureVisibleTab` (the retry's too), besides the checks before and after. What is
  left is a switch away and back within the one capture call.
- **What does not change:** browser control's gate. A picture is still taken only of a tab
  in front, on a site the user switched on and whose own access is held, while AI access
  is on. The extension still acts on http(s) pages only; `<all_urls>` would allow `file:`
  pages, and nothing asks for them (`isSitePage`, `sitePattern`, the content scripts'
  `SITE_MATCHES`).

## Tests

- Unit: `control-tools.test.ts` (each browser's own refusal text maps to `noPictures`,
  which names Allow pictures and not the icon; another failure does not),
  `control-panel.test.ts` (the hint and the button until `pictures`, the request for
  `<all_urls>` at once in the click, the problem line when the browser cannot ask),
  `unit.test.ts` (`EVERYWHERE`, `allSitesToRemove` with the old, the new and both grants;
  the manifests of the development, test, Firefox test and Firefox `--all-sites` builds),
  `build.test.ts` (the Firefox `--all-sites` build).
- Browser, Chrome (`extension.browser.test.ts`): the test build holds `<all_urls>` (as
  after Allow pictures; Chrome's prompt cannot be answered headless); the hint is hidden
  and a picture comes from a tab that had no click; not of a tab behind.
- Browser, Firefox (`firefox-reading-smoke.browser.test.ts`, on every pull request): the
  test build holds the old grant only. The hint and the button show; the call is refused
  with the new text; the icon's click gives a picture for that page and the next page is
  refused again; a real click on Allow pictures, Firefox's prompt ("Access your data for
  all websites"), Allow; the hint goes; a picture without a click, and again on a new page.

## Open for the owner

- **Per-site pictures are impossible** with the browsers' API: pictures mean access to all
  sites. If that is not acceptable for a user, the only alternative is the icon click per
  tab (kept as a fallback, not advertised). A `debugger`-based capture would need the
  `debugger` permission and shows Chrome's "is debugging this browser" bar: not proposed.
- **The store listings.** The optional `<all_urls>` needs the new justification in
  `operations/chrome-web-store.md` entered in the Chrome Web Store and Edge dashboards with
  the next release; AMO lists optional permissions from the manifest.
- Iteration 59's finding 5 (a refused picture costs a turn) shrinks to users without
  access to all sites; the header line it proposes could now say "Pictures: not until the
  user clicks Allow pictures in the tab-mcp panel."

# Citations

- [Iteration 57: browser control](/iterations/iteration-57-browser-control.md)
- [Iteration 59: browser control, round 2](/iterations/iteration-59-browser-control-round-2.md)
- [chrome.tabs.captureVisibleTab](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-captureVisibleTab)
- [MDN: tabs.captureVisibleTab()](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureVisibleTab)
