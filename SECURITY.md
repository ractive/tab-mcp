# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub:
[Report a vulnerability](https://github.com/ractive/tab-mcp/security/advisories/new)
(repository → Security → Advisories → Report a vulnerability). Do not open a public
issue, pull request or discussion for a security problem.

In the report, give:

- the package and version (`@ractive-ch/tab-mcp`, `@ractive-ch/tab-mcp-client`, the
  Docker image tag, or the tab-mcp browser extension, with the version shown
  at `chrome://extensions`);
- what an attacker can do, and what they need first;
- steps to reproduce, or a test.

The report stays private between you and the maintainers while it is discussed and
fixed in the advisory.

## Supported versions

Only the newest release of each package gets security fixes; a fix
comes as a new version, not as a patch to an older one.

| Package | Supported | Not supported |
|---|---|---|
| `@ractive-ch/tab-mcp` (npm), `ractive/tab-mcp` and `ghcr.io/ractive/tab-mcp` (Docker) | 0.16.0-rc.1 | older versions |
| `@ractive-ch/tab-mcp-client` (npm) | 0.25.0 | older versions |
| tab-mcp browser extension (Chrome, Edge and Firefox stores) | 0.5.1 | older versions |

## Connecting an AI app to a page means trusting the page

**Connecting your AI app to a web page means trusting that page, as with any MCP
server.** The page decides which tools exist, how they are described and what they
return. A page can describe a tool in misleading ways, or return text that steers your
AI app into doing something you did not ask for. tab-mcp cannot judge whether a page is
honest.

- Connect only pages you trust. The relay's pairing page names the AI app that is
  connecting and the app of the address, not the page: an address is the same for every
  page of an app. The code decides which page you connect, so type only a code from a
  page you opened yourself, and check the AI app before you type it.
- Type a pairing code only for an AI app you started yourself, and never read the code
  out to anyone: whoever has a valid code can connect their own AI app to your page.
- If a page says that another tab or program took it over and you did not open it
  in another tab or window of the same browser, choose "Disconnect all apps": someone may have copied what the page
  keeps to connect, and your AI apps would use them.
- Disconnect AI apps you no longer use, in the page's "Connect your AI app" dialog.

A page that also registers its tools with the browser's
[WebMCP](https://webmachinelearning.github.io/webmcp/) (the client library does so by
default, unless the page sets `webmcp: false`) offers them to agents in your browser
without pairing; which agents may
call them is the browser's decision. Every tool the page registers goes there, tools
that change something included, unless the page keeps it from WebMCP (`callers`, or `webmcp: false` for all). The
page does not ask you before such a call: a tool it marks as consequential or
destructive goes there marked consequential, for an agent that heeds the hint to ask you
in its own chat, and only the page's own code (`onConfirm`) can refuse a call; a call
the tab-mcp browser extension asked you about runs as you allowed it there
([threat model](docs/threat-model.md), A14).

A relay accepts pages only from the origins its operator lists. This keeps other
websites from using a well-known relay's address to look trustworthy. It does not make
a listed page trustworthy.

## What the relay sees

The relay operator can read every tool argument and result, because TLS ends at the
relay. The relay does not log or store them. If you do not want to trust a relay's
operator, run your own relay: see [self-hosting](docs/self-hosting.md).

## More

- [Threat model](docs/threat-model.md): assets, attackers, mitigations and the risks that
  remain.
- [Configuration](docs/configuration.md): the safe defaults and the open-relay warning.
