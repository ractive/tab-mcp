---
type: research
title: "Browser control: the scripted benchmark's numbers"
description: >-
  Layer 1 of the benchmark of the browser performance plan (no model), per release of
  browser control. First numbers of 2026-12-20, iteration 57 PR 3 (reading only):
  every snapshot of the benchmark's pages under 30 ms end to end through the relay,
  a form about 260 tokens, the long article cut at 48,000 characters (13,300 tokens),
  a picture about 47 KB of base64. With what the first run showed in the outlines,
  fixed in tab-mcp#315.
timestamp: 2026-12-20T12:30:00+01:00
tags: [research, extension, browser-control, performance, benchmark]
---
# Browser control: the scripted benchmark's numbers

Layer 1 of the benchmark in [the performance plan](/research/browser-performance-2026-12.md) (layer 2, with a model: [tab-mcp against Claude in Chrome](/research/agent-benchmark-2026-12.md)):
the tools called as an ideal AI app would, on fixed pages, without a model. The code:
`packages/tab-mcp-extension/test/bench/` (pages, calls and budgets) and the describe
"the scripted benchmark" in `extension.browser.test.ts`, which fails when a result
grows past its budget in characters. `TAB_MCP_BENCH_OUT=<file>` writes the table.

Milliseconds: from the AI app's request to its answer, through the in-process relay,
the worker and the page; Chrome for Testing, headless, on the owner's Mac; five runs a
call, the first and the median. Tokens: characters / 3.6 for text; (width × height) /
750 for a picture.

## 2026-12-20, iteration 57 PR 3 (reading), with the outline fixes of tab-mcp#315

| Task | ms (first) | ms (median) | Characters | Tokens (est.) | Budget |
| --- | ---: | ---: | ---: | ---: | ---: |
| control page, whole | 18 | 3 | 987 | 275 | 1,300 |
| ten-field form, whole | 17 | 4 | 925 | 257 | 1,300 |
| ten-field form, only controls | 17 | 3 | 790 | 220 | 900 |
| form with WebMCP fill_form, whole | 15 | 5 | 997 | 277 | 1,400 |
| catalogue (70 of 200 items), whole | 18 | 7 | 8,582 | 2,384 | 11,000 |
| catalogue, find one item | 20 | 6 | 305 | 85 | 400 |
| wizard, first step | 13 | 3 | 439 | 122 | 700 |
| long article (~110,000 characters), whole | 29 | 11 | 47,971 | 13,326 | 50,000 |
| long article, find the fact | 22 | 11 | 715 | 199 | 1,000 |
| control page, whole, tab behind | 12 | 5 | 987 | 275 | 1,300 |
| control page, picture | 24 | 598 | 46,900 | 774 | 655,360 |

- What the tools do is not where the time goes: every snapshot under 30 ms, so a task's
  time stays the model's turns, as the plan says.
- The picture's median is the spacing of captures (600 ms: Chrome takes under two a second); one
  picture alone takes about 20 ms.
- A hidden tab reads as fast as one in front.
- The long article's whole snapshot is over Claude Code's 10,000-token warning; that
  warning shows only in its transcript viewer (Ctrl+O), not to the model and not in the
  conversation. `find` gets the fact in 715 characters.

## What the outlines showed

The first run, before [tab-mcp#315](https://github.com/ractive/tab-mcp/pull/315), which
fixed these (the form then 1,000 characters, `find` on the catalogue 237):

- The form's `<input type="date">` is missing from the outline: "Birth date" has its
  label line and no control.
- The home-made list box shows as `listbox (label) "Favourite colour"` without its
  options, and is marked `(label)` though its name comes from a visible `<span>` through
  `aria-labelledby`.
- Each labelled field has a `text:` line with its label before the control that carries
  the same name: about a fifth of a form's characters.
- `find` on the catalogue gives the item's link without its price and stars (text of the
  same list item, outside the link), so a "cheapest with four stars" decision needs the
  whole list.

Not yet measured: the React form (synthetic input matters with the actions, PR 4) and
the actions' tasks.

# Citations

- [Claude Code: MCP output limits and warnings (the 10,000-token warning in the transcript viewer, 50,000 characters to a file)](https://code.claude.com/docs/en/mcp)
- [Anthropic: vision, image token estimate (width × height / 750)](https://docs.claude.com/en/docs/build-with-claude/vision)
