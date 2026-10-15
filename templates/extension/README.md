# {{name}}

An [Atmos](https://github.com/samsaraserenade/atmos-desktop) extension, made
from Atmos's template: a panel with a counter, and a sidebar widget that
shows the count and asks GitHub how many stars Atmos has. Change anything.

## Run it

Start Atmos with this folder as a developer extension (with Atmos already
open, the same command hands it over: say Load when Atmos asks):

```sh
# Atmos installed on Windows
"%LOCALAPPDATA%\Programs\Atmos\Atmos.exe" --dev-extension="{{path}}"

# Atmos from source
npm start -- --dev-extension="{{path}}"
```

The panel is in the panel switcher and the widget in the sidebar. It loads
straight from here, without asking for approval, and its frames reload
whenever you save a file. Adding or removing a surface in `extension.json`
needs a restart. Add `--devtools` to open the developer tools (F12).

Settings → Extensions shows it with a **Developer** badge. If an installed
extension already has this folder's name as its id, Atmos loads that one
instead and says so there: remove it, or rename this folder.

## Test it

```sh
npm test
```

The tests run in Node against a fake Atmos (`.atmos-sdk/testing/`).

## What's here

| File | |
|---|---|
| `extension.json` | The manifest: its name, the Atmos it needs (`engines`), its surfaces (`contributes`) and what it may use (`permissions`) |
| `panel.js` | The panel |
| `sidebar.js` | The sidebar widget |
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
headers. Add `"invokes": ["service:location"]` to read the user's location
with `atmos.location` (and `"dependencies": { "location": "^1.0.0" }`, so
the Location service comes with your extension), `"notifications"` under
`browser` to show notifications, `"webrtc"` there for `RTCPeerConnection`
(its frames have none without it), and so on. Atmos refuses anything undeclared, and people see
the list before they approve the extension.

## Publish it

Put this folder in a GitHub repository, then for each version:

1. Raise `"version"` in `extension.json`.
2. `npm run pack` writes `dist/{{id}}-<version>.atmos` and `dist/index.json`
   (`npm run pack -- --key <file>` signs it; `--new-key <file>` makes a key
   the first time: keep it outside the repository, and keep a copy).
3. Make a GitHub release and attach both files. Atmos reads the latest one.

People add your repository in Atmos (Settings → Extensions → sources →
Add a source → `github.com/you/repo`), install it from Available, and after
a restart approve what it asks for. Every new version asks them again. A
signed extension shows as **Signed** with your key's id, and Atmos says so
if a later version is signed with another key or none, so sign every
version with the same key. Unsigned works too, shown as **Unsigned**.

It installs as a community extension: in its sandboxed frames, with only
the permissions people approved. It can't have a `main.cjs`, and an id an
official extension uses is refused.

Or copy the folder (without `node_modules`, `tests` and `.atmos-sdk`, if
you like) into `%APPDATA%\atmos\plugins\` and restart Atmos. The footer's
Extensions button says it's waiting for approval; Review shows its
permissions and what it shares, and it loads as soon as it's approved. Any
change to its files asks for approval again.

## More

`ATMOS_CORE_INTEGRATION.md` in the Atmos repository is the full guide:
section 1 to get going, 3 for the manifest, 4 for the SDK (and `ui.css`,
Atmos's own Settings rows, for a settings page), 5 for the shared libraries
(charts, currencies, a media viewer), 7 for permissions and 8 for the
typings and the test kit.
