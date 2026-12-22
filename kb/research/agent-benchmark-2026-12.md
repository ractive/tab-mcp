---
type: research
title: "Browser control: tab-mcp against Claude in Chrome, with a model"
description: >-
  Layer 2 of the benchmark of the browser performance plan, 2026-12-20, extension
  0.6.0 before and after the hover controls: Claude Code on Sonnet, three runs a
  task and arm, 14 tasks. With the page's own tools tab-mcp is 4–9× faster than
  Claude in Chrome on 3–8× fewer input tokens; with browser control alone 2–5× faster
  on ordinary pages. Claude in Chrome alone solved the canvas, drag-and-drop and
  hidden-control tasks, with clicks at a point and page scripts. TodoMVC went from 0
  of 3 to 3 of 3 with the hover controls (tab-mcp#327).
timestamp: 2026-12-20T17:30:00+01:00
tags: [research, extension, browser-control, performance, benchmark]
---
# Browser control: tab-mcp against Claude in Chrome, with a model

Layer 2 of the benchmark in [the performance plan](/research/browser-performance-2026-12.md);
layer 1, without a model, is in [the scripted benchmark](/research/browser-benchmark-2026-12.md).
The code: `packages/tab-mcp-extension/test/agent-bench/` (`bun run bench:agent`, its
header has the command lines; tab-mcp#321, the automated Claude in Chrome arm
tab-mcp#326).

## How it was run

- Model: Claude Code 2.1.346, `claude -p --model sonnet`, one fresh session a run, the
  same prompt in every arm, tool search off, three runs a task and arm. Times are
  medians, from the prompt to the final answer.
- **webmcp:** tab-mcp with the page's own tools (`webmcp_tools`, `webmcp_call`), browser
  control's tools refused. Only the tasks whose page has WebMCP tools.
- **control:** tab-mcp with browser control only (`browser_snapshot`, `browser_act`,
  `browser_screenshot`), the page's own tools refused. Pictures need the user's click
  on the icon, so in the benchmark they were refused: the model had the outline only.
- **chrome:** Claude in Chrome (`--chrome`) in the owner's Chrome, its own tab a run,
  no other MCP server. It keeps the profile's cache and cookies; the tab-mcp arms run
  in Chrome for Testing with the site's data cleared.
- Right: the page's end state (a script in the page) and, where asked, the answer's
  words. A refused try of the other arm's tool does not fail a run (tab-mcp#326).
- Extension at main of 2026-12-20 before tab-mcp#327 (hover controls); TodoMVC on
  control again after it.

## Results

| Task | Arm | Right | Seconds | Turns | Input tokens |
| --- | --- | ---: | ---: | ---: | ---: |
| local todo (WebMCP) | webmcp | 3/3 | 8 | 10 | 47,323 |
| | control | 3/3 | 20 | 14 | 139,399 |
| | chrome | 3/3 | 36 | 23 | 172,106 |
| ractive.ch todo (WebMCP) | webmcp | 3/3 | 10 | 16 | 58,715 |
| | control | 3/3 | 30 | 20 | 247,964 |
| | chrome | 3/3 | 33 | 13 | 152,152 |
| ractive.ch diagram (canvas, WebMCP) | webmcp | 3/3 | 7 | 5 | 39,490 |
| | control | 0/3 | 14 | 9 | 93,329 |
| | chrome | 3/3 | 77 | 33 | 351,210 |
| kanban (drag-and-drop, WebMCP) | webmcp | 3/3 | 6 | 6 | 35,888 |
| | control | 0/3 | 23 | 16 | 163,037 |
| | chrome | 3/3 | 53 | 32 | 289,592 |
| pizza (WebMCP, buttons hidden) | webmcp | 3/3 | 8 | 9 | 41,849 |
| | control | 0/3 | 14 | 8 | 74,465 |
| | chrome | 3/3 | 45 | 17 | 199,785 |
| store (WebMCP) | webmcp | 3/3 | 10 | 11 | 76,346 |
| | control | 3/3 | 10 | 7 | 85,616 |
| | chrome | 3/3 | 33 | 18 | 150,491 |
| local form | control | 3/3 | 6 | 4 | 36,056 |
| | chrome | 3/3 | 30 | 10 | 122,410 |
| httpbin form | control | 3/3 | 5 | 3 | 27,439 |
| | chrome | 3/3 | 27 | 10 | 121,171 |
| TodoMVC (React), before #327 | control | 0/3 | 75 | 41 | 621,082 |
| TodoMVC, with the hover controls | control | 3/3 | 25 | 17 | 155,004 |
| | chrome | 3/3 | 49 | 26 | 175,674 |
| Wikipedia (read) | control | 3/3 | 7 | 5 | 44,249 |
| | chrome | 3/3 | 20 | 7 | 86,514 |
| MDN (search, read) | control | 3/3 | 15 | 8 | 90,299 |
| | chrome | 3/3 | 24 | 11 | 105,622 |
| books.toscrape (navigate, read) | control | 3/3 | 6 | 5 | 43,585 |
| | chrome | 3/3 | 22 | 9 | 104,408 |
| angular.dev (navigate) | control | 3/3 | 7 | 4 | 66,111 |
| | chrome | 3/3 | 27 | 10 | 105,058 |

allbirds (a real shop's cart) was not run: opt-in only.

## What it shows

- **The page's own tools are the fast path.** webmcp was right in 18 of 18 runs, 6–10 s,
  against 33–77 s for Claude in Chrome on the same pages. The time is turns: each turn
  is a model call of a few seconds, and a page tool does in one call what takes
  Claude in Chrome a screenshot, a click and another screenshot.
- **Browser control is faster than Claude in Chrome where it can act.** On forms,
  reading and navigation 5–15 s against 20–30 s, on fewer tokens: an outline is text
  and one `browser_act` call fills a whole form (httpbin: 2 tool calls).
- **Claude in Chrome reaches what browser control can't, by design.** The diagram is a
  canvas: it clicked at screen points (87 actions in one run). Kanban needs
  drag-and-drop. The pizza page hides its buttons when WebMCP is there
  (`body.webmcp-supported .controls { display: none }`): it called the page's
  functions with `javascript_tool`. Browser control has no click at a point, no drag
  and no page scripts (iteration 57's decisions); with WebMCP tools on those pages
  tab-mcp is fastest anyway.
- **Controls shown on hover were browser control's gap.** TodoMVC's delete button is
  `display: none` until `li:hover`: the outline had no ref for it, 41 turns and no
  success. With tab-mcp#327 (`[hover]` controls from the page's style rules) 3 of 3 in
  25 s, half Claude in Chrome's time.
- **The outline's own-tools line was unclear.** It named `page_create_card`; the model
  called that as an MCP tool of its own. Since #327 it gives the names `webmcp_call`
  takes and says to call them with it.

## Harness lessons

- A start page loaded over CDP gets no user activation, so Chrome's history
  intervention skips it on Back and `go_back` landed on the `about:blank` before it,
  which the extension can't read. The harness now clears the tab's history after the
  start (#326).
- Page checks must test the end state the prompt asks for, not the route there: the
  first TodoMVC check also wanted the Active filter, and Claude in Chrome clicked "All"
  to verify at the end.
- With more than one browser connected, `claude -p --chrome` can't ask which one: the
  harness chooses it (`--browser`).

## Open

- A hover step, a click at a point and drag: not in 0.6.0; this table says what they
  would buy (the diagram, kanban without WebMCP). Built in iteration 59, PR 7: on the
  control arm the diagram went from 0/3 to 3/3 right (55 s, 27 turns) and kanban from
  0/3 to 3/3 (23 s, 13 turns).
- claude.ai and ChatGPT as AI apps: by hand, once each, not yet run.
- Wall time includes time outside the model (Claude Code's start, the tools: 0–7 s a run for tab-mcp, 2–13 s for Claude in Chrome; "Outside model s" in the
  harness's report).

# Citations

- [Claude Code: Use Claude Code with Chrome](https://code.claude.com/docs/en/chrome)
- [Claude Code: CLI reference (`--chrome`, `-p`)](https://code.claude.com/docs/en/cli-reference)
- [TodoMVC React example](https://todomvc.com/examples/react/dist/)
- [WebMCP pizza maker demo (GoogleChromeLabs/webmcp-tools)](https://googlechromelabs.github.io/webmcp-tools/demos/pizza-maker/)
