---
type: iteration
title: "Iteration 62: browser control in frames of other sites"
status: completed
description: >-
  Browser control reads and acts in a frame of another site, one frame at a time by its
  name, with permission for the page's site and the frame's (DEC-251). `type` at a point
  types key by key with proper key codes, for apps that draw their page themselves, such
  as Excel for the web.
timestamp: 2026-12-22T19:00:00+01:00
tags: [iteration, extension, browser-control, consent, dogfooding]
---
# Iteration 62: browser control in frames of other sites

The owner asked an AI app to enter a sum in an Excel workbook open on OneDrive, through
browser control. It could not: Excel is a frame of `excel.officeapps.live.com` in a page of
`onedrive.live.com`, which the snapshot showed as one line, and Excel draws its cells on a
canvas and reads keys by their numbers, which browser control sent wrong.

## What was measured

In Excel for the web, in Firefox, with a small trial add-on:

- A frame of another site can be read and acted in with the extension's access to that
  site. Its frame has no `src` (a form is sent into it), so the page does not say its site.
- Excel takes a character only with its key's number (`keyCode`): "(" sent as 40 is Arrow
  Down there. Its first key opens the cell's editor and moves the focus, so the keypress
  belongs to the new field.
- Text put in as one piece is not taken. A paste event an add-on makes reaches Excel,
  which cancels it and inserts nothing.

## Public pages tried

The owner: "Find other pages that you can use for testing browser control." Tried on
2026-12-22 in the pinned test Firefox with the extension, a local relay, no account and
nothing sent.

| Page | What it tests | Result |
| --- | --- | --- |
| myliang.github.io/x-spreadsheet | canvas grid, no field until a key | typing was refused; fixed |
| grid.glideapps.com | canvas grid with a table for screen readers | the outline reads the cells; typing as above, fixed |
| tldraw.com, excalidraw.com | drags on a canvas, text at a point | nothing was drawn in Firefox (pointer capture), no text field after a click (the page had no turn between press and release); both fixed |
| developer.mozilla.org (`<input type="date">`) | a frame of another site in a shadow root | it was read by a wrong count; since DEC-252 read as `fs0` in both browsers, the date typed in Chrome |
| the-internet.herokuapp.com/nested_frames | frames in frames | read |
| playground.lexical.dev, Monaco's playground | rich text and code editors | typing works |
| toptal.com/developers/keycode | what a key's event says | as from a keyboard |
| stripe-payments-demo.appspot.com | card fields in a frame | the frame is named; typing not tried |
| view.officeapps.live.com | Excel's viewer | takes no address of a public file tried; not tested |

Frames in shadow roots (MDN's examples, and probably ServiceNow and Salesforce) are found
since DEC-252 (open ones). Open: a page that failed to load answers with Firefox's own words ("Missing host permission for the
tab").

## Tasks

- [x] `browser_snapshot` with `frame`; the frame's own page key for `browser_act`
- [x] Both sites' levels, blocked pages around, a question for each site ("a, inside b")
- [x] The overlay and Stop in the tab's page; Stop ends both sites
- [x] Points in the tab's viewport, for a frame too
- [x] Key codes of a US keyboard, Firefox's own where they differ
- [x] `type` at a point: a click, then key by key
- [x] Unit tests (`control-frames.test.ts`, `control-keys.test.ts`)
- [x] Browser tests in Chrome and Firefox (`worksInAFrame`, `pages/grid.html`)
- [x] Threat model A19, DEC-251, README, changelog
- [x] Fresh-context review (PR 361): a frame that does not answer held up the tab, a
  question about the page's site did not name the frame's, "Stop asking" that changed
  nothing, the page moving under the overlay, Stop during a question, points where the
  page covers its frame, Control+Z sent with Shift; all fixed, each with a test
- [x] The sum in the owner's workbook, entered through browser control
