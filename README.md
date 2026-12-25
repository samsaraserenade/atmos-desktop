# Atmos Monitor

An [Atmos](https://github.com/samsaraserenade/atmos-desktop) extension, made
from Atmos's template: a panel with a counter. Change anything.

## Run it

In Atmos: Settings → Extensions → Sources → **Develop from a folder**, and pick
this one. It loads straight from here, without asking for approval, and is in
the launcher. Its frames reload whenever you save a file. Adding or removing a
surface in `extension.json` needs a restart, and after a restart you pick the
folder again.

If an installed extension already has this folder's name as its id, Atmos
loads that one instead and says so: remove it, or rename this folder.

From a copy of Atmos's source (after `npm install` there), this does the same,
and F12 opens the developer tools:

```sh
npm start -- --dev-extension="/home/sifr/atmos-swarm/atmos-btop" --devtools
```

## Test it

```sh
npm test
```

The tests run in Node (22 or later) against a fake Atmos
(`.atmos-sdk/testing/`), which takes your `extension.json` and refuses what it
doesn't declare.

## What's here

| File | |
|---|---|
| `extension.json` | The manifest: its name, the Atmos it needs (`engines`), its surfaces (`contributes`) and what it may use (`permissions`) |
| `panel.js` | The panel |
| `src/` | Code both use, kept apart from the page so it can be tested in Node |
| `styles.css`, `icon.svg` | Styles (Atmos's theme arrives as CSS variables) and the icon, drawn in the text colour |
| `tests/` | Tests: `npm test` |
| `.atmos-sdk/` | From Atmos: the SDK's typings (`jsconfig.json` points editors at them), the manifest's schema and the test kit. Never served to a frame |

Each surface runs in its own sandboxed frame and talks to Atmos only through
`import atmos from 'atmos-sdk'`. A frame lasts as long as its surface is
shown, and `atmos.lifecycle` cleans up after it. Work that must outlive a
panel (a socket, a poller) goes in a `boot.js`, which runs all session.

## Permissions

`permissions.network` lists the hosts it may reach, from its frames and
through `atmos.fetch()`, which also works for APIs that send no CORS
headers. Add `"invokes": ["service:location"]` to read the location set in the
Location extension with `atmos.location` (it may not be installed, so keep it
an optional dependency), `"notifications"` under
`browser` to show notifications, `"webrtc"` there for `RTCPeerConnection`
(its frames have none without it), and so on. Atmos refuses anything undeclared, and people see
the list before they approve the extension.

## Publish it

Put this folder in a GitHub repository, then for each version:

1. Raise `"version"` in `extension.json`.
2. `npm run pack -- --key ../my.pem` (the first time, `--new-key ../my.pem`
   makes the key). Keep the key outside the repository, and keep a copy.
3. Make a GitHub release and attach everything in `dist/`. Atmos reads the
   latest one.

People add `github.com/you/repo` in Settings → Extensions → Sources, install
it, and approve what it asks for. An update signed with the same key that asks
for nothing new installs without asking again. Without a key it works too, but
shows as **Unsigned** and asks every time.

It runs in the sandbox, with only the permissions people approved. A
`main.cjs`, or a permission only the main process can honour, gives it full
access to their computer instead, and the approval says so plainly.

You can also send someone the `.atmos` file: they open it, and Atmos asks.

## More

[The full guide](https://github.com/samsaraserenade/atmos-desktop/blob/desktop/ATMOS_CORE_INTEGRATION.md)
is in the Atmos repository: section 1 to get going, 3 for the manifest, 4 for the SDK (and `ui.css`,
Atmos's own Settings rows, for a settings page), 5 for the shared libraries
(charts, currencies, a media viewer), 7 for permissions and 8 for the
typings and the test kit.
