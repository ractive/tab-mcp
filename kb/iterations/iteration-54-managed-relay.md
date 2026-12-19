---
type: iteration
title: "Iteration 54: the relay address by policy"
status: in-progress
description: >-
  A company IT department that runs its own tab-mcp relay sets the browser extension's
  relay address by policy when it allows the extension (Intune; Chrome, Edge and
  Firefox on Windows and macOS). One setting, `relay`, in the extension's managed
  storage: valid, it replaces the user's address and the panel shows it fixed; not
  valid, the extension does not connect and the panel says why; changed or taken away,
  the relay changes as a user's change does. Decision DEC-238.
timestamp: 2026-12-16T21:00:00+01:00
tags: [iteration, extension, enterprise, relay]
---
# Iteration 54: the relay address by policy

The owner, 2026-12-16: a company's IT department runs its own relay and wants to set
the extension's relay address by policy when it allows the extension through Intune
(Edge, Chrome, Firefox; Windows and macOS). Only one setting for now, `relay`; nothing
else (no sign-in switch). Decision: DEC-238.

## The design

- **Managed storage.** The manifest's `storage.managed_schema` names
  `managed-schema.json` (one string property, `relay`), in the Chrome/Edge build only:
  Firefox needs no schema, and it warns about the key when it loads the extension
  ("Warning processing storage: An unexpected property", seen by the owner on
  2026-12-17; web-ext lint did not). Chrome and Edge read the policy from `3rdparty` (registry, or a
  configuration profile on macOS) and pass on only values that match the schema;
  Firefox from its `3rdparty` → `Extensions` → `tab-mcp@ractive.ch` policy.
- **The worker** (`src/worker/managed.ts`) reads `storage.managed.get("relay")`. A get
  that rejects or throws (no policy: Firefox rejects then; no managed storage) is "not
  set"; `null` or a missing key too. A string is trimmed and checked with `relayProblem`.
  - Set and valid: the relay, whatever the user chose. The user's address stays stored.
  - Set and not valid (also an empty string, or not a string): no connection to any
    relay; "connect", the alarm's keep-up and "Disconnect all AI apps" (which connects)
    are refused; the panel's problem line says why. No fallback to the user's address.
  - A change (`storage.onChanged`, area `managed`, read again through the panel
    commands' queue) goes the way of the user's change in Settings: AI access off for
    the relay before, `#useRelay` (grants, sign-in, fill-in reset), and the user turns
    AI access on. Not valid: AI access off and disconnected.
  - At a start, the address the worker saw last (`managedRelay` in IndexedDB) is
    compared with the one there now: a policy that changed while the browser was closed
    is a change as above, so the stored grants and sign-in of the relay before do not
    show for the new one.
  - `set-relay` from a panel is refused while any address is set by policy.
- **The panel**: `PanelState.managedRelay` (`{ relay, problem? }`). Settings shows the
  organization's address in a read-only field, no Save, and "Set by your
  organization."; the intro names its host. Not valid: the AI access switch and "Turn
  on AI access" are disabled, and the problem line says "The server address set by your
  organization does not work: “<address>”. <why> AI access stays off until your
  organization corrects it."

## Tasks

- [x] `managed-schema.json`, `storage.managed_schema` in the Chrome/Edge manifest, the
  file in that build (`scripts/build.ts`); neither in the Firefox build.
- [x] Worker: `worker/managed.ts`, `Connection` (`#applyManaged`, `managedChanged`, the
  refusals, the start's comparison), `managedRelay` in `settings.ts`, the listener in
  `background.ts`.
- [x] Panel: the fixed field and its note, the disabled switch (with forced colours),
  the intro; `PanelState.managedRelay`; two states in `scripts/panel-gallery.ts`.
- [x] Unit tests: `managed.test.ts` (valid, absent, rejecting, throwing, not valid,
  which relay, the text), `connection.test.ts` (valid replaces, not valid refuses
  everything, taken away, unchanged and unreadable), `sidepanel.test.ts` (the three
  panel states), `build.test.ts` (schema in manifests and builds), the storage guard in
  `unit.test.ts`.
- [x] Browser tests with a real policy (2026-12-18, the owner asked), without a change
  to the pinned test browsers' installations or the machine's policy places
  (`test/managed-policy.ts`):
  - Chrome for Testing: its policy test page, `chrome://policy/test`, which takes an
    extension's policy (a namespace per extension id) and applies it at once through
    Chrome's policy service (schema, `storage.managed`, `storage.onChanged` "managed").
    `defaults write` to Chrome for Testing's own domains (`com.google.chrome.for.testing`,
    `….extensions.<id>`) does nothing on macOS: `chrome://policy` showed neither a
    Chrome policy (`ShowHomeButton`) nor the extension's. `extension-managed` (a valid
    policy, every pull request); `extension-managed-full` (none, valid, not valid, taken
    away, in one running Chrome).
  - The owner's budget: a few seconds on pull requests, the rest in the full run.
    Measured locally (macOS, three runs each, build and launch included):
    `extension-managed` 1.7 to 1.8 s, `firefox-managed-smoke` 2.4 to 2.6 s,
    `extension-managed-full` 5.0 s, `firefox-managed-full` 10.6 to 16.1 s.
  - Firefox: a `policies.json` named by the pref `browser.policies.alternatePath`, which
    Firefox 160 takes only in automation (`Cu.isInAutomation`: the pref
    `security.turn_off_all_security_so_that_viruses_can_take_over_this_computer` and
    `MOZ_DISABLE_NONLOCAL_CONNECTIONS=1`; neither alone did); the temporary add-on gets
    the `3rdparty` policy. `firefox-managed-smoke` (valid, every pull request);
    `firefox-managed-full` (none, valid, not valid, none again: four starts of one
    profile, the add-on's storage kept over its removal at each end,
    `extensions.webextensions.keepStorageOnUninstall`).
  - Not tested: the platform's delivery (registry, configuration profiles, Intune).
- [x] Docs: the extension README's "For administrators: the relay address by policy",
  `docs/self-hosting.md` (the extension's origins and the policy), `CHANGELOG.md`,
  `PRIVACY.md`.
- [x] Review of PR 276 (eight findings, two medium; below).
- [x] Second review of PR 276 (three findings, one medium; below).
- [ ] Release with the next extension version.

## Review of PR 276

1. The relay the per-relay settings (paired apps, sign-in, filling in) belong to is kept
   (`relayInUse`, written by `#useRelay`) and a start takes it up again. Before, a start
   with a stored address that was not valid built the connection for the user's relay
   with the organization's relay's apps, and a removal then reset nothing. A start
   also switches when the relay the policy and the user's address ask for is not the one
   in use (a switch a failure left halfway).
2. Only Firefox's "Managed storage manifest not found" (its rejection without policy,
   `ext-storage.js`) counts as none; any other failure is `UNREADABLE` and changes
   nothing, at a start (the address seen last holds) and while running.
3. `#applyManaged` commits the policy (in memory and stored) only after the switch is
   done, so a failure halfway is tried again by the next change or start; `keepUp` runs
   through the commands' queue, never in the middle of a switch.
4. The address seen last is kept whole (`{ relay, problem? }`): a value that was not
   text stays not valid after a restart, even where its text is an address.
5. A policy equal to the address shown replaces the user's unsaved draft in the field.
6. The field is described by "Set by your organization." (`aria-describedby`); the AI
   access switch, "Turn on AI access" and "Disconnect all AI apps" are `aria-disabled`
   and described by the problem line while the address is not valid.
7. While it is not valid, "Disconnect all AI apps" takes no click, and the takeover box
   (whose button would need the refused connection) is hidden.
8. The README says the forms follow the browsers' documentation and have not been
   tested with a real policy yet, and names "Reload policies" in `chrome://policy` and
   `edge://policy`.

## What the documentation says

Checked 2026-12-16 (links under Citations):

- Chromium [1]: Windows
  `HKLM\Software\Policies\Google\Chrome\3rdparty\extensions\<id>\policy` (HKCU too),
  macOS preference domain `com.google.Chrome.extensions.<id>`.
- Chrome for Developers [2]: the schema's format; "If a policy value does not conform to
  the schema then it won't be published by the `storage.managed` API."
- Microsoft Edge: no Edge policy reference documents the `3rdparty` form, but Microsoft's
  own multimedia-redirection extension is configured with it [9]: key
  `HKLM\SOFTWARE\Policies\Microsoft\Edge\3rdparty\extensions\<id>\policy`, type
  `REG_SZ`, "You can configure the registry using an enterprise deployment tool such as
  Intune, Configuration Manager, or Group Policy." A Microsoft Q&A answer [3] names the
  same path.
  The macOS form (`com.microsoft.Edge.extensions.<id>`, Chromium's pattern) is not
  documented by Microsoft; a community thread [4] reports it not working (2021). The
  README says so and points to `edge://policy`.
- Mozilla policy templates [5]: `3rdparty` → `Extensions` → `<id>` in `policies.json`
  and in the macOS plist; macOS needs `EnterprisePoliciesEnabled` in
  `org.mozilla.firefox` [6].
- Firefox Extension Workshop [7]: "Unlike Chrome, Firefox does not require a
  managed_schema"; Windows key `Software\Policies\Mozilla\Firefox\3rdparty\Extensions\<id>`.
- MDN [8]: "Firefox does not define a schema for managed storage". MDN [10]: "In
  Firefox, a browser restart is required to load changes to the JSON manifest or policy
  into managed storage. In other browsers, the loading of changes is dynamic."
- Chrome for Developers [2]: "The storage.onChanged event is fired whenever a policy
  change is detected."

Not verified in official documentation: Intune click paths (the docs say only "deliver
the registry value or profile with Intune"); Edge's macOS form; whether 3rdparty values
from the registry need a domain-joined or enrolled machine. A Firefox policy change
needs a restart [10], where the worker's comparison at the start catches it.

## Second review of PR 276

1. A switch of relay ends the connection to the relay before first, before any write
   (`#applyManaged` for a policy that replaces or forbids the relay, `#useRelay` for
   every switch), so a write that fails leaves no connection to it. Until the policy
   is applied (`#pendingManaged`) or the switch done (`#switchTo`) nothing connects:
   `#connect`, "connect", "Disconnect all AI apps" and the alarm are refused, and so
   is "set-relay" while a policy is pending. The alarm (created on a failure) and the
   user's "connect" do it again (`#retryPending`); a failure at a start no longer stops
   the start. A failed write of AI access from the library's "user" disconnect is shown,
   not left unhandled.
2. `relayInUse` is the last write of `#useRelay`: a failure before it leaves the relay
   before in it, and the next start switches again.
3. A policy that cannot be read (at a start or while running) is read again by the
   alarm (created for it), and applied once it can be read. Chosen over not connecting
   until a read succeeds: the user's relay works meanwhile as it did before the
   policy, and a policy that comes switches it within a minute.

# Citations

1. [Chromium: Configuring Apps and Extensions by Policy](https://www.chromium.org/administrators/configuring-policy-for-extensions/)
2. [Chrome for Developers: manifest key storage](https://developer.chrome.com/docs/extensions/reference/manifest/storage)
3. [Microsoft Q&A: Edge extension policy-setting configuration and StorageArea.get()](https://learn.microsoft.com/en-us/answers/questions/1461058/microsoft-edge-extension-policy-setting-configurat)
4. [Microsoft Tech Community: policy to set managed storage for an extension in Chromium Edge for Mac](https://techcommunity.microsoft.com/discussions/edgeinsiderenterprise/policy-to-set-managed-storage-for-an-extension-in-chromium-edge-for-mac/2005001)
5. [Mozilla policy templates: 3rdparty](https://github.com/mozilla/policy-templates/blob/master/docs/index.md#3rdparty)
6. [Mozilla policy templates: macOS](https://github.com/mozilla/policy-templates/blob/master/mac/README.md)
7. [Firefox Extension Workshop: enterprise development](https://extensionworkshop.com/documentation/enterprise/enterprise-development/)
8. [MDN: manifest key storage](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/storage)
9. [Microsoft Learn: multimedia redirection, the browser extension's registry settings](https://learn.microsoft.com/en-us/azure/virtual-desktop/multimedia-redirection-video-playback-calls)
10. [MDN: storage.managed](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/managed)
11. [Chrome Enterprise Help: View a device's current Chrome policies ("Reload policies")](https://support.google.com/chrome/a/answer/9024365)
12. [Firefox source: ext-storage.js, "Managed storage manifest not found"](https://github.com/mozilla-firefox/firefox/blob/main/toolkit/components/extensions/parent/ext-storage.js)
