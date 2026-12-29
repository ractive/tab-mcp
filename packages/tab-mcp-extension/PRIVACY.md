# tab-mcp browser extension: privacy policy

The tab-mcp browser extension passes the WebMCP tools of the page in front (or of a tab the user
or the AI app pinned) on to an AI app the user connects, through a tab-mcp relay, and lets
that AI app open pages in that tab and, on sites the user lets it, read and operate
them (browser control, below). This page
says what the extension reads, stores and sends. It is published by Jean-Pierre Bergamin,
Zurich, Switzerland (james@ractive.ch), and online at
https://ractive.ch/tab-mcp/privacy/#chrome.

## What it reads

Only tabs the user gave it, and only pages of http(s) sites (no `file:` pages, no
Incognito tabs): the tab where the user clicked the extension's icon (in Chrome and Edge
until that tab goes to another origin, example.com and www.example.com being two
origins; in Firefox until it goes to another page, a reload included), or every tab after the user clicked "Give access to all sites". From such
a tab it reads the page's address (with its query and fragment, as the browser shows it),
title and language, and the tools the page registered itself with WebMCP
(`document.modelContext`): their names, titles, descriptions, input schemas and
annotations (such as read-only). When the AI app asks which tabs it may use
(`list_tabs`), it reads from the browser the address and title of each such tab; the
browser shows it those of no other tab (the extension has no `tabs` permission), so of
the others it only counts them. Apart
from that, what the page's own tools return when the AI app calls them, and the two
cases below (a page that uses the tab-mcp library, and the relay's pairing page with
"Fill in the code for me" on), it reads nothing of the page, unless browser
control is on for the site (below): no page text, no form
fields, no cookies, no screenshots. It
reads no browsing history, with one exception: when the AI app asks to go back or forward
in the tab, it checks, in the page, whether the page before or after is on the same
origin (and its address if so), and how many entries the tab's history has; that stays
in the browser.

After the user clicks "Give access to all sites", every https page (and localhost) can
tell that it is installed. Where the browser has no WebMCP of its own (Firefox, and
Chrome or Edge without their WebMCP flag or a site's origin trial), the extension then
gives each page `document.modelContext` and `window.toolManager` as it starts loading,
so that it can register its tools. Where the browser has its own, the extension adds
`navigator.modelContext` over it as the page starts loading, for pages written to
earlier drafts of WebMCP, which had it there, and `window.toolManager`, for pages written
to the newer one. While AI access is on, a page in a tab the user gave it by clicking its icon
gets it too, at that moment (in Chrome and Edge also each later page of the same origin
in that tab, when the extension reads it), and is told so with a page event, so that a
page with the tab-mcp library offers its tools then; such a page can tell that the
extension is installed and that the user gave it this tab, and when. While AI access is
off, a click puts nothing into the page that it could see: no WebMCP, and no message. A page's
script can see that the API is there and, from how it behaves, that it is this
extension's. It learns nothing else from it: not who the user is, not the relay, not the
AI app. A page that uses the tab-mcp library learns more, as the next paragraph says.

A page that uses the tab-mcp client library and offers its tools to agents in the
browser announces that to the extension (any page script could pretend to). With the
library 0.23.0 or later a page offers them unless it sets `webmcp: false`; with an older
version only when it set `webmcp: true`. Such a page,
and only such a page among those the extension may read (in every tab, not only the one
in front), learns from the extension while it is open and AI access is on: the
extension's name, that AI access is on, and the names and verified hosts of the AI apps
connected to the extension. While AI access is off, the extension answers no page and
sends it nothing. A page can still see that the extension is installed where it gives
the page WebMCP, or `navigator.modelContext` and `window.toolManager` over the browser's own, as the page loads
(with access to all sites, above), and could try to time
its own events, which the extension still listens to. A page it told that AI access is
on is told once that it went off. Right before one of its own
tools runs for one of those AI apps, it also learns that tool's name, the arguments the
page gets anyway, and which of those AI apps made the call: for a call the user allowed
in the extension, so that the page does not ask the user a second time; for any
other tool, which the extension runs without asking (it asks only before the tools the
page marks to confirm), so that the page answers that
AI app with the whole result, pictures included. When that call is over, the
page is told that too, also after AI access went off. It learns nothing else: not who
the user is, not the relay, not the extension's address, not other tabs. This
reaches the page inside the browser; the page's script can send it on to its site, and
what the site does with it is under that site's own privacy policy. From the page the
extension reads only what it announced: the library's version, its app id and the names
and hosts of the AI apps connected to the page directly, which the panel shows and which
stay in the browser.

After the user turns on the "Fill in the code for me" switch (off by default, also with
access to all sites), the extension sees the pairing page of the relay the user chose, and only that
page of it (`<relay>/authorize`). There it reads three attributes of the pairing form
(the app the AI app asks to connect to, the AI app's name and its host, which the relay
put there for this) and the form's hidden request id (the relay's id of that sign-in,
so that it can tell a page shown again after a wrong code from a new one). It reads
nothing else of that page. While AI access is on, it asks the user whether to connect
that AI app, and only after the user's Allow it writes its own pairing code into the
form's code field and submits the form, as the user would by typing it; for an AI app
whose host the user chose "Always allow" for, it does so without asking and tells the
user each time. The code goes to the relay, which already knows it; nothing else leaves
the browser, and nothing of the page is stored. The extension stores only that the user
turned this on, and for which relay, and the hosts chosen for "Always allow" (see
below); or, when it went off because the user took the relay's site away in the
browser's settings, for which relay, so that the panel can say why it is off.

## Browser control

The user chooses per site, in the side panel, what AI apps may do there: only use the
page's own tools (the default), also read the page, also click and type with a question
before every step, or also click and type with a question only before steps that look
risky. A call on a site below the level it needs asks the user first, in the side panel
or a notification ("Allow once" for that call, or "Allow on <host>"); without the user's
yes nothing of the page goes to the AI app. For a call that wants to click or type, the
extension reads in the page, if it has the site's access, what the steps act on, to show
them to the user in that question. On a site at the second level or higher (or allowed
once), and only while AI access is on, the extension reads the page when the AI app asks:
the text and elements you can see (buttons, links, form fields and what is in them; the
values of the fields it recognises as password, payment card or one-time code fields
left out, as are, in the tab addresses it reports, the values of query parameters named
as passwords or card numbers) and, once the user clicked "Allow screenshots" in a
screenshot's question in the side panel or "Give access to all sites" in Settings (or on a
tab the user clicked the extension's icon on), a screenshot of the part of the page the tab
shows, which shows everything visible there, card fields included. "Allow screenshots"
gives the extension access to all sites, as "Give access to all sites" does: the browsers
let an extension take screenshots with no narrower access. Screenshots are still taken
only on sites at the second level or higher, when the AI app asks.
That is whatever the page shows, personal or not.

On a site at the third or fourth level (or allowed once) it also clicks, types, chooses,
presses keys and scrolls in the page as the AI app asks, signed in as the user is there,
and after each action reads what changed in the page for the AI app. It asks the user
first before every action at the third level, and before actions that look risky at the
fourth, and never types into or chooses in the fields
it recognises as password or payment card fields (a one-time code only after asking). When
one of its actions would send a form with GET that puts such a field's value into the
address, it stops the submission or refuses the action; a page's own script can still
send such a form.
While it acts, a frame with a Stop button marks the page; the page can tell that
something acts in it (from the frame and the actions' events), not which AI app.

"Never ask (YOLO)", a switch under these levels that is off by default, lifts these limits while it
is on: the AI apps the user connected may then read, screenshot, click and type on every
site the user can open, and use every tool a page offers, without a question. The user turns
it on in the side panel, after a warning, and gives the extension access to all sites for it.
Typing into the fields it recognises as password or payment card fields stays refused, and
the sites named below stay closed to browser control. The AI apps are told that it is on.
It goes off when the user turns it off, presses Stop, disconnects all AI apps, turns AI
access off, takes the access to all sites away or quits the browser.

What it reads goes only through the relay the user chose to the AI app; nothing of it
is stored. The extension stores the sites the user put above the first level, with their
level, and asks the browser for access to each, which also lets AI apps see that site's
tabs without a click. An access asked for a call the user allowed once is given back when
the call ends. It does
not work on the relay's site, the connected AI apps' own sites, AI vendors' consoles, the sign-in
and consent pages of the big identity providers (Google, Microsoft, Apple, GitHub,
GitLab) and OAuth sign-ins on any site, and known password manager vaults. An organization can turn browser control off by policy.

## What it stores

In the extension's own IndexedDB in the browser, used by its service worker only (the
pinned tab's id and "Never ask" alone in the browser's session storage, as said below):

- the address of the relay the user chose (by default `https://tab-mcp.ractive.ch`);
- where an organization set the relay's address by policy, that address, which the
  extension reads from the browser's managed storage (`storage.managed`) and uses
  instead of the user's, so that it notices when the policy changes;
- whether AI access is on, and whether another tab or program took its place at the
  relay;
- for each relay it connected to, a random secret that identifies this installation to
  that relay (the address the AI app is given is the same for every installation; the
  secret is what tells them apart);
- the AI apps connected to it, as the relay last listed them: for each, the relay's id of
  its grant, the name the AI app gives itself, its verified host (for example
  `claude.ai`), the name the user gave it and the browser it was connected with (for
  example "Firefox on macOS"), so that the panel can show them while AI access is off; replaced by the
  relay's list whenever it connects, emptied by "Disconnect all AI apps" and when the relay
  changes;
- the tools the user left out, per site ("Offer" off): the site's origin and the tool
  names; and the sites all of whose tools the user allowed to run without asking, those
  the site marks to confirm included ("Always allow all tools on <host>"): their origins;
- the sites the user put above the first level of browser control: each site's origin,
  when it was set, its level (read; click and type with a question before every step;
  click and type with a question before risky steps), and whether the extension asked the
  browser for its access;
- while a tab is pinned (where AI apps' calls go), the browser's id of that tab (a
  number, nothing of its page), kept in the browser's session storage
  (`storage.session`), which the browser empties when it starts again;
- while "Never ask (YOLO)" is on, that it is on and since when, in the same session storage
  and nowhere else;
- with "Fill in the code for me" on, the relay it is on for; when it went off because the
  user took the relay's site away in the browser's settings, that relay instead, for the
  panel's note;
- with "Fill in the code for me" on, the AI apps' hosts the user chose "Always allow"
  for (for example `claude.ai`) and the times of the last fills without a question (at
  most the last 3 per host, for the limit of 3 in 10 minutes); forgotten when the
  setting goes off or the relay changes;
- while the browser is signed in at the relay (below): the provider (Google, Microsoft
  or GitHub) and the verified e-mail address the panel shows after "Signed in as" (for
  a sign-in made before groups were e-mail addresses, which only an installation from
  that time still has, the account's name it was given then), and
  the relay's random ids of the browsers of the address's group it has seen, and, where
  the relay offers auto-connect, the Issuer URLs of the organisations the group allows
  and of those through which an AI app connected already (so that a browser that
  joined, an organisation allowed or an AI app that connected while this one was off is
  announced), and the notice that names them, until it is dismissed;
  forgotten at sign-out, at "Disconnect all AI apps", when the relay says the browser is no
  longer signed in (also by a session that names no sign-in of it), and when the relay
  changes. None of it is sent anywhere.

None of this is synced to a Google account or kept outside the browser, and removing the
extension deletes it. The grants the relay holds for connected AI apps end when the user
disconnects an AI app, and 90 days after it connected at the latest.

## What leaves the browser

To the relay the user chose, and only while AI access is on:

- the connection to the relay and the connecting of an AI app (the relay stores a grant for
  each connected AI app, with the name the user gives it, if any, and the browser and system
  it was connected with, such as "Firefox on macOS"; see the relay's own policy below);
- what the connected AI app asks for: the address, title and language of the tab AI
  apps work in (the tab in front, or the pinned tab), or of another tab the extension
  may read that the AI app names (`page_info`; the address with its query and
  fragment, so a link that carries a token in it is sent as it is), the list of its
  WebMCP tools (`webmcp_tools`), for each tool call the tool's name, the arguments the
  AI app sent and the page's result, and after the AI app opened a page in the tab,
  went back or forward or reloaded it, or a page tool took the tab to another page, the
  same as `page_info` for the new page;
- when the AI app lists the tabs (`list_tabs`): the address and title of every tab the
  extension may read (with "Give access to all sites", every http(s) tab of the
  browser's normal windows), which one is in front and which one is pinned, and of the
  other tabs only how many there are. The browser gives the extension nothing else of
  a tab it may not read, and nothing of such a tab is sent;
- on a site above the first level of browser control, or allowed once (above), and on every
  site while "Never ask" is on: what the AI app asks to read there (the
  page's elements and, after "Allow screenshots" or a click on the icon, a screenshot of the tab), and after an
  action what each step did and what changed in the page.

The AI app can open pages in the tab AI apps work in, or in another tab the extension
may read (`navigate`, `go_back`, `go_forward`, `reload`). A page tool that the page marks to confirm (`consequentialHint`) runs only after the
user allowed it, each time, in the side panel or a notification, or after the user allowed
all tools of that site, or while "Never ask" is on; the page's other tools run when the AI app calls them, and the AI
app decides whether to ask the user. A navigation to another origin runs only after the user allowed it, each time, or while
"Never ask" is on;
a navigation on the page's own origin runs without a question, as a link on the page
would. The relay passes the requests and
results between the extension and the AI app; the AI app's own privacy policy applies to
what it does with them.

The hosted relay `tab-mcp.ractive.ch` is run by the same developer. What it passes on,
stores and logs: https://ractive.ch/tab-mcp/privacy/. A relay the user runs or chooses
themselves has its operator's policy.

To a page that uses the tab-mcp client library, inside the browser (see "What it reads"
above), only while AI access is on: the extension's name, that AI access is on, the
names and verified hosts of the AI apps connected to the extension, and right before
each call of one of the page's tools for such an AI app (one the user allowed in the
extension, or one it runs without asking), the tool's name, its arguments and which AI app made
the call; once AI access goes off, that it went off, and then only that a call
made before is over. The page's script can send this on to its site, whose own
privacy policy applies.

## Signing in at the relay

Only where the relay offers it, and only after the user clicks "Sign in with Google",
"Microsoft" or "GitHub" in the panel. In Firefox, the first sign-in asks the user's
permission to share personal and sign-in data (the e-mail address and the sign-in's
code, below); without it, the extension does not sign in. Taking it back later in
Firefox's add-on settings does not sign the browser out; Sign out does. The extension
opens a normal tab at the relay's own address, which sends the tab on to the provider (the extension reads no account of
the browser). What the user does there is between
the user and the provider, under the provider's privacy policy, as for any site's
"Sign in with …"; the extension sees none of it. The relay asks the provider only for
the account's verified e-mail address (Google: `openid email`; Microsoft: `openid
profile email`; GitHub: `user:email`, read-only access to the account's e-mail
addresses). The user is known by that address: every browser signed in with the same
verified address, with any of the three, is one group. An account without a verified
address cannot sign in. The relay sends the tab back to a page of the
extension's own, which takes the one-time code out of its address at once (out of the
address bar and the tab's back and forward entry; the browser's own history may still
list it, but the code works once, only for this extension's connection, is used within
seconds and expires after two minutes) and hands it to the extension, which sends it back to the relay over its
connection; only then is the browser signed in, and the tab closes. A GitHub account
with several verified addresses: that page lists them, the user chooses the one their
other browsers use, and the extension sends the one chosen to the relay; only then is
the browser signed in.

The relay sets one cookie for the sign-in (`tab-mcp-signin-…`, HttpOnly, SameSite=Lax, at
most 10 minutes), so that only the tab that opened the sign-in link can finish it; it
holds a random value and nothing of the user. The extension's sign-in page,
`signin.html`, is its only web-accessible resource, offered to https pages (and
localhost) so that the relay's redirect can reach it: a page can therefore tell that the
extension is installed, and learns nothing else from it.

What goes to the relay for it, beyond the connection itself: a name for this browser
("Chrome on macOS" by default, or what the user renames it to), shown to the group's
other browsers; the code; for GitHub with several addresses, the address chosen; the
user's renames and removals of the group's browsers, the names the user gives the AI
apps, the browser's id of a tab they pin and that they unpin (a number, nothing of its page); and,
while nothing is pinned only, that a window of this browser gained the focus (no address, no title, no tab), so that AI apps' calls
go to the browser in use. The relay sends back the e-mail address to show, once (and,
for GitHub with several, the list to choose from), and the group: its browsers' names,
the provider each signed in with and whether they are online, where calls go, and the
AI apps connected to all of them.

Auto-connect, where the relay offers it (Settings > Auto-connect): the user allows an
organisation's AI app (its Claude or ChatGPT) to reach all the browsers of the e-mail
address without pairing, by the Issuer URL its admin gives them, or by "Allow" on one
the relay's operator offers. The extension sends the relay that URL to allow it, or to
stop it ("Remove", "Stop auto-connect"); the relay checks it by reading the issuer's
public discovery document and keys from that URL, and sends the group's organisations
back to each of its browsers, with which browser allowed each. From then on the AI app
presents, at the relay, a statement signed by that organisation that names the user's
e-mail address, and gets a connection to the group of that address if one of its
browsers allowed the organisation and one signed in during the last 30 days. Nothing of
the browser goes to the organisation.

What the relay keeps: a keyed hash of the verified e-mail address (never the address
itself, the account's id or the name), which provider each browser signed in with, the
browser's name, when it signed in (a sign-in lasts 90 days), the group's setting of
where calls go, and the organisations it allows auto-connect from (their Issuer URLs,
when and by which browser each was allowed), until a browser removes one or the
group's last browser signs out. The hosted relay's policy says
more: https://ractive.ch/tab-mcp/privacy/. A browser's own tabs never reach another
browser of the group.

## What it does not do

- No analytics, no tracking, no advertising, no crash reports.
- No data is sold or given to third parties, other than the relay and the AI app the user
  chose, as above, the sign-in provider the user chose, which sees the user's sign-in
  there, an organisation the user allowed auto-connect from, whose AI app then reaches
  the user's browsers as a connected AI app does, the relay's host (for the hosted relay bunny.net), and a page that uses
  the tab-mcp library, which learns what the handshake tells it (above).
- No use of the data for anything but passing a page's tools to the user's AI app,
  opening pages in the tab for it, reading and operating pages on the sites the user
  lets AI apps read or operate, and telling a page that uses the tab-mcp library which
  AI apps reach its tools, and none to determine creditworthiness or for lending.
- No remote code: all the extension's code is in its package, and no tool runs code an
  AI app sends.

## Questions

Open an issue at https://github.com/ractive/tab-mcp/issues.
