# The tab-mcp browser extension

A browser extension that offers the page in front to your AI app outside the browser,
through a tab-mcp relay. It is the WebMCP bridge of tab-mcp (DEC-114 in `kb/`): pages that
register tools with [WebMCP](https://webmachinelearning.github.io/webmcp/)
(`document.modelContext.registerTool()`) offer them only to agents in the browser; the
extension passes them on (iterations 19 and 20). A page needs nothing of tab-mcp for
this. How the extension, the relay and the client library fit together, with a picture:
[How the parts fit together](../../README.md#how-the-parts-fit-together).

- **What the browser must have:** Chrome 116 or later; Firefox 140 or later for the
  Firefox build. It needs no WebMCP of its own.
- **What the extension adds:** the page's WebMCP tools for the AI app. Where the browser
  has WebMCP on (Chrome with `chrome://flags/#enable-webmcp-testing`, or a site in
  Chrome's origin trial), they are the tools the page registered with the browser; after
  "Give access to all sites" the extension adds `navigator.modelContext` over the
  browser's own for pages written to earlier drafts of WebMCP. Wherever the window has no
  `window.toolManager` of its own, the extension gives the page one too, for pages written
  to the draft's newer registration (webmcp#416, iteration 58). Where it has none (Firefox, Chrome without either), the extension gives each https page (and
  localhost) its own `document.modelContext` as the page starts loading, after "Give
  access to all sites" (DEC-188, DEC-191). While AI access is on, a page the extension
  may read that still has no WebMCP (in practice a tab given by a click on the icon)
  gets its own then (DEC-223): a page built with the tab-mcp client library offers its
  tools then, while
  a page that looked for WebMCP only as it loaded registers nothing and still needs
  access to all sites and a reload.
- **Where it can be installed today:** the Chrome build from the
  [Chrome Web Store](https://chromewebstore.google.com/detail/tab-mcp-browser-extension/jjhddplkjikmbpcobcnfebnglgjomfgh),
  or built from this repository and loaded unpacked ([Install and use
  it](#install-and-use-it)); the Firefox build from
  [addons.mozilla.org](https://addons.mozilla.org/firefox/addon/tab-mcp-browser-extension/)
  (Firefox 140 or later), or built from this repository and loaded as a temporary add-on
  ([In Firefox](#in-firefox)). For Edge, the Chrome build is in
  [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/tabmcp-browser-extension/dajcihibbfmlghajafpckpgefkkjgogn)
  (DEC-194; it has an id of its own there, which the hosted relay allows too).

Privacy policy: [PRIVACY.md](PRIVACY.md).

## Tools

| Tool | What it does |
|---|---|
| `page_info` | The tab AI apps work in (below): address (with its query and fragment), title, language, whether WebMCP is available on the page and how many tools it registered. Read-only; its text is the page's own (untrusted). |
| `webmcp_tools` | The page's WebMCP tools, with the tab's id as `list_tabs` gives it (`tab`, a string): each one's `page_<name>` (only for the tab AI apps work in: another tab's tools, read for a `tab` argument, are called with `webmcp_call` and that `tab`), title, description, input schema (what `webmcp_call` checks the arguments against; 192 KB of schemas together at most, past that a tool says where its schema is), whether it only reads, whether it is consequential (tab-mcp asks the user first; its `page_<name>` tool's `destructiveHint`), and why a tool is left out (also one the user left out in the panel); empty with the reason when the tab has none or may not be read. |
| `page_<name>` | One per tool the page in the tab AI apps work in registered. The list follows that tab and the page's `toolchange`. They take no `tab` argument (it could clash with the page's own arguments). Its hints for the AI app (DEC-245): `readOnlyHint` as the page marks it; `destructiveHint` as the page's `consequentialHint` (false when the page set none, the WebMCP draft's default); `openWorldHint` true (it acts on a web site); `untrustedContentHint` true, and every result is marked untrusted. tab-mcp asks the user before a consequential tool only; the others are the AI app's to decide about. |
| `webmcp_call` | Calls a tool of the page by its name, with the same rules. For AI apps that read their tool list once (Claude, Codex): a `page_<name>` tool that came with a later tab is not in their list, but `webmcp_call` reaches it; with `tab`, so do the tools of another tab. |
| `navigate` | Opens an http(s) address (or one relative to the page, `/sale`) in the tab, waits until it has loaded and answers with its `page_info`. |
| `go_back`, `go_forward` | Back or forward one page in that tab, as the browser's buttons do, with the new page's `page_info`. |
| `reload` | Reloads the page in that tab, with its `page_info`. |
| `list_tabs` | The tabs the extension may read (a click on its icon there, or "Give access to all sites"), in the browser's normal windows: each one's id, title and address (the pages' own text, cut to 200 and 2048 characters, at most 100 tabs), which one is in front and which one is pinned, and where calls without `tab` go. Of every other tab only how many there are: the browser gives the extension no address or title of a tab it may not read, and the AI app gets none. Read-only. |
| `use_tab` | Pins a tab from `list_tabs`: calls without `tab` go there from now on, wherever you are, until another tab is pinned or you unpin it in the panel (which shows the pin). Only a tab `list_tabs` would list, else it fails as an id that names no tab. Answers with the tab's `page_info`. |
| `browser_snapshot` | Browser control (below): an outline of the page's visible elements, each with a reference (`[hover]`: a control the page shows only while the pointer is over its row, which a click reaches as it is), under a header with the page key, the tab, address and title and the page's own WebMCP tools (called with `webmcp_call`). The whole result is at most 50,000 characters; the values of the fields it recognises as password, payment card or one-time code fields are left out; a frame of another site is one line with its name (`f0`), and `frame` with that name reads it (below). Its text is the page's own (untrusted). Takes `tab`. Read-only. |
| `browser_act` | Browser control: up to 16 steps in the page in one call, each naming its element by a reference from `browser_snapshot` or by its role and name as the outline shows them (`{"role": "menuitem", "name": "Delete"}`, found when the step runs, so one call goes through a menu or a dialog an earlier step opened; no element or several: the step fails and lists them with their references), with the page key: `click`, `type` (replaces the text, or adds to it; may submit its form), `select` (a native list), `key`, `scroll`, `wait_for` (a text or a role and name, at most 5 s or its `timeout`; with `in` only what shows in that element counts, such as a dialog, a list's entry or a section), `hover` (the pointer over an element, for a menu that opens on hover: `[hover]` in the outline), `drag` (from an element `to` another: pointer events, or HTML drag and drop with a `DataTransfer`; a card the page lets you drag shows `[draggable]`). `click`, `type`, `hover` and `drag` also take a point in the viewport, `{"x": 412, "y": 230}` in CSS pixels as `browser_screenshot`'s text states the viewport, for a canvas or what has no reference: the risk check is on the element at the point, the answer names it, and a point in another site's frame needs that frame's page key. If the page, or a part of it around the point, has scrolled since the last `browser_screenshot` and something else is there now, the step is refused and a new screenshot asked for. `type` at a point clicks there and types key by key where the page puts the focus (a tab is Tab, a line break Enter, which asks), at most 1,000 characters, for an app that takes only keys, such as a spreadsheet's grid. `type` into a slider puts it at a number (`"6000"`), or the nearest its steps allow, which the answer says. The events are synthetic: CSS `:hover` does not apply, and pages that check `isTrusted` and some canvas libraries ignore them. It stops at the first step that fails, that the page did not react to, that left the page, or that asked you. The answer says what each step did, which steps were not done and why, the tabs a step opened, the page's own WebMCP tools when they changed, and what changed in the page (over 4,000 characters, the part of the page that holds the changes, else the first of them and where the rest are; a new page's outline), at most 50,000 characters. Never types into fields it recognises as password or payment card fields, nor chooses in a card's expiry list. Takes `tab`. Marked destructive. |
| `browser_screenshot` | Browser control: a JPEG of the visible part of the tab, in front of its window, under 640 KiB as base64. Needs the extension's access to all sites (`<all_urls>`: the browsers take screenshots with no narrower access, DEC-244), which the call's question asks for ("Allow screenshots") or "Give access to all sites" in Settings; or a click on the extension's icon on that tab (`activeTab`; in Firefox for that page only). Takes `tab`. Read-only. |

Every tool above that acts on a tab but `list_tabs` and `use_tab` takes an optional `tab`
argument, a tab's id from `list_tabs` (a string): the call goes to that tab, whatever is
pinned, and the pin stays where it is. An id of a tab `list_tabs` would not list (one the
extension may not read, a browser page) fails word for word as an id of no open tab, so a
guessed id tells the AI app nothing of a tab it may not see; a call without `tab` to the
tab in front still says why the extension may not read it. The `page_<name>` tools cannot take it. The
extension's MCP server keeps no state per conversation, so the tool descriptions ask the
AI to pass `tab` with every call after `list_tabs` or `use_tab`: two conversations of one
AI app then keep to their own tabs, while the pin is one for the browser.

### Browser control

One choice per site (DEC-247), in the panel under the tab: "On <host>, AI apps may"

1. **Use this page's tools** (the default): only the page's own WebMCP tools.
2. **Also read the page**: its text and controls (`browser_snapshot`), and screenshots
   (`browser_screenshot`).
3. **Also click and type, with your OK** (`browser_act`): tab-mcp asks you before every step.
4. **Also click and type on their own**: tab-mcp still asks before steps that look risky.

Under Settings the list "Sites AI apps can do more on" shows each site above the first
level with its level, and Remove (back to the first). Choosing a level above the first
asks the browser for access to that site, unless the extension has it already; the
site's tabs are then readable without a click. The explanation is behind the info
button beside the levels ("What you should know"), closed until you click it.

A call on a site below the level it needs asks you, in the panel or a notification:
"Let AI apps read <host>?" or "Let AI apps click and type on <host>?", with Don't allow,
Allow once (this call only) and "Allow on <host>" (the site moves up to that level). It
says that what the AI app reads goes through the relay to it. Don't
allow, or no answer, refuses the call, and the AI app is told so. Where the browser has to
give the extension the site's access first, the answer's click in the panel asks for it; a
notification then only opens the panel.

A call that clicks and types on a site at the first or second level asks once: the question
also lists its steps and why any looks risky, and either Allow is the OK for them. If the
page changed meanwhile, tab-mcp asks again about the steps. Typing into a password or card
field and choosing a file are refused without a question. Where the browser has not given
the extension the site's access yet, tab-mcp cannot read the page to describe the steps: it
asks about the site first, then about the steps. The AI app gets nothing of the page before
you allow it, but for such a refusal, which tells it that a field it named is one of those.

Screenshots need more: Chrome and Firefox let an extension take a screenshot of a tab only
with access to all sites (`<all_urls>`), or after a click on its icon on that tab. Without
it, a screenshot asks "Let tab-mcp take screenshots?" with Don't allow and "Allow
screenshots", which asks the browser for that access (also what "Give access to all sites"
in Settings asks for); from then on screenshots work on every site at the second level or
higher, without a click (DEC-244). The AI app reads in `browser_snapshot`'s header that
screenshots are not allowed yet, and that a call asks first.

`browser_snapshot`, `browser_act` and `browser_screenshot` are offered whenever AI access is
on and the policy below does not turn browser control off: a call is what asks. Some sites
cannot be put above the first level: the relay's own, your connected AI apps' sites
and AI vendors' consoles, the sign-in and consent pages of the big identity providers (Google, Microsoft, Apple, GitHub, GitLab) and OAuth sign-ins on any site, and known password manager vaults.

Before a step that looks risky (for example submitting a form other than a search, a link
or form to another site, a checkout or account settings page, a download, a one-time code,
words such as "buy", "delete" or "send", Enter in a field, a keyboard shortcut) `browser_act` asks you, in the panel or a notification:
what the AI app wants to do and on which site, why you are asked, the AI app's own words
for the element, and the text it would type. Allow once runs that step and the waits
(`wait_for`) right after it, and ends the call there; Don't allow, or no answer in 60 s, runs nothing more. There is no "Always
allow" for an action. At level 3 one question lists every step of the call; when none of
them looks risky it offers "Stop asking on <host>", which puts the site at level 4. A single-page
app's address counts by its route too (`#/checkout`, `#!/cart/payment`), a jump to a heading
(`#payment-methods`) does not; so do the words of a link's address (`#/account/delete`).
The sites that cannot be put above the first level are told by host, path and query, not by
such a route. tab-mcp
cannot recognise every risky action. Typing into a password or payment card field is
refused at every level.

**Frames of other sites.** Some pages show their app in a frame of another site: Excel on
OneDrive is `excel.officeapps.live.com` in `onedrive.live.com`. AI apps can read and work in
such a frame, one at a time, only as far as both sites are allowed: the lower level of the
two holds. A site that is not allowed yet is asked about by itself; the question names both,
"excel.officeapps.live.com, inside onedrive.live.com". It needs the browser's access to the
frame's site too, which "Give access to all sites" in Settings gives. Stop puts both sites
back at the first level. A frame inside a web component (an open shadow root) is found too; one
in a closed shadow root is not.

A frame of the page's own site is read and worked in with the page, and judged by its own
address as well (DEC-254): one that shows a checkout or account settings asks before a
step in it, and one at an address browser control never works on (a sign-in, GitHub's
settings) is a line without its content, and no step works in it. A frame without an
address of its own (`about:blank`, `srcdoc`) counts as the page around it.

A Tab in a step moves the focus where the browser's own Tab would: elements with a
positive `tabindex` first, then in the page's order, through open shadow roots and slots.
The question names the element a key after it would act on; if the page puts the focus
elsewhere, tab-mcp asks again, about the element that has it. A closed shadow root cannot
be seen into: Tab passes over what is in it, and `browser_snapshot` shows nothing of it.

While a call works in a page, the page shows a frame with "tab-mcp: <AI app> is using
this page · Stop". Stop ends the calls on that site and puts it back at the first level.
The side panel shows the same at its lower edge, a dock: "<AI app> is working in this
tab" (for another tab: "… is working on <host>"), "Stop also turns off browser control for
this site." and a Stop button that does what Stop in the page's frame does; it stays as
long as the frame does, between calls too. A screen reader hears it once per run, and after
Stop: "Stopped. Browser control is off for <host>." Your own typing or clicking in the page ends a running call; the site keeps its level.

When an AI app is connected to all the browsers of a group, each browser offers the
`browser_*` tools for its own tabs, and a call asks in the browser whose tab it is. A `tab` of another browser of the group is refused
with a note to call `use_tab` first (a relay before 0.16 cannot send it there).

### Never ask (YOLO) (DEC-248)

One switch, under what AI apps may do on the site, off by default: "Never ask (YOLO)", "AI
apps may do anything on every site, without asking." It is the same idea as `--dangerously-skip-permissions` in
Claude Code, for your browser. While it is on, for every connected AI app:

- every tool a page offers runs, the ones it marks to confirm too;
- `browser_snapshot`, `browser_screenshot` and `browser_act` work on every site at every
  level, with no question for the site and none for a step that looks risky;
- going to another site does not ask.

**The danger:** a page or an e-mail can hold text written to mislead your AI app (prompt
injection). With this on, nothing asks you before the AI app follows it, on any site you
are signed in to: it can read and send mail, pay, delete. Nothing in tab-mcp recognises
such text.

**What stays refused** with it on: typing into a password or payment card field, sending
what is in one in an address, choosing files, a page tool you left out ("Offer" off), and
browser control on the sites that cannot be put above the first level (above). Those sites
are closed to browser control only: an AI app may still open them (`navigate`), and tools
such a page itself offers run.

"In an address" is two things tab-mcp can see: a form that would put a filled password or
card field into the address, and, only while this is on, a `navigate` to another site
whose address has a parameter named as one (`?password=…`). It cannot see a secret
anywhere else in an address: what the AI app read on a page can leave in `?q=…`.

**Turning it on** works only in the extension's own panel. A click on the switch opens a
warning; "Turn on" there works as "Allow" in a question does, half a second after the
warning came. From that click the browser asks you for access to all sites, if the extension has
not got it; without it the switch stays off and says so. That access stays after the
switch goes off, until you remove it in Settings. It cannot be turned on while AI access is
off, or where an organization turned browser control off by policy.

**It goes off** with "Turn off" in the strip or the switch (one click), with Stop in the
panel or in the page's frame, with AI access off (also when another program took the
address over), with "Disconnect all AI apps", when the access to all sites is taken away, when the policy arrives, and
when you quit the browser. It is kept in `storage.session` alone, for this browser: the
service worker may stop and start with it on, a browser start finds it off, and so does an
update of the extension. On macOS closing the last window does not quit the browser.
Another relay in Settings ends it too.
What it does not go off with: closing the panel, disconnecting a single AI app, or time.
"Disconnect all AI apps" says before its second click that it turns this off too, while it
is on; with no AI app connected it acts at the first click, and turns this off as well.

A call that runs under it ends as it goes off, and the AI app is told; a page's tool is
asked to cancel. What the call did by then is done, and a step, a page's tool that does
not stop or a navigation that was already on its way is not taken back.
The next call is decided by the site's level. A question that is already open when you turn
it on stays open for your answer.

While it is on, the panel shows a red strip with "Turn off" under its bar, the icon the badge
"YOLO" (a waiting question's "?" goes first), the page's frame "tab-mcp: <AI app> is using
this page · Never ask (YOLO) is on · Stop", and "Recent activity" marks each call that would have
asked with "Never ask". The levels show the last one as held; your own choice for the
site is kept, and counts again once it is off. The question that connects a new AI app
("Fill in the code for me") still asks: Never ask covers what AI apps do, not which. It asks
while Never ask (YOLO) is on also where you chose "Always allow" for the AI app's host.

AI apps are told while it is on, so that they know nobody will be asked (DEC-254): "The
user turned tab-mcp's questions off: while browser_snapshot says so, actions run at once
and nobody is asked first." `browser_snapshot` (and the outline a navigation returns) says
it each time, `page_info` and `list_tabs` in their `note`, `browser_act` once per AI app
after it went on (what `list_tabs` said does not count: signed in, the relay joins the
browsers' lists without their notes). Once it is off, the line is gone from the next answer. The tools'
descriptions do not change: they still say that tab-mcp asks the user first.

### Where calls go (DEC-230)

Either a tab is pinned, or nothing is:

- **nothing pinned** (the default, as before): calls go to the active tab of the window
  you used last, and follow it when you switch tabs.
- **a pinned tab**: calls go to that tab wherever you are, and switching tabs moves
  nothing: a tab switch does not read the pinned tab's tools again. A pinned tab that was closed makes every call fail with that reason
  and the hint to call `list_tabs`; no call goes to another tab by itself.

Signed in at the relay, the pin is the group's: [Signing
in](#signing-in-your-browsers-as-one-group-dec-233).

The panel's tab part (under "AI access", and under the first-run part until that is done)
shows the tab AI apps work in: the tab in front while nothing is pinned, the pinned tab
while one is. A sentence says which, and a button in the tab's box, a pin (its name in the tooltip), changes it:

| State | Sentence | Button |
|---|---|---|
| nothing pinned | "AI apps work in this tab, the one in front:" | Pin |
| a tab pinned | "AI apps work in this pinned tab, also when you switch to another:" | Unpin |
| pinned, another tab in front | "AI apps work in the pinned tab, not in the current one:" | Unpin |

Signed in, with nothing pinned, the browser is named: "…the one in front of this
browser:" So the state is said in words, never in an icon or a
colour alone. Under the sentence, in a box with the button, come the tab's title as a heading and its host, then
the levels of the site ("On <host>, AI apps may"), then a fold "This page's tools (N)" with the tools and their
"Offer" switches (see below). So the tools and switches shown are always those of the
tab AI apps' calls go to, never of a tab they do not work in. Pin is unavailable where the
extension may not read the tab; the part gives the reason. A pinned tab that was closed
shows "<title> (closed)" and no tools; Unpin unpins it. With a tab pinned and another tab
in front, the title is a link-styled button (its name the title, its description "Go to
the pinned tab") that brings the pinned tab to the front and focuses its window
(`tabs.update`, `windows.update`, no permission); the notices then say "The pinned tab …"
instead of "This page …" ("The pinned tab offers no tools.", and where the extension may
not read it, to go to the pinned tab and click the icon there); and the part ends with
"Pin the current tab instead", which pins the tab in front in one click, or, where the
extension may not read that tab, says so. With nothing
pinned and the tab in front on the website of a connected AI app (the same host as the
app's verified one: a chat on claude.ai or chatgpt.com typed in this browser, where the
AI app would work in its own chat), the part shows a note under the host, "This is your
AI app's own website." and "Here it sees only its own chat. Go to the tab it should work
in and pin it."; the notes about a page without tools and the line at the end that says
how to pin this tab are then left out. It shows only where the extension may see the
tab's address, and not for Claude Code, which has claude.ai's host and runs in a
terminal. A page without tools shows one muted line, "This page offers no tools of its
own.", no framed note. The fold "This page's tools (N)" says in its line what is in it,
for example "1 asks first · 1 left out" or "all run without asking"; opened, it lists the
tools, with "Always allow all tools on <host>" and the Offer switches. A tab that is not
readable shows "Not readable" and no tools badge. "Give access to all sites" shows here
only where it is the way out: a tab tab-mcp may not read, or a page whose tools could not
come or came too late; its one place otherwise is Settings. Like the switches that allow
something, "Pin the current tab instead" and the tool switches take no click for 750 ms after
they came, the tab they would pin changed or they moved; not after your own click turned
the toggle on the same tab. No such wait after a move, here or below, holds for a mouse that
comes into the panel over its edge half a second or more after the move: it was not there for
a click meant for something else (DEC-256). The tool switches wait
as before (DEC-228), keyed on the tab the part shows: unseen after it changed (a pin, an
unpin, a tab switch with nothing pinned), in the unavailable look after its own list
changed; a tab switch while a tab is pinned changes nothing in them. The pin is kept in `storage.session`,
which the browser empties with every browser session (its tab ids start anew): after a
browser start nothing is pinned. The title of a pinned tab that was closed is the one the
worker last showed; after the worker stopped, the panel says "The pinned tab (closed)".

A question for a tab that is not the tab in front (the pinned one, or one a `tab`
argument named) says "In another tab" with that tab's title, and "(pinned)" for the
pinned tab, so that two tabs of one site are not taken for each other; its notification
says "in another tab". A `tab` argument names its tab throughout a call: another tab coming to the front
or being pinned while you are asked does not stop it. A page with the tab-mcp client
library is no longer told that the extension serves only the tab in front
(`whileInFront: false`).

The navigation tools act only on a tab the extension may read now (a click on its icon
there, or "Give access to all sites"); on any other tab they do nothing and say why:

- On the page's own origin (scheme, host and port) they run at once, as a link on the
  page would.
- To another origin they ask you first, in the side panel or a notification as page tools
  do, naming the site the tab is on and the address it would open; "Allow once" and Don't
  allow only, no "Always allow on <host>" (a page's text could tell the AI app to go anywhere). Back or
  forward to a page the extension cannot see (another origin: Chrome lists only the
  page's own) asks too, saying its address is not known. A reload never asks.
- Only `http:` and `https:` addresses, without a user name or password.
- Without "Give access to all sites", Chrome lets the extension read the new page of another
  origin only after a click on its icon there; the answer says so.
- They wait up to 30 s for the page to load; after that the answer says it is still
  loading.

The page's tools are the page's word:

- Their descriptions reach the AI app starting with the page's origin (`From
  https://shop.example: …`), cut to 8000 characters (room for a page's how-to, as WebMCP has no server instructions), and all of a page's descriptions together to 64 KiB, the longest cut first; titles to 100. The origin is the one
  Chrome reports for the tab: a page that says it is another site gets no tools.
- Who asks follows the page's WebMCP hints, as the [WebMCP
  draft](https://webmachinelearning.github.io/webmcp/) has them (DEC-245); every hint is
  false unless the page sets it:
  - a tool marked `consequentialHint` ("significant, real-world, or non-reversible": an
    order, a payment) asks you before every call (see "Questions" below). Its row in the
    panel says "always asks". Nothing lets it run without asking on its own: the
    question has no "Always allow on <host>".
  - a tool marked `readOnlyHint` runs at once ("only reads" in its row).
  - any other tool runs without a question from tab-mcp: the AI app decides, from the
    hints it gets (`readOnlyHint`, `destructiveHint` from `consequentialHint`,
    `openWorldHint`). A tool marked both read-only and consequential counts as
    consequential.
  - a tool marked `debugging` is not offered (no setting offers it).
- "Always allow all tools on <host>" (DEC-237) is for the whole site (exact origin): on,
  every tool of the site runs without asking, also the ones it marks to confirm (their
  rows say "won't ask") and the tools it offers later, on any
  of its pages, which nobody has seen yet. It shows wherever the page's tools can be
  chosen for and it lists any, read-only ones too, and on any page of a site it is on
  for.
- Each tool's "Offer" switch, on by default, leaves the tool out when you turn it off:
  for every connected AI app, on that site (exact origin), the AI app no longer gets its
  `page_<name>` tool, `webmcp_tools` lists it as not offered ("the user left it out in
  the tab-mcp panel") and `webmcp_call` refuses it, until you turn it on again. When the
  page changes which tools the switches are for, they wait 750 ms before they take a
  click. The switches only for pages of an http(s) site: on pages with an opaque origin
  (`null`, such as sandboxed pages) there are none, and a consequential tool still always
  asks.
- Every row of the panel's tool list ends with a button with an "i" alone, "Details"
  (DEC-235): it opens a block under the row with the page's description of the tool and
  its input, a field each with its type in plain words ("text", "whole number", "one of
  …"), "required" or "optional" and the page's description of it. The fields of an
  object, or of the objects a list holds, are indented under it (five levels deep, 40
  fields in all, then "And N more."). The panel asks the
  worker for them when the block opens; the texts are the page's, shown as text, cut and
  with invisible characters escaped.
- A call runs only on the page its tool was listed from, and only if the tool still
  makes the read-only claim it was offered with; after a navigation, or a tool that
  changed (also while you were asked), the AI app is told to list the tools again. An
  answer is for the tool as you were asked about it: a page that registers it again
  with another title, description, schema or hint meanwhile gets nothing run.
  A tool left out is different: it is left out by name, whatever its description says
  later.
- A tool that takes the tab to another page (a checkout, a search) is not a failure: the
  answer says the page changed while the tool ran, that the tool may have completed, and
  gives the new page's `page_info` once it has loaded; its tools are offered by then.
- Arguments are checked against the tool's schema before the call (without the schema's
  regular expressions, which a page could make freeze the extension; a parameter that is
  called `pattern` stays). A page with the client library checks the arguments again with
  its full schema; for a page that registers with WebMCP itself this check is the only
  one, so such a page checks its patterns itself. The schema the AI app gets has no
  `pattern` either: each one is added to its property's description instead ("Must match
  the regular expression …", cut to 200 characters), and so are the names
  `patternProperties` allows. Without them the check only ever lets through more than the
  page's schema, never less: a restricting `additionalProperties` beside
  `patternProperties`, an `unevaluatedProperties` or `unevaluatedItems` above them, a
  `not` or `if` around them and a `maxContains` go too, and a `oneOf` becomes an `anyOf`.
  A call that the page does not
  answer in 60 s ends for the AI app, also when the page is stuck; cancelling in the AI
  app cancels it in the page. A page that does not answer the extension's other questions
  (its tools, `page_info`) in 5 s is given up, so a stuck page cannot hold the other
  tabs. Results are marked untrusted; their text, all blocks together, is cut to 100,000
  characters, and a result over 2 MiB is refused unless it is an MCP result. A page that
  answers with an MCP result
  (as `@mcp-b/global` pages do, and a page with the client library for a call of the
  extension, below) gets its text blocks, the text of embedded text resources (after
  their uri) and PNG, JPEG, GIF and WebP images through,
  the images of one result up to 640 KiB of base64 together (about 480 KB of
  image data; an image beyond that is replaced by a note), so that a result stays within
  the relay's default 1 MiB per response; its `isError` too, and its `structuredContent`
  where its JSON fits in what the text blocks left of the 100,000 characters. Everything
  left out is a line that says so: an image of another type or whose data is not base64,
  audio, a resource link, a binary resource, `structuredContent` that does not fit, and
  the blocks past 32 (one line; past 31 with `structuredContent`). An MCP result over
  2 MiB is made so in the page first, so a large picture becomes a note, not a failed
  call. A result that is the JSON of another object
  (within the 100,000 characters, and without a `content` key) reaches the AI app as text
  and as `structuredContent`. A result that is a JSON-encoded string (`"Hello"`, as the
  WebMCP draft encodes every result; Chrome 156 passes strings on as they are) is that
  string.
- A tool's `outputSchema` (the WebMCP draft has it; Chrome 156 does not give it) is shown
  in `webmcp_tools`, but not declared on its `page_<name>` tool: an AI app expects every
  result of a tool with an output schema to carry matching `structuredContent`, which a
  page's text result does not.
- Names: `page_<name>`, other characters than letters, digits, `_` and `-` as `_`, at most
  64 characters in all: the Anthropic API takes no other tool names, and Claude drops the
  rest without a word.
- Left out: tools whose `page_<name>` would be longer than 64 characters, the same as
  another's or the same as one of the extension's own tools (a page tool `info` would be
  `page_info`), and tools the client library refuses (none of them can be called through
  `webmcp_call` either), a schema that is no object schema or over 16 KB, tools marked
  `debugging` (WebMCP's hint for tools meant for the page's developers), and more than
  64 tools. `webmcp_tools` lists each of them with the reason.
- Tools a tab-mcp page mirrors into WebMCP (a page with the client library 0.23.0 or
  later does unless it sets `webmcp: false`; with an older version only with
  `webmcp: true`) are offered like any other: the extension cannot know whether your AI app is also paired
  with the page itself. An AI app connected to both sees such a tool twice, once from
  each connector. Such a page and the extension know of each other (DEC-207, client
  library 0.19.0 and later): a call you allowed here is not asked again in the page
  (the extension vouches for that one call, right before it runs), the page can show
  which AI apps reach it through the extension, and the panel says "This page has
  tab-mcp built in." and when an AI app is connected to the page directly too (it then
  sees the page's tools twice: disconnect it in one place). While AI access is on,
  the extension tells such a page only its name, that AI access is on and the AI apps
  connected now (name and verified host), not its version. While AI access is off, the
  extension answers no page and sends it nothing (DEC-221). A page can still see that
  the extension is installed where it gives the page WebMCP as the page loads (in
  browsers without their own, with access to all sites, below), and could try to time
  its own events, which the extension still listens to. While AI access is on, a page
  that gets the extension's WebMCP late, after a click (DEC-223), learns that it is
  installed and that you gave it the tab, and when. A page it told "on" is told once that it went off. A page without the library is
  told nothing.
- Pictures from such a page (DEC-224). Right before the extension runs any of the
  page's tools for an AI app, one it does not ask about too, it tells the page the tool, the
  arguments and the AI app (for such a tool a "claim", which allows nothing: the
  page's own `onConfirm` still decides a tool that asks), and asks for the whole MCP
  result. A page with the client library from the release after 0.23 on then answers
  that call with its text, images, `structuredContent` and `isError`, which the
  extension passes on as above: an AI app connected through the extension gets the
  page's pictures (a calculator's display, a diagram) as it does when connected to the
  page directly. Any other caller of the page's tools through WebMCP (the browser's own
  AI) gets the text as before, each picture a line "[image content left out: WebMCP
  results are text.]". So such a page also learns which AI app calls its tools that
  do not ask, while AI access is on; one with `trustExtension: false` ignores all of it and
  gives the text.
- The top frame's WebMCP, which lists the tools of the page and of its same-origin
  frames (the draft and Chrome's documentation say so; not tested here); tools of
  frames of other origins are not listed. The browser's own WebMCP, or where it has none
  the extension's (above): a `document.modelContext` the page defines itself is not used.
- Only pages of http(s) sites, not `file:` pages, and not Incognito tabs (the extension
  cannot be allowed there).
- The extension reads a page's tools (`getTools()`) only while the side panel is open or
  the connection to the relay is up (or being made), and one read answers everything it
  asks the page within 1 s, unless the page's tools change (`toolchange`) meanwhile; a
  call to a tool reads them anew. Chrome can crash when a tab navigates while such a read
  is pending (Chromium issue 585631961, `kb/operations/chrome-webmcp-crash.md`); fewer
  reads make that rarer, but only Chrome can fix it.

## Install and use it

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/tab-mcp-browser-extension/jjhddplkjikmbpcobcnfebnglgjomfgh)
(Edge: from
[Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/tabmcp-browser-extension/dajcihibbfmlghajafpckpgefkkjgogn);
Firefox: from
[addons.mozilla.org](https://addons.mozilla.org/firefox/addon/tab-mcp-browser-extension/),
see [In Firefox](#in-firefox)), or build it and load it unpacked (development; it has the Chrome Web Store's id, so the two can't
share a Chrome profile):

```sh
bun run build            # in packages/tab-mcp-extension: writes dist/
```

Then `chrome://extensions`, Developer mode on, "Load unpacked", choose `dist/`.

- Click the extension's icon on a tab: the side panel opens (also over another
  extension's panel for that tab, such as Claude in Chrome's), and the extension may read
  that tab, also after navigations on the same origin, until the tab goes to another
  origin (`www.example.com` is another origin than `example.com`). In Firefox the click
  counts for that one page: each new page, of the same origin too, and a reload need
  another click (the spike of iteration 51).
  "Give access to all sites" in the side panel lets it read every http(s) tab
  without a click; Chrome asks first ("Read and change all your data on all
  websites"). On a tab it may not read, a notice in the
  panel says to click its icon in the toolbar or the puzzle-piece menu, showing the icon
  (or that Chrome does not let extensions read the page); on a tab it may read whose tools could not be read
  (the page changed meanwhile, or says it is another site), the notice says that.
  On a page without tools it says so, and that AI apps can still see its address and
  title and navigate the tab (`page_info` and the navigation tools); where WebMCP is
  off, that the extension adds it to https pages while AI access is on.
- The panel's top is a sticky bar "AI access" with its switch and the connection's
  sentence, always shown ("Connected · Claude, ChatGPT"). Until the first run is done, the
  first-run part follows: what tab-mcp is, "Turn on AI access", "Connect your AI app" and
  problems. Then the tab, and under it, from top to bottom, folds whose title bars each say
  what they hold: "AI apps", "Your browsers" (signed in), "Settings" and "Recent activity"
  (open until you close it). A fold with a notice or a problem opens by itself.
- "Turn on AI access" (or the switch in the sticky bar) connects to
  the relay. While no AI app is connected, a line under the heading says what the
  extension does and names the relay. With no AI app connected yet ("Ready · no AI app
  connected yet"), the panel shows "Connect your AI app": the address for your AI app and a pairing
  code at once. The address
  is `<relay>/s/tab-mcp-extension/mcp`, the same for everyone who has the extension;
  the code (8 letters, `XXXX-XXXX`) pairs the AI app with this installation.
  "How do I add it?" under the address says how to add it in Claude, ChatGPT, Claude Code
  and Codex (the client library's steps, the commands each with a Copy), and links to the
  [connect page](https://ractive.ch/tab-mcp/connect/). A Copy the clipboard refuses
  selects the text in place to copy by hand. Connected AI apps are listed in the fold "AI apps" (its line: the names, or "None yet"), each with a dot
  (green while connected, a grey ring while off or connecting); while connected each has a
  Disconnect button (which asks first, and takes no double click). Only the relay can
  disconnect an AI app, so while off or connecting the list has no Disconnect and says why;
  the list is kept from the relay's last one, also across a restart of the extension.
  Beside Disconnect is Rename (DEC-255), for an AI app connected more than once: your name
  comes first, the app's own name and verified host stay in the small line under it, and an
  empty name brings its own back. The small line also says "connected using Firefox on
  macOS": the browser that finished the app's sign-in, as it named itself, not checked;
  nothing for one the relay does not know. Only with a relay that offers it
  (`session.grantNames`, to an extension that names `grant.names`), and only while
  connected. Questions and "Recent activity" name the app by its own name, not by yours.
  "+ Connect another AI app" shows the address and a code again. The address shows only
  while pairing. Off with apps paired, the panel says "AI access is off · your AI apps
  are kept for next time". The relay address is under "Settings". Where you name the connector
  yourself (Claude, ChatGPT), a name such as "Browser" helps: "in my browser" then leads
  the AI to it (the Claude Code and Codex commands name it `tab-mcp-browser-extension`). The
  extension's instructions and `page_info` tell the AI to call `page_info` first when you
  refer to a page in your browser.
- The connection lives in the extension's service worker, not in the side panel: close
  the panel and AI access stays on, until the switch turns it off. It comes back by itself after a
  browser start, an update or a reload of the extension when you left it on. While the
  relay cannot be reached, the panel says "Connection lost · reconnecting…" and the extension
  tries again every minute. The icon
  shows "on" while it is connected, "…" while it connects or retries, "?" while a tool asks. If
  another tab or program takes the extension's connection over (it connects with the
  extension's secret), the extension does not take it back by itself, also after a
  restart: the panel says so and offers "Disconnect all AI apps" (or Connect, to take it
  back). "Disconnect all AI apps", also under the pairing code, disconnects every AI app
  and makes a new secret; the address stays, and each AI app connects again with a new
  code. With apps paired, the button under the code asks for a second click first.
- While an AI app's tool call runs through the extension (any of its tools, a call that
  waits for your answer in the panel included) and for 5 seconds after the last one
  ended, the AI access switch glows: a many-coloured ring round it with a halo that
  breathes (DEC-225). Only while AI access is on and connected: off or with the
  connection lost, the glow goes at once. It is a style alone, so a screen reader hears
  nothing of it; with reduced motion the ring and the halo show without moving, in
  forced colours the ring is the system's highlight colour. The toolbar icon does not
  change with it.
- "Recent activity", a fold that stays as you left it, shows the last three tool calls of your AI apps through the extension,
  newest first, one line each (tool, outcome · AI app, time); "All N" shows the whole list
  of up to 100 (DEC-226), "Fewer" folds it back. The panel asks the worker for the list
  as soon as it opens. Calls that run without a question are listed too. Each says when it
  started (as your browser writes times), the tool as the AI app named it, how it went
  ("Running", "Waiting for your answer", "Ran", "Failed: <the error's first words>",
  "Not allowed by you", "Not answered in time", "Cancelled by the AI app", "The page did
  not answer in time", with "Allowed by you" or "Always allowed" before it when it
  asked or was allowed for its site), the AI app (its name and verified host, as the
  card lists it), the site for a page tool or a navigation (a long host keeps its end), and the arguments on one line, cut to 150
  characters (a longer line unfolds to all of that with a click, Enter or Space). No
  results. The list lives only in the service
  worker's memory: nothing of it is stored, and it is gone when the worker stops (with
  AI access on it keeps running). It changes while it is open, without being read out.
- The "Fill in the code for me" switch, under the code, turns on filling in its code on
  the relay's sign-in page when an AI app opens it in this browser (an AI app on the
  desktop opens it in the default browser). It is off by default, also with access to
  all sites. Unless the extension has the relay's site already, Chrome first asks ("Read
  and change your data on tab-mcp.ractive.ch"); declined, the switch goes back to off.
  From then on, while AI access is on, the panel (or a notification) asks "Connect <AI
  app> (<host>) to the tab-mcp browser extension?"; Allow writes the code into the
  page's field and clicks Connect. Typing the code by hand works as before, also while
  the question waits. For an AI app whose verified host is a public name (not
  `localhost`, an IP address or a private or test name such as `.lan` or `.test`), the question offers "Don't allow", "Allow
  once" and "Always allow": "Always allow" fills in the code for that host from then on
  without asking, each time with a notification and a line in the panel ("Filled in the
  code for <AI app> (<host>)."), at most 3 times per host in 10 minutes before it asks
  again. "Filled in without asking for:", under the switch, lists those hosts, each with
  Remove; turning the switch off or using another relay forgets them all. It relies on
  the AI app tying each sign-in to the account of the browser that started it (Claude
  does: a sign-in started in another account ends with "Account mismatch"). Turned off, it gives the relay's site back (not access to all
  sites); another relay under "Settings" starts off. The switch is on only while the
  relay's site is granted: taken away in Chrome's settings, filling in goes off (the
  line under the switch says so) and stays off until turned on again. See [Filling in
  the code](#filling-in-the-code).

## Questions

A tool that asks first asks in the side panel when the panel is open in the window of the
tab the tool acts on, that window is in front, and the panel is not covered by another
extension's panel for the tab (a question it shows goes out as a notification once it is
covered): "Allow once" works once the
question has been on screen for 500 ms and the mouse has come into the panel over its edge,
so one click is enough and a click already under way when the question came cannot approve.
The focus in the panel does too, after 500 ms, and so does a mouse that may have been under
something that covered the panel: first seen more than 64 px from its edge or on a button
that allows, or while or just after another window is in front (DEC-253; until then the buttons that allow keep their focus and
place in the tab order, `aria-disabled`, and take no click). The panel's question names the AI app and the tool, then, each on a line of
its own, the site the tool acts on ("Site (verified)") and the page's title for the tool
("Title (from the page)"), the arguments in full (they scroll when long) and the seconds
left to answer. Its buttons look alike: none is drawn to be the one to click. Under them
a line says that the site marks the tool as one to confirm, and that only "Always allow
all tools on <host>" lets such tools run without asking (DEC-245).
Questions open in a modal dialog over the panel, wherever it is scrolled to; the rest of
the panel is inert until the last one is answered or runs out, and Escape does not close
it. A question that runs out leaves "Not answered in time: <tool> did not run." in the
warning's tint: in the dialog in its card's place while other questions wait, else over
the panel's top wherever it is scrolled to, for 15 s or until its OK. A screen reader hears one short line per question ("<app>
asks to run <tool>"), not the card. For 750 ms after the dialog goes, the "Offer"
switches and the site's switch over the list ignore a click, without changing their look, so
the second click of a double click on "Allow once" does nothing there.

Otherwise it asks in a Chrome notification, "Allow <tool>?" (the page's title of the tool,
cut to 60 characters) with "On <site> · Closing this means Don't allow" below, naming the AI
app (its name and its verified host) and the arguments in short (cut to 150 characters;
when they are cut, the notification says "Input cut short: click to see all of it."),
with the button "Allow once". A click on the notification's body opens the side
panel of the tab's window, where the question waits, the arguments in full, with Don't
allow and "Allow once", its 60 s still running (in Firefox,
the tab's window comes to the front with its sidebar if that is open; the click cannot
open it, so else the panel comes in a small window of its own beside the tab's window). Where Chrome does not open the panel, the notification shows
again and the icon's "?" opens the panel. Don't allow is closing the
notification or no answer in 60 s; on macOS, Chrome's own "Settings" button on the
notification closes it too, so it also counts as Don't allow. A click on "Allow once" within half a second of the
notification showing does not count (it shows again). A notification answers only its
own call. Questions also show in every open side panel, so with notifications off
(Focus, Do Not Disturb, notifications off for Chrome) open the panel when the icon shows
"?". A question nobody answers in 60 s is Don't allow, and the AI app is told the user did
not answer. At most 5 questions of one AI app wait at once; a further call of that app is
declined without asking, and the app is told why.

A page tool asks only when the page marks it `consequentialHint`, and then every time:
no answer allows it for longer (DEC-245). Only "Always allow all tools on <host>" in the
panel's tool list lets such tools run without asking, on that site, and "Never ask (YOLO)"
on every site while it is on (DEC-248).

## Filling in the code

When an AI app opens the relay's pairing page (`<relay>/authorize`) in the browser
that has the extension, and filling in is on (above), its content script for that page
reads the form's `data-tab-mcp-*` attributes (the app the AI app asks for, its name and
its verified host) and the form's hidden request id. It reads nothing else of the page. Only for
the extension's own app (`tab-mcp-extension`),
only in the tab's top frame, only on a form with a code field (a relay that pairs by
sign-in alone has none) and only while AI access is on, the service worker asks:
"Connect <name> (<host>) to the tab-mcp browser extension?", with "AI app's site (verified)
<host>" on a line of its own and the AI app's name for itself apart, Don't allow and
Allow, in the side panel or a notification ("Connect an AI app?") like a tool's question.
The worker takes the page's word only from the relay's exact origin, port included: the
same form on another site is ignored. On Allow it writes the code into the field and
submits the form with Connect, and the relay checks the code as a typed one. Nothing is
filled on Don't allow, after 60 s without an answer, when the tab closes or leaves the
page, when AI access goes off, or when the AI app connects meanwhile. One question per
page load; if the page of the same request comes back with "That code is not right"
within 30 s (the code had just changed), it is filled once more without asking, and not
a third time; any other request asks. If another connection request's question is
waiting already, the panel says so: type the code, or reload the page once answered. Needs a relay with the hooks
(relay 0.12.0 and later).

## Signing in: your browsers as one group (DEC-233, DEC-239)

With a relay that offers it (the hosted relay from 0.14 on, DEC-231 and DEC-232),
the two ways in are kept apart. Signed out, a box "Sign in for all your browsers" (the
providers' buttons) asks "Already use tab-mcp in another browser?" and comes before the
address and the code, which are then under "Or connect an AI app to only this browser"
(without sign-in: "Connect your AI app"). Signed in, the box is gone and "Connect your AI app" shows the
group's way: on the AI app's sign-in page, any of the relay's providers with the same
e-mail address, and a link
"Connect an AI app to only this browser" that brings the code back until it closes.
With an AI app connected already, "+ Connect another AI app" opens both. Signed in,
"Disconnect all AI apps" reads "Disconnect all AI apps and sign out": it replaces this
browser's secret, so the browser leaves the group too.
Signed in, the fold "Your browsers", near the end of the panel (its line: "<n> · <e-mail address>"), lists the browsers of the
e-mail address. Without such a relay (an older or a self-hosted one without sign-in)
neither is there and nothing else changes: the
extension names `signin.v2` (and `grant.names`, for the AI apps' names) in its `hello` (the client library's `relayMessages`), and a
relay that does not know it answers as before. Only `signin.v2`: a relay that knows
only `signin.v1` (relay 0.14) keys its groups by the provider's account, not by the
address, and offers this extension no sign-in. Codes keep working, signed in or not.

**You are your e-mail address** (DEC-239). The relay knows a signed-in browser by the
verified e-mail address the provider vouches for (Google's verified `email`, a
Microsoft personal account's address or a work account's whose organisation verified
the domain, a verified GitHub address), not by the account: browsers signed in with
Google, Microsoft or GitHub under the same address are one group, and two addresses
are two groups. An account without a verified address cannot sign in
(`signin_error=no_verified_email`): "This account has no verified e-mail address, so
tab-mcp cannot tell who you are. Verify one at <provider>, or sign in with another
provider." The relay keeps only a keyed hash of the address and sends the address
itself once, for "Signed in as <address> with <provider>".

- **Sign in** with Google, Microsoft or GitHub (the buttons are the providers the relay
  offers, in its order). The sign-in runs in a normal tab, opened in front of the
  panel's window at the relay's own address (not `identity.launchWebAuthFlow`, whose
  window has no password manager, none of your sessions at the provider and no address
  bar); the relay is the only OAuth client at the providers. It ends at the extension's
  own page, `signin.html` (`chrome-extension://<id>/signin.html`, Firefox
  `moz-extension://<uuid>/signin.html`, the `redirectUrl` of `signin.start`), with
  `?signin=<code>` or `?signin_error=<reason>`. The page takes the query out of its
  address at once (the address bar and the tab's back and forward entry; the
  browser's own history may keep it, but the code works once, only for this
  extension's connection, and expires after two minutes) and hands it to the worker, which takes it only from the tab it
  opened while that sign-in waits, once, and sends the one-time code back to the relay
  over its connection (`signin.complete`). Only then is this browser bound to the
  address's group. The page says "Signed in. You can close this tab." and the tab closes, back
  to the tab you started from; a failure stays in the page and the panel. Closing the
  tab before it came back cancels the sign-in; a new sign-in closes the tab of the one
  before. Opened any other way (a site can open it: it is web accessible, for the
  relay's redirect), the page says there is no sign-in to finish and does nothing. An
  address that is not the relay's own is not opened. While AI access is off, there is
  nothing to sign in with: the buttons come with the connection. Like the switches that
  allow something, they take no click for 750 ms after they came or moved (ES 5,
  DEC-228): signing in lets the group's AI apps reach this browser.
- **A GitHub account with several verified addresses**: the relay answers the code with
  `signin.choose` (the verified addresses, GitHub's primary first, 2 minutes) and binds
  nothing yet. The sign-in page then asks "Which e-mail address is yours here?": tab-mcp
  knows you by one e-mail address, and the browsers with the same one work together, so
  choose the one your other browsers use. The addresses are listed with none chosen;
  "Use this address" sends the one taken to the worker, which takes it only from the
  sign-in's tab and only one of those offered, once, and sends it to the relay
  (`signin.pick`); the relay then binds and answers as for a code. Past the relay's
  time the page and the panel say "The time to choose an e-mail address ran out. Sign
  in again."
- **What it says when it fails**, in its own words, never the provider's code: the tab
  closed, cancelled or refused at the provider, the relay busy or out of reach, the
  address's browsers full (16), the code too late, no verified e-mail address (above).
  A Microsoft work or school account
  whose company lets no user consent to the app: "Your organisation's administrator has
  to approve the app “tab-mcp relay” first." when the relay or the provider's answer says so
  (`signin_error=admin_approval`, or an `AADSTS65001`, `AADSTS90094` or `AADSTS90095` in
  the query the sign-in page came back with; the relay sends `admin_approval` for it from PR 258's
  review on); for a Microsoft `provider_error` without either the panel adds that this
  may be the reason.
- **Signed in**: "Signed in as <address> with <provider>", and under it "Your e-mail
  address connects your browsers. Sign in with the same address in your other browsers,
  with Google, Microsoft or GitHub." (the providers this relay offers). The relay sends
  the address once and keeps only its keyed hash; the extension keeps it with the
  provider in its IndexedDB to show it later, and sends it nowhere. "Sign out" ends
  the binding at the relay; so does "Disconnect all AI apps" (its new secret is a new browser
  to the relay, which ends the old address's sign-in as the library takes it back; the
  extension forgets its own), and another relay under Settings starts signed out. A
  browser removed by another one, or whose 90 days passed, while it was off finds no
  sign-in at its next connect: it forgets its own and says "This browser was signed
  out: …". Only when the relay could not read it (`signIn.unknown`) is it kept. When
  the relay signed out every browser (`signin.ended` `rekeyed`: its hash key changed),
  the panel says "The tab-mcp server signed out all browsers. Sign in again to use
  this one with your other browsers."
- **A sign-in of before groups were e-mail addresses** (an extension that named only
  `signin.v1`, whose group is its account's): the relay keeps it and says so
  (`legacy: true` in `session.signIn` and `group`). The panel shows it signed in, with
  the name it kept from then ("Signed in as <name> with <provider>"), "This browser
  signed in before tab-mcp knew you by your e-mail address. Sign in again to join the
  group of your e-mail address: …" and a button "Sign in again with <provider>" (it
  waits 750 ms as the sign-in buttons do). That sign-in, or any other with the same
  account from any browser, moves the account's group into the address's; the first
  `group` without `legacy` says so and the line goes. Moved by another browser, this
  one was never told the address: the panel then says "Signed in with <provider>".
- **The group**: every browser signed in with the same e-mail address, up to 16, this one
  first with a "This browser" tag by its name, the others in the relay's order; each with a
  dot (online), its name, the provider it signed in with
  ("with GitHub"), Rename and, for the others, Remove
  (which asks first: "Sure?", no double click). A new browser is named
  "<browser> on <system>" ("Chrome on macOS", "Edge on Windows", "Firefox on Linux"); the
  extension cannot read the profile's name, so rename it ("work Chrome"). A browser that
  joins is announced in every panel of the group (a notice with OK, kept until OK, also
  across a worker restart) and with a notification, also when it joined while this
  browser was off: the extension keeps the member ids it saw. A click on the
  notification opens the panel in the window used last; a worker's start leaves it. If you did not sign it in, remove it, and look after your
  accounts at the providers: whoever signs in with your address at any of them joins.
- **AI apps connected to all your browsers**: an AI app that signs in on the relay's
  sign-in page with the same e-mail address (with any of the providers) gets one grant
  for the group, listed under "AI
  access" after this browser's AI apps, marked "all your browsers", each with Rename
  (`group.grant.rename`: every browser of the group shows the new name) and Disconnect
  (`group.grant.revoke`, for the whole group). "Connect your AI app" says,
  while this browser is signed in, which address to sign in with on the AI app's
  sign-in page. They count as connected AI apps (the state line, the
  icon, and the pages with the tab-mcp library are told their names).
- **Where calls go**, signed in: one pin for the group, the same in every panel (owner,
  2026-11-28): a default for calls without `tab`. "Pin this tab" and "Pin the current tab instead"
  send `group.pin`, "Unpin" sends `group.unpin` (in whichever browser the tab is), and every
  panel follows the relay's `group`; `use_tab` pins for the group too. The pin can be in
  another browser of the group: then a call without `tab` that reaches this browser runs
  nothing ("The pinned tab is in another of the user's browsers; …"), and the card "AI
  apps work in" shows no tab of this browser: "A tab in <browser>" ("A tab in Chrome ·
  work"; the relay names the tab by its id only and carries no titles, so no title
  reaches this browser), no tools or switches (only the browser that holds the tab shows
  them), the button "Unpin" (it unpins for the whole group), no link to the tab,
  and "Pin the current tab instead", which moves the group's pin here. With nothing
  pinned the sentence names the browser ("AI apps work in this tab, the one in front of
  this browser:"; with another browser used last, "AI apps work in the tab in front of
  <browser>.").
  While nothing is pinned the relay picks the browser whose window had the focus last:
  this browser tells it when one of its windows gains the focus (`focus`, no address, no
  title, no tab), once after connecting if one has it, and when the pin goes; while a tab
  is pinned it says nothing of it. Working in a particular browser is the AI app's, per
  conversation: it passes a `tab` id from `list_tabs` with every call. Tab ids stay the
  browser's own; the relay adds and takes off the member part (`<member>:<tab>`).
- **Auto-connect** (iteration 55), where the relay offers it (`session.signIn.autoConnect`)
  and while signed in: Settings > Auto-connect. An organisation's Claude or ChatGPT
  reaches all the browsers of the e-mail address without pairing, once one of them
  allows that organisation (a trust of the group, `trust.add`). It shows what it is
  ("Your organisation's Claude or ChatGPT can reach your browsers without pairing.", the
  kinds the relay accepts), whom it works for ("Works for the Claude or ChatGPT account
  with the address <address>."), the organisations allowed, each with the browser that
  allowed it and Remove (a second click; `trust.remove`, which disconnects its AI apps
  from all the browsers), and the relay operator's own offers, each with "Allow".
  "Add organisation" takes the Issuer URL the organisation's admin gives its members:
  the panel checks its form against the kinds' examples (`…` one path segment, a `/` at
  the end dropped), names it ("Allow auto-connect from this Claude organisation?") and
  shows it whole, with what it does, before "Allow". The relay checks it again and
  reads the issuer's discovery document and keys, which can take some 15 seconds: the
  panel shows "Checking <URL>… This can take up to 15 seconds." until the group lists it
  or the relay says why not (`trust.failed`: each reason in the panel's own words; no
  answer in 30 seconds, or the connection lost, says so too). "Allow" and the
  operator's "Allow" wait 750 ms after they came or moved, as the other controls that
  grant something do. No browser of the group signed in during the last 30 days, or a
  sign-in of before groups were e-mail addresses (whose group has no trusts): "Sign in
  again to use auto-connect", with "Sign in again with <provider>" (signing in again
  with the same address keeps the browser the member it is). An AI app connected
  through auto-connect is listed under "AI access" with "auto-connect from
  <organisation>" and "Stop auto-connect" instead of Disconnect: it would connect again
  at once, so the organisation's trust goes (`trust.remove`, by the organisation, not
  the grant's id, which the AI app's own revocation changes). An organisation allowed
  in another browser of the group, and the first AI app connected through each, are
  announced in every panel with a notice and a notification, as a browser that joined
  is; one allowed in this browser is not.

## Permissions

| Permission | Why |
|---|---|
| `activeTab` | Read the tab you click the icon on (its WebMCP tools), without access to other sites; and a screenshot of that tab (`browser_screenshot`) without access to all sites. |
| `scripting` | Put the content script, which lists and calls the page's WebMCP tools, into that tab; and, while AI access is on, the extension's own WebMCP into a page there that has none (DEC-223). And, on sites where you turned on browser control, the script that reads the page's elements and clicks and types in it. |
| `sidePanel` | The side panel: the connection's state, pairing, the tab's tools, the questions. |
| `notifications` | Ask before a tool the page marks consequential runs while the side panel is not in front. |
| `alarms` | Wake the service worker once a minute while AI access is on, so a connection lost while the computer slept comes back. |
| `storage` | `storage.session`: the pinned tab's id (DEC-230) and whether "Never ask" is on, since when (DEC-248), for one browser session. `storage.managed`, read only: the relay address an organization set by policy ([For administrators](#for-administrators-the-relay-address-by-policy), DEC-238). Nothing goes into `storage.local` or `sync`. |
| `<all_urls>` (optional) | Only after "Give access to all sites" (in Settings), "Allow screenshots" in a screenshot's question (DEC-244, DEC-247) or "Turn on" in the warning of "Never ask" (DEC-248): read every tab of an http(s) site without a click, and take screenshots of the tab in front on a site at the second level or higher, or on every site while "Never ask" is on (`browser_screenshot`; the browsers take a screenshot with no narrower host access). The extension still acts on http(s) pages only, not on `file:` pages. |
| `http://*/*`, `https://*/*` (optional) | What "Give access to all sites" asked for before DEC-244 (Remove takes it away too): every tab of an http(s) site without a click, no screenshots. Or, after turning on "Fill in the code for me", the relay's site alone: its pairing page. Or one site, when you turn on browser control for it. |

The manifest sets `"incognito": "not_allowed"`: Incognito tabs are never offered to an AI
app. Its only web-accessible resource is `signin.html`, for `https://*/*` and the
loopback hosts a relay may use over plain http (`localhost`, `127.0.0.1`, `[::1]`): the
relay's redirect at the end of a sign-in comes after the provider's pages, and the
browsers check the page that started the navigation (Firefox also the relay's), so
neither the relay's origin nor the providers' alone will do. At its static address; no `identity` permission (the sign-in runs in a normal tab, DEC-233).

The relay address, whether AI access is on, the tools allowed per site, the secret by
which the relay knows this installation, the connected AI apps as the relay last listed
them, the "Fill in the code for me" setting with its hosts, where AI apps work, the sites
with their browser control level and, signed
in, the provider, the e-mail address and the ids of the group's browsers it saw (the
full list is in [PRIVACY.md](PRIVACY.md#what-it-stores)) are in IndexedDB, used by the
service worker only, which content scripts (in the page's origin) cannot reach. The
`storage` permission is for the pinned tab's id and "Never ask", in `storage.session`, which the
browser empties with every browser session (tab ids start anew then) and which content
scripts cannot reach either, and for reading the relay address an organization set in
`storage.managed`, which the browser fills from policy; `storage.local` and `sync`, which
content scripts could write, hold nothing (up to iteration 53 the extension had no
`storage` permission at all).

Chrome's own WebMCP is on only where a site takes part in Chrome's
[origin trial](https://developer.chrome.com/blog/ai-webmcp-origin-trial) (Chrome 149 to
162), or after you
turn on `chrome://flags/#enable-webmcp-testing`
([Chrome's WebMCP docs](https://developer.chrome.com/docs/ai/webmcp)). Elsewhere, with
access to all sites, the extension gives pages its own (`src/chrome/webmcp-main.ts`, a
script in the page's own world at `document_start`); Chrome's wins where it has one.
While AI access is on, the worker puts the same script into a page it may read that still
has no WebMCP (in practice a tab given by a click), once it finds it so, into that very
document (`chrome.scripting`, `world: "MAIN"`, `documentIds`), and the script tells the
page with the event `tab-mcp-webmcp`, so that
the client library looks again (DEC-223).

## The relay and the extension's id

The relay accepts an extension only if its origin, `chrome-extension://<id>`, is allowed
(`TAB_MCP_ALLOWED_ORIGINS` or `TAB_MCP_SITES`, relay 0.7.0 or later; see "Browser
extensions" in `docs/configuration.md`). An unpacked extension's id comes from the public
key in its manifest, or, without one, from the folder it was loaded from.

The extension names its app to the relay (`APP_ID` in `src/protocol.ts`):
`tab-mcp-extension`, in every browser (DEC-249). Its MCP
address is therefore `<relay>/s/tab-mcp-extension/mcp` for every installation; the
pairing code says which installation an AI app is paired with. A relay that reserves
`tab-mcp-extension` for the Chrome and Edge origins (`apps` of their entries in
`TAB_MCP_SITES`) refuses the Firefox build, as no list can name one Firefox extension:
leave the app unreserved there and give the relay's websites `apps` lists of their own.

- `bun run build` writes the Chrome Web Store item's public key, `manifest-key.txt`, into
  the manifest, so the development build has the store's id,
  `jjhddplkjikmbpcobcnfebnglgjomfgh`, the one the hosted relay
  (`https://tab-mcp.ractive.ch`, the side panel's default) allows. The key is public: the
  store ships it in every copy. A development build and the store's cannot be installed in
  the same Chrome profile; try the store's in another profile.
- With your own relay (`docs/self-hosting.md`), allow that id, or use the relay's
  development mode.
- `bun scripts/build.ts --store` builds the Chrome Web Store package into `dist-store/`
  (no key, no host access, no source maps); `--store --zip` also packs it as
  `tab-mcp-browser-extension-<version>-store.zip` and refuses a build with a key, host access,
  source maps or the test build's hooks. `--test` builds the end-to-end tests' build (no
  key, host access at install, and the hooks through which the tests answer
  notifications, which no other build has).

## For administrators: the relay address by policy

An organization that runs its own relay ([self-hosting](../../docs/self-hosting.md)) can
set the extension's relay address by policy (DEC-238), for example when it allows the
extension through Microsoft Intune or another device management. There is one setting:

| Setting | Type | Value |
|---|---|---|
| `relay` | string | The relay's address, `https://…` (for example `https://tab-mcp.example.com`). |

- **Set and valid**: the extension uses it instead of the user's choice. In the panel's
  Settings the address is shown, fixed, with "Set by your organization."; the user cannot
  change it (the extension refuses a change, not only the panel).
- **Set, but not a valid address** (not an address, or `http:` for a host other than
  `localhost`): the extension does not connect, to that relay or any other, and AI access
  cannot be turned on. The panel shows the address as set and says: "The server address
  set by your organization does not work: “<address>”. <why> AI access stays off until your
  organization corrects it." It does not fall back to the user's own address.
- **Not set** (or the browser has no policy for the extension): the user's choice, as
  without policy. A policy the browser fails to read for another reason changes
  nothing: the address seen last holds. If the extension has never read the policy
  (just installed or updated), the user's address holds until a read succeeds; the
  extension tries again every minute.
- **Changed or taken away**: the extension changes the relay as a user's change in
  Settings does: AI access goes off for the relay before, the AI apps paired through it
  are not paired with the new one, and the user turns AI access on and pairs again. Also
  when the policy changed while the browser was closed. Taken away, the user's own address
  (as it was before) applies again.

A second optional key, `browserControl` (a string), set to `"off"`, turns browser control
off: no levels in the panel, no `browser_*` tools and no "Never ask (YOLO)" (on when the
policy arrives, it goes off); the levels users chose stay
stored but are not used. Without it browser control is available, and each user still
chooses a level per site. `"off"` is the only value (Chrome's `chrome://policy` flags any
other). It is set in the same places as `relay`, below, under that name.

The relay must allow the extension's origin (`docs/self-hosting.md`, "Sites and allowed
origins"). The extension's ids:

| Browser | Id |
|---|---|
| Chrome (Chrome Web Store) | `jjhddplkjikmbpcobcnfebnglgjomfgh` |
| Microsoft Edge (Edge Add-ons) | `dajcihibbfmlghajafpckpgefkkjgogn` |
| Firefox (addons.mozilla.org) | `tab-mcp@ractive.ch` |

Where each browser reads it (deliver the registry value, the configuration profile or the
`policies.json` with Intune or your device management; the extension reads what the
browser shows in `chrome://policy`, `edge://policy` or `about:policies`). These forms
follow the browsers' documentation (cited in iteration 54 in the knowledge base). The
extension's tests give Chrome and Firefox a real policy, but through Chrome's policy test
page and a test Firefox's `policies.json`, not through these places, so check the first
rollout on one machine:

- **Chrome on Windows**: the string value `relay` (`REG_SZ`) under
  `HKLM\Software\Policies\Google\Chrome\3rdparty\extensions\jjhddplkjikmbpcobcnfebnglgjomfgh\policy`
  (or `HKCU`).
- **Chrome on macOS**: the key `relay` (a string) in the preference domain
  `com.google.Chrome.extensions.jjhddplkjikmbpcobcnfebnglgjomfgh`, from a configuration
  profile.
- **Edge on Windows**: the string value `relay` (`REG_SZ`) under
  `HKLM\Software\Policies\Microsoft\Edge\3rdparty\extensions\dajcihibbfmlghajafpckpgefkkjgogn\policy`,
  the form Microsoft uses for its own extensions' settings ("You can configure the
  registry using an enterprise deployment tool such as Intune, Configuration Manager, or
  Group Policy"); a value set through the Microsoft Edge management service in the cloud
  is not this one.
- **Edge on macOS**: Microsoft documents no form. Edge is Chromium, whose form is the
  preference domain `com.microsoft.Edge.extensions.dajcihibbfmlghajafpckpgefkkjgogn` with
  the key `relay`; check in `edge://policy` that it arrived.
- **Firefox**: the policy `3rdparty` → `Extensions` → `tab-mcp@ractive.ch` → `relay`. In
  `policies.json`:

  ```json
  {
    "policies": {
      "3rdparty": {
        "Extensions": {
          "tab-mcp@ractive.ch": { "relay": "https://tab-mcp.example.com" }
        }
      }
    }
  }
  ```

  On Windows the same under the registry key
  `Software\Policies\Mozilla\Firefox\3rdparty\Extensions\tab-mcp@ractive.ch` (value
  `relay`); on macOS in the preference domain `org.mozilla.firefox` (a `3rdparty`
  dictionary with `Extensions`, then the add-on's id), with `EnterprisePoliciesEnabled`
  set to true. Firefox needs no schema. It loads the policy into managed storage when
  it starts: a changed policy takes effect after a restart of Firefox.

Chrome and Edge load policy changes while they run, at their own intervals; "Reload
policies" in `chrome://policy` or `edge://policy` loads them at once, and the extension
follows (AI access goes off for the relay before; the user turns it on again).

The manifest's `storage.managed_schema` (`src/managed-schema.json`) describes the setting
for Chrome and Edge, which pass on only values that match it. Sources: DEC-238 in the
knowledge base (`kb/decision-log.md`).

## In Firefox

Firefox has no WebMCP. The Firefox build gives every page `document.modelContext` as the
page starts loading, from its content script (`src/firefox/webmcp.ts`, DEC-188), so pages
that register their tools wherever the API exists (Shopify's storefronts, Mintlify, GitBook
and ReadMe docs, pages with the MCP-B or W3C polyfill) register them in Firefox too, and
the extension offers them to the AI app as in Chrome. A page can therefore tell that the
extension is installed: the API is there where Firefox has none, and it behaves as this
extension's (accepted, 2026-11-16; `PRIVACY.md`). Without access to all sites, a click on
the icon gives the extension that one page (Firefox ends the grant at every navigation, a
reload too); while AI access is on, the content script then installs WebMCP late and the
page hears `tab-mcp-webmcp`, so a page with the client library offers its tools
(DEC-223).

It is on
[addons.mozilla.org](https://addons.mozilla.org/firefox/addon/tab-mcp-browser-extension/)
(add-on id `tab-mcp@ractive.ch`; 0.2.0 went in by hand, every release from 0.3.3 on
through the release workflow). A release builds
`tab-mcp-browser-extension-firefox-<version>-store.zip` (minified, no source maps) and the
source archive `tab-mcp-<version>-source.zip` AMO's reviewers build it from, and publishes
both there (DEC-195, "Releases" below).

Installed from addons.mozilla.org ("Add to Firefox"), go on at step 4: the hosted relay,
the default, admits it. Steps 1 and 2 are for a build made from this repository, step 3
for a relay of your own.

1. `bun scripts/build.ts --firefox` builds it into `dist-firefox/` (Firefox 140 or later).
2. Firefox: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** →
   `dist-firefox/manifest.json`. (Or `ff-rdp launch --temporary-addon dist-firefox <url>`.)
   **Reload** keeps its UUID and storage, and with them the AI app's pairing (checked
   in Firefox 160: `storage.local` and IndexedDB). **Remove** and loading it again is a new
   installation: a new UUID and empty storage, so the AI app has to pair again, unless
   `extensions.webextensions.keepUuidOnUninstall` and
   `extensions.webextensions.keepStorageOnUninstall` are `true` in `about:config`. A
   temporary add-on is gone when Firefox quits; the two prefs are meant to keep it the
   same when loaded again (not checked for a quit). Open pages keep their WebMCP tools across a reload or update of the
   extension: the polyfill keeps them in the page, and the new content script, put into
   every open page at once, takes them over (DEC-188).
3. A relay that admits Firefox extensions. Firefox's origin, `moz-extension://<UUID>`, is
   made up for each installation, so a relay admits all Firefox extensions or none
   (`moz-extension://*`, relay 0.11.0, DEC-189). The hosted relay
   (`https://tab-mcp.ractive.ch`, the default) does since 2026-11-16; or run one locally:

   ```sh
   NODE_ENV=development TAB_MCP_PUBLIC_URL=http://localhost:8080 \
     TAB_MCP_ALLOWED_ORIGINS='moz-extension://*' TAB_MCP_STORE=memory \
     bun packages/tab-mcp/src/main.ts
   ```

4. Click the tab-mcp icon: the sidebar opens. For a local relay, set it under **Settings**
   (`http://localhost:8080`). Then **Give access to all sites** (Firefox asks): only then does
   every page get WebMCP as it loads; a click on the icon comes after the page looked for it
   (except for a page with the tab-mcp client library, which looks again, DEC-223).
5. Reload the page with the tools, turn on AI access, and add the address the sidebar shows
   (`<relay>/s/tab-mcp-extension/mcp`) to your AI app
   (`claude mcp add --transport http tab-mcp-browser-extension <address>`), with the
   pairing code from the sidebar.
   The "Fill in the code for me" switch works as in Chrome (Firefox asks for the relay's site);
   its notification has no buttons, so a click on it opens the panel, where Allow is (in a
   small window of its own: Firefox opens the sidebar only from the toolbar button or a
   click in the extension's pages).

Browser control works the same in both but for this, by design:

| | Chrome | Firefox |
| --- | --- | --- |
| A click on a link to a new tab | Chrome opens the tab, and the answer names it. | Firefox blocks a tab opened without the user's own click; the extension opens the link's address itself, and the answer names the tab. |
| The same, where the page changes the link's address during the click | The tab is there already: the answer names it and says that its address was not the one checked. | It is not opened: the address is not the one checked. The answer says so. |

**While developing**, `bun scripts/firefox-dev.ts [URL] [--headless] [--port N]` does steps 1,
2 and the host access in one: it builds `dist-firefox-dev/` with host access granted at
install (`--all-sites`), and starts Firefox through [ff-rdp](https://github.com/ractive/ff-rdp)
with the build as a temporary add-on and one kept profile (`TAB_MCP_FIREFOX_PROFILE`, else
`~/.cache/tab-mcp/firefox-dev-profile`) that has the two prefs above. Every launch then has
the same UUID and storage, so the AI app stays paired; running it again rebuilds and
replaces the running Firefox. With `--reload` it rebuilds and reloads the add-on in the
running Firefox instead (`ff-rdp addon reload`, ff-rdp 0.4.4 or later): the tabs stay open,
and their pages keep their tools, which is what an update does to them. ff-rdp's commands
reach it with `--port N` (6000 by default).

**For addons.mozilla.org**, `bun scripts/build.ts --firefox --store --zip` builds
`dist-firefox-store/` (no source maps, no host access at install) and packs
`tab-mcp-browser-extension-firefox-<version>-store.zip`, with the same checks as the Chrome
store zip. The scripts are bundled and minified, so the listing needs the source as well:
the repository at that commit, built with `bun install` and that command.

`bun scripts/build.ts --firefox --test` builds the end-to-end tests' build (host access at
install, the panel opened in a tab at install). `bun test/firefox-sites.ts` loads real
WebMCP sites with it and lists the tools each registers (needs the network).

## Releases

A tag `extension-v<version>` on main (the version in `package.json`) builds the store zip,
the Firefox store zip and the source archive, creates the GitHub release with them and
then, after the owner's approval in each store's environment, publishes them to the
Chrome Web Store, Microsoft Edge Add-ons and addons.mozilla.org
(`.github/workflows/extension-release.yml`). The release job attests the zips' build
provenance; check a release's zip with
`gh attestation verify tab-mcp-browser-extension-<version>-store.zip -R ractive/tab-mcp`. The
publish jobs take only zips that verify: the Chrome job packs the store zip into a CRX
signed with the item's verified-upload key, the Edge job uploads it as it is, the Firefox
job uploads the Firefox zip with the source archive; each submits for review. The
"Extension publish" workflow repeats a store's publish by hand, for a release whose
publish failed. The attestation covers the GitHub release's zip and the upload, not the installed
extension: the Chrome Web Store signs what it serves itself. The owner's setup, the listing, the permission justifications and the review notes:
`kb/operations/chrome-web-store.md`. The listing's screenshots are in `assets/store/`;
`bun scripts/screenshots.ts` takes them again (Chrome for Testing, `CHROME_PATH`).

## Tests

- `test/unit.test.ts`: manifests, the key's id, reading a page (one `getTools()` shared
  by the reads of a second, a new one after `toolchange` and for a call), the tool, the
  refusals.
- `test/build.test.ts`: the store build has no key, no `host_permissions`, no source
  maps and no test hooks; its zip lists the build's files; a build with any of these is
  not packed; `--zip` needs `--store`.
- `test/panel.test.ts`: the side panel's AI app card (the next step, the address only
  while pairing, the first look, Disconnect only while connected), "How do I add it?" and
  its Copy buttons, its clicks (Disconnect's double click, the switch), the tool rows'
  badges and "Always allow all tools on <host>", the tab card's texts (an unreadable tab, no tools), the
  labels and live regions of `index.html`, a question's countdown and its end, the AI
  access switch's glow (on while a call runs, held 5 s after, gone at once with the
  connection, calls that overlap).
- `test/recent.test.ts`: "Recent activity" in the worker (`src/worker/recent.ts`): 100
  kept and the oldest dropped, each way a call ends, a note bound to its own call, the
  ends of a connection that went, other people's text (long, markup, invisible and
  control characters) cut to one line, no storage API. `test/sidepanel.test.ts` and
  `test/connection.test.ts` cover the section in the panel (closed at first, the list
  asked for only when it opens, order, count, the empty line, each outcome's words,
  text never as HTML) and the worker's side (the count in the state, the list and its
  changes only to a panel that has it open, nothing stored).
- `test/contrast.test.ts`: the panel's look (`kb/design/extension-look.md`). Every pair
  of colours the style sheet uses, from its two token blocks (light and dark): text at
  least 4.5:1, edges, dots and the switches' parts at least 3:1; the badge's colours
  (`src/look.ts`); and the style sheet's rules: every colour is a token, none is unused,
  nothing is dimmed by opacity (but the glow's halo), no hover reaches a button that
  takes no click, no button is amber, one focus ring, reduced motion stops every
  transition and the halo's breath, forced colours name every state. A new colour or
  pair goes into the test's table first.
- `test/worker.test.ts`: who may send the service worker what (only the side panel's
  port gives commands; a content script can only say its page's tools changed), the
  questions (notifications, the guard, late clicks, a click on the body and a panel
  Chrome refuses, cut arguments, the panel, the time limit), invisible characters, the
  address secret's storage, the tools left out and the sites allowed (DEC-245), the panel's status
  while the relay is out of reach, the calls running for the glow (the panels told when
  the first starts and the last ends), a panel's messages across the worker's start (their
  order, a failed start, a panel gone before it), a bundle without dynamic `import()`.
- `test/never-ask.test.ts`: "Never ask" in the worker (`src/worker/never-ask.ts`): on only
  with AI access, no policy and the access to all sites, read back in the same session, off
  whenever the storage cannot be read, an "off" that comes while it is being turned on.
  `connection.test.ts`, `control-host.test.ts` and `control-frame.test.ts` have what ends it,
  `worker.test.ts` who may turn it on, `sidepanel.test.ts` the warning and the strip,
  `decision-table.test.ts` its column of the table, and `test/never-asking.ts` the
  scenarios run in both browsers (`extension.browser.test.ts`,
  `firefox-reading-smoke.browser.test.ts`).
- Browser control is tested in three tiers; a new case goes into the lowest one that can
  see what it is about.
  1. **happy-dom, no layout** (`test/control-*.test.ts`, `hover.test.ts`,
     `pointer.test.ts`): the words, fields, outline, risk reasons, steps, diff and waits,
     one file per module or matter, most with their pages from `test/control-dom.ts`; and the worker's
     side with a page of the test's own (`control-worker`, `-host`, `-tools`, `-panel`).
     `decision-table.test.ts` is the approved table of what asks and what is refused.
  2. **The engine in a real page, no extension** (`test/engine-cases.ts`, on
     `engine-page.ts`): `control.js` in a world of its own in the page, called as the worker
     calls it. What needs layout, shadow roots, frames, the browser's focus or a real click.
     The same cases run in Chrome (`engine.browser.test.ts`) and Firefox
     (`firefox-engine-smoke.browser.test.ts`), on every pull request.
  3. **Through the tools** (`test/reading.ts`, `acting.ts`, `never-asking.ts`): the AI app,
     the relay, the worker, the panel's questions, the frame and its Stop. In Chrome all in
     `extension.browser.test.ts`, in Firefox in `firefox-reading-smoke.browser.test.ts` and,
     in the full run, `firefox-control-full.browser.test.ts`.
- The scripted benchmark of browser control (in `extension.browser.test.ts`, Chrome):
  `test/bench/bench.ts` has a budget in characters per answer, `test/bench/tasks.ts` the
  calls an ideal AI app needs per task. The test fails when a task needs more calls than
  recorded, and when it needs fewer, so that the record follows.
- The browsers' error messages the worker reads by their text (`src/worker/browser-errors.ts`)
  are provoked in Chrome and Firefox (`browserErrors` and `documentErrors` in
  `test/acting.ts`): a browser update that words one anew fails there.
- `test/bridge.test.ts`: the bridge's names (also one that becomes the extension's own),
  descriptions, schemas (a parameter called `pattern`), results (the image budget, a
  tool that navigates), the origin checked against Chrome's, why a call did not run, and
  how its tools follow the page.
- `test/extension.browser.test.ts`: the test build and the store package in Chrome for Testing 156 or
  newer (`CHROME_PATH`), the side panel opened by a real click on the icon, a relay in
  the test process, an MCP client calling `page_info`, `webmcp_tools` and the page's
  tools (the look: nothing past the panel's edge at 345, 360 and 420 px, each scheme's
  colours as computed, both switches' contrast; confirmation in the panel, the AI access
  switch's glow while a call runs and its hold, "Recent activity" after a read-only and a
  declined call, cancellation, `toolchange`, a forged
  `document.modelContext`, a tool that takes the tab to another page, "Always allow all tools on <host>")
  across navigations and tab switches; a `toolchange` read with one `getTools()`, and
  none with AI access off and the panel closed; with the panel closed
  (tools still run, questions as notifications, a panel closed during a question, a click
  on a notification's body where Chrome refuses the panel, reopening it) and after a restart of the same profile (the same address connects
  again by itself; with the relay out of reach the alarm is set and the panel says it
  retries). `TAB_MCP_E2E_IDLE=1` adds a two-minute check that the service
  worker keeps running on a quiet connection and stops once AI access is off. Pages are served
  through the DevTools Protocol on made-up https origins. They take a few seconds and
  run in CI on every change. Locally: `bun run test:browser extension` (every file named
  `*.browser.test.ts` runs only with `bun run test:browser`, never in plain `bun test`).
- `test/fill.test.ts`: filling in the code on the relay's page: which page is one (top
  frame, `/authorize`, its own app, a code field), who may speak for it (the relay's
  exact origin; a look-alike, a frame, another extension), the question and its
  notification, Allow, Don't allow, a timeout, the page going, the AI app connecting
  meanwhile, AI access off, the setting off, too many questions, one more fill for the
  same request only and no third, the code taken despite a clock ahead, the content
  script's registration and the panel's line. `test/fill.browser.test.ts` and
  `test/firefox-fill-smoke.browser.test.ts` (Firefox's gesture rule and senders without
  `origin`; Always allow in `-full`, the full run's) do it end to end in Chrome for Testing and Firefox
  with a relay and an OAuth client (`test/oauth.ts`): off by default, turned on with a
  real click, a look-alike on another port gets no question, Don't allow then typing by
  hand, the tab closing, Allow pairs the AI app, AI access off (also while a question
  waits), Stop. Chrome's prompt for the relay's site is not tested: the test builds
  have access to all sites at install.
- `test/extension-signin.browser.test.ts` (Chrome for Testing),
  `test/firefox-signin-smoke.browser.test.ts` (every pull request) and
  `test/firefox-signin-full.browser.test.ts` (the full run): the sign-in at the relay end
  to end, with a relay of this repository in the test process and its fake providers
  (`test/signin-relay.ts`, the relay's `test/signin-fixture.ts`). The panel's button, the
  browser's own tab at the relay's `/signin`, the provider, the relay's callback and
  `signin.html`: signed in, this browser listed, the tab closed; Sign out; the provider's
  refusal on the page and in the panel, the tab left open; the tab closed before the
  provider answered; two browsers of one account listing each other (in Chrome also a
  pin in one named "A tab in …" in the other, and Unpin there). The smoke file has the
  sign-in and Sign out only.
- `test/hosted.ts` (by hand): the development build connects to the hosted relay and
  shows an address and a pairing code.
- `test/notifications.browser.test.ts` (macOS): a question-like notification of the test
  build works and never reaches the desktop. Every test Chrome starts without its macOS
  notifications (`test/browsers.ts`); the Firefox test build records its notifications
  instead of showing them (`src/worker/notifications.ts`, test build only).
- `test/firefox-smoke.browser.test.ts` (every pull request) and
  `test/firefox-full.browser.test.ts` (the full run, browser-full.yml): the Firefox test
  build in Firefox 140 or newer (`FIREFOX_PATH`, else the pinned test Firefox in
  Puppeteer's cache; skipped without it) over WebDriver BiDi (`test/firefox.ts`, a
  temporary add-on; harness `test/firefox-e2e.ts`): the same test page registers its tools
  with the extension's `document.modelContext` as it loads, and a relay and an MCP client
  list, call, confirm (the AI access switch glowing meanwhile and for the hold after;
  "Recent activity" listing a read-only and a declined call),
  cancel and follow them (`toolchange`, a signal's abort, a page
  replacing the getter), notifications as Firefox has them, an extension reload, the
  client library; in the full run, the event page outlasts Firefox's idle timeout with
  the panel open and closed. The panel's Firefox words, the arguments check, an MCP
  result, the hints and the polyfill's limits are unit tests (`sidepanel.test.ts`,
  `unit.test.ts`, `bridge.test.ts`). Pages on http://localhost. `test/firefox-sites.ts`
  (by hand, the network): real sites.

## Licence

MIT, see the repository's `LICENSE` and `AI_NOTICE`. The build's `LICENSES.txt` lists
what it bundles.
