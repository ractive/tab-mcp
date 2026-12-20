---
type: iteration
title: "Iteration 58: WebMCP's toolManager"
status: in-progress
description: >-
  The WebMCP draft moved tool registration from document.modelContext to
  window.toolManager, with a tool's title, description, schemas and annotations nested in
  naturalLanguageProperties (webmcp#416), and executeTool() to Tool.execute()
  (webmcp#420). tab-mcp works with both APIs side by side, decided by what the page has:
  the client mirror registers with the browser's toolManager where it has one, the
  extension runs a tool through execute() where it has one, and the extension gives pages
  a toolManager wherever it supplies the registry. Pages on today's API keep working.
timestamp: 2026-12-20T18:00:00+01:00
tags: [iteration, client, extension, webmcp]
---
# Iteration 58: WebMCP's toolManager

The WebMCP draft changed its registration API twice in December 2026. Chrome 159 stable
still ships only the older one (`document.modelContext.registerTool()`, members flat,
`executeTool()`), and older pages and polyfills use `navigator.modelContext`. tab-mcp
touches WebMCP in two places, the client library's mirror (saturnus and ractive.ch rely
on it) and the browser extension, which reads a page's tools and, in Firefox and in
Chrome without WebMCP, keeps them itself
([iteration 44](iteration-44-firefox-webmcp-spike.md)).

## What changed in the draft

- **webmcp#416** (merged 2026-12-14): `window.toolManager` (interface `ToolManager`)
  takes over `registerTool()`, `waitForToolsUntil()` and the `toolactivated` and
  `toolcancel` events. `registerTool()` takes a `ToolManagerTool`:
  `{ name, naturalLanguageProperties: { title, description, inputSchema, outputSchema,
  annotations }, execute }`. Within it `description`, `inputSchema` and `outputSchema`
  are required; `naturalLanguageProperties` itself is optional in the IDL ("if given, the
  tool is also exposed to the browser agent"), though the pull request calls it required
  "for now". No `unregisterTool`: the registration's `signal` ends it. An aborted signal
  rejects with its reason. `document.modelContext` keeps `getTools()`, `executeTool()`
  and `toolchange` for now. `toolManager` is a `Window` attribute: WebIDL puts it on the
  window itself, not on `Window.prototype`.
- **webmcp#420** (merged 2026-12-18): `ModelContext#executeTool()` moves to
  `Tool.execute(input, { signal })`.
- **webmcp#408** (`window.getTools()`) was closed unmerged; `getTools` and `toolchange` are
  expected to move again (`ToolSource` / `ToolObserver`, explainer #375).
- Still open on 2026-12-20: webmcp#426 (`Tool.execute()` resolves to a JSON value, not a
  string), #424 (tools without natural language properties), #405 (renaming
  `naturalLanguageProperties`), #407 (hints without defaults).

## Decisions

1. **Both APIs side by side, decided by what the page has, never by a version check.**
   A page on the older API must keep working in every browser it works in today; a page
   written to the draft must work wherever tab-mcp can make it work. Feature detection is
   the only thing that holds across Chrome stable, Canary, Firefox and polyfills.
2. **The client mirror prefers the browser's own `toolManager`**, then
   `document.modelContext`, then `navigator.modelContext` (DEC-243). Its own is an
   accessor on the window itself with a native getter; one a page or polyfill made is
   passed by, as an own `document.modelContext` is (DEC-115). For `navigator.modelContext`
   only a native getter on `Navigator.prototype` counts (the earlier Chrome builds had it
   there; a polyfill's prototype getter is passed by, review of PR 331).
   The extension's `toolManager` (below) sits on `Window.prototype` and so is never the
   client's first choice: where the extension supplies the registry it supplies
   `document.modelContext` too, and the client registers there directly, as today.
   Reason: no extra layer for saturnus and ractive.ch, which work today.
3. **A mirrored tool without an output schema gets `outputSchema: {}`** in the nested
   shape: the draft requires one, and `{}` (any value) is the only honest one for a tool
   that promises nothing. The extension leaves an empty output schema out of what it
   offers an AI app (`outputSchemaOf`): it says nothing, and MCP wants `"type": "object"`.
4. **The extension's `toolManager` refuses a tool without `naturalLanguageProperties`**
   (`TypeError`), and checks the required members and object schemas (`TypeError`), the
   name and an empty description (`InvalidStateError`) as the draft does. The draft
   registers such a tool without exposing it to an agent; tab-mcp is that agent's
   stand-in, so a silent registration that never reaches the AI app would only hide a
   mistake. No browser ships `toolManager`, so no page depends on it; revisit with #424.
5. **The extension runs a tool through `Tool.execute()` where the tool has it**, else
   through `executeTool()`; either way its value becomes the string `executeTool()` gives
   (`resultText`), so #426 going either way changes nothing for the AI app.
6. **Tools are read from `document.modelContext` while it has `getTools()`**, else from
   the extension's own registry (`contextOf` in `content.ts`, the one place a
   `ToolObserver` would go). No `window.getTools()`: #408 was closed.
7. **The extension gives pages `window.toolManager` wherever it has none**: over its own
   registry (Firefox; Chrome without WebMCP), and over Chrome's own `document.modelContext`
   where Chrome has only the older API (Chrome 159: `managerOver` checks the nested tool,
   then registers it flat with Chrome's). Never over a native `toolManager` (`"toolManager"
   in window`), and as an accessor on `Window.prototype`, which a native one turned on
   later (an origin trial `<meta>`) shadows. Both shapes go into the one registry; a name
   is taken whichever shape took it. Firefox keeps the object in the page's map, as
   `document.modelContext` is (DEC-188), so it outlives an extension update.
8. **`waitForToolsUntil()` is accepted and holds nothing back** in the extension's own
   registry: the content script reads tools when asked and hears every registration's
   `toolchange`. Over Chrome's it is Chrome's where Chrome has it.
9. **No client release in this pull request**: one follows separately (rc first, as
   always).

## Tasks

- [x] Read webmcp#416, #420, #408 and the spec text; note what is still open
- [x] Client: register with the browser's `toolManager` (nested) where present, else
      `document.modelContext`, else `navigator.modelContext`; unregister by the signal
- [x] Client: `outputSchema: {}` for a tool without one in the nested shape
- [x] Extension registry: read the nested shape (`readTool(raw, true)`), with the draft's
      checks; records and restore keep a tool's shape
- [x] Extension, Chrome: `toolManager` over the page-world registry and over Chrome's own
      `document.modelContext`; not over a native one
- [x] Extension, Firefox: `toolManager` over the content script's registry, kept across an
      extension update
- [x] Extension, content script: `Tool.execute()` before `executeTool()`; read tools only
      from a `modelContext` with `getTools()`
- [x] Extension: leave an empty output schema out (`outputSchemaOf`)
- [x] Unit tests: both shapes, both execute paths, the draft's refusals, the client's
      choice of target
- [x] Browser test page `toolmanager.html` (only `window.toolManager`, nested shape) in
      Chrome with WebMCP, Chrome without, and Firefox; no network
- [x] The v0.5.1 byte-identity check (`connection.test.ts`) still passes
- [x] CHANGELOGs (client Added, extension), client README
- [x] Fresh-context review (`/review-pr`): 3 low findings, all fixed
- [ ] A client release with the mirror's change (separately)

## Open items

- **Chrome without `ModelContext.registerTool()`.** Once Chrome ships `toolManager` and
  drops the older registration, pages that call `document.modelContext.registerTool()`
  or `navigator.modelContext.registerTool()` break there; the extension's
  `navigator.modelContext` alias then rejects. The extension could map the flat shape onto
  the native `toolManager`; decided when Chrome ships it, not before (we cannot test it).
- **A browser with `toolManager` but no `document.modelContext`.** The extension would then
  install its own `document.modelContext` while the page registers with the native
  `toolManager`, whose tools the content script cannot read. Waits for `ToolObserver`
  (explainer #375).
- **Tools without `naturalLanguageProperties`** (#424): refused for now (decision 4).
- **#405** may rename `naturalLanguageProperties`; **#426** may change what `execute()`
  resolves to (handled either way, decision 5); **#407** may drop the hints' defaults
  (the registry already lists all four as booleans, DEC-214).
- `toolactivated` / `toolcancel` are never fired by the extension's own registry, as
  before for `document.modelContext`.

## Tests

- Client unit (`test/webmcp.test.ts`, "window.toolManager"): the native `toolManager`
  before `document.modelContext`, nested with `outputSchema: {}`, `exposedTo` and the
  signal; a call through it; a page's own `toolManager` passed by;
  `Navigator.prototype`'s getter used, an own `navigator.modelContext` not.
- Extension unit (`test/unit.test.ts`): `execute()` before `executeTool()` and its value
  as a string; neither one; a `modelContext` without `getTools()`; both shapes in one
  registry, the draft's refusals, records and restore.
- Browser (`test/tool-manager.ts` on `pages/toolmanager.html`): the tool reaches the AI
  app with its `structuredContent`; the page's own checks of the extension's `toolManager`
  (refusals, duplicates across shapes, signal, aborted signal, `waitForToolsUntil`,
  handlers), in Chrome with WebMCP (over Chrome's registry), Chrome without (the
  page-world registry) and Firefox; the Firefox update test keeps a nested tool and the
  page's `toolManager` object.

# Citations

- [webmcp#416: Introduce ToolManager, and move tool registration to it](https://github.com/webmachinelearning/webmcp/pull/416)
- [webmcp#420: Move ModelContext#executeTool() to Tool.execute()](https://github.com/webmachinelearning/webmcp/pull/420)
- [webmcp#408: window.getTools() (closed)](https://github.com/webmachinelearning/webmcp/pull/408)
- [webmcp#426: Tool#execute() resolves to a JSON value (open)](https://github.com/webmachinelearning/webmcp/pull/426)
- [webmcp#424: non-nLP tools (open)](https://github.com/webmachinelearning/webmcp/pull/424)
- [webmcp#405: Consider renaming naturalLanguageProperties (open)](https://github.com/webmachinelearning/webmcp/issues/405)
- [WebMCP draft](https://webmachinelearning.github.io/webmcp/)
- [Iteration 25: the client's WebMCP mirror](/iterations/iteration-25-client-webmcp-mirror.md)
- [Iteration 44: Firefox WebMCP](/iterations/iteration-44-firefox-webmcp-spike.md)
- [Decision log, DEC-243](/decision-log.md#dec-243-the-mirror-registers-with-the-browsers-toolmanager-first-the-extension-gives-pages-one)
