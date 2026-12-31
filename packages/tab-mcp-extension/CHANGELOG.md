# Changelog of the tab-mcp browser extension

All notable changes to the tab-mcp browser extension (called tab-mcp for Chrome up to
0.1.0), released with the Git tag `extension-v<version>`. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/).

The browser extension (`packages/tab-mcp-extension`), in the Chrome Web Store, Microsoft
Edge Add-ons and addons.mozilla.org. Each release attaches its store package,
`tab-mcp-browser-extension-<version>-store.zip` (up to 0.1.0
`tab-mcp-for-chrome-<version>-store.zip`), to the GitHub release `extension-v<version>`;
from 0.3.3 also the Firefox package `tab-mcp-browser-extension-firefox-<version>-store.zip`
and the source archive `tab-mcp-<version>-source.zip` it builds from.

## Unreleased

### Added

- **`wait_for` can look in one element only.** `in` takes a reference or a role and name (a
  dialog, a list's entry, a row, a section): the same words elsewhere in the page no longer
  end the wait. If several elements show under that name, the step fails and lists them; if
  the page draws a referenced element again, it says so instead of calling its words gone
  (DEC-259).

### Changed

- **Clicks and waits are faster, above all in Firefox and on large pages.** On a table of 400
  rows, 16 steps by name in Firefox take 1.5 s instead of 24 s (Chrome 1.2 s instead of 8 s); a
  single click takes about half as long. An element given by role and name is found without
  reading the whole page, names are worked out faster, and a call ends once the page has
  brought its result (a menu, a dialog) and is quiet (DEC-260).
- **The waits right after a step you allowed still run.** The call ended there, so an AI app
  that asked for a click and then for the page's answer had to call again only to wait. Any
  other step after an allowed one is still not done, also when the page went to another
  address meanwhile (DEC-259).

## [0.8.1][extension-0.8.1] - 2026-12-29

The first version with the changes of 0.8.0 in the stores: 0.8.0 was tagged and tried, but
never published there. Who comes from 0.7.0 or older also gets what its section lists.

### Changed

- **"Turn on" of "Never ask (YOLO)" works at once, not after 3 seconds.** It waits as
  "Allow" in a question does: half a second after the warning came. The line that counted
  on the 3 seconds is gone (DEC-256).
- **Fewer waits for a mouse that comes into the side panel.** The pin, "Pin the current
  tab instead", the tools' switches, "Always allow all tools on" a site, the sign-in's
  buttons and auto-connect's take no click for 0.75 seconds after something moved them, so
  that a click meant for what was there before does nothing. A mouse that comes into the
  panel half a second or more after the move no longer waits for it (DEC-256).

### Fixed

- **A button that waits no longer stays dead on a busy computer.** The panel looked for the
  wait's end for 0.2 seconds only; a browser that ran it later left the button grey until
  the panel had the focus again.
- **Browser control: a button that sticks under a page's fixed header can be clicked.**
  With the page scrolled down, a click on it failed with "Another element covers it". The
  page is now scrolled to where the button is not under the header, or the footer.
- **Browser control: a check box with a link in its words is a check box.** "I accept the
  terms", drawn by the page over a hidden box, was a "clickable" without its state. It now
  says `[checked]` or not, and the link has its own line.
- **Browser control: a page inside a `display: contents` element reads as any other.**
  SvelteKit's template has one around the whole app: every labelled field was marked
  `(label)`, as if its label did not show.
- **Browser control: a field it does not type into says why.** "The user must type into this
  field themselves" now names what makes it a password or card field: its label, its name
  in the page's code or its `autocomplete`. So a field taken for one by mistake can be told.
- **Browser control: typed text reaches editors with a document of their own.** In
  CKEditor 5 and Slate a step reported that it typed, but the text was only in the page,
  not in what the editor saves; Lexical lost line breaks. The page now hears of each edit
  first (`beforeinput`), as it does from a keyboard. An editor whose text is the same
  afterwards gives the note "The editor did not take the text." If the page moves the focus
  meanwhile, typing stops and the step says how far it came. A field that does not show the text
  gets a note that names a key step, for one that checks each key ("only digits").
- **Browser control: a field that becomes a password field when it gets the focus is
  refused.** It was checked only before.
- **Browser control: an answer to "Delete this permanently?" asks.** "Yes", "OK" or
  "Continue" in a dialog that asks about deleting, paying or sending counts as that. So
  does a button that is only Bootstrap's or Tabler's bin. The question names
  first what the sentence that asks says ("Delete this?"), then what else the dialog says.
- **Browser control: fields a page makes transparent over what it draws show.** A
  react-select after a choice, Fluent UI's slider, an empty date field of MUI and an empty
  text field of Material Web were missing from the outline. What such a field holds is left
  out unless the page draws it too.
- **Browser control: TinyMCE's editor is a text field**, as is any frame whose body is
  edited; it had no reference, and typing at a point in it failed.
- **Browser control: a list box that turns autofill off with `new-password` is typed into**
  (Ant Design's search). A field with suggestions, or of several lines, is one for a
  password only if its words, its name or `current-password` say so.
- **Browser control: a help text that mentions a password does not make a field of several
  lines a password field** (the Chrome Web Store's "Additional instructions"). Of its label
  only the first twelve words may say password; its name and placeholder, words about
  payment cards, and dots instead of text count as before.
- **Browser control: Bootstrap's toggle buttons are pressed on their labels**, not refused
  as covered.
- **Browser control: a dialog opened and closed in one call closes.** The next click waits,
  at most 0.6 seconds, until what it is in has finished opening.
- **Browser control: a button behind an open menu or dialog keeps its name**, so its
  reference still works when that closes (Radix).
- **Browser control: Control+a or Meta+a selects all** in a field or an editor, where it
  did nothing.
- **Browser control: more names.** A search field whose label is empty is named by its
  placeholder; a check box or switch in a component by the label around it.
- **Browser control: `find` takes a role.** `find: "textbox"` found nothing unless the word
  was in the page's text; where no text has the word, it now gives the elements with that
  role.

## [0.8.0][extension-0.8.0] - 2026-12-29

### Added

- **Rename an AI app.** "Rename" in its row under "AI apps", as in a browser's row, so that
  three times "Claude Code" can be told apart. Your name comes first; the app's own name and
  its verified host stay under it. An empty name brings the app's own back. An AI app
  connected to all your browsers has the new name in all of them at once. The row also says
  which browser it was connected with, as that browser gave it: "connected using Firefox on
  macOS". Both need a relay that offers them (the first after 0.17.1); with an older one the
  list is as before. Questions keep naming the app by its own name and host (DEC-255).
- **Browser control: an element by its role and name (iteration 59, PR 4).** A
  `browser_act` step can name its element by its role and name as the outline shows
  them, `{"click": {"role": "menuitem", "name": "Delete"}}`, instead of a reference:
  it is found when the step runs, among what shows, so one call goes through what an
  earlier step of it brings up (a menu's items, a dialog's buttons, a new row), where
  each stage cost a call and a snapshot before. The name is compared as the outline
  compares names (case, accents, spaces and punctuation aside). If no element or
  several show so, the step fails and lists them with their references, so the next
  call can use one; the first is never taken. The risk check and the question are on
  the element found, and an Allow is for that element: another one with the same name
  asks again. `wait_for` takes a role and name too (until one shows, or with `gone`
  none does). The page key stays required, as for a reference.
- **Browser control: hover, a click at a point, drag (iteration 59, PR 7).** Two new
  `browser_act` steps: `hover` moves the pointer over an element (the events a mouse
  sends on its way, for a menu that opens on hover, marked `[hover]` in the outline),
  and `drag` takes an element `to` another, as pointer events along a path or, when the
  element is draggable, as HTML drag and drop with a `DataTransfer` (the outline marks
  such an element `[draggable]` and gives it a reference). `click`, `hover` and `drag`
  also take a point in the viewport, `{"click": {"x": 412, "y": 230}}`, in CSS pixels as
  `browser_screenshot`'s text states the viewport, for a canvas or what has no
  reference; the page key is required for a point too. The risk check, the question
  and an Allow are on the element at the point when the step runs, and the answer names
  it ("The point was on img “Diagram”."); a drag's drop target is checked too (its
  words "Delete" ask, as do those of a control the drag starts on, a file field is
  refused, the question names both ends, and a drop that would land on a part of the
  drop target that weighs more is refused). A point
  in another site's frame, out of the viewport or on nothing is refused, and nothing is
  done. The events are synthetic, without the `debugger` permission or page scripts:
  CSS `:hover` does not apply, and pages that check `isTrusted` and some canvas
  libraries ignore them.
- **Browser control in frames of other sites (iteration 62, DEC-251).** A page whose app
  is a frame of another site (Excel on OneDrive) can be read and worked in: the outline
  names the frame, `browser_snapshot` with `frame` (`"f0"`) reads it, and that answer's
  page key is for `browser_act` in it. Both sites have to be allowed: the lower level of
  the two holds, and each one below it is asked about by itself, the frame's as
  "excel.officeapps.live.com, inside onedrive.live.com". Stop puts both back at the first
  level. Frames inside web components (open shadow roots) are found too, as `"fs0"`
  (DEC-252).
- **Browser control: `type` at a point (iteration 62).** `{"type": {"x": 412, "y": 230},
  "text": "=A1+A2\t"}` clicks there and types key by key where the page puts the focus,
  for an app that draws its page itself and takes only keys (a spreadsheet's grid): a tab
  is Tab, a line break Enter, which asks. At most 1,000 characters. A grid that has no
  field until a character opens its cell's editor (Glide Data Grid, x-spreadsheet) works
  too; there the user is asked first, as a page without a field may take a character as a
  shortcut, and the typing ends where a character opens no field.
- **Browser control: a slider's value.** `{"type": "e31", "text": "6000"}` puts a slider at
  that number: a range input by its value, a custom one (`role="slider"`, Radix) by its
  arrow and page keys until it says so. Where its steps do not meet the number it goes to
  the nearest and the answer says which; a number beyond its ends is refused with the range.
  The arrow, page, Home and End keys now move a range input too, as a browser's own do.
- **Browser control: a form that its page changes is not submitted.** `submit: true` weighs
  the form again after the text or the slider's value, and submits nothing where it weighs
  more than when it was asked about. A field whose own or whose form's `onchange` or
  `oninput` submits asks too.
- **Browser control: a point is refused once the page has scrolled.** A point is read off
  a screenshot; if the user or the page scrolled since, a click, a drag, a hover or typing
  there went to whatever had moved under it. The step now does nothing and says so, and
  asks for a new screenshot. That counts the page, every scrolled area around the point
  and the pages around a frame. What is still where the screenshot showed it, such as a
  bar fixed on the screen, is clicked as before.
- **Browser control: a custom list box says what it shows.** Its label and choice
  (`combobox [e160]: "Year of birth 1985"`), where the outline gave neither; and
  `only: "controls"` keeps the lines of frames of other sites, as the way into them.
- **Browser control: clicks and drags that whiteboards take (iteration 62).** The page's
  own code runs between the press, the release and the click, as it does for a mouse, so an
  app that draws its state in between has seen the press (Excalidraw's text tool). In
  Firefox a drag works on a page that captures the pointer (tldraw, Excalidraw, sliders).
  In Chrome a page that asks `hasPointerCapture` before it moves something still ignores
  a drag.
- **Browser control: several keys in one step.** `{"key": "Tab 0 8 3 0"}` presses keys
  in a row (up to 50, with spaces between them), each where the focus is by then. A time
  field made of parts took a step per digit before. Each key is checked where it goes: one
  that weighs something elsewhere than where the step starts, such as Enter on a button
  after a Tab, ends the step and needs its own; none goes into a password field. The tool
  now also says that Tab is often the surest way through a form.
- **Browser control: where the focus is after a key.** The answer names the element that
  has the focus after the last key step, also when the step failed, or says that nothing
  has it. A key that went to the wrong field showed only in what it did there.
- **Browser control: a click on a table's cell by its name.** `{"click": {"role":
  "gridcell", "name": "9 Nov"}}` works where the page gives no sign that the cell takes
  clicks (an element above it hears them); so do a row, a list entry, a heading or a
  picture, and a hover or a drag. Such a click needed a point before, which is another
  cell once the page has scrolled. One with a control in it is still refused, with the
  controls listed.
- **"Never ask (YOLO)" (iteration 61, PR 3, DEC-248).** One switch, under the
  levels of the site: "AI apps may do anything on every site, without asking.", the same idea as
  `--dangerously-skip-permissions` in Claude Code. While it is on, every tool a page offers
  runs, those it marks to confirm too, browser control reads and acts on every site
  whatever its level, risky steps included, screenshots work, and going to another site
  does not ask. A click on the switch opens a warning first (what it opens, that a page's
  text can mislead the AI app into acting in your mail or bank, what stays refused); "Turn
  on" takes no click for its first 3 seconds, and the browser asks for access to all sites
  if the extension has not got it. **Still refused:** typing into password and payment card
  fields, sending what is in one in an address (a form's, or a `navigate` with a parameter
  named as one), choosing files, tools you left out, and browser control
  on the sites tab-mcp never controls or where your organisation turned it off (then the
  switch cannot be turned on). Connecting a new AI app asks too, "Always allow" or not. **It ends** with "Turn off" in the panel, with Stop (in the
  panel or the page), with "Disconnect all AI apps", with AI access off, when you take the access to all sites away, and
  when you quit the browser; a call that ran under it ends too. It is for this browser
  only and never stored beyond the browser's session. While it is on, the panel shows a
  red strip, the icon the badge "YOLO", the page's frame "Never ask (YOLO) is on", and the levels
  are shown as held; your own choice per site is kept and counts again afterwards.
- **"Disconnect all AI apps" turns "Never ask (YOLO)" off too (DEC-254).** While it is
  on, the text before the second click says so.
- **AI apps are told while "Never ask (YOLO)" is on (DEC-254)**: a line in
  `browser_snapshot`, `page_info` and `list_tabs`, and once per AI app in `browser_act`, says
  that the user turned the questions off and actions run at once. It is gone once the
  switch is off.

### Changed

- **Browser control asks at a single-page app's checkout too (DEC-254).** A route in the
  address's hash (`#/checkout`, `#!/cart/payment`) counts as a path does; a jump within the
  page (`#payment-methods`) does not. The words of a link's address count there too
  (`#/account/delete` as `/account/delete`). The sites browser control never works on are
  still told by host, path and query only.
- **Browser control judges a frame of the page's own site by its own address too
  (DEC-254).** A checkout or account settings page in such a frame asks before a step in
  it, also at a link that stays in it (`href="#"`); one that shows a sign-in, a consent page or another address browser control never
  works on is neither read nor worked in, as if it were the page itself. "Never ask" does
  not lift that.
- **A browser that is not online shows a grey ring, not a grey dot**, under "Your
  browsers"; so does a connected AI app while AI access is off or connecting. The dark grey
  dot was hard to tell from the green one.
- **An AI app connected several times is named once, with how many**: "Claude Code (3)" in
  the "AI access" bar and beside "AI apps", not the name three times. One you renamed is
  listed under your name for it.
- **The first look says when to sign in**: "Already use tab-mcp in another browser?" comes
  before the address, whose box is now "Or connect an AI app to only this browser". The
  sign-in was marked "Optional", and the address looked like the way in for everyone.
- **Everything that does something is a button.** "Remove" at a site, "Disconnect all AI
  apps", "Remove access to all sites", "+ Connect another AI app", "All" under "Recent
  activity" and a few more looked like links beside buttons that do the same kind of thing.
  What looks like a link now goes somewhere.
- **"Sign out" is a button in this browser's row**, under "Your browsers", where the other
  browsers have "Remove": it does the same for this browser. It asks first as "Remove" does
  ("Sure?", a second click); the link under the list, which signed out with one click, is gone, and so is the text above it, which repeated
  what the section says already.
- **The tab AI apps work in stands out**: its title and host are in a box with a strong
  left edge, not plain text between the sentences. The pin is in it, a small icon: a pin
  for "Pin this tab", a crossed-out one with a green ring for "Unpin", each with its tooltip.
- **"Allow" in the side panel needs one click, not two.** While you were in the page, the
  first click only gave the panel the focus, and "Allow" worked 0.75 s later. Now it
  takes the click as soon as the mouse comes into the panel, once the question has shown
  for 0.5 s. It waits 0.5 s for a mouse that may have been there already, under something
  that covered the panel: one first seen away from the panel's edge or on "Allow", or while
  or just after another window is in front.
- **The bar an AI app's work shows in the page looks as tab-mcp's side panel**: the logo
  first, the panel's colours, light or dark with the system, and "Stop" as its main
  buttons, no longer a black bar with an amber button.
- **The "AI access" bar at the top looks like a bar, not like one more section**: it has the
  colour of the buttons, a stronger line above and under it and a shadow over what scrolls beneath.
- **A shorter tab card in the side panel.** With a tab pinned and another in front it says
  "AI apps work in the pinned tab, not in the current one.", and its button is "Pin the
  current tab instead". The line "You are on <host>." is gone; where tab-mcp may not read
  the current tab, a line says why it cannot be pinned. That your browsers share one pin is
  now said under "Your browsers". "What you should know" is behind an info button beside
  "On <host>, AI apps may", closed until you click it. The question that lets an AI app
  read, or click and type on, a site now says that what it reads goes through the relay.
- **Browser control's keys carry their key codes (iteration 62)**, `code` and `keyCode` as
  a US keyboard has them, and a character goes to the field the page moved the focus to
  while it heard the key. An app that reads the numbers took some for other keys. A
  keypress the page cancels does nothing more, as a real one.
- **One address and one server name in every browser (DEC-249).** The Firefox build's
  address is now `<relay>/s/tab-mcp-extension/mcp`, as in Chrome and Edge, no longer
  `/s/tab-mcp-extension-firefox/mcp`, and its setup commands name the server
  `tab-mcp-browser-extension`, no longer `tab-mcp-browser-extension-firefox`. **After the
  update in Firefox:** sign in again if you were signed in, and pair the AI apps you
  connected with a code again, at the new address. AI apps connected by signing in keep
  working at the address they have. A relay of your own that reserves `tab-mcp-extension`
  (`apps` in `TAB_MCP_SITES`) must stop doing so, or it refuses Firefox.
- **Four levels per site, and a new site asks (iteration 61, DEC-247).** The switch "Let
  AI apps control <host>", "Ask before every action" and the screenshot row are replaced
  by one choice per site, "On <host>, AI apps may": *Use this page's tools* (the
  default), *Also read the page* (`browser_snapshot` and `browser_screenshot`, new: no
  clicking or typing), *Also click and type, with your OK* (a question before every
  step, the former "Ask before every action") and *Also click and type on their own* (a
  question only before steps that look risky, the former switch on). A call on a site
  below the level it needs is no longer refused with what to do: it asks, in the panel
  or a notification, "Let AI apps read <host>?" or "Let AI apps click and type on
  <host>?", with Don't allow, Allow once and "Allow on <host>"; where the browser has to
  give the site's access (or, for a screenshot, the access to all sites: "Let tab-mcp
  take screenshots?", "Allow screenshots"), the answer's click in the panel asks for it.
  A clicking call on a site at the first or second level shows its steps, and why any
  looks risky, in the same question, and the Allow counts for them; where the browser has
  not given the site's access yet, the steps' question comes after it. A step that is
  never done (a password or card field, a file) is refused without a question. The `browser_*` tools are offered whenever AI access is on and
  the policy allows browser control, not only once a site is on. Settings' list is "Sites
  AI apps can do more on", each site with its level. Stored settings keep their meaning:
  a site switched on in 0.6 is at the fourth level, one with "Ask before every action"
  at the third; nothing is migrated. Going back to an older version drops sites at the
  second level. The question about a call's steps says "steps", not "actions", and
  counts the waits it lists.

- **The side panel in the order of use (iteration 61).** A sticky bar "AI access" with its
  switch and the connection's sentence ("Connected · Claude, ChatGPT") is always on top.
  The first-run part (what tab-mcp is, "Turn on AI access", "Connect your AI app") shows
  only until it is done. Then the tab: a sentence, "AI apps work in this tab, the one in
  front." (pinned: "AI apps work in this pinned tab, also when you switch to another:"), with a button "Pin" or "Unpin"
  that replaces the icon-only pin and the lines "Follows the tab in front." and "Stays
  when you switch tabs."; then the tab's title and host, and browser control without its
  heading, its explanation behind "What you should know" (open until a site is above
  the first level). The page's tools are a fold "This page's tools (N)" whose line says what
  is in it ("1 asks first · 1 left out", "all run without asking"); a page without tools
  shows one muted line. "Recent activity" shows the last three calls, one line each, and
  "All N" the whole list of up to 100; the panel asks for it as soon as it opens. It is
  the last of the folds under the tab, open until you close it, and stays as you left it.
  The others are "AI apps", "Your browsers" and "Settings"; each says in its title bar
  what it holds, and one with a notice or a problem opens by itself.
- **A dock with Stop (iteration 61).** While an AI app runs browser control in a page (as
  long as the page's frame shows, between its calls too), the panel's lower edge says
  "<AI app> is working in this tab" (or "… on <host>") and has a Stop button that does
  what Stop in the page's frame does: the run ends, the frame goes, and browser control
  goes off for the site. Screen readers hear it once per run, and after Stop "Stopped.
  Browser control is off for <host>."
- **"Screenshots", not "pictures" (iteration 61).** "Allow pictures" is "Allow
  screenshots", and `browser_screenshot`'s title, description and refusal say
  screenshots. The refusal tells the AI app to use `browser_snapshot` meanwhile.
- **"Access to all sites" in Settings (iteration 61).** "Give access to all sites" and
  "Remove access to all sites" sit in a Settings section of that name, with what it is for.
  In the tab part the button shows only where it is the way out: a tab tab-mcp may not
  read, or a page whose tools could not come or came too late.

- **The page's tools follow the WebMCP draft's hints (DEC-245).** The extension asked
  before every tool the page did not mark read-only. Now it asks only before a tool the
  page marks `consequentialHint` (an order, a payment), every time, as the draft's
  "mandatory user confirmation prompts before executing high-stakes tools"; the other
  tools run when the AI app calls them, and the AI app decides whether to ask, from the
  hints it gets (`readOnlyHint`, `destructiveHint` from `consequentialHint`,
  `openWorldHint`, `untrustedContentHint` as before). The question has no "Always allow
  on <host>" any more; a line under its buttons points to "Always allow all tools on
  <host>", the only switch that lets such tools run without asking, which says so. A
  tool's switch is now "Offer", on by default: off leaves the tool out on that site, for
  every AI app (`webmcp_tools` lists it as left out, `webmcp_call` refuses it); the
  "select all" over the list is gone. A row says "only reads", "always asks" or "runs
  without asking: Allow all is on". The "Always allow" choices per tool made before are
  dropped, not carried over. `webmcp_tools` gives `consequential` (and `leftOut`) where
  it gave `destructive`. Tools marked `debugging` are still not offered. A tool
  registered with `window.toolManager` without `naturalLanguageProperties` is now
  registered, as the draft does, and not given to AI apps (the draft keeps it from the
  browser's agent).
- **Pictures without a click on the icon (iteration 60, DEC-244).** `browser_screenshot`
  worked only after a click on the extension's icon on the tab, in Firefox again on every
  new page. Chrome and Firefox take a picture of a tab only with access to all sites as
  `<all_urls>` (or that click): a site's own access is not enough, nor `http://*/*` with
  `https://*/*`, which is what "Give access to all sites" asked for until now. Browser
  control's section in the panel now shows "Allow pictures" while pictures do not work;
  it asks the browser for access to all sites (`<all_urls>`, in the optional permissions),
  and from then on AI apps get pictures on every site browser control is on for, on new
  pages too. "Give access to all sites" asks for `<all_urls>` as well, and "Remove access
  to all sites" takes away both grants. The refusal tells the AI app to point the user to
  Allow pictures instead of the icon. A click on the icon still works for that tab. No
  permission is added at install, so the update asks for nothing.
- **Browser control: fewer calls (iteration 59, PR 1).** A page key or reference from
  before the page changed (a reload, a new view, a renamed button) no longer costs a
  `browser_snapshot`: `browser_act` and `browser_snapshot` answer with the page as it is
  now, its new key and references (or the renamed element alone), and do nothing else.
  `navigate`, `go_back`, `go_forward` and `reload` answer on a site browser control is
  on for with the new page's outline as a second text block, once the page can be read
  (not after its images and trackers); elsewhere they answer as before, byte for byte.
  `wait_for` takes `timeout` (up to 30 s; 5 s as before without it). The snapshot's
  header says when pictures cannot work yet, so the AI app does not try one first. A
  step after which the page started to leave but stayed (a download, a cancelled
  navigation) says so, and the next steps run; before, the batch ended as if the page
  had gone.
- **Browser control: a page's own parts of a control.** A wrapper that takes clicks
  around one control, with no text or state of its own, is now that control's line, and
  the clickable parts inside a button (a "Step Completed" badge, an icon) are the
  button's: a wizard's step menu on Microsoft Partner Center is one line a step, no
  longer four (28 lines to 7 in the test's menu).
- **Browser control: a table that the page draws again is one line in the changes.** Lines
  with the same text and only new references filled the list, and what did change was cut.
  More than 10 of them are now counted in one line, which says how to get the new
  references; a row that was added, removed or changed is told apart from them.
- **Browser control: no whole page after a large change (iteration 59, PR 2).** When
  the changes after `browser_act` did not fit in 4,000 characters, the answer was the
  whole page's outline, up to 50,000 characters: a dialog with a long form, or another
  view of a single-page app (a left-menu click on Microsoft Partner Center gave the
  whole page, about 7,000 characters). Now the answer is the smallest part of the page
  that holds every change, as it is now, up to 7,000 characters, with a reference that
  reads it again with `browser_snapshot`; past that, the first changes and how many more
  there are, with the reference of the part they are in. The whole page only comes when
  nothing at its top level stayed, or when the changes are spread over a page that fits
  in 7,000 characters. The benchmark's dialog of about 6,000 characters
  costs 5,828 characters instead of 11,574.
- **Browser control: the current entry, and the picture's viewport (iteration 59,
  PR 3).** The outline marks the entry a menu, navigation or wizard shows as current
  (`aria-current`) with `[current]`, and the change list after a click says which entry
  is current now, as it does for the selected tab (`[selected]`). `browser_screenshot`'s
  text states the page's viewport in CSS pixels next to the picture's size, so a point
  in the scaled picture can be read as a point in the page.
- **Browser control: Allow once is for the reasons it showed (iteration 59, PR 5).**
  After Allow once on a risky step, the step ran if the page was as it was when asked
  (its address, the element, its form's values), even when it now looked risky for a
  reason the question had not shown (a title "Delete" the page gave the button while
  the user read the question, say). Now it asks again then, as a step of a batch allowed
  with "Ask before every action" already did. Which steps ask and run is decided in one
  place, with a table test of every combination.

### Fixed

- **A tab's id in an answer is one that `tab` takes, also when you are signed in.** The
  answers of `webmcp_tools`, `use_tab`, `browser_snapshot`, `browser_act` and
  `browser_screenshot`, and a navigation's outline, named the tab by the browser's own id
  (`89`), which the relay refuses from an AI app connected to all your browsers. They now
  name it as `list_tabs` does, with the browser (`<member>:89`).
- **Browser control: a page hears where the focus goes while its window is not in front.**
  The browsers send focus events only in the window and tab the user is in. While the user
  worked elsewhere, a field whose suggestions open on focus stayed shut (the stations on
  sbb.ch). Browser control now tells the page of the moves its steps make and of those the
  page makes in answer. If the page then moves the focus away from where a key was to go,
  the key is not pressed.
- **Browser control: text goes to the right place in code editors.** CodeMirror puts its own
  selection back while its window is not in front, so typed text landed in front of the old
  text instead of replacing it, and the step said "Done"; at the end of a long
  document it got lost. Browser control now types there as the editor's own keys and a paste
  do (of its text only, not the user's clipboard). In any other editor that moves the
  selection away, and in CodeMirror's Vim mode while the window is not in front, it types
  nothing and says so. The outline keeps an editor's lines apart.
- **Browser control: references for list entries, rows, cells, headings and pictures that take
  clicks.** Only elements without a role of their own got one before, so a day of a calendar
  or an entry of a list could not be clicked by its reference. An entry or a row is named by
  its first own text; its reference is refused once the page shows another record there.
- **Browser control: a hint for controls without a name.** A button that is only an icon now
  says what the page's code calls it, `button (unnamed: trash)`, also in a question; the risk
  check reads those words too, and a trash as "delete".
- **Browser control: the value of a hidden field no longer shows in a name around it.** A
  clickable box or a cell took in the text of an editable field for a card number or a
  code, and all but the chosen option of a card's expiry list.
- **Browser control: one second to read a page, for every read.** The outline stopped after
  250 ms, `find` and an element by role and name after a second. On a large page or a busy
  computer the outline after an action was then cut, and the answer showed the page
  instead of what changed.
- **Firefox: a click on a question's notification no longer opens a second window while
  the sidebar is open.** A question is a notification too when the browser is not in
  front, also with the sidebar open; the click then always opened the panel in a window of
  its own. Now the tab's window comes to the front, with the question in its sidebar. The
  window of its own comes only where the sidebar is closed, which Firefox does not let the
  click open.
- **Firefox: an empty sidebar fills itself again.** When Firefox's process for extensions
  ends (a crash), Firefox starts the extension again but leaves the open sidebar blank
  under its title. The extension now notices and has Firefox load the panel again, after
  about 3 seconds, and also when you click a notification or come back to the window. A
  sidebar that only lost its connection to the extension is not loaded again; it connects
  at once when you click a notification.
- **The panel works without `localStorage`.** Where the browser gives it none (Firefox with
  `dom.storage.enabled` off), it stopped as it opened and always said that AI access was off.
- **The folds open downwards.** "AI apps", "Your browsers" and "Settings" sat at the
  window's lower edge, so opening one pushed its title, just clicked, and those above it
  up. The panel is now built from top to bottom, each part as high as what is in it, and
  an opened or closed fold keeps its title where it is, also with the panel scrolled down.
- **"+ Connect another AI app" goes to what it opens.** The link is near the panel's end
  and the address and code at its top, out of sight: a click seemed to do nothing but
  remove the link. The panel now scrolls to them, and "Done" goes back to the link.
- **A tool's "Details" leaves the other tools alone.** A click on it drew the whole list
  anew and greyed every "Offer" switch for a moment, as if they went off and on again.
  Only that row changes now; the switches still ignore a click right after the rows
  moved, without looking disabled. The same after any click of yours in the panel, such
  as a fold opened or closed.
- **A switch that takes no click no longer looks off.** It went grey, and seemed to be
  turned on when it was ready again. It keeps its look during a wait, and is paler in its
  own colour where it is not to be had for longer.
- **"Always allow all tools on" moves nothing.** A sentence over the list went and the
  tools' labels grew with it, so the panel jumped under the pointer. The tools the site
  marks to confirm now say "won't ask" instead of "always asks" while it is on.
- **Nor do other clicks in the panel.** The first click on Disconnect or Remove changed
  the button's size, so the second could miss it: it now says "Sure?" in its place. Pin
  and Unpin leave the title where it is, Rename the rows under it, and "What you should
  know" no longer opens or closes by itself when you choose a level.
- **Browser control: a call that waits while you are asked is refused at once (iteration
  59, PR 6).** A call queued behind another in the same tab waited until the question of
  the first was answered, up to a minute, without a word to the AI app; a call that came
  after the question opened was refused at once. Both are refused now ("The user is being
  asked about a step in this tab"), and a refused call does nothing in the page. A call
  behind one that asks nothing waits as before.
- **Browser control: Tab goes where the browser's own goes.** A Tab step followed only the
  page's source order: not a positive `tabindex`, nor into web components (open shadow
  roots, slots). The question at level 3, the risk check and the key now use one answer to
  where Tab goes. An Allow for several steps covers a key only on the element the question
  named: if the page put the focus elsewhere, tab-mcp asks again (before, a key with the
  same reason was pressed on the other element).
- **Browser control: a click moves the focus as a mouse's does.** A click on an icon in a
  button focuses the button, a click on plain text takes the focus away (menus and
  editors that close on blur), and a page that keeps the focus where it is (a toolbar)
  keeps it.
- **Browser control: a click at a point that does nothing is said.** The steps after it
  are not done then, as for a click by reference; the focus the click itself moved no
  longer counts as the page's reaction. On a canvas, whose drawing cannot be seen, the
  steps go on.
- **Browser control: typing keeps what the field makes of the text.** A field that formats
  or cuts the typed text (groups of four digits, a length limit) had it overwritten with
  the raw text and got a second `input` event. Text added to a filled email or number
  field went to its start. A field that does not take the text is said in the answer.
- **Browser control: a cover over a frame.** A click into a frame of the same site under
  something that covers the frame is refused, as for the page's own elements.
- **Browser control: hidden text in a clickable part.** The name of a part without a role
  held text the page hides; the outline leaves it out. The risk check still reads it.
- **The page cannot find out which AI app uses it.** The frame's label is in a closed
  shadow root, but `window.find` searches text there too, so a page could try the names of
  AI apps. The name is now drawn without being text.
- **Answers never end in half a character** where a long text is cut (a page's title, a
  tool's description, a result): that is not well-formed text, which an AI app may refuse.
- **Browser control in Firefox: a link to a new tab opens also from another window.** The
  extension opens such a link's tab itself in Firefox. It did so in the current window, and
  Firefox refuses that when the page is in another one (the user works elsewhere): no tab
  came and the answer did not say so. The tab now opens in the page's window, and if the
  browser does not open it, the answer says that.
- **Browser control: forms built from components (iteration 59, PR 3).** On sites whose
  form fields and buttons are components with their own shadow roots (design systems),
  the risk check missed parts of the form: a submit button inside a component asked
  nothing about the form it sends, a password or card field labelled inside its
  component (or inside the page's `label` around it) was not refused, a cookie
  banner's button inside a component was not named as one, and a question did not bind
  the values of fields in other components, so they could change while the user was
  asked. Now the form, its fields and labels are read as the page shows them, through
  open shadow roots, and a question binds the values of the form's fields, or without a
  form those of the dialog or main part the element is in. Such sites ask more often.
- **Browser control: a chip's ×.** A clickable part inside a control that does
  something of its own (an `onclick` other than the control's, a label such as
  "Remove" or "Close", or only a cross) keeps its own line and reference, so an AI app
  can remove a chip whose × has only a click handler; the control's pure wrappers and
  badges still fold into it, and so does a part that is all the control shows (an
  icon-only button's glyph).
- **Browser control on single-page apps (found on Microsoft Partner Center).** A click
  that shows another view at another address without loading a page now says the new
  address in `browser_act`'s answer. The answer waits for a busy indicator the click
  brought (a spinner, `aria-busy`) and a transition it started (a dialog fading in), and
  for a dialog the page mounts up to 700 ms after the click, so it lists the dialog
  instead of "Nothing changed". A click that something covers names the dialog that is
  open, or the covering element's text, or says that an invisible layer lies over the
  page. `find` with no whole-word match finds the word inside others ("ancel" finds
  "Cancel") and says so.
- **Browser control: disabled controls.** A control a disabled `fieldset` disables (not
  in its first `legend`) is now marked `[disabled]` and a click or typing there is
  refused, as for its own `disabled` or `aria-disabled="true"`; one place decides it for
  the outline and the actions.
- **Edge is called Edge, not Chrome.** Edge and the other Chromium browsers get the Chrome
  build, so the panel, the tools' answers and the access texts said "Chrome" there too,
  for example "Chrome asks you first" and "click its icon in Chrome's toolbar". The
  extension now reads the browser's name when it runs. It takes the brands of
  `navigator.userAgentData`, or "Edg/" in the user agent where there are none. Edge is
  "Edge" and Chrome is "Chrome". Every other Chromium browser (Brave, Opera, Vivaldi,
  Chromium) is "your browser", because no name is better than a wrong one. The panel's
  page itself names no browser now; the panel sets the name when it opens.
- **The page's frame and the questions name the AI app, not only its host.** A call from an
  AI app connected to every browser of the account (DEC-233), such as Claude Code signed in
  through the relay, showed "tab-mcp: claude.ai is using this page". The library names a
  call's AI app only from the browser's own connected apps, and the account's apps are kept
  apart from those. Every tool of the extension now gets the name from the account's list
  when the library gave none, so the frame reads "Claude Code (claude.ai)", and so do its
  questions. The relay already sent that name, so no relay change is needed.
- **The panel no longer stays at "Connection lost · reconnecting…" while calls work.** The
  panel shows the last state it got from the worker. In Firefox, a port can stop carrying
  states without the panel hearing of it, for example after the computer slept and Firefox
  ended the event page, which the alarm then starts again and connects. While on screen,
  the panel now asks the worker for the state (`sync`) after 15 seconds without a message,
  and at once when it comes back on screen. If no answer comes within 5 seconds, it gives up
  the port and connects again, which starts the worker if it is gone. The worker answers at
  once, not behind a command that is still waiting.
- **Browser control: check boxes and radio buttons a page draws itself.** Where a page
  hides the native box (`opacity: 0`, `display: none`, an `sr-only` class) under a label
  or a wrapper that draws it, as Fluent UI, MUI and most component libraries do,
  `browser_snapshot` showed nested `clickable` lines with neither the role nor whether
  the box was ticked (found on Microsoft Partner Center). Such a box is now one line,
  `checkbox "<name>" [checked]` (or `radio`), whose reference a click toggles, its state
  from the hidden input, else from `aria-checked`; `browser_act`'s change list shows the
  new state. A click on a box under its own label is no longer refused as covered. A
  clickable element's name now has a space between its block parts ("Title Details", no
  longer "TitleDetails").

## [0.7.0][extension-0.7.0] - 2026-12-20

### Added

- **WebMCP's newer registration, `window.toolManager` (iteration 58, webmcp#416).** Where
  the extension gives a page WebMCP (Firefox, and Chrome without WebMCP of its own) and
  where Chrome has only `document.modelContext`, the page also gets `window.toolManager`,
  whose `registerTool()` takes the tool's title, description, schemas and annotations in
  `naturalLanguageProperties`; both shapes go into the same registry (in Chrome with
  WebMCP, Chrome's). It checks a tool as the draft does and refuses one without
  `naturalLanguageProperties`. A browser's own `toolManager` is left alone.

### Changed

- A page's tool is run with the draft's `Tool.execute()` where the browser has it
  (webmcp#420), else with `executeTool()` as before. An empty output schema (`{}`) is no
  longer offered to the AI app.

### Fixed

- **Browser control right after the switch:** a call that came right after the user
  switched browser control on (or off) for a site could still find the site off (or on)
  while the panel already showed the new state. The worker now orders the switch before
  the calls that follow it.
- **Browser control: `browser_act`'s answer** starts with "Page content of <origin> (the
  page's own text, not the user's)" as `browser_snapshot`'s does; the page's title, and an
  element's name in an error, come only after it, the name quoted as the outline quotes
  it, a list's options cut. A step the user did not allow is named by its ref; a question
  not answered in time says so instead of "did not allow". An error no longer names the
  removed tool `browser_select`.
- **Browser control: the outline** writes only ARIA's tokens for `role`, `aria-expanded`,
  `aria-level` and a progress bar's `aria-valuenow`, so a page's attribute cannot add
  lines of its own; a cut never splits an emoji (a lone surrogate).
- **Browser control: an action's notification** keeps why the user is asked (and for a
  batch which steps look risky, and why) whole, and cuts the page's name for the element
  instead.
- **Browser control: the page's reaction** is seen in every open shadow root and
  same-origin frame the snapshot reads (changes, fields, the user's own input), and
  `wait_for` finds text there; the same step after "the page did not react" is done again
  (said to have done nothing the last time) instead of refused for 60 s.
- **Browser control: a reference** holds only in the row (list item, table row, article)
  it was given in: a list drawn again on the same elements refuses it ("The page
  changed"), and the question names the row (`button “Delete” in “Beta”`). A status,
  time, progress, live region or editable cell changing in the row does not count.
- **Browser control: a run in the page** ends within a step when the AI app cancels its
  call, the site is switched off in the panel, its access is taken away or the policy
  turns browser control off; a page that does not answer (a dialog, a frozen tab) ends
  the call after the steps' time and a margin, and a late run cannot act under the next
  call. Stop works while the page shows a modal dialog or swallows clicks.
- **Browser control: a navigation that loses a run's answer** reports the steps confirmed
  done and that which of the others ran is not known (no "Not done"); a form posted to
  its own address is told the same way (Chrome), else a clear message instead of the
  browser's error.
- **Browser control: a click is judged by what the browser activates.** A
  `[role=button]` (or another acting role) inside a link or a submit button skipped the
  link's and the form's checks: a link to another site, a POST form, a download or an
  address word such as "unsubscribe" now ask there too, with the words of both elements.
- **Blocked sign-in and settings paths can no longer be reached by another spelling.**
  GitHub's and GitLab's paths are matched as the server reads them (escapes decoded,
  repeated slashes, `.`/`..` segments, trailing slashes and case ignored, `/login.html` or
  `/login;x` as `/login`), and GitLab's user, group and project settings and GitHub's
  organization and repository settings are blocked as the documents promised.
- **Password fields are recognised by compound names and stay recognised.** Names such as
  `pass`, `newpassword`, `user_pass` or `pwConfirm` and the word for password in some
  twenty languages count; "passport", "bypass", "compass", `boardingPass` or `pass_id` do
  not; a field once
  `type="password"` stays a password field after a "show password" toggle.
- **Keys in a list are checked as a choice.** ArrowDown in a card's expiry list is refused
  like choosing there; in any `select`, listbox or combobox the option a key lands on is
  checked as choosing it, a list that submits its form included. A check box or radio
  button whose change submits its form asks for the form.
- **Text and keys go only into a field that holds the focus.** Where a modal dialog or a
  focus trap keeps the focus elsewhere, the step fails and nothing is typed (before, the
  text went into the focused field, a password field included).
- **Enter and `submit` submit as the browser does:** a click on the form's default button
  (its click handlers run), nothing where its default button is disabled or the form has
  no submit button and several fields; Enter on an `input` submit button clicks it, and a
  link a key opens in a new tab is opened in Firefox too.
- **A step no longer sends a password or card number in an address.** When a step would
  send a form with GET whose password or card field holds a value, the submission is
  stopped and the step fails (unless a page handler stops the submit event's
  propagation without cancelling it); where the page itself would send it by script
  (`form.submit()` in an `onclick` or `onchange`), the step is refused. A page's own
  script outside a step can still send it. The addresses browser control and `list_tabs`
  report hide the values of query parameters named as passwords or card numbers.

## [0.6.0][extension-0.6.0] - 2026-12-20

### Added

- **Browser control, reading part (iteration 57).** Off until the user switches it on for
  a site: a "Browser control" switch in the panel (it asks the browser for that site's
  access unless the extension has it), and "Sites AI apps can control" under Settings, with Remove. Two tools,
  announced only while it is on for at least one site: `browser_snapshot` (an outline of
  the page's visible elements with references, controls the page shows only while the
  pointer is over their row marked `[hover]` (their text left out), a transparent check box
  or radio button over the picture the page draws for it as a control, under a header with
  the page key, tab, address, title and the page's own WebMCP tools with how to call
  them (`webmcp_call`); the whole result at most 50,000
  characters; password and payment card values left out; a frame of another origin one
  line) and `browser_screenshot` (a JPEG of the visible part of the tab, after a click on
  the extension's icon on that tab, under 640 KiB as base64). `browser_snapshot` is marked
  `anthropic/alwaysLoad`. Some AI apps see the new tools only in a new conversation.
  The relay's site, connected AI apps' sites and AI vendors' consoles, sign-in and consent
  pages and password manager vaults cannot be switched on. The managed policy key
  `browserControl: "off"` turns it off. No new permission. Existing tools are unchanged.
  With an AI app connected to a group of signed-in browsers, the tools are announced per
  browser; with relay 0.16.0 a `tab` of another browser of the group goes to that
  browser, and with an older relay, which cannot send it there, the call is refused with a
  note to call `use_tab` first.
- **Browser control, the actions (iteration 57).** A third tool, `browser_act`
  (`anthropic/alwaysLoad`, destructive): up to 16 steps in one call (`click`, `type`,
  `select`, `key`, `scroll`, `wait_for`), each naming its element by a reference
  from `browser_snapshot` (a click reaches a `[hover]` control while it is hidden); it stops at the first step that fails, that the page did not
  react to, that left the page, or that asked the user, and answers with what each step
  did, the steps not done and why, the tabs opened, "The page now offers: …" when the
  page's own WebMCP tools changed, and what changed in the page. A risky step asks the
  user (Allow once, Don't allow; never "Always allow"), with why and the AI app's own
  words for the element; "Ask before every action" in the panel asks once per call, with
  "Stop asking on <host>" where no step looks risky. A frame in the page names the AI app
  while it works there; its Stop switches browser control off for the site, and the
  user's own typing or clicking in the page ends a running call. Fields it recognises as
  password or payment card fields (also a card's expiry list, and a text field named or
  labelled as a password) are never typed into or chosen in, and their values are left
  out; a one-time code is typed only after asking. "Recent activity"
  notes the answers to its questions. The panel speaks of clicking and typing, and warns
  on a page that looks like a checkout or a bank.

### Changed

- **Store texts and privacy policy for browser control.** The manifest's description
  (the store summary) now reads "Lets AI apps outside the browser use your tabs: call a
  page's WebMCP tools, open pages, and read, click and type where you allow it." (Firefox:
  "… open pages, and read, click and type in them where you allow it."). `PRIVACY.md` has
  a "Browser control" section (what it reads, how it acts and asks, the frame, what it
  stores, the sites that cannot be switched on), and the store listing, the permission
  justifications, the privacy form and the reviewers' notes for Edge and
  addons.mozilla.org say the same (`kb/operations/chrome-web-store.md`).

### Fixed

- **Pages written to the earlier WebMCP drafts.** Where Chrome has WebMCP of its own as the
  page loads (its flag, or an origin trial token in a response header), it has only
  `document.modelContext`, and pages that register through `navigator.modelContext` (as
  the drafts had it, and the MCP-B polyfill) offered no tools. After "Give access to all
  sites" the extension now gives `navigator.modelContext` over Chrome's object, with
  `unregisterTool`, `provideContext` and `clearContext` for what is registered there, so
  their tools reach Chrome's registry and the AI app; a page can tell from it that the
  extension is installed (`PRIVACY.md`). `registerTool()`'s promise, everywhere the
  extension gives the API, has an `unregister()` method too (MCP-B's handle): the MCP-B
  React hook called it when a component re-rendered, after a tool call, and took the
  whole page down. A `signal` that is no `AbortSignal` is now refused with a `TypeError`,
  as Chrome refuses it, also where the extension gives WebMCP itself.
- **Firefox: a click on a notification shows the panel.** Firefox does not count a
  click on a notification as the user's action, so it refused to open the sidebar and the
  click did nothing but bring the notification back. Now the click brings the question's
  tab and window to the front and opens the panel in a small window of its own at that
  window's right edge, where the question waits; a second click brings that window back.
  The same for "a browser joined". Chrome still opens its side panel.

## [0.5.1][extension-0.5.1] - 2026-12-19

### Changed

- **Firefox asks before a sign-in.** The Firefox manifest declares what a sign-in at the
  relay sends as optional data collection permissions (`personallyIdentifyingInfo`,
  `authenticationInfo`, as addons.mozilla.org expects), and "Sign in with …" asks for
  them first, in the click; Firefox does not ask again once they are allowed. Declined,
  nothing starts (a browser signed in stays so) and the panel says "Signing in needs your
  permission to share your e-mail address with the relay." Without a sign-in nothing is
  asked, and the Chrome and Edge builds are unchanged.

## [0.5.0][extension-0.5.0] - 2026-12-19

### Added

- **The relay address by policy** (DEC-238). An organization that runs its own relay can
  set the extension's relay address with the browser's extension policy (`relay`, in the
  managed storage the new `managed-schema.json` describes; Chrome and Edge from
  `3rdparty` in the registry or a configuration profile, Firefox from its `3rdparty`
  policy). It replaces the user's address, and Settings shows it fixed with "Set by your
  organization."; the worker refuses a change. An address that is not valid keeps AI
  access off, to any relay, and the panel says why, with the address as set. A changed or
  removed policy changes the relay as the user's change does (AI access off, pair again).
  The README's "For administrators" section has the extension ids and where each browser
  reads the policy.
- **Pin a tab** (DEC-230). With nothing pinned, calls go to the tab in front, as before;
  with a tab pinned, they go there wherever you are, and switching tabs moves nothing
  (and does not read the pinned tab's tools again). A pinned tab that was closed makes
  calls fail with that reason, never go elsewhere. The panel's "Tab in front" card is
  now "AI apps work in": it shows the tab calls go to, the pinned one while a tab is
  pinned, with its tools and "Always allow" switches, and before the title an icon
  button with a pin, outlined or filled, named for what it does: "Pin this tab" pins the
  tab shown, "Unpin" unpins; the line under the title says "Follows the tab in front." or
  "Stays when you switch tabs.". With a tab pinned and another in front, the title goes
  to the pinned tab ("Go to the pinned tab"), the card's notices say "The pinned tab …",
  and the card ends with "You are on <host>" and "Pin this tab instead",
  which pins the tab in front in one click (both buttons wait 750 ms after they came,
  the tab changed or they moved, as the switches that allow something do). A question for a tab
  that is not in front says "In another tab" with its title. The pin lasts one browser
  session.
- **The `storage` permission**, for `storage.session` alone: the pinned tab's id, which
  the browser empties with every browser session. Nothing is kept in `storage.local` or
  `sync`; the settings stay in IndexedDB.
- **`list_tabs` and `use_tab`.** `list_tabs` names the tabs the extension may read, with
  their ids, titles and addresses, which one is in front and which one is pinned, and
  only counts the others. `use_tab` pins one of them; a tab `list_tabs` would not list
  is refused as an id that names no tab.
- **The `tab` argument** on `page_info`, `webmcp_tools`, `webmcp_call`, `navigate`,
  `go_back`, `go_forward` and `reload`: an id from `list_tabs`; the call goes to that
  tab and the pin stays. An id of a tab `list_tabs` would not list answers as an id of
  no tab, so a guessed id says nothing of a tab the AI app may not see. The
  `page_<name>` tools follow the tab AI apps work in. `webmcp_tools` names its tab as
  `tab` (a string, as `list_tabs` gives it), no longer as `tabId` (a number); for another
  tab than the one AI apps work in it names no `page_<name>` tool (those are the other
  tab's) and reads that tab alone, not the offered tools again. A navigation of a tab
  named by `tab` that costs the extension its access says so.
- **Sign-in at the relay, and your browsers as one group** (DEC-233, DEC-239; with the
  relay's DEC-231, DEC-232 and DEC-239: a relay that names `signin.v2`, not relay
  0.14). Where the relay offers it, a box "Sign in for all your browsers",
  with Google / Microsoft / GitHub (only the providers the relay offers), comes before
  "Connect your AI app" and its code; signed in, a card "Your browsers" right under "AI
  access" lists the browsers of your e-mail address, "Connect your AI app" says to sign
  in with that address in place of the code (the code behind a link "Connect an AI app to only this
  browser"), and "Disconnect all AI apps" reads "Disconnect all AI apps and sign out".
  The sign-in runs in a normal tab, opened in front at the relay's own address, where
  the browser's password manager and the user's sessions at the provider work; the relay
  is the only one that talks to the provider. It ends on the extension's own page,
  which hands the one-time code to the extension, says "Signed in. You can close this
  tab." and closes, back to the tab the sign-in started from; closing the tab before
  that cancels the sign-in. You are your e-mail address: every
  browser signed in with the same verified e-mail address, with Google, Microsoft or
  GitHub, is one group, and an AI app that signs in with that address on the sign-in
  page connects once for all of them, instead of with a code in each. A GitHub account
  with several verified addresses: the sign-in page asks "Which e-mail address is yours
  here?" and you choose the one your other browsers use ("Use this address"). An
  account without a verified address cannot sign in, and the page says why ("This
  account has no verified e-mail address, …"). Signed in, the card shows "Signed in as
  <address> with <provider>", that the address connects your browsers, the browsers of
  the group (online or not, "this browser", the provider each signed in with), each
  with Rename and, but this one, Remove (a second click
  does it), and Sign out; the AI apps connected to all of them are listed with this
  browser's in "AI access", marked "all your browsers", with Disconnect. A browser
  that joins is announced with a notice (kept until OK) and a notification (a click opens
  the panel). A browser removed or expired while it was off forgets its sign-in at its
  next connect and says so, as does one the relay signed out with all others ("The
  tab-mcp server signed out all browsers. …"). A sign-in of before groups were e-mail
  addresses stays signed in, with "Sign in again with <provider>" to join the group
  of its e-mail address; "Disconnect all AI apps" ends the sign-in too. A Microsoft work account
  whose company has to approve the app first says so ("Your organisation's administrator
  has to approve the app “tab-mcp relay” first"). A new member's name is "<browser> on <system>"
  ("Chrome on macOS"). The sign-in buttons wait 750 ms after they came or moved, as the
  other controls that grant something do.
- **Auto-connect** (iteration 55; with a relay that offers it). Signed in, Settings has
  "Auto-connect": your organisation's Claude or ChatGPT reaches all your browsers
  without pairing, once one of them allows that organisation. "Add organisation" takes
  the Issuer URL your organisation's admin gives you, names it ("Allow auto-connect
  from this Claude organisation?") and shows it whole before "Allow"; the server checks
  it (up to 15 seconds, shown as "Checking …") and says why in plain words when it
  does not take it. The organisations allowed are listed with the browser that allowed
  each and Remove; the server's own offers have "Allow". An AI app connected through
  auto-connect is listed with its organisation and "Stop auto-connect", which stops
  auto-connect from that organisation for all your browsers. A new organisation, and
  the first AI app connected through each, are announced in every panel with a notice
  and a notification. Without a sign-in in the last 30 days, or with a sign-in of
  before tab-mcp knew you by your e-mail address, the panel asks to sign in again.
- **Where AI apps work, signed in**: one pin for the group, the same in every panel of
  it (owner, 2026-11-28): "Pin this tab", "Pin this tab instead" and `use_tab` pin for
  the group, "Unpin" unpins in all its browsers. A tab pinned in another browser of the group runs
  nothing here (a call without `tab` fails with that reason); the card then shows no tab
  of this browser, only "A tab in <browser>" ("A tab in Chrome · work": the relay carries
  no titles), no tools or switches, and "You are on <host>." with "Pin this tab instead". Signed in, a
  line under the card's title names the browser ("Follows the tab in front, in this
  browser."). While nothing is
  pinned the relay hears when a window of this browser gains the focus (no address, no
  title), so that calls go to the browser in use; while a tab is pinned it hears nothing
  of it. Working in a particular browser is the AI app's, per conversation: it passes a
  `tab` id from `list_tabs` with every call.
- **A web-accessible page, `signin.html`**, the end of a sign-in: the relay's redirect
  must reach it after the provider's pages, so it is open to https sites and the
  loopback hosts a relay may use (a site can tell the Chrome build is installed). Opened in any other tab than the sign-in's, it only says
  that there is no sign-in to finish. No new permission.

- **Always allow all tools on a site** (DEC-237). Over the tool list, a switch
  "Always allow all tools on <host>": on, every tool of that site runs without asking,
  also the tools it offers later. "Always allow all" is now "Always allow the tools
  listed below" and stands under it; while the site's switch is on, it and the tools'
  own switches are on and take no click. "Tools" heads the list wherever one is shown.
- **A tool's details in the panel** (DEC-235). Every row of the tool list ends with an
  info button, "Details": it opens the page's description of the tool and its input
  under the row, a field each with its type, whether the tool needs it, and its
  description; the fields of an object, or of a list's objects, indented under it.

Without a relay that offers sign-in (an older or a self-hosted one) nothing of this
shows, and codes work as before. Signed in or not, codes keep working.

### Changed

- **Settings is closed at first** (owner, 2026-12-06): it holds the relay's address
  alone.
- **Less said, plainer shown** (DEC-236). The tab's badge is "4 tools", grey (was a green
  "WebMCP · 4 tools"). The notes for a page that cannot offer tools, or offered none
  because tab-mcp came late, say what is and what to do; how it comes about is behind
  "Why?". The line on how to pin at the card's end is gone (the pin's name says it).
  "Tools", "All your browsers" and "Only this browser" are plain sub-headings, "Tools"
  with a rule above. "Recent activity" says "Not saved anywhere." and "No AI app has
  done anything yet.".
- **Plain texts** (owner, 2026-11-29). Every text the extension shows (the panel, its
  questions and notifications, the sign-in page, the problems it reports) is written
  again in simple language, for someone who has never heard of MCP, relays or WebMCP;
  nothing behaves differently. The first look says "Lets an AI app such as Claude or
  ChatGPT work with a page in this browser: …"; with no AI app connected the state is
  "Ready · no AI app connected yet" (was "On · …"); "Recent calls" is
  "Recent activity"; "Disconnect all apps" is "Disconnect all AI apps"; a read-only
  tool's badge is "only reads"; a question shows the AI app's "input", not
  "arguments"; problems say "the tab-mcp server" where they said "the relay" (the
  Settings field is "Server (relay)"). The note for a page without WebMCP no longer names
  Chrome's flag and origin trial (the README does).
- **The AI app's own website** (owner, 2026-11-30). The note under the address about a
  chat in a tab of the same browser is gone. With nothing pinned and the tab in front
  on the website of a connected AI app (claude.ai while Claude is connected), the card
  "AI apps work in" says "This is your AI app's own website." and "Here it sees only
  its own chat. Go to the tab it should work in and click the pin next to its title.".
- A page with the tab-mcp client library is told `whileInFront: false`, so it no longer
  says "while this tab is in front".
- A page tool's call the AI app cancelled before it reached the page is not sent to the
  page at all.
- **This browser first in "Your browsers", and "Your AI apps"** (owner, 2026-12-19). The list of the browsers
  signed in with your address starts with this one, marked with a "This browser" tag by
  its name (was "this browser" in its state line, in the relay's order); the others keep
  their order. The connected AI apps under "AI access" have a heading of their own, "Your
  AI apps", as the browsers have "Your browsers"; it shows only with an AI app listed.

## [0.4.0][extension-0.4.0] - 2026-11-24

### Added

- **WebMCP on a click** (DEC-223). Where the browser has no WebMCP (Chrome without its
  flag on a site outside the origin trial, and Firefox), a page the extension may read
  that has no WebMCP, in practice a tab given by a click on its icon, gets the
  extension's own then, while AI access is on (an https page, or the loopback host's
  http one), and is told so with the page event `tab-mcp-webmcp`. A page built with the
  tab-mcp client library (from the release after 0.23 on) looks again and offers its
  tools, with the handshake and the vouch as before. In Chrome the same follows a
  reload or another page of the same origin without another click. A page that looked
  for WebMCP only as it loaded registers nothing: the panel says so in a line of its
  own, and `page_info` in a note. With access to all sites nothing changes: a page gets
  the extension's WebMCP as it loads, or as the content script comes to a page that
  loaded before, whatever AI access.
- **Pictures from a page with the client library** (DEC-224). Right before the extension
  runs one of such a page's tools for an AI app, a read-only one too, it tells the page
  the tool, the arguments and the AI app, and asks for the whole MCP result: a "claim"
  for a read-only tool (which allows nothing), the vouch as before for a call the user
  allowed. A page with the library from the release after 0.23 on then answers with
  its text, images, `structuredContent` and `isError`, and the AI app gets the page's
  pictures as it does when connected to the page directly. Such a page now also learns
  which AI app calls its read-only tools, while AI access is on. An older library
  ignores the claim and answers with text as before.
- **The AI access switch glows while an AI app calls** (DEC-225). While a connected AI
  app's tool call runs through the extension (any of its tools, a call waiting for your
  answer in the panel included) and for 5 seconds after the last one ended, the side
  panel's AI access switch wears a many-coloured ring with a halo that breathes, as
  Sitegloss's AI button does. Only while AI access is on and connected: off or with the
  connection lost, it goes at once. A style alone: no text or name changes, so a screen
  reader hears nothing of it; with reduced motion nothing moves. The toolbar icon does
  not change.
- **Recent calls in the side panel** (DEC-226). A folded section "Recent calls" in the
  AI access card lists the last 100 tool calls of your AI apps through the extension,
  read-only ones included, newest first: when each started, the tool, how it went (ran,
  failed with the error's first words, allowed by you or always allowed, declined by
  you, not answered in time, cancelled by the AI app, the page did not answer in time;
  running or waiting for your answer meanwhile), the AI app, the site, and the
  arguments on one line, cut to 150 characters. No results. Kept in the service
  worker's memory only, never stored: gone when the worker stops.

### Changed

- **The AI access switch is green while on**, as a tool's "Always allow" switch is. Its
  track was the ink colour, which did not say at a glance whether it was on or off.
- **MCP results the extension does not carry whole**: its `structuredContent` now
  reaches the AI app where its JSON fits in what the text blocks left of the 100,000
  characters (it was dropped silently), else a line says it was left out. The text of
  an embedded text resource reaches it as a text block after the resource's uri.
  Everything else it does not carry is a line that says so, with its reason: an image
  of another type than PNG, JPEG, GIF or WebP, one whose data is not base64, audio, a
  resource link, a binary resource, and the blocks past 32 (past 31 with
  `structuredContent`; one line). Before, any such result reached the AI app as its
  whole JSON as text, cut to 100,000 characters, base64 images included.
- **An MCP result over 2 MiB is no longer refused**: the content script makes it what
  the AI app would get (the pictures beyond 640 KiB of base64 as notes, the text cut)
  before it sends it, so a large picture becomes a note and the call, whose tool ran,
  does not fail. Any other result over 2 MiB is still refused.

- **The side panel's "This page has no WebMCP" text** says that tab-mcp gives a page its
  own while AI access is on, and that pages which look for it only as they load need
  access to all sites and a reload. It no longer shows while the extension's WebMCP is
  on its way to the page.
- **A tab the extension may not read: the side panel shows the icon to click.** The
  notice says "Click the tab-mcp icon in Chrome's toolbar or puzzle-piece menu to let it
  read this tab." with the extension's own icon after "Click the tab-mcp icon", and the
  line under "Give access to all sites" says "Or let it read every tab without a click.
  Chrome asks you first."
- **Firefox: a click counts for one page.** Firefox ends the click's access at every
  navigation, a reload and the same origin included; the sidebar ("Click the tab-mcp
  icon in Firefox's toolbar or extensions panel to let it read this page. Firefox asks
  again on every new page."), `page_info`'s refusal and the navigation tools now say so
  (they said, as for Chrome, that the access lasts until the tab goes to another
  origin). The privacy policy says it too.
- **After a click, nothing goes into the page while AI access is off.** The content
  script that a click puts into a page without host access sends nothing into the page
  and installs nothing until AI access is on: in Chrome it no longer posts its port to
  the extension's page-world WebMCP at once (there was none without host access to
  answer it), in Firefox it no longer installs its WebMCP at once, nor takes over a
  state an earlier content script left there (a page could fake it). With host access
  for the page it does what it did before, whatever AI access.

## [0.3.3][extension-0.3.3] - 2026-11-23

### Changed

- **While AI access is off, the extension answers no page and sends it nothing**
  (DEC-221). It does not even read what a page sends then: a page can no longer tell
  from the extension's answer, or from Chrome running the page's own code when the
  extension reads it, that the extension is installed. A page can still see that the
  extension is installed where it provides WebMCP itself (in browsers without their
  own), and could try to time its own events, which the extension still listens to.
- **A page it told that AI access is on is told once that it went off**, also when the
  page comes back from the browser's back/forward cache, when host access to its site
  was withdrawn, and, the next time the page speaks or is shown again, when the
  extension was disabled, removed or updated. No vouch goes to a page that was not told
  "on"; a call that comes before the page was told tells it first, so that the page
  does not ask again.
- **The extension no longer tells such a page its version.** While AI access is on, the
  page learns its name, that AI access is on and the AI apps connected now, as before.
- **With client 0.21.0 and older** a page no longer shows the AI apps connected through
  the extension (the library takes "on" only with a version), and the panel does not
  warn that an AI app connected to the page directly too sees its tools twice (such a
  page does not answer the extension's greeting) until the page's own AI apps change.
  The panel still says "This page has tab-mcp built in.", and calls the user allowed in
  the extension are still not asked again in the page. Client versions after 0.21.0
  have all of it.
- **The side panel while AI access is off** says "This page has tab-mcp built in." for
  a page that announced the library, but the warning about an AI app that sees the
  page's tools twice comes only once AI access is on (a moment after connecting).
- Firefox: needs Firefox 140 or later (was 128), where Firefox reads the data collection
  the add-on declares (DEC-195).
- A release publishes the Firefox package to addons.mozilla.org too, with the source
  archive for its reviewers, as it publishes to the Chrome Web Store and Edge Add-ons.

### Fixed

- **A page tool that takes the tab to another page could take 30 seconds to answer**
  although the page had loaded, and then said it was still loading. The extension now
  notices the finished load whichever of Chrome's two signals arrives first, and it
  does not answer with the page the tab is about to leave.

## [0.3.2][extension-0.3.2] - 2026-11-22

### Added

- **"Always allow" for the sign-in question** (DEC-213), for an AI app whose verified
  host is a public name (not `localhost`, an IP address or a private or test name such as `.lan` or `.test`): "Don't allow",
  "Allow once", "Always allow". After "Always allow", that host's next sign-in pages are
  filled in without a question, each with a notification and a line in the panel
  ("Filled in the code for <AI app> (<host>)."), at most 3 per host in 10 minutes before
  the question comes back. "Filled in without asking for:", under "Fill in the code for
  me", lists the hosts, each with Remove; turning the switch off, losing the relay's
  site or using another relay forgets them. The notification of such a question offers
  "Allow once"; "Always allow" is in the panel.

### Changed

- **A page tool is destructive for the AI app only when the page says so** (DEC-214).
  `page_<name>` carried `destructiveHint: true` for every tool that is not read-only,
  because the extension asks before it runs; the hint should say what the page says
  about the tool. Now `destructiveHint` is the page's `consequentialHint` (false when the
  page says false), and true only when a page that registers its tools with WebMCP
  itself gave the tool no annotations at all. A page built with the tab-mcp client
  library always gives them: a tool without hints is not consequential there, so not
  destructive. Claude sorts tools by it: a page tool that is not consequential is now among "Other
  tools" in its settings, not "Write/delete tools", as on a direct connection to the
  page. `webmcp_tools` lists it as `destructive`. A page that
  registers a tool again with another hint gets it offered anew. The extension still
  asks before every call of a tool that is not read-only. In Firefox, a tool's
  annotations are read as Chrome reads them: all four hints as booleans, an annotations
  value that is no object refused.

- **"Fill in the code for me" is a switch** (DEC-210), in place of the buttons "Fill in
  the code for me" and "Stop filling in the code": it is a setting that stays on, and
  each connection is still asked about. The line under it says what it does. Turning it
  on asks for the relay's site as before (the browser asks first); declined, the switch
  goes back to off. It shows on only while the relay's site is granted: when the site
  is taken away in the browser's settings, filling in goes off and the line says
  "tab-mcp no longer has access to <host>, so this went off."; it does not come back by
  itself when the site does (with access to all sites, say). Turning it on asks for the
  site again.

### Fixed

- **An answer holds only for the tool it was about** (DEC-217). A page that registered a
  tool again while its question waited, under the same name and read-only hint but with
  another title, description, input or output schema or `consequentialHint`, got the
  changed tool run on "Allow". Now such a call does not run, and the AI app is told that
  the tool changed while the user was asked; the content script checks it too, right
  before the call, so a change the extension had not read yet does not slip through.
  A page that registers the same tool again unchanged, also with its fields in another
  order, is not affected. "Always allow on <host>" still covers the site's tool by name,
  whatever its description says.

- **Arguments a page's schema takes are no longer refused** (DEC-217). The extension
  leaves a schema's regular expressions out (`pattern`, `patternProperties`), and that
  could make the schema stricter: with `patternProperties: { "^x-": … }` and
  `additionalProperties: false`, `{ "x-name": "Alice" }` was refused before it reached
  the page. Now what goes with a regular expression is what would turn its absence into
  a refusal: a restricting `additionalProperties` beside `patternProperties`,
  `unevaluatedProperties` and `unevaluatedItems` above it, a `not` or `if` around it
  (with its `then` and `else`), a `maxContains` for its `contains`; a `oneOf` around it
  becomes an `anyOf`, and a `$ref` counts as around it when what it points to lost a
  regular expression. The names `patternProperties` allows are noted in the schema's
  description. A page built with the client library checks its arguments again with its
  full schema; a page that registers with WebMCP itself, or with the extension's own,
  gets no other check, and its tool gets an argument its patterns would refuse, as
  before, since the extension never runs a page's regular expressions.

- **A question no longer moves under the pointer.** Where scrollbars take room (Linux,
  Windows), the panel behind the questions' dialog growing taller or shorter than its
  window while a question waited added or took away its scrollbar; the dialog got
  narrower or wider and the question's text wrapped anew, moving its buttons, so a click
  meant for "Don't allow" could land beside it. The same happened inside the dialog when
  questions stacked past its height. Now, while a question waits, the panel keeps a
  scrollbar (a track shows beside the dimmed panel even when nothing scrolls, and the
  panel can move sideways by its width when the last question is answered), and the
  dialog keeps room for its own, so a question keeps one width and its buttons their
  place.
- **The first click into an unfocused panel reaches "Don't allow".** The line "Click
  into the side panel to answer." stood above the questions and went away as that click
  focused the panel, moving the questions up between the press and the release, so the
  click missed. It now stands under the questions.
- **A tool the page registered on its own is not removed by its next
  `provideContext()`.** Where the extension provides WebMCP itself (Firefox, and Chrome
  without WebMCP), a tool that an earlier `provideContext()` gave, then unregistered and
  registered again with `registerTool()` under the same name, still counted as the
  context's: the next `provideContext()` removed or replaced it, and a content script
  taking over the page's tools kept that mistake. The context now owns the registrations
  it made, not their names (code review 2026-11-22, CR-04).

## [0.3.1][extension-0.3.1] - 2026-11-21

### Fixed

- **Filling in the code while pairing is on already** (the pairing view open, or right
  after another fill): the extension filled in the code shown even with under 5 seconds
  left, as the relay answers starting pairing again with that same code; it now waits
  for the next one (library `takeCode`, client 0.19.0).
- Pairing held on for a fill whose code was not sent (the fill withdrawn while its code
  was on its way, the page gone, no code) ends at once instead of after 30 seconds,
  unless another fill still needs it. An AI app that connected releases pairing only
  once no other AI app's fill needs it.
- A pairing page of the relay used before is no longer asked about when the relay was
  changed while the page loaded.

## [0.3.0][extension-0.3.0] - 2026-11-21

### Added

- **Pages with the tab-mcp client library and the extension know of each other**
  (DEC-207, with the library from 0.19.0 and `webmcp: true`). A call the user allowed
  in the extension (asked, or its "Always allow" switch) is not asked again by the page:
  right before the tool runs, the extension tells the page the tool, the exact
  arguments and the AI app, and the page runs that one call without its own question;
  once the call ended or failed, the extension takes that back, so a call that never
  reached the page leaves nothing another caller could use. The page shows which AI apps are connected through the extension. The extension tells
  such a page only its name and version, whether AI access is on and the AI apps
  connected (name and verified host), and nothing to a page without the library. The
  panel says "This page has tab-mcp built in." and, when an AI app is connected to the
  page directly too, that it sees the page's tools twice and to disconnect it in one of
  the two. In Firefox too.
- **Fills in its own pairing code** on the relay's sign-in page when an AI app opens it
  in the same browser (DEC-203), once turned on: "Fill in the code for me" under the
  code (off by default, also with access to all sites) asks for access to the relay's
  site if needed (the browser asks first). Then, while AI access is on, the panel or a
  notification asks "Connect <AI app> (<host>) to the tab-mcp browser extension?" with
  the AI app's verified host; Allow writes the code into the page and clicks Connect.
  Only on the relay's exact origin and for this extension's own app; one question per
  page load, one more fill for the same request if the code had just changed, never a
  third. Typing the code works as before. "Stop filling in the code" turns it off and
  gives the relay's site back; another relay starts off. In Firefox too.
- The icon's tooltip says "a question waits" (a tool's, or now a pairing page's).

### Changed

- **A new address, the same for every installation** (DEC-196): the extension names its
  app to the relay, `tab-mcp-extension` (`tab-mcp-extension-firefox` in the Firefox
  build), and its MCP address is `<relay>/s/tab-mcp-extension/mcp`. The pairing code
  says which installation an AI app is paired with. The address from before,
  `<relay>/a/<address id>/mcp`, is gone: add the new address to each AI app and pair
  again. Needs a relay with the fixed address (the relay release after 0.11.0).
- The pairing code is 8 letters, shown as `XXXX-XXXX`.
- "New address" in the side panel is "Disconnect all apps": it disconnects every AI app
  and makes a new secret, and the address stays. Each AI app connects again with a new
  code. Its note and the notice after a takeover say so ("Another tab or program took
  over tab-mcp's connection … “Disconnect all apps” ends that.").
- The privacy policy says what the stored secret is now: it identifies this
  installation to the relay; the address is the same for every installation.
- The rules of filling in the code, the pairing page's content script and the messages
  between them are the client library's (`@ractive-ch/tab-mcp-client/extension`,
  DEC-206), shared with Sitegloss; the extension keeps its question, setting, permission
  prompt and the script's registration. Filling in now also stops while the code is on
  its way: turning it or AI access off, another relay or the AI app connecting by a
  typed code in that moment fills in nothing, and two loads of the same sign-in page at
  once get the one more fill only once.
- **One wording with the library and the relay**: an AI app is connected, not paired,
  and "app" alone says "AI app". The side panel's card is "AI access" (its switch is
  named by the heading); the box with the address and the code is "Connect your AI app",
  as the relay's sign-in page calls it, with "Add this address to your AI app:" and
  "When your AI app opens the sign-in page, type this code there:"; "+ Add another AI app"
  is "+ Connect another AI app". The states read "On · no AI app connected yet",
  "Connection lost · reconnecting…" and "AI access is off · your AI apps stay connected
  for next time"; the list is "Connected AI apps" in every state; "Turn on AI access to
  disconnect an AI app." and "An AI app can be disconnected once the connection is
  back." The "Always allow" notes say "for every connected AI app". The connect question
  and its notification say "the sign-in page" (not "the relay's page") and name the
  extension "tab-mcp" in its panel; the takeover notices say "your AI apps use that one
  now" / "may now use it instead". The page notes say "on the page". The icon's tooltip
  while connecting is "tab-mcp browser extension: connecting…", and Firefox's sidebar is
  titled "tab-mcp browser extension".

## [0.2.1][extension-0.2.1] - 2026-11-17

The extension is 0.2.0's. 0.2.0's publish to the Chrome Web Store stopped before the
upload: the release workflow did not pass the environment's secrets to the shared
publish job. It does now (`secrets: inherit`), and 0.2.1 is the release that goes out.

## [0.2.0][extension-0.2.0] - 2026-11-17

### Added

- WebMCP for pages where Chrome has none (no WebMCP flag, no origin trial token): with
  access to all sites, the extension gives every page `document.modelContext` as it
  starts loading (a script in the page's own world, `chrome/webmcp-main.ts`), so pages
  that register their tools wherever the API exists (Mintlify, GitBook and ReadMe docs,
  pages with the MCP-B polyfill) offer them to the AI app. Chrome's own WebMCP wins
  where it is on. A page that loaded before the grant gets it after a reload.

### Changed

- The extension is called "tab-mcp browser extension" (was "tab-mcp for Chrome"), the
  same name in every browser's store: in its manifest, the toolbar button, the side
  panel, its notifications and what it tells AI apps. Its MCP server name, which the
  setup commands use, is `tab-mcp-browser-extension`. The address derives from it, so
  the update gives the extension a new address: pair the AI apps again. The store package is
  `tab-mcp-browser-extension-<version>-store.zip`.
- The first release through the publish workflow: the store gets a CRX signed with the
  item's verified-upload key.
- Open pages keep their WebMCP tools across a reload or update of the extension.
- A page busy for a while after it loaded still gets its tools: no time limit for the
  polyfill's answer.
- A page tool's description is cut at 8000 characters instead of 1000, so a page without
  server instructions (WebMCP has none) can say how to use its tools in them. A page's
  errors stay cut at 1000. All of a page's descriptions together keep at most 64 KiB
  (UTF-8): past it the longest are cut to one common length, the shorter stay whole.
- The side panel: a question waiting while the panel has no focus says "Click into the
  side panel to answer." (Allow counts only from a click into it); a page without
  WebMCP says to give access to all sites and reload the page; the line under "Give
  access to all sites" says pages then get WebMCP as they load.
- Pages it may read can tell that it is installed (`document.modelContext` where Chrome
  has none); `PRIVACY.md` says so.

The repository also builds it for Firefox from the same code (`--firefox`), with a store
package for addons.mozilla.org (`--firefox --store --zip`; README).

## [0.1.0][extension-0.1.0] - 2026-11-15

First release.

### Added

- Passes the WebMCP tools of the page in front (`document.modelContext.registerTool()`,
  Chrome's own WebMCP, the top frame's, with its same-origin frames) on to an AI app outside the browser, through a
  tab-mcp relay (by default `https://tab-mcp.ractive.ch`; another one under "Settings").
- Tools for the AI app: `page_info` (the tab's address, title, language, whether WebMCP is
  available; the server's instructions and its description ask the AI app to call it
  first when the user refers to a page in their browser), `webmcp_tools` (the page's tools with their input schemas, and why a tool is left out), one
  `page_<name>` per page tool, following the tab in front and the page's `toolchange`,
  and `webmcp_call` for AI apps that read their tool list once. Tools a tab-mcp page
  mirrors into WebMCP are offered like any other.
- The page's tools are the page's word: descriptions start with the page's origin (the
  one Chrome reports for the tab) and are cut, results are marked untrusted and cut
  (images up to 640 KiB of base64 together, within the relay's 1 MiB), arguments are
  checked against the tool's schema, a call runs only on the page its tool was listed
  from and ends after 60 s; a page that does not answer the extension within 5 s is
  given up. A tool that takes the tab to another page answers with the new page's
  `page_info`. A schema's `pattern`s are not run but named in the property's
  description; a result that is the JSON of an object reaches the AI app with
  `structuredContent`, and a JSON-encoded string as the string; a tool's `outputSchema`
  is shown in `webmcp_tools`; tools marked `debugging` are left out.
- A tool the page does not mark read-only asks first: in the side panel, or in a Chrome
  notification while the panel is not in front (Allow; a click on its body shows the
  whole question). "Always allow on <host>" in the question, or the tool's "Always allow"
  switch in the panel's tool list, allows a tool on its site for every paired AI app;
  "Always allow all" over the list does it for every tool listed. A question that is not answered in
  60 s, or not asked because 5 of the AI app's calls wait already, says so to the AI app.
- Access per tab: a click on the icon lets the extension read that tab (until it goes to
  another origin); "Give access to all sites" asks for optional access to every http(s) site.
  No `file:` pages, no Incognito tabs.
- Navigation tools for the tab in front, while the extension may read it: `navigate` (an
  http(s) address), `go_back`, `go_forward` and `reload`, each answering with the new
  page's `page_info` once it has loaded (at most 30 s). On the page's own origin they run
  at once; to another origin they ask first (Allow or Don't allow, nothing kept), also
  a back or forward whose target the extension cannot see. The answer says when the new
  page needs a click on the icon. No new permission (DEC-121).
- The side panel: AI access on or off, the address and pairing code for a new AI app with
  "How do I add it?" (Claude, ChatGPT, Claude Code, Codex), the paired apps with
  Disconnect, the tab's tools.
- The connection lives in the service worker: it stays on with the panel closed and comes
  back after a browser start, an update or sleep (an alarm once a minute while AI access is
  on); the panel says "retrying" meanwhile.
- Permissions: `activeTab`, `scripting`, `sidePanel`, `notifications`, `alarms`, and
  `http://*/*` and `https://*/*` only as optional permissions. No `storage` permission: the settings are
  in the service worker's IndexedDB. Privacy policy: `packages/tab-mcp-extension/PRIVACY.md`.

[extension-0.8.1]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.8.1
[extension-0.8.0]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.8.0
[extension-0.7.0]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.7.0
[extension-0.6.0]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.6.0
[extension-0.5.1]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.5.1
[extension-0.5.0]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.5.0
[extension-0.4.0]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.4.0
[extension-0.3.3]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.3.3
[extension-0.3.2]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.3.2
[extension-0.3.1]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.3.1
[extension-0.3.0]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.3.0
[extension-0.2.1]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.2.1
[extension-0.2.0]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.2.0
[extension-0.1.0]: https://github.com/ractive/tab-mcp/releases/tag/extension-v0.1.0
